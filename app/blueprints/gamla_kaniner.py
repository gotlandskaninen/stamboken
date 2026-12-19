"""Min besättning's "Gamla kaniner att se över" (#420); see utils/gamla_kaniner.py."""

import logging

from flask import Blueprint, jsonify, request
from flask_login import current_user
from utils.arsrapport import today
from utils.database import Herd
from utils.gamla_kaniner import old_rabbits, settle, shown_for, valid_details

from .common import json_login_required, problem

gamla_kaniner_bp = Blueprint("gamla_kaniner", __name__, url_prefix="/api")
logger = logging.getLogger(__name__)

MAX_RABBITS = 500


def _herd(code):
    """The herd the user may edit, else None: a manager's or an admin's too, never GX1/MX1 (shown_for)."""
    herd = Herd.get_or_none(Herd.herd == code)
    return herd if herd is not None and current_user.can_edit(herd.herd) else None


# [Next.js] Min besättning, Kaniner: "Att se över".
@gamla_kaniner_bp.route("/v2/besattning/<herd>/gamla-kaniner", methods=["GET"])
@json_login_required
def list_old(herd):
    found = _herd(herd)
    if found is None:
        return problem(404, "Not Found", "Besättningen finns inte, eller så har du inte tillgång till den.")
    year, rabbits = old_rabbits(found)
    return jsonify({"year": year, "shown": shown_for(found), "rabbits": rabbits})


@gamla_kaniner_bp.route("/v2/besattning/<herd>/gamla-kaniner", methods=["POST"])
@json_login_required
def settle_old(herd):
    found = _herd(herd)
    if found is None:
        return problem(404, "Not Found", "Besättningen finns inte, eller så har du inte tillgång till den.")
    body = request.get_json(silent=True)
    numbers = body.get("individuals") if isinstance(body, dict) else None
    if (
        not isinstance(numbers, list)
        or not 0 < len(numbers) <= MAX_RABBITS
        or not all(isinstance(n, str) for n in numbers)
    ):
        return problem(400, "Ogiltig förfrågan", "Välj kaninerna i individuals.")
    choice = body.get("val")
    day = today()
    try:
        details = valid_details(choice, body, day)
    except ValueError as invalid:
        return problem(400, "Ogiltig förfrågan", str(invalid))
    results = settle(current_user, found, list(dict.fromkeys(numbers)), choice, details, day)
    if any("error" not in r for r in results):
        try:  # best-effort Next.js cache invalidation after the commit, as the other writes: never fails the request
            from utils.cache_invalidation import trigger_invalidation  # pylint: disable=import-outside-toplevel

            trigger_invalidation(found.genebank_id)
        except Exception:  # pylint: disable=broad-except
            logger.warning("Cache invalidation failed after old rabbits were settled", exc_info=True)
    return jsonify({"results": results})
