"""
The intake queue (inläsningskön, docs/inkorg.md): items of photos sent in for a human to register, their states
and handlers, the notices about them, and the masked copy of a certificate shown on the rabbit.

The files live under PRIVATE_UPLOAD_FOLDER, never under UPLOAD_FOLDER, which nginx serves without login.
"""

import hashlib
import io
import json
import logging
import math
import os
import re
import uuid
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from functools import reduce
from operator import or_
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from peewee import JOIN, SQL, Case, Expression, Value, fn
from PIL import Image, ImageDraw, ImageFilter, ImageStat

import utils.inbox_interpreter as interpreter
import utils.inbox_transcription as transcription
import utils.roster_deaths as roster_deaths
import utils.settings as settings
import utils.wrong_certificate as wrong_certificate
from utils.buyer_mail import sv_date
from utils.certificate_check import SAID, with_answers
from utils.database import (
    DB_PROXY,
    OUTSIDE_GENEBANK_HERDS,
    Breeding,
    Genebank,
    Herd,
    HerdTracking,
    InboxDocument,
    InboxEvent,
    InboxItem,
    InboxOperation,
    Individual,
    IndividualCommand,
    MailMessage,
    Member,
    Membership,
    Notice,
    NoticeSetting,
    PendingLitter,
    SaleProposal,
    SaleRequest,
    User,
    YearlyHerdReport,
    YearlyReportRound,
    YearlyReportSubmission,
    ht_not_voided,
    ht_order_desc,
    not_voided,
)
from utils.herd_tracking import HerdTrackingError, _buyer_key
from utils.inbox_frames import frames
from utils.inbox_paper import MAX_STRAIGHTEN, turned
from utils.inbox_proposal import HERD_NUMBER, SALE_READING, _genebank_of_letter, build_proposal, sale_part
from utils.individual_commands import litter_birth_herd, lock_individual_for_edit
from utils.individual_number_v2 import NUMBER_PATTERN, lock_litter, parse_number, unpaired
from utils.individual_policy import Role
from utils.log_masking import mask_tokens
from utils.mail import (
    Later,
    MAIL_NO_LONGER_RELEVANT,
    _normalize,
    enqueue_mail,
    forget_recipient,
    is_address,
    mail_kind,
    register_address,
    user_address,
)
from utils.registration_post import posts_of

logger = logging.getLogger(__name__)

OPEN_STATES = ("ny", "tagen", "vantar_uppfodare", "vantar_foralder", "hos_genbanksansvarig", "ofullstandig")
CLOSED_STATES = ("klar", "dubblett", "skrap")
HELD_STATES = ("tagen", "vantar_uppfodare", "vantar_foralder", "ofullstandig")  # the item has a handler
# POST …/lage: the target state and the states the item's handler may move it from. A closed item is reopened
# ("tagen") by a manager of its genebank or an admin, who becomes its handler. The other states are reached
# otherwise: "ny" when the item comes in, "tagen" also by taking or assigning, "klar" when its last document is
# dismissed, or by its handler once all are done (the masking does not close it, #599), "vantar_uppfodare" by the
# question to the breeder (utils/inbox_gmail.py, back with the answer).
# A message, or any item without documents (a mail whose attachments were all skipped), has nothing to save: its
# handler closes it as "klar" once it is answered (MESSAGE_DONE_FROM).
TRANSITIONS = {
    "tagen": ("vantar_foralder", "ofullstandig", *CLOSED_STATES),
    "vantar_foralder": ("tagen",),
    "hos_genbanksansvarig": ("tagen",),
    "ofullstandig": ("tagen",),
    "dubblett": HELD_STATES,
    "skrap": HELD_STATES,
}
MESSAGE_DONE_FROM = HELD_STATES
# The states whose optional "Varför?" (#402) is the event's `varfor`, not its `note`: it has a retention of its own.
# (`why` is taken: saljaren_svarade says why the seller's answer sent the item back, #542.)
WHY_STATES = ("hos_genbanksansvarig", "dubblett", "skrap")
NOTE_EVENT = "anteckning"  # an internal note (#403): never mailed, never shown to the sender
# Events that are not something happening to the item: looking at it, and writing a note about it.
QUIET_EVENTS = ("oppnad", "original_visat", NOTE_EVENT)
# What "Mina inskick" shows the uploader instead of the queue's state.
PLAIN_STATES = {
    "ny": "mottaget",
    "vantar_kull": "mottaget",
    "tagen": "under_arbete",
    "vantar_foralder": "under_arbete",
    "hos_genbanksansvarig": "under_arbete",
    "vantar_uppfodare": "fragat",
    "ofullstandig": "fragat",
    "klar": "klart",
    "dubblett": "avslutat",
    "skrap": "avslutat",
}
NOTICE_TEXTS = {
    "ny_post": "Nytt ärende i inkorgen",
    "tilldelad": "En post har tilldelats dig",
    "overtagen": "Någon har tagit över din post",
    "omfordelad": "Ett ärende har flyttats från dig till någon annan",  # #741: assigned away by someone else
    "lamnad": "En post har lämnats till genbanksansvarig",
    "foralder_inlagd": "Föräldern är inlagd, och posten väntar inte längre",
    "klar": "Ditt inskick är klart",
    "registrering_angrad": "En registrering från ett av dina ärenden har ångrats",  # #803
    "svar": "Ett svar har kommit in",
    "star_still": "En post har stått still i 14 dagar",
    "titta": "En kollega vill att du tittar på ett ärende",  # #409
    "folj_upp": "Det är dags att följa upp ett ärende",  # #743: on the day its handler chose
    "vantat_7": "Ett ärende har väntat i 7 dagar",  # #407; the list and the digest add its number
    "vantat_14": "Ett ärende har väntat i 14 dagar",
    "kopare_borttagen": "En köpare har tagit bort sina uppgifter",
    "forsaljning_begard": "En köpare ber dig godkänna en försäljning",
    "forsaljning_godkand": "Försäljningen är registrerad",  # approved (#374), or registered with nobody asked (#734)
    "forsaljning_avvisad": "Försäljningen är inte godkänd",
    "forsaljning_skickad": "Försäljningsbegäran är skickad",
    "forsaljning_registrerad": "En kanin från din besättning är registrerad som såld",
    "forsaljning_atertagen": "Försäljningen behöver inte godkännas",  # the request is taken back (Jonas 2026-12-09)
}
# #584, the buyer's: the doe a litter in a report waited for came (arsrapport.queue_kop_besked). Never in the digest:
# the main member has a mail of its own, and the account that saved the litter has only the notice.
LITTER_NOTICES = {
    "kull_kan_slutforas": "Köpet av {number} är registrerat. Nu kan du slutföra kullen efter {name}.",
    "kull_registreras": "Köpet av {number} är registrerat. Registrera kullen efter {name} under Kullar och parningar. "
    "Kullen räknas inte i årsrapporten.",
}
# #748, once (tell_of_register_address): the account's own address no longer gets its mail. Never in the digest.
REGISTER_ADDRESS_NOTICE = "mejladress"
SALE_REQUEST_EVENT = "forsaljning"  # the item's event when its handler made a sale request (utils/sale_request.py)
SALE_REQUEST_ENDED = "forsaljning_slut"  # and when that request ended, waiting or not; `document` once answered
SALE_SELLER_MAILS = (  # the seller's
    "forsaljning.begaran",
    "forsaljning.paminnelse",
    "forsaljning.avgjord",
    "forsaljning.atertagen",
)
SALE_REQUEST_NOTICES = (  # utils/sale_request.py
    "forsaljning_begard",
    "forsaljning_godkand",
    "forsaljning_avvisad",
    "forsaljning_skickad",
    "forsaljning_registrerad",
    "forsaljning_atertagen",
)
DOC_TYPES = ("intyg", "bevis", "arsblankett", "annat")
CERT_FORMATS = ("handskrivet", "datorskrivet", "v1_pdf", "intyg_b", "digitalt_v2")
# The formats of a digital certificate, on screen or printed (the old app's PDF carries the digital number, cert_v1.py).
# It is in Stamboken already: a photo of one is never saved (#446) nor copied onto the rabbit (Jonas 2026-12-08).
DIGITAL_FORMATS = {"v1_pdf": "Utskriven PDF", "digitalt_v2": "Digitalt med QR-kod"}
DIGITAL_COPY = "Ett foto av ett digitalt intyg blir ingen kopia på kaninen: avfärda dokumentet."
# A copy made before the format was known: a manager takes it off (…/kopia)
COPY_MADE = "Ett digitalt intyg blir ingen kopia: genbanksansvarig tar bort kopian med Ta bort kopian."
DISMISSED_DIGITAL = "Intyget finns redan digitalt i Stamboken, så fotot behövs inte."
# The "klar" notice and inlasning.klar when the sender's photo was dismissed (Jonas 2026-12-09): not "klart"
HANDLED = "Ditt inskick är behandlat"
# A new certificate has no boxes for the seller and the buyer: its copy may be the whole photo (Jonas 2026-12-08).
# Any other format, or none, needs a frame, a box or "no_personal_data".
WHOLE_COPY_FORMATS = ("intyg_b",)
OPENED_EVERY = timedelta(hours=1)
PURPOSE = "syfte"  # ref_data's key on a report photo held for a purchase: "kop" (a notice's) or "inskick" (S7, to send)
PENDING_LITTER = "vantande_kull"
WAITING_KIT = "vantande_unge"
WAITING_FOR_LITTER = "vantar_kull"
RABBIT_PAGE = "kaninens_sida"  # ref_data's key on a photo sent from the page of a rabbit (#870): its id
MISSING_PARENT = "foralder"  # ref_data's key on a report's missing-parent text item (#551): number, year, reason
HELP = "hjalp"  # ref_data's key on a report's "Få hjälp" question (#473): year, page
REGISTRATION_HELP = "registreringshjalp"  # "Få hjälp" at registration (#484): the litter's mother, father, born
RABBIT_QUESTION = "kaninfraga"  # "Skriv till genbanksansvarig" on a rabbit's page (#676): individual_id
PURPOSES = ("kop", "inskick")
HELD_RABBIT = "kanin"  # PURPOSE of a photo for "Lägg till kanin", held until Spara registers the rabbit (not sent)
# An item left "ofullstandig" is deleted this long after its retention_start (utils/inbox_purge.py),
# and its sender is reminded after REMIND_MONTHS.
INCOMPLETE_MONTHS = 12
REMIND_MONTHS = 11
MAX_NOTE = 2000
MAX_RECTS = 20
# The frame a handwritten certificate (format 1) is offered: all but its lower third, where seller and buyer write.
HANDWRITTEN_FRAME = {"x": 0.0, "y": 0.0, "w": 1.0, "h": 0.6667}
MIN_FRAME = 0.1  # the copy keeps at least a tenth of the photo's width and height
FULL_FRAME = 0.99  # a frame over this share of the photo or more leaves nothing out


class InboxError(Exception):
    """
    A refusal with its HTTP status, turned into a problem response by the blueprint. It rolls back the request's
    transaction, unless `keep`: what was done before it (a correction the refusal reports) is committed.
    """

    TITLES = {400: "Ogiltig begäran", 403: "Åtkomst nekad", 404: "Hittades inte", 409: "Konflikt"}

    def __init__(self, status, detail, *, keep=False):
        super().__init__(detail)
        self.status, self.title, self.detail, self.keep = status, self.TITLES[status], detail, keep


JPEG_QUALITY = 90
# The quality of a photo, measured when it comes in. First guesses, to be tuned against real photos of
# certificates: the ones no model could read should get a warning, the others not.
MIN_SHORT_SIDE = 1000  # pixels
SHARPNESS_SIDE = 1000  # the sharpness is measured on a grey copy at most this many pixels a side
MIN_SHARPNESS = 25.0  # variance of the Laplacian on that copy
MIN_BRIGHTNESS = 50.0  # mean grey level, 0-255
MAX_BRIGHTNESS = 235.0
_LAPLACIAN = ImageFilter.Kernel((3, 3), (0, 1, 0, 1, -4, 1, 0, 1, 0), scale=1, offset=128)


def now():
    return datetime.now(timezone.utc)


def months(count):
    """`count` months as days, rounded up as the command log's 13 months (396 days): the retention's one measure."""
    return timedelta(days=math.ceil(count * 365.25 / 12))


def _iso(value):
    return value.isoformat() if value else None


def works_in_queue(user):
    """Admins, genebank managers and helpers see and work the whole queue."""
    return bool(user.is_admin or user.is_manager or user.is_helper)


def measure(image):
    """Resolution, sharpness and light of an RGB image."""
    grey = image.convert("L")
    grey.thumbnail((SHARPNESS_SIDE, SHARPNESS_SIDE))
    edges = grey.filter(_LAPLACIAN)
    if min(edges.size) > 2:  # the filter leaves the border unfiltered; an image of a pixel or two has only border
        edges = edges.crop((1, 1, edges.width - 1, edges.height - 1))
    return {
        "short_side": min(image.size),
        "sharpness": round(ImageStat.Stat(edges).var[0], 1),
        "brightness": round(ImageStat.Stat(grey).mean[0], 1),
    }


def warnings(quality):
    """What makes a photo look unreadable, from its measures (computed on read, so new thresholds apply)."""
    if not quality:
        return []
    checks = (
        ("lag_upplosning", quality["short_side"] < MIN_SHORT_SIDE),
        ("suddig", quality["sharpness"] < MIN_SHARPNESS),
        ("for_mork", quality["brightness"] < MIN_BRIGHTNESS),
        ("for_ljus", quality["brightness"] > MAX_BRIGHTNESS),
    )
    return [name for name, bad in checks if bad]


def private_path(relative):
    return os.path.join(settings.service.private_upload_folder, relative)


def jpeg_bytes(image):
    """`image` as a JPEG without metadata (EXIF, GPS, XMP)."""
    image.info = {}  # nothing of the uploaded file's metadata may reach the saved one
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", quality=JPEG_QUALITY)
    return buffer.getvalue()


def store_jpeg(image, folder, name=None):
    """write_jpeg of `image` as a JPEG without metadata."""
    return write_jpeg(jpeg_bytes(image), folder, name)


def write_jpeg(data, folder, name=None):
    """
    Saves the JPEG `data` as inkorg/<folder>/<name>.jpg under PRIVATE_UPLOAD_FOLDER; returns (relative path,
    sha256). A new name is random; a given one is replaced.
    """
    relative = f"inkorg/{folder}/{name or uuid.uuid4().hex}.jpg"
    path = private_path(relative)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    temporary = f"{path}.{uuid.uuid4().hex}.tmp"
    with open(temporary, "xb") as out:
        out.write(data)
    os.replace(temporary, path)
    return relative, hashlib.sha256(data).hexdigest()


def remove_files(relatives):
    for relative in relatives:
        try:
            os.remove(private_path(relative))
        except FileNotFoundError:
            pass


def log_event(item, user, kind, **detail):
    return InboxEvent.create(item=item, user=user, kind=kind, detail=detail or None)


def registration_items(individual_id):
    """Items whose history or paper copies follow this rabbit, also after its number changes."""
    posts = posts_of(individual_id)
    source = posts[0].after["source"] if posts else {}
    documents = InboxDocument.select(InboxDocument.item).where(
        InboxDocument.individual == individual_id, InboxDocument.doc_type == "intyg"
    )
    items = InboxItem.select(InboxItem.id).where(
        ((InboxItem.ref_type == "individual") & (InboxItem.ref_id == individual_id))
        | InboxItem.id.in_(documents)
        | (InboxItem.id == source.get("item"))
    )
    return {row.id for row in items}


def note_registration_undone(individual_id, user, kind):
    """Called under the registration's item locks. A photo keeps its state and its link to the rabbit's id."""
    for item_id in sorted(registration_items(individual_id)):
        log_event(item_id, user, kind, individual=individual_id)


def release_undone_registration(individual_id, user):
    """
    #803: the registration is undone, from the case or from the rabbit's page: its certificate documents are not done
    any more and are saved again from their originals; a finished case opens again and its handler is told. A document
    whose original is erased keeps the link and its copy, the only picture of the paper left (the case only says that
    it is undone), and so does a report photo. Called under the registration's item locks. Returns the masked copies,
    for the caller to remove after its commit.
    """
    wrong_certificate.forget(individual_id)
    copies = []
    for item_id in sorted(registration_items(individual_id)):
        item = InboxItem.get_by_id(item_id)
        released = []
        if item.ref_type is None:
            for document in item.documents.where(
                (InboxDocument.individual == individual_id) & (InboxDocument.doc_type == "intyg")
            ):
                if not (document.original_path and os.path.isfile(private_path(document.original_path))):
                    continue
                if document.public_path:
                    copies.append(document.public_path)
                document.individual = document.done_at = document.public_path = None
                document.verified_at = document.verified_by = None
                document.saved_number = document.saved_certificate = None
                document.herd_tracking_id = None  # a standing sale stops the undo: this one is voided
                document.save()
                released.append(document.id)
        if released and {"number", "from_herd", "date"} <= set(item.ref_data or {}):
            # A litter waiting for this purchase's mother waits for it again: the trigger (database.py) binds it anew.
            PendingLitter.update(mother=None, mother_item=item.id).where(
                (PendingLitter.mother == individual_id) & (PendingLitter.herd == item.herd_id)
            ).execute()
        named = {"documents": released} if released else {}
        log_event(item, user, "registrering_angrad", individual=individual_id, **named)
        handler = item.assigned_to if item.assigned_to_id else None
        if handler and not can_handle(handler, item.genebank_id):
            handler = None
        if released and item.state == "klar":
            if handler is None:
                item.assigned_to = item.assigned_at = None
            _set_state(item, "tagen" if handler else "ny")
            item.save()
            log_event(item, user, "lage", **{"from": "klar", "to": item.state})
        if released and handler and handler.id != user.id:
            notify(handler, "registrering_angrad", item)
    return copies


def require_current_undo(item, document, seen_undo):
    """
    #803: a document an undo released is saved again only from a view that shows that undo (a save sent before it
    would register the rabbit anew), and only while its original is still there. One saved on a rabbit since has its
    own check (require_seen_wrong).
    """
    if document.individual_id is not None:
        return
    events = item.events.where(InboxEvent.kind == "registrering_angrad").order_by(InboxEvent.id.desc())
    released = next((e.id for e in events if document.id in (e.detail or {}).get("documents", ())), None)
    if released is None:
        return
    if seen_undo != released:
        raise InboxError(409, "Registreringen har ångrats sedan sidan laddades. Ladda om sidan.")
    if not os.path.isfile(private_path(document.original_path or "")):
        raise InboxError(409, "Originalet är gallrat, så kaninen kan inte sparas igen härifrån.")


def new_paper_asked(events, document):
    """#832: the id of the latest letter that asks the breeder to correct this certificate, or None."""
    details = ((e.id, e.detail or {}) for e in events if e.kind == "fraga")
    letters = (i for i, d in details if d.get("new_paper_for") == document.id and "paper_letter" not in d)
    return max(letters, default=None)


def require_seen_letter(item, document, seen):
    """
    #832: a certificate the breeder is asked to correct is saved only from a view that shows the letter: an answer
    given before it (the photo was misread) no longer stands.
    """
    if seen != new_paper_asked(item.events, document):
        raise InboxError(409, "Uppfödaren är ombedd att rätta intyget sedan sidan laddades. Ladda om sidan.")


def _registration_undone(events, document, names):
    """#803: when and by whom the registration of the document's rabbit was undone, while it shows that; else None."""
    for event in reversed(events):
        if event.kind != "registrering_angrad":
            continue
        detail = event.detail or {}
        if document.individual_id is None:
            # dismissed or done some other way since: it says that itself
            if document.done_at or document.id not in detail.get("documents", ()):
                continue
        elif detail.get("individual") != document.individual_id:
            continue
        return {"id": event.id, "at": _iso(event.at), "by": _person(event.user_id, names)}
    return None


def registered_from_document(item, document, user, posts):
    """The first registration and its BIRTH trace identify the handler, item and original document."""
    if not posts or posts[0].actor_id != user.id or posts[0].after["source"] != {"kind": "inkorg", "item": item.id}:
        return False
    birth = HerdTracking.select(HerdTracking.operation_id).where(HerdTracking.id == posts[0].after["birth_row"])
    return (
        InboxOperation.select()
        .where(InboxOperation.document == document, InboxOperation.operation_id.in_(birth))
        .exists()
    )


def notify(user, kind, item, *, individual=None, mailed=False):
    """A notice in Stamboken; `mailed` keeps it out of the daily digest (it has a mail of its own)."""
    return Notice.create(user=user, kind=kind, item=item, individual=individual, mailed_at=now() if mailed else None)


def tell_of_register_address():
    """
    #748 (Jonas 2026-12-27): one notice, once, to the active members whose account has another address than the
    matrikel, where their mail goes from now on. Run at every start; any such notice, read or not, says that it is
    done, so a restart or a release never sends it again (a notice goes only with its account). Returns the number.
    """
    with DB_PROXY.atomic():
        DB_PROXY.execute_sql("SELECT pg_advisory_xact_lock(hashtext('notice:mejladress'))")  # two containers at once
        if Notice.select().where(Notice.kind == REGISTER_ADDRESS_NOTICE).exists():
            return 0
        linked = User.select().join(Member, on=(Member.user == User.id)).join(Membership)
        told = [
            user
            for user in linked.where(
                User.is_active, Member.end_date.is_null(True), Membership.membership_status == "active"
            ).order_by(User.id)
            if is_address(user.email) and user_address(user) != user.email.strip().lower()
        ]
        for user in told:
            notify(user, REGISTER_ADDRESS_NOTICE, None, mailed=True)
    return len(told)


def queue_workers(genebank_id, *, managers_only=False):
    """
    The active users the queue's notices about a genebank go to: its managers, and its helpers unless
    `managers_only`. With no genebank: every manager (and helper) and the admins. The JSON column is only a
    prefilter (ADR-0014), as for the matrikel admins' mail.
    """
    levels = ["manager", "admin"] if managers_only else ["manager", "helper", "admin"]
    prefilter = User._privileges.contains(f'"{levels[0]}"')
    for level in levels[1:]:
        prefilter |= User._privileges.contains(f'"{level}"')

    def wanted(user):
        managed = user.is_manager or []
        helped = [] if managers_only else user.is_helper or []
        if genebank_id is None:
            return bool(user.is_admin or managed or helped)
        return genebank_id in managed + helped

    return [user for user in User.select().where(User.is_active & prefilter).order_by(User.id) if wanted(user)]


def handlers():
    """Who the queue's person pickers offer: id and name of every active admin, manager and helper."""
    workers = queue_workers(None)
    names = person_names([w.id for w in workers])
    return sorted((_person(w.id, names) for w in workers), key=lambda p: p["name"].casefold())


def create_upload(
    user,
    herd,
    message,
    stored,
    *,
    kind="upload",
    ref_type=None,
    ref_data=None,
    held=None,
    member=None,
    notify_workers=True,
    **detail,
):
    """
    The item of an upload: one document per stored image ((path, sha256, quality)), and its notices; `member` is the
    person who sent it, recorded as it comes in (the report's Ärenden lists the herd's main member's). The report's
    photo (4b) is a `kontroll` item with `ref_type`; its `user` is None for the report link, which `detail` names
    (access_code_id), as an account would be named. Its notices wait for its rabbit (bind_report_photo). A photo
    `held` for a purchase (PURPOSES) or for a rabbit (HELD_RABBIT), kept in `ref_data`, is not read while it is held
    (unread) nor listed as the queue's work: its documents are off from the start, so no reading claims them.
    Without `notify_workers` the queue hears nothing: the sender takes the item at once.
    """
    item = InboxItem.create(
        kind=kind,
        genebank=herd.genebank_id,
        herd=herd,
        sender_user=user,
        member=member,
        message=mask_tokens(message),
        ref_type=ref_type,
        ref_data={PURPOSE: held} if held else ref_data,
    )
    documents = [
        InboxDocument.create(
            item=item,
            original_path=path,
            mime="image/jpeg",
            sha256=sha256,
            quality=quality,
            interpretation_status="av" if held else interpreter.initial_status(quality),
        )
        for path, sha256, quality in stored
    ]
    colleague = is_colleague(item)
    if colleague and user is not None:  # #701: whose herds the upload may be for without a sale (sender_works_queue)
        detail["own_herds"] = sorted(user.owned_herd_ids())
    log_event(item, user, "inkommen", documents=len(documents), colleague=colleague, **detail)
    if notify_workers and not report_photo(item):
        _notify_workers(item, user)
    return item, documents


def is_colleague(item):
    """
    #701: the item's sender works the queue. Never an address Gmail did not confirm: anyone can write another's From.
    A member's mail a colleague passed on has the member as its sender (#698).
    """
    from utils.inbox_gmail import _queue_worker  # pylint: disable=import-outside-toplevel  # it imports us

    if item.sender_authenticated is False:
        return False
    if item.sender_user_id is not None and item.sender_user_id in {u.id for u in queue_workers(None)}:
        return True
    return bool(item.sender_address) and _queue_worker(item.sender_address.strip().lower()) is not None


def _notify_workers(item, user):
    for worker in queue_workers(item.genebank_id):
        if user is None or worker.id != user.id:
            notify(worker, "ny_post", item)


def person_names(ids):
    """{user id: what the queue shows for the user}: the name, never the username (an e-mail address)."""
    ids = {i for i in ids if i is not None}
    users = User.select(User.id, User.fullname).where(User.id.in_(ids)) if ids else []
    return {u.id: u.fullname or f"Konto {u.id}" for u in users}


def _person(user_id, names):
    return {"id": user_id, "name": names[user_id]} if user_id is not None else None


def items_json(items):
    """The list form of items, with what each needs from other tables read in bulk."""
    ids = [item.id for item in items]
    names = person_names([i.assigned_to_id for i in items] + [i.sender_user_id for i in items])
    herd_ids = {i.herd_id for i in items if i.herd_id}
    herds = {h.id: h.herd for h in Herd.select(Herd.id, Herd.herd).where(Herd.id.in_(herd_ids))} if herd_ids else {}
    counts = {item_id: (0, 0) for item_id in ids}
    blurry = set()
    if ids:
        flagged = InboxDocument.select(InboxDocument.item, InboxDocument.quality).where(InboxDocument.item.in_(ids))
        blurry = {item_id for item_id, quality in flagged.tuples() if "suddig" in warnings(quality)}
        done = fn.COUNT(InboxDocument.done_at)
        query = (
            InboxDocument.select(InboxDocument.item, fn.COUNT(InboxDocument.id), done)
            .where(InboxDocument.item.in_(ids))
            .group_by(InboxDocument.item)
        )
        counts.update({item_id: (total, finished) for item_id, total, finished in query.tuples()})
    asked = _asked_sex(items)
    rabbits = _case_rabbits(items)
    return [
        {
            "id": item.id,
            "kind": item.kind,
            "state": item.state,
            "genebank_id": item.genebank_id,
            "herd": herds.get(item.herd_id),
            "received_at": _iso(item.received_at),
            "state_changed_at": _iso(item.state_changed_at),
            "closed_at": _iso(item.closed_at),
            "sender": _person(item.sender_user_id, names),
            "assigned_to": _person(item.assigned_to_id, names),
            "assigned_at": _iso(item.assigned_at),
            "follow_up_on": item.follow_up_on and item.follow_up_on.isoformat(),
            "duplicate_of": item.duplicate_of_id,
            "stalled": item.stalled,
            "missing_proof": item.missing_proof,
            "ref_type": item.ref_type,
            "ref_id": item.ref_id,
            "sender_authenticated": item.sender_authenticated,
            "has_message": bool(item.message),
            "maybe_blurry": item.id in blurry,
            "documents": counts[item.id][0],
            "documents_done": counts[item.id][1],
            "sex_change": asked.get(item.id),
            "rabbit_number": rabbits.get(item.id),  # #697: the title of a case about one rabbit
        }
        for item in items
    ]


def _case_rabbits(items):
    """
    {item id: the number its rabbit has now} for a report photo, a purchase notice, a proposed sale and an escalated
    sale request among `items` (#697); none for a rabbit removed since. One query per sort, never one per item.
    """
    found = {}  # item id: individual id
    for sort, model in (("sale_proposal", SaleProposal), (SALE_REQUEST_ITEM, SaleRequest)):
        of_sort = [item for item in items if item.ref_type == sort and item.ref_id]
        if of_sort:
            rows = model.select(model.id, model.individual).where(model.id.in_([item.ref_id for item in of_sort]))
            rabbit_of = dict(rows.tuples())
            found.update({item.id: rabbit_of.get(item.ref_id) for item in of_sort})
    for item in items:
        if report_photo(item):
            found[item.id] = item.ref_id
        elif item.ref_type == "kopanmalan":
            found[item.id] = (item.ref_data or {}).get("individual_id")
    if not found:
        return {}
    rabbits = Individual.select(Individual.id, Individual.number)
    numbers = dict(rabbits.where(Individual.id.in_([i for i in found.values() if i]), not_voided()).tuples())
    return {item_id: numbers.get(rabbit) for item_id, rabbit in found.items()}


def _asked_sex(items):
    """{item id: {number, before, after}} for the requests to change a sex among `items` (#682)."""
    asked = [item for item in items if item.ref_type == SEX_CHANGE]
    if not asked:
        return {}
    rabbits = Individual.select(Individual.id, Individual.number)
    numbers = dict(rabbits.where(Individual.id.in_([item.ref_id for item in asked])).tuples())
    return {item.id: {**item.ref_data, "number": numbers.get(item.ref_id)} for item in asked}


# #879: the letters about a wrong certificate to the one who has the sold rabbit: wait with correcting it, what to
# correct, and that it was right after all. Only the second asks for an answer.
PAPER_LETTERS = ("vanta", "ratta", "klart")


def asks_for_answer(detail):
    """Whether the item waits for the answer to the letter."""
    return detail.get("paper_letter") in (None, "ratta")


def waited_for(item_ids):
    """
    {item id: the details of what an item in vantar_uppfodare waits for}, the first first: the question that began
    the wait and those sent since (`further`, #758), or None for a sale request, which waits for the seller. A direct
    sale waits for no one, nor does a letter that only tells (asks_for_answer).
    """
    if not item_ids:
        return {}
    waits = {}
    events = InboxEvent.select(
        InboxEvent.id, InboxEvent.item, InboxEvent.kind, InboxEvent.detail, InboxEvent.user, InboxEvent.at
    ).where(InboxEvent.item.in_(item_ids), InboxEvent.kind.in_(("fraga", SALE_REQUEST_EVENT)))
    for event in events.order_by(InboxEvent.id):
        detail = event.detail or {}
        if event.kind != "fraga":
            if not detail.get("direct"):
                waits[event.item_id] = None
        elif not asks_for_answer(detail):
            continue
        elif detail.get("further") and waits.get(event.item_id):
            waits[event.item_id].append(event)
        else:
            waits[event.item_id] = [event]
    return waits


def waits_for_answer(item):
    return item.state == "vantar_uppfodare" and bool(waited_for([item.id]).get(item.id))


def someone_has_the_question(item):
    """A question the item waits for may have arrived: none did when every mail of the wait bounced or was stopped."""
    sent = questions_sent(item)
    asked = waited_for([item.id]).get(item.id) or ()
    return any(question.id not in sent or sent[question.id]["reached"] for question in asked)


def _asked_others(item, member_id, asked):
    """
    Whether the case waits for others than the member, who has had letters in it (#879): told to wait with a sold
    rabbit's certificate, or asked in an earlier wait. Not for a question to the sender: that one is to an address or
    an account, which may be the member's.
    """
    if member_id is None or any((question.detail or {}).get("to") == "avsandaren" for question in asked):
        return False
    mails = MailMessage.select(MailMessage.params).where(
        (MailMessage.kind == "inlasning.fraga")
        & (MailMessage.ref_type == "inbox_item")
        & (MailMessage.ref_id == item.id)
        & (MailMessage.recipient_kind == "member")
        & (MailMessage.recipient_id == member_id)
    )
    letters = {m.params["event_id"] for m in mails}
    return bool(letters) and letters.isdisjoint(question.id for question in asked)


def _late(item, detail):
    """An answer to something else than what the item waits for now, which is still to come (#758)."""
    question = detail.get("question")
    # A mail moved in (#412) answers nothing that was asked after it came.
    came = datetime.fromisoformat(detail["received_at"]) if detail.get("received_at") else None
    if item.state == "ofullstandig":  # waits for the sender: someone else's answer to a question brings nothing of it
        if came is not None and came < item.state_changed_at:
            return True
        return question is not None and not detail.get("uploader")
    waits = waited_for([item.id])
    if item.id not in waits:
        return False
    asked = waits[item.id]  # None: a sale request, which no mail answers
    if asked is None or (came is not None and all(came < event.at for event in asked)):
        return True
    if question is None:  # a mail of its own, with the case's number: known by who wrote it
        return _asked_others(item, detail.get("sender_member"), asked)
    return question not in [event.id for event in asked]


def _last_asked(item_ids):
    """{item id: its newest question or sale request}: the one thing that changes with each sent during a wait."""
    asked = InboxEvent.select(InboxEvent.item, fn.MAX(InboxEvent.id)).where(
        InboxEvent.item.in_(item_ids), InboxEvent.kind.in_(("fraga", SALE_REQUEST_EVENT))
    )
    return dict(asked.group_by(InboxEvent.item).tuples()) if item_ids else {}


def state_context(items):
    """
    {item id: what the state's label names} (#599): `waiting_on`, whom the question went to that an item in
    vantar_uppfodare has waited for the longest (never an address), `waits_for_sales`, that it waits for its sale
    requests and not for a mail, the item's genebank's `genebank_name` and `genebank_managers` (names), and
    `last_asked`, which "Arbeta vidare" sends back (take).
    """
    waiting = [i.id for i in items if i.state == "vantar_uppfodare"]
    last_asked = _last_asked(waiting)
    asked, sales = {}, []
    if waiting:
        for item_id, questions in waited_for(waiting).items():
            first = questions and (questions[0].detail or {})  # one from before #377 has no "to"
            asked[item_id] = (
                {"to": first.get("to", "innehavaren"), "herd": first.get("herd")} if questions else "saljaren"
            )
        sales = [i for i, to in asked.items() if to == "saljaren"]
        # the latest request still waiting, at genbanksansvarig while it is escalated (Codex 2026-12-20)
        requests = (
            SaleRequest.select(SaleRequest.id, SaleRequest.inbox_item_id, Herd.herd)
            .join(Herd, on=(SaleRequest.from_herd == Herd.id))
            .where(SaleRequest.inbox_item_id.in_(sales), SaleRequest.state == "vantar")
            .order_by(SaleRequest.id)
            if sales
            else []
        )
        latest = {r.inbox_item_id: r for r in requests}
        escalated = (
            {
                i.ref_id
                for i in InboxItem.select(InboxItem.ref_id).where(
                    InboxItem.ref_type == SALE_REQUEST_ITEM,
                    InboxItem.ref_id.in_([r.id for r in latest.values()]),
                    InboxItem.state.in_(OPEN_STATES),
                )
            }
            if latest
            else set()
        )
        for item_id in sales:
            r = latest.get(item_id)
            asked[item_id] = (
                None
                if r is None
                else {"to": "genbanksansvarig", "herd": None}
                if r.id in escalated
                else {"to": "saljaren", "herd": r.from_herd.herd}
            )
    # the breed, as the label says it: the seed names the genebanks Gotland and Mellerud (Opus 2026-12-20)
    breeds = {"Gotland": "gotlandskanin", "Mellerud": "mellerudskanin"}
    genebanks = {g.id: breeds.get(g.name, g.name.lower()) for g in Genebank.select()}
    managers = {}
    for genebank_id in {i.genebank_id for i in items if i.genebank_id}:
        workers = queue_workers(genebank_id, managers_only=True)
        names = person_names([w.id for w in workers])
        managers[genebank_id] = [names[w.id] for w in workers]
    member_ids = {item.member_id for item in items if item.member_id}  # a link's sender: named in list and detail
    members = Member.select(Member.id, Member.first_name, Member.last_name).where(Member.id.in_(member_ids))
    member_names = {m.id: f"{m.first_name} {m.last_name}".strip() for m in members} if member_ids else {}
    return {
        item.id: {
            "member_name": member_names.get(item.member_id),
            "waiting_on": asked.get(item.id),
            "waits_for_sales": item.id in sales,
            "last_asked": last_asked.get(item.id),
            "genebank_name": genebanks.get(item.genebank_id),
            "genebank_managers": managers.get(item.genebank_id, []),
        }
        for item in items
    }


def open_asks(items):
    """
    {item id: {user id: the note}} (#409): whom the item's handler has asked to look at it, in a note, and who has not
    answered that note. An ask lasts as long as the handler who made it, and while both work the item's genebank.
    """
    held = {i.id: i for i in items if i.assigned_to_id and i.state in OPEN_STATES}
    if not held:
        return {}
    notes = InboxEvent.select().where(
        InboxEvent.item.in_(list(held)),
        InboxEvent.kind == NOTE_EVENT,
        SQL("detail ?| %s::text[]", [["ask", "answers"]]),
    )
    notes = list(notes.order_by(InboxEvent.id))
    answered = {note.detail.get("answers") for note in notes}
    asks = []
    for note in notes:
        item = held[note.item_id]
        since = item.assigned_at is None or note.at >= item.assigned_at
        if "ask" in note.detail and note.id not in answered and note.user_id == item.assigned_to_id and since:
            asks.append((item, note.detail["ask"], note))
    people = {u.id: u for u in User.select().where(User.id.in_({i for a in asks for i in (a[1], a[2].user_id)}))}
    found = {}
    for item, asked, note in asks:
        if all(i in people and can_handle(people[i], item.genebank_id) for i in (asked, note.user_id)):
            found.setdefault(item.id, {})[asked] = note
    return found


def asked_to_look(items, user):
    """The ids of the items a colleague waits for the user to look at (#409)."""
    return {item_id for item_id, asks in open_asks(items).items() if user.id in asks}


def has_answered(item, user):
    """Whether the user has answered the item's handler, who asked them to look at it (#409)."""
    notes = item.events.where(InboxEvent.kind == NOTE_EVENT, InboxEvent.user == user.id)
    answered = {n.detail.get("answers") for n in notes} - {None}
    return bool(answered) and (
        item.events.where(InboxEvent.id.in_(answered), InboxEvent.user == item.assigned_to_id).exists()
    )


def news(items, user):
    """
    {item id: {"kind", "at"}} (#743): what came on the user's own open items since they got the item or last opened
    it: an answer (`svar`; a seller's to a sale request too), a colleague's answer to what the user asked since they
    got it (`kollega`, #409), a note (`anteckning`), or a mail that may be an answer (`kanske_svar`), in that order.
    Only for items they may still work, as item_detail's notes.
    """
    own = [
        i.id
        for i in items
        if i.assigned_to_id == user.id and i.state in OPEN_STATES and can_handle(user, i.genebank_id)
    ]
    if not own:
        return {}
    Mine, Event, Ask = InboxItem.alias(), InboxEvent.alias(), InboxEvent.alias()  # pylint: disable=invalid-name
    opened = (
        Event.select(Event.item, fn.MAX(Event.id).alias("last"))
        .where(Event.item.in_(own), Event.kind == "oppnad", Event.user == user.id)
        .group_by(Event.item)
    )
    unseen = (
        Mine.id.in_(own)
        & (InboxEvent.id > fn.COALESCE(opened.c.last, 0))
        & (Mine.assigned_at.is_null(True) | (InboxEvent.at >= Mine.assigned_at))
    )

    def said(key):
        return fn.COALESCE(fn.jsonb_extract_path_text(InboxEvent.detail, key), "")

    others = InboxEvent.user.is_null(True) | (InboxEvent.user != user.id)
    told = (
        InboxEvent.kind.in_(("svar", NOTE_EVENT))
        # the seller's yes or no; nothing was asked when `direct`, nor answered when taken back
        | ((InboxEvent.kind == SALE_REQUEST_ENDED) & (said("direct") != "true") & (said("state") != "atertagen"))
    )
    theirs = (
        (Ask.item == InboxEvent.item)
        & (Ask.id.cast("text") == said("answers"))
        & (Ask.user == user.id)
        & (Mine.assigned_at.is_null(True) | (Ask.at >= Mine.assigned_at))
    )
    kind = Case(None, [(Ask.id.is_null(False), "kollega")], InboxEvent.kind)
    came = (
        InboxEvent.select(Mine.id, kind, fn.MAX(InboxEvent.at))
        .join(Mine, on=InboxEvent.item == Mine.id)
        .join(opened, JOIN.LEFT_OUTER, on=opened.c.item_id == Mine.id)
        .join(Ask, JOIN.LEFT_OUTER, on=theirs)
        .where(unseen, told, others, said("sender_user") != str(user.id))  # their own text, as add_answer
        .group_by(Mine.id, kind)
    )
    maybe = (
        InboxEvent.select(Mine.id, Value("kanske_svar"), fn.MAX(InboxEvent.at))
        .join(InboxItem)
        .join(Mine, on=said("maybe_item") == Mine.id.cast("text"))
        .join(opened, JOIN.LEFT_OUTER, on=opened.c.item_id == Mine.id)
        .where(
            unseen,
            InboxEvent.kind == "inkommen",
            said("maybe_item").in_([str(i) for i in own]),
            InboxItem.state.in_(OPEN_STATES),
            queued(),
        )
        .group_by(Mine.id)
    )
    kinds = {"svar": 0, SALE_REQUEST_ENDED: 0, "kollega": 1, NOTE_EVENT: 2, "kanske_svar": 3}
    found = {}
    for item_id, kind, at in sorted([*came.tuples(), *maybe.tuples()], key=lambda e: (-kinds[e[1]], e[2])):
        found[item_id] = {"kind": "svar" if kind == SALE_REQUEST_ENDED else kind, "at": _iso(at)}  # the last one wins
    return found


GROUPS = ("nytt", "beslut", "folj", "liggande", "mina", "nya", "vantar", "andra")  # the list's order
NEEDS_YOU = ("nytt", "beslut", "folj", "liggande")
WAITED_LONG, WAITED_TOO_LONG = timedelta(days=7), timedelta(days=14)  # as inbox_purge's reminders (#407)
FOLLOW_UP_DAYS = 90  # the furthest day of "Påminn mig"


STOCKHOLM = ZoneInfo("Europe/Stockholm")


def stockholm_day(at):
    return at.astimezone(STOCKHOLM).date()


# The notices that a newly chosen day makes untrue.
LATE_NOTICES = ("star_still", "vantat_7", "vantat_14", "folj_upp")


def typed_in_form():
    """A page of a typed-in form whose photo is left (arsrapport.submit sets purge_after): it stays (#306, #568)."""
    return (
        (InboxDocument.doc_type == "arsblankett")
        & InboxDocument.purge_after.is_null(False)
        & InboxDocument.original_path.is_null(False)
    )


def _never_deleted(item):
    """What inbox_purge._delete_items keeps; an item kept only while a litter waits can go any night after that."""
    forms = InboxDocument.select().where(InboxDocument.item == item.id, typed_in_form())
    return saved_items().where(InboxDocument.item == item.id).exists() or forms.exists()


def set_follow_up(item, user, day, *, expected):
    """
    "Påminn mig" (#743): the handler chooses the day the item comes back to them ("YYYY-MM-DD", or None for no
    reminder). Until then, and for a week more, it is nobody's to chase (queue_groups, inbox_purge). The day is a plan
    for the item as it stands: a new state ends it (_set_state), and `expected` is what the page showed.
    """
    require_handler(item, user)
    if day is not None:
        try:
            day = date.fromisoformat(day)
        except (TypeError, ValueError) as error:
            raise InboxError(400, "Välj en dag.") from error
        today = stockholm_day(now())
        if not today < day <= today + timedelta(days=FOLLOW_UP_DAYS):
            raise InboxError(400, f"Välj en dag från i morgon och högst {FOLLOW_UP_DAYS} dagar fram.")
        if item.state == "ofullstandig" and not _never_deleted(item):
            gone = stockholm_day(retention_start(item) + months(INCOMPLETE_MONTHS))  # inbox_purge.purge_incomplete
            if gone <= today + timedelta(days=1):
                raise InboxError(400, "Ärendet kan tas bort när som helst, så det går inte att välja en dag.")
            if day >= gone:
                raise InboxError(400, f"Ärendet kan tas bort den {sv_date(gone)}. Välj en dag före den.")
    if day == item.follow_up_on:
        return
    shown_day = item.follow_up_on and item.follow_up_on.isoformat()
    _require_shown(item, expected, "Ärendet har ändrats sedan sidan visades. Titta på det igen.")
    if not _state_as_shown(item, expected) or expected.get("follow_up_on") != shown_day:
        raise InboxError(409, "Ärendet har ändrats sedan sidan visades. Titta på det igen.")
    if day is None:  # what is late is late still
        untrue = ("folj_upp",)
    else:
        untrue, item.stalled, item.reminded_at = LATE_NOTICES, False, None  # told again if it is late after the day
    item.follow_up_on = day
    item.save(only=[InboxItem.follow_up_on, InboxItem.stalled, InboxItem.reminded_at])
    unread = Notice.item == item.id, Notice.kind.in_(untrue), Notice.read_at.is_null()
    # locked by user, as in _move: never the digest's other order, which could deadlock
    ids = [n.id for n in Notice.select(Notice.id).where(*unread).order_by(Notice.user, Notice.id).for_update()]
    Notice.delete().where(Notice.id.in_(ids)).execute()
    log_event(item, user, "paminnelse", **({"on": day.isoformat()} if day else {}))


def queue_groups(items, user, fresh=None):
    """
    {item id: its group} (#743) for open items: what each asks of the user, the first that fits, so that an item
    stands in one place. The list and every count of what "behöver dig" read it here. `fresh` is news(items, user).
    """
    fresh, at = news(items, user) if fresh is None else fresh, now()
    to_look_at = asked_to_look(items, user)  # stays until it is answered, not only read
    managed = {i.id for i in items if manages(user, i.genebank_id)}
    # a question to genbanksansvarig waits for the user; an escalated sale request is an item of its own
    asked = {
        item_id: any((q.detail or {}).get("to") == "genbanksansvarig" and q.user_id != user.id for q in questions or ())
        for item_id, questions in waited_for(
            [i.id for i in items if i.id in managed and i.state == "vantar_uppfodare"]
        ).items()
    }
    asks_member = _unanswered_sex(items)
    handlers = {u.id: u for u in User.select().where(User.id.in_({i.assigned_to_id for i in items} - {None}))}
    today = stockholm_day(at)

    def group(item):
        if item.id in fresh or item.id in to_look_at:
            return "nytt"
        # one who has lost the role or the account cannot work the item (as remind_waiting)
        handler = handlers.get(item.assigned_to_id)
        handler = handler if handler and can_handle(handler, item.genebank_id) else None
        mine = handler is not None and handler.id == user.id
        handed_over, for_manager = item.state == "hos_genbanksansvarig", item.ref_type in MANAGER_DECIDES
        if item.id in managed and item.id in asks_member:  # back with them when the member has answered
            return "vantar"
        if mine and item.follow_up_on:  # their own plan
            return "vantar" if item.follow_up_on > today else "folj"
        taken = handler is not None and manages(handler, item.genebank_id)
        if item.id in managed and (handed_over or asked.get(item.id) or (for_manager and not taken)):
            return "beslut"
        if handler and item.follow_up_on and item.follow_up_on > today - WAITED_LONG:  # a colleague's plan
            return "andra"
        waited = at - item.state_changed_at if item.state not in ("ny", "tagen") else timedelta(0)
        # the nightly flag outlives a new state or handler
        since = max(item.assigned_at or at, item.state_changed_at)
        stalled = item.stalled and item.state == "tagen" and at - since >= WAITED_TOO_LONG
        if mine:
            if stalled or waited >= WAITED_LONG:
                return "folj"
            return "mina" if item.state == "tagen" else "vantar"
        if item.id in managed and handler is None and (stalled or waited >= WAITED_LONG):
            return "folj"
        # one just given it has not left it lying
        if item.id in managed and handler and (stalled or (waited and at - since >= WAITED_TOO_LONG)):
            return "liggande"
        if handler is None and not (handed_over or for_manager) and can_handle(user, item.genebank_id):
            return "nya"
        return "andra"

    return {item.id: group(item) for item in items}


def open_items():
    """What the queue's groups hold."""
    return list(InboxItem.select().where(queued(), InboxItem.state.in_(OPEN_STATES)))


def needs_you(group_of):
    """How many "behöver dig", of queue_groups()."""
    return sum(group in NEEDS_YOU for group in group_of.values())


def just_opened(items, user):
    """
    {item id: {"name", "at"}} (#410): the colleague who last opened an open item that nobody has, within the hour and
    since it came to its state (one who opened it, took it and put it back is done with it).
    """
    free = [i.id for i in items if i.assigned_to_id is None and i.state in OPEN_STATES]
    if not free:
        return {}
    opened = (
        InboxEvent.select(InboxEvent.item, InboxEvent.user, InboxEvent.at)
        .join(InboxItem)
        .where(
            InboxEvent.item.in_(free),
            InboxEvent.kind == "oppnad",
            InboxEvent.user != user.id,
            InboxEvent.at > now() - OPENED_EVERY,
            InboxEvent.at > InboxItem.state_changed_at,
        )
        .order_by(InboxEvent.id)
    )
    last = {item_id: (user_id, at) for item_id, user_id, at in opened.tuples()}
    names = person_names({user_id for user_id, _ in last.values()})
    return {item_id: {"name": names[user_id], "at": _iso(at)} for item_id, (user_id, at) in last.items()}


def queue_items_json(items, user, fresh=None):
    """The worker's list: mail metadata from the events that own and purge the text, and the reader's news."""
    listed = items_json(items)
    context = state_context(items)
    fresh = news(items, user) if fresh is None else fresh
    asks = open_asks(items)
    names = person_names({i for asked in asks.values() for i in asked})
    opened = just_opened(items, user)
    by_id = {row["id"]: row for row in listed}
    for row, item in zip(listed, items, strict=True):
        row.update(subject=None, has_skipped=False, news=fresh.get(item.id), **context[item.id])
        asked = asks.get(item.id, {})
        row["asked"] = user.id in asked
        row["opened"] = opened.get(item.id)
        row["has_asked"] = [names[i] for i in asked] if item.assigned_to_id == user.id else []
    if by_id:
        detail = InboxEvent.detail
        skipped = fn.jsonb_extract_path_text(detail, "not_saved", "0").is_null(False) | fn.jsonb_extract_path_text(
            detail, "not_saved_reasons", "0"
        ).is_null(False)
        events = (
            InboxEvent.select(InboxEvent.item, InboxEvent.kind, fn.jsonb_extract_path_text(detail, "subject"), skipped)
            .where(InboxEvent.item.in_(list(by_id)), InboxEvent.kind.in_(("inkommen", "svar")))
            .order_by(InboxEvent.id.desc())  # the original arrival supplies the subject
        )
        for item_id, kind, subject, has_skipped in events.tuples():
            row = by_id[item_id]
            if kind == "inkommen":
                row["subject"] = subject
            row["has_skipped"] |= has_skipped
    return listed


def manages(user, genebank_id):
    """A manager of the genebank, or an admin; with no genebank, any manager."""
    managed = user.is_manager or []
    return bool(user.is_admin or (genebank_id in managed if genebank_id is not None else managed))


def can_handle(user, genebank_id):
    """Who an item may be assigned to: an admin, or a manager or helper of the item's genebank."""
    if not user.is_active:
        return False
    if genebank_id is None:
        return works_in_queue(user)
    return bool(user.is_admin or genebank_id in (user.is_manager or []) + (user.is_helper or []))


def lock_item(item_id):
    """The item, locked FOR UPDATE: every change to an item, and every write through it, locks it first."""
    item = InboxItem.select().where(InboxItem.id == item_id).for_update().first()
    if item is None:
        raise InboxError(404, "Posten finns inte.")
    return item


def document_of(item, document_id):
    document = InboxDocument.get_or_none((InboxDocument.id == document_id) & (InboxDocument.item == item.id))
    if document is None:
        raise InboxError(404, "Dokumentet finns inte i posten.")
    return document


def require_worker_of(item, user):
    """Everyone in the queue sees all of it, but works only the items of their own genebanks (and those without)."""
    if not can_handle(user, item.genebank_id):
        raise InboxError(403, "Du arbetar inte i postens genbank, så du kan se den men inte arbeta med den.")


def require_handler(item, user):
    """Only the item's handler changes it or writes through it: anyone else takes it over first."""
    require_worker_of(item, user)
    if item.state in HELD_STATES and item.assigned_to_id == user.id:
        return
    if item.state in CLOSED_STATES:
        raise InboxError(409, "Posten är stängd.")
    if item.assigned_to_id is None:
        raise InboxError(409, "Ta posten först.")
    if item.assigned_to_id != user.id:
        name = person_names([item.assigned_to_id])[item.assigned_to_id]
        raise InboxError(409, f"{name} har posten. Ta över den för att arbeta med den.")
    raise InboxError(409, "Posten ligger hos genbanksansvarig.")


def _set_state(item, state):
    item.state, item.state_changed_at = state, now()
    item.follow_up_on = None  # the plan was for the item as it stood
    item.closed_at = item.state_changed_at if state in CLOSED_STATES else None
    if item.closed_at is not None:  # a closed item saves no sale: the seller and buyer read off its photos go
        for document in item.documents:
            if drop_sale_reading(document):
                document.save(only=[InboxDocument.interpretation, InboxDocument.proposal])


def drop_sale_reading(document):
    """
    The seller and buyer read off the photo (rule 5 b) leave its reading and proposal, on `document` for the caller
    to save, once no sale is saved from it any more: a sale was (its buyer is then in BuyerContact, under its own
    rules), the document is done, dismissed or no longer a certificate, or its item closed. Returns whether there were
    any.
    """
    found = False
    for name, key in (("interpretation", SALE_READING), ("proposal", "sale")):
        value = getattr(document, name)
        if isinstance(value, dict) and key in value:
            setattr(document, name, {k: v for k, v in value.items() if k != key})
            found = True
    return found


def sale_ended_since(item_id, document_id, since):
    """
    Whether the item's history since `since` holds something that removes the seller and buyer read off the document
    (drop_sale_reading), also if it was undone: the item closed, the document retyped, dismissed, done or sold. A
    reading made meanwhile is then not stored (inbox_interpreter.interpret_next).
    """
    events = InboxEvent.select(InboxEvent.kind, InboxEvent.detail).where(
        (InboxEvent.item == item_id) & (InboxEvent.at >= since)
    )
    for kind, detail in events.tuples():
        detail = detail or {}
        if kind == "lage" and detail.get("to") in CLOSED_STATES:
            return True
        if detail.get("document") == document_id and (
            kind == "kopia"
            or (kind == "dokument" and {"dismissed", "doc_type"} & set(detail.get("fields", [])))
            or (kind == "sparad" and detail.get("action") in ("overlatelse", "bevis"))
            or kind == SALE_REQUEST_ENDED
        ):
            return True
    return False


def blocking_paper_documents():
    return InboxDocument.select(InboxDocument.item).where(
        InboxDocument.doc_type != "arsblankett",
        InboxDocument.done_at.is_null() | InboxDocument.waiting_for.is_null(False),
    )


def paper_entry_filter(user_id):
    forms = InboxDocument.select(InboxDocument.item).where(
        InboxDocument.doc_type == "arsblankett", InboxDocument.done_at.is_null()
    )
    available = ((InboxItem.state == "ny") & InboxItem.assigned_to.is_null()) | (
        (InboxItem.state == "tagen") & (InboxItem.assigned_to == user_id)
    )
    return (
        available
        & InboxItem.id.in_(forms)
        & InboxItem.id.not_in(blocking_paper_documents())
        & InboxItem.herd.in_(Herd.select(Herd.id).where(Herd.herd.not_in(OUTSIDE_GENEBANK_HERDS)))
        & InboxItem.ref_type.is_null()
    )


def _require_shown(item, expected, refusal):
    """409 unless the item's handler and assignment time are those the page showed."""
    if "assigned_at" not in expected or type(expected.get("assigned_to", "")) not in (int, type(None)):
        raise InboxError(400, "Ange handläggarens id och tilldelningstid.")
    if expected["assigned_to"] != item.assigned_to_id or expected["assigned_at"] != _iso(item.assigned_at):
        raise InboxError(409, refusal)


def _state_as_shown(item, expected):
    """Whether the item is in the state, since the time, that the page showed; one that sent neither shows nothing."""
    shown = (expected.get("state", item.state), expected.get("state_changed_at", _iso(item.state_changed_at)))
    return shown == (item.state, _iso(item.state_changed_at))


def _wait_as_shown(item, expected):
    """Whether the item waits as the page showed: the same chosen day, and nothing asked since."""
    day = item.follow_up_on and item.follow_up_on.isoformat()
    asked = _last_asked([item.id]).get(item.id) if item.state == "vantar_uppfodare" else None
    return (expected.get("follow_up_on", day), expected.get("last_asked", asked)) == (day, asked)


def take(item, user, *, over, expected=None, paper_entry=False):
    """
    "Jag tar den", "Arbeta vidare", or with `over` "Ta över": the item becomes the user's. From another handler it
    keeps its state and since when (#740), so a wait and its reminders go on; otherwise it becomes "tagen".
    """
    require_worker_of(item, user)
    if item.state == WAITING_FOR_LITTER:
        raise InboxError(409, "Ärendet väntar på att modern överförs. Registrera först henne och köpet.")
    not_a_sex_request(item)
    if (
        paper_entry
        and not InboxItem.select().where(InboxItem.id == item.id, not_held(), paper_entry_filter(user.id)).exists()
    ):
        raise InboxError(409, "Konflikt")
    if item.state in CLOSED_STATES:
        raise InboxError(409, "Posten är stängd.")
    previous = item.assigned_to_id
    if previous == user.id and not over and item.state == "tagen":  # done already
        return
    if previous not in (None, user.id) and not over:
        name = person_names([previous])[previous]
        raise InboxError(409, f"{name} har posten. Ta över den för att arbeta med den.")
    if expected is not None:
        step = "du tar över" if over else "du arbetar vidare"
        _require_shown(item, expected, f"Tilldelningen har ändrats. Kontrollera vem som har ärendet innan {step}.")
        # an old page does not end a newer wait; a takeover ends none
        if not _state_as_shown(item, expected) or (not over and not _wait_as_shown(item, expected)):
            raise InboxError(409, "Ärendet har ändrats sedan sidan visades. Titta på det igen.")
    if previous == user.id and over:  # a repeated "Ta över" is no "Arbeta vidare"
        return
    if previous != user.id:  # still theirs: whom they have asked to look at it is still asked (#409)
        item.assigned_to, item.assigned_at = user, now()
    if previous in (None, user.id):
        _set_state(item, "tagen")
    item.save()
    if previous not in (None, user.id):
        return log_event(item, user, "overtagen", from_user=previous), notify(previous, "overtagen", item)
    return (log_event(item, user, "tagen"),)


def assign(item, by, to, *, expected=None):
    """
    A manager or admin gives the item to `to`; an item waiting for something keeps waiting. With `expected` (what the
    page showed) a newer assignment is not overwritten (#741).
    """
    if not manages(by, item.genebank_id):
        raise InboxError(403, "Bara genbanksansvarig och admin kan tilldela poster.")
    if item.state == WAITING_FOR_LITTER:
        raise InboxError(409, "Ärendet väntar på att modern överförs. Registrera först henne och köpet.")
    not_a_sex_request(item)
    if item.state in CLOSED_STATES:
        raise InboxError(409, "Posten är stängd.")
    if not can_handle(to, item.genebank_id):
        raise InboxError(400, "Ärendet kan bara tilldelas någon som arbetar i inkorgen för ärendets genbank.")
    previous = item.assigned_to_id
    if expected is not None:
        holder = f"{person_names([previous])[previous]} har" if previous is not None else "Ingen har"
        refusal = f"Tilldelningen har ändrats: {holder} ärendet nu. Välj igen."
        _require_shown(item, expected, refusal)
        # without a handler the assignment reads the same before a take and after "Lämna till": the state and
        # since when tell
        if not _state_as_shown(item, expected):
            if previous is not None:  # an answer has come: whoever gives it away should see that first
                refusal = "Ärendet har ändrats sedan sidan visades. Titta på det igen."
            raise InboxError(409, refusal)
    if previous != to.id:  # still theirs: what has come since they got it stays news (#743)
        item.assigned_to, item.assigned_at = to, now()
    if item.state in ("ny", "hos_genbanksansvarig"):
        _set_state(item, "tagen")
    item.save()
    event = log_event(item, by, "tilldelad", to_user=to.id, from_user=previous)
    notices = [notify(to, "tilldelad", item)] if to.id != by.id else []
    if previous not in (None, to.id, by.id):
        notices.append(notify(previous, "omfordelad", item))
    return event, *notices


def release(item, user):
    require_handler(item, user)
    if item.state != "tagen":
        raise InboxError(409, "Ärendet väntar på något och kan inte läggas tillbaka.")
    _set_state(item, "ny")
    item.assigned_to, item.assigned_at = None, None
    item.save()
    return (log_event(item, user, "slappt"),)


def _assignment(item):
    return {
        "assigned_to": item.assigned_to_id,
        "assigned_at": item.assigned_at.astimezone(timezone.utc).isoformat() if item.assigned_at else None,
        "state": item.state,
        "state_changed_at": item.state_changed_at.astimezone(timezone.utc).isoformat(),
    }


def herd_items(herd, user):
    if not manages(user, herd.genebank_id):
        raise InboxError(403, "Bara genbanksansvarig för besättningen och admin kan tilldela ärenden.")
    return _assignable(InboxItem.herd == herd)


def items_of(handler_id, user):
    """ "Är någon borta?" (#743): the open items a handler has, of the genebanks `user` manages."""
    if not manages(user, None):
        raise InboxError(403, "Bara genbanksansvarig och admin kan tilldela ärenden.")
    managed = InboxItem.genebank.is_null(True) | InboxItem.genebank.in_(user.is_manager or [])
    held = InboxItem.assigned_to == handler_id
    return _assignable(held if user.is_admin else held & managed)


def _assignable(where):
    return (
        InboxItem.select(
            InboxItem.id,
            InboxItem.state,
            InboxItem.state_changed_at,
            InboxItem.assigned_to,
            InboxItem.assigned_at,
            InboxItem.follow_up_on,  # for the undo receipt
            InboxItem.genebank,
        )
        .where(
            where,
            InboxItem.state.in_(OPEN_STATES),
            not_held(),
            InboxItem.ref_type.is_null() | InboxItem.ref_type.not_in(tuple(DECIDED_ELSEWHERE)),  # not_a_sex_request
        )
        .order_by(InboxItem.id)
    )


def assignment_revision(items):
    """The preview covers the open items and their assignments in id order, independent of the chosen recipient."""
    data = [(item.id, _assignment(item)) for item in items]
    return hashlib.sha256(json.dumps(data).encode()).hexdigest()


def can_take(items):
    """The ids of those who may have every one of `items` (#743)."""
    genebanks = {item.genebank_id for item in items}
    return [w.id for w in queue_workers(None) if all(can_handle(w, genebank_id) for genebank_id in genebanks)]


def assignment_preview(items):
    counts = Counter(item.assigned_to_id for item in items if item.assigned_to_id is not None)
    names = person_names(counts)
    return {
        "total": len(items),
        "items": [item.id for item in items],
        "assignees": [{**_person(uid, names), "count": count} for uid, count in counts.items()],
        "revision": assignment_revision(items),
    }


def record_assignment(item, change):
    """Run a change under the item's lock. Only structured assignment metadata goes into the undo receipt."""
    day = item.follow_up_on  # beside the assignment: a receipt from before it had one still holds
    before = _assignment(item)
    result = change(item)
    if not result:  # taking an item already held by the caller
        return None
    event, *notices = result
    return {
        "item": item.id,
        "before": before,
        "after": _assignment(item),
        "follow_up_on": day and day.isoformat(),
        "event": event.id,
        "notices": [notice.id for notice in notices],
    }


def _restore_attachment_request(item):
    event_id = (
        item.events.select(InboxEvent.id)
        .where(InboxEvent.kind == "lage", InboxEvent.detail.contains({"to": "ofullstandig"}))
        .order_by(InboxEvent.id.desc())
        .scalar()
    )
    # Keep the sender from claiming either row before the restored state commits.
    messages = (
        MailMessage.select()
        .where(
            MailMessage.ref_type == "inbox_item",
            MailMessage.ref_id == item.id,
            MailMessage.kind.in_(("inlasning.ofullstandig", "inlasning.paminnelse")),
            MailMessage.params.contains({"event_id": event_id}),
        )
        .order_by(MailMessage.id)
        .for_update()
    )
    warning = None
    for message in messages:
        if message.status == "sending":
            raise InboxError(409, "Utskicket pågår. Det går inte att ångra medan mejlet behandlas.")
        if message.status == "cancelled":
            if message.last_error != MAIL_NO_LONGER_RELEVANT:
                warning = "Mejlet kunde inte skickas om."
                continue
            message.status, message.last_error = "queued", None
            message.save(only=[MailMessage.status, MailMessage.last_error])
    return warning


def undo_assignments(receipts, user):
    """Restore the entire signed operation, or roll it all back. GETs may have logged reads in between."""
    result = {"restored": []}
    for receipt in receipts:  # signed in ascending item id, the same lock order as assignment
        item = lock_item(receipt["item"])
        require_worker_of(item, user)
        event = (
            item.events.select(InboxEvent.id, InboxEvent.kind)
            .where(InboxEvent.kind.not_in(QUIET_EVENTS))
            .order_by(InboxEvent.id.desc())
            .first()
        )
        if not event or event.id != receipt["event"] or _assignment(item) != receipt["after"]:
            raise InboxError(409, "Ärendet har ändrats. Det går inte längre att ångra.")
        if event.kind == "tilldelad" and not manages(user, item.genebank_id):
            raise InboxError(403, "Du får inte längre tilldela ärendet.")
        before = receipt["before"]
        if before["state"] == "ofullstandig" and item.state != "ofullstandig":
            if warning := _restore_attachment_request(item):
                result["warning"] = warning
        if before["assigned_to"] is not None:
            previous = User.get_or_none(User.id == before["assigned_to"])
            if previous is None or not can_handle(previous, item.genebank_id):
                raise InboxError(409, "Den tidigare handläggaren kan inte längre få ärendet.")
        item.assigned_to = before["assigned_to"]
        item.assigned_at = datetime.fromisoformat(before["assigned_at"]) if before["assigned_at"] else None
        item.state, item.state_changed_at = before["state"], datetime.fromisoformat(before["state_changed_at"])
        day = receipt.get("follow_up_on")
        item.follow_up_on = date.fromisoformat(day) if day else None
        item.save(
            only=[
                InboxItem.assigned_to,
                InboxItem.assigned_at,
                InboxItem.state,
                InboxItem.state_changed_at,
                InboxItem.follow_up_on,
            ]
        )
        notices = receipt.get("notices") or [receipt.get("notice")]  # "notice": a receipt from before #741
        Notice.delete().where(Notice.id.in_(notices), Notice.item == item.id).execute()
        log_event(item, user, "angrad", event=event.id)
        result["restored"].append(item.id)
    return result


def not_a_sex_request(item):
    """
    #368: a sex request is decided by its genebank's manager (in the item or on the rabbit's page), a sale request at
    genbanksansvarig (#374) in its item. The queue neither takes, gives, asks about, closes nor reopens them: a
    reopened one would hide a second request, the others leave it waiting.
    """
    if item.ref_type in DECIDED_ELSEWHERE:
        raise InboxError(409, DECIDED_ELSEWHERE[item.ref_type])


def change_state(item, user, state, *, note=None, duplicate_of=None, without_sale=None):
    """
    POST …/lage, by TRANSITIONS, and "klar" for a message or an item without documents (MESSAGE_DONE_FROM), or one of
    the queue's own (no ref_type) with none left, as when an answered sale request made the last one done while the
    item waited for something else (#374). Another feature's item closes by its own decision. "Stäng utan försäljning"
    (`without_sale`: the numbers of the bought rabbits the handler saw lacking their sale, all of them) closes it
    although they lack it (#602), as the handler decided: a request withdrawn, a rabbit not bought after all.
    """
    not_a_sex_request(item)
    documents = item.documents.where(InboxDocument.done_at.is_null(True)) if item.ref_type is None else item.documents
    answered = item.kind == "meddelande" or not documents.exists()
    if not isinstance(state, str):
        raise InboxError(400, f"state är en av {', '.join(TRANSITIONS)}.")
    allowed = MESSAGE_DONE_FROM if state == "klar" and answered else TRANSITIONS.get(state)
    if allowed is None and state == "klar" and item.ref_type is None:  # a document came in since the page loaded (#599)
        raise InboxError(409, "Gör klart eller avfärda dokumenten först.")
    if allowed is None:
        raise InboxError(400, f"state är en av {', '.join(TRANSITIONS)}.")
    if item.state not in allowed:
        raise InboxError(409, f"Posten kan inte gå från {item.state} till {state}.")
    reopened = item.state in CLOSED_STATES
    if reopened and not manages(user, item.genebank_id):
        raise InboxError(403, "Bara genbanksansvarig och admin kan öppna en stängd post.")
    if reopened and answer_elsewhere(item):  # an empty item, which the undo could no longer fill
        raise InboxError(409, f"Svaret ligger i ärende {item.duplicate_of_id}. Klicka på Ångra flytten där i stället.")
    if reopened and report_photo(item) and item.documents.where(InboxDocument.original_path.is_null(True)).exists():
        # a report photo is masked (or dismissed) only with its original to look at (Codex r2, #463)
        raise InboxError(409, "Originalet till fotot är raderat, så posten kan inte öppnas igen.")
    if not reopened:
        require_handler(item, user)
    if note is not None and (not isinstance(note, str) or len(note) > MAX_NOTE):
        raise InboxError(400, f"Anteckningen ska vara text, högst {MAX_NOTE} tecken.")
    key = "varfor" if state in WHY_STATES else "note"
    detail = {"from": item.state, "to": state, **({key: mask_tokens(note.strip())} if note and note.strip() else {})}
    if state == "ofullstandig" and "note" not in detail:
        raise InboxError(400, "Skriv vad som saknas.")
    if state == "vantar_foralder":
        waited = {n for d in item.documents.where(InboxDocument.waiting_for.is_null(False)) for n in d.waiting_for}
        if not waited:
            raise InboxError(400, "Ange på dokumentet vilken förälder posten väntar på.")
        registered = _registered(waited)
        _clear_waiting(item, registered)  # a parent registered meanwhile is waited for no more
        if registered == waited:
            names = ", ".join(sorted(registered))
            raise InboxError(409, f"{names} finns redan i Stamboken. Posten väntar inte på någon förälder.", keep=True)
    if state == "klar" and item.documents.where(InboxDocument.done_at.is_null(True)).exists():
        raise InboxError(409, "Gör klart eller avfärda dokumenten först.")
    if state in CLOSED_STATES and sales_waiting(item):  # Skräp and Dubblett too: the seller's yes would still sell
        raise InboxError(409, SALES_WAITING)
    if state == "klar" and (missing := sales_missing(item)):  # Skräp and Dubblett say nothing was bought
        _, rabbit, holder = missing[0]
        if without_sale is None:
            raise InboxError(409, SALE_MISSING.format(number=rabbit.number, holder=holder.herd, herd=item.herd.herd))
        numbers = [rabbit.number for _, rabbit, _ in missing]
        if without_sale != numbers:  # the handler confirmed these, and no other: one bought meanwhile is asked again
            raise InboxError(409, SALES_MISSING_CHANGED)
        detail["without_sale"] = numbers
    item.duplicate_of = None
    if state == "dubblett":
        other = InboxItem.get_or_none(InboxItem.id == duplicate_of) if isinstance(duplicate_of, int) else None
        if other is None or other.id == item.id:
            raise InboxError(400, "Ange den post som den här är en dubblett av.")
        item.duplicate_of, detail["duplicate_of"] = other, other.id
    _set_state(item, state)
    if reopened:
        item.assigned_to, item.assigned_at = user, now()
    if reopened and report_photo(item):  # "Öppna igen": the photo is checked and masked again, which closes it
        InboxDocument.update(done_at=None).where(
            (InboxDocument.item == item.id) & InboxDocument.individual.is_null(False)
        ).execute()
    if state == "hos_genbanksansvarig":
        item.assigned_to, item.assigned_at = None, None
    item.save()
    event = log_event(item, user, "lage", **detail)
    if state == "ofullstandig":  # the builder reads the note from the event: no free text in the mail queue
        mail_sender(item, "inlasning.ofullstandig", {"item_id": item.id, "event_id": event.id}, created_by=user.id)
    if state == "hos_genbanksansvarig":
        for manager in queue_workers(item.genebank_id, managers_only=True):
            if manager.id != user.id:
                notify(manager, "lamnad", item)
    if state == "klar" and item.documents.exists():
        tell_closed(item)  # as close_if_done would have, also for a message a reply brought a document to (#599)
    release_sender(item)


def note_choices(item):
    """Whom a note may concern (#403): the sender, the herd's holder, or nobody."""
    choices = []
    if item.member_id or item.sender_user_id or item.sender_address:
        choices.append({"about": "avsandaren"})
    if herd_holder(item.herd_id) is not None:
        choices.append({"about": "innehavaren", "herd": item.herd.herd})
    return [*choices, {"about": "ingen"}]


def ask_choices(item, user):
    """
    Whom the item's handler may ask to look at it (#409), by name: the others it may be given to, but not one who has
    been asked and has not answered.
    """
    if item.assigned_to_id != user.id or item.state not in OPEN_STATES or not can_handle(user, item.genebank_id):
        return []
    asked = open_asks([item]).get(item.id, {})
    workers = [w.id for w in queue_workers(None) if w.id not in (user.id, *asked) and can_handle(w, item.genebank_id)]
    names = person_names(workers)
    return sorted((_person(w, names) for w in workers), key=lambda p: p["name"].casefold())


def add_note(item, user, text, about, *, ask=None, answers=None):
    """
    An internal note (#403) by anyone who works the item's genebank, whatever its state, under the item's lock. The
    person it concerns is stored by id, so that an erasure finds it; the ids come from the item, never the request.
    `ask`: the colleague the handler wants to look at it (#409). `answers`: the id of the note in which the user was
    asked; the answer concerns whom the question did.
    """
    require_worker_of(item, user)
    text = text.strip() if isinstance(text, str) else ""
    if not text:
        raise InboxError(400, "Skriv anteckningen.")
    if len(text) > MAX_NOTE:
        raise InboxError(400, f"Anteckningen får vara högst {MAX_NOTE} tecken.")
    if answers is not None:
        question = open_asks([item]).get(item.id, {}).get(user.id)
        if question is None or question.id != answers:
            raise InboxError(409, "Frågan gäller inte längre. Vill du ändå spara texten väljer du vem den gäller.")
        same = {key: value for key, value in question.detail.items() if key.startswith("about") or key == "herd"}
        notify(item.assigned_to, "svar", item)
        return log_event(item, user, NOTE_EVENT, anteckning=mask_tokens(text), answers=question.id, **same)
    asked = None
    if ask is not None:
        if item.assigned_to_id != user.id or item.state not in OPEN_STATES:
            raise InboxError(409, "Bara den som har ärendet kan be någon titta på det.")
        asked = next((p["id"] for p in ask_choices(item, user) if type(ask) is int and p["id"] == ask), None)
        if asked is None:
            raise InboxError(409, "Den du valde går inte att fråga nu. Välj någon annan.")
    chosen = next((c for c in note_choices(item) if c["about"] == about), None)
    if chosen is None:
        raise InboxError(400, "Välj vem anteckningen gäller.")
    ids = {}
    if about == "avsandaren":
        ids = {"about_member": item.member_id, "about_user": item.sender_user_id}
    elif about == "innehavaren":
        ids = {"about_member": herd_holder(item.herd_id).id}
    who = {key: value for key, value in ids.items() if value}
    if asked is not None:
        who["ask"] = asked
        notify(asked, "titta", item)
    return log_event(item, user, NOTE_EVENT, anteckning=mask_tokens(text), **chosen, **who)


def answer_elsewhere(item):
    """#412: the item is closed because its mail lies as an answer in another one (`duplicate_of`)."""
    return (
        item.duplicate_of_id is not None
        and InboxEvent.select()
        .where(
            InboxEvent.item == item.duplicate_of_id,
            InboxEvent.kind == "svar",
            fn.jsonb_extract_path_text(InboxEvent.detail, "moved_from") == str(item.id),
        )
        .exists()
    )


def came_as(items):
    """#412: the closed items whose mails lie as answers in `items` (ids or a query of them), as a query of ids."""
    moved = InboxEvent.select(InboxEvent.item).where(InboxEvent.kind == "svar_flyttat")
    return InboxItem.select(InboxItem.id).where(InboxItem.duplicate_of.in_(items), InboxItem.id.in_(moved))


def release_sender(item, *, force=False):
    """
    A closed item keeps a mail sender's address only while a mail to it is on its way (inlasning.klar needs
    it), or its mail was moved into another item (#412), so that an undone move can be answered; `force`: the sweep,
    30 days after closing, drops it anyway. Conditional, so a reopened item keeps it.
    """
    if item.state not in CLOSED_STATES or item.sender_address is None:
        return
    if not force and answer_elsewhere(item):
        return
    query = InboxItem.update(sender_address=None).where(
        (InboxItem.id == item.id) & InboxItem.state.in_(CLOSED_STATES) & InboxItem.sender_address.is_null(False)
    )
    if not force:
        on_its_way = MailMessage.select().where(
            (MailMessage.recipient_kind == "inbox_sender")
            & (MailMessage.recipient_id == item.id)
            & MailMessage.status.in_(("queued", "sending"))
        )
        query = query.where(~fn.EXISTS(on_its_way))
    if query.execute():
        item.sender_address = None
        forget_recipient("inbox_sender", item.id)


SALES_WAITING = "En försäljningsbegäran från posten väntar på svar. Posten stängs när den är besvarad."


SALE_MISSING = "{number} står i {holder}. Registrera försäljningen till {herd} innan ärendet blir klart."
SALES_MISSING_CHANGED = "Kaninerna som saknar försäljning har ändrats. Ladda om sidan."


def sales_missing(item):
    """The bought rabbits of the item's own certificates without their sale (sale_request.sales_missing, #602)."""
    from utils.sale_request import sales_missing as missing  # pylint: disable=import-outside-toplevel  # it imports us

    return missing(item) if item.ref_type is None else []


def sale_missing(item):
    """The first of sales_missing, or None."""
    missing = sales_missing(item)
    return missing[0] if missing else None


def sales_waiting(item):
    """A sale request made from the item waits: its answer closes the item (sale_request._ended), nothing else."""
    return SaleRequest.select().where(SaleRequest.inbox_item_id == item.id, SaleRequest.state == "vantar").exists()


SOLD_THROUGH = "En försäljning är redan registrerad genom dokumentet."


def _requests_from(document, *states):
    """
    The sale requests made from the document in `states`: by the request its event names, as an approval's own event
    named no document it was dismissed before (v2.32.0).
    """
    sent = InboxEvent.select(InboxEvent.detail).where(
        InboxEvent.item == document.item_id,
        InboxEvent.kind == SALE_REQUEST_EVENT,
        InboxEvent.detail.contains({"document": document.id}),
    )
    requests = [detail["request"] for (detail,) in sent.tuples()]
    live = Individual.select(Individual.id).where(not_voided())  # an undone registration's requests are over (#803)
    return SaleRequest.select(SaleRequest.individual).where(
        SaleRequest.id.in_(requests), SaleRequest.state.in_(states), SaleRequest.individual.in_(live)
    )


WAITING_ELSEWHERE = (
    "Försäljningsbegäran från dokumentet väntar på svar. En försäljning genom det går bara till begärans köpare."
)


def waiting_buyer(document):
    """The buyer herd's id of a sale request from the document that waits, or None: a sale through it goes there."""
    return _requests_from(document, "vantar").select(SaleRequest.to_herd).scalar()


def sold_through_request(document):
    """A sale request from the document was approved: its sale stays, and so does it."""
    return _requests_from(document, "godkand").exists()


def close_if_done(item, user):
    """
    The last document dismissed (or done by another feature: a sale answer, a report, a transfer, a correction) closes
    the item ("klar") and tells the uploader, or the mail's sender; the masking does not (#599: the handler closes it
    with change_state "klar"), except a report photo's. Not
    while a sale request made from it waits (its answer closes it, sale_request._ended), nor while a bought rabbit
    lacks its sale (#602).
    """
    if item.state in CLOSED_STATES or item.documents.where(InboxDocument.done_at.is_null(True)).exists():
        return
    if sales_waiting(item) or sale_missing(item):
        return
    if not item.documents.exists():
        return
    previous = item.state
    _set_state(item, "klar")
    item.save()
    log_event(item, user, "lage", **{"from": previous, "to": "klar"})
    tell_closed(item)
    release_sender(item)


def answers_and_saves(item):
    """
    ({document: (event id, detail)} of its latest sale request answer, {document: event id} of its latest save): an
    answer counts for a document until the document is saved again (#602).
    """
    answers, saved = {}, {}
    for event in item.events.where(InboxEvent.kind.in_((SALE_REQUEST_ENDED, "sparad"))).order_by(InboxEvent.id):
        detail = event.detail or {}
        if event.kind == "sparad":
            saved[detail.get("document")] = event.id
        else:
            answers[detail.get("document")] = (event.id, detail)
    return answers, saved


def told_by_answers(item):
    """
    #602: every document of the item is dismissed, or its latest sale request answer since it was last saved mailed
    the sender (forsaljning.svar, `told`): the item closing tells the sender nothing new, whether the answer or a
    copy closes it.
    """
    answers, saved = answers_and_saves(item)
    told = {d for d, (at, detail) in answers.items() if detail.get("told") is True and at > saved.get(d, 0)}
    return bool(told) and all(document.id in told or _dismissed(document) for document in item.documents)


def _dismissed(document):
    """Done with nothing on it: no copy, rabbit or sale."""
    return (
        document.done_at is not None
        and not document.public_path
        and document.individual_id is None
        and document.herd_tracking_id is None
    )


def tell_closed(item):
    """
    "Ditt inskick är klart" to the uploader (a notice) and the sender (inlasning.klar), once per item: a reopened and
    closed item does not tell its sender again (a cancelled mail did not tell), nor one whom the answers have told.
    """
    told = MailMessage.select().where(
        (MailMessage.kind == "inlasning.klar")
        & (MailMessage.ref_type == "inbox_item")
        & (MailMessage.ref_id == item.id)
        & (MailMessage.status != "cancelled")
    )
    if not told_by_answers(item) and not told.exists():
        if (
            item.sender_user_id is not None
            and not Notice.select().where((Notice.item == item.id) & (Notice.kind == "klar")).exists()
        ):
            notify(item.sender_user_id, "klar", item, mailed=True)
        mail_sender(item, "inlasning.klar", {"item_id": item.id})
    # #878: a photo put in this one by itself is its own sender's upload, and is done with it
    uploads = list(InboxItem.select().where(InboxItem.duplicate_of == item.id, InboxItem.kind == "upload"))
    moved = moved_documents(uploads)
    for upload in uploads:
        if upload.id in moved:
            tell_closed(upload)


def retention_start(item):
    """
    What the retention months of an item count from: when it came in, or when the sender last answered on it, or
    when it was last marked "ofullstandig", whichever is latest (a reply adds photos and text to an old item).
    """
    events = item.events.select(fn.MAX(InboxEvent.at))
    answered = events.where(InboxEvent.kind == "svar").scalar()
    reset = InboxEvent.detail.contains({"to": "ofullstandig"})
    if WAITING_KIT in (item.ref_data or {}):
        reset |= InboxEvent.detail.contains({"from": WAITING_FOR_LITTER, "to": "ny"})
    marked = events.where((InboxEvent.kind == "lage") & reset).scalar()
    return max(when for when in (item.received_at, answered, marked) if when)


def sender_recipient(item):
    """
    Who a mail to the item's sender goes to, (recipient kind, id): its uploader, or else the address a mailed item
    came from, but only when Gmail authenticated it: a forged From must never make us mail its victim. An upload with
    no account (a link's, S7) or a report's text item (#551 MISSING_PARENT, #473 HELP, #542 PENDING_LITTER) goes to its
    `member`, whom the link names; a mail's `member` is matched from its From, so never that. None without any.
    """
    if item.sender_user_id is not None:
        return ("user", item.sender_user_id)
    if item.sender_address and item.sender_authenticated:
        return ("inbox_sender", item.id)
    if item.member_id is not None and (
        item.kind == "upload" or {MISSING_PARENT, HELP, PENDING_LITTER} & (item.ref_data or {}).keys()
    ):
        return ("member", item.member_id)
    return None


def reply_recipient(item):
    """sender_recipient for "Svara avsändaren", but None when the account or member it names has no address."""
    recipient = sender_recipient(item)
    if recipient is None or recipient[0] == "inbox_sender":
        return recipient
    if recipient[0] == "user":
        return recipient if user_address(User.get_by_id(recipient[1])) else None
    return recipient if is_address(Member.get_by_id(recipient[1]).email) else None


def reply_to(item):
    """Who "Svara avsändaren" mails, as the handler sees it before sending: a name, or the address; None if nobody."""
    recipient = reply_recipient(item)
    if recipient is None:
        return None
    kind, ident = recipient
    if kind == "user":
        return person_names([ident])[ident]
    if kind == "member":
        member = Member.get_by_id(ident)
        return f"{member.first_name} {member.last_name}".strip()
    return item.sender_address


def mail_sender(item, kind, params, **options):
    """Queues `kind` to the item's sender (sender_recipient); None without one."""
    recipient = sender_recipient(item)
    if recipient is None:
        return None
    options.update(ref=("inbox_item", item.id), herd=item.herd_id, genebank=item.genebank_id)
    return enqueue_mail(kind, *recipient, params, **options)


def _rects(value):
    """Rectangles as fractions of the image after rotation: [{x, y, w, h}], each inside the image."""
    if value is None:
        return None
    if not isinstance(value, list) or len(value) > MAX_RECTS:
        raise InboxError(400, f"mask_rects ska vara en lista med högst {MAX_RECTS} rektanglar.")
    rects = []
    for rect in value:
        numbers = [rect.get(k) for k in "xywh"] if isinstance(rect, dict) else []
        if len(numbers) != 4 or any(isinstance(n, bool) or not isinstance(n, (int, float)) for n in numbers):
            raise InboxError(400, "En rektangel är {x, y, w, h}, bråkdelar av bilden mellan 0 och 1.")
        x, y, w, h = (float(n) for n in numbers)
        if min(x, y) < 0 or max(x, y) >= 1 or min(w, h) <= 0 or x + w > 1.0001 or y + h > 1.0001:
            raise InboxError(400, "En rektangel måste ligga inom bilden (bråkdelar mellan 0 och 1).")
        rects.append({"x": x, "y": y, "w": w, "h": h})
    return rects


def _waiting_for(value):
    """The numbers of the parents a document waits for: not in Stamboken yet."""
    if not value:
        return None
    if not isinstance(value, list) or len(value) > 2 or any(parse_number(n) is None for n in value):
        raise InboxError(400, "Ange förälderns nummer, till exempel G1274-2512 (högst två).")
    found = [i.number for i in Individual.select(Individual.number).where(Individual.number.in_(value))]
    if found:
        raise InboxError(400, f"{', '.join(sorted(found))} finns redan i Stamboken.")
    return sorted(set(value))


DOCUMENT_FIELDS = ("doc_type", "cert_format", "rotation", "straighten", "mask_rects", "waiting_for", "dismissed")
# fixed once the copy is made: only …/maskning remakes it
COPY_FIELDS = {"rotation", "straighten", "mask_rects", "doc_type"}


def _rotation(value):
    if isinstance(value, bool) or value not in (0, 90, 180, 270):
        raise InboxError(400, "rotation är 0, 90, 180 eller 270 grader medurs.")
    return value


def _straighten(value):
    """The degrees the photo is straightened by after its quarter turns: -15 to 15 clockwise, to a tenth."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not abs(value) <= MAX_STRAIGHTEN:
        raise InboxError(400, f"straighten är ett tal från -{MAX_STRAIGHTEN} till {MAX_STRAIGHTEN} grader medurs.")
    return round(value, 1) + 0.0  # never -0.0


def update_document(item, document, user, changes):
    """PATCH …/dokument/<id>: what the handler says about one image. seen_cert_format, the format the caller's view
    showed as stored: changed since, nothing is changed (a stale tab dismissing a corrected photo). seen_wrong,
    likewise: the save that said the certificate is wrong (require_seen_wrong)."""
    require_handler(item, user)
    changes = dict(changes)
    seen = changes.pop("seen_cert_format", ...)
    if seen is not ... and seen != document.cert_format:
        raise InboxError(409, "Intygets format har ändrats sedan sidan laddades. Ladda om sidan.")
    # "Avfärda fotot" of one that waits: undone, corrected or saved as wrong since, the view says something else
    if "seen_wrong" in changes or (changes.get("dismissed") and waits_for_paper(document)):
        require_seen_wrong(document, changes.pop("seen_wrong", None))
    if not changes or set(changes) - set(DOCUMENT_FIELDS):
        raise InboxError(400, f"Ändra något av {', '.join(DOCUMENT_FIELDS)}.")
    if document.public_path and COPY_FIELDS & set(changes):
        raise InboxError(409, "Kopian är gjord. Vridning och maskning ändras med …/maskning, och typen inte alls.")
    if changes.get("doc_type", document.doc_type) != document.doc_type and (
        document.individual_id
        or document.herd_tracking_id
        or document.second_herd_tracking_id
        or document.purge_after  # a typed-in form's page (#306)
    ):
        raise InboxError(409, "Något är redan sparat från dokumentet, så typen kan inte ändras.")
    if "doc_type" in changes and changes["doc_type"] not in DOC_TYPES:
        raise InboxError(400, f"doc_type är en av {', '.join(DOC_TYPES)}.")
    if "cert_format" in changes and changes["cert_format"] not in (None, *CERT_FORMATS):
        raise InboxError(400, f"cert_format är null eller en av {', '.join(CERT_FORMATS)}.")
    if document.public_path and changes.get("cert_format") in DIGITAL_FORMATS:
        raise InboxError(409, f"Kopian är gjord. {COPY_MADE}")
    if document.public_path and "cert_format" in changes and _whole(changes["cert_format"]) != _whole(document):
        raise InboxError(409, "Kopian är gjord. Byt formatet med Gör om maskningen, så görs kopian om.")
    if "rotation" in changes:
        _rotation(changes["rotation"])
    if "straighten" in changes:
        changes = {**changes, "straighten": _straighten(changes["straighten"])}
    if "dismissed" in changes and not isinstance(changes["dismissed"], bool):
        raise InboxError(400, "dismissed är true eller false.")
    # Turned while it waits: a reading of the old turn is dropped when it ends, and was no attempt.
    if document.interpretation_status == "vantar" and any(
        key in changes and changes[key] != getattr(document, key) for key in ("rotation", "straighten")
    ):
        document.attempts = 0
    if changes.get("doc_type", document.doc_type) != document.doc_type:  # only certificates are read, never a notice's
        read = changes["doc_type"] == "intyg" and not unread(item) and document.original_path is not None
        document.interpretation_status = interpreter.initial_status(document.quality) if read else "av"
        document.attempts = 0
        drop_sale_reading(document)  # retyped: read again as a certificate, or not at all
    if any(key in changes and changes[key] != getattr(document, key) for key in ("rotation", "straighten")):
        # Boxes left from a copy taken off were drawn on the photo as it was turned: they would hide something else.
        document.mask_rects = document.copy_frame = None
        document.field_frames = document.field_frames or None  # none found as it lay: the labels are read again
    for key in ("doc_type", "cert_format", "rotation", "straighten"):
        if key in changes:
            setattr(document, key, changes[key])
    if "mask_rects" in changes:
        document.mask_rects = _rects(changes["mask_rects"])
    if "waiting_for" in changes:
        document.waiting_for = _waiting_for(changes["waiting_for"])
    dismissed_now = bool(changes.get("dismissed")) and document.done_at is None  # a stale tab's again: nothing new
    if changes.get("dismissed"):
        document.done_at = document.done_at or now()
        drop_sale_reading(document)
    elif (
        changes.get("dismissed") is False
        and document.public_path is None
        and (
            # #870: a wrong certificate waits again, sold or not: else a misread number on it is never corrected
            (document.individual_id is not None and document.id in wrong_papers([item.id]))
            or (
                document.herd_tracking_id is None
                and document.second_herd_tracking_id is None
                and not sold_through_request(document)
            )
        )
    ):
        document.done_at = None
    document.save()
    said = {"dismissed": changes["dismissed"]} if "dismissed" in changes else {}  # a dismissal, or its undoing
    log_event(item, user, "dokument", document=document.id, fields=sorted(changes), **said)
    if dismissed_now:  # only a dismissal closes it: any other change waits for the handler (#599, Codex)
        close_if_done(item, user)


NOTICE_UNREAD = "Fotot till ett anmält köp tolkas inte."


def not_held():
    """The items that are not a held report photo (`ref_data` PURPOSE): the queue's work and a sender's own list."""
    return InboxItem.ref_data.is_null() | ~InboxItem.ref_data.has_key(PURPOSE)


def queued():
    """The items in the queue's lists: not a held report photo, nor one waiting for its mother's litter."""
    return not_held() & (InboxItem.state != WAITING_FOR_LITTER)


def _answer_to(item, user):
    from utils.inbox_move_answer import offer  # pylint: disable=import-outside-toplevel  # it imports us

    return offer(item, user)


def maybe_replies(item):
    """#406: the items that came in as maybe a reply about this one ("Gäller kanske", `maybe_item`)."""
    about = InboxEvent.select(InboxEvent.item).where(
        InboxEvent.kind == "inkommen",
        fn.jsonb_extract_path_text(InboxEvent.detail, "maybe_item") == str(item.id),
    )
    replies = InboxItem.select().where(queued(), InboxItem.id.in_(about)).order_by(InboxItem.id)
    return [
        {"id": r.id, "state": r.state, "unverified": r.sender_authenticated is False}
        for r in replies
        if not (r.duplicate_of_id == item.id and answer_elsewhere(r))  # moved in here (#412): it is among the messages
    ]


OTHER_OPEN, OTHER_CLOSED = 10, 3
MAILED = (
    "mail",
    "meddelande",
)  # with and without attachments: the member is found by the address  # how many of each "Fler ärenden" lists


def other_cases(item):
    """
    #404 "Fler ärenden": the same sender's and herd's other items, open and the latest closed. `same` says what they
    share: "person" (the account, or a member's own address), "address" (a mailbox others use too, or one no member
    has) or "herd". A mail Gmail did not confirm is joined to nothing, not even by the herd guessed from its address.
    A colleague's own item is grouped by its herd only: they upload for others.
    """
    if item.sender_authenticated is False:
        return None
    users, members = set(), set()
    address = (item.sender_address or "").strip().lower()
    if is_colleague(item) or item.id in _said([item.id], "colleague"):
        address = ""
    elif item.id not in _said([item.id], "shared_address"):
        # A mail's member is found by its address, which must then be theirs alone. Elsewhere the member is known.
        if item.sender_user_id:
            users.add(item.sender_user_id)
        if item.member_id and (item.kind not in MAILED or own_address(item.member)):
            members.add(item.member_id)
            if item.member.user_id:
                users.add(item.member.user_id)
        if users:
            members |= {m.id for m in Member.select().where(Member.user.in_(users))}
    herd = item.herd_id if item.herd_id and item.herd.herd not in OUTSIDE_GENEBANK_HERDS else None
    shared = []
    if users:
        shared.append(InboxItem.sender_user.in_(users))
    if members:
        shared.append(InboxItem.member.in_(members))
    if address:
        shared.append(fn.LOWER(fn.TRIM(InboxItem.sender_address)) == address)
    if herd:
        shared.append(InboxItem.herd == herd)
    if not shared:
        return None

    def same(other):
        named = other.sender_user_id in users or (
            other.sender_user_id is None
            and other.member_id in members
            and (other.kind not in MAILED or own_address(other.member))
        )
        if other.id in colleagues:
            return "herd" if herd and other.herd_id == herd else None
        if named and other.id not in guessed:
            return "person"
        if address and (other.sender_address or "").strip().lower() == address:
            return "address"
        return "herd" if herd and other.herd_id == herd else None

    confirmed = InboxItem.sender_authenticated.is_null() | (InboxItem.sender_authenticated == True)  # noqa: E712
    query = InboxItem.select().where(queued(), confirmed, InboxItem.id != item.id, reduce(or_, shared))
    candidates = list(query.order_by(InboxItem.received_at, InboxItem.id))
    ids = [o.id for o in candidates]
    colleagues, guessed = _said(ids, "colleague"), _said(ids, "shared_address")
    found = [(o, kind) for o in candidates if (kind := same(o))]
    opened = [pair for pair in found if pair[0].state in OPEN_STATES]
    closed = sorted(
        (pair for pair in found if pair[0].state in CLOSED_STATES),
        key=lambda pair: (pair[0].closed_at or pair[0].received_at, pair[0].id),
        reverse=True,
    )
    if not opened and not closed:
        return None
    names = person_names([o.assigned_to_id for o, _ in opened + closed])

    def rows(pairs):
        return [
            {"id": o.id, "state": o.state, "assigned_to": _person(o.assigned_to_id, names), "same": kind}
            for o, kind in pairs
        ]

    return {
        "open": rows(opened[:OTHER_OPEN]),
        "open_total": len(opened),
        "closed": rows(closed[:OTHER_CLOSED]),
        "closed_total": len(closed),
        # what "Tilldela" would gather (herd_items)
        "herd_open": sum(1 for o, _ in opened if herd and o.herd_id == herd and o.ref_type not in DECIDED_ELSEWHERE),
    }


def _said(item_ids, key):
    """
    The items whose arrival (`inkommen`) said `key`, kept since the address is purged and the register changes later:
    "colleague", or "shared_address" for a mail from an address several persons had.
    """
    if not item_ids:
        return set()
    events = InboxEvent.select(InboxEvent.item).where(
        InboxEvent.item.in_(item_ids),
        InboxEvent.kind == "inkommen",
        fn.jsonb_extract_path_text(InboxEvent.detail, key) == "true",
    )
    return {e.item_id for e in events}


def own_address(member):
    """The member's address is theirs alone: no other active person in the register has it (a family may share one)."""
    address = (member.email or "").strip().lower()
    if not address:
        return False
    having = Member.select(Member.id, Member.user).where(
        fn.LOWER(fn.TRIM(Member.email)) == address, Member.end_date.is_null(True)
    )
    return len({m.user_id or -m.id for m in having} | {member.user_id or -member.id}) == 1


def unread(item):
    """
    The model never reads the item's photos: a purchase notice's, and a report photo held (`ref_data` PURPOSE) for a
    purchase or a rabbit until the notice takes it, its sending makes it an ordinary upload (S7), or a rabbit is
    registered from it.
    """
    return item.ref_type == "kopanmalan" or bool(item.ref_data and item.ref_data.get(PURPOSE))


# The image reading may take an hour to give up (two attempts of up to 15 minutes, twice each, after those before it in
# the queue), and never does when its job has stopped.
READ_AGAIN_WAIT = timedelta(minutes=15)


def read_again(document):
    """The document waits for a reading asked for with "Tolka igen", for READ_AGAIN_WAIT at most."""
    asked = InboxEvent.select().where(
        (InboxEvent.item == document.item_id)
        & (InboxEvent.kind == "tolka_igen")
        & (InboxEvent.detail.contains({"document": document.id}))
        & (InboxEvent.at > now() - READ_AGAIN_WAIT)
    )
    return document.interpretation_status == "vantar" and asked.exists()


def reinterpret(item, document, user):
    """
    "Tolka igen", after a turn: the certificate waits for the image reading again, its old proposal gone. What was read
    stays until there is a new reading, so that a parent misread is still asked about if none comes (#874).
    """
    require_handler(item, user)
    if not interpreter.enabled():
        raise InboxError(409, "Bildtolkningen är avstängd.")
    if unread(item):
        raise InboxError(409, NOTICE_UNREAD)
    saved_elsewhere = document.individual_id is not None and not report_photo(item)
    if document.doc_type != "intyg" or document.done_at is not None or saved_elsewhere:
        raise InboxError(409, "Bara ett intyg som inte är sparat kan tolkas.")
    if document.original_path is None:
        raise InboxError(409, "Originalet är raderat.")
    document.interpretation_status, document.attempts = "vantar", 0
    drop_sale_reading(document)
    document.proposal = document.interpreter = document.interpreted_at = None
    document.field_frames = document.field_frames or None
    document.save()
    log_event(item, user, "tolka_igen", document=document.id)


def make_copy(document):
    """
    The copy shown on the rabbit, made from the original: turned `rotation` + `straighten` degrees clockwise
    (inbox_paper.turned), its mask_rects (fractions of the turned image) painted black, then cropped to its
    copy_frame (a fraction of the same turned image) when it has one, saved without metadata under a new name in
    inkorg/kopia/, so a transaction rolled back after it leaves the copy it had. Only confirm_mask makes it, from
    what it was given, which needs the original.
    """
    if document.original_path is None:
        raise InboxError(409, "Originalet är raderat, så kopian kan inte göras om.")
    with Image.open(private_path(document.original_path)) as original:
        image = turned(original, document.rotation, document.straighten)
    width, height = image.size
    draw = ImageDraw.Draw(image)
    for r in document.mask_rects or []:
        box = (r["x"] * width, r["y"] * height, (r["x"] + r["w"]) * width, (r["y"] + r["h"]) * height)
        draw.rectangle(
            [math.floor(box[0]), math.floor(box[1]), math.ceil(box[2]) - 1, math.ceil(box[3]) - 1], fill="black"
        )
    if document.copy_frame:  # rounded inwards, as the boxes are outwards: a pixel partly outside the frame is out
        f = document.copy_frame
        left, top = math.ceil(f["x"] * width), math.ceil(f["y"] * height)
        right = min(width, math.floor((f["x"] + f["w"]) * width))
        bottom = min(height, math.floor((f["y"] + f["h"]) * height))
        if right <= left or bottom <= top:  # a photo of a few pixels: nothing whole inside the frame
            raise InboxError(400, "Fotot är för litet för en ram. Ta bort ramen och täck med svarta rutor.")
        image = image.crop((left, top, right, bottom))
    document.public_path, _ = store_jpeg(image, "kopia")


def mask_version(document):
    """Which masking is stored: another for every copy made (its file's name is new), and when the boxes are dropped."""
    # reopened or not: a view loaded before "Öppna igen" says another copy stays the shown one (#859)
    stored = [document.public_path, document.mask_rects, document.copy_frame, document.done_at is None]
    return hashlib.sha256(json.dumps(stored, sort_keys=True).encode()).hexdigest()[:16]


def _whole(document_or_format):
    """May the copy be the whole photo without "no_personal_data": a new certificate (WHOLE_COPY_FORMATS)."""
    fmt = getattr(document_or_format, "cert_format", document_or_format)
    return fmt in WHOLE_COPY_FORMATS


def _paper_corrections(item_ids):
    """
    Last correction of fields on the paper, per item and rabbit (an item may have several certificates), or the last
    save, in any case, that said the rabbit's certificate is wrong (#870): a comparison made before it does not count.
    """
    events = (
        InboxEvent.select(InboxEvent.id, InboxEvent.item, InboxEvent.detail)
        .where(InboxEvent.item.in_(item_ids), InboxEvent.kind == "kanin_rattad")
        .order_by(InboxEvent.id)
    )
    last = {
        (event.item_id, event.detail["individual"]): event.id
        for event in events
        if (event.detail or {}).get("individual")
    }
    for item_id, individual_id, event_id in wrong_certificate.last_marks(item_ids):
        last[item_id, individual_id] = max(event_id, last.get((item_id, individual_id), 0))
    return last


PAPER_WRONG = "Intyget är markerat som fel, så det kan inte märkas som kontrollerat."


def wrong_papers(item_ids):
    """
    {document id: {row: what the paper says}} of the certificates saved as wrong (#763): never marked as checked, and
    never put on the rabbit (#870).
    """
    return {document: said["paper_wrong"] for document, said in wrong_decisions(item_ids).items()}


def wrong_decisions(item_ids):
    """wrong_papers with the whole save that said so (wrong_certificate.decisions)."""
    return wrong_certificate.decisions(InboxDocument.item.in_(list(item_ids)))


PAPER_WAITS = (
    "Intyget är fel, så fotot läggs inte på kaninen. Det läggs in när uppfödaren har skickat ett rättat intyg."
)


def waits_for_paper(document, wrong=None):
    """#870: saved on its rabbit as wrong, and not put on it: the case waits for a corrected certificate."""
    if document.individual_id is None or document.done_at is not None or document.public_path:
        return False
    if document.id not in (wrong_papers([document.item_id]) if wrong is None else wrong):
        return False
    return not document.individual.voided  # undone, with its original erased: nothing waits (release_undone_…)


ORIGINAL_GONE = "Originalet är gallrat, så intyget kan inte sparas som rätt härifrån. Be om ett nytt foto av intyget."
SAVED_AS_WRONG = "Intyget är sparat som fel sedan sidan laddades. Ladda om sidan och jämför det igen."


def require_seen_wrong(document, seen):
    """
    #870: a waiting certificate is saved again, or its photo dismissed, only from a view that shows why it waits.
    Returns the rows it was saved as wrong on.
    """
    said = wrong_decisions([document.item_id]).get(document.id) if document.individual_id else None
    if said is None or seen != said["event"] or not waits_for_paper(document, {document.id}):
        raise InboxError(
            409, SAVED_AS_WRONG if said else "Dokumentet har ändrats sedan sidan laddades. Ladda om sidan."
        )
    return said["paper_wrong"]


def _waiting(*where):
    """[(document, the event that said it is wrong)] of the certificates that wait for a corrected one in open cases."""
    documents = list(
        InboxDocument.select(InboxDocument, Individual)
        .join(Individual, on=(InboxDocument.individual == Individual.id))
        .switch(InboxDocument)
        .join(InboxItem)
        .where(*where, not_voided(), InboxDocument.done_at.is_null(), InboxItem.state.not_in(CLOSED_STATES))
        .order_by(InboxDocument.id)
    )
    wrong = wrong_decisions({d.item_id for d in documents}) if documents else {}
    return [(d, wrong[d.id]) for d in documents if waits_for_paper(d, wrong)]


def paper_case(item, *where):
    """
    #878, #851: (the one other open case that waits for a corrected certificate of these rabbits, the rabbit), or None:
    also when several cases wait, for then nobody has said which.
    """
    waiting = [
        document
        for document, said in _waiting(InboxItem.id != item.id, *where)
        if _certificate_since(document.individual, said) is None  # else its photo is no longer needed
    ]
    if len({document.item_id for document in waiting}) != 1 or len({d.individual_id for d in waiting}) != 1:
        return None
    return waiting[0].item, waiting[0].individual


def _certificate_since(rabbit, said):
    """The certificate the rabbit has got some other way since a paper was saved as wrong (`said`), or None."""
    had = (said.get("on_paper") or {}).get("digital_certificate")
    # one it had already when the paper was saved is no reason to stop waiting
    if rabbit.digital_certificate is not None and str(rabbit.digital_certificate) != had:
        return {"number": str(rabbit.digital_certificate), "digital": True}
    if rabbit.certificate and said["corrected"]:
        return {"number": rabbit.certificate, "digital": False}
    return None


def letters_about(questions, rabbit_id):
    """
    (those of the questions that are letters about this rabbit's wrong certificate, whether any is about another's).
    """
    papers = {question.id: (question.detail or {}).get("new_paper_for") for question in questions}
    asked = InboxDocument.select(InboxDocument, InboxItem).join(InboxItem)
    asked = asked.where(InboxDocument.id.in_([paper for paper in papers.values() if paper] or [0]))
    # a photo may be asked about before it is saved on a rabbit
    of = {document.id: document.individual_id or sent_from(document.item, document) for document in asked}
    about = [question for question in questions if of.get(papers[question.id]) == rabbit_id]
    return about, any(of.get(paper) not in (None, rabbit_id) for paper in papers.values())


def rabbits_waiting_for_paper(ids):
    """
    {rabbit id: a certificate number held back} of those of the rabbits `ids` that have no certificate and wait for a
    corrected one.
    """
    bare = Individual.certificate.is_null() & Individual.digital_certificate.is_null()
    waiting = _waiting(Individual.id.in_(ids), bare)
    return {d.individual_id: said["on_paper"]["paper_certificate"] for d, said in waiting}


def wrong_before(individual):
    """
    #870: the rows that the rabbit's wrong certificates are wrong on, and "paper_number" where Stamboken's number was
    chosen over the paper's, until one is checked, also when the photo is dismissed: the next certificate is not taken
    to agree there unless it was read so.
    """
    rows = set()
    for wrong in wrong_certificate.open_rows(individual.id):
        rows |= set(wrong.event.detail["paper_wrong"])
        if other_number(wrong.document, individual):
            rows.add("paper_number")
    return rows


def other_number(document, individual):
    """
    The individual number on the document's paper, where Stamboken's was chosen over it; else None. G1-25011 is how a
    paper may write G1-2511.
    """
    from utils.inbox_proposal import as_registered  # pylint: disable=import-outside-toplevel  # it imports us

    number = document.saved_number
    return number if number and individual.number.upper() not in (number, as_registered(number)) else None


def replace_wrong_papers(item, document):
    """#870: the corrected certificate is saved: the photos of the wrong ones in the case have nothing left to do."""
    others = item.documents.where(InboxDocument.individual == document.individual_id, InboxDocument.id != document.id)
    wrong = wrong_papers([item.id])
    for other in others:
        if waits_for_paper(other, wrong):
            other.done_at = now()
            other.save()


OTHER_RABBIT = "Dokumentet gäller en annan kanin. Ladda om sidan och kontrollera uppgifterna igen."


CHANGED_SINCE = (
    "Kaninen har rättats, eller ett intyg har sparats som fel, sedan sidan laddades. Ladda om sidan och kontrollera "
    "uppgifterna mot fotot igen."
)


def _require_current_comparison(item, document, seen_correction, seen_individual_id):
    if seen_individual_id is None:
        # Older tabs omitted the id. Their comparison is safe only while the original binding still holds.
        undos = IndividualCommand.select(IndividualCommand.operation_id).where(
            IndividualCommand.command == "UndoRegistration"
        )
        changed = (
            InboxOperation.select()
            .where(InboxOperation.document == document, InboxOperation.operation_id.in_(undos))
            .exists()
        ) or any(  # an undo on the rabbit's page leaves no operation (#803)
            document.id in (event.detail or {}).get("documents", ())
            for event in item.events.where(InboxEvent.kind == "registrering_angrad")
        )
    else:
        changed = type(seen_individual_id) is not int or seen_individual_id != document.individual_id
    if changed:
        raise InboxError(409, OTHER_RABBIT)
    current = _paper_corrections([item.id]).get((item.id, document.individual_id))
    if current != seen_correction:
        raise InboxError(409, CHANGED_SINCE)


def confirm_mask(
    item,
    document,
    user,
    rotation,
    rects,
    no_personal_data=None,
    matches_registry=None,
    frame=None,
    straighten=None,
    cert_format=...,
    seen_cert_format=...,
    seen_correction=None,
    seen_individual_id=None,
    seen_mask_version=None,
):
    """
    POST …/maskning: the rotation and the straighten (None: the document's), and the rectangles covering the seller
    and the buyer, stored together with the frame the copy is cropped to (None: the whole photo), and the copy made
    from exactly those goes on the rabbit; the document is done. The item's handler, while the item is open; a copy
    already made can be made again by a manager of the item's genebank or an admin at any time. Either way
    the caller must be allowed to put a copy on the rabbit (may_publish). With matches_registry true the caller
    found the certificate and the registry in agreement: the rabbit's badge. Each call sets it anew, as it does the
    pair. A cert_format given is stored with the copy (none given: the stored one): a new certificate's copy may be the
    whole photo, a digital one's is never made (DIGITAL_FORMATS), any other needs a frame, a box or no_personal_data.
    seen_cert_format is the format the caller's
    view showed as stored: changed since, the masking is refused. So is one that started from another masking than the
    stored one (seen_mask_version, mask_version): a newer one is not replaced unseen. Returns the copy it replaced,
    for the caller to remove after the commit.
    """
    if document.doc_type != "intyg" or document.individual_id is None:
        if not (document.public_path and manages(user, item.genebank_id)):
            require_handler(item, user)
        raise InboxError(409, "Spara kaninen från intyget först.")
    try:  # the rabbit under its lock (item, litters, rabbits): its certificate is read once, here
        lock_individual_for_edit(document.individual_id)
    except HerdTrackingError as exc:
        raise InboxError(exc.status, exc.detail) from None
    rabbit = Individual.get_by_id(document.individual_id)
    # Redone without holding the item: only by a manager of the rabbit's genebank, or an admin.
    if not (document.public_path and manages(user, held_in(rabbit).genebank_id)):
        require_handler(item, user)
    if not may_publish(user, rabbit):
        raise InboxError(403, f"Du får inte lägga kopian på {rabbit.number}.")
    if report_photo(item) and report_checks([item.id]).get(document.id) is None:
        raise InboxError(409, "Kontrollera fotot mot kaninen först: Stämmer eller Rättat.")
    if seen_cert_format is not ... and seen_cert_format != document.cert_format:
        raise InboxError(409, "Intygets format har ändrats sedan sidan laddades. Ladda om sidan och maska igen.")
    if seen_mask_version is not None and seen_mask_version != mask_version(document):
        raise InboxError(409, "Maskningen har ändrats sedan sidan laddades. Ladda om sidan och maska igen.")
    if cert_format is not ... and cert_format not in (None, *CERT_FORMATS):
        raise InboxError(400, f"cert_format är null eller en av {', '.join(CERT_FORMATS)}.")
    fmt = document.cert_format if cert_format is ... else cert_format
    if fmt in DIGITAL_FORMATS:  # whatever is masked; a copy made before stays until …/kopia takes it off
        why = COPY_MADE if document.public_path else DIGITAL_COPY
        raise InboxError(409, f"Formatet är {DIGITAL_FORMATS[fmt]}. {why}")
    rotation, rects = _rotation(rotation), _rects(rects)
    if straighten is None and document.straighten:  # the boxes may have been drawn at another angle
        raise InboxError(400, "Ange straighten: vinkeln som rutorna och ramen ritades i.")
    straighten = document.straighten if straighten is None else _straighten(straighten)
    if rects is None:
        raise InboxError(400, "Ange mask_rects: rektanglarna som täcker säljaren och köparen.")
    frame = None if frame is None else _rects([frame])[0]
    if frame and min(frame["w"], frame["h"]) < MIN_FRAME:
        raise InboxError(400, "Ramen runt kopian måste vara minst en tiondel av fotots bredd och höjd.")
    crops = frame is not None and frame["w"] * frame["h"] < FULL_FRAME
    if not rects and not crops and no_personal_data is not True and not _whole(fmt):
        raise InboxError(
            400,
            "Ett äldre intyg, eller ett utan format, maskas: dra en ram eller en ruta över säljare och köpare, eller "
            "kryssa i att fotot inte visar några. Har formatet ändrats i en annan flik, ladda om sidan.",
        )
    if document.public_path is None and document.id in wrong_papers([item.id]):  # a copy made before may be redone
        raise InboxError(409, PAPER_WAITS)
    if matches_registry is not None and not isinstance(matches_registry, bool):
        raise InboxError(400, "matches_registry är true eller false.")
    if seen_individual_id is not None and seen_individual_id != document.individual_id:  # also no comparison (#803)
        raise InboxError(409, OTHER_RABBIT)
    if matches_registry:
        _require_current_comparison(item, document, seen_correction, seen_individual_id)
        if document.id in wrong_papers([item.id]):
            raise InboxError(409, PAPER_WRONG)
        if other := wrong_certificate.other_paper(document, rabbit, document.saved_certificate or ""):
            raise InboxError(409, other)
    if matches_registry and (document.saved_certificate is None or document.saved_number is None):
        raise InboxError(
            409, "Fotot sparades innan Stamboken sparade intygets nummer, så det kan inte markeras kontrollerat."
        )
    stale = rabbit.certificate != document.saved_certificate or rabbit.number.upper() != document.saved_number
    if matches_registry and (stale or rabbit.digital_certificate):
        # The check is of the certificate the photo was saved as: a number changed since is not the one compared.
        raise InboxError(
            409,
            f"{rabbit.number} har ett annat intyg eller individnummer i Stamboken än fotot sparades med "
            f"({document.saved_certificate}, {document.saved_number}). Kontrollera kaninen igen.",
        )
    document.rotation, document.straighten, document.cert_format = rotation, straighten, fmt
    document.mask_rects, document.copy_frame = rects, frame
    document.verified_at, document.verified_by = (now(), user.id) if matches_registry else (None, None)
    document.done_at = document.done_at or now()
    drop_sale_reading(document)
    replaced = document.public_path
    make_copy(document)
    document.save()
    (wrong_certificate.checked if matches_registry else wrong_certificate.unchecked)(document)
    log_event(
        item,
        user,
        "kopia",
        document=document.id,
        rects=len(rects),
        frame=bool(frame),
        rotation=rotation,
        straighten=straighten,
        format=fmt,
        stammer=bool(matches_registry),
    )
    if report_photo(item):  # no finish button on an item with a ref_type: the masking still closes it
        close_if_done(item, user)
    return replaced


def remove_copy(item, document, user, cert_format=None, seen_cert_format=...):
    """
    DELETE …/kopia: the masked copy comes off the rabbit (a badly masked one, with the original gone, cannot be
    made again; a photo of a digital certificate, whose format then comes along and which is then done, as dismissed).
    The document counts as dismissed. seen_cert_format, the format the caller's view showed as stored: changed since
    (another handler corrected it and made the copy again), nothing is removed. The caller holds the item's lock, and
    removes the returned file after the commit.
    """
    genebank = held_in(document.individual).genebank_id if document.individual_id else item.genebank_id
    if not manages(user, genebank):  # the rabbit's genebank: an item without one is any manager's
        raise InboxError(403, "Bara genbanksansvarig och admin kan ta bort en kopia.")
    if cert_format is not None and cert_format not in DIGITAL_FORMATS:
        raise InboxError(400, f"cert_format är null eller en av {', '.join(DIGITAL_FORMATS)}.")
    if document.public_path is None:
        raise InboxError(409, "Dokumentet har ingen kopia.")
    if seen_cert_format is not ... and seen_cert_format != document.cert_format:
        raise InboxError(409, "Intygets format har ändrats sedan sidan laddades. Ladda om sidan.")
    path, document.public_path = document.public_path, None
    document.verified_at = document.verified_by = None  # the badge goes with the copy
    document.cert_format = cert_format or document.cert_format
    if cert_format:  # a digital certificate's photo has nothing left to do, also on a reopened item
        document.done_at = document.done_at or now()
    document.save()
    wrong_certificate.unchecked(document)
    named = {"format": cert_format} if cert_format else {}  # a digital certificate's, named with the removal
    log_event(item, user, "kopia_borttagen", document=document.id, **named)
    if cert_format:
        close_if_done(item, user)
    return path


def held_in(individual):
    """The rabbit's herd now; its herd of origin when its latest row has none (a migrated legacy row)."""
    return individual.current_herd or individual.origin_herd


def may_publish(user, individual, grant=None):
    """
    May `user` put a copy on `individual`, by linking a photo to it or by making its copy: a manager of its genebank
    or an admin, or a helper of its genebank. Linking through a save is a write the helper makes as the item's
    handler (`grant`), never in GX1/MX1; making the copy is not, so a rabbit she has just sold to GX1/MX1 through
    the item still gets its copy (confirm_mask has checked the handler already).
    """
    herd = held_in(individual)
    if manages(user, herd.genebank_id):
        return True
    return herd.genebank_id in (user.is_helper or []) and (grant is None or grant.allows(user, herd))


def checked_at(individual):
    """
    When the copy shown on the rabbit was found to agree with the registry, while the rabbit still has the paper
    certificate that was checked, and none was found wrong since (#870); None otherwise. The badge everyone who
    sees the rabbit sees.
    """
    copy = paper_certificate(individual)
    # A rabbit with a digital certificate shows that one, even beside an old paper number: not the one checked.
    if copy is None or copy.verified_at is None or not individual.certificate or individual.digital_certificate:
        return None
    same = copy.saved_certificate == individual.certificate and copy.saved_number == individual.number.upper()
    return copy.verified_at if same and not wrong_certificate.is_wrong(individual) else None


NOT_YOUR_RABBIT = "Bara den som har kaninen och uppfödaren kan ladda upp kaninens intyg."
RABBIT_RENUMBERED = "Numret gäller en annan kanin sedan sidan laddades. Ladda om sidan."
NO_PAPER_CERTIFICATE = "Kaninen har inget pappersintyg i Stamboken."
ALREADY_CHECKED = "Kaninens pappersintyg är redan kontrollerat."
PHOTO_WAITING = "Ett foto av kaninens intyg väntar redan på kontroll."


def photo_herd(user, individual):
    """
    The herd through which `user` sends a photo of the rabbit's paper certificate from its page (#532): the one it
    is in now, or its herd of origin. Whoever has the paper, the one who keeps the rabbit or its breeder (Jonas
    2026-12-17); None for anyone else, staff too, who have the queue.
    """
    for herd in (held_in(individual), individual.origin_herd):
        if user.owns_herd_of(herd):
            return herd
    return None


def photo_waiting(individual_id):
    """
    A photo of the rabbit's paper certificate that the queue has not finished: saved on it (no copy yet), or sent from
    its page and not saved (queue_photo), also when it was put in the case that waits for it (#878). Not the wrong one
    that is to be corrected.
    """
    # in one statement with the photos: a move committed between two would hide the photo from both
    put_in = InboxEvent.select(SQL("1")).where(
        InboxEvent.item == InboxDocument.item,
        InboxEvent.kind == "svar",
        InboxEvent.detail.has_key(RABBIT_PAGE),
        Expression(fn.jsonb_extract_path(InboxEvent.detail, "documents"), "@>", fn.to_jsonb(InboxDocument.id)),
    )
    sent = InboxDocument.individual.is_null() & (
        fn.EXISTS(put_in.where(InboxEvent.detail.contains({RABBIT_PAGE: individual_id})))
        | (InboxItem.ref_data.contains({RABBIT_PAGE: individual_id}) & ~fn.EXISTS(put_in))  # as sent_from
    )
    photos = list(
        InboxDocument.select()
        .join(InboxItem)
        .where(
            ((InboxDocument.individual == individual_id) | sent)
            & (InboxDocument.doc_type == "intyg")
            & InboxDocument.done_at.is_null()
            & InboxDocument.original_path.is_null(False)  # erased or purged: it can never be copied
            & InboxItem.state.not_in(CLOSED_STATES)
        )
    )
    wrong = wrong_papers({photo.item_id for photo in photos}) if photos else ()
    return any(not waits_for_paper(photo, wrong) for photo in photos)


def paper_photo_refusal(individual):
    """Why no photo of the rabbit's paper certificate is sent from its page now (#532), or None."""
    if individual.digital_certificate or not (individual.certificate or wrong_certificate.is_wrong(individual)):
        return NO_PAPER_CERTIFICATE
    if checked_at(individual):
        return ALREADY_CHECKED
    return PHOTO_WAITING if photo_waiting(individual.id) else None


def paper_photo_state(user, individual):
    """The rabbit page's Ladda upp intyg for `user`: "ladda_upp", "vantar" (one waits for the queue) or None."""
    if photo_herd(user, individual) is None:
        return None
    why = paper_photo_refusal(individual)
    return "ladda_upp" if why is None else "vantar" if why == PHOTO_WAITING else None


def paper_certificate(individual):
    """The rabbit's paper certificate: the newest copy made from an "intyg" document for it, or None."""
    return (
        InboxDocument.select()
        .where(
            (InboxDocument.individual == individual.id)
            & (InboxDocument.doc_type == "intyg")
            & InboxDocument.public_path.is_null(False)
        )
        .order_by(InboxDocument.done_at.desc(nulls="LAST"), InboxDocument.id.desc())  # a reopened one last
        .first()
    )


def dismissed_documents(item_ids):
    """
    The ids of the documents of these items whose latest word was a dismissal (PATCH "dismissed") or their copy
    taken off (…/kopia); undone by "dismissed" false or a copy made since. Read with done_at and no copy. A report
    photo done without a copy is one of those; an old one was closed at its check, and is not. A dismissal logged
    before its value was (2026-12-09) counts as one.
    """
    events = InboxEvent.select(InboxEvent.kind, InboxEvent.detail).where(
        InboxEvent.item.in_(list(item_ids)), InboxEvent.kind.in_(("dokument", "kopia_borttagen", "kopia"))
    )
    dismissed = set()
    for e in events.order_by(InboxEvent.id):
        detail = e.detail or {}
        said = detail.get("dismissed", True) if "dismissed" in detail.get("fields", []) else None
        if e.kind == "kopia_borttagen" or said is True:
            dismissed.add(detail.get("document"))
        elif e.kind == "kopia" or said is False:
            dismissed.discard(detail.get("document"))
    return dismissed


def _document_status(document, report=False, dismissed=False):
    if document.done_at:  # a report photo is done once masked (confirm_mask) or dismissed; an old one at its check
        kept = report and not dismissed
        return "klar" if document.public_path or document.herd_tracking_id or kept else "avfardad"
    if document.individual_id:
        return "sparad"
    return "vantar_foralder" if document.waiting_for else "ny"


def _read_only(proposal):
    """Only what the photo shows: each field's source and what was read, no checks."""
    if not isinstance(proposal, dict):
        return proposal
    fields = proposal.get("fields") if isinstance(proposal.get("fields"), dict) else {}
    seen = {key: {k: f[k] for k in ("source", "read") if k in f} for key, f in fields.items() if isinstance(f, dict)}
    return {"fields": seen, "checks": []}


def _reader(user):
    """The user as a proposal built for them asks: what they may read."""
    return SimpleNamespace(
        accessible_genebanks=set(user.accessible_genebanks), is_admin=user.is_admin, is_manager=user.is_manager
    )


def _sees(user, rabbit):
    return held_in(rabbit).genebank_id in user.accessible_genebanks


def _reads_every_genebank(reader):
    return reader.accessible_genebanks >= {genebank.id for genebank in Genebank.select(Genebank.id)}


def _closed(document):
    """Saved or closed: what was stored is history, and a build made now would tell of another register."""
    return bool(document.individual_id or document.done_at or document.item.state in CLOSED_STATES)


def _scoped(document, build):
    """`build()`, a proposal made through the reader's access, or None when it cannot be made."""
    try:
        with DB_PROXY.atomic():  # a failed query must not abort the caller's transaction
            return build()
    except Exception:  # pylint: disable=broad-exception-caught
        logger.exception("A reader's proposal of document %s could not be built", document.id)
        return None


def _image_for(document, reader):
    """The image reading's proposal built from the reading through `reader`'s access, else what the photo shows."""
    stored = document.proposal
    if not isinstance(stored, dict):
        return stored
    item, raw = document.item, document.interpretation
    registered = document.individual if report_photo(item) else None
    built = None
    if document.interpretation_status == "klar" and raw is not None:
        # a report photo is set beside its own rabbit, whose it stays; a closed certificate's reading is history
        over = document.done_at or item.state in CLOSED_STATES  # its rabbit is linked from the start: not _closed
        # an undone registration's (#803) is set beside no rabbit: the stored reading, cut to the photo, stands
        if registered is not None and not registered.voided and not over and _sees(reader, registered):
            built = _scoped(
                document,
                lambda: build_proposal(raw, item.genebank_id, item.herd_id, registered, viewer=reader),
            )
        elif registered is None and not _closed(document):
            built = _scoped(document, lambda: build_proposal(raw, item.genebank_id, item.herd_id, viewer=reader))
    proposal = built if built is not None else _read_only(stored)
    if "sale" in stored:  # the seller and buyer as read, set beside what this reader is handed
        proposal["sale"] = (
            sale_part(raw, item.genebank_id, proposal["fields"]) if stored["sale"] and raw else stored["sale"]
        )
    return proposal


def _transcription_for(document, reader, image):
    """(the sender's words, the proposal from them) as `reader` may read them."""
    written = document.transcription
    if not written:
        return written, None
    genebank = document.item.genebank_id
    if SAID in written:  # Stamboken's answers to the sender: only those this reader would get too, never new ones
        reading = {key: value for key, value in written.items() if key != SAID}
        mine = _scoped(document, lambda: with_answers(reading, genebank, lambda rabbit: _sees(reader, rabbit)))
        said = {box: answer for box, answer in written[SAID].items() if (mine or {}).get(SAID, {}).get(box) == answer}
        written = {**reading, SAID: said} if said else reading
    stored = document.transcription_proposal
    if _closed(document):
        return written, _read_only(stored)
    photo = image if document.interpretation_status == "klar" else None
    built = _scoped(
        document, lambda: transcription.propose(document.transcription, document.item, photo, viewer=reader)
    )
    return written, built if built is not None else _read_only(stored)


def _documents_shown(document, user):
    """
    What of a document's proposals and the sender's words goes out to `user`: the one place where the register's
    part is cut to what they may read. What is stored was built from the whole register, so only a reader of every
    genebank gets it; another worker of the item gets it built again through their access. Someone in the queue who
    does not work the item sees what the photo shows.
    """
    written = document.transcription
    if user is None:
        return document.proposal, written, transcription_now(document)
    if not can_handle(user, document.item.genebank_id):
        written = {key: value for key, value in written.items() if key != SAID} if written else written
        return _read_only(document.proposal), written, None
    reader = _reader(user)
    if _reads_every_genebank(reader):
        return document.proposal, written, transcription_now(document)
    image = _image_for(document, reader)
    return (image, *_transcription_for(document, reader, image))


def turned_since_reading(documents):
    """
    The ids of the documents turned or straightened after their reading, where "Tolka igen" would read them anew
    (#726). A reading from before #726 says nothing of its angle: then any turn logged after it counts, also one
    turned back.
    """
    if not interpreter.enabled():
        return set()
    read = [d for d in documents if d.interpretation_status == "klar" and d.interpretation is not None]
    turned = {
        d.id
        for d in read
        if d.interpretation.get(interpreter.READ_TURN, [d.rotation, d.straighten]) != [d.rotation, d.straighten]
    }
    old = {d.id: d for d in read if interpreter.READ_TURN not in d.interpretation}
    if old:
        events = InboxEvent.select(InboxEvent.at, InboxEvent.detail).where(
            InboxEvent.item.in_({d.item_id for d in old.values()}) & (InboxEvent.kind == "dokument")
        )
        for event in events:
            document = old.get((event.detail or {}).get("document"))
            if document and event.at > document.interpreted_at:
                if {"rotation", "straighten"} & set(event.detail.get("fields", ())):
                    turned.add(document.id)
    return turned


def _image_proposal(document):
    """The image reading's proposal, only while its reading stands (#801): for the tip beside the sender's number."""
    return document.proposal if document.interpretation_status == "klar" else None


def transcription_now(document):
    """
    The sender's transcription against the register as it is now (#790): its reasons are shown as facts, and a parent
    may have been registered since. A saved or closed document keeps what was stored: its rabbit is there by now.
    """
    item = document.item
    if not document.transcription or document.individual_id or document.done_at or item.state in CLOSED_STATES:
        return document.transcription_proposal
    try:
        with DB_PROXY.atomic():
            return transcription.propose(document.transcription, item, _image_proposal(document))
    except Exception:  # pylint: disable=broad-except
        logger.exception("transcription proposal of document %s not worked out", document.id)
        return document.transcription_proposal


def _shown_copy(document, rabbit):
    """
    The document whose copy the rabbit's page shows instead of this one's (#859), or None. replaced_on_confirm:
    this one has no done_at (reopened), so confirming it makes its copy the shown one.
    """
    if document.doc_type != "intyg" or not document.public_path or rabbit.voided:
        return None
    shown = paper_certificate(rabbit)
    if shown.id == document.id:
        return None
    return {"item_id": shown.item_id, "document_id": shown.id, "replaced_on_confirm": document.done_at is None}


def mail_reaches(herd_id):
    """Whether the herd has a holder with an address in the member register, as …/fraga-besattning asks for."""
    holder = herd_holder(herd_id)
    return holder is not None and _normalize(holder.email) is not None


def holder_told(document, rabbit, since=0):
    """
    #879: the latest letter about the certificate to the herd that has the sold rabbit now, sent after the event
    `since`, or None. One whose mail came back or was stopped told nobody anything.
    """
    herd = rabbit.current_herd
    if herd is None:  # a migrated row without one
        return None
    about = {"new_paper_for": document.id, "herd": herd.herd}
    letters = (
        InboxEvent.select()
        .where(
            InboxEvent.item == document.item_id,
            InboxEvent.kind == "fraga",
            InboxEvent.id > since,
            InboxEvent.detail.contains(about),
            InboxEvent.detail.has_key("paper_letter"),
        )
        .order_by(InboxEvent.id.desc())
    )
    sent = questions_sent(document.item) if letters else {}
    return next((e for e in letters if e.id not in sent or sent[e.id]["reached"]), None)


def _told_json(document, rabbit):
    """holder_told for a certificate that may be right after all: the one who was told to wait is to hear it."""
    letter = holder_told(document, rabbit)
    if letter is None:
        return {}
    told = {"herd": letter.detail["herd"], "letter": letter.detail["paper_letter"], "at": _iso(letter.at)}
    return {"holder_told": {**told, "mail": mail_reaches(rabbit.current_herd.id)}}


SEEN_PAPER = "Brevet är inte skickat. Uppgifterna om intyget har ändrats. Ladda om sidan och läs brevet igen."


def require_letter_current(document, letter, seen, user):
    """
    #879: what a letter says of the certificate is still so: it is wrong by the same save (`seen`: {"event", "rows"},
    the registry's value on each row), or for "klart" nothing on it is wrong.
    """
    said = wrong_decisions([document.item_id]).get(document.id)
    waits = _still_wrong(document, said, user) if said and waits_for_paper(document, {document.id}) else None
    if letter == "klart":
        current = said is None or (waits is not None and waits["settled"])
    else:
        rows = waits and {key: row.get("registry") for key, row in waits["rows"].items()}
        current = bool(rows) and waits["got"] is None and seen == {"event": waits["event"], "rows": rows}
    if not current:
        raise InboxError(409, SEEN_PAPER)


def _has_original(rabbit, user):
    """
    #879: the herd that has a sold rabbit, and so its certificate, and whether it can have a mail; None while the
    breeder has it. Sold outside the association nobody there can: `outside`, with the herd that sold it last.
    """
    herd = rabbit.current_herd
    if herd is None or herd.id == rabbit.origin_herd_id:
        return None
    outside = herd.herd in OUTSIDE_GENEBANK_HERDS
    if outside:
        rows = HerdTracking.select(HerdTracking, Herd).join(Herd).where(HerdTracking.individual == rabbit.id)
        last = rows.where(ht_not_voided(), Herd.herd.not_in(OUTSIDE_GENEBANK_HERDS)).order_by(*ht_order_desc()).first()
        herd = last.herd if last else rabbit.origin_herd
    if not can_handle(user, herd.genebank_id):
        return {"herd": None, "outside": outside, "mail": False}
    return {"herd": herd.herd, "outside": outside, "mail": not outside and mail_reaches(herd.id)}


def _still_wrong(document, said, user):
    """
    #870: the rows a waiting certificate was saved as wrong on (`said`, from wrong_decisions) that still differ, as the
    table compares them now, and the certificate the rabbit has got some other way since (`got`: its breeder may issue
    a digital one meanwhile). `settled`: each of them agrees now. `holder`: the breeder's herd, which knows what is
    right, and `holder_mail`, whether it can have a mail (#850). `sold`: who has the original instead (_has_original).
    Someone who does not work the case, or may not read the rabbit, is told only that it waits.
    """
    # pylint: disable-next=import-outside-toplevel  # it imports us
    from utils.inbox_reconcile import DIFFERS, MATCH, reconcile

    waits = {"event": said["event"], "rows": {}, "says": {}, "on_paper": {}, "settled": False, "got": None}
    rabbit, wrong = document.individual, said["paper_wrong"]
    if not (can_handle(user, document.item.genebank_id) and _sees(user, rabbit)):
        return {**waits, "holder": None}
    litter = rabbit.breeding
    body = {"mode": "pappersintyg", "individual": rabbit.number, "paper_number": rabbit.number}
    if litter is not None:
        body |= {key: parent.number for key in ("mother", "father") if (parent := getattr(litter, key)) is not None}
        body["birth_date"] = str(litter.birth_date or "")
    typed = said.get("on_paper") or {}
    # what agreed or was misread too: the advice on a grandparent (#869) needs the other one
    grandparents = {key: typed[key] for key in ("farfar", "farmor", "morfar", "mormor") if key in typed}
    misread = ",".join(key for key in said.get("registry_kept", ()) if key not in wrong)
    answer = reconcile(document.item, document, {**body, **grandparents, **wrong, "misread": misread}, user)
    status = {key: answer["rows"].get(key, {}).get("status") for key in wrong}
    rows = {key: answer["rows"][key] for key in wrong if status[key] == DIFFERS}
    # #880: the mother and father are the litter's here; of a box nobody read on the paper nothing is said
    unread = [box for key, box in (("mother", "mor"), ("father", "far")) if key not in typed]
    for row in rows.values():
        if row.get("advice", {}).get("same_as") in unread:
            del row["advice"]
    settled = all(s == MATCH for s in status.values())
    on_paper = {**{k: v for k, v in typed.items() if k != "digital_certificate"}, **wrong}
    if printed := other_number(document, rabbit):  # the corrected one must have Stamboken's (_same_number)
        rows["paper_number"] = {"status": DIFFERS, "registry": rabbit.number}
        wrong, settled = {**wrong, "paper_number": printed}, False
        on_paper["paper_number"] = printed
    return {
        **waits,
        "rows": rows,
        "says": {key: wrong[key] for key in rows},
        "on_paper": on_paper,
        "settled": settled,
        "holder": answer.get("holder"),
        "holder_mail": mail_reaches(rabbit.origin_herd_id),
        "sold": _has_original(rabbit, user),
        "got": _certificate_since(rabbit, said),
    }


def documents_json(documents, report=False, user=None):
    """The documents as the API answers them; with `user`, the proposal as that user may see it (_documents_shown)."""
    rabbits = {}
    individual_ids = {d.individual_id for d in documents if d.individual_id}
    second_ids = {d.second_individual_id for d in documents if d.second_individual_id}
    if individual_ids | second_ids:
        rabbits = {r.id: r for r in Individual.select().where(Individual.id.in_(individual_ids | second_ids))}
    # The genebank the copy is decided in (confirm_mask, remove_copy): the rabbit's now, not the item's.
    genebanks = {i: held_in(r).genebank_id for i, r in rabbits.items() if i in individual_ids}
    # The first sale of a proof, so that "En kanin till" takes its herd and date (#507).
    first_sales = {}
    sale_ids = {d.herd_tracking_id for d in documents if d.herd_tracking_id}
    if sale_ids:
        from utils.inbox_purge import _current_sale  # pylint: disable=import-outside-toplevel,protected-access

        for row in HerdTracking.select().where(HerdTracking.id.in_(sale_ids)):
            if current := _current_sale(row):  # the row a correction made of it; none once undone
                first_sales[row.id] = {"herd": current.herd.herd, "date": str(current.herd_tracking_date)[:10]}
    same = {}  # the same image (sha256) anywhere in the queue: a duplicate warning
    shas = {d.sha256 for d in documents}
    if shas:
        query = InboxDocument.select(InboxDocument.id, InboxDocument.item, InboxDocument.sha256)
        for other in query.where(InboxDocument.sha256.in_(shas)).order_by(InboxDocument.id):
            same.setdefault(other.sha256, []).append({"item_id": other.item_id, "document_id": other.id})
    item_ids = {d.item_id for d in documents}
    corrections = _paper_corrections(item_ids) if individual_ids else {}
    checked = report_checks(item_ids) if report and documents else {}
    dismissed = dismissed_documents(item_ids) if report and documents else set()
    turned = turned_since_reading(documents)
    wrong = wrong_decisions(item_ids) if documents else {}
    left = [d for d in documents if d.id in wrong and d.individual_id and d.done_at and not d.public_path]
    by_hand = {d.id for d in left} & (dismissed_documents({d.item_id for d in left}) if left else set())
    replaced = {d.id for d in left} - by_hand
    shown = {d.id: _documents_shown(d, user) for d in documents}
    return [
        {
            "id": d.id,
            # a wrong certificate dismissed says so when the rabbit is sold too: it may wait again (#870)
            "status": "avfardad" if d.id in by_hand else _document_status(d, report, d.id in dismissed),
            "mime": d.mime,
            "quality": d.quality,
            "warnings": warnings(d.quality),
            "duplicates": [o for o in same.get(d.sha256, []) if o["document_id"] != d.id],
            "doc_type": d.doc_type,
            "cert_format": d.cert_format,
            "rotation": d.rotation,
            "straighten": d.straighten,
            "mask_rects": d.mask_rects,
            "copy_frame": d.copy_frame,
            "field_frames": frames(d),
            "mask_version": mask_version(d),
            "frame_suggestion": (
                # never masked: a copy made with no boxes and nothing to hide is redone as it was made
                HANDWRITTEN_FRAME
                if d.cert_format == "handskrivet" and not d.copy_frame and d.mask_rects is None
                else None
            ),
            "waiting_for": d.waiting_for,
            "interpretation_status": d.interpretation_status,
            "turned_since_reading": d.id in turned,
            "proposal": shown[d.id][0],
            "transcription": shown[d.id][1],
            "transcription_proposal": shown[d.id][2],
            # none for an undone registration's (#803): its number is internal and its page answers 404
            "individual": (
                rabbits[d.individual_id].number
                if d.individual_id in rabbits and not rabbits[d.individual_id].voided
                else None
            ),
            "individual_genebank_id": genebanks.get(d.individual_id),
            "herd_tracking_id": d.herd_tracking_id,
            "first_sale": first_sales.get(d.herd_tracking_id),
            "second_individual": (
                rabbits[d.second_individual_id].number
                if d.second_individual_id in rabbits and not rabbits[d.second_individual_id].voided
                else None
            ),
            "second_herd_tracking_id": d.second_herd_tracking_id,
            "has_original": d.original_path is not None,
            "has_copy": d.public_path is not None,
            "shown_copy": _shown_copy(d, rabbits[d.individual_id]) if d.individual_id in rabbits else None,
            "verified_at": _iso(d.verified_at),
            "paper_wrong": d.id in wrong,
            # #870: done because the corrected certificate was saved, not dismissed by anyone
            **({"replaced": True} if d.id in replaced else {}),
            **({"paper_waits": _still_wrong(d, wrong[d.id], user)} if user and waits_for_paper(d, wrong) else {}),
            **(_told_json(d, rabbits[d.individual_id]) if user and d.individual_id in rabbits else {}),
            **(
                {"seen_correction": corrections[(d.item_id, d.individual_id)]}
                if (d.item_id, d.individual_id) in corrections
                else {}
            ),
            "done_at": _iso(d.done_at),
            **({"checked": checked.get(d.id)} if report else {}),
        }
        for d in documents
    ]


_MENTION = re.compile(rf"\b{NUMBER_PATTERN.pattern}\b")
_LETTERED = re.compile(r"\s*([A-Za-z])\s*\d")  # the letter before a number read on a certificate


def _rabbit_numbers(item, events, user):
    """Numbers mentioned in incoming mail that this reader can open, as in get_individual."""
    about = ((item.ref_data or {}).get(RABBIT_QUESTION) or {}).get("individual_id")
    message = item.message
    if about is not None and message:  # its rabbit by id: the number in front may be another rabbit's by now
        message = message.partition(": ")[2]
    texts = [message] if item.kind in ("mail", "meddelande") else []
    for event in events:
        detail = event.detail or {}
        if event.kind in ("inkommen", "svar"):
            texts.append(detail.get("subject"))
        if event.kind == "svar":
            texts.append(detail.get("text"))
    mentions = _MENTION.finditer(" ".join(text for text in texts if text))
    numbers = {match[0].upper() for match in mentions if parse_number(match[0])}
    if about is not None:  # the number it had then means the rabbit asked about, wherever it is repeated
        numbers -= {match[0].upper() for match in _MENTION.finditer((item.message or "").partition(": ")[0])}
    if not numbers and about is None:
        return []
    accessible = user.accessible_genebanks
    rabbits = Individual.select().where(Individual.number.in_(numbers) | (Individual.id == about), not_voided())
    return sorted(r.number for r in rabbits if held_in(r).genebank_id in accessible)


def report_photo(item):
    """A certificate photo from the yearly report (4b, G5): its rabbit is registered, and the reading checks it."""
    return item.kind == "kontroll" and item.ref_type == "individual"


def bound_report_photo(item, document):
    """A report photo whose document is linked to the rabbit it registered (not one still waiting for its rabbit)."""
    return report_photo(item) and item.ref_id is not None and document.individual_id == item.ref_id


CHECK_OUTCOMES = ("stammer", "rattat")  # "Stämmer", or "Rättat": the handler corrected the rabbit to the photo
# #429: a correction of what the paper shows, or the registration undone, makes the photo unchecked again
CHECK_UNDONE_BY = ("kanin_rattad", "registrering_angrad")


def report_checks(item_ids):
    """
    A report photo's check by document id: the outcome of its latest "kontrollerad", unless one of CHECK_UNDONE_BY
    came on its item after it. The masking needs one (confirm_mask), and documents_json shows it as `checked`.
    """
    checks = {}  # document id: (item id, outcome)
    kinds = ("kontrollerad",) + CHECK_UNDONE_BY
    events = InboxEvent.select().where(InboxEvent.item.in_(item_ids), InboxEvent.kind.in_(kinds))
    for event in events.order_by(InboxEvent.id):
        if event.kind == "kontrollerad":
            checks[event.detail["document"]] = (event.item_id, event.detail["outcome"])
        else:
            checks = {doc: check for doc, check in checks.items() if check[0] != event.item_id}
    return {doc: outcome for doc, (_, outcome) in checks.items()}


def check_report_photo(item, document, user, outcome, seen_correction=None, seen_individual_id=None):
    """
    A report photo compared with its rabbit by the item's handler (4b): the outcome goes in the item's history and
    the document waits for its masking (confirm_mask), which makes the copy and closes it, or for its dismissal (a
    digital certificate's photo). A second check before that is allowed; the latest outcome counts (documents_json).
    """
    if not report_photo(item):
        raise InboxError(409, "Bara ett foto som en kanin registrerades från kontrolleras så.")
    require_handler(item, user)
    if item.state != "tagen":
        raise InboxError(409, "Posten väntar. Gör den till tagen igen för att spara.")
    if outcome not in CHECK_OUTCOMES:
        raise InboxError(400, 'outcome är "stammer" eller "rattat".')
    if item.ref_id is None or document.individual_id != item.ref_id:  # a photo checks only the rabbit it registered
        raise InboxError(409, "Fotot är inte kopplat till någon registrerad kanin. Det kan inte kontrolleras.")
    if document.done_at is not None:
        raise InboxError(409, "Dokumentet är redan klart.")
    if document.individual.voided:
        raise InboxError(409, "Registreringen är ångrad. Fotot kan inte kontrolleras mot kaninen.")
    _require_current_comparison(item, document, seen_correction, seen_individual_id)
    if outcome == "rattat" and from_rabbit_page(item)[1]:
        # #532: saved as the registry stood when the photo came; corrected to the photo, the registry is the paper now
        rabbit = document.individual
        corrected = (rabbit.certificate, rabbit.number.upper())
        if corrected != (document.saved_certificate, document.saved_number):
            # An earlier check's badge was of the old numbers: it comes again only with this photo's masking
            document.saved_certificate, document.saved_number = corrected
            document.verified_at = document.verified_by = None
            document.save(
                only=[
                    InboxDocument.saved_certificate,
                    InboxDocument.saved_number,
                    InboxDocument.verified_at,
                    InboxDocument.verified_by,
                ]
            )
    log_event(item, user, "kontrollerad", document=document.id, outcome=outcome)


def from_rabbit_page(item):
    """A photo sent from the page of a rabbit already in Stamboken (#532), not one a rabbit was registered from."""
    first = (
        InboxEvent.select(InboxEvent.detail)
        .where((InboxEvent.item == item.id) & (InboxEvent.kind == "sparad"))
        .order_by(InboxEvent.id)
        .first()
    )
    return first, first is not None and first.detail.get("action") == "pappersintyg"


def registered_rabbit(item, user=None):
    """
    A report photo's rabbit as the member registered it, keyed as the certificate form's fields, for the queue to
    set beside the reading; None for any other item, or before the rabbit is saved.
    """
    rabbit = Individual.get_or_none(Individual.id == item.ref_id) if report_photo(item) and item.ref_id else None
    if rabbit is None or rabbit.voided or (user is not None and not _sees(user, rabbit)):
        return None
    litter = rabbit.breeding
    if litter and user is not None and litter.breeding_herd_id.genebank_id not in user.accessible_genebanks:
        litter = None
    mother, father = (litter.mother, litter.father) if litter else (None, None)
    if user is not None:  # each parent on its own
        mother = mother if mother and _sees(user, mother) else None
        father = father if father and _sees(user, father) else None
    first, existing = from_rabbit_page(item)
    return {
        "existing": existing,  # sent from the page of a rabbit already in Stamboken (#532)
        "attested": first is not None and first.detail.get("attested") is True,  # the member's tick
        "paper_number": rabbit.number,
        "paper_certificate": rabbit.certificate,
        "name": rabbit.name,
        "sex": rabbit.sex,
        "birth_date": _iso(litter.birth_date) if litter else None,
        "color": rabbit.color.name if rabbit.color_id else None,
        "color_note": rabbit.color_note,
        "eye_color": rabbit.eye_color,
        "claw_color": rabbit.claw_color,
        "belly_color": rabbit.belly_color,
        "mother": mother.number if mother else None,
        "father": father.number if father else None,
        "litter_size": litter.litter_size if litter else None,
        # A preliminary count alive is a copy of the count born: nothing to set the photo against (as in _beside).
        "litter_size6w": litter.litter_size6w if litter and not litter.litter_size6w_preliminary else None,
    }


def _report_year(item):
    """
    The round year of a sale proposal's item, whose status view decides it (5.9), or of the proposal a purchase
    notice matches (4a Task 5); None for any other item.
    """
    if item.ref_type == "kopanmalan":
        from utils.purchase_notice import proposal_for  # pylint: disable=import-outside-toplevel  # it imports us

        proposal = proposal_for(item)
        return proposal.report.round.report_year if proposal is not None else None
    if item.ref_type != "sale_proposal":
        return None
    return (
        YearlyReportRound.select(YearlyReportRound.report_year)
        .join(YearlyHerdReport)
        .join(SaleProposal)
        .where(SaleProposal.id == item.ref_id)
        .scalar()
    )


def _document_registration(item, document, user):
    """What the assigned handler can correct on this document, including a closed item they can reopen."""
    if (
        item.ref_type is not None
        or item.assigned_to_id != user.id
        or item.state not in ("tagen", *CLOSED_STATES)
        or document.doc_type != "intyg"
        or not document.individual_id
    ):
        return {}
    # it imports this module
    from utils.registration_undo import _form_values, _paper_to_correct, _window_open, undo_block

    rabbit = document.individual
    if rabbit.origin_herd.genebank_id not in user.accessible_genebanks:
        return {}
    posts = posts_of(rabbit.id)
    if not registered_from_document(item, document, user, posts) or undo_block(rabbit, posts):
        return {}
    if not _window_open(posts) and not manages(user, rabbit.origin_herd.genebank_id):
        return {}
    return {
        "registration": {
            "individual_id": rabbit.id,
            "values": _form_values(rabbit, posts[-1]),
            "can_correct": not _paper_to_correct(rabbit),  # the photo dismissed or not (#870)
        }
    }


def item_detail(item, user):
    """
    GET …/<id>: the list form plus the message, the documents, the history, a sale proposal's year, a kontroll
    item's or a sent upload's structured fields (ref_data), a report photo's rabbit, and rabbits the reader can open.
    """
    documents = list(item.documents.order_by(InboxDocument.id))
    events = list(item.events.order_by(InboxEvent.at, InboxEvent.id))
    asked = [(e.detail or {}).get("ask") for e in events if e.kind == NOTE_EVENT]
    names = person_names([e.user_id for e in events] + asked)
    answered_by = reply_names(events)
    handles = can_handle(user, item.genebank_id)
    if not handles:  # notes and reasons are for those who work the item's genebank
        events = [e for e in events if e.kind != NOTE_EVENT]
        for e in events:
            if e.detail and "varfor" in e.detail:
                e.detail = {k: v for k, v in e.detail.items() if k != "varfor"}
    arrived = next((e.detail or {} for e in events if e.kind == "inkommen"), {})
    mail = (e.detail for e in events if e.detail and e.kind in ("inkommen", "svar"))
    sent = questions_sent(item)
    sale_ended = {}  # a document whose request was answered: how it ended (shown for _document_status's "avfardad")
    for e in events:
        detail = e.detail or {}
        if e.kind == SALE_REQUEST_ENDED and detail.get("document"):
            sale_ended[detail["document"]] = detail.get("state")
        elif e.kind == "dokument" and "dismissed" in detail.get("fields", []):
            if sale_ended.get(detail.get("document")) != "godkand":  # an approved one is never reopened
                sale_ended.pop(detail.get("document"), None)  # reopened or dismissed by hand since
    return {
        **items_json([item])[0],
        **state_context([item])[item.id],
        "subject": arrived.get("subject"),
        "has_skipped": any(d.get("not_saved") or d.get("not_saved_reasons") for d in mail),
        "report_year": _report_year(item),
        "ref_data": item.ref_data,
        "message": item.message,
        "mentioned_individuals": _rabbit_numbers(item, events, user),
        "sender_address": item.sender_address,
        "reply_to": reply_to(item),
        "sales_waiting": sales_waiting(item),  # Stäng ärendet waits for the seller's answer (#599)
        "herd_choices": herd_choices(item),
        "genebank": item.genebank_id and _breed(item.genebank_id),
        "move_to": move_targets(item, user),
        "can_ask_managers": handles and bool(other_managers(item, user)),
        "note_choices": note_choices(item) if handles else None,
        "ask_choices": ask_choices(item, user),
        "opened": just_opened([item], user).get(item.id),
        "asks": [
            {"to": _person(asked_id, names), "event": note.id}
            for asked_id, note in (open_asks([item]).get(item.id, {}) if handles else {}).items()
        ],
        "documents": [
            # The suggestion may come from the register, which only those who work the genebank see (_documents_shown).
            {
                **shown,
                "individual_id": document.individual_id,
                "registration_undone": _registration_undone(events, document, names),
                "new_paper_asked": new_paper_asked(events, document),
                **(_document_registration(item, document, user) if handles else {}),
                "breeder_herd": _suggested(item, document, user) if handles else None,
                "sale_ended": sale_ended.get(document.id),
            }
            for shown, document in zip(documents_json(documents, report_photo(item), user), documents, strict=True)
        ],
        "mails": item_mails(item),
        "events": [
            {
                "id": e.id,
                "at": _iso(e.at),
                "kind": e.kind,
                "user": _person(e.user_id, names),
                # what is held back is only for those who see the rabbit: paper_waits (#870)
                "detail": e.detail and {key: value for key, value in e.detail.items() if key != "on_paper"},
                **({"mail": sent.get(e.id)} if e.kind == "fraga" else {}),
                **({"from": answered_by.get(e.id)} if e.kind == "svar" else {}),
                **({"to": names.get(e.detail["ask"])} if e.kind == NOTE_EVENT and "ask" in (e.detail or {}) else {}),
            }
            for e in events
        ],
        "registered": registered_rabbit(item, user),
        "maybe_replies": maybe_replies(item),
        "answer_to": _answer_to(item, user),
        "other_cases": other_cases(item),
        "sex_change": _sex_case(item, user) if item.ref_type == SEX_CHANGE else None,
    }


def item_mails(item):
    """
    What Stamboken mailed about the item (#450): to its sender, and its sale requests' answers to the buyer herd's main
    member; the kind, when, how far it got and the request's state, never to whom. A question's mail shows on its event
    (questions_sent), and a request's mails to the seller are the seller's.
    """
    mine = SaleRequest.inbox_item_id == item.id
    if item.ref_type == SALE_REQUEST_ITEM:  # an escalation: its request's
        mine |= SaleRequest.id == item.ref_id
    states = dict(SaleRequest.select(SaleRequest.id, SaleRequest.state).where(mine).tuples())
    about = ((MailMessage.ref_type == "inbox_item") & (MailMessage.ref_id == item.id)) & (
        MailMessage.kind != "inlasning.fraga"
    )
    if states:
        about |= (
            (MailMessage.ref_type == "sale_request")
            & MailMessage.ref_id.in_(list(states))
            & MailMessage.kind.not_in(SALE_SELLER_MAILS)
        )
    return [
        {
            "kind": row.kind,
            "at": _iso(row.sent_at or row.created_at),
            "status": row.status,
            "to": "breeder" if row.kind == KITS_MAIL else "sender" if row.ref_type == "inbox_item" else "buyer",
            "sale": states.get((row.params or {}).get("request_id")),
            "event": (row.params or {}).get("event_id"),  # the event whose note it carries, for an incomplete item
        }
        for row in MailMessage.select().where(about).order_by(MailMessage.id)
        if (row.kind, row.status) != (KITS_MAIL, "cancelled")  # told in inlasning.klar instead, or nothing to tell
    ]


def _suggested(item, document, user):
    """The breeder's herd code for the form, only when `user` may ask it (…/fraga-besattning refuses another)."""
    herd = breeder_herd(item, document)
    return herd.herd if herd is not None and can_handle(user, herd.genebank_id) else None


def reply_names(events):
    """
    {svar event id: who answered, as a name}, for the answers whose sender the reader matched to a person. Not for a
    moved one (#412) from an address several persons have: which of them wrote is a guess.
    """
    answers = [(e.id, e.detail or {}) for e in events if e.kind == "svar"]
    users = person_names([d.get("sender_user") for _, d in answers])
    member_ids = [d.get("sender_member") for _, d in answers if d.get("sender_member")]
    members = Member.select(Member.id, Member.first_name, Member.last_name).where(Member.id.in_(member_ids))
    member_names = {m.id: f"{m.first_name} {m.last_name}".strip() for m in members} if member_ids else {}
    return {
        event_id: None
        if d.get("shared_address")
        else users.get(d.get("sender_user")) or member_names.get(d.get("sender_member"))
        for event_id, d in answers
    }


def questions_sent(item):
    """
    The mail of each question on the item (inlasning.fraga), by its `fraga` event: whom it went to, as names (none
    for a mailed item's address, which the history never shows) and the herd, and the mail queue's status. A question
    to the genebank's managers is one mail each: their names, the status that most needs seeing, and that of the
    copies that may arrive (`reached`), None when no one can have it.
    """
    rows = list(
        MailMessage.select()
        .where(
            (MailMessage.kind == "inlasning.fraga")
            & (MailMessage.ref_type == "inbox_item")
            & (MailMessage.ref_id == item.id)
        )
        .order_by(MailMessage.id)
    )
    users = person_names([r.recipient_id for r in rows if r.recipient_kind == "user"])
    member_ids = [r.recipient_id for r in rows if r.recipient_kind == "member"]
    members = Member.select(Member.id, Member.first_name, Member.last_name).where(Member.id.in_(member_ids))
    names = {"user": users, "member": {m.id: f"{m.first_name} {m.last_name}".strip() for m in members}}
    herds = Herd.select(Herd.id, Herd.herd).where(Herd.id.in_([r.herd_id for r in rows if r.herd_id]))
    numbers = {h.id: h.herd for h in herds}
    sent = {}
    for r in rows:
        mail = sent.setdefault(r.params.get("event_id"), {"names": [], "herd": numbers.get(r.herd_id), "statuses": []})
        mail["names"].append((names.get(r.recipient_kind, {}).get(r.recipient_id), r.status))
        mail["statuses"].append(r.status)
    return {
        event_id: {
            # Those it went to: a copy stopped on its way (closed, no longer a manager or holder) names nobody.
            "name": ", ".join(filter(None, [n for n, status in mail["names"] if status != "cancelled"])) or None,
            "herd": mail["herd"],
            "status": min(mail["statuses"], key=lambda s: _MAIL_CONCERN.index(s) if s in _MAIL_CONCERN else 0),
            "reached": min(
                (s for s in mail["statuses"] if s in _MAY_ARRIVE), key=_MAY_ARRIVE[::-1].index, default=None
            ),
        }
        for event_id, mail in sent.items()
    }


# The mail queue's statuses, the one most in need of seeing first (questions_sent).
_MAIL_CONCERN = ("bounced", "failed", "blocked", "queued", "sending", "logged", "sent", "cancelled")
_MAY_ARRIVE = ("queued", "sending", "logged", "sent")


def open_item(item, user):
    """
    Who opened which item is logged (it may show a buyer's details), at most once an hour per user and item so
    that reloading does not fill the history, but always when it had news for them: the list then knows it is read
    (#743), and again when nobody has the item and it has come to its state since: the others then see it
    (just_opened). Its notices are read.
    """
    since = now() - OPENED_EVERY
    if item.assigned_to_id is None:
        since = max(since, item.state_changed_at)
    seen = item.events.where((InboxEvent.kind == "oppnad") & (InboxEvent.user == user.id) & (InboxEvent.at > since))
    if not seen.exists() or news([item], user):
        log_event(item, user, "oppnad")
    Notice.update(read_at=now()).where(
        (Notice.user == user.id) & (Notice.item == item.id) & Notice.read_at.is_null(True)
    ).execute()


def uploads_seen(user):
    """The user has seen "Mina inskick": her "klar" notices are read. Returns how many changed."""
    return (
        Notice.update(read_at=now())
        .where((Notice.user == user.id) & (Notice.kind == "klar") & Notice.read_at.is_null(True))
        .execute()
    )


def my_uploads(user):
    """ "Mina inskick": the user's own items in plain words, and the rabbits registered from the user's own
    documents in them (not from someone else's answer, _others_documents)."""
    items = list(
        InboxItem.select()
        .where(InboxItem.sender_user == user.id, not_held())  # a held photo is not sent yet
        .order_by(InboxItem.received_at.desc())
    )
    listed = {row["id"]: row for row in items_json(items)}
    rabbits, not_theirs, moved = {}, Counter(), moved_documents(items)
    if items:
        others = _others_documents(items)
        own = {document: item_id for item_id, (_, documents) in moved.items() for document in documents}
        added = InboxDocument.select(InboxDocument.item).where(InboxDocument.id.in_(others or [0]))
        not_theirs = Counter(item_id for (item_id,) in added.tuples())
        query = (
            InboxDocument.select(InboxDocument.id, InboxDocument.item, Individual.number)
            .join(Individual)
            .where(
                (InboxDocument.item.in_(list(listed)) & InboxDocument.id.not_in(others or [0]))
                | InboxDocument.id.in_(list(own) or [0]),
                not_voided(),
            )
            .order_by(InboxDocument.id)
        )
        for document_id, item_id, number in query.tuples():
            rabbits.setdefault(own.get(document_id, item_id), []).append(number)
    asked = {item.id: sex_change(item) for item in items if item.ref_type == SEX_CHANGE}
    exchange = _sender_exchange(items)
    waiting = _waiting_for_sender(items)
    unanswered = _unanswered_sex(items)
    shown = _sender_documents(items)
    return [
        {
            "id": item.id,
            "status": _moved_state(moved[item.id][0], *shown.get(item.id, ([], 0)))
            if item.id in moved
            else "fragat"
            if item.id in unanswered
            else _plain_state(item, *shown.get(item.id, ([], 0))),
            "received_at": listed[item.id]["received_at"],
            "herd": listed[item.id]["herd"],
            "documents": len(moved[item.id][1])
            if item.id in moved
            else listed[item.id]["documents"] - not_theirs[item.id],
            "individuals": [asked[item.id]["number"]] if item.id in asked else rabbits.get(item.id, []),
            "sex_change": asked.get(item.id),
            "question": item.message if RABBIT_QUESTION in (item.ref_data or {}) else None,
            "exchange": exchange.get(item.id, []),
            "waiting_for_you": item.id in waiting,
            "can_comment": commentable(item),
            "dismissed": shown.get(item.id, ([], 0))[0],
        }
        for item in items
    ]


def moved_documents(items):
    """
    {item id: (the case, the documents' ids)} of the items whose photos were put in another case (#412, #878): to
    their sender they go on there, never "Avslutat" at once. Nothing else of that case is theirs to see.
    """
    moved = [item.id for item in items if item.state == "dubblett" and item.duplicate_of_id]
    came_from = fn.jsonb_extract_path_text(InboxEvent.detail, "moved_from")
    answers = (
        InboxEvent.select(InboxEvent, InboxItem)
        .join(InboxItem)
        .where(InboxEvent.kind == "svar", came_from.in_([str(i) for i in moved] or [""]))
    )
    return {event.detail["moved_from"]: (event.item, event.detail.get("documents", [])) for event in answers}


def _moved_state(case, dismissed, documents):
    """_plain_state of photos that lie in another case: never that somebody was asked something there."""
    return "under_arbete" if case.state in OPEN_STATES else _plain_state(case, dismissed, documents)


def _others_documents(items):
    """
    The ids of the documents that came in an answer on these items not marked the sender's own (`uploader`). They are
    not the sender's: neither their rabbits nor their dismissal is shown or mailed to the sender (Jonas 2026-12-09).
    """
    ids = [item.id for item in items]
    if not ids:
        return set()
    answers = InboxEvent.select(InboxEvent.detail).where(InboxEvent.item.in_(ids), InboxEvent.kind == "svar")
    # The sender's own answer is marked `uploader` by the Gmail reader (_reply_sender); one whose marks are purged, or
    # whose sender is not known for sure, is not shown as the sender's.
    return {d for e in answers if not (e.detail or {}).get("uploader") for d in (e.detail or {}).get("documents", [])}


def _dismissed_text(row):
    """ "Intyg 2: Avfärdat. …": which of the sender's photos was dismissed, and why when it showed a digital
    certificate (Jonas 2026-12-09). Mina inskick, the "klar" notice and inlasning.klar say the same."""
    what = "Intyg" if row["doc_type"] == "intyg" else "Bild"
    return f"{what} {row['n']}: Avfärdat." + (f" {DISMISSED_DIGITAL}" if row["digital"] else "")


def dismissed_lines(items):
    """The dismissed lines (_dismissed_text) of each of these items, by id; an item with none is left out."""
    return {item_id: [row["text"] for row in rows] for item_id, (rows, _) in _sender_documents(items).items() if rows}


def _plain_state(item, dismissed=(), documents=0):
    """A done item with a dismissed document of the sender's is not "klart" (Jonas 2026-12-09): all of them, or some."""
    plain = PLAIN_STATES[item.state]
    if plain != "klart" or not dismissed:
        return plain
    return "avfardat" if len(dismissed) == documents else "delvis_avfardat"


def _sender_documents(items):
    """
    "Mina inskick": each item's dismissed documents among the sender's own, numbered as they came in
    ({n, doc_type, digital}) so that the sender sees which one, and how many the sender's own are. A photo in someone
    else's answer on the item is not the sender's to see (as in _sender_exchange). Dismissed: the latest word on it
    (dismissed_documents), done and without a copy; a form typed in or a sale saved is done too, and is not.
    digital: a photo of a digital certificate, which is in Stamboken already. A purchase notice's photo is looked at
    and dismissed only, never worked: none.
    """
    items = [item for item in items if item.ref_type != "kopanmalan"]
    shown = [item.id for item in items]
    if not shown:
        return {}
    moved = moved_documents(items)
    own = {document: item_id for item_id, (_, documents) in moved.items() for document in documents}
    ids = dismissed_documents([*shown, *(case.id for case, _ in moved.values())])
    others = _others_documents(items)
    lines = {}
    documents = InboxDocument.select().where(
        (InboxDocument.item.in_(shown) & InboxDocument.id.not_in(others or [0]))
        | InboxDocument.id.in_(list(own) or [0])
    )
    for document in documents.order_by(InboxDocument.id):
        item_id = own.get(document.id, document.item_id)
        rows, count = lines.get(item_id, ([], 0))
        count += 1
        if document.id in ids and document.done_at and not document.public_path:
            digital = document.cert_format in DIGITAL_FORMATS
            row = {"n": count, "doc_type": document.doc_type, "digital": digital}
            rows = [*rows, {**row, "text": _dismissed_text(row)}]
        lines[item_id] = (rows, count)
    return lines


def _sender_exchange(items):
    """
    "Mina inskick": each item's mails to its sender (…/svara, and the note on an incomplete item) and the sender's own
    answers to them, oldest first, as {kind, at, text}. No name and no address. A question to the breeder or the
    managers, an answer to one, and anyone else's answer are not the sender's to see. An answer is the sender's only
    when the Gmail reader marked it so (`uploader`): an answer to our mail to them, from their address. An address
    alone can be shared, or someone else's since. A purged row is left out.
    """
    if not items:
        return {}
    own = InboxEvent.detail.contains({"uploader": True})
    to_sender = ((InboxEvent.kind == "fraga") & InboxEvent.detail.contains({"to": "avsandaren"})) | (
        (InboxEvent.kind == "lage") & InboxEvent.detail.contains({"to": "ofullstandig"})
    )
    events = (
        InboxEvent.select()
        .where(InboxEvent.item.in_([item.id for item in items]) & (to_sender | ((InboxEvent.kind == "svar") & own)))
        .order_by(InboxEvent.at, InboxEvent.id)
    )
    exchange, shown = {}, set()
    for event in events:
        detail = event.detail or {}
        answer = event.kind == "svar"
        key = "note" if event.kind == "lage" else "text"
        if key not in detail:
            continue  # purged
        if answer and detail.get("question") is not None and detail["question"] not in shown:
            continue  # an answer to a question to the breeder or the managers, or to one purged
        if not answer:
            shown.add(event.id)
        row = {"kind": "svar" if answer else "fraga", "at": _iso(event.at), "text": detail[key] or None}
        exchange.setdefault(event.item_id, []).append(row)
    return exchange


def _waiting_for_sender(items):
    """
    The items that wait for their sender: marked incomplete, or a question they wait for went to the sender.
    """
    waits = waited_for([item.id for item in items if item.state == "vantar_uppfodare"])
    waiting = {i for i, asked in waits.items() if any((q.detail or {}).get("to") == "avsandaren" for q in asked or ())}
    return waiting | {item.id for item in items if item.state == "ofullstandig"} | _unanswered_sex(items)


def _unanswered_sex(items):
    """
    The open sex requests whose latest question has no answer (a question leaves their state as it is, #682).
    Answered as MailThread shows it: by a reply to that mail, or later without `question` at all (a comment).
    """
    asked = [item.id for item in items if item.ref_type == SEX_CHANGE and item.state in OPEN_STATES]
    if not asked:
        return set()
    events = InboxEvent.select().where(InboxEvent.item.in_(asked) & InboxEvent.kind.in_(("fraga", "svar")))
    open_question = {}  # item id: its latest question, while unanswered
    for event in events.order_by(InboxEvent.at, InboxEvent.id):
        detail = event.detail or {}
        if event.kind == "fraga":
            open_question[event.item_id] = event.id
        elif "question" not in detail or detail["question"] == open_question.get(event.item_id):
            open_question.pop(event.item_id, None)
    return set(open_question)


SEX_CHANGE = "kon"  # sex_request.KIND, which imports this module
SALE_REQUEST_ITEM = "forsaljningsbegaran"  # sale_request.KIND: a sale request at genbanksansvarig (#374 step 3)
# Items decided outside the queue's actions (not_a_sex_request), and where.
DECIDED_ELSEWHERE = {
    SEX_CHANGE: "Ärendet om kön avgörs med Godkänn eller Avslå.",
    SALE_REQUEST_ITEM: "Försäljningsbegäran avgörs med Godkänn eller Avvisa i ärendet.",
}
# what only genbanksansvarig can do (CaseTask.tsx): a helper has no step there
MANAGER_DECIDES = {*DECIDED_ELSEWHERE, "sale_proposal", "kopanmalan"}


def sex_change(item):
    """A request to change a rabbit's sex (#368): the rabbit's number now, the sex before and after, the outcome."""
    from utils.sex_request import decision  # pylint: disable=import-outside-toplevel  # it imports us

    outcome, reason = decision(item) or (None, None)
    number = Individual.select(Individual.number).where(Individual.id == item.ref_id).scalar()
    return {**item.ref_data, "number": number, "decision": outcome, "reason": reason}


def _sex_case(item, user):
    """
    The request as its item shows it (#682): sex_change, the rabbit's name, the herd it has moved to since (else
    None), and whether this reader decides it, by the same rule as the decision. The reason is the item's message.
    """
    from utils.sex_request import decides  # pylint: disable=import-outside-toplevel  # it imports us

    rabbit = Individual.get_or_none(Individual.id == item.ref_id)
    herd = rabbit.current_herd if rabbit else None
    # the whole queue reads the item, but the register's rabbit only those with its genebank (as _rabbit_numbers)
    if herd is not None and herd.genebank_id not in user.accessible_genebanks:
        rabbit = herd = None
    return {
        **sex_change(item),
        "name": rabbit.name if rabbit else None,
        "reason_purged": bool(item.closed_at and item.closed_at < now() - months(12) and not item.message),
        "moved_to": herd.herd if herd is not None and herd.id != item.herd_id else None,
        "may_decide": rabbit is not None and item.state in OPEN_STATES and decides(user, rabbit),
    }


def _notice_rabbit_numbers(user, notices):
    """
    Only a current manager or admin sees the number. Address reviews belong to the sale's genebank. A sale request's
    parties see it: the seller holds the rabbit and the buyer typed its number (#374).
    """
    parties = {n.id: n.individual_id for n in notices if n.individual_id and n.kind in SALE_REQUEST_NOTICES}
    rabbits = Individual.select(Individual.id, Individual.number).where(Individual.id.in_(set(parties.values())))
    numbers = dict(rabbits.tuples()) if parties else {}
    visible = {notice: numbers[rabbit] for notice, rabbit in parties.items() if rabbit in numbers}
    notices = [n for n in notices if n.id not in parties]
    for review in (False, True):
        about = {
            n.id: n.individual_id for n in notices if n.individual_id and (n.kind == "kopare_adresskontroll") == review
        }
        if not about:
            continue
        rabbits = Individual.select(Individual.id, Individual.number).where(Individual.id.in_(set(about.values())))
        if review:
            rabbits = (
                rabbits.join(HerdTracking)
                .join(Herd, on=(HerdTracking.herd == Herd.id))
                .where(Herd.herd.in_(OUTSIDE_GENEBANK_HERDS), HerdTracking.kind.in_(("TRANSFER", "CORRECTION")))
            )
        else:
            rabbits = rabbits.join(Herd, on=(Individual.origin_herd == Herd.id))
        if not user.is_admin:
            rabbits = rabbits.where(Herd.genebank.in_(user.is_manager or []))
        numbers = dict(rabbits.tuples())
        visible.update({notice: numbers[rabbit] for notice, rabbit in about.items() if rabbit in numbers})
    return visible


def _notice_text(notice, number):
    if notice.kind == "kopare_adresskontroll":
        rabbit = f"köparen av {number}" if number else "köparen"
        return f"E-postadressen till {rabbit} finns redan hos en annan köpare. Kontrollera adressen."
    if notice.kind in LITTER_NOTICES:  # the doe is the buyer's
        doe = notice.individual
        return LITTER_NOTICES[notice.kind].format(number=doe.number, name=doe.name or doe.number)
    if notice.kind == REGISTER_ADDRESS_NOTICE:
        address = register_address(notice.user)
        if address is None:  # unlinked from the person since
            return "Mejl från Stamboken går till adressen på ditt konto"
        return f"Mejl från Stamboken går nu till adressen i matrikeln: {address}"
    if notice.kind == "forsaljning_begard":
        asked = (  # the request _sale_request_herds links to
            SaleRequest.select()
            .where(
                SaleRequest.individual == notice.individual_id,
                SaleRequest.from_herd.in_(list(notice.user.effective_herd_ids())),
                SaleRequest.created_at <= notice.created_at,
            )
            .order_by(SaleRequest.id.desc())
            .first()
        )
        if asked is not None and asked.state == "vantar" and asked.sale_date is None:  # #761
            return f"{NOTICE_TEXTS[notice.kind]}. Säljdatumet är okänt"
    return NOTICE_TEXTS.get(notice.kind, notice.kind)


def _sale_request_herds(user, notices):
    """
    #374: the herd a sale request's notice is about, for its link to Min besättning: the seller's for a new request,
    the buyer's for an answer. The request is the rabbit's latest made before the notice with the user's herd on
    that side, so another buyer's or seller's herd is never shown.
    """
    about = [n for n in notices if n.individual_id and n.kind in SALE_REQUEST_NOTICES]
    if not about:
        return {}
    mine = user.effective_herd_ids()
    seller, buyer = Herd.alias(), Herd.alias()
    requests = list(
        SaleRequest.select(SaleRequest.individual, SaleRequest.created_at, seller.id, seller.herd, buyer.id, buyer.herd)
        .join(seller, on=(SaleRequest.from_herd == seller.id))
        .switch(SaleRequest)
        .join(buyer, on=(SaleRequest.to_herd == buyer.id))
        .where(SaleRequest.individual.in_({n.individual_id for n in about}))
        .order_by(SaleRequest.id)
        .tuples()
    )
    herds = {}
    for n in about:
        seller_side = n.kind in ("forsaljning_begard", "forsaljning_registrerad", "forsaljning_atertagen")
        side = 2 if seller_side else 4  # the seller's herd id, or the buyer's; its code follows
        made = [r for r in requests if r[0] == n.individual_id and r[1] <= n.created_at and r[side] in mine]
        if made:
            herds[n.id] = made[-1][side + 1]
    return herds


def notices_json(user, *, unread_only, limit, offset):
    query = Notice.select().where(Notice.user == user.id)
    if unread_only:
        query = query.where(Notice.read_at.is_null(True))
    rows = list(query.order_by(Notice.created_at.desc(), Notice.id.desc()).limit(limit).offset(offset))
    numbers = _notice_rabbit_numbers(user, rows)
    herds = _sale_request_herds(user, rows)
    done = {n.item_id for n in rows if n.kind == "klar" and n.item_id}
    lines = dismissed_lines(InboxItem.select().where(InboxItem.id.in_(done))) if done else {}
    return [
        {
            "id": n.id,
            "kind": n.kind,
            "text": HANDLED if n.kind == "klar" and n.item_id in lines else _notice_text(n, numbers.get(n.id)),
            "lines": lines.get(n.item_id, []) if n.kind == "klar" else [],
            "item_id": n.item_id,
            "individual_number": numbers.get(n.id),
            "herd": herds.get(n.id),
            "created_at": _iso(n.created_at),
            "read_at": _iso(n.read_at),
        }
        for n in rows
    ]


def unread_count(user):
    return Notice.select().where((Notice.user == user.id) & Notice.read_at.is_null(True)).count()


def mark_read(user, ids=None):
    """The user's notices `ids`, or all of them, read now; returns how many changed."""
    query = Notice.update(read_at=now()).where((Notice.user == user.id) & Notice.read_at.is_null(True))
    if ids is not None:
        query = query.where(Notice.id.in_(ids))
    return query.execute()


def ends_wait(item, detail):
    """
    Whether the answer is what the item waits for. The sender's own text answers only a question to the sender; one to
    someone else keeps waiting for them, unless it replies to that very mail: the sender is then also the holder asked
    (#832). A follow-up from the worker who forwarded the mail (#601) answers nothing. A corrected certificate
    (`corrects`, #878) answers the letter about it, whoever was asked; when only another rabbit's is asked for, none.
    """
    if item.state not in ("vantar_uppfodare", "ofullstandig") or detail.get("forwarder"):
        return False
    if detail.get("corrects") is not None and item.state == "vantar_uppfodare":
        about, others = letters_about(waited_for([item.id]).get(item.id) or [], detail["corrects"])
        if about or others:
            came = datetime.fromisoformat(detail["received_at"])  # as _late: not what was asked after it came
            return any(question.at <= came for question in about)
    return not _late(item, detail) and bool(
        not detail.get("uploader") or detail.get("question") or item.id in _waiting_for_sender([item])
    )


def add_answer(item, detail):
    """
    A `svar` event on the item, back to its handler if it waited for the answer or was incomplete, and a notice to its
    handler, or else to the genebank's managers. A reply by mail (inbox_gmail) and a comment in Mina inskick alike.
    """
    InboxEvent.create(item=item, kind="svar", detail=detail)
    if ends_wait(item, detail):
        _set_state(item, "tagen")
        item.save()
    if item.assigned_to_id:
        handlers = [item.assigned_to_id]
    else:
        handlers = [user.id for user in queue_workers(item.genebank_id, managers_only=True)]
    if item.ref_type == SEX_CHANGE:  # no handler: also whoever asked, an admin among them
        asked = InboxEvent.select(InboxEvent.user).where((InboxEvent.item == item.id) & (InboxEvent.kind == "fraga"))
        handlers += [event.user_id for event in asked if event.user_id and event.user_id not in handlers]
        handlers = list(dict.fromkeys(handlers))
    for handler in handlers:
        if handler not in (detail.get("sender_user"), detail.get("moved_by")):  # not about what they did themselves
            notify(handler, "svar", item)


def commentable(item):
    return (
        item.state not in CLOSED_STATES
        and item.ref_type != SALE_REQUEST_ITEM
        and not (item.ref_data or {}).get(PURPOSE)
    )


def comment(item, user, text, limit):
    """
    The sender's own text on an open item of theirs, shown to the handler as an answer from them (`uploader`, as a
    reply to our mail is). Refused on someone else's item (404, as if it did not exist), a closed one, a sale request
    (#374) and a held photo.
    """
    if item.sender_user_id != user.id:
        raise InboxError(404, "Posten finns inte.")
    if not commentable(item):
        raise InboxError(409, "Ärendet går inte att kommentera.")
    text = (text or "").strip() if isinstance(text, str) else ""
    if not text:
        raise InboxError(400, "Skriv en kommentar.")
    if len(text) > limit:
        raise InboxError(400, f"Kommentaren får vara högst {limit} tecken.")
    add_answer(item, {"text": mask_tokens(text), "documents": [], "sender_user": user.id, "uploader": True})


def receipt(item, images):
    """inlasning.kvitto for an upload in the app, to its sender, unless they turned mail off or have no address."""
    user = User.get_or_none(User.id == item.sender_user_id)
    if user is not None and user_address(user) and mail_enabled(user):
        mail_sender(
            item,
            "inlasning.kvitto",
            {"item_id": item.id, "images": images, "user_id": user.id},
            dedupe_key=f"inlasning.kvitto:{item.id}",
        )


def mail_enabled(user):
    setting = NoticeSetting.get_or_none(NoticeSetting.user == user.id)
    return setting is None or setting.mail_enabled


def set_mail_enabled(user, enabled):
    NoticeSetting.insert(user=user.id, mail_enabled=enabled).on_conflict(
        conflict_target=[NoticeSetting.user], update={NoticeSetting.mail_enabled: enabled}
    ).execute()


class InboxGrant:
    """
    HANDLAGGARE on a rabbit through an inbox item (individual_commands.Grant), for a genebank helper who holds
    the item: never through an item in another state or someone else's, nor one that points at another
    feature's row (ref_type: decided there; a report photo is the queue's own), nor for a rabbit outside the
    genebanks the user helps in or in GX1/MX1. Managers and admins write with their own roles; for them the grant
    only leaves the trace.
    `state`: the item's state when the caller has let another one through (a sale while the item waits for its others).
    The caller locks the item first (lock order: item, litters, rabbits); `allows` re-reads it under that lock.
    """

    def __init__(self, item, user, document=None, state="tagen"):
        self.item_id, self.user_id, self.state = item.id, user.id, state
        self.document_id = document.id if document is not None else None
        self.traced = 0  # the writes traced: none means the save changed nothing

    def allows(self, user, herd):
        """May `user` write, as handler, to a rabbit in `herd` (also a newborn's herd)?"""
        item = lock_item(self.item_id)
        return (
            user.id == self.user_id
            and item.state == self.state
            and item.assigned_to_id == user.id
            and (
                item.ref_type is None or (report_photo(item) and item.ref_id is not None)
            )  # #515: a bound report photo
            and herd.genebank_id in (user.is_helper or [])
            and herd.herd not in OUTSIDE_GENEBANK_HERDS
        )

    def roles_in(self, user, herd):
        return frozenset({Role.HANDLAGGARE}) if self.allows(user, herd) else frozenset()

    def roles(self, user, individual):
        return self.roles_in(user, individual.current_herd)

    def trace(self, operation_id):
        """ "Inlagd från foto av": the write's operation id, its handler and the document."""
        InboxOperation.create(operation_id=operation_id, user=self.user_id, document=self.document_id)
        self.traced += 1

    def record(self, ctx):
        for row in ctx.log_rows:
            self.trace(row["operation_id"])


class DocumentRegistrationGrant(InboxGrant):
    """The original document may reopen its own item once the registration command holds its item locks."""

    def __init__(self, item_id, document_id, individual_id, user, *, require_original=False):
        self.require_original = require_original
        if type(individual_id) is not int:
            raise InboxError(400, "Ange kaninens id.")
        item = InboxItem.get_or_none(InboxItem.id == item_id)
        if item is None:
            raise InboxError(404, "Posten finns inte.")
        document = self._document(item, document_id, individual_id, user)
        super().__init__(item, user, document)
        self.item, self.document = item, document

    @staticmethod
    def _document(item, document_id, individual_id, user):
        require_worker_of(item, user)
        if item.assigned_to_id != user.id:
            raise InboxError(403, "Du har inte längre posten.")
        document = document_of(item, document_id)
        if item.ref_type is not None or document.doc_type != "intyg" or document.individual_id != individual_id:
            raise InboxError(409, "Dokumentet gäller inte den här registreringen. Ladda om sidan.")
        if not registered_from_document(item, document, user, posts_of(individual_id)):
            raise InboxError(403, "Du får bara ångra eller rätta en kanin som du själv registrerade från dokumentet.")
        return document

    def roles(self, user, individual):
        # The command first locks its set of items, in order, then asks this grant for its roles.
        item = lock_item(self.item_id)
        self.document = self._document(item, self.document_id, individual.id, user)
        if self.require_original and not (
            self.document.original_path and os.path.isfile(private_path(self.document.original_path))
        ):
            raise InboxError(409, "Originalet saknas. Registreringen kan inte ångras från dokumentet.")
        if item.state in CLOSED_STATES:
            previous = item.state
            _set_state(item, "tagen")
            item.duplicate_of = None
            item.save()
            log_event(item, user, "lage", **{"from": previous, "to": "tagen"})
        elif item.state != "tagen":
            raise InboxError(409, "Posten väntar. Gör den till tagen igen för att spara.")
        self.item = item
        return super().roles(user, individual)


def require_saving(item, document, user, *, report_photo_ok=False, second_rabbit=False):
    """
    Writes on rabbits through the item: its handler, in "tagen", and never an item that points elsewhere. A report
    photo is the queue's own, so a sale it shows may be saved (`report_photo_ok`, #515). A proof that is done may
    still take its second rabbit (`second_rabbit`, #507): the item must be open again, as for any write.
    """
    if item.ref_type is not None and not (report_photo_ok and bound_report_photo(item, document)):
        raise InboxError(409, f"Ärendet gäller {item.ref_type} {item.ref_id} och avgörs där, inte i inkorgen.")
    require_handler(item, user)
    if item.state != "tagen":
        raise InboxError(409, "Posten väntar. Gör den till tagen igen för att spara.")
    if document.done_at is not None and not second_rabbit:
        raise InboxError(409, "Dokumentet är redan klart.")


def herd_named(text, genebank_id):
    """
    The herd in Stamboken a herd number names (G1274 or G 1274), or None. A herd code is unique only within its
    genebank, and "innehavaren av M3" would not say which of two: a code is found only when one herd in Stamboken
    has it. A number read without its letter (1274) is looked for only among `genebank_id`'s herds, and found only
    if one of them has it.
    """
    match = HERD_NUMBER.fullmatch(text) if isinstance(text, str) and len(text) <= 20 else None
    if match is None:
        return None
    if not match[1]:
        number = Herd.herd.regexp(f"^[A-Za-z]?{match[2]}$")  # the digits only, so nothing else reaches the pattern
        herds = list(Herd.select().where((Herd.genebank == genebank_id) & number).limit(2)) if genebank_id else []
        return herds[0] if len(herds) == 1 else None
    herds = list(Herd.select().where(Herd.herd == f"{match[1].upper()}{match[2]}").limit(2))
    return herds[0] if len(herds) == 1 else None


def other_managers(item, user):
    """ "Fråga genbanksansvarig": the managers of the item's genebank with an address, but `user`; none without one."""
    managers = queue_workers(item.genebank_id, managers_only=True) if item.genebank_id else []
    return [manager for manager in managers if manager.id != user.id and user_address(manager)]


def breeder_herd(item, document):
    """
    "Fråga uppfödaren" suggests the herd the rabbit on `document` comes from, whose holder bred it and filled in the
    paper (as `saved` reasons): the bound rabbit's herd of origin, else the herd in the number its proposal found,
    else the herd read in its number or as its seller's. None when none of these is a herd in Stamboken, or it is
    the item's herd, the sender's own: then the handler chooses who is asked. The item's herd never stands in.
    """
    rabbit = bound_rabbit(document)
    if rabbit is not None:
        found = Individual.get_by_id(rabbit).origin_herd
    elif document.doc_type != "intyg" or document.interpretation_status != "klar":
        found = None  # a reading kept from before the type changed is no longer the paper's
    else:
        fields = (document.proposal or {}).get("fields") or {}
        number = (fields.get("individual") or fields.get("paper_number") or {}).get("value")
        raw = document.interpretation if isinstance(document.interpretation, dict) else {}
        sale = raw.get(SALE_READING) if isinstance(raw.get(SALE_READING), dict) else {}
        found_number = number.split("-")[0] if isinstance(number, str) else None
        read = (found_number, raw.get("genbanksnr"), sale.get("saljare_besattning"))
        found = next(filter(None, (herd_named(text, item.genebank_id) for text in read)), None)
    if found is None or found.id == item.herd_id:
        return None
    # The form sends the code back: suggest it only if the same lookup finds this herd again.
    again = herd_named(found.herd, item.genebank_id)
    return found if again is not None and again.id == found.id else None


KITS_MAIL = "inlasning.dod_unge"
TELL_WITHIN = timedelta(days=1)  # the sender's "klar" mail says it if the item is closed by then


def _sends_as(item, holder):
    """The mails to the item's sender go to `holder`, a herd's main member."""
    recipient = sender_recipient(item)
    if recipient is None:
        return False
    return (
        recipient in (("member", holder.id), ("user", holder.user_id))
        or recipient[0] == "inbox_sender"
        and _normalize(item.sender_address) == _normalize(holder.email)
    )


def tell_breeder(item, user, individual, action):
    """
    #931: queues the mail to the breeder about the kits the handler's save marked as dead. Returns the herd's code when
    its holder has no address in the member register. Nothing when the handler is the breeder.
    """
    herd = individual.breeding.breeding_herd_id
    holder = herd_holder(herd.id)
    if holder is not None and holder.user_id == user.id:
        return None
    if not mail_reaches(herd.id):
        return herd.herd
    enqueue_mail(
        KITS_MAIL,
        "member",
        holder.id,
        {
            "item_id": item.id,
            "mark_id": roster_deaths.latest_mark(individual.id),
            "herd_id": herd.id,
            "holder": holder.id,
            "registered": action == "ny_kanin",
            "sender": _sends_as(item, holder),
        },
        ref=("inbox_item", item.id),
        herd=herd.id,
        genebank=item.genebank_id,
        created_by=user.id,
    )
    return None


def _kits_told(params):
    """What the template says of the kits (_dod_unge.txt), or None once there is nothing to tell."""
    told = roster_deaths.marked_kits(params["mark_id"])
    if told is None or getattr(herd_holder(params["herd_id"]), "id", None) != params["holder"]:
        return None
    litter = told.pop("litter")
    return {
        **told,
        "herd": litter.breeding_herd_id.herd,
        "breeding": litter.id,
        "litter_number": litter.litter_number,
        "year": litter.birth_date.year,
        "registered": bool(params["registered"]),
    }


def herd_holder(herd_id):
    """The herd's holder per the member register: the active main member of the membership that owns it."""
    if herd_id is None:
        return None
    return (
        Member.select()
        .join(Herd, on=(Herd.membership == Member.membership))
        .where((Herd.id == herd_id) & (Member.role == "huvudmedlem") & Member.end_date.is_null(True))
        .order_by(Member.id)
        .first()
    )


def _sender_herds(item):
    """The herds of the membership of the item's sender in the member register (its `member`), as _match finds them."""
    if item.member_id is None:
        return []
    membership = Member.select(Member.membership).where(Member.id == item.member_id).scalar()
    if membership is None:
        return []
    return list(Herd.select(Herd.id, Herd.herd, Herd.genebank).where(Herd.membership == membership).order_by(Herd.herd))


def _choosable_herds(item):
    """
    The sender's herds; once the item was moved (#506), those its holder has in its genebank (_holder_herds: never an
    uploading keeper's own), as a herd never moves it back.
    """
    if item.events.where(InboxEvent.kind == "flyttad").exists():
        return [h for h in _holder_herds(item) if h.genebank_id == item.genebank_id]
    return _sender_herds(item)


def saved_items():
    """
    The items that put something on a rabbit: a copy, a registration, a sale, or any write traced to one of their
    documents ("inlagd från foto av"). They are never deleted (inbox_purge), and their herd stays (_herd_refusal).
    """
    traced = InboxOperation.select(InboxOperation.document).where(InboxOperation.document.is_null(False))
    return InboxDocument.select(InboxDocument.item).where(
        InboxDocument.public_path.is_null(False)
        | InboxDocument.individual.is_null(False)
        | InboxDocument.herd_tracking_id.is_null(False)
        | InboxDocument.second_herd_tracking_id.is_null(False)
        | InboxDocument.id.in_(traced)
    )


def _herd_refusal(item):
    """
    Why the item's herd may not be chosen among its sender's (…/besattning), or None: never from an address Gmail
    did not confirm (anyone can write another's From), never over a herd the item came with, and never once
    something is saved through it, which was checked against the herd's genebank.
    """
    if item.sender_authenticated is False:
        return "Avsändaren är inte bekräftad, så besättningen kan inte väljas bland avsändarens."
    if item.herd_id is not None and not item.events.where(InboxEvent.kind == "besattning").exists():
        return "Posten har redan en besättning."
    if _saved_through(item):
        return "Något är redan sparat genom posten, så besättningen kan inte bytas."
    return None


def _saved_through(item):
    """Whether something is saved through the item, checked against its herd's genebank: both then stay."""
    return (
        saved_items().where(InboxDocument.item == item.id).exists()
        or item.events.where(InboxEvent.kind.in_(("sparad", "matrikel_andrad"))).exists()
        or YearlyHerdReport.select().where(YearlyHerdReport.inbox_item_id == item.id).exists()
        # a later Ändra through another item moves the report's inbox_item_id; the submission keeps this one
        or YearlyReportSubmission.select()
        .where(YearlyReportSubmission.data.contains({"inbox_item_id": item.id}))
        .exists()
    )


def herd_choices(item):
    """
    "Välj besättning" for an item whose sender the member register knows but has several herds, while it may be
    chosen (_herd_refusal): [{herd, genebank_id, suggested}]. `suggested` marks the one herd whose letter the
    numbers read on its certificates and written in its text all share; it is only a suggestion, as the item's
    genebank decides who may work it.
    """
    if _herd_refusal(item) is not None:
        return []
    herds = _choosable_herds(item)
    read = (str((d.interpretation or {}).get("genbanksnr") or "") for d in item.documents)
    letters = {m[1].upper() for m in map(_LETTERED.match, read) if m}  # "Nr 9001" has no letter to speak of
    letters |= {m[0][0].upper() for m in _MENTION.finditer(item.message or "") if parse_number(m[0])}
    matching = [herd for herd in herds if herd.herd[:1].upper() in letters]
    pick = matching[0] if len(matching) == 1 else None
    return [{"herd": h.herd, "genebank_id": h.genebank_id, "suggested": h is pick} for h in herds]


def choose_herd(item, user, number):
    """
    "Välj besättning" (POST …/besattning): the handler gives the item one of its sender's herds, or another of them
    until something is saved through it (_herd_refusal). The herd's genebank becomes the item's and decides who may
    work it, so the handler must work in it. The proposals of its read documents were built against another
    genebank and herd, or none, so they are built again, whatever their status: one dismissed may be taken back,
    and one retyped keeps its proposal, which is shown to whoever works the item's genebank.
    """
    require_handler(item, user)
    if item.state != "tagen":
        raise InboxError(409, "Posten väntar. Arbeta vidare med den för att välja besättning.")
    if refusal := _herd_refusal(item):
        raise InboxError(409, refusal)
    herd = next((h for h in _choosable_herds(item) if h.herd == number), None)
    if herd is None:
        raise InboxError(400, "Välj en av avsändarens besättningar.")
    if not can_handle(user, herd.genebank_id):
        raise InboxError(403, "Du arbetar inte i besättningens genbank.")
    item.herd, item.genebank = herd.id, herd.genebank_id
    item.save()
    log_event(item, user, "besattning", herd=herd.herd)
    rebuild_proposals(item)


def rebuild_proposals(item, documents=None):
    """The proposals of the item's readings (all, or of these documents), built again against its genebank and herd,
    which changed."""
    which = InboxDocument.id.in_(documents) if documents is not None else InboxDocument.item == item.id
    for document in item.documents.where(which, InboxDocument.interpretation.is_null(False)):
        proposal = build_proposal(document.interpretation, item.genebank_id, item.herd_id)
        if "sale" in (document.proposal or {}):  # the seller and buyer were read (inbox_interpreter)
            proposal["sale"] = sale_part(document.interpretation, item.genebank_id, proposal["fields"])
        document.proposal = proposal
        document.save(only=[InboxDocument.proposal])
    # The sender's own readings were built against the same register: built again as well.
    _rebuild_transcriptions(item, which)


def _rebuild_transcriptions(item, *which):
    """Of all the item's documents, or of those that match `which`."""
    for document in item.documents.where(*which, InboxDocument.transcription.is_null(False)):
        document.transcription_proposal = transcription.propose(document.transcription, item, _image_proposal(document))
        document.save(only=[InboxDocument.transcription_proposal])


MOVE_SAVED = "Något är redan sparat genom ärendet, så det kan inte flyttas."
QUEUE_NOTICES = (
    "ny_post",
    "svar",
    "lamnad",
    "titta",
)  # to those who work the genebank, not to a person: they follow a move
MOVE_WAITING = "Ärendet väntar på svar. Arbeta vidare med det innan du flyttar det."
MOVE_OTHER = "Ärendet kan inte flyttas."


def _move_refusal(item):
    """
    Why the item may not move to another genebank (#506), or None: only one new or taken, with nothing saved through
    it. A request, a held photo or a report's question belongs where it was sent from (ref_type, ref_data).
    """
    if item.state in CLOSED_STATES:
        return "Posten är stängd."
    if item.ref_type is not None or item.ref_data:
        return MOVE_OTHER
    if item.state not in ("ny", "tagen") or sales_waiting(item):
        return MOVE_WAITING
    if _saved_through(item):
        return MOVE_SAVED
    return None


def _breed(genebank_id):
    return Genebank.get_by_id(genebank_id).name.lower()


def move_targets(item, user):
    """The work view's "Flytta till …": [{id, name, loses}] where the user may move the item; `loses`: hers no more."""
    if _move_refusal(item) or (item.state == "tagen" and item.assigned_to_id != user.id):
        return []
    return [
        {"id": g.id, "name": g.name.lower(), "loses": item.state == "tagen" and not can_handle(user, g.id)}
        for g in Genebank.select().order_by(Genebank.id)
        if g.id != item.genebank_id and (can_handle(user, item.genebank_id) or can_handle(user, g.id))
    ]


def move_item(item, user, genebank_id):
    """
    "Flytta till …" (POST …/genbank, #506): the item moves to the genebank its rabbit belongs to. Anyone who works
    either genebank moves a new item; a taken one only its handler. Jonas 2026-12-17.
    """
    genebank = Genebank.get_or_none(Genebank.id == genebank_id) if type(genebank_id) is int else None
    if genebank is None:
        raise InboxError(400, "Välj en genbank.")
    if not (can_handle(user, item.genebank_id) or can_handle(user, genebank.id)):
        raise InboxError(403, "Du arbetar inte i någon av genbankerna.")
    if refusal := _move_refusal(item):
        raise InboxError(409, refusal)
    if item.state == "tagen" and item.assigned_to_id != user.id:
        name = person_names([item.assigned_to_id])[item.assigned_to_id]
        raise InboxError(409, f"{name} har ärendet och kan flytta det.")
    if genebank.id == item.genebank_id:
        raise InboxError(409, f"Ärendet ligger redan i {genebank.name.lower()}.")
    _move(item, genebank.id, user)


def _move(item, genebank_id, user, **detail):
    """
    The item in `genebank_id`: with its holder's one herd there, else none (a herd of another genebank would show its
    litters there, and buy into it); without its handler unless she works there; its readings compared with that
    genebank's rabbits; its notices and unsent mail with those who work it now.
    """
    before, herd_before = item.genebank_id, item.herd_id
    herds = [h for h in _holder_herds(item) if h.genebank_id == genebank_id]
    item.genebank, item.herd = genebank_id, herds[0].id if len(herds) == 1 else None
    if item.assigned_to_id is not None and not can_handle(item.assigned_to, genebank_id):
        item.assigned_to, item.assigned_at = None, None
        _set_state(item, "ny")
    item.save()
    # `herd_id`: whose it was, for _holder_herds once the move took it away (a code is unique within its genebank)
    moved = {
        "from": before and _breed(before),
        "to": _breed(genebank_id),
        **({"herd_id": herd_before} if herd_before else {}),
    }
    log_event(item, user, "flyttad", **moved, **detail)
    # #786: Stamboken's answers to the sender were worked out in the genebank it left, and say what is there
    for document in item.documents.where(InboxDocument.transcription.is_null(False)):
        if document.transcription.pop(SAID, None) is not None:
            document.save(only=[InboxDocument.transcription])
    rebuild_proposals(item)
    workers = {w.id: w for w in queue_workers(genebank_id)}
    unread = Notice.item == item.id, Notice.read_at.is_null()
    # by user, as the digest (queue_digests) marks them: never the other's order, which could deadlock
    for notice in Notice.select().where(*unread, Notice.kind.in_(QUEUE_NOTICES)).order_by(Notice.user, Notice.id):
        # a colleague's question (#409) may stand for an admin without a role there, and ends if the handler goes
        asked = notice.kind == "titta"
        if not (asked_to_look([item], notice.user) if asked else notice.user_id in workers):
            notice.delete_instance()
    told = {n.user_id for n in Notice.select(Notice.user).where(*unread, Notice.kind == "ny_post")}
    for worker in workers.values():
        if worker.id not in told | {user and user.id, item.sender_user_id}:
            notify(worker, "ny_post", item)
    queued = (MailMessage.ref_type == "inbox_item") & (MailMessage.ref_id == item.id) & (MailMessage.status == "queued")
    MailMessage.update(genebank=genebank_id).where(queued).execute()
    # a question keeps the herd it asked about (questions_sent); the rest name the item's
    MailMessage.update(herd=item.herd_id).where(queued & (MailMessage.kind != "inlasning.fraga")).execute()


def _holder_herds(item):
    """
    The herds of whoever holds the item's herd, or held the one a move took away (#506): never an uploading keeper's
    own. Of its sender when it never had one.
    """
    if item.sender_authenticated is False:
        return []
    if item.herd_id is not None:
        membership = Herd.select(Herd.membership).where(Herd.id == item.herd_id).scalar()
    elif herd_id := _herd_before_move(item):
        membership = Herd.select(Herd.membership).where(Herd.id == herd_id).scalar()
    else:
        return _sender_herds(item)
    if membership is None:
        return []
    return list(Herd.select(Herd.id, Herd.herd, Herd.genebank).where(Herd.membership == membership).order_by(Herd.herd))


def _herd_before_move(item):
    """The herd the item had when a move first took it away (#506), or None."""
    for event in item.events.where(InboxEvent.kind == "flyttad").order_by(InboxEvent.id):
        if herd_id := (event.detail or {}).get("herd_id"):
            return herd_id
    return None


_HERD_READ = re.compile(r"\s*([A-Za-z])\s*\d+\s*")


def _named_letter(read):
    """The letter of a herd number or an individual number read whole on a certificate, else None (#506)."""
    text = str(read or "")
    if match := _HERD_READ.fullmatch(text):
        return match[1].upper()
    parsed = parse_number(text)
    return parsed[0][:1] if parsed else None


def follow_rabbit(item, certificates=None):
    """
    #506 (Jonas 2026-12-17): an item comes in for its sender's herd's genebank, but the herd number on its
    certificates decides. While it is new, no one has it and nothing is saved, and once every certificate is read
    (by the sender, by the interpreter or both), if every one names a herd and every letter read before a herd number
    names the same other genebank, it moves there, once. One without a number is the sender's herd's; mixed letters,
    a reading still waiting, an item moved before: it stays. `certificates`: each one's documents (the upload's: a
    PDF of several pages is one, its sender's reading on its first page); else each document is one.
    """
    if item.kind not in ("upload", "mail") or item.state != "ny" or item.assigned_to_id is not None:
        return
    if _move_refusal(item) or item.events.where(InboxEvent.kind == "flyttad").exists():
        return
    letters = set()
    for pages in certificates or [[document] for document in item.documents]:
        if not any(page.transcription for page in pages) and any(p.interpretation_status != "klar" for p in pages):
            return  # waiting, failed, too small or off: not read
        named = set()
        for page in pages:
            read = page.interpretation_status == "klar"
            for reading in (page.transcription, page.interpretation if read else None):
                if letter := _named_letter((reading or {}).get("genbanksnr")):
                    named.add(letter)
        if not named:  # the sender's herd's, or its reading by the interpreter is still to come
            return
        letters |= named
    if len(letters) != 1:
        return
    (letter,) = letters
    genebank_id = _genebank_of_letter({"genbanksnr": letter})
    if genebank_id is not None and genebank_id != item.genebank_id:
        _move(item, genebank_id, None, letter=letter)


def _name_parties(document, individual):
    """Whom the rabbit's paper certificate shows, so that an erasure of either finds the photo (saved)."""
    document.seller_member = herd_holder(individual.origin_herd_id) or document.seller_member
    now_in = held_in(individual)
    if now_in.id != individual.origin_herd_id and now_in.herd not in OUTSIDE_GENEBANK_HERDS:
        document.buyer_member = herd_holder(now_in.id) or document.buyer_member


def sent_from(item, document):
    """The rabbit from whose page the photo was sent (queue_photo), also when it was put in this item since (#878)."""
    put_in = InboxEvent.detail.contains({"documents": [document.id]})
    answer = item.events.where(InboxEvent.kind == "svar", put_in, InboxEvent.detail.has_key(RABBIT_PAGE)).first()
    return (answer.detail if answer else item.ref_data or {}).get(RABBIT_PAGE)


def saved(
    item,
    document,
    user,
    individual,
    action,
    paper_number=None,
    attested=False,
    registry_kept=(),
    paper_wrong=None,
    renamed=None,
    texts_written=(),
    on_paper=None,
    original_gone=False,
    marked_dead=None,
    breeder_unreached=None,
):
    """
    The rabbit a certificate document registered or certified, with the certificate number it was saved as and
    the individual number the paper shows (`paper_number`: a paper Stamboken's number overrode is not this
    rabbit's, and can never be ticked as matching). The
    paper is the breeder's: its seller is the holder of the rabbit's herd of origin, and its buyer the holder of the
    herd it is in now when that is another of the association's, so an erasure of either finds the photo. A sale
    through the document records the sale's own seller and buyer instead, and they stay. So do those recorded when the
    photo was sent from this rabbit's page (queue_photo); from another rabbit's, they are not this one's.
    """
    document.individual = individual
    # as registration writes it: the tick and the copy compare it with the rabbit's number (#927)
    shown = re.sub(r"\s", "", unpaired(paper_number.strip())).upper() if isinstance(paper_number, str) else None
    document.saved_certificate, document.saved_number = individual.certificate, shown
    if document.herd_tracking_id is None:
        page = sent_from(item, document)
        if page not in (None, individual.id):
            document.seller_member = document.buyer_member = None
        if page != individual.id or not (document.seller_member_id or document.buyer_member_id):
            _name_parties(document, individual)
    document.save()
    extra = {"attested": True} if attested else {}  # the dialog's tick: the data matches the paper
    if registry_kept:  # #617: the handler let the registry stand for these rows of the table
        extra["registry_kept"] = list(registry_kept)
    if paper_wrong:  # #763: and said that the paper is wrong: what it says on those rows, never the registry's
        extra["paper_wrong"] = paper_wrong
        if on_paper:  # #870: what is held back, and what it was compared with (…_on_paper)
            extra["on_paper"] = on_paper
            if individual.digital_certificate is not None:
                extra["on_paper"] = {**on_paper, "digital_certificate": str(individual.digital_certificate)}
    if renamed:  # #701. Not the name before: the event is read by the whole queue, also of the other genebank
        extra["name_to"] = renamed
    if texts_written:  # #729: which, never the text
        extra["texts_written"] = list(texts_written)
    if original_gone:  # #879: the handler said so: a corrected copy, with the same number, counts instead
        extra["original_gone"] = True
    if marked_dead:  # #931: how many kits of the kullista the save marked as dead
        extra["marked_dead"] = marked_dead
        if breeder_unreached:  # the herd whose holder has no address to tell it to
            extra["breeder_unreached"] = breeder_unreached
    event = log_event(item, user, "sparad", document=document.id, action=action, individual=individual.number, **extra)
    if paper_wrong:
        wrong_certificate.mark(document, individual, on_paper["paper_certificate"], event)
    else:
        wrong_certificate.corrected(document, individual)


def bind_report_photo(item, document, user, individual, paper_number=None, attested=False, action="ny_kanin"):
    """
    A report photo (or the registration dialog's, with `attested`: the member ticked that the data matches the paper;
    or the rabbit page's, `action` "pappersintyg", #532)
    bound to the rabbit registered from it (4b, G5), under the item's lock and in the registration's
    transaction: a reading already made is set beside the rabbit again from what was read (no new reading), and only
    now do the queue's workers hear of it; a photo never bound may be scrapped, which asks for a new upload.
    """
    InboxItem.update(ref_id=individual.id, ref_data=None).where(InboxItem.id == item.id).execute()
    item.ref_id, item.ref_data = individual.id, None  # held for a purchase no longer: a rabbit's photo is read
    saved(item, document, user, individual, action, paper_number, attested)
    if document.interpretation_status == "av":  # uploaded for a purchase notice (unread): a rabbit's photo is read (G5)
        document.interpretation_status = interpreter.initial_status(document.quality)
        document.save()
    if document.interpretation_status == "klar" and document.interpretation is not None:
        document.proposal = build_proposal(document.interpretation, item.genebank_id, item.herd_id, individual)
        document.save()
    _notify_workers(item, user)


def queue_photo(item, document, user, individual, note):
    """
    The rabbit page's photo when its certificate is to be corrected (#870): not bound to the rabbit, but the queue's
    work as any certificate sent in, so that what was wrong is compared before it counts as corrected. The people it
    shows are recorded at once.
    """
    _name_parties(document, individual)
    document.save()
    item.kind, item.ref_type, item.ref_data = "upload", None, {RABBIT_PAGE: individual.id}
    item.message = f"Från kaninens sida: {individual.number}." + (f" {note[transcription.NOTE]}" if note else "")
    item.save()
    _notify_workers(item, user)


def bound_rabbit(document):
    """
    The rabbit a document is bound to by its first save: the one registered or certified from it, or sold, also by a
    sale request from it that waits or was approved (#450); an answer no, or the request taken back, lets it go.
    """
    if document.individual_id is not None:
        return document.individual_id
    if document.herd_tracking_id is not None:
        bound = HerdTracking.get_by_id(document.herd_tracking_id).individual_id
    else:
        bound = _requests_from(document, "vantar", "godkand").scalar()
    # an undone registration's rabbit (#803) no longer binds a sale or a request saved through a document
    if bound is None or Individual.get_by_id(bound).voided:
        return None
    return bound


def require_same_rabbit(document, individual=None):
    """
    One document, one rabbit: whatever is saved through a document concerns the rabbit of its first save (a new
    rabbit, `individual` None, never one already bound), and a document carries at most one sale. A proof (bevis)
    whose first rabbit is sold takes a second one (#507), never a third.
    """
    bound = bound_rabbit(document)
    if bound is None or (individual is not None and individual.id in (bound, document.second_individual_id)):
        return
    if (
        individual is not None
        and document.doc_type == "bevis"
        and document.herd_tracking_id is not None
        and document.second_herd_tracking_id is None
    ):
        return
    number = Individual.get_by_id(bound).number
    raise InboxError(409, f"Dokumentet gäller {number}. Det som sparas genom det måste gälla samma kanin.")


def active_sales(individual_id):
    """
    The rabbit's active moves (TRANSFER, CORRECTION), each with its buyer as "present", "none" or "removed"
    (erased or purged: never asked for again); no name, no town.
    """
    rows = (
        HerdTracking.select(
            HerdTracking.herd_tracking_date,
            HerdTracking.kind,
            HerdTracking.holder_contact,
            HerdTracking.buyer_member,
            HerdTracking.buyer_removed,
            Herd.herd,
        )
        .join(Herd, on=(HerdTracking.herd == Herd.id))
        .where(
            (HerdTracking.individual == individual_id)
            & HerdTracking.kind.in_(("TRANSFER", "CORRECTION"))
            & HerdTracking.voided_at.is_null(True)
        )
        .order_by(HerdTracking.id)
    )
    return [
        {
            "herd": herd,
            "date": _iso(day),
            "kind": kind,
            "buyer": "present" if contact is not None else "member" if member else "removed" if removed else "none",
        }
        for day, kind, contact, member, removed, herd in rows.tuples()
    ]


SALES_THE_SAME_DAY = "Flera försäljningar samma dag; registrera beviset via rätt försäljning."


def proven_sale(item, document, individual, herd, date):  # pylint: disable=unused-argument  # the item: kept
    """
    The sale a proof (bevis) shows when it is already registered, from another document of the item or anywhere
    else (the sell dialog): an active move of the same rabbit to the same herd on the same date. The proof is then
    linked to it rather than registering it again. More than one such move is a 409: never a guess.
    """
    if document.doc_type != "bevis":
        return None
    rows = list(
        HerdTracking.select()
        .join(Herd, on=(HerdTracking.herd == Herd.id))
        .where(
            (HerdTracking.individual == individual.id)
            & HerdTracking.kind.in_(("TRANSFER", "CORRECTION"))
            & (Herd.herd == herd)
            & (HerdTracking.herd_tracking_date == date)
            & HerdTracking.voided_at.is_null(True)
        )
        .order_by(HerdTracking.id)
        .limit(2)
    )
    if len(rows) > 1:
        raise InboxError(409, SALES_THE_SAME_DAY)
    return rows[0] if rows else None


def transferred(item, document, user, individual, row, *, linked=False, second=False, close=True):
    """
    A sale registered from a document (or, `linked`, a proof of one registered before): the sale is the
    document's (herd_tracking_id) whatever its type, and a proof (bevis) is done with it. A proof of two rabbits
    (#507) keeps the second one's in the `second` place. The item lacks a proof
    ("bevis saknas") while a sale from another type of document has no proof on the item. The document shows the
    sale's seller and, for a sale to a member, its buyer. `close`: False while another rabbit of the proof follows.
    """
    row = HerdTracking.get_by_id(row.id)  # as saved: attach_buyer writes a contact to the database only
    seller_herd = row.from_herd_id or individual.origin_herd_id
    if row.herd.herd not in OUTSIDE_GENEBANK_HERDS:
        buyer = herd_holder(row.herd_id)
    else:  # a member without a herd there (#507): the photo shows them
        buyer = row.buyer_member
    if second and document.herd_tracking_id is not None:  # a proof has one seller and one buyer
        from utils.inbox_purge import _current_sale  # pylint: disable=import-outside-toplevel,protected-access

        first = _current_sale(HerdTracking.get_by_id(document.herd_tracking_id))
        if first is not None and (first.from_herd_id or first.individual.origin_herd_id) != seller_herd:
            raise InboxError(409, "Kanin 2 såldes från en annan besättning än kanin 1. Ett bevis har en säljare.")
        members = (first.buyer_member_id, row.buyer_member_id) if first is not None else (None, None)
        contacts = (first.holder_contact_id, row.holder_contact_id) if first is not None else (None, None)
        if (
            # the document's member only when the first sale is gone: a correction may have changed its member
            (buyer is not None and first is None and document.buyer_member_id not in (None, buyer.id))
            or (all(members) and members[0] != members[1])
            or (all(contacts) and _buyer_key(contacts[0]) != _buyer_key(contacts[1]))  # name and town, any case
        ):
            raise InboxError(
                409,
                "Kaninerna på beviset har olika köpare. Är det samma köpare, rättar genbanksansvarig namnet "
                "eller orten på den ena försäljningen.",
            )
        if first is not None and (
            (first.buyer_member_id and row.holder_contact_id) or (first.holder_contact_id and row.buyer_member_id)
        ):
            raise InboxError(
                409,
                "Den ena kaninens försäljning har köparens kontaktuppgifter och den andra en medlem. "
                "Den som läser matrikeln kan byta kontaktuppgifterna mot medlemmen.",
            )
    document.seller_member = (
        document.seller_member
        if second and document.seller_member_id
        else (herd_holder(seller_herd) or document.seller_member)
    )
    document.buyer_member = (
        document.buyer_member if second and document.buyer_member_id else (buyer or document.buyer_member)
    )
    proof = document.doc_type == "bevis"
    if second:
        document.second_individual, document.second_herd_tracking_id = individual, row.id
    else:
        document.herd_tracking_id = row.id
        if proof:
            document.individual = individual
    if proof:
        document.done_at = document.done_at or now()
    drop_sale_reading(document)
    document.save()
    bevis = item.documents.where(InboxDocument.doc_type == "bevis")
    proven = bevis.select(InboxDocument.herd_tracking_id).where(InboxDocument.herd_tracking_id.is_null(False))
    proven_second = bevis.select(InboxDocument.second_herd_tracking_id).where(
        InboxDocument.second_herd_tracking_id.is_null(False)
    )
    item.missing_proof = item.documents.where(
        (InboxDocument.doc_type != "bevis")
        & InboxDocument.herd_tracking_id.is_null(False)
        & InboxDocument.herd_tracking_id.not_in(proven)
        & InboxDocument.herd_tracking_id.not_in(proven_second)
    ).exists()
    item.save()
    detail = {"document": document.id, "individual": individual.number, "herd": row.herd.herd}
    log_event(item, user, "sparad", action="bevis" if linked else "overlatelse", missing_proof=not proof, **detail)
    if close:
        close_if_done(item, user)


def _registered(numbers):
    """The numbers among `numbers` that are in Stamboken."""
    found = Individual.select(Individual.number).where(Individual.number.in_(list(numbers))) if numbers else []
    return {number for (number,) in found.tuples()} if numbers else set()


def _clear_waiting(item, numbers):
    """`numbers` leave the waiting_for of the item's documents; returns those that were waited for."""
    cleared = set()
    for document in item.documents.where(InboxDocument.waiting_for.is_null(False)):
        kept = [n for n in document.waiting_for if n not in numbers]
        if len(kept) < len(document.waiting_for):
            cleared |= set(document.waiting_for) - set(kept)
            document.waiting_for = kept or None
            document.save()
    return cleared


def _wake(item, numbers):
    """
    Parents registered: out of the open item's waiting_for, each logged; once it waits for no one its handler is
    told (or its genebank's managers when it has none), and an item that was waiting goes back to "tagen".
    """
    cleared = _clear_waiting(item, numbers)
    for number in sorted(cleared):
        log_event(item, None, "foralder_inlagd", individual=number)
    if not cleared or item.documents.where(InboxDocument.waiting_for.is_null(False)).exists():
        return bool(cleared)
    if item.state == "vantar_foralder":
        _set_state(item, "tagen")
        item.save()
    handlers = [item.assigned_to_id] if item.assigned_to_id else queue_workers(item.genebank_id, managers_only=True)
    for handler in handlers:
        notify(handler, "foralder_inlagd", item)
    return True


def parent_registered(number):
    """
    A rabbit was created (Individual.save, in its transaction, wherever it was created): every open item waiting
    for it is woken (_wake). The items are locked after the rabbit's own locks and after the item a save through
    the queue holds, the reverse of the queue's order, so they are locked SKIP LOCKED: this never waits, and an
    item someone else holds (assigning a herd's items, say) is left to wake_waiting.
    """
    waiting = InboxDocument.select(InboxDocument.item).where(InboxDocument.waiting_for.contains([number]))
    items = list(
        InboxItem.select()
        .where(InboxItem.state.in_(OPEN_STATES) & InboxItem.id.in_(waiting))
        .order_by(InboxItem.id)
        .for_update("FOR UPDATE SKIP LOCKED")
    )
    for item in items:
        _wake(item, {number})


def kit_items(herd, **fields):
    return InboxItem.select().where(
        InboxItem.herd == herd, InboxItem.kind == "upload", InboxItem.ref_data.contains({WAITING_KIT: fields})
    )


def kit_ready(pending):
    mother = pending.mother
    return (
        mother is not None
        and not mother.voided
        and mother.sex == "female"
        and litter_birth_herd(mother, pending.birth_date) == pending.herd
    )


def _rebuild_after_wait(item):
    """
    What the sender wrote, checked against the register again: the mother and litter it waited for are there now
    (#756). A failure keeps the old proposal and never stops the transfer, the litter or the sweep that got here.
    """
    try:
        with DB_PROXY.atomic():  # a savepoint: the caller's transaction survives
            _rebuild_transcriptions(item)
    except Exception:  # pylint: disable=broad-except
        logger.exception("transcription proposal of item %s not rebuilt", item.id)


def _wake_kit(item):
    _set_state(item, "ny")
    item.save()
    _rebuild_after_wait(item)
    log_event(item, None, "lage", **{"from": WAITING_FOR_LITTER, "to": "ny"})
    _notify_workers(item, None)


def wake_kits(pending=None):
    """Release certificates after a transfer. The hourly sweep retries locked items."""
    items = InboxItem.select().where(InboxItem.state == WAITING_FOR_LITTER)
    if pending is not None:
        if not kit_ready(pending):
            return 0
        items = items.where(InboxItem.ref_data.contains({WAITING_KIT: {"pending_id": pending.id}}))
    woken = 0
    with DB_PROXY.atomic():
        for item in items.order_by(InboxItem.id).for_update("FOR UPDATE SKIP LOCKED"):
            if pending is None:
                kit = item.ref_data[WAITING_KIT]
                row = PendingLitter.get_or_none(PendingLitter.id == kit.get("pending_id"))
                if not kit.get("breeding_id") and (row is None or not kit_ready(row)):
                    continue
            _wake_kit(item)
            woken += 1
    return woken


def _move_kit_items(pending, *, breeding=None, replacement=None):
    ready = replacement is None or kit_ready(replacement)
    for item in kit_items(pending.herd, pending_id=pending.id).order_by(InboxItem.id).for_update():
        kit = item.ref_data[WAITING_KIT]
        if breeding is not None:
            kit["breeding_id"] = breeding.id
        elif replacement is not None:
            kit["pending_id"] = replacement.id
        else:
            del kit["pending_id"]
        if ready and item.state == WAITING_FOR_LITTER:
            _wake_kit(item)
        else:
            item.save(only=[InboxItem.ref_data])
            _rebuild_after_wait(item)  # released earlier by the transfer: the litter is new to it


def finish_pending_litter(pending, breeding):
    _move_kit_items(pending, breeding=breeding)
    pending.delete_instance()


def _pending_mother(pending):
    if pending.mother_id is not None:
        return pending.mother
    document = (
        pending.mother_item.documents.where(InboxDocument.individual.is_null(False)).order_by(InboxDocument.id).first()
    )
    return document.individual if document else None


def remove_pending_litter(pending):
    mother = _pending_mother(pending)
    replacement = None
    if mother is not None:
        bound = InboxDocument.select(InboxDocument.item).where(InboxDocument.individual == mother)
        replacement = (
            PendingLitter.select()
            .where(
                PendingLitter.id != pending.id,
                PendingLitter.herd == pending.herd_id,
                PendingLitter.round == pending.round_id,
                PendingLitter.birth_date == pending.birth_date,
                (PendingLitter.mother == mother) | PendingLitter.mother_item.in_(bound),
            )
            .order_by(PendingLitter.mother.is_null(), PendingLitter.id)
            .for_update()
            .first()
        )
    pending.delete_instance()
    if replacement is not None and replacement.mother_id is None:
        # The document trigger skipped this duplicate while the other report still occupied the unique key.
        replacement.mother, replacement.mother_item = mother, None
        replacement.save(only=[PendingLitter.mother, PendingLitter.mother_item])
    _move_kit_items(pending, replacement=replacement)


def lock_kit_for_registration(item_id):
    # The report finishes under the pending-row lock, then writes the outcome on every certificate.
    pending_id = InboxItem.select(InboxItem.ref_data[WAITING_KIT]["pending_id"]).where(InboxItem.id == item_id).scalar()
    if pending_id is not None:
        PendingLitter.select(PendingLitter.id).where(PendingLitter.id == pending_id).for_update().first()
    item = lock_item(item_id)
    current = (item.ref_data or {}).get(WAITING_KIT, {}).get("pending_id")
    if current is not None and str(current) != str(pending_id):
        raise InboxError(409, "Intyget har flyttats till en annan väntande kull. Försök igen.")
    return item


def check_kit_litter(item, form):
    """Check the form against the pending row or the locked, finished litter; register against that same litter."""
    kit = (item.ref_data or {}).get(WAITING_KIT)
    if not kit:
        return
    pending = PendingLitter.get_or_none(PendingLitter.id == kit.get("pending_id"))
    if pending is not None:
        litter = pending
        mother = _pending_mother(pending)
        mother_number = mother.number if mother else pending.mother_item.ref_data["number"]
    elif kit.get("breeding_id") is not None:
        try:
            litter = lock_litter(kit["breeding_id"])
        except Breeding.DoesNotExist:
            return
        mother = litter.mother
        mother_number = mother.number if mother else None
    else:
        return

    expected = {
        "mother": mother_number,
        "father": litter.father.number if litter.father else None,
        "birth_date": str(litter.birth_date),
    }
    selected = form.get("breeding_id")
    matches = all(form.get(key) == value for key, value in expected.items() if selected is None or key in form)
    if selected is not None:
        known = (
            Breeding.get_or_none(
                breeding_herd_id=item.herd_id, mother=mother, father=litter.father, birth_date=litter.birth_date
            )
            if pending
            else litter
        )
        matches = matches and known is not None and str(known.id) == str(selected)
    if not matches:
        raise InboxError(
            409,
            f"Intyget hör till kullen efter {mother_number} född {sv_date(litter.birth_date)} "
            f"i årsrapporten för {kit['year']}. Kontrollera uppgifterna, eller rätta kullen först.",
        )
    if pending:
        # Resolving by parents also settles the pending row when the form named an existing litter by id.
        form.pop("breeding_id", None)
        form.update(expected)
    else:
        form["breeding_id"] = litter.id


def wake_waiting():
    """
    The hourly sweep: wakes the open items still waiting for a rabbit that is in Stamboken (one parent_registered
    skipped as locked, or missed). One short transaction per item, locked in the queue's order. Returns how many.
    """
    rows = (
        InboxDocument.select(InboxDocument.item, InboxDocument.waiting_for)
        .join(InboxItem)
        .where(InboxDocument.waiting_for.is_null(False) & InboxItem.state.in_(OPEN_STATES))
        .tuples()
    )
    waited = {}
    for item_id, numbers in rows:
        waited.setdefault(item_id, set()).update(numbers)
    registered = _registered(set().union(*waited.values()))
    woken = 0
    for item_id in sorted(i for i, numbers in waited.items() if numbers & registered):
        with DB_PROXY.atomic():
            item = InboxItem.select().where(InboxItem.id == item_id).for_update().first()
            if item is not None and item.state in OPEN_STATES and _wake(item, registered):
                woken += 1
    return woken + wake_kits()


@mail_kind("inlasning.klar", priority=1, category="T")
def _item_done_mail(params):
    """To the uploader when the item is "klar", or the one its photos were put in (#878); stopped if it was reopened
    before the mail went. The rabbits are those registered from the uploader's own documents, as in Mina inskick."""
    item = InboxItem.get_or_none(InboxItem.id == params["item_id"])
    if item is None:
        return None
    case, own = moved_documents([item]).get(item.id, (item, None))
    if case.state != "klar":
        return None
    theirs = InboxDocument.id.not_in(_others_documents([item]) or [0]) if own is None else InboxDocument.id.in_(own)
    query = (
        InboxDocument.select(Individual.number)
        .join(Individual)
        .where(InboxDocument.item == case.id, theirs, not_voided())
        .order_by(InboxDocument.id)
    )
    numbers = list(dict.fromkeys(number for (number,) in query.tuples()))
    dismissed = dismissed_lines([item]).get(item.id, [])
    return {
        "item_id": item.id,
        "numbers": numbers,
        "dismissed": dismissed,
        "account": item.sender_user_id is not None,
        "marked_kits": _kits_for_sender(item),
    }


def _kits_mails(item):
    return MailMessage.select().where(
        MailMessage.kind == KITS_MAIL, MailMessage.ref_type == "inbox_item", MailMessage.ref_id == item.id
    )


def _kits_for_sender(item):
    """#931: what the sender, who is also the breeder, has not been told in a mail of its own."""
    unsent = MailMessage.status.in_(("queued", "sending")) | (MailMessage.last_error == MAIL_NO_LONGER_RELEVANT)
    rows = _kits_mails(item).where(unsent).order_by(MailMessage.id)
    return [told for row in rows if row.params["sender"] and (told := _kits_told(row.params))]


@mail_kind(KITS_MAIL, priority=1, category="T")
def _marked_kits_mail(params):
    """
    #931: to the breeder, which kits the handler's save marked as dead. To one who also sent the item in it waits for
    "klar", whose mail says it instead, a day at most. Stopped once the mark is taken back or changed.
    """
    told = _kits_told(params)
    item = InboxItem.get_or_none(InboxItem.id == params["item_id"])
    if told is None or item is None:
        return None
    if params["sender"]:
        marked_at = IndividualCommand.get_by_id(params["mark_id"]).created_at
        closing = MailMessage.select().where(
            MailMessage.kind == "inlasning.klar",
            MailMessage.ref_type == "inbox_item",
            MailMessage.ref_id == item.id,
            MailMessage.created_at >= marked_at,
            MailMessage.status != "cancelled",
        )
        if closing.exists():
            return None
        if item.state not in CLOSED_STATES and now() < marked_at + TELL_WITHIN:
            raise Later(now() + timedelta(hours=1), "väntar på mejlet om att ärendet är klart")
    return {"item_id": item.id, "marked": told}


@mail_kind("inlasning.kon", priority=1, category="T")
def _sex_change_mail(params):
    """To the sender of a sex request (#368) once it is decided: the outcome and a rejection's reason."""
    item = InboxItem.get_or_none(InboxItem.id == params["item_id"])
    change = sex_change(item) if item is not None and item.ref_type == SEX_CHANGE else None
    if change is None or change["decision"] is None:
        return None
    after = {"female": "hona", "male": "hane"}[change["after"]]
    return {**change, "after": after, "item_id": item.id, "account": item.sender_user_id is not None}


@mail_kind("inlasning.paminnelse", priority=1, category="T")
@mail_kind("inlasning.ofullstandig", priority=1, category="T")
def _incomplete_mail(params):
    """What is missing, in the handler's note read when the mail goes (none left once purged); none once moved on."""
    item = InboxItem.get_or_none(InboxItem.id == params["item_id"])
    if item is None or item.state != "ofullstandig":
        return None
    event = InboxEvent.get_or_none((InboxEvent.id == params["event_id"]) & (InboxEvent.item == item.id))
    note = (event.detail or {}).get("note") if event else None
    return {
        "item_id": item.id,
        "note": note,
        "deadline": f"{retention_start(item) + months(INCOMPLETE_MONTHS):%Y-%m-%d}",
        "account": item.sender_user_id is not None,
    }


@mail_kind("notis.sammandrag", priority=1, category="N")
def _digest_mail(params):
    """The user's unread notices when the mail goes; none left (all read since), no mail."""
    user = User.get_or_none(User.id == params["user_id"])
    if user is None or not user.is_active:  # deactivated since the digest was queued
        return None
    notices = list(
        Notice.select()
        .where(
            (Notice.user == user.id)
            & Notice.read_at.is_null(True)
            & Notice.kind.not_in(("klar", REGISTER_ADDRESS_NOTICE, *SALE_REQUEST_NOTICES, *LITTER_NOTICES))
        )  # each has its own mail, or never one
        .order_by(Notice.created_at, Notice.id)
    )
    asks = {n.item_id: n for n in notices if n.kind == "titta" and n.item_id}  # the last on each item
    to_look_at = asked_to_look({n.item for n in asks.values()}, user)
    # not a question that is answered or over since
    notices = [n for n in notices if n.kind != "titta" or (n.item_id in to_look_at and asks[n.item_id] == n)]
    numbers = _notice_rabbit_numbers(user, notices)
    rows = [
        {
            "text": _notice_text(n, numbers.get(n.id)),
            "item_id": n.item_id,
            "individual_number": numbers.get(n.id) if n.kind != "kopare_adresskontroll" else None,
        }
        for n in notices
    ]
    return {"notices": rows} if rows else None


def queue_digests(at=None):
    """
    The daily notis.sammandrag (07:00): one mail to each active user with unread notices that no digest has
    covered, unless they turned the mail off. The notices are marked as mailed in the same transaction as the
    mail is queued. "Klar" notices never come here: they have inlasning.klar. Returns the number of mails.
    """
    at = at or now()
    with DB_PROXY.atomic():
        disabled = {s.user_id for s in NoticeSetting.select().where(~NoticeSetting.mail_enabled)}
        pending = (
            Notice.select(Notice.user)
            .join(User)
            .where(Notice.read_at.is_null(True) & Notice.mailed_at.is_null(True) & User.is_active)
            .distinct()
        )
        queued = 0
        for user_id in sorted({user_id for (user_id,) in pending.tuples()} - disabled):
            key = f"notis.sammandrag:{user_id}:{at:%Y-%m-%d}"
            if enqueue_mail("notis.sammandrag", "user", user_id, {"user_id": user_id}, dedupe_key=key) is None:
                continue  # one digest a day: the rest waits for tomorrow's
            Notice.update(mailed_at=at).where(
                (Notice.user == user_id) & Notice.read_at.is_null(True) & Notice.mailed_at.is_null(True)
            ).execute()
            queued += 1
    return queued
