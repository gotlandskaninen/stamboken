"""
Individual listing endpoints.

Thin route handlers — business logic belongs in data_access.py.
See ADR-0007 for blueprint conventions.
"""

import logging
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import utils.annonser as annonser
import utils.data_access as da
import utils.genetics_service as genetics_service
import utils.rabbit_question as rabbit_question
import utils.settings as settings
import utils.sex_request as sex_request
from flask import Blueprint, jsonify, request, session
from flask_login import current_user
from utils.certificate_correction import certificate_changes, open_correction, own_recent
from utils.database import (
    DB_PROXY,
    GENEBANK_MIXED_CODE,
    OUTSIDE_GENEBANK_HERDS,
    DigitalCertificateV2,
    GenebankMixed,
    Herd,
    Individual,
    IndividualCommand,
    snapshot_read,
)
from utils.herd_tracking import HerdTrackingError, sold_before_certificate
from utils.inbox import person_names, rabbits_waiting_for_paper
from utils.individual_commands import (
    IndividualRefused,
    Undo,
    canonical_breeding_id,
    execute,
    has_paper,
    own_recent_commands,
)
from utils.individual_correction import CorrectionGrant
from utils.individual_number_v2 import PAPER_NUMBER_REQUIRED, parse_number

from .common import json_login_required, problem

individuals_bp = Blueprint("individuals", __name__, url_prefix="/api")

logger = logging.getLogger(__name__)


# [Next.js] Paginated individual list for Rabbit Explorer
@individuals_bp.route("/individuals")
@json_login_required
def paginated_individuals():
    """
    Returns paginated, filterable, sortable list of individuals
    the current user has access to.
    """
    user_id = session.get("user_id", None)
    page = request.args.get("page", 1, type=int)
    per_page = request.args.get("per_page", 50, type=int)
    sort = request.args.get("sort", "name")
    order = request.args.get("order", "asc")
    genebank_id = request.args.get("genebank_id", None, type=int)
    search = request.args.get("search", None)
    status = request.args.get("status", None)
    sex = request.args.get("sex", None)
    herd_id = request.args.get("herd_id", None)
    include_historical = request.args.get("include_historical", "false").lower() == "true"
    rex = request.args.get("rex", "").lower() == "true"
    parents = request.args.get("parents", "").lower() == "true"

    result = da.get_paginated_individuals(
        user_id,
        page=page,
        per_page=per_page,
        sort=sort,
        order=order,
        genebank_id=genebank_id,
        search=search,
        status=status,
        sex=sex,
        herd_id=herd_id,
        include_historical=include_historical,
        rex=rex,
        parents=parents,
    )
    if result is None:
        return jsonify({"status": "error", "message": "Not authenticated"}), 401
    return jsonify(result)


# [Next.js] Get individual by number — proper 404, no legacy 200+null quirk.
# Uses a separate /v2/ path so legacy GET /api/individual/<n> stays untouched (ADR-0006).
@individuals_bp.route("/v2/individual/<number>", methods=["GET"])
@json_login_required
def get_individual_v2(number):
    """Get individual by number with RFC 9457 errors."""
    with snapshot_read():  # the access check and every field from one state: the number may pass to another rabbit
        return _individual_v2(number)


def _individual_v2(number):
    user_uuid = session.get("user_id")
    individual = da.get_individual(number, user_uuid)
    if individual is None:
        return problem(404, "Not Found", f"No accessible individual with number {number}")
    # Include updated_at for cache-busting photo URLs (stripped by as_dict for legacy compat)
    from utils.database import Individual as IndividualModel
    from utils.inbox import checked_at, paper_photo_state
    from utils.wrong_certificate import told_what_is_right, warning

    individual["paper_certificate_checked"] = None
    individual["paper_certificate_warning"] = None  # its opposite (#870)
    individual["paper_certificate_told"] = False  # its holder knows what to correct (#879)
    individual["paper_certificate_photo"] = None
    individual["inactive_reason"] = None  # why is_active is false, for a living rabbit (#676)
    individual["ad"] = None
    try:
        ind = IndividualModel.get_by_id(individual["id"])  # the rabbit checked above: the number may have moved
        if ind.updated_at:
            individual["updated_at"] = ind.updated_at.isoformat()
        # The badge everyone who sees the rabbit sees: its paper certificate is in Stamboken, checked against the
        # registry. The copy itself only for those who may see its certificate (…/paper-certificate).
        # Only beside the certificate this answer shows: the rabbit may have been read twice around a change.
        shown = individual.get("certificate") == ind.certificate and not individual.get("digital_certificate")
        if shown and (checked := checked_at(ind)):
            individual["paper_certificate_checked"] = checked.isoformat()
        if not individual.get("digital_certificate"):
            individual["paper_certificate_warning"] = warning(ind)
            individual["paper_certificate_told"] = told_what_is_right(ind)
        if shown:  # Ladda upp intyg (#532), for the one who keeps the rabbit and its breeder
            individual["paper_certificate_photo"] = paper_photo_state(current_user, ind)
        individual["inactive_reason"] = ind.inactive_reason
        individual["ad"] = annonser.on_rabbit(da.fetch_user_info(user_uuid), ind)
        individual["former_numbers"] = da.former_numbers(ind, user_uuid)
    except IndividualModel.DoesNotExist:
        pass
    return jsonify(_with_viewer_rights(individual, user_uuid)), 200


# [Next.js] Where an old number leads (#484): the rabbit's number today as data, since fetchApi follows no redirect.
@individuals_bp.route("/v2/individual/<number>/lookup", methods=["GET"])
@json_login_required
def lookup_individual_number(number):
    found = da.number_lookup(number, session.get("user_id"))
    if found is None:
        return problem(404, "Not Found", f"No accessible individual with number {number}")
    return jsonify({"number": found}), 200


_warned_missing = set()  # (genebank, number) already warned about in this process


# [Next.js] Litters and registered offspring of one rabbit (#52).
@individuals_bp.route("/v2/individual/<number>/offspring", methods=["GET"])
@json_login_required
def get_individual_offspring_v2(number):
    """Same access and 404 as /v2/individual/<number>."""
    user_uuid = session.get("user_id")
    with snapshot_read():  # the access check and the list from one state: the number may pass to another rabbit
        individual = da.get_individual(number, user_uuid)
        if individual is None:
            return problem(404, "Not Found", f"No accessible individual with number {number}")
        return jsonify(da.get_offspring(individual["id"], da.fetch_user_info(user_uuid))), 200


def _warn_missing_once(genebank_id, number):
    """Should be unreachable: warn once per animal and process, then stay quiet."""
    if (genebank_id, number) in _warned_missing:
        logger.debug("Fresh genetics snapshot of genebank %s still lacks %s", genebank_id, number)
        return
    _warned_missing.add((genebank_id, number))
    logger.warning("Fresh genetics snapshot of genebank %s lacks accessible individual %s", genebank_id, number)


def _retry_later(detail):
    """503 Problem Details with Retry-After: the animal is accessible, only its genetics are not ready."""
    body, status, headers = problem(503, "Service Unavailable", detail)
    return body, status, {**headers, "Retry-After": "5"}


def _genetics_snapshot_status(genebank_id):
    """genetics_service.snapshot_status, or (None, False) when it fails (a cold start whose key read failed)."""
    try:
        return genetics_service.snapshot_status(genebank_id)
    except Exception:  # pylint: disable=broad-except
        logger.warning("Reading the genetics snapshot for genebank %s failed", genebank_id, exc_info=True)
        return None, False


# [Next.js] Per-individual genetics for the v2 individual page.
@individuals_bp.route("/v2/individual/<number>/genetics", methods=["GET"])
@json_login_required
def get_individual_genetics_v2(number):
    """Inbreeding, mean kinship and MK band of one accessible individual; same 404 as /v2/individual/<number>."""
    user_uuid = session.get("user_id")
    individual = da.get_individual(number, user_uuid)
    if individual is None:
        return problem(404, "Not Found", f"No accessible individual with number {number}")
    # Snapshots hold animals by origin genebank; the current herd may belong to another one.
    gb = Herd.get_by_id(individual["origin_herd"]["id"]).genebank_id
    snap, stale = _genetics_snapshot_status(gb)
    if snap is not None and stale and number not in snap.index:
        # Renumbered or newly registered: the snapshot that knows it is being built.
        try:
            genetics_service.ps.wait_for_builds(gb, timeout=genetics_service.REFRESH_WAIT_SECONDS)
        except Exception:  # pylint: disable=broad-except
            logger.info("Genetics rebuild for genebank %s not ready for %s", gb, number, exc_info=True)
        snap, stale = _genetics_snapshot_status(gb)
    if snap is None:
        return _retry_later("Genetiken kan inte beräknas just nu")
    outside = (individual.get("herd") or {}).get("herd") in OUTSIDE_GENEBANK_HERDS
    data = genetics_service.individual_genetics(
        snap, number, alive=bool(individual.get("alive")), outside=outside, stale=stale
    )
    if data is None:
        # Stale: the rebuild that knows this animal did not finish in time (or failed).
        # Fresh: should not happen for an accessible animal; never answer 404 for it.
        if not stale:
            _warn_missing_once(gb, number)
        return _retry_later("Genetiken uppdateras, försök igen om en stund")
    data["valuable"] = annonser.advises_breeding(data, Individual.get_by_id(individual["id"]))
    return jsonify(data), 200


def _with_viewer_rights(individual, user_uuid):
    """Add the caller's rights on the rabbit to an individual dict.

    `can_transfer`: sell/move (User.can_transfer). `can_view_certificate`: may open the certificate PDF
    (User.can_view_certificate, ADR-0016), the same check as GET /api/v2/certificates/<number>.
    `current_certificate`: the current v2 certificate's public verification link, for everyone who may see
    the rabbit; null for a v1 or paper certificate, which has no verification page.
    `can_issue_certificate`: may issue or update the certificate (the breeder, User.can_issue_certificate, #141).
    `can_correct_certificate`: may correct it as genebank manager or admin (User.can_correct_certificate, #375).
    For her only (#593): `certificate_changes`, how the current v2 certificate differs from the register
    ({"changes": [{label, from, to, counts}] or null when it cannot be read, "correctable"}, else null), and
    `certificate_correction`, the correction that made it while it can be undone ({corrected_at, reason_required}).
    `certificate_blocked`: why that breeder cannot issue the first certificate: "sold", the rabbit is sold, or
    "paper", it has a paper certificate, which is being corrected (#919).
    `sex_editor`: decides requests to change the sex (#368). `sex_by_request`: holds the rabbit but changes the sex
    only by a request (a certificate, and the rabbit has left its origin herd). `sex_request`: the open request, for
    those who may edit the rabbit; its sender's name only for a `sex_editor`.
    """
    user = da.fetch_user_info(user_uuid)
    model = Individual.get_by_id(individual["id"])
    individual["can_transfer"] = bool(user and user.can_transfer(individual["id"]))
    individual["can_view_certificate"] = bool(user and user.can_view_certificate(model))
    individual["can_issue_certificate"] = bool(user and user.can_issue_certificate(model))
    individual["can_correct_certificate"] = bool(user and user.can_correct_certificate(model))
    # Not offered then; the page says so of a sale (#398), and of the paper in paper_certificate_warning.
    individual["certificate_blocked"] = None
    if individual["can_issue_certificate"] and not (model.certificate or model.digital_certificate):
        if has_paper(model):
            individual["certificate_blocked"] = "paper"
        elif sold_before_certificate(model):
            individual["certificate_blocked"] = "sold"
    current = (
        DigitalCertificateV2.select(DigitalCertificateV2.verification_token, DigitalCertificateV2.issued_at)
        .where((DigitalCertificateV2.individual == model) & (DigitalCertificateV2.is_current == True))  # noqa: E712
        .first()
    )
    individual["current_certificate"] = (
        {"verification_token": str(current.verification_token), "issued_at": current.issued_at.isoformat()}
        if current
        else None
    )
    # Not in the test environment: it shows no stored certificate, so neither what one says (drift #117 p3).
    corrector = individual["can_correct_certificate"] and current is not None and not settings.service.demo_instance
    entry = open_correction(model) if corrector else None
    individual["certificate_changes"] = certificate_changes(model, user_uuid) if corrector else None
    individual["certificate_correction"] = (
        {"corrected_at": entry.created_at.isoformat(), "reason_required": not own_recent(user, entry)}
        if entry
        else None
    )
    individual["sex_editor"] = sex_request.decides(user, model)
    individual["sex_by_request"] = bool(
        user and user.owns_herd_of(model.current_herd) and not sex_request.changes_directly(user, model)
    )
    sees = user and (individual["sex_editor"] or user.owns_herd_of(model.current_herd))  # as request_sex asks
    pending = sex_request.open_request(model.id) if sees else None
    individual["sex_request"] = (
        {
            "item_id": pending.id,
            "before": pending.ref_data["before"],
            "after": pending.ref_data["after"],
            "received_at": pending.received_at.isoformat(),
            "sender": person_names([pending.sender_user_id]).get(pending.sender_user_id)
            if individual["sex_editor"]
            else None,
        }
        if pending
        else None
    )
    return individual


MIN_SALE_AGE_DAYS = 43


def _herd_code(value):
    """Herd code from either a herd dict or a plain string."""
    if isinstance(value, dict):
        value = value.get("herd", "")
    return value if isinstance(value, str) else ""


def _min_sale_date(individual):
    """
    Earliest allowed sale date (mirrors legacy): birth + 43 days when the latest
    herd-tracking row is the birth row (or there is none), otherwise the day
    after the latest herd-tracking date. None if nothing constrains the date.
    """
    birth = individual.get("birth_date")
    tracking = individual.get("herd_tracking") or []
    latest = max((t["date"] for t in tracking if t.get("date")), default=None)
    if latest and latest != birth:
        return datetime.strptime(latest, "%Y-%m-%d").date() + timedelta(days=1)
    if birth:
        return datetime.strptime(birth, "%Y-%m-%d").date() + timedelta(days=MIN_SALE_AGE_DAYS)
    return None


def _validate_sale(individual, form, user, buyer=None, *, waiting=False):
    """
    Server-side rules for a sale/move (a PATCH carrying `selling_date`). With a `buyer`, GX1 to GX1 (MX1 to MX1)
    is a sale too: one buyer outside the association selling to another (ADR-0016). `waiting`: from the queue, where a
    rabbit without a certificate is sold too while a corrected one is awaited (#870).
    Returns a Swedish error message, or None if the sale is valid.
    Kept out of data_access.update_individual so legacy behaviour is untouched (ADR-0006).
    """
    try:
        sale_date = datetime.strptime(str(form["selling_date"])[:10], "%Y-%m-%d").date()
    except ValueError:
        return "Ogiltigt datum. Ange datumet som ÅÅÅÅ-MM-DD."

    today = datetime.now(ZoneInfo("Europe/Stockholm")).date()
    if sale_date > today:
        return "Försäljningsdatumet får inte ligga i framtiden."

    min_date = _min_sale_date(individual)
    if min_date and sale_date < min_date:
        return (
            f"Försäljningsdatumet får inte vara tidigare än {min_date.isoformat()} "
            "(tidigast 43 dagar efter födseln, och efter senaste besättningsbytet)."
        )

    target_code = _herd_code(form.get("herd"))
    resale = buyer is not None and target_code in OUTSIDE_GENEBANK_HERDS
    if target_code == _herd_code(individual.get("herd")) and not resale:
        return "Individen finns redan i den besättningen."
    target = Herd.get_or_none(Herd.herd == target_code)
    if target is None:
        return f"Okänd besättning: {target_code}."
    # An admin may correct a misregistration; update_individual then requires the body's `reason`.
    if target.genebank_id != individual.get("genebank_id") and not user.is_admin:
        return "Individen kan bara flyttas till en besättning inom samma genbank."
    certified = individual.get("is_registered") or (waiting and rabbits_waiting_for_paper([individual["id"]]))
    if not certified and target_code not in OUTSIDE_GENEBANK_HERDS:
        return (
            "En individ utan intyg kan bara säljas utanför genbanken "
            f"({' eller '.join(OUTSIDE_GENEBANK_HERDS)}), inte till en annan besättning."
        )
    return None


def _check_transfer(individual, form, user_uuid, buyer=None):
    """
    Guard for PATCHes that move an individual to another herd. A move is any
    request whose `herd` differs from the current herd, whether or not it carries
    `selling_date` — data_access.update_individual writes a HerdTracking row for
    `herd` + `yearly_report_date` too, so that payload must not bypass the rules.
    Returns a problem response, or None if the request is not a move or is valid.
    """
    selling = bool(form.get("selling_date"))
    moving = "herd" in form and _herd_code(form["herd"]) != _herd_code(individual.get("herd"))
    if not (selling or moving):
        return None

    user = da.fetch_user_info(user_uuid)
    if user is None or not user.can_transfer(individual["id"]):
        return problem(
            403,
            "Forbidden",
            "Bara den som har åtkomst till besättningen, genbanksansvarig eller administratör kan sälja eller flytta"
            " individen.",
        )
    if not selling:
        return problem(400, "Bad Request", "Ange försäljningsdatum för att flytta individen.")
    if "herd" not in form:
        return problem(400, "Bad Request", "Ange vilken besättning individen ska flyttas till.")
    error = _validate_sale(individual, form, user, buyer)
    if error:
        return problem(400, "Ogiltig försäljning", error)
    return None


def _check_origin_herd_change(individual, form, user_uuid):
    """
    data_access.update_individual rewrites the birth herd-tracking row when `origin_herd`
    changes, which silently changes the current herd of a never-moved individual. Only admins
    and managers of the individual's genebank may change the origin herd; the v2 UI never
    sends it. Returns a problem response, or None if the PATCH leaves origin_herd alone.
    """
    if "origin_herd" not in form:
        return None
    if _herd_code(form["origin_herd"]) == _herd_code(individual.get("origin_herd")):
        return None
    user = da.fetch_user_info(user_uuid)
    if user is not None and (user.is_admin or individual.get("genebank_id") in (user.is_manager or [])):
        return None
    return problem(403, "Forbidden", "Endast genbanksansvarig eller administratör kan ändra ursprungsbesättning.")


class _UpdateRejected(Exception):
    """Raised inside the update transaction so everything written so far is rolled back."""

    def __init__(self, response):
        super().__init__()
        self.response = response


# [Next.js] Herds in a genebank (code, name, active) for the sell/move picker.
# Owners must see other herds' codes and names to pick a buyer; no contact data.
@individuals_bp.route("/v2/genebank/<int:genebank_id>/herds", methods=["GET"])
@json_login_required
def genebank_herds_v2(genebank_id):
    """List the herds of a genebank the user has access to (minimal fields)."""
    user = da.fetch_user_info(session.get("user_id"))
    if user is None or genebank_id not in user.accessible_genebanks:
        return problem(404, "Not Found", "Genbanken finns inte eller är inte tillgänglig")
    herds = Herd.select().where(Herd.genebank == genebank_id).order_by(Herd.herd)
    return jsonify(
        {"herds": [{"herd": h.herd, "herd_name": h.herd_name, "is_active": bool(h.is_active)} for h in herds]}
    )


def _other_litter(individual_id, form):
    """Whether the form names another litter than the rabbit's."""
    if "breeding" not in form:
        return False
    try:
        wanted = canonical_breeding_id(form["breeding"])
    except ValueError:
        return False
    return wanted != Individual.select(Individual.breeding).where(Individual.id == individual_id).scalar()


# [Next.js] Update individual and return full updated entity.
# Uses /<number> in URL (RESTful) — no conflict with legacy PATCH /api/individual (no number).
@individuals_bp.route("/individual/<number>", methods=["PATCH"])
@json_login_required
def update_individual_v2(number):
    """Update individual by number, return full entity."""
    user_uuid = session.get("user_id")

    individual = da.get_individual(number, user_uuid)
    if individual is None:
        return problem(404, "Individual not found", f"No accessible individual with number {number}")

    form = request.get_json(silent=True)
    if not form or not isinstance(form, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")
    # `selling_date` is not a column — it only dates the TRANSFER row a sale
    # writes. A null value means "no sale", so drop it instead of trying to
    # clear a field that does not exist.
    if "selling_date" in form and form["selling_date"] is None:
        del form["selling_date"]
    # The buyer outside the association, on a sale to GX1/MX1 (ADR-0016); kept out of the legacy form.
    buyer = form.pop("buyer", None)
    if buyer is not None and not form.get("selling_date"):
        return problem(400, "Bad Request", "Köparens uppgifter registreras bara vid en försäljning.")
    # The rabbit page's Namn and Kön (#368); the column holds 50 characters, and a null sex would be ignored.
    if "name" in form and not (isinstance(form["name"], str) and len(form["name"]) <= 50):
        return problem(400, "Bad Request", "Namnet ska vara text på högst 50 tecken.")
    if "sex" in form and form["sex"] not in ("female", "male"):
        return problem(400, "Bad Request", "Kön ska vara hona eller hane.")
    # A first paper certificate comes with the individual number the paper says: the number
    # is pinned to the URL here, so it is the paper's claim that is checked against the litter.
    uncertified = not (individual.get("certificate") or individual.get("digital_certificate"))
    if form.get("certificate") and uncertified and parse_number(form.get("paper_number")) is None:
        return problem(400, "Bad Request", PAPER_NUMBER_REQUIRED)

    try:
        # Lock first (its Breeding, then the individual): the checks below
        # read herd-tracking history and permissions, so two concurrent sales must queue instead
        # of both passing validation. FOR NO KEY UPDATE (not plain FOR UPDATE): still
        # self-conflicting, but it does not conflict with the FOR KEY SHARE lock that a concurrent
        # weight/bodyfat insert takes on Individual through its FK.
        with DB_PROXY.atomic():
            locked_id = individual["id"]
            # A numbered litter following its single kit's origin change: its herd/years before the litter (#397),
            # for an editor only (decided again under the lock).
            editor, herd_years = da.fetch_user_info(user_uuid), ()
            if editor is not None and editor.can_edit(locked_id):
                herd_years = da.origin_move_herd_years(locked_id, form.get("breeding"), form.get("origin_herd"))
            if not da.lock_individual_for_edit(locked_id, form.get("breeding"), herd_years=herd_years):
                return problem(404, "Individual not found", f"No accessible individual with number {number}")
            # Reload under the lock — the first read was an unlocked snapshot.
            individual = da.get_individual(number, user_uuid)
            if individual is None:
                return problem(404, "Individual not found", f"No accessible individual with number {number}")
            # The number passed to another rabbit, between the reads or since the page that sends its id was read.
            if individual["id"] != locked_id or form.get("id", locked_id) != locked_id:
                return problem(409, "Conflict", "Numret hör nu till en annan kanin. Ingenting sparades.")
            # The number and the litter are the correction's (#484 §6); an echo passes, an unreadable litter is
            # update_individual's 400
            if form.get("number", number) != number or _other_litter(locked_id, form):
                # one who may not correct is sent to the genebank manager, not to a menu item it lacks
                user = da.fetch_user_info(user_uuid)
                corrector = user is not None and CorrectionGrant().roles(user, Individual.get_by_id(locked_id))
                return problem(409, "use_correction", da.NUMBER_BY_CORRECTION if corrector else da.NUMBER_BY_MANAGER)

            # Permission first: the sale and origin checks below would answer a non-editor otherwise.
            user = da.fetch_user_info(user_uuid)
            if user is None or not user.can_edit(individual["id"]):
                return problem(403, "Forbidden", "Forbidden")
            # Kön (#368) is ChangeSex's rule: on a certificate the breeder (still holding the rabbit), the genebank's
            # manager or an admin changes it (a buyer sends a request, POST …/kon), and a parent keeps its sex.
            # The name is the owner's to change.

            error_response = _check_transfer(individual, form, user_uuid, buyer) or _check_origin_herd_change(
                individual, form, user_uuid
            )
            if error_response is not None:
                return error_response

            form["id"] = individual["id"]
            form["number"] = number
            # Ensure herd is present — data_access.update_individual requires it
            if "herd" not in form:
                form["herd"] = _herd_code(individual.get("herd"))

            # clear_nulls: the death and castration fields sent as null are cleared (undo death, IR-51).
            result = da.update_individual(
                form,
                user_uuid,
                genebank_change_reason=form.pop("reason", None),
                clear_nulls=True,
                buyer=buyer,
                herd_years=herd_years,
            )
            if result is None or result.get("status") == "error":
                msg = (result or {}).get("message", "Unknown error")
                # data_access returns "Forbidden" string for permission failures
                code = 403 if msg == "Forbidden" else 400
                if "problem_status" in (result or {}):
                    # number_conflict also carries the dry-run fields.
                    extra = {
                        k: v for k, v in result.items() if k not in ("status", "message", "problem_status", "title")
                    }
                    raise _UpdateRejected(
                        problem(result["problem_status"], result["title"], msg, **{"rows": [], **extra})
                    )
                # roster_alive_exceeds_6w also says how many kits the breeder must mark dead.
                extra = {key: value for key, value in (result or {}).items() if key == "must_mark_dead"}
                # Roll back anything written in this transaction.
                raise _UpdateRejected(problem(code, "Forbidden" if code == 403 else "Update failed", msg, **extra))
    except _UpdateRejected as rejected:
        return rejected.response
    except da.HerdTrackingError as exc:  # e.g. 409 from the lock helper: the rabbit changed concurrently
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)
    except ValueError as exc:
        return problem(400, "Update failed", str(exc))
    except GenebankMixed as exc:  # the database's guard, at this transaction's commit
        return problem(409, "Conflict", str(exc), code=GENEBANK_MIXED_CODE)
    except Exception:
        logging.exception("Failed to update individual %s", number)
        return problem(500, "Internal error", "Kunde inte uppdatera individen")

    # Cache invalidation + reload are best-effort after successful write.
    # Never return 500 for post-write failures — the mutation already applied.
    from utils.cache_invalidation import get_genebank_id_for_herd, trigger_invalidation

    try:
        herd_val = form.get("herd", "")
        herd_code = herd_val if isinstance(herd_val, str) else herd_val.get("herd", "")
        if herd_code:
            for gid in get_genebank_id_for_herd(herd_code):
                trigger_invalidation(gid)
    except Exception:
        logging.warning("Cache invalidation failed for herd %s", form.get("herd", ""))

    updated = da.get_individual(number, user_uuid)
    return jsonify(_with_viewer_rights(updated or individual, user_uuid)), 200


# [Next.js] The caller's own changes on an individual within the undo window (ADR-0017).
@individuals_bp.route("/v2/individual/<number>/commands", methods=["GET"])
@json_login_required
def individual_commands_v2(number):
    user_uuid = session.get("user_id")
    individual = da.get_individual(number, user_uuid)
    if individual is None:
        return problem(404, "Not Found", f"No accessible individual with number {number}")
    return jsonify({"commands": own_recent_commands(da.fetch_user_info(user_uuid), individual["id"])}), 200


_TITLES = {400: "Bad Request", 403: "Forbidden", 404: "Not Found", 409: "Conflict"}


# [Next.js] The owner's or caretaker's request to change the sex of a rabbit with a certificate (#368).
@individuals_bp.route("/v2/individual/<number>/kon", methods=["POST"])
@json_login_required
def request_sex_v2(number):
    user_uuid = session.get("user_id")
    individual = da.get_individual(number, user_uuid)
    if individual is None:
        return problem(404, "Not Found", f"No accessible individual with number {number}")
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")
    if body.get("id", individual["id"]) != individual["id"]:
        return problem(409, "Conflict", "Numret hör nu till en annan kanin. Ingenting sparades.")
    try:
        item = sex_request.request_sex(
            da.fetch_user_info(user_uuid), individual["id"], body.get("sex"), body.get("reason")
        )
    except sex_request.SexRequestError as exc:
        return problem(exc.status, _TITLES[exc.status], exc.detail)
    except HerdTrackingError as exc:  # 409 from the lock helper: the rabbit's litter changed meanwhile
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)
    return jsonify({"item_id": item.id}), 201


# [Next.js] "Skriv till genbanksansvarig" (#676): the owner's question about what the page does not let them change.
@individuals_bp.route("/v2/individual/<number>/fraga", methods=["POST"])
@json_login_required
def ask_about_individual_v2(number):
    user_uuid = session.get("user_id")
    individual = da.get_individual(number, user_uuid)
    if individual is None:
        return problem(404, "Not Found", f"No accessible individual with number {number}")
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")
    if body.get("id") != individual["id"]:
        return problem(409, "Conflict", "Numret hör nu till en annan kanin. Ingenting skickades.")
    try:
        item = rabbit_question.ask_about(
            da.fetch_user_info(user_uuid), individual["id"], individual["number"], body.get("text")
        )
    except rabbit_question.RabbitQuestionError as exc:
        return problem(exc.status, _TITLES[exc.status], exc.detail)
    except HerdTrackingError as exc:  # 409 from the lock helper: the rabbit's litter changed meanwhile
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)
    return jsonify({"id": item.id}), 201


# [Next.js] The genebank's manager or an admin approves or rejects the request (#368).
@individuals_bp.route("/v2/individual/<number>/kon/<int:item_id>", methods=["POST"])
@json_login_required
def decide_sex_v2(number, item_id):
    user_uuid = session.get("user_id")
    individual = da.get_individual(number, user_uuid)
    if individual is None:
        return problem(404, "Not Found", f"No accessible individual with number {number}")
    body = request.get_json(silent=True)
    if not isinstance(body, dict) or not isinstance(body.get("approve"), bool):
        return problem(400, "Bad Request", "Ange approve: true eller false.")
    try:
        sex_request.decide(
            da.fetch_user_info(user_uuid),
            item_id,
            individual_id=individual["id"],
            approve=body["approve"],
            reason=body.get("reason"),
        )
    except sex_request.SexRequestError as exc:
        return problem(exc.status, _TITLES[exc.status], exc.detail)
    except HerdTrackingError as exc:  # the lock helper's 409, or the write's own refusal
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)
    except IndividualRefused as exc:  # as undo_individual_command_v2
        message = exc.envelope.get("message")
        if message == "Individual not found":
            return problem(404, "Hittades inte", message)
        return problem(403, "Åtkomst nekad", message)
    return jsonify({"decision": "godkand" if body["approve"] else "avslagen"}), 200


# [Next.js] Undo one's own change, or correct anyone's as an editor with a reason (ADR-0017).
@individuals_bp.route("/v2/individual-commands/<uuid:operation_id>/undo", methods=["POST"])
@json_login_required
def undo_individual_command_v2(operation_id):
    user_uuid = session.get("user_id")
    entry = IndividualCommand.get_or_none(IndividualCommand.operation_id == operation_id)
    # As update_individual_v2: an individual the user may not read is not found, before execute.
    if entry is None or da.get_individual(entry.individual.number, user_uuid) is None:
        return problem(404, "Hittades inte", "Ändringen finns inte.")
    body = request.get_json(silent=True)
    reason = body.get("reason") if isinstance(body, dict) else None
    try:
        execute(da.fetch_user_info(user_uuid), entry.individual_id, lambda ctx: [Undo(operation_id, reason)])
    except HerdTrackingError as exc:
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)
    except IndividualRefused as exc:
        message = exc.envelope.get("message")
        if message == "Individual not found":
            return problem(404, "Hittades inte", message)
        return problem(403, "Åtkomst nekad", message)
    return jsonify({"operation_id": str(operation_id)}), 200
