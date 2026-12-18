"""
The registration dialog's photo of the paper certificate (#463): one enforcement point for POST /v2/individual and
POST /v2/bunny/<id>/promote. A member registering from paper attaches a photo (…/intygsfoto, a held `kontroll` item)
and ticks that the data matches the paper; the registration binds it, with her note on what does not match. Staff
(admin, the genebank's manager) may register without one, as before; only they may give a reason for it (#334), which
is then recorded.
"""

from types import SimpleNamespace

import utils.inbox as inbox
import utils.inbox_transcription as transcription
from utils.arsrapport import PHOTO_GONE, ArsrapportError, report_photo_document
from utils.database import InboxItem
from utils.herd_tracking import HerdTrackingInvalid, reject_contact_details
from utils.individual_commands import record_without_photo
from utils.individual_number_v2 import RosterActionError

MAX_WITHOUT_PHOTO_REASON = 500
PHOTO_MISSING = "Ta ett foto av pappersintyget och ladda upp det."
PHOTO_NOT_YOURS = "Fotot hör inte till din registrering. Ladda upp det igen."
NOT_ATTESTED = "Kryssa i att uppgifterna stämmer med pappersintyget."
PHOTO_ONLY_PAPER = "Ett foto av pappersintyget hör bara till en registrering från pappersintyg."
REASON_STAFF_ONLY = "Bara genbanksansvarig och admin kan registrera utan foto."
PHOTO_OR_REASON = "Skicka antingen ett foto av intyget eller ett skäl till att det saknas, inte båda."
NOTE_WITHOUT_PHOTO = "Det som inte stämmer skrivs till fotot av pappersintyget."


def _reason(body):
    """The `without_photo_reason` of a request body (popped), checked as text, or None when there is none."""
    if "without_photo_reason" not in body:
        return None
    reason = body.pop("without_photo_reason")
    reason = reason.strip() if isinstance(reason, str) else ""
    if not reason or len(reason) > MAX_WITHOUT_PHOTO_REASON:
        detail = f"Skriv varför det inte finns något foto av intyget, högst {MAX_WITHOUT_PHOTO_REASON} tecken."
        raise RosterActionError(400, "Bad Request", detail, field="without_photo_reason")
    try:  # the change history shows it to the genebank's managers: no one's e-mail or phone number
        reject_contact_details(reason, links=True)
    except HerdTrackingInvalid:
        detail = "Skriv inte e-postadresser, telefonnummer eller länkar i anledningen."
        raise RosterActionError(400, "Bad Request", detail, field="without_photo_reason") from None
    return reason


def _note(body):
    """
    The `photo_note` of a request body (popped): what the member says does not match and what is right, kept as
    the upload's transcription keeps its note (masked, at most MAX_NOTE characters), or None when there is none.
    """
    note = body.pop("photo_note", None)
    if note is None:
        return None
    try:
        return transcription.clean({transcription.NOTE: note})
    except transcription.TranscriptionError:
        detail = f"Skriv det som inte stämmer med högst {transcription.MAX_NOTE} tecken."
        raise RosterActionError(400, "Bad Request", detail, field="photo_note") from None


TICK_OR_NOTE = "Kryssa i att uppgifterna stämmer med pappersintyget, eller skriv vad som inte stämmer."


def rabbit_photo_answer(form):
    """
    The rabbit page's tick and note beside its photo (#532), as (attested, note): the member confirms that the
    registry's rows match the paper, or writes what does not (Jonas 2026-12-17), or both.
    """
    attested = form.get("attested")
    if attested not in (None, "true"):
        raise RosterActionError(400, "Bad Request", TICK_OR_NOTE, field="attested")
    try:
        note = transcription.clean({transcription.NOTE: form.get("note")})
    except transcription.TranscriptionError:
        detail = f"Skriv det som inte stämmer med högst {transcription.MAX_NOTE} tecken."
        raise RosterActionError(400, "Bad Request", detail, field="note") from None
    if attested is None and note is None:
        raise RosterActionError(400, "Bad Request", TICK_OR_NOTE, field="attested")
    return attested == "true", note


def _photo_error(status, detail, field="photo"):
    return RosterActionError(
        status, {400: "Bad Request", 403: "Forbidden", 409: "Conflict"}[status], detail, field=field
    )


def registration_photo(user, body):
    """
    Pops photo_item_id, attested, photo_note and without_photo_reason from `body` and returns the
    `created(individual)` for register_rabbit. Call it inside the registration's own transaction: the photo item is
    locked here, before the litter's rows. Every rule runs in `created`, which a replay of a known registration_key
    never reaches.
    """
    reason = _reason(body)
    note = _note(body)
    photo_item_id, attested = body.pop("photo_item_id", None), body.pop("attested", None)
    paper = body.get("certificate_type") == "paper"
    item = None
    if type(photo_item_id) is int:  # True is an int too
        # Only the caller's own photo item is locked: another's is never held up, and reads as one that is gone
        own = (InboxItem.sender_user == user.id) & (InboxItem.kind == "kontroll") & (InboxItem.ref_type == "individual")
        item = InboxItem.select().where((InboxItem.id == photo_item_id) & own).for_update().first()

    def bind(individual):
        if (item.ref_data or {}).get(inbox.PURPOSE) != inbox.HELD_RABBIT and item.ref_id is None:
            raise _photo_error(403, PHOTO_NOT_YOURS)  # held for a purchase notice, not for a rabbit
        try:
            document = report_photo_document(item, SimpleNamespace(id=item.herd_id))  # it reads only the id
        except ArsrapportError as exc:
            raise _photo_error(exc.status, exc.detail) from exc
        herd = individual.origin_herd
        if item.herd_id != herd.id:  # Lägg till kanin from a mother in another of the member's herds
            InboxItem.update(herd=herd.id, genebank=herd.genebank_id).where(InboxItem.id == item.id).execute()
            item.herd_id, item.genebank_id = herd.id, herd.genebank_id
        document.transcription = note  # saved with the binding: the one who checks the photo reads it there
        inbox.bind_report_photo(item, document, user, individual, paper_number=body.get("paper_number"), attested=True)

    def created(individual):
        staff = user.is_admin or individual.origin_herd.genebank_id in (user.is_manager or [])
        if reason is not None and photo_item_id is not None:  # the history would say "without photo" beside one
            raise _photo_error(400, PHOTO_OR_REASON, "without_photo_reason")
        if reason is not None:
            if not staff:
                raise _photo_error(403, REASON_STAFF_ONLY, "without_photo_reason")
            record_without_photo(individual, user.id, reason)
        if note is not None and photo_item_id is None:
            raise _photo_error(400, NOTE_WITHOUT_PHOTO, "photo_note")
        if photo_item_id is None:
            if paper and not staff:
                raise _photo_error(400, PHOTO_MISSING)
            return
        if not paper:
            raise _photo_error(400, PHOTO_ONLY_PAPER)
        if attested is not True:
            raise _photo_error(400, NOT_ATTESTED, "attested")
        if item is None:
            raise _photo_error(409, PHOTO_GONE)
        bind(individual)

    return created
