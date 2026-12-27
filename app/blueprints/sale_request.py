"""[Next.js] A buyer asks the herd holding a rabbit to sell it to the buyer's herd; the seller answers (#374)."""

import utils.data_access as da
import utils.inbox as inbox
import utils.sale_request as sale_request
from flask import Blueprint, jsonify, request, session
from flask_login import current_user
from utils.database import InboxItem
from utils.herd_tracking import HerdTrackingError
from utils.individual_commands import IndividualRefused

from .common import json_login_required, problem
from .inbox import _command_problem, _invalidate, _locked, _queue_worker

sale_request_bp = Blueprint("sale_request", __name__, url_prefix="/api/v2")

_TITLES = {400: "Bad Request", 403: "Forbidden", 404: "Not Found", 409: "Conflict"}


def _user():
    return da.fetch_user_info(session.get("user_id"))


def _refused(exc):
    extra = {"field": exc.field} if exc.field else {}
    return problem(exc.status, _TITLES[exc.status], exc.detail, **extra)


def _body():
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}


@sale_request_bp.route("/forsaljningsbegaran/kanin", methods=["GET"])
@json_login_required
def find_rabbit():
    """The buyer's form: the rabbit's name and the herd that holds it, before the request is sent."""
    try:
        _, rabbit, seller = sale_request.find(_user(), request.args.get("herd"), request.args.get("number"))
    except sale_request.SaleRequestError as exc:
        return _refused(exc)
    return jsonify({"number": rabbit.number, "name": rabbit.name, "herd": seller.herd}), 200


@sale_request_bp.route("/forsaljningsbegaran", methods=["GET"])
@json_login_required
def list_requests():
    try:
        return jsonify(sale_request.listing(_user(), request.args.get("herd"))), 200
    except sale_request.SaleRequestError as exc:
        return _refused(exc)


@sale_request_bp.route("/forsaljningsbegaran", methods=["POST"])
@json_login_required
def create_request():
    body = _body()
    try:
        created = sale_request.create(
            _user(), body.get("herd"), body.get("number"), body.get("sale_date"), body.get("seller")
        )
    except sale_request.SaleRequestError as exc:
        return _refused(exc)
    except HerdTrackingError as exc:  # the lock helper's 409: the rabbit's litter changed meanwhile
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)
    return jsonify({"id": created.id, "escalated": sale_request.escalated(created)}), 201


@sale_request_bp.route("/forsaljningsbegaran/<int:request_id>/godkann", methods=["POST"])
@json_login_required
def approve_request(request_id):
    try:
        # "manager": the queue's answer in the seller's place (#542)
        approved = sale_request.approve(_user(), request_id, _body().get("sale_date"), _body().get("manager") is True)
    except sale_request.SaleRequestError as exc:
        return _refused(exc)
    except (IndividualRefused, HerdTrackingError) as exc:  # the register's no: the request keeps waiting
        return _command_problem(exc)
    _invalidate(approved.individual)  # after the commit, as the inbox's sale
    return jsonify({"state": "godkand"}), 200


@sale_request_bp.route("/forsaljningsbegaran/<int:request_id>/avvisa", methods=["POST"])
@json_login_required
def reject_request(request_id):
    try:
        rejected = sale_request.reject(_user(), request_id, _body().get("reason"), _body().get("manager") is True)
    except sale_request.SaleRequestError as exc:
        return _refused(exc)
    except HerdTrackingError as exc:
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)
    # the seller's no waits for genbanksansvarig (#542): "vantar", escalated
    return jsonify({"state": rejected.state, "escalated": sale_request.escalated(rejected)}), 200


@sale_request_bp.route("/forsaljningsbegaran/<int:request_id>/datum-okant", methods=["POST"])
@json_login_required
def date_unknown(request_id):
    """[Next.js] #761: the seller does not know an undated request's date either; genbanksansvarig gets it."""
    try:
        sale_request.date_unknown(_user(), request_id)
    except sale_request.SaleRequestError as exc:
        return _refused(exc)
    except HerdTrackingError as exc:
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)
    return jsonify({"state": "vantar", "escalated": True}), 200


@sale_request_bp.route("/forsaljningsbegaran/<int:request_id>/dra-tillbaka", methods=["POST"])
@json_login_required
def retract_request(request_id):
    try:
        sale_request.retract(_user(), request_id)
    except sale_request.SaleRequestError as exc:
        return _refused(exc)
    except HerdTrackingError as exc:
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)
    return jsonify({"state": "atertagen"}), 200


# [Next.js] "Köpt kanin" in the item's certificate form (#374): the rabbit a number names, read or typed by the handler,
# its number or its certificate's, and the herd holding it, before the request is sent.
@sale_request_bp.route("/inkorg/<int:item_id>/forsaljningsbegaran/kanin", methods=["GET"])
@json_login_required
@_queue_worker
def find_for_item(item_id):
    item = InboxItem.get_or_none(InboxItem.id == item_id)  # a read: no lock
    if item is None:
        return problem(404, "Hittades inte", "Posten finns inte.")
    try:
        return jsonify(sale_request.find_for_item(current_user, item, request.args.get("q"))), 200
    except sale_request.SaleRequestError as exc:
        return _refused(exc)
    except inbox.InboxError as exc:
        return problem(exc.status, exc.title, exc.detail)


# [Next.js] "Skapa försäljningsbegäran" (#374 step 2): the item's handler asks the herd holding the rabbit its
# certificate is of to sell it to the item's herd; the item waits for the answer. With "decide", genbanksansvarig
# registers the sale at once when nobody can be asked (#450); with "signed", any handler does (#734).
@sale_request_bp.route("/inkorg/<int:item_id>/forsaljningsbegaran", methods=["POST"])
@json_login_required
@_queue_worker
def create_from_item(item_id):
    body = _body()
    registered = []

    def make(item):
        created = sale_request.create_for_item(
            current_user,
            item,
            body.get("document"),
            body.get("number"),
            body.get("sale_date"),
            body.get("seller"),
            body.get("buyer"),
            decide=body.get("decide") is True,
            signed=body.get("signed") is True,
            compared_rabbit=body.get("compared_rabbit"),
            compared=body.get("compared"),
            registry_kept=body.get("registry_kept"),
            date_unknown=body.get("date_unknown") is True,  # #761: the seller gives it
        )
        if created.state == "godkand":
            registered.append(created.individual)
        return jsonify({"id": created.id, "escalated": sale_request.escalated(created), "state": created.state}), 201

    try:
        answer = _locked(item_id, make)
    except sale_request.SaleRequestError as exc:
        return _refused(exc)
    except (IndividualRefused, HerdTrackingError) as exc:  # the register's no to the sale, or the lock helper's 409
        return _command_problem(exc)
    for rabbit in registered:
        _invalidate(rabbit)  # after the commit, as approve's
    return answer


# [Next.js] "Dra tillbaka begäran" (Jonas 2026-12-07): the item's handler takes back a request the item made while it
# waits, one sent by mistake; the item goes back to them.
@sale_request_bp.route("/inkorg/<int:item_id>/forsaljningsbegaran/<int:request_id>/dra-tillbaka", methods=["POST"])
@json_login_required
@_queue_worker
def retract_from_item(item_id, request_id):
    def take_back(item):
        sale_request.retract_for_item(current_user, item, request_id)
        return jsonify({"state": "atertagen"}), 200

    try:
        return _locked(item_id, take_back)
    except sale_request.SaleRequestError as exc:
        return _refused(exc)
    except HerdTrackingError as exc:  # the lock helper's 409
        return _command_problem(exc)
