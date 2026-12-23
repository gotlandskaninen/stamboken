"""
The genetics work list and its export, for Next.js, whose every read is logged (log_export), and the genebank's
limits for the verdict in Provparning (#671) with the litters' mean to compare them with (#681).

The calculations and their cache stay in herdbook.py, which this module never imports
(ADR-0007): herdbook.py hands over the memoized priorities as APP.extensions["genetic_priorities"].
"""

import logging
from datetime import date

import utils.genetics_service as genetics_service
import utils.settings as settings
import utils.work_list as work_list
from flask import Blueprint, Response, current_app, jsonify, request
from flask_login import current_user
from utils.database import DB_PROXY, Genebank, Individual

from .common import DEMO_EXPORT_REFUSED, check_genebank_access, json_login_required, log_export, problem

genetics_bp = Blueprint("genetics", __name__, url_prefix="/api")

logger = logging.getLogger(__name__)


def _unavailable():
    body, status, headers = problem(
        503, "Inte beräknat", "Genetiken kan inte beräknas just nu. Försök igen om en stund."
    )
    return body, status, {**headers, "Retry-After": "30"}


def _not_computed(genebank_id):
    """503 when the genebank's snapshot could not be built, else None.

    Without a snapshot the memoized priorities answer an empty list (_on_snapshot in herdbook.py),
    which must not pass for a genebank with no rabbits: no rows, and no audit row for them.
    """
    try:
        built = genetics_service.snapshot(genebank_id) is not None
    except Exception:  # pylint: disable=broad-except  # a cold build that failed
        logger.warning("The genetics snapshot of genebank %s could not be read", genebank_id, exc_info=True)
        built = False
    return None if built else _unavailable()


def _head_refused():
    """Flask sends HEAD to GET views; a HEAD must not log a read it never sends."""
    body, status, headers = problem(405, "Metoden stöds inte", "Hämta med GET.")
    return body, status, {**headers, "Allow": "GET"}


def _log_read(action, genebank_id, rows, **details):
    """One audit row per read: who, which genebank and which rabbits, by number, never a value."""
    log_export(
        Individual,
        action,
        genebank=genebank_id,
        **details,
        rows=len(rows),
        numbers=[r["individual_id"] for r in rows],
        reason_numbers=work_list.reason_numbers(rows),  # founderdjur named in Skäl
    )


@genetics_bp.route("/v2/genetics/<int:genebank_id>/work-list", methods=["GET"])
@json_login_required
def work_list_rows(genebank_id):
    """The Avelsprioritet list: the priorities with each rabbit's name, sex, birth date and current herd.

    Admin or the genebank's manager (ADR-0014). Every read is logged before the rows are returned
    (owner's decision 2026-11-25), in the demo too, where the rows go at the nightly sync.
    """
    if request.method == "HEAD":
        return _head_refused()
    refused = check_genebank_access(genebank_id) or _not_computed(genebank_id)
    if refused:
        return refused
    priorities = current_app.extensions["genetic_priorities"](genebank_id)
    rows = work_list.with_details(priorities, current_user.accessible_genebanks)
    _log_read("avelsprioritet-lista", genebank_id, rows)
    response = jsonify(rows)
    response.headers["Cache-Control"] = "no-store"  # a cached copy would skip the audit row
    return response


@genetics_bp.route("/v2/genetics/<int:genebank_id>/priorities.csv", methods=["GET"])
@json_login_required
def priorities_csv(genebank_id):
    """The Avelsprioritet list as a CSV file, with one audit row per download naming the rabbits that left.

    Query: `levels` (comma-separated critical, important, normal; default all) and `per_herd=1`.
    Admin or the genebank's manager (ADR-0014). Refused in the demo, whose audit rows go at the nightly sync.
    """
    if request.method == "HEAD":
        return _head_refused()
    refused = check_genebank_access(genebank_id)
    if refused:
        return refused
    # Also a production request from a browser in demo mode (sb_mode, lib/mode.ts): a saved file
    # link must not export real rabbits while the user believes they are in the testmiljö.
    if settings.service.demo_instance or request.cookies.get("sb_mode") == "demo":
        return problem(403, "Inte i testmiljön", DEMO_EXPORT_REFUSED)
    not_computed = _not_computed(genebank_id)
    if not_computed:
        return not_computed
    wanted = set(request.args.get("levels", ",".join(work_list.LEVELS)).split(","))
    if not wanted <= set(work_list.LEVELS):
        return problem(400, "Okänd nivå", f"levels tar {', '.join(work_list.LEVELS)}.")
    levels = [level for level in work_list.LEVELS if level in wanted]
    per_herd = request.args.get("per_herd") == "1"

    priorities = current_app.extensions["genetic_priorities"](genebank_id)
    rows = work_list.select(work_list.with_details(priorities, current_user.accessible_genebanks), levels, per_herd)
    body = work_list.priorities_csv(rows)
    # Logged before the file is returned: no download without its row.
    _log_read("avelsprioritet", genebank_id, rows, levels=levels, per_herd=per_herd)
    filename = f"avelsprioritet-genbank-{genebank_id}-{date.today().isoformat()}.csv"
    return Response(
        body,
        mimetype="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",  # a cached copy would skip the audit row
        },
    )


def _is_percent(value):
    """0–100 with at most two decimals, as the offspring's F has. Not a bool; NaN fails the comparison."""
    return type(value) in (int, float) and 0 <= value <= 100 and round(value, 2) == value


def _limits_refused(body):
    """The 400 for a body without the shown limits or with unreasonable new ones, otherwise None."""
    if not isinstance(body, dict) or not {"good_max", "check_max", "shown"} <= body.keys():
        return problem(400, "Ogiltig begäran", "Ange good_max, check_max och shown.")
    good_max, check_max = body["good_max"], body["check_max"]
    if not _is_percent(good_max) or not (check_max is None or _is_percent(check_max)):
        return problem(400, "Ogiltig gräns", "Ange gränserna i procent, från 0 till 100, med högst två decimaler.")
    if check_max is not None and check_max < good_max:
        return problem(400, "Ogiltig gräns", "Utred närmare upp till kan inte vara lägre än Bra upp till.")
    return None


def _no_genebank(genebank_id):
    return problem(404, "Genbank saknas", f"Ingen genbank med id {genebank_id}.")


@genetics_bp.route("/v2/genetics/<int:genebank_id>/inbreeding-limits", methods=["GET"])
@json_login_required
def inbreeding_limits(genebank_id):
    """The genebank's limits for the verdict in Provparning, in percent: {good_max, check_max}; check_max may be null.

    Admin or the genebank's manager (ADR-0014).
    """
    refused = check_genebank_access(genebank_id)
    if refused:
        return refused
    genebank = Genebank.get_or_none(Genebank.id == genebank_id)
    return jsonify(genebank.inbreeding_limits()) if genebank else _no_genebank(genebank_id)


@genetics_bp.route("/v2/genetics/<int:genebank_id>/inbreeding-limits", methods=["PUT"])
@json_login_required
def set_inbreeding_limits(genebank_id):
    """Set them. Body: {good_max, check_max, shown}, where `shown` is the limits the form was opened with.

    Admin or the genebank's manager (ADR-0014). 409 when the limits have changed since `shown`. The genebank's audit
    trigger logs the change.
    """
    body = request.get_json(silent=True)
    refused = check_genebank_access(genebank_id) or _limits_refused(body)
    if refused:
        return refused
    with DB_PROXY.atomic():
        genebank = Genebank.select().where(Genebank.id == genebank_id).for_update().get_or_none()
        if genebank is None:
            return _no_genebank(genebank_id)
        if body["shown"] != genebank.inbreeding_limits():
            return problem(
                409,
                "Gränserna har ändrats",
                "Gränserna har ändrats sedan sidan öppnades. Ladda om sidan och försök igen.",
            )
        genebank.inbreeding_good_max = float(body["good_max"])
        genebank.inbreeding_check_max = None if body["check_max"] is None else float(body["check_max"])
        genebank.save(only=[Genebank.inbreeding_good_max, Genebank.inbreeding_check_max])
    return jsonify(genebank.inbreeding_limits())


@genetics_bp.route("/v2/genetics/<int:genebank_id>/litter-inbreeding", methods=["GET"])
@json_login_required
def litter_inbreeding(genebank_id):
    """The mean F of the last closed report year's litters, to compare the limits with (#681).

    {year, mean, litters, uncounted}, see genetics_service.litter_inbreeding. Admin or the genebank's manager
    (ADR-0014).
    """
    refused = check_genebank_access(genebank_id)
    if refused:
        return refused
    if not Genebank.select().where(Genebank.id == genebank_id).exists():
        return _no_genebank(genebank_id)
    try:
        return jsonify(genetics_service.litter_inbreeding(genebank_id))
    except genetics_service.SnapshotNotReady:
        return _unavailable()
