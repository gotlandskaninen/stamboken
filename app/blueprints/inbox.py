"""
The intake queue (inläsningskön): uploads, the queue, its notices and the paper certificate on a rabbit.
docs/inkorg.md is the API; the rules live in utils/inbox.py (ADR-0007).
"""

import copy
import datetime
import logging
import os
import re
import struct
import threading
import uuid
from contextlib import contextmanager
from functools import partial, wraps

import pillow_heif
import pypdfium2
import utils.certificate_check as certificate_check
import utils.data_access as da
import utils.inbox as inbox
import utils.inbox_interpreter as interpreter
import utils.inbox_move_answer as inbox_move_answer
import utils.inbox_paper as inbox_paper
import utils.inbox_purge as inbox_purge
import utils.inbox_reconcile as inbox_reconcile
import utils.inbox_transcription as transcription
import utils.purchase_notice as purchase_notice
import utils.roster_deaths as roster_deaths
import utils.sale_request as sale_request
import utils.settings as settings
import utils.wrong_certificate as wrong_certificate
from extensions import limiter
from flask import Blueprint, current_app, jsonify, request, send_file
from flask_login import current_user
from itsdangerous import BadData, SignatureExpired, URLSafeTimedSerializer
from peewee import OperationalError, Tuple, fn
from PIL import Image, ImageOps
from psycopg2.errors import LockNotAvailable
from utils.database import (
    DB_PROXY,
    OUTSIDE_GENEBANK_HERDS,
    Breeding,
    Herd,
    HerdTracking,
    InboxDocument,
    InboxItem,
    Individual,
    IndividualCommand,
    SaleRequest,
    User,
    coerce_date,
    current_holder_row,
    lock_breedings,
    lock_individuals,
    not_voided,
    snapshot_read,
)
from utils.herd_tracking import (
    HerdTrackingError,
    attach_buyer,
    buyer_contact_fields,
    buyer_of_sale,
    correct_herd_tracking,
    is_manager_of,
    is_not_recorded,
    lock_member,
    member_buyer_id,
    no_proof_reason_of,
    reads_matrikel,
    set_no_proof_reason,
)
from utils.inbox_proposal import number_key
from utils.individual_commands import (
    AssignPaperCertificate,
    EditDescription,
    IndividualRefused,
    confirm_litter_size,
    execute,
    lock_individual_for_edit,
    record_sale,
)
from utils.individual_number_v2 import (
    LITTER_SIZE6W_ABOVE_BORN,
    RosterActionError,
    digital_holder,
    CERTIFICATE_AS_NUMBER,
    is_certificate_number,
    has_certificate,
    parse_number,
    rabbits_numbered,
    paper_number_problem,
)
from utils.legacy_compat import NOT_PROMOTED
from utils.matrikel import resolve_own_membership
from utils.registration import may_register, register_rabbit
from utils.registration_post import posts_of
from utils.registration_undo import correct_registration, undo_registration

from .common import json_login_required, problem
from .individual_v2_create import registration_args, registration_response
from .individuals import _validate_sale
from .registration_undo_v2 import registration_undo_v2_bp
from .uploads import MAX_FILE_SIZE, MAX_PIXELS, _too_many_pixels, _validate_magic_bytes, _webp_pixels

logger = logging.getLogger(__name__)

pillow_heif.register_heif_opener()

inbox_bp = Blueprint("inbox", __name__, url_prefix="/api/v2")

MAX_FILES = 10  # files per upload, and images once each PDF is split into pages
MAX_REQUEST = 50 * 1024 * 1024  # a whole upload: what nginx lets through (client_max_body_size 50M)
MAX_MESSAGE = 2000
PDF_DPI = 200
PDF_MAX_SIDE = 3000  # pixels; bounds the memory a page takes, whatever size the PDF says it is
_HEIC_BRANDS = {b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis", b"hevm", b"hevs", b"mif1", b"msf1"}
_PDFIUM = threading.Lock()  # pdfium is not thread-safe, and gunicorn runs threads


class _Refused(Exception):
    def __init__(self, response):
        super().__init__()
        self.response = response


def _kind(file):
    """jpeg, png, webp, heic or pdf, from the magic bytes; None for anything else."""
    kind = _validate_magic_bytes(file)
    if kind:
        return kind
    head = file.read(12)
    file.seek(0)
    if head[4:8] == b"ftyp" and head[8:12] in _HEIC_BRANDS:
        return "heic"
    if head[:5] == b"%PDF-":
        return "pdf"
    return None


@contextmanager
def _decoding():
    """What a decoder raises, as the upload's refusals; what the caller does with an image is not in here."""
    try:
        yield
    except _Refused:
        raise
    except Image.DecompressionBombError:
        raise _Refused(_too_many_pixels()) from None
    except Exception:
        raise _Refused(problem(422, "Unprocessable Content", "Filen kunde inte läsas. Den kan vara skadad.")) from None


def _each_page(data, room, handle, too_many):
    """handle(page) for each page as an RGB image, at PDF_DPI but at most PDF_MAX_SIDE pixels a side."""
    with _PDFIUM, _decoding():
        pdf = pypdfium2.PdfDocument(data)
    try:
        with _PDFIUM:
            count = len(pdf)
        if count > room:  # before any page is rendered
            raise _Refused(too_many())
        for index in range(count):
            with _PDFIUM, _decoding():  # shortcut: no time limit on rendering, pypdfium2 has none short of ctypes
                page = pdf[index]
                width, height = page.get_size()
                scale = min(PDF_DPI / 72, PDF_MAX_SIDE / max(width, height, 1))
                bitmap = page.render(scale=scale)
                image = bitmap.to_pil().convert("RGB")
                bitmap.close()
                page.close()
            try:
                handle(image)
            finally:
                image.close()
        return count
    finally:
        with _PDFIUM:
            pdf.close()


def _too_many_images():
    return problem(400, "Bad Request", f"Högst {MAX_FILES} bilder per inskick. En PDF räknas sida för sida.")


def _each_image(file, room, handle, too_many=None):
    """
    handle(image) for each of the file's images, RGB and turned upright as the phone saw it, a PDF page by page:
    one decoded image at a time, each closed before the next is decoded. Returns how many there were. More than
    `room` images is refused with the problem `too_many()` (the queue's own by default).
    """
    too_many = too_many or _too_many_images
    file.seek(0, os.SEEK_END)
    size = file.tell()
    file.seek(0)
    if size > MAX_FILE_SIZE:
        raise _Refused(problem(413, "Payload Too Large", "Filen är för stor. Max 25 MB."))
    kind = _kind(file)
    if kind is None:
        raise _Refused(problem(415, "Unsupported Media Type", "Otillåten filtyp. Bara JPEG, PNG, WebP, HEIC och PDF."))
    if kind == "pdf":
        return _each_page(file.read(), room, handle, too_many)
    if room < 1:
        raise _Refused(too_many())
    with _decoding():
        if kind == "webp" and _webp_pixels(file.read(30)) > MAX_PIXELS:
            raise _Refused(_too_many_pixels())
        file.seek(0)
        with Image.open(file) as source:
            if source.width * source.height > MAX_PIXELS:  # Image.open reads only the header
                raise _Refused(_too_many_pixels())
            source.load()
            try:
                image = ImageOps.exif_transpose(source)
            except (SyntaxError, struct.error, ValueError, TypeError, OSError):
                image = source  # damaged metadata, but the pixels have already been decoded
            if image.has_transparency_data:
                with image.convert("RGBA") as rgba:
                    image = Image.new("RGB", rgba.size, "white")
                    image.paste(rgba, mask=rgba)
            else:
                image = image.convert("RGB")
    try:
        handle(image)
    finally:
        image.close()
    return 1


def hold_photo(file, herd, sender, member, held, too_many, recheck=None, bind=None, **named):
    """
    One certificate photo (an image, or a PDF of one page) stored as a held `kontroll` item of `herd`, for the report's
    …/foto and the registration dialog's …/intygsfoto; `recheck()` runs in the transaction, before the item is made,
    and `bind(item, document)` after it (the rabbit page's photo, #532).
    Returns (item, documents); a refusal (_Refused, or the problem of `too_many`) removes what was stored.
    """
    encoded, stored = [], []

    def keep(image):
        encoded.append((inbox.jpeg_bytes(image), inbox.measure(image)))

    try:
        # shortcut: one certificate per photo, a PDF of one page; several pages wait for a flow of several documents
        _each_image(file, 1, keep, too_many)  # refused before page 2
        for data, quality in encoded:
            stored.append((*inbox.write_jpeg(data, "original"), quality))
        with DB_PROXY.atomic():
            if recheck is not None:
                recheck()
            item, documents = inbox.create_upload(
                sender,
                herd,
                None,
                stored,
                kind="kontroll",
                ref_type="individual",
                held=held,
                member=member,  # the person, so an erasure finds a held photo at once
                **named,
            )
            if bind is not None:
                bind(item, documents[0])
            return item, documents
    except BaseException:
        inbox.remove_files(path for path, _, _ in stored)
        raise


@inbox_bp.errorhandler(413)
def too_large(_exc):
    """A body over MAX_REQUEST (werkzeug's 413 is HTML) as problem+json."""
    return problem(
        413, "Payload Too Large", "Inskicket är för stort. Högst 50 MB allt som allt, skicka resten i ett nytt."
    )


@inbox_bp.errorhandler(429)
def rate_limited(exc):
    """The limiter's 429 as problem+json, as in admin.py."""
    return problem(429, "För många anrop", f"För många inskick: högst {exc.description}.", type="rate-limit-exceeded")


def certificate_upload_refusal():
    """Keep demo uploads out of production, also when the general access rules are off."""
    if settings.service.demo_instance:
        return None
    if request.cookies.get("sb_mode", "prod") != "prod":
        return problem(403, "Förbjudet", "Intyg från testmiljön får bara laddas upp i testmiljön.")
    if current_user.is_authenticated and not current_user.v2_promoted:
        return problem(403, "Förbjudet", NOT_PROMOTED)
    return None


# [Next.js] The parents written off a certificate, looked up before it is sent in (#786).
@inbox_bp.route("/inkorg/intygskontroll", methods=["GET"])
@json_login_required
def certificate_lookup():
    if (refused := certificate_upload_refusal()) is not None:
        return refused
    herd = Herd.get_or_none(Herd.herd == request.args.get("herd"))
    if herd is None:
        return problem(400, "Bad Request", "Välj besättning.")
    if not (inbox.works_in_queue(current_user) or herd.id in current_user.effective_herd_ids()):
        return problem(403, "Forbidden", "Du kan bara skicka in för dina egna besättningar.")
    sees = inbox_reconcile.View(current_user).sees  # no more than the rabbit pages show the account
    return jsonify({"rows": certificate_check.check(request.args, herd.genebank_id, sees)})


# [Next.js] Upload photos of certificates from the phone (docs/inkorg.md).
@inbox_bp.route("/inkorg/upload", methods=["POST"])
@json_login_required
# Only a stored upload counts: a refusal, also the 409 that asks to accept the warnings, spends nothing.
# A queue worker is exempt (Registrera kanin, #334): staff register from photos one certificate at a time.
@limiter.limit(
    "20 per hour",
    key_func=lambda: str(current_user.id),
    deduct_when=lambda response: response.status_code == 201,
    exempt_when=lambda: inbox.works_in_queue(current_user),
)
# Every request counts here, refused or not: a refused upload is decoded all the same.
@limiter.limit("60 per hour", key_func=lambda: str(current_user.id))
def upload():
    if (refused := certificate_upload_refusal()) is not None:
        return refused
    # Set before the body is read: the same limit as nginx's, so a larger upload never half reaches Flask.
    request.max_content_length = MAX_REQUEST
    herd = Herd.get_or_none(Herd.herd == request.form.get("herd"))
    if herd is None:
        return problem(400, "Bad Request", "Välj besättning.")
    if not (inbox.works_in_queue(current_user) or herd.id in current_user.effective_herd_ids()):
        return problem(403, "Forbidden", "Du kan bara skicka in för dina egna besättningar.")
    # take=1: the sender works the item herself (Registrera kanin), so it is hers from the start.
    take = request.form.get("take") in ("1", "true")
    if take and not inbox.can_handle(current_user, herd.genebank_id):
        return problem(403, "Forbidden", "Du arbetar inte i besättningens genbank, så du kan inte ta posten.")
    message = (request.form.get("message") or "").strip() or None
    if message and len(message) > MAX_MESSAGE:
        return problem(400, "Bad Request", f"Meddelandet får vara högst {MAX_MESSAGE} tecken.")
    files = [f for f in request.files.getlist("files") if f and f.filename]
    if not files:
        return problem(400, "Bad Request", "Ingen fil bifogad.")
    if len(files) > MAX_FILES:
        return _too_many_images()
    accepted = request.form.get("accept_warnings") in ("1", "true")
    try:
        transcribed = transcription.by_file(request.form.get("transcription"), len(files))
    except transcription.TranscriptionError as exc:
        return problem(400, "Bad Request", str(exc))
    if take and transcribed:  # the one who works the item fills the form herself
        return problem(400, "Bad Request", "Den som arbetar i inkorgen skriver inte av intyget här.")

    results, encoded, stored = [], [], []

    def keep(index, image):  # measured and encoded; written only once every file has been read
        quality = inbox.measure(image)
        page = sum(result["file"] == index for result in results) + 1
        results.append({"file": index, "page": page, "quality": quality, "warnings": inbox.warnings(quality)})
        encoded.append(inbox.jpeg_bytes(image))

    try:
        for index, file in enumerate(files):
            if _each_image(file, MAX_FILES - len(results), partial(keep, index)) == 1:
                results[-1]["page"] = None  # an image, or a PDF of one page
        if not accepted and any(result["warnings"] for result in results):
            detail = "Någon bild ser svårläst ut. Skicka igen med accept_warnings=1 för att spara den ändå."
            return problem(409, "Konflikt", detail, warnings=results)
        for data, result in zip(encoded, results, strict=True):
            stored.append((*inbox.write_jpeg(data, "original"), result["quality"]))
        with DB_PROXY.atomic():
            # who sent it, as of now: the report's "Ärenden" lists the herd's main member's uploads, never a grant's
            item, documents = inbox.create_upload(
                current_user,
                herd,
                message,
                stored,
                member=resolve_own_membership(current_user),
                notify_workers=not take,
                **({"transcribed": len(transcribed)} if transcribed else {}),
            )
            # one reading per file, kept on its first page (a PDF of several pages is one certificate)
            pages = {}
            for result, document in zip(results, documents, strict=True):
                pages.setdefault(result["file"], []).append(document)
            first = {index: file_pages[0] for index, file_pages in pages.items()}
            for index, reading in transcribed.items():
                if index not in first:  # a PDF with no page made no document
                    continue
                first[index].transcription_proposal = transcription.propose(reading, item)
                first[index].transcription = certificate_check.with_answers(
                    reading, item.genebank_id, inbox_reconcile.View(current_user).sees
                )
                first[index].save(only=[InboxDocument.transcription, InboxDocument.transcription_proposal])
            if take:
                inbox.take(item, current_user, over=False)
            else:
                inbox.follow_rabbit(item, list(pages.values()))  # by the sender's reading, before the receipt
                inbox.receipt(item, len(documents))
    except _Refused as refused:
        inbox.remove_files(path for path, _, _ in stored)
        return refused.response
    except BaseException:
        inbox.remove_files(path for path, _, _ in stored)
        raise
    for result, document in zip(results, documents, strict=True):
        result["id"] = document.id
    return jsonify({"item": inbox.items_json([item])[0], "documents": results}), 201


def _queue_worker(f):
    """After json_login_required: the queue is for admins, genebank managers and helpers, the whole of it."""

    @wraps(f)
    def decorated(*args, **kwargs):
        if not inbox.works_in_queue(current_user):
            return problem(
                403, "Åtkomst nekad", "Bara admin, genbanksansvarig och genbankshjälpare arbetar i inkorgen."
            )
        return f(*args, **kwargs)

    return decorated


def _locked(item_id, action):
    """
    action(item) on the item locked in one transaction; a refusal rolls it back (unless it keeps what was done
    before it) and becomes a problem.
    """
    try:
        with DB_PROXY.atomic():
            try:
                return action(inbox.lock_item(item_id))
            except inbox.InboxError as exc:
                if not exc.keep:
                    raise
                refused = exc
    except inbox.InboxError as exc:
        refused = exc
    return problem(refused.status, refused.title, refused.detail)


def _then_item(change):
    """An action that runs change(item) and answers with the item's list form."""

    def action(item):
        change(item)
        return jsonify(inbox.items_json([item])[0])

    return action


def _body():
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}


def _undo_signer():
    return URLSafeTimedSerializer(current_app.secret_key, salt="inkorg/angra/v1")


def _undo_token(receipts):
    return _undo_signer().dumps([current_user.id, receipts]) if receipts else None


def _then_assignment(change):
    def action(item):
        receipt = inbox.record_assignment(item, change)
        return jsonify(
            {**inbox.queue_items_json([item], current_user)[0], "undo": _undo_token([receipt] if receipt else [])}
        )

    return action


def _user_in_body():
    user_id = _body().get("user_id")
    if isinstance(user_id, bool) or not isinstance(user_id, int):
        return None
    return User.get_or_none(User.id == user_id)


def _next_row(query, ordering, after, newest, limit):
    """
    #742: the row after item `after` in the filtered list, and the offset of the page that holds it. `after` need not
    be in the list any more (just taken or closed): the list goes on from where it stood.
    """
    received = InboxItem.select(InboxItem.received_at).where(InboxItem.id == after).scalar()
    if received is None:
        return None
    key = Tuple(InboxItem.received_at, InboxItem.id)
    stood = Tuple(received, after)
    row = query.where(key < stood if newest else key > stood).order_by(*ordering).first()
    if row is None:
        return None
    first = Tuple(row.received_at, row.id)
    before = query.where(key > first if newest else key < first).count()
    return {"id": row.id, "offset": before // limit * limit}


GROUP_SHOWS = 5  # rows of a group before "Visa alla"; what waits or is a colleague's shows none


@snapshot_read()
def _grouped(query, scoped, args, newest, searched):
    """
    #743 `grouped=1`: the open items in `query` by what they ask of the reader, each group with its first rows. The
    row `after` (the open case) is always among them, and stays under `group` "nytt" while it is open: opening it
    read its news. `next_in_list` goes on from the group it stood in, also when it is closed or moved since. A list
    that is `searched` hides none of what it found. `next_untaken` is the oldest in "nya" of the items in `scoped`.
    """
    after, stood = args.get("after", type=int), args.get("group")
    every = inbox.open_items()
    fresh = inbox.news(every, current_user)
    group_of = inbox.queue_groups(every, current_user, fresh)
    needs_you = inbox.needs_you(group_of)  # as the menu's: the open item's news are read
    listed = set(query.where(InboxItem.state.in_(inbox.OPEN_STATES)).select(InboxItem.id).scalars())
    if stood == "nytt" and any(
        i.id == after
        and inbox.can_handle(current_user, i.genebank_id)
        and (i.assigned_to_id == current_user.id or inbox.has_answered(i, current_user))
        for i in every
    ):
        group_of[after] = "nytt"
    if stood not in inbox.GROUPS:
        stood = group_of.get(after)

    def place(item, group):
        return (
            inbox.GROUPS.index(group),
            (-1 if newest else 1) * item.received_at.timestamp(),
            item.id * (-1 if newest else 1),
        )

    in_scope = set(scoped.where(InboxItem.state.in_(inbox.OPEN_STATES)).select(InboxItem.id).scalars())
    free = sorted(
        (i for i in every if i.id != after and i.id in in_scope and group_of[i.id] == "nya"),
        key=lambda i: (i.received_at, i.id),
    )
    items = sorted((i for i in every if i.id in listed), key=lambda i: place(i, group_of[i.id]))
    next_in_list = None
    opened = InboxItem.get_or_none(InboxItem.id == after) if after else None
    if opened:  # the free ones after it, and from the oldest again when there is none
        free = [i for i in free if (i.received_at, i.id) > (opened.received_at, opened.id)] or free
    if opened and stood:
        rest = (i for i in items if i.id != after and place(i, group_of[i.id]) > place(opened, stood))
        if row := next(rest, None):
            next_in_list = {"id": row.id, "group": group_of[row.id]}
    whole = set(inbox.GROUPS if searched else args.get("show", "").split(","))
    groups, shown = [], []
    for name in inbox.GROUPS:
        rows = [i for i in items if group_of[i.id] == name]
        first = 0 if name in ("vantar", "andra") else GROUP_SHOWS
        some = rows if name in whole or after in {i.id for i in rows[first:]} else rows[:first]
        if rows:
            groups.append({"group": name, "count": len(rows), "shown": len(some)})
            shown += some
    return {
        "items": [{**row, "group": group_of[row["id"]]} for row in inbox.queue_items_json(shown, current_user, fresh)],
        "groups": groups,
        "needs_you": needs_you,
        "total": len(items),
        "next_in_list": next_in_list,
        "next_untaken": [i.id for i in free[: 1 if after else 2]],
    }


# [Next.js] Counts for the four tabs follow the genebank scope, even when the displayed list is filtered.
@inbox_bp.route("/inkorg", methods=["GET"])
@json_login_required
@_queue_worker
def queue():
    args = request.args
    mine = sorted(set(current_user.is_manager or []) | set(current_user.is_helper or []))
    scope = args.get("scope") or ("alla" if current_user.is_admin else "mina")
    if scope not in ("mina", "alla"):
        return problem(400, "Bad Request", "scope är mina eller alla.")
    # a report photo held (inbox.PURPOSE) is no work until it is sent, a notice's, or a rabbit's (bind_report_photo)
    query = InboxItem.select().where(inbox.queued())
    if scope == "mina":  # a narrower view only: anyone in the queue may still open any item
        query = query.where(InboxItem.genebank.in_(mine) | InboxItem.genebank.is_null(True))
    scoped, open_item = query, InboxItem.state.in_(inbox.OPEN_STATES)
    modes = {
        "nya": open_item & InboxItem.assigned_to.is_null(True),
        "mina": open_item & (InboxItem.assigned_to == current_user.id),
        "oppna": open_item,
        "klara": InboxItem.state.in_(inbox.CLOSED_STATES),
    }
    mode, order = args.get("mode"), args.get("order", "oldest")
    if mode is not None and mode not in modes:
        return problem(400, "Bad Request", "Okänd inkorgsvy.")
    if order not in ("oldest", "newest"):
        return problem(400, "Bad Request", "order är oldest eller newest.")
    totals = query.select(*(fn.COUNT(InboxItem.id).filter(expr) for expr in modes.values())).tuples().get()
    oldest = (InboxItem.received_at, InboxItem.id)
    untaken = query.select(InboxItem.id).where(modes["nya"]).order_by(*oldest)
    others = untaken
    if "after" in args:
        after = args.get("after", type=int)
        if after is None or after < 1:
            return problem(400, "Bad Request", "after ska vara ett positivt ärende-id.")
        received = InboxItem.select(InboxItem.received_at).where(InboxItem.id == after).scalar()
        if received is not None:
            untaken = untaken.where(
                (InboxItem.received_at > received) | ((InboxItem.received_at == received) & (InboxItem.id > after))
            )
    next_untaken = list(untaken.limit(1 if "after" in args else 2).scalars())
    if "after" in args and not next_untaken:  # #742: the free ones are all older: start over
        next_untaken = list(others.where(InboxItem.id != after).limit(1).scalars())
    if args.get("mine") in ("1", "true"):
        query = query.where(InboxItem.assigned_to == current_user.id)
    if args.get("untaken") in ("1", "true"):
        query = query.where(InboxItem.assigned_to.is_null(True))
    for name, column in (("assigned_to", InboxItem.assigned_to), ("genebank_id", InboxItem.genebank)):
        if name in args:
            value = args.get(name, type=int)
            if value is None:
                return problem(400, "Bad Request", f"{name} ska vara ett heltal.")
            query = query.where(column == value)
    if args.get("herd"):
        query = query.where(InboxItem.herd.in_(Herd.select(Herd.id).where(Herd.herd == args["herd"])))
    if prefix := args.get("herd_prefix", "").strip().upper():
        matching = Herd.select(Herd.id).where(Herd.herd.startswith(prefix))
        query = query.where(InboxItem.herd.in_(matching))
    if args.get("kind"):
        query = query.where(InboxItem.kind == args["kind"])
    if args.get("bought") == "1":  # #258: the cases behind the annual report's "Köp anmält"
        asked = SaleRequest.select(SaleRequest.inbox_item_id).where(  # a case the buyer's request was sent from
            SaleRequest.state == "vantar", SaleRequest.inbox_item_id.is_null(False)
        )
        query = query.where(
            InboxItem.ref_type.in_((purchase_notice.KIND, sale_request.KIND))
            | InboxItem.id.in_(asked)
            | ((InboxItem.kind == "upload") & InboxItem.ref_data.contains_all("number", "from_herd", "date"))
        )
    if args.get("paper_entry") == "1":
        query = query.where(inbox.paper_entry_filter(current_user.id))
    common = {
        "mode_counts": dict(zip(modes, totals, strict=True)),
        "next_untaken": next_untaken,
        "interpretation": interpreter.status(),
        "scope": scope,
        "my_genebanks": mine,
    }
    if args.get("grouped") == "1":
        searched = bool(args.get("herd") or prefix or args.get("bought") == "1" or "assigned_to" in args)
        return jsonify({**common, **_grouped(query, scoped, args, order == "newest", searched)})
    counts = dict(query.select(InboxItem.state, fn.COUNT(InboxItem.id)).group_by(InboxItem.state).tuples())
    if mode:
        query = query.where(modes[mode])
    if args.get("state") != "alla" and (args.get("state") or not mode):
        states = args["state"].split(",") if args.get("state") else list(inbox.OPEN_STATES)
        if set(states) - set(inbox.OPEN_STATES + inbox.CLOSED_STATES):
            return problem(400, "Bad Request", "Okänt läge.")
        query = query.where(InboxItem.state.in_(states))
    limit = min(max(args.get("limit", 50, type=int) or 50, 1), 200)
    offset = max(args.get("offset", 0, type=int) or 0, 0)
    ordering = tuple(column.desc() for column in oldest) if order == "newest" else oldest
    items = list(query.order_by(*ordering).limit(limit).offset(offset))
    after = args.get("after", type=int)
    next_in_list = _next_row(query, ordering, after, order == "newest", limit) if after else None
    return jsonify(
        {
            "items": inbox.queue_items_json(items, current_user),
            "total": query.count(),
            "counts": counts,
            "next_in_list": next_in_list,
            **common,
        }
    )


# [Next.js] Who the person pickers offer: every active admin, manager and helper, by name only.
@inbox_bp.route("/inkorg/handlaggare", methods=["GET"])
@json_login_required
@_queue_worker
def handlers():
    return jsonify({"people": inbox.handlers()})


# [Next.js] One item with its documents and history; opening it is logged and reads its notices.
@inbox_bp.route("/inkorg/<int:item_id>", methods=["GET"])
@json_login_required
@_queue_worker
def item_detail(item_id):
    item = InboxItem.get_or_none(InboxItem.id == item_id)
    if item is None:
        return problem(404, "Hittades inte", "Posten finns inte.")
    try:
        with DB_PROXY.atomic():
            notice = item.ref_type == purchase_notice.KIND
            selling = sale_request.waits_for_seller(item)
            if selling:  # #374: with the request's other items, in the queue's order
                sale_request.lock_for_open(item)
            if notice or selling:
                # locked before the opening's event, whose FK takes KEY SHARE: two first openings would then both
                # wait for the other's to close it; held through the closing
                item = inbox.lock_item(item.id)
            if notice:  # a sent upload (S7) is closed by the report view or its worker, not under the worker's hands
                purchase_notice.close_registered([item])  # a purchase notice whose transfer is registered closes itself
            if selling:  # #374: a sale the seller registered the ordinary way answers the item's request, or escalation
                sale_request.settle_item(item)
            inbox.open_item(item, current_user)  # last: the answer settled just now is shown, so it is read (#743)
    except inbox.InboxError as exc:  # the purge took it meanwhile
        return problem(exc.status, exc.title, exc.detail)
    return _locked(item.id, _shown)


def _shown(item):
    """The item's detail, read under its lock as a move takes it (#506): its genebank and proposals are one."""
    detail = inbox.item_detail(item, current_user)
    detail["waits_for_sales"] = sale_request.waits_for_sales(item)  # its handler asks for the next meanwhile
    if item.ref_type == sale_request.KIND:  # why it came: in sale_request, for those who work its genebank only
        detail["ref_data"] = None
    if inbox.can_handle(current_user, item.genebank_id):  # the register's holder, as _suggested shows the breeder
        held = sale_request.held_elsewhere(item, item.documents, current_user)
        bound = {d.id: inbox.bound_rabbit(d) for d in item.documents if d.individual_id is None}
        numbers = dict(
            Individual.select(Individual.id, Individual.number)
            .where(Individual.id.in_([b for b in bound.values() if b is not None]))
            .tuples()
        )
        for document in detail["documents"]:
            document["held_elsewhere"] = held.get(document["id"])
            # #602: the rabbit sold or asked for through a document saved as none (a digital certificate, …/overlat)
            document["sold_individual"] = numbers.get(bound.get(document["id"]))
        refused = {d.id for d in item.documents if sale_request.name_refused(item, d)}
        for document in detail["documents"]:
            document["name_refused"] = document["id"] in refused
        detail["purchase_holder"] = sale_request.purchase_holder(item)
        colleagues = sale_request.from_colleague(item)  # #701: nothing bought is assumed
        for document in detail["documents"]:
            document["from_colleague"] = document["id"] in colleagues
        missing = inbox.sales_missing(item)  # #602: the item does not close before its sales
        detail["sale_missing"] = (
            {
                "document": missing[0][0].id,
                "number": missing[0][1].number,
                "herd": missing[0][2].herd,
                "rabbits": [
                    {"document": document.id, "number": rabbit.number, "herd": holder.herd}
                    for document, rabbit, holder in missing
                ],
            }
            if missing
            else None
        )
        if item.ref_type == sale_request.KIND:  # #374 step 3: the request genbanksansvarig answers here
            detail["sale_request"] = sale_request.escalation_json(item, current_user)
    return jsonify(detail)


# [Next.js] The rabbit's active sales, for the sale panel: does the proof show a sale already registered, and
# has that sale its buyer outside the association? A yes or no only, never a name (ADR-0016).
@inbox_bp.route("/inkorg/<int:item_id>/kanin/<number>/forsaljningar", methods=["GET"])
@json_login_required
@_queue_worker
def rabbit_sales(item_id, number):
    item = InboxItem.get_or_none(InboxItem.id == item_id)
    individual = da.get_individual(number, current_user.uuid) if item is not None else None
    if individual is None:
        return problem(404, "Hittades inte", "Posten eller kaninen finns inte.")
    return jsonify({"sales": inbox.active_sales(individual["id"])})


@inbox_bp.route("/inkorg/<int:item_id>/ta", methods=["POST"])
@json_login_required
@_queue_worker
def take(item_id):
    body = _body()
    expected = body if {"assigned_to", "assigned_at"} & body.keys() else None  # "Arbeta vidare" sends it
    paper_entry = body.get("paper_entry") is True
    change = partial(inbox.take, user=current_user, over=False, expected=expected, paper_entry=paper_entry)
    return _locked(item_id, _then_assignment(change))


@inbox_bp.route("/inkorg/<int:item_id>/ta-over", methods=["POST", "PUT"])
@json_login_required
@_queue_worker
def take_over(item_id):
    expected = _body() if request.method == "PUT" else None
    return _locked(item_id, _then_assignment(lambda item: inbox.take(item, current_user, over=True, expected=expected)))


@inbox_bp.route("/inkorg/<int:item_id>/slapp", methods=["POST"])
@json_login_required
@_queue_worker
def release(item_id):
    return _locked(item_id, _then_assignment(lambda item: inbox.release(item, current_user)))


# [Next.js] "Välj besättning": the handler gives an item without a herd one of its sender's herds.
@inbox_bp.route("/inkorg/<int:item_id>/besattning", methods=["POST"])
@json_login_required
@_queue_worker
def choose_herd(item_id):
    number = _body().get("herd")
    return _locked(item_id, _then_item(lambda item: inbox.choose_herd(item, current_user, number)))


# [Next.js] #506 "Flytta till …": the item moves to the genebank its rabbit belongs to.
@inbox_bp.route("/inkorg/<int:item_id>/genbank", methods=["POST"])
@json_login_required
@_queue_worker
def move_item(item_id):
    genebank_id = _body().get("genebank_id")
    return _locked(item_id, _then_item(lambda item: inbox.move_item(item, current_user, genebank_id)))


def _moved(move):
    """move() in one transaction; answers with the list form of the item the answer now lies in."""
    try:
        with DB_PROXY.atomic():
            return jsonify(inbox.items_json([move()])[0])
    except inbox.InboxError as exc:
        return problem(exc.status, exc.title, exc.detail)


# [Next.js] #412 "Flytta svaret till ärende …": a mail that is an answer in another item, and its undo.
@inbox_bp.route("/inkorg/<int:item_id>/flytta-svar", methods=["POST"])
@json_login_required
@_queue_worker
def move_answer(item_id):
    to = _body().get("to")
    return _moved(lambda: inbox_move_answer.move(item_id, to, current_user))


@inbox_bp.route("/inkorg/<int:item_id>/angra-flytt", methods=["POST"])
@json_login_required
@_queue_worker
def undo_moved_answer(item_id):
    event = _body().get("event")
    return _moved(lambda: inbox_move_answer.undo(item_id, event, current_user))


@inbox_bp.route("/inkorg/<int:item_id>/tilldela", methods=["POST"])
@json_login_required
@_queue_worker
def assign(item_id):
    to = _user_in_body()
    if to is None:
        return problem(400, "Bad Request", "Ange user_id för den som ska få posten.")
    body = _body()  # an old tab sends no assignment to compare
    expected = body if {"assigned_to", "assigned_at"} & body.keys() else None
    return _locked(item_id, _then_assignment(lambda item: inbox.assign(item, current_user, to, expected=expected)))


@inbox_bp.route("/inkorg/tilldela", methods=["GET"])
@json_login_required
@_queue_worker
def preview_assignment():
    if not inbox.manages(current_user, None):
        return problem(403, "Åtkomst nekad", "Bara genbanksansvarig och admin kan tilldela ärenden.")
    number, handler = request.args.get("herd", "").strip().upper(), request.args.get("from_user", type=int)
    if (number and handler) or not (number or handler):
        return problem(400, "Bad Request", "Ange antingen besättningsnummer eller from_user.")
    herd = Herd.get_or_none(Herd.herd == number) if number else None
    try:
        if handler:
            items = list(inbox.items_of(handler, current_user))
        else:
            items = list(inbox.herd_items(herd, current_user)) if herd else []
    except inbox.InboxError as exc:
        return problem(exc.status, exc.title, exc.detail)
    return jsonify({**inbox.assignment_preview(items), "can_take": inbox.can_take(items)})


# [Next.js] Every open item of a herd, or of a handler who is away (#743), to one handler.
@inbox_bp.route("/inkorg/tilldela", methods=["POST"])
@json_login_required
@_queue_worker
def assign_herd():
    body = _body()
    number, handler = body.get("herd"), body.get("from_user")
    to = _user_in_body()
    herd = Herd.get_or_none(Herd.herd == number.strip().upper()) if isinstance(number, str) else None
    if to is None or (herd is None if handler is None else number is not None or type(handler) is not int):
        return problem(400, "Bad Request", "Ange antingen herd (besättningsnummer) eller from_user, och user_id.")
    try:
        with DB_PROXY.atomic():
            query = inbox.herd_items(herd, current_user) if herd else inbox.items_of(handler, current_user)
            revision = body.get("revision")
            if not isinstance(revision, str) or not revision.strip():
                raise inbox.InboxError(400, "Ange revision från förhandsvisningen.")
            items = list(query.for_update())
            if revision != inbox.assignment_revision(items):
                raise inbox.InboxError(409, "Ärendena har ändrats. Titta på dem igen innan du tilldelar.")
            change = partial(inbox.assign, by=current_user, to=to)
            receipts = [inbox.record_assignment(item, change) for item in items]
    except inbox.InboxError as exc:
        return problem(exc.status, exc.title, exc.detail)
    return jsonify({"assigned": [item.id for item in items], "undo": _undo_token(receipts)})


@inbox_bp.route("/inkorg/angra", methods=["POST"])
@json_login_required
@_queue_worker
def undo_assignment():
    token = _body().get("undo")
    if not isinstance(token, str):
        return problem(400, "Bad Request", "Ange vilken tilldelning som ska ångras.")
    try:
        user_id, receipts = _undo_signer().loads(token, max_age=300)
    except SignatureExpired:
        return problem(409, "Konflikt", "Tiden för att ångra har gått ut.")
    except BadData:
        return problem(400, "Bad Request", "Ogiltig begäran om att ångra.")
    if current_user.id != user_id:
        return problem(403, "Åtkomst nekad", "Du kan bara ångra din egen ändring.")
    try:
        with DB_PROXY.atomic():
            result = inbox.undo_assignments(receipts, current_user)
    except inbox.InboxError as exc:
        return problem(exc.status, exc.title, exc.detail)
    return jsonify(result)


def _numbers(value):
    """A list of rabbit numbers as sent, or None for anything else."""
    return value if isinstance(value, list) and all(isinstance(n, str) for n in value) else None


@inbox_bp.route("/inkorg/<int:item_id>/lage", methods=["POST"])
@json_login_required
@_queue_worker
def change_state(item_id):
    body = _body()

    def change(item):
        inbox.change_state(
            item,
            current_user,
            body.get("state"),
            note=body.get("note"),
            duplicate_of=body.get("duplicate_of"),
            without_sale=_numbers(body.get("without_sale")),
        )

    return _locked(item_id, _then_item(change))


# [Next.js] An internal note on the item (#403).
@inbox_bp.route("/inkorg/<int:item_id>/anteckning", methods=["POST"])
@json_login_required
@_queue_worker
def add_note(item_id):
    body = _body()

    def change(item):
        inbox.add_note(
            item,
            current_user,
            body.get("text"),
            body.get("about"),
            ask=body.get("ask"),
            answers=body.get("answers"),
        )

    return _locked(item_id, _then_item(change))


# [Next.js] "Påminn mig" (#743): {"on": "YYYY-MM-DD"}, or null for no reminder, with what the page showed.
@inbox_bp.route("/inkorg/<int:item_id>/paminnelse", methods=["PUT"])
@json_login_required
@_queue_worker
def set_follow_up(item_id):
    body = _body()
    if "on" not in body:
        return problem(400, "Bad Request", "Ange dagen i on, eller null för ingen påminnelse.")
    return _locked(item_id, _then_item(lambda item: inbox.set_follow_up(item, current_user, body["on"], expected=body)))


@inbox_bp.route("/inkorg/<int:item_id>/dokument/<int:document_id>", methods=["PATCH"])
@json_login_required
@_queue_worker
def update_document(item_id, document_id):
    body = _body()

    def action(item):
        document = inbox.document_of(item, document_id)
        inbox.update_document(item, document, current_user, body)
        return jsonify(
            {"item": inbox.items_json([item])[0], "document": inbox.documents_json([document], user=current_user)[0]}
        )

    return _locked(item_id, action)


# [Next.js] "Tolka igen": the certificate waits for the image reading again, after a turn.
@inbox_bp.route("/inkorg/<int:item_id>/dokument/<int:document_id>/tolka-igen", methods=["POST"])
@json_login_required
@_queue_worker
def reinterpret(item_id, document_id):
    def action(item):
        document = inbox.document_of(item, document_id)
        inbox.reinterpret(item, document, current_user)
        return jsonify(
            {"item": inbox.items_json([item])[0], "document": inbox.documents_json([document], user=current_user)[0]}
        )

    return _locked(item_id, action)


# [Next.js] "Hitta pappret": how far the photo is tilted and where the paper lies. It changes nothing. With
# "straighten" (the masking step, where the angle is fixed) the tilt is not looked for: the paper at that angle.
# "rotation" is the turn the view shows: the paper is found in the stored one, so another is refused.
@inbox_bp.route("/inkorg/<int:item_id>/dokument/<int:document_id>/hitta-pappret", methods=["POST"])
@json_login_required
@_queue_worker
def find_paper(item_id, document_id):
    body = _body()
    straighten, rotation = body.get("straighten"), body.get("rotation")
    try:
        item = InboxItem.get_or_none(InboxItem.id == item_id)
        if item is None:
            raise inbox.InboxError(404, "Posten finns inte.")
        inbox.require_handler(item, current_user)
        document = inbox.document_of(item, document_id)
        if document.original_path is None:
            raise inbox.InboxError(409, "Originalet är raderat.")
        if straighten is not None:
            straighten = inbox._straighten(straighten)  # pylint: disable=protected-access  # as PATCH takes it
        # pylint: disable-next=protected-access
        if rotation is not None and inbox._rotation(rotation) != document.rotation:
            raise inbox.InboxError(409, "Fotot visas inte med den sparade vridningen. Ladda om sidan och sök igen.")
        try:  # no transaction and no lock while the photo is looked at
            found = inbox_paper.find_paper(inbox.private_path(document.original_path), document.rotation, straighten)
        except FileNotFoundError:  # erased meanwhile
            raise inbox.InboxError(409, "Originalet är raderat.") from None
    except inbox.InboxError as exc:
        return problem(exc.status, exc.title, exc.detail)
    return jsonify(found)


# [Next.js] A report photo compared with its rabbit (4b): "Stämmer" or "Rättat" is logged, the masking closes it.
@inbox_bp.route("/inkorg/<int:item_id>/dokument/<int:document_id>/kontrollerad", methods=["POST"])
@json_login_required
@_queue_worker
def check_report_photo(item_id, document_id):
    def action(item):
        document = inbox.document_of(item, document_id)
        body = _body()
        inbox.check_report_photo(
            item,
            document,
            current_user,
            body.get("outcome"),
            body.get("seen_correction"),
            body.get("seen_individual_id"),
        )
        return jsonify(
            {"item": inbox.items_json([item])[0], "document": inbox.documents_json([document], True, current_user)[0]}
        )

    return _locked(item_id, action)


# [Next.js] The reconciliation table: what the handler typed off the certificate beside the registry, recomputed as
# she types. A read: no lock, nothing written. Only for those who work the item's genebank; it searches the genebank
# the rabbit's number names, and another than the item's only for one who works it (#600). An item without a
# genebank takes a manager.
@inbox_bp.route("/inkorg/<int:item_id>/dokument/<int:document_id>/avstamning", methods=["POST"])
@json_login_required
@_queue_worker
@limiter.limit("600 per minute", key_func=lambda: str(current_user.id))  # a request as the handler pauses typing
def reconcile_document(item_id, document_id):
    user = User.get_by_id(current_user.id)
    item = InboxItem.get_or_none(InboxItem.id == item_id)
    try:
        if item is None:
            raise inbox.InboxError(404, "Posten finns inte.")
        if item.genebank_id is None and not inbox.manages(user, None):
            raise inbox.InboxError(403, "En post utan genbank stäms av av admin eller genbanksansvarig.")
        inbox.require_worker_of(item, user)
        document = inbox.document_of(item, document_id)
    except inbox.InboxError as exc:
        return problem(exc.status, exc.title, exc.detail)
    return jsonify(inbox_reconcile.reconcile(item, document, _body(), user))


# [Next.js] "Mina inskick": the user's own uploads, in plain words.
@inbox_bp.route("/inkorg/mina-inskick", methods=["GET"])
@json_login_required
def my_uploads():
    return jsonify({"items": inbox.my_uploads(current_user)})


# [Next.js] A text from the sender on an open item of theirs (#528), shown to the handler as an answer.
@inbox_bp.route("/inkorg/mina-inskick/<int:item_id>/kommentar", methods=["POST"])
@json_login_required
@limiter.limit("30 per hour", key_func=lambda: str(current_user.id))
def comment_on_upload(item_id):
    def action(item):
        inbox.comment(item, current_user, _body().get("text"), MAX_MESSAGE)
        return jsonify({"ok": True}), 201

    return _locked(item_id, action)


# [Next.js] The page "Mina inskick" was opened: the user's "klar" notices are read. A POST of its own, so a link
# to the list (a GET, which a browser follows with the session cookie) changes nothing.
@inbox_bp.route("/inkorg/mina-inskick/sedda", methods=["POST"])
@json_login_required
def uploads_seen():
    with DB_PROXY.atomic():
        return jsonify({"read": inbox.uploads_seen(current_user)})


@inbox_bp.route("/inkorg/notiser", methods=["GET"])
@json_login_required
def notices():
    limit = min(max(request.args.get("limit", 50, type=int) or 50, 1), 200)
    offset = max(request.args.get("offset", 0, type=int) or 0, 0)
    unread_only = request.args.get("unread") in ("1", "true")
    rows = inbox.notices_json(current_user, unread_only=unread_only, limit=limit, offset=offset)
    return jsonify({"notices": rows, "unread": inbox.unread_count(current_user)})


# [Next.js] The menu's counter, and whether to show the queue at all.
@inbox_bp.route("/inkorg/notiser/antal", methods=["GET"])
@json_login_required
def notice_count():
    return jsonify({"unread": inbox.unread_count(current_user), "works_in_queue": inbox.works_in_queue(current_user)})


# [Next.js] The number at Inkorg in the menu (#743), as at the top of the list. Its own route: refused as the queue is.
@inbox_bp.route("/inkorg/behover-dig", methods=["GET"])
@json_login_required
@_queue_worker
def needs_you_count():
    return jsonify({"needs_you": inbox.needs_you(inbox.queue_groups(inbox.open_items(), current_user))})


@inbox_bp.route("/inkorg/notiser/las", methods=["POST"])
@json_login_required
def read_notices():
    body = _body()
    ids = body.get("ids")
    if body.get("all") is True:
        ids = None
    elif not (isinstance(ids, list) and all(isinstance(i, int) and not isinstance(i, bool) for i in ids)):
        return problem(400, "Bad Request", 'Ange "ids": [id, …] eller "all": true.')
    return jsonify({"read": inbox.mark_read(current_user, ids), "unread": inbox.unread_count(current_user)})


@inbox_bp.route("/inkorg/notiser/installning", methods=["GET", "PUT"])
@json_login_required
def notice_setting():
    if request.method == "PUT":
        enabled = _body().get("mail_enabled")
        if not isinstance(enabled, bool):
            return problem(400, "Bad Request", "mail_enabled är true eller false.")
        inbox.set_mail_enabled(current_user, enabled)
    return jsonify({"mail_enabled": inbox.mail_enabled(current_user)})


# What a certificate shows, as POST /v2/individual takes it (docs/inkorg.md lists which field is which).
REGISTRATION_FIELDS = (
    "breeding_id",
    "mother",
    "father",
    "birth_date",
    "breed_date",
    "litter_size",
    "litter_size6w",
    "position",
    "paper_number",
    "paper_certificate",
    "resolution",
    "sex",
    "color",
    "name",
    "color_note",
    "eye_color",
    "claw_color",
    "belly_color",
    "hair_notes",
    "rex",
    "mark_dead",
)
_REFUSED_AS_FORBIDDEN = {"Forbidden", AssignPaperCertificate(None).denied().envelope["message"]}


# The request field a refusal is about, from its wording (the registration's own messages) and title; the
# UI places an error by `field` first.
_FIELD_BY_DETAIL = (
    (re.compile(r"^Välj mor och far|^Modern "), "mother"),
    (re.compile(r"^Fadern "), "father"),
    (re.compile(r"^Välj kön"), "sex"),
    (re.compile(r"levande vid 6 veckor|litter_size6w|^Kullen har \d+ levande", re.I), "litter_size6w"),
    (re.compile(r"antal födda|^Kullen har (\d+ födda|redan \d+ kaniner)", re.I), "litter_size"),
    (re.compile(r"^Födelsedatum"), "birth_date"),
    (re.compile(r"^name must"), "name"),
    # before the certificate's: these name the certificate number too
    (
        re.compile(
            r"^Individnumret börjar med besättningen|^Det här är intygsnumret"
            r"|^Individnumret ska skrivas|numret på intyget är"
        ),
        "paper_number",
    ),
    (
        re.compile(
            r"intygsnumret|Intygsnummer krävs|paper_certificate|certificate already exists|^Ser inte ut som ett intyg",
            re.I,
        ),
        "paper_certificate",
    ),
    (re.compile(r"färg|color", re.I), "color"),
    (re.compile(r"^Kaninen finns inte"), "individual"),
)
_FIELD_BY_TITLE = {"number_conflict": "paper_number", "too_young": "birth_date", "litter_order_conflict": "birth_date"}


def _field_of(title, detail):
    if title in _FIELD_BY_TITLE:
        return _FIELD_BY_TITLE[title]
    if title == "Ogiltig försäljning":
        return "date" if re.search("datum", detail, re.I) else "herd"
    if title == "Conflict":
        return "paper_certificate" if re.search("certificate number", detail, re.I) else None
    return next((field for pattern, field in _FIELD_BY_DETAIL if pattern.search(detail)), None)


def _placed(response):
    """A problem response with `field` added where the request field it concerns is known: the refusal's own
    `field` stays, else it is read from the title and wording."""
    body, status, headers = response
    problem_body = body.get_json()
    if "field" not in problem_body and (field := _field_of(problem_body["title"], problem_body["detail"])):
        problem_body["field"] = field
    return jsonify(problem_body), status, headers


def _command_problem(exc):
    """A refusal from the write commands or herd-tracking, as v2's PATCH answers it."""
    if isinstance(exc, HerdTrackingError):
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)
    if not isinstance(exc, IndividualRefused):
        return problem(400, "Ogiltig begäran", str(exc))
    envelope, message = exc.envelope, exc.envelope.get("message")
    if "problem_status" in envelope:
        extra = {k: v for k, v in envelope.items() if k not in ("status", "message", "problem_status", "title")}
        return problem(envelope["problem_status"], envelope["title"], message, **extra)
    if message == "Individual not found":
        return problem(404, "Hittades inte", message)
    if message in _REFUSED_AS_FORBIDDEN:
        return problem(403, "Åtkomst nekad", message)
    return problem(400, "Ogiltig begäran", message, **{k: v for k, v in envelope.items() if k == "must_mark_dead"})


def _live_individual(number):
    individual = (
        Individual.get_or_none((Individual.number == number) & not_voided()) if isinstance(number, str) else None
    )
    if individual is None:
        raise inbox.InboxError(404, "Kaninen finns inte i Stamboken.")
    return individual


def _missing_from_paper(body, kept=()):
    """
    What the queue asks for beyond POST /v2/individual, as "Registrera kanin" does (Jonas 2026-11-27): both counts
    (the colour and the sex are checked by the registration). A certificate that cannot be read is not saved with
    gaps: the handler finds the details first. A count in `kept` is the litter's (#787). The refusal, or None.
    """

    def count(key):
        value = body.get(key)
        return value if isinstance(value, int) and not isinstance(value, bool) else None

    if "litter_size" not in kept and not (count("litter_size") or 0) >= 1:
        return "Ange antal födda (minst 1)."
    if "litter_size6w" not in kept and not (count("litter_size6w") or 0) >= 1:
        return "Ange antal levande vid 6 veckor (minst 1)."
    # an existing litter's counts are not checked by registration
    if not kept and body["litter_size6w"] > body["litter_size"]:
        return LITTER_SIZE6W_ABOVE_BORN
    return None


def _as_on_paper(form, individual, kept=()):
    """
    After registration, in its transaction (a refusal rolls it back), what registration does not hold the paper to:
    an existing litter's counts must be the paper's (`form`, None for one that is not held to it), or those the
    handler saw and let stand (`kept`, #787). Raises the refusal.
    """
    litter = Breeding.get_by_id(individual.breeding_id)  # locked by registration
    now = {"litter_size": litter.litter_size, "litter_size6w": litter.litter_size6w}
    if litter.litter_size6w_preliminary:
        now["litter_size6w"] = None  # nothing confirmed to let stand
    if changed := [inbox_reconcile.LABELS[key] for key in kept if str(now[key]) != str(kept[key])]:
        raise inbox.InboxError(409, CHANGED_FOR.format(" och ".join(changed)))
    born, alive = form["litter_size"], form["litter_size6w"]
    if born is not None and litter.litter_size != born:
        raise inbox.InboxError(400, f"Kullen har {litter.litter_size} födda i Stamboken.")
    # Registration writes the paper's count alive where the litter had none or a preliminary one: one it keeps was
    # confirmed, and must be the paper's.
    if alive is not None and litter.litter_size6w != alive:
        raise inbox.InboxError(400, f"Kullen har {litter.litter_size6w} levande efter 6 veckor i Stamboken.")


def _require_not_this_rabbit(form):
    """
    #826: a rabbit of the litter the form names has the paper's number, in any spelling: it is this rabbit, so nothing
    is saved and no other number is offered. A holder in another litter, or in one that cannot be told, is left to the
    number check, which asks: two certificates do carry the same number.
    """
    paper, born, mother = (form.get(key) for key in ("paper_number", "birth_date", "mother"))
    for holder in rabbits_numbered(paper) if isinstance(paper, str) else ():
        litter = holder.breeding
        if litter is None or litter.mother is None or str(litter.birth_date) != born:
            continue
        genebank = holder.origin_herd.genebank_id
        if number_key(litter.mother.number, genebank) == number_key(mother, genebank):
            number = paper.strip().upper()
            wrote = f", men pappret skriver {number}" if holder.number != number else ""
            text = f"{holder.number} finns redan i Stamboken{wrote}. Jämför med fotot."
            raise _Refused(problem(409, "Conflict", text, field="paper_number"))


CHANGED_FOR = "Stamboken har ändrats för {} sedan du valde. Ladda om sidan."


def _register_new(body, user, grant, item, wrong, kept):
    """
    A new rabbit from the certificate, as POST /v2/individual registers it, with a paper certificate; without it when
    the paper is `wrong` (#870). `kept`: the litter's counts the handler let stand over the paper's (#787).
    """
    if refused := inbox_reconcile.not_a_certificate(body.get("paper_certificate")):
        raise inbox.InboxError(400, refused)
    if missing := _missing_from_paper(body, kept):
        raise inbox.InboxError(400, missing)
    form = {key: body[key] for key in REGISTRATION_FIELDS if key in body} | dict.fromkeys(kept)
    if "litter_size" in wrong and "litter_size6w" not in kept:
        form["litter_size6w"] = None  # a paper with the wrong count born confirms no count alive
    form.update(inbox_reconcile.paper_texts(form))  # #762: stored and listed without the spaces typed around them
    form["certificate_type"] = "paper"
    _require_not_this_rabbit(form)
    try:
        inbox.check_kit_litter(item, form)
        registered = register_rabbit(
            current_user,
            lambda herd: may_register(current_user, herd) or grant.allows(user, herd),
            source={"kind": "inkorg", "item": grant.item_id},
            grant=grant,
            paper_waits=bool(wrong),
            **registration_args(form),
        )
    except RosterActionError as exc:
        raise _Refused(problem(exc.status, exc.title, exc.detail, **exc.extra)) from exc
    individual = registered.individual
    if "paper_number" in wrong and individual.number != body["resolution"]["expected_number"]:
        # the paper's fits by now: it is not wrong
        raise inbox.InboxError(409, CHANGED_FOR.format(inbox_reconcile.LABELS["paper_number"]))
    _as_on_paper(form, individual, kept)
    birth = HerdTracking.get((HerdTracking.individual == individual.id) & (HerdTracking.kind == "BIRTH"))
    grant.trace(birth.operation_id)
    # The rabbit as saved, its litter's counts included: registration answered before _as_on_paper checked them.
    answer = registration_response(registered, individual.certificate, None)
    answer["marked_dead"] = registered.marked_dead  # for the preview and the event (_save)
    return {**answer, "individual": Individual.get_by_id(individual.id).as_dict()}, individual


def _same_number(paper_number, individual):
    """The stored number exactly: G1-25012 and G1-2512 parse alike but are different rabbits."""
    return re.sub(r"\s", "", paper_number).upper() == individual.number.upper()


def _require_kept_count(individual, seen):
    """The count at six weeks the handler let stand is still the litter's, read under its lock."""
    try:
        lock_individual_for_edit(individual.id)
    except HerdTrackingError as exc:  # its litter changed since it was read
        raise _Refused(_command_problem(exc)) from None
    litter = (
        Breeding.select().join(Individual, on=Individual.breeding == Breeding.id).where(Individual.id == individual.id)
    ).first()
    if litter is None or litter.litter_size6w_preliminary or str(litter.litter_size6w) != str(seen):
        raise inbox.InboxError(409, "Stamboken har ändrats för Levande efter 6 veckor sedan du valde. Ladda om sidan.")


def _confirm_counts(body, individual, user, grant):
    """
    #516: the counts the form shows for a rabbit whose litter lacks them (none, or a preliminary one) are the
    paper's: confirmed on the litter before the certificate, by the same command and rights as everywhere
    (ConfirmLitterSize). A litter that has them keeps them: there the form only compares.
    """
    alive, born = body.get("litter_size6w"), body.get("litter_size")
    if (seen := (body.get("registry_kept") or {}).get("litter_size6w")) is not None:
        _require_kept_count(individual, seen)  # the paper's count was rejected: never confirmed
        return None
    litter = Breeding.get_or_none(Breeding.id == individual.breeding_id) if individual.breeding_id else None
    if litter is None or litter.mother_id is None or not _is_count(alive):
        return None
    # only a first certificate needs the litter's counts (validate_first_certificate: a roster litter)
    if individual.certificate or individual.digital_certificate or not (litter.litter_number and litter.birth_date):
        return None
    if not (litter.litter_size6w is None or litter.litter_size6w_preliminary):
        return None
    if not inbox.may_publish(user, individual, grant):  # the litter's own counts are not told to one who may not write
        return None  # the certificate's command refuses her
    if born is not None and not _is_count(born):
        raise inbox.InboxError(400, "Antal födda (litter_size) är ett heltal.")
    # A litter with a preliminary count saved before the form carried counts, so what the paper says only
    # replaces it when it fits; otherwise the form compares as it did and the certificate is saved.
    preliminary = litter.litter_size6w is not None
    if born is not None and litter.litter_size is not None and born != litter.litter_size:
        if preliminary:
            return None
        raise inbox.InboxError(400, f"Kullen har {litter.litter_size} födda i Stamboken.")
    try:
        confirm_litter_size(
            user,
            litter.id,
            alive,
            grant=grant,
            litter_size=born if litter.litter_size is None else None,
            only_if_missing=True,  # re-checked under the litter's lock: a count confirmed meanwhile stays
        )
    except (IndividualRefused, HerdTrackingError) as exc:
        if preliminary:
            return None
        raise _Refused(_command_problem(exc)) from None
    return alive


def _mark_dead(body, individual, user, grant):
    """
    #931: before a first certificate, the kits too many in the kullista, as the form told them. As _confirm_counts,
    nothing of the litter is told to one who may not write on the rabbit: the command refuses her.
    """
    if individual.certificate or individual.digital_certificate or individual.breeding_id is None:
        return None
    if not inbox.may_publish(user, individual, grant):
        return None
    try:
        lock_individual_for_edit(individual.id)
        litter = Breeding.get_by_id(Individual.get_by_id(individual.id).breeding_id)
        marked, told = roster_deaths.settle(litter, body.get("mark_dead"))
    except HerdTrackingError as exc:  # its litter changed since it was read
        raise _Refused(_command_problem(exc)) from None
    except RosterActionError as exc:
        if exc.status == 422:  # as the certificate's own refusal (_command_problem)
            raise _Refused(problem(400, "Ogiltig begäran", exc.title, **exc.extra)) from None
        raise _Refused(problem(exc.status, exc.title, exc.detail, **exc.extra)) from None
    roster_deaths.log_marked(individual, litter, user, marked, told)
    return told


def _is_count(value):
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


class _TraceOnly:
    """
    The inbox grant's trace without its role: a name is changed with the user's own roles, which go by herd id
    (User.can_edit goes by herd code, which the other genebank may have too).
    """

    def __init__(self, grant):
        self.grant = grant

    def roles(self, user, individual):
        return frozenset()

    def roles_in(self, user, herd):
        return frozenset()

    def record(self, ctx):
        for row in ctx.log_rows:
            copy.copy(self.grant).trace(row["operation_id"])


OTHER_COMPARED = "{number} är en annan kanin än den du jämförde med. Ladda om sidan."


def _write_paper(individual, change, texts, body, user, grant):
    """
    What the certificate's save writes on the rabbit beside the certificate: the values the handler chose to change
    (#701, #729), and the free texts the paper has where Stamboken has none. The rabbit page's command and its rule
    for who (#368), not the grant's: the grant only traces it. The body's `compared_rabbit` is the id the rows were
    compared with: an answer given for another rabbit is refused (#809). Its `registry_kept` are the registry values the
    handler let stand. Called with the rabbit locked. Returns the rabbit and {field: (before, after)}.
    """
    seen_rabbit, kept = body.get("compared_rabbit"), body.get("registry_kept") or {}
    if kept and body.get("compared") is not None and seen_rabbit != individual.id:
        raise inbox.InboxError(409, OTHER_COMPARED.format(number=individual.number))
    rabbit, chosen = change or (individual.id, {})
    if rabbit != individual.id:
        raise inbox.InboxError(409, f"{individual.number} är en annan kanin än när du valde. Ladda om sidan.")
    current = Individual.get_by_id(individual.id)
    may = bool(chosen or texts) and inbox_reconcile.may_edit(user, current)
    written = {}
    for key, (seen, new) in chosen.items():
        label = inbox_reconcile.LABELS[key].lower()
        if not may:
            raise inbox.InboxError(403, f"Du får inte ändra {inbox_reconcile.THE[key]} på {individual.number}.")
        was = inbox_reconcile.paper_text(current, key)
        if was != seen.strip():
            raise inbox.InboxError(409, f"Stamboken har ändrats för {label} sedan du valde. Ladda om sidan.")
        inbox_reconcile.check_length(key, new)
        written[key] = (was, new)
    for key, new in texts.items():
        was = inbox_reconcile.paper_text(current, key)
        if key in chosen:
            continue
        # a kept value is read again, now that the rabbit is locked; any other was filled in by another since
        if key in kept and str(kept[key]) == was:
            continue
        if key not in kept and was and inbox_reconcile.same_text(was, new):
            continue
        if was or key in kept:
            label = inbox_reconcile.LABELS[key].lower()
            raise inbox.InboxError(409, f"Stamboken har ändrats för {label} sedan du valde. Ladda om sidan.")
        if may:  # without the right the paper's text is left, as the row said
            if seen_rabbit != individual.id:  # the number has passed to another rabbit since the table was compared
                raise inbox.InboxError(409, OTHER_COMPARED.format(number=individual.number))
            inbox_reconcile.check_length(key, new)
            written[key] = ("", new)
    if not written:
        return current, written
    values = {key: new for key, (_, new) in written.items()}
    try:
        execute(user, individual.id, lambda ctx: [EditDescription(values)], grant=_TraceOnly(grant))
    except (IndividualRefused, HerdTrackingError, ValueError) as exc:
        raise _Refused(_command_problem(exc)) from None
    return Individual.get_by_id(individual.id), written


def _require_free_number(certificate, individual, user):
    """The checks AssignPaperCertificate makes of the number, for a certificate saved as wrong (#870)."""
    if refused := inbox_reconcile.not_a_certificate(certificate):
        raise inbox.InboxError(400, refused)
    taken = Individual.select().where(has_certificate(certificate), Individual.id != individual.id).exists()
    held = wrong_certificate.holder_of(certificate, Individual.id != individual.id)
    if taken or held:
        said = None if taken else wrong_certificate.held_by(held, certificate, user)
        raise inbox.InboxError(409, said or f"Intygsnumret {certificate} finns redan på en annan kanin.")


def _assign_certificate(body, user, grant, document, change=None, texts=None, wrong=None):
    """
    The paper certificate on a rabbit already in Stamboken (AssignPaperCertificate), and what _write_paper adds: only
    that when the paper is `wrong` (#870).
    """
    individual = _live_individual(body.get("individual"))
    if not inbox.can_handle(user, individual.origin_herd.genebank_id):  # a number not_worked cannot read (#600)
        raise inbox.InboxError(404, "Kaninen finns inte i Stamboken.")
    inbox.require_same_rabbit(document, individual)
    certificate, paper_number = body.get("paper_certificate"), body.get("paper_number")
    if not isinstance(certificate, str) or not certificate.strip() or len(certificate) > 20:
        raise inbox.InboxError(400, "Ange intygsnumret (paper_certificate), högst 20 tecken.")
    if parse_number(paper_number) is None:
        raise inbox.InboxError(400, paper_number_problem(paper_number, certificate))
    if is_certificate_number(paper_number, certificate) and not _same_number(paper_number, individual):
        raise inbox.InboxError(400, CERTIFICATE_AS_NUMBER)
    if (individual.certificate or individual.digital_certificate) and not _same_number(paper_number, individual):
        # A certified rabbit's number is never checked by the command (_verify_number): the paper must be its own.
        raise inbox.InboxError(409, f"Intyget gäller {individual.number}, men numret på intyget är {paper_number}.")
    linked = individual.certificate == certificate.strip() and not inbox_reconcile.placeholder(individual.certificate)
    if linked or wrong:
        # A photo of the certificate the rabbit already has: nothing is written, the document is linked so its copy
        # can go on the rabbit. A helper may link in her genebank too (Jonas 2026-11-26). Under the rabbit's lock, so
        # a rename or a new certificate cannot slip in before the link is saved.
        try:
            if not lock_individual_for_edit(individual.id):
                raise inbox.InboxError(404, "Kaninen finns inte i Stamboken.")
        except HerdTrackingError as exc:  # its litter changed since it was read
            raise _Refused(_command_problem(exc)) from None
        individual = Individual.get_or_none((Individual.id == individual.id) & not_voided())
        if individual is None:
            raise inbox.InboxError(404, "Kaninen finns inte i Stamboken.")
        if not wrong and individual.certificate != certificate.strip():
            raise inbox.InboxError(409, f"{individual.number} har ändrats. Öppna posten igen och spara på nytt.")
        if not inbox.may_publish(user, individual, grant):
            raise inbox.InboxError(403, f"Du får inte lägga intyg på {individual.number}.")
        if not linked:  # wrong: its number is not put in, but is held back for this rabbit
            _require_free_number(certificate.strip(), individual, user)
        if "paper_number" not in (wrong or {}) and not _same_number(paper_number, individual):
            raise inbox.InboxError(
                409,
                f"Intyget {certificate.strip()} gäller {individual.number}, men numret på intyget är {paper_number}.",
            )
        individual, written = _write_paper(individual, change, texts or {}, body, user, grant)
        return {"individual": individual.as_dict(), "written": written}, individual
    if refused := inbox_reconcile.not_a_certificate(certificate):  # a rabbit's own of an older form is linked above
        raise inbox.InboxError(400, refused)
    litter = Breeding.get_or_none(Breeding.id == individual.breeding_id) if individual.breeding_id else None
    born_missing = litter is not None and litter.litter_size is None
    confirmed = _confirm_counts(body, individual, user, grant)
    marked_dead = _mark_dead(body, individual, user, grant)
    try:
        execute(
            user,
            individual.id,
            lambda ctx: [AssignPaperCertificate(certificate.strip(), paper_number, corrected=True)],
            grant=grant,
        )
    except (IndividualRefused, HerdTrackingError, ValueError) as exc:
        raise _Refused(_command_problem(exc)) from None
    if not grant.traced:  # nothing written, so no trace: the document stays unlinked
        raise inbox.InboxError(409, f"Ingen ändring: {individual.number} har redan intyget {certificate.strip()}.")
    individual = Individual.get_by_id(individual.id)
    # The paper must be this rabbit's, also where the litter check could not tell (no litter number) or the rabbit
    # was renumbered before the command's lock: the error rolls the certificate back.
    if not _same_number(paper_number, individual):
        raise inbox.InboxError(409, f"Intyget gäller {individual.number}, men numret på intyget är {paper_number}.")
    # after the check that the certificate itself wrote something
    individual, written = _write_paper(individual, change, texts or {}, body, user, grant)
    result = {"individual": individual.as_dict(), "written": written, "marked_dead": marked_dead}
    if confirmed is not None:
        result["litter_size6w_confirmed"] = confirmed  # the preview tells it (_written)
        if born_missing and body.get("litter_size") is not None:
            result["litter_size_added"] = body["litter_size"]
    return result, individual


def _with_item(body_and_individual, item, document):
    body, _ = body_and_individual
    return {
        **body,
        "item": inbox.items_json([item])[0],
        "document": inbox.documents_json([document], user=current_user)[0],
    }


def _save(item_id, document_id, body, user):
    """
    The save of a certificate document, in the caller's transaction: (result, item, document, grant). Raises the
    refusal (_Refused, InboxError).
    """
    action = body.get("action")
    item = inbox.lock_kit_for_registration(item_id) if action == "ny_kanin" else inbox.lock_item(item_id)
    document = inbox.document_of(item, document_id)
    inbox.require_saving(item, document, user)
    # #870: a wrong certificate is saved again when Stamboken was what had to be corrected
    again = action == "pappersintyg" and inbox.waits_for_paper(document)
    if document.doc_type != "intyg" or (document.individual_id is not None and not again):
        raise inbox.InboxError(409, "Bara ett intyg som inte är sparat än kan sparas.")
    inbox.require_current_undo(item, document, body.get("seen_undo"))
    if again:
        inbox.require_seen_wrong(document, body.get("seen_wrong"))
    inbox.require_seen_letter(item, document, body.get("seen_new_paper_asked"))
    grant = inbox.InboxGrant(item, user, document)
    number = body.get("individual" if action == "pappersintyg" else "paper_number")
    if refused := inbox_reconcile.not_worked(item, number, user):  # never whether a rabbit there has it (#600)
        raise inbox.InboxError(403, refused)
    _require_paper(document, body, user)
    kept, change, texts, wrong, parents, before = [], None, {}, {}, {}, set()
    if action in ("ny_kanin", "pappersintyg"):  # before anything is written; an older body has no `compared`
        compared = body.get("compared")
        if action == "pappersintyg":
            seen = body.get("seen_wrong_before")
            before = inbox.wrong_before(_live_individual(number))
            if before - {key for key in (seen if isinstance(seen, list) else ()) if isinstance(key, str)}:
                raise inbox.InboxError(409, inbox.SAVED_AS_WRONG)  # since the comparison the form shows
            if before:
                inbox_reconcile.require_compared(item, document, before, compared, number, user)
            change = inbox_reconcile.registry_change(compared, body.get("registry_changed"))
            texts = inbox_reconcile.paper_texts(compared)
        else:
            registered = inbox_reconcile.with_registered_parents(
                {} if compared is None else compared, body, item.genebank_id, user
            )
            compared = compared if compared is None else registered
        kept = inbox_reconcile.kept_rows(
            item,
            document,
            compared,
            body.get("registry_kept"),
            number,
            user,
            written=tuple(change[1]) if change else (),
            new=action == "ny_kanin",
        )
        wrong = inbox_reconcile.paper_wrong(compared, body.get("paper_wrong"), kept, body.get("registry_kept"))
        if action == "ny_kanin":
            wrong |= inbox_reconcile.number_wrong(body)
            # #874: kept apart, for `compared` has the parents it is registered with
            parents = inbox_reconcile.parents_wrong(item, document, registered, body.get("parents_read"), number)
            wrong |= parents
        elif again and isinstance(paper := body.get("paper_number"), str):
            # #787: the same photo again, still with the wrong number: its certificate number may have been misread
            if re.sub(r"\s", "", paper).upper() == inbox.other_number(document, document.individual):
                wrong["paper_number"] = document.saved_number
        # no one can look: a certificate is never saved as right so, and of a wrong one only the number is corrected
        if not wrong and document.original_path is None:
            raise inbox.InboxError(409, inbox.ORIGINAL_GONE)
    # the registry's born count stands: _confirm_counts must not hold the paper's to it
    if action == "pappersintyg" and "litter_size" in kept:
        body = {**body, "litter_size": None}
    if action == "ny_kanin":
        inbox.require_same_rabbit(document)  # a rabbit sold through the document is not a new one
        counts = {key: body["registry_kept"][key] for key in inbox_reconcile.COUNTS if key in kept}
        result = _register_new(body, user, grant, item, wrong, counts)
    elif action == "pappersintyg":
        result = _assign_certificate(body, user, grant, document, change, texts, wrong)
    else:
        raise inbox.InboxError(400, 'action är "ny_kanin" eller "pappersintyg".')
    # read again under the rabbit's lock: another case may have saved a wrong one meanwhile
    if action == "pappersintyg" and inbox.wrong_before(result[1]) - before:
        raise inbox.InboxError(409, inbox.SAVED_AS_WRONG)
    if action == "pappersintyg" and (
        other := wrong_certificate.other_paper(document, result[1], body["paper_certificate"])
    ):
        raise inbox.InboxError(409, other)
    if wrong:  # the preview tells it (_written)
        result = {**result[0], "paper_wrong": wrong}, result[1]
    written = result[0].get("written") or {}
    marked_dead = result[0].get("marked_dead")  # the preview tells it (_written)
    unreached = inbox.tell_breeder(item, user, result[1], action) if marked_dead else None
    inbox.saved(
        item,
        document,
        user,
        result[1],
        action,
        body.get("paper_number"),
        registry_kept=kept,
        paper_wrong=wrong,
        renamed=written["name"][1] if "name" in written else None,
        texts_written=[key for key in written if key != "name"],
        on_paper={**inbox_reconcile.held_back(body), **parents} if wrong else None,
        original_gone=bool(before) and not wrong and body.get("original_gone") is True,
        marked_dead=marked_dead and marked_dead["count"],
        breeder_unreached=unreached,
    )
    if not wrong:
        inbox.replace_wrong_papers(item, document)
    if action == "ny_kanin" and "sale" in body:
        _sell_bought(item, document, user, result[1], body["sale"], grant)
        result = {**result[0], "individual": Individual.get_by_id(result[1].id).as_dict()}, result[1]  # in the buyer's
    return result, item, document, grant


SALE_DATE = "Ange säljdatum, ÅÅÅÅ-MM-DD."
NO_BUYER = "Ärendet har ingen besättning att sälja till."
SHOW_BUYER = "Ange besättningen som formuläret visar som köpare."
BUYER_CHANGED = "Ärendets besättning har ändrats. Ladda om sidan."
NOT_HERE = "Försäljningen registreras inte från det här ärendet."


def _sell_bought(item, document, user, individual, sale, grant):
    """
    #602: a buyer's certificate of a rabbit born in another herd. "Ny kanin" registers the rabbit's sale to the item's
    herd in the same save, so that a refused sale saves no rabbit either.
    """
    date = sale.get("date") if isinstance(sale, dict) else None
    try:
        datetime.date.fromisoformat(date)
    except (TypeError, ValueError):
        raise _Refused(problem(400, "Ogiltig försäljning", SALE_DATE, field="sale")) from None
    if item.herd_id is None:
        raise _Refused(problem(400, "Ogiltig försäljning", NO_BUYER, field="sale"))
    if not isinstance(sale.get("buyer"), str):
        raise _Refused(problem(400, "Ogiltig försäljning", SHOW_BUYER, field="sale"))
    if sale["buyer"] != item.herd.herd:  # the herd the form showed: changed since in another tab (Codex 2026-12-18)
        raise _Refused(problem(409, "Ogiltig försäljning", BUYER_CHANGED, field="sale"))
    if not sale_request._askable(item, document):  # pylint: disable=protected-access  # as …/forsaljningsbegaran
        raise _Refused(problem(400, "Ogiltig försäljning", NOT_HERE, field="sale"))
    try:
        lock_individual_for_edit(individual.id)
        row = _sell(user, individual, item.herd.herd, date, None, grant, field="sale")
    except (IndividualRefused, HerdTrackingError) as exc:
        raise _Refused(_command_problem(exc)) from None
    inbox.transferred(item, document, user, individual, row)


def _require_paper(document, body, user):
    certificate = body.get("paper_certificate")
    holder = digital_holder(certificate)
    if (holder is None or not holder.voided) and (marked := inbox_reconcile.digital_format(document)) is not None:
        raise inbox.InboxError(409, marked)
    if holder is not None:
        # A printed digital certificate is never a paper one: AssignPaperCertificate would replace it (IR-20).
        raise inbox.InboxError(409, inbox_reconcile.digital_photo(inbox_reconcile.View(user), certificate, holder))


# [Next.js] Save what a certificate shows: a new rabbit, or the paper certificate on one that exists.
@inbox_bp.route("/inkorg/<int:item_id>/dokument/<int:document_id>/spara", methods=["POST"])
@json_login_required
@_queue_worker
def save_document(item_id, document_id):
    body, user = _body(), User.get_by_id(current_user.id)
    try:
        with DB_PROXY.atomic():
            result, item, document, _ = _save(item_id, document_id, body, user)
            answer = _with_item(result, item, document)
    except _Refused as refused:
        return _placed(refused.response)
    except inbox.InboxError as exc:
        return _placed(problem(exc.status, exc.title, exc.detail))
    _invalidate(result[1])
    return jsonify(answer), 201 if body.get("action") == "ny_kanin" else 200


class _Trial(Exception):
    """Raised inside the trial's transaction, so that everything it wrote is rolled back."""


DOCUMENT_ROUTE = "/inkorg/<int:item_id>/dokument/<int:document_id>"


@registration_undo_v2_bp.post(DOCUMENT_ROUTE + "/angra")
@inbox_bp.post(DOCUMENT_ROUTE + "/angra")
@json_login_required
@_queue_worker
def undo_document_registration(item_id, document_id):
    body, user = _body(), User.get_by_id(current_user.id)
    if not isinstance(body.get("number"), str):
        return problem(400, "Ogiltig begäran", "Ange kaninens nummer.", field="number")
    try:
        with DB_PROXY.atomic():
            grant = inbox.DocumentRegistrationGrant(
                item_id, document_id, body.get("individual_id"), user, require_original=True
            )
            rabbit = grant.document.individual
            result = undo_registration(
                user, rabbit.id, shown_number=body["number"], reason=body.get("reason"), grant=grant, item=grant.item
            )
            item, document = grant.item, grant.document
            operation = IndividualCommand.get(individual=rabbit, command="UndoRegistration")
            grant.trace(operation.operation_id)
            copies = result.pop("copies")
            document = inbox.document_of(item, document_id)  # the undo released it
            answer = _with_item((result, rabbit), item, document)
    except (inbox.InboxError, RosterActionError) as exc:
        return _placed(problem(exc.status, exc.title, exc.detail, **getattr(exc, "extra", {})))
    inbox_purge.remove_originals(copies, folder="inkorg/kopia")
    _invalidate(rabbit)
    return jsonify(answer)


def _correct_document(item_id, document_id, *, trial=False):
    body, user = _body(), User.get_by_id(current_user.id)
    try:
        with DB_PROXY.atomic():
            if trial:
                DB_PROXY.execute_sql("SET LOCAL lock_timeout = '2s'")
            grant = inbox.DocumentRegistrationGrant(item_id, document_id, body.get("individual_id"), user)
            values = body.get("values")
            if not isinstance(values, dict) or values.get("certificate_type", "paper") != "paper":
                raise inbox.InboxError(400, "Ange uppgifterna på pappersintyget.")
            if missing := _missing_from_paper(values):
                raise inbox.InboxError(400, missing)
            _require_paper(grant.document, values, user)  # the inbox explains a revoked number before registration
            certificate = values.get("paper_certificate")
            certificate = certificate.strip() if isinstance(certificate, str) else certificate
            stored = Individual.get_or_none(Individual.id == grant.document.individual_id)
            if certificate != (stored and stored.certificate) and (
                refused := inbox_reconcile.not_a_certificate(certificate)
            ):
                raise inbox.InboxError(400, refused)  # one of an older form, left as it is, may stay (#600)

            def check_paper(row):
                _require_paper(grant.document, values, user)
                _as_on_paper(values, row)

            registered = correct_registration(
                user,
                grant.document.individual_id,
                {**values, "certificate_type": "paper"},
                shown=body.get("shown"),
                reason=body.get("reason"),
                grant=grant,
                item=grant.item,
                check=check_paper,
            )
            item = grant.item
            rabbit = registered.individual
            correction = posts_of(rabbit.id)[-1]
            grant.trace(correction.operation_id)
            # Only this document was read again alongside its paper. A separate photo keeps its own reading.
            InboxDocument.update(
                saved_number=correction.after["paper_number"], saved_certificate=rabbit.certificate
            ).where(InboxDocument.id == document_id).execute()
            inbox.close_if_done(item, user)
            if trial:
                raise _Trial([f"Registreringen rättas till {rabbit.number} med pappersintyg {rabbit.certificate}."])
            document = inbox.document_of(item, document_id)  # the command may have cleared its check
            answer = _with_item((registration_response(registered, rabbit.certificate, None), rabbit), item, document)
    except _Trial as done:
        return jsonify({"plan": done.args[0], "refused": False})
    except (inbox.InboxError, RosterActionError) as exc:
        refused = problem(exc.status, exc.title, exc.detail, **getattr(exc, "extra", {}))
        return jsonify(_refusal(refused[0].get_json(), "ny_kanin")) if trial else _placed(refused)
    except OperationalError as exc:
        if not trial or not _lock_timeout(exc):
            raise
        return jsonify({"plan": [], "refused": False, "busy": True})
    _invalidate(rabbit)
    return jsonify(answer)


@registration_undo_v2_bp.post(DOCUMENT_ROUTE + "/ratta")
@inbox_bp.post(DOCUMENT_ROUTE + "/ratta")
@json_login_required
@_queue_worker
def correct_document_registration(item_id, document_id):
    return _correct_document(item_id, document_id)


@registration_undo_v2_bp.post(DOCUMENT_ROUTE + "/provratta")
@inbox_bp.post(DOCUMENT_ROUTE + "/provratta")
@json_login_required
@_queue_worker
@limiter.limit("600 per minute", key_func=lambda: str(current_user.id))
def try_correct_document_registration(item_id, document_id):
    return _correct_document(item_id, document_id, trial=True)


def _lock_timeout(exc):
    return any(isinstance(e, LockNotAvailable) for e in (exc, exc.__cause__, exc.__context__))


# What Spara leaves the document waiting for (docs/inkorg.md, "Spara det intyget visar").
AFTER_SAVE_SOLD = (
    "Efter Spara visas fotot igen: dölj säljare och köpare och bekräfta maskningen, så läggs en kopia av intyget på "
    "kaninens sida."
)
AFTER_SAVE = f"{AFTER_SAVE_SOLD} Visar intyget en försäljning registrerar du den också där."
# #870: the paper is wrong
WARNED = "Kaninens sida får en varning tills intyget är rättat."
AFTER_SAVE_WRONG = "Ärendet står kvar. Efter Spara skriver du till uppfödaren om ett rättat intyg."


# [Next.js] What Spara would write, in words: the save itself, run and rolled back (Jonas 2026-11-30: "vad är det
# som kommer hända när jag trycker på vidare"). Same body as …/spara; nothing is kept, no cache is rebuilt.
@inbox_bp.route("/inkorg/<int:item_id>/dokument/<int:document_id>/provspara", methods=["POST"])
@json_login_required
@_queue_worker
@limiter.limit("600 per minute", key_func=lambda: str(current_user.id))  # asked as the handler pauses typing
def try_save(item_id, document_id):
    body, user = _body(), User.get_by_id(current_user.id)
    try:
        with DB_PROXY.atomic():
            # A trial never waits long behind another write: it would hold the item, and the herd's litters, meanwhile.
            DB_PROXY.execute_sql("SET LOCAL lock_timeout = '2s'")
            before = _certificates_before(body)
            result, item, document, grant = _save(item_id, document_id, roster_deaths.trial(body), user)
            # #931: what the plan tells of the kullista, which Spara sends back: marked only as it was told
            told = {"mark_dead": result[0]["marked_dead"]} if result[0].get("marked_dead") else {}
            raise _Trial(_written(body, result, before, grant, user, item, document), told)
    except _Trial as trial:
        return jsonify({"plan": trial.args[0], "refused": False, **trial.args[1]})
    except _Refused as refused:
        return jsonify(_refusal(refused.response[0].get_json(), body.get("action")))
    except inbox.InboxError as exc:
        return jsonify(_refusal({"title": exc.title, "detail": exc.detail}, body.get("action")))
    except OperationalError as exc:
        # Only the lock timeout (someone else writes in the herd right now) is busy; any other error is the 500 it is.
        if not _lock_timeout(exc):
            raise
        return jsonify({"plan": [], "refused": False, "busy": True})


def _certificates_before(body):
    """A paper certificate's rabbit before the trial: its paper and digital certificate, or None."""
    number = body.get("individual")
    rabbit = (
        body.get("action") == "pappersintyg"
        and isinstance(number, str)
        and Individual.get_or_none((Individual.number == number) & not_voided())
    )
    return (rabbit.certificate, rabbit.digital_certificate) if rabbit else None


def _refusal(answer, action):
    """
    A refusal of the trial: the number dialog Spara opens for a new rabbit, or the save's own refusal (`problem`, for
    the form to word as it words Spara's).
    """
    if answer.get("title") == "number_conflict" and action == "ny_kanin":
        given = answer.get("stamboken_number")
        if given and given != answer.get("paper_number"):
            line = f"Individnumret på pappret är inte det Stamboken ger. Stamboken ger {given}."
        else:  # the same number: the conflict is another (a certificate number taken, a sibling without one)
            line = "Pappret och Stamboken stämmer inte överens."
        return {"plan": [f"{line} När du sparar öppnas rutan där du väljer."], "refused": True}
    told = {"mark_dead": answer["mark_dead"]} if "mark_dead" in answer else {}  # #931: the kits to choose from
    return {"plan": [], "refused": True, "problem": {key: answer.get(key) for key in ("title", "detail")}, **told}


def _written(body, result, before, grant, user, item, document):
    """What the trial wrote, read back before the rollback; a parent the user may not read is not named."""
    view = inbox_reconcile.View(user)
    rabbit = Individual.get_by_id(result[1].id)
    if body.get("action") == "pappersintyg":
        old, digital = before or (None, None)  # renumbered between the look and the save's lock
        written = result[0].get("written") or {}
        wrong = result[0].get("paper_wrong") or {}
        if wrong:
            lines = [f"{rabbit.number} får inte intyget och fotot nu. De läggs in när intyget är rättat."]
        elif not grant.traced:
            same = f"{rabbit.number} har redan intyget {old}."
            if not written:
                lines = [f"{same} Inget ändras på kaninen, men fotot kopplas till den."]
            else:  # written on the rabbit, and traced apart (_TraceOnly)
                lines = [f"{same} Fotot kopplas till den."]
        elif digital is not None:
            lines = [f"{rabbit.number} får pappersintyget {rabbit.certificate}, som ersätter det digitala intyget."]
        elif inbox_reconcile.placeholder(old):  # the old registry's "no certificate" (#600)
            lines = [f"{rabbit.number} får pappersintyget {rabbit.certificate}. Det ersätter platshållaren {old}."]
        elif old:
            lines = [f"{rabbit.number} har intyg {old} i Stamboken. Det ersätts av {rabbit.certificate}."]
        else:
            lines = [f"{rabbit.number} får pappersintyget {rabbit.certificate}."]
        counts = result[0].get("litter_size6w_confirmed")
        if counts is not None:
            lines.append(f"Kullens antal vid 6 veckor blir {counts} och gäller också syskonens intyg.")
        compared_only = "Namn, kön"
        born = result[0].get("litter_size_added")
        if born is not None:
            lines.append(f"Kullens antal födda blir {born}.")
        if marked_dead := result[0].get("marked_dead"):
            lines.append(marked_dead["text"])
        for key, (seen, new) in written.items():  # #701, #729: the save took it, so it did change
            if seen:
                lines.append(f"{inbox_reconcile.THE[key].capitalize()} ändras från {seen} till {new}.")
            else:
                lines.append(inbox_reconcile.added(key, new))
        lines += _marked_wrong(wrong)
        if not inbox_reconcile.may_edit(user, rabbit):  # #729: typed, but not the handler's to write
            for key in inbox_reconcile.paper_texts(body.get("compared")):
                if not inbox_reconcile.paper_text(rabbit, key):
                    lines.append(f"{inbox_reconcile.THE[key].capitalize()} sparas inte: du får inte ändra kaninen.")
        if "name" in written:
            compared_only = "Kön"
        rest = f"{compared_only}, färg, kull och föräldrar jämförs bara. De ändras inte på kaninen."
        warned = [WARNED] if wrong and wrong_certificate.warning(rabbit) else []
        return [*lines, rest, *warned, AFTER_SAVE_WRONG if wrong else AFTER_SAVE]
    litter = Breeding.get_by_id(rabbit.breeding_id)
    father, mother = (view.number(parent) for parent in (litter.father, litter.mother))
    parents = f"far {father}, mor {mother}, född {litter.birth_date}"
    herd = litter.breeding_herd_id.herd
    named = (
        f"kull {litter.litter_number} år {litter.birth_date:%Y} i {herd}"
        if litter.litter_number
        else f"kullen i {herd}"
    )
    if result[0]["breeding"]["created"]:
        where = f"En ny kull skapas, {named}: {parents}. Parningsdatum blir {litter.breed_date}."
    else:
        where = f"Kaninen läggs i {named}: {parents}. Ingen ny kull skapas."
    sold = body.get("sale")
    if waits := result[0].get("paper_wrong") or {}:
        registered = f"Kaninen registreras som {rabbit.number}. Intyget läggs in när det är rättat."
    else:
        registered = f"Kaninen registreras som {rabbit.number} med pappersintyg {rabbit.certificate}."
    return [
        registered,
        *_marked_wrong(waits),
        *_saved_on_rabbit(rabbit),
        *_hand_typed(document, body.get("paper_number")),
        where,
        f"Kullen har sedan {litter.litter_size} födda. Antalet levande efter 6 veckor är inte bekräftat."
        if litter.litter_size6w is None or litter.litter_size6w_preliminary
        else f"Kullen har sedan {litter.litter_size} födda och {litter.litter_size6w} levande efter 6 veckor.",
        *([marked_dead["text"]] if (marked_dead := result[0].get("marked_dead")) else []),
        *([f"Försäljningen till {item.herd.herd} registreras med datum {sold['date']}."] if sold else []),
        *([WARNED] if wrong_certificate.warning(rabbit) else []),
        AFTER_SAVE_WRONG if waits else AFTER_SAVE_SOLD if sold else AFTER_SAVE,
    ]


def _marked_wrong(wrong):
    """#809: the rows marked as wrong on the paper, and nothing changed."""
    said = {key: {"female": "hona", "male": "hane"}.get(v, v) if key == "sex" else v for key, v in wrong.items()}
    return [
        f"{inbox_reconcile.LABELS[key]} markeras som fel på intyget: där står {value}. Stamboken ändras inte."
        for key, value in said.items()
    ]


def _saved_on_rabbit(rabbit):
    """#762: what the form puts on a new rabbit, read back from the trial's rabbit: what was saved, not sent."""
    values = {
        "name": rabbit.name,
        "sex": {"female": "hona", "male": "hane"}.get(rabbit.sex),
        "color": rabbit.color.name if rabbit.color_id else None,
        **{key: getattr(rabbit, key) for key in inbox_reconcile.PAPER_TEXTS},
        "rex": "rex" if rabbit.rex else "normal",
    }
    return [inbox_reconcile.added(key, value) for key, value in values.items() if value]


def _hand_typed(document, number):
    """
    #602: the paper's number, when neither the reading nor the sender wrote it: typed by hand, so checked against
    the paper. Stamboken's number
    chosen in the number dialog is not the paper's, so it is not asked about.
    """
    fields = (document.proposal or {}).get("fields") if document.interpretation_status == "klar" else None
    read = (fields or {}).get("paper_number") if isinstance(fields, dict) else None
    read = read if isinstance(read, dict) else {}
    wrote = document.transcription or {}
    sender = " ".join(str(wrote.get(key) or "") for key in ("genbanksnr", "ar_kull_individ"))
    genebank = document.item.genebank_id
    # the same number as the reading gave or saw, or as the sender wrote, is not one typed by hand
    same = {number_key(text, genebank) for text in (read.get("value"), read.get("read"), sender)}
    if not isinstance(number, str) or number_key(number, genebank) in same:
        return []
    if seen := read.get("read"):  # typed, or Stamboken's put in with "Fotot lästes fel" (#787)
        return [f"Bildtolkningen läste {seen}, inte {number}. Kontrollera numret mot intyget."]
    line = f"Numret {number} är inskrivet för hand. Kontrollera det mot intyget."
    if fields is None:  # no reading, or none yet: nothing to say about what it read
        return [line]
    return [f"{line} Bildtolkningen läste inget nummer."]


def _sell_rabbit(
    item, document, user, grant, individual, herd, date, when, buyer, inherited=None, shared=False, no_buyer=None
):
    """
    One rabbit's sale shown by a document, in the caller's transaction: (its row, the sale it linked to or None).
    `inherited`: the buyer the proof's first rabbit has (#507); a new sale to GX1/MX1 takes it, and a sale linked
    without a buyer gets it. `shared`: the one buyer of a proof's two rabbits, which a sale that has its buyer
    already keeps (only a member replaces a stored contact, as for one rabbit). Raises what transfer answers.
    """
    lock_individual_for_edit(individual.id)
    latest = current_holder_row(individual.id)
    proven = inbox.proven_sale(item, document, individual, herd, when)
    if proven is not None and proven.buyer_member_id:  # read again under the member's lock (anonymize_person)
        lock_member(proven.buyer_member_id)
        proven = HerdTracking.get_by_id(proven.id)
    reason_before = proven.no_proof_reason if proven is not None else None
    if (
        shared
        and proven is not None
        and (
            proven.buyer_member_id
            or proven.buyer_removed
            # a member swaps a contact, and only for a reader of the matrikel
            or (proven.holder_contact_id and (member_buyer_id(buyer) is None or not reads_matrikel(user)))
        )
    ):
        buyer = None
    address_optional = False
    if inherited is not None and herd in OUTSIDE_GENEBANK_HERDS:
        if proven is None or (
            buyer is None
            and proven.holder_contact_id is None
            and proven.buyer_member_id is None
            and not proven.buyer_removed
        ):
            buyer, address_optional = inherited, True  # the first sale's contact, as it was accepted
    placeholder = False
    if document.doc_type == "bevis" and isinstance(buyer, dict):
        # the proof is at hand, so the seller is not asked why there is none (#501)
        if (buyer.get("notice_only") or is_not_recorded(buyer)) and not buyer.get("no_proof_reason"):
            buyer = {**buyer, "no_proof_reason": "framgar_inte"}  # only to pass the check, cleared below
            placeholder = True
    if proven is not None:  # the proof of a sale registered before: nothing to write but its buyer
        seller = proven.from_herd or individual.origin_herd
        if not (is_manager_of(user, seller.genebank_id) or grant.allows(user, seller)):
            raise inbox.InboxError(403, "Du får inte koppla ett bevis till kaninens försäljning.")
        # A sale registered without its buyer gets the one the proof shows; past its five years, none.
        if is_not_recorded(buyer):  # såld utanför genbanken (#273): nothing is kept, the proof is cleared
            if (
                proven.herd.herd not in OUTSIDE_GENEBANK_HERDS
                or proven.holder_contact_id is not None
                or proven.buyer_member_id is not None
            ):
                # read under the rabbit's lock: another handler may have added the buyer meanwhile
                raise inbox.InboxError(409, "Försäljningen har redan en köpare. Ladda om sidan.")
            # the proof is here, so a reason is not asked for; one given is kept only if the seller gave none
            buyer_contact_fields(
                {**buyer, "no_proof_reason": buyer.get("no_proof_reason") or "framgar_inte"},
                proven.herd_tracking_date,
            )
            proven.buyer_removed = True
            if proven.no_proof_reason is None and no_proof_reason_of(buyer):
                set_no_proof_reason(proven, no_proof_reason_of(buyer))
        elif buyer is not None and attach_buyer(proven, buyer, user, stored=address_optional) is None:
            proven.buyer_removed = True  # so the proof is cleared below
        row = proven
    elif herd in OUTSIDE_GENEBANK_HERDS and buyer is None:
        # A new sale outside the association needs its buyer (ADR-0016); a proof of one registered does not.
        raise inbox.InboxError(400, no_buyer or "Ange köparens namn och ort för en försäljning utanför föreningen.")
    elif (
        latest
        and when < coerce_date(latest.herd_tracking_date)
        and is_manager_of(user, individual.current_herd.genebank_id)
    ):
        # A correction: before the rabbit's latest row, a manager's or an admin's (ADR-0017 level 2).
        operation = uuid.uuid4()
        event = {"kind": "TRANSFER", "date": date, "herd": herd}
        (row,) = correct_herd_tracking(
            individual,
            user,
            operation,
            [],
            [event if buyer is None else {**event, "buyer": buyer}],
            notify=True,
            buyer_stored=address_optional,
        )
        grant.trace(operation)
    else:
        stored = da.get_individual(individual.number, user.uuid)
        if stored is None:
            raise inbox.InboxError(404, "Kaninen finns inte i Stamboken.")
        if error := _validate_sale(stored, {"selling_date": date, "herd": herd}, user, buyer, waiting=True):
            raise _Refused(problem(400, "Ogiltig försäljning", error))
        record_sale(  # an inherited buyer was accepted with the first sale: read as it was, address or herd
            user,
            individual.id,
            herd,
            date,
            buyer=buyer,
            grant=grant,
            notify=True,
            address_optional=address_optional,
            buyer_stored=address_optional,
        )
        row = current_holder_row(individual.id)
    if placeholder:  # the bevis exists: the placeholder never replaces what the sale had
        now = HerdTracking.select(HerdTracking.no_proof_reason).where(HerdTracking.id == row.id).scalar()
        if now != reason_before and now == "framgar_inte":
            set_no_proof_reason(row, reason_before)
    return row, proven


# [Next.js] Register a sale shown by a document; without a proof (bevis) the item is marked "bevis saknas".
# A proof shows up to two rabbits with one buyer and date (#507): `second_individual`, or later `individual` as the
# second one on a proof whose first rabbit is sold ("En kanin till").
@inbox_bp.route("/inkorg/<int:item_id>/dokument/<int:document_id>/overlat", methods=["POST"])
@json_login_required
@_queue_worker
def transfer(item_id, document_id):
    body, user = _body(), User.get_by_id(current_user.id)
    herd, date = body.get("herd"), body.get("date")
    buyer = body.get("buyer")  # the buyer outside the association, on a sale to GX1/MX1 (ADR-0016)
    second_number = body.get("second_individual")
    try:
        when = datetime.date.fromisoformat(date) if isinstance(date, str) else None
    except ValueError:
        when = None
    bad = "herd" if not isinstance(herd, str) or Herd.get_or_none(Herd.herd == herd) is None else None
    if bad or when is None:
        detail = "Ange köparens besättning (herd) och datum (date, ÅÅÅÅ-MM-DD)."
        return problem(400, "Ogiltig begäran", detail, field=bad or "date")
    if second_number is not None and not isinstance(second_number, str):
        return problem(
            400, "Ogiltig begäran", "Ange den andra kaninens nummer (second_individual).", field="second_individual"
        )
    paths = []
    try:
        with DB_PROXY.atomic():
            item = inbox.lock_item(item_id)
            document = inbox.document_of(item, document_id)
            first_sold = document.doc_type == "bevis" and document.herd_tracking_id is not None
            inbox.require_saving(
                item,
                document,
                user,
                report_photo_ok=True,
                second_rabbit=first_sold and document.second_herd_tracking_id is None,
            )
            # A buyer the form filled from the photo (rule 5 b): only while that reading is still the document's.
            if body.get("from_photo") is True and "sale" not in (document.proposal or {}):
                raise inbox.InboxError(409, "Läsningen har ändrats, fyll i köparen igen.")
            rabbits = [_live_individual(body.get("individual"))]
            if second_number is not None:
                if document.doc_type != "bevis":
                    raise inbox.InboxError(400, "Bara ett försäljningsbevis kan visa två kaniner.")
                rabbits.append(_live_individual(second_number))
                if rabbits[0].id == rabbits[1].id:
                    raise inbox.InboxError(400, "Välj två olika kaniner.")
            inherited, rows = None, []
            for individual in rabbits:
                inbox.require_same_rabbit(document, individual)
            bound = inbox.bound_rabbit(document)
            further = first_sold and rabbits[0].id != bound  # "En kanin till": the proof's second place
            # The global order: every Breeding row before any Individual row, each in one call, ascending id. The
            # first rabbit too for "en kanin till": its sale is read below, and a correction of it takes its lock.
            ids = sorted({rabbit.id for rabbit in rabbits} | ({bound} if further and bound else set()))

            def litters():
                rows = Individual.select(Individual.breeding).where(Individual.id.in_(ids)).tuples()
                return {b for (b,) in rows if b}

            locked = litters()
            lock_breedings(locked)
            lock_individuals(ids)
            if not litters() <= locked:  # moved to another litter meanwhile (lock_individual_for_edit's check)
                raise inbox.InboxError(409, "Kaninen ändrades samtidigt. Försök igen.")
            no_buyer = None
            if further:
                if second_number is not None or document.second_herd_tracking_id is not None:
                    raise inbox.InboxError(409, inbox.SOLD_THROUGH)
                first = inbox_purge._current_sale(  # pylint: disable=protected-access
                    HerdTracking.get_by_id(document.herd_tracking_id)
                )  # the row a correction made of it
                if first is None:
                    raise inbox.InboxError(409, "Den första försäljningen är ångrad eller ändrad. Ladda om sidan.")
                first_date = coerce_date(first.herd_tracking_date)
                if herd != first.herd.herd or when != first_date:
                    raise inbox.InboxError(
                        409, f"Beviset gäller försäljningen till {first.herd.herd} den {first_date}."
                    )
                inherited = buyer_of_sale(first)
                if inherited is None:  # sold outside without a buyer, or one erased since: never a guess for the second
                    no_buyer = (
                        "Den första kaninens köpare finns inte i Stamboken. Sälj kanin 2 på kaninens sida med "
                        "köparen, och koppla sedan beviset med Beviset visar en kanin till."
                    )
            elif document.done_at is not None:
                raise inbox.InboxError(409, "Dokumentet är redan klart.")
            elif document.herd_tracking_id is not None or inbox.sold_through_request(document):  # or by its request
                raise inbox.InboxError(409, inbox.SOLD_THROUGH)
            if any(  # else its copy goes on uncompared (#870)
                sale_request.uncompared_paper(document, r, r.number) and not wrong_certificate.may_attach(r)
                for r in rabbits
            ):
                raise inbox.InboxError(409, sale_request.SAVE_PAPER_FIRST)
            if inbox.waiting_buyer(document) not in (None, Herd.get(Herd.herd == herd).id):  # its own: it settles
                raise inbox.InboxError(409, inbox.WAITING_ELSEWHERE)
            if document.doc_type == "intyg" and not inbox.manages(user, item.genebank_id):  # as in Köpt kanin (#734)
                buyer_herd = Herd.get(Herd.herd == herd)
                if any(sale_request.refused_before(r, r.current_herd, buyer_herd) for r in rabbits if r.current_herd):
                    raise inbox.InboxError(403, sale_request.REFUSED_BEFORE)
            grant = inbox.InboxGrant(item, user, document)
            removed = False
            for place, individual in enumerate(rabbits):
                row, proven = _sell_rabbit(
                    item,
                    document,
                    user,
                    grant,
                    individual,
                    herd,
                    date,
                    when,
                    buyer,
                    inherited,
                    len(rabbits) > 1,
                    no_buyer=no_buyer,
                )
                last = place == len(rabbits) - 1
                inbox.transferred(
                    item,
                    document,
                    user,
                    individual,
                    row,
                    linked=proven is not None,
                    second=further or place == 1,
                    close=last,
                )
                removed = removed or (proven is not None and proven.buyer_removed)
                rows.append(row)
            # The proof shows a buyer that was erased or purged: it goes, unless the other rabbit's sale still holds
            # its buyer (inbox_purge.erase_buyer_from_inbox, #507).
            if removed and not inbox_purge.holds_buyer(inbox.document_of(item, document_id)):
                paths += inbox_purge.erase_buyer_from_document(document.id)  # its other documents went with it
                document = inbox.document_of(item, document_id)
            answer = {
                "individual": Individual.get_by_id(rabbits[0].id).as_dict(),
                "herd_tracking_id": rows[0].id,
                "item": inbox.items_json([item])[0],
                "document": inbox.documents_json([document], user=current_user)[0],
            }
    except _Refused as refused:
        return _placed(refused.response)
    except inbox.InboxError as exc:
        return _placed(problem(exc.status, exc.title, exc.detail))
    except (IndividualRefused, HerdTrackingError) as exc:
        return _placed(_command_problem(exc))
    inbox_purge.remove_originals(paths)
    for rabbit in rabbits:
        _invalidate(rabbit)
    return jsonify(answer), 200


def _sell(user, individual, herd, date, buyer, grant, *, field=None):
    """
    An ordinary sale of `individual` to `herd` on `date` (ÅÅÅÅ-MM-DD), by the rules of the sale on the rabbit's page:
    the sale's new herd_tracking row. A refusal is the problem, at `field` when given.
    """
    stored = da.get_individual(individual.number, user.uuid)
    if stored is None:
        raise inbox.InboxError(404, "Kaninen finns inte i Stamboken.")
    if error := _validate_sale(stored, {"selling_date": date, "herd": herd}, user, buyer, waiting=True):
        raise _Refused(problem(400, "Ogiltig försäljning", error, **({"field": field} if field else {})))
    record_sale(user, individual.id, herd, date, buyer=buyer, grant=grant, notify=True)
    return current_holder_row(individual.id)


def _invalidate(individual):
    """Best-effort Next.js cache invalidation, after the commit: never fails the request."""
    try:
        from utils.cache_invalidation import trigger_invalidation

        trigger_invalidation(individual.origin_herd.genebank_id)
    except Exception:  # pylint: disable=broad-except
        logger.warning("Cache invalidation failed for %s", individual.number, exc_info=True)


def _private_jpeg(relative):
    """A file under PRIVATE_UPLOAD_FOLDER, never cached anywhere on the way."""
    response = send_file(inbox.private_path(relative), mimetype="image/jpeg", max_age=0)
    response.headers["Cache-Control"] = "no-store, private"
    return response


# [Next.js] Confirm the masking: the copy goes on the rabbit and the document is done.
@inbox_bp.route("/inkorg/<int:item_id>/dokument/<int:document_id>/maskning", methods=["POST"])
@json_login_required
@_queue_worker
def confirm_mask(item_id, document_id):
    body = _body()
    replaced = []

    def action(item):
        document = inbox.document_of(item, document_id)
        replaced[:] = [
            inbox.confirm_mask(
                item,
                document,
                current_user,
                body.get("rotation"),
                body.get("mask_rects"),
                body.get("no_personal_data"),
                body.get("matches_registry"),
                body.get("copy_frame"),
                body.get("straighten"),
                body.get("cert_format", ...),
                body.get("seen_cert_format", ...),
                body.get("seen_correction"),
                body.get("seen_individual_id"),
                body.get("seen_mask_version"),
            )
        ]
        return jsonify(
            {"item": inbox.items_json([item])[0], "document": inbox.documents_json([document], user=current_user)[0]}
        )

    answer = _locked(item_id, action)
    # The copy it replaced, once the new one is committed. The commit decides the answer: a file left behind is
    # logged and taken by the nightly job.
    try:
        if replaced and replaced[0] and InboxDocument.get_by_id(document_id).public_path != replaced[0]:
            inbox.remove_files(replaced)
    except Exception:  # pylint: disable=broad-except
        logger.warning("The replaced copy of document %s was not removed", document_id, exc_info=True)
    return answer


# [Next.js] Erase one document's original on request; only the masked copy, if made, is left. Managers and admins.
@inbox_bp.route("/inkorg/<int:item_id>/dokument/<int:document_id>/radera-original", methods=["POST"])
@json_login_required
@_queue_worker
def erase_original(item_id, document_id):
    try:
        with DB_PROXY.atomic():
            item = inbox.lock_item(item_id)
            if not inbox.manages(current_user, item.genebank_id):
                raise inbox.InboxError(403, "Bara genbanksansvarig och admin kan radera ett original.")
            paths = inbox_purge.erase_document(item, inbox.document_of(item, document_id), current_user)
            item = InboxItem.get_by_id(item_id)
            document = inbox.document_of(item, document_id)
            answer = {
                "item": inbox.items_json([item])[0],
                "document": inbox.documents_json([document], user=current_user)[0],
            }
    except inbox.InboxError as exc:
        return problem(exc.status, exc.title, exc.detail)
    inbox_purge.remove_originals(paths)
    return jsonify(answer)


# [Next.js] Take a badly masked copy off the rabbit when it cannot be remade. Managers and admins.
@inbox_bp.route("/inkorg/<int:item_id>/dokument/<int:document_id>/kopia", methods=["DELETE"])
@json_login_required
@_queue_worker
def remove_copy(item_id, document_id):
    try:
        with DB_PROXY.atomic():
            item = inbox.lock_item(item_id)
            body = _body()  # a photo of a digital certificate: its format comes along, and what the view saw
            seen = body["seen_cert_format"] if "seen_cert_format" in body else ...
            document = inbox.document_of(item, document_id)
            path = inbox.remove_copy(item, document, current_user, body.get("cert_format"), seen)
            document = inbox.document_of(item, document_id)
            # The rabbit's manager may not work the item's genebank.
            shown = inbox.documents_json([document], user=current_user)[0]
            answer = {"item": inbox.items_json([item])[0], "document": shown}
            # the copy the rabbit's page shows now: an older one from another document, or None
            left = document.individual_id and inbox.paper_certificate(document.individual)
            answer["now_shown"] = {"item_id": left.item_id, "document_id": left.id} if left else None
    except inbox.InboxError as exc:
        return problem(exc.status, exc.title, exc.detail)
    inbox.remove_files([path])
    return jsonify(answer)


# [Next.js] The original as it came in, for those working in the queue only; every view is logged.
@inbox_bp.route("/inkorg/<int:item_id>/dokument/<int:document_id>/original", methods=["GET"])
@json_login_required
@_queue_worker
def original(item_id, document_id):
    try:
        with DB_PROXY.atomic():
            item = InboxItem.get_or_none(InboxItem.id == item_id)
            if item is None:
                raise inbox.InboxError(404, "Posten finns inte.")
            document = inbox.document_of(item, document_id)
            if document.original_path is None:
                raise inbox.InboxError(404, "Originalet är raderat.")
            inbox.log_event(item, current_user.id, "original_visat", document=document.id)
    except inbox.InboxError as exc:
        return problem(exc.status, exc.title, exc.detail)
    return _private_jpeg(document.original_path)


# [Next.js] The paper certificate on the rabbit's page: the masked copy, for whoever may see its certificate.
@inbox_bp.route("/individual/<number>/paper-certificate", methods=["GET"])
@json_login_required
def paper_certificate(number):
    individual = Individual.get_or_none((Individual.number == number) & not_voided())
    user = User.get_by_id(current_user.id)
    if individual is None or da.get_individual(number, user.uuid) is None:
        return problem(404, "Not Found", f"Individual {number} not found")
    if not user.can_view_certificate(individual):
        return problem(403, "Forbidden", "Bara ägaren, uppfödaren och genbanksansvarig kan hämta intyget")
    document = inbox.paper_certificate(individual)
    if document is None:
        return problem(404, "Not Found", "Kaninen har inget inläst pappersintyg.")
    return _private_jpeg(document.public_path)
