"""
Individual registration v2 endpoint.

Creates individuals from litter context with stored litter numbers.
See ADR-0007 for blueprint conventions.
"""

import logging
from datetime import date
from functools import wraps

import utils.data_access as da
import utils.inbox as inbox
import utils.wrong_certificate as wrong_certificate
from extensions import limiter
from flask import Blueprint, jsonify, request
from flask_login import current_user
from utils.arsrapport import ArsrapportError, registration_help
from utils.database import DATABASE, Breeding, Bunny, Herd, Individual, User, not_voided, snapshot_read
from utils.herd_tracking import HerdTrackingError
from utils.individual_commands import lock_individual_for_edit, mating_elsewhere, open_mating
from utils.individual_number_v2 import (
    EXISTING_LITTER_BEFORE_NUMBERED,
    HARD_CEILING,
    LITTER_BORN_BEFORE_NUMBERED,
    NO_LITTER_NUMBER,
    NO_RELEASE,
    ReleasedRabbit,
    RosterActionError,
    birth_litter_number,
    default_position,
    free_positions,
    new_litter_number,
    number_check,
    numbered_by_certificate,
    parse_number,
    registration_closed,
    released_place,
    row_positions,
    suggest_individual_number,
    paper_number_problem,
    refuse_certificate_number,
)
from utils.inbox_move_answer import bring_to_waiting_case
from utils.matrikel import resolve_own_membership
from utils.registration import (
    NO_LITTER_NUMBER_REPORT,
    _as_int,
    _no_rights_to_mother,
    check_registered_litter_herd,
    finish_registration,
    litter_in,
    litter_key,
    may_register,
    new_litter_refusal,
    paper_outside,
    register_rabbit,
    registration_args,
    registration_birth_herd,
    require_age,
    require_paper_herd,
    unlisted_individuals,
)
from utils.registration_photo import rabbit_photo_answer, registration_photo
from utils.registration_post import posts_of

from .common import json_login_required, problem
from .uploads import MAX_FILE_REQUEST

logger = logging.getLogger(__name__)


individual_v2_create_bp = Blueprint("individual_v2_create", __name__, url_prefix="/api")


@individual_v2_create_bp.route("/v2/individual", methods=["POST"])
@json_login_required
def create_individual():
    """Register a new individual from litter context. Returns 201 + full entity."""
    form = request.get_json(silent=True)
    if not form or not isinstance(form, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")
    return register_individual(form)


@individual_v2_create_bp.errorhandler(413)
def too_large(_exc):
    """A photo over MAX_FILE_REQUEST (werkzeug's 413 is HTML) as problem+json, as the queue's upload."""
    return problem(413, "Payload Too Large", "Filen är för stor. Max 25 MB.")


@individual_v2_create_bp.route("/v2/individual/intygsfoto", methods=["POST"])
@json_login_required
# Every request counts, refused or not: a refused upload is decoded all the same.
@limiter.limit("60 per hour", key_func=lambda: str(current_user.id))
def upload_certificate_photo():
    """The dialog's photo of the paper certificate (#463): a held `kontroll` item the registration binds."""
    from .inbox import _Refused, certificate_upload_refusal, hold_photo  # inbox imports this module

    if (refusal := certificate_upload_refusal()) is not None:
        return refusal
    request.max_content_length = MAX_FILE_REQUEST  # before the body is read: one photo
    herd = Herd.get_or_none(Herd.herd == request.args.get("herd"))
    if herd is None:
        return problem(404, "Not Found", "Besättningen finns inte.")
    if not may_register(current_user, herd):
        return problem(403, "Forbidden", "Du får inte registrera kaniner i den här besättningen.")
    file = request.files.get("file")
    if file is None or not file.filename:
        return problem(400, "Bad Request", "Ingen fil bifogad.")
    try:
        item, documents = hold_photo(
            file,
            herd,
            current_user,
            resolve_own_membership(current_user),
            inbox.HELD_RABBIT,
            lambda: problem(400, "Bad Request", "Ett foto av ett intyg i taget: en bild, eller en PDF med en sida."),
        )
    except _Refused as refused:
        return refused.response
    return jsonify({"item_id": item.id, "document_id": documents[0].id}), 201


@individual_v2_create_bp.route("/v2/individual/<number>/intygsfoto", methods=["POST"])
@json_login_required
@limiter.limit("60 per hour", key_func=lambda: str(current_user.id))
def upload_rabbit_certificate_photo(number):
    """
    Ladda upp intyg on the rabbit's page (#532): a photo of a registered rabbit's paper certificate, bound to it at
    once as the registration dialog's is, for the queue to check (Stämmer or Rättat) and mask: the copy and the badge.
    While its certificate is to be corrected (#870) the photo is not bound, but compared as one sent in.
    """
    from .inbox import _Refused, certificate_upload_refusal, hold_photo  # inbox imports this module

    if (refusal := certificate_upload_refusal()) is not None:
        return refusal
    request.max_content_length = MAX_FILE_REQUEST  # before the body is read: one photo
    individual = Individual.get_or_none((Individual.number == number) & not_voided())
    # One answer for a rabbit that does not exist and one the user may not see, as its GET gives
    if individual is None or da.get_individual(number, current_user.uuid) is None:
        return problem(404, "Not Found", "Kaninen finns inte.")
    shown = request.form.get("individual_id")  # the rabbit the page showed: a number can pass to another (#490)
    if not (shown and shown.isascii() and shown.isdecimal() and len(shown) <= 12):
        return problem(400, "Bad Request", "individual_id saknas.", field="individual_id")
    if int(shown) != individual.id:  # before the rights: they are the other rabbit's
        return problem(409, "Conflict", inbox.RABBIT_RENUMBERED)
    herd = inbox.photo_herd(current_user, individual)
    if herd is None:
        return problem(403, "Forbidden", inbox.NOT_YOUR_RABBIT)
    if (why := inbox.paper_photo_refusal(individual)) is not None:  # before the photo is decoded; again below
        return problem(409, "Conflict", why)
    try:
        attested, note = rabbit_photo_answer(request.form)
    except RosterActionError as exc:
        return _problem(exc)
    file = request.files.get("file")
    if file is None or not file.filename:
        return problem(400, "Bad Request", "Ingen fil bifogad.")
    locked = {}

    def recheck():
        # Under the rabbit's lock: of two photos sent at once, the second waits for the first
        try:
            lock_individual_for_edit(individual.id)
        except HerdTrackingError as exc:
            raise RosterActionError(exc.status, exc.title, exc.detail) from None
        rabbit = Individual.get_or_none((Individual.id == individual.id) & not_voided())  # read under the lock
        if rabbit is None:
            raise RosterActionError(404, "Not Found", "Kaninen finns inte.")
        if rabbit.number != individual.number:  # renumbered meanwhile: not the rows the page showed
            raise RosterActionError(409, "Conflict", inbox.RABBIT_RENUMBERED)
        if inbox.photo_herd(current_user, rabbit) != herd:  # sold or the role ended meanwhile
            raise RosterActionError(403, "Forbidden", inbox.NOT_YOUR_RABBIT)
        if (why := inbox.paper_photo_refusal(rabbit)) is not None:
            raise RosterActionError(409, "Conflict", why)
        locked["rabbit"] = rabbit

    def bind(item, document):
        rabbit = locked["rabbit"]
        if wrong_certificate.is_wrong(rabbit):
            inbox.queue_photo(item, document, current_user, rabbit, note)
            return
        document.transcription = note  # saved with the binding: the one who checks the photo reads it there
        # The paper is checked against the rows the page showed: the rabbit's number, as the badge needs
        inbox.bind_report_photo(
            item, document, current_user, rabbit, rabbit.number, attested=attested, action="pappersintyg"
        )

    try:
        item, documents = hold_photo(
            file,
            herd,
            current_user,
            resolve_own_membership(current_user),
            None,  # bound at once: read and listed as the queue's work from the start
            lambda: problem(400, "Bad Request", "Ett foto av ett intyg i taget: en bild, eller en PDF med en sida."),
            recheck=recheck,
            bind=bind,
        )
    except _Refused as refused:
        return refused.response
    except RosterActionError as exc:
        return _problem(exc)
    bring_to_waiting_case(item.id)  # not under the rabbit's lock: a save locks the item first
    return jsonify({"item_id": item.id, "document_id": documents[0].id}), 201


def _no_litter_number(genebank):
    """The report offers another litter at the birth date field."""
    if genebank is not None:
        return problem(400, "Bad Request", NO_LITTER_NUMBER_REPORT, field="birth_date")
    return problem(400, "Bad Request", NO_LITTER_NUMBER)


def registration_response(registered, certificate, certificate_error):
    """The 201 body of a registration."""
    litter = registered.litter
    return {
        "individual": registered.individual.as_dict(),
        "certificate": certificate,
        "certificate_error": certificate_error,
        "litter_full": registration_closed(litter.breeding_herd_id.herd, litter) is not None,
        "breeding": {
            "id": litter.id,
            "litter_number": litter.litter_number,
            "created": registered.litter_created,
        },
    }


def _problem(exc):
    return problem(exc.status, exc.title, exc.detail, **exc.extra)


def _as_problem(answer):
    """A view function's refusals, raised as RosterActionError by the registration's helpers, as its response."""

    @wraps(answer)
    def wrapper(*args, **kwargs):
        try:
            return answer(*args, **kwargs)
        except RosterActionError as exc:
            return _problem(exc)

    return wrapper


def register_individual(form):
    """POST /v2/individual's registration; returns its response."""
    try:
        with DATABASE.atomic():  # the photo's item locked before the litter's rows
            created = registration_photo(current_user, form)
            registered = register_rabbit(
                current_user,
                lambda herd: may_register(current_user, herd),
                created=created,
                # only the app's dialog sends a key (the queue and the report are guarded by their document)
                registration_key=form.get("registration_key"),
                **registration_args(form),
            )
    except RosterActionError as exc:
        return _problem(exc)
    # The certificate after the commit: a failed digital issuance keeps the rabbit and comes back as certificate_error.
    certificate, certificate_error = finish_registration(
        registered.individual, form.get("certificate_type"), getattr(current_user, "uuid", None), registered.replayed
    )
    # A retry that found its rabbit answers 200 with the body of a 201
    return jsonify(
        registration_response(registered, certificate, certificate_error)
    ), 200 if registered.replayed else 201


def may_register_in(actor, herd):
    """The report's rule as a predicate: `herd` only, with the actor's own right there (a code's: its own herd)."""

    def may(target):
        if target is None or target.id != herd.id:
            return False
        code = getattr(actor, "code", None)
        return code.herd_id == herd.id if code is not None else may_register(actor, target)

    return may


@individual_v2_create_bp.route("/v2/individual/suggest-number", methods=["GET"])
@json_login_required
@_as_problem
def suggest_number():
    """Preview the next individual number for a litter without creating one.

    Without breeding_id the litter is named by mother, father and birth_date, as for a registration
    without breeding_id: an existing litter's suggestion, or the first number of the litter to be created.
    """
    return number_suggestion(request.args, lambda herd: may_register(current_user, herd))


def _preview_release(values, may, genebank):
    """The correction dialog previews the number after its rabbit is released. Reports preview new registrations."""
    raw_id = values.get("individual_id")
    if raw_id is None or genebank is not None:
        return NO_RELEASE
    individual_id = _as_int(raw_id) if type(raw_id) in (str, int) else None
    if individual_id is None or individual_id <= 0:
        raise RosterActionError(
            400, "Bad Request", "individual_id måste vara ett positivt heltal.", field="individual_id"
        )
    rabbit = Individual.get_or_none(Individual.id == individual_id, not_voided())
    if rabbit is None or not may(rabbit.origin_herd):
        raise RosterActionError(404, "Not Found", "Kaninen finns inte.")
    posts = posts_of(rabbit.id)
    row = posts[-1].after["row"] if posts else None
    return ReleasedRabbit(rabbit.id, row["fate"] if row else "undecided", released_place(rabbit))


@_as_problem
@snapshot_read()  # no lock is held: the suggestion and the rows it comes with from one state
def number_suggestion(args, may, genebank=None):
    """
    suggest-number's answer for the query `args`, with `may(herd)` deciding the litter's herd (the report's too) and
    `genebank` scoping the lookups (_in_genebank). `litter_number` in `args`: the one the user chose for a litter
    without a number (first_litter_choice); the lowest that fits is answered when it does not fit any more.
    """
    wanted = args.get("litter_number", type=int)
    breeding_id = args.get("breeding_id", type=int)
    released = _preview_release(args, may, genebank)
    if breeding_id:
        breeding = litter_in(Breeding.get_or_none(Breeding.id == breeding_id), genebank)
        if breeding is None:
            return problem(404, "Not Found", f"Breeding {breeding_id} not found")
    elif "mother" in args:
        mother, father, birth_date = litter_key(args, genebank)
        breeding = Breeding.get_or_none(mother=mother, father=father, birth_date=birth_date)
        if breeding is not None and not may(breeding.breeding_herd_id):
            raise _no_rights_to_mother()  # the answer for a litter that does not exist, as the registration gives it
        if breeding is None:
            herd = registration_birth_herd(mother, birth_date)
            # the herd's right first: nothing of another herd's matings is told to someone without it
            new_litter_refusal(herd, mother, father, may)
            mating = open_mating(herd, mother, father, birth_date)
            # the mating open in the herd the doe was sold from: refused before saving too, not only on Registrera
            if mating is None and (elsewhere := mating_elsewhere(herd, mother, father, birth_date)):
                return problem(409, "mating_in_other_herd", elsewhere)
            return _new_litter_suggestion(herd, birth_date, mating, wanted, released)
    else:
        return problem(400, "Bad Request", "breeding_id query parameter is required")

    herd = breeding.breeding_herd_id
    if not may(herd):
        return problem(403, "Forbidden", "Åtkomst nekad")
    check_registered_litter_herd(breeding)

    if breeding.litter_number is None:  # a litter added without a certificate: the number it would get now
        if not numbered_by_certificate(breeding, released):
            return _no_litter_number(genebank)
        if breeding.birth_date is None:
            return problem(400, "Bad Request", "Breeding record has no birth_date.")
        # ordered among same-day litters by its own row id, as the registration numbers it
        litter_number = new_litter_number(herd, breeding.birth_date, lock=False, exclude=breeding.id, wanted=wanted)
        if litter_number is None:
            return problem(409, "litter_order_conflict", EXISTING_LITTER_BEFORE_NUMBERED)
        suggestion = _first_slot_suggestion(herd, breeding.birth_date, litter_number, breeding, released)
        breeding.litter_number = litter_number  # not saved: the positions free under it, as the registration deals them
        position = default_position(
            breeding, released=released
        )  # the first open row's, as the registration takes (#454)
        if suggestion["suggested"] is not None and position is not None:  # None: no free position (#490)
            suggestion.update(suggested=suggestion["suggested"][:-1] + str(position), suggested_position=position)
        return jsonify({**suggestion, **_roster_suggestion(breeding, released)}), 200

    try:
        result = suggest_individual_number(herd.herd, breeding, released)
    except ValueError as e:
        return problem(400, "Bad Request", str(e))

    return jsonify(
        {
            **result,
            **_roster_suggestion(breeding, released),
            "breeding_id": breeding.id,
            "litter_number": breeding.litter_number,
        }
    ), 200


def _roster_suggestion(breeding, released):
    """The kullista rows without a rabbit, with the position each holds (#454): a registration with that number takes
    the row, so the dialog asks first when the row's details differ. Each: position, its Nr in the list, name,
    observed sex and colour, fate."""
    rows = list(Bunny.select().where(Bunny.breeding == breeding).order_by(Bunny.slot_order, Bunny.id))
    first = unlisted_individuals(breeding).where(released.others).count() + 1  # rabbits without a row first
    held = row_positions(breeding, released=released)
    options = [
        {
            "id": row.id,
            "position": held[row.id],
            "row": first + n,
            "label": row.label,
            "observed_sex": row.observed_sex,
            "observed_color": row.observed_color,
            "fate": released.row_fate(row),
        }
        for n, row in enumerate(rows)
        if held.get(row.id) is not None
    ]
    # A correction cannot choose a free position in a roster whose rows are all occupied.
    return {"rows": options, **({"has_roster": bool(rows)} if released.id is not None else {})}


def litter_parent(value, genebank_id):
    """
    A litter's parent named by id (an int, or digits in a query) or by individual number, as the registration names it,
    in the genebank (#484); None when left out as unknown. LookupError when there is no such rabbit there.
    """
    if value is None or value == "":
        return None
    if isinstance(value, str) and value.strip().isdigit():
        value = int(value)
    by = Individual.id == value if type(value) is int else Individual.number == str(value).strip().upper()
    parent = Individual.get_or_none(by & not_voided())
    if parent is None or parent.origin_herd.genebank_id != genebank_id:
        raise LookupError(value)
    return parent


@individual_v2_create_bp.route("/v2/individual/hjalp", methods=["POST"])
@json_login_required
# The cap per litter is keyed on what the client names: this one is per user, as a comment on an upload.
@limiter.limit("30 per hour", key_func=lambda: str(current_user.id))
def registration_help_route():
    """
    POST {herd, birth_date, mother?, father?, text?}: "Få hjälp" at registration (#484), the litter's parents by id or
    number (litter_parent; left out when unknown): a text item to the genebank's manager, who renumbers the year.
    """
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return problem(400, "Bad Request", "Skicka frågan som JSON.")
    herd = Herd.get_or_none(Herd.herd == body.get("herd"))
    user = User.get_by_id(current_user.id)
    if herd is None or not may_register(user, herd):  # an unknown herd answers as a refused one
        return problem(403, "Forbidden", "Du får inte registrera kaniner i besättningen.")
    try:
        birth_date = date.fromisoformat(body.get("birth_date") or "")
    except (TypeError, ValueError):
        return problem(400, "Bad Request", "Ange födelsedatum som ÅÅÅÅ-MM-DD.", field="birth_date")
    parents = []
    for key in ("mother", "father"):
        try:
            parents.append(litter_parent(body.get(key), herd.genebank_id))
        except LookupError:
            return problem(404, "Not Found", "Kaninen finns inte.", field=key)
    try:
        sent = registration_help(
            user, herd, *parents, birth_date, text=body.get("text", ""), post=body.get("post") is True
        )
    except ArsrapportError as exc:
        return problem(exc.status, exc.title, exc.detail, **exc.extra)
    return jsonify(sent), 200


@individual_v2_create_bp.route("/v2/individual/number-check", methods=["POST"])
@json_login_required
@_as_problem
def number_check_route():
    """The dry run of a paper registration: the paper's individual number against Stamboken's.

    The body names the litter as a registration does (breeding_id, or mother, father and birth_date), plus
    paper_number (what the paper says) and paper_certificate. Writes nothing; returns number_check's fields.
    """
    form = request.get_json(silent=True)
    if not isinstance(form, dict):
        return problem(400, "Bad Request", "Request body must be a JSON object")
    return paper_number_check(form, current_user, lambda herd: may_register(current_user, herd))


def paper_number_check(form, actor, may, genebank=None):
    """
    number-check's answer for the body `form`, as `actor` sees the holders, with `may(herd)` deciding the herd and
    `genebank` scoping the lookups (_in_genebank).
    """
    paper_number, paper_certificate = form.get("paper_number"), form.get("paper_certificate")
    if parse_number(paper_number) is None:
        return problem(400, "Bad Request", paper_number_problem(paper_number, paper_certificate), field="paper_number")
    paper_outside(paper_number, genebank)
    if paper_certificate is not None and not isinstance(paper_certificate, str):
        return problem(400, "Bad Request", "paper_certificate must be a string")
    if paper_certificate is not None:
        paper_certificate = paper_certificate.strip()  # as the registration does
    released = _preview_release(form, may, genebank)
    if form.get("breeding_id") is not None:
        breeding = litter_in(Breeding.get_or_none(Breeding.id == _as_int(form["breeding_id"])), genebank)
        if breeding is None:
            return problem(404, "Not Found", f"Breeding {form['breeding_id']} not found")
        litter, herd = {"breeding": breeding}, breeding.breeding_herd_id
        if form.get("bunny_id") is not None:  # a kullista row's registration: Stamboken's number is the row's (#454)
            litter["position"] = row_positions(breeding, released=released).get(_as_int(form["bunny_id"]))
        elif released.id is not None and form.get("position") is not None:
            position = form["position"]
            if type(position) is not int or not 1 <= position <= 9:
                return problem(400, "Bad Request", "Platsen i kullen måste vara 1 till 9.", field="position")
            litter["position"] = position
    else:
        mother, father, birth_date = litter_key(form, genebank)
        breeding = Breeding.get_or_none(mother=mother, father=father, birth_date=birth_date)
        birth_herd = registration_birth_herd(mother, birth_date)
        if breeding is None or not may(breeding.breeding_herd_id):
            require_paper_herd(paper_number, birth_herd, birth_date, may)
        herd = breeding.breeding_herd_id if breeding is not None else birth_herd
        litter = (
            {"breeding": breeding}
            if breeding is not None
            else {
                "herd": herd,
                "birth_date": birth_date,
                "mother": mother,
                "father": father,
                "mating": open_mating(herd, mother, father, birth_date),
            }
        )
    if not may(herd):
        return problem(403, "Forbidden", "Åtkomst nekad")
    if breeding is not None:
        check_registered_litter_herd(breeding)
        require_paper_herd(paper_number, herd, breeding.birth_date)
    # the report looks no certificate number up (it reaches every genebank)
    lookup = paper_certificate if genebank is None else None
    check = number_check(actor, paper_number, paper_certificate=lookup, released=released, **litter)
    refuse_certificate_number(check, paper_number, paper_certificate)
    return jsonify(check), 200


def _new_litter_suggestion(herd, birth_date, mating=None, wanted=None, released=NO_RELEASE):
    """
    The number suggestion for the first rabbit of a litter not created yet: position 1 of the year's next. With
    `mating`, the open mating that will get the birth, named so the dialog says so before saving (#352).
    """
    # named on a refusal too: the paper flow goes on without a number, and + Ny kull registers the birth of a litter
    # whose rabbits are too young (#355); both write it on this mating
    named = {"open_mating": {"id": mating.id, "breed_date": str(mating.breed_date)}} if mating is not None else {}
    require_age(birth_date, **named)
    litter_number = birth_litter_number(herd, birth_date, lock=False, mating=mating, wanted=wanted)
    if litter_number is None:
        return problem(409, "litter_order_conflict", LITTER_BORN_BEFORE_NUMBERED, **named)
    return jsonify({**_first_slot_suggestion(herd, birth_date, litter_number, released=released), **named}), 200


def _first_slot_suggestion(herd, birth_date, litter_number, breeding=None, released=NO_RELEASE):
    """The suggestion for the first rabbit of a litter that has no number yet (`breeding`: one that exists)."""
    blocked = "litter_size6w_required"  # a new litter: lifted by the litter_size6w the form sends with it
    certified = 0
    if breeding is not None:  # the quota of validate_first_certificate, which skips a litter with no number
        certified = (
            Individual.select()
            .where(
                (Individual.breeding == breeding.id)
                & released.others
                & not_voided()
                & (Individual.certificate.is_null(False) | Individual.digital_certificate.is_null(False))
            )
            .count()
        )
        blocked = (
            "litter_size6w_required"
            if breeding.litter_size6w is None
            else "certificate_quota_exceeded"
            if certified >= breeding.litter_size6w
            else None
        )
    free = free_positions(
        herd, birth_date, litter_number, released
    )  # a gap's number a voided or moved rabbit holds (#490)
    position = next(iter(free), None)
    return {
        "suggested": f"{herd.herd}-{birth_date:%y}{litter_number}{position}" if position is not None else None,
        "suggested_position": position,
        "used_positions": [],
        "available_positions": free,
        "current_count": 0,
        "max_count": HARD_CEILING,
        "limited_by": "ceiling",
        "can_register": position is not None,
        "certified_count": certified,
        "certified_max_count": breeding.litter_size6w if breeding is not None else None,
        "past_6w": True,
        "can_issue_certificate": blocked is None,
        "certificate_blocked_reason": blocked,
        "breeding_id": breeding.id if breeding is not None else None,
        "litter_number": litter_number,
        "litter_number_pending": True,  # the number it would get: the first certificate gives it (#490)
    }
