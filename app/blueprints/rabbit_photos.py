"""
A rabbit's photos (#703): list, add, change, remove and serve them, the ones the association may use, and the
digital certificate as a picture.

A litter's photos (#60) are under /kull/<breeding_id>; /foton/<id> serves both.

The rules are utils/rabbit_photo.py's. Who sees the photos: whoever sees the rabbit, as for its paper certificate; a
litter's, its herd and the genebank's managers and admins.
"""

import io
import logging
import os
import uuid
from zoneinfo import ZoneInfo

import pypdfium2
import utils.annonser as annonser
import utils.data_access as da
import utils.rabbit_photo as rp
import utils.settings as settings
from extensions import limiter
from flask import Blueprint, jsonify, request, send_file
from flask_login import current_user
from peewee import JOIN, Case
from utils.cert_acess import filename_part
from utils.database import (
    DB_PROXY,
    Breeding,
    Color,
    Herd,
    Individual,
    RabbitPhoto,
    latest_ht_per_individual,
    lock_individuals,
    not_voided,
)
from utils.inbox import jpeg_bytes

from .certificates import requested_certificate_pdf
from .common import (
    DEMO_EXPORT_REFUSED,
    check_genebank_access,
    json_login_required,
    log_export,
    manager_required,
    problem,
    test_environment,
)
from .inbox import _PDFIUM, _each_image, _kind, _Refused
from .uploads import MAX_FILE_REQUEST, PHOTOS_NOT_IN_DEMO

logger = logging.getLogger("herdbook.photos")

rabbit_photos_bp = Blueprint("rabbit_photos", __name__, url_prefix="/api/v2")

_TITLES = {400: "Bad Request", 403: "Forbidden", 404: "Not Found", 409: "Conflict"}
_PATCH_TYPES = {"allowed": bool, "photographer": str, "first": bool}
PER_PAGE = 48


@rabbit_photos_bp.errorhandler(rp.PhotoError)
def _photo_error(exc):
    return problem(exc.status, _TITLES[exc.status], exc.detail)


@rabbit_photos_bp.errorhandler(413)
def too_large(_exc):
    """A body over the request limit (werkzeug's 413 is HTML) as problem+json."""
    return problem(413, "Payload Too Large", "Filen är för stor. Max 25 MB.")


@rabbit_photos_bp.errorhandler(429)
def rate_limited(exc):
    """The limiter's 429 as problem+json, as in inbox.py."""
    return problem(429, "För många anrop", f"För många bilder: högst {exc.description}.", type="rate-limit-exceeded")


def _may_edit(individual):
    """What the page offers: nothing in the demo, where every write is refused."""
    return not settings.service.demo_instance and current_user.can_transfer(individual.id)


def _rabbit(number):
    """The rabbit, if the user may see it, else None."""
    individual = Individual.get_or_none((Individual.number == number) & not_voided())
    # held nowhere known: not seen (data_access._visible), and get_individual would fail on it
    if individual is None or individual.current_herd is None or da.get_individual(number, current_user.uuid) is None:
        return None
    return individual


def _no_rabbit():
    return problem(404, "Not Found", "Individen hittades inte.")


def _no_photo():
    return problem(404, "Not Found", "Bilden finns inte.")


def _litter(breeding_id):
    """The litter, if the user may see its photos, else None."""
    litter = Breeding.get_or_none(Breeding.id == breeding_id)
    return litter if litter and rp.sees_litter(current_user, litter) else None


def _no_litter():
    return problem(404, "Not Found", "Kullen finns inte.")


def _sees(photo):
    """The photo's rabbit or litter, if the user sees it."""
    if photo.breeding_id:
        return _litter(photo.breeding_id)
    return _rabbit(Individual.get_by_id(photo.individual_id).number)


def _association_reads(photo):
    """A ticked photo is the association's to see: the rabbit's or litter's genebank managers and admins."""
    if not photo.allowed_at:
        return False
    if photo.breeding_id:
        herd = Breeding.get_by_id(photo.breeding_id).breeding_herd_id
        return current_user.is_admin or herd.genebank_id in (current_user.is_manager or [])
    individual = Individual.get_or_none((Individual.id == photo.individual_id) & not_voided())
    return individual is not None and rp.is_staff(current_user, individual)


def _may_edit_litter(litter):
    return not settings.service.demo_instance and rp.may_change_litter(current_user, litter)


def _listed(individual, photos):
    herd = individual.current_herd
    return _rows(photos, rp.photos(individual), _may_edit(individual), herd.id)


def _listed_litter(litter, photos):
    return _rows(photos, rp.litter_photos(litter.id), _may_edit_litter(litter), litter.breeding_herd_id_id)


def _rows(photos, shown, may_edit, herd_id):
    """The photos as the page gets them; the flags say what `change` and `remove` will let this user do."""
    demo = settings.service.demo_instance
    return [
        {
            "id": str(photo.id),
            "first": bool(shown) and photo == shown[0],
            "allowed": photo.allowed_at is not None,
            "photographer": photo.photographer,
            "large": photo.large,
            "may_tick": may_edit and rp.speaks_for(photo, current_user),
            "may_untick": not demo and (may_edit or rp.ticker(photo) == current_user.id),
            "in_ad_from_start": annonser.chosen_from_start(photo, herd_id),  # an ad of the holding herd (#841)
        }
        for photo in photos
    ]


@rabbit_photos_bp.route("/individual/<number>/foton", methods=["GET"])  # [Next.js]
@json_login_required
def list_photos(number):
    individual = _rabbit(number)
    if individual is None:
        return _no_rabbit()
    return jsonify(
        {
            "individual_id": individual.id,  # a number can pass to another rabbit while the page is open
            "photos": _listed(individual, rp.photos(individual)),
            "may_edit": _may_edit(individual),
            "max": rp.MAX_PHOTOS,
        }
    )


@rabbit_photos_bp.route("/individual/<number>/foton", methods=["POST"])  # [Next.js]
@json_login_required
@limiter.limit("200 per hour", key_func=lambda: str(current_user.id))  # a whole season of kits at one sitting
def add_photo(number):
    request.max_content_length = MAX_FILE_REQUEST  # before the body is read: the app's limit is lower
    if settings.service.demo_instance:
        return problem(403, "Forbidden", PHOTOS_NOT_IN_DEMO)
    individual = _rabbit(number)
    if individual is None:
        return _no_rabbit()
    rp.require_may_change(current_user, individual)  # before an image is decoded; asked again under the lock

    def add(image, photo_id, allowed, photographer):
        return rp.add(individual, current_user, image, photo_id, allowed, photographer)

    moved = "Numret hör nu till en annan kanin. Ladda om sidan."
    return _upload("individual_id", individual.id, moved, add, lambda added: _listed(individual, added))


@rabbit_photos_bp.route("/kull/<int:breeding_id>/foton", methods=["GET"])  # [Next.js]
@json_login_required
def list_litter_photos(breeding_id):
    litter = _litter(breeding_id)
    if litter is None:
        return _no_litter()
    return jsonify(
        {
            "breeding_id": litter.id,
            "photos": _listed_litter(litter, rp.litter_photos(litter.id)),
            "may_edit": _may_edit_litter(litter),
            "max": rp.MAX_PHOTOS,
        }
    )


@rabbit_photos_bp.route("/kull/<int:breeding_id>/foton", methods=["POST"])  # [Next.js]
@json_login_required
@limiter.limit("200 per hour", key_func=lambda: str(current_user.id))
def add_litter_photo(breeding_id):
    request.max_content_length = MAX_FILE_REQUEST
    if settings.service.demo_instance:
        return problem(403, "Forbidden", PHOTOS_NOT_IN_DEMO)
    litter = _litter(breeding_id)
    if litter is None:
        return _no_litter()
    rp.require_may_change_litter(current_user, litter)

    def add(image, photo_id, allowed, photographer):
        return rp.add_litter(litter.id, current_user, image, photo_id, allowed, photographer)

    other = "Bilden hör till en annan kull. Ladda om sidan."
    return _upload("breeding_id", litter.id, other, add, lambda added: _listed_litter(litter, added))


def _upload(owner_field, owner_id, other_owner, add, listed):
    """The upload's form, checked, and `add` called with its one picture."""
    file = request.files.get("file")
    if file is None:
        return problem(400, "Bad Request", "Ingen fil bifogad.")
    try:
        photo_id = uuid.UUID(request.form.get("id", ""))
    except ValueError:
        return problem(400, "Bad Request", "Fältet 'id' måste vara ett UUID.")
    allowed = request.form.get("allowed", "false")
    if allowed not in ("true", "false"):
        return problem(400, "Bad Request", "Fältet 'allowed' måste vara true eller false.")
    shown_id = request.form.get(owner_field)
    if not shown_id:
        return problem(400, "Bad Request", f"Fältet '{owner_field}' saknas.")
    if shown_id != str(owner_id):
        return problem(409, "Conflict", other_owner)

    if _kind(file) not in ("jpeg", "png", "webp", "heic"):  # _each_image would take a PDF too
        return problem(415, "Unsupported Media Type", "Otillåten filtyp. Bara JPEG, PNG, WebP och HEIC.")
    added = []

    def keep(image):
        added.append(add(image, photo_id, allowed == "true", request.form.get("photographer")))

    try:
        _each_image(file, 1, keep)
    except _Refused as refused:
        return refused.response
    return jsonify(listed(added)[0]), 201


@rabbit_photos_bp.route("/foton/<uuid:photo_id>", methods=["PATCH"])  # [Next.js]
@json_login_required
def change_photo(photo_id):
    if settings.service.demo_instance:
        return problem(403, "Forbidden", PHOTOS_NOT_IN_DEMO)
    body = request.get_json(silent=True)
    if (
        not isinstance(body, dict)
        or not body
        or any(type(value) is not _PATCH_TYPES.get(key) for key, value in body.items())
        or body.get("first") is False
    ):
        return problem(400, "Bad Request", "Ange allowed (true/false), photographer (text) eller first (true).")
    photo = RabbitPhoto.get_or_none(RabbitPhoto.id == photo_id)
    if photo is None:
        return _no_photo()
    seen = _sees(photo)
    # Taking the tick back goes to `change` also unseen: the uploader after a sale.
    if seen is None and body != {"allowed": False}:
        return _no_photo()
    try:
        photo = rp.change(photo, current_user, **body)
    except rp.PhotoError as exc:
        if seen is None and exc.status == 403:
            return _no_photo()  # tells a stranger nothing
        raise
    if seen is None:
        return "", 204  # nothing about a rabbit or photo the caller cannot see
    listed = _listed_litter if photo.breeding_id else _listed
    return jsonify(listed(seen, [photo])[0])


@rabbit_photos_bp.route("/foton/<uuid:photo_id>", methods=["DELETE"])  # [Next.js]
@json_login_required
def remove_photo(photo_id):
    if settings.service.demo_instance:
        return problem(403, "Forbidden", PHOTOS_NOT_IN_DEMO)
    photo = RabbitPhoto.get_or_none(RabbitPhoto.id == photo_id)
    if photo is None or _sees(photo) is None:
        return _no_photo()
    rp.remove(photo, current_user)
    return "", 204


def _private(response):
    response.headers["Cache-Control"] = "no-store, private"
    return response


@rabbit_photos_bp.route("/foton/<uuid:photo_id>/<any(liten, stor):size>", methods=["GET"])  # [Next.js]
@limiter.exempt  # as the colour atlas's photos: a page is 48 of them, and members behind one address share the limit
@json_login_required
def photo_file(photo_id, size):
    photo = RabbitPhoto.get_or_none(RabbitPhoto.id == photo_id)
    if photo is None or not _sees(photo):
        return _no_photo()
    try:  # abspath: send_file would read a relative folder from the app's own
        return _private(send_file(os.path.abspath(rp.path(photo, size)), mimetype="image/jpeg", max_age=0))
    except FileNotFoundError:
        return _no_photo()


@rabbit_photos_bp.route("/foton/tillatna", methods=["GET"])  # [Next.js]
@json_login_required
@manager_required
def allowed_photos():
    genebank_id = request.args.get("genebank", type=int)
    if genebank_id is None:
        return problem(400, "Bad Request", "Ange genbanken.")
    refused = check_genebank_access(genebank_id)
    if refused:
        return refused

    holder = latest_ht_per_individual(distinct_on=True).alias("holder")
    query = (
        RabbitPhoto.select(RabbitPhoto, Individual.number, Individual.name, Color.name.alias("color"))
        .join(Individual, JOIN.LEFT_OUTER, on=(RabbitPhoto.individual == Individual.id), attr="rabbit")
        .join(Color, JOIN.LEFT_OUTER, on=(Individual.color == Color.id))
        .switch(Individual)
        .join(holder, JOIN.LEFT_OUTER, on=(Individual.id == holder.c.i_id))
        .switch(RabbitPhoto)
        .join(Breeding, JOIN.LEFT_OUTER, on=(RabbitPhoto.breeding == Breeding.id), attr="litter")
        # a litter's herd; for a rabbit without a tracking row its origin herd; a row without a herd: held nowhere
        # known, as is_staff says
        .join(
            Herd,
            on=(
                Herd.id
                == Case(
                    None,
                    [
                        (RabbitPhoto.breeding.is_null(False), Breeding.breeding_herd_id),
                        (holder.c.i_id.is_null(), Individual.origin_herd_id),
                    ],
                    holder.c.herd,
                )
            ),
        )
        .where(
            RabbitPhoto.allowed_at.is_null(False),
            RabbitPhoto.breeding.is_null(False) | not_voided(),
            Herd.genebank == genebank_id,
        )
        .order_by(RabbitPhoto.created_at.desc(), RabbitPhoto.id)
    )
    page = min(max(request.args.get("sida", 1, type=int), 1), 10**9)  # or the offset overflows bigint
    photos = [
        {
            "id": str(row["id"]),
            "number": row["number"],
            "name": row["name"],
            "color": row["color"],
            "photographer": row["photographer"],
            "date": row["created_at"].astimezone(ZoneInfo("Europe/Stockholm")).date().isoformat(),
            "large": row["large"],
            **_litter_row(row["breeding"]),
        }
        for row in query.paginate(page, PER_PAGE).dicts()
    ]
    return jsonify({"photos": photos, "total": query.count(), "per_page": PER_PAGE})


def _litter_row(breeding_id):
    """What a litter's photo says in the association's list in place of a rabbit."""
    if not breeding_id:
        return {}
    return {"breeding_id": breeding_id, "name": annonser.litter_title(Breeding.get_by_id(breeding_id), True)}


@rabbit_photos_bp.route("/foton/<uuid:photo_id>/original", methods=["GET"])  # [Next.js]
@json_login_required
def download_photo(photo_id):
    photo = RabbitPhoto.get_or_none(RabbitPhoto.id == photo_id)
    if photo is None or not _association_reads(photo):
        return _no_photo()
    # The cookie too, as the priorities export: a saved link while the user believes they are in the testmiljö.
    if test_environment() or request.cookies.get("sb_mode") == "demo":
        return problem(403, "Inte i testmiljön", DEMO_EXPORT_REFUSED)
    if photo.breeding_id:
        filename = f"kull-{photo.breeding_id}.jpg"
    else:
        rabbit = Individual.get_by_id(photo.individual_id)
        filename = "-".join(filter(None, map(filename_part, (rabbit.name, rabbit.number)))) + ".jpg"
    # An old photo is read at the public address, which shows whichever photo is first: read the row again and open
    # the file under the rabbit's lock
    with DB_PROXY.atomic():
        if photo.individual_id:  # a litter's file has one address
            lock_individuals([photo.individual_id])
        photo = RabbitPhoto.get_or_none(RabbitPhoto.id == photo_id)
        if photo is None or not _association_reads(photo):
            return _no_photo()
        try:
            path = os.path.abspath(rp.path(photo, "original" if photo.large else "stor"))
        except FileNotFoundError:
            return _no_photo()
        if not os.path.isfile(path):
            return _no_photo()
        # As blankett_pdf: never conditional, so no 304 or part of the file is logged as a download of it.
        response = send_file(
            path, mimetype="image/jpeg", as_attachment=True, download_name=filename, conditional=False, etag=False
        )
        response.headers.pop("Last-Modified", None)
        if request.method == "GET":  # a HEAD sends no file
            log_export(RabbitPhoto, "bild", photo_id=str(photo.id), actor_id=current_user.id)  # raises: no log, no file
    return _private(response)


def _first_page(pdf_bytes):
    """The PDF's first page as a JPEG, its long side SIDE pixels."""
    with _PDFIUM:  # pdfium is not thread-safe
        pdf = pypdfium2.PdfDocument(pdf_bytes)
        try:
            pdf.init_forms()  # a v1 certificate keeps its values in form fields, drawn only with this
            page = pdf[0]
            bitmap = page.render(scale=rp.SIDE / max(page.get_size()))
            image = bitmap.to_pil().convert("RGB")
            bitmap.close()
            page.close()
        finally:
            pdf.close()
    return jpeg_bytes(image)


@rabbit_photos_bp.route("/certificates/<number>/bild", methods=["GET"])  # [Next.js]
@json_login_required
def certificate_picture(number):
    _, pdf_bytes, refusal = requested_certificate_pdf(number)
    if refusal:
        return refusal
    try:
        data = _first_page(pdf_bytes)
    except Exception:  # pylint: disable=broad-except
        logger.exception("The certificate of %s could not be drawn", number)
        return problem(404, "Not Found", "Inget certifikat finns")
    return _private(send_file(io.BytesIO(data), mimetype="image/jpeg", max_age=0))
