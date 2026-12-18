"""Rabbits a member bought that wait in GX1/MX1 for the member's herd (#507); see utils/bought_rabbits.py."""

import logging

from flask import Blueprint, jsonify, request
from flask_login import current_user
from utils.bought_rabbits import move_waiting, waiting
from utils.herd_tracking import HerdTrackingError
from utils.individual_commands import IndividualRefused

from .common import json_login_required, problem

bought_rabbits_bp = Blueprint("bought_rabbits", __name__, url_prefix="/api")
logger = logging.getLogger(__name__)


def _view(w):
    return {
        "number": w["number"],
        "name": w["name"],
        "genebank": w["genebank"],
        "bought_on": w["bought_on"].isoformat(),
        "herd": w["herd"],
        "move_date": w["move_date"].isoformat(),
    }


# [Next.js] Min besättning: "Du har N köpta kaniner som väntar".
@bought_rabbits_bp.route("/v2/kopta-kaniner", methods=["GET"])
@json_login_required
def list_bought():
    return jsonify({"rabbits": [_view(w) for w in waiting(current_user)]})


@bought_rabbits_bp.route("/v2/kopta-kaniner", methods=["POST"])
@json_login_required
def move_bought():
    body = request.get_json(silent=True)
    numbers = body.get("individuals") if isinstance(body, dict) else None
    if not isinstance(numbers, list) or not numbers or not all(isinstance(n, str) for n in numbers):
        return problem(400, "Ogiltig förfrågan", "Ange kaninerna som ska flyttas i individuals.")
    try:
        moved = move_waiting(current_user, numbers)
    except IndividualRefused as refused:
        return problem(409, "Kaninen väntar inte", str(refused))
    except HerdTrackingError as refused:  # the policy, a date or an invariant: nothing was saved
        return problem(409, "Kaninen kan inte flyttas", str(refused))
    try:  # best-effort Next.js cache invalidation after the commit, as the other writes: never fails the request
        from utils.cache_invalidation import trigger_invalidation  # pylint: disable=import-outside-toplevel

        for genebank_id in {w["target"].genebank_id for w in moved}:
            trigger_invalidation(genebank_id)
    except Exception:  # pylint: disable=broad-except
        logger.warning("Cache invalidation failed after a move of bought rabbits", exc_info=True)
    return jsonify({"moved": [_view(w) for w in moved]})
