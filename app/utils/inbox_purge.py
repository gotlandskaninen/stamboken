"""
The intake queue's retention (docs/inkorg.md, "Gallring"): the rules of the nightly job inbox_purge.

A row lets go of a file before the file goes: the rows change in a transaction with their items locked (every
write through the queue locks its item first, so none can save a stale document over ours), and the files are
removed after the commit. A crash in between leaves a file that no row names, never a row naming a missing file,
and remove_orphans takes such files a day later.
Only originals are removed, and only inside PRIVATE_UPLOAD_FOLDER/inkorg/original: the masked copy on the rabbit
and the inbox_operation trace stay. Every rule takes `now` and is idempotent.
"""

import logging
import os
from datetime import datetime, time, timedelta

from peewee import SQL, Case, fn

import utils.inbox as inbox
import utils.inbox_gmail as inbox_gmail
import utils.settings as settings
from utils.database import (
    DB_PROXY,
    GmailProcessed,
    Herd,
    HerdTracking,
    InboxDocument,
    InboxEvent,
    InboxItem,
    InboxOperation,
    MailMessage,
    Member,
    MemberChangeRequest,
    Notice,
    PendingLitter,
    YearlyReportRound,
)
from utils.herd_tracking import forget_member_buyer, sold_on
from utils.inbox_move_answer import moved_answers
from utils.mail import address_hash, forget_recipient

logger = logging.getLogger("herdbook.inbox_purge")

ORIGINAL_TYPES = ("intyg", "bevis")  # certificates and proofs; other photos are kept until decided
# Reply sender IDs are only needed while there is text to erase.
EVENT_TEXT_FIELDS = [
    "text",
    "subject",
    "note",
    "not_saved",
    "not_saved_reasons",
    "sender_member",
    "sender_user",
    "uploader",
]
OPENED_MONTHS = 13
MESSAGE_MONTHS = 13
SEX_REASON_MONTHS = 12  # the free text of a sex request after it closed (#682), as proposed for #402
NOTE_MONTHS = 12  # an internal note and a "Varför?", from when it was written (#402, #403)
# #407: a waiting item reminds its handler after a week, and the genebank's managers too after two.
WAITING_STATES = ("vantar_uppfodare", "ofullstandig", "hos_genbanksansvarig")
REMIND_WAITING_AFTER = inbox.WAITED_LONG
ESCALATE_WAITING_AFTER = inbox.WAITED_TOO_LONG
JUNK_AFTER = timedelta(days=30)
GMAIL_PROCESSED_AFTER = timedelta(days=60)
CHANGE_REQUEST_AFTER = timedelta(days=30)  # the mail queue's limit (spec 6)
STALLED_AFTER = timedelta(days=14)
ORPHAN_AFTER = timedelta(days=1)  # an upload in progress has written its files but not committed its rows
HELD_AFTER = timedelta(days=1)  # a report photo held for a purchase or a rabbit whose dialog was left


def _lock(items):
    """The items (a query of ids) locked in the queue's order; returns their ids."""
    query = InboxItem.select(InboxItem.id).where(InboxItem.id.in_(items)).order_by(InboxItem.id).for_update()
    return [item_id for (item_id,) in query.tuples()]


def _null_originals(where):
    """
    In the caller's transaction: the documents matching `where` let go of their originals, and of what the model
    read on them; returns the paths.
    """
    _lock(InboxDocument.select(InboxDocument.item).where(where))
    rows = InboxDocument.select(InboxDocument.id, InboxDocument.original_path)
    rows = list(rows.where(where & InboxDocument.original_path.is_null(False)).tuples())
    if rows:
        waiting = Case(
            None,
            [(InboxDocument.interpretation_status.in_(("vantar", "for_litet")), "av")],
            InboxDocument.interpretation_status,
        )
        # The model's reading and the proposal from it are a transcription of the photo: they go with it, and so
        # does the sender's own (#463).
        query = InboxDocument.update(
            original_path=None,
            interpretation_status=waiting,
            interpretation=None,
            proposal=None,
            transcription=None,
            transcription_proposal=None,
            field_frames=None,
        )
        query.where(InboxDocument.id.in_([document_id for document_id, _ in rows])).execute()
    return [path for _, path in rows]


def _clear_event_text(where):
    events = InboxEvent.update(detail=SQL("detail - %s::text[]", [EVENT_TEXT_FIELDS]))
    return events.where(where & SQL("detail ?| %s::text[]", [EVENT_TEXT_FIELDS])).execute()


def _clear_text(items):
    """The items' text: the message, and the free text in their events (the events, kinds, times and users stay)."""
    cleared = InboxItem.update(message=None).where(InboxItem.id.in_(items) & InboxItem.message.is_null(False))
    return cleared.execute() + _clear_event_text(InboxEvent.item.in_(items))


def _erase_notes(where):
    """The internal notes matching `where` go, and the reasons ("Varför?") of the matching events."""
    gone = InboxEvent.delete().where((InboxEvent.kind == inbox.NOTE_EVENT) & where).execute()
    events = InboxEvent.update(detail=SQL("detail - %s", ["varfor"]))
    return gone + events.where(where & SQL("detail ?| %s::text[]", [["varfor"]])).execute()


def remove_originals(paths, folder="inkorg/original"):
    """
    After the commit: removes the originals the rows let go of, but only files directly in the originals folder
    (a path naming anything else, also a copy, is kept). Logs counts, never names. Returns how many went.
    """
    folder = os.path.realpath(inbox.private_path(folder))
    removed = kept = failed = 0
    for relative in paths:
        path = os.path.realpath(inbox.private_path(relative))
        if os.path.dirname(path) != folder:
            kept += 1
            continue
        try:
            os.remove(path)
            removed += 1
        except FileNotFoundError:
            pass
        except OSError:
            failed += 1
    if kept:
        logger.warning("Kept %s inbox files named outside the originals folder", kept)
    if failed:
        logger.error("Could not remove %s inbox originals; no row names them any more", failed)
    return removed


def _purgeable():
    """
    The items no waiting litter of a report needs: its mother's purchase and its kits' certificates stay until it is
    finished, but never longer than the originals' months after the round's last day.
    """
    pending_id = InboxItem.ref_data[inbox.WAITING_KIT]["pending_id"]
    since = (inbox.now() - inbox.months(settings.inbox.original_months)).date()
    linked = (
        PendingLitter.select(PendingLitter.id)
        .join(YearlyReportRound)
        .where(
            (PendingLitter.mother_item == InboxItem.id) | (PendingLitter.id.cast("text") == pending_id),
            YearlyReportRound.end_date >= since,
        )
    )
    return InboxItem.select(InboxItem.id).where(~fn.EXISTS(linked))


def _delete_rows(where, *, erasure=False):
    """
    In the caller's transaction: deletes the items matching `where`, with their documents, events and notices, and
    the mail queue forgets their sender. An item that put something on a rabbit (inbox.saved_items) stays, and loses its
    originals and its text instead. Returns the paths for remove_originals.
    """
    ids = _lock(InboxItem.select(InboxItem.id).where(where))
    if not erasure:
        ids = [item_id for (item_id,) in _purgeable().where(InboxItem.id.in_(ids)).tuples()]
    kept = [item_id for (item_id,) in inbox.saved_items().where(InboxDocument.item.in_(ids)).distinct().tuples()]
    gone = [item_id for item_id in ids if item_id not in kept]
    documents = InboxDocument.select(InboxDocument.original_path).where(
        InboxDocument.item.in_(gone) & InboxDocument.original_path.is_null(False)
    )
    paths = [path for (path,) in documents.tuples()]
    for pending in (
        PendingLitter.select().where(PendingLitter.mother_item.in_(gone)).order_by(PendingLitter.id).for_update()
    ):
        inbox.remove_pending_litter(pending)
    InboxItem.delete().where(InboxItem.id.in_(gone)).execute()
    for item_id in gone:
        forget_recipient("inbox_sender", item_id)
    if kept:
        paths += _null_originals(InboxDocument.item.in_(kept))
        _clear_text(kept)
        if erasure:
            _erase_notes(InboxEvent.item.in_(kept))
    return gone, paths


def _delete_items(where):
    """
    _delete_rows in a transaction of its own, the files after the commit; returns how many items went. An item with a
    typed-in form whose photo is left (arsrapport.submit sets purge_after on its pages) stays, as one that put
    something on a rabbit, and loses its other originals and its text: the form's pages keep theirs until the board
    decides (#306, #568).
    """
    form = inbox.typed_in_form()
    forms = InboxDocument.select(InboxDocument.item).where(form)
    with DB_PROXY.atomic():
        _lock(InboxItem.select(InboxItem.id).where(where))
        held = InboxItem.select(InboxItem.id).where(where & InboxItem.id.in_(forms))
        held = [item_id for (item_id,) in held.tuples()]
        gone, paths = _delete_rows(where & InboxItem.id.not_in(forms))
        if held:
            paths += _null_originals(InboxDocument.item.in_(held) & ~form)
            _clear_text(held)
    remove_originals(paths)
    return len(gone)


def _older_than(items, when):
    """The ids of those `items` (a query) whose retention_start is before `when`; the rows are few, so in Python."""
    return [item.id for item in items.where(InboxItem.received_at < when) if inbox.retention_start(item) < when]


def purge_originals(now):
    """Originals of certificates and proofs some months after their item's retention start, and its text with them."""
    eligible = InboxItem.select().where(InboxItem.id.in_(_purgeable()))
    limit = now - inbox.months(settings.inbox.original_months)
    old = _older_than(eligible, limit)
    with DB_PROXY.atomic():
        ids = _lock(InboxItem.select(InboxItem.id).where(InboxItem.id.in_(old)))
        # read again under the locks: an answer that came meanwhile starts the months anew
        ids = _older_than(InboxItem.select().where(InboxItem.id.in_(ids)), limit)
        old = _purgeable().where(InboxItem.id.in_(ids))
        paths = _null_originals(InboxDocument.item.in_(old) & InboxDocument.doc_type.in_(ORIGINAL_TYPES))
        has_documents = InboxItem.id.in_(InboxDocument.select(InboxDocument.item))
        _clear_text(
            InboxItem.select(InboxItem.id).where(InboxItem.id.in_(old) & has_documents)
        )  # a message keeps its own
    return remove_originals(paths)


def purge_due(now):
    """
    A document's original once its own purge_after has passed, before the months. The yearly report sets it on every
    page of a form when the form is typed in, but a form keeps its photo until the board decides how long (#306, #568).
    """
    with DB_PROXY.atomic():
        paths = _null_originals(
            (InboxDocument.purge_after < now)
            & (InboxDocument.doc_type != "arsblankett")
            & InboxDocument.item.in_(_purgeable())
        )
    return remove_originals(paths)


def _current_sale(row):
    """
    The active row a proof's sale became: the row itself, or, for one a correction voided, the move into the same
    herd that the correction wrote for the rabbit (the first; one only into GX1/MX1, _outside_pairs), followed through
    later corrections. None when the chain ends without an active row, or loops (a nightly job never spins).
    """
    seen = set()
    while row is not None and row.voided_at is not None:
        if row.id in seen:
            return None
        seen.add(row.id)
        row = (
            HerdTracking.select()
            .where(
                (HerdTracking.operation_id == row.voided_operation_id)
                & (HerdTracking.individual == row.individual_id)
                & (HerdTracking.herd == row.herd_id)
                & HerdTracking.kind.in_(("TRANSFER", "CORRECTION"))
            )
            .order_by(HerdTracking.id)
            .first()
        )
    return row


def purge_sold_proofs(now):  # pylint: disable=unused-argument  # every rule takes the clock
    """
    A proof's original once its rabbit is sold on (herd_tracking.sold_on, as for the buyer's contact details); a
    proof of two rabbits (#507) once both are. A proof of a sale later corrected still names the voided row: the
    sale is then the row the corrections made of it (_current_sale). The document's link stays as it is.
    """
    proofs = InboxDocument.select(
        InboxDocument.id, InboxDocument.herd_tracking_id, InboxDocument.second_herd_tracking_id
    ).where(
        (InboxDocument.doc_type == "bevis")
        & InboxDocument.original_path.is_null(False)
        & InboxDocument.herd_tracking_id.is_null(False)
    )
    sale, later = HerdTracking.alias(), HerdTracking.alias()

    def moved_on(link):
        current = _current_sale(HerdTracking.get_or_none(HerdTracking.id == link))
        if current is None:
            return False
        query = (
            sale.select()
            .join(later, on=(later.individual == sale.individual))
            .where((sale.id == current.id) & sold_on(sale, later))
        )
        if current.buyer_member_id:  # the member taking the rabbit home to its herd is no resale (#507)
            buyer = Member.get_or_none(Member.id == current.buyer_member_id)
            if buyer is not None:
                query = query.where(
                    later.herd.not_in(Herd.select(Herd.id).where(Herd.membership == buyer.membership_id))
                )
        return query.exists()

    def sold(found):
        return [
            proof.id
            for proof in found
            if moved_on(proof.herd_tracking_id)
            and (proof.second_herd_tracking_id is None or moved_on(proof.second_herd_tracking_id))
        ]

    named = sold(proofs)
    if not named:
        return 0
    with DB_PROXY.atomic():
        # read again under the items' locks: a second rabbit linked meanwhile (#507) may not be sold on
        _lock(InboxDocument.select(InboxDocument.item).where(InboxDocument.id.in_(named)))
        named = sold(proofs.where(InboxDocument.id.in_(named)))
        paths = _null_originals(
            (InboxDocument.doc_type == "bevis") & InboxDocument.id.in_(named) & InboxDocument.item.in_(_purgeable())
        )
    return remove_originals(paths)


def purge_erased_members(now):  # pylint: disable=unused-argument  # every rule takes the clock
    """
    What still names an anonymized member after the erasure (#507): a sale or a proof saved in the same moment as
    the erasure, which it did not see. As at the erasure, a sale with the member as its buyer loses them, and the
    photos of the member's sales and of the documents that name the member go (erase_person_from_inbox).
    """
    # matrikel imports this module
    from utils.matrikel import ANONYMIZED_FIRST_NAME, ANONYMIZED_LAST_NAME  # pylint: disable=import-outside-toplevel

    erased = Member.select(Member.id).where(
        (Member.first_name == ANONYMIZED_FIRST_NAME) & (Member.last_name == ANONYMIZED_LAST_NAME)
    )
    kept = InboxDocument.original_path.is_null(False)
    named = {
        m
        for (m,) in HerdTracking.select(HerdTracking.buyer_member).where(HerdTracking.buyer_member.in_(erased)).tuples()
    }
    for field in (InboxDocument.seller_member, InboxDocument.buyer_member):
        named |= {m for (m,) in InboxDocument.select(field).where(kept & field.in_(erased)).tuples()}
    # a note written in the same moment as the erasure (#403)
    notes = InboxEvent.select(InboxEvent.detail).where(InboxEvent.kind == inbox.NOTE_EVENT)
    about = {e.detail.get("about_member") for e in notes} - {None}
    named |= {m for (m,) in erased.where(Member.id.in_(list(about))).tuples()} if about else set()
    paths = []
    with DB_PROXY.atomic():
        for member in Member.select().where(Member.id.in_(sorted(named))) if named else []:
            paths += erase_person_from_inbox(member, None, forget_member_buyer(member.id))
    return remove_originals(paths)


def _incomplete():
    return InboxItem.select().where(InboxItem.state == "ofullstandig")


def remind_incomplete(now):
    """
    inlasning.paminnelse once to the sender of an item still "ofullstandig" 11 months after its retention start
    (once per such date).
    """
    old = now - inbox.months(inbox.REMIND_MONTHS)
    queued = 0
    with DB_PROXY.atomic():
        for item in InboxItem.select().where(InboxItem.id.in_(_older_than(_incomplete(), old))):
            marked = item.events.where((InboxEvent.kind == "lage") & InboxEvent.detail.contains({"to": "ofullstandig"}))
            marked = marked.order_by(InboxEvent.id.desc()).first()
            params = {"item_id": item.id, "event_id": marked.id} if marked else None
            since = inbox.retention_start(item)
            key = f"inlasning.paminnelse:{item.id}" + (f":{since:%Y-%m-%d}" if since != item.received_at else "")
            if params and inbox.mail_sender(item, "inlasning.paminnelse", params, dedupe_key=key):
                queued += 1
    return queued


def purge_incomplete(now):
    """An item left "ofullstandig" a year after its retention start."""
    old = _older_than(_incomplete(), now - inbox.months(inbox.INCOMPLETE_MONTHS))
    return _delete_items((InboxItem.state == "ofullstandig") & InboxItem.id.in_(old))


def purge_junk(now):
    """An item closed as junk ("skrap") 30 days after it closed."""
    return _delete_items((InboxItem.state == "skrap") & (InboxItem.closed_at < now - JUNK_AFTER))


def purge_held(now):
    """
    A report photo held for a purchase or a rabbit (`ref_data` inbox.PURPOSE) a day after it came in, with its file:
    never sent (S7), taken by a notice or bound to a rabbit, so its dialog was left (Släng, a closed tab), and nothing
    saved from it in the queue. Read again under the items' locks, so one sent or bound meanwhile stays as it is.
    """
    held = (
        (InboxItem.kind == "kontroll")
        & (InboxItem.ref_type == "individual")
        & InboxItem.ref_id.is_null(True)
        & InboxItem.ref_data.has_key(inbox.PURPOSE)
        & (InboxItem.received_at < now - HELD_AFTER)
        & InboxItem.id.not_in(inbox.saved_items())
    )
    with DB_PROXY.atomic():
        _lock(InboxItem.select(InboxItem.id).where(held))
        gone, paths = _delete_rows(held)
    remove_originals(paths)
    return len(gone)


def purge_messages(now):
    """
    A closed mail, message, purchase notice (#543), sex request (#368) or sale request (#374) without documents
    13 months after it closed, and so an upload whose photos were put in another item (#878), for its questions'
    text. One whose mail was moved into another item (#412) stays while that one has a photo's
    original: by it an erasure finds whose the photo is, once the answer has lost its sender with its text.
    """
    no_documents = InboxItem.id.not_in(InboxDocument.select(InboxDocument.item))
    closed = InboxItem.state.in_(inbox.CLOSED_STATES) & (InboxItem.closed_at < now - inbox.months(MESSAGE_MONTHS))
    kinds = InboxItem.kind.in_(("meddelande", "mail")) | InboxItem.ref_type.in_(
        (*inbox.DECIDED_ELSEWHERE, "kopanmalan")  # a notice's receipt invites a text answer (#543)
    )
    kinds |= InboxItem.id.in_(InboxEvent.select(InboxEvent.item).where(InboxEvent.kind == "svar_flyttat"))
    photos = InboxDocument.select(InboxDocument.item).where(InboxDocument.original_path.is_null(False))
    return _delete_items(kinds & closed & no_documents & InboxItem.id.not_in(inbox.came_as(photos)))


def purge_sex_reasons(now):
    """
    A closed sex request's reason, and the text of its questions, answers and rejection, 12 months after it closed
    (#682). The mails that quoted it lose their copy in Sent the next night.
    """
    old = (InboxItem.ref_type == inbox.SEX_CHANGE) & InboxItem.state.in_(inbox.CLOSED_STATES)
    old &= InboxItem.closed_at < now - inbox.months(SEX_REASON_MONTHS)
    with_text = SQL("detail ?| %s::text[]", [[*EVENT_TEXT_FIELDS, "reason"]])
    old &= InboxItem.message.is_null(False) | InboxItem.id.in_(InboxEvent.select(InboxEvent.item).where(with_text))
    with DB_PROXY.atomic():
        ids = _lock(InboxItem.select(InboxItem.id).where(old))
        cleared = _clear_text(InboxItem.select(InboxItem.id).where(InboxItem.id.in_(ids)))
        events = InboxEvent.update(detail=SQL("detail - %s", ["reason"]))  # not in EVENT_TEXT_FIELDS: every item's
        cleared += events.where(InboxEvent.item.in_(ids) & SQL("detail ?| %s::text[]", [["reason"]])).execute()
        quoted = (MailMessage.ref_type == "inbox_item") & MailMessage.ref_id.in_(ids)
        quoted &= MailMessage.kind.in_(("inlasning.kon", "inlasning.fraga"))
        MailMessage.update(trash_sent_copy=True).where(quoted).execute()
    return cleared


def purge_notes(now):
    """Internal notes and "Varför?" reasons 12 months after they were written (#402, #403)."""
    return _erase_notes(InboxEvent.at < now - inbox.months(NOTE_MONTHS))


def purge_opened(now):
    """The log of who opened an item, after 13 months."""
    old = now - inbox.months(OPENED_MONTHS)
    return InboxEvent.delete().where((InboxEvent.kind == "oppnad") & (InboxEvent.at < old)).execute()


def remove_orphans(now):
    """
    Files directly in the originals and the copies folders that no row names: a removal that failed or never ran
    after its commit, an upload whose transaction rolled back, a temporary file. Only files older than a day, so a
    file whose row is not committed yet (an upload in progress) is never touched; same path guard as above.
    """
    named = set()
    for column in (InboxDocument.original_path, InboxDocument.public_path):
        named.update(path for (path,) in InboxDocument.select(column).where(column.is_null(False)).tuples())
    removed = 0
    for folder in ("inkorg/original", "inkorg/kopia"):
        try:
            entries = list(os.scandir(inbox.private_path(folder)))
        except FileNotFoundError:
            continue
        orphans = [
            f"{folder}/{entry.name}"
            for entry in entries
            if entry.is_file(follow_symlinks=False)
            and f"{folder}/{entry.name}" not in named
            and entry.stat(follow_symlinks=False).st_mtime < (now - ORPHAN_AFTER).timestamp()
        ]
        removed += remove_originals(orphans, folder)
    return removed


def purge_gmail_processed(now):
    """The Gmail reader's rows after 60 days, when the mail is long gone from Gmail's trash."""
    return GmailProcessed.delete().where(GmailProcessed.at < now - GMAIL_PROCESSED_AFTER).execute()


def purge_change_requests(now):
    """
    The values of the yearly report's member_change_request 30 days after it was confirmed, expired or revoked
    (spec 6): the addresses, phone, account and answer go, and the row stays with its kind, dates and revoked_reason,
    so the status view and the export still say "kontobyte förföll" or "det var inte jag" (U14). A mail still queued
    to an old address finds none, as at an erasure, and the queue forgets the old address.
    """
    since = now - CHANGE_REQUEST_AFTER
    request = MemberChangeRequest
    closed = (request.confirmed_at < since) | (request.expires_at < since) | (request.revoked_at < since)
    with DB_PROXY.atomic():
        purged = request.update(value={}).where(closed & (request.value != {})).returning(request.id).tuples()
        ids = [row_id for (row_id,) in purged]
        for row_id in ids:
            forget_recipient("email_change_old", row_id)
    return len(ids)


def _not_planned(now):
    """The items whose handler has chosen no day to be reminded, or let a week pass since it (#743)."""
    # not NULL for an item without a day: mark_stalled negates it
    return InboxItem.follow_up_on.is_null() | (
        fn.COALESCE(InboxItem.follow_up_on, SQL("'infinity'::date")) <= inbox.stockholm_day(now) - inbox.WAITED_LONG
    )


def remind_follow_up(now):
    """
    "Påminn mig" (#743): a notice to the handler on the day they chose, once. One who no longer works the genebank
    has no plan for the item: its managers are told at once, the day goes, and the rules below see it again.
    """
    today = inbox.stockholm_day(now)
    reminded = 0
    with DB_PROXY.atomic():
        for item in InboxItem.select().where(InboxItem.follow_up_on.is_null(False)).order_by(InboxItem.id).for_update():
            handler = item.assigned_to if item.assigned_to_id else None
            if handler is None or not inbox.can_handle(handler, item.genebank_id):
                managers = inbox.queue_workers(item.genebank_id, managers_only=True)
                for manager in managers:
                    inbox.notify(manager, "folj_upp", item)
                if managers:  # else tried again the next night
                    InboxItem.update(follow_up_on=None).where(InboxItem.id == item.id).execute()
                    reminded += 1
                continue
            told = Notice.select().where(
                Notice.item == item.id,
                Notice.user == handler.id,
                Notice.kind == "folj_upp",
                Notice.created_at >= datetime.combine(item.follow_up_on, time.min, inbox.STOCKHOLM),
            )
            if item.follow_up_on <= today and not told.exists():
                inbox.notify(handler, "folj_upp", item)
                reminded += 1
    return reminded


def mark_stalled(now):
    """
    "Står still": an item "tagen" for 14 days with no event since (a view is none) gets the flag, and its genebank's
    managers a notice, once per stall; the flag goes when something has happened.
    """
    since = now - STALLED_AFTER
    active = InboxEvent.kind.not_in(inbox.QUIET_EVENTS)
    recent = InboxEvent.select(InboxEvent.item).where((InboxEvent.at > since) & active)
    still = (InboxItem.state == "tagen") & (InboxItem.state_changed_at < since) & InboxItem.id.not_in(recent)
    still &= _not_planned(now)
    with DB_PROXY.atomic():
        InboxItem.update(stalled=False).where(InboxItem.stalled & ~still).execute()
        stalled = InboxItem.update(stalled=True).where(~InboxItem.stalled & still)
        stalled = list(stalled.returning(InboxItem.id, InboxItem.genebank).tuples())
        for item_id, genebank_id in stalled:
            for manager in inbox.queue_workers(genebank_id, managers_only=True):
                inbox.notify(manager, "star_still", item_id)
    return len(stalled)


def remind_waiting(now):
    """
    #407: an item waiting for an answer, a completion or genbanksansvarig for 7 days since it got there reminds its
    handler (without one, the genebank's managers), and after 14 days the managers too; once each per wait.
    """
    with DB_PROXY.atomic():
        query = InboxItem.select().where(
            InboxItem.state.in_(WAITING_STATES)
            & (InboxItem.state_changed_at <= now - REMIND_WAITING_AFTER)
            & inbox.not_held()
            & _not_planned(now)
        )
        reminded = 0
        for item in query.order_by(InboxItem.id).for_update():
            since, last = item.state_changed_at, item.reminded_at
            first = last is None or last < since
            late = since <= now - ESCALATE_WAITING_AFTER and (first or last < since + ESCALATE_WAITING_AFTER)
            if not (first or late):
                continue
            managers = inbox.queue_workers(item.genebank_id, managers_only=True)
            users = {}
            if first:
                handler = item.assigned_to if item.assigned_to_id else None
                if handler is not None and inbox.can_handle(handler, item.genebank_id):
                    users = {handler.id: handler}
                else:
                    users = {m.id: m for m in managers}
            if late:
                users.update({m.id: m for m in managers})
            if not users:  # nobody to tell: tried again the next night
                continue
            for user in users.values():
                inbox.notify(user, "vantat_14" if late else "vantat_7", item)
            # no manager for the 14 days: only the first notice counts as given, so the second is tried again
            done = since + REMIND_WAITING_AFTER if late and not managers else now
            InboxItem.update(reminded_at=done).where(InboxItem.id == item.id).execute()
            reminded += 1
    return reminded


# The Gmail job sweeps sender addresses too, but it runs only with the reading on.
RULES = (
    inbox_gmail.release_senders,
    remind_incomplete,
    purge_originals,
    purge_due,
    purge_sold_proofs,
    purge_erased_members,
    purge_incomplete,
    purge_junk,
    purge_held,
    purge_messages,
    purge_sex_reasons,
    purge_notes,
    purge_opened,
    purge_gmail_processed,
    purge_change_requests,
    remind_follow_up,  # before the two below
    mark_stalled,
    remind_waiting,
    remove_orphans,
)


def run(now):
    """The nightly inbox_purge: every rule on its own, so one failing does not skip the others."""
    for rule in RULES:
        try:
            logger.info("Inbox purge %s: %s", rule.__name__, rule(now))
        except Exception:  # pylint: disable=broad-except
            logger.exception("Inbox purge %s failed", rule.__name__)


def _with_replaced(sale_ids):
    """
    The sales and every row a correction replaced with one of them (_current_sale backwards), also one an undo of
    that correction restored: it lost its voided_operation_id, and its restored_operation_id voided the later row.
    From a restored row the other way too: the rows of the undone correction, which the same undo voided. Not a
    row with another member as its buyer: the caller has taken the erased member's off (forget_member_buyer).
    """
    found, todo = set(sale_ids), list(sale_ids)
    while todo:
        later = HerdTracking.get_by_id(todo.pop())
        replaced = HerdTracking.voided_operation_id == later.operation_id
        if later.voided_operation_id is not None:
            replaced |= HerdTracking.restored_operation_id == later.voided_operation_id
        if later.restored_operation_id is not None:
            replaced |= HerdTracking.voided_operation_id == later.restored_operation_id
        earlier = HerdTracking.select(HerdTracking.id).where(
            replaced
            & HerdTracking.buyer_member.is_null(True)
            & (HerdTracking.individual == later.individual_id)
            & (HerdTracking.herd == later.herd_id)
            & HerdTracking.kind.in_(("TRANSFER", "CORRECTION"))
        )
        for (row_id,) in earlier.tuples():
            if row_id not in found:
                found.add(row_id)
                todo.append(row_id)
    return found


def erase_person_from_inbox(member, user_id=None, bought=()):
    """
    Erasure of a member (anonymize_person): every document recorded as showing the member as seller or buyer
    loses its original, so that only the masked copy without the seller and buyer block is left where there is
    one, and its item loses its text. What the member sent goes too: the items matched to them as a mail's sender
    or uploaded by their account (`user_id`, read before the account is detached). Such an item that put nothing
    on a rabbit is deleted with its files; one that did loses its originals, its text and its sender's address,
    and the mails queued to its sender are cancelled. In the caller's transaction; the caller passes the returned
    paths to remove_originals after the commit. `bought`: the ids of the sales to the member (#507,
    herd_tracking.forget_member_buyer); a document linked to one shows them, also one linked before a proof named them.
    """
    shown = (InboxDocument.seller_member == member.id) | (InboxDocument.buyer_member == member.id)
    if bought:
        bought = list(_with_replaced(bought))
        shown |= InboxDocument.herd_tracking_id.in_(bought) | InboxDocument.second_herd_tracking_id.in_(bought)
    paths = _null_originals(shown)
    _clear_text(InboxDocument.select(InboxDocument.item).where(shown))
    about = InboxEvent.detail.contains({"about_member": member.id})
    _erase_notes(about | InboxEvent.item.in_(InboxDocument.select(InboxDocument.item).where(shown)))
    sent = InboxItem.member == member.id
    replies = InboxEvent.detail.contains({"sender_member": member.id})
    if user_id is not None:
        sent |= InboxItem.sender_user == user_id
        replies |= InboxEvent.detail.contains({"sender_user": user_id})
    return paths + _erase_sent(sent, replies, user_id)


def erase_user_from_inbox(user_id):
    """
    What an account sent, for an account that belongs to no person (#250, matrikel.erase_unlinked_account): the
    items it uploaded and its replies, as erase_person_from_inbox does with them. In the caller's transaction; the
    caller passes the returned paths to remove_originals after the commit.
    """
    return _erase_sent(InboxItem.sender_user == user_id, InboxEvent.detail.contains({"sender_user": user_id}), user_id)


def _erase_sent(sent, replies, user_id):
    """The items matching `sent` and the reply events matching `replies`; returns the paths of the deleted files."""
    ids = [item_id for (item_id,) in InboxItem.select(InboxItem.id).where(sent).tuples()]
    # An answer moved into another item (#412) lies there with its photos, which are the sender's all the same. Every
    # item locked before anything on them changes, in the queue's order.
    events, photos = moved_answers(replies, ids)
    lies_in = InboxEvent.select(InboxEvent.item).where(InboxEvent.id.in_(events))
    _lock(InboxItem.select(InboxItem.id).where(InboxItem.id.in_(ids) | InboxItem.id.in_(lies_in)))
    _clear_event_text(InboxEvent.id.in_(events))
    paths = _null_originals(InboxDocument.id.in_(photos)) if photos else []
    _clear_event_text((InboxEvent.kind == "svar") & replies)
    if user_id is not None:
        _erase_notes(InboxEvent.detail.contains({"about_user": user_id}))
    if not ids:
        return paths
    to_sender = (MailMessage.recipient_kind == "inbox_sender") & MailMessage.recipient_id.in_(ids)
    if user_id is not None:
        to_sender |= (MailMessage.recipient_kind == "user") & (MailMessage.recipient_id == user_id)
    MailMessage.update(status="cancelled", last_error="avsändaren är raderad").where(
        to_sender
        & (MailMessage.ref_type == "inbox_item")
        & MailMessage.ref_id.in_(ids)
        & (MailMessage.status == "queued")
        & MailMessage.claim_token.is_null(True)
    ).execute()
    gone, more = _delete_rows(InboxItem.id.in_(ids), erasure=True)
    kept = [item_id for item_id in ids if item_id not in gone]
    # the hash too: a later reply in the thread would point at the erased person's item (#578)
    InboxItem.update(sender_address=None, message_id_hash=None).where(InboxItem.id.in_(kept)).execute()
    for item_id in kept:
        forget_recipient("inbox_sender", item_id)
    return paths + more


def erase_document(item, document, user):
    """
    POST …/radera-original: the same for one document on request (a buyer outside the association has no member
    row), logged on the item. The caller holds the item's lock; returns the paths for remove_originals.
    """
    paths = _null_originals(InboxDocument.id == document.id)
    _clear_text([item.id])
    _erase_notes(InboxEvent.item == item.id)
    inbox.log_event(item, user, "original_raderat", document=document.id)
    return paths


def erase_buyer_from_document(document_id):
    """
    One proof linked to a sale whose buyer was removed: it loses its original, the model's reading and proposal, and
    its item its text. Only that document's item is locked, which the caller already holds, so no lock is taken
    after the rabbit's. In the caller's transaction; returns the paths for remove_originals after the commit.
    """
    shown = InboxDocument.id == document_id
    paths = _null_originals(shown)
    _clear_text(InboxDocument.select(InboxDocument.item).where(shown))
    _erase_notes(InboxEvent.item.in_(InboxDocument.select(InboxDocument.item).where(shown)))
    return paths


def holds_buyer(document, leaving=()):
    """
    A sale on the proof (either place, as the corrections made it, _current_sale) still holds its buyer: a member, or
    a contact not among `leaving` (the contact ids deleted in the same call). Then the photo stays (#507).
    """
    for link in (document.herd_tracking_id, document.second_herd_tracking_id):
        sale = _current_sale(HerdTracking.get_or_none(HerdTracking.id == link)) if link else None
        if sale is not None and (
            sale.buyer_member_id is not None
            or (sale.holder_contact_id is not None and sale.holder_contact_id not in leaving)
        ):
            return True
    return False


def erase_buyer_from_inbox(herd_tracking_id, whole_items=False, leaving=()):
    """
    A buyer outside the association is deleted (utils.herd_tracking.delete_buyer_contacts): the documents linked to
    the sale (herd_tracking_id, any type) lose what shows the buyer, as for a member in erase_person_from_inbox. On
    an erasure on request (`whole_items`) so do the other proofs and certificates of the same items for the rabbit,
    linked or not. The original goes (a certificate keeps only its masked copy), with the model's reading and
    proposal, and the items lose their text. A buyer has no member row, so buyer_member never names one. In the
    caller's transaction; returns the paths for remove_originals after the commit. Nothing to do once the originals
    are purged. Automatically (not `whole_items`) a proof of two rabbits (#507) keeps its photo while the other
    rabbit's sale still has a buyer: a member, or a contact not among `leaving`, the contact ids deleted in the
    same call.
    """
    sale = HerdTracking.get_or_none(HerdTracking.id == herd_tracking_id)
    if sale is None:
        return []
    shown = (InboxDocument.herd_tracking_id == herd_tracking_id) | (
        InboxDocument.second_herd_tracking_id == herd_tracking_id
    )
    if whole_items:
        items = InboxDocument.select(InboxDocument.item).where(shown)
        buyer = sale.holder_contact
        # also the item the proof's mail came in as, before it was moved here (#412)
        came_in = InboxItem.id.in_(items) | InboxItem.id.in_(inbox.came_as(items))
        senders = InboxItem.select().where(came_in, InboxItem.sender_address.is_null(False))
        for item in senders:
            sender = item.sender_address.strip().lower()
            if buyer.email:
                matches = sender == buyer.email.strip().lower()
            else:
                matches = (
                    buyer.erased_email_hash
                    and settings.mail.link_secret
                    and address_hash(sender) == buyer.erased_email_hash
                )
            if matches:
                InboxItem.update(sender_address=None, message_id_hash=None).where(InboxItem.id == item.id).execute()
                forget_recipient("inbox_sender", item.id)
        shown |= (
            InboxDocument.item.in_(items)
            & (InboxDocument.individual == sale.individual_id)
            & InboxDocument.doc_type.in_(ORIGINAL_TYPES)
        )
        # a sale entered from a paper form (the report's direct sale, or Skicka on paper): every page of that form
        traced = InboxOperation.select(InboxOperation.document).where(InboxOperation.operation_id == sale.operation_id)
        forms = InboxDocument.select(InboxDocument.item).where(InboxDocument.id.in_(traced))
        shown |= InboxDocument.item.in_(forms) & (InboxDocument.doc_type == "arsblankett")
    else:
        # Automatic cleanup of a sale's documents must leave the report's originals available.
        shown &= InboxDocument.item.in_(_purgeable())
        both = (
            shown & InboxDocument.herd_tracking_id.is_null(False) & InboxDocument.second_herd_tracking_id.is_null(False)
        )
        for proof in InboxDocument.select(
            InboxDocument.id, InboxDocument.herd_tracking_id, InboxDocument.second_herd_tracking_id
        ).where(both):
            if holds_buyer(proof, leaving):
                shown &= InboxDocument.id != proof.id
    paths = _null_originals(shown)
    _clear_text(InboxDocument.select(InboxDocument.item).where(shown))
    if whole_items:
        _erase_notes(InboxEvent.item.in_(InboxDocument.select(InboxDocument.item).where(shown)))
    return paths
