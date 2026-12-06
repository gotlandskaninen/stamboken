"""
Registering a rabbit: the certificate pieces every way in shares (moved from the blueprints, ADR-0007).
"""

import logging

from peewee import IntegrityError

from utils.database import DATABASE, Breeding, Individual
from utils.individual_number_v2 import (
    CHOICES,
    PAPER_NUMBER_REQUIRED,
    RosterActionError,
    parse_number,
    validate_first_certificate,
)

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
    status = getattr(exc, "code", None) or 503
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
    from werkzeug.exceptions import BadRequest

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
                validate_first_certificate(Breeding.get_by_id(locked.breeding_id))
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
        raise RosterActionError(400, "Bad Request", "Intygsnummer krävs för pappersintyg.")
    if certificate_type == "paper" and parse_number(paper_number) is None:
        raise RosterActionError(400, "Bad Request", PAPER_NUMBER_REQUIRED)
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
