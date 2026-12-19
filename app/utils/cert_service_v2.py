"""
Certificate v2 service — generate, sign, store, and manage v2 certificates.

This module contains the business logic extracted from the blueprint to keep
route handlers thin (ADR-0007). The blueprint handles HTTP/auth/error mapping.
"""

import json
import logging
import os
import re
import uuid
from datetime import date

import utils.data_access as da
import utils.database as db
from utils.cert_acess import current_row, get_certificate_data
from utils.certificate_lifecycle import Event, check
from utils.certificates_v2 import (
    CertificateGeneratorV2,
    compute_checksum,
    sign_pdf,
)
from utils.fargatlas import ATLAS_FARGER
from utils.individual_number_v2 import validate_first_certificate
from utils.settings import certs as cert_settings
from utils.settings import service as service_settings

logger = logging.getLogger("herdbook.cert_service_v2")

_generator = CertificateGeneratorV2()

_ATLAS = {(id_, code, name) for id_, code, name, _ in ATLAS_FARGER}

# Association-level signature metadata. Föreningen Gotlandskaninen issues
# certificates for both the Gotlandskanin and Mellerudskanin genebanks, so the
# signer (the association) is the same regardless of which genebank the
# individual belongs to. The reason text mentions the specific genebank for
# traceability, but the contact info is the association's single address.
_ASSOCIATION_CONTACT = "admin@gotlandskaninen.se"
_GENEBANK_TO_BREED = {  # the short names, and the full ones that `flask seed create` gives the genebanks
    "Gotland": "Gotlandskanin",
    "Mellerud": "Mellerudskanin",
    "Gotlandskanin": "Gotlandskanin",
    "Mellerudskanin": "Mellerudskanin",
}


def _breed_for(individual):
    genebank_name = ""
    if individual.origin_herd and individual.origin_herd.genebank:
        genebank_name = individual.origin_herd.genebank.name or ""
    return _GENEBANK_TO_BREED.get(genebank_name, "genbankskanin")


def _signature_metadata_for(individual):
    """Return (reason, contact_info) tuple for a certificate signature.

    Föreningen Gotlandskaninen is the signing authority for both genebanks,
    so contact_info is constant. The reason is parameterised with the breed
    name of the individual's origin genebank for traceability.
    """
    breed = _breed_for(individual)
    reason = f"Signerat av Föreningen Gotlandskaninen för {breed}"
    if cert_settings.demo_watermark:
        reason = f"DEMO – EJ GILTIGT INTYG. {reason}"
    return reason, _ASSOCIATION_CONTACT


def build_cert_data(individual, ind_data, user_id):
    """Assemble template data for the v2 certificate (Template A "Liggare").

    get_certificate_data() merges color_note into notes for the v1 template —
    capture the raw values first, since the v2 template renders them as
    separate fields. Dates are ISO (YYYY-MM-DD) per the design handoff.
    """
    raw_notes = ind_data.get("notes") or ""
    raw_color_note = ind_data.get("color_note") or ""

    cert_data = get_certificate_data(ind_data, user_id)
    # The person who issues attests personally: "fullname" stays the issuing user's from get_certificate_data, not
    # the herd holder's, so a family member or caretaker signs in her own name (Jonas 2026-11-23). The herd is the
    # origin herd, not the one the rabbit is in now, which after a sale is the buyer's or GX1/MX1.
    breeder = individual.origin_herd
    cert_data["herd"] = breeder.herd if breeder else ""
    cert_data["notes"] = raw_notes
    cert_data["color_note"] = raw_color_note
    cert_data["foot_ring"] = ind_data.get("foot_ring") or ""
    # None until the rex column exists (colour atlas PR 2); then the certificate prints Päls: Normal or Rex
    cert_data["rex"] = getattr(individual, "rex", None)
    cert_data["microchip"] = individual.microchip or ""
    cert_data["breed"] = _breed_for(individual).capitalize()
    # The colour's id is its atlas number; the template skips the chip when empty.
    # Print the number only when id and name are the atlas's: another genebank's colour, or a database
    # seeded before the ids were fixed, would print a wrong number. shortcut: a colour outside the atlas
    # prints none, upgrade when the association adds colours of its own.
    color = individual.color
    atlas = color is not None and (color.id, color.genebank.name[0], color.name) in _ATLAS
    cert_data["color_code"] = str(color.id) if atlas else ""
    cert_data["issue_date"] = date.today().isoformat()
    # The short address is only for the form nginx redirects (G or M, digits, hyphen, digits).
    short = re.fullmatch(r"[GM][0-9]+-[0-9]+", individual.number)  # nginx upper-cases, so no lower case here
    cert_data["public_url"] = (
        f"gotlandskaninen.se/{individual.number}"
        if short
        else f"gotlandskaninen.se/stamboken/individ/{individual.number}"
    )
    cert_data["digital_certificate"] = individual.digital_certificate
    cert_data["demo_watermark"] = cert_settings.demo_watermark
    return cert_data


def compute_doc_hash_stub(cert_data):
    """First 8 hex chars (uppercase) of SHA-256 over the certificate data.

    The stub is printed inside the PDF footer, so it cannot be the hash of
    the final PDF (chicken-and-egg). Per the design handoff's alternative,
    hash the canonical data content instead.
    """
    hashable = {k: str(v) for k, v in cert_data.items() if k != "doc_hash_stub"}
    canonical = json.dumps(hashable, sort_keys=True, ensure_ascii=False)
    return compute_checksum(canonical.encode("utf-8"))[:8].upper()


# The person who issues attests in her own name, so an account without one cannot issue (#141).
ATTESTER_NAME_MISSING = (
    "Ditt konto saknar namn, och den som utfärdar står som intygare på intyget. "
    "Mejla stamboken@gotlandskaninen.se så lägger vi in det, och försök sedan igen."
)


def attester_name(user):
    """The issuing user's name as it goes on the certificate, or "" when the account has none."""
    return ((user.fullname if user else None) or "").strip()


def issuer_role(user, individual):
    """
    The role `user` issues the rabbit's certificate in, for "Intygas av" on the check page (stamboken #6, Jonas
    2026-11-23): anyone with access to the origin herd (family, caretaker) is the breeder; else an admin or the
    genebank's manager issues for the association.
    """
    herd = individual.origin_herd
    if herd and herd.id in user.effective_herd_ids():  # by id: a herd code is unique only within a genebank
        return "breeder"
    if user.is_admin:
        return "admin"
    if herd and herd.genebank_id in (user.is_manager or []):
        return "manager"
    return "breeder"


def corrector_role(user, individual):
    """Her role on the certificate's "Rättat av" line (#375): the genebank manager of the rabbit's breed, else admin."""
    if individual.origin_herd.genebank_id in (user.is_manager or []):
        return f"genbanksansvarig för {_breed_for(individual).lower()}"
    return "administratör"


def sync_directories(path):
    """fsync `path` and each parent up to uploads/, so new entries in them outlast a crash."""
    while True:
        directory = os.open(path, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
        if os.path.basename(path) == "uppladdningar" or path in ("", os.sep):
            return
        path = os.path.dirname(path)


def write_durably(path, data):
    """
    Write `data` to `path` and sync the file and every directory up to uploads/: the only copy must outlast a crash
    before its row commits, also when this first file created certifikat/ or v2/.
    """
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    sync_directories(os.path.dirname(path))


CORRECTOR_NAME_MISSING = (
    "Ditt konto saknar namn, och den som rättar ett intyg står med namn på det. "
    "Mejla stamboken@gotlandskaninen.se så lägger vi in det, och försök sedan igen."
)
ONLY_V2_CORRECTED = "Bara ett digitalt intyg i den nya utformningen kan rättas här. Kontakta administratören."
ATTESTER_GONE = (
    "Uppfödarens namn finns inte längre i Stamboken, så intyget kan inte rättas här. Kontakta administratören."
)


class AttesterGone(Exception):
    """A correction keeps the attester's name, and her account has none (erased): nothing is signed (#375)."""


def generate_and_store(
    individual, user, ind_data, user_id, replaces_v1=False, blank=(), correction=False, cert_data=None
):
    """Generate, sign, and store a v2 certificate.

    Order of operations (failure-safe):
    1. Generate + sign PDF (before any DB changes)
    2. Write it to the data volume, uppladdningar/certifikat/v2/{token}.pdf, which restic backs up. Nothing goes
       to S3 any more (stamboken-drift #69, step A): the bucket is only read, for the v1 certificates, until they
       are reissued.
    3. In a DATABASE.atomic() transaction: create DigitalCertificateV2 row
       + retire the old current row

    The blueprint wraps this call in an outer DATABASE.atomic() together with
    update_individual, so a signing or disk failure also rolls back the
    digital_certificate assignment on the individual. On rollback an orphaned
    file may remain on disk — harmless, no DB row references it.

    `blank` names template fields printed empty: the v1 reissue leaves out what the v1 certificate never attested.
    `correction`: `user` corrects the current certificate (#375). Its attester stays the attester, and the new
    certificate names `user` on a "Rättat av" line of her own.
    `cert_data`: build_cert_data's result to print instead of `ind_data`, as a correction compared it (#593).

    Returns (cert_row, signed_pdf).
    Raises SigningUnavailableError if signing credentials are missing.
    Raises OSError if the file cannot be written.
    """
    token = uuid.uuid4()
    qr_url = f"{service_settings.host}/stamboken/verifiera/{token}"

    cert_data = dict(cert_data) if cert_data else build_cert_data(individual, ind_data, user_id)
    cert_data.update(dict.fromkeys(blank))  # None: rex then falls back to the hair notes, as v1 printed them

    # Re-issue: reference the certificate this one replaces (printed as
    # "Ersätter intyg utfärdat …"). Read before the atomic block flips it.
    prev = (
        db.DigitalCertificateV2.select()
        .where(
            (db.DigitalCertificateV2.individual == individual) & (db.DigitalCertificateV2.is_current == True)  # noqa: E712
        )
        .first()
    )
    cert_data["replaces_date"] = prev.issued_at.date().isoformat() if prev else ""
    attester, issued_as = user, issuer_role(user, individual)
    if correction:  # the caller holds the rabbit's lock and has checked that a current certificate exists
        attester, issued_as = prev.issued_by, prev.issued_as
        cert_data["fullname"] = attester_name(attester)
        if not cert_data["fullname"]:  # the name read here is the one printed
            raise AttesterGone()
        corrector = f"{attester_name(user)}, {corrector_role(user, individual)}"
        cert_data["corrected_by"] = f"{corrector}, {cert_data['issue_date']}"
    # Reissue of a v1 certificate (a PDF without a v2 row): v1 kept no issue date, so the line names the number.
    cert_data["replaces_v1"] = bool(replaces_v1 and not prev)
    cert_data["doc_hash_stub"] = compute_doc_hash_stub(cert_data)

    # Step 1: Generate + sign PDF (no side effects yet)
    pdf_bytes = _generator.generate_pedigree(cert_data, qr_url=qr_url)
    reason, contact_info = _signature_metadata_for(individual)
    signed_pdf = sign_pdf(pdf_bytes, reason=reason, contact_info=contact_info)

    sha = compute_checksum(signed_pdf)
    file_path = os.path.join("certifikat", "v2", f"{token}.pdf")
    full_path = os.path.join("uppladdningar", file_path)

    # Step 2: Write to filesystem. The directory is created here, not at import: the demo API
    # mounts uppladdningar read-only and must still start.
    write_durably(full_path, signed_pdf)

    # Step 3: DB transaction — create row + flip old rows
    with db.DATABASE.atomic():
        before = individual.cert_state()
        cert_row = db.DigitalCertificateV2.issue_current(
            individual,
            verification_token=token,
            certificate_type="pedigree",
            issued_by=attester,
            issued_as=issued_as,
            file_path=file_path,
            checksum=sha,
        )
        check(before, Event.ISSUE_PDF, individual.cert_state())

    return cert_row, signed_pdf


def store_correction(individual, user, user_id, cert_data=None) -> db.DigitalCertificateV2:
    """
    Replace the current PDF under the caller's lock, keeping its attester and recording who corrected it. `cert_data`:
    what the page's comparison showed her, printed as it is (#593); else the register now.
    """
    replaced = current_row(individual)
    data = None if cert_data else da.get_individual(individual.number, user_id)
    if data is None and not cert_data:
        raise db.Individual.DoesNotExist()
    cert_row, _ = generate_and_store(individual, user, data, user_id, correction=True, cert_data=cert_data)
    db.AuditLog.create(
        table_name=db.DigitalCertificateV2._meta.table_name,
        record_id=str(cert_row.id),
        operation="INSERT",
        new_data={"action": "rattat", "individual": individual.id, "replaces": replaced.id},
        changed_by=user.username or user.email,
    )
    return cert_row


def normalize_color(form, individual):
    """Normalize color_id from form data to Color object lookup."""
    color_id = form.get("color_id")
    if color_id is not None:
        try:
            color = db.Color.get(db.Color.id == color_id)
            form["color"] = color.name
        except db.Color.DoesNotExist:
            pass
        form.pop("color_id", None)
    return form


# What the legacy certificate form sends (individual_certificate.tsx), plus v2's color_id.
CERTIFICATE_FORM_FIELDS = frozenset(
    {
        "name",
        "sex",
        "color",
        "color_id",
        "color_note",
        "eye_color",
        "claw_color",
        "belly_color",
        "hair_notes",
        "notes",
        "has_photo",
        "litter_size",
        "litter_size6w",
    }
)
# v2 also takes a sale and the reason for an admin's genebank correction: update_individual applies
# the transfer rules to them, and the PDF is rendered from the re-read rabbit.
CERTIFICATE_V2_FIELDS = CERTIFICATE_FORM_FIELDS | {"herd", "selling_date", "reason"}


def certificate_form(body, fields=CERTIFICATE_FORM_FIELDS):
    """The part of a certificate request body the certificate may change.

    Everything outside `fields` (number, certificate numbers, litter, parents, birth date; on
    legacy also herd and sale) is ignored: the certificate is rendered from the stored rabbit.
    """
    if not isinstance(body, dict):
        return {}
    return {key: value for key, value in body.items() if key in fields}


def certificate_update(ind_data, form):
    """The update_individual form for a certificate: the stored rabbit plus the certificate form.

    mother/father are left out: they are litter data, not Individual fields, and update_individual
    refuses an unknown one (founder, import) with "Invalid parents".
    """
    return {**{key: value for key, value in ind_data.items() if key not in ("mother", "father")}, **form}


def check_first_certificate_quota(individual_id):
    """validate_first_certificate for the rabbit's litter as stored now.

    Call under the caller's Breeding lock, after any litter-size update and before the first
    certificate number is written. Raises ValueError("certificate_quota_exceeded").
    """
    breeding_id = db.Individual.get_by_id(individual_id).breeding_id
    if breeding_id is not None:
        validate_first_certificate(db.Breeding.get_by_id(breeding_id))


def update_breeding_if_changed(ind_data, form, user_id):
    """Update Breeding record if litter_size or litter_size6w changed.

    Returns update_breeding's result (an error dict refuses the certificate), or None when
    nothing changed.
    """
    breeding_id = ind_data.get("breeding")
    if not breeding_id:
        return None
    breed_data = db.Breeding.get(db.Breeding.id == breeding_id).as_dict()
    # JSON payloads may carry litter sizes as strings — cast before comparing
    # so "5" vs 5 doesn't trigger a redundant update_breeding call.
    try:
        l_size = int(form["litter_size"]) if form.get("litter_size") is not None else form.get("litter_size")
        l_size6w = int(form["litter_size6w"]) if form.get("litter_size6w") is not None else form.get("litter_size6w")
    except (TypeError, ValueError):
        return {"status": "error", "message": "Unknown litter size."}
    if ("litter_size" in form and breed_data.get("litter_size") != l_size) or (
        "litter_size6w" in form and breed_data.get("litter_size6w") != l_size6w
    ):
        if "litter_size" in form:
            breed_data["litter_size"] = l_size
        if "litter_size6w" in form:
            breed_data["litter_size6w"] = l_size6w
        return da.update_breeding(breed_data, user_id)
    return None


def invalidate_caches(individual):
    """Invalidate caches after certificate changes."""
    try:
        from utils.cache_invalidation import get_genebank_id_for_herd, trigger_invalidation

        origin_herd = individual.origin_herd
        herd_code = origin_herd.herd if origin_herd else ""
        for gid in get_genebank_id_for_herd(herd_code):
            trigger_invalidation(gid)
    except Exception as e:
        logger.warning(f"Cache invalidation failed after certificate update: {e}")


def demo_certificate_pdf(individual, ind_data, user_id):
    """
    The demo API never hands out a stored, signed certificate (stamboken-drift #117 p3): its copy of the database
    can grant an access production has withdrawn. It renders an unsigned one with the demo watermark and no attester.
    """
    cert_data = build_cert_data(individual, dict(ind_data), user_id)
    cert_data.update(fullname="", demo_watermark=True, replaces_date="", replaces_v1=False)
    cert_data["doc_hash_stub"] = compute_doc_hash_stub(cert_data)
    return _generator.generate_pedigree(cert_data, qr_url=f"{service_settings.host}/stamboken")
