"""
Breeding CRUD v2 endpoints.

Thin route handlers — business logic in data_access.py.
See ADR-0007 for conventions, ADR-0008 for Server-First architecture.
"""

import logging
from datetime import date

import utils.data_access as da
from flask import Blueprint, jsonify, request, session
from utils.herd_contact import ContactConflict, ContactForbidden
from utils.individual_commands import LITTER_CHANGED, IndividualRefused, confirm_litter_size

from .common import contact_problem, json_login_required, problem

breeding_bp = Blueprint("breeding", __name__, url_prefix="/api")


@breeding_bp.route("/v2/breeding", methods=["POST"])
@json_login_required
def create_breeding():
    """Register a new mating event. Returns 201 + full breeding entity."""
    form = request.get_json(silent=True)
    if not form or not isinstance(form, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")

    user_uuid = session.get("user_id")
    result = da.register_breeding(form, user_uuid)

    if result.get("status") == "error":
        msg = result.get("message", "Unknown error")
        if "problem_status" in result:
            extra = {"code": result["code"]} if "code" in result else {}
            return problem(result["problem_status"], result["title"], msg, **extra)
        if msg == "Forbidden":
            code = 403
        elif "already registered" in msg.lower():
            code = 409
        else:
            code = 400
        return problem(code, "Registration failed", msg)

    # Cache invalidation (best-effort)
    _invalidate_breeding(result.get("breeding_id"))

    # Return full entity
    breeding = da.get_breeding_event(result["breeding_id"], user_uuid)
    if result.get("warnings"):
        breeding["warnings"] = result["warnings"]
    return jsonify(breeding), 201


@breeding_bp.route("/v2/breeding/<int:breeding_id>", methods=["PATCH"])
@json_login_required
def update_breeding_v2(breeding_id):
    """Update a breeding event. Returns 200 + full updated entity."""
    form = request.get_json(silent=True)
    if not form or not isinstance(form, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")

    user_uuid = session.get("user_id")

    # Verify breeding exists
    existing = da.get_breeding_event(breeding_id, user_uuid)
    if not existing:
        return problem(404, "Not Found", f"Breeding {breeding_id} not found")

    # Capture old genebank IDs before update (breeding can span genebanks)
    from utils.cache_invalidation import get_genebank_ids_for_breeding

    old_genebank_ids = set()
    try:
        old_genebank_ids = get_genebank_ids_for_breeding(breeding_id)
    except Exception:
        logging.warning("Could not resolve old genebank for breeding %s", breeding_id)

    form["id"] = breeding_id
    try:
        result = da.update_breeding(
            form, user_uuid, check_birth_herd=True, require_date_reason=True, parents_by_correction=True
        )
    except Exception:
        logging.exception("Unexpected error updating breeding %s", breeding_id)
        return problem(500, "Internal Server Error", "An unexpected error occurred during the update.")

    if result.get("status") == "error":
        msg = result.get("message", "Unknown error")
        if "problem_status" in result:
            extra = {key: result[key] for key in ("code", "field") if key in result}
            return problem(result["problem_status"], result["title"], msg, rows=result.get("rows", []), **extra)
        code = 403 if msg == "Forbidden" else 400
        return problem(code, "Update failed", msg)

    # Cache invalidation: old + new genebanks
    try:
        new_genebank_ids = get_genebank_ids_for_breeding(breeding_id)
        from utils.cache_invalidation import trigger_invalidation

        for gid in old_genebank_ids | new_genebank_ids:
            trigger_invalidation(gid)
    except Exception:
        logging.warning("Cache invalidation failed for breeding %s", breeding_id)

    updated = da.get_breeding_event(breeding_id, user_uuid)
    if result.get("warnings"):
        updated["warnings"] = result["warnings"]
    return jsonify(updated), 200


@breeding_bp.route("/v2/breeding/<int:breeding_id>/antal", methods=["POST"])
@json_login_required
def confirm_litter_count(breeding_id):
    """Min besättning's "Bekräfta antalet": the count alive at 6 weeks of a litter, which clears "preliminärt"."""
    form = request.get_json(silent=True)
    count = form.get("litter_size6w") if isinstance(form, dict) else None
    if type(count) is not int:  # True is an int too
        return problem(400, "Bad Request", "Ange antal levande vid 6 veckor som ett heltal.")
    try:
        confirm_litter_size(da.fetch_user_info(session.get("user_id")), breeding_id, count)
    except IndividualRefused as exc:
        message = exc.envelope.get("message")
        # no right to the litter reads as no litter: nothing about it is told to whoever may not write it
        if message in ("Forbidden", "Kullen finns inte.", "Individual not found"):
            return problem(404, "Not Found", "Kullen finns inte.")
        if message == LITTER_CHANGED:
            return problem(409, "Conflict", message)
        return problem(422, "Update failed", message)
    _invalidate_breeding(breeding_id)
    return jsonify(da.get_breeding_event(breeding_id, session.get("user_id"))), 200


@breeding_bp.route("/v2/breeding/<int:breeding_id>", methods=["DELETE"])
@json_login_required
def delete_breeding_v2(breeding_id):
    """Remove a litter or mating. Returns 204 on success."""
    user_uuid = session.get("user_id")

    existing = da.get_breeding_event(breeding_id, user_uuid)
    if not existing:
        return problem(404, "Not Found", f"Breeding {breeding_id} not found")

    roster = request.args.get("roster", type=int)
    if "roster" in request.args and (roster is None or roster < 0):
        return problem(400, "Bad Request", "roster must be a non-negative integer")
    mating = request.args.get("mating")
    if mating is not None and mating not in ("keep", "delete"):
        return problem(400, "Bad Request", "mating must be keep or delete")
    born = request.args.get("born", type=date.fromisoformat)
    if "born" in request.args and (born is None or born.isoformat() != request.args["born"]):
        return problem(400, "Bad Request", "born must be a date in YYYY-MM-DD format")

    # Capture genebank IDs before deletion
    from utils.cache_invalidation import get_genebank_ids_for_breeding

    genebank_ids = set()
    try:
        genebank_ids = get_genebank_ids_for_breeding(breeding_id)
    except Exception:
        logging.warning("Could not resolve genebank for breeding %s", breeding_id)

    # Without a confirmed roster count an unpromoted roster blocks the delete (has_bunnies); legacy cascades it.
    result = da.delete_breeding(
        breeding_id,
        user_uuid,
        only_open=request.args.get("only_open") == "1",
        keep_roster=True,
        roster=roster,
        mating=mating,
        born=born,
    )

    if result.get("status") == "error":
        msg = result.get("message", "Unknown error")
        if "title" in result:
            return problem(409, result["title"], msg)
        if msg == da.BIRTH_KEPT:
            return problem(409, "has_birth", msg)
        if msg == da.HAS_ROSTER:
            return problem(409, "has_bunnies", msg)
        if "behörighet" in msg.lower() or msg == "Forbidden":
            return problem(403, "Forbidden", msg)
        if "individer" in msg.lower():
            return problem(409, "Conflict", msg)
        return problem(400, "Delete failed", msg)

    # Cache invalidation
    try:
        from utils.cache_invalidation import trigger_invalidation

        for gid in genebank_ids:
            trigger_invalidation(gid)
    except Exception:
        logging.warning("Cache invalidation failed for breeding %s", breeding_id)

    return "", 204


@breeding_bp.route("/v2/breeding/<int:breeding_id>/birth", methods=["POST"])
@json_login_required
def register_birth_v2(breeding_id):
    """Register birth on an existing breeding. Returns 200 + full updated breeding."""
    form = request.get_json(silent=True)
    if not form or not isinstance(form, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")

    user_uuid = session.get("user_id")

    existing = da.get_breeding_event(breeding_id, user_uuid)
    if not existing:
        return problem(404, "Not Found", f"Breeding {breeding_id} not found")

    litter_number = form.get("litter_number")  # chosen when the birth gets its number (#513)
    if litter_number is not None and type(litter_number) is not int:
        return problem(400, "Bad Request", "litter_number must be an integer")

    form["id"] = breeding_id
    result = da.register_birth(form, user_uuid, litter_number=litter_number, new_litter=True)

    if result.get("status") == "error":
        msg = result.get("message", "Unknown error")
        if msg == da.CHOSEN_NUMBER_TAKEN:
            return problem(409, "litter_numbers_changed", msg)
        if "problem_status" in result:
            extra = {"code": result["code"]} if "code" in result else {}
            return problem(result["problem_status"], result.get("title", "Forbidden"), msg, **extra)
        if msg == "Forbidden":
            return problem(403, "Forbidden", msg)
        if "already registered" in msg.lower():
            return problem(409, "Conflict", msg)
        return problem(400, "Birth registration failed", msg)

    # Cache invalidation
    _invalidate_breeding(breeding_id)

    updated = da.get_breeding_event(breeding_id, user_uuid)
    if result.get("warnings"):
        updated["warnings"] = result["warnings"]
    # An out-of-order birth is appended at the end of the number series; pass
    # the conflicts through so the UI can offer renumbering immediately.
    if result.get("litter_number_conflicts"):
        updated["litter_number_conflicts"] = result["litter_number_conflicts"]
    return jsonify(updated), 200


@breeding_bp.route("/v2/herd/<herd_id>", methods=["PATCH"])
@json_login_required
def update_herd_v2(herd_id):
    """Update herd info. Returns 200 + full herd entity."""
    form = request.get_json(silent=True)
    if not form or not isinstance(form, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")

    user_uuid = session.get("user_id")

    # Resolve herd code to numeric ID via data access layer
    numeric_id = da.herd_to_herdid(herd_id)
    if numeric_id is None:
        return problem(404, "Not Found", f"Herd {herd_id} not found")

    form["id"] = numeric_id
    try:
        result = da.update_herd(form, user_uuid)
    except (ContactConflict, ContactForbidden) as err:
        return contact_problem(err)

    if result.get("status") == "error":
        msg = result.get("message", "Unknown error")
        code = 403 if msg == "Forbidden" else 400
        return problem(code, "Forbidden" if code == 403 else "Update failed", msg)

    # Cache invalidation
    try:
        from utils.cache_invalidation import get_genebank_id_for_herd_id, trigger_invalidation

        for gid in get_genebank_id_for_herd_id(numeric_id):
            trigger_invalidation(gid)
    except Exception:
        logging.warning("Cache invalidation failed for herd %s", herd_id)

    # Return full herd entity
    herd_data = da.get_herd(herd_id, user_uuid)
    if herd_data:
        return jsonify(herd_data), 200
    return problem(500, "Internal error", "Could not reload herd after update")


def _invalidate_breeding(breeding_id):
    """Best-effort cache invalidation for a breeding event."""
    if not breeding_id:
        return
    try:
        from utils.cache_invalidation import get_genebank_ids_for_breeding, trigger_invalidation

        for gid in get_genebank_ids_for_breeding(breeding_id):
            trigger_invalidation(gid)
    except Exception:
        logging.warning("Cache invalidation failed for breeding %s", breeding_id)
