"""
Undo a registration (#429): what the registration box shows, and the undo itself. See ADR-0017, ADR-0019. And the
genebank manager's correction of a registered rabbit's number (#484).
"""

from flask import Blueprint, jsonify, request
from flask_login import current_user
from utils import inbox_purge
from utils.data_access import _visible
from utils.database import Individual, User
from utils.individual_correction import correct
from utils.individual_number_v2 import RosterActionError
from utils.registration import invalidate_herd_cache
from utils.registration_undo import correct_registration, registration_status, undo_registration

from .common import json_login_required, problem
from .individual_v2_create import registration_response

registration_undo_v2_bp = Blueprint("registration_undo_v2", __name__, url_prefix="/api")


def _readable(user, individual):
    return individual is not None and individual.origin_herd.genebank_id in user.accessible_genebanks


@registration_undo_v2_bp.route("/v2/individual/<int:id>/registration", methods=["GET"])
@json_login_required
def get_registration(id):
    """GET /api/v2/individual/<id>/registration: the registration box of the rabbit."""
    user = User.get_by_id(current_user.id)
    individual = Individual.get_or_none(Individual.id == id)
    if not _readable(user, individual):
        return problem(404, "Not Found", "Kaninen finns inte.")
    return jsonify(registration_status(user, individual)), 200


@registration_undo_v2_bp.route("/v2/individual/<int:id>/undo-registration", methods=["POST"])
@json_login_required
def post_undo_registration(id):
    """POST /api/v2/individual/<id>/undo-registration {"number", "reason"?}: release the rabbit and its litter."""
    body = request.get_json(silent=True)
    if not isinstance(body, dict) or not isinstance(body.get("number"), str):
        return problem(400, "Bad Request", "Ange kaninens nummer.", field="number")
    try:
        done = undo_registration(
            User.get_by_id(current_user.id), id, shown_number=body["number"], reason=body.get("reason")
        )
    except RosterActionError as exc:
        return problem(exc.status, exc.title, exc.detail, **exc.extra)
    inbox_purge.remove_originals(done.pop("copies"), folder="inkorg/kopia")
    invalidate_herd_cache(Individual.get_by_id(id))
    return jsonify(done), 200


@registration_undo_v2_bp.route("/v2/individual/<int:id>/correct-registration", methods=["POST"])
@json_login_required
def post_correct_registration(id):
    """Apply the dialog's correction if the values it showed are still current."""
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return problem(400, "Bad Request", "Ange registreringens visade och rättade uppgifter.")
    try:
        registered = correct_registration(
            current_user, id, body.get("values"), shown=body.get("shown"), reason=body.get("reason")
        )
    except RosterActionError as exc:
        return problem(exc.status, exc.title, exc.detail, **exc.extra)
    rabbit = registered.individual
    invalidate_herd_cache(rabbit)
    certificate = str(rabbit.digital_certificate) if rabbit.digital_certificate is not None else rabbit.certificate
    return jsonify(registration_response(registered, certificate, None)), 200


@registration_undo_v2_bp.route("/v2/individual/<int:id>/nummer", methods=["GET"])
@json_login_required
def get_number(id):
    """
    GET /api/v2/individual/<id>/nummer: the rabbit's number now (#484). A link that names a rabbit by id, as "Tillbaka
    till" after Numrera om and the parents of a + Ny kull filled in, shows the number it has when it is followed.
    """
    individual = Individual.get_or_none(Individual.id == id)
    if individual is None or not _visible(individual, User.get_by_id(current_user.id)):  # as the rabbit's page
        return problem(404, "Not Found", "Kaninen finns inte.")
    return jsonify({"id": individual.id, "number": individual.number, "name": individual.name}), 200


@registration_undo_v2_bp.route("/v2/individual/<int:id>/correction", methods=["POST"])
@json_login_required
def post_correction(id):
    """
    POST /api/v2/individual/<id>/correction {"kind", "position"?, "ear"?, "reason"?, "confirm", "expected"?}: the
    choices, the preview (the save, rolled back) or, with confirm, the save of the plan whose hash is `expected` (#484).
    """
    body = request.get_json(silent=True)
    if not isinstance(body, dict) or not isinstance(body.get("confirm", False), bool):
        return problem(400, "Bad Request", "Ange vad som ska rättas.")
    confirm = body.get("confirm", False)
    try:
        answer = correct(User.get_by_id(current_user.id), id, body, confirm=confirm)
    except RosterActionError as exc:
        return problem(exc.status, exc.title, exc.detail, **exc.extra)
    if confirm:  # after the commit only: the preview rebuilds no cache
        invalidate_herd_cache(Individual.get_by_id(id))
    return jsonify(answer), 200
