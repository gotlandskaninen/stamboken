"""Avelsråden (stamboken #165), for logged-in users only (utils/avelsrad.py)."""

from flask import Blueprint, jsonify
from utils import avelsrad

from .common import json_login_required

avelsrad_v2_bp = Blueprint("avelsrad_v2", __name__, url_prefix="/api/v2")


# [Next.js] The page under Resurser. "text" is null when there is no file.
@avelsrad_v2_bp.route("/avelsrad", methods=["GET"])
@json_login_required
def text():
    return jsonify({"text": avelsrad.las_avelsrad()})
