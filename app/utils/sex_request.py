"""
A change of sex on a rabbit with a certificate that has left its origin herd (#368, Jonas 2026-12-04): the owner or
caretaker asks, and the genebank's manager or an admin decides. The breeder changes it directly (ChangeSex). The
request is a `kontroll` item in the queue (ref_type KIND, ref_id the rabbit, ref_data the sex before and after),
decided on the rabbit's page or in the
item (#682), both by decide(). Its sender's optional reason is the item's message. Locks: a request takes the
rabbit; a decision takes the item, then the rabbit.
"""

import utils.inbox as inbox
from utils.database import DB_PROXY, InboxEvent, InboxItem, Individual
from utils.individual_commands import (
    PARENT_KEEPS_SEX,
    ChangeSex,
    Role,
    _herd_roles,
    execute,
    lock_individual_for_edit,
    parent_sex_conflict,
    roles_for,
    state_for,
)
from utils.individual_policy import allowed
from utils.log_masking import mask_tokens

KIND = inbox.SEX_CHANGE  # the item's ref_type
SEXES = ("female", "male")
REASON_MAX = 1000
WAITING = "Ett ärende om kön väntar redan hos genbanksansvarig."
UNCERTIFIED = "Kaninen har inget intyg. Ändra könet under Ändra uppgifter på kaninens sida."
SAME = "Kaninen har redan det könet."
DECIDED = "Ärendet är redan avgjort."
CHANGED = "Kaninen har bytt kön sedan ärendet skickades. Avslå ärendet."
NO_REASON = "Skriv varför ändringen inte godkänns."


class SexRequestError(Exception):
    def __init__(self, status, detail):
        super().__init__(detail)
        self.status, self.detail = status, detail


def decides(user, individual) -> bool:
    """The rabbit's current genebank's manager, or an admin: who changes the sex on a certificate."""
    return bool(user and _herd_roles(user, individual.current_herd) & {Role.MANAGER_CURRENT, Role.ADMIN})


def changes_directly(user, individual) -> bool:
    """The policy's ChangeSex row: the sex is changed under Ändra uppgifter, no request."""
    return bool(user) and allowed("ChangeSex", roles_for(user, individual), state_for(individual))


def open_request(individual_id):
    return (
        InboxItem.select()
        .where(
            (InboxItem.ref_type == KIND) & (InboxItem.ref_id == individual_id) & InboxItem.state.in_(inbox.OPEN_STATES)
        )
        .order_by(InboxItem.id)
        .first()
    )


def request_sex(user, individual_id, sex, reason=None) -> InboxItem:
    """
    The owner's or caretaker's request to change a certified rabbit's sex. A manager or admin changes it directly
    instead (PATCH), so they get 409 here too, as for a rabbit without a certificate.
    """
    if sex not in SEXES:
        raise SexRequestError(400, "Kön ska vara hona eller hane.")
    if not isinstance(reason, (str, type(None))):
        raise SexRequestError(400, "Förklaringen ska vara text.")
    reason = (reason or "").strip()
    if len(reason) > REASON_MAX:
        raise SexRequestError(400, f"Förklaringen får vara högst {REASON_MAX} tecken.")
    with DB_PROXY.atomic():
        if not lock_individual_for_edit(individual_id):
            raise SexRequestError(404, "Kaninen finns inte.")
        rabbit = Individual.get_by_id(individual_id)
        if rabbit.voided:
            raise SexRequestError(404, "Kaninen finns inte.")
        if not (user.owns_herd_of(rabbit.current_herd) or decides(user, rabbit)):  # by id, never by herd code
            raise SexRequestError(403, "Du får inte ändra den här kaninen.")
        if changes_directly(user, rabbit):
            raise SexRequestError(
                409,
                "Ändra könet under Ändra uppgifter på kaninens sida." if state_for(rabbit).certified else UNCERTIFIED,
            )
        if rabbit.sex == sex:
            raise SexRequestError(409, SAME)
        if parent_sex_conflict(rabbit.id, sex):
            raise SexRequestError(409, PARENT_KEEPS_SEX)
        if open_request(rabbit.id) is not None:
            raise SexRequestError(409, WAITING)
        herd = rabbit.current_herd
        item = InboxItem.create(
            kind="kontroll",
            genebank=herd.genebank_id,
            herd=herd.id,
            sender_user=user.id,
            ref_type=KIND,
            ref_id=rabbit.id,
            ref_data={"before": rabbit.sex, "after": sex},
            message=mask_tokens(reason) or None,
        )
        inbox.log_event(item, user, "inkommen", documents=0)
        for worker in inbox.queue_workers(item.genebank_id, managers_only=True):  # only they decide
            if worker.id != user.id:
                inbox.notify(worker, "ny_post", item)
        inbox.receipt(item, 0)  # one per item, and a second request is refused above
    return item


def decide(user, item_id, *, individual_id, approve: bool, reason=None) -> InboxItem:
    """
    Approves the request (the sex written as the decider's ChangeSex) or rejects it with a reason. Either closes
    the item ("klar") and tells its sender. The rabbit must still have the sex the request was made against.
    """
    if not approve:
        reason = reason.strip() if isinstance(reason, str) else ""
        if not reason:
            raise SexRequestError(400, NO_REASON)
        if len(reason) > REASON_MAX:
            raise SexRequestError(400, f"Skälet får vara högst {REASON_MAX} tecken.")
    with DB_PROXY.atomic():
        mine = (InboxItem.id == item_id) & (InboxItem.ref_type == KIND) & (InboxItem.ref_id == individual_id)
        item = InboxItem.select().where(mine).for_update().first()
        if item is None:
            raise SexRequestError(404, "Ärendet finns inte.")
        if not lock_individual_for_edit(item.ref_id):
            raise SexRequestError(404, "Kaninen finns inte.")
        rabbit = Individual.get_by_id(item.ref_id)
        if not decides(user, rabbit):
            raise SexRequestError(403, "Bara genbanksansvarig eller admin avgör ärendet.")
        if item.state in inbox.CLOSED_STATES:
            raise SexRequestError(409, DECIDED)
        detail = {}
        after = item.ref_data["after"]
        if not approve:
            detail["reason"] = reason
        elif rabbit.sex != after:  # already so, changed directly meanwhile: the approval only closes it
            if (rabbit.sex or None) != (item.ref_data["before"] or None):  # stored text: "" is the old app's null
                raise SexRequestError(409, CHANGED)
            if parent_sex_conflict(rabbit.id, after):
                raise SexRequestError(409, PARENT_KEEPS_SEX)
            execute(user, rabbit.id, lambda ctx: [ChangeSex({"sex": after})])
        previous = item.state
        inbox._set_state(item, "klar")  # pylint: disable=protected-access
        item.save()
        inbox.log_event(item, user, "kon_godkand" if approve else "kon_avslagen", **detail)
        inbox.log_event(item, user, "lage", **{"from": previous, "to": "klar"})
        if item.sender_user_id is not None:  # the mail tells too: the daily digest leaves "klar" out
            inbox.notify(item.sender_user_id, "klar", item, individual=rabbit.id, mailed=True)
        inbox.mail_sender(item, "inlasning.kon", {"item_id": item.id})
    return item


def decision(item):
    """A closed request's outcome for its sender: ("godkand", None) or ("avslagen", reason); None while open."""
    last = (
        InboxEvent.select()
        .where((InboxEvent.item == item.id) & InboxEvent.kind.in_(("kon_godkand", "kon_avslagen")))
        .order_by(InboxEvent.id.desc())
        .first()
    )
    if last is None:
        return None
    return ("godkand", None) if last.kind == "kon_godkand" else ("avslagen", (last.detail or {}).get("reason"))
