"""
Certificate v2 endpoints — thin route handlers.

PDF generation in cert_service_v2.py, data assembly in cert_acess.py.
See ADR-0007 for conventions. Each route marked # [Next.js].
"""

import logging
import os

import utils.data_access as da
import utils.database as db
import utils.settings as settings
from botocore.exceptions import BotoCoreError, ClientError
from flask import Blueprint, jsonify, request, session
from peewee import DoesNotExist
from utils.cert_acess import current_row
from utils.cert_service_v2 import (
    ATTESTER_GONE,
    ATTESTER_NAME_MISSING,
    CERTIFICATE_V2_FIELDS,
    CORRECTOR_NAME_MISSING,
    ONLY_V2_CORRECTED,
    AttesterGone,
    attester_name,
    certificate_form,
    certificate_update,
    check_first_certificate_quota,
    generate_and_store,
    invalidate_caches,
    normalize_color,
    store_correction,
    update_breeding_if_changed,
)
from utils.cert_v1 import Stop as V1Stop
from utils.cert_v1 import keep_original
from utils.certificate_correction import (
    CorrectionRefused,
    compare,
    log_correction,
    register_data,
    undo_correction,
)
from utils.certificate_lifecycle import CertState
from utils.certificates_v2 import (
    SigningUnavailableError,
    compute_checksum,
    verify_pdf_signature,
)
from utils.herd_tracking import CONTACT_MANAGER, SOLD_BEFORE_CERTIFICATE, sale_months, sold_before_certificate
from utils.individual_commands import assign_certificate_number
from utils.individual_number_v2 import RosterAliveExceeds6w

from .common import json_login_required, problem

logger = logging.getLogger("herdbook.cert_v2_api")

certificates_bp = Blueprint("certificates_v2", __name__, url_prefix="/api")
RABBIT_SWAPPED = "Kaninen med det här numret har bytts. Ladda om sidan och försök igen."
NUMBER_REUSED = "Numret hör nu till en annan kanin. Ladda om sidan."
# Who fills it in: a breeder whose rabbit has moved can issue the certificate but not edit the rabbit.
_WHO_FILLS_IN = "Det fylls i av besättningen där kaninen finns nu, eller av genbanksansvarig."
SEX_REQUIRED = f"Kaninens kön saknas. Fyll i om det är en hona eller en hane innan intyget skapas. {_WHO_FILLS_IN}"
COLOR_REQUIRED = f"Kaninens färg saknas. Fyll i färgen innan intyget skapas. {_WHO_FILLS_IN}"
COLOR_FOREIGN = f"Kaninens färg finns inte i kaninens genbank. Rätta färgen innan intyget skapas. {_WHO_FILLS_IN}"
LITTER_COUNT_PRELIMINARY = "litter_size6w_preliminary"  # a rule key; the page asks for the count


class _IndividualUpdateError(Exception):
    """Internal: raised inside DB transaction to trigger rollback when
    da.update_individual() or da.update_breeding() returns an error dict instead of raising.
    Carries the dict's problem_status/title (e.g. 409 for a pedigree cycle), else 400."""

    def __init__(self, result):
        super().__init__(result.get("message", "Kunde inte uppdatera individen"))
        self.status = result.get("problem_status", 400)
        self.title = result.get("title", "Bad Request")
        self.rows = result.get("rows", [])
        # roster_alive_exceeds_6w: how many kits the breeder must mark dead
        self.extra = {key: result[key] for key in ("must_mark_dead",) if key in result}


def _check_certificate_quota(individual_id):
    """The first-certificate rules of validate_first_certificate.

    Refused like POST /v2/individual: 400 with the error key as detail.
    """
    try:
        check_first_certificate_quota(individual_id)
    except RosterAliveExceeds6w as exc:
        raise _IndividualUpdateError({"message": str(exc), "must_mark_dead": exc.must_mark_dead}) from exc
    except ValueError as exc:
        raise _IndividualUpdateError({"message": str(exc)}) from exc


def _reread_under_lock(individual_id, user, form, *, expected_number=None):
    """The rabbit as committed, read under the caller's lock, and its certificate form on that row.

    The route's read predates the lock: writing it back would revert a death, origin correction or
    renumber committed since, and authority is decided on the origin herd as it is now.
    certificate_form drops id/number: issuance stays pinned to the URL rabbit.
    """
    individual = db.Individual.get_by_id(individual_id)
    if expected_number is not None and individual.number != expected_number:
        raise _IndividualUpdateError({"message": NUMBER_REUSED, "problem_status": 409, "title": "Conflict"})
    if individual.voided:
        raise _IndividualUpdateError({"message": "Individual not found", "problem_status": 404, "title": "Not Found"})
    if not user.can_issue_certificate(individual):
        raise _IndividualUpdateError(
            {
                "message": "Du har inte behörighet att utfärda intyg för denna kanin",
                "problem_status": 403,
                "title": "Forbidden",
            }
        )
    return individual, certificate_update(individual.as_dict(), form)


def _cert_entity(cert_row):
    """Build JSON entity from a DigitalCertificateV2 row."""
    return {
        "id": cert_row.id,
        "individual_number": cert_row.individual.number,
        "verification_token": str(cert_row.verification_token),
        "certificate_type": cert_row.certificate_type,
        "digital_certificate": cert_row.individual.digital_certificate,
        "issued_by": cert_row.issued_by.fullname or "Uppfödare",
        "issued_at": cert_row.issued_at.isoformat(),
        "checksum": cert_row.checksum,
    }


def _require_sex_and_colour(individual_id):
    """The first digital certificate attests sex and colour of the rabbit's genebank, read after the form's writes."""
    filled = db.Individual.get_by_id(individual_id)
    if filled.sex not in ("male", "female"):
        raise _IndividualUpdateError({"message": SEX_REQUIRED})
    if filled.color_id is None:
        raise _IndividualUpdateError({"message": COLOR_REQUIRED})
    if filled.color.genebank_id != filled.origin_herd.genebank_id:
        raise _IndividualUpdateError({"message": COLOR_FOREIGN})


@certificates_bp.route("/v2/certificates/issue/<i_number>", methods=["POST"])  # [Next.js]
@json_login_required
def issue_certificate(i_number):
    """Issue a new v2 certificate for an individual."""
    user_id = session.get("user_id", None)
    user = da.fetch_user_info(user_id)

    ind_dict = da.get_individual(i_number, user_id)
    if ind_dict is None:
        return problem(404, "Not Found", f"Individual {i_number} not found")

    try:
        individual = db.Individual.get(db.Individual.number == i_number)
    except DoesNotExist:
        return problem(404, "Not Found", f"Individual {i_number} not found")

    # The page names the rabbit it showed: a renumber since then may have given its number to another one (#391).
    shown_id = (request.get_json(silent=True) or {}).get("id")
    if shown_id is not None and shown_id != individual.id:
        return problem(409, "Conflict", RABBIT_SWAPPED)

    if not user.can_issue_certificate(individual):
        return problem(403, "Forbidden", "Du har inte behörighet att utfärda intyg för denna kanin")
    if not attester_name(user):
        return problem(400, "Bad Request", ATTESTER_NAME_MISSING)

    if individual.digital_certificate is not None:
        return problem(400, "Bad Request", "Certifikat finns redan — använd update-endpointen")

    # A blank paper number (legacy stores "") is no certificate and counts as none (certified_count).
    if individual.certificate:
        return problem(400, "Bad Request", "Papperscertifikat finns redan — konvertera via update-endpointen")

    form = certificate_form(request.json, CERTIFICATE_V2_FIELDS)

    if sold_before_certificate(individual):  # before the edit-rights refusal below: the sale is the reason
        return problem(409, "Conflict", SOLD_BEFORE_CERTIFICATE, rows=[])  # as the locked refusal answers

    # The breeder keeps certificate authority after a transfer, but editing
    # individual data still requires edit rights on the current herd.
    can_edit_individual = user.can_edit(individual.id)
    if form and not can_edit_individual:
        return problem(
            403, "Forbidden", "Kaninen tillhör en annan besättning — du kan utfärda intyg men inte ändra uppgifter"
        )

    form = normalize_color(form, individual)
    try:
        breeding_id = da.canonical_breeding_id(ind_dict.get("breeding"))
    except ValueError as exc:
        return problem(400, "Bad Request", str(exc))

    # One transaction around individual update + certificate generation: a
    # signing/S3 failure must not leave the individual marked as certified
    # without a certificate row.
    try:
        with db.DATABASE.atomic():
            if can_edit_individual:
                # Global lock order up front: Breeding, then the rabbit + the litter's parents in one
                # ascending call — update_breeding_if_changed locks those parents.
                da.lock_individual_for_edit(individual.id, breeding_id, with_parents=True)
            else:
                da.lock_individual_for_edit(individual.id)  # the litter lock the quota is decided under
            individual, ind_dict = _reread_under_lock(individual.id, user, form)
            if shown_id is not None and individual.number != i_number:  # renumbered before the lock
                raise _IndividualUpdateError({"message": RABBIT_SWAPPED, "problem_status": 409, "title": "Conflict"})
            if individual.digital_certificate is not None or individual.certificate:
                raise _IndividualUpdateError({"message": "Intyg finns redan — använd update-endpointen"})
            if sold_before_certificate(individual):
                raise _IndividualUpdateError(
                    {"message": SOLD_BEFORE_CERTIFICATE, "problem_status": 409, "title": "Conflict"}
                )
            if can_edit_individual:
                # Litter sizes first: update_individual checks the litter quota against the
                # litter_size6w this request sets.
                result = update_breeding_if_changed(ind_dict, form, user_id)
                if result and result.get("status") == "error":
                    raise _IndividualUpdateError(result)
                result = da.update_individual(
                    ind_dict, user_id, issue_digital=True, genebank_change_reason=form.get("reason")
                )
                if isinstance(result, dict) and result.get("status") == "error":
                    raise _IndividualUpdateError(result)
            else:
                _check_certificate_quota(individual.id)
                assign_certificate_number(individual)
            # The form may have registered a sale itself; the same refusal rolls it back.
            if sold_before_certificate(db.Individual.get_by_id(individual.id)):
                raise _IndividualUpdateError(
                    {"message": SOLD_BEFORE_CERTIFICATE, "problem_status": 409, "title": "Conflict"}
                )
            # The certificate prints the count alive at 6 weeks: never the preliminary copy of the count born.
            # After the writes above, which clear the mark for a changed count; a refusal rolls them back.
            litter_id = db.Individual.get_by_id(individual.id).breeding_id
            if litter_id and db.Breeding.get_by_id(litter_id).litter_size6w_preliminary:
                raise _IndividualUpdateError({"message": LITTER_COUNT_PRELIMINARY})
            # The first digital certificate attests sex and colour, as a registration requires them (an older
            # rabbit may lack them): after the form's writes, which may have filled them in.
            _require_sex_and_colour(individual.id)
            # update_individual mutates ind_dict in place (parents/color become
            # Peewee objects) — refetch the canonical dict before rendering, or
            # the PDF silently loses its pedigree. By id: the URL number may be stale.
            individual = db.Individual.get_by_id(individual.id)
            ind_dict = da.get_individual(individual.number, user_id)
            cert_row, _ = generate_and_store(individual, user, ind_dict, user_id)
    except _IndividualUpdateError as exc:
        return problem(exc.status, exc.title, str(exc), rows=exc.rows, **exc.extra)
    except da.HerdTrackingError as exc:  # e.g. 409: the litter changed before the lock
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)
    except SigningUnavailableError:
        return problem(503, "Service Unavailable", "Certifikatsignering är tillfälligt otillgänglig")

    invalidate_caches(individual)
    return jsonify(_cert_entity(cert_row)), 201


@certificates_bp.route("/v2/certificates/update/<i_number>", methods=["PATCH"])  # [Next.js]
@json_login_required
def update_certificate(i_number):
    """Re-issue/update a certificate (v1->v2 upgrade or v2 re-issue)."""
    user_id = session.get("user_id", None)
    user = da.fetch_user_info(user_id)

    ind_dict = da.get_individual(i_number, user_id)
    if ind_dict is None:
        return problem(404, "Not Found", f"Individual {i_number} not found")

    try:
        individual = db.Individual.get(db.Individual.number == i_number)
    except DoesNotExist:
        return problem(404, "Not Found", f"Individual {i_number} not found")

    body = request.get_json(silent=True)
    shown_id = body.get("individual_id") if isinstance(body, dict) else None
    if shown_id is not None and (type(shown_id) is not int or shown_id != individual.id):
        return problem(409, "Conflict", NUMBER_REUSED)

    if not user.can_issue_certificate(individual):
        return problem(403, "Forbidden", "Du har inte behörighet att uppdatera intyg för denna kanin")
    if not attester_name(user):
        return problem(400, "Bad Request", ATTESTER_NAME_MISSING)

    if individual.digital_certificate is None and not individual.certificate:
        return problem(400, "Bad Request", "Inget certifikat att uppdatera — utfärda ett nytt först")

    form = certificate_form(request.json, CERTIFICATE_V2_FIELDS)

    can_edit_individual = user.can_edit(individual.id)
    if form and not can_edit_individual:
        return problem(
            403, "Forbidden", "Kaninen tillhör en annan besättning — du kan utfärda intyg men inte ändra uppgifter"
        )

    form = normalize_color(form, individual)
    try:
        breeding_id = da.canonical_breeding_id(ind_dict.get("breeding"))
    except ValueError as exc:
        return problem(400, "Bad Request", str(exc))

    try:
        with db.DATABASE.atomic():
            if can_edit_individual:
                # Global lock order up front: Breeding, then the rabbit + the litter's parents in one
                # ascending call — update_breeding_if_changed locks those parents.
                da.lock_individual_for_edit(individual.id, breeding_id, with_parents=True)
            else:
                da.lock_individual_for_edit(individual.id)
            individual, ind_dict = _reread_under_lock(
                individual.id, user, form, expected_number=i_number if shown_id is not None else None
            )
            current = db.DigitalCertificateV2.select().where(
                db.DigitalCertificateV2.individual == individual.id, db.DigitalCertificateV2.is_current
            )
            if individual.digital_certificate is not None and not current.exists():
                keep_original(individual)  # a v1 certificate, also beside an old paper number: its original first
            # Paper→digital conversion assigns a digital number (this also clears
            # the paper certificate, in IssueDigitalCertificate or the scoped helper).
            issue_digital = individual.digital_certificate is None
            if issue_digital and not individual.certificate:
                raise _IndividualUpdateError({"message": "Inget certifikat att uppdatera — utfärda ett nytt först"})
            if can_edit_individual:
                result = da.update_individual(
                    ind_dict, user_id, issue_digital=issue_digital, genebank_change_reason=form.get("reason")
                )
                if isinstance(result, dict) and result.get("status") == "error":
                    raise _IndividualUpdateError(result)
                result = update_breeding_if_changed(ind_dict, form, user_id)
                if result and result.get("status") == "error":
                    raise _IndividualUpdateError(result)
            elif issue_digital:
                assign_certificate_number(individual)
            if issue_digital:  # a conversion signs sex and colour too: a refusal rolls the number back
                _require_sex_and_colour(individual.id)
            individual = db.Individual.get_by_id(individual.id)
            ind_dict = da.get_individual(individual.number, user_id)
            # A digital number without a current row is a v1 certificate: the new one says it replaces it (#142).
            cert_row, _ = generate_and_store(individual, user, ind_dict, user_id, replaces_v1=not issue_digital)
    except _IndividualUpdateError as exc:
        return problem(exc.status, exc.title, str(exc), rows=exc.rows, **exc.extra)
    except da.HerdTrackingError as exc:  # e.g. 409: the litter changed before the lock
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)
    except SigningUnavailableError:
        return problem(503, "Service Unavailable", "Certifikatsignering är tillfälligt otillgänglig")
    except V1Stop as exc:  # as reissue-v1 refuses it, nothing is written (#368); the reason is for the operator
        logger.warning("update of %s refused: the v1 original was not kept (%s)", i_number, exc.reason)
        return problem(
            409, "Conflict", f"Intyget uppdaterades inte: det gamla intyget kunde inte sparas. {CONTACT_MANAGER}"
        )
    except (ClientError, BotoCoreError, OSError):  # S3 (the v1 original), or the disk (its archive, the new PDF)
        logger.exception("update of %s: S3 or the disk failed", i_number)
        return problem(503, "Service Unavailable", "Intyget uppdaterades inte. Försök igen senare.")

    invalidate_caches(individual)
    return jsonify(_cert_entity(cert_row)), 200


CERTIFICATE_CHANGED = "Intyget har ändrats sedan sidan visades. Ladda om sidan och försök igen."
NOTHING_TO_CORRECT = "Intyget stämmer redan med registret, så det finns inget att rätta."
CANNOT_COMPARE = "Intyget kan inte jämföras med registret. Kontakta administratören."
CHANGES_MOVED = "Uppgifterna har ändrats sedan sidan visades. Ladda om sidan och försök igen."
NOT_IN_DEMO = "Intyget rättas inte i testmiljön."


@certificates_bp.route("/v2/certificates/correct/<i_number>", methods=["POST"])  # [Next.js]
@json_login_required
def correct_certificate(i_number):
    """
    The genebank manager or admin corrects the current digital certificate when the breeder cannot or may not (#375,
    Jonas 2026-12-07): a new certificate with the rabbit's data as it is now, the breeder still the attester, a line
    naming the corrector, and the old one no longer current, as on any reissue. The data itself is corrected
    beforehand through the rabbit's own commands, so this takes no form. Logged in audit_log: who and when.
    The body names the certificate the page showed, `verification_token`: a renumber or a second click replaces nothing.
    Only when the certificate differs from the register (#593, Jonas 2026-12-17), and `changes` are the differences the
    page showed, so she never confirms one change and signs another. Logged in individual_command, so it can be undone.
    """
    user_id = session.get("user_id", None)
    user = da.fetch_user_info(user_id)
    body = request.get_json(silent=True) or {}
    shown = body.get("verification_token")
    if settings.service.demo_instance:  # it writes no certificate files, and shows no stored one (drift #117 p3)
        return problem(409, "Conflict", NOT_IN_DEMO)
    try:
        individual = db.Individual.get(db.Individual.number == i_number)
    except DoesNotExist:
        return problem(404, "Not Found", f"Individual {i_number} not found")
    if not user.can_correct_certificate(individual):
        return problem(
            403, "Forbidden", "Bara genbanksansvarig för kaninens genbank och administratören kan rätta intyget"
        )

    try:
        with db.DATABASE.atomic():
            da.lock_individual_for_edit(individual.id)
            individual = db.Individual.get_by_id(individual.id)
            if individual.voided:
                raise _IndividualUpdateError(
                    {"message": "Individual not found", "problem_status": 404, "title": "Not Found"}
                )
            user = da.fetch_user_info(user_id)  # her roles and name as they are under the lock, as signed
            if user is None or not user.can_correct_certificate(individual):
                raise _IndividualUpdateError(
                    {"message": "Du har inte behörighet att rätta intyget", "problem_status": 403, "title": "Forbidden"}
                )
            if not attester_name(user):
                raise _IndividualUpdateError({"message": CORRECTOR_NAME_MISSING})
            # A v1 certificate's attester is only in its PDF (stamboken-drift #161); paper is converted by the breeder.
            if individual.cert_state() != CertState.DIGITAL:
                raise _IndividualUpdateError({"message": ONLY_V2_CORRECTED, "problem_status": 409, "title": "Conflict"})
            replaced = current_row(individual)
            if str(replaced.verification_token) != shown:
                raise _IndividualUpdateError(
                    {"message": CERTIFICATE_CHANGED, "problem_status": 409, "title": "Conflict"}
                )
            # One read of the register: what is compared is what is signed, also when an ancestor changes meanwhile.
            data = register_data(individual, user_id)
            compared = compare(individual, replaced, data)
            if compared["version"] != body.get("version"):  # a tab from before a correction or its undo
                refusal = CERTIFICATE_CHANGED
            elif compared["changes"] is None:
                refusal = CANNOT_COMPARE
            elif not compared["correctable"]:
                refusal = NOTHING_TO_CORRECT
            elif compared["changes"] != body.get("changes") or compared["register"] != body.get("register"):
                refusal = CHANGES_MOVED
            else:
                refusal = None
            if refusal:
                raise _IndividualUpdateError({"message": refusal, "problem_status": 409, "title": "Conflict"})
            cert_row = store_correction(individual, user, user_id, cert_data=data)
            log_correction(individual, user, replaced, cert_row)
    except db.Individual.DoesNotExist:
        return problem(404, "Not Found", "Individual not found")
    except _IndividualUpdateError as exc:
        return problem(exc.status, exc.title, str(exc))
    except AttesterGone:  # an erased account: no name to keep on the certificate
        return problem(409, "Conflict", ATTESTER_GONE)
    except da.HerdTrackingError as exc:
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)
    except SigningUnavailableError:
        return problem(503, "Service Unavailable", "Certifikatsignering är tillfälligt otillgänglig")
    except OSError:  # the new PDF on the disk
        logger.exception("correction of %s: the disk failed", i_number)
        return problem(503, "Service Unavailable", "Intyget rättades inte. Försök igen senare.")

    invalidate_caches(individual)
    return jsonify(_cert_entity(cert_row)), 200


@certificates_bp.route("/v2/certificates/correct/<i_number>/undo", methods=["POST"])  # [Next.js]
@json_login_required
def undo_certificate_correction(i_number):
    """
    Undo a correction (#593, Jonas 2026-12-17): the certificate it replaced is current again, without its "Rättat av"
    line. As any change (ADR-0017): the corrector within 7 days, else the genebank manager or admin with a `reason`.
    The body names the certificate the page showed, `verification_token`; a certificate issued after the correction
    is not undone.
    """
    user_id = session.get("user_id", None)
    body = request.get_json(silent=True) or {}
    if settings.service.demo_instance:
        return problem(409, "Conflict", NOT_IN_DEMO)
    individual = db.Individual.get_or_none(db.Individual.number == i_number)
    if individual is None:
        return problem(404, "Not Found", f"Individual {i_number} not found")
    user = da.fetch_user_info(user_id)
    if not user.can_correct_certificate(individual):
        return problem(
            403, "Forbidden", "Bara genbanksansvarig för kaninens genbank och administratören kan ångra en rättelse"
        )
    try:
        with db.DATABASE.atomic():
            da.lock_individual_for_edit(individual.id)
            individual = db.Individual.get_by_id(individual.id)
            user = da.fetch_user_info(user_id)
            if individual.voided:
                raise CorrectionRefused(404, "Individual not found")
            if user is None or not user.can_correct_certificate(individual):
                raise CorrectionRefused(403, "Du har inte behörighet att ångra rättelsen")
            restored = undo_correction(
                individual, user, body.get("verification_token"), body.get("version"), body.get("reason")
            )
    except db.Individual.DoesNotExist:
        return problem(404, "Not Found", "Individual not found")
    except CorrectionRefused as exc:
        return problem(exc.status, {403: "Forbidden", 404: "Not Found"}.get(exc.status, "Conflict"), exc.detail)
    except da.HerdTrackingError as exc:  # the lock's 409, or a reason missing or with contact details (400)
        return problem(exc.status, exc.title, exc.detail, rows=exc.rows)

    invalidate_caches(individual)
    return jsonify(_cert_entity(restored)), 200


def current_certificate_pdf(i_number):
    """(rabbit, the latest v2 certificate's PDF, None) for who may download it, else (None, None, the refusal)."""
    user_id = session.get("user_id", None)

    ind_dict = da.get_individual(i_number, user_id)
    if ind_dict is None:
        return None, None, problem(404, "Not Found", f"Individual {i_number} not found")

    try:
        individual = db.Individual.get(db.Individual.number == i_number)
    except DoesNotExist:
        return None, None, problem(404, "Not Found", f"Individual {i_number} not found")

    if not da.fetch_user_info(user_id).can_view_certificate(individual):
        return None, None, problem(403, "Forbidden", "Bara ägaren, uppfödaren och genbanksansvarig kan hämta intyget")

    if settings.service.demo_instance:  # never a stored certificate (stamboken-drift #117 p3)
        from utils.cert_acess import current_row
        from utils.cert_service_v2 import demo_certificate_pdf

        if individual.digital_certificate is None and current_row(individual) is None:
            return None, None, problem(404, "Not Found", "Inget certifikat finns")

        return individual, demo_certificate_pdf(individual, ind_dict, user_id), None

    try:
        cert = (
            db.DigitalCertificateV2.select()
            .where(
                (db.DigitalCertificateV2.individual == individual) & (db.DigitalCertificateV2.is_current == True)  # noqa: E712
            )
            .get()
        )
    except DoesNotExist:
        # Legacy fallback only for v1-certified individuals. Before step A of
        # stamboken-drift #69 the v2 pipeline uploaded to S3 before the DB commit,
        # so a rolled-back issuance may have left an orphaned legacy-key PDF —
        # without this guard that orphan would be served here.
        if individual.digital_certificate is None:
            return None, None, problem(404, "Not Found", "Inget certifikat finns")

        from utils.cert_acess import download_certificate_s3

        try:
            return individual, download_certificate_s3(i_number), None
        except Exception:
            logger.exception("S3 certificate download failed for %s", i_number)
            return None, None, problem(404, "Not Found", "Inget certifikat finns")

    full_path = os.path.join("uppladdningar", cert.file_path)
    if not os.path.exists(full_path):
        # Disk copy lost — try the token-named S3 copy before giving up.
        from utils.cert_acess import download_certificate_v2

        try:
            return individual, download_certificate_v2(cert.verification_token), None
        except Exception:
            logger.exception("S3 v2 certificate fallback failed for %s", i_number)
            return None, None, problem(404, "Not Found", "Certifikatfil saknas")

    with open(full_path, "rb") as f:
        return individual, f.read(), None


@certificates_bp.route("/v2/certificates/<i_number>")  # [Next.js]
@json_login_required
def download_certificate(i_number):
    """Download the latest v2 certificate PDF."""
    individual, pdf_bytes, refusal = current_certificate_pdf(i_number)
    if refusal:
        return refusal

    from utils.cert_acess import certificate_filename, create_pdf_response

    return create_pdf_response(pdf_bytes, certificate_filename(individual))


@certificates_bp.route("/v2/certificates/preview/<i_number>")  # [Next.js]
@json_login_required
def preview_certificate(i_number):
    """Generate an unsigned preview PDF (not stored)."""
    user_id = session.get("user_id", None)

    ind_dict = da.get_individual(i_number, user_id)
    if ind_dict is None:
        return problem(404, "Not Found", f"Individual {i_number} not found")

    try:
        individual = db.Individual.get(db.Individual.number == i_number)
    except DoesNotExist:
        return problem(404, "Not Found", f"Individual {i_number} not found")

    if not da.fetch_user_info(user_id).can_view_certificate(individual):
        return problem(403, "Forbidden", "Bara ägaren, uppfödaren och genbanksansvarig kan hämta intyget")

    from utils.cert_service_v2 import _generator, build_cert_data, compute_doc_hash_stub

    # A preview names its viewer as attester, which is only true for someone who may issue the next version. A buyer
    # or manager who only views gets the signed certificate as issued; data changed since would otherwise appear
    # under the issuer's name (Codex on #7). Without any certificate the preview has no attester.
    # Herd access, not can_issue_certificate: admin and the genebank manager still issue until #141, but have not
    # seen the rabbit, so they too get the signed PDF.
    viewer = da.fetch_user_info(user_id)
    # By id: a herd code is unique only within its genebank.
    in_herd = viewer.owns_herd_of(individual.origin_herd)
    may_issue = in_herd and bool(attester_name(viewer))
    has_current = (
        db.DigitalCertificateV2.select()
        .where((db.DigitalCertificateV2.individual == individual) & (db.DigitalCertificateV2.is_current == True))  # noqa: E712
        .exists()
    )
    if not may_issue and (has_current or individual.digital_certificate is not None):
        return download_certificate(i_number)
    if in_herd and not may_issue:  # she would be the attester of the next version, but has no name yet
        return problem(400, "attester_name_missing", ATTESTER_NAME_MISSING)
    cert_data = build_cert_data(individual, ind_dict, user_id)
    if not may_issue:
        cert_data["fullname"] = ""
    cert_data["digital_certificate"] = individual.digital_certificate or "PREVIEW"
    cert_data["replaces_date"] = ""
    cert_data["doc_hash_stub"] = compute_doc_hash_stub(cert_data)

    pdf_bytes = _generator.generate_pedigree(cert_data, qr_url="https://example.com/preview")

    from utils.cert_acess import create_pdf_response

    return create_pdf_response(pdf_bytes, f"{i_number}_preview.pdf")


@certificates_bp.route("/v2/certificates/verify/<token>", methods=["GET"])  # [Next.js]
def verify_certificate_get(token):
    """Public: look up certificate metadata by verification token."""
    try:
        cert = (
            db.DigitalCertificateV2.select(db.DigitalCertificateV2, db.Individual)
            .join(db.Individual)
            .where(db.DigitalCertificateV2.verification_token == token)
            .get()
        )
    except (DoesNotExist, ValueError):
        return problem(404, "Not Found", "Intyget kunde inte hittas")

    individual = cert.individual

    # Superseded check: an authentic but re-issued certificate is no longer
    # the current version — the page shows the newer issue date.
    replaced_by_date = None
    if not cert.is_current and not individual.voided:
        newest = (
            db.DigitalCertificateV2.select()
            .where(
                (db.DigitalCertificateV2.individual == individual) & (db.DigitalCertificateV2.is_current == True)  # noqa: E712
            )
            .first()
        )
        # Newer only: after an undone correction the current one is the older certificate it had replaced (#593).
        replaced_by_date = newest.issued_at.isoformat() if newest and newest.issued_at > cert.issued_at else None

    # An old QR code tells nothing about later sales. The demo API answers the same QR codes from a copy up to a
    # day old, which can hold a choice withdrawn since: no name there either.
    is_current = cert.is_current and not individual.voided
    may_name = is_current and not settings.service.demo_instance

    return jsonify(
        {
            "verified": True,
            "certificate_type": cert.certificate_type,
            "individual_name": None if individual.voided else individual.name,
            "individual_number": None if individual.voided else individual.number,
            # the number on the certificate in hand, when the rabbit has another today (#484)
            "former_number": None if individual.voided else da.certificate_number(cert),
            "genebank": individual.origin_herd.genebank.name if individual.origin_herd else "",
            "digital_certificate": individual.digital_certificate,
            "attested_by": _attested_by(cert, may_name=may_name),
            # Public page (ADR-0016): month and year of each change of holder, never the day or the herd.
            "transferred": sale_months(individual) if may_name else [],
            "issued_at": cert.issued_at.isoformat(),
            "is_current": is_current,
            "revoked_at": individual.voided_at.isoformat() if individual.voided and individual.voided_at else None,
            "replaced_by_date": replaced_by_date,
        }
    )


ROLE_LABELS = {
    "breeder": "Uppfödaren",
    "admin": "Föreningen Gotlandskaninen (administratör)",
    "manager": "Föreningen Gotlandskaninen (genbanksansvarig)",
}


def _attested_by(cert, may_name):
    """
    "Intygas av" on the public check page (stamboken #6, Jonas 2026-11-23): the person who issued the certificate,
    by her full name only when she chose it; otherwise the role she issued in. A row from before issued_as existed
    says "Uppfödaren": a role judged at the scan could change under an unchanged certificate.
    """
    user = cert.issued_by
    if may_name and user.is_active and user.name_on_check_page is True and (user.fullname or "").strip():
        return user.fullname.strip()
    return ROLE_LABELS.get(cert.issued_as, ROLE_LABELS["breeder"])


@certificates_bp.route("/v2/certificates/check-page-name", methods=["GET", "PUT"])  # [Next.js]
@json_login_required
def check_page_name():
    """The signed-in person's own choice to show her name as "Intygas av" on the check page (stamboken #6); `show` is
    null until she has chosen."""
    user = da.fetch_user_info(session.get("user_id"))
    if request.method == "PUT":
        show = (request.get_json(silent=True) or {}).get("show")
        if not isinstance(show, bool):
            return problem(400, "Bad Request", "show måste vara true eller false")
        db.User.update(name_on_check_page=show).where(db.User.id == user.id).execute()
        logger.info(f"User:{user.id} set name_on_check_page={show}")
        user = db.User.get_by_id(user.id)
    return jsonify({"show": user.name_on_check_page})


@certificates_bp.route("/v2/certificates/verify/<token>", methods=["POST"])  # [Next.js]
def verify_certificate_post(token):
    """Public: verify uploaded PDF against stored checksum + signature."""
    try:
        cert = db.DigitalCertificateV2.get(db.DigitalCertificateV2.verification_token == token)
    except (DoesNotExist, ValueError):
        return problem(404, "Not Found", "Intyget kunde inte hittas")

    uploaded_pdf = request.get_data()
    if not uploaded_pdf:
        return problem(400, "Bad Request", "Ingen PDF-data skickades")
    if not uploaded_pdf.startswith(b"%PDF"):
        return problem(400, "Bad Request", "Filen är inte en giltig PDF")

    checksum_match = compute_checksum(uploaded_pdf) == cert.checksum

    # Pinned to the association CA — signature_valid must attest that the PDF
    # was signed by Föreningen Gotlandskaninen, not merely carry any
    # cryptographically valid signature. Shared with the legacy verify path.
    signature_valid = verify_pdf_signature(uploaded_pdf)

    return jsonify(
        {
            "verified": checksum_match and signature_valid,
            "checksum_match": checksum_match,
            "signature_valid": signature_valid,
        }
    )
