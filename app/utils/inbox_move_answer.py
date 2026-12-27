"""
A mail that came in as an item of its own ("Gäller kanske") moved into the item it answers (#412), and back.

The answer becomes a `svar` event there, as if the Gmail reader had put it there, with its text and its photos; the
item it came in as closes as a duplicate. Only the case number in the subject may have joined the two, so the handler
is shown who wrote and whom the other item waits for, and decides.
"""

from datetime import datetime

from peewee import fn

from utils import inbox
from utils.database import InboxDocument, InboxEvent, InboxItem

SAVED = "Ett foto i svaret är redan sparat eller avfärdat, så svaret kan inte flyttas."


def maybe_about(item):
    """The item this one came in as maybe a reply to (`maybe_item`), or None."""
    arrived = item.events.where(InboxEvent.kind == "inkommen").order_by(InboxEvent.id).first()
    found = (arrived.detail or {}).get("maybe_item") if arrived else None
    return InboxItem.get_or_none(InboxItem.id == found) if found else None


def _touched(document_ids):
    """Something is saved from one of the documents, or it is dismissed."""
    documents = InboxDocument.id.in_(document_ids)
    return (
        InboxDocument.select().where(documents, InboxDocument.done_at.is_null(False)).exists()
        or inbox.saved_items().where(documents).exists()
    )


def refusal(item, target, user):
    """Why the user may not move the answer `item` into `target`, or None."""
    if not (inbox.can_handle(user, item.genebank_id) and inbox.can_handle(user, target.genebank_id)):
        return "Du arbetar inte i genbanken som ärendena hör till."
    if item.genebank_id not in (None, target.genebank_id):
        return "Ärendena hör till olika genbanker."
    if item.state in inbox.CLOSED_STATES or target.state in inbox.CLOSED_STATES:
        return "Båda ärendena måste vara öppna."
    if item.kind not in inbox.MAILED or item.ref_type is not None or item.ref_data:
        return "Bara ett mejl kan flyttas in som svar."
    if target.ref_type in inbox.DECIDED_ELSEWHERE:  # its page shows no such answer, and works no photo
        return "Svar kan inte flyttas in i ett sådant ärende."
    if item.assigned_to_id not in (None, user.id):
        name = inbox.person_names([item.assigned_to_id])[item.assigned_to_id]
        return f"{name} har ärendet och kan flytta svaret."
    if item.events.where(InboxEvent.kind == "svar").exists():
        return "Det har kommit svar i ärendet, så det kan inte flyttas som ett svar."
    if inbox.sales_waiting(item) or _touched([document.id for document in item.documents]):
        return SAVED
    return None


def offer(item, user):
    """What the item's page shows before the move: the other item, whom it waits for, and why not when not."""
    if item.state in inbox.CLOSED_STATES or not inbox.can_handle(user, item.genebank_id):
        return None
    target = maybe_about(item)
    if target is None or not inbox.can_handle(user, target.genebank_id):
        return None
    return {
        **inbox.items_json([target])[0],
        **inbox.state_context([target])[target.id],
        "refusal": refusal(item, target, user),
    }


def _lock_both(one, other):
    """Both items, locked in the order of their ids, as every other lock of several."""
    locked = {item_id: inbox.lock_item(item_id) for item_id in sorted({one, other})}
    return locked[one], locked[other]


def move(item_id, target_id, user):
    """POST …/flytta-svar: returns the item the answer now lies in."""
    if type(target_id) is not int or target_id == item_id:
        raise inbox.InboxError(400, "Ange ärendet som svaret hör till.")
    item, target = _lock_both(item_id, target_id)
    about = maybe_about(item)
    if about is None or about.id != target.id:
        raise inbox.InboxError(409, "Svaret kan bara flyttas till ärendet det kanske gäller.")
    if why := refusal(item, target, user):
        raise inbox.InboxError(409, why)
    arrived = item.events.where(InboxEvent.kind == "inkommen").order_by(InboxEvent.id).first().detail
    documents = [document.id for document in item.documents.order_by(InboxDocument.id)]
    # The question it answers, when the item waits for one alone and that was asked before the mail came.
    asked = inbox.waited_for([target.id]).get(target.id) or [] if target.state == "vantar_uppfodare" else []
    asked = [event for event in asked if InboxEvent.get_by_id(event.id).at <= item.received_at]
    detail = {
        "text": item.message or "",
        "documents": documents,
        **{key: arrived[key] for key in ("subject", "not_saved", "not_saved_reasons") if key in arrived},
        "question": asked[0].id if len(asked) == 1 else None,
        "received_at": inbox._iso(item.received_at),  # pylint: disable=protected-access
        "moved_from": item.id,
        "moved_by": user.id,
        # Never `uploader`: it is not the other item's sender who wrote it, as far as anyone has checked, so
        # Mina inskick does not show it to them. By the member an erasure finds it.
        **({"sender_member": item.member_id} if item.member_id else {"unknown_sender": True}),
        **({"unverified": True} if item.sender_authenticated is False else {}),
        "before": {
            "item": [item.state, inbox._iso(item.state_changed_at), item.assigned_to_id],  # pylint: disable=protected-access
            "target": [target.state, inbox._iso(target.state_changed_at)],  # pylint: disable=protected-access
        },
    }
    InboxDocument.update(item=target).where(InboxDocument.id.in_(documents)).execute()
    if (item.genebank_id, item.herd_id) != (target.genebank_id, target.herd_id):
        inbox.rebuild_proposals(target, documents)
    inbox.add_answer(target, detail)
    # The text moved, it is not copied: what purges or erases the other item's text takes all there is of it.
    item.message = None
    item.duplicate_of = target
    item.assigned_to, item.assigned_at = user, inbox.now()
    # The address stays until the sweep 30 days after closing (release_senders), so that an undone move can be answered.
    inbox._set_state(item, "dubblett")  # pylint: disable=protected-access
    item.save()
    inbox.log_event(item, user, "svar_flyttat", to_item=target.id)
    return target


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
            409, "Ett foto i svaret är sparat eller avfärdat. Det går inte längre att ångra flytten."
        )
    latest = target.events.where(InboxEvent.kind.not_in(inbox.QUIET_EVENTS)).order_by(InboxEvent.id.desc()).first()
    state, since = detail["before"]["target"]
    if latest.id == event.id and target.state != state:  # it ended the wait, and nothing else has happened since
        target.state, target.state_changed_at = state, datetime.fromisoformat(since)
        target.save(only=[InboxItem.state, InboxItem.state_changed_at])
    InboxDocument.update(item=item).where(InboxDocument.id.in_(detail["documents"])).execute()
    if (item.genebank_id, item.herd_id) != (target.genebank_id, target.herd_id):
        inbox.rebuild_proposals(item, detail["documents"])
    state, since, handler = detail["before"]["item"]
    item.message, item.duplicate_of, item.closed_at = detail["text"] or None, None, None
    item.state, item.state_changed_at, item.assigned_to = state, datetime.fromisoformat(since), handler
    item.assigned_at = item.assigned_at if handler else None
    item.save()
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
