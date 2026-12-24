"""
A rabbit's photos (#703): list, add, change, remove and serve them, and the digital certificate as a picture.

The rules are utils/rabbit_photo.py's. Who sees the photos: whoever sees the rabbit, as for its paper certificate.
"""

import io
import logging
import os
import uuid

import pypdfium2
import utils.data_access as da
import utils.rabbit_photo as rp
import utils.settings as settings
from extensions import limiter
from flask import Blueprint, jsonify, request, send_file
from flask_login import current_user
from utils.database import Individual, RabbitPhoto, not_voided
from utils.inbox import jpeg_bytes

from .certificates import requested_certificate_pdf
from .common import json_login_required, problem
from .inbox import _PDFIUM, _each_image, _kind, _Refused
from .uploads import MAX_FILE_REQUEST, PHOTOS_NOT_IN_DEMO

logger = logging.getLogger("herdbook.photos")

rabbit_photos_bp = Blueprint("rabbit_photos", __name__, url_prefix="/api/v2")

_TITLES = {400: "Bad Request", 403: "Forbidden", 404: "Not Found", 409: "Conflict"}
_PATCH_TYPES = {"allowed": bool, "photographer": str, "first": bool}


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
    if individual is None or da.get_individual(number, current_user.uuid) is None:
        return None
    return individual


def _no_rabbit():
    return problem(404, "Not Found", "Individen hittades inte.")


def _no_photo():
    return problem(404, "Not Found", "Bilden finns inte.")


def _sees(photo):
    """The photo's rabbit, if the user sees the photo on it: shown, or one of the user's herds' hidden ones."""
    individual = _rabbit(Individual.get_by_id(photo.individual_id).number)
    if individual is None or photo not in rp.photos(individual) + rp.own_hidden(individual, current_user):
        return None
    return individual


def _listed(individual, photos):
    """The photos as the page gets them; the flags say what `change` and `remove` will let this user do."""
    shown = rp.photos(individual)
    may_edit = _may_edit(individual)
    demo = settings.service.demo_instance
    return [
        {
            "id": str(photo.id),
            "first": bool(shown) and photo == shown[0],
            "allowed": photo.allowed_at is not None,
            "photographer": photo.photographer,
            "large": photo.large,
            "may_tick": photo in shown and may_edit and rp.speaks_for(photo, current_user),
            "may_untick": not demo and (photo not in shown or may_edit or rp.ticker(photo) == current_user.id),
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
            "photos": _listed(individual, rp.photos(individual)),
            "own_hidden": _listed(individual, rp.own_hidden(individual, current_user)),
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
    shown_id = request.form.get("individual_id")
    if not shown_id:
        return problem(400, "Bad Request", "Fältet 'individual_id' saknas.")
    if shown_id != str(individual.id):
        return problem(409, "Conflict", "Numret hör nu till en annan kanin. Ladda om sidan.")

    if _kind(file) not in ("jpeg", "png", "webp", "heic"):  # _each_image would take a PDF too
        return problem(415, "Unsupported Media Type", "Otillåten filtyp. Bara JPEG, PNG, WebP och HEIC.")
    added = []

    def add(image):
        photographer = request.form.get("photographer")
        added.append(rp.add(individual, current_user, image, photo_id, allowed == "true", photographer))

    try:
        _each_image(file, 1, add)
    except _Refused as refused:
        return refused.response
    return jsonify(_listed(individual, added)[0]), 201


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
    # Taking the tick back goes to `change` also unseen: the uploader after a sale, or the association asked to.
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
    return jsonify(_listed(seen, [photo])[0])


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
@json_login_required
def photo_file(photo_id, size):
    photo = RabbitPhoto.get_or_none(RabbitPhoto.id == photo_id)
    if photo is None or _sees(photo) is None:
        return _no_photo()
    try:  # abspath: send_file would read a relative folder from the app's own
        return _private(send_file(os.path.abspath(rp.path(photo, size)), mimetype="image/jpeg", max_age=0))
    except FileNotFoundError:
        return _no_photo()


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
