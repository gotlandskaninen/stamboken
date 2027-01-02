"""
The yearly report v2 (årsrapport): rounds, their activation per genebank, who may report for a herd, the herd's
list (5.2), the report view, the server draft, the submission and its effects on the register, the dry run,
Ändra and Dra tillbaka.
The routes are in blueprints/arsrapport.py (ADR-0007).
"""

import calendar
import hashlib
import hmac
import json
import re
import uuid
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, field, replace
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

from flask import current_app
from peewee import JOIN, SQL, Case, IntegrityError, OperationalError, fn

import utils.inbox as inbox
import utils.rabbit_photo as rabbit_photo
import utils.report_code as report_code
from utils import settings
from utils.arsrapport_statistik import SEXES, Kanin, innehav, statistik
from utils.buyer_mail import lock_buyer_addresses, sv_date
from utils.data_access import MAX_GESTATION_DAYS, in_herd_during
from utils.database import (
    DB_PROXY,
    LIFE_SIGN_KINDS,
    OUTSIDE_GENEBANK_HERDS,
    AuditLog,
    Bodyfat,
    Breeding,
    BuyerContact,
    Color,
    Herd,
    HerdTracking,
    InboxDocument,
    InboxEvent,
    InboxItem,
    Individual,
    IndividualCommand,
    MailMessage,
    MatrikelAudit,
    Member,
    MemberChangeRequest,
    Membership,
    Notice,
    PendingLitter,
    PublicationConsentChange,
    ReportAccessCode,
    SaleProposal,
    SaleRequest,
    User,
    Weight,
    YearlyHerdReport,
    YearlyReportDraft,
    YearlyReportRound,
    YearlyReportRoundGenebank,
    YearlyReportSubmission,
    coerce_date,
    ht_not_voided,
    ht_order_desc,
    ht_sort_key,
    latest_ht_per_individual,
    lock_breedings,
    lock_individuals,
    not_voided,
    same_destination,
)
from utils.database import (
    account_end as masked_account,
)
from utils.genetics import extract_death_year
from utils.herd_tracking import (
    BUYER_REMOVED,
    DATE_BEFORE_LATEST,
    MOVES,
    NO_PROOF_REASONS,
    QUEUE_CHANGED,
    REPORT_LATER_ROW,
    REPORT_ROW,
    UNDO_REASON,
    HerdTrackingError,
    HerdTrackingInvalid,
    QueueChanged,
    _buyer_name_key,
    _reject_buyer_name,
    buyer_contact_fields,
    buyer_items,
    check_member_buyer,
    death_ops,
    drop_kept_buyers,
    is_not_recorded,
    latest_death_op,
    member_buyer_id,
    reject_contact_details,
    removed_sale_buyers,
    report_owners,
    report_void_denial,
    sale_undo_denial,
    void_herd_tracking,
)
from utils.individual_commands import (
    LITTER_CHANGED,
    REPORT_UNDO_REASON,
    IndividualRefused,
    MotherOutsideHerdAtBirth,
    RecordAttestation,
    RecordDeath,
    SameLitter,
    SetMeasurements,
    TransferIndividual,
    Undo,
    check_litter_breeding_dates,
    check_litter_date_and_counts,
    confirm_litter_size,
    confirm_pending_litter_size,
    execute,
    litter_birth_herd,
    litter_father,
    litter_mother_in_herd,
    mating_elsewhere,
    mother_outside_herd_at_birth,
    open_mating,
    register_litter,
    sellers_mating,
)
from utils.individual_number_v2 import parse_number, registration_closed
from utils.individual_policy import Role
from utils.log_masking import mask_tokens
from utils.login_code import AddressTaken, login_address_taken
from utils.mail import Recipient, address_hash, enqueue_mail, link_token, mail_kind, recipient_kind
from utils.matrikel import (
    AddressValidationError,
    is_anonymized,
    parse_postal_fields,
    resolve_own_membership,
    set_member_email,
    write_matrikel_audit,
)
from utils.members import (
    CONSENT_CHANGED,
    CONSENT_TEXT_VERSION,
    CONSENT_TEXT_VERSIONS,
    STOCKHOLM,
    consent_from_answer,
    consent_version,
    contact_text_fields,
    counted_answers,
    effective_consent,
    holder_since,
    paper_from_holder,
    paper_signature,
    revoke_waiting_consent,
    save_profile_contact,
    set_consent,
)
from utils.reference_population import _alive_by_note
from utils.report_code import actor_key

BLANK_FORM = "arsrapport/arsblankett.pdf"  # under settings.service.private_upload_folder (D14)
STATES = ("avslutar", "inskickad", "blankett_vantar", "blankett_inkommen", "paborjad", "ingen_epost", "ej_rapporterad")
DATE_FIELDS = ("start_date", "deadline", "end_date")
DRAFT_MAX_BYTES = 256 * 1024
LINK_INVALID = "Länken gäller inte längre."
WITHDRAW_DAYS = 7  # fråga 15: owners and caretakers withdraw until 7 days after the first submission
_REPORT_LOCK = 0x48424152  # "HBAR": classid of the advisory lock on a herd's report in a round
_ROUNDS_LOCK = 0x48425244  # "HBRD": classid of the advisory lock on the rounds' dates and activations


class ArsrapportError(Exception):
    """A refusal with its HTTP status; the blueprint turns it into problem(status, title, detail, **extra)."""

    TITLES = {
        400: "Ogiltig begäran",
        401: "Autentisering krävs",
        403: "Åtkomst nekad",
        404: "Hittades inte",
        409: "Konflikt",
        422: "Kan inte sparas",
        429: "För många ändringar",
        503: "Försök igen",
    }

    def __init__(self, status, detail, **extra):
        super().__init__(detail)
        self.status, self.title, self.detail, self.extra = status, self.TITLES[status], detail, extra


def now():
    return datetime.now(timezone.utc)


def today():
    return now().astimezone(STOCKHOLM).date()


def default_dates(year):
    """Fråga 7: the round opens 31 December, the support deadline is 31 January, and it closes 30 March."""
    return {"start_date": date(year, 12, 31), "deadline": date(year + 1, 1, 31), "end_date": date(year + 1, 3, 30)}


def get_round(year):
    return YearlyReportRound.get_or_none(YearlyReportRound.report_year == year)


def save_round(year, user, **dates):
    """
    The year's round with `dates` applied: a new round, or a legacy round's missing dates, get the defaults first.
    Only the dates that change are saved, so legacy's is_active is never written (D3) and the genetics trigger
    sees end_date only when it moves. In one transaction: the UPDATE holds the round row until the codes and the
    kept buyers have followed it (follow_end_date), which Dra tillbaka waits for (_lock_round).
    """
    if abs(year - today().year) > 1:
        raise ArsrapportError(400, f"Året ska vara {today().year - 1}, {today().year} eller {today().year + 1}.")
    with DB_PROXY.atomic():
        _lock_rounds()
        round_ = get_round(year) or YearlyReportRound(report_year=year, created_by=user)
        wanted = {key: getattr(round_, key) or default for key, default in default_dates(year).items()} | dates
        if not wanted["start_date"] <= wanted["deadline"] <= wanted["end_date"]:
            raise ArsrapportError(400, "Rundan öppnar först, sedan kommer sista dagen för stödet och sist stängningen.")
        # #264: no two rounds share a day. One without both dates is never open.
        other = (
            YearlyReportRound.select()
            .where(
                YearlyReportRound.report_year != year,
                YearlyReportRound.start_date <= wanted["end_date"],
                YearlyReportRound.end_date >= wanted["start_date"],
            )
            .first()
        )
        if other is not None:
            raise ArsrapportError(
                400,
                f"Rundan {year} skulle överlappa rundan {other.report_year} "
                f"({sv_date(other.start_date)} – {sv_date(other.end_date)}).",
            )
        # ... and a round open again after its genebank activated the next one would split its paper entry.
        if round_.id is not None and wanted["end_date"] >= today():
            for activation in _activations(round_):
                running = _running_round(activation.genebank_id, round_)
                if running is not None:
                    raise ArsrapportError(
                        409,
                        f"Rundan {running.report_year} är aktiverad för genbanken, så rundan {year} kan inte "
                        "vara öppen längre än till i går.",
                    )
        changed = [key for key in DATE_FIELDS if getattr(round_, key) != wanted[key]]
        for key in changed:
            setattr(round_, key, wanted[key])
        if round_.id is None:
            round_.save()
        elif changed:
            round_.save(only=[getattr(YearlyReportRound, key) for key in changed])
            if "end_date" in changed:
                follow_end_date(round_)
    return round_


def follow_end_date(round_):
    """
    R10: the column of the round's active codes follows its end_date, and K2: so do the kept buyers. In the caller's
    transaction, after its UPDATE of the round row, which holds the row to the commit: save_round, and
    data_access.update_yearly_report_round (its legacy route is closed, ADR-0020). A cleared end_date (legacy only)
    moves neither: a code without
    one is invalid anyway (report_code.refusal), and a kept buyer keeps the purge_at it has.
    """
    if round_.end_date is None:
        return
    ReportAccessCode.update(expires_at=round_.end_date).where(
        ReportAccessCode.round == round_.id, ReportAccessCode.revoked_at.is_null()
    ).execute()
    _move_kept_buyers(round_)


def _lock_round(round_):
    """
    The round row FOR SHARE, read again: Dra tillbaka keeps a buyer until the round's end_date (kept_until), and
    save_round's UPDATE of the row waits for it. A moved end_date is then either read here or comes after the
    withdrawal, and _move_kept_buyers finds its buyer. Taken first, before the report's lock and the link's code row,
    which save_round updates after the round row. The invitation job takes it first too, before the activation row
    and the codes it issues and revokes herd by herd.
    """
    return YearlyReportRound.select().where(YearlyReportRound.id == round_.id).for_update("FOR SHARE").get()


def kept_until(round_):
    """
    K2: purge_at of a buyer kept across Dra tillbaka: the midnight in Stockholm after end_date, plus one day, so the
    nightly purge after end_date spares it and the next one takes it. None without an end_date.
    """
    if round_.end_date is None:
        return None
    day = round_.end_date + timedelta(days=2)
    return datetime(day.year, day.month, day.day, tzinfo=STOCKHOLM)


def _move_kept_buyers(round_):
    """
    K2: the kept buyers of the round's voided reports follow a changed end_date: those a TRANSFER the reports' own
    operations wrote held, now voided, and that no active row holds.
    """
    voided = YearlyHerdReport.select(YearlyHerdReport.id).where(
        YearlyHerdReport.round == round_.id, YearlyHerdReport.status == "voided"
    )
    written = YearlyReportSubmission.select(YearlyReportSubmission.operation_ids).where(
        YearlyReportSubmission.report.in_(voided)
    )
    ops = sorted({str(op) for (ops,) in written.tuples() for op in ops})
    sold = HerdTracking.select(HerdTracking.individual, HerdTracking.holder_contact).where(
        HerdTracking.kind == "TRANSFER",
        HerdTracking.voided_at.is_null(False),
        HerdTracking.operation_id.in_(ops),
        HerdTracking.holder_contact.is_null(False),
    )
    sold = list(sold.tuples())
    held = HerdTracking.select(HerdTracking.holder_contact).where(
        HerdTracking.holder_contact.is_null(False), ht_not_voided()
    )
    # The rabbits first, as a resubmission takes them all before it links their buyers in rabbit order, then the
    # buyers in id order, as the purge locks them, and `held` read after: a resubmission that linked one again has
    # committed by then, and keeps its five years
    lock_individuals({rabbit for rabbit, _ in sold})
    locked = BuyerContact.select(BuyerContact.id).where(BuyerContact.id.in_([c for _, c in sold]))
    locked = locked.order_by(BuyerContact.id)
    ids = [contact_id for (contact_id,) in locked.for_update().tuples()]
    BuyerContact.update(purge_at=kept_until(round_)).where(
        BuyerContact.id.in_(ids), BuyerContact.id.not_in(held)
    ).execute()


def activate(round_, genebank_id, user, send_at=None):
    """
    The genebank's activation of the round; again, the first one, unchanged. `send_at` defaults to the round's
    first day. The round's is_active is never set: it would open legacy's form for the other genebank (D3).
    #264: refused while another round the genebank activated has not closed, so at most one of its rounds runs.
    """
    with DB_PROXY.atomic():
        _lock_rounds()
        round_ = YearlyReportRound.get_by_id(round_.id)  # the dates a save_round before the lock may have moved
        done = YearlyReportRoundGenebank.get_or_none(
            (YearlyReportRoundGenebank.round == round_.id) & (YearlyReportRoundGenebank.genebank == genebank_id)
        )
        if done is not None:
            return done
        running = _running_round(genebank_id, round_)
        if running is not None and running.report_year > round_.report_year:
            raise ArsrapportError(
                409,
                f"Rundan {running.report_year} är redan aktiverad för genbanken, så en äldre runda kan inte aktiveras.",
            )
        if running is not None:
            raise ArsrapportError(
                409,
                f"Rundan {running.report_year} är aktiverad för genbanken och stänger {sv_date(running.end_date)}. "
                f"Aktivera rundan {round_.report_year} när den har stängt.",
            )
        send_at = send_at or round_.start_date or default_dates(round_.report_year)["start_date"]
        YearlyReportRoundGenebank.insert(
            round=round_.id, genebank=genebank_id, activated_by=user.id, activated_at=now(), send_at=send_at
        ).on_conflict_ignore().execute()
        return YearlyReportRoundGenebank.get(
            (YearlyReportRoundGenebank.round == round_.id) & (YearlyReportRoundGenebank.genebank == genebank_id)
        )


def _lock_rounds():
    """#264: one lock for every change that could leave a genebank with two running rounds (save_round, activate)."""
    DB_PROXY.execute_sql("SELECT pg_advisory_xact_lock(%s, 0)", (_ROUNDS_LOCK,))


def _running_round(genebank_id, but):
    """Another round the genebank activated that has not closed: both dates set, and end_date today or later."""
    return (
        YearlyReportRound.select()
        .join(YearlyReportRoundGenebank)
        .where(
            YearlyReportRoundGenebank.genebank == genebank_id,
            YearlyReportRound.id != but.id,
            YearlyReportRound.start_date.is_null(False),
            YearlyReportRound.end_date >= today(),
        )
        .order_by(YearlyReportRound.report_year)
        .first()
    )


def _activations(round_):
    return YearlyReportRoundGenebank.select().where(YearlyReportRoundGenebank.round == round_.id)


def round_open(round_, genebank_id, on):
    """D11: the genebank has activated the round and `on` is within its dates; a round without dates is never open."""
    if not (round_.start_date and round_.end_date and round_.start_date <= on <= round_.end_date):
        return False
    return _activations(round_).where(YearlyReportRoundGenebank.genebank == genebank_id).exists()


def _iso(value):
    return value.isoformat() if value is not None else None


def round_json(round_):
    """Round. is_active means some genebank has activated it (P5), not legacy's column."""
    rows = list(_activations(round_).order_by(YearlyReportRoundGenebank.genebank))
    names = inbox.person_names([row.activated_by_id for row in rows])
    return {
        "year": round_.report_year,
        **{key: _iso(getattr(round_, key)) for key in DATE_FIELDS},
        "is_active": bool(rows),
        "genebanks": [
            {
                "genebank_id": row.genebank_id,
                "activated_at": _iso(row.activated_at),
                "activated_by": {"id": row.activated_by_id, "name": names[row.activated_by_id]},
                "send_at": _iso(row.send_at),
                "sent_at": _iso(row.sent_at),
            }
            for row in rows
        ],
    }


@dataclass(frozen=True)
class Access:
    role: str  # owner | caretaker | manager | admin | helper | code
    item: InboxItem | None = None  # paper only: the taken item with an arsblankett document
    code: ReportAccessCode | None = None  # the personal link (step 3): role "code"
    read_only: bool = False  # the link after its round closed (#302)

    @property
    def source(self):
        return "paper" if self.item else "link" if self.code else "login"

    @property
    def can_sell(self):
        """Whether the sale dialog sells at once, with a kept buyer too (K1). A link's sale waits for Skicka (#897)."""
        return self.role != "code"

    @property
    def editor(self):
        return self.role in ("manager", "admin")

    @property
    def reads_buyers(self):
        return self.role in ("manager", "admin", "helper")  # can_see_buyer: the herd's genebank, or admin


def _form_item(item, user, herd):
    """
    The paper path's item (5.5): the user's taken item for the herd, not decided in another feature, with an
    arsblankett document. A helper's own upload counts like any other (Jonas 2026-11-15).
    """
    return (
        item.herd_id == herd.id
        and item.state == "tagen"
        and item.assigned_to_id == user.id
        and item.ref_type is None
        and item.documents.where(InboxDocument.doc_type == "arsblankett").exists()
    )


def report_access(user, herd, item_id=None):
    """
    The user's right to the herd's report, or None. On paper (`item_id`) only through such an item (_form_item). It
    reads the item without a lock; Skicka checks it again under inbox.lock_item.
    """
    if herd.herd in OUTSIDE_GENEBANK_HERDS:
        return None
    managed = herd.genebank_id in (user.is_manager or ())
    if item_id is not None:
        item = InboxItem.get_or_none(InboxItem.id == item_id)
        if item is None or not _form_item(item, user, herd):
            return None
        helps = herd.genebank_id in (user.is_helper or ())
        role = "admin" if user.is_admin else "manager" if managed else "helper" if helps else None
        return Access(role, item) if role else None
    if user.is_admin:
        return Access("admin")
    if managed:
        return Access("manager")
    if herd.id in user.owned_herd_ids():
        return Access("owner")
    if herd.id in user.effective_herd_ids():
        return Access("caretaker")
    return None


def _link_refused(reads):
    """The refusal of a link that may not do this: 409 `rundan_stangd` while it still `reads` (#302), else 403."""
    if reads:
        return ArsrapportError(409, "Rundan är inte öppen.", code="rundan_stangd")
    return ArsrapportError(403, LINK_INVALID, code="lank_ogiltig")


def code_access(herd, round_, code_ids, *, for_read=False):
    """
    The link's access: the session's valid code for this herd and round, else None. A code for the herd that is
    no longer valid (revoked, a new main member, the next round begun) is a 403 `lank_ogiltig`, which the page shows
    as 5.13. One whose round has closed reads the report (`for_read`) and is a 409 `rundan_stangd` for the rest.
    """
    codes = list(
        ReportAccessCode.select().where(
            ReportAccessCode.id.in_(code_ids), ReportAccessCode.herd == herd.id, ReportAccessCode.round == round_.id
        )
    )
    reading = [code for code in codes if report_code.refusal(code, herd, today=today(), for_read=True) is None]
    for code in reading:
        if report_code.refusal(code, herd, today=today()) is None:
            return Access("code", code=code)
    if reading and for_read:
        return Access("code", code=reading[0], read_only=True)
    if codes:
        raise _link_refused(bool(reading))
    return None


def require_valid_code(code_id, herd, *, lock=False):
    """
    E4 on rows read afresh, for a write: 403 `lank_ogiltig` unless the code is valid for the herd, 409
    `rundan_stangd` when only its round has closed. With `lock` the code row is
    read FOR SHARE and held to the end of the transaction, so a revoke (an UPDATE of that row) waits for the write
    that passed this check, and a revoke that came first is seen.
    """
    query = ReportAccessCode.select().where(ReportAccessCode.id == code_id)
    code = (query.for_update("FOR SHARE") if lock else query).get()
    herd, on = Herd.get_by_id(herd.id), today()  # the day once a wait for the lock is over
    if report_code.refusal(code, herd, today=on) is not None:
        raise _link_refused(report_code.refusal(code, herd, today=on, for_read=True) is None)


def _recheck_access(access, user, herd):
    """
    E4 again, under the report's lock: the manager may have revoked the code since the page. An account's
    membership and grant rows are read again too, so a grant revoked or expired since the route read it writes
    nothing (#326). Owner and caretaker have the same rights here, so a switch between them is no refusal.
    """
    if access.code is not None:
        require_valid_code(access.code.id, herd, lock=True)
    elif access.source == "login":
        now_access = report_access(user, herd)
        if now_access is None or now_access.editor != access.editor:
            raise ArsrapportError(403, "Du har inte tillgång till årsrapporten för besättningen.")


def without_reason(sub):
    """
    The system's reason in place of a typed one, for a role that may not read buyers (not reads_buyers): the name check
    on a typed reason would let the dry run, Skicka and Dra tillbaka probe the names of the rabbits' buyers, a kept
    one too, and a reason that is never stored never carries one.
    """
    return replace(sub, reason=None) if sub.reason else sub


SALE_LOCK_TIMEOUT = "5s"


def _proposal_contacts(addresses):
    hashes = {address_hash(email): email for email in addresses} if settings.mail.link_secret else {}
    email = fn.lower(fn.trim(BuyerContact.email))
    contacts = BuyerContact.select(
        BuyerContact.id, BuyerContact.name, BuyerContact.email, BuyerContact.erased_email_hash
    ).where(~BuyerContact.email_review_pending, email.in_(addresses) | BuyerContact.erased_email_hash.in_(list(hashes)))
    return {
        str(c.id): (_buyer_name_key(c.name), c.email.strip().lower() if c.email else hashes[c.erased_email_hash])
        for c in contacts
    }


def lock_sale_buyers(buyers, *, proposal, link=False):
    """
    Lock the addresses after the rabbits. For a proposal or a link's sale, return the rabbits whose buyer was erased
    while waiting.
    """
    keys = {
        rabbit: (_buyer_name_key(buyer["name"]), buyer["email"].strip().lower())
        for rabbit, buyer in buyers.items()
        if buyer.get("email")
    }
    if not keys:
        return set()
    addresses = sorted({email for _, email in keys.values()})
    before = _proposal_contacts(addresses) if proposal or link else {}
    previous = DB_PROXY.execute_sql("SHOW lock_timeout").fetchone()[0]
    DB_PROXY.execute_sql("SELECT set_config('lock_timeout', %s, true)", (SALE_LOCK_TIMEOUT,))
    try:
        lock_buyer_addresses(addresses, proposal=proposal)
    except OperationalError as exc:
        if getattr(exc.__context__, "pgcode", None) == "55P03":
            raise ArsrapportError(503, "Rapporten kunde inte sparas just nu. Försök igen.") from exc
        raise
    DB_PROXY.execute_sql("SELECT set_config('lock_timeout', %s, true)", (previous,))
    if not before:
        return set()
    deletions = AuditLog.select(AuditLog.record_id).where(
        AuditLog.table_name == "buyer_contact",
        AuditLog.operation == "DELETE",
        AuditLog.record_id.in_(list(before)),
        AuditLog.new_data["action"].in_(("invandning", "radering")),
    )
    erased = {before[row.record_id] for row in deletions}
    return {rabbit for rabbit, key in keys.items() if key in erased}


def lock_report(round_, herd):
    """The advisory lock on (round, herd): every write to the report or the draft takes it first, in a transaction."""
    DB_PROXY.execute_sql("SELECT pg_advisory_xact_lock(%s, hashtext(%s))", (_REPORT_LOCK, f"{round_.id}/{herd.id}"))


def current_report(herd, round_):
    return YearlyHerdReport.get_or_none(
        (YearlyHerdReport.herd == herd.id)
        & (YearlyHerdReport.round == round_.id)
        & (YearlyHerdReport.status == "submitted")
    )


def _submissions(report):
    """
    The report's submissions, oldest first: in the order they were written, which the report's lock serializes. Not
    by created_at, which a writer takes before it waits for the lock (P1).
    """
    query = YearlyReportSubmission.select().where(YearlyReportSubmission.report == report.id)
    return list(query.order_by(YearlyReportSubmission.id))


def report_ops(report):
    """The operation ids (str) the report's submissions wrote: the report's own rows (D3b, D4)."""
    return {str(op) for submission in _submissions(report) for op in submission.operation_ids}


def dayless(data, individual_id, key):
    """
    A submission's `data` gives the rabbit's death or sale (`key` dod or sald) without its day (5.3): the register's
    date of it is made up (partial_date), so only its month is shown. False without the data.
    """
    entry = ((data or {}).get("rabbits") or {}).get(str(individual_id))
    when = entry.get(key) if isinstance(entry, dict) else None
    return isinstance(when, dict) and when.get("dag") is None


def _seen_since_year_before(year):
    """
    Individual filter (#371): from 1 January the year before `year` on, the register knows the rabbit lived by an
    active life sign, its first birth row written then (a registration, of an adult too), a birth of its own litter
    (a rabbit without herd-tracking rows has only that), a litter it is a parent of, or a death date. Legacy left
    many a dead rabbit without a death date, and the register's is_active column is not kept up.
    """
    since = date(year - 1, 1, 1)
    signs = HerdTracking.select(HerdTracking.individual).where(
        ht_not_voided(), HerdTracking.kind.in_(LIFE_SIGN_KINDS), HerdTracking.herd_tracking_date >= since
    )
    # the first birth row, voided ones too: a corrected birth date writes a new one (replace_birth_row)
    midnight = datetime.combine(since, datetime.min.time(), STOCKHOLM)  # created_at is a moment, not a day
    registered = (
        HerdTracking.select(HerdTracking.individual)
        .where(HerdTracking.kind == "BIRTH")
        .group_by(HerdTracking.individual)
        .having(fn.MIN(HerdTracking.created_at) >= midnight)
    )

    def litters(column):
        return Breeding.select(column).where(Breeding.birth_date >= since)

    return (
        Individual.id.in_(signs)
        | Individual.id.in_(registered)
        | Individual.breeding.in_(litters(Breeding.id))
        | Individual.id.in_(litters(Breeding.mother))
        | Individual.id.in_(litters(Breeding.father))
        | (Individual.death_date >= since)
    )


def _alive_on_list(row, last):
    """
    The list's death note (#420, Jonas 3A): without a year a death at any age, with one from that year. The
    statistics keep _alive_by_note's eight years, and the parent pickers too, so they are never narrower than the list.
    """
    note = (row["death_note"] or "").strip()
    if row["death_date"] is not None or not note:
        return True
    year = extract_death_year(note)
    return year is not None and last < date(year, 1, 1)


OLDER_YEARS = 8  # #541: the optional part's rabbits are at most this old on 31/12, the rules' age limit


def _young_enough(year):
    """#541: born on 31 December OLDER_YEARS years before `year` or later (a rabbit without a birth date is not)."""
    return Breeding.birth_date >= date(year - OLDER_YEARS, 12, 31)


def _listed_5_2(herd, last, rule=None):
    """
    Spec 5.2's list for `herd` on `last` (31 December), with innehav's filters: H holds the rabbit then, it has a
    certificate (an empty paper number is none), is not voided, and is not dead on `last` by date or note
    (_alive_on_list). It was also seen in the year or the year before (_seen_since_year_before), or meets `rule` in
    its place (_older_5_2).
    """
    in_herd = HerdTracking.select(HerdTracking.individual).where(HerdTracking.herd == herd.id)
    # Limited to the rabbits that were ever in H before the window function runs, as innehav limits to the genebank.
    holder = latest_ht_per_individual(as_of=last).where(HerdTracking.individual.in_(in_herd)).alias("holder")
    rows = (
        Individual.select(Individual.id, Individual.death_date, Individual.death_note, Breeding.birth_date)
        .join(holder, on=((holder.c.i_id == Individual.id) & (holder.c.rank == 1)))
        .switch(Individual)
        .join(Breeding, JOIN.LEFT_OUTER, on=(Individual.breeding == Breeding.id))
        .where(
            holder.c.herd == herd.id,
            not_voided(),
            (Individual.certificate.is_null(False) & (Individual.certificate != ""))
            | Individual.digital_certificate.is_null(False),
            Individual.death_date.is_null() | (Individual.death_date > last),
            _seen_since_year_before(last.year) if rule is None else rule,
        )
    )
    return {row["id"] for row in rows.dicts() if _alive_on_list(row, last)}


def _older_5_2(herd, last, listed):
    """
    #541, the list's optional part: rabbits that pass the list's other filters but were not seen since the year before
    (not in `listed`, _listed_5_2's set), at most OLDER_YEARS old on `last`. The register does not know whether they
    live, so the member may answer them but need not.
    """
    return _listed_5_2(herd, last, _young_enough(last.year)) - listed


def _year_sales(herd, year):
    return HerdTracking.select().where(
        HerdTracking.from_herd == herd.id,
        HerdTracking.kind == "TRANSFER",
        ht_not_voided(),
        HerdTracking.herd_tracking_date.between(date(year, 1, 1), date(year, 12, 31)),
    )


def _listed_or_sold(herd, year, listed):
    sold = _year_sales(herd, year).select(HerdTracking.individual).distinct()
    return set(listed) | {rabbit for (rabbit,) in sold.tuples()}


def _death_known(individual_id, death):
    """report_list's death_day_known and death_month_known for the rabbit's death `death` (None: none shown)."""
    precision = DAY if death is None else death_precision(individual_id)
    return {"death_day_known": precision == DAY, "death_month_known": precision >= MONTH}


def report_list(herd, year, report=None):
    """
    ReportView.rabbits, sorted on number: the 5.2 list plus every rabbit in the report's latest submission (D3b).
    Only rows outside the report's own operations make a rabbit "redan_rapporterad" (an active ATTESTATION dated
    31/12 in H) or "via_flytt" (an active life sign after 31/12, the first of them in `later`). `kopt` is the
    latest active TRANSFER into H dated in the year: its date and the seller herd (Task 5).
    """
    last = date(year, 12, 31)
    listed = _listed_5_2(herd, last)
    older = _older_5_2(herd, last, listed)  # #541: shown apart, answered or not as the member likes
    ids, written = listed | older, {}
    if report is not None:
        submissions = _submissions(report)
        written = {str(op): submission.data for submission in submissions for op in submission.operation_ids}
        ids |= {int(key) for key in (submissions[-1].data.get("rabbits") or {})} if submissions else set()
    ops = set(written)
    rabbits = (
        Individual.select(
            Individual.id,
            Individual.number,
            Individual.name,
            Individual.sex,
            Individual.castration_date,
            Individual.death_date,
            Color.name.alias("color"),
            Breeding.birth_date,
        )
        .join(Breeding, JOIN.LEFT_OUTER, on=(Individual.breeding == Breeding.id))
        .switch(Individual)
        .join(Color, JOIN.LEFT_OUTER, on=(Individual.color == Color.id))
        .where(Individual.id.in_(sorted(ids)))
        .order_by(Individual.number)
    )
    rows = {}
    for rabbit in rabbits.dicts():
        birth, castration, death = rabbit["birth_date"], rabbit["castration_date"], rabbit["death_date"]
        rows[rabbit["id"]] = {
            "id": rabbit["id"],
            "number": rabbit["number"],
            "name": rabbit["name"],
            "sex": rabbit["sex"],
            "color": rabbit["color"],
            "birth_date": _iso(birth),
            "castrated": rabbit["sex"] == "eunuch" or (castration is not None and castration <= last),
            "adult": birth is None or birth < date(year, 1, 1),
            "last_reported": None,
            "death_date": _iso(death) if death is not None and death > last else None,
            # a report's death without its day shows its month, without its month its year (5.3, #167)
            **_death_known(rabbit["id"], death if death is not None and death > last else None),
            "state": "att_valja",
            "later": None,
            "kopt": None,
            "frivillig": rabbit["id"] in older,
        }
    signs = (
        HerdTracking.select(
            HerdTracking.individual,
            HerdTracking.herd,
            HerdTracking.kind,
            HerdTracking.herd_tracking_date,
            HerdTracking.operation_id,
        )
        .where(
            HerdTracking.individual.in_(sorted(rows)),
            ht_not_voided(),
            (HerdTracking.kind == "ATTESTATION")
            | (HerdTracking.kind.in_(LIFE_SIGN_KINDS) & (HerdTracking.herd_tracking_date > last)),
        )
        .order_by(HerdTracking.herd_tracking_date, HerdTracking.id)
    )
    for sign in signs.dicts():  # oldest first: the last attestation wins last_reported, the first later sign wins
        row, when = rows[sign["individual"]], sign["herd_tracking_date"]
        if sign["kind"] == "ATTESTATION":
            row["last_reported"] = _iso(when)
        if str(sign["operation_id"]) in ops:
            continue
        if sign["kind"] == "ATTESTATION" and when == last and sign["herd"] == herd.id:
            row["state"], row["later"] = "redan_rapporterad", None
        elif when > last and row["state"] == "att_valja":
            row["state"], row["later"] = "via_flytt", {"kind": sign["kind"], "date": _iso(when)}
    Seller = Herd.alias()
    bought = (
        HerdTracking.select(HerdTracking.individual, HerdTracking.herd_tracking_date, Seller.herd.alias("fran"))
        .join(Seller, JOIN.LEFT_OUTER, on=(HerdTracking.from_herd == Seller.id))
        .where(
            HerdTracking.individual.in_(sorted(rows)),
            HerdTracking.herd == herd.id,
            HerdTracking.kind == "TRANSFER",
            ht_not_voided(),
            HerdTracking.herd_tracking_date.between(date(year, 1, 1), last),
        )
        .order_by(HerdTracking.herd_tracking_date, HerdTracking.id)
    )
    for row in bought.dicts():  # oldest first: the latest purchase wins
        rows[row["individual"]]["kopt"] = {"datum": _iso(row["herd_tracking_date"]), "fran": row["fran"]}
    return list(rows.values())


PRIVATE_KEYS = ("matrikel", "kopare")  # never stored in a draft, at any depth under `form`


def _has_private(value):
    """A non-null matrikel or kopare anywhere inside `value` (a null is only stripped)."""
    if isinstance(value, dict):
        return any((k in PRIVATE_KEYS and v is not None) or _has_private(v) for k, v in value.items())
    if isinstance(value, list):
        return any(_has_private(v) for v in value)
    return False


def _without_private(value):
    if isinstance(value, dict):
        return {k: _without_private(v) for k, v in value.items() if k not in PRIVATE_KEYS}
    if isinstance(value, list):
        return [_without_private(v) for v in value]
    return value


def _mark(buyer):
    """The stored form of "Nej": nothing but the answer and a reason from the fixed list, else {}."""
    if not is_not_recorded(buyer):
        return {}
    reason = buyer.get("no_proof_reason")
    known = isinstance(reason, str) and reason in NO_PROOF_REASONS
    return {"not_recorded": True} | ({"no_proof_reason": reason} if known else {})


def _without_marks(data, keys):
    """A draft's data, both copies, without "Nej" on the sales of `keys`: their sale got a buyer after Skicka."""

    def unmark(body):
        if not isinstance(body.get("rabbits"), dict):
            return body
        rabbits = dict(body["rabbits"])
        for key in keys & rabbits.keys():
            sald = rabbits[key].get("sald") if isinstance(rabbits[key], dict) else None
            if isinstance(sald, dict):
                kept = {k: v for k, v in sald.items() if k not in ("not_recorded", "no_proof_reason")}
                rabbits[key] = {**rabbits[key], "sald": kept}
        return {**body, "rabbits": rabbits}

    data = unmark(data)
    return {**data, "form": unmark(data["form"])} if isinstance(data.get("form"), dict) else data


def _with_marks(data):
    """
    #564: the submission's data with "Nej, såld utanför genbanken" on its sales, as the form's own draft has it, so
    Ändra and Dra tillbaka keep the answer. Stored beside the entries, which _entries reads back as parsed.
    """
    if not isinstance(data, dict) or "utan_kopare" not in data:
        return data
    marks = data["utan_kopare"]
    rabbits = {
        key: {**entry, "sald": entry["sald"] | marks[key]} if key in marks and entry.get("sald") else entry
        for key, entry in data["rabbits"].items()
    }
    return {k: v for k, v in data.items() if k != "utan_kopare"} | {"rabbits": rabbits}


def stored_body(body: dict) -> dict:
    """D10: the body without matrikel, every buyer (kopare), submission_key and revision; a copy, never mutated.
    The client's whole-form copy (`form`) is stripped the same way, at any depth."""
    stored = {key: value for key, value in body.items() if key not in ("matrikel", "submission_key", "revision")}
    if isinstance(body.get("rabbits"), dict):
        stored["rabbits"] = {
            key: {**entry, "sald": {k: v for k, v in entry["sald"].items() if k != "kopare"}}
            if isinstance(entry, dict) and isinstance(entry.get("sald"), dict)
            else entry
            for key, entry in body["rabbits"].items()
        }
    if "form" in body:
        stored["form"] = _without_private(body["form"])
    return stored


def _holds_private(body):
    """A matrikel or a buyer in the body or in its `form`: never stored in a draft (section 6)."""
    rabbits = body.get("rabbits")
    entries = rabbits.values() if isinstance(rabbits, dict) else ()
    return (
        body.get("matrikel") is not None
        or _has_private(body.get("vantande"))
        or any(
            isinstance(entry, dict) and isinstance(entry.get("sald"), dict) and entry["sald"].get("kopare") is not None
            for entry in entries
        )
        or _has_private(body.get("form"))
    )


KEPT_KEYS = ("kopare_id", "fran_rapport")  # K1: a buyer kept across Dra tillbaka; only the server writes them


def _sale_outside(entry):
    """A body's or a form copy's entry that is a sale outside the genebank."""
    sald = entry.get("sald") if isinstance(entry, dict) else None
    return isinstance(sald, dict) and entry.get("val") == "sald" and sald.get("till") == "utanfor"


def _kept_claims(data):
    """K1: {rabbit (id as text): {"kopare_id", "fran_rapport"}} that the server wrote into a draft's body or form."""
    claims = {}
    for body in (data, data.get("form")):
        rabbits = body.get("rabbits") if isinstance(body, dict) else None
        for key, entry in rabbits.items() if isinstance(rabbits, dict) else ():
            sald = entry.get("sald") if isinstance(entry, dict) else None
            if isinstance(sald, dict) and sald.get("kopare_id") is not None:
                claims[key] = {k: sald.get(k) for k in KEPT_KEYS}
    return claims


def _with_kept(data, claims):
    """
    K1, FB6: a draft's data without any kept buyer the client sent, and with the server's `claims` on each rabbit whose
    sale outside the genebank is still there, in the body and in the form copy alike. The form decides when there is
    one, since the body leaves out a row still being filled in. Returns (data, the kept ids whose sale is gone).
    """
    judged = data["form"] if isinstance(data.get("form"), dict) else data
    rabbits = judged.get("rabbits") if isinstance(judged.get("rabbits"), dict) else {}
    held = {key: claim for key, claim in claims.items() if _sale_outside(rabbits.get(key))}

    def put(body):
        if not isinstance(body.get("rabbits"), dict):
            return body
        out = {}
        for key, entry in body["rabbits"].items():
            if isinstance(entry, dict) and isinstance(entry.get("sald"), dict):
                sald = {k: v for k, v in entry["sald"].items() if k not in KEPT_KEYS}
                entry = {**entry, "sald": sald | (held.get(key, {}) if _sale_outside(entry) else {})}
            out[key] = entry
        return {**body, "rabbits": out}

    data = put(data)
    data = {**data, "form": put(data["form"])} if isinstance(data.get("form"), dict) else data
    return data, {c["kopare_id"] for c in claims.values()} - {c["kopare_id"] for c in held.values()}


def _draft(herd, round_):
    return YearlyReportDraft.get_or_none((YearlyReportDraft.herd == herd.id) & (YearlyReportDraft.round == round_.id))


def _by(actor, user_field, code_field):
    """The columns that name who wrote: the account, or the link (step 3), never both."""
    code_id = getattr(actor, "access_code_id", None)
    return {user_field: None if code_id is not None else actor.id, code_field: code_id}


def draft_json(draft, user):
    """ReportView.draft; `own` says whether the asking user or link saved it last (P59b); user and code never match."""
    return {
        "data": draft.data,
        "updated_at": _iso(draft.updated_at),
        "submission_key": str(draft.submission_key) if draft.submission_key else None,
        "own": ("code", draft.updated_by_access_code_id) == actor_key(user)
        if draft.updated_by_access_code_id is not None
        else ("user", draft.updated_by_user_id) == actor_key(user),
    }


def require_open(round_, herd, access, day):
    """
    D11, P39c: the report is written on `day` only while the round is open, or after end_date by an editor or a
    helper on paper; otherwise a 409 with code rundan_stangd.
    """
    end = round_.end_date
    late_ok = access.editor or access.role == "helper"  # a helper's access always comes through the post
    # round_open on end_date itself: the genebank has activated the round and its dates are set
    late = late_ok and end is not None and day > end and round_open(round_, herd.genebank_id, end)
    if not (round_open(round_, herd.genebank_id, day) or late):
        raise ArsrapportError(409, "Rundan är inte öppen.", code="rundan_stangd")


def _without_registered(herd, data):
    """
    A draft's data without the sales the register already holds out of the herd and no report wrote: the sale
    dialog registered them (sell_now) and let go of the entry, which an old tab's autosave would bring back. A sale
    given without its day matches its month, as its made-up day moves with the clock.
    """
    judged = data["form"] if isinstance(data.get("form"), dict) else data
    rabbits = judged.get("rabbits") if isinstance(judged.get("rabbits"), dict) else {}
    sold = {
        key: entry["sald"]
        for key, entry in rabbits.items()
        if key.isdecimal()
        and isinstance(entry, dict)
        and entry.get("val") == "sald"
        and isinstance(entry.get("sald"), dict)
    }
    if not sold:
        return data
    rows = list(
        HerdTracking.select(HerdTracking, Herd)
        .join(Herd, on=(HerdTracking.herd == Herd.id))
        .where(
            HerdTracking.individual.in_([int(key) for key in sold]),
            HerdTracking.from_herd == herd.id,
            HerdTracking.kind == "TRANSFER",
            ht_not_voided(),
        )
    )
    owned = report_owners([row.operation_id for row in rows])

    def registered(key):
        sald = sold[key]
        return any(
            row.individual_id == int(key)
            and str(row.operation_id) not in owned
            and row.herd.herd == _sale_code(herd, sald.get("till"))
            and (row.herd_tracking_date.year, row.herd_tracking_date.month) == (sald.get("ar"), sald.get("manad"))
            and sald.get("dag") in (None, row.herd_tracking_date.day)
            for row in rows
        )

    for key in [key for key in sold if registered(key)]:
        data = _with_entry(data, key, {"val": None})
    return data


def save_draft(herd, round_, access, user, data, updated_at, submission_key, revision):
    """
    The herd's server draft (5.1), saved under the report's lock. `updated_at` is the version the client saw (None for a
    first save) and `revision` the report revision it started from (None when it saw no report). Every save needs the
    current report's revision, so a late autosave after Skicka (5.13) or a completion is refused; a stale version is a
    409 that carries the current draft and the report's revision. Only while the round is open, or after end_date for an
    editor or a helper on paper (D11, P39c); otherwise a 409 with code rundan_stangd. A kept buyer's id is the server's
    alone (K1): the client's is dropped, the stored one stays on a sale still outside the genebank, and goes with a
    cleared one.
    """
    require_open(round_, herd, access, today())
    if not isinstance(data, dict):
        raise ArsrapportError(400, "Utkastet ska vara ett objekt.")
    if "form" in data and not isinstance(data["form"], dict):
        raise ArsrapportError(400, "Utkastets formulärkopia ska vara ett objekt.")
    if _holds_private(data):
        raise ArsrapportError(400, "Utkastet sparar inte dina uppgifter eller köparens uppgifter.")
    stored = stored_body(data)
    if len(json.dumps(stored, ensure_ascii=False).encode()) > DRAFT_MAX_BYTES:
        raise ArsrapportError(400, "Utkastet är för stort.")
    with DB_PROXY.atomic():
        round_ = _lock_round(round_)  # first, as Skicka: a round closed meanwhile is read here
        lock_report(round_, herd)
        require_open(round_, herd, access, today())
        _recheck_access(access, user, herd)
        draft = _draft(herd, round_)
        report = current_report(herd, round_)
        current = report.revision if report else None
        listed = report_list(herd, round_.report_year, report)
        # As for ordinary rabbits, the form copy can hold a partly typed weight or death date.
        waiting_keys = set()
        for copy in (stored, stored.get("form") or {}):
            if "vantande" in copy:
                _waiting_choices(copy["vantande"])
                waiting_keys.update(copy["vantande"])
        if waiting_keys:
            _require_waiting(
                waiting_keys, _waiting_rabbits(herd, round_.report_year).keys() - {row["id"] for row in listed}
            )
        choosing = {str(row["id"]) for row in listed if row["state"] == "att_valja"}
        if report is not None and (submissions := _submissions(report)):
            # Skicka also accepts an unchanged submitted entry after a later event.
            choosing.update(submissions[-1].data.get("rabbits") or {})
        # After a buyback the rabbit is eligible again, but the draft still cannot replay the earlier sale.
        stored = _without_registered(herd, _pruned(stored, choosing))
        if access.source != "paper" and not _own_details(_main_member(herd), access, user):
            # #330: no one else leaves a membership choice for the main member to send, in either copy; a draft
            # without the key keeps its shape unless there is a choice to hold
            held = held_membership(report, stored.get("ending_genbank"))
            if "membership_after_end" in stored or held is not None:
                stored = {**stored, "membership_after_end": held}
            form = stored.get("form")
            if isinstance(form, dict):
                held = held_membership(report, form.get("ending"))
                if "membership" in form or held is not None:
                    stored = {**stored, "form": {**form, "membership": held}}
        stored, gone = _with_kept(stored, _kept_claims(draft.data) if draft is not None else {})
        if draft is None and updated_at is None and revision == current:
            try:
                with DB_PROXY.atomic():  # a savepoint: a racing first save leaves the transaction usable
                    return YearlyReportDraft.create(
                        herd=herd.id,
                        round=round_.id,
                        data=stored,
                        submission_key=submission_key,
                        updated_at=now().astimezone(timezone.utc),
                        **_by(user, "updated_by_user", "updated_by_access_code"),
                    )
            except IntegrityError:
                draft = _draft(herd, round_)
        elif draft is not None and draft.updated_at == updated_at and revision == current:
            # The version always moves on, also when the clock does not.
            draft.updated_at = max(now(), draft.updated_at + timedelta(microseconds=1)).astimezone(timezone.utc)
            draft.data, draft.submission_key = stored, submission_key
            for field, value in _by(user, "updated_by_user", "updated_by_access_code").items():
                setattr(draft, field, value)
            draft.save()
            try:
                drop_kept_buyers(gone, user, lock=True)  # FB6: a cleared sale takes its kept buyer now
            except QueueChanged as exc:
                raise ArsrapportError(409, QUEUE_CHANGED) from exc
            return draft
        if report is not None and draft is None:
            raise ArsrapportError(409, "Rapporten är redan inskickad.", draft=None)
        raise ArsrapportError(
            409,
            "Rapporten har ändrats på en annan enhet.",
            draft=draft_json(draft, user) if draft else None,
            revision=current,
        )


def _on_time(report, deadline):
    if report.on_time_override is not None:
        return report.on_time_override
    received = report.received_at
    return bool(received and deadline and received.astimezone(STOCKHOLM).date() <= deadline)


def on_time(report, round_):
    """i_tid: the manager's override if set, else the Stockholm date of received_at on or before the deadline."""
    return _on_time(report, round_.deadline)


def set_on_time(report, user, value):
    """
    The manager's "i tid" override (True, False, or None for the date's own answer), under Skicka's advisory lock;
    received_at is never touched, so the override holds after a later change (case 5). Returns the fresh row.
    """
    with DB_PROXY.atomic():
        lock_report(report.round, report.herd)
        report = YearlyHerdReport.get_or_none(
            (YearlyHerdReport.id == report.id) & (YearlyHerdReport.status == "submitted")
        )
        if report is None:
            raise ArsrapportError(409, "Rapporten har ändrats.")
        report.on_time_override, report.on_time_set_by = value, user.id
        report.save(only=[YearlyHerdReport.on_time_override, YearlyHerdReport.on_time_set_by])
    return report


def support_conditions(held, stat, report, deadline):
    """
    The four support conditions of one herd (spec 8): an uncastrated male and female among `held` (the herd's
    `innehav` rows), a litter with a kit born (`stat`), and the report in time. Castrated rabbits do not count.
    """
    breeders = {kanin.sex for kanin in held if not kanin.kastrerad}
    return {
        "hane": "male" in breeders,
        "hona": "female" in breeders,
        "kull": stat is not None and stat.kullar_med_ungar >= 1,
        "i_tid": report is not None and _on_time(report, deadline),
    }


def _pending_sales(last):
    """The rabbits with a pending sale proposal dated on or before `last`: they are no holding for the support."""
    query = SaleProposal.select(SaleProposal.individual).where(
        SaleProposal.state == "foreslagen", SaleProposal.sale_date <= last
    )
    return {proposal.individual_id for proposal in query}


def herd_conditions(herd, round_, report):
    """One herd's villkor: the same rule as the status view, read from the genebank's `innehav` and `statistik`."""
    year, genebank_id = round_.report_year, herd.genebank_id
    pending = _pending_sales(date(year, 12, 31))
    held = [kanin for kanin in innehav(genebank_id, year).get(herd.id, []) if kanin.individual_id not in pending]
    return support_conditions(held, statistik(genebank_id, year).get(herd.id), report, round_.deadline)


def withdraw_until(report, access):
    """
    An owner's, caretaker's or link's last instant for Dra tillbaka: the round's first submission (received_at, which a
    report after a withdrawal inherits) + 7 days, so withdrawing and sending again never restarts it; None for the
    others.
    """
    if access.role not in ("owner", "caretaker", "code"):
        return None
    return report.received_at + timedelta(days=WITHDRAW_DAYS)


def _receipt_data(data):
    """
    A submission's data for the link after its round closed (#302): without the membership choice, the reason, which
    may name a buyer, and what was answered about a buyer (the "Nej" beside a sale, _with_marks).
    """
    return {k: v for k, v in data.items() if k not in ("membership_after_end", "reason", "utan_kopare")}


def _report_json(report, round_, access, is_open):
    submissions = _submissions(report)
    shown = _receipt_data if access.read_only else _with_marks
    until = withdraw_until(report, access)
    if access.editor:
        can_withdraw = True
    else:
        can_withdraw = access.role != "helper" and is_open and until is not None and now() <= until
    return {
        "id": report.id,
        "status": report.status,
        "source": report.source,
        "revision": report.revision,
        "received_at": _iso(report.received_at),
        "report_date": _iso(report.report_date),
        "on_time": on_time(report, round_),
        "submitted": shown(submissions[-1].data) if submissions else None,
        "submission_id": submissions[-1].id if submissions else None,  # the receipt waits for a view this new
        # fråga 16, P39c: after end_date only an editor changes the report; the others read it
        "can_change": is_open or access.editor,
        "can_withdraw": can_withdraw,
        "withdraw_until": _iso(until),
        "not_stated": json.loads(report.data).get("not_stated") or [],
        "from_paper": from_paper(report),  # the receipt shows the day the form came, without a time
        # P9: the focused page for the rabbits a paper form left out (Å22), also after an answer by link
        "can_complete_missing": is_open and access.item is None and completable(report),
    }


def account_end(herd):
    """
    The herd's membership's account's last two digits ("12"): the only account data paper entry reads (fråga 34).
    "" is an account whose end is not shown (database.account_end), None no account.
    """
    number = herd.membership.bank_account_number if herd.membership_id else None
    return masked_account(number).removeprefix("••") if number else None


NOT_MAIN = "Huvudmedlemmen ändrar kontaktuppgifterna, kontot för stödet och svaret om Koharen."
# Jonas 2026-11-28 (#330): what becomes of the membership is the membership's own choice, as its details are (D1)
ENDS_MEMBERSHIP_MAIN_ONLY = "Bara huvudmedlemmen väljer vad som händer med medlemskapet."


def held_membership(report, ending):
    """#330: the membership choice anyone but the main member keeps: the submitted report's, none once the herd does
    not end. The paper form, which the member signed, is not held to it."""
    return json.loads(report.data).get("membership_after_end") if report is not None and ending else None


def _own_details(member, access, user):
    """
    D1 (5.11): who changes the herd's main member's details in the report: the link for the member its code was
    mailed to, logged in only the account linked to that member. Never the logged-in person's membership through a
    link, nor an owner, caretaker or manager who is someone else.
    """
    if member is None:
        return False
    if access.code is not None:
        return member.id == access.code.member_id
    return member.user_id is not None and member.user_id == getattr(user, "id", None)


def member_details(herd, report, access, user):
    """
    ReportView.member_details (5.11, D1): "main" with the main member's contact, Koharen answer (null when never
    answered) and the account's last four digits; "link" with the state of the report's changes from the link and
    no stored value; "paper" and "none" with nothing.
    """
    import utils.member_changes as member_changes  # pylint: disable=import-outside-toplevel  # it imports this module

    if access.item is not None:
        return {"mode": "paper"}
    if access.code is not None:
        return {"mode": "link", "changes": member_changes.report_changes(report)}
    member = _main_member(herd)  # read once: the member authorized is the member shown, with her own membership
    if not _own_details(member, access, user):
        return {"mode": "none"}
    membership = Membership.get_by_id(member.membership_id)
    # The answer, its text and its version from one row, in one read (set_consent writes the answer and the row
    # together): read apart, a withdrawal in between would pair the old answer with the new version, and Skicka
    # would write the withdrawn permission back (review round 3).
    latest = (
        PublicationConsentChange.select()
        .where(PublicationConsentChange.membership == membership.id)
        .order_by(PublicationConsentChange.id.desc())
        .first()
    )
    counts = latest is not None and latest.text_version in CONSENT_TEXT_VERSIONS and isinstance(latest.value, dict)
    # as stored_consent: an answer to an older text, or one given before the main member changed, is none
    consent = latest.value if counts and membership.id in counted_answers([membership.id]) else {}
    return {
        "mode": "main",
        "contact": {
            "address": membership.address or "",
            "postal_code": membership.postal_code or "",
            "city": membership.city or "",
            "phone": member.phone or "",
            "email": member.email or "",
        },
        "publicering": {"ja": consent.get("name") is True, "utom": [k for k in UTOM if consent.get(k) is not True]}
        if consent
        else None,
        "publicering_version": latest.id if latest is not None else None,
        "konto": shown_account(membership.bank_account_number),
    }


def shown_account(number):
    """
    The main member's own account as the report and the confirmation page show it (5.11): the last four digits,
    fewer for a short number, as database.account_end does (a plusgiro may have two). None without one.
    """
    digits = re.sub(r"\D", "", number or "")
    if not digits:
        return None
    return f"••••{digits[-4:]}" if len(digits) >= 8 else masked_account(number)


def report_litters(herd, year):
    """
    ReportView.litters: the herd's litters born in `year`, with the parents' names as the paper form has them;
    `preliminary` while the 6-week count is a guess.
    """
    Mother, Father = Individual.alias(), Individual.alias()
    litters = (
        Breeding.select(
            Breeding.id,
            Breeding.litter_number,
            Breeding.birth_date,
            Mother.number.alias("mother"),
            Mother.name.alias("mother_name"),
            Father.number.alias("father"),
            Father.name.alias("father_name"),
            Breeding.litter_size,
            Breeding.litter_size6w,
            Breeding.litter_size6w_preliminary.alias("preliminary"),
        )
        .join(Mother, JOIN.LEFT_OUTER, on=(Breeding.mother == Mother.id))
        .switch(Breeding)
        .join(Father, JOIN.LEFT_OUTER, on=(Breeding.father == Father.id))
        .where(Breeding.breeding_herd_id == herd.id, Breeding.birth_date.between(date(year, 1, 1), date(year, 12, 31)))
        .order_by(Breeding.birth_date, Breeding.id)
    )
    return [{**row, "birth_date": _iso(row["birth_date"])} for row in litters.dicts()]


def report_purchases(herd, year):
    """
    ReportView.kopta: the year's purchases into `herd`, also of rabbits sold on before 31 December, which the list's
    `kopt` leaves out: the number, name, day and seller's herd, nothing of the seller.
    """
    Seller = Herd.alias()
    rows = (
        HerdTracking.select(
            HerdTracking.individual.alias("individual_id"),
            Individual.number,
            Individual.name,
            HerdTracking.herd_tracking_date.alias("datum"),
            Seller.herd.alias("fran"),
        )
        .join(Individual, on=(HerdTracking.individual == Individual.id))
        .switch(HerdTracking)
        .join(Seller, JOIN.LEFT_OUTER, on=(HerdTracking.from_herd == Seller.id))
        .where(
            HerdTracking.herd == herd.id,
            HerdTracking.kind == "TRANSFER",
            ht_not_voided(),
            HerdTracking.herd_tracking_date.between(date(year, 1, 1), date(year, 12, 31)),
        )
        .order_by(HerdTracking.herd_tracking_date, HerdTracking.id)
    )
    return [{**row, "datum": _iso(row["datum"])} for row in rows.dicts()]


def buyer_herds(herd):
    """
    The sale dialog's picker behind the link (4a): the active herds of `herd`'s genebank, with the fields the
    logged-in owner's picker gets (individuals.genebank_herds_v2), and nothing more.
    """
    active = Herd.is_active == True  # noqa: E712
    rows = Herd.select().where(Herd.genebank == herd.genebank_id, active).order_by(Herd.herd)
    return [{"herd": row.herd, "herd_name": row.herd_name, "is_active": True} for row in rows]


def _forslag_json(report):
    """ReportView.forslag (5.9): the report's sale proposals not taken back, without the buyer."""
    if report is None:
        return []
    query = (
        SaleProposal.select(
            SaleProposal.individual.alias("individual_id"),
            Herd.herd.alias("to_herd"),
            SaleProposal.sale_date,
            SaleProposal.state,
        )
        .join(Herd, JOIN.LEFT_OUTER, on=(SaleProposal.to_herd == Herd.id))
        .where(SaleProposal.report == report.id, SaleProposal.state != "atertagen")
        .order_by(SaleProposal.id)
    )
    return [{**row, "sale_date": _iso(row["sale_date"])} for row in query.dicts()]


def _waiting_rabbits(herd, year, *, include_earlier=False):
    return _waiting_rabbits_by_herd([herd.id], year, herd.genebank_id, include_earlier=include_earlier).get(herd.id, {})


def _waiting_rabbits_by_herd(herd_ids, year, genebank_id, *, include_earlier=False):
    """Purchases still awaiting transfer, in the year (or through its end for litters)."""
    from utils.purchase_notice import open_notices  # pylint: disable=import-outside-toplevel

    first = date.min if include_earlier else date(year, 1, 1)
    last = date(year, 12, 31)
    sources = defaultdict(dict)
    for item in open_notices(herd_ids):
        data = item.ref_data
        sale_date = date.fromisoformat(data["date"])
        if first <= sale_date <= last:
            sources[data["individual_id"]][item.herd_id] = {
                "from": data["from_herd"],
                "source": "anmalan",
                "sale_date": sale_date,
            }
    requests = (
        SaleRequest.select(SaleRequest.individual, SaleRequest.to_herd, Herd.herd, SaleRequest.sale_date)
        .join(Herd, on=(SaleRequest.from_herd == Herd.id))
        .where(
            SaleRequest.to_herd.in_(herd_ids),
            SaleRequest.state == "vantar",
            SaleRequest.sale_date.between(first, last),
        )
    )
    for rabbit, buyer, seller, sale_date in requests.tuples():
        sources[rabbit][buyer] = {"from": seller, "source": "begaran", "sale_date": sale_date}
    if include_earlier:
        purchases = (
            _purchase_items(herd_ids, genebank_id)
            .join(InboxDocument)
            .where(InboxDocument.individual.is_null(False), InboxItem.ref_data["date"] <= last.isoformat())
            .select(InboxDocument.individual, InboxItem.herd, InboxItem.ref_data)
            .order_by(InboxItem.id)
        )
        for rabbit, buyer, data in purchases.tuples():
            sources[rabbit][buyer] = {
                "from": data["from_herd"],
                "source": "inskick",
                "sale_date": date.fromisoformat(data["date"]),
            }
    if not sources:
        return {}
    holder = (
        latest_ht_per_individual(distinct_on=True).where(HerdTracking.individual.in_(list(sources))).alias("holder")
    )
    rows = (
        Individual.select(
            Individual.id.alias("individual_id"),
            Herd.id.alias("holder_id"),
            Herd.herd.alias("holder_code"),
            Individual.number,
            Individual.name,
            Individual.sex,
            Individual.death_date,
            Breeding.birth_date,
        )
        .join(holder, JOIN.LEFT_OUTER, on=(holder.c.i_id == Individual.id))
        .join(Herd, on=(Herd.id == fn.COALESCE(holder.c.herd, Individual.origin_herd)))
        .switch(Individual)
        .join(Breeding, JOIN.LEFT_OUTER, on=(Breeding.id == Individual.breeding))
        .where(
            Individual.id.in_(list(sources)),
            Individual.origin_herd.in_(Herd.select(Herd.id).where(Herd.genebank == genebank_id)),
            Herd.genebank == genebank_id,
            not_voided(),
        )
        .order_by(Individual.number)
    )
    waiting = defaultdict(dict)
    for row in rows.dicts():
        rabbit = row["individual_id"]
        holder_id, holder_code = row.pop("holder_id"), row.pop("holder_code")
        for buyer, source in sources[rabbit].items():
            if buyer != holder_id and (source["source"] != "begaran" or source["from"] == holder_code):
                waiting[buyer][rabbit] = row | source
    return waiting


def _purchase_items(herd_ids, genebank_id):
    return InboxItem.select().where(
        InboxItem.herd.in_(herd_ids),
        InboxItem.genebank == genebank_id,
        InboxItem.kind == "upload",
        InboxItem.ref_type.is_null(),
        InboxItem.ref_id.is_null(),
        InboxItem.ref_data.contains_all("number", "from_herd", "date"),
        InboxItem.state.in_(inbox.OPEN_STATES),
    )


def _purchase_mother_row(item):
    return {"item_id": item.id, "number": item.ref_data["number"], "pending_registration": True}


def _bound_documents():
    return InboxDocument.select(InboxDocument.item, InboxDocument.individual).where(
        InboxDocument.individual.is_null(False)
    )


def pending_litters(herd, round_):
    """Offer Slutför for a birth here, or to open a correction case after a late transfer here."""
    pending = PendingLitter.select().where(PendingLitter.herd == herd, PendingLitter.round == round_)
    if not pending.exists():
        return []
    # Read purchases first so an approval between reads shows the new holder.
    waiting = _waiting_rabbits(herd, round_.report_year, include_earlier=True)
    purchases = _purchase_items([herd.id], herd.genebank_id).select(InboxItem.id)
    bound_items = {item for item, _ in _bound_documents().where(InboxDocument.item.in_(purchases)).tuples()}
    father = Individual.alias()
    holder = (
        HerdTracking.select(HerdTracking.herd)
        .where(HerdTracking.individual == PendingLitter.mother, ht_not_voided())
        .order_by(*ht_order_desc())
        .limit(1)
    )
    at_birth = holder.where(HerdTracking.herd_tracking_date <= PendingLitter.birth_date)
    rows = (
        pending.select(
            PendingLitter,
            Individual,
            father,
            InboxItem,
            Case(None, [(fn.EXISTS(at_birth), at_birth)], Individual.origin_herd).alias("birth_herd_id"),
            holder.alias("holder_id"),
        )
        .join(InboxItem, JOIN.LEFT_OUTER, on=(PendingLitter.mother_item == InboxItem.id))
        .join_from(PendingLitter, Individual, JOIN.LEFT_OUTER, on=(PendingLitter.mother == Individual.id))
        .join_from(PendingLitter, father, on=(PendingLitter.father == father.id))
        .order_by(PendingLitter.birth_date, PendingLitter.id)
    )
    kits = defaultdict(list)
    for item in inbox.kit_items(herd, year=round_.report_year).order_by(InboxItem.id):
        kit = item.ref_data[inbox.WAITING_KIT]
        kits[kit.get("pending_id")].append({key: kit[key] for key in ("number", "answer")})
    litters = []
    for row in rows:
        doe = row.mother
        if doe:
            mother = {"id": doe.id, "number": doe.number, "name": doe.name}
            state = "inaktuell"
            if not doe.voided and doe.sex == "female":
                if row.birth_herd_id is not None and herd.id in (row.birth_herd_id, row.holder_id):
                    state = "klar"
                elif doe.id in waiting:
                    state = "vantar"
        else:
            item = row.mother_item
            mother = _purchase_mother_row(item)
            state = "vantar" if item.state in inbox.OPEN_STATES and item.id not in bound_items else "inaktuell"
        litters.append(
            {
                "id": row.id,
                **({"ungar": kits[row.id]} if row.id in kits else {}),
                "mother": mother,
                "father": {"id": row.father_id, "number": row.father.number, "name": row.father.name},
                "birth_date": _iso(row.birth_date),
                "litter_size": row.litter_size,
                "litter_size6w": row.litter_size6w,
                "state": state,
            }
        )
    return litters


def _require_waiting(keys, waiting):
    if set(keys) - {str(rabbit) for rabbit in waiting}:
        raise _bad("vantande", "Kaninen är inte väntande för besättningen. Ladda om sidan.", code="vantande_andrade")


def report_view(herd, round_, access, user):
    """
    ReportView for the herd and the round's year, as `access` sees it. `read_only` (#302), the link after its round
    closed, gets what the receipt shows: no draft and nothing of the membership, the account, the contact details or
    a buyer, also masked. That view settles no purchase either: reading it writes nothing.
    """
    import utils.purchase_notice as purchase_notice  # pylint: disable=import-outside-toplevel  # it imports this module
    import utils.sale_request as sale_request  # pylint: disable=import-outside-toplevel  # it imports this module

    year = round_.report_year
    first, last = date(year, 1, 1), date(year, 12, 31)
    activated = _activations(round_).where(YearlyReportRoundGenebank.genebank == herd.genebank_id).exists()
    is_open = round_open(round_, herd.genebank_id, today())
    report = current_report(herd, round_)
    draft = None if access.read_only else _draft(herd, round_)
    ToHerd = Herd.alias()
    # shortcut: a sale is found by from_herd, which older rows may lack; read the holder before it if they matter.
    sales = (
        HerdTracking.select(
            HerdTracking.id,
            HerdTracking.operation_id,
            HerdTracking.individual.alias("individual_id"),
            Individual.number,
            Individual.name,
            ToHerd.herd.alias("to_herd"),
            HerdTracking.herd_tracking_date.alias("date"),
        )
        .join(Individual)
        .switch(HerdTracking)
        .join(ToHerd, on=(HerdTracking.herd == ToHerd.id))
        .where(
            HerdTracking.from_herd == herd.id,
            HerdTracking.kind == "TRANSFER",
            ht_not_voided(),
            HerdTracking.herd_tracking_date.between(first, last),
        )
        .order_by(HerdTracking.herd_tracking_date, HerdTracking.id)
    )
    others = Herd.select(Herd.herd).where(
        Herd.genebank == herd.genebank_id,
        Herd.is_active == True,  # noqa: E712
        Herd.id != herd.id,
        Herd.herd.not_in(OUTSIDE_GENEBANK_HERDS),
    )
    # 5.7: the membership choices are hidden when the main member's membership has another active herd
    other_active = (
        not access.read_only
        and herd.membership_id is not None
        and Herd.select()
        .where(Herd.membership == herd.membership_id, Herd.id != herd.id, Herd.is_active == True)  # noqa: E712
        .exists()
    )
    item = access.item
    rabbits = {row["id"]: row for row in report_list(herd, year, report)}
    if access.read_only:  # what happened after 31 December may be after the closing: the receipt needs none of it
        for row in rabbits.values():
            row |= {"state": "att_valja", "later": None, "last_reported": None}
            row |= {"death_date": None, "death_day_known": True, "death_month_known": True}
    ops = report_ops(report) if report else set()
    removed, removed_dates = _removed_buyers(herd, round_, [] if access.read_only else list(rabbits), ops)
    for rabbit, dates in removed_dates.items():
        rabbits[rabbit]["removed_buyer_dates"] = sorted(day.isoformat() for day in dates)
    for rabbit in removed:
        rabbits[rabbit]["buyer_removed"] = True
    for rabbit, count in rabbit_photo.counts(rabbits).items():
        rabbits[rabbit]["photos"] = count
    moved = {  # a sale after 31 December keeps the rabbit on the list, counted by its move (via_flytt)
        rabbit for rabbit, row in rabbits.items() if row["state"] == "via_flytt" and row["later"]["kind"] == "TRANSFER"
    }
    later_sales = (
        HerdTracking.select(
            HerdTracking.id,
            HerdTracking.individual,
            Herd.herd,
            HerdTracking.herd_tracking_date,
            HerdTracking.operation_id,
        )
        .join(Herd, on=(HerdTracking.herd == Herd.id))
        .where(
            HerdTracking.individual.in_(sorted(moved)),
            HerdTracking.from_herd == herd.id,
            HerdTracking.kind == "TRANSFER",
            ht_not_voided(),
            HerdTracking.herd_tracking_date > last,
        )
    )
    # the sale the row shows (`later`, its first move): a buyback and a resale after it are not that one
    shown = {}
    for row_id, rabbit, to, day, op in later_sales.order_by(HerdTracking.herd_tracking_date, HerdTracking.id).tuples():
        if rabbit not in shown and _iso(day) == rabbits[rabbit]["later"]["date"]:
            shown[rabbit] = (row_id, to, op)
    dialog = month_only([op for _, _, op in shown.values()])
    for rabbit, (_, _, op) in shown.items():  # a sale the dialog gave without its day shows its month (5.3)
        rabbits[rabbit]["later"] = {**rabbits[rabbit]["later"], "day_known": str(op) not in dialog}
    later_sales = {row_id: (rabbit, to) for rabbit, (row_id, to, _) in shown.items()}
    sales = list(sales.dicts())  # one read: each sale's label and its Ångra come from the same row
    undo = _undoable(user, access, [row["id"] for row in sales] + list(later_sales))
    for row_id, (rabbit, to) in later_sales.items():  # `undo_to`: the buyer's herd, for Ångra's question
        rabbits[rabbit] |= {"undo": row_id if row_id in undo else None, "undo_to": to}
    claims = _kept_claims(draft.data) if draft and access.can_sell else {}
    if (ops or claims) and not access.read_only:
        dates = HerdTracking.select(
            HerdTracking.individual, HerdTracking.herd_tracking_date, HerdTracking.voided_at
        ).where(
            HerdTracking.individual.in_(list(rabbits)),
            HerdTracking.kind == "TRANSFER",
            HerdTracking.holder_contact.is_null(False),
            (ht_not_voided() & HerdTracking.operation_id.in_(sorted(ops)))
            | (
                HerdTracking.voided_at.is_null(False)
                & HerdTracking.holder_contact.in_([claim["kopare_id"] for claim in claims.values()])
            ),
        )
        for sale in dates:
            key = "registered_buyer_date" if sale.voided_at is None else "kept_buyer_date"
            rabbits[sale.individual_id][key] = _iso(sale.herd_tracking_date)
    # settle registered purchases before listing waiting rabbits
    notices = [] if access.read_only else purchase_notice.report_notices(herd, round_, access)
    requests = [] if access.read_only else sale_request.report_requests(herd, year)
    report_json = _report_json(report, round_, access, is_open) if report else None
    submitted = (report_json or {}).get("submitted") or {}
    data = draft.data if draft else submitted
    if access.code is not None:
        for rabbit in _locked_sales(report, submitted, ops) & rabbits.keys():
            rabbits[rabbit]["sale_locked"] = True
    # The document binding identifies the kit even if its registered number differs from the paper.
    original = InboxDocument.alias()
    first_document = original.select(original.id).where(original.item == InboxItem.id).order_by(original.id).limit(1)
    kit_answers = {}
    kit_rows = (
        inbox.kit_items(herd, year=year)
        .join(InboxDocument)
        .where(InboxDocument.id == first_document, InboxDocument.individual.in_(list(rabbits)))
        .select(InboxDocument.individual, InboxItem.ref_data)
    )
    for rabbit, ref in kit_rows.tuples():
        kit = ref[inbox.WAITING_KIT]
        if kit["answer"] == "kvar":
            kit_answers[str(rabbit)] = {"val": "kvar", "vikt": kit["weight"]}
        elif kit.get("sold_on") and kit.get("buyer_herd"):
            sold = date.fromisoformat(kit["sold_on"])
            kit_answers[str(rabbit)] = {
                "val": "sald",
                "sald": {"till": kit["buyer_herd"], "ar": sold.year, "manad": sold.month, "dag": sold.day},
            }
    answers = kit_answers | data.get("vantande", submitted.get("vantande", {}))
    own_answers = data.get("rabbits")
    for rabbit, row in rabbits.items():
        key = str(rabbit)
        if access.read_only or key not in answers or row["state"] != "att_valja":
            continue
        own = own_answers.get(key) if isinstance(own_answers, dict) else None
        sent = (submitted.get("rabbits") or {}).get(key) or {}
        if not (isinstance(own, dict) and own.get("val")) and not sent.get("val"):
            row["svar"] = answers[key]
    waiting = {} if access.read_only else _waiting_rabbits(herd, year)
    draft_view = draft_json(draft, user) if draft else None
    if draft_view:
        # Keep answers that can still prefill an ordinary row after the purchase.
        eligible = {str(i) for i in waiting.keys() | rabbits.keys()}
        data = draft_view["data"]
        for copy in (data, data.get("form") or {}):
            if "vantande" in copy:
                copy["vantande"] = {key: answer for key, answer in copy["vantande"].items() if key in eligible}
    return {
        "herd": {
            "id": herd.id,
            "herd": herd.herd,
            "name": herd.herd_name,
            "genebank_id": herd.genebank_id,
            "genebank": herd.genebank.name,
        },
        "year": year,
        "round": {**{key: _iso(getattr(round_, key)) for key in DATE_FIELDS}, "activated": activated, "open": is_open},
        "access": access.role,
        "source": access.source,
        "read_only": access.read_only,
        "can_sell": access.can_sell,
        "other_active_herd": other_active,
        "rabbits": list(rabbits.values()),
        "litters": report_litters(herd, year),
        "vantande_kullar": pending_litters(herd, round_),
        "kopta": report_purchases(herd, year),
        "sales": [
            {**sale, "undo": row["id"] if row["id"] in undo else None}
            for sale, row in zip(_sales_json(report, sales), sales, strict=True)
        ],
        "forslag": _forslag_json(report),
        "kopanmalningar": notices,
        "kopbegaranden": requests,
        "vantande": [
            {key: value for key, value in row.items() if key not in ("birth_date", "death_date", "sale_date")}
            | {"svar": answers.get(str(rabbit))}
            for rabbit, row in waiting.items()
            if rabbit not in rabbits
        ],
        "arenden": purchase_notice.report_cases(herd, year),  # after the closing above (S8)
        "herds": [] if access.code else sorted(row.herd for row in others),  # a link sees no other herd
        "report": {**report_json, "villkor": herd_conditions(herd, round_, report)} if report else None,
        "draft": draft_view,
        "member_details": member_details(herd, report, access, user),
        "item": {
            "id": item.id,
            "received_at": _iso(item.received_at),
            "state": item.state,
            "account_end": account_end(herd),
        }
        if item
        else None,
    }


def month_only(op_ids):
    """The sales among `op_ids` (operation ids) that the report's sale dialog registered without their day (5.3)."""
    rows = IndividualCommand.select(IndividualCommand.operation_id).where(
        IndividualCommand.operation_id.in_([str(op) for op in op_ids]),
        IndividualCommand.after.contains({"month_only": True}),
    )
    return {str(op) for (op,) in rows.tuples()} if op_ids else set()


def _locked_sales(report, submitted, ops):
    """
    The rabbits whose sale in the report the link may not change (FB5): the register's latest sale from the herd was
    not reported through a link, and no proposal waits. One undone since is the link's to report again.
    """
    sold = {int(key) for key, entry in (submitted.get("rabbits") or {}).items() if (entry or {}).get("val") == "sald"}
    if not sold:
        return set()
    sales = HerdTracking.select().where(
        HerdTracking.individual.in_(sold),
        HerdTracking.kind.in_(("TRANSFER", "CORRECTION")),
        HerdTracking.from_herd == report.herd_id,
        ht_not_voided(),
    )
    latest = {row.individual_id: row for row in sorted(sales, key=ht_sort_key)}
    waiting = {rabbit for rabbit, proposal in _proposals(report).items() if proposal.state == "foreslagen"}
    proven = _proven_sales([row.id for row in latest.values()])
    others = {
        rabbit
        for rabbit, row in latest.items()
        if str(row.operation_id) not in ops or row.access_code_id is None or row.id in proven
    }
    return others - waiting


def _proven_sales(row_ids):
    """
    The sales among `row_ids` that a manager has linked a proof to. The manager may have added the buyer from it, on
    the link's own row (attach_buyer), so the link may no longer change the sale.
    """
    found = set()
    for place in (InboxDocument.herd_tracking_id, InboxDocument.second_herd_tracking_id):
        found |= {row_id for (row_id,) in InboxDocument.select(place).where(place.in_(row_ids)).tuples()}
    return found


def _undoable(user, access, row_ids):
    """
    The sales among `row_ids` (TRANSFER rows) that the viewer may undo now as the seller does on the rabbit page
    (sale_undo_denial): their own, the rabbit's latest row, within SALE_UNDO_WINDOW. Never a sale a report wrote
    (REPORT_ROW: Ändra changes it), never a link's, and not a manager's wider right, which the rabbit page keeps.
    """
    if access.code is not None or not row_ids:
        return set()
    rows = list(HerdTracking.select().where(HerdTracking.id.in_(row_ids)))
    owned = report_owners([row.operation_id for row in rows])
    undo = set()
    for row in rows:
        active = HerdTracking.select().where(HerdTracking.individual == row.individual_id, ht_not_voided())
        if str(row.operation_id) not in owned and sale_undo_denial(user, row, sorted(active, key=ht_sort_key)) is None:
            undo.add(row.id)
    return undo


def _sales_json(report, rows):
    """
    ReportView.sales: the sale `rows` with `day_known`, false for a sale the report gave without its day (5.3), whose
    date is made up: one a submission wrote (by its operation id) or an approved proposal's (by its row).
    """
    written, approved = {}, {}
    if report is not None:
        written = {str(op): submission.data for submission in _submissions(report) for op in submission.operation_ids}
        proposals = (
            SaleProposal.select(SaleProposal.herd_tracking_id, YearlyReportSubmission.data)
            .join(YearlyReportSubmission, on=(SaleProposal.submission == YearlyReportSubmission.id))
            .where(SaleProposal.report == report.id, SaleProposal.herd_tracking_id.is_null(False))
        )
        approved = dict(proposals.tuples())
    dialog = month_only([row["operation_id"] for row in rows])
    return [
        {
            "individual_id": row["individual_id"],
            "number": row["number"],
            "name": row["name"],
            "to_herd": row["to_herd"],
            "date": _iso(row["date"]),
            "day_known": str(row["operation_id"]) not in dialog
            and not dayless(
                written.get(str(row["operation_id"])) or approved.get(row["id"]), row["individual_id"], "sald"
            ),
        }
        for row in rows
    ]


def my_reports(user):
    """The rounds the genebanks of the user's own herds have activated, newest year first, with the report's status."""
    herds = list(
        Herd.select().where(Herd.id.in_(sorted(user.effective_herd_ids())), Herd.herd.not_in(OUTSIDE_GENEBANK_HERDS))
    )
    activations = list(
        YearlyReportRoundGenebank.select(YearlyReportRoundGenebank, YearlyReportRound)
        .join(YearlyReportRound)
        .where(YearlyReportRoundGenebank.genebank.in_(sorted({herd.genebank_id for herd in herds})))
    )
    submitted = {
        (report.herd_id, report.round_id)
        for report in YearlyHerdReport.select(YearlyHerdReport.herd, YearlyHerdReport.round).where(
            YearlyHerdReport.herd.in_([herd.id for herd in herds]), YearlyHerdReport.status == "submitted"
        )
    }
    day = today()
    form = InboxDocument.select(InboxDocument.item).where(InboxDocument.doc_type == "arsblankett")
    arrived = {  # a paper form on its way, as _row_states
        item.herd_id
        for item in InboxItem.select(InboxItem.herd).where(
            InboxItem.herd.in_([herd.id for herd in herds]),
            InboxItem.state.in_(inbox.OPEN_STATES),
            InboxItem.id.in_(form),
        )
    }
    reports = [
        {
            "herd": herd.herd,
            "year": row.round.report_year,
            "open": round_open(row.round, herd.genebank_id, day),
            "status": "submitted" if (herd.id, row.round_id) in submitted else None,
            # #565: the member still owes it: an active herd, nothing sent and no paper form in the queue
            "due": bool(herd.is_active) and (herd.id, row.round_id) not in submitted and herd.id not in arrived,
            "deadline": _iso(row.round.deadline),
            "end_date": _iso(row.round.end_date),
        }
        for herd in herds
        for row in activations
        if row.genebank_id == herd.genebank_id
    ]
    return sorted(reports, key=lambda report: (-report["year"], report["herd"]))


def _row_states(herds, round_):
    """Each herd's item, draft and e-mail facts in one query apiece, for status_view's state."""
    ids = [herd.id for herd in herds]
    form = InboxDocument.select(InboxDocument.item).where(InboxDocument.doc_type == "arsblankett")
    items = {}
    for item in (
        InboxItem.select(InboxItem.id, InboxItem.herd, InboxItem.state)
        .where(InboxItem.herd.in_(ids), InboxItem.state.in_(inbox.OPEN_STATES), InboxItem.id.in_(form))
        .order_by(InboxItem.id)
    ):
        kept = items.get(item.herd_id)
        if kept is None or (item.state == "vantar_uppfodare" and kept.state != "vantar_uppfodare"):
            items[item.herd_id] = item
    drafts = {
        draft.herd_id
        for draft in YearlyReportDraft.select(YearlyReportDraft.herd).where(
            YearlyReportDraft.round == round_.id, YearlyReportDraft.herd.in_(ids)
        )
    }
    emails = {}
    holders = (
        Member.select(Herd.id.alias("herd_id"), Member.email)
        .join(Herd, on=(Herd.membership == Member.membership))
        .where(Herd.id.in_(ids), Member.role == "huvudmedlem", Member.end_date.is_null(True))
        .order_by(Member.id)
    )
    for row in holders.dicts():  # the first main member, as inbox.herd_holder
        emails.setdefault(row["herd_id"], row["email"])
    return items, drafts, emails


_MAIL_INVITATION = {"sent": "skickad", "bounced": "studsade", "failed": "misslyckades"}


def _invitations(herds, round_):
    """
    Each herd's invitation state from its active code: `oppnad` once the link has been opened, else the state of the
    mail that carries it (`skickad`, `studsade`, `misslyckades`); a herd with no active code or no such mail is None.
    Only queued and sending invitation mail is still pending. An issued link may outlive its mail row.
    """
    codes = list(
        ReportAccessCode.select().where(
            ReportAccessCode.round == round_.id,
            ReportAccessCode.herd.in_([herd.id for herd in herds]),
        )
    )
    mail = {
        row.ref_id: row.status
        for row in MailMessage.select(MailMessage.ref_id, MailMessage.status)
        .where(
            MailMessage.ref_type == "access_code",
            MailMessage.ref_id.in_([code.id for code in codes]),
            MailMessage.kind.in_(("arsrapport.inbjudan", "arsrapport.ny_lank")),
        )
        .order_by(MailMessage.id)  # the newest mail of a code decides
    }
    states, links = {}, {}
    for code in codes:
        status = mail.get(code.id)
        state = "oppnad" if code.last_opened_at else _MAIL_INVITATION.get(status)
        if code.revoked_at is None:
            states[code.herd_id] = state
        if status in ("queued", "sending"):
            continue
        if code.revoked_at is None:
            links[code.herd_id] = "current"
        else:
            links.setdefault(code.herd_id, "revoked")
    return states, links


def _only_with(more, counted, villkor, stat, report, deadline):
    """The four support conditions fail as counted, and hold once the rabbits `more` count too."""
    return bool(
        more and not all(villkor.values()) and all(support_conditions(counted + more, stat, report, deadline).values())
    )


def _sale_flags(round_, reports):
    """
    The status view's sale flags per herd, from the submitted `reports` (herd id -> report) in three queries: pending
    proposals (5.14), the rabbits a rejection left to choose again, which its submission stores without a choice
    (FB3), and the moves into a herd of the round's year whose report does not answer them yet (FB4, #540,
    _purchases, _answers_purchase). Each submission holds every rabbit chosen so far, and a rejection's copies
    the latest, so only the buyer's own choice for the rabbit answers it (P3).
    """
    herd_of = {report.id: herd_id for herd_id, report in reports.items()}
    open_ = list(
        SaleProposal.select(SaleProposal.report, SaleProposal.state).where(
            SaleProposal.report.in_(list(herd_of)), SaleProposal.state.in_(("foreslagen", "avvisad"))
        )
    )
    waiting = Counter(herd_of[p.report_id] for p in open_ if p.state == "foreslagen")
    purchases = _purchases(round_, reports)
    rejected = {p.report_id for p in open_ if p.state == "avvisad"}
    wanted = sorted(rejected | {reports[p.herd_id].id for p in purchases})
    history = {}  # report id -> [(created_at, rabbits)], in the order written
    for submission in (
        YearlyReportSubmission.select(
            YearlyReportSubmission.report, YearlyReportSubmission.data, YearlyReportSubmission.created_at
        )
        .where(YearlyReportSubmission.report.in_(wanted))
        .order_by(YearlyReportSubmission.id)
    ):
        history.setdefault(submission.report_id, []).append(
            (submission.created_at, submission.data.get("rabbits") or {})
        )
    latest = {report_id: written[-1][1] for report_id, written in history.items()}
    again = {
        herd_of[report_id]: sorted(int(k) for k, e in rabbits.items() if isinstance(e, dict) and e.get("val") is None)
        for report_id, rabbits in latest.items()
        if report_id in rejected
    }
    bought = Counter(p.herd_id for p in purchases if not _answers_purchase(p, history.get(reports[p.herd_id].id, [])))
    return waiting, again, bought


def _purchases(round_, reports):
    """
    #540: the moves into the herds of `reports` that the round's year has: active TRANSFER rows dated in it, but not
    a rabbit that went on to another herd or was unpromoted since. A sale proposal's approval is one of them.
    """
    first, last = date(round_.report_year, 1, 1), date(round_.report_year, 12, 31)
    rows = list(
        HerdTracking.select(
            HerdTracking.id,
            HerdTracking.herd,
            HerdTracking.individual,
            HerdTracking.herd_tracking_date,
            HerdTracking.created_at,
            HerdTracking.operation_id,
        )
        .join(Individual)
        .where(
            HerdTracking.kind == "TRANSFER",
            HerdTracking.herd.in_(list(reports)),
            HerdTracking.herd_tracking_date.between(first, last),
            ht_not_voided(),
            ~Individual.voided,
        )
    )
    if not rows:
        return []
    # a rabbit the report can never list (no certificate, dead by 31/12) has nothing to answer
    ind = Individual.select(Individual.id, Individual.death_date, Individual.death_note, Breeding.birth_date)
    ind = ind.join(Breeding, JOIN.LEFT_OUTER, on=(Individual.breeding == Breeding.id)).where(
        Individual.id.in_({r.individual_id for r in rows}),
        (Individual.certificate.is_null(False) & (Individual.certificate != ""))
        | Individual.digital_certificate.is_null(False),
        Individual.death_date.is_null() | (Individual.death_date > last),
    )
    listable = {row["id"] for row in ind.dicts() if _alive_on_list(row, last)}
    attested = {  # counted at 31/12 already, by the report or by an entry outside it
        (herd_id, rabbit_id)
        for herd_id, rabbit_id in HerdTracking.select(HerdTracking.herd, HerdTracking.individual)
        .where(
            HerdTracking.kind == "ATTESTATION",
            HerdTracking.herd_tracking_date == last,
            HerdTracking.individual.in_([r.individual_id for r in rows]),
            ht_not_voided(),
        )
        .tuples()
    }
    rows = [r for r in rows if r.individual_id in listable and (r.herd_id, r.individual_id) not in attested]
    # a corrected row replaces its voided one in the same operation, through any number of corrections
    for r in rows:
        key, seen = (r.individual_id, r.herd_id, r.operation_id), 0
        while seen < 20:
            old = (
                HerdTracking.select(HerdTracking.created_at, HerdTracking.operation_id)
                .where(
                    HerdTracking.kind == "TRANSFER",
                    HerdTracking.individual == key[0],
                    HerdTracking.herd == key[1],
                    HerdTracking.voided_operation_id == key[2],
                )
                .order_by(HerdTracking.id)
                .first()
            )
            if old is None:
                break
            r.created_at = min(r.created_at, old.created_at)
            key, seen = (key[0], key[1], old.operation_id), seen + 1
    by_rabbit = {}
    for move in (
        HerdTracking.select(HerdTracking.id, HerdTracking.individual, HerdTracking.herd)
        .where(
            HerdTracking.individual.in_({r.individual_id for r in rows}),
            HerdTracking.kind.in_(("BIRTH", "TRANSFER", "CORRECTION")),
            ht_not_voided(),
        )
        .order_by(*ht_order_desc())
    ):
        by_rabbit.setdefault(move.individual_id, []).append(move)

    def held(r):
        """Nothing after `r` in the register's order names another herd (a resale, or a correction into another)."""
        for move in by_rabbit[r.individual_id]:
            if move.id == r.id:
                return True
            if move.herd_id != r.herd_id:
                return False
        return False

    return [r for r in rows if held(r)]


def _answers_purchase(purchase, history):
    """
    FB4, Codex round 2: the buyer's report answers an approved purchase when its entry for the rabbit was last
    changed by a submission after the approval, and covers 31/12 from the purchase on: kvar, or a death or a sale on
    or after the purchase date. An older answer, such as the rabbit's own sale before it was bought back, never does.
    """
    key = str(purchase.individual_id)
    raw = history[-1][1].get(key) if history else None
    entry = _entry(key, raw) if isinstance(raw, dict) else None
    if entry is None or entry.val not in ("kvar", "dod", "sald"):
        return False
    written = history[-1][0]
    for at, rabbits in reversed(history):  # back to the submission that changed it (a rejection's copies it)
        if not isinstance(rabbits.get(key), dict) or _entry(key, rabbits[key]) != entry:
            break
        written = at
    if written <= purchase.created_at:
        return False
    when = entry.dod or entry.sald
    return entry.val == "kvar" or partial_date(when["ar"], when["manad"], when["dag"], today()) >= coerce_date(
        purchase.herd_tracking_date
    )


def _reminder_json(row):
    """The herd's latest reminder that went or may still go; one the queue cancelled as obsolete is left out."""
    if row is None:
        return None
    return {"queued_at": _iso(row.created_at), "sent_at": _iso(row.sent_at), "status": row.status}


def status_view(round_, genebank_id, with_phone=False):
    """
    StatusView (5.14): a row per active herd of the genebank, and per herd with any report in the round (a withdrawn
    one too), with its state (the first that holds of STATES), the support conditions and the register statistics.
    A fixed number of queries however many herds there are. `with_phone` adds the main member's phone to each row
    (`telefon`, null without one); without it the key is absent.
    """
    import utils.arsrapport_remind as remind  # pylint: disable=import-outside-toplevel  # they import this module
    import utils.member_changes as member_changes  # pylint: disable=import-outside-toplevel  # it imports this module
    import utils.purchase_notice as purchase_notice  # pylint: disable=import-outside-toplevel
    import utils.sale_request as sale_request  # pylint: disable=import-outside-toplevel

    year, last = round_.report_year, date(round_.report_year, 12, 31)
    in_round = list(
        YearlyHerdReport.select(YearlyHerdReport.id, YearlyHerdReport.herd, YearlyHerdReport.status)
        .join(Herd)
        .where(YearlyHerdReport.round == round_.id, Herd.genebank == genebank_id)
    )
    reports = {
        report.herd_id: report
        for report in YearlyHerdReport.select().where(
            YearlyHerdReport.id.in_([r.id for r in in_round if r.status == "submitted"])
        )
    }
    herds = list(
        Herd.select()
        .where(
            Herd.genebank == genebank_id,
            Herd.herd.not_in(OUTSIDE_GENEBANK_HERDS),
            (Herd.is_active == True) | Herd.id.in_({r.herd_id for r in in_round}),  # noqa: E712
        )
        .order_by(Herd.herd)
    )
    items, drafts, emails = _row_states(herds, round_)
    invitations, links = _invitations(herds, round_)
    reminded = {row.herd_id: row for row in filter(remind.counts, remind.reminders(round_, [h.id for h in herds]))}
    held, stats, pending = innehav(genebank_id, year), statistik(genebank_id, year), _pending_sales(last)
    data = {herd_id: json.loads(report.data) for herd_id, report in reports.items()}
    unstated = sorted({int(i) for body in data.values() for i in body.get("not_stated") or ()})
    waiting, again, bought = _sale_flags(round_, reports)
    herd_ids = [herd.id for herd in herds]
    notices = purchase_notice.unsettled(herd_ids, year)
    notices.update(sale_request.waiting_counts(herd_ids, year))  # #542: köpbegäran waiting too
    waiting_rabbits = _waiting_rabbits_by_herd(herd_ids, year, genebank_id)
    waiting_litters = dict(
        PendingLitter.select(PendingLitter.herd, fn.COUNT(PendingLitter.id))
        .where(PendingLitter.herd.in_(herd_ids), PendingLitter.round == round_)
        .group_by(PendingLitter.herd)
        .tuples()
    )
    changes = member_changes.status_flags(round_, herd_ids)
    new_accounts = member_changes.self_made_links(herds, round_.start_date)
    extra = {
        row.id: Kanin(
            row.id, SEXES.get(row.sex), row.sex == "eunuch" or bool(row.castration_date and row.castration_date <= last)
        )
        for row in Individual.select(Individual.id, Individual.sex, Individual.castration_date).where(
            Individual.id.in_(sorted({*unstated, *(i for ids in again.values() for i in ids)}))
        )
    }
    phones = {}
    if with_phone:
        for row in (  # the first main member, as in _row_states
            Member.select(Herd.id.alias("herd_id"), Member.phone)
            .join(Herd, on=(Herd.membership == Member.membership))
            .where(Herd.id.in_([h.id for h in herds]), Member.role == "huvudmedlem", Member.end_date.is_null(True))
            .order_by(Member.id)
            .dicts()
        ):
            phones.setdefault(row["herd_id"], row["phone"] or None)
    rows = []
    for herd in herds:
        report, body, item = reports.get(herd.id), data.get(herd.id, {}), items.get(herd.id)
        if report and body.get("ending_genbank"):
            state = "avslutar"
        elif report:
            state = "inskickad"
        elif item and item.state == "vantar_uppfodare":
            state = "blankett_vantar"
        elif item:
            state = "blankett_inkommen"
        elif herd.id in drafts:
            state = "paborjad"
        elif not emails.get(herd.id):
            state = "ingen_epost"
        else:
            state = "ej_rapporterad"
        counted = [kanin for kanin in held.get(herd.id, []) if kanin.individual_id not in pending]
        stat = stats.get(herd.id)
        villkor = support_conditions(counted, stat, report, round_.deadline)
        not_stated, choosing = body.get("not_stated") or [], again.get(herd.id, [])
        # U12 (ej angivna) and FB3 (a rejected sale to choose again): set when the four conditions hold only if
        # those rabbits are counted
        listed = {kanin.individual_id for kanin in counted} | pending
        more, chosen = ([extra[i] for i in ids if i in extra and i not in listed] for ids in (not_stated, choosing))
        facts = (counted, villkor, stat, report, round_.deadline)
        rows.append(
            {
                "herd": herd.herd,
                "herd_name": herd.herd_name,
                "state": state,
                "inbjudan": invitations.get(herd.id),
                "report_link": links.get(herd.id),
                "ingen_epost": not emails.get(herd.id),
                "needs_report": herd.is_active and report is None,  # Å5 and "Ej svarat" (P12)
                "last_reminder": _reminder_json(reminded.get(herd.id)),
                "source": report.source if report else None,
                "membership_after_end": body.get("membership_after_end"),
                "received_at": _iso(report.received_at) if report else None,
                "on_time_override": report.on_time_override if report else None,
                "inbox_item_id": (report.inbox_item_id if report else None) or (item.id if item else None),
                "flags": {
                    "ej_angivna": len(not_stated),
                    "ej_angivna_paverkar": _only_with(more, *facts),
                    "forsaljning_vantar": waiting[herd.id],
                    "forsaljning_avvisad": len(choosing),
                    "forsaljning_avvisad_paverkar": _only_with(chosen, *facts),
                    "kopt_efter_inskick": bought[herd.id],
                    "kop_anmalt": notices[herd.id],
                    "vantande_kaniner": len(waiting_rabbits.get(herd.id, {})),
                    "vantande_kullar": waiting_litters.get(herd.id, 0),
                    # #563: Ändra without a new Skicka; the draft is all there is of it
                    "oskickad_andring": report is not None and herd.id in drafts,
                    **changes.get(herd.id, member_changes.NO_CHANGES),
                    "nytt_konto": new_accounts.get(herd.id),  # the link's audit id (5.1)
                },
                "villkor": villkor,
                "statistik": {
                    "kullar": stat.kullar if stat else 0,
                    "ungar": stat.ungar if stat else 0,
                    "levande_6v": stat.levande_6v if stat else 0,
                    "preliminart": stat.preliminart if stat else False,
                    "honor": stat.honor if stat else 0,
                    "hanar": stat.hanar if stat else 0,
                },
                **({"telefon": phones.get(herd.id)} if with_phone else {}),
            }
        )
    counts = Counter(row["state"] for row in rows)
    return {
        "round": round_json(round_),
        "genebank_id": genebank_id,
        "activated": _activations(round_).where(YearlyReportRoundGenebank.genebank == genebank_id).exists(),
        "counts": {state: counts[state] for state in STATES},
        "rows": rows,
    }


# The submission (the plan's body shape; section 6 for `report`)

CHOICES = ("kvar", "dod", "sald", "ej_angiven")
BODY_KEYS = (
    "submission_key",
    "revision",
    "reason",
    "rabbits",
    "vantande",
    "ending_genbank",
    "membership_after_end",
    "health",
    "diseases",
    "defects",
    "message",
)
PAPER_KEYS = ("inbox_item_id", "received_on", "signed_on", "signed_on_confirmed", "matrikel")
PAPER_FIELDS = ("konto", "adress", "telefon", "epost", "publicering")  # the form's "Dina uppgifter"
MATRIKEL_PARTS = {"adress": ("address", "postal_code", "city"), "konto": ("typ", "clearing", "konto", "bank")}
UTOM = ("phone", "email", "address")  # the consent keys a Ja may leave out; the name never
CONSENT_LABELS = {"phone": "telefonnummer", "email": "e-postadress", "address": "postnummer och ort"}
ENTRY_KEYS = ("val", "vikt", "ej_vagd", "hull", "dod", "sald")
DISEASES = ("myxomatos", "rvhd", "koccidios", "annat")
TEXT_LIMITS = {
    "reason": 500,
    "anteckning": 500,
    "beskrivning": 500,
    "annat.namn": 100,
    "alder": 50,
    "ej_vagd": 200,
    "message": 2000,
}
_VIKT = re.compile(r"-?\d+(?:[.,]\d+)?")


@dataclass(frozen=True)
class RabbitEntry:
    individual_id: int
    val: str
    vikt: float | None
    ej_vagd: str | None
    hull: str | None
    dod: dict | None  # {ar, manad, dag, slaktad, anteckning}
    sald: dict | None  # {till, ar, manad, dag, kopare, kopare_id}: the buyer object, or a kept buyer's id (K1)


@dataclass(frozen=True)
class Submission:
    key: uuid.UUID | None
    revision: int | None
    reason: str | None
    rabbits: dict[int, RabbitEntry]
    report: dict  # yearlyherdreport.data (section 6); not_weighed and not_stated come from the rabbits
    paper: dict | None  # inbox_item_id, received_on, signed_on (None if unknown), matrikel
    matrikel: dict | None = None  # digital "Dina uppgifter" (5.11): the main member's own, or the link's


def _bad(field_, detail, **extra):
    return ArsrapportError(400, detail, field=field_, **extra)


def _is_int(value):
    return type(value) is int  # True is an int too


def _keys(value, allowed, field_):
    """`value` as an object without keys outside `allowed`."""
    if not isinstance(value, dict):
        raise _bad(field_, "Fältet ska vara ett objekt.")
    if unknown := sorted(map(str, set(value) - set(allowed))):
        raise _bad(field_, f"Okända fält: {', '.join(unknown)}.")
    return value


def _text(value, field_):
    """Free text, stripped, within its limit and without phone numbers or e-mail addresses; blank is None."""
    if value is None:
        return None
    if not isinstance(value, str):
        raise _bad(field_, "Fältet ska vara text.")
    value = value.strip()
    if len(value) > TEXT_LIMITS[field_]:
        raise _bad(field_, f"Texten får vara högst {TEXT_LIMITS[field_]} tecken.")
    try:
        reject_contact_details(value)
    except HerdTrackingInvalid as exc:
        raise _bad(field_, "Skriv inga telefonnummer eller e-postadresser här.") from exc
    return value or None


def _vikt(value):
    """D17: "2,8", "2.8" or a number, as a float; its range is check's (vikt_ogiltig)."""
    if value is None or value == "":
        return None
    if isinstance(value, str) and _VIKT.fullmatch(value.strip()):  # float() alone takes "nan" and "1e3"
        return float(value.strip().replace(",", "."))
    if isinstance(value, (int, float)) and not isinstance(value, bool) and abs(value) < 1e6:  # not nan, inf, 10**400
        return float(value)
    raise _bad("vikt", "Ange vikten i kilo, till exempel 2,8.")


def _month(value, field_, extra, year_only=False):
    """
    {ar, manad|null, dag|null} of a real date, the day optional (5.3), and the month too when `year_only` (a death,
    #167: then the day goes with it); the keys of `extra` are the caller's.
    """
    value = _keys(value, ("ar", "manad", "dag", *extra), field_)
    ar, manad, dag = value.get("ar"), value.get("manad"), value.get("dag")
    try:
        if not (_is_int(ar) and (dag is None or _is_int(dag))):
            raise ValueError
        if manad is None and year_only and dag is None:
            date(ar, 1, 1)
        elif not _is_int(manad):
            raise ValueError
        else:
            date(ar, manad, 1 if dag is None else dag)
    except (ValueError, OverflowError) as exc:
        if year_only:
            raise _bad(field_, "Ange året, och månaden och dagen om de är kända.") from exc
        raise _bad(field_, "Ange år och månad, och dagen om den är känd.") from exc
    return {"ar": ar, "manad": manad, "dag": dag}


def _entry(key, raw):
    """
    One rabbit's answer, or None without a choice: the body's and a stored submission's alike (P39a). A refusal
    carries the rabbit's id, so the form can point at its row.
    """
    if not (isinstance(key, str) and key.isdecimal()):
        raise _bad("rabbits", "Ange kaninerna med sitt id.")
    try:
        return _answer(key, raw)
    except ArsrapportError as exc:
        exc.extra.setdefault("individual_id", int(key))
        raise


def _answer(key, raw):
    raw = _keys(raw, ENTRY_KEYS, "rabbits")
    val, hull = raw.get("val"), raw.get("hull")
    if val is None:
        return None
    if val not in CHOICES:
        raise _bad("val", "Välj Finns kvar, Död eller Såld.")
    if hull not in (None, "low", "normal", "high"):
        raise _bad("hull", "Hullet är mager, normal eller fet.")
    dod = sald = None  # the details of another choice are left behind
    if val == "dod":
        dod = _month(raw.get("dod"), "dod", ("slaktad", "anteckning"), year_only=True)
        slaktad = raw["dod"].get("slaktad", False)
        if not isinstance(slaktad, bool):
            raise _bad("dod", "Slaktad är ja eller nej.")
        dod |= {"slaktad": slaktad, "anteckning": _text(raw["dod"].get("anteckning"), "anteckning")}
    if val == "sald":
        # a stored submission names its proposal (forslag), a draft where its kept buyer came from (fran_rapport, read
        # from the server's draft): neither is part of the entry, so equal choices stay equal
        sald = _month(raw.get("sald"), "sald", ("till", "kopare", "forslag", *KEPT_KEYS))
        till, kopare, kopare_id = (raw["sald"].get(key) for key in ("till", "kopare", "kopare_id"))
        if not isinstance(till, str) or not till:
            raise _bad("sald", "Ange köparens besättning, eller utanför genbanken.")
        only_outside = "Köparens namn och ort anges bara vid försäljning utanför genbanken."
        if kopare is not None and (till != "utanfor" or not isinstance(kopare, dict)):
            raise _bad("kopare", only_outside)
        if kopare_id is not None and (till != "utanfor" or not _is_int(kopare_id)):
            raise _bad("kopare_id", only_outside)
        sald = {"till": till, **sald, "kopare": kopare, "kopare_id": kopare_id}
    return RabbitEntry(int(key), val, _vikt(raw.get("vikt")), _text(raw.get("ej_vagd"), "ej_vagd"), hull, dod, sald)


def _entries(rabbits):
    if not isinstance(rabbits, dict):
        raise _bad("rabbits", "Fältet ska vara ett objekt.")
    entries = (_entry(key, raw) for key, raw in rabbits.items())
    return {entry.individual_id: entry for entry in entries if entry is not None}


def _sent_entries(data):
    """
    The submission's entries as they were sent: _entries, with the buyer "Nej" back where `utan_kopare` marks it, so
    a resent or merged choice equals the stored one and keeps the mark (#564).
    """
    entries = _entries(data.get("rabbits") or {})
    for key, mark in (data.get("utan_kopare") or {}).items():
        entry = entries.get(int(key))
        if entry is not None and entry.sald is not None:
            entries[int(key)] = replace(entry, sald={**entry.sald, "kopare": mark})
    return entries


def _waiting_choices(raw):
    if not isinstance(raw, dict):
        raise _bad("vantande", "Fältet ska vara ett objekt.")
    for key, answer in raw.items():
        if not isinstance(key, str) or not key.isascii() or not key.isdecimal() or len(key) > 10 or key.startswith("0"):
            raise _bad("vantande", "Ange väntande kaniner med sitt id.")
        _keys(answer, ENTRY_KEYS, "vantande")
        if answer.get("val") not in ("kvar", "dod") or answer.get("sald") is not None:
            raise _bad("vantande", "Välj Finns kvar eller Död för en väntande kanin.")


def _diseases(value):
    diseases = {}
    for name, raw in _keys(value or {}, DISEASES, "diseases").items():
        raw = _keys(raw, ("namn", "antal", "alder") if name == "annat" else ("antal", "alder"), "diseases")
        antal = raw.get("antal")
        if not (_is_int(antal) and 0 <= antal <= 1000):
            raise _bad("antal", "Ange antalet som ett heltal från 0 till 1000.")
        diseases[name] = {"antal": antal, "alder": _text(raw.get("alder"), "alder")}
        if name == "annat":
            diseases[name] = {"namn": _text(raw.get("namn"), "annat.namn"), **diseases[name]}
    return diseases


def _defects(value):
    if not isinstance(value or [], list):
        raise _bad("defects", "Defekterna ska vara en lista.")
    defects = []
    for raw in value or []:
        raw = _keys(raw, ("individual_id", "beskrivning", "foto"), "defects")
        if not _is_int(raw.get("individual_id")) or raw.get("foto") is not None:  # D16: photos come in step 4
            raise _bad("defects", "Ange kaninen med sitt id, utan foto.")
        beskrivning = _text(raw.get("beskrivning"), "beskrivning")
        defects.append({"individual_id": raw["individual_id"], "beskrivning": beskrivning, "foto": None})
    return defects


def _day(value, field_):
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError) as exc:
        raise _bad(field_, "Ange datumet som ÅÅÅÅ-MM-DD.") from exc


def _paper(body):
    item_id = body.get("inbox_item_id")
    if not _is_int(item_id):
        raise _bad("inbox_item_id", "Ange posten som ett nummer.")
    received = _day(body.get("received_on"), "received_on")  # P40: required, the client always sends it
    signed = _day(body["signed_on"], "signed_on") if body.get("signed_on") is not None else None
    if signed is not None and signed > received:
        raise _bad("signed_on", "Blankettens datum kan inte vara senare än dagen den kom in.")
    signed = paper_signature(signed, received, body.get("signed_on_confirmed"))
    return {"inbox_item_id": item_id, "received_on": received, "signed_on": signed, "matrikel": _matrikel(body)}


def _matrikel(body, *, digital=False):
    """
    The form's "Dina uppgifter", its shape only: check refuses a bad value, so that the dry run lists it. A digital
    Koharen answer names the text it answers (`text_version`), as the profile's does.
    """
    value = body.get("matrikel")
    if value is None:
        return None
    texts = [_keys(value, PAPER_FIELDS, "matrikel").get(key) for key in ("telefon", "epost")]
    for name, parts in MATRIKEL_PARTS.items():
        if value.get(name) is not None:
            texts += _keys(value[name], parts, "matrikel").values()
    if any(text is not None and not isinstance(text, str) for text in texts):
        raise _bad("matrikel", "Fältet ska vara text.")
    if (answer := value.get("publicering")) is not None:
        _validate_publication(answer, digital=digital)
    return value


def _validate_publication(answer, *, digital):
    allowed = ("ja", "utom", "text_version", "version") if digital else ("ja", "utom")
    utom = _keys(answer, allowed, "matrikel").get("utom")
    if not isinstance(answer.get("ja"), bool) or not isinstance(utom, list) or not all(k in UTOM for k in utom):
        raise _bad("matrikel", "Svara Ja eller Nej om Koharen, och vid Ja vad som inte får stå med.")


def parse_submission(body: dict, *, paper: bool) -> Submission:
    """
    The submission body, or a 400 that names the field. It reads neither the database nor the clock, so equal
    bodies parse equal (D21). Free text passes reject_contact_details here, so that require_reason at write time
    never turns it into a 422 on some rabbit.
    """
    _keys(body, BODY_KEYS + (PAPER_KEYS if paper else ("matrikel",)), "body")
    try:
        key = uuid.UUID(body["submission_key"]) if body.get("submission_key") is not None else None
    except (AttributeError, TypeError, ValueError) as exc:
        raise _bad("submission_key", "Ange submission_key som ett UUID.") from exc
    revision = body.get("revision")
    if revision is not None and not _is_int(revision):
        raise _bad("revision", "Ange revisionen som ett heltal.")
    ending, membership, health = (body.get(k) for k in ("ending_genbank", "membership_after_end", "health"))
    if ending is not None and not isinstance(ending, bool):
        raise _bad("ending_genbank", "Fältet är ja eller nej.")
    if membership not in (None, "kvar_utan_genbank", "avsluta_medlemskap"):
        raise _bad("membership_after_end", "Välj vad som händer med medlemskapet.")
    if health not in (None, "inga", "ja"):
        raise _bad("health", "Välj Inga sjukdomsfall eller defekter, eller Ja.")
    rabbits = _entries(body.get("rabbits") or {})
    report = {
        "ending_genbank": bool(ending),
        "membership_after_end": membership,
        "not_weighed": {str(rabbit): entry.ej_vagd for rabbit, entry in rabbits.items() if entry.ej_vagd},
        "health": health,
        "diseases": _diseases(body.get("diseases")),
        "defects": _defects(body.get("defects")),
        "not_stated": sorted(rabbit for rabbit, entry in rabbits.items() if entry.val == "ej_angiven"),
        "message": _text(body.get("message"), "message") or "",
    }
    if raw := body.get("vantande", {}):  # absent when empty: a report without waiting rabbits stores as before
        _waiting_choices(raw)
        report["vantande"] = {str(rabbit): _draft_entry(entry, False) for rabbit, entry in _entries(raw).items()}
    reason = _text(body.get("reason"), "reason")
    matrikel = None if paper else _matrikel(body, digital=True)
    return Submission(key, revision, reason, rabbits, report, _paper(body) if paper else None, matrikel)


def partial_date(ar, manad, dag, on: date) -> date:
    """
    A death's or a sale's date (5.3): without the day, the month's last day, and without the month (a death, #167,
    Jonas 2026-12-05), the year's, or `on` when that is earlier.
    """
    if dag is not None:
        return date(ar, manad, dag)
    if manad is None:
        return min(date(ar, 12, 31), on)
    return min(date(ar, manad, calendar.monthrange(ar, manad)[1]), on)


# The effects on the register: what a submission wants, what the report wrote, and the difference (5.4, 8, D5)

RANK = {"death": 0, "transfer": 0, "weight": 1, "bodyfat": 1, "attest": 2}
ROW_KINDS = ("attest", "transfer")  # the effects that are herd-tracking rows


@dataclass(frozen=True)
class Effect:
    kind: str  # attest | death | transfer | weight | bodyfat
    date: date
    value: tuple  # attest (); death (death_date, butchered, note); transfer (herd_code,); weight (kg,); bodyfat (lvl,)
    ref: object = field(default=None, compare=False)  # current effects: ht id, operation id or measurement row id


def order(e: Effect, last: date) -> tuple:
    """
    The write order (5.4 point 3): by date, and on one day deaths and sales, then measurements, then the
    attestation. A rabbit's effects up to `last` thus come before those after it.
    """
    return (e.date, RANK[e.kind])


def _holder_on(individual_id, day, ops):
    """The herd holding the rabbit on `day` by its active rows outside `ops` (D3b), else its origin herd."""
    rows = (
        HerdTracking.select(HerdTracking.herd, HerdTracking.operation_id)
        .where(HerdTracking.individual == individual_id, ht_not_voided(), HerdTracking.herd_tracking_date <= day)
        .order_by(*ht_order_desc())
    )
    holder = next((row.herd_id for row in rows if str(row.operation_id) not in ops), None)
    return holder or Individual.select(Individual.origin_herd).where(Individual.id == individual_id).scalar()


DAY, MONTH, YEAR = 3, 2, 1  # how much of a death date is known: the parts of (year, month, day) that are real


def _report_answer(individual_id, op, key):
    """
    The latest answer of Död or Såld (`key` dod or sald) for the rabbit in the report that wrote `op`: a day added to
    the same date writes nothing new (diff), and an Ändra that left the rabbit out leaves the answer before it (Opus).
    None when no report wrote it.
    """
    source = YearlyReportSubmission.select(YearlyReportSubmission.report).where(
        YearlyReportSubmission.operation_ids.contains_any(str(op))
    )
    submissions = (
        YearlyReportSubmission.select(YearlyReportSubmission.data)
        .where(YearlyReportSubmission.report.in_(source))
        .order_by(YearlyReportSubmission.id.desc())
    )
    for (data,) in submissions.tuples():
        entry = ((data or {}).get("rabbits") or {}).get(str(individual_id))
        answer = entry.get(key) if isinstance(entry, dict) else None
        if isinstance(answer, dict):
            return answer
    return None


def death_precision(individual_id):
    """
    How much of the rabbit's death date is known (5.3, #167): DAY, or MONTH or YEAR for a report's death given without
    them, whose register date fills them in. DAY for a death no report wrote.
    """
    dod = _report_answer(individual_id, latest_death_op(individual_id, dated=True), "dod")
    if dod is None or dod.get("dag") is not None:
        return DAY
    return MONTH if dod.get("manad") is not None else YEAR


def first_sale_day(row):
    """
    The first day the sale `row` can have been: its own, or the first of its month when it was given without its day
    (5.3), as the stored one is then made up. A report's answer tells, else the sale's log. A correction of the history
    writes the sale anew on the same day, so all the rabbit's moves stored on that day are asked, voided ones too.
    """
    day = coerce_date(row.herd_tracking_date)
    moves = HerdTracking.select(HerdTracking.operation_id).where(
        HerdTracking.individual == row.individual_id,
        HerdTracking.kind.in_(MOVES),
        HerdTracking.herd_tracking_date == day,
    )
    for (op,) in moves.tuples():
        sald = _report_answer(row.individual_id, op, "sald")
        if month_only([op]) if sald is None else sald.get("dag") is None:
            return day.replace(day=1)
    return day


def death_text(day, precision):
    """A death date as Swedish text, as much of it as is known: "12 november 2025", "i november 2025", "2025"."""
    return {DAY: sv_date(day), MONTH: f"i {sv_date(day, month_only=True)}", YEAR: str(day.year)}[precision]


def _registered_death(individual_id, ops):
    """
    The register's death the report may not undo, as (day, death_precision, ours), else None: the latest who wrote on
    it is another (current). `ours`: the report wrote it first.
    """
    died = Individual.select(Individual.death_date).where(Individual.id == individual_id).scalar()
    if died is None:
        return None
    wrote = [str(op) in ops for op in death_ops(individual_id)]
    if wrote and wrote[0]:
        return None
    return coerce_date(died), death_precision(individual_id), any(wrote)


def _sale_code(herd, till):
    """The buyer's herd code: "utanfor" is the genebank's GX1 or MX1."""
    if till != "utanfor":
        return till
    outside = Herd.select(Herd.herd).where(Herd.genebank == herd.genebank_id, Herd.herd.in_(OUTSIDE_GENEBANK_HERDS))
    return outside.scalar()


def _lived(entry, last, on):
    """The entry says the rabbit lived on 31/12: kvar, or a death or a sale after it (5.3)."""
    when = entry.dod or entry.sald
    return entry.val == "kvar" or (when is not None and partial_date(when["ar"], when["manad"], when["dag"], on) > last)


def wanted(entry, rabbit_row, report, herd, year, on) -> list[Effect]:
    """
    The effects `entry` asks of the register (5.4 point 3); `rabbit_row` is the rabbit's report_list row, whose
    state already leaves the report's own rows out (D3b), as the holder here does. The buyer is not part of a
    transfer's value: the write passes kopare along.
    """
    last, ops = date(year, 12, 31), report_ops(report) if report is not None else set()
    rabbit, dod, sald = entry.individual_id, entry.dod, entry.sald
    if entry.val == "ej_angiven":
        return []
    died = dod and partial_date(dod["ar"], dod["manad"], dod["dag"], on)
    sold = sald and partial_date(sald["ar"], sald["manad"], sald["dag"], on)
    effects = []
    if _lived(entry, last, on):  # what kvar gives
        if rabbit_row["state"] == "att_valja" and _holder_on(rabbit, last, ops) == herd.id:
            effects.append(Effect("attest", last, ()))
        if entry.vikt is not None:
            effects.append(Effect("weight", last, (round(entry.vikt, 2),)))
        if entry.hull is not None:
            effects.append(Effect("bodyfat", last, (entry.hull,)))
    if died and not _registered_death(rabbit, ops):
        effects.append(Effect("death", died, (died, dod["slaktad"], dod["anteckning"])))
    if sold:
        effects.append(Effect("transfer", sold, (_sale_code(herd, sald["till"]),)))
    return effects


def current(report, individual_id) -> list[Effect]:
    """
    The effects the report's submissions wrote on the rabbit that are still in the register, with refs. A death another
    has written on since is no longer the report's to undo (_registered_death).
    """
    if report is None:
        return []
    submissions = _submissions(report)
    ops = {str(op) for submission in submissions for op in submission.operation_ids}
    rows = (
        HerdTracking.select(HerdTracking, Herd)
        .join(Herd, on=(HerdTracking.herd == Herd.id))
        .where(
            HerdTracking.individual == individual_id,
            ht_not_voided(),
            ((HerdTracking.kind == "ATTESTATION") & (HerdTracking.yearly_herd_report == report.id))
            | (HerdTracking.kind == "TRANSFER"),
        )
    )
    effects = []
    for row in rows:
        day = coerce_date(row.herd_tracking_date)
        if row.kind == "ATTESTATION":
            effects.append(Effect("attest", day, (), ref=row.id))
        elif str(row.operation_id) in ops:
            effects.append(Effect("transfer", day, (row.herd.herd,), ref=row.id))
    op = latest_death_op(individual_id)
    if str(op) in ops:
        command = IndividualCommand.get(
            IndividualCommand.individual == individual_id,
            IndividualCommand.command == "RecordDeath",
            IndividualCommand.operation_id == op,
        )
        rabbit = Individual.get_by_id(individual_id)
        stored = {"death_date": _iso(rabbit.death_date), "butchered": rabbit.butchered, "death_note": rabbit.death_note}
        # Undo's own test: an editor cleared the death on the rabbit page, so it is no longer there
        there = all(stored.get(key) == value for key, value in (command.after or {}).items())
        # P39b: the log has the changed columns only, the rabbit has them all
        if there and stored["death_date"] is not None:
            day = coerce_date(stored["death_date"])
            value = (day, bool(stored["butchered"]), stored["death_note"] or None)
            effects.append(Effect("death", day, value, ref=command.operation_id))
    added = [m for submission in submissions for m in submission.added_measurements]
    listed = [m for m in added if m["individual_id"] == individual_id]
    ids = {kind: [m["id"] for m in listed if m["kind"] == kind] for kind in ("weight", "bodyfat")}
    effects += [
        Effect("weight", coerce_date(row.weight_date), (round(row.weight, 2),), ref=row.id)
        for row in Weight.select().where(Weight.id.in_(ids["weight"]))
    ]
    effects += [
        Effect("bodyfat", coerce_date(row.bodyfat_date), (row.bodyfat,), ref=row.id)
        for row in Bodyfat.select().where(Bodyfat.id.in_(ids["bodyfat"]))
    ]
    return effects


def same_date(a, b) -> bool:
    """The same date as entered, including an omitted month or day."""
    return all(a[key] == b[key] for key in ("ar", "manad", "dag"))


def same_sale(a, b) -> bool:
    """The same buyer herd and date as entered, including an omitted day."""
    return bool(a and b) and a["till"] == b["till"] and same_date(a, b)


def _proposals(report):
    """The report's latest sale proposal per rabbit (5.9); {} without a report."""
    if report is None:
        return {}
    query = SaleProposal.select().where(SaleProposal.report == report.id).order_by(SaleProposal.id)
    return {proposal.individual_id: proposal for proposal in query}


def _keeps(proposal, before, entry):
    """The rabbit's pending proposal still stands for `entry`: the same sale as before and no buyer typed (K5)."""
    return (
        proposal is not None
        and proposal.state == "foreslagen"
        and before is not None
        and same_sale(before.sald, entry.sald)
        and entry.sald.get("kopare") in (None, before.sald.get("kopare"))
    )


def _without_sale(effects):
    return [e for e in effects if e.kind != "transfer"]


def _not_by_link(access, effects):
    """
    For the link, whether one of the report's own sales among `effects` was not reported through a link, or has a
    proof since (FB5).
    """
    sold = [e.ref for e in effects if e.kind == "transfer"]
    if access.code is None or not sold:
        return False
    others = HerdTracking.select().where(HerdTracking.id.in_(sold), HerdTracking.access_code_id.is_null())
    return others.exists() or bool(_proven_sales(sold))


def _dead_at_buyers(access, individual_id, remove, ops):
    """For the link, whether a sale to take back has a death after it that the buyer's herd or a manager wrote."""
    if access.code is None or not any(e.kind == "transfer" for e in remove):
        return False
    undated = Individual.select().where(
        Individual.id == individual_id, Individual.death_date.is_null(), fn.TRIM(Individual.death_note) != ""
    )
    return undated.exists() or _registered_death(individual_id, ops) is not None


def diff(cur, want, last, prev_entry=None, entry=None) -> tuple[list[Effect], list[Effect]]:
    """
    (remove, add): what a change voids, undoes or deletes, and what it writes, given the rabbit's entry in the
    latest submission as `prev_entry` (always with `entry`). Pure. Once a row goes, every later one comes off too,
    so that each void hits the latest row, and the wanted ones from there on are written again.
    """
    # the same date as entered keeps the day it resolved to (5.3), while Slaktad or the note may change (Codex #167)
    kept = next((c for c in cur if c.kind == "death"), None)
    if kept and prev_entry and prev_entry.dod and entry.dod and same_date(prev_entry.dod, entry.dod):
        want = [Effect("death", kept.date, (kept.date, *w.value[1:])) if w.kind == "death" else w for w in want]
    buyer = entry.sald.get("kopare") if entry and entry.sald else None
    # the stored answer "Nej" sent back for the same sale is not a new buyer (#564)
    echoed = bool(prev_entry and same_sale(prev_entry.sald, entry.sald) and prev_entry.sald.get("kopare") == buyer)
    fixed = buyer is not None and not echoed
    if prev_entry and same_sale(prev_entry.sald, entry.sald):  # a correction keeps the date
        want = [next((c for c in cur if c.kind == "transfer"), w) if w.kind == "transfer" else w for w in want]

    def rows(effects):
        return [e for e in effects if e.kind in ("attest", "death", "transfer")]

    gone = [c for c in rows(cur) if c not in want or (fixed and c.kind == "transfer")]
    # A 31/12 measurement is written while the herd holds the rabbit, so the report's later sale comes off first;
    # one outside the genebank stays with its buyer, and apply_diff writes the measurement directly (Opus 2).
    if any((e in cur) != (e in want) for e in cur + want if e.kind in ("weight", "bodyfat")):
        later = [c for c in cur if c.kind == "transfer" and c.date > last]
        gone += [c for c in later if c.value[0] not in OUTSIDE_GENEBANK_HERDS]
    cut = min((order(c, last) for c in gone), default=None)
    remove = [c for c in rows(cur) if cut is not None and order(c, last) >= cut]
    add = [w for w in rows(want) if w not in cur or (cut is not None and order(w, last) >= cut)]
    remove += [c for c in cur if c.kind in ("weight", "bodyfat") and c not in want]
    add += [w for w in want if w.kind in ("weight", "bodyfat") and w not in cur]
    return remove, add


# The dry run (5.4 point 1)


@dataclass(frozen=True)
class Refusal:
    individual_id: int | None
    code: str
    message: str


REFUSALS = {  # the copy the client shows (P44)
    "inte_klar": "Välj Finns kvar, Död eller Såld.",
    "vikt_saknas": "Vuxna kaniner behöver vikt eller Ej vägd.",
    "vikt_ogiltig": "Ange vikten i kilo, till exempel 2,8.",
    "ej_angiven_digitalt": "Ej angiven finns bara när en blankett matas in.",
    "salj_via_lank": "Försäljningen är inte rapporterad via länken och kan inte ändras här. Logga in eller kontakta "
    "genbanksansvarig.",
    "kopare_saknas": "Fyll i köparen, eller välj såld utanför genbanken.",
    "senare_handelse": "Kaninen har en senare händelse i Stamboken. Genbanksansvarig kan rätta.",
    "okand_kanin": "Kaninen finns inte i listan för besättningen.",
    "halsa_saknas": "Välj Inga sjukdomsfall eller defekter, eller Ja.",
    "orsak_kravs": "Skriv varför rapporten ändras.",
    "orsak_kopare": "Skriv inte köparens namn i orsaken.",
    "rundan_stangd": "Rundan är stängd.",
    "inte_innehavare": "Kaninen fanns inte i din besättning 31 december.",
    "dodsdatum_ogiltigt": "Dödsdatumet kan inte vara före födelsen eller senare än i dag.",
    "skrivning_nekad": "Stamboken tog inte emot ändringen för kaninen. Genbanksansvarig kan rätta.",  # _denied
    "ingen_huvudmedlem": "Besättningen saknar huvudmedlem i matrikeln, så ändringen kan inte sparas.",
    "adress_ogiltig": "Kontrollera adressen. Gatuadressen får vara högst 200 tecken och postnumret har fem siffror.",
    "telefon_ogiltig": "Telefonnumret får vara högst 50 tecken.",
    "epost_ogiltig": "Kontrollera e-postadressen.",
    "epost_kan_inte_anvandas": "E-postadressen kan inte användas. Kontrollera den med medlemmen.",
    "koharen_ny_fraga": "Frågan om Koharen har ändrats. Ladda om sidan och svara igen.",
    "koharen_andrad": CONSENT_CHANGED,
    "epost_via_kod": "Den nya e-postadressen bekräftar du med en kod. Byt den under Dina uppgifter.",
    "konto_ogiltigt": (
        "Ett bankkonto har clearingnummer med 4–5 siffror och kontonummer med 5–12 siffror. "
        "Ett bankgironummer har 7–8 siffror och ett plusgironummer 2–8, utan clearingnummer."
    ),
}
# _validate_sale's user: the report never sells into another genebank, since TransferIndividual needs a reason there.
_NOT_ADMIN = SimpleNamespace(is_admin=False)


def _refusal(individual_id, code, message=None):
    return Refusal(individual_id, code, message or REFUSALS[code])


def _denied(individual_id, detail):
    """
    U8, for every Skicka and Dra tillbaka: a void or a write refused for a later row is senare_handelse; any other
    refusal is skrivning_nekad with its own text, or the table's when it has none (IndividualRefused's are English).
    """
    if detail in (REPORT_LATER_ROW, DATE_BEFORE_LATEST):
        return _refusal(individual_id, "senare_handelse")
    return _refusal(individual_id, "skrivning_nekad", detail)


def _vikt_ovanlig(individual_id, vikt):
    """D17: a valid weight outside 1,0–6,5 kg warns and never blocks; None for any other weight."""
    if vikt is None or not 0 < vikt <= 20 or 1.0 <= vikt <= 6.5:
        return None
    return Refusal(individual_id, "vikt_ovanlig", f"Stämmer {format(vikt, 'g').replace('.', ',')} kg?")


def _last_sign(individual_id, ops):
    """
    The latest day the rabbit is known alive as (day, strict, month_only), or None: its active life-sign rows outside
    `ops` (D3b) and the births of its litters as the mother. Strict on a 31/12 attestation, a report's: the rabbit
    lived that day. One a user logged by the end of the day without a report ("Lever") is not: it may have died after.
    `month_only` on a purchase given without its day, which counts from the first of its month.
    """
    rows = HerdTracking.select().where(
        HerdTracking.individual == individual_id, ht_not_voided(), HerdTracking.kind.in_(LIFE_SIGN_KINDS)
    )
    signs = []
    for row in rows:
        if str(row.operation_id) in ops:
            continue
        day = coerce_date(row.herd_tracking_date)
        if row.kind == "TRANSFER":
            first = first_sale_day(row)
            signs.append((first, False, first != day))
            continue
        strict = row.kind == "ATTESTATION" and (day.month, day.day) == (12, 31)  # legacy attested any day
        if strict and row.yearly_herd_report_id is None:  # the command log's time: an old row's own can be made up
            midnight = datetime.combine(day + timedelta(days=1), datetime.min.time(), STOCKHOLM)
            logged = IndividualCommand.select().where(IndividualCommand.operation_id == row.operation_id)
            strict = not logged.where(IndividualCommand.created_at < midnight).exists()
        signs.append((day, strict, False))
    litter = Breeding.select(fn.MAX(Breeding.birth_date)).where(Breeding.mother == individual_id).scalar()
    if litter is not None:
        signs.append((coerce_date(litter), False, False))
    return max(signs, default=None)


def _open_report_says(individual_id, day, on):
    """The attestation on `day` is from a yearly report whose round is open on `on`, so its herd can change it."""
    report = (
        YearlyHerdReport.select()
        .join(HerdTracking, on=(HerdTracking.yearly_herd_report == YearlyHerdReport.id))
        .where(HerdTracking.individual == individual_id, HerdTracking.herd_tracking_date == day, ht_not_voided())
        .first()
    )
    return report is not None and round_open(report.round, report.herd.genebank_id, on)


def _lived_after(individual_id, dod, ops, on):
    """#167: the refusal of a death before the day the rabbit is last known alive (_last_sign), with that day."""
    sign = _last_sign(individual_id, ops)
    if sign is None:
        return None
    seen, strict, month_only = sign
    died = partial_date(dod["ar"], dod["manad"], dod["dag"], on)
    if died > seen or (died == seen and not strict):
        return None
    if strict and _open_report_says(individual_id, seen, on):
        text = f"Årsrapporten säger att kaninen finns kvar {sv_date(seen)}. Har den dött, ändra det i årsrapporten."
    elif strict:
        text = f"Kaninen levde {sv_date(seen)} enligt en årsrapport. Välj ett senare datum."
    else:
        when = f"i {sv_date(seen, month_only=True)}" if month_only else sv_date(seen)
        text = f"Stamboken visar att kaninen levde {when}. Dödsdatumet kan inte vara tidigare."
    return _refusal(individual_id, "dodsdatum_levde", text)


def _death_possible(dod, birth, on):
    """
    Codex 3: the death's resolved date is on or after the birth (`birth`, report_list's ISO date) and not after `on`,
    today in Stockholm. A month after `on` is refused without its day too, though partial_date takes it back to `on`.
    """
    died = partial_date(dod["ar"], dod["manad"], dod["dag"], on)
    return (
        (dod["ar"], dod["manad"] or 1) <= (on.year, on.month)
        and died <= on
        and not (birth and died < date.fromisoformat(birth))
    )


def sold_after_death(individual_id, died, sold):
    """
    #428: the refusal's text for a sale on `sold` after the rabbit's registered death `died`, or None. A sale given
    without its day is asked by the first of its month, and a death without its day or month is compared by the parts
    it has.
    """
    precision = death_precision(individual_id)
    if (sold.year, sold.month, sold.day)[:precision] <= (died.year, died.month, died.day)[:precision]:
        return None
    return (
        f"Kaninen är registrerad som död {death_text(died, precision)}. Försäljningsdatumet kan inte vara senare. "
        "Är dödsdatumet fel måste det rättas först, på kaninens sida eller av genbanksansvarig."
    )


def _sale_view(individual_id, kept):
    """_validate_sale's view of the rabbit on the rows `kept` (P38: built here, as as_dict needs a litter)."""
    rabbit = Individual.get_by_id(individual_id)
    holder = kept[-1].herd if kept else rabbit.origin_herd
    return {
        "herd": holder.herd,
        "genebank_id": holder.genebank_id,
        "is_registered": bool(rabbit.certificate or rabbit.digital_certificate),
        "birth_date": _iso(rabbit.breeding.birth_date) if rabbit.breeding_id else None,
        "herd_tracking": [{"date": _iso(coerce_date(row.herd_tracking_date))} for row in kept],
    }


def _register_refusals(
    individual_id, remove, add, ops, admin=False, transfer=None, *, address_required=True, member_allowed=True
):
    """
    What the writes would meet in the register: each void under report_void_denial, latest first as apply_diff
    runs them, then a row behind a later one (DATE_BEFORE_LATEST), then each new sale under _validate_sale and the
    buyer rules: a sale outside the genebank needs a typed or kept buyer unless the buyer was erased. A row
    behind a later one is senare_handelse; any other denial keeps its text (U8). The reason's check against the
    buyers is _reason_refusals', once for the report.
    """
    if not any(e.kind in ROW_KINDS for e in remove + add):
        return []
    rows = list(
        HerdTracking.select(HerdTracking, Herd)
        .join(Herd, on=(HerdTracking.herd == Herd.id))
        .where(HerdTracking.individual == individual_id, ht_not_voided())
    )
    kept, gone = sorted(rows, key=ht_sort_key), {e.ref for e in remove if e.kind in ROW_KINDS}
    voided = sorted((row for row in rows if row.id in gone), key=ht_sort_key, reverse=True)
    rabbit, user = Individual.get_by_id(individual_id) if voided else None, SimpleNamespace(is_admin=admin)
    for row in voided:
        if denial := report_void_denial(user, row, kept, rabbit, ops):
            return [_denied(individual_id, denial)]
        kept.remove(row)
    if kept and any(e.date < coerce_date(kept[-1].herd_tracking_date) for e in add if e.kind in ROW_KINDS):
        return [_refusal(individual_id, "senare_handelse")]
    from blueprints.individuals import _validate_sale  # pylint: disable=import-outside-toplevel  # it imports utils

    refusals = []
    if transfer is not None:
        kopare, form = transfer.buyer, {"selling_date": transfer.date, "herd": transfer.herd}
        if error := _validate_sale(_sale_view(individual_id, kept), form, _NOT_ADMIN, kopare):
            refusals.append(_refusal(individual_id, "forsaljning", error.replace("Försäljningsdatumet", "Säljdatumet")))
        if transfer.herd in OUTSIDE_GENEBANK_HERDS:
            if kopare is not None:
                try:
                    if (member := member_buyer_id(kopare)) is not None:  # a member without a herd there (#507)
                        if not member_allowed:
                            refusals.append(
                                _refusal(individual_id, "kopare", "Köparen som medlem väljs bara när du är inloggad.")
                            )
                        else:
                            check_member_buyer(
                                member, Herd.get(Herd.herd == transfer.herd), herd_ok=transfer.buyer_stored
                            )
                    else:
                        buyer_contact_fields(
                            kopare,
                            transfer.date,
                            address_required=address_required and not transfer.address_optional,
                            new_sale=not transfer.corrects_sale,
                            report=True,  # the report asks of the bevis from 2027 (Jonas 2026-11-26)
                        )
                except HerdTrackingInvalid as exc:
                    refusals.append(_refusal(individual_id, "kopare", str(exc)))
            elif transfer.buyer_contact_id is None and not transfer.buyer_removed:
                refusals.append(_refusal(individual_id, "kopare_saknas"))
    return refusals


def _removed_buyers(herd, round_, rabbits, current_ops):
    """Erased buyers of current transfers, and dates of erased outside sales and proposals by rabbit."""
    if not rabbits:
        return set(), {}
    reports = YearlyHerdReport.select(YearlyHerdReport.id).where(
        YearlyHerdReport.herd == herd.id, YearlyHerdReport.round == round_.id
    )
    current, dates = removed_sale_buyers(herd.id, herd.genebank_id, rabbits, current_ops)
    # Closing a proposal clears its buyer too. The audit distinguishes a buyer already missing at that point.
    erased_proposals = AuditLog.select(AuditLog.record_id).where(
        AuditLog.table_name == SaleProposal._meta.table_name,
        AuditLog.new_data["action"].in_(("radering", "gallring_forslag", "kopare_redan_raderad")),
    )
    cleared = SaleProposal.select(SaleProposal.individual, SaleProposal.sale_date).where(
        SaleProposal.individual.in_(rabbits),
        SaleProposal.report.in_(reports),
        (SaleProposal.state == "foreslagen") | SaleProposal.id.cast("text").in_(erased_proposals),
        SaleProposal.to_herd.is_null(),
        SaleProposal.buyer.is_null(),
    )
    for rabbit, day in cleared.tuples():
        dates.setdefault(rabbit, set()).add(day)
    return current, dates


def _kept_contact(herd, round_, entry, claim, sale):
    """
    K1: the buyer kept across Dra tillbaka that a sale outside the genebank links again in place of a typed buyer,
    or None. The body names it (kopare_id) and the server's draft says where it came from (`claim`). It is taken
    only when that report is a voided one of the same herd and round, one of its operations wrote a TRANSFER of this
    rabbit holding the buyer, and no active row holds it now.
    """
    if claim is None:
        return None
    kopare_id = claim["kopare_id"] if entry.sald["kopare"] is not None else entry.sald["kopare_id"]
    if kopare_id is None or claim["kopare_id"] != kopare_id or not _is_int(claim["fran_rapport"]):
        return None
    report = YearlyHerdReport.get_or_none(
        (YearlyHerdReport.id == claim["fran_rapport"])
        & (YearlyHerdReport.herd == herd.id)
        & (YearlyHerdReport.round == round_.id)
        & (YearlyHerdReport.status == "voided")
    )
    if report is None:
        return None
    sold = HerdTracking.select().where(
        HerdTracking.individual == entry.individual_id,
        HerdTracking.kind == "TRANSFER",
        HerdTracking.voided_at.is_null(False),
        HerdTracking.herd == Herd.select(Herd.id).where(Herd.herd == sale.value[0]),
        HerdTracking.herd_tracking_date == sale.date,
        HerdTracking.holder_contact == kopare_id,
        HerdTracking.operation_id.in_(sorted(report_ops(report))),
    )
    held = HerdTracking.select().where(HerdTracking.holder_contact == kopare_id, ht_not_voided())
    return kopare_id if sold.exists() and not held.exists() else None


def _report_transfer(herd, round_, entry, current_effects, sale, claim, removed, paper=False, link=False):
    target, day = sale.value[0], sale.date.isoformat()
    if target not in OUTSIDE_GENEBANK_HERDS:
        return TransferIndividual(target, day, notify=True)
    buyer = entry.sald["kopare"]
    if removed:
        return TransferIndividual(target, day, buyer_removed=True)
    if is_not_recorded(buyer):  # såld utanför genbanken (#273): no buyer, not even one kept across Dra tillbaka
        return TransferIndividual(target, day, buyer=buyer)
    if (member := member_buyer_id(buyer)) is not None:  # a member (#507) is never combined with a kept contact
        # the report's own sale to the member, rewritten: the member stays its buyer, herd or not
        stored = any(
            e.kind == "transfer" and HerdTracking.get_by_id(e.ref).buyer_member_id == member for e in current_effects
        )
        return TransferIndividual(target, day, buyer=buyer, buyer_stored=stored)
    if buyer is None:
        return TransferIndividual(target, day, buyer_contact_id=_kept_contact(herd, round_, entry, claim, sale))
    registered = next((e for e in current_effects if e == sale), None)
    if registered is None:
        # a paper form is entered as written: its buyer may lack the address (Jonas 2026-11-23)
        kept = _kept_contact(herd, round_, entry, claim, sale)
        return TransferIndividual(target, day, buyer=buyer, buyer_contact_id=kept, address_optional=paper)
    contact = (
        BuyerContact.select(
            BuyerContact.name, BuyerContact.town, BuyerContact.postal_address, BuyerContact.email_notice_only
        )
        .join(HerdTracking, on=(HerdTracking.holder_contact == BuyerContact.id))
        .where(HerdTracking.id == registered.ref)
        .first()
    )
    address = buyer.get("postal_address")
    if (
        contact
        and not link  # the answer would tell the link whether the stored buyer has that name and town
        and (address is None or isinstance(address, str) and not address.strip())
        and all(
            isinstance(buyer.get(key), str)
            and buyer[key].strip().casefold() == getattr(contact, key).strip().casefold()
            for key in ("name", "town")
        )
    ):
        buyer = {**buyer, "postal_address": contact.postal_address}
    # before the report's bevis year only a buyer registered the old way may be corrected so (#273)
    corrects = contact is not None and not contact.email_notice_only
    return TransferIndividual(
        target,
        day,
        buyer=buyer,
        address_optional=contact is not None and not link or paper,
        corrects_sale=corrects,
    )


def _reason_refusals(reason, rabbit_ids, names=()):
    """
    Opus 1, 4: a typed reason that names a buyer of the rabbits' rows, or one of `names`, the buyers the submission
    types and the report's pending proposals hold, is refused once for the report. void_herd_tracking checks the same
    rows per rabbit, so a dry run that passes here never meets that 422; the reason is stored in the submission and on
    the voided rows.
    """
    try:
        _reject_buyer_name([reason], rabbit_ids, names=names)
    except HerdTrackingInvalid:
        return [_refusal(None, "orsak_kopare")]
    return []


def _typed_buyers(sub):
    """The buyer names the submission types; kopare is checked later, so here only a name that is text counts."""
    buyers = (entry.sald["kopare"] for entry in sub.rabbits.values() if entry.sald)
    return [buyer["name"] for buyer in buyers if isinstance(buyer, dict) and isinstance(buyer.get("name"), str)]


def _waiting_buyers(proposals):
    """The buyer names the pending proposals hold, which no BuyerContact has yet: a reason names none of them."""
    pending = (p.buyer for p in proposals if p.state == "foreslagen" and p.buyer)
    return [buyer["name"] for buyer in pending if isinstance(buyer.get("name"), str)]


def _death_refusal(entry, before, birth, registered, last, ops, on):
    rabbit, answered = entry.individual_id, before and before.dod
    # the same answer about a death: the register's stays, whatever it is by now, and the rest of the answer is saved
    if registered and not (answered and entry.dod == answered):
        day, precision, ours = registered
        if entry.dod:  # each part both give is the same: year, then month, then day
            given = (entry.dod["ar"], entry.dod["manad"], entry.dod["dag"])
            known = (day.year, day.month, day.day)[:precision]
            agrees = all(part is None or part == real for part, real in zip(given, known, strict=False))
            if ours and answered:  # nothing is written, so of a changed answer only the register's own day is taken
                same = all(entry.dod[key] == answered[key] for key in ("slaktad", "anteckning"))
                agrees = given == known and same
        else:
            agrees = not (ours and answered) and (day > last or not _lived(entry, last, on))
        if not agrees:
            when = death_text(day, precision)
            text = f"Kaninen är redan registrerad som död {when}. Genbanksansvarig kan rätta det."
            return _refusal(rabbit, "dodsdatum_registrerat", text)
    if entry.dod and not _death_possible(entry.dod, birth, on):
        return _refusal(rabbit, "dodsdatum_ogiltigt")
    if entry.dod and not registered and (refusal := _lived_after(rabbit, entry.dod, ops, on)):
        return refusal
    return None


def _check_weight(entry, adult, ending, refusals, warnings):
    rabbit = entry.individual_id
    if entry.vikt is not None and not 0 < entry.vikt <= 20:
        refusals.append(_refusal(rabbit, "vikt_ogiltig"))
    elif warning := _vikt_ovanlig(rabbit, entry.vikt):
        warnings.append(warning)
    if entry.val == "kvar" and adult and entry.vikt is None and not entry.ej_vagd and not ending:
        refusals.append(_refusal(rabbit, "vikt_saknas"))


def check(
    herd, round_, access, report, sub, *, on: date, check_email=True, transfers=None, completion=False
) -> tuple[list[Refusal], list[Refusal]]:
    """
    The dry run (5.4 point 1): (refusals, warnings) for the submission `sub` on the herd's current `report`, as of
    `on`. Skicka reruns it under the locks and collects the checked transfer commands before any sale is voided.
    A `completion` (merge_completion) keeps what the paper form left as it was: the other unstated rabbits, an
    unanswered health question, and a rabbit added since that the form never listed.
    """
    if not access.reads_buyers:
        sub = without_reason(sub)
    year, end = round_.report_year, round_.end_date
    last, late = date(year, 12, 31), end is not None and on > end
    # D11, P39c: after end_date an editor, and a helper's first entry, both with a reason
    late_ok = (
        late
        and round_open(round_, herd.genebank_id, end)
        and (access.editor or (access.role == "helper" and report is None))
    )
    if not (round_open(round_, herd.genebank_id, on) or late_ok):
        return [_refusal(None, "rundan_stangd")], []
    submissions = _submissions(report) if report is not None else []
    latest = submissions[-1].data if submissions else None
    before_entries = _sent_entries(latest) if latest else {}
    ops = {str(op) for submission in submissions for op in submission.operation_ids}
    refusals, warnings = [], []
    if not sub.reason and (
        (access.source == "paper" and report is not None) or (late and (access.editor or access.role == "helper"))
    ):
        refusals.append(_refusal(None, "orsak_kravs"))
    # A null in the latest submission came from paper, or an editor kept it there (case 8 by phone).
    kept_null = (access.editor or completion) and latest is not None and latest.get("health") is None
    ending = sub.report["ending_genbank"]  # 5.7, fråga 18: an ending needs neither choices nor a health answer
    if access.source != "paper" and sub.report["health"] is None and not kept_null and not ending:
        refusals.append(_refusal(None, "halsa_saknas"))
    rows = {row["id"]: row for row in report_list(herd, year, report)}
    if not completion and (answers := sub.report.get("vantande")):
        waiting = _waiting_rabbits(herd, year)
        _require_waiting(answers, waiting.keys() - rows.keys())
        for rabbit, entry in _entries(answers).items():
            birth = waiting[rabbit]["birth_date"]
            sale_date = waiting[rabbit]["sale_date"]
            if (dod := entry.dod) and partial_date(dod["ar"], dod["manad"], dod["dag"], on) < sale_date:
                text = f"Kaninen köptes {sv_date(sale_date)}. Den kan inte ha dött före köpet."
                refusals.append(_refusal(rabbit, "dodsdatum_ogiltigt", text))
            elif refusal := _death_refusal(entry, None, _iso(birth), _registered_death(rabbit, ops), last, ops, on):
                refusals.append(refusal)
            _check_weight(entry, birth is None or birth.year < year, ending, refusals, warnings)
    strangers = [rabbit for rabbit in sub.rabbits if rabbit not in rows]
    # a rabbit sold out of the herd in the year (the sale dialog's, or Sälj) leaves the list, not its defect
    eligible = _listed_or_sold(herd, year, rows)
    strangers += [d["individual_id"] for d in sub.report["defects"] if d["individual_id"] not in eligible]
    refusals += [_refusal(rabbit, "okand_kanin") for rabbit in strangers]
    # Only the report's own rabbits: another herd's rabbit would make the refusal an oracle on its buyer's name.
    own = [rabbit for rabbit in sub.rabbits if rabbit in rows]
    proposals = _proposals(report)
    refusals += _reason_refusals(sub.reason, own, _typed_buyers(sub) + _waiting_buyers(proposals.values()))
    draft = _draft(herd, round_)  # K1: a link never takes a kept buyer, which someone else may have typed (F1)
    claims = _kept_claims(draft.data) if draft is not None and access.can_sell else {}
    removed, removed_dates = _removed_buyers(herd, round_, [rid for rid in own if sub.rabbits[rid].sald], ops)
    for rabbit, row in rows.items():
        entry, before = sub.rabbits.get(rabbit), before_entries.get(rabbit)
        if entry is None:
            if (
                row["state"] == "att_valja"
                and not row["frivillig"]  # #541: the optional part needs no answer
                and not sub.report["ending_genbank"]
                and not completion
            ):  # 5.7: an ending genebank needs no choices
                refusals.append(_refusal(rabbit, "inte_klar"))
            continue
        kept = (access.editor or completion) and before is not None and before.val == "ej_angiven"
        if entry.val == "ej_angiven" and access.source != "paper" and not kept:
            refusals.append(_refusal(rabbit, "ej_angiven_digitalt"))
            continue
        # P39a: it writes nothing and is not refused; a rejection rewrote its entry and moved the revision (S1)
        if entry == before:
            continue
        if entry.sald and date(entry.sald["ar"], entry.sald["manad"], entry.sald["dag"] or 1) > on:
            refusals.append(_refusal(rabbit, "forsaljning", "Säljdatumet får inte ligga i framtiden."))
            continue
        erased = rabbit in removed
        if entry.sald and entry.sald["till"] == "utanfor":
            sale = entry.sald
            erased |= any(
                day.year == sale["ar"]
                and day.month == sale["manad"]
                and (sale["dag"] is None or day.day == sale["dag"])
                for day in removed_dates.get(rabbit, ())
            )
        if erased and entry.sald and entry.sald["kopare"] is not None and not is_not_recorded(entry.sald["kopare"]):
            refusals.append(_refusal(rabbit, "kopare", BUYER_REMOVED))
            continue
        if row["state"] != "att_valja":
            refusals.append(_refusal(rabbit, "senare_handelse"))
            continue
        if entry.val == "ej_angiven":  # it writes nothing, but what it takes off still meets the register (M1)
            remove, add = diff(current(report, rabbit), [], last, before, entry)
            refusals += _register_refusals(rabbit, remove, add, ops, access.role == "admin")
            continue
        # The register's own death stays (wanted), so the answer must agree with it (Codex #167): a death in its day,
        # or its month when that is all it knows, and an answer that it lived on 31/12 (kvar, a sale after it) only if
        # it died after. A rabbit dead by then is on the list only through the report's last submission (_listed_5_2),
        # a "Välj igen" one too, so a first such answer costs no query. A death that agrees writes nothing, so the
        # latest life sign does not apply to it (Opus #167); birth and today still do, as the answer is stored.
        told = latest is not None and str(rabbit) in (latest.get("rabbits") or {})
        asked = entry.dod or (before and before.dod) or (_lived(entry, last, on) and told)
        registered = asked and _registered_death(rabbit, ops)
        if refusal := _death_refusal(entry, before, row["birth_date"], registered, last, ops, on):
            refusals.append(refusal)
            continue
        if _lived(entry, last, on) and _holder_on(rabbit, last, ops) != herd.id:  # 5.4 point 1, before the attest
            refusals.append(_refusal(rabbit, "inte_innehavare"))
            continue
        _check_weight(entry, row["adult"], ending, refusals, warnings)
        want = wanted(entry, row, report, herd, year, on)
        if _keeps(proposals.get(rabbit), before, entry):  # the pending proposal holds the sale
            want = _without_sale(want)
        cur = current(report, rabbit)
        remove, add = diff(cur, want, last, before, entry)
        if _not_by_link(access, remove):  # FB5: the link changes only a sale reported through the link (#897)
            refusals.append(_refusal(rabbit, "salj_via_lank"))
            continue
        if _dead_at_buyers(access, rabbit, remove, ops):
            refusals.append(_refusal(rabbit, "senare_handelse"))
            continue
        sale = next((e for e in add if e.kind == "transfer"), None)
        # the link sells only what this herd holds on the sale date, the report's own rows set aside: a move meanwhile
        # must not sell from another herd (Skicka runs this under the rabbit's lock)
        if access.code is not None and sale is not None and _holder_on(rabbit, sale.date, ops) != herd.id:
            refusals.append(_refusal(rabbit, "senare_handelse"))
            continue
        # A sale on a new day is held to a death another wrote (#428): the report's own goes with the sale, and a sale
        # written again on the day it had (a new weight or buyer) is no new one.
        if sale is not None and not any(e.kind == "death" or (e.kind, e.date) == (sale.kind, sale.date) for e in cur):
            died = _registered_death(rabbit, ops)
            first = date(entry.sald["ar"], entry.sald["manad"], entry.sald["dag"] or 1)
            if died and (error := sold_after_death(rabbit, died[0], first)):
                text = error.replace("Försäljningsdatumet", "Säljdatumet")
                refusals.append(_refusal(rabbit, "forsaljning", text))
        transfer = None
        if sale is not None:
            transfer = _report_transfer(
                herd,
                round_,
                entry,
                cur,
                sale,
                claims.get(str(rabbit)),
                erased,
                access.source == "paper",
                access.code is not None,
            )
            if transfers is not None:
                transfers[rabbit] = transfer
        refusals += _register_refusals(
            rabbit,
            remove,
            add,
            ops,
            access.role == "admin",
            transfer,
            address_required=not (access.editor or access.source == "paper"),
            member_allowed=access.source != "link",
        )
    if access.source == "paper":
        refusals += _matrikel_refusals(herd, sub.paper, submissions, check_email=check_email)
    elif sub.matrikel is not None:
        refusals += _details_refusals(herd, access, sub.matrikel)
    return refusals, warnings


# Contact changes from paper (5.5, fråga 25 and 34, D7, D8, D19): written without reading

A23 = "kontakt.andrad_fran_blankett"
FIELD_LABELS = dict(zip(PAPER_FIELDS, ("konto", "adress", "telefon", "e-post", "publicering"), strict=True))
# U10: the columns the matrikel's logs name, as the form's fields
COLUMN_FIELDS = {
    "address": "adress",
    "postal_code": "adress",
    "city": "adress",
    "phone": "telefon",
    "email": "epost",
    "bank_account_type": "konto",
    "bank_account_number": "konto",
    "bank_name": "konto",
}
# The form's boxes Bankkonto, Bankgiro and Plusgiro (drift #53): how many digits the number has (5.5, D8)
ACCOUNT_DIGITS = {"bankkonto": "[0-9]{5,12}", "bankgiro": "[0-9]{7,8}", "plusgiro": "[0-9]{2,8}"}


def _contact(matrikel) -> tuple[dict, list[Refusal]]:
    """
    The form's contact changes as {field: {column: value}}, each value as the matrikel stores it, and the dry run's
    refusals of the rest (5.5). A blank part is no change: paper never clears the matrikel.
    """
    from blueprints.common import EMAIL_RE  # pylint: disable=import-outside-toplevel  # as _validate_sale

    given, contact, refusals = matrikel or {}, {}, []
    adress = {part: text.strip() for part, text in (given.get("adress") or {}).items() if text and text.strip()}
    if adress:
        try:
            postal = parse_postal_fields({part: text for part, text in adress.items() if part != "address"})
        except AddressValidationError:
            postal = None
        if postal is None or len(adress.get("address", "")) > 200:
            refusals.append(_refusal(None, "adress_ogiltig"))
        else:  # as patch_me_contact writes it (Codex 13)
            parts = [part for part in MATRIKEL_PARTS["adress"] if part in adress]
            contact["adress"] = {part: postal.get(part, adress[part]) for part in parts}
    telefon = (given.get("telefon") or "").strip()
    if len(telefon) > 50:  # R029
        refusals.append(_refusal(None, "telefon_ogiltig"))
    elif telefon:
        contact["telefon"] = {"phone": telefon}
    epost = (given.get("epost") or "").strip().lower()
    if epost and (len(epost) > 255 or not EMAIL_RE.match(epost)):
        refusals.append(_refusal(None, "epost_ogiltig"))
    elif epost:
        contact["epost"] = {"email": epost}
    konto = given.get("konto") or {}
    typ = konto.get("typ") or "bankkonto"  # a form without a ticked box, as before the boxes
    clearing, number = (re.sub(r"[\s.-]", "", konto.get(part) or "") for part in ("clearing", "konto"))
    bank = (konto.get("bank") or "").strip() or None
    if clearing or number:  # D8: digits only; a clearing (4–5 digits) for a bankkonto alone
        valid = typ in ACCOUNT_DIGITS and re.fullmatch(ACCOUNT_DIGITS[typ], number) and len(bank or "") <= 100
        if not valid or not (re.fullmatch("[0-9]{4,5}", clearing) if typ == "bankkonto" else clearing == ""):
            refusals.append(_refusal(None, "konto_ogiltigt"))
        else:  # as written: clearing-account, a bankgiro 123-4567, a plusgiro 12345-6
            cut = {"bankkonto": 0, "bankgiro": -4, "plusgiro": -1}[typ]
            written = f"{clearing}-{number}" if cut == 0 else f"{number[:cut]}-{number[cut:]}"
            contact["konto"] = {"bank_account_type": typ, "bank_account_number": written, "bank_name": bank}
    return contact, refusals


def _contact_cleared(matrikel) -> tuple[dict, list[Refusal]]:
    """
    The logged-in main member's contact changes (5.11): as _contact, but a blank address part or phone that the body
    names clears it, as in the profile (U9); the client sends only what changed. An account is never cleared here.
    """
    contact, refusals = _contact(matrikel)
    given = matrikel or {}
    for part, text in (given.get("adress") or {}).items():
        if text is not None and not text.strip():
            contact.setdefault("adress", {})[part] = None
    if given.get("telefon") is not None and not given["telefon"].strip():
        contact["telefon"] = {"phone": None}
    return contact, refusals


def _details_refusals(herd, access, matrikel):
    """
    check's refusals of a digital "Dina uppgifter": bad values, an e-mail outside the link (D1, 5.11), and logged in
    a Koharen answer to another version than the stored one: the page sends the whole answer, so one changed
    elsewhere since (a withdrawal in the profile) would come back. Skicka reads it under the membership's lock.
    """
    contact, refusals = (_contact if access.code is not None else _contact_cleared)(matrikel)
    if access.code is None and "epost" in contact:  # logged in, the new address gets a code (the profile's flow)
        refusals.append(_refusal(None, "epost_via_kod"))
    answer = matrikel.get("publicering")
    if answer is not None and answer.get("text_version") != CONSENT_TEXT_VERSION:
        refusals.append(_refusal(None, "koharen_ny_fraga"))
    elif answer is not None and access.code is None and herd.membership_id is not None:
        if "version" not in answer or answer["version"] != consent_version(herd.membership_id):
            refusals.append(_refusal(None, "koharen_andrad"))
    return refusals


def _main_member(herd):
    """The herd's active main member per the matrikel (inbox.herd_holder), never an erased one."""
    member = inbox.herd_holder(herd.id)
    return member if member is not None and not is_anonymized(member) else None


def _matrikel_refusals(herd, paper, submissions, *, check_email):
    """check's refusals of the form's contact changes; any of them, or a Koharen answer, needs the main member."""
    matrikel = paper["matrikel"] or {}
    contact, refusals = _contact(matrikel)
    if not (contact or refusals or matrikel.get("publicering") is not None):
        return refusals
    member = _main_member(herd)
    if member is None:
        refusals.insert(0, _refusal(None, "ingen_huvudmedlem"))
    elif (
        check_email
        and (email := contact.get("epost", {}).get("email"))
        and not _same("email", member.email, email)
        and login_address_taken(email, member.id)
    ):
        # A more recent matrikel change takes precedence, so this address would never be written.
        later, _ = _paper_conflicts(herd, member.membership, member, paper, {s.id for s in submissions})
        if "epost" not in later:
            refusals.append(_refusal(None, "epost_kan_inte_anvandas"))
    return refusals


_INSERTED_ACCOUNT = r"(new_data->>'bank_account_number' ~ '[^\s\u00a0]' OR new_data->>'bank_name' ~ '[^\s\u00a0]')"


def _paper_conflicts(herd, membership, member, paper, own) -> tuple[set[str], bool]:
    """
    D19: conflicting fields and whether the form can speak for the current main member. Contact changes count from
    the next day in Stockholm (using receipt for an undated form). Consent changes count from the signature day,
    or all history if undated. Account history includes matrikel_audit and pre-migration-58 herd audit_log entries.
    Ändra can correct this report's own paper entries (I1). Exclude contact writes from eligible submissions in
    `own` and their herd audit transactions. For a dated form, exclude their consent rows too. A withdrawn form
    or one dated later than this form is ineligible.
    """
    # shortcut: the matrikel importer in cli/members.py leaves no trace, so this misses its changes; log them if it
    # ever runs during a round.
    signed_on = paper["signed_on"]
    day = signed_on or paper["received_on"]
    midnight = datetime.combine(day, datetime.min.time(), STOCKHOLM)
    after = midnight + timedelta(days=1)
    own = {
        submission.id
        for submission in YearlyReportSubmission.select(YearlyReportSubmission.id)
        .join(YearlyHerdReport)
        .where(
            YearlyReportSubmission.id.in_(own),
            YearlyReportSubmission.source == "paper",
            YearlyHerdReport.status != "voided",
            fn.COALESCE(YearlyReportSubmission.data["signed_on"], YearlyReportSubmission.data["received_on"])
            <= day.isoformat(),
        )
    }
    audits = MatrikelAudit.select(MatrikelAudit.payload).where(
        MatrikelAudit.membership == membership.id,
        MatrikelAudit.action.in_(("membership_updated", "person_updated", "kontakt_andrad")),
        MatrikelAudit.created_at >= after.astimezone().replace(tzinfo=None),
    )
    fields, transactions = set(), set()
    for audit in audits:
        payload = audit.payload or {}
        if payload.get("submission_id") in own:
            transactions.add(payload.get("transaction_id"))
            continue
        mine = payload.get("person_id", member.id) == member.id  # membership_updated names no person
        for column in payload.get("fields") or payload.get("after") or ():
            if column in COLUMN_FIELDS and (mine or COLUMN_FIELDS[column] in ("adress", "konto")):
                fields.add(COLUMN_FIELDS[column])
    herds = Herd.select(Herd.id).where(Herd.membership == membership.id)  # any of them may have held its account
    account = AuditLog.select(AuditLog.transaction_id).where(
        AuditLog.table_name == "herd",
        AuditLog.record_id.in_({str(herd.id)} | {str(row.id) for row in herds}),
        AuditLog.changed_at >= after,
        ((AuditLog.operation == "UPDATE") & AuditLog.changed_fields.contains_any("bank_account_number", "bank_name"))
        # an INSERT lists every column it filled: it counts when it filled the account (add_herd before 58)
        | ((AuditLog.operation == "INSERT") & SQL(_INSERTED_ACCOUNT)),
    )
    if any(row.transaction_id not in transactions for row in account):
        fields.add("konto")
    consent = PublicationConsentChange.select(PublicationConsentChange.submission_id).where(
        PublicationConsentChange.membership == membership.id,
        PublicationConsentChange.text_version.in_(CONSENT_TEXT_VERSIONS),  # an answer to an older text is none (5.11)
    )
    if signed_on is not None:
        consent = consent.where(PublicationConsentChange.at >= midnight)
    if any(signed_on is None or row.submission_id not in own for row in consent):
        fields.add("publicering")
    current_holder = paper_from_holder(signed_on, holder_since([membership.id]).get(membership.id))
    if not current_holder:
        fields.update(("telefon", "epost"))
    return fields, current_holder


def _same(column, stored, value):
    """The matrikel already holds `value`: the account by its digits (D8), the e-mail in any case."""
    if column == "bank_account_number":
        return re.sub(r"\D", "", stored or "") == re.sub(r"\D", "", value)
    stored = (stored or "").strip()
    return (stored.lower() if column == "email" else stored) == (value or "")  # None: a cleared field


def apply_paper_matrikel(herd, membership, member, submission, item, user, paper):
    """
    5.5: the form's consent and contact changes written into the matrikel and never read back: the consent first and
    the address and the account to `membership`, phone and e-mail to its main `member` (D8). The caller holds the
    membership's lock and read both under it. Write changed contact fields, the bank going with a new account.
    _paper_conflicts protects later changes (D19) and the current holder's phone, e-mail and consent. The holder's
    No or fewer details go at once (fråga 27). Each write is save(only=…): a whole row would write back a stale
    user_id. Consent is logged in publication_consent_change. Every contact write gets one kontakt_andrad row with
    the column names and `submission_id`. Returns (written, skipped) as PAPER_FIELDS.
    """
    matrikel = paper["matrikel"] or {}
    typed = bool((matrikel.get("konto") or {}).get("typ"))
    changes = _changes(membership, member, _contact(matrikel)[0], typed=typed)
    answer = matrikel.get("publicering")
    if answer is None and not changes:
        return [], []
    report = YearlyHerdReport.get_by_id(submission.report_id)
    same = (YearlyHerdReport.herd == report.herd_id) & (YearlyHerdReport.round == report.round_id)
    own = YearlyReportSubmission.select(YearlyReportSubmission.id).join(YearlyHerdReport).where(same)
    consent = consent_from_answer(answer["ja"], answer["utom"]) if answer is not None else None
    later, current_holder = _paper_conflicts(herd, membership, member, paper, own)
    skipped = [name for name in PAPER_FIELDS if name in changes and name in later]
    written = {name: changes[name] for name in PAPER_FIELDS if name in changes and name not in later}
    if consent is not None and not current_holder:
        skipped.append("publicering")
        consent = None
    elif answer is not None and not answer["ja"]:  # even a repeated No revokes a waiting Ja
        revoke_waiting_consent(membership)
    elif consent is not None and "publicering" in later:  # only what the form adds waits for the member
        current = effective_consent(membership)
        narrowed = {key: allowed and current[key] for key, allowed in consent.items()}
        if narrowed != consent:
            skipped.append("publicering")
            consent = narrowed if narrowed != current else None
    consented = consent is not None and set_consent(
        membership,
        consent,
        source="paper",
        text_version=CONSENT_TEXT_VERSION,
        user=user.id,
        report=submission.report_id,
        submission=submission.id,
        at=submission.created_at,
        revoke_waiting=answer["ja"],  # a paper No already revoked the waiting answers
        whole_answer=True,
    )
    old_email = member.email
    if "epost" in written:
        try:
            member.email = set_member_email(member, written["epost"]["email"], user, by="other").email
        except AddressTaken as exc:
            code = "epost_kan_inte_anvandas"
            raise ArsrapportError(409, REFUSALS[code], code=code, field="epost") from exc
    payload = {"source": "paper", "inbox_item_id": item.id, "submission_id": submission.id}
    if "epost" in written:  # same audit shape as person_updated
        payload |= {"before": {"email": old_email}, "after": {"email": member.email}}
    save_contact(membership, member, written, user, payload)
    return list(written) + (["publicering"] if consented else []), skipped


def _changes(membership, member, contact, *, typed=False):
    """`contact` ({field: {column: value}}) without what the matrikel already holds: the address and the account on
    `membership`, phone and e-mail on its main `member`. `typed`: the form ticked the account's type."""
    rows = {"adress": membership, "telefon": member, "epost": member, "konto": membership}
    changes = {}
    for name, columns in contact.items():
        row = rows[name]
        if name == "konto":  # another destination replaces type, number and bank together
            kind, number = columns["bank_account_type"], columns["bank_account_number"]
            if not same_destination(row.bank_account_number, row.bank_account_type, number, kind):
                differ = columns
            elif row.bank_account_type is None and typed:
                differ = {"bank_account_type": kind}  # a ticked box types a migrated account, written as it was
            else:
                differ = {}
        else:
            differ = {
                column: value for column, value in columns.items() if not _same(column, getattr(row, column), value)
            }
        if differ:
            changes[name] = differ
    return changes


def save_contact(membership, member, written, actor, payload):
    """
    The contact columns of `written` (_changes; the e-mail is set_member_email's) saved with save(only=…), since a
    whole row would write back a stale user_id, and one kontakt_andrad row naming the columns, never a value, with
    `payload` (source, and the submission or the change request). The caller holds the membership's lock.
    """
    for model, row, names, stamp in (
        (Membership, membership, ("adress", "konto"), [Membership.updated_at]),
        (Member, member, ("telefon",), [Member.updated_at]),
    ):
        columns = {column: value for name in names for column, value in written.get(name, {}).items()}
        for column, value in columns.items():
            setattr(row, column, value)
        if columns:
            row.save(only=[getattr(model, column) for column in columns] + stamp)
    if written:
        fields = [column for columns in written.values() for column in columns]
        return write_matrikel_audit(
            actor, "kontakt_andrad", membership, {"person_id": member.id, "fields": fields, **payload}
        )
    return None


def apply_login_matrikel(herd, membership, member, submission, user, matrikel):
    """
    5.11 logged in (D2, D3): the main member's own changes, written at once in Skicka's transaction, only what
    differs. The caller holds the membership's lock and checked D1 under it. A new account is told to the matrikel's
    e-mail (account_notice). The e-mail is not here: it goes through the profile's code flow.
    """
    answer = matrikel.get("publicering")
    if answer is not None:
        set_consent(
            membership,
            consent_from_answer(answer["ja"], answer["utom"]),
            source="login",
            text_version=CONSENT_TEXT_VERSION,
            user=user.id,
            report=submission.report_id,
            submission=submission.id,
            at=submission.created_at,
        )
    contact, _ = _contact_cleared(matrikel)
    typed = bool((matrikel.get("konto") or {}).get("typ"))
    _save_login_contact(herd, membership, member, user, contact, typed=typed, submission=submission)


def _save_login_contact(herd, membership, member, user, contact, *, typed, submission=None):
    changes = _changes(membership, member, contact, typed=typed)
    payload = {"source": "login", "submission_id": submission.id} if submission else {"source": "profil"}
    audit = save_contact(membership, member, changes, user, payload)
    if "konto" in changes:
        key = f"submission:{submission.id}" if submission else f"audit:{audit.id}"
        account_notice(herd, member, key, created_by=user.id)


def lock_login_details(herd, round_, access, user):
    """Inside the save's transaction, authorize against the displayed herd's current main member."""
    require_open(_lock_round(round_), herd, access, today())
    membership, member = _lock_matrikel(herd)
    if access.source != "login" or not _own_details(member, access, user):
        raise ArsrapportError(403, NOT_MAIN)
    return membership, member


def save_report_contact(herd, round_, access, user, body):
    with DB_PROXY.atomic():
        membership, member = lock_login_details(herd, round_, access, user)
        _keys(body, ("phone", *MATRIKEL_PARTS["adress"]), "kontakt")
        if len(body) != 1:
            raise ArsrapportError(400, "Ogiltigt fält")
        try:
            fields = contact_text_fields(body) | parse_postal_fields(body)
        except AddressValidationError as err:
            raise ArsrapportError(400, err.detail) from err
        if len(fields.get("phone") or "") > 50:
            raise ArsrapportError(422, REFUSALS["telefon_ogiltig"])
        if len(fields.get("address") or "") > 200:
            raise ArsrapportError(422, REFUSALS["adress_ogiltig"])
        save_profile_contact(membership, member, user, fields)
        return {"ok": True}


def save_report_consent(herd, round_, access, user, answer):
    with DB_PROXY.atomic():
        membership, _ = lock_login_details(herd, round_, access, user)
        _validate_publication(answer, digital=True)
        if answer.get("text_version") != CONSENT_TEXT_VERSION:
            raise ArsrapportError(409, REFUSALS["koharen_ny_fraga"])
        version = answer.get("version")
        if (
            "version" not in answer
            or (version is not None and not _is_int(version))
            or version != consent_version(membership.id)
        ):
            raise ArsrapportError(409, CONSENT_CHANGED)
        set_consent(
            membership,
            consent_from_answer(answer["ja"], answer["utom"]),
            source="profil",
            text_version=CONSENT_TEXT_VERSION,
            user=user.id,
        )
        return {"publicering_version": consent_version(membership.id)}


def save_report_account(herd, round_, access, user, konto):
    with DB_PROXY.atomic():
        membership, member = lock_login_details(herd, round_, access, user)
        matrikel = _matrikel({"matrikel": {"konto": konto}})
        contact, refusals = _contact(matrikel)
        if refusals or "konto" not in contact:
            raise ArsrapportError(422, REFUSALS["konto_ogiltigt"])
        _save_login_contact(herd, membership, member, user, contact, typed=bool(konto.get("typ")))
        return {"konto": shown_account(membership.bank_account_number)}


ACCOUNT_NOTICE = "kontakt.konto_andrat"


def account_notice(herd, member, key, *, created_by=None):
    """The notice that the support account changed, to the matrikel's e-mail as login reads it (a new address waits)."""
    enqueue_mail(
        ACCOUNT_NOTICE,
        "member",
        member.id,
        {"member_id": member.id, "membership_id": member.membership_id},
        ref=("membership", member.membership_id),
        herd=herd,
        genebank=herd.genebank_id,
        dedupe_key=f"{ACCOUNT_NOTICE}:{key}",
        created_by=created_by,
    )


def log_and_mail_paper_contact(herd, item, submission, user, member, fields, skipped, old_email):
    """
    The paper path's log and Å23 (5.5, 5.10). The item's event names the fields, never a value (D7), and receipt()
    reads it back. Å23 goes to the matrikel's e-mail as it was before the change: when the e-mail changed, through an
    already confirmed member_change_request, since "member" reads the new one when the mail goes. set_member_email
    tells that same old address about the e-mail itself (kontakt.epost_besked), so Å23 covers the other fields.
    Without an old e-mail no mail goes and the log is all (an SMS may come with an SMS service, spec 16).
    """
    if not (fields or skipped):
        return
    inbox.log_event(item, user, "matrikel_andrad", falt=fields, hoppade=skipped, submission_id=submission.id)
    if not (fields and old_email):
        return
    mail_fields = set(fields) - {"epost"}
    recipient = ("member", member.id)
    if "epost" in fields:
        at = submission.created_at
        request = MemberChangeRequest.create(
            member=member.id,
            submission=submission.id,
            kind="epost",
            value={"old": old_email, "new": member.email},
            access_code=None,
            created_at=at,
            old_confirmed_at=at,
            confirmed_at=at,
        )
        recipient = ("email_change_old", request.id)
    if not mail_fields:
        return
    enqueue_mail(
        A23,
        *recipient,
        {"submission_id": submission.id} | {field: int(field in mail_fields) for field in PAPER_FIELDS},
        ref=("yearly_report_submission", submission.id),
        herd=herd,
        genebank=herd.genebank_id,
        dedupe_key=f"{A23}:{submission.id}",
        created_by=user.id,
    )


def _later_change(name):
    message = f"Kontrollera blankettens uppgift om {FIELD_LABELS[name]} med medlemmen."
    return Refusal(None, "senare_andring", message)


def _contact_event(submission):
    """The paper submission's matrikel_andrad event, so that every retry's receipt names the same fields."""
    item_id = submission.data.get("inbox_item_id")
    if item_id is None:
        return {}
    events = InboxEvent.select(InboxEvent.detail).where(
        InboxEvent.item == item_id, InboxEvent.kind == "matrikel_andrad"
    )
    return next((event.detail for event in events if event.detail["submission_id"] == submission.id), {})


def _lock_matrikel(herd):
    """
    The herd's membership FOR UPDATE, which the matrikel's own writers take first, then the herd's row (Opus 5): an
    account change on the herd page (update_herd, under the same two locks) waits, or comes before the paper
    conflict check. FOR NO KEY UPDATE, as lock_individuals, so rows that refer to the herd are not held up.
    The main member is read under them: (membership, member), each None when missing. A herd moved to another
    membership meanwhile is a 409.
    """
    membership_id = Herd.select(Herd.membership).where(Herd.id == herd.id).scalar()
    if membership_id is None:
        return None, None
    membership = Membership.select().where(Membership.id == membership_id).for_update().get()
    locked = Herd.select(Herd.membership).where(Herd.id == herd.id).for_update("FOR NO KEY UPDATE")
    if locked.scalar() != membership_id:
        raise ArsrapportError(409, "Besättningen bytte medlemskap samtidigt. Försök igen.")
    return membership, _main_member(herd)


# Skicka (5.4 points 2–5): the submission in one transaction, its key and its fixed receipt

KEY_TAKEN = "Rapporten är redan skickad med den här nyckeln. Ladda om sidan."
MEASUREMENTS = ("weight", "bodyfat")


class ReportGrant:
    """
    individual_commands.Grant for a report's writes, which collects the operation ids every execute logged. Logged
    in it gives no role, since roles_for does, so the can_edit guard applies. On paper the item's InboxGrant gives a
    helper HANDLAGGARE and leaves everyone's trace. `report_ops` (the report's own operations) gives RAPPORT, for
    the backouts of Ändra; Undo checks them. Both only for a rabbit in the report's herd now (`herd`, or the code's).
    With `code` (the link, step 3) RAPPORT is the code's only role, and without `report_ops` only for a rabbit on
    the report's list (`report`: its latest submission's rabbits too).
    """

    def __init__(self, inbox_grant=None, report_ops=frozenset(), code=None, report=None, herd=None):
        self.inbox_grant, self.report_ops = inbox_grant, frozenset(report_ops)
        self.code, self.report, self.herd, self._listed = code, report, herd, None
        self.operation_ids = []

    def roles(self, user, individual):
        held = self.inbox_grant.roles(user, individual) if self.inbox_grant is not None else frozenset()
        # FA1, for a login as well: RAPPORT only for a rabbit that is in the report's herd now. A rabbit a manager
        # moved on, or a sale approved, is no longer the report's to write or undo.
        herd_id = self.code.herd_id if self.code is not None else self.herd.id if self.herd is not None else None
        if herd_id is not None and individual.current_herd.id != herd_id:
            return held
        if self.report_ops:  # Undo checks the operation itself
            return held | {Role.RAPPORT}
        if self.code is None:
            return held
        if self._listed is None:  # once, before the first write of the request
            herd, year = Herd.get_by_id(self.code.herd_id), self.code.round.report_year
            self._listed = {row["id"] for row in report_list(herd, year, self.report)}
        return held | ({Role.RAPPORT} if individual.id in self._listed else frozenset())

    def roles_in(self, user, herd):
        """For the litter commands (4b), which write in the litter's herd and not on a listed rabbit (L2)."""
        held = self.inbox_grant.roles_in(user, herd) if self.inbox_grant is not None else frozenset()
        return held | {Role.RAPPORT} if self.code is not None and self.code.herd_id == herd.id else held

    def record(self, ctx):
        self.operation_ids += [str(row["operation_id"]) for row in ctx.log_rows]
        if self.inbox_grant is not None:
            self.inbox_grant.record(ctx)


def request_hash(sub: Submission, *, completion=False) -> str:
    """
    D21: HMAC-SHA256 with the app's SECRET_KEY over the parsed submission without its key and revision, with the
    matrikel and every buyer. Nothing in it depends on today, so a retry from an old tab matches. A completion's is
    over the partial answer as sent, marked, so its key never matches an ordinary Skicka.
    """
    fields = {name: value for name, value in asdict(sub).items() if name not in ("key", "revision")}
    if completion:
        fields["komplettering"] = True
    if sub.matrikel is None:  # a body without it hashes as before step 5, so an older retry still matches
        del fields["matrikel"]
    if paper := fields["paper"]:
        # Keep retries from the old form (which defaulted signed_on to received_on) on their original receipt.
        if paper["signed_on"] == paper["received_on"]:
            paper["signed_on_confirmed"] = True
        elif paper["signed_on"] is None:
            paper["signed_on"] = paper["received_on"]
    canonical = json.dumps(fields, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hmac.new(current_app.secret_key.encode(), canonical.encode(), hashlib.sha256).hexdigest()


def find_submission(key, herd, round_, user, request_hash):
    """
    The submission whose receipt a retry gets: the key's, when the same user, or the same link (never one for the
    other), sent it for the herd and round, its report is still submitted and the request hash is equal (D21;
    `request_hash` may be a function of whether the submission was a link's). Any
    other use of the key is a 409; an unknown key is None. The route asks before report_access, so a retry after
    the item closed gets its receipt.
    """
    if key is None:
        return None
    actors = user if isinstance(user, (list, tuple)) else [user]  # a login and the links of the session
    saved = (
        YearlyReportSubmission.select(YearlyReportSubmission, YearlyHerdReport)
        .join(YearlyHerdReport)
        .where(YearlyReportSubmission.submission_key == key)
        .first()
    )
    if saved is None:
        return None
    report = saved.report
    saved_by = ("code", saved.access_code_id) if saved.access_code_id is not None else ("user", saved.user_id)
    mine = any(saved_by == actor_key(actor) for actor in actors)
    # The hash is made as the submission's own actor was treated: a link's reason was dropped (without_reason).
    digest = request_hash(saved.access_code_id is not None) if callable(request_hash) else request_hash
    if (
        mine
        and (report.herd_id, report.round_id, report.status) == (herd.id, round_.id, "submitted")
        and hmac.compare_digest(saved.request_hash, digest)
    ):
        return saved
    raise ArsrapportError(409, KEY_TAKEN)


def _waiting_sales(data):
    """The rabbits (ids as text) whose sale in a submission's data was a pending proposal when it was sent."""
    rabbits = data.get("rabbits") or {}
    return {key for key, entry in rabbits.items() if ((entry or {}).get("sald") or {}).get("forslag") is not None}


def _sold_besides(herd, year, sub):
    """
    For the receipt (D21, read from the submission alone): the year's sales out of the herd that no report wrote,
    the sale dialog's and Sälj's, which took the rabbits off the list. As the body gives a sale: {individual_id,
    till, ar, manad, dag}, the day None when the dialog was given none.
    """
    rows = list(
        _year_sales(herd, year)
        .select(HerdTracking, Herd)
        .join(Herd, on=(HerdTracking.herd == Herd.id))
        .where(HerdTracking.individual.not_in(list(sub.rabbits)))
        .order_by(HerdTracking.herd_tracking_date, HerdTracking.id)
    )
    owned, dayless_ = report_owners([r.operation_id for r in rows]), month_only([r.operation_id for r in rows])
    return [
        {
            "individual_id": row.individual_id,
            "till": "utanfor" if row.herd.herd in OUTSIDE_GENEBANK_HERDS else row.herd.herd,
            "ar": row.herd_tracking_date.year,
            "manad": row.herd_tracking_date.month,
            "dag": None if str(row.operation_id) in dayless_ else row.herd_tracking_date.day,
        }
        for row in rows
        if str(row.operation_id) not in owned
    ]


def receipt(submission) -> dict:
    """
    Receipt, from the submission row and its events alone, so every retry gets the same one, also after a later change
    (D21): the summary and the weight warnings come from its data, the matrikel's fields and warnings from its
    matrikel_andrad event. `vantar` counts the sales among `salda` that were pending proposals then (the data names
    them).
    """
    entries, event = _entries(submission.data.get("rabbits") or {}), _contact_event(submission)
    chosen = Counter(entry.val for entry in entries.values())
    waiting = len(_waiting_sales(submission.data))
    warnings = [_vikt_ovanlig(rabbit, entry.vikt) for rabbit, entry in sorted(entries.items())]
    warnings += [_later_change(field) for field in event.get("hoppade", [])]
    return {
        "submission_id": submission.id,
        "report_id": submission.report_id,
        "created_at": submission.created_at.astimezone(timezone.utc).isoformat(),
        "source": submission.source,
        "summary": {
            "kvar": chosen["kvar"],
            "doda": chosen["dod"],
            "salda": chosen["sald"] + len(submission.data.get("salda_direkt") or []),
            "vantar": waiting,
            "ej_angivna": chosen["ej_angiven"],
        },
        "matrikel": event.get("falt", []) if submission.source == "paper" else _digital_fields(submission),
        "warnings": [asdict(warning) for warning in warnings if warning],
    }


def _digital_fields(submission):
    """
    The PAPER_FIELDS a logged-in Skicka wrote into the matrikel itself, from the rows that name its id: its
    kontakt_andrad and its consent row. None for the link: what its No wrote must not tell a forwarded link what the
    matrikel held.
    """
    if submission.access_code_id is not None:
        return []
    audits = MatrikelAudit.select(MatrikelAudit.payload).where(
        MatrikelAudit.membership == YearlyHerdReport.get_by_id(submission.report_id).herd.membership_id,
        MatrikelAudit.action == "kontakt_andrad",
        MatrikelAudit.payload["submission_id"] == str(submission.id),
    )
    columns = {column for audit in audits for column in audit.payload.get("fields") or ()}
    consented = PublicationConsentChange.select().where(PublicationConsentChange.submission_id == submission.id)
    fields = {COLUMN_FIELDS[column] for column in columns if column in COLUMN_FIELDS}
    return [name for name in PAPER_FIELDS if name in fields] + (["publicering"] if consented.exists() else [])


def submitted_body(sub: Submission) -> dict:
    """
    The submission's data (D10): the body rebuilt from the parsed submission, so only what was validated is kept.
    Each rabbit keeps its chosen branch alone, and there is no matrikel, buyer (typed or kept), key or revision.
    _entries reads it back as parsed.
    """
    rabbits = {}
    for rabbit, entry in sub.rabbits.items():
        stored = {key: value for key, value in asdict(entry).items() if key != "individual_id"}
        if entry.sald is not None:
            stored["sald"] = {key: value for key, value in entry.sald.items() if key not in ("kopare", "kopare_id")}
        rabbits[str(rabbit)] = stored
    body = {"reason": sub.reason, "rabbits": rabbits} | {key: sub.report[key] for key in BODY_KEYS if key in sub.report}
    marks = {  # nothing about a buyer (#564)
        str(rabbit): mark
        for rabbit, entry in sub.rabbits.items()
        if entry.sald is not None and (mark := _mark(entry.sald.get("kopare")))
    }
    if marks:
        body["utan_kopare"] = marks
    if sub.paper is not None:
        paper = sub.paper
        body |= {"inbox_item_id": paper["inbox_item_id"]} | {k: _iso(paper[k]) for k in ("received_on", "signed_on")}
        if paper["signed_on"] == paper["received_on"]:
            body["signed_on_confirmed"] = True  # distinguish an entered date from the old receipt-date default
    return body


def _lock_items(ids, form_id=None, report=None, kept=(), notices=(), reports=()):
    """
    The queue's items that may show the buyers of the rabbits' sales (buyer_items), the paper form's own item, the
    kontroll items of `report`'s pending sale proposals (K4) and the purchase `notices` an approval settles (Task 5),
    locked in one ascending pass before any litter or rabbit: the order of the queue (item, litters, rabbits) and of
    its bulk assignment, so the voids of Ändra and Dra tillbaka, and a proposal taken back or decided, lock only
    items already held and no cycle forms (Codex 4, Opus 3, Codex re-review 2). The voided sales holding the `kept`
    buyers count too (K1): Skicka links them again or deletes them. Returns their ids: _lock_form checks the form's
    item again under it, and _lock_rabbits the buyers' set.
    """
    rows = HerdTracking.select().where(
        (HerdTracking.individual.in_(ids) & ht_not_voided()) | HerdTracking.holder_contact.in_(sorted(kept))
    )
    proposed = set()
    report_ids = [report.id] if report is not None else reports
    if report_ids:  # the reports' locks keep this set as read
        query = SaleProposal.select(SaleProposal.inbox_item_id).where(
            SaleProposal.report.in_(report_ids),
            SaleProposal.state == "foreslagen",
            SaleProposal.inbox_item_id.is_null(False),
        )
        proposed = {proposal.inbox_item_id for proposal in query}
    wanted = sorted(buyer_items(rows) | proposed | set(notices) | ({form_id} if form_id is not None else set()))
    if not wanted:
        return set()
    query = InboxItem.select(InboxItem.id).where(InboxItem.id.in_(wanted)).order_by(InboxItem.id).for_update()
    return {item_id for (item_id,) in query.tuples()}


def _lock_rabbits(ids, items):
    """
    The rabbits' litters, then the rabbits, each in ascending order, once _lock_items holds `items`. A rabbit moved
    to another litter, or a buyer's item that has appeared since, is a 409.
    """

    def litters():
        return dict(Individual.select(Individual.id, Individual.breeding).where(Individual.id.in_(ids)).tuples())

    before = litters()
    lock_breedings(litter for litter in before.values() if litter is not None)
    lock_individuals(ids)
    if litters() != before:
        raise ArsrapportError(409, "Kaninen ändrades samtidigt. Försök igen.")
    if not buyer_items(HerdTracking.select().where(HerdTracking.individual.in_(ids), ht_not_voided())) <= items:
        raise ArsrapportError(409, QUEUE_CHANGED)


def _measured(effect, rabbit):
    """The ids of the rabbit's stored measurements with the effect's date and value (weights to two decimals)."""
    if effect.kind == "weight":
        rows = Weight.select().where(Weight.individual == rabbit, Weight.weight_date == effect.date)
        return [row.id for row in rows if round(row.weight, 2) == effect.value[0]]
    rows = Bodyfat.select().where(
        Bodyfat.individual == rabbit, Bodyfat.bodyfat_date == effect.date, Bodyfat.bodyfat == effect.value[0]
    )
    return [row.id for row in rows]


def _command(effect, rabbit, herd, report, transfer):
    """The command that writes `effect`; SetMeasurements gets the stored list as stored, so nothing is replaced."""
    day = effect.date.isoformat()
    if effect.kind == "attest":
        return RecordAttestation(herd.herd, day, report=report.id)
    if effect.kind == "death":
        return RecordDeath({"death_date": day, "butchered": effect.value[1], "death_note": effect.value[2]})
    if effect.kind == "transfer":
        return transfer
    if effect.kind == "weight":
        stored = [{"weight": w.weight, "date": w.weight_date.isoformat()} for w in Weight.filter(individual=rabbit)]
        return SetMeasurements(weights=[*stored, {"weight": effect.value[0], "date": day}])
    stored = [{"bodyfat": b.bodyfat, "date": b.bodyfat_date.isoformat()} for b in Bodyfat.filter(individual=rabbit)]
    return SetMeasurements(bodyfat=[*stored, {"bodyfat": effect.value[0], "date": day}])


def _write(user, rabbit, effects, herd, report, transfer, grant, last):
    """
    The rabbit's `effects` through execute in `order` (5.4 point 3): once for those up to 31 December, then once
    for those after it. A measurement already stored with its date and value is skipped. The caller holds the
    rabbit's lock, so what is read here stays as read. Returns the added measurements, with the ids read back.
    """
    effects = sorted(effects, key=lambda e: order(e, last))
    effects = [e for e in effects if e.kind not in MEASUREMENTS or not _measured(e, rabbit)]
    added = []
    for batch in ([e for e in effects if e.date <= last], [e for e in effects if e.date > last]):
        if not batch:
            continue
        commands = [_command(e, rabbit, herd, report, transfer) for e in batch]
        execute(user, rabbit, lambda ctx, commands=commands: commands, grant=grant)
        added += [
            {
                "individual_id": rabbit,
                "kind": e.kind,
                "id": max(_measured(e, rabbit)),  # the newest: the rabbit is locked until commit
                "date": e.date.isoformat(),
                "value": e.value[0],
            }
            for e in batch
            if e.kind in MEASUREMENTS
        ]
    return added


def apply_diff(
    report,
    herd,
    user,
    grant,
    rabbit_id,
    want: list[Effect],
    prev_entry,
    entry,
    last,
    *,
    reason=None,
    keep_sales=False,
    keep_buyer_until=None,
    transfer=None,
):
    """
    Ändra for one rabbit (D5): the report's current effects that `want` lacks come off, the latest first (a January
    sale before the attestation), then what is missing is written as Skicka writes it. The voids and the Undo go
    through the report's right (report_ops) with `reason`, else REPORT_UNDO_REASON. A voided sale outside the
    genebank takes its buyer with it (kopare's _drop_orphan_buyers), or keeps it until `keep_buyer_until` (Dra
    tillbaka, K1). With `keep_sales` the report's sales stay (FB5). Refusals raise; the caller holds the locks.
    Returns the added measurements, as _write does.
    """
    cur = current(report, rabbit_id)
    remove, add = diff(cur, want, last, prev_entry, entry)
    if keep_sales:
        remove = _without_sale(remove)
    ops, note = frozenset(report_ops(report)), reason or REPORT_UNDO_REASON
    previous_buyer = None
    for c in sorted(remove, key=lambda e: order(e, last), reverse=True):
        if c.kind in ROW_KINDS:
            op = uuid.uuid4()
            keep_until = keep_buyer_until
            kept_buyer = (  # såld utanför: none (#273); a member never takes the old contact (#507)
                transfer
                and transfer.buyer
                and not is_not_recorded(transfer.buyer)
                and member_buyer_id(transfer.buyer) is None
            )
            if c.kind == "transfer" and kept_buyer and c.value == (transfer.herd,):
                contact = HerdTracking.get_by_id(c.ref).holder_contact
                if contact:
                    # The sale writer compares the typed fields under lock and reuses an unchanged recipient.
                    previous_buyer, keep_until = contact.id, contact.purge_at
                    transfer = replace(transfer, buyer_contact_id=contact.id)
            void_herd_tracking(c.ref, user, note, op, typed=bool(reason), report_ops=ops, keep_buyer_until=keep_until)
            if grant.inbox_grant is not None:  # void_herd_tracking takes no grant, so its trace is left here
                grant.inbox_grant.trace(op)
        elif c.kind == "death":
            undo = [Undo(c.ref, note, report_ops=ops)]
            execute(
                user,
                rabbit_id,
                lambda ctx, undo=undo: undo,
                grant=ReportGrant(
                    grant.inbox_grant, report_ops=ops, code=grant.code, report=grant.report, herd=grant.herd
                ),
            )
        else:
            (Weight if c.kind == "weight" else Bodyfat).delete_by_id(c.ref)
    added = []
    # Opus 2: the report's sale outside the genebank stays (diff), so the rabbit is in GX1/MX1, where execute lets
    # only an editor in. Its 31/12 measurement goes in directly then, as one is deleted above: the report's right was
    # checked at report level (the herd held it on 31/12), and SetMeasurements logs no command.
    if any(c.kind == "transfer" and c.value[0] in OUTSIDE_GENEBANK_HERDS and c not in remove for c in cur):
        for e in [e for e in add if e.kind in MEASUREMENTS and not _measured(e, rabbit_id)]:
            if e.kind == "weight":
                row = Weight.create(individual=rabbit_id, weight=e.value[0], weight_date=e.date)
            else:
                row = Bodyfat.create(individual=rabbit_id, bodyfat=e.value[0], bodyfat_date=e.date)
            added.append(
                {
                    "individual_id": rabbit_id,
                    "kind": e.kind,
                    "id": row.id,
                    "date": e.date.isoformat(),
                    "value": e.value[0],
                }
            )
        add = [e for e in add if e.kind not in MEASUREMENTS]
    added += _write(user, rabbit_id, add, herd, report, transfer, grant, last)
    if previous_buyer is not None:
        drop_kept_buyers([previous_buyer], user)  # only if the replacement did not reuse it
    return added


def _cannot(refusals, detail="Rapporten kan inte skickas."):
    return ArsrapportError(422, detail, refusals=[asdict(refusal) for refusal in refusals])


def _written(rabbit, exc):
    """A refused void or write in Ändra or Dra tillbaka, as the 422 refusal for that rabbit (U8)."""
    return _denied(rabbit, exc.detail if isinstance(exc, HerdTrackingError) else None)


def _mail(kind, herd, user, params, ref, *, other_actor_only=False, with_member=False, dedupe=None):
    """
    Å7–Å9 to the herd's main member, in the caller's transaction; none without an e-mail address. `with_member` puts
    the member in the params, so the receipt's address is resolved for the member it was queued for.
    """
    member = inbox.herd_holder(herd.id)
    if member is not None and member.email and not (other_actor_only and member.user_id == user.id):
        enqueue_mail(
            kind,
            "member",
            member.id,
            {**params, "member_id": member.id} if with_member else params,
            ref=ref,
            herd=herd,
            genebank=herd.genebank_id,
            dedupe_key=f"{kind}:{dedupe or ref[1]}",
            created_by=user.id,  # None for a link
        )


def check_paper(sub, access, on):
    """5.5 rules 1 and 5, for the dry run and Skicka: the body's item is the route's, and the form came by `on`."""
    if sub.paper["inbox_item_id"] != access.item.id:
        raise _bad("inbox_item_id", "Blanketten hör till ett annat ärende i inkorgen.")
    if sub.paper["received_on"] > on:
        raise _bad("received_on", "Mottagningsdagen kan inte vara senare än i dag.")


def _lock_form(access, user, herd):
    """
    5.5 rule 2, under the report's lock: the item locked and checked again as report_access read it, and every
    other document in it done and waiting for no parent, since the queue's step 1 comes before the form (5.8).
    Returns the locked item and its arsblankett documents, the form's pages.
    """
    item = inbox.lock_item(access.item.id)
    inbox.require_handler(item, user)  # its 409 says who holds the item now
    if not _form_item(item, user, herd):
        raise ArsrapportError(409, "Ärendet kan inte matas in längre. Öppna det i inkorgen.")
    if inbox.blocking_paper_documents().where(InboxDocument.item == item.id).exists():
        raise ArsrapportError(409, "Registrera intygen i posten först.")
    return item, list(item.documents.where(InboxDocument.doc_type == "arsblankett").order_by(InboxDocument.id))


def _split_sale(want, prev, entry, proposal, at):
    """
    5.9 for one rabbit Skicka writes: `want` without the sale a proposal carries. A pending proposal that `entry`
    still gives stands (_keeps); any other pending one is taken back, so the rabbit is never sold twice.
    """
    import utils.sale_proposal as sale_proposal  # pylint: disable=import-outside-toplevel  # it imports this module

    if _keeps(proposal, prev, entry):
        return _without_sale(want)
    if proposal is not None and proposal.state == "foreslagen":
        sale_proposal.retract(proposal, now=at)
    return want


def _follow_proposals(report, submission):
    """
    The proposals still pending from before #897, under Skicka's locks. Each follows the submission: one whose rabbit
    it has no sale for is taken back with its buyer, also a rabbit it leaves out (5.7's ending). A rabbit left out
    keeps its register rows (P39a), but not a sale that waits for a decision. The data names the pending proposal
    behind each sale in place of the buyer, which the receipt reads.
    """
    import utils.sale_proposal as sale_proposal  # pylint: disable=import-outside-toplevel  # it imports this module

    rabbits = submission.data["rabbits"]
    for proposal in sale_proposal.pending(report):
        if (rabbits.get(str(proposal.individual_id)) or {}).get("val") != "sald":
            sale_proposal.retract(proposal, now=submission.created_at)
    named = {rabbit: p.id for rabbit, p in _proposals(report).items() if p.state == "foreslagen"}
    sales = [(int(key), entry["sald"]) for key, entry in submission.data["rabbits"].items() if entry.get("sald")]
    if any(rabbit in named for rabbit, _ in sales):
        for rabbit, sald in sales:
            if rabbit in named:
                sald["forslag"] = named[rabbit]
        submission.save(only=[YearlyReportSubmission.data])


LINK_RESALES = 20
LINK_RESALES_DETAIL = (
    "Köparna har ändrats många gånger det senaste dygnet. Försök igen i morgon, eller kontakta genbanksansvarig."
)


def _limit_link_sales(herd, rabbits):
    """
    A sale mails its buyer or the buyer herd's main member, and the link needs no account. In a day each rabbit may be
    sold twice through the herd's links, so a whole report can be withdrawn and sent again, and LINK_RESALES more.
    """
    rows = (
        HerdTracking.select(HerdTracking.individual)
        .join(ReportAccessCode, on=(HerdTracking.access_code_id == ReportAccessCode.id))
        .where(
            ReportAccessCode.herd == herd.id,
            HerdTracking.kind == "TRANSFER",
            HerdTracking.created_at > now() - timedelta(days=1),
        )
    )
    sold = Counter([rabbit for (rabbit,) in rows.tuples()])
    sold.update(list(rabbits))  # a mapping would add its values
    if any(sold[rabbit] > 2 for rabbit in rabbits) and sum(max(0, n - 2) for n in sold.values()) > LINK_RESALES:
        raise ArsrapportError(429, LINK_RESALES_DETAIL)


def submit(herd, round_, access, user, sub, *, now=None, completion=False) -> dict:
    """
    Skicka (5.4 points 2–5) in one transaction, under the locks in their order: the same request again gets its
    first receipt; otherwise the revision and check() once more, the report row, each rabbit's writes, the
    submission, the draft deleted and the receipt mail queued. On a submitted report it is Ändra: the same row moves
    on and each changed rabbit gets apply_diff, with Å8 for the mail. Every refusal raises, so nothing stays written.
    On paper (5.5) the item is locked and checked after the retry, the writes go through its InboxGrant, and the
    form's pages are done, their photo kept until the board decides how long (#306), before close_if_done.
    A `completion` (parse_completion) is merged with the report under its lock and leaves the draft's other edits
    (keep_draft_after_completion). Returns the Receipt.
    """
    if sub.key is None:
        raise _bad("submission_key", "Ange submission_key som ett UUID.")
    at = now or globals()["now"]()  # the parameter hides the module's clock, which the tests patch
    on, year = at.astimezone(STOCKHOLM).date(), round_.report_year
    if access.code is not None:
        sub = without_reason(sub)
    last, digest, paper = date(year, 12, 31), request_hash(sub, completion=completion), access.source == "paper"
    if not access.reads_buyers:  # after the hash, which the route's retry makes before it knows the role
        sub = without_reason(sub)
    same = (YearlyHerdReport.herd == herd.id) & (YearlyHerdReport.round == round_.id)
    with DB_PROXY.atomic():
        round_ = _lock_round(round_)  # the dates check() reads under the locks: a round closed meanwhile is seen
        lock_report(round_, herd)
        _recheck_access(access, user, herd)  # E4 before a retry's receipt too; the paper item's exception is below
        saved = find_submission(sub.key, herd, round_, user, digest)
        if saved is not None:  # before any item gate: a retry after the item closed (Codex 5)
            return receipt(saved)
        if paper:
            check_paper(sub, access, on)
        # the membership before the report row, and the main member and its e-mail read under it, before any write
        matrikel = sub.paper["matrikel"] if paper else sub.matrikel
        membership, member = _lock_matrikel(herd) if matrikel is not None else (None, None)
        if not paper and matrikel is not None and not _own_details(member, access, user):  # D1 again, under the lock
            raise ArsrapportError(403, NOT_MAIN)
        # #330: the membership choice is checked against the main member read under the same lock
        asks = not paper and (sub.report.get("ending_genbank") or sub.report.get("membership_after_end") is not None)
        holder = member if matrikel is not None else (_lock_matrikel(herd)[1] if asks else None)
        old_email = member.email if member is not None else None
        report = YearlyHerdReport.select().where(same & (YearlyHerdReport.status == "submitted")).for_update().first()
        answered, open_choices = sub.rabbits, {}
        if completion:
            sub = merge_completion(report, sub)
            # a rabbit left to choose again ("välj igen", val null) is no entry, but the next submission keeps it
            latest = _submissions(report)[-1].data.get("rabbits") or {}
            open_choices = {k: e for k, e in latest.items() if isinstance(e, dict) and e.get("val") is None}
        draft = _draft(herd, round_)  # K1: its kept buyers are linked again or deleted, under the rabbits' locks
        kept = {int(key): claim["kopare_id"] for key, claim in (_kept_claims(draft.data) if draft else {}).items()}
        # Ångra can put a sold rabbit back on the list. Hold it from the completeness check through the receipt.
        listed_or_sold = _listed_or_sold(herd, year, _listed_5_2(herd, last))
        waiting = {int(key) for key in sub.report.get("vantande", {})} if not completion else set()
        ids = sorted(listed_or_sold | sub.rabbits.keys() | kept.keys() | waiting)
        items = _lock_items(ids, access.item.id if paper else None, report, kept.values())
        item, pages = _lock_form(access, user, herd) if paper else (None, [])
        _lock_rabbits(ids, items)
        if sub.revision != (report.revision if report else None):
            raise ArsrapportError(409, "Rapporten har ändrats.")
        # after the revision: a stale form reloads (409) rather than meet a choice it can no longer see
        held = held_membership(report, sub.report.get("ending_genbank"))
        if asks and sub.report.get("membership_after_end") != held and not _own_details(holder, access, user):
            raise ArsrapportError(403, ENDS_MEMBERSHIP_MAIN_ONLY)
        # set_member_email reserves the address under lock when the paper change is actually written.
        transfers = {}
        refusals, _ = check(
            herd,
            round_,
            access,
            report,
            sub,
            on=today(),  # not `on`: the locks may have been waited for past midnight, after the last day
            check_email=False,
            transfers=transfers,
            completion=completion,
        )
        if refusals:
            raise _cannot(refusals)
        buyers = {rabbit: t.buyer for rabbit, t in transfers.items() if t.buyer}
        link = access.code is not None
        if link:
            _limit_link_sales(herd, transfers)
            for rabbit, transfer in transfers.items():  # the mails then name no day the link did not give
                transfers[rabbit] = replace(transfer, month_only=sub.rabbits[rabbit].sald["dag"] is None)
        for rabbit in lock_sale_buyers(buyers, proposal=False, link=link):
            transfers[rabbit] = replace(transfers[rabbit], buyer=None, buyer_removed=True)
        grant = ReportGrant(
            inbox.InboxGrant(item, user, pages[0]) if paper else None, code=access.code, report=report, herd=herd
        )
        added, change = [], report is not None
        if change:  # Ändra (D5): the same row, and each changed rabbit gets the diff of the report's effects
            before = _sent_entries(_submissions(report)[-1].data)
            rows = {row["id"]: row for row in report_list(herd, year, report)}
            proposals = _proposals(report)
            report.source, report.report_date, report.revision = access.source, on, report.revision + 1
            report.data = json.dumps(sub.report)
            if paper:
                report.entered_by, report.inbox_item_id = user.id, access.item.id
            elif access.code is not None:
                report.access_code_id = access.code.id
            elif report.generated_by_id is None:  # the first login submission sets it; nothing clears it
                report.generated_by = user.id
            report.save()
            for rabbit, entry in sorted(sub.rabbits.items()):
                prev, proposal = before.get(rabbit), proposals.get(rabbit)
                if entry == prev:  # P39a: an unchanged choice writes nothing
                    continue
                want = wanted(entry, rows[rabbit], report, herd, year, on)
                transfer = transfers.get(rabbit)
                want = _split_sale(want, prev, entry, proposal, at)
                try:
                    added += apply_diff(
                        report, herd, user, grant, rabbit, want, prev, entry, last, reason=sub.reason, transfer=transfer
                    )
                except (IndividualRefused, HerdTrackingError) as exc:
                    raise _cannot([_written(rabbit, exc)]) from exc
        else:
            revision = YearlyHerdReport.select(fn.MAX(YearlyHerdReport.revision)).where(same).scalar() or 0
            voided = same & (YearlyHerdReport.status == "voided")
            received = YearlyHerdReport.select(fn.MIN(YearlyHerdReport.received_at)).where(voided).scalar()
            if paper and received is None:  # 5.5 rule 5: the day the form came, from midnight in Stockholm
                received = datetime.combine(sub.paper["received_on"], datetime.min.time(), STOCKHOLM)
            # Codex 2: the manager's current "i tid" decision, a cleared one too, goes with it as received_at does
            decided = YearlyHerdReport.select().where(voided).order_by(YearlyHerdReport.revision.desc()).first()
            report = YearlyHerdReport.create(
                herd=herd.id,
                round=round_.id,
                report_date=on,
                data=json.dumps(sub.report),
                status="submitted",
                source=access.source,
                generated_by=None if paper or access.code else user.id,
                access_code_id=access.code.id if access.code else None,
                entered_by=user.id if paper else None,
                inbox_item_id=access.item.id if paper else None,
                revision=revision + 1,  # voided rows count too, so an old tab never matches a new row
                received_at=received or at,  # 5.13: the round's first submission
                on_time_override=decided.on_time_override if decided else None,
                on_time_set_by=decided.on_time_set_by_id if decided else None,
            )
            rows = {row["id"]: row for row in report_list(herd, year)}
            for rabbit, entry in sorted(sub.rabbits.items()):
                effects = wanted(entry, rows[rabbit], None, herd, year, on)
                transfer = transfers.get(rabbit)
                try:
                    added += _write(user, rabbit, effects, herd, report, transfer, grant, last)
                except (IndividualRefused, HerdTrackingError) as exc:
                    raise _cannot([_written(rabbit, exc)]) from exc
        try:
            submission = YearlyReportSubmission.create(
                report=report.id,
                submission_key=sub.key,
                created_at=at,
                source=access.source,
                **_by(user, "user", "access_code"),
                operation_ids=grant.operation_ids,
                added_measurements=added,
                data={
                    **_with_open_choices(submitted_body(sub), open_choices),
                    "litters_added": _litters_added(herd, round_),
                    "salda_direkt": _sold_besides(herd, year, sub),
                },
                request_hash=digest,
            )
        except IntegrityError as exc:  # the key, taken meanwhile for another herd, which this lock does not cover
            raise ArsrapportError(409, KEY_TAKEN) from exc
        _follow_proposals(report, submission)
        if member is not None and paper:  # check() refused a contact change without one (ingen_huvudmedlem)
            fields, skipped = apply_paper_matrikel(herd, membership, member, submission, item, user, sub.paper)
            log_and_mail_paper_contact(herd, item, submission, user, member, fields, skipped, old_email)
        elif member is not None and access.code is not None:
            import utils.member_changes as member_changes  # pylint: disable=import-outside-toplevel  # imports this

            member_changes.record(herd, membership, member, submission, access.code, matrikel)
        elif member is not None:
            apply_login_matrikel(herd, membership, member, submission, user, matrikel)
        shown = _main_member(herd) if paper else None  # the form shows its holder, whose erasure takes it (#306)
        for page in pages:  # every page of the form; purge_after waits for the board's rule (#306, #307)
            page.done_at, page.purge_after = page.done_at or at, at + timedelta(days=WITHDRAW_DAYS)
            page.seller_member = page.seller_member_id or shown  # the holder it was first typed in under stays
            page.save()
        if paper:  # after the writes: InboxGrant needs the item "tagen"
            inbox.close_if_done(item, user)
        if completion:
            keep_draft_after_completion(herd, round_, answered, sub.key)
        else:
            drop_kept_buyers(set(kept.values()), user)  # FB6: the draft goes, and a kept buyer not linked again with it
            YearlyReportDraft.delete().where(
                (YearlyReportDraft.herd == herd.id) & (YearlyReportDraft.round == round_.id)
            ).execute()
        kind = "arsrapport.andrad" if change else "arsrapport.kvitto"
        ref = ("yearly_report_submission", submission.id)
        _mail(kind, herd, user, {"submission_id": submission.id}, ref, with_member=True)
        return receipt(submission)


# The partial answer (step 6, D9): the rabbits a paper form left out, answered on their own through Å22's link

NOTHING_MISSING = "Rapporten saknar inga kaniner att svara för. Ladda om sidan."
COMPLETION_KEYS = ("submission_key", "revision", "rabbits")


def parse_completion(body: dict) -> Submission:
    """
    P6: the partial answer as sent, a 400 that names the field otherwise. Only rabbits, each answered Finns kvar, Död
    or Såld; the report's other fields come from the report itself (merge_completion), never from the client.
    """
    _keys(body, COMPLETION_KEYS, "body")
    try:
        key = uuid.UUID(body["submission_key"])
    except (KeyError, AttributeError, TypeError, ValueError) as exc:
        raise _bad("submission_key", "Ange submission_key som ett UUID.") from exc
    if not _is_int(body.get("revision")):
        raise _bad("revision", "Ange revisionen som ett heltal.")
    raw = body.get("rabbits")
    if not isinstance(raw, dict) or not raw:
        raise _bad("rabbits", "Svara för minst en kanin.")
    rabbits = {}
    for name, value in raw.items():
        entry = _entry(name, value)
        rabbit = int(name)  # _entry took it as an id; each refusal names the rabbit's row (Codex on #472)
        if entry is None or entry.val == "ej_angiven":
            raise _bad("val", "Välj Finns kvar, Död eller Såld.", individual_id=rabbit)
        if entry.sald is not None and entry.sald["kopare_id"] is not None:  # the server's own reference (K1)
            raise _bad("kopare_id", "Ange köparen igen.", individual_id=rabbit)
        if entry.individual_id in rabbits:
            raise _bad("rabbits", "Samma kanin finns två gånger.", individual_id=rabbit)
        rabbits[entry.individual_id] = entry
    return Submission(key, body["revision"], None, rabbits, {}, None)


def _with_open_choices(body, open_choices):
    return {**body, "rabbits": {**open_choices, **body["rabbits"]}} if open_choices else body


def from_paper(report) -> bool:
    """P9: one of the report's submissions came from paper; the latest source is the link's after an answer."""
    paper = YearlyReportSubmission.select().where(
        YearlyReportSubmission.report == report.id, YearlyReportSubmission.source == "paper"
    )
    return paper.exists()


def completable(report) -> bool:
    """A submitted report from paper, not an ending, with rabbits still unstated."""
    if report is None:
        return False
    data = json.loads(report.data)
    return not data.get("ending_genbank") and bool(data.get("not_stated")) and from_paper(report)


def merge_completion(report, patch: Submission) -> Submission:
    """
    D9, P6: the answers laid over the report's latest submission, so the rest of the report, the other unstated
    rabbits, the health answer and every other rabbit stay as they were sent, and only the answered rabbits differ.
    The answered rabbits must all still be unstated. Skicka calls it under the report's lock.
    """
    if not completable(report):
        raise ArsrapportError(409, NOTHING_MISSING)
    data = json.loads(report.data)
    if not set(patch.rabbits) <= set(data["not_stated"]):
        raise ArsrapportError(409, "Kaninen är redan besvarad. Ladda om sidan.")
    rabbits = {**_sent_entries(_submissions(report)[-1].data), **patch.rabbits}
    data["not_stated"] = sorted(rabbit for rabbit, entry in rabbits.items() if entry.val == "ej_angiven")
    data["not_weighed"] = {str(rabbit): entry.ej_vagd for rabbit, entry in rabbits.items() if entry.ej_vagd}
    return replace(patch, rabbits=rabbits, report=data)


def _draft_entry(entry, form):
    """An answer as the draft holds it: the body's shape, or the form's (vikt as text), never with a buyer."""
    stored = {key: value for key, value in asdict(entry).items() if key != "individual_id"}
    if entry.sald is not None:
        sald = {key: value for key, value in entry.sald.items() if key not in ("kopare", "kopare_id")}
        stored["sald"] = sald | _mark(entry.sald.get("kopare"))
    if form:
        stored["vikt"] = "" if entry.vikt is None else f"{entry.vikt:g}".replace(".", ",")
    return stored


def keep_draft_after_completion(herd, round_, answered, key):
    """
    Question 1, alternative A (Jonas 2026-11-26): a partial answer is sent on its own and the member's other unsent
    edits stay in the draft, with its kept buyers (no drop_kept_buyers). An answered rabbit the draft still has as
    "Ej angiven" (or not at all) takes the answer, in the body and in the form copy alike; one the member had
    changed stays as they left it. The version moves on, so an autosave from before gets the 409, and the draft never
    keeps the completion's key. Its author stays (review 4): a helper's paper draft is still the helper's own to go on
    with; the answer's actor is on its submission.
    """
    draft = _draft(herd, round_)
    if draft is None:
        return
    data = json.loads(json.dumps(draft.data))  # a copy, so the save sees the change
    changed = draft.submission_key == key
    for body, form in ((data, False), (data.get("form"), True)):
        rabbits = body.get("rabbits") if isinstance(body, dict) else None
        for rabbit, entry in answered.items() if isinstance(rabbits, dict) else ():
            held = rabbits.get(str(rabbit))
            if held is None or (isinstance(held, dict) and held.get("val") == "ej_angiven"):
                rabbits[str(rabbit)] = _draft_entry(entry, form)
                changed = True
    if not changed:
        return
    draft.data, draft.submission_key = data, None if draft.submission_key == key else draft.submission_key
    draft.updated_at = max(now(), draft.updated_at + timedelta(microseconds=1)).astimezone(timezone.utc)
    draft.save()


SOLD_WITH_SKICKA = "Rapporten är redan inskickad. Försäljningen registreras när du skickar ändringarna."


def undo_sale(herd, access, user, row_id, operation_id):
    """
    The report's Ångra of a sale out of the herd (Jonas 2026-11-26): only as its seller may on the rabbit page,
    checked again here under the rabbit's lock (sale_undo_denial: their own, the latest row, within
    SALE_UNDO_WINDOW), never a sale a report wrote (REPORT_ROW) and never a link's. A manager's wider right stays on
    the rabbit page. The same `operation_id` again changes nothing.
    """
    if access.code is not None:
        raise ArsrapportError(403, "Länken kan inte ångra en försäljning.")
    row = HerdTracking.get_or_none((HerdTracking.id == row_id) & (HerdTracking.from_herd == herd.id))
    if row is None or row.kind != "TRANSFER":
        raise ArsrapportError(404, "Försäljningen finns inte.")
    with DB_PROXY.atomic():
        buyer_items([row], lock=True)  # the queue's order, as void_herd_tracking takes them again: items, rabbit
        lock_individuals([row.individual_id])
        if HerdTracking.select().where(HerdTracking.voided_operation_id == operation_id).exists():
            return
        row = HerdTracking.get_by_id(row_id)
        active = HerdTracking.select().where(HerdTracking.individual == row.individual_id, ht_not_voided())
        denial = REPORT_ROW if report_owners([row.operation_id]) else None
        denial = denial or sale_undo_denial(user, row, sorted(active, key=ht_sort_key))
        if denial:
            raise ArsrapportError(403, denial)
        void_herd_tracking(row.id, user, UNDO_REASON, operation_id, typed=False)


def sell_now(herd, round_, access, user, rabbit_id, sald, *, now=None):
    """
    The sale dialog's Spara (Jonas 2026-11-26): one rabbit's sale registered at once, as Sälj on the rabbit page
    writes it, with the rules Skicka checks: check() on a submission of that rabbit alone gives the role and its
    address rule, the buyer's year rules (report=True), a herd in the genebank or såld utanför genbanken, an erased
    buyer, the round open or a late editor, and a buyer kept across Dra tillbaka (K1). On paper the item is locked
    and checked again, and the write goes through its InboxGrant. The sale is the register's, not the report's: the
    rabbit page's Ångra undoes it, the buyer's mail is queued now, and the report lists the rabbit no more, or by
    its move after 31 December, so Skicka never writes it again. Only before the first Skicka: once a report is in,
    the sale goes with Ändra (SOLD_WITH_SKICKA). Returns the TRANSFER's operation id.
    """
    if not access.can_sell:
        raise ArsrapportError(403, "Försäljningen registreras när du skickar rapporten.")
    entry = _entry(str(rabbit_id), {"val": "sald", "sald": sald})
    body = {"rabbits": {}, "health": "inga"}
    sub = replace(parse_submission(body, paper=False), rabbits={rabbit_id: entry})
    at = now or globals()["now"]()  # the parameter hides the module's clock, which the tests patch
    on, paper = at.astimezone(STOCKHOLM).date(), access.source == "paper"
    if paper:
        form = {"inbox_item_id": access.item.id, "received_on": on, "signed_on": None, "matrikel": None}
        sub = replace(sub, paper=form)
    with DB_PROXY.atomic():
        round_ = _lock_round(round_)
        lock_report(round_, herd)
        _recheck_access(access, user, herd)
        if current_report(herd, round_) is not None:
            raise ArsrapportError(409, SOLD_WITH_SKICKA)
        draft = _draft(herd, round_)
        claim = (_kept_claims(draft.data) if draft else {}).get(str(rabbit_id))
        kept = [claim["kopare_id"]] if claim else []
        items = _lock_items([rabbit_id], access.item.id if paper else None, None, kept)
        item, pages = _lock_form(access, user, herd) if paper else (None, [])
        _lock_rabbits([rabbit_id], items)
        transfers = {}
        refusals, _ = check(herd, round_, access, None, sub, on=today(), check_email=False, transfers=transfers)
        # the rabbit's own, the round's, and the reason a late entry needs (orsak_kravs): that sale goes with Skicka
        refusals = [r for r in refusals if r.individual_id == rabbit_id or r.code in ("rundan_stangd", "orsak_kravs")]
        if refusals:
            raise _cannot(refusals, "Försäljningen kan inte registreras.")
        transfer = transfers.get(rabbit_id)
        if transfer is not None:
            transfer = replace(transfer, month_only=entry.sald["dag"] is None)
        if transfer is None:  # check() left nothing to write
            raise _cannot([_refusal(rabbit_id, "senare_handelse")], "Försäljningen kan inte registreras.")
        if transfer.buyer and lock_sale_buyers({rabbit_id: transfer.buyer}, proposal=False):
            transfer = replace(transfer, buyer=None, buyer_removed=True)
        grant = ReportGrant(inbox.InboxGrant(item, user, pages[0]) if paper else None, herd=herd)
        try:
            execute(user, rabbit_id, lambda ctx: [transfer], grant=grant)
        except (IndividualRefused, HerdTrackingError) as exc:
            raise _cannot([_written(rabbit_id, exc)], "Försäljningen kan inte registreras.") from exc
        drop_kept_buyers(set(kept), user)  # K1: one the sale did not link goes; the rabbit and its items are locked
        if draft is not None:  # the row lets go of the sale, also before the form's next save; its version stays
            draft.data = _with_entry(draft.data, str(rabbit_id), {"val": None})
            draft.save(only=[YearlyReportDraft.data])
        return grant.operation_ids[0]


def _pruned(data, choosing, defect_ids=None):
    """
    FB1: keep the rabbit entries Skicka accepts (`choosing`, ids as text) in the body and the form's copy.
    On withdrawal also prune defects by their own list of listed or sold rabbits (okand_kanin, senare_handelse).
    """

    def prune(body):
        if isinstance(body.get("rabbits"), dict):
            body = {**body, "rabbits": {key: e for key, e in body["rabbits"].items() if key in choosing}}
        if defect_ids is not None and isinstance(body.get("defects"), list):
            kept = [d for d in body["defects"] if isinstance(d, dict) and d.get("individual_id") in defect_ids]
            body = {**body, "defects": kept}
        return body

    data = prune(data)
    return {**data, "form": prune(data["form"])} if isinstance(data.get("form"), dict) else data


WITHDRAW_LATE = (
    "Rapporten kan dras tillbaka i 7 dagar efter första inskicket, medan rundan är öppen. Kontakta genbanksansvarig."
)


def withdraw(herd, round_, access, user, *, revision, reason=None, now=None) -> dict:
    """
    Dra tillbaka (fråga 15, 5.13) in one transaction under Skicka's locks: owners and caretakers while the round is
    open and until withdraw_until, editors at any time with a reason, helpers never. Every rabbit the report touched
    loses its current effects as in apply_diff, after one dry run of them all. Pending sale proposals are taken back
    and approved ones stay; through the link, so do the sales not reported through it (FB5). The row is voided,
    the draft keeps what was filled in without its key (P31) for the rabbits Skicka takes now (FB1), and Å9 is
    queued. A voided sale's buyer outside the genebank stays until kept_until, and the draft's sale names it (K1,
    K2); a sale the draft no longer has takes its buyer now (FB6). Returns the ReportView.
    """
    import utils.sale_proposal as sale_proposal  # pylint: disable=import-outside-toplevel  # it imports this module

    if access.role == "helper":
        raise ArsrapportError(403, "Genbankshjälpare kan inte dra tillbaka en rapport.")
    reason = _text(reason, "reason") if access.reads_buyers else None  # without_reason
    if access.editor and not reason:
        raise _bad("reason", "Skriv varför rapporten dras tillbaka.")
    at = now or globals()["now"]()  # the parameter hides the module's clock, which the tests patch
    last = date(round_.report_year, 12, 31)
    with DB_PROXY.atomic():
        round_ = _lock_round(round_)  # its end_date as kept_until reads it
        lock_report(round_, herd)
        _recheck_access(access, user, herd)
        # The membership before the report row and the link's change rows, as Skicka; the confirmation page takes it
        # before those rows too, so cancelling them below never deadlocks with a Bekräfta (review round 2).
        _lock_matrikel(herd)
        report = (
            YearlyHerdReport.select()
            .where(
                (YearlyHerdReport.herd == herd.id)
                & (YearlyHerdReport.round == round_.id)
                & (YearlyHerdReport.status == "submitted")
            )
            .for_update()
            .first()
        )
        if report is None or revision != report.revision:
            raise ArsrapportError(409, "Rapporten har ändrats.")
        submissions = _submissions(report)
        until = withdraw_until(report, access)
        if not access.editor and not (round_open(round_, herd.genebank_id, today()) and at <= until):
            raise ArsrapportError(403, WITHDRAW_LATE, withdraw_until=_iso(until))
        # every rabbit of every submission: one an unchanged later submission left out keeps its effects (P39a)
        rabbits = sorted({int(key) for submission in submissions for key in submission.data.get("rabbits") or {}})
        _lock_rabbits(rabbits, _lock_items(rabbits, report=report))
        ops = {str(op) for submission in submissions for op in submission.operation_ids}
        refusals, sold = _reason_refusals(reason, rabbits, _waiting_buyers(sale_proposal.pending(report))), []
        keep = set()  # the rabbits whose sale stays
        for rabbit in rabbits:
            remove = diff(current(report, rabbit), [], last)[0]
            if _not_by_link(access, remove):  # FB5: a sale the owner registered stays, as an approved proposal does
                keep.add(rabbit)
                remove = _without_sale(remove)
            if _dead_at_buyers(access, rabbit, remove, ops):
                refusals.append(_refusal(rabbit, "senare_handelse"))
                continue
            sold += [e.ref for e in remove if e.kind == "transfer"]
            refusals += _register_refusals(rabbit, remove, [], ops, access.role == "admin")
        if refusals:
            raise _cannot(refusals, "Rapporten kan inte dras tillbaka.")
        grant = ReportGrant(code=access.code, report=report, herd=herd)
        keep_until = kept_until(round_)
        keep_until = keep_until if keep_until is not None and keep_until > at else None  # none kept after it
        for rabbit in rabbits:
            try:
                apply_diff(
                    report,
                    herd,
                    user,
                    grant,
                    rabbit,
                    [],
                    None,
                    None,
                    last,
                    reason=reason,
                    keep_sales=rabbit in keep,
                    keep_buyer_until=keep_until,
                )
            except (IndividualRefused, HerdTrackingError) as exc:
                raise _cannot([_written(rabbit, exc)], "Rapporten kan inte dras tillbaka.") from exc
        for proposal in sale_proposal.pending(report):  # 8: pending proposals are taken back, approved ones stay
            sale_proposal.retract(proposal, now=at)
        report.status, report.voided_at, report.void_reason = "voided", at, reason
        for field, value in _by(user, "voided_by_user", "voided_by_access_code_id").items():
            setattr(report, field, value)
        report.save()
        draft, stamp = _draft(herd, round_), at.astimezone(timezone.utc)
        listed = report_list(herd, round_.report_year)  # FB1: only what Skicka takes now
        choosing = {str(row["id"]) for row in listed if row["state"] == "att_valja"}
        kept = {
            str(row.individual_id): {"kopare_id": row.holder_contact_id, "fran_rapport": report.id}
            for row in HerdTracking.select().where(
                HerdTracking.id.in_(sold), HerdTracking.holder_contact.is_null(False)
            )
        }
        # D10: the submission's data is already stored_body
        # not the form's
        latest = _with_marks(submissions[-1].data)
        latest = {k: v for k, v in latest.items() if k not in ("litters_added", "salda_direkt")}
        eligible = _listed_or_sold(herd, round_.report_year, (row["id"] for row in listed))
        data = _pruned(latest if draft is None else draft.data, choosing, eligible)
        bought = HerdTracking.holder_contact.is_null(False) | HerdTracking.buyer_member.is_null(False)
        rows = HerdTracking.select().where(HerdTracking.id.in_(sold), bought)
        data, gone = _with_kept(_without_marks(data, {str(row.individual_id) for row in rows}), kept)
        drop_kept_buyers(gone, user)  # FB6; Skicka's locks hold the items and the rabbits
        if draft is None:
            YearlyReportDraft.create(
                herd=herd.id,
                round=round_.id,
                data=data,
                updated_at=stamp,
                **_by(user, "updated_by_user", "updated_by_access_code"),
            )
        else:  # the version moves on, so an old tab's autosave cannot bring the key back
            draft.submission_key, draft.updated_at = None, max(stamp, draft.updated_at + timedelta(microseconds=1))
            draft.data = data
            draft.save()
        import utils.member_changes as member_changes  # pylint: disable=import-outside-toplevel  # it imports this

        member_changes.revoke_withdrawn(report, at)
        _mail("arsrapport.angrad", herd, user, {"report_id": report.id}, ("yearlyherdreport", report.id))
    return report_view(herd, round_, access, user)


def _litters_added(herd, round_):
    """
    The litters registered through the report (RegisterLitter) that no earlier submission of the herd in the round
    has listed, for the submission about to be written: read under the report's lock, so a litter written before it is
    in and one written after it is the next one's. Each is a small dict that the receipt prints as it stood.
    """
    year = round_.report_year
    listed = {
        item["id"]
        for (data,) in YearlyReportSubmission.select(YearlyReportSubmission.data)
        .join(YearlyHerdReport)
        .where(YearlyHerdReport.herd == herd.id, YearlyHerdReport.round == round_.id)
        .tuples()
        for item in data.get("litters_added") or ()
    }
    Mother = Individual.alias()
    litters = {
        row["id"]: row
        for row in Breeding.select(
            Breeding.id,
            Breeding.mother,
            Breeding.birth_date,
            Breeding.litter_size,
            Mother.number.alias("mother_number"),
        )
        .join(Mother, on=(Breeding.mother == Mother.id))
        .where(
            Breeding.breeding_herd_id == herd.id,
            Breeding.birth_date.between(date(year, 1, 1), date(year, 12, 31)),
        )
        .dicts()
    }
    # Bounded by the log's index (individual, created_at): the command ran on the doe that was the herd's at the
    # birth, so she has a herd-tracking row here (or was born here) even if the litter's mother was corrected or she
    # was sold since; and it was written in the report year or later. Within that, by the litter the command made.
    herds_rabbits = (
        HerdTracking.select(HerdTracking.individual)
        .where(HerdTracking.herd == herd.id)
        .union(Individual.select(Individual.id).where(Individual.origin_herd == herd.id))
    )
    made = IndividualCommand.select(IndividualCommand.after).where(
        IndividualCommand.individual.in_(herds_rabbits),
        IndividualCommand.created_at >= date(year, 1, 1) - timedelta(days=1),  # a day's margin for the time zone
        IndividualCommand.command == "RegisterLitter",
        IndividualCommand.after["breeding"].in_([str(i) for i in litters]),
    )
    ids = sorted({row.after["breeding"] for row in made} & litters.keys() - listed)
    return [
        {
            "id": i,
            "mother": litters[i]["mother_number"],
            "birth_date": litters[i]["birth_date"].isoformat(),
            "litter_size": litters[i]["litter_size"],
        }
        for i in ids
    ]


def _with_entry(data, key, raw):
    """A draft's body and its form copy with the rabbit's entry `raw`, or without one when `raw` has no choice."""

    def put(body):
        if not isinstance(body.get("rabbits"), dict):
            return body
        rabbits = {k: e for k, e in body["rabbits"].items() if k != key}
        return {**body, "rabbits": rabbits | ({key: raw} if raw["val"] else {})}

    data = put(data)
    return {**data, "form": put(data["form"])} if isinstance(data.get("form"), dict) else data


REJECTED_KVAR = "Försäljningen avvisades"  # S6: the Ej vägd reason of a rabbit a rejection left as Finns kvar


def settle_rejection(report, user, rabbit, then, at):
    """
    S1: the rabbit of a rejected proposal, rewritten in a submission of the manager's on the same report, under the
    caller's locks (report row, items, rabbit), and the revision moved, so a page opened before it gets 409 and never
    proposes the rejected sale again. "kvar" writes what Finns kvar writes through the report's diff, its operations
    in report_ops (FB2), with the entry's weight and hull (a January sale's), else Ej vägd, so the member's row is
    klar and may still get a weight (S6); the register's refusal is a 409 with its reason. "valj_igen" clears the
    entry (FB3). An open draft gets the same entry and a new version.
    """
    herd, round_ = report.herd, report.round
    year, on = round_.report_year, at.astimezone(STOCKHOLM).date()
    last, latest, key = date(year, 12, 31), _submissions(report)[-1], str(rabbit)
    # a January sale's 31/12 weight and hull stay; Ej vägd only without a weight
    prev = (latest.data.get("rabbits") or {}).get(key) or {}
    measured = {name: prev[name] for name in ("vikt", "hull") if prev.get(name) is not None}
    kvar = {"val": "kvar", "ej_vagd": None if "vikt" in measured else REJECTED_KVAR, **measured}
    raw = dict.fromkeys(ENTRY_KEYS) | (kvar if then == "kvar" else {"val": None})  # as submitted_body stores it
    grant, added = ReportGrant(), []
    if then == "kvar":
        entry, before = _entry(key, raw), _sent_entries(latest.data).get(rabbit)
        row, ops = next(r for r in report_list(herd, year, report) if r["id"] == rabbit), report_ops(report)
        want = wanted(entry, row, report, herd, year, on)
        remove, add = diff(current(report, rabbit), want, last, before, entry)
        if row["state"] == "via_flytt":
            refusals = [_refusal(rabbit, "senare_handelse")]
        elif row["state"] == "att_valja" and _holder_on(rabbit, last, ops) != herd.id:
            refusals = [_refusal(rabbit, "inte_innehavare")]
        else:  # one already attested outside the report (redan_rapporterad) stays as it is
            refusals = _register_refusals(rabbit, remove, add, ops, user.is_admin)
        if refusals:
            raise ArsrapportError(409, refusals[0].message, code=refusals[0].code)
        try:
            added = apply_diff(report, herd, user, grant, rabbit, want, before, entry, last)
        except (IndividualRefused, HerdTrackingError) as exc:
            refusal = _written(rabbit, exc)
            raise ArsrapportError(409, refusal.message, code=refusal.code) from exc
    YearlyReportSubmission.create(
        report=report.id,
        submission_key=uuid.uuid4(),
        created_at=at,
        source="login",
        user=user.id,
        operation_ids=grant.operation_ids,
        added_measurements=added,
        data={**latest.data, "rabbits": {**(latest.data.get("rabbits") or {}), key: raw}},
        request_hash="",  # no request: nobody retries this key
    )
    body = json.loads(report.data)  # the report's not_weighed comes from the entries, as parse_submission makes it
    body["not_weighed"] = {k: v for k, v in (body.get("not_weighed") or {}).items() if k != key}
    body["not_weighed"] |= {key: raw["ej_vagd"]} if raw["ej_vagd"] else {}
    report.revision, report.data = report.revision + 1, json.dumps(body)
    report.save(only=[YearlyHerdReport.revision, YearlyHerdReport.data])
    draft = _draft(herd, round_)
    if draft is not None:  # an Ändra in progress: an old tab's autosave gets the 409 and this draft
        draft.data = _with_entry(draft.data, key, raw)
        draft.updated_at = max(at, draft.updated_at + timedelta(microseconds=1)).astimezone(timezone.utc)
        draft.save()


def _receipt_address(params):
    """
    Where Å7 and Å8 go (U8): to the member the receipt was queued for (migration 59 names it in rows queued
    before), at an address that counts for login now, so never to a new one in its seven days' wait.
    A link's receipt carries the confirmation page of its changes: it goes only while that member is the code's and
    still the herd's main member. None cancels the mail.
    """
    submission = YearlyReportSubmission.get_or_none(YearlyReportSubmission.id == params["submission_id"])
    if submission is None:
        return None
    herd = YearlyHerdReport.get_by_id(submission.report_id).herd
    member = Member.get_or_none(Member.id == params.get("member_id"))
    if member is None:
        return None
    if submission.access_code_id is not None:
        recipient = report_code.invitation_recipient(herd)
        code = ReportAccessCode.get_by_id(submission.access_code_id)
        if recipient is None or not recipient.id == code.member_id == member.id:
            return None
    return next(iter(report_code.mail_addresses(member, now())), None)


def _member_address(params):
    """The account notice's address: one that counts for login, never a new one that waits (U8); else none."""
    member = Member.get_or_none(Member.id == params["member_id"])
    return next(iter(report_code.mail_addresses(member, now())), None) if member is not None else None


@mail_kind("arsrapport.andrad", priority=0, category="T", login_address=_receipt_address)
@mail_kind("arsrapport.kvitto", priority=0, category="T", login_address=_receipt_address)
def _kvitto(params):
    """
    Å7 and Å8 to the herd's main member: what the submission sent, from its row, so a later mail still says what
    was sent (5.4 point 5). Only end_date is the round's when the mail goes (fråga 32: texts read the round's dates).
    A link's changes that still wait when the mail goes get the confirmation page's link, their last day and the
    subject of 5.11.
    """
    submission = YearlyReportSubmission.get_or_none(YearlyReportSubmission.id == params["submission_id"])
    if submission is None:
        return None
    waiting = list(
        MemberChangeRequest.select(MemberChangeRequest.kind, MemberChangeRequest.expires_at).where(
            MemberChangeRequest.submission == submission.id,
            MemberChangeRequest.access_code.is_null(False),
            MemberChangeRequest.confirmed_at.is_null(),
            MemberChangeRequest.revoked_at.is_null(),
            MemberChangeRequest.expires_at > now(),
        )
    )
    address = _receipt_address(params) if waiting else None  # the mailbox the confirmation is bound to
    report = YearlyHerdReport.get_by_id(submission.report_id)
    received = submission.data.get("received_on") if submission.source == "paper" else None
    # Late import: arsrapport_pdf imports this module.
    from utils.arsrapport_pdf import (  # pylint: disable=import-outside-toplevel,cyclic-import
        receipt_context,
        render_pdf,
        render_text,
    )

    shown = receipt_context(report, submission)  # one read for the mail text and the attachment
    return {
        "arenden": _open_cases(report, submission),
        "attachments": [("kvittens.pdf", "application/pdf", render_pdf(shown))],
        "herd": report.herd.herd,
        "kvittens": render_text(shown),
        "datum": sv_date(date.fromisoformat(received) if received else submission.created_at.astimezone(STOCKHOLM)),
        **receipt(submission)["summary"],
        "kullar": [
            f"efter {item['mother']} född {sv_date(date.fromisoformat(item['birth_date']))}, {item['litter_size']} "
            f"{'född' if item['litter_size'] == 1 else 'födda'}"
            for item in submission.data.get("litters_added") or ()
        ],
        "end_date": sv_date(report.round.end_date),
        "andringar": f"{settings.service.host.rstrip('/')}/rapport/andringar#{confirm_token(submission.id, address)}"
        if waiting and address
        else None,
        "andringar_senast": sv_date(min(row.expires_at for row in waiting).astimezone(STOCKHOLM)) if waiting else None,
        "andrat_konto": any(row.kind == "konto" for row in waiting),
    }


def _open_cases(report, submission):
    """
    One line per open case the herd's report sent to the queue this year, as the receipt lists them: no buyer. Only
    cases that came in by the submission, so a mail that waits never lists a later one.
    """
    import utils.purchase_notice as purchase_notice  # pylint: disable=import-outside-toplevel,cyclic-import

    year, herd_ids = report.round.report_year, [report.herd_id]
    notices = [i for i in purchase_notice.open_notices(herd_ids) if purchase_notice._day(i).year == year]  # pylint: disable=protected-access
    sent = [i for i in purchase_notice.open_sent(herd_ids) if purchase_notice._day(i).year == year]  # pylint: disable=protected-access
    what = {**{i.id: "köpanmälan" for i in notices}, **{i.id: "foton av intyg och bevis" for i in sent}}
    cases = sorted((i for i in notices + sent if i.received_at <= submission.created_at), key=lambda i: i.id)
    return [f"Ärende {i.id}: {what[i.id]} för {i.ref_data['number']}" for i in cases]


def confirm_token(submission_id, address):
    """The receipt's confirmation token, bound to the mailbox it goes to: it works only while that address counts."""
    return link_token(f"andringar:{address_hash(address)}", submission_id)


@mail_kind(ACCOUNT_NOTICE, priority=0, category="T", login_address=_member_address)
def _konto_andrat(params):
    """The account notice (5.11): the account's last two digits as they are when the mail goes, so it says "nu"."""
    membership = Membership.get_or_none(Membership.id == params["membership_id"])
    number = membership.bank_account_number if membership is not None else None
    return {"account_end": masked_account(number).removeprefix("••")} if number else None  # "" for a short number


@mail_kind(A23, priority=0, category="T")
def _kontakt_andrad(params):
    """
    Å23 to the member: which details a paper form changed, the account by its last two digits as they are when the
    mail goes (params hold only ids and flags).
    """
    submission = YearlyReportSubmission.get_or_none(YearlyReportSubmission.id == params["submission_id"])
    if submission is None:
        return None
    herd = YearlyHerdReport.get_by_id(submission.report_id).herd
    flags = {field: bool(params.get(field)) for field in PAPER_FIELDS}
    # The answer the form wrote, read from its own consent row, so the mail can say Ja or Nej (Jonas 2026-11-15).
    change = (
        PublicationConsentChange.select()
        .where(PublicationConsentChange.submission_id == submission.id)
        .order_by(PublicationConsentChange.id.desc())
        .first()
    )
    value = change.value if change is not None and flags["publicering"] else {}
    ja = bool(value.get("name"))
    left_out = [label for key, label in CONSENT_LABELS.items() if ja and not value.get(key)]
    utan = " och ".join([", ".join(left_out[:-1]), left_out[-1]] if len(left_out) > 1 else left_out)
    return {"herd": herd.herd, "account_end": account_end(herd), **flags, "ja": ja, "utan": utan.capitalize()}


@recipient_kind("email_change_old")
def _old_address(request_id):
    """The old address of a member_change_request e-mail change (step 5's link path reuses it)."""
    request = MemberChangeRequest.get_or_none(MemberChangeRequest.id == request_id)
    if request is None or not request.value.get("old"):  # gone, or purged to its status (U14)
        return None
    member = Member.get_by_id(request.member_id)
    return Recipient(request.value["old"], f"{member.first_name} {member.last_name}")


@mail_kind("arsrapport.angrad", priority=0, category="T")
def _angrad(params):
    """Å9 to the herd's main member: the report was withdrawn, on the day it was voided."""
    report = YearlyHerdReport.get_or_none(YearlyHerdReport.id == params["report_id"])
    if report is None or report.voided_at is None:
        return None
    return {"herd": report.herd.herd, "datum": sv_date(report.voided_at.astimezone(STOCKHOLM))}


@mail_kind("arsrapport.forsaljning_avvisad", priority=1, category="T")
def _forsaljning_avvisad(params):
    """F4, to the herd's main member: the sale proposal was rejected, with its reason; `kvar` says how it ended."""
    proposal = SaleProposal.get_or_none(SaleProposal.id == params["proposal_id"])
    if proposal is None or proposal.state != "avvisad":
        return None
    rabbit, report = proposal.individual, proposal.report
    return {
        "number": rabbit.number,
        "name": rabbit.name or "",
        "herd": report.herd.herd,
        "reason": proposal.reason,
        "kvar": bool(params.get("kvar")),
        "year": report.round.report_year,
    }


def _still_holds(row):
    """The rabbit is in the row's herd since the row: no active row after it, in the register's order, names another."""
    later = (
        HerdTracking.select(HerdTracking.id, HerdTracking.herd)
        .where(
            HerdTracking.individual == row.individual_id,
            HerdTracking.kind.in_(("BIRTH", "TRANSFER", "CORRECTION")),
            ht_not_voided(),
        )
        .order_by(*ht_order_desc())
    )
    for other in later:
        if other.id == row.id:
            return True
        if other.herd_id != row.herd_id:
            return False
    return False


@mail_kind("arsrapport.kop_godkant", priority=1, category="T")
def _kop_godkant(params):
    """
    FB4/#540, to the buyer herd's main member: a move into the herd dated on or before 31/12 was registered after its
    report came in. None when the row is voided, the rabbit has moved on or been unpromoted since, the report is no
    longer the herd's submitted one in an open round, or a mail has gone for a row of the rabbit and report that was
    voided since (a corrected move). `proposal_id` is a mail queued before #540, built on the approved proposal.
    """
    if "proposal_id" in params:
        proposal = SaleProposal.get_or_none(SaleProposal.id == params["proposal_id"])
        if proposal is None or proposal.state != "godkand" or proposal.to_herd_id is None:
            return None
        moved = HerdTracking.get_or_none(HerdTracking.id == proposal.herd_tracking_id)
        if moved is None or moved.voided_at is not None:
            return None
        report = current_report(proposal.to_herd, proposal.report.round)
        if report is None:
            return None
        no_day = dayless(proposal.submission.data, proposal.individual_id, "sald")
        return _purchase_mail_fields(report, proposal.individual, proposal.sale_date, no_day)
    row = HerdTracking.get_or_none(HerdTracking.id == params["herd_tracking_id"])
    if row is None or row.voided_at is not None or row.individual.voided or not _still_holds(row):
        return None
    rabbit = row.individual
    if rabbit.death_date is not None or rabbit.death_note:  # a death recorded since: nothing to choose
        return None
    report = YearlyHerdReport.get_or_none(YearlyHerdReport.id == params["report_id"])
    if report is None or report.status != "submitted" or not round_open(report.round, report.herd.genebank_id, today()):
        return None
    sent = MailMessage.select(MailMessage.params).where(
        MailMessage.kind == "arsrapport.kop_godkant",
        MailMessage.status == "sent",
        MailMessage.params.contains({"individual_id": row.individual_id, "report_id": report.id}),
    )
    replaced = {p.params["herd_tracking_id"] for p in sent} - {row.id}
    if (
        replaced
        and HerdTracking.select()
        .where(HerdTracking.id.in_(replaced), HerdTracking.voided_operation_id == row.operation_id)
        .exists()
    ):  # the move this one replaces told the buyer already
        return None
    no_day = str(row.operation_id) in month_only([row.operation_id])
    return _purchase_mail_fields(report, rabbit, coerce_date(row.herd_tracking_date), no_day)


def _purchase_mail_fields(report, rabbit, sale_date, no_day):
    pending = (
        PendingLitter.select()
        .where(
            PendingLitter.herd == report.herd_id,
            PendingLitter.round == report.round_id,
            PendingLitter.mother == rabbit.id,
        )
        .exists()
    )
    return {
        "number": rabbit.number,
        "mother": (rabbit.name or rabbit.number) if pending else None,
        "datum": sv_date(sale_date, month_only=no_day),
    }


LITTER_MAIL = "arsrapport.kull_kan_slutforas"


@mail_kind(LITTER_MAIL, priority=1, category="T")
def _kull_kan_slutforas(params):
    """
    #584, to the buyer herd's main member: the doe a litter in a report waited for came, and the litter can be finished
    in the report, or once its round has closed registered under Kullar och parningar. None when the move is voided,
    the litter finished or removed since, or the litter told of already (_litter_told). The main member's
    forsaljning.svar gives way to it (sale_request).
    """
    row = HerdTracking.get_or_none(HerdTracking.id == params["herd_tracking_id"])
    litters = _ready_litters(row) if row is not None and row.voided_at is None else []
    if not litters or _litter_told(row, litters):
        return None
    litter, rabbit = litters[0], row.individual
    no_day = str(row.operation_id) in month_only([row.operation_id])
    return {
        "number": rabbit.number,
        "mother": rabbit.name or rabbit.number,
        "herd": row.herd.herd,
        "datum": sv_date(coerce_date(row.herd_tracking_date), month_only=no_day),
        "year": litter.round.report_year,
        "closed": not round_open(litter.round, row.herd.genebank_id, today()),
    }


def _litter_told(row, litters):
    """
    #540's mail of this move names the litter when it goes, or a mail went of a move that brought the doe into the herd
    by the birthday, after the litter was saved: a correction, or the doe bought back, tells nothing again. A mail of a
    move dated after the birth does not count: Slutför could not finish the litter then.
    """
    report_mail = MailMessage.get_or_none(MailMessage.dedupe_key == f"arsrapport.kop_godkant:herd_tracking:{row.id}")
    if report_mail is not None and report_mail.status in ("queued", "sending"):
        if (_kop_godkant(report_mail.params) or {}).get("mother"):
            return True
    went = (
        MailMessage.select()
        .join(HerdTracking, on=(MailMessage.ref_id == HerdTracking.id))
        .where(
            MailMessage.kind.in_((LITTER_MAIL, "arsrapport.kop_godkant")),
            MailMessage.status.in_(("sent", "logged")),
            MailMessage.ref_type == "herd_tracking",
            HerdTracking.individual == row.individual_id,
            HerdTracking.herd == row.herd_id,
            HerdTracking.herd_tracking_date <= litters[0].birth_date,
            MailMessage.created_at >= max(litter.created_at for litter in litters),
        )
    )
    return went.exists()


def queue_kop_besked(row, user):
    """
    #540: a TRANSFER row (the writer's transaction, only from a user's route) into a herd whose report is in, dated
    in the round's year, while the round is open. Not when the report is a paper form: it has no link to change it
    with, and the status view's flag tells the genebank manager. One mail per row; the build skips a repeat of a
    corrected move. The buyer's report lock is tried, never waited for.
    #584: a litter in a report that waited for the doe is told of too (_tell_litter).
    """
    _tell_litter(row, user)
    when = coerce_date(row.herd_tracking_date)
    round_ = YearlyReportRound.get_or_none(YearlyReportRound.report_year == when.year)
    herd = row.herd
    if round_ is None:
        return
    # Not a waiting lock: the writer holds the rabbit's and the seller's locks already, and a Skicka or a notice holds
    # this one and waits for those (a deadlock in CI). A Skicka in flight is then missed, and the flag shows it.
    DB_PROXY.execute_sql("SELECT pg_try_advisory_xact_lock(%s, hashtext(%s))", (_REPORT_LOCK, f"{round_.id}/{herd.id}"))
    report = current_report(herd, round_)
    if report is None or report.source == "paper" or not round_open(round_, herd.genebank_id, today()):
        return
    params = {"herd_tracking_id": row.id, "individual_id": row.individual_id, "report_id": report.id}
    _mail("arsrapport.kop_godkant", herd, user, params, ("herd_tracking", row.id), dedupe=f"herd_tracking:{row.id}")


def _tell_litter(row, user):
    """
    #584: the doe's litters waiting in a report of the herd she moved to: a notice, and a mail that gives way to #540's
    when that one names them (_litter_told).
    """
    litters = _ready_litters(row)
    if litters:
        _notify_litter(row, litters, user)
        params = {"herd_tracking_id": row.id}
        _mail(LITTER_MAIL, row.herd, user, params, ("herd_tracking", row.id), dedupe=f"herd_tracking:{row.id}")


def _ready_litters(row):
    """
    The litters of the move's doe waiting in the herd's reports, first born first, that she now stood in the herd for
    on their birthday. A move dated after a birth does not make it ready: Slutför then asks for the sale date to be
    corrected, and the correction's move tells.
    """
    litters = PendingLitter.select().where(PendingLitter.herd == row.herd_id, PendingLitter.mother == row.individual_id)
    return [litter for litter in litters.order_by(PendingLitter.birth_date) if inbox.kit_ready(litter)]


def _notify_litter(row, litters, user):
    """
    The buyer's accounts that may still open the herd, the main member's and those that saved the litters, but not
    the one that moved the doe, hear that the litter can be finished, or once the round has closed registered under
    Kullar och parningar. An account told since the litters were saved is not told again. Only the main member gets
    a mail, and these stay out of the digest (inbox.LITTER_NOTICES).
    """
    holder = inbox.herd_holder(row.herd_id)
    kind = "kull_kan_slutforas" if round_open(litters[0].round, row.herd.genebank_id, today()) else "kull_registreras"
    accounts = {holder and holder.user_id, *(litter.created_by_id for litter in litters)} - {None, user.id}
    told = Notice.select(Notice.user).where(
        Notice.kind.in_(list(inbox.LITTER_NOTICES)),
        Notice.individual == row.individual_id,
        Notice.created_at >= max(litter.created_at for litter in litters),
    )
    for account in User.select().where(User.id.in_(sorted(accounts)), User.id.not_in(told), User.is_active):
        if account.owns_herd_of(row.herd):
            inbox.notify(account.id, kind, None, individual=row.individual_id, mailed=True)


def stale_link_retry(key, herd, round_):
    """
    The retry of a link's submission by a later code of the same herd (a reissue): the old code is revoked, so the
    answer is 403 `lank_ogiltig` and not the 409 of a key that is someone else's. Returns when it is not that case.
    """
    saved = (
        YearlyReportSubmission.select(YearlyReportSubmission, YearlyHerdReport)
        .join(YearlyHerdReport)
        .where(YearlyReportSubmission.submission_key == key, YearlyReportSubmission.access_code.is_null(False))
        .first()
    )
    if saved is not None and (saved.report.herd_id, saved.report.round_id) == (herd.id, round_.id):
        require_valid_code(saved.access_code_id, herd)


# Kullar under Y: register litters directly and keep those awaiting a purchase in the report.

LITTER_KEYS = ("pending_id", "mother_id", "mother_item_id", "father_id", "birth_date", "litter_size", "litter_size6w")


def _litter_counts(body, new):
    """The body's counts: `litter_size` (born) and `litter_size6w`, which may be null, a preliminary count."""
    counts = {}
    for key in ("litter_size", "litter_size6w"):
        if key not in body:
            if key == "litter_size" and new:
                raise _bad(key, "Ange antal födda.")
            continue
        value = body[key]
        if not (_is_int(value) or (value is None and key == "litter_size6w")):
            raise _bad(key, "Ange antalet som ett heltal.")
        counts[key] = value
    return counts


def _litter_body(body, *, new):
    """A POST (`new`) or PATCH body as the wrappers take it; a PATCH takes only the counts."""
    if not isinstance(body, dict):
        raise ArsrapportError(400, "Skicka kullen som JSON.")
    _keys(body, LITTER_KEYS if new else ("litter_size", "litter_size6w", "only_if_missing"), "kull")
    fields = _litter_counts(body, new)
    if new:
        if "mother_id" in body and "mother_item_id" in body:
            raise ArsrapportError(422, "Välj en enda mor till kullen.")
        for key in ("mother_item_id" if "mother_item_id" in body else "mother_id", "father_id"):
            if not _is_int(body.get(key)):
                raise _bad(key, "Välj kaninen.")
            fields[key] = body[key]
        fields["birth_date"] = _day(body.get("birth_date"), "birth_date")
        fields.setdefault("litter_size6w", None)
    return fields


def _litter_refused(exc):
    """The command's refusal as the report's problem: 409 `samma_kull` with the litter, 403, 404 or a 422."""
    message = exc.envelope.get("message") or "Kullen kan inte sparas."
    if isinstance(exc, SameLitter):
        return ArsrapportError(409, message, code="samma_kull", breeding_id=exc.envelope["breeding_id"])
    if exc.envelope.get("code") == "parent_death":
        return ArsrapportError(
            422,
            message + " Stämmer inte dödsdatumet? Tryck på ”Hittar du inte modern eller fadern?” "
            "och skriv det till genbanksansvarig.",
        )
    if message == "Forbidden":
        return ArsrapportError(403, "Du har inte rätt att ändra kullar i besättningen.")
    if message == "Individual not found":
        return ArsrapportError(404, "Kaninen finns inte.")
    if message.startswith("Kullen finns inte"):
        return ArsrapportError(404, message)
    if message == LITTER_CHANGED:
        return ArsrapportError(409, message)
    return ArsrapportError(422, message)


def require_round_open(herd, round_, access):
    """
    The round open for a write from the report that is not the report itself (a litter, a rabbit, a photo): an editor
    or a helper also after its last day, as Skicka; otherwise 409 rundan_stangd.
    """
    on = today()
    activated = _activations(round_).where(YearlyReportRoundGenebank.genebank == herd.genebank_id).exists()
    if not (round_open(round_, herd.genebank_id, on) or ((access.editor or access.role == "helper") and activated)):
        raise ArsrapportError(409, "Rundan är inte öppen.", code="rundan_stangd")


PHOTO_NOT_OURS = "Fotot hör inte till den här rapporten. Ladda upp det igen."
PHOTO_USED = "Fotot gäller redan en annan kanin. Ladda upp ett nytt foto av intyget."
PHOTO_GONE = "Fotot kan inte användas längre. Ladda upp det igen."


def report_photo_document(item, herd):
    """
    The document of a photo uploaded through the report (…/foto, G5) in `item`, which the caller has locked: the
    herd's own, bound to nothing yet, and one the queue can still check (scrapped, retyped, dismissed or with its
    original gone, it is no longer). The rabbit's registration and the purchase notice bind it under these rules.
    """
    if (item.herd_id, item.kind, item.ref_type) != (herd.id, "kontroll", "individual"):
        raise ArsrapportError(403, PHOTO_NOT_OURS, field="photo")
    if item.ref_id is not None:
        raise ArsrapportError(409, PHOTO_USED, field="photo")
    document = item.documents.order_by(InboxDocument.id).first()
    if (
        item.state in inbox.CLOSED_STATES
        or document is None
        or (document.doc_type, document.done_at) != ("intyg", None)
        or document.original_path is None
    ):
        raise ArsrapportError(409, PHOTO_GONE, field="photo")
    return document


def _litter_write(herd, round_, access, user, write):
    """
    Runs write(grant, locked_round) under the report lock. Rechecks the round, access and paper item as Skicka does.
    A litter leaves the report's received_at unchanged.
    """
    with DB_PROXY.atomic():
        round_ = _lock_round(round_)  # first, as Skicka: a round closed meanwhile is read here
        lock_report(round_, herd)
        require_round_open(herd, round_, access)
        _recheck_access(access, user, herd)
        paper = access.item is not None
        item, pages = _lock_form(access, user, herd) if paper else (None, [])
        report = current_report(herd, round_)
        grant = ReportGrant(
            inbox.InboxGrant(item, user, pages[0]) if paper else None, code=access.code, report=report, herd=herd
        )
        try:
            return write(grant, round_)
        except IndividualRefused as exc:
            raise _litter_refused(exc) from exc


def _require_pending_litter_write(herd, round_, access):
    if access.item is not None:
        raise ArsrapportError(409, "En kull som väntar på modern kan inte ändras från en pappersrapport.")
    if not round_open(round_, herd.genebank_id, today()):
        raise ArsrapportError(409, "Rundan är inte öppen.", code="rundan_stangd")


def send_kit(herd, round_, access, actor, pending_id, body, photos):
    from utils.purchase_notice import send_staged_photos  # pylint: disable=import-outside-toplevel

    def write(_grant, locked_round):
        _require_pending_litter_write(herd, locked_round, access)
        _keys(body, ("number", "answer", "weight", "buyer_herd", "sold_on", "document_id", "transcription"), "unge")
        parts = parse_number(body.get("number"))
        if parts is None or parts[0] != herd.herd:
            raise _bad("number", f"Skriv ungens individnummer från intyget, med {herd.herd}- först.")
        number = body["number"].strip().upper()
        duplicate = inbox.kit_items(herd, pending_id=pending_id, year=locked_round.report_year, number=number).first()
        if duplicate:
            raise ArsrapportError(409, f"Du har redan lämnat intyget för {number} (ärende {duplicate.id}).")
        pending = (
            PendingLitter.select()
            .where(PendingLitter.id == pending_id, PendingLitter.round == locked_round, PendingLitter.herd == herd)
            .for_update()
            .first()
        )
        if pending is None:
            raise ArsrapportError(409, "Kullen finns inte längre bland kullar som väntar på modern.")
        if not _is_int(body.get("document_id")):
            raise _bad("photo", "Ladda upp ett foto av intyget.")
        answer = body.get("answer")
        if answer not in ("kvar", "sald"):
            raise _bad("answer", "Välj Finns kvar eller Såld.")
        weight = _vikt(body.get("weight"))
        if weight is not None and not 0 < weight <= 20:
            raise _bad("weight", "Ange vikten i kilo, större än 0 och högst 20.")
        buyer = body.get("buyer_herd")
        if isinstance(buyer, str):
            buyer = buyer.strip().upper() or None
        if buyer is not None and (
            answer != "sald" or not isinstance(buyer, str) or not re.fullmatch(r"[A-Z]{1,3}[0-9]{1,6}", buyer)
        ):
            raise _bad("buyer_herd", "Ange köparens besättningsnummer om ungen är såld.")
        kit = {
            "pending_id": pending_id,
            "number": number,
            "year": locked_round.report_year,
            "answer": answer,
            "weight": weight,
            "buyer_herd": buyer,
        }
        if body.get("sold_on") is not None:
            sold = _day(body["sold_on"], "sold_on")
            if answer != "sald" or sold.isoformat() != body["sold_on"] or not pending.birth_date <= sold <= today():
                raise _bad("sold_on", "Ange ett säljdatum från kullens födelsedag till i dag för en såld unge.")
            kit["sold_on"] = sold.isoformat()
        item = send_staged_photos(
            herd,
            access,
            actor,
            {body["document_id"]: "intyg"},
            photos,
            {inbox.WAITING_KIT: kit},
            state="ny" if inbox.kit_ready(pending) else inbox.WAITING_FOR_LITTER,
            readings={body["document_id"]: body.get("transcription")},
        )
        return {"id": item.id, "vantande_kullar": pending_litters(herd, locked_round)}

    return _litter_write(herd, round_, access, actor, write)


def delete_pending_litter(herd, round_, access, actor, pending_id):
    def write(_grant, locked_round):
        _require_pending_litter_write(herd, locked_round, access)
        pending = (
            PendingLitter.select()
            .where(PendingLitter.id == pending_id, PendingLitter.herd == herd, PendingLitter.round == locked_round)
            .for_update()
            .first()
        )
        if pending is None:
            raise ArsrapportError(404, "Kullen finns inte i rapporten.")
        inbox.remove_pending_litter(pending)

    _litter_write(herd, round_, access, actor, write)
    return {"vantande_kullar": pending_litters(herd, round_)}


def _lock_pending_litter(herd, round_, pending_id, fields):
    query = PendingLitter.select().where(PendingLitter.herd == herd, PendingLitter.round == round_).for_update()
    if pending_id is None:
        parent = (
            PendingLitter.mother_item == fields["mother_item_id"]
            if "mother_item_id" in fields
            else PendingLitter.mother == fields["mother_id"]
        )
        return query.where(parent, PendingLitter.birth_date == fields["birth_date"]).first()
    pending = query.where(PendingLitter.id == pending_id).first()
    if pending is None:
        raise ArsrapportError(409, "Kullen är redan slutförd.")
    if pending.mother_id is None:
        raise ArsrapportError(409, "Modern är inte registrerad. Ladda om sidan.")
    if (pending.mother_id, pending.father_id, pending.birth_date) != (
        fields["mother_id"],
        fields["father_id"],
        fields["birth_date"],
    ):
        raise ArsrapportError(409, "Föräldrarna eller födelsedatumet stämmer inte med den sparade kullen.")
    if pending.mother.voided:
        raise ArsrapportError(409, "Modern finns inte i din besättning.")
    return pending


def _save_litter_if_waiting(herd, round_, access, actor, fields, saved, item):
    birth = fields["birth_date"]
    mother = None
    if item is not None:
        purchase_date = date.fromisoformat(item.ref_data["date"])
        if birth < purchase_date:
            raise ArsrapportError(
                422, f"Kullen föddes före köpdatumet {sv_date(purchase_date)}. Då är det säljarens kull."
            )
    else:
        mother_id = fields["mother_id"]
        waiting = _waiting_rabbits(herd, round_.report_year, include_earlier=True).get(mother_id)
        if not waiting or waiting["sex"] != "female":
            if saved is not None and saved.mother.voided:
                raise ArsrapportError(409, "Modern finns inte i din besättning.")
            return None
        mother = Individual.get_by_id(mother_id)
        if litter_mother_in_herd(mother, herd, birth):
            return None
        _require_pending_litter_write(herd, round_, access)
        if birth < waiting["sale_date"]:
            raise ArsrapportError(422, mother_outside_herd_at_birth(herd.herd, birth))
    father = litter_father(herd, fields["father_id"])
    check_litter_date_and_counts(round_.report_year, birth, fields["litter_size"], fields["litter_size6w"])
    mating = None
    if mother is not None:
        mating = open_mating(herd, mother.id, father.id, birth) or sellers_mating(
            litter_birth_herd(mother, birth), mother, father.id, birth, waiting["sale_date"]
        )
        if mating is None and (elsewhere := mating_elsewhere(herd, mother.id, father.id, birth)):
            raise ArsrapportError(422, elsewhere)  # now, not on Slutför after the approval
    check_litter_breeding_dates(mother, father, birth, fields["litter_size"], mating, herd.id)
    if saved is None:
        saved = PendingLitter.create(herd=herd, round=round_, **fields, created_by=actor.id)
    else:
        PendingLitter.update(
            father=father.id, litter_size=fields["litter_size"], litter_size6w=fields["litter_size6w"]
        ).where(PendingLitter.id == saved.id).execute()
    return saved


def add_litter(herd, round_, access, actor, body, *, account):
    """Register a litter, or save it in the report while the purchase of its mother is pending."""
    fields = _litter_body(body, new=True)

    pending_id = body.get("pending_id")
    if "pending_id" in body and not (_is_int(pending_id) and pending_id > 0):
        raise _bad("pending_id", "Välj en kull som väntar på modern.")

    def write(grant, locked_round):
        year = locked_round.report_year
        item = None
        if "mother_item_id" in fields:
            _require_pending_litter_write(herd, locked_round, access)
            if pending_id is not None:
                raise ArsrapportError(409, "Ladda om sidan för att slutföra kullen med den registrerade modern.")
            item = (
                _purchase_items([herd.id], herd.genebank_id)
                .where(InboxItem.id == fields["mother_item_id"])
                .for_update()
                .first()
            )
            # Registration binds the document under the same item lock. Read it after acquiring that lock.
            if item is None or _bound_documents().where(InboxDocument.item == item.id).exists():
                raise ArsrapportError(422, "Välj ett öppet köpinskick som ännu inte är knutet till en kanin.")
        if pending_id is not None:
            _require_pending_litter_write(herd, locked_round, access)
        pending = _lock_pending_litter(herd, locked_round, pending_id, fields)
        if pending_id is None:
            if saved := _save_litter_if_waiting(herd, locked_round, access, actor, fields, pending, item):
                return {"pending_id": saved.id, "vantande_kullar": pending_litters(herd, locked_round)}
            if pending is not None and access.item is None:
                _require_pending_litter_write(herd, locked_round, access)
        if pending is not None:
            key = {name: fields[f"{name}_id"] for name in ("mother", "father")}
            known = Breeding.get_or_none(breeding_herd_id=herd, birth_date=fields["birth_date"], **key)
            if known is not None:  # registered another way (Registrera födsel): the waiting row is settled, not refused
                confirm_pending_litter_size(actor, pending, known, grant, litter_size6w=fields["litter_size6w"])
                inbox.finish_pending_litter(pending, known)
                return {"id": known.id, "vantande_kullar": pending_litters(herd, locked_round)}
        try:
            litter = register_litter(actor, **fields, herd=herd.herd, year=year, grant=grant)
        except MotherOutsideHerdAtBirth:
            if pending is None or access.item is not None:
                raise
            # register_litter rolled back. Commit the case under the pending row's lock before returning the refusal.
            return _pending_litter_case(herd, pending, year, access, actor)
        result = {"id": litter.id}
        if pending is not None:
            inbox.finish_pending_litter(pending, litter)
            result["vantande_kullar"] = pending_litters(herd, locked_round)
        mail_added(herd, access, account, "breeding", litter.id)
        return result

    result = _litter_write(herd, round_, access, actor, write)
    if isinstance(result, ArsrapportError):
        raise result
    return result | {"litters": report_litters(herd, round_.report_year)}


MISSING_PARENT_REASONS = {
    "kop_syns_inte": "Jag har köpt föräldern, men den syns inte i listan",
    "finns_inte": "Föräldern finns inte i Stamboken och jag har inget intyg",
    "annat": "Annat",
}


def report_missing_parent(herd, round_, access, user, *, number, reason, text):
    """
    #551, "Hittar du inte modern eller fadern?": the last way out when a litter's parent cannot be chosen, after a
    purchase notice or a rabbit added from its certificate. A text item in the genebank's queue (the queue's own
    `meddelande` kind, made by create_upload with no documents), with the number, the reason and the member's text;
    the report can go in without the litter. One item per number and report year, of any state, and at most five,
    so the queue gets no flood. Written as the report is, under its lock, while the round is open (`access`).
    """
    number = number.strip().upper() if isinstance(number, str) else ""
    if not number or len(number) > 32:
        raise ArsrapportError(422, "Skriv förälderns nummer.", field="number")
    if not isinstance(reason, str) or reason not in MISSING_PARENT_REASONS:
        raise ArsrapportError(422, "Välj varför.", field="reason")
    if not isinstance(text, str) or len(text) > 300:
        raise ArsrapportError(422, "Skriv högst 300 tecken.", field="text")
    text = text.strip()
    if reason == "annat" and not text:
        raise ArsrapportError(422, "Skriv ett meddelande när du väljer Annat.", field="text")
    year = round_.report_year
    message = (
        f"Årsrapport {year}, kull: hittar inte föräldern {number} i Stamboken. Skäl: {MISSING_PARENT_REASONS[reason]}."
    )
    if text:
        message += " " + text

    with DB_PROXY.atomic():
        round_ = _lock_round(round_)
        lock_report(round_, herd)
        require_round_open(herd, round_, access)
        _recheck_access(access, user, herd)
        if access.item is not None:
            raise ArsrapportError(409, "Pappersrapporten skickar inga sådana ärenden.")
        existing = list(
            InboxItem.select(InboxItem.id, InboxItem.ref_data).where(
                InboxItem.herd == herd,
                InboxItem.ref_data.contains({inbox.MISSING_PARENT: {"year": year}}),
            )
        )
        for item in existing:
            if item.ref_data[inbox.MISSING_PARENT]["number"] == number:
                raise ArsrapportError(
                    409, f"Du har redan skickat det här till genbanksansvarig (ärende {item.id}).", field="number"
                )
        if len(existing) >= 5:
            raise ArsrapportError(
                409,
                "Du har redan skickat fem sådana ärenden för den här rapporten. "
                "Skriv i rapportens meddelande i stället.",
            )
        item = _report_message(
            herd, access, user, message, {inbox.MISSING_PARENT: {"number": number, "year": year, "reason": reason}}
        )
        _text_receipt(item, access, user)
    return {"id": item.id}


def _report_message(herd, access, user, message, ref_data):
    code = access.code
    detail = {"via": user.username, "access_code_id": code.id} if code else {}
    item, _ = inbox.create_upload(
        None if code else user,
        herd,
        message,
        [],
        kind="meddelande",
        ref_data=ref_data,
        member=code.member_id if code else resolve_own_membership(user),
        **detail,
    )
    return item


def _pending_litter_case(herd, pending, year, access, actor):
    # register_litter rolled back its locks. Serialize this check and the case with transfers and their undo.
    lock_individuals([pending.mother_id])
    mother = Individual.get_by_id(pending.mother_id)
    if mother.voided:
        return ArsrapportError(409, "Modern finns inte i din besättning.")
    if litter_mother_in_herd(mother, herd, pending.birth_date):
        return ArsrapportError(409, "Innehavet har ändrats. Försök slutföra kullen igen.")
    refusal = mother_outside_herd_at_birth(herd.herd, pending.birth_date)
    if mother.current_herd != herd:  # no completed purchase to investigate
        return ArsrapportError(409, refusal)
    birth = sv_date(pending.birth_date)
    sale_date = (
        HerdTracking.select(fn.MIN(HerdTracking.herd_tracking_date))
        .where(
            HerdTracking.individual == mother.id,
            HerdTracking.herd == herd,
            HerdTracking.kind == "TRANSFER",
            HerdTracking.herd_tracking_date > pending.birth_date,
            ht_not_voided(),
        )
        .scalar()
    )
    if sale_date:
        message = (
            f"Kontrollera säljdatumet för {mother.number} i årsrapporten för {year}. "
            f"Kullen föddes den {birth}. Registrerat säljdatum är {sv_date(sale_date)}."
        )
        detail = "Säljdatumet behöver rättas, och genbanksansvarig har fått ett ärende om det."
    else:
        message = (
            f"Kontrollera innehavet för {mother.number} i årsrapporten för {year}. "
            f"Kullen föddes den {birth}, och ingen överföring till besättningen finns efter det."
        )
        detail = "Genbanksansvarig har fått ett ärende om att kontrollera innehavet."
    key = {inbox.PENDING_LITTER: {"pending_id": pending.id}}
    if not InboxItem.select().where(InboxItem.ref_data.contains(key)).exists():
        data = {
            "year": year,
            "pending_id": pending.id,
            "mother": mother.number,
            "birth_date": _iso(pending.birth_date),
            "sale_date": _iso(sale_date),
        }
        _report_message(herd, access, actor, message, {inbox.PENDING_LITTER: data})
    # the case exists, so the member is told it, not to register the purchase again
    return ArsrapportError(422, f"Modern stod inte i {herd.herd} på födelsedagen {birth}. {detail}")


HELP_LIMIT = 5
HELP_MAX_TEXT = inbox.MAX_NOTE
# #939: "Jag skickar intyget med post", a help item of its own: one per rabbit, so more of them than questions
POST_SUBJECT = "Intyg kommer med post"
POST_LIMIT = 30


def report_help(herd, round_, access, user, *, text, post=False):
    """
    #473, "Få hjälp": the member's question about the report to the genebank's queue, as a text item like
    report_missing_parent's, with the report year and the page it came from. It can be sent through a
    link to the round's end date and with the account's access also after it (Jonas 2026-12-16; #302), and at most
    HELP_LIMIT per herd and report year; the receipt invites replies to the same item instead.
    """
    if not isinstance(text, str) or len(text) > HELP_MAX_TEXT:
        raise ArsrapportError(422, f"Skriv högst {HELP_MAX_TEXT} tecken.", field="text")
    text = text.strip()
    if not text:
        raise ArsrapportError(422, "Skriv din fråga.", field="text")
    year = round_.report_year
    page = "länksidan" if access.code else "årsrapportsidan"

    with DB_PROXY.atomic():
        round_ = _lock_round(round_)
        lock_report(round_, herd)
        _recheck_access(access, user, herd)
        if access.item is not None:
            raise ArsrapportError(409, "Pappersrapporten skickar inga frågor.")
        code = access.code
        sender = (None, code.member_id) if code else (user.id, None)  # create_upload's sender_user and member below
        about = "intyg med post" if post else "fråga"
        message = f"Årsrapport {year}, {about} från {page}: {text}"
        sent = list(
            InboxItem.select(
                InboxItem.id,
                InboxItem.state,
                InboxItem.message,
                InboxItem.sender_user,
                InboxItem.member,
                InboxItem.ref_data,
            ).where(InboxItem.herd == herd, InboxItem.ref_data.contains({inbox.HELP: {"year": year}}))
        )
        for item in sent:  # the sender's own question again, as after an answer lost on the way: its open case
            same = (item.sender_user_id, item.member_id if code else None) == sender
            if same and item.state in inbox.OPEN_STATES and item.message == mask_tokens(message):
                return {"id": item.id}
        # the notices of post and the questions are counted apart
        if sum(bool(item.ref_data[inbox.HELP].get("post")) == post for item in sent) >= (
            POST_LIMIT if post else HELP_LIMIT
        ):
            raise ArsrapportError(
                409,
                "Du har redan skickat många sådana meddelanden. Svara på kvittot om du vill lägga till något."
                if post
                else "Du har redan skickat fem frågor för den här rapporten. "
                "Svara på kvittot om du vill lägga till något.",
            )
        detail = {"via": user.username, "access_code_id": code.id} if code else {}
        item, _ = inbox.create_upload(
            None if code else user,
            herd,
            message,
            [],
            kind="meddelande",
            ref_data={
                inbox.HELP: {
                    "year": year,
                    "page": "lanksida" if code else "arsrapport",
                    **({"post": True} if post else {}),
                }
            },
            **({"subject": POST_SUBJECT} if post else {}),
            member=code.member_id if code else resolve_own_membership(user),
            **detail,
        )
        _text_receipt(item, access, user)
    return {"id": item.id}


def _text_receipt(item, access, user):
    """The receipt of a report's text item (#551, #473): "Vi har fått ditt meddelande", as #552's for a case."""
    import utils.purchase_notice as purchase_notice  # pylint: disable=import-outside-toplevel,cyclic-import

    purchase_notice.receipt_for(item, 0, access, user, message=True)


_HELP_LOCK = 0x48424846  # "HBHF": classid of the advisory lock on a herd's registration help items


def registration_help(user, herd, mother, father, birth_date, *, text="", post=False):
    """
    "Få hjälp" at registration (#484): the litter needs a number that is taken and registered rabbits get new numbers,
    so the genebank's manager renumbers. A text item in the genebank's queue, as report_help's but with no report
    round, naming the herd and the litter by mother, father and birth date, never by a database id, and the breeder's
    own line. Only someone who may register in the herd sends it, at most HELP_LIMIT per herd and litter.
    """
    from utils.registration import may_register  # pylint: disable=import-outside-toplevel,cyclic-import

    if not isinstance(text, str) or len(text) > HELP_MAX_TEXT:
        raise ArsrapportError(422, f"Skriv högst {HELP_MAX_TEXT} tecken.", field="text")
    if not may_register(user, herd):
        raise ArsrapportError(403, "Du får inte registrera kaniner i besättningen.")
    # the item is read by the queue (item_detail): numbers and the date, never a database id
    litter = {"mother": getattr(mother, "number", None), "father": getattr(father, "number", None)}
    litter["born"] = str(birth_date)
    parents = f"mor {litter['mother'] or 'okänd'}, far {litter['father'] or 'okänd'}"
    message = (
        f"Registrering i {herd.herd}: kullen född {birth_date} ({parents}) ska ha ett kullnummer som är taget, och "
        "registrerade kaniner får nya nummer. Årets kullar behöver numreras om."
    )
    if text.strip():
        message += f" Uppfödaren skriver: {text.strip()}"
    key, limit = inbox.REGISTRATION_HELP, HELP_LIMIT
    if post:
        if not text.strip():
            raise ArsrapportError(422, "Skriv vilket intyg det gäller.", field="text")
        message = f"Registrering i {herd.herd}, intyg med post: {text.strip()}"
        key, limit = inbox.POSTED_CERTIFICATE, POST_LIMIT
    with DB_PROXY.atomic():
        DB_PROXY.execute_sql("SELECT pg_advisory_xact_lock(%s, %s)", (_HELP_LOCK, herd.id))
        sent = InboxItem.select().where(InboxItem.herd == herd, InboxItem.ref_data.contains({key: litter}))
        if sent.count() >= limit:
            raise ArsrapportError(
                409,
                "Du har redan skickat många sådana meddelanden för den här kullen. "
                if post
                else "Du har redan bett om hjälp fem gånger för den här kullen. "
                + "Svara på kvittot om du vill lägga till något.",
            )
        item, _ = inbox.create_upload(
            user,
            herd,
            message,
            [],
            kind="meddelande",
            ref_data={key: litter},
            **({"subject": POST_SUBJECT} if post else {}),
            member=resolve_own_membership(user),
        )
        _text_receipt(item, Access(role="owner"), user)
    return {"id": item.id}


ADDED_KINDS = {"breeding": "arsrapport.ny_kull", "individual": "arsrapport.ny_kanin"}


ADDED_ROLES = {
    "admin": "Stambokens administratör",
    "manager": "Genbanksansvarig",
    "helper": "En genbankshjälpare",
    "caretaker": "En skötare",
}


def mail_added(herd, access, account, ref_type, ref_id):
    """Tell the main member when someone else added a litter or a rabbit."""
    if not account.is_authenticated:
        return
    # A legacy owner grant can belong to someone other than the main member.
    role = "caretaker" if access.role == "owner" else access.role
    if access.role == "code":  # admins and this genebank's managers use their own access
        role = "helper" if herd.genebank_id in (account.is_helper or ()) else "caretaker"
    params = {f"{ref_type}_id": ref_id, "actor_id": account.id, role: True}
    _mail(ADDED_KINDS[ref_type], herd, account, params, (ref_type, ref_id), other_actor_only=True)


def _added_by(params, ref_type):
    """Resolve the account name at send time. The queue only stores ids and role flags."""
    if "actor_id" in params:
        user = User.get_or_none(User.id == params["actor_id"])
        role = next(role for role in ADDED_ROLES if params.get(role))
    else:
        # Older queued receipts have only the reference and the queue row's creator.
        ref_id = params[f"{ref_type}_id"]
        key = f"{ADDED_KINDS[ref_type]}:{ref_id}"
        row = MailMessage.get_or_none(MailMessage.dedupe_key == key)
        if row is None or row.created_by_id is None:
            return None
        if Member.select().where(Member.id == row.recipient_id, Member.user == row.created_by_id).exists():
            return None
        user = row.created_by
        role = "caretaker"
        if user.is_admin:
            role = "admin"
        elif row.genebank_id in (user.is_manager or ()):
            role = "manager"
        elif row.genebank_id in (user.is_helper or ()):
            role = "helper"
    if user is None:
        return ADDED_ROLES[role]
    return (user.google_name or "").strip() or (user.fullname or "").strip() or ADDED_ROLES[role]


@mail_kind("arsrapport.ny_kull", priority=0, category="T")
def _ny_kull(params):
    """The receipt of a litter added through the report: the herd, the mother and the birth date as they stand."""
    litter = Breeding.get_or_none(Breeding.id == params["breeding_id"])
    if litter is None or litter.mother_id is None or litter.birth_date is None:
        return None
    name = _added_by(params, "breeding")
    if name is None:
        return None
    return {
        "namn": name,
        "herd": litter.breeding_herd_id.herd,
        "mother": litter.mother.number,
        "birth_date": sv_date(litter.birth_date),
    }


@mail_kind("arsrapport.ny_kanin", priority=0, category="T")
def _ny_kanin(params):
    """The receipt of a rabbit added through the report from its certificate: the herd and the rabbit's number."""
    rabbit = Individual.get_or_none(Individual.id == params["individual_id"])
    if rabbit is None or rabbit.voided:
        return None
    name = _added_by(params, "individual")
    if name is None:
        return None
    return {"namn": name, "herd": rabbit.origin_herd.herd, "number": rabbit.number}


def change_litter(herd, round_, access, user, breeding_id, body):
    """PATCH kull/<id>: the counts of one of the herd's litters, confirmed or changed (a certified one is refused)."""
    fields = _litter_body(body, new=False)
    if "litter_size6w" not in fields:
        raise _bad("litter_size6w", "Ange antal levande vid 6 veckor, eller lämna tomt.")
    year = round_.report_year
    litter = Breeding.get_or_none(Breeding.id == breeding_id)
    if litter is None or litter.breeding_herd_id.id != herd.id or (litter.birth_date or date.min).year != year:
        raise ArsrapportError(404, "Kullen finns inte i besättningens rapport.")
    _litter_write(
        herd,
        round_,
        access,
        user,
        lambda grant, _: confirm_litter_size(
            user,
            litter.id,
            fields["litter_size6w"],
            year=year,
            grant=grant,
            litter_size=fields.get("litter_size"),
            herd=herd.herd,
            only_if_missing=body.get("only_if_missing") is True,
        ),
    )
    return {"id": litter.id, "litters": report_litters(herd, year)}


def _father_query(herd, year, mated_from):
    """report_fathers' males: the genebank's, alive in the mating's time and born by the year's end (#551)."""
    return (
        Individual.select(
            Individual.id, Individual.number, Individual.name, Individual.death_date, Individual.death_note
        )
        .select_extend(Breeding.birth_date)
        .join(Herd, on=(Individual.origin_herd == Herd.id))
        .switch(Individual)
        .join(Breeding, JOIN.LEFT_OUTER, on=(Individual.breeding == Breeding.id))
        .where(
            Herd.genebank == herd.genebank_id,
            Herd.herd.not_in(OUTSIDE_GENEBANK_HERDS),
            Individual.sex == "male",  # a castrated male too: the register accepts him as a father
            not_voided(),
            Individual.death_date.is_null(True) | (Individual.death_date >= mated_from),
            Breeding.birth_date.is_null(True) | (Breeding.birth_date <= date(year, 12, 31)),
        )
    )


def report_fathers(herd, year, number=None):
    """
    The father picker: the herd's genebank's males that lived in `year` or in the longest gestation before it, since
    a litter of early January was mated in December (_parent_row), for a code session too, which has no use of
    the logged-in searches. Nothing else about them. Only males seen since the year before (_seen_since_year_before)
    or at most OLDER_YEARS old (#541),
    born by the year's end and not dead by a death note before the mating's year (_alive_by_note, as on the list).
    With `number`, the one male of that exact number under the same rules, of any age and seen or not (#551): no
    member is left without a father the register has; an empty or overlong number finds none.
    """
    mated_from = date(year, 1, 1) - timedelta(days=MAX_GESTATION_DAYS)
    males = _father_query(herd, year, mated_from)
    if number is None:
        males = males.where(_seen_since_year_before(year) | _young_enough(year)).order_by(Individual.number)
    elif not number.strip() or len(number) > 32:
        return []
    else:
        males = males.where(Individual.number == number.strip().upper())
    # a note gives the year only: one of the mating's year may have come after it, as a death date of December may
    eve = date(mated_from.year - 1, 12, 31)
    return [_parent_row(r) for r in males.dicts() if _alive_by_note(r, eve)]


def report_mothers(herd, year, *, include_waiting):
    """
    The mother picker, for a code session too: the herd's does at any time in `year` (_parent_row), those sold
    or dead since included, since a litter of May can be added in the autumn; not a doe that left the herd before
    the year, nor one neither seen since the year before (_seen_since_year_before) nor at most OLDER_YEARS old (#541),
    born after the year or dead by a
    death note before it (_alive_by_note, as on the list). The command still checks the doe's holder on the birth
    date.
    """
    first, last = date(year, 1, 1), date(year, 12, 31)
    does = (
        Individual.select(
            Individual.id, Individual.number, Individual.name, Individual.death_date, Individual.death_note
        )
        .select_extend(Breeding.birth_date)
        .join(Breeding, JOIN.LEFT_OUTER, on=(Individual.breeding == Breeding.id))
        .where(
            Individual.sex == "female",
            not_voided(),
            in_herd_during(herd, first, last),
            Individual.death_date.is_null(True) | (Individual.death_date >= first),
            Breeding.birth_date.is_null(True) | (Breeding.birth_date <= last),
            _seen_since_year_before(year) | _young_enough(year),  # #541: as the list's optional part
        )
    )
    # A doe sold and bought back can be in both sets. Only the digital report can handle her pending purchase.
    waiting = _waiting_rabbits(herd, year, include_earlier=True) if include_waiting else {}
    eve = first - timedelta(days=1)
    mothers = {r["id"]: _parent_row(r) for r in does.dicts() if _alive_by_note(r, eve)}
    for rabbit, row in waiting.items():
        if row["sex"] == "female":
            mother = _parent_row(row | {"id": rabbit}) | {"vantande": True, "fran": row["from"]}
            if rabbit in mothers:
                mother["aterkop"] = True
            mothers[rabbit] = mother
    choices = list(mothers.values())
    if include_waiting:
        items = _purchase_items([herd.id], herd.genebank_id).where(
            ~fn.EXISTS(_bound_documents().where(InboxDocument.item == InboxItem.id)),
            InboxItem.ref_data["date"] <= last.isoformat(),
        )
        choices.extend(_purchase_mother_row(item) for item in items)
    return sorted(choices, key=lambda row: row["number"])


def _parent_row(row):
    """
    A picker's row: id, number, name, and the birth date, so the member sees an old rabbit's age (#541), and the
    death date, so the dialog leaves out a doe dead before the litter's birth (#551; the command refuses her).
    """
    return {
        "id": row["id"],
        "number": row["number"],
        "name": row["name"],
        "birth_date": _iso(row["birth_date"]),
        "death_date": _iso(row["death_date"]),
    }


def report_parent(herd, number):
    """
    The registration form's lookup by number (4b, L10), for a code session too: a rabbit of the herd's genebank, with
    what the form compares against the photo (name, colour, parents), and a doe's litters born in this herd, which
    fill in the kit's litter. None for any other number, so a link learns nothing outside its genebank.
    """
    rabbit = Individual.get_or_none((Individual.number == number) & not_voided())
    if rabbit is None or rabbit.origin_herd.genebank_id != herd.genebank_id:
        return None
    litter = rabbit.breeding

    def named(parent):
        return {"number": parent.number, "name": parent.name} if parent is not None else None

    litters = (
        Breeding.select()
        .where(Breeding.mother == rabbit.id, Breeding.breeding_herd_id == herd.id, Breeding.birth_date.is_null(False))
        .order_by(Breeding.birth_date.desc())
        if rabbit.sex == "female"
        else []
    )
    return {
        "number": rabbit.number,
        "name": rabbit.name,
        "sex": rabbit.sex,
        "color": rabbit.color.name if rabbit.color_id else None,
        "mother": named(litter.mother if litter else None),
        "father": named(litter.father if litter else None),
        "litters": [
            {
                "id": row.id,
                "birth_date": row.birth_date.isoformat(),
                "father": row.father.number if row.father_id else None,
                "litter_size": row.litter_size,
                "litter_size6w": row.litter_size6w,
                "preliminary": row.litter_size6w_preliminary,
                "registration_closed": registration_closed(herd.herd, row),
            }
            for row in litters
        ],
    }


def genebank_colors(herd):
    """The colour names of the herd's genebank, which the registration accepts (it drops any other name)."""
    return [row.name for row in Color.select(Color.name).where(Color.genebank == herd.genebank_id).order_by(Color.name)]


def genebank_color_options(herd):
    """The same colours with number and comment, in number order: the colour picker's list (#786)."""
    rows = Color.select().where(Color.genebank == herd.genebank_id).order_by(Color.id)
    return [{"id": row.id, "name": row.name, "comment": row.comment} for row in rows]
