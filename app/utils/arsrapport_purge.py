"""
The yearly report's retention (#304, docs/arsrapport.md "Gallring"): its free text is cleared, the numbers, choices and
dates stay, and a draft left when the round closed is deleted. Legacy's reports are never touched.
"""

import json
import logging
from datetime import timezone

import utils.arsrapport as arsrapport
from utils.database import (
    DB_PROXY,
    Herd,
    SaleProposal,
    YearlyHerdReport,
    YearlyReportDraft,
    YearlyReportRound,
    YearlyReportSubmission,
    fn,
)
from utils.individual_commands import FREE_TEXT_RETENTION

logger = logging.getLogger(__name__)

# H6, by key at any depth: the body, `vantande` and a draft's `form` hold the same fields. A reason from a fixed list
# (no_proof_reason) is a choice and stays.
TEXT_KEYS = frozenset({"message", "reason", "ej_vagd", "anteckning", "beskrivning", "alder", "namn"})
V2_STATUSES = ("submitted", "voided")
NO_REASON = "Skälet är borttaget"  # Ej vägd is the choice and its reason in one field: the choice stays


def redact_data(data: dict) -> dict:
    """
    `data` (a report's, a submission's or a draft's) with its free text as "", which every reader takes as no text, and
    the reason for Ej vägd as NO_REASON, so the choice is still there when the report is sent again. A copy, equal
    when there was no text.
    """
    if isinstance(data, list):
        return [redact_data(value) for value in data]
    if not isinstance(data, dict):
        return data
    cleared = {}
    for key, value in data.items():
        if key == "not_weighed" and isinstance(value, dict):
            cleared[key] = dict.fromkeys(value, NO_REASON)
        elif key in TEXT_KEYS:
            cleared[key] = value and (NO_REASON if key == "ej_vagd" else "")
        else:
            cleared[key] = redact_data(value)
    return cleared


def redact_report(round_, herd) -> int:
    """
    Clears the free text of every v2 report, submission, sale decision and draft of the herd in the round. Returns
    the number of rows with text; 0 changes nothing. The report's revision, the draft's version and a mark
    (arsrapport.REDACTED) move on, so a page opened before gets the 409 and drops its local copy. Nothing is logged
    with the text, no command is run and no mail queued. A caller's transaction takes no later lock of the report's
    before this one: the round, the report's lock, then the rows, as Skicka.
    """
    with DB_PROXY.atomic():
        round_ = arsrapport._lock_round(round_)  # pylint: disable=protected-access
        arsrapport.lock_report(round_, herd)
        reports = list(
            YearlyHerdReport.select()
            .where(
                YearlyHerdReport.herd == herd.id,
                YearlyHerdReport.round == round_.id,
                YearlyHerdReport.status.in_(V2_STATUSES),
            )
            .order_by(YearlyHerdReport.id)
            .for_update()
        )
        ids = [report.id for report in reports]
        submissions = list(
            YearlyReportSubmission.select()
            .where(YearlyReportSubmission.report.in_(ids))
            .order_by(YearlyReportSubmission.id)
        )
        draft = arsrapport._draft(herd, round_)  # pylint: disable=protected-access
        changed = 0
        for report in reports:
            stored = json.loads(report.data)
            data = redact_data(stored)
            if data != stored or report.void_reason:
                report.data, report.void_reason, changed = json.dumps(data), None, changed + 1
        for row in submissions + ([draft] if draft else []):
            data = redact_data(row.data)
            if data != row.data:
                row.data, changed = data, changed + 1
        changed += (
            SaleProposal.update(reason=None)
            .where(SaleProposal.report.in_(ids), SaleProposal.reason.is_null(False))
            .execute()
        )
        if not changed:
            return 0
        for report in reports:
            if report.status == "submitted":  # at most one
                report.revision += 1
            report.save(only=[YearlyHerdReport.data, YearlyHerdReport.void_reason, YearlyHerdReport.revision])
        mark = arsrapport.now().astimezone(timezone.utc).isoformat(timespec="microseconds")
        for row in submissions[-1:] + ([draft] if draft else []):
            row.data = {**row.data, arsrapport.REDACTED: mark}
        for row in submissions:
            row.save(only=[YearlyReportSubmission.data])
        if draft:
            draft.updated_at = arsrapport.next_version(draft)
            draft.save(only=[YearlyReportDraft.data, YearlyReportDraft.updated_at])
    return changed


def _each(rule, pairs, now):
    """`rule` for each (round, herd) in its own transaction: one that fails is logged without its text and skipped."""
    count = 0
    for round_id, herd_id in pairs:
        try:
            with DB_PROXY.atomic():
                round_ = arsrapport._lock_round(YearlyReportRound(id=round_id))  # pylint: disable=protected-access
                herd = Herd(id=herd_id)
                arsrapport.lock_report(round_, herd)
                count += rule(round_, herd, now)
        except Exception as exc:  # pylint: disable=broad-except  # the next herd still gets its turn
            logger.error("%s failed for herd %s, round %s: %s", rule.__name__, herd_id, round_id, type(exc).__name__)
    return count


def _text_since(round_, herd):
    """When the herd's text of the round starts to age: its first Skicka, else the draft's last save; None without."""
    first = (
        YearlyReportSubmission.select(fn.MIN(YearlyReportSubmission.created_at))
        .join(YearlyHerdReport)
        .where(
            YearlyHerdReport.herd == herd.id,
            YearlyHerdReport.round == round_.id,
            YearlyHerdReport.status.in_(V2_STATUSES),
        )
        .scalar()
    )
    draft = None if first else arsrapport._draft(herd, round_)  # pylint: disable=protected-access
    return first or (draft and draft.updated_at)


def _redact_old(round_, herd, now):
    since = _text_since(round_, herd)
    return redact_report(round_, herd) if since and since < now - FREE_TEXT_RETENTION else 0


def purge_free_text(now) -> int:
    """
    The age rule: text goes FREE_TEXT_RETENTION after the herd's first Skicka of the round, a later change's too
    (_text_since). Returns the number of rows cleared. NOT in the nightly job: step 8's question 3, when the time
    starts, is not answered yet (#304).
    """
    before = now - FREE_TEXT_RETENTION
    sent = (
        YearlyReportSubmission.select(YearlyHerdReport.round, YearlyHerdReport.herd)
        .join(YearlyHerdReport)
        .where(YearlyReportSubmission.created_at < before)
    )
    drafts = YearlyReportDraft.select(YearlyReportDraft.round, YearlyReportDraft.herd).where(
        YearlyReportDraft.updated_at < before
    )
    return _each(_redact_old, sorted({*sent.tuples(), *drafts.tuples()}), now)


def _delete_left(round_, herd, now):
    """Read under the locks: a round opened again, or a save that came first, keeps the draft."""
    draft, closes = arsrapport._draft(herd, round_), arsrapport.closes_at(round_)  # pylint: disable=protected-access
    if draft is None or closes is None or now < arsrapport.kept_until(round_) or draft.updated_at >= closes:
        return 0
    return draft.delete_instance()


def purge_closed_drafts(now) -> int:
    """
    Deletes the drafts that were there when their round closed (5.1), the night their kept buyers go (kept_until), and
    returns how many. One saved after the closing is late work of a genebank manager's or on paper (require_open) and
    stays. A round without an end_date never closes.
    """
    left = (
        YearlyReportDraft.select(YearlyReportDraft.round, YearlyReportDraft.herd)
        .join(YearlyReportRound)
        .where(YearlyReportRound.end_date < now.astimezone(arsrapport.STOCKHOLM).date())
    )
    return _each(_delete_left, sorted(left.tuples()), now)
