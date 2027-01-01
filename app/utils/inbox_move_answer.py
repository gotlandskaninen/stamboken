"""
A mail that came in as an item of its own ("Gäller kanske") moved into the item it answers (#412), and back.

The answer becomes a `svar` event there, as if the Gmail reader had put it there, with its text and its photos; the
item it came in as closes as a duplicate. Only the case number in the subject may have joined the two, so the handler
is shown who wrote and whom the other item waits for, and decides.

A photo of a corrected certificate goes the same way into the case that waits for it (#878, #851): by itself when it
was sent from the rabbit's page, for then the rabbit is known, else by the handler's click.
"""

import logging
from datetime import date, datetime
from itertools import takewhile

from peewee import PeeweeException, fn

from utils import inbox
from utils.database import DB_PROXY, Individual, InboxDocument, InboxEvent, InboxItem, Member, Notice, User

logger = logging.getLogger(__name__)

SAVED = "Ett foto i svaret är redan sparat eller avfärdat, eller väntar på en försäljning. Svaret kan inte flyttas."
CHANGED = "Ärendena har ändrats. Ladda om sidan."
# What the arrival says of the mail's text, moved with it, and of who wrote it, copied: both as for any answer.
TEXT_KEYS = ("subject", "not_saved", "not_saved_reasons")
SENDER_KEYS = ("colleague", "shared_address", "forwarded")


def _arrival(item):
    return item.events.where(InboxEvent.kind == "inkommen").order_by(InboxEvent.id).first()


def maybe_about(item):
    """The item this one came in as maybe a reply to (`maybe_item`), or None."""
    arrived = _arrival(item)
    found = (arrived.detail or {}).get("maybe_item") if arrived else None
    about = InboxItem.get_or_none(InboxItem.id == found) if found else None
    return about.duplicate_of if about is not None and inbox.answer_elsewhere(about) else about


def _number_on(item):
    """
    The rabbit's number that the interpreter or the sender read off every certificate in the item, or None: also when
    one shows another or none, for all the photos move together, and when there is a proof, which shows a sale.
    """
    found = set()
    for document in item.documents:
        if document.doc_type != "intyg":
            return None
        numbers = set()
        for proposal in (document.proposal, document.transcription_proposal):
            fields = (proposal or {}).get("fields", {})
            read = [fields.get(key) or {} for key in ("individual", "paper_number")]
            numbers.add(next((n for field in read if (n := field.get("value") or field.get("number"))), None))
        found.add(frozenset(numbers - {None}))
    numbers = set().union(*found)
    return numbers.pop() if len(numbers) == 1 and frozenset() not in found else None


def waiting_case(item):
    """(the one case that waits for a corrected certificate of the item's rabbit, the rabbit), or None."""
    if item.ref_type is not None or item.state in inbox.CLOSED_STATES:
        return None
    sent_from = (item.ref_data or {}).get(inbox.RABBIT_PAGE)
    if sent_from is not None:
        return inbox.paper_case(item, Individual.id == sent_from)
    number = _number_on(item)
    return inbox.paper_case(item, Individual.number == number) if number else None


def _target(item):
    """(the item this one may be moved into, the rabbit whose corrected certificate it brings or None), or None."""
    about = maybe_about(item)
    if about is not None and about.state not in inbox.CLOSED_STATES:
        return about, None
    return waiting_case(item) or (about and (about, None))


def _touched(document_ids):
    """Something is saved from one of the documents, or it is dismissed, or a sale request from it waits."""
    documents = InboxDocument.id.in_(document_ids)
    if any(inbox.waiting_buyer(document) for document in InboxDocument.select().where(documents)):
        return True
    return (
        InboxDocument.select().where(documents, InboxDocument.done_at.is_null(False)).exists()
        or inbox.saved_items().where(documents).exists()
    )


def refusal(item, target, user, rabbit=None):
    """
    Why the user may not move the answer `item` into `target`, or None. `rabbit`: whose corrected certificate it
    brings. Without a user it moves by itself (bring_to_waiting_case).
    """
    if user is not None and not (
        inbox.can_handle(user, item.genebank_id) and inbox.can_handle(user, target.genebank_id)
    ):
        return "Du arbetar inte i genbanken som ärendena hör till."
    if item.genebank_id not in (None, target.genebank_id):
        return "Ärendena hör till olika genbanker."
    if item.state in inbox.CLOSED_STATES or target.state in inbox.CLOSED_STATES:
        return "Båda ärendena måste vara öppna."
    from_page = rabbit is not None and (item.ref_data or {}).keys() <= {inbox.RABBIT_PAGE}
    if not (from_page and item.kind == "upload") and (item.kind not in inbox.MAILED or item.ref_data):
        return "Bara ett mejl kan flyttas in som svar."
    if item.ref_type is not None:
        return "Bara ett mejl kan flyttas in som svar."
    if target.ref_type in inbox.DECIDED_ELSEWHERE:  # its page shows no such answer, and works no photo
        return "Svar kan inte flyttas in i ett sådant ärende."
    if target.ref_type is not None and item.documents.exists():  # inbox.require_saving: nothing could be saved there
        return "Foton kan inte flyttas in i ett sådant ärende."
    if item.state not in ("ny", "tagen"):  # it waits for something of its own, which would find it closed
        return "Ärendet med svaret väntar på något. Ta det eller arbeta vidare med det först."
    if item.assigned_to_id not in (None, user and user.id):
        name = inbox.person_names([item.assigned_to_id])[item.assigned_to_id]
        return f"{name} har ärendet och kan flytta svaret."
    if item.events.where(InboxEvent.kind == "svar").exists():
        return "Det har kommit svar i ärendet, så det kan inte flyttas som ett svar."
    if _touched([document.id for document in item.documents]):
        return SAVED
    return None


def offer(item, user):
    """What the item's page shows before the move: the other item, whom it waits for, and why not when not."""
    if item.state in inbox.CLOSED_STATES or not inbox.can_handle(user, item.genebank_id):
        return None
    target, rabbit = _target(item) or (None, None)
    if target is None or not inbox.can_handle(user, target.genebank_id):
        return None
    context = inbox.state_context([target])[target.id]
    (question, *_) = inbox.waited_for([target.id]).get(target.id) or [None]
    asked = (question.detail or {}) if question and target.state == "vantar_uppfodare" else {}
    return {
        **inbox.items_json([target])[0],
        **context,
        "asked": {
            "text": asked.get("text"),
            "address": target.sender_address if asked.get("to") == "avsandaren" else None,
        },
        "refusal": refusal(item, target, user, rabbit),
        **({"corrects": rabbit.number} if rabbit else {}),
    }


def _give(document_ids, item):
    """The photos to the item; one being read is read anew there, with all its tries (inbox_interpreter._locked)."""
    InboxDocument.update(item=item, attempts=0).where(InboxDocument.id.in_(document_ids)).execute()


def _lock_both(item_id, target_id):
    """
    Both items, locked in the order of their ids, as every other lock of several. The mail's sender first, and the
    account that sent the upload, as an erasure does: it would otherwise look for the text and the photos in the one
    item while they go to the other.
    """
    sender = InboxItem.select(InboxItem.sender_user, InboxItem.member).where(InboxItem.id == item_id).tuples().first()
    for model, sender_id in zip((User, Member), sender or ()):
        if sender_id:
            model.select(model.id).where(model.id == sender_id).for_update("FOR SHARE").first()
    locked = {each: inbox.lock_item(each) for each in sorted({item_id, target_id})}
    if sender != (locked[item_id].sender_user_id, locked[item_id].member_id):
        raise inbox.InboxError(409, CHANGED)
    return locked[item_id], locked[target_id]


def _question(target, arrived, item, rabbit):
    """
    The question of the target the mail answers: the one it was a reply to (`maybe_question`), or else the only one
    the target waits for, asked before the mail came. A corrected certificate of `rabbit` answers the letter about it.
    """
    known = arrived.get("maybe_question")
    if known and target.events.where(InboxEvent.id == known, InboxEvent.kind == "fraga").exists():
        return known
    asked = inbox.waited_for([target.id]).get(target.id) or [] if target.state == "vantar_uppfodare" else []
    if rabbit is not None:
        about, others = inbox.letters_about(asked, rabbit.id)
        asked = about if about or others else asked
    asked = [event.id for event in asked if event.at <= item.received_at]
    return asked[0] if len(asked) == 1 else None


def _sender_marks(item, arrived):
    """What the arrival says of who wrote it; worked out for a mail read before the reader noted it (#701, #404)."""
    marks = {key: arrived[key] for key in SENDER_KEYS if key in arrived}
    if "colleague" not in arrived:
        marks["colleague"] = inbox.is_colleague(item)
        if item.member is not None and not inbox.own_address(item.member):
            marks["shared_address"] = True
    return marks


def _sender(item):
    """Who sent it: a person, the account that uploaded it, or an address nobody knows."""
    if item.member_id:
        return {"sender_member": item.member_id}
    if item.kind == "upload" and item.sender_user_id:
        return {"sender_user": item.sender_user_id}
    return {"unknown_sender": True}


def move(item_id, target_id, user):
    """POST …/flytta-svar: returns the item the answer now lies in."""
    if type(target_id) is not int or target_id == item_id:
        raise inbox.InboxError(400, "Ange ärendet som svaret hör till.")
    item, target = _lock_both(item_id, target_id)
    about, rabbit = _target(item) or (None, None)
    if about is None or about.id != target.id:
        raise inbox.InboxError(409, "Svaret kan bara flyttas till ärendet det kanske gäller.")
    if why := refusal(item, target, user, rabbit):
        raise inbox.InboxError(409, why)
    arrival = _arrival(item)
    arrived = arrival.detail
    documents = [document.id for document in item.documents.order_by(InboxDocument.id)]
    detail = {
        "text": item.message or "",
        "documents": documents,
        **{key: arrived[key] for key in TEXT_KEYS if key in arrived},
        **_sender_marks(item, arrived),
        "question": _question(target, arrived, item, rabbit),
        "received_at": inbox._iso(item.received_at),  # pylint: disable=protected-access
        "moved_from": item.id,
        **({"moved_by": user.id} if user else {}),
        **({"corrects": rabbit.id} if rabbit else {}),
        **({inbox.RABBIT_PAGE: item.ref_data[inbox.RABBIT_PAGE]} if item.ref_data else {}),
        # Never `uploader`: it is not the other item's sender who wrote it, as far as anyone has checked, so
        # Mina inskick does not show it to them. By the member an erasure finds it.
        **_sender(item),
        **({"unverified": True} if item.sender_authenticated is False else {}),
        "before": {
            "item": [item.state, inbox._iso(item.state_changed_at)],  # pylint: disable=protected-access
            "handler": [item.assigned_to_id, inbox._iso(item.assigned_at)] if item.assigned_to_id else None,  # pylint: disable=protected-access
            "target": [target.state, inbox._iso(target.state_changed_at)],  # pylint: disable=protected-access
            "days": [day and day.isoformat() for day in (item.follow_up_on, target.follow_up_on)],  # "Påminn mig"
        },
    }
    _give(documents, target)
    if (item.genebank_id, item.herd_id) != (target.genebank_id, target.herd_id):
        inbox.rebuild_proposals(target, documents)
    inbox.add_answer(target, detail)
    # The text moved, it is not copied: what purges or erases the other item's text takes all there is of it.
    arrival.detail = {key: value for key, value in arrived.items() if key not in TEXT_KEYS}
    arrival.save(only=[InboxEvent.detail])
    item.message = None
    item.duplicate_of = target
    item.assigned_to, item.assigned_at = user, inbox.now()
    # The address stays until the sweep 30 days after closing (release_senders), so that an undone move can be answered.
    inbox._set_state(item, "dubblett")  # pylint: disable=protected-access
    item.save()
    inbox.log_event(item, user, "svar_flyttat", to_item=target.id)
    return target


def bring_to_waiting_case(item_id):
    """
    #878: a photo sent from the page of a rabbit goes into the case that waits for its corrected certificate. After
    the upload is saved, in a transaction of its own: whatever stops it, the photo is a case as before, whose page
    offers the same move.
    """
    try:
        with DB_PROXY.atomic():
            item = InboxItem.get_by_id(item_id)
            if (item.ref_data or {}).get(inbox.RABBIT_PAGE) is None or (found := waiting_case(item)) is None:
                return
            move(item.id, found[0].id, None)
            Notice.delete().where(Notice.item == item.id, Notice.kind == "ny_post").execute()  # "svar" says it
    except inbox.InboxError as exc:
        logger.info("The photo in item %s stays there: %s", item_id, exc.detail)
    except PeeweeException:  # a deadlock, say: the photo is saved, so its sender is not told that it failed
        logger.exception("The photo in item %s stays there", item_id)


def _wait_again(target, state, since, day, answers, *, nothing_else):
    """
    The wait that an undone answer had ended: the first of the `answers` moved in after it that would have ended it
    too does so now, and has it to restore. When none would, the item waits again, unless something else happened.
    """
    waits = InboxItem(id=target.id, state=state, state_changed_at=datetime.fromisoformat(since))
    for answer in answers:
        before = answer.detail["before"]
        before = {**before, "target": [state, since], "days": [before.get("days", [None])[0], day]}
        answer.detail = {**answer.detail, "before": before}
        answer.save(only=[InboxEvent.detail])
        if inbox.ends_wait(waits, answer.detail):
            return
    if nothing_else:
        if state == "ofullstandig":
            inbox._restore_attachment_request(target)  # pylint: disable=protected-access
        target.state, target.state_changed_at = state, waits.state_changed_at
        target.follow_up_on = date.fromisoformat(day) if day else None  # one chosen since was for "tagen"
        target.save(only=[InboxItem.state, InboxItem.state_changed_at, InboxItem.follow_up_on])


def undo(target_id, event_id, user):
    """POST …/angra-flytt: the answer goes back to the item it came in as, which opens again; returns that item."""
    if type(event_id) is not int:
        raise inbox.InboxError(400, "Ange svaret som ska flyttas tillbaka.")
    event = InboxEvent.get_or_none(InboxEvent.id == event_id, InboxEvent.item == target_id, InboxEvent.kind == "svar")
    moved_from = (event.detail or {}).get("moved_from") if event else None
    if moved_from is None:
        raise inbox.InboxError(404, "Svaret finns inte i ärendet.")
    if not InboxItem.select().where(InboxItem.id == moved_from).exists():  # purged 13 months after it closed
        raise inbox.InboxError(409, "Ärendet som svaret kom som är gallrat. Det går inte längre att ångra flytten.")
    item, target = _lock_both(moved_from, target_id)
    event = InboxEvent.get_or_none(InboxEvent.id == event_id)  # as it is under the lock
    if event is None or item.state != "dubblett" or item.duplicate_of_id != target.id:
        raise inbox.InboxError(409, "Ärendena har ändrats. Det går inte längre att ångra flytten.")
    for each in (item, target):
        inbox.require_worker_of(each, user)
    detail = event.detail
    if "text" not in detail:  # purged or erased
        raise inbox.InboxError(409, "Svarets text är raderad. Det går inte längre att ångra flytten.")
    if _touched(detail["documents"]):
        raise inbox.InboxError(
            409,
            "Ett foto i svaret är sparat eller avfärdat, eller väntar på en försäljning. Flytten kan inte ångras.",
        )
    # another move undone since changed nothing here
    quiet = (*inbox.QUIET_EVENTS, "flytt_angrad", "paminnelse")
    since_then = list(
        target.events.where(InboxEvent.id > event.id, InboxEvent.kind.not_in(quiet)).order_by(InboxEvent.id)
    )
    answers = list(takewhile(lambda each: "before" in (each.detail or {}), since_then))  # moved in after it
    state, since = detail["before"]["target"]
    days = detail["before"].get("days", [None, None])  # none from a move before "Påminn mig"
    left = answers[0].detail["before"]["target"][0] if answers else target.state
    nothing_else = len(answers) == len(since_then)
    if left != state and (answers or nothing_else):  # it ended the wait; else a day chosen since it stays
        _wait_again(target, state, since, days[1], answers, nothing_else=nothing_else)
    _give(detail["documents"], item)
    if (item.genebank_id, item.herd_id) != (target.genebank_id, target.herd_id):
        inbox.rebuild_proposals(item, detail["documents"])
    if (
        target.state == "vantar_foralder"
        and not target.documents.where(InboxDocument.waiting_for.is_null(False)).exists()
    ):
        inbox._set_state(target, "tagen")  # pylint: disable=protected-access  # the photo it waited for is gone
        target.save()
    state, since = detail["before"]["item"]
    handler, assigned_at = detail["before"]["handler"] or (None, None)
    previous = User.get_or_none(User.id == handler) if handler else None
    if previous is None or not inbox.can_handle(previous, item.genebank_id):  # gone since, or without the role
        state, previous, assigned_at, days = "ny", None, None, [None, None]
    item.follow_up_on = date.fromisoformat(days[0]) if days[0] else None
    item.message, item.duplicate_of, item.closed_at = detail["text"] or None, None, None
    item.state, item.state_changed_at = state, datetime.fromisoformat(since)
    item.assigned_to, item.assigned_at = previous, datetime.fromisoformat(assigned_at) if assigned_at else None
    item.save()
    arrival = _arrival(item)
    arrival.detail = {**arrival.detail, **{key: detail[key] for key in TEXT_KEYS if key in detail}}
    arrival.save(only=[InboxEvent.detail])
    # a mail about this one that came in between was put to the target (inbox_gmail)
    put_there = fn.jsonb_extract_path_text(InboxEvent.detail, "maybe_moved") == str(item.id)
    for came in InboxEvent.select().where(InboxEvent.kind == "inkommen", put_there):
        came.detail = {**came.detail, "maybe_item": item.id}
        came.save(only=[InboxEvent.detail])
    told = Notice.select(fn.MIN(Notice.id)).where(
        Notice.item == target.id, Notice.kind == "svar", Notice.created_at >= event.at
    )  # each one's first since the move is of the move
    Notice.delete().where(Notice.id.in_(told.group_by(Notice.user)), Notice.read_at.is_null()).execute()
    event.delete_instance()  # the text belongs to the other item again
    inbox.log_event(target, user, "flytt_angrad", other_item=item.id)
    inbox.log_event(item, user, "flytt_angrad", other_item=target.id)
    return item


def moved_answers(replies, item_ids):
    """
    The moved answers of an erased person (inbox_purge._erase_sent): those marked with them (`replies`), and those
    that came in as one of the items `item_ids`, whose sender may have become known after the move.
    """
    came_from = fn.jsonb_extract_path_text(InboxEvent.detail, "moved_from")
    events = InboxEvent.select(InboxEvent.id, InboxEvent.detail).where(
        InboxEvent.kind == "svar",
        came_from.is_null(False),
        replies | came_from.in_([str(item_id) for item_id in item_ids] or [""]),
    )
    found = [(event.id, event.detail.get("documents", [])) for event in events]
    return [event_id for event_id, _ in found], [document for _, documents in found for document in documents]
