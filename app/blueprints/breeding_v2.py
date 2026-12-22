"""
Litter number management v2 endpoints.

Thin route handlers -- business logic in individual_number_v2.py.
See ADR-0007 for conventions.
"""

import logging
from datetime import date

from flask import Blueprint, jsonify, request
from flask_login import current_user
from peewee import DoesNotExist, IntegrityError, OperationalError
from utils.data_access import birth_registration_herd
from utils.database import Breeding, Herd, Individual, User
from utils.individual_commands import gets_birth_in, litter_birth_herd, open_mating, unknown_birth_herd
from utils.individual_correction import BUSY, _busy
from utils.individual_number_v2 import (
    MAX_LITTER_NUMBER,
    RENUMBER_OTHER_GENEBANK,
    IndividualNumberConflict,
    IndividualRenumberNotAllowed,
    LitterMoveRefused,
    LitterNumberOutOfOrder,
    RenumberChanged,
    RosterActionError,
    birth_litter_number,
    check_litter_order,
    explain_renumber,
    first_litter_choice,
    litter_number_range,
    litter_year,
    may_change,
    new_litter_number,
    parse_number,
    registration_blocked,
    renumber_explanation,
    renumber_litters,
    set_litter_number,
    suggest_litter_number,
)
from utils.number_assets import AssetMoveError
from utils.registration import may_register

from .common import check_genebank_access, json_login_required, problem
from .individual_v2_create import litter_parent

breeding_v2_bp = Blueprint("breeding_v2", __name__, url_prefix="/api")

_RENUMBER_MANAGER_REQUIRED = "Omnumrering berör registrerade individer och kräver genbanksansvarig eller administratör"
_ASSETS_NOT_MOVED = "Intyg eller foto kunde inte flyttas till det nya numret, så ingenting numrerades om. Försök igen."


def _invalidate_genetics(genebank_id):
    """Best-effort genetics cache invalidation after individuals were renumbered.

    The renumbering uses bulk updates, which neither bump updated_at nor change
    any count, so the pedigree hash safety net would not notice it.
    """
    try:
        from utils.cache_invalidation import trigger_invalidation

        trigger_invalidation(genebank_id)
    except Exception:
        logging.warning("Cache invalidation failed for genebank %s", genebank_id)


@breeding_v2_bp.route("/v2/breeding/check-order", methods=["GET"])
@json_login_required
def check_order():
    """Check if litter numbers match chronological birth_date order for a herd/year."""
    herd_id = request.args.get("herd")
    year = request.args.get("year", type=int)

    if not herd_id or not year:
        return problem(400, "Bad Request", "Both 'herd' and 'year' query parameters are required")

    try:
        herd = Herd.get(Herd.herd == herd_id)
    except DoesNotExist:
        return problem(404, "Not Found", f"Herd {herd_id} not found")

    if not _can_manage_herd(current_user, herd):
        return problem(403, "Forbidden", "Åtkomst nekad")

    # breeding_id, before a registration in that litter: blocked, the renumber's list, else nothing to show (#397)
    if (breeding_id := request.args.get("breeding_id", type=int)) is not None:
        litter = Breeding.get_or_none((Breeding.id == breeding_id) & (Breeding.breeding_herd_id == herd))
        if litter is None:
            return problem(404, "Not Found", f"Breeding {breeding_id} not found")
        # The litter's own year, answered for the confirm: its birth date may have moved since the client read it.
        year = litter_year(litter)
        if year is None or not registration_blocked(herd_id, year, litter):
            return jsonify({"consistent": True, "conflicts": [], "year": year}), 200
        result = explain_renumber(herd, year, check_litter_order(herd, year))
        return jsonify({**result, "year": year, **_may_renumber(herd, result, year)}), 200

    # allow_gaps=1, before a registration: the rule promotion applies, where a paper certificate's number may skip
    allow_gaps = request.args.get("allow_gaps") == "1"
    # include=<id>: an unnumbered litter with rabbits that the renumber numbers too, asked for by id (#484 step 5)
    include = request.args.get("include", type=int)
    try:
        result = explain_renumber(herd, year, check_litter_order(herd, year, allow_gaps=allow_gaps, include=include))
        # The confirm renumbers the whole year, so whether this user may is read from the whole list
        whole = explain_renumber(herd, year, check_litter_order(herd, year, include=include)) if allow_gaps else result
        may = _may_renumber(herd, whole, year, include)
    except LitterMoveRefused as exc:
        return problem(409, "Conflict", str(exc))
    return jsonify({**result, **may}), 200


def _may_renumber(herd, order, year, include=None):
    """
    Whether this user may confirm the list (#490): the renumber's own gates, so the dialog can say so before;
    `renumber_info` when a rabbit of a genebank the user does not manage stops it, for a manager too.
    """
    if not may_change(current_user, herd, renumber_litters(herd.herd, year, include=include)["changes"]):
        return {"may_renumber": False, "renumber_info": RENUMBER_OTHER_GENEBANK}
    may = check_genebank_access(herd.genebank_id) is None or not any(c["rabbits"] for c in order["conflicts"])
    return {"may_renumber": may}


@breeding_v2_bp.route("/v2/breeding/renumber-explanation", methods=["GET"])
@json_login_required
def renumber_explanation_route():
    """
    GET ?herd=&birth_date=, and breeding_id= (a litter without a number, or an open mating) or mother=&father= (id or
    individual number, either left out when unknown) and litter_size=: whether registering a rabbit in that litter
    waits for a renumber, and if so why and what Numrera om would change (#484). For whoever may register in the herd,
    and for the genebank's helpers, who register through an inbox item.
    """
    args = request.args
    herd = Herd.get_or_none(Herd.herd == args.get("herd"))
    try:
        birth_date = date.fromisoformat(args.get("birth_date", ""))
    except ValueError:
        return problem(400, "Bad Request", "Ange födelsedatum som ÅÅÅÅ-MM-DD.", field="birth_date")
    user = User.get_by_id(current_user.id)
    if herd is None or not (may_register(user, herd) or herd.genebank_id in (user.is_helper or [])):
        return problem(403, "Forbidden", "Åtkomst nekad")
    year, litter, mating = birth_date.year, None, None
    if (breeding_id := args.get("breeding_id", type=int)) is not None:
        found = Breeding.get_or_none((Breeding.id == breeding_id) & (Breeding.breeding_herd_id == herd))
        if found is None:
            return problem(404, "Not Found", "Kullen finns inte.")
        litter, mating = (found, None) if found.birth_date is not None else (None, found)
        if litter is not None:  # a born litter is explained by its own birth date
            birth_date = litter.birth_date
            year = birth_date.year
    try:  # by id, or by number as the registration form names them
        mother, father = (
            getattr(litter_parent(args.get(k), herd.genebank_id), "id", None) for k in ("mother", "father")
        )
    except LookupError:
        return problem(404, "Not Found", "Kaninen finns inte.")
    if litter is None and mating is None and mother is not None:  # a born litter of the parents, as suggest-number
        born = Breeding.get_or_none(mother=mother, father=father, birth_date=birth_date)
        if born is not None and born.breeding_herd_id_id != herd.id:
            return problem(404, "Not Found", "Kullen finns inte.")
        litter = born
    if mating is None and litter is None and mother is not None and father is not None:
        mating = open_mating(herd, mother, father, birth_date)
    if litter is not None:  # one without a number that has rabbits: when no number fits, Numrera om takes it along
        fits = litter.litter_number is not None or new_litter_number(herd, birth_date, lock=False, exclude=litter.id)
        blocked = registration_blocked(herd.herd, year, litter) or not fits
    else:
        blocked = not check_litter_order(herd, year, allow_gaps=True)["consistent"] or (
            birth_litter_number(herd, birth_date, lock=False, mating=mating) is None
        )
    if not blocked:
        return jsonify({"blocked": False}), 200
    try:
        explanation = renumber_explanation(
            user,
            herd,
            birth_date,
            litter=litter,
            mating=mating,
            mother_id=mating.mother_id if mating else mother,
            father_id=mating.father_id if mating else father,
            size=args.get("litter_size", type=int),
        )
    except (IntegrityError, OperationalError) as exc:  # a birth saved meanwhile, or one being saved now
        if isinstance(exc, OperationalError) and not _busy(exc):
            raise
        return problem(409, "busy", BUSY)
    except RosterActionError as exc:  # the litter or mating changed before the year's lock
        return problem(exc.status, exc.title, exc.detail, **exc.extra)
    except LitterMoveRefused as exc:  # a rabbit of a litter without a number whose number has no place
        return problem(409, "Conflict", str(exc))
    return jsonify({"blocked": True, **explanation}), 200


@breeding_v2_bp.route("/v2/breeding/renumber", methods=["POST"])
@json_login_required
def renumber():
    """Renumber all litters for a herd/year to match chronological birth_date order."""
    form = request.get_json(silent=True)
    if not form or not isinstance(form, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")

    herd_id = form.get("herd_id")
    year = form.get("year")
    confirm = form.get("confirm", False)

    if not herd_id or not year:
        return problem(400, "Bad Request", "Both 'herd_id' and 'year' are required")

    if not isinstance(herd_id, str):
        return problem(400, "Bad Request", "herd_id must be a string")

    try:
        year = int(year)
    except (TypeError, ValueError):
        return problem(400, "Bad Request", "year must be an integer")

    # The digest of the list the dialog showed (check-order): the confirm renumbers only that list (#397).
    expected = form.get("expected")
    if expected is not None and not isinstance(expected, str):
        return problem(400, "Bad Request", "expected must be the digest check-order returned")
    include = form.get("include")  # as check-order's include (#484 step 5)
    if include is not None and type(include) is not int:
        return problem(400, "Bad Request", "include must be a litter id")

    try:
        herd = Herd.get(Herd.herd == herd_id)
    except DoesNotExist:
        return problem(404, "Not Found", f"Herd {herd_id} not found")

    if not _can_manage_herd(current_user, herd):
        return problem(403, "Forbidden", "Åtkomst nekad")

    # An owner may renumber only when no LIVE registered Individual is affected;
    # managers/admins for the genebank may always. check_genebank_access returns None
    # for manager/admin and a json_error tuple otherwise, so this is True for owners.
    owner_only = check_genebank_access(herd.genebank_id) is not None

    if not confirm:
        try:
            preview = renumber_litters(herd_id, year, confirm=False, include=include)
        except LitterMoveRefused as exc:
            return problem(409, "Conflict", str(exc))
        if owner_only and preview["affected_individuals"]:
            return problem(403, "Forbidden", _RENUMBER_MANAGER_REQUIRED)
        if not may_change(current_user, herd, preview["changes"]):
            return problem(403, "Forbidden", RENUMBER_OTHER_GENEBANK)
        return jsonify(preview), 200

    # The renumber decision must hold UNDER the lock. A promote could land a live
    # Individual into a renumbered litter between an unlocked preview and the locked
    # apply, so the owner flag is passed into the locked confirm; renumber_litters
    # aborts (rolls back) and raises if a live Individual would actually change.
    try:
        result = renumber_litters(
            herd_id,
            year,
            confirm=True,
            allow_individual_changes=not owner_only,
            expected=expected,
            include=include,
            may_change=lambda changes: may_change(current_user, herd, changes),
        )
    except IndividualRenumberNotAllowed as exc:
        return problem(403, "Forbidden", RENUMBER_OTHER_GENEBANK if exc.args else _RENUMBER_MANAGER_REQUIRED)
    except RenumberChanged:
        return problem(409, "renumber_changed", "Kullnumren har ändrats sedan listan visades. Se den nya listan.")
    except IndividualNumberConflict as exc:
        return problem(409, "Conflict", f"Individual number(s) already in use: {', '.join(exc.conflicts)}")
    except LitterMoveRefused as exc:
        return problem(409, "Conflict", str(exc))
    except IntegrityError:
        return problem(409, "Conflict", "Renumbering conflicts with existing litter or individual numbers")
    except AssetMoveError:
        logging.exception("Renumber of %s/%s rolled back: a certificate/photo could not be staged", herd_id, year)
        return problem(503, "Service Unavailable", _ASSETS_NOT_MOVED)
    _invalidate_genetics(herd.genebank_id)
    return jsonify(result), 200


@breeding_v2_bp.route("/v2/breeding/<int:breeding_id>/litter-number", methods=["GET"])
@json_login_required
def litter_number(breeding_id):
    """
    What "Lås upp kullnumret" shows before a change (#490): the numbers the litter may take (litter_number_range),
    how many registered rabbits would get new numbers, and whether this user may change it, by PATCH's own rule.
    """
    breeding = Breeding.get_or_none(Breeding.id == breeding_id)
    if breeding is None:
        return problem(404, "Not Found", f"Breeding {breeding_id} not found")
    herd = breeding.breeding_herd_id
    if not _can_manage_herd(current_user, herd):
        return problem(403, "Forbidden", "Åtkomst nekad")
    if breeding.birth_date is None and breeding.breed_date is None:
        return problem(409, "Conflict", "Kullen har inget datum.")
    low, high = litter_number_range(breeding)
    live = list(Individual.select().where((Individual.breeding == breeding) & (Individual.voided == False)))  # noqa: E712
    registered = len(live)
    # the rabbits whose number follows the litter, as _litter_change picks them: one moved in keeps its own
    own = (herd.herd.upper(), f"{litter_year(breeding) % 100:02d}", breeding.litter_number)
    renumbered = sum(1 for rabbit in live if _follows(rabbit, own))
    # every rabbit that follows the litter, voided too (_litter_change), checked as set_litter_number does
    following = [r.id for r in Individual.select().where(Individual.breeding == breeding) if _follows(r, own)]
    allowed = may_change(current_user, herd, [{"individuals": [{"individual_id": i} for i in following]}])
    born = breeding.birth_date
    return jsonify(
        {
            "litter_number": breeding.litter_number,
            # where it is, for the explanation when no number fits (#484 step 5)
            "herd": herd.herd,
            "birth_date": born.isoformat() if born else None,
            "low": low,
            "high": high,
            "registered": registered,
            "renumbered": renumbered,
            "may_change": allowed and (check_genebank_access(herd.genebank_id) is None or registered == 0),
            **({} if allowed else {"renumber_info": RENUMBER_OTHER_GENEBANK}),
        }
    ), 200


def _follows(rabbit, own):
    """Whether the rabbit's number follows the litter's: one moved in keeps its own (_litter_change)."""
    return (parse_number(rabbit.number) or ())[:3] == own


_LITTER_CHANGED = "Kullen har fått en registrerad kanin sedan rutan öppnades. Se varningen nu och försök igen."


def _range_text(low, high):
    """Why a litter number is refused: the numbers that keep the year in birth order."""
    if high is None:
        return f"Kullnumret måste vara {low} eller högre, så att årets kullar står i födelseordning."
    if low > high:
        return "Årets kullar står inte i födelseordning. Numrera om dem under Kullar och parningar först."
    if low == high:
        return f"Kullnumret kan bara vara {low}, så att årets kullar står i födelseordning."
    return f"Kullnumret måste vara från {low} till {high}, så att årets kullar står i födelseordning."


@breeding_v2_bp.route("/v2/breeding/<int:breeding_id>/litter-number", methods=["PATCH"])
@json_login_required
def update_litter_number(breeding_id):
    """Update litter number for a single breeding record."""
    try:
        breeding = Breeding.get_by_id(breeding_id)
    except DoesNotExist:
        return problem(404, "Not Found", f"Breeding {breeding_id} not found")

    herd = breeding.breeding_herd_id
    if not _can_manage_herd(current_user, herd):
        return problem(403, "Forbidden", "Åtkomst nekad")

    form = request.get_json(silent=True)
    if not form or not isinstance(form, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")

    new_litter_number = form.get("litter_number")
    if (
        new_litter_number is None
        or isinstance(new_litter_number, bool)
        or not isinstance(new_litter_number, int)
        or new_litter_number < 1
        or new_litter_number > MAX_LITTER_NUMBER
    ):
        return problem(400, "Bad Request", "litter_number must be a positive integer (>= 1)")

    expected = form.get("expected_renumbered")  # the rabbits the dialog warned about (#490)
    if expected is not None and (isinstance(expected, bool) or not isinstance(expected, int)):
        return problem(400, "Bad Request", "expected_renumbered must be an integer")

    # Mirror of /v2/breeding/renumber: an owner may only change the litter
    # number when no LIVE registered Individual belongs to the breeding; the
    # decision is enforced under the lock inside set_litter_number.
    owner_only = check_genebank_access(herd.genebank_id) is not None

    try:
        result = set_litter_number(
            breeding_id,
            new_litter_number,
            allow_individual_changes=not owner_only,
            expected_rabbits=expected,
            herd_id=herd.id,
            may_change=lambda changes: may_change(current_user, herd, changes),
        )
    except DoesNotExist:
        return problem(404, "Not Found", f"Breeding {breeding_id} not found")
    except IndividualRenumberNotAllowed as exc:
        return problem(403, "Forbidden", RENUMBER_OTHER_GENEBANK if exc.args else _RENUMBER_MANAGER_REQUIRED)
    except RosterActionError as exc:  # moved to another herd or year meanwhile (lock_litter)
        return problem(exc.status, exc.title, exc.detail, **exc.extra)
    except RenumberChanged:
        return problem(409, "litter_changed", _LITTER_CHANGED)
    except LitterNumberOutOfOrder as exc:
        return problem(409, "litter_order", _range_text(exc.low, exc.high))
    except IndividualNumberConflict as exc:
        return problem(409, "Conflict", f"Individual number(s) already in use: {', '.join(exc.conflicts)}")
    except IntegrityError:
        return problem(409, "Conflict", "Could not update litter number — possible duplicate")
    except AssetMoveError:
        logging.exception(
            "Litter number of breeding %s rolled back: a certificate/photo could not be staged", breeding_id
        )
        return problem(503, "Service Unavailable", _ASSETS_NOT_MOVED)

    _invalidate_genetics(herd.genebank_id)
    return jsonify(
        {"breeding_id": breeding_id, "litter_number": new_litter_number, "individuals": result["individuals"]}
    ), 200


@breeding_v2_bp.route("/v2/breeding/suggest-number", methods=["GET"])
@json_login_required
def suggest_number():
    """Suggest a litter number for a new litter."""
    herd_id = request.args.get("herd")
    birth_date_str = request.args.get("birth_date")

    if not herd_id or not birth_date_str:
        return problem(400, "Bad Request", "Both 'herd' and 'birth_date' query parameters are required")

    try:
        herd = Herd.get(Herd.herd == herd_id)
    except DoesNotExist:
        return problem(404, "Not Found", f"Herd {herd_id} not found")

    if not _can_manage_herd(current_user, herd):
        return problem(403, "Forbidden", "Åtkomst nekad")

    try:
        birth_date = date.fromisoformat(birth_date_str)
    except ValueError:
        return problem(400, "Bad Request", "birth_date must be ISO format (YYYY-MM-DD)")

    result = suggest_litter_number(herd_id, birth_date)
    return jsonify(result), 200


@breeding_v2_bp.route("/v2/breeding/first-litter", methods=["GET"])
@json_login_required
def first_litter():
    """
    Whether to ask "Är det årets första kull?" before a litter born on `birth_date` in `herd` gets its number without
    a paper (#513), and the highest number it may take then: {"ask": bool, "high": int or null (no limit)}.
    `breeding_id`: the litter's own row, an open mating that gets the birth or a litter without a number; or `mother`
    and `father`: the litter of them born that day, in whatever herd, or their open mating in `herd`, as the
    registration finds it. The answer is about the litter's own herd.
    """
    herd = Herd.get_or_none(Herd.herd == request.args.get("herd"))
    if herd is None:
        return problem(404, "Not Found", "Besättningen finns inte.")
    try:
        birth_date = date.fromisoformat(request.args.get("birth_date", ""))
    except ValueError:
        return problem(400, "Bad Request", "birth_date must be ISO format (YYYY-MM-DD)")
    litter = None
    if "breeding_id" in request.args:
        wanted_id = request.args.get("breeding_id", type=int)
        litter = Breeding.get_or_none(Breeding.id == wanted_id)
        # the seller's open mating too, named by its id in + Ny kull's link (#355)
        if litter is not None and litter.breeding_herd_id != herd:
            if litter.birth_date is not None or not gets_birth_in(herd, litter, birth_date):
                litter = None
        if litter is not None and litter.birth_date is None:
            target = birth_registration_herd(litter, birth_date)
            if target is None and litter_birth_herd(litter.mother, birth_date) is None:
                return problem(422, "Unprocessable Entity", unknown_birth_herd(birth_date))
            if target != herd:
                herd = target
                litter.litter_number = None  # only for this preview: the seller's number stays with the seller
    elif "mother" in request.args and "father" in request.args:
        numbers = request.args["mother"], request.args["father"]
        mother, father = (Individual.get_or_none(Individual.number == number) for number in numbers)
        if mother is not None and father is not None:
            litter = Breeding.get_or_none(mother=mother, father=father, birth_date=birth_date)
            if litter is not None and not may_register(current_user, litter.breeding_herd_id):
                litter = None  # answered as if there were none: nothing is told of another's herd
            herd = litter.breeding_herd_id if litter is not None else litter_birth_herd(mother, birth_date)
            if herd is None:
                return problem(422, "Unprocessable Entity", unknown_birth_herd(birth_date))
            litter = litter or open_mating(herd, mother, father, birth_date)
    if not may_register(current_user, herd):
        return problem(403, "Forbidden", "Åtkomst nekad")
    if "breeding_id" in request.args and litter is None:
        return problem(404, "Not Found", "Kullen finns inte i besättningen.")
    choice = first_litter_choice(herd, birth_date, litter)
    return jsonify({"ask": choice is not None, "high": choice["high"] if choice else None}), 200


def _can_manage_herd(user, herd):
    """Check if user can manage litter numbers for this herd."""
    if user.is_admin:
        return True
    if user.is_manager and herd.genebank_id in (user.is_manager or []):
        return True
    if user.is_owner and herd.herd in (user.is_owner or []):
        return True
    return False
