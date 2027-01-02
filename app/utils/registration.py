"""
Registering a rabbit: the certificate pieces every way in shares (moved from the blueprints, ADR-0007).
"""

import logging
import uuid
from datetime import date, timedelta
from typing import NamedTuple

from peewee import DataError, DoesNotExist, IntegrityError, fn

import utils.data_access as da
from utils import roster_deaths, wrong_certificate
from utils.certificate_lifecycle import CertState
from utils.database import (
    DATABASE,
    GENEBANK_MIXED_CODE,
    Breeding,
    Bunny,
    Color,
    Herd,
    Individual,
    IndividualCommand,
    PendingLitter,
    lock_individuals,
    not_voided,
)
from utils.genebank_rule import genebank_refusal
from utils.herd_tracking import SOLD_BEFORE_CERTIFICATE, sold_before_certificate
from utils.individual_commands import (
    NOT_A_CERTIFICATE,
    IndividualRefused,
    confirm_pending_litter_size,
    estimated_mating,
    gets_birth_in,
    kits_alive_at_6_weeks,
    litter_birth_herd,
    lock_mother_litters,
    looks_like_date,
    mating_elsewhere,
    mating_unchanged,
    mother_outside_herd_at_birth,
    open_mating,
    register_litter,
    unknown_birth_herd,
)
from utils.individual_number_v2 import (
    CHOICES,
    DEAD_FATES,
    LITTER_BORN_BEFORE_NUMBERED,
    LITTER_SIZE6W_ABOVE_BORN,
    NO_LITTER_NUMBER,
    NO_RELEASE,
    paper_number_problem,
    RosterActionError,
    RosterAliveExceeds6w,
    _create_individual_record,
    birth_litter_number,
    check_litter_order,
    chosen_number_fits,
    default_position,
    digital_holder,
    has_certificate,
    lock_herd_year,
    lock_litter,
    number_check,
    number_to_register,
    number_unnumbered_litter,
    parse_number,
    refuse_certificate_number,
    record_number_choice,
    row_positions,
    validate_first_certificate,
)
from utils.registration_post import litter_values, posts_of, tombstone, write_post

logger = logging.getLogger(__name__)

# Minimum age (days) before a rabbit may be registered. Override in tests / config as needed.
MIN_PROMOTE_AGE_DAYS = 42

# ---------------------------------------------------------------------------
# Certificate issuance (number assigned ONLY after sign+upload succeed)
# ---------------------------------------------------------------------------


def _certificate_error_detail(exc) -> dict:
    """Build a transient RFC 9457 problem-detail *dict* for a failed cert issue.

    Returned inside the promote response (``certificate_error``) — NOT a DB
    field; the Individual stays promoted and the breeder can retry.
    """
    status = getattr(exc, "code", None) or getattr(exc, "status", None) or 503
    detail = getattr(exc, "description", None) or str(exc) or "Intyget kunde inte skapas"
    return {
        "type": "about:blank",
        "title": "certificate_issuance_failed",
        "status": status,
        "detail": detail,
    }


def _issue_digital_certificate(individual, user_id) -> int:
    """Generate, sign and store a v2 certificate for a freshly promoted Individual.

    Uses the cert v2 pipeline (blueprints/certificates.py issue flow): a signed
    WeasyPrint PDF, a DigitalCertificateV2 row whose token makes the intyg
    verifiable on /stamboken/verifiera, disk + S3 storage.

    Ordering: the number assignment and the certificate row live in one
    transaction — a signing/S3 failure rolls both back, so no number is left
    dangling. On failure this raises; the caller converts the exception into
    a transient ``certificate_error``.

    Returns the assigned digital certificate number on success.
    """
    # Lazy import: the cert pipeline pulls in heavy PDF/signing deps.
    from werkzeug.exceptions import BadRequest, Conflict

    import utils.data_access as da
    from utils.cert_service_v2 import ATTESTER_NAME_MISSING, attester_name, generate_and_store, invalidate_caches
    from utils.individual_commands import assign_certificate_number

    user = da.fetch_user_info(user_id)
    if user is None:
        raise ValueError("individual_lookup_failed")
    if not attester_name(user):
        raise BadRequest(ATTESTER_NAME_MISSING)

    # The global MAX+1 number can collide with a concurrent issuance in
    # another litter (only our own Breeding row is locked) — the collision
    # surfaces as IntegrityError on the unique digital_certificate column
    # before any PDF work; retry with a recomputed number.
    last_exc = None
    for _ in range(3):
        try:
            with DATABASE.atomic():
                # This runs after the promote commit: lock the litter, then the rabbit (as unpromote does), and
                # decide on the re-read row. An unpromote may have voided it (its slot then frees), another
                # route certified it, or the promoter lost the right (the v2 issue route's rule).
                da.lock_individual_for_edit(individual.id)
                locked = Individual.get_by_id(individual.id)
                if locked.voided:
                    raise ValueError("individual_lookup_failed")
                if locked.certificate or locked.digital_certificate:
                    raise ValueError("certificate_exists")
                if not user.can_issue_certificate(locked):
                    raise ValueError("forbidden")
                # The quota under the litter lock too, or two concurrent digital promotions could both take
                # the last slot.
                litter = Breeding.get_by_id(locked.breeding_id)
                validate_first_certificate(litter)
                # Decided here, after the registration commit: a sale may have been recorded meanwhile, and the
                # certificate never prints a preliminary count.
                if sold_before_certificate(locked):
                    raise Conflict(SOLD_BEFORE_CERTIFICATE)
                if litter.litter_size6w_preliminary:
                    raise BadRequest(LITTER_COUNT_PRELIMINARY_DETAIL)
                ind_dict = da.get_individual(locked.number, user_id)
                if ind_dict is None:
                    raise ValueError("individual_lookup_failed")
                assign_certificate_number(locked)
                generate_and_store(locked, user, ind_dict, user_id)
            invalidate_caches(locked)
            individual.digital_certificate = locked.digital_certificate
            return individual.digital_certificate
        except IntegrityError as exc:
            individual.digital_certificate = None
            last_exc = exc
        except Exception:
            # The DB assignment rolled back — clear the stale in-memory value
            # so the promote response doesn't advertise an unpersisted number.
            individual.digital_certificate = None
            raise
    raise last_exc


LITTER_COUNT_PRELIMINARY_DETAIL = (
    "Antalet levande efter 6 veckor är inte bekräftat. Fyll i det på kullen, så kan intyget skapas."
)

DIGITAL_FORBIDDEN = (
    "Bara den som har tillgång till besättningen kan utfärda digitalt intyg, eftersom den som utfärdar intygar "
    "med sitt namn. Välj pappersintyg, eller låt någon i besättningen registrera kaninen."
)


def digital_certificate_refusal(user, herd):
    """(status, title, detail) when `user` may not issue the digital certificate a registration in `herd` asks
    for, else None. Checked before anything is written: the rabbit never gets its number without the certificate
    (decision 2026-10-30), and only the herd attests, in its own name (#141)."""
    from utils.cert_service_v2 import ATTESTER_NAME_MISSING, attester_name

    if not user.owns_herd_of(herd):
        return 403, "digital_certificate_forbidden", DIGITAL_FORBIDDEN
    if not attester_name(user):
        return 400, "attester_name_missing", ATTESTER_NAME_MISSING
    return None


def _digital_registration_refusal(user, herd, correcting):
    # A manager may replace an existing PDF with the original attester. The target herd decides the role.
    if (
        correcting is not None
        and correcting.cert_state() == CertState.DIGITAL
        and (user.is_admin or herd.genebank_id in (user.is_manager or []))
        and not user.owns_herd_of(herd)
    ):
        return None
    return digital_certificate_refusal(user, herd)


def certificate_choice_problem(certificate_type, paper_certificate, paper_number=None, resolution=None):
    """Raise a 400 RosterActionError unless the registration has a certificate, paper (with its number) or digital.

    Decision 2026-10-30: a rabbit only gets an individual number together with a certificate;
    registering without one ("none", allowed by the legacy app) is no longer offered. A paper certificate
    also brings the individual number the paper says (paper_number), and optionally the breeder's choice
    after a number conflict (resolution: {expected_number, choice}).
    """
    if certificate_type not in ("paper", "digital"):
        raise RosterActionError(400, "Bad Request", "Intyg krävs: välj pappersintyg eller digitalt intyg.")
    if certificate_type == "paper" and not paper_certificate:
        raise RosterActionError(400, "Bad Request", "Intygsnummer krävs för pappersintyg.", field="paper_certificate")
    if certificate_type == "paper" and parse_number(paper_number) is None:
        detail = paper_number_problem(paper_number, paper_certificate)
        raise RosterActionError(400, "Bad Request", detail, field="paper_number")
    if resolution is not None and not (isinstance(resolution, dict) and resolution.get("choice") in CHOICES):
        raise RosterActionError(400, "Bad Request", "resolution must be {expected_number, choice}")


def _apply_certificate(individual, certificate_type, user_id):
    """Apply the chosen certificate to a freshly-created Individual.

    Called AFTER the promote transaction has committed, so the created
    Individual is kept regardless of cert outcome. Never raises: a
    digital-issuance failure is swallowed and surfaced as a transient
    ``certificate_error``. Returns ``(certificate_filename, error_dict)``.
    """
    if certificate_type == "paper":
        # _create_individual_record already stored the supplied paper number.
        return individual.certificate, None
    if certificate_type == "digital":
        try:
            number = _issue_digital_certificate(individual, user_id)
            return str(number), None
        except Exception as exc:  # noqa: BLE001 — any failure is a retryable cert error
            logger.warning("Digital certificate issuance failed for %s: %s", individual.number, exc)
            return None, _certificate_error_detail(exc)
    return None, None


# ---------------------------------------------------------------------------
# register_rabbit: the one way a registered rabbit is created
# ---------------------------------------------------------------------------

KEY_REUSED = (
    "Registreringen hör till en annan kanin eller kull. Öppna kullen och kontrollera den innan du registrerar igen."
)
LITTER_REGISTERED_MEANWHILE = (
    "Kullen registrerades samtidigt. Öppna kullen och kontrollera den innan du registrerar igen."
)
MATING_CHANGED = "Parningen har ändrats sedan formuläret öppnades. Kontrollera uppgifterna och registrera igen."
LITTER_NUMBERS_CHANGED = "Årets kullnummer har ändrats sedan du valde. Kontrollera svaret och klicka Registrera igen."
CERTIFICATE_UNUSABLE = "Intygsnumret kan inte användas. Kontakta genbanksansvarig."
DIGITAL_AS_PAPER = "Numret är ett digitalt intygs nummer. Ett digitalt intyg registreras inte som pappersintyg."
NO_LITTER_NUMBER_REPORT = (
    "Kullen har inget kullnummer än och redan registrerade kaniner. Välj Annan kull, eller kontakta genbanksansvarig."
)
LITTER_ORDER_CONFLICT = (
    "Kullnumren i besättningen stämmer inte med kullarnas ordning. Rätta dem under Kullar och parningar innan du "
    "registrerar årets kullar."
)
_NUMBER_REFUSALS = {  # generate_individual_number's error keys, in words
    "litter_size": "Kullen har redan lika många kaniner som antal födda.",
    "max_reached": "Kullen har redan nio kaniner, det högsta en kull kan ha.",
    "position_out_of_range": "Platsen i kullen måste vara 1 till 9.",
    "position_taken": "Platsen i kullen är redan tagen.",
}


class Registered(NamedTuple):
    individual: Individual
    litter: Breeding
    litter_created: bool
    number_check: dict | None
    replayed: bool = False  # a retry with a known registration_key: the rabbit it made, nothing written
    marked_dead: dict | None = None  # the kits of the kullista marked dead with it (roster_deaths.settle, #931)


class _Scope:
    """
    The yearly report's scope (4b), `genebank` or None: a parent, litter or paper number of another genebank reads
    exactly as a missing one, before anything about it is said, so a link learns nothing outside its own genebank.
    """

    def __init__(self, genebank):
        self.genebank = genebank

    def holds(self, herd):
        return self.genebank is None or (herd is not None and herd.genebank_id == self.genebank)

    def paper_outside(self, paper_number):
        paper = parse_number(paper_number)
        if self.genebank is None or paper is None or self.holds(Herd.get_or_none(Herd.herd == paper[0])):
            return
        detail = "Besättningen i individnumret finns inte i genbanken. Kontrollera numret på intyget."
        raise RosterActionError(400, "Bad Request", detail, field="paper_number")

    def certificate_to_check(self, paper_certificate):
        """No lookup by certificate number on the report's path (it reaches every genebank); the index decides."""
        return paper_certificate if self.genebank is None else None

    def unnumbered(self, exc):
        """The report offers another litter at the birth date field."""
        if self.genebank is not None and exc.detail == NO_LITTER_NUMBER:
            return RosterActionError(400, "Bad Request", NO_LITTER_NUMBER_REPORT, field="birth_date")
        return exc

    def litter_order(self):
        if self.genebank is None:
            return LITTER_ORDER_CONFLICT
        return f"{LITTER_ORDER_CONFLICT} Kontakta genbanksansvarig."

    def contact(self, detail):
        """A refusal the report's user cannot act on in Stamboken: genbanksansvarig does."""
        return detail if self.genebank is None else f"{detail} Kontakta genbanksansvarig."

    def revived(self, exc):
        """A dead kullista row the certificate's number would take, past the litter's alive at 6 weeks: the report's
        user cannot mark kits in the kullista (#454)."""
        if self.genebank is None:
            return exc
        return RosterActionError(exc.status, exc.title, REVIVED_DEAD_ROW_REPORT, **exc.extra)

    def unusable(self, certificate_type):
        """A taken certificate number: on the report's path the same answer whichever genebank holds it."""
        field = {"field": "paper_certificate"} if certificate_type == "paper" else {}
        if self.genebank is not None:
            return RosterActionError(409, "Conflict", CERTIFICATE_UNUSABLE, **field)
        detail = "Registreringen krockade med en annan. Ett intygsnummer kan redan vara använt."
        return RosterActionError(409, "Conflict", detail, **field)


def litter_in(breeding, genebank):
    return breeding if breeding is not None and _Scope(genebank).holds(breeding.breeding_herd_id) else None


def paper_outside(paper_number, genebank):
    """Raises the report's refusal of a paper number whose herd is outside `genebank`."""
    _Scope(genebank).paper_outside(paper_number)


def _live_individual(number, scope):
    """The registered (not voided) individual with this number, or None; in `scope`, only one of its genebank."""
    if not isinstance(number, str):
        return None
    found = Individual.get_or_none((Individual.number == number) & not_voided())
    return found if found is not None and scope.holds(found.origin_herd) else None


class MotherUnavailable(RosterActionError):
    """The report can offer a pending litter when this registration cannot use its mother."""


def litter_key(values, genebank=None):
    """(mother, father, birth_date) naming the litter of a registration without breeding_id; raises 400."""
    scope = _Scope(genebank)
    mother, father = _live_individual(values.get("mother"), scope), _live_individual(values.get("father"), scope)
    if mother is None or father is None:
        raise MotherUnavailable(400, "Bad Request", "Välj mor och far bland registrerade kaniner.", field="mother")
    try:
        birth_date = date.fromisoformat(values.get("birth_date"))
    except (TypeError, ValueError):
        raise RosterActionError(
            400, "Bad Request", "Födelsedatum måste anges som ÅÅÅÅ-MM-DD.", field="birth_date"
        ) from None
    return mother, father, birth_date


def _no_rights_to_mother():
    """The one answer for a litter the caller may not register in, whether it exists or not (no existence leak)."""
    return RosterActionError(403, "Forbidden", "Du får inte registrera kaniner i den här kullen.", field="mother")


def require_paper_herd(paper_number, herd, birth_date, may=None):
    if paper_number is None or birth_date is None:
        return
    prefix = parse_number(paper_number)[0]
    if prefix == herd.herd:
        return
    # Tell the owner of the herd on the paper how to correct it, also when the mother was elsewhere.
    if may is not None and not may(herd):
        claimed = Herd.get_or_none(Herd.genebank == herd.genebank_id, Herd.herd == prefix)
        if claimed is None or not may(claimed):
            raise _no_rights_to_mother()
    raise MotherUnavailable(
        422, "Unprocessable Entity", mother_outside_herd_at_birth(prefix, birth_date), field="paper_number"
    )


def registration_birth_herd(mother, birth_date):
    herd = litter_birth_herd(mother, birth_date)
    if herd is None:
        raise RosterActionError(422, "Unprocessable Entity", unknown_birth_herd(birth_date), field="mother")
    return herd


def require_birth_herd(mother, herd, birth_date):
    if registration_birth_herd(mother, birth_date) != herd:
        raise MotherUnavailable(
            422, "Unprocessable Entity", mother_outside_herd_at_birth(herd.herd, birth_date), field="mother"
        )


def check_registered_litter_herd(breeding):
    """Historical litters can have an unknown mother."""
    if breeding.birth_date is not None and breeding.mother_id is not None:
        require_birth_herd(breeding.mother, breeding.breeding_herd_id, breeding.birth_date)


def new_litter_refusal(herd, mother, father, may):
    """Raises the refusal of a new litter in `herd` (the mother's) to `mother` and `father`, whatever its age."""
    if herd is None or not may(herd):
        raise _no_rights_to_mother()
    # Any registered buck of the genebank may be the father, alive or not (as for "Ny parning").
    if father.origin_herd.genebank_id != herd.genebank_id:
        raise RosterActionError(
            400, "Bad Request", "Fadern måste vara registrerad i samma genbank som modern.", field="father"
        )
    _require_same_genebank(herd, mother, father)


def _require_same_genebank(herd, mother, father):
    """The genebank rule (#484), for every role; the database holds it too."""
    if text := genebank_refusal(herd, mother, father):
        field = "mother" if text.startswith("Modern") else "father"
        raise RosterActionError(409, "Conflict", text, field=field, code=GENEBANK_MIXED_CODE)


def require_age(birth_date, **extra):
    if birth_date is None or (date.today() - birth_date).days < MIN_PROMOTE_AGE_DAYS:
        detail = f"Kaninen måste vara minst {MIN_PROMOTE_AGE_DAYS} dagar gammal för att registreras."
        raise RosterActionError(422, "too_young", detail, field="birth_date", **extra)


def _as_int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def registration_args(form):
    """Parse the registration fields shared by the dialog, queue, report and correction."""
    args = {}
    if form.get("breeding_id") is None:
        names = ("mother", "father", "birth_date", "breed_date", "open_mating_id")
        args["litter"] = {name: form.get(name) for name in names}
    else:
        try:
            args["breeding_id"] = int(form["breeding_id"])
        except (TypeError, ValueError):
            raise RosterActionError(400, "Bad Request", "breeding_id måste vara ett heltal.") from None
    if form.get("litter_number") is not None:  # chosen for a litter without a number (#513)
        if type(form["litter_number"]) is not int:
            detail = "litter_number måste vara ett heltal."
            raise RosterActionError(400, "Bad Request", detail, field="litter_number")
        args["litter_number"] = form["litter_number"]
    for name in ("position", "litter_size6w", "expected_row"):
        if form.get(name) is not None:
            try:
                args[name] = int(form[name])
            except (TypeError, ValueError):
                raise RosterActionError(400, "Bad Request", f"{name} måste vara ett heltal.", field=name) from None
    if form.get("expected_number") is not None:
        if not isinstance(form["expected_number"], str):
            raise RosterActionError(400, "Bad Request", "expected_number måste vara text.", field="expected_number")
        args["expected_number"] = form["expected_number"]
    if form.get("expected_row_details") is not None:
        if not isinstance(form["expected_row_details"], dict):
            detail = "expected_row_details måste vara ett objekt."
            raise RosterActionError(400, "Bad Request", detail, field="expected_row_details")
        args["expected_row_details"] = form["expected_row_details"]
    if "rex" in form and not isinstance(form["rex"], bool):
        raise RosterActionError(400, "Bad Request", "rex must be true or false", field="rex")
    keys = ("sex", "color", "name", "color_note", "eye_color", "claw_color", "belly_color", "hair_notes", "rex")
    keys += ("certificate_type", "paper_certificate", "paper_number", "resolution")
    args.update({key: form[key] for key in keys if key in form})
    args["litter_size"] = _as_int(form.get("litter_size"))
    args["mark_dead"] = form.get("mark_dead")  # roster_deaths.settle checks its form
    return args


def unlisted_individuals(breeding):
    """The litter's rabbits without a roster row: migrated from legacy, or added with "Lägg till kanin"."""
    # This litter's rows only: a MoveToLitter before 2026-12 left the rabbit's row in the old litter
    has_row = Bunny.select().where((Bunny.individual == Individual.id) & (Bunny.breeding == breeding))
    return (
        Individual.select()
        .where((Individual.breeding == breeding) & not_voided() & ~fn.EXISTS(has_row))
        .order_by(Individual.number)
    )


def invalidate_herd_cache(individual) -> None:
    """Best-effort Next.js cache invalidation for the individual's origin herd."""
    try:
        from utils.cache_invalidation import get_genebank_id_for_herd, trigger_invalidation

        for gid in get_genebank_id_for_herd(individual.origin_herd.herd):
            trigger_invalidation(gid)
    except Exception:  # noqa: BLE001 — cache invalidation must never fail the request
        logger.warning("Cache invalidation failed for individual %s", individual.number)


def finish_registration(individual, certificate_type, user_id, replayed=False):
    """After the caller's own commit: the digital certificate (a failure keeps the rabbit and comes back as
    certificate_error) and the cache. Returns (certificate, certificate_error). A replayed registration (a retry
    that found its rabbit) with a certificate already returns it; without one, a digital certificate is issued."""
    if replayed and (have := individual.certificate or individual.digital_certificate):
        return str(have), None
    certificate, error = _apply_certificate(individual, certificate_type, user_id)
    if error and replayed:  # a retry that raced the first call's signing (certificate_exists): that certificate
        if have := Individual.get_by_id(individual.id).digital_certificate:
            return str(have), None
    invalidate_herd_cache(individual)
    return certificate, error


def _resolve_litter(litter, may, scope, litter_size, litter_size6w, paper_number, actor, grant):
    """
    Resolve a registration by its parents and birth date. Reuse an existing litter, finish a pending one,
    or plan a new litter. Return (existing_breeding, new_litter_fields, litter_created).
    """
    mother, father, birth_date = litter_key(litter, scope.genebank)
    # The mating the dialog named must be the one written on: deleted, or since a litter of other dates, is a 409
    named = litter.get("open_mating_id")
    herd = registration_birth_herd(mother, birth_date)
    # The report also locks the pending row before registering the litter. Re-read Breeding after that lock:
    # if the other writer finished first, this certificate uses the litter they created.
    pending = (
        PendingLitter.select()
        .where(PendingLitter.herd == herd, PendingLitter.mother == mother, PendingLitter.birth_date == birth_date)
        .for_update()
        .first()
        if may(herd)
        else None
    )
    from utils.inbox import finish_pending_litter  # pylint: disable=import-outside-toplevel

    existing = Breeding.get_or_none(mother=mother, father=father, birth_date=birth_date)
    litter_created = False
    if existing is None and pending is not None:
        require_paper_herd(paper_number, herd, birth_date, may)
        if father.id != pending.father_id:
            raise RosterActionError(
                409, "Conflict", "Fadern på intyget stämmer inte med fadern i den väntande kullen.", field="father"
            )
        # Registration will number this litter. Serialize with the other registrations before taking parent locks.
        lock_mother_litters(mother.id)
        mating = open_mating(herd, mother, father, birth_date)
        lock_herd_year(herd, birth_date.year, also=(mother.breeding_id, mating.id if mating else None))
        try:
            existing = register_litter(
                actor,
                mother.id,
                father.id,
                birth_date,
                pending.litter_size,
                pending.litter_size6w,
                herd.herd,
                year=birth_date.year,
                grant=grant,
            )
        except IndividualRefused as exc:
            raise RosterActionError(409, "Conflict", str(exc)) from exc
        finish_pending_litter(pending, existing)
        pending = None
        litter_created = mating is None
    if existing is not None:
        if not may(existing.breeding_herd_id):  # before anything is told about the litter
            require_paper_herd(paper_number, herd, birth_date, may)
            raise _no_rights_to_mother()
        if named is not None and named != existing.id:
            raise RosterActionError(409, "mating_changed", MATING_CHANGED)
        if pending is not None and pending.father_id == father.id:
            # Confirmation locks the mother and her own litter. Take the registration's number space first.
            lock_herd_year(herd, birth_date.year, also=mother.breeding_id)
            try:
                confirm_pending_litter_size(actor, pending, existing, grant)
            except IndividualRefused as exc:
                raise RosterActionError(409, "Conflict", str(exc)) from exc
            finish_pending_litter(pending, existing)
        return existing, None, litter_created

    require_paper_herd(paper_number, herd, birth_date, may)
    new_litter_refusal(herd, mother, father, may)
    require_age(birth_date)
    if litter_size is None or litter_size < 1:
        raise RosterActionError(400, "Bad Request", "Ange antal födda (minst 1).", field="litter_size")
    # The report's member may leave the count empty: it is the count born, preliminary, as in "Lägg till kull"
    # (RegisterLitter); elsewhere it is asked for.
    if (litter_size6w is None and scope.genebank is None) or (litter_size6w is not None and litter_size6w < 1):
        raise RosterActionError(400, "Bad Request", "Ange antal levande vid 6 veckor (minst 1).", field="litter_size6w")
    if litter_size6w is not None and litter_size6w > litter_size:
        raise RosterActionError(400, "Bad Request", LITTER_SIZE6W_ABOVE_BORN, field="litter_size6w")
    try:
        given = date.fromisoformat(litter["breed_date"]) if litter.get("breed_date") else None
    except (TypeError, ValueError):
        raise RosterActionError(
            400, "Bad Request", "Parningsdatum måste anges som ÅÅÅÅ-MM-DD.", field="breed_date"
        ) from None
    # A given mating date (a certificate's) takes only a mating of that date; another one in the gestation is refused
    # by the date rules below, as any second mating.
    mating = open_mating(herd, mother, father, birth_date, breed_date=given)
    if named is not None and named != (mating.id if mating is not None else None):
        raise RosterActionError(409, "mating_changed", MATING_CHANGED)
    if mating is None and (elsewhere := mating_elsewhere(herd, mother, father, birth_date)):
        raise RosterActionError(409, "mating_in_other_herd", elsewhere)
    # Rabbit gestation is 26–38 days: without a mating date, the mating is put 31 days before the birth, or on the
    # day of the mother's litter in between (the same default as "+ Ny kull").
    breed_date = mating.breed_date if mating is not None else given or estimated_mating(mother, birth_date)
    # The same rules as a mating plus a birth: dates, parent ages and sexes, gestation, overlapping litters.
    errors, _warnings = da.validate_breeding_dates(
        breed_date=breed_date,
        birth_date=birth_date,
        mother=mother,
        father=father,
        litter_size=litter_size,
        breeding_herd_id=herd.id,
        exclude_breeding_id=mating.id if mating is not None else None,
        new_litter=True,
    )
    if errors:
        raise RosterActionError(400, "Bad Request", " ".join(errors))
    return (
        None,
        {
            "herd": herd,
            "mother": mother,
            "father": father,
            "birth_date": birth_date,
            "breed_date": None if mating is None and given is None else breed_date,  # None: estimated under the lock
            "litter_size": litter_size,
            "litter_size6w": litter_size6w,
            "mating": mating,
        },
        False,
    )


def _create_litter(herd, mother, father, birth_date, breed_date, litter_size, litter_size6w, mating=None, wanted=None):
    """
    Create the litter validated by _resolve_litter, a count alive at 6 weeks of None as the count born, preliminary;
    or, with `mating`, write it as that mating's birth. Call inside the registration's transaction, which holds the
    mother's litters (lock_mother_litters). `wanted`: the litter number the litter takes, or is
    refused: the one the paper registration settled on (number_check under the same herd/year lock: the paper's when
    it fits, #490), or the one the user chose for a digital certificate (first_litter_choice, #513).
    """
    litter_number = birth_litter_number(herd, birth_date, lock=True, mating=mating, wanted=wanted)
    if wanted is not None and litter_number != wanted:
        raise RosterActionError(409, "litter_numbers_changed", LITTER_NUMBERS_CHANGED)
    # Breeding rows before Individual rows (the global lock order); the parents re-read under their lock,
    # as "Ny parning" does (a sale or an unpromote may have changed them since the check).
    lock_individuals([mother.id, father.id])
    mother_now, father_now = Individual.get_by_id(mother.id), Individual.get_by_id(father.id)
    if mother_now.voided or father_now.voided:
        raise RosterActionError(409, "Conflict", "Mor eller far ändrades samtidigt. Försök igen.")
    require_birth_herd(mother_now, herd, birth_date)
    _require_same_genebank(herd, mother_now, father_now)
    # the seller's mating (#355), as stored: a sale corrected since open_mating read it gives the mating to nobody
    if mating is not None and not gets_birth_in(herd, Breeding.get_by_id(mating.id), birth_date):
        raise RosterActionError(409, "mating_changed", MATING_CHANGED)
    # _resolve_litter looked before any lock: a litter of the mother's (26-day rule) or a parent may have changed,
    # and a litter of hers registered meanwhile moves an estimated mating
    breed_date = breed_date or estimated_mating(mother.id, birth_date)
    errors, _warnings = da.validate_breeding_dates(
        breed_date=breed_date,
        birth_date=birth_date,
        mother=mother_now,
        father=father_now,
        litter_size=litter_size,
        breeding_herd_id=herd.id,
        exclude_breeding_id=mating.id if mating is not None else None,
        new_litter=True,
    )
    if errors:
        raise RosterActionError(400, "Bad Request", " ".join(errors))
    if litter_number is None:
        raise RosterActionError(409, "litter_order_conflict", LITTER_BORN_BEFORE_NUMBERED, field="birth_date")
    birth = {
        "birth_date": birth_date,
        "litter_size": litter_size,
        "litter_size6w": litter_size if litter_size6w is None else litter_size6w,
        "litter_size6w_preliminary": litter_size6w is None,
        "litter_number": litter_number,
    }
    if mating is None:
        return Breeding.create(breeding_herd_id=herd, mother=mother, father=father, breed_date=breed_date, **birth)
    # the birth columns, and the herd and notes of one taken over (#355), on the row locked with the year: the parents
    # are not written
    for field, value in birth.items():
        setattr(mating, field, value)
    mating.save(only=[getattr(Breeding, field) for field in (*birth, "breeding_herd_id", "breed_notes")])
    da.leave_sellers_photos(mating)
    return mating


NOT_OPEN = "Ungen är redan registrerad eller har fått ett öde i kullistan. Öppna kullistan igen."
REVIVED_DEAD_ROW_REPORT = (
    "Intygets nummer hör till en unge som är markerad som död i kullistan, och kullen har inte fler levande vid "
    "6 veckor. Kontakta genbanksansvarig."
)
NO_ROW_FOR_NUMBER = (
    "Kullen har redan {kits} ungar i kullistan och bland kaninerna, lika många som antal födda, och {number} hör "
    "inte till någon av dem. Välj ungen i kullistan, eller rätta antal födda."
)
ROW_CHANGED = "Kullistan har ändrats sedan du öppnade registreringen. Kontrollera numret och försök igen."
NUMBER_CHANGED = (
    "Ungens nummer har ändrats sedan du öppnade registreringen. Det är nu {number}. Kontrollera och försök igen."
)


def _first_certificate(breeding, reviving=0, roster=True):
    """
    validate_first_certificate's refusals as RosterActionError; `reviving`: a dead row the registration takes.
    `roster` False: the kits alive in the kullista are settled later, once the row is known (#931).
    """
    try:
        validate_first_certificate(breeding, reviving=reviving)
    except RosterAliveExceeds6w as exc:
        if not roster:
            return
        raise RosterActionError(422, str(exc), exc.detail, must_mark_dead=exc.must_mark_dead) from exc
    except ValueError as exc:
        missing = str(exc) == "litter_size6w_required"
        raise RosterActionError(
            422,
            str(exc),
            "Fyll i antal levande vid 6 veckor innan intyg kan utfärdas"
            if missing
            else "Kullen har inga fler intyg kvar",
            **({"field": "litter_size6w"} if missing else {}),
        ) from exc


def _named_row(breeding, bunny_id, *, released_row=None):
    """The open kullista row the caller named, or None when it named none. Any open row may be registered (#454)."""
    if bunny_id is None:
        return None
    row = Bunny.get_or_none((Bunny.id == bunny_id) & (Bunny.breeding == breeding))
    if row is None or row.individual_id is not None or (row.fate != "undecided" and row.id != released_row):
        raise RosterActionError(409, "not_open", NOT_OPEN)
    return row


def _row_holding(breeding, position, released=NO_RELEASE):
    """The kullista row without a rabbit that holds `position`, open or with a fate: a registration that names no
    row takes it, as the certificate's number trumps the kullista (#454). None when no row holds it."""
    held = {p: row for row, p in row_positions(breeding, released=released).items() if p is not None}
    return Bunny.get_by_id(held[position]) if position in held else None


def _refuse_released_retry(key, may, scope, *, litter_id=None, litter=None):
    """The original litter may be gone or an open mating again. Its key still belongs to the released registration."""
    if key is None:
        return
    first = (
        IndividualCommand.select(IndividualCommand, Individual)
        .join(Individual)
        .where(Individual.registration_key == key, IndividualCommand.command == "RegisterRabbit")
        .first()
    )
    if first is None:
        return
    original = first.after["litter"]
    rabbit = first.individual
    if rabbit.breeding_id == original["id"]:
        return
    if litter_id is not None:
        if litter_id != original["id"]:
            return
    elif not litter or litter.get("birth_date") != original["after"]["birth_date"]:
        return
    herd = Herd.get_or_none(Herd.id == first.after["origin_herd"])
    if herd is not None and scope.holds(herd) and may(herd):
        detail = "Registreringen är ångrad." if rabbit.voided and rabbit.number == tombstone(rabbit.id) else KEY_REUSED
        raise RosterActionError(409, "registration_key_reused", detail)


def _a_retry(key):
    """A known registration_key: _known_key answers it with its rabbit, or refuses other particulars (#607)."""
    try:
        return Individual.select().where(Individual.registration_key == str(uuid.UUID(key))).exists()
    except (AttributeError, TypeError, ValueError):
        return False


def _known_key(key, herd, in_litter, call, actor, may, bunny_id=None):
    """
    The rabbit a retry's `key` already registered (#426), or None for an unknown key. A key of another herd or
    litter, or of a voided rabbit, is a 409; so is the same key with other particulars (`call`), or for another
    roster row than the rabbit's. The 409 names the number, and a replay returns the rabbit, only to a caller who
    may read it (the individual read route's rule: the genebank of its holder).
    """
    found = Individual.get_or_none(Individual.registration_key == key)
    if found is None:
        return None
    if found.voided and found.number == tombstone(found.id):  # undone (#429)
        posts = posts_of(found.id)
        same_herd = posts and posts[0].after["origin_herd"] == herd.id
        visible = same_herd and may(herd) and herd.genebank_id in getattr(actor, "accessible_genebanks", ())
        detail = "Registreringen är ångrad." if visible else KEY_REUSED
        raise RosterActionError(409, "registration_key_reused", detail)
    if found.voided or found.origin_herd_id != herd.id or not in_litter(found.breeding):
        raise RosterActionError(409, "registration_key_reused", KEY_REUSED)
    certificate_type, paper_certificate, paper_number, sex, color, traits, position, expected_number = call
    held = "paper" if found.certificate else "digital" if found.digital_certificate else None
    same = held in (None, "digital") if certificate_type == "digital" else held == "paper"
    posts = posts_of(found.id)
    if posts and posts[-1].command == "CorrectRegistration":
        # A retry cannot name a different place in the same litter, even if it originally took the default slot.
        same = same and found.number == posts[0].after["number"] and expected_number in (None, found.number)
        if certificate_type == "digital" and bunny_id is None and position is not None:
            same = same and parse_number(found.number)[3] == position
    if same and certificate_type == "paper":
        if posts:
            recorded = posts[-1].after["paper_number"] or found.number
        else:  # Older registrations only logged the number from the paper when there was a conflict.
            choice = (
                IndividualCommand.select()
                .where(IndividualCommand.individual == found, IndividualCommand.command == "UseStambokenNumber")
                .order_by(IndividualCommand.id)
                .first()
            )
            recorded = choice.before["paper_number"] if choice is not None else found.number
        same = found.certificate.strip() == paper_certificate and parse_number(paper_number) == parse_number(recorded)
    # sex and colour from a roster row's observation (None here) were saved with the rabbit
    same = same and (sex is None or found.sex == sex)
    same = same and (color is None or (found.color is not None and found.color.name == color))
    # every other particular the call sends: an empty one is empty on the rabbit too (None and "" alike)
    # a note left out with a named row came from the row, as sex and colour do
    same = same and all(
        (getattr(found, field) or None) == (value or None)
        for field, value in traits.items()
        if not (field == "color_note" and value is None and bunny_id is not None)
    )
    other_kit = False
    if same and bunny_id is not None:  # never another kit's rabbit as the answer for this row
        row = Bunny.get_or_none(Bunny.id == bunny_id)
        other_kit = row is None or row.individual_id != found.id
        same = not other_kit
    holder = found.current_herd  # None for a rabbit that left every herd: then not readable here
    readable = holder is not None and holder.genebank_id in getattr(actor, "accessible_genebanks", ())
    if not readable:
        raise RosterActionError(409, "registration_key_reused", KEY_REUSED)
    if not same:
        detail = (
            f"Den här registreringen gjordes redan, för kanin {found.number}. "
            "Öppna kullen och kontrollera den innan du registrerar igen."
            if other_kit
            else f"Kaninen registrerades redan som {found.number}. Ändra uppgifterna på kaninens sida."
        )
        raise RosterActionError(409, "registration_key_reused", detail, number=found.number)
    return found


def may_register(user, herd):
    """The one permission rule for registering in `herd` (None: a mother whose herd is unknown)."""
    if herd is None:
        return False
    if user.is_admin:
        return True
    if user.is_manager and herd.genebank_id in (user.is_manager or []):
        return True
    return user.owns_herd_of(herd)


def register_rabbit(
    actor,
    may,
    *,
    breeding_id=None,
    litter=None,
    bunny_id=None,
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
    position=None,
    certificate_type=None,
    paper_certificate=None,
    paper_number=None,
    resolution=None,
    genebank=None,
    grant=None,
    created=None,
    registration_key=None,
    expected_number=None,
    expected_row=None,
    expected_row_details=None,
    litter_number=None,
    source=None,
    individual: Individual | None = None,
    kept_position: int | None = None,
    correction_from=None,
    reason=None,
    released=NO_RELEASE,
    paper_waits=False,
    mark_dead=None,
) -> Registered:
    """
    The one way a registered rabbit is created (every way in calls it), with `actor` as the signer and `may(herd)`
    deciding every herd it writes in. The litter is `breeding_id`, or `litter` (mother, father, birth_date and
    optionally breed_date, open_mating_id: an existing litter of them, an open mating that gets the birth, or a new
    litter). `bunny_id` names the litter's roster row the rabbit takes. `genebank`: the yearly report's scope.
    `registration_key`: a UUID per registration, reused on a retry; a known key answers with its rabbit
    (Registered.replayed) and writes nothing. `expected_number`: the number the dialog showed for the named row; a
    row whose number has moved since is a 409 number_changed (#454); without a named row, the number the dialog
    showed for a digital certificate, or on paper in its question about the row (#548). `expected_row`: without a
    named row, the kullista row the dialog showed for the number (0: none); another is a 409 row_changed.
    `expected_row_details`: that row's fate, label, observed_sex and observed_color as shown; so is a row with others
    (#548). `litter_number`: the one
    the user chose for a litter without a number (first_litter_choice), for a digital certificate only, as a paper
    says its own; a litter that cannot take it, or has another by now, is a 409 litter_numbers_changed. `source`:
    where the registration came from, for its post (registration_post; None: the app's dialog).
    A correction passes the individual released under lock, its previous post's after, and the original position
    when it must keep its number, and `released` as its preview had it (released_place). Its created(individual) may
    release the old litter and return its id for the post.
    `paper_waits`: the inbox has found the paper wrong (#870). Every check of a paper registration stands, but the
    rabbit gets no certificate until the breeder has corrected it.
    `mark_dead`: the kits too many in the kullista, as the form told them (roster_deaths.settle, #931).

    Runs in its own DATABASE.atomic(), a savepoint inside a caller's transaction: a refusal leaves nothing written.
    It never commits the outer transaction, touches the cache or issues the certificate: the caller does, after its
    own commit (finish_registration). `created(individual)` runs in the transaction. Raises RosterActionError.
    """
    scope = _Scope(genebank)
    correcting = individual is not None
    keeping_number = correcting and kept_position is not None
    if correcting:
        if not individual.voided or individual.number != tombstone(individual.id) or individual.breeding_id is not None:
            raise RosterActionError(409, "Conflict", "Kaninen måste frigöras innan registreringen kan rättas.")
        if breeding_id is None:
            raise RosterActionError(400, "Bad Request", "Välj en befintlig kull.", field="breeding_id")
        # A correction never mints or replays a registration key.
        registration_key = None
        if correction_from is None:
            posts = posts_of(individual.id)
            if not posts:
                raise RosterActionError(409, "no_registration_post", "Registreringsposten saknas.")
            correction_from = posts[-1].after
    # 1. The particulars
    if certificate_type == "paper":
        if paper_certificate is not None and (
            not isinstance(paper_certificate, str) or len(paper_certificate.strip()) > 20
        ):
            raise RosterActionError(
                400, "Bad Request", "Intygsnumret måste vara text på högst 20 tecken.", field="paper_certificate"
            )
        paper_certificate = paper_certificate.strip() if paper_certificate is not None else None
        # a correction resends the rabbit's own, released by then: correction_from has it
        kept = correcting and paper_certificate == str(correction_from.get("certificate") or "").strip()
        if looks_like_date(paper_certificate) and not kept and not _a_retry(registration_key):  # #607: a new one
            raise RosterActionError(400, "Bad Request", NOT_A_CERTIFICATE, field="paper_certificate")
    else:
        paper_certificate = None
    certificate_choice_problem(certificate_type, paper_certificate, paper_number, resolution)
    if certificate_type == "paper":
        scope.paper_outside(paper_number)
        # The report's path skips number_check's lookup: the same match here, before anything is written
        if genebank is not None and (
            Individual.select().where(has_certificate(paper_certificate)).exists()
            or wrong_certificate.holder_of(paper_certificate) is not None  # held back until corrected (#870)
        ):
            raise scope.unusable("paper")
    if name is not None and (not isinstance(name, str) or len(name) > 50):
        raise RosterActionError(400, "Bad Request", "Namnet måste vara text på högst 50 tecken.", field="name")
    if not isinstance(rex, bool):
        raise RosterActionError(400, "Bad Request", "Rex måste vara sant eller falskt.", field="rex")
    if position is not None and not 1 <= position <= 9:
        raise RosterActionError(400, "Bad Request", "Platsen i kullen måste vara 1 till 9.", field="position")
    if litter_size6w is not None and litter_size6w < 0:
        raise RosterActionError(
            400, "Bad Request", "Antal levande vid 6 veckor kan inte vara negativt.", field="litter_size6w"
        )

    if registration_key is not None:
        try:
            registration_key = str(uuid.UUID(registration_key))
        except (AttributeError, TypeError, ValueError):
            raise RosterActionError(
                400, "Bad Request", "Registreringsnyckeln måste vara ett UUID.", field="registration_key"
            ) from None
    traits = dict(
        name=name,
        color_note=color_note,
        eye_color=eye_color,
        claw_color=claw_color,
        belly_color=belly_color,
        hair_notes=hair_notes,
        rex=rex,
    )
    call = (certificate_type, paper_certificate, paper_number, sex, color, traits, position, expected_number)

    # 2. The litter (the named row's litter, when only the row is named)
    existing = plan = None
    by_key = False
    if breeding_id is None and bunny_id is not None:
        row = Bunny.get_or_none(Bunny.id == bunny_id)
        if row is None:
            raise RosterActionError(404, "Not Found", f"Kaninen {bunny_id} finns inte i kullistan.")
        breeding_id = row.breeding_id
    if breeding_id is not None:
        existing = litter_in(Breeding.get_or_none(Breeding.id == breeding_id), genebank)
        if existing is None:
            _refuse_released_retry(registration_key, may, scope, litter_id=breeding_id)
            raise RosterActionError(404, "Not Found", f"Kullen {breeding_id} finns inte.")
    litter_created, check, litter_before = False, None, None
    try:
        with DATABASE.atomic():
            if breeding_id is None:
                try:
                    existing, plan, litter_created = _resolve_litter(
                        litter or {},
                        may,
                        scope,
                        litter_size,
                        litter_size6w,
                        paper_number if certificate_type == "paper" else None,
                        actor,
                        grant,
                    )
                except RosterActionError as exc:
                    # A retry need not satisfy the rules for creating its former litter again.
                    if exc.status != 403:
                        _refuse_released_retry(registration_key, may, scope, litter=litter)
                    raise
                by_key = existing is not None
            if certificate_type == "digital":
                herd = existing.breeding_herd_id if existing is not None else plan["herd"]
                if refusal := _digital_registration_refusal(actor, herd, individual):
                    raise RosterActionError(*refusal)
            if plan is not None:
                # Serialized with RegisterLitter (the same lock); _create_litter decides the dates again under it
                lock_mother_litters(plan["mother"].id)
                mating = plan["mating"]
                # the open mating's row in the same ascending call: its mating date may count in another year
                lock_herd_year(plan["herd"], plan["birth_date"].year, also=mating.id if mating else None)
                key = {key: plan[key] for key in ("mother", "father", "birth_date")}
                # A retry whose first call was still running: it waited on the locks, and gets that call's rabbit
                if registration_key is not None:
                    known = _known_key(
                        registration_key,
                        plan["herd"],
                        lambda b: (
                            b is not None
                            and (b.mother_id, b.father_id, b.birth_date)
                            == (key["mother"].id, key["father"].id, key["birth_date"])
                        ),
                        call,
                        actor,
                        may,
                    )
                    if known is not None:
                        return Registered(known, known.breeding, False, None, True)
                # Under the locks: a litter of these parents registered meanwhile is refused, the dialog's
                # numbers being planned for a litter that did not exist
                if Breeding.get_or_none(**key) is not None:
                    raise RosterActionError(409, "litter_registered_meanwhile", LITTER_REGISTERED_MEANWHILE)
                if mating is not None:  # the locked row decides the rest: still the open mating, and its number now
                    locked = Breeding.get_or_none(Breeding.id == mating.id)
                    if not mating_unchanged(locked, mating):
                        raise RosterActionError(409, "mating_changed", MATING_CHANGED)
                    da.take_over_mating(locked, plan["herd"])  # saved with the birth
                    plan = {**plan, "mating": locked}
            if plan is not None:
                if certificate_type == "paper":
                    # The paper's number against Stamboken's before the litter exists: a conflict writes nothing
                    parts = {key: plan[key] for key in ("herd", "birth_date", "mother", "father", "mating")}
                    check = number_check(
                        actor, paper_number, paper_certificate=scope.certificate_to_check(paper_certificate), **parts
                    )
                    refuse_certificate_number(check, paper_number, paper_certificate)
                    registered = parse_number(number_to_register(check, resolution))
                    position = registered[3]
                    plan = {**plan, "wanted": registered[2]}
                elif litter_number is not None:
                    parts = plan["herd"], plan["birth_date"], litter_number, plan["mating"]
                    if not chosen_number_fits(*parts):
                        raise RosterActionError(409, "litter_numbers_changed", LITTER_NUMBERS_CHANGED)
                    plan = {**plan, "wanted": litter_number}
                if plan["mating"] is not None:
                    litter_before = litter_values(plan["mating"])
                breeding = _create_litter(**plan)
                litter_created = plan["mating"] is None
            else:
                try:
                    breeding = lock_litter(existing.id)
                except DoesNotExist as exc:  # a concurrent breeding delete
                    _refuse_released_retry(registration_key, may, scope, litter_id=existing.id)
                    raise RosterActionError(404, "Not Found", "Kullen finns inte längre.") from exc
                # Found by its parents and birth date: still the litter of them under the lock
                if by_key and (breeding.mother_id, breeding.father_id, breeding.birth_date) != (
                    existing.mother_id,
                    existing.father_id,
                    existing.birth_date,
                ):
                    _refuse_released_retry(registration_key, may, scope, litter_id=existing.id)
                    raise RosterActionError(409, "mating_changed", MATING_CHANGED)
                litter_before = litter_values(breeding)
            herd = breeding.breeding_herd_id

            # 3. May: on the locked litter (a new litter's, again once every lock is held)
            if not may(herd):
                raise RosterActionError(403, "Forbidden", "Åtkomst nekad")

            # 4. A retry: the rabbit a known key made, in this herd and litter
            if registration_key is not None:
                known = _known_key(
                    registration_key, herd, lambda b: b is not None and b.id == breeding.id, call, actor, may, bunny_id
                )
                if known is not None:
                    return Registered(known, breeding, False, None, True)

            if existing is not None:
                if breeding.mother_id is not None:
                    lock_individuals([breeding.mother_id])
                check_registered_litter_herd(breeding)
                if certificate_type == "paper":
                    require_paper_herd(paper_number, herd, breeding.birth_date)

            # 5. Digital: again on the locked litter, and not on a litter count that is still preliminary. A paper
            # number is never a digital certificate's (IR-20): told only after the right and a retry are decided
            if certificate_type == "paper" and digital_holder(paper_certificate) is not None:
                if genebank is not None:
                    raise scope.unusable("paper")
                raise RosterActionError(409, "Conflict", DIGITAL_AS_PAPER, field="paper_certificate")
            if certificate_type == "digital":
                if refusal := _digital_registration_refusal(actor, herd, individual):
                    raise RosterActionError(*refusal)
                if breeding.litter_size6w_preliminary and litter_size6w is None:
                    raise RosterActionError(
                        422,
                        "litter_size6w_preliminary",
                        "Antalet levande vid 6 veckor är bara en förhandsuppgift. Ange det bekräftade antalet.",
                        field="litter_size6w",
                    )

            # 6. The litter's counts and age
            born = breeding.litter_size
            if born is None and litter_size is not None:
                rows = Bunny.select().where(Bunny.breeding == breeding).count()
                held = rows + unlisted_individuals(breeding).count()
                if litter_size < 1 or held > litter_size:
                    raise RosterActionError(
                        422,
                        "litter_size_too_small",
                        f"Kullen har redan {held} kaniner eller ungar i kullistan, fler än {litter_size} födda.",
                        field="litter_size",
                    )
                born = litter_size
            if born is None:
                raise RosterActionError(422, "litter_size_required", "Ange antal födda (minst 1).", field="litter_size")
            confirm_6w = litter_size6w is not None and (
                breeding.litter_size6w is None or breeding.litter_size6w_preliminary
            )
            alive_6w = litter_size6w if confirm_6w else breeding.litter_size6w
            if alive_6w is not None and alive_6w > born:
                raise RosterActionError(
                    422, "litter_size6w_above_born", LITTER_SIZE6W_ABOVE_BORN, field="litter_size6w"
                )
            require_age(breeding.birth_date)  # before anything counts on the date: an open mating has none
            # A count from the call is never below the rabbits known alive at 6 weeks, this one among them
            if confirm_6w and litter_size6w < (known := kits_alive_at_6_weeks(breeding) + 1):
                raise RosterActionError(
                    422,
                    "litter_size6w_below_alive",
                    f"Kullen har redan {known - 1} levande kaniner registrerade, och den här blir nummer {known}. "
                    f"Antalet levande vid 6 veckor kan inte vara {litter_size6w}.",
                    field="litter_size6w",
                )
            if born != breeding.litter_size:
                breeding.litter_size = born
                breeding.save(only=[Breeding.litter_size])
            # The order of the litter numbers: this year's litters only, older years are as they were
            if breeding.birth_date.year == date.today().year:
                order = check_litter_order(herd, breeding.birth_date.year, allow_gaps=True)
                if not order["consistent"]:
                    raise RosterActionError(
                        409,
                        "litter_order_conflict",
                        scope.litter_order(),
                        field="birth_date",
                        conflicts=order["conflicts"],
                    )

            # 7. The roster row the caller named
            released_row = (correction_from["row"] or {}).get("id") if correcting else None
            row = _named_row(breeding, bunny_id, released_row=released_row)

            # 8. The rabbit: the values come from the call, inherited only from a row the caller named
            if bunny_id is not None:
                sex = sex if sex is not None else row.observed_sex
                color = color if color is not None else row.observed_color
                if not correcting:  # "" is a note taken away in the dialog; a correction has its own values
                    color_note = (row.color_note if color_note is None else color_note) or None
            if sex not in ("male", "female"):
                raise RosterActionError(422, "sex_required", "Välj kön: hona eller hane.", field="sex")
            if not color:
                raise RosterActionError(422, "color_required", "Välj färg.", field="color")
            if not Color.select().where((Color.name == color) & (Color.genebank == herd.genebank)).exists():
                raise RosterActionError(
                    422, "unknown_color", f"Färgen {color} finns inte i genbankens färglista.", field="color"
                )

            # 9. Alive at 6 weeks, from the call: it replaces a preliminary count, the certificate's being confirmed
            if confirm_6w:
                breeding.litter_size6w = litter_size6w
                breeding.litter_size6w_preliminary = False
                breeding.save(only=[Breeding.litter_size6w, Breeding.litter_size6w_preliminary])

            # 10. The number. A named row's is its own (#454), worked out before an unnumbered litter is numbered
            row_position = None
            if keeping_number:
                # The remaining free slots may have changed since registration, even for the same roster row.
                position = row_position = kept_position
            elif row is not None:
                row_position = row_positions(breeding, released=released).get(row.id)
                if row_position is None:
                    raise ValueError("max_reached")
            elif correcting and certificate_type == "paper" and breeding.id == correction_from["litter"]["id"]:
                # An explicit move to a free position without a roster row still has to agree with the paper.
                if position != parse_number(correction_from["number"])[3]:
                    row_position = position
            chosen = litter_number if certificate_type == "digital" else None
            if breeding.litter_number is None:  # a litter added without a certificate: this first one numbers it
                if keeping_number:
                    raise RosterActionError(409, "litter_numbers_changed", LITTER_NUMBERS_CHANGED)
                if chosen is not None and not chosen_number_fits(herd, breeding.birth_date, chosen, breeding):
                    raise RosterActionError(409, "litter_numbers_changed", LITTER_NUMBERS_CHANGED)
                try:
                    check, numbered = number_unnumbered_litter(
                        actor,
                        breeding,
                        certificate_type,
                        paper_number,
                        scope.certificate_to_check(paper_certificate),
                        resolution,
                        row_position=row_position,
                        wanted=chosen,
                        typed_certificate=paper_certificate,
                    )
                except RosterActionError as exc:
                    if (refusal := scope.unnumbered(exc)) is exc:
                        raise
                    raise refusal from exc
                if certificate_type == "paper":  # a digital certificate keeps the position the call chose
                    position = numbered
                elif row is not None:  # the row's position under that number: another rabbit may hold one of it
                    row_position = row_positions(breeding, released=released).get(row.id)
                    if row_position is None:
                        raise ValueError("max_reached")
            if chosen not in (None, breeding.litter_number):  # numbered by someone else since
                raise RosterActionError(409, "litter_numbers_changed", LITTER_NUMBERS_CHANGED)
            _first_certificate(breeding, roster=False)
            if row is not None:
                position = row_position
                shown = f"{herd.herd}-{breeding.birth_date:%y}{breeding.litter_number}{position}"
                if expected_number is not None and expected_number != shown:
                    raise RosterActionError(409, "number_changed", NUMBER_CHANGED.format(number=shown), number=shown)
            if certificate_type == "paper" and check is None and not keeping_number:
                check = number_check(
                    actor,
                    paper_number,
                    breeding=breeding,
                    paper_certificate=scope.certificate_to_check(paper_certificate),
                    position=row_position,
                    released=released,
                )
                refuse_certificate_number(check, paper_number, paper_certificate)
                position = parse_number(number_to_register(check, resolution))[3]
            if row is None:  # no row named: the row that holds the number takes the rabbit
                if position is None:
                    position = default_position(breeding, released=released)
                shown = f"{herd.herd}-{breeding.birth_date:%y}{breeding.litter_number}{position}"
                keep_unlisted = (
                    correcting
                    and released_row is None
                    and breeding.id == correction_from["litter"]["id"]
                    and shown == correction_from["number"]
                )
                if not keep_unlisted:  # an unlisted rabbit can keep its own number without taking a sibling's row
                    row = _row_holding(breeding, position, released)
                # the dialog asked about the row it saw (0: none); another row now holds the number
                if expected_row is not None and (row.id if row is not None else 0) != expected_row:
                    raise RosterActionError(409, "row_changed", ROW_CHANGED)
                if row is not None and expected_row_details is not None:
                    now = {key: getattr(row, key) for key in ("label", "observed_sex", "observed_color")}
                    if expected_row_details != {**now, "fate": released.row_fate(row)}:
                        raise RosterActionError(409, "row_changed", ROW_CHANGED)
                if expected_number is not None and position is not None and expected_number != shown:
                    raise RosterActionError(409, "number_changed", NUMBER_CHANGED.format(number=shown), number=shown)
                # no row takes it: the rabbit is one more kit, never past the count born (#454)
                roster_count = Bunny.select().where(Bunny.breeding == breeding).count()
                if (
                    correcting
                    and roster_count
                    and not keep_unlisted
                    and (row is None or (row.fate != "undecided" and row.id != released_row))
                ):
                    raise RosterActionError(400, "Bad Request", "Välj en öppen rad i kullistan.", field="position")
                kits = roster_count + unlisted_individuals(breeding).count()
                taken = Individual.select().where(Individual.number == shown).exists()  # the generator refuses those
                if row is None and not taken and breeding.litter_size is not None and kits >= breeding.litter_size:
                    detail = NO_ROW_FOR_NUMBER.format(kits=kits, number=shown)
                    raise RosterActionError(409, "no_row_for_number", scope.contact(detail))
            reviving = 0
            if row is not None and row.fate in DEAD_FATES:  # a dead row the rabbit takes is alive from now on
                six_weeks = breeding.birth_date + timedelta(weeks=6)
                alive = Individual.death_date.is_null(True) | (Individual.death_date >= six_weeks)
                unlisted_alive = unlisted_individuals(breeding).where(alive).count()  # alive kits outside the rows
                reviving = 1 + unlisted_alive
            try:
                marked, marked_dead = roster_deaths.settle(
                    breeding, mark_dead, reviving=reviving, taking=row, released=released
                )
                _first_certificate(breeding, reviving=reviving)
            except RosterActionError as exc:
                raise (scope.revived(exc) if reviving and exc.title == "roster_alive_exceeds_6w" else exc) from exc

            # 11. The rabbit is created and linked
            individual = _create_individual_record(
                herd,
                breeding,
                position=position,
                sex=sex,
                color=color,
                name=name,
                color_note=color_note,
                eye_color=eye_color,
                claw_color=claw_color,
                belly_color=belly_color,
                hair_notes=hair_notes,
                rex=rex,
                paper_certificate=None if paper_waits else paper_certificate,
                signature=actor,
                registration_key=registration_key,
                individual=individual,
            )
            roster_deaths.log_marked(individual, breeding, actor, marked, marked_dead)
            row_before = {"id": row.id, "fate": row.fate} if row is not None else None
            if row is not None:
                row.individual = individual
                row.fate = "registered"
                row.save()
            if check is not None and check["status"] != "match":
                record_number_choice(individual, actor, check)
            released_litter = created(individual) if correcting and created is not None else None
            write_post(
                individual,
                actor,
                litter=breeding,
                before=litter_before,
                row=row_before,
                certificate_type=certificate_type,
                paper_number=check["paper_number"]
                if check is not None
                else (correction_from["paper_number"] if correcting and certificate_type == "paper" else None),
                source=source or {"kind": "dialog"},
                correction_from=correction_from,
                reason=reason,
                released_litter=released_litter,
            )
            if created is not None and not correcting:
                created(individual)
    except ValueError as exc:  # number_to_register / _create_individual_record: a cap or a position
        text = str(exc)
        raise RosterActionError(422, "litter_full", _NUMBER_REFUSALS.get(text, text)) from exc
    except IntegrityError as exc:
        # two calls with one key that both missed the lookup: the unique index stopped the second
        if registration_key is not None and "registration_key" in str(exc):
            raise RosterActionError(409, "registration_key_reused", KEY_REUSED) from exc
        raise scope.unusable(certificate_type) from exc
    except DataError as exc:
        raise RosterActionError(422, "Unprocessable Entity", "Ett fält är för långt.") from exc
    return Registered(individual, breeding, litter_created, check, marked_dead=marked_dead)
