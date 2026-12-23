"""
"Skriv till genbanksansvarig" on a rabbit's page (#676): what the owner cannot change there (its number, birth date,
parents and certificate number) as a text item in the genebank's queue, like the report's "Få hjälp" (#473). The
manager answers it by mail, and corrects the rabbit on its own page.
"""

import utils.inbox as inbox
import utils.purchase_notice as purchase_notice
from utils.arsrapport import HELP_LIMIT, Access
from utils.database import DB_PROXY, InboxItem, Individual
from utils.individual_commands import lock_individual_for_edit
from utils.log_masking import mask_tokens
from utils.matrikel import resolve_own_membership

PREFIX = "Fråga om "


def own_words(item):
    """The question as its sender wrote it, without the number in front, which may be another rabbit's by now."""
    return (item.message or "").removeprefix(PREFIX).partition(": ")[2]


class RabbitQuestionError(Exception):
    def __init__(self, status, detail):
        super().__init__(detail)
        self.status, self.detail = status, detail


def ask_about(user, individual_id, number, text) -> InboxItem:
    """
    The question as an item of the herd that has the rabbit, from someone with access to that herd, at most HELP_LIMIT
    per rabbit and herd. The sender's own open question again, as after an answer lost on the way, is the same item.
    """
    text = text.strip() if isinstance(text, str) else ""
    if not text:
        raise RabbitQuestionError(400, "Skriv din fråga.")
    if len(text) > inbox.MAX_NOTE:
        raise RabbitQuestionError(400, f"Skriv högst {inbox.MAX_NOTE} tecken.")
    with DB_PROXY.atomic():
        if not lock_individual_for_edit(individual_id):  # also makes two at once count each other
            raise RabbitQuestionError(404, "Kaninen finns inte.")
        rabbit = Individual.get_by_id(individual_id)
        if rabbit.voided:
            raise RabbitQuestionError(404, "Kaninen finns inte.")
        if rabbit.number != number:
            raise RabbitQuestionError(409, "Kaninens nummer har ändrats. Ladda om sidan. Ingenting skickades.")
        herd = rabbit.current_herd
        if not user.owns_herd_of(herd):
            raise RabbitQuestionError(403, "Bara den som har kaninen kan skicka en fråga om den.")
        message = f"{PREFIX}{rabbit.number}: {text}"
        key = {inbox.RABBIT_QUESTION: {"individual_id": rabbit.id}}
        sent = list(InboxItem.select().where(InboxItem.herd == herd, InboxItem.ref_data.contains(key)))
        for item in sent:
            if (
                item.sender_user_id == user.id
                and item.state in inbox.OPEN_STATES
                and own_words(item) == mask_tokens(text)
            ):
                return item
        if len(sent) >= HELP_LIMIT:
            raise RabbitQuestionError(
                409,
                "Du har redan skickat fem frågor om den här kaninen. Svara på kvittot om du vill lägga till något.",
            )
        item, _ = inbox.create_upload(
            user, herd, message, [], kind="meddelande", ref_data=key, member=resolve_own_membership(user)
        )
        purchase_notice.receipt_for(item, 0, Access(role="owner"), user, message=True)
    return item
