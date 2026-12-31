"""
The public rabbit ads (#60). The rules are utils/annonser.py's.

The paths and names say "marknad": ad blockers filter on "annons". Everything but `status` answers 404 while the
feature is off.
"""

import hashlib
from datetime import datetime
from zoneinfo import ZoneInfo

import utils.annonser as annonser
import utils.annonser_kontakt as kontakt
import utils.orter as orter
import utils.rabbit_photo as rabbit_photo
import utils.settings as settings
from extensions import limiter
from flask import Blueprint, Response, jsonify, request, send_file
from flask_login import current_user
from utils.database import Ad
from utils.legacy_compat import refusal

from .common import (
    DEMO_EXPORT_REFUSED,
    json_login_required,
    log_export,
    manager_required,
    problem,
    test_environment,
)

annonser_bp = Blueprint("marknad", __name__, url_prefix="/api/v2/marknad")

_TITLES = {
    400: "Bad Request",
    403: "Forbidden",
    404: "Not Found",
    409: "Conflict",
    429: "För många anrop",
    503: "Service Unavailable",
}


@annonser_bp.before_request
def _off():
    # The town list is a static public file, and the buyer's address fields use it too (#840).
    if not settings.annonser.enabled and request.endpoint not in ("marknad.status", "marknad.towns"):
        return problem(404, "Not Found", "Sidan finns inte.")
    return None


@annonser_bp.after_request
def _not_stored(response):
    response.headers.setdefault("Cache-Control", "no-store")  # the answers depend on who asks
    return response


@annonser_bp.errorhandler(429)
def _too_many(_exc):
    """The limiter's 429 as the ads' own."""
    return _ad_error(annonser.AdError(429, annonser.TOO_MANY))


@annonser_bp.errorhandler(annonser.AdError)
def _ad_error(exc):
    kind = {"type": "rate-limit-exceeded"} if exc.status == 429 else {}
    return problem(exc.status, _TITLES[exc.status], exc.detail, field=exc.field, **kind)


def _user():
    """The signed-in account, or None: Flask-Login's anonymous user has no id."""
    return current_user._get_current_object() if current_user.is_authenticated else None


def _body():
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}


def _require_account(user, shown_to):
    """The account the form was shown to: nothing written there may go out under another's name and address."""
    if shown_to != (f"konto-{user.id}" if user else "ingen"):
        raise annonser.AdError(409, annonser.OTHER_ACCOUNT)


def _ad(ad_id):
    ad = Ad.get_or_none(Ad.id == ad_id)
    if ad is None:
        raise annonser.AdError(404, "Annonsen finns inte längre.")
    return ad


def _own(ad_id):
    """The ad, for its advertiser with the right left; 403 for everyone else, before anything else is checked."""
    ad = _ad(ad_id)
    annonser.require_advertiser(_user(), ad)
    return ad


@annonser_bp.route("/status", methods=["GET"])  # [Next.js]
def status():
    return jsonify(enabled=settings.annonser.enabled)


@annonser_bp.route("", methods=["GET"])  # [Next.js]
def listing():
    return jsonify(ads=annonser.listed_views(_user()))


@annonser_bp.route("/orter", methods=["GET"])  # [Next.js]
def towns():
    return send_file(orter.PATH, mimetype="application/json", max_age=86400)


# Koharen (#60): admin or a manager of either genebank fetches the ticked ads for the next issue.
@annonser_bp.route("/koharen", methods=["GET"])  # [Next.js]
@json_login_required
@manager_required
def koharen_count():
    return jsonify(count=len(annonser.koharen_ads()))


@annonser_bp.route("/koharen/fil", methods=["GET"])  # [Next.js]
@json_login_required
@manager_required
def koharen_file():
    if test_environment():
        return problem(403, "Inte i testmiljön", DEMO_EXPORT_REFUSED)
    data, ids = annonser.koharen_file()
    log_export(Ad, "koharen-annonser", ads=ids)
    today = datetime.now(ZoneInfo("Europe/Stockholm")).date()
    disposition = f'attachment; filename="koharen-annonser-{today.isoformat()}.zip"'
    headers = {"Content-Disposition": disposition, "Cache-Control": "no-store"}  # a cached copy would skip the log
    return Response(data, mimetype="application/zip", headers=headers)


@annonser_bp.route("/mina", methods=["GET"])  # [Next.js]
@json_login_required
def mine():
    user = _user()
    # this list is open to every account; the form and the extension are the access rules' to close
    closed = settings.service.access_rules == "enforce" and refusal("marknad.edit", "GET", user, log=False) is not None
    return jsonify(ads=annonser.own_ads(user, closed), sale=annonser.sale_state(user, closed))


@annonser_bp.route("/underlag", methods=["GET"])  # [Next.js]
@json_login_required
def basis():
    if request.args.get("typ") == "sok":
        return jsonify(annonser.wanted_basis(_user()))
    if "kull" in request.args:
        return jsonify(annonser.litter_basis(_user(), request.args.get("kull", type=int)))
    number, individual_id = request.args.get("kanin"), request.args.get("id", type=int)
    return jsonify(annonser.draft_basis(_user(), number, individual_id))


@annonser_bp.route("/kullar", methods=["GET"])  # [Next.js]
@json_login_required
def litters():
    return jsonify(annonser.on_litters(_user(), request.args.get("besattning", type=int)))


@annonser_bp.route("/<int:ad_id>", methods=["GET"])  # [Next.js]
def show(ad_id):
    return jsonify(annonser.read(_user(), ad_id))


def _no_picture():
    return problem(404, "Not Found", "Bilden finns inte.")


@annonser_bp.route("/<int:ad_id>/bild/<uuid:photo_id>", methods=["GET"])  # [Next.js]
@limiter.limit("600 per minute")  # in place of the default 100: a list of ads is more than that
def image(ad_id, photo_id):
    size = request.args.get("s", "stor")
    found = annonser.picture(_user(), ad_id, photo_id, size) if size in ("stor", "liten") else None
    if found is None:
        return _no_picture()
    data, stored = found
    etag = hashlib.sha256(size.encode() + data).hexdigest()  # of the source, so that a 304 encodes nothing
    response = Response(mimetype="image/jpeg")
    response.set_etag(etag)
    response.headers["Cache-Control"] = "private, no-cache"  # checked again: a removed photo stops at once
    response.make_conditional(request)  # decides before there is a body: If-Match overrides If-None-Match
    if response.status_code != 304:
        try:
            response.set_data(data if stored else rabbit_photo.jpeg(data, size))
        except OSError:  # not an image
            return _no_picture()
    return response


@annonser_bp.route("", methods=["POST"])  # [Next.js]
@json_login_required
def create():
    user, body = _user(), _body()
    _require_account(user, body.get("konto"))
    ad = annonser.save_draft(user, body)
    return jsonify(id=ad.id, **annonser.edit_view(ad)), 201


@annonser_bp.route("/<int:ad_id>/redigera", methods=["GET"])  # [Next.js]
@json_login_required
def edit(ad_id):
    return jsonify(annonser.edit_view(_own(ad_id)))


@annonser_bp.route("/<int:ad_id>", methods=["PATCH"])  # [Next.js]
@json_login_required
def change(ad_id):
    body = _body()
    ad = annonser.update(_user(), _own(ad_id), body, body.get("seen_updated_at"))
    return jsonify(annonser.edit_view(ad))


@annonser_bp.route("/<int:ad_id>/forhandsgranska", methods=["POST"])  # [Next.js]
@json_login_required
def preview(ad_id):
    return jsonify(annonser.preview(_user(), _own(ad_id), _body()))


@annonser_bp.route("/<int:ad_id>/publicera", methods=["POST"])  # [Next.js]
@json_login_required
def publish(ad_id):
    ad = annonser.publish(_user(), _own(ad_id), _body().get("seen_updated_at"))
    return jsonify(annonser.edit_view(ad))


@annonser_bp.route("/<int:ad_id>/forlang", methods=["POST"])  # [Next.js]
@json_login_required
def extend(ad_id):
    return jsonify(annonser.edit_view(annonser.extend(_own(ad_id))))


@annonser_bp.route("/<int:ad_id>/avsluta", methods=["POST"])  # [Next.js]
@json_login_required
def end(ad_id):
    ad = annonser.end(_user(), _ad(ad_id), _body().get("note"))
    return jsonify(state=annonser.state(ad))


# The reminder's link: no login, and the token only in the body, never in an address that a log keeps.
@annonser_bp.route("/lank/visa", methods=["POST"])  # [Next.js]
@limiter.limit("20 per minute")
def link_show():
    return jsonify(kontakt.link_view(_body().get("token")))


@annonser_bp.route("/lank/forlang", methods=["POST"])  # [Next.js]
@limiter.limit("20 per minute")
def link_extend():
    return jsonify(expires_at=kontakt.link_extend(_body().get("token")).isoformat())


@annonser_bp.route("/lank/avsluta", methods=["POST"])  # [Next.js]
@limiter.limit("20 per minute")
def link_end():
    kontakt.link_end(_body().get("token"))
    return jsonify(state="borttagen")


def _answer(message, code_required):
    return jsonify(message_id=message.id, code_required=code_required, reply_to=message.sender_email), 202


@annonser_bp.route("/<int:ad_id>/svar", methods=["POST"])  # [Next.js]
def reply(ad_id):
    ad, user, body = annonser.live_or_error(ad_id), _user(), _body()
    _require_account(user, body.get("konto"))
    message = (body.get("body"), body.get("email"), body.get("browser"))
    trap = bool(body.get("webbplats"))  # the hidden field: only a bot fills it in
    return _answer(*kontakt.reply(ad, user, *message, trap=trap, again=body.get("igen") is True))


@annonser_bp.route("/<int:ad_id>/svar/kod", methods=["POST"])  # [Next.js]
def reply_code(ad_id):
    body = _body()
    message = kontakt.confirm(ad_id, body.get("message_id"), body.get("browser"), body.get("code"), _user())
    return _answer(message, False)


@annonser_bp.route("/<int:ad_id>/avsandare", methods=["GET"])  # [Next.js]
def sender(ad_id):
    return jsonify(kontakt.sender_view(_user(), annonser.live_or_error(ad_id)))


@annonser_bp.route("/<int:ad_id>/kontaktuppgifter", methods=["POST"])  # [Next.js]
def contact_details(ad_id):
    return jsonify(kontakt.contact_details(ad_id, _user()))


@annonser_bp.route("/<int:ad_id>/anmal", methods=["POST"])  # [Next.js]
def report(ad_id):
    ad, body = annonser.live_or_error(ad_id), _body()
    if not body.get("webbplats"):  # the hidden field, as in reply
        kontakt.report(ad, _user(), body.get("body"), body.get("email"))
    return jsonify({}), 202
