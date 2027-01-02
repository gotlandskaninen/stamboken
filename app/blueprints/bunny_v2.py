"""
Bunny roster CRUD endpoints (v2).

Service functions and thin route handlers for managing the per-litter roster.
See ADR-0007 for blueprint conventions.
"""

import logging
from datetime import datetime

from flask import Blueprint, jsonify, request, session
from flask_login import current_user
from peewee import DataError, DoesNotExist, fn
from utils import wrong_certificate
from utils.database import (
    DATABASE,
    Breeding,
    Bunny,
    Color,
    DigitalCertificateV2,
    Individual,
    User,
    lock_individuals,
)
from utils.herd_tracking import HerdTrackingError, lock_buyer_items, sold_before_certificate, void_all_for_unpromote
from utils.inbox_purge import remove_originals
from utils.individual_number_v2 import (
    RosterActionError,
    litter_full,
    row_numbers,
)
from utils.registration import (
    certificate_choice_problem,
    finish_registration,
    invalidate_herd_cache,
    may_register,
    register_rabbit,
    unlisted_individuals,
)
from utils.registration_photo import registration_photo
from utils.roster_deaths import set_by_hand, take_back
from utils.sex_request import open_request

from .common import check_genebank_access, json_login_required, problem, rex_problem

logger = logging.getLogger(__name__)

bunny_v2_bp = Blueprint("bunny_v2", __name__, url_prefix="/api")

ROSTER_CHANGED = "Kullistan har ändrats sedan du öppnade den. Kontrollera ordningen och försök igen."

_VALID_FATES = {"undecided", "kept_unregistered", "sold_unregistered", "culled", "died"}
_PATCHABLE_FIELDS = {"observed_sex", "observed_color", "color_note", "label", "notes", "fate"}
_ADD_FIELDS = {"observed_sex", "observed_color", "color_note", "label", "notes"}
_PROMOTE_STRING_FIELDS = {
    "paper_certificate",
    "sex",
    "color",
    "name",
    "color_note",
    "eye_color",
    "claw_color",
    "belly_color",
    "hair_notes",
}

# Column widths for client-supplied CharFields (TextFields are type-checked only).
_STRING_FIELD_MAX_LENGTHS = {
    "label": Bunny.label.max_length,
    "observed_sex": Bunny.observed_sex.max_length,
    "observed_color": Bunny.observed_color.max_length,
    "name": Individual.name.max_length,
    "paper_certificate": Individual.certificate.max_length,
    "sex": Individual.sex.max_length,
}

# Sanity cap per add request — slots cap at 9 but rosters may hold non-keepers.
MAX_ADD_COUNT = 20

# ---------------------------------------------------------------------------
# Service functions
# ---------------------------------------------------------------------------


UNKNOWN_ROSTER_COLOR = (
    "Färgen finns inte i genbankens färglista. Ladda om sidan, välj färgen ur listan och skriv resten i "
    "Färganteckning."
)


def _listed_colour(breeding, fields, stored=None):
    """A roster row's colour is one on the genebank's list, or none (#735). `stored` may be sent back as it is: an
    undone change in the history can put a text from before the list in the row, and the rest of it must still save."""
    if "observed_color" not in fields:
        return
    name = fields["observed_color"] or None
    genebank = breeding.breeding_herd_id.genebank_id
    if name and name != stored and not Color.select().where((Color.name == name) & (Color.genebank == genebank)).exists():
        raise RosterActionError(422, "unknown_color", UNKNOWN_ROSTER_COLOR, field="observed_color")
    fields["observed_color"] = name


def add_bunnies(breeding, count=1, **fields) -> list:
    """Add `count` new bunnies to a litter, starting after the current max slot_order.

    Must be called with only fields from _ADD_FIELDS (caller filters).
    Returns the created Bunny instances.
    """
    filtered = {k: v for k, v in fields.items() if k in _ADD_FIELDS}
    with DATABASE.atomic():
        locked = Breeding.select().where(Breeding.id == breeding.id).for_update().get()
        if locked.birth_date is None:
            raise RosterActionError(409, "no_birth", "Parningen har ingen registrerad födsel. Ladda om sidan.")
        _listed_colour(locked, filtered)
        # Cap the roster at the reported litter size ("born"); rosters created
        # before litter_size was set (or legacy data without it) stay uncapped.
        if locked.litter_size is not None:
            rows = Bunny.select().where(Bunny.breeding == breeding).count()
            current_count = rows + unlisted_individuals(breeding).count()
            if current_count + count > locked.litter_size:
                raise RosterActionError(
                    409,
                    "litter_full",
                    f"Kullen har redan {current_count} av {locked.litter_size} ungar",
                    litter_size=locked.litter_size,
                    current_count=current_count,
                )
        current_max = Bunny.select(fn.MAX(Bunny.slot_order)).where(Bunny.breeding == breeding).scalar() or 0
        created = []
        for i in range(count):
            bunny = Bunny.create(breeding=breeding, slot_order=current_max + 1 + i, **filtered)
            created.append(bunny)
        return created


def get_litter_roster(breeding) -> list:
    """Return the litter roster ordered by slot_order.

    Injects ``provisional_number``, the number the row holds (row_numbers, #454), into each unlinked bunny's dict
    so that database.py stays import-free of individual_number_v2.
    """
    bunnies = list(Bunny.select().where(Bunny.breeding == breeding).order_by(Bunny.slot_order, Bunny.id))
    numbers = row_numbers(breeding)
    result = []
    for bunny in bunnies:
        d = bunny.as_dict()
        if bunny.individual_id is None:
            d["provisional_number"] = numbers.get(bunny.id)
        result.append(d)
    return result


def reorder_roster(breeding, ordered_ids, seen_registered=None, restore=False) -> None:
    """Reassign slot_order 1..N in the order given by ``ordered_ids``. A registered row keeps its place, as its
    number is its rabbit's (#454); the others fill the remaining places in the order given.

    Raises ValueError if ``ordered_ids`` doesn't match this breeding's bunny set exactly, and RosterActionError 409
    when ``seen_registered`` (the registered rows the caller saw) is not the set now: a kit registered meanwhile
    would stay put and move another kit's number. ``restore``: an undone delete puts its row back where it was, in
    front of a registered row too; no number depends on a registered row's place.
    """
    with DATABASE.atomic():
        Breeding.select().where(Breeding.id == breeding.id).for_update().get()
        locked = list(
            Bunny.select().where(Bunny.breeding == breeding).order_by(Bunny.slot_order, Bunny.id).for_update()
        )
        existing_ids = {b.id for b in locked}
        if (
            len(ordered_ids) != len(existing_ids)
            or len(set(ordered_ids)) != len(ordered_ids)
            or set(ordered_ids) != existing_ids
        ):
            raise ValueError("ordered_ids must be exactly the set of this breeding's bunny ids with no duplicates")
        registered = {b.id for b in locked if b.individual_id is not None}
        if seen_registered is not None and set(seen_registered) != registered:
            raise RosterActionError(409, "roster_changed", ROSTER_CHANGED)
        if not restore:
            rest = iter(i for i in ordered_ids if i not in registered)
            ordered_ids = [b.id if b.id in registered else next(rest) for b in locked]
        for slot, bunny_id in enumerate(ordered_ids, start=1):
            Bunny.update(slot_order=slot).where(Bunny.id == bunny_id).execute()


def patch_bunny(bunny, actor=None, **fields) -> None:
    """Update allowed fields on a bunny.

    Locks the breeding row and re-reads the bunny before the registered-guard,
    then persists only the changed fields.
    Raises RosterActionError(409) if trying to change fate on a registered bunny.
    Raises ValueError if ``fate`` is not in _VALID_FATES.
    Unknown fields are silently ignored.
    """
    with DATABASE.atomic():
        try:
            breeding = Breeding.select().where(Breeding.id == bunny.breeding_id).for_update().get()
            bunny = Bunny.get_by_id(bunny.id)
        except DoesNotExist as exc:
            raise RosterActionError(404, "Not Found", f"Bunny {bunny.id} not found") from exc
        if "fate" in fields and bunny.individual_id is not None:
            raise RosterActionError(
                409, "registered", "Cannot change the fate of a registered bunny; unpromote it first"
            )
        updates = {}
        for k, v in fields.items():
            if k not in _PATCHABLE_FIELDS:
                continue
            if k == "fate" and v not in _VALID_FATES:
                raise ValueError(f"Invalid fate: {v!r}. Allowed: {sorted(_VALID_FATES)}")
            updates[k] = v
        _listed_colour(breeding, updates, bunny.observed_color)
        if updates:
            if updates.get("fate", bunny.fate) != bunny.fate:
                set_by_hand(bunny, actor)
            for k, v in updates.items():
                setattr(bunny, k, v)
            bunny.save(only=[*updates, "updated_at"])


def delete_bunny(bunny) -> None:
    """Delete a bunny from the roster.

    Locks the breeding row and re-reads the bunny before the registered-check.
    Raises ValueError if the bunny is linked to a registered individual.
    """
    with DATABASE.atomic():
        try:
            Breeding.select().where(Breeding.id == bunny.breeding_id).for_update().get()
            bunny = Bunny.get_by_id(bunny.id)
        except DoesNotExist:
            return
        if bunny.individual_id is not None:
            raise ValueError("Cannot delete a bunny that is linked to a registered individual")
        bunny.delete_instance()


# ---------------------------------------------------------------------------
# Promote / unpromote services
# ---------------------------------------------------------------------------


def promote_registered(
    bunny_id,
    *,
    user,
    user_id=None,
    certificate_type,
    paper_certificate=None,
    paper_number=None,
    resolution=None,
    litter_size=None,
    litter_size6w=None,
    sex=None,
    color=None,
    name=None,
    color_note=None,
    eye_color=None,
    claw_color=None,
    belly_color=None,
    hair_notes=None,
    rex=False,
    registration_key=None,
    photo_body=None,
    expected_number=None,
    litter_number=None,
    mark_dead=None,
):
    """Register a roster row's rabbit: register_rabbit with the row named (the owner of the herd, or the genebank's
    manager or admin, may). The certificate follows after the commit, in its own transaction, so a cert failure
    can never roll back the registration itself.

    Returns ``(registered, certificate_filename, certificate_error)``, `registered.replayed` for a retry that
    found its rabbit by `registration_key`. Raises ``RosterActionError`` for any gate failure. `photo_body`: the
    request body of the dialog, whose paper certificate photo registration_photo checks and binds with the rabbit.
    """
    with DATABASE.atomic():  # the photo's item locked before the litter's rows
        created = registration_photo(user, photo_body) if photo_body is not None else None
        registered = register_rabbit(
            user,
            lambda herd: may_register(user, herd),
            bunny_id=bunny_id,
            litter_size=litter_size,
            litter_size6w=litter_size6w,
            sex=sex,
            color=color,
            name=name,
            color_note=color_note,
            eye_color=eye_color,
            claw_color=claw_color,
            belly_color=belly_color,
            hair_notes=hair_notes,
            rex=rex,
            certificate_type=certificate_type,
            paper_certificate=paper_certificate,
            paper_number=paper_number,
            resolution=resolution,
            registration_key=registration_key,
            created=created,
            expected_number=expected_number,
            litter_number=litter_number,
            mark_dead=mark_dead,
        )
    certificate_filename, certificate_error = finish_registration(
        registered.individual, certificate_type, user_id, registered.replayed
    )
    return registered, certificate_filename, certificate_error


def promote_bunny(bunny_id, **kwargs):
    """promote_registered's ``(individual, certificate_filename, certificate_error)``."""
    registered, certificate_filename, certificate_error = promote_registered(bunny_id, **kwargs)
    return registered.individual, certificate_filename, certificate_error


def unpromote_bunny(bunny_id):
    """Reverse a promotion: soft-void the Individual and free the bunny.

    Manager/admin only (``check_genebank_access`` — relies on ``current_user``,
    so call only from a request context). Same ``FOR UPDATE`` lock. Blocked once
    a certificate (paper or digital) has been issued, or the rabbit is sold.

    Returns ``(individual, bunny)`` (the voided Individual + the freed bunny).
    Raises ``RosterActionError`` (403/404/409).
    """
    try:
        bunny = Bunny.get_by_id(bunny_id)
    except DoesNotExist as exc:
        raise RosterActionError(404, "Not Found", f"Bunny {bunny_id} not found") from exc
    breeding_id = bunny.breeding_id
    files = []  # queue originals of the rabbit's sales: removed after the commit

    with DATABASE.atomic():
        # The queue's lock order, item before rabbit, when a sale holds a buyer (the bunny is re-read below).
        items = lock_buyer_items([bunny.individual_id]) if bunny.individual_id is not None else set()
        try:
            breeding = Breeding.select().where(Breeding.id == breeding_id).for_update().get()
        except DoesNotExist as exc:
            raise RosterActionError(404, "Not Found", "Breeding not found") from exc

        # Manager/admin only (unlike promote, owners may NOT unpromote).
        if check_genebank_access(breeding.breeding_herd_id.genebank_id) is not None:
            raise RosterActionError(403, "Forbidden", "Åtkomst nekad")

        try:
            bunny = Bunny.get_by_id(bunny_id)
        except DoesNotExist as exc:
            raise RosterActionError(404, "Not Found", f"Bunny {bunny_id} not found") from exc

        if bunny.individual_id is None:
            raise RosterActionError(409, "not_promoted", "Bunny is not promoted")

        # The same Individual lock register_breeding/update_breeding take on a new parent (Breeding
        # first, then the Individual): a mating either commits before this check or sees the void.
        lock_individuals([bunny.individual_id])
        individual = Individual.get_by_id(bunny.individual_id)
        current_pdf = DigitalCertificateV2.select().where(  # also one whose number was lost (37→38)
            DigitalCertificateV2.individual == individual.id, DigitalCertificateV2.is_current
        )
        if individual.certificate or individual.digital_certificate or current_pdf.exists():
            raise RosterActionError(409, "certificate_issued", "Cannot unpromote an individual with a certificate")
        if wrong_certificate.is_wrong(individual):  # #870: its photo would stay on the voided rabbit
            raise RosterActionError(409, "certificate_issued", "Kaninens intyg rättas i inkorgen. Ångra den därifrån.")
        # A rabbit whose first signing failed has no certificate and can be sold: voiding it would void the sale
        if sold_before_certificate(individual):
            raise RosterActionError(
                409, "sold", "Kaninen är såld eller flyttad till en annan besättning. Registreringen kan inte ångras."
            )
        # #368: a request left from when it had a certificate would wait for a rabbit nobody can open. Read under
        # the rabbit's lock, which a new request takes too.
        if open_request(individual.id) is not None:
            raise RosterActionError(
                409, "sex_request_open", "Ett ärende om kön väntar på kaninen. Avgör det i inkorgen först."
            )
        # A voided parent drops out of the genetics pedigree while its kits still name it.
        if Breeding.select().where((Breeding.mother == individual) | (Breeding.father == individual)).exists():
            raise RosterActionError(409, "has_offspring", "Cannot unpromote an individual that is a parent")

        # Soft-void: keep the row, retire its slot (never reissued).
        # Deactivate and void the herd-tracking rows the promotion created (never
        # deleted — DB trigger) so the individual no longer looks alive.
        individual.voided = True
        individual.voided_at = datetime.now()
        individual.is_active = False
        individual.save()

        try:
            void_all_for_unpromote(individual, User.get_by_id(current_user.id), files=files, items=items)
        except HerdTrackingError as exc:  # rolled back with the void above
            raise RosterActionError(exc.status, exc.title, exc.detail) from exc

        bunny.individual = None
        bunny.fate = "undecided"
        # Its number stays retired: last in the list, so the rows below keep theirs (#454)
        last = Bunny.select(fn.MAX(Bunny.slot_order)).where(Bunny.breeding == bunny.breeding_id).scalar() or 0
        bunny.slot_order = last + 1
        bunny.save()
        take_back(individual.id, bunny.breeding_id, current_user)

    remove_originals(files)
    return individual, bunny


# ---------------------------------------------------------------------------
# Route helpers
# ---------------------------------------------------------------------------


def _check_breeding_auth(breeding):
    """Return True if current_user may edit this breeding's herd."""
    herd = breeding.breeding_herd_id
    return current_user.can_edit(herd.herd)


def _validate_string_fields(body, field_names):
    """Return a problem detail for the first invalid string field, or None."""
    for name in sorted(field_names):
        value = body.get(name)
        if value is None:
            continue
        if not isinstance(value, str):
            return f"{name} must be a string"
        max_length = _STRING_FIELD_MAX_LENGTHS.get(name)
        if max_length is not None and len(value) > max_length:
            return f"{name} must be at most {max_length} characters"
    return None


# ---------------------------------------------------------------------------
# Route handlers
# ---------------------------------------------------------------------------


@bunny_v2_bp.route("/v2/breeding/<int:bid>/roster", methods=["GET"])
@json_login_required
def get_roster(bid):
    """GET /api/v2/breeding/<bid>/roster — list the litter roster."""
    try:
        breeding = Breeding.get_by_id(bid)
    except DoesNotExist:
        return problem(404, "Not Found", f"Breeding {bid} not found")

    if not _check_breeding_auth(breeding):
        return problem(403, "Forbidden", "Åtkomst nekad")

    roster = get_litter_roster(breeding)
    unlisted = [{"id": i.id, "number": i.number, "name": i.name} for i in unlisted_individuals(breeding)]
    # full: the litter takes no more registrations, so the open kits show no number and a move changes none (#454)
    return jsonify({"roster": roster, "unlisted": unlisted, "full": litter_full(breeding)}), 200


@bunny_v2_bp.route("/v2/breeding/<int:bid>/bunnies", methods=["POST"])
@json_login_required
def add_bunnies_route(bid):
    """POST /api/v2/breeding/<bid>/bunnies — add one or more bunnies to a litter."""
    try:
        breeding = Breeding.get_by_id(bid)
    except DoesNotExist:
        return problem(404, "Not Found", f"Breeding {bid} not found")

    if not _check_breeding_auth(breeding):
        return problem(403, "Forbidden", "Åtkomst nekad")

    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")
    count = body.get("count", 1)
    if not isinstance(count, int) or isinstance(count, bool) or not 1 <= count <= MAX_ADD_COUNT:
        return problem(400, "Bad Request", f"count must be an integer between 1 and {MAX_ADD_COUNT}")

    detail = _validate_string_fields(body, _ADD_FIELDS)
    if detail:
        return problem(400, "Bad Request", detail)

    fields = {k: body[k] for k in _ADD_FIELDS if k in body}
    try:
        bunnies = add_bunnies(breeding, count=count, **fields)
    except RosterActionError as exc:
        return problem(exc.status, exc.title, exc.detail, **exc.extra)
    except DataError:
        return problem(422, "Unprocessable Entity", "One or more fields exceed the maximum allowed length")
    return jsonify({"bunnies": [b.as_dict() for b in bunnies]}), 201


@bunny_v2_bp.route("/v2/bunny/<int:id>", methods=["PATCH"])
@json_login_required
def patch_bunny_route(id):
    """PATCH /api/v2/bunny/<id> — update fields on a bunny."""
    try:
        bunny = Bunny.get_by_id(id)
    except DoesNotExist:
        return problem(404, "Not Found", f"Bunny {id} not found")

    breeding = bunny.breeding
    if not _check_breeding_auth(breeding):
        return problem(403, "Forbidden", "Åtkomst nekad")

    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")

    detail = _validate_string_fields(body, _PATCHABLE_FIELDS - {"fate"})
    if detail:
        return problem(400, "Bad Request", detail)

    fields = {k: body[k] for k in _PATCHABLE_FIELDS if k in body}
    try:
        patch_bunny(bunny, current_user, **fields)
    except RosterActionError as exc:
        return problem(exc.status, exc.title, exc.detail, **exc.extra)
    except ValueError as exc:
        return problem(400, "Bad Request", str(exc))
    except DataError:
        return problem(422, "Unprocessable Entity", "One or more fields exceed the maximum allowed length")

    bunny_refreshed = Bunny.get_by_id(id)
    return jsonify(bunny_refreshed.as_dict()), 200


@bunny_v2_bp.route("/v2/breeding/<int:bid>/roster/reorder", methods=["POST"])
@json_login_required
def reorder_roster_route(bid):
    """POST /api/v2/breeding/<bid>/roster/reorder — reorder the litter roster."""
    try:
        breeding = Breeding.get_by_id(bid)
    except DoesNotExist:
        return problem(404, "Not Found", f"Breeding {bid} not found")

    if not _check_breeding_auth(breeding):
        return problem(403, "Forbidden", "Åtkomst nekad")

    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")
    ordered_ids = body.get("order")
    if not isinstance(ordered_ids, list) or not all(
        isinstance(i, int) and not isinstance(i, bool) for i in ordered_ids
    ):
        return problem(400, "Bad Request", "order must be a list of bunny ids")

    seen = body.get("seen_registered")  # the registered rows the caller saw (#454); absent: not checked
    if seen is not None and (
        not isinstance(seen, list) or not all(isinstance(i, int) and not isinstance(i, bool) for i in seen)
    ):
        return problem(400, "Bad Request", "seen_registered must be a list of bunny ids")

    try:
        reorder_roster(breeding, ordered_ids, seen, restore=body.get("restore") is True)
    except RosterActionError as exc:
        return problem(exc.status, exc.title, exc.detail)
    except ValueError as exc:
        return problem(400, "Bad Request", str(exc))

    roster = get_litter_roster(breeding)
    return jsonify({"roster": roster}), 200


@bunny_v2_bp.route("/v2/bunny/<int:id>", methods=["DELETE"])
@json_login_required
def delete_bunny_route(id):
    """DELETE /api/v2/bunny/<id> — remove a bunny from the roster."""
    try:
        bunny = Bunny.get_by_id(id)
    except DoesNotExist:
        return problem(404, "Not Found", f"Bunny {id} not found")

    breeding = bunny.breeding
    if not _check_breeding_auth(breeding):
        return problem(403, "Forbidden", "Åtkomst nekad")

    try:
        delete_bunny(bunny)
    except ValueError as exc:
        return problem(409, "Conflict", str(exc))

    return "", 204


@bunny_v2_bp.route("/v2/bunny/<int:id>/promote", methods=["POST"])
@json_login_required
def promote_bunny_route(id):
    """POST /api/v2/bunny/<id>/promote — register a bunny as an Individual."""
    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")
    certificate_type = body.get("certificate_type")
    try:
        certificate_choice_problem(
            certificate_type, body.get("paper_certificate"), body.get("paper_number"), body.get("resolution")
        )
    except RosterActionError as exc:
        return problem(exc.status, exc.title, exc.detail, **exc.extra)

    detail = _validate_string_fields(body, _PROMOTE_STRING_FIELDS)
    if detail:
        return problem(400, "Bad Request", detail)
    if refusal := rex_problem(body):
        return refusal
    litter_size6w = body.get("litter_size6w")
    if litter_size6w is not None:
        try:
            litter_size6w = int(litter_size6w)
        except (TypeError, ValueError):
            return problem(400, "Bad Request", "litter_size6w must be an integer")
    litter_size = body.get("litter_size")
    if litter_size is not None:
        try:
            litter_size = int(litter_size)
        except (TypeError, ValueError):
            return problem(400, "Bad Request", "litter_size must be an integer")
    litter_number = body.get("litter_number")  # chosen for a litter without a number (#513)
    if litter_number is not None and type(litter_number) is not int:
        return problem(400, "Bad Request", "litter_number must be an integer")
    expected_number = body.get("expected_number")  # the number the dialog showed (#454)
    if expected_number is not None and not isinstance(expected_number, str):
        return problem(400, "Bad Request", "expected_number must be a string")

    try:
        registered, certificate_filename, certificate_error = promote_registered(
            id,
            user=current_user,
            user_id=session.get("user_id"),
            certificate_type=certificate_type,
            paper_certificate=body.get("paper_certificate"),
            paper_number=body.get("paper_number"),
            resolution=body.get("resolution"),
            litter_size=litter_size,
            litter_size6w=litter_size6w,
            sex=body.get("sex"),
            color=body.get("color"),
            name=body.get("name"),
            color_note=body.get("color_note"),
            eye_color=body.get("eye_color"),
            claw_color=body.get("claw_color"),
            belly_color=body.get("belly_color"),
            hair_notes=body.get("hair_notes"),
            rex=body.get("rex", False),
            registration_key=body.get("registration_key"),
            photo_body=dict(body),  # a copy: the helper pops the photo's fields
            expected_number=expected_number,
            litter_number=litter_number,
            mark_dead=body.get("mark_dead"),
        )
    except RosterActionError as exc:
        return problem(exc.status, exc.title, exc.detail, **exc.extra)
    except DataError:
        return problem(422, "Unprocessable Entity", "One or more fields exceed the maximum allowed length")

    return (
        jsonify(
            {
                "individual": registered.individual.as_dict(),
                "certificate": certificate_filename,
                "certificate_error": certificate_error,
            }
        ),
        200 if registered.replayed else 201,  # a retry that found its rabbit
    )


@bunny_v2_bp.route("/v2/bunny/<int:id>/unpromote", methods=["POST"])
@json_login_required
def unpromote_bunny_route(id):
    """POST /api/v2/bunny/<id>/unpromote — reverse a promotion (manager/admin)."""
    try:
        individual, bunny = unpromote_bunny(id)
    except RosterActionError as exc:
        return problem(exc.status, exc.title, exc.detail, **exc.extra)

    invalidate_herd_cache(individual)
    return jsonify({"individual": individual.as_dict(), "bunny": bunny.as_dict()}), 200
