"""
The intake queue's mail round trip (docs/inkorg.md): "Svara avsändaren" and "Fråga uppfödaren", and the Gmail
reader's status for those working the queue. The rules live in utils/inbox_gmail.py (ADR-0007).
"""

import utils.inbox as inbox
import utils.inbox_gmail as inbox_gmail
from flask import Blueprint, jsonify
from flask_login import current_user

from .common import json_login_required
from .inbox import _body, _locked, _queue_worker, _then_item

inbox_gmail_bp = Blueprint("inbox_gmail", __name__, url_prefix="/api/v2")


def _ask(item_id, to):
    body = _body()

    def ask(item):
        if body.get("to") not in (None, to):  # a client of another version: never mail the wrong person
            raise inbox.InboxError(400, f"to ska vara {to} här, eller utelämnas.")
        inbox_gmail.ask_breeder(
            item,
            current_user,
            body.get("text"),
            body.get("document"),
            body.get("crop"),
            body.get("rotation"),
            body.get("straighten"),
            to=to,
            herd=body.get("herd") if to == "innehavaren" else None,
            held_rabbit=body.get("held_rabbit") if to == "innehavaren" else None,
            new_paper_for=body.get("new_paper_for") if to == "innehavaren" else None,
            paper_letter=body.get("paper_letter") if to == "innehavaren" else None,
            seen_paper=body.get("seen_paper") if to == "innehavaren" else None,
            by_hand=to == "innehavaren" and body.get("by_hand") is True,
        )

    return _locked(item_id, _then_item(ask))


# [Next.js] "Fråga uppfödaren": the handler mails a question to the holder of the herd they chose (body "herd");
# the item waits for the answer. Not …/fraga, which mailed the item's herd: an older API refuses the route rather
# than ignore the herd chosen.
@inbox_gmail_bp.route("/inkorg/<int:item_id>/fraga-besattning", methods=["POST"])
@json_login_required
@_queue_worker
def ask_breeder(item_id):
    return _ask(item_id, "innehavaren")


# [Next.js] "Svara avsändaren": the same to the item's sender. A route of its own, so an older API answers 404 rather
# than mail the holder.
@inbox_gmail_bp.route("/inkorg/<int:item_id>/svara", methods=["POST"])
@json_login_required
@_queue_worker
def answer_sender(item_id):
    return _ask(item_id, "avsandaren")


# [Next.js] "Fråga genbanksansvarig": the same to the other managers of the item's genebank.
@inbox_gmail_bp.route("/inkorg/<int:item_id>/fraga-genbanksansvarig", methods=["POST"])
@json_login_required
@_queue_worker
def ask_managers(item_id):
    return _ask(item_id, "genbanksansvarig")


# [Next.js] The alarm at the top of the queue: the Gmail reader's last run and error.
@inbox_gmail_bp.route("/inkorg/status", methods=["GET"])
@json_login_required
@_queue_worker
def status():
    return jsonify({"gmail": inbox_gmail.status()})
