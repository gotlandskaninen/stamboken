"""
This file contains data access and manipulation functions to interact with the
database.
"""

# pylint: disable=too-many-lines

import csv
import io
import json
import logging
import math
import os
import re
import uuid
from datetime import date, datetime, timedelta, timezone

from peewee import (
    JOIN,
    SQL,
    Case,
    DatabaseError,
    DataError,
    DoesNotExist,
    IntegrityError,
    OperationalError,
    PeeweeException,
    Value,
    fn,
)

# pylint: disable=import-error

import utils.rabbit_photo as rabbit_photo  # isort:skip

from utils.database import DB_PROXY as DATABASE  # isort:skip
from utils.database import Authenticators  # isort: skip
from utils.database import Bodyfat  # isort: skip
from utils.database import Breeding  # isort: skip
from utils.database import Bunny  # isort: skip
from utils.database import Color  # isort: skip
from utils.database import Genebank  # isort: skip
from utils.database import Herd  # isort: skip
from utils.database import HerdTracking  # isort: skip
from utils.database import Individual, IndividualFormerNumber  # isort: skip
from utils.database import Member, Membership  # isort: skip
from utils.database import PendingLitter  # isort: skip
from utils.database import RabbitPhoto  # isort: skip
from utils.database import User  # isort: skip
from utils.database import Weight  # isort: skip
from utils.database import next_individual_number  # isort: skip
from utils.database import ACTIVE_WINDOW_DAYS  # isort: skip
from utils.database import AUDIT_LOG_NO_UPDATE_RULE  # isort: skip
from utils.database import OUTSIDE_GENEBANK_HERDS  # isort: skip
from utils.database import latest_activity_date  # isort: skip
from utils.database import ACCOUNT_MASK, BANK_PRIVACY_FIELDS, HERD_BANK_FIELDS, PRIVACY_LEVELS, account_end  # isort: skip
from utils.database import SUPPORT_ACCOUNT_FIELDS, MatrikelAudit, same_destination  # isort: skip
from utils.database import HERD_CONTACT_COLUMNS  # isort: skip
from utils.database import ht_not_voided  # isort: skip
from utils.database import ht_order_desc  # isort: skip
from utils.database import latest_ht_per_individual  # isort: skip
from utils.herd_contact import ContactConflict, apply_contact_patch, check_flat_fields, check_place_shown  # isort: skip
from utils.herd_contact import contact_field, herd_contact, herd_contacts, legacy_contact_form, lock_herd  # isort: skip
from utils.search import every_word, every_word_in, search_words, words_or_number  # isort: skip
from utils.database import lock_individuals  # isort: skip
from utils.database import GenebankMixed  # isort: skip
from utils.genebank_rule import genebank_mixed, genebank_refusal  # isort: skip
from utils.database import not_voided, set_audit_reason, snapshot_read  # isort: skip
from utils.database import validate_date  # isort: skip
from utils.database import YearlyHerdReport

from utils.audit_refs import RECORD_KINDS, audit_refs, audit_refs_and_titles  # isort: skip
from utils.database import AuditLog  # isort: skip
from utils.database import AUDITED_TABLES  # isort: skip
from utils.database import IndividualDisease  # isort: skip

from utils.database import YearlyReportRound  # isort:skip
from utils.database import YearlyReportRoundGenebank  # isort:skip
from utils.csv_safe import csv_cell  # isort:skip
from utils.buyer_mail import sv_date  # isort:skip
from utils.herd_tracking import BIRTH_HERD_CHANGED_REASON  # isort:skip
from utils.herd_tracking import HerdTrackingError  # isort:skip
from utils.herd_tracking import record_herd_tracking, replace_birth_row  # isort:skip
from utils.herd_tracking import is_manager_of, reject_contact_details  # isort:skip
from utils.individual_policy import HOLDERS  # isort:skip
from utils.individual_number_v2 import LITTER_SIZE6W_ABOVE_BORN, LITTER_SIZE6W_NEGATIVE, RosterAliveExceeds6w  # isort:skip
from utils.individual_number_v2 import (  # isort:skip
    MAX_LITTER_NUMBER,
    birth_litter_number,
    chosen_number_fits,
    registration_closed,
    suggest_litter_number,
    validate_first_certificate,
)
from utils.individual_number_v2 import litter_mismatch, parse_number  # isort:skip
from utils.individual_number_v2 import IndividualNumberConflict, litter_year, lock_herd_year, save_moved_litter  # isort:skip
from utils.individual_number_v2 import LitterMoveRefused  # isort:skip
from utils.pedigree_guard import CYCLE_PROBLEM, pedigree_cycle_error  # isort:skip
from utils import number_assets  # isort:skip
from utils.individual_commands import FREE_TEXT_RETENTION, _herd_roles, canonical_breeding_id  # isort:skip
from utils.individual_commands import lock_individual_for_edit  # noqa: F401  # isort:skip  re-exported for da.
from utils.individual_commands import update_birth_date_herd_tracking  # isort:skip
from utils.individual_commands import update_bodyfat, update_weights  # isort:skip
from utils.individual_commands import IndividualRefused, execute, purge_command_free_text  # isort:skip
from utils.individual_commands import known_color, known_litter, known_origin_herd, known_parent  # isort:skip
from utils.individual_commands import certified, lock_mother_litters, origin_move_herd_years  # isort:skip
from utils.individual_commands import number_suffix  # isort:skip
from utils.individual_commands import count_floor_refusal, has_rabbits  # isort:skip
from utils.individual_commands import mother_not_in_herd, other_herd_text  # isort:skip
from utils.individual_commands import NOT_A_CERTIFICATE, looks_like_date  # isort:skip
from utils.individual_commands import litter_birth_herd, mother_outside_herd_at_birth, unknown_birth_herd  # isort:skip
from utils.individual_legacy import translate  # isort:skip
from utils import settings  # isort:skip
from extensions import session_redis  # isort:skip

from werkzeug.security import (
    check_password_hash,
    generate_password_hash,
)  # isort:skip

from werkzeug.exceptions import HTTPException  # isort:skip

logger = logging.getLogger("herdbook.da")
# Login and permission events; ids only, never e-mail or username (privacy).
auth_log = logging.getLogger("herdbook.auth")


class ValidationError(HTTPException):
    """Domain-rule violation that surfaces as RFC 9457 problem+json.

    Subclasses werkzeug's HTTPException so a bare ``raise`` anywhere in
    the data-access layer becomes a finished HTTP response — Flask
    converts HTTPExceptions automatically (TRAP_HTTP_EXCEPTIONS is off).
    This is how the last-admin invariant surfaces as 409 through
    POST /api/v2/admin/role: the shared helper raises, and no route
    handler has to catch it.
    """

    code = 409

    def __init__(self, problem_type, detail, title=None, status=409):
        super().__init__(description=detail)
        self.code = status
        self.problem_type = problem_type
        # Response contract: title is the first sentence unless
        # given explicitly.
        self.title = title or detail.split(".")[0]
        self.detail = detail

    def get_body(self, *args, **kwargs):
        return json.dumps(
            {
                "type": self.problem_type,
                "title": self.title,
                "status": self.code,
                "detail": self.detail,
            }
        )

    def get_headers(self, *args, **kwargs):
        return [("Content-Type", "application/problem+json")]


# Breeding validation constants (days)
MIN_PARENT_AGE_DAYS = int(os.getenv("MIN_PARENT_AGE_DAYS", 180))  # 6 months
MIN_GESTATION_DAYS = int(os.getenv("MIN_GESTATION_DAYS", 26))
MAX_GESTATION_DAYS = int(os.getenv("MAX_GESTATION_DAYS", 38))
# A doe mated the day she kindles litters one gestation later, as in the old app (Jonas 2026-12-05)
MIN_DAYS_BETWEEN_LITTERS = MIN_GESTATION_DAYS
MAX_PARENT_AGE_WARNING_DAYS = int(os.getenv("MAX_PARENT_AGE_WARNING_DAYS", 1825))  # 5 years

# Helper functions


def _to_date(value):
    """Convert a datetime or date to a date object."""
    if isinstance(value, datetime):
        return value.date()
    return value


def was_in_herd_at_date(individual_id, herd_id, target_date):
    """Check if individual was in herd_id at target_date using HerdTracking history.

    Finds the latest HerdTracking entry with herd_tracking_date <= target_date.
    If that entry's herd matches herd_id, the individual was there at that date.
    Same-day order is `ht_order_desc()` (BIRTH sorts last within a day, then id desc); voided rows are ignored.
    """
    tracking = (
        HerdTracking.select()
        .where(
            HerdTracking.individual == individual_id,
            HerdTracking.herd_tracking_date <= target_date,
            ht_not_voided(),
        )
        .order_by(*ht_order_desc())
        .first()
    )
    if tracking is None:
        return False
    return tracking.herd_id == herd_id


def mother_belongs_to_herd(mother, herd_id, target_date):
    """Check that a doe may be used for a breeding registered in herd_id at target_date.

    The legacy breeding form offers every doe CURRENTLY in the herd, and the
    textbook case is a doe bought pregnant: the mating happened at the seller's,
    but it is the buyer who registers it. So the doe qualifies if she is in the
    herd now OR was in it at the date. Only a doe the user has never owned is
    refused.

    A null mother ("utan kull" litters) belongs to no herd — same answer as the
    plain HerdTracking lookup gave for a missing individual.
    """
    if mother is None:
        return False
    if was_in_herd_at_date(mother.id, herd_id, target_date):
        return True
    return mother.current_herd.id == herd_id


def validate_parent_roles(mother, father):
    """Validate the parent PAIR itself: identity and sex.

    These are not date constraints and never a historical-data artefact — the
    same individual cannot be both parents, and a parent cannot hold a role its
    sex contradicts. Kept separate from ``validate_breeding_dates`` so callers
    that may downgrade date findings to warnings (``update_breeding``) cannot
    downgrade these by accident.

    Returns a list of error messages (blocks save), in Swedish.
    """
    errors = []

    if mother and father and mother.id == father.id:
        errors.append("Samma individ kan inte vara både mor och far")

    sex_error = False
    if mother and mother.sex and mother.sex != "female":
        sex_error = True
    if father and father.sex and father.sex != "male":
        sex_error = True
    if sex_error:
        errors.append("Fel kön för föräldraroll")

    return errors


class ParentDeathMessage(str):
    """A date error the report can attach its missing-parent guidance to."""


class ParentBirthMessage(str):
    """
    A litter born or mated (`date`: "birth" or "mating") before its `role` ("mother" or "father") was born: a warning
    to a manager here, never true, so Hela kullen refuses the ones it causes (#484).
    """

    def __new__(cls, text, date, role):
        message = super().__new__(cls, text)
        message.date, message.role = date, role
        return message


class NearLitterMessage(str):
    """
    The mother's other `litter` born closer than MIN_DAYS_BETWEEN_LITTERS: a warning to a manager here, never true, so
    Hela kullen refuses the one its new date or mother causes, as Fel kull does (#484).
    """

    def __new__(cls, text, litter):
        message = super().__new__(cls, text)
        message.litter = litter
        return message


def validate_breeding_dates(
    breed_date=None,
    birth_date=None,
    mother=None,
    father=None,
    exclude_breeding_id=None,
    litter_size=None,
    include_parent_roles=True,
    *,
    breeding_herd_id=None,
    new_litter=False,
):
    """Validate date constraints for breeding/birth records.

    Returns tuple of (errors, warnings).
    errors = list of error messages (blocks save).
    warnings = list of warning messages (informational, does not block).
    All messages in Swedish for frontend display.

    New registrations set ``new_litter`` to check parent death dates. Historical edits and legacy calls use the default.

    ``include_parent_roles=False`` leaves out the identity/sex findings of
    ``validate_parent_roles`` so a caller can keep them blocking while treating
    the date findings differently; that caller must then call
    ``validate_parent_roles`` itself.
    """
    errors = []
    warnings = []
    today = date.today()

    breed_date_d = _to_date(breed_date) if breed_date else None
    birth_date_d = _to_date(birth_date) if birth_date else None

    if breed_date_d and breed_date_d > today:
        errors.append("Parningsdatum kan inte vara i framtiden.")

    if birth_date_d and birth_date_d > today:
        errors.append("Födelsedatum kan inte vara i framtiden.")

    if new_litter and birth_date_d:
        if mother and mother.death_date and mother.death_date < birth_date_d:
            errors.append(
                ParentDeathMessage(
                    f"Modern är registrerad som död den {sv_date(mother.death_date)}, före kullens födelse."
                )
            )
        if father and father.death_date and (birth_date_d - father.death_date).days > MAX_GESTATION_DAYS:
            errors.append(
                ParentDeathMessage(
                    f"Fadern är registrerad som död den {sv_date(father.death_date)}, "
                    f"mer än {MAX_GESTATION_DAYS} dagar före kullens födelse."
                )
            )

    # Check parent age at birth
    if birth_date_d:
        if mother and mother.breeding and mother.breeding.birth_date:
            mother_birth = _to_date(mother.breeding.birth_date)
            if birth_date_d < mother_birth:
                errors.append(
                    ParentBirthMessage("Födelsedatum kan inte vara före moderns födelsedatum.", "birth", "mother")
                )
            elif (birth_date_d - mother_birth).days < MIN_PARENT_AGE_DAYS:
                errors.append(f"Modern måste vara minst {MIN_PARENT_AGE_DAYS} dagar gammal vid kullens födelse.")
        if father and father.breeding and father.breeding.birth_date:
            father_birth = _to_date(father.breeding.birth_date)
            if birth_date_d < father_birth:
                errors.append(
                    ParentBirthMessage("Födelsedatum kan inte vara före faderns födelsedatum.", "birth", "father")
                )
            elif (birth_date_d - father_birth).days < MIN_PARENT_AGE_DAYS:
                errors.append(f"Fadern måste vara minst {MIN_PARENT_AGE_DAYS} dagar gammal vid kullens födelse.")

    # Check parent age at breeding
    if breed_date_d:
        if mother and mother.breeding and mother.breeding.birth_date:
            mother_birth = _to_date(mother.breeding.birth_date)
            if breed_date_d < mother_birth:
                errors.append(
                    ParentBirthMessage("Parningsdatum kan inte vara före moderns födelsedatum.", "mating", "mother")
                )
        if father and father.breeding and father.breeding.birth_date:
            father_birth = _to_date(father.breeding.birth_date)
            if breed_date_d < father_birth:
                errors.append(
                    ParentBirthMessage("Parningsdatum kan inte vara före faderns födelsedatum.", "mating", "father")
                )

    # Identity and sex validation (same findings, extracted so update_breeding
    # can keep them blocking while downgrading the date findings).
    if include_parent_roles:
        errors += validate_parent_roles(mother, father)

    # Fetch mother's breeding records once for all mother-related checks
    mother_breedings = []
    if mother and (birth_date_d or breed_date_d):
        query = Breeding.select().where(Breeding.mother == mother)
        if exclude_breeding_id:
            query = query.where(Breeding.id != exclude_breeding_id)
        mother_breedings = list(query)

    def in_other_herd(litter):
        if breeding_herd_id is None or litter.breeding_herd_id_id == breeding_herd_id:
            return ""
        other = litter.breeding_herd_id
        # a herd of another genebank stays unnamed: a report link reaches these texts
        same_bank = other.genebank_id == Herd.get_by_id(breeding_herd_id).genebank_id
        return f" i {other.herd if same_bank else 'en annan besättning'}"

    def birth_in_herd(litter):
        return f"{_to_date(litter.birth_date)}{in_other_herd(litter)}"

    # Overlapping birth check
    too_close = None
    if birth_date_d and mother:
        close_litter = next(
            (
                b
                for b in mother_breedings
                if b.birth_date and abs((birth_date_d - _to_date(b.birth_date)).days) < MIN_DAYS_BETWEEN_LITTERS
            ),
            None,
        )
        if close_litter:
            too_close = _to_date(close_litter.birth_date)
            errors.append(
                NearLitterMessage(
                    f"Honan har en kull som föddes {birth_in_herd(close_litter)}. "
                    f"Kullar av samma hona måste födas med minst {MIN_DAYS_BETWEEN_LITTERS} dagars mellanrum.",
                    close_litter,
                )
            )

    # Gestation window. Too short from a mating on the birth day of the litter too close is left out: that litter
    # says why, and the mating is the estimate put on her last birth day.
    if breed_date_d and birth_date_d:
        gestation = (birth_date_d - breed_date_d).days
        if (gestation < MIN_GESTATION_DAYS and breed_date_d != too_close) or gestation > MAX_GESTATION_DAYS:
            errors.append(
                f"Dräktighetsperioden måste vara mellan {MIN_GESTATION_DAYS} och "
                f"{MAX_GESTATION_DAYS} dagar (var {gestation} dagar)."
            )

    # Mating during gestation check
    if breed_date_d and mother:
        for b in mother_breedings:
            kindled = _to_date(b.birth_date) if b.birth_date else None
            if kindled and kindled <= breed_date_d:  # mated on the day she kindled, or later
                continue
            # Another birth of hers inside this litter's gestation, whatever that litter's mating date (it may have
            # none, or one more than 38 days before its birth); the one too close is told by the 26-day rule above.
            if kindled and birth_date_d and kindled < birth_date_d and kindled != too_close:
                errors.append(
                    f"Honan har en kull som föddes {birth_in_herd(b)}, efter parningen {breed_date_d}. "
                    f"Parningsdatumet kan tidigast vara {kindled}."
                )
                break
            if not b.breed_date:
                continue
            existing_breed = _to_date(b.breed_date)
            gestation_end = existing_breed + timedelta(days=MAX_GESTATION_DAYS)
            # A litter's pregnancy holds a mating alone (Ny parning) until its birth. Against a litter with its birth it
            # lasts MAX_GESTATION_DAYS, as an open mating's: one mated earlier and born later has the wrong dates, and
            # must not block edits and certificates of this one.
            if existing_breed <= breed_date_d and (breed_date_d <= gestation_end or (kindled and not birth_date_d)):
                # The seller's mating (#355): whoever bought the doe cannot see or remove it
                elsewhere = in_other_herd(b)
                remove = "be den besättningen ta bort den" if elsewhere else "ta bort den"
                errors.append(
                    f"Honan var dräktig från parningen {existing_breed} tills kullen föddes {kindled}. "
                    f"En ny parning kan tidigast vara {kindled}."
                    if kindled
                    else f"Honan har en parning {existing_breed}{elsewhere} utan registrerad födsel, som räknas som "
                    f"dräktighet till och med {gestation_end}. Kontrollera datumen. "
                    f"Blev parningen ingen kull, {remove} först."
                )
                break
            # A litter's own gestation holds no other mating of hers (#352). Only with the birth known: a mating
            # alone (Ny parning, the first step of + Ny kull) may be followed by a litter born before the next one.
            # A later litter's mating here is often the estimate put on it before this litter was registered; an
            # earlier litter's, its whole gestation inside this one, is told by the 26-day rule.
            if (
                birth_date_d
                and breed_date_d < existing_breed < birth_date_d
                and (kindled is None or kindled > birth_date_d)
            ):
                errors.append(
                    f"Kullen som föddes {birth_in_herd(b)} har parningen {existing_breed}, före den här kullens födsel "
                    f"{birth_date_d}. Ändra den kullens parningsdatum till {birth_date_d} eller senare först."
                    if kindled
                    else f"Honan har en parning {existing_breed:%Y-%m-%d}{in_other_herd(b)} inom dräktighetstiden"
                )
                break

    # --- Warnings (non-blocking) ---

    # Parent older than 5 years at birth
    if birth_date_d:
        if mother and mother.breeding and mother.breeding.birth_date:
            mother_birth = _to_date(mother.breeding.birth_date)
            if (birth_date_d - mother_birth).days > MAX_PARENT_AGE_WARNING_DAYS:
                warnings.append("Modern är över 5 år gammal vid kullens födelse")
        if father and father.breeding and father.breeding.birth_date:
            father_birth = _to_date(father.breeding.birth_date)
            if (birth_date_d - father_birth).days > MAX_PARENT_AGE_WARNING_DAYS:
                warnings.append("Fadern är över 5 år gammal vid kullens födelse")

    # More than 4 litters per year for same mother
    if birth_date_d and mother:
        year_start = date(birth_date_d.year, 1, 1)
        year_end = date(birth_date_d.year, 12, 31)
        same_year_count = sum(
            1 for b in mother_breedings if b.birth_date and year_start <= _to_date(b.birth_date) <= year_end
        )
        if same_year_count >= 4:
            warnings.append("Modern har redan 4 eller fler kullar detta år")

    # Litter size > 12
    if litter_size is not None and litter_size > 12:
        warnings.append("Ovanligt stor kull (över 12 ungar)")

    # Close inbreeding (parent-child or sibling pair)
    if mother and father:
        is_close_inbreeding = False
        mb = mother.breeding if mother.breeding_id else None
        fb = father.breeding if father.breeding_id else None

        # Parent-child: one is a parent of the other
        if mb and father.id in (mb.father_id, mb.mother_id):
            is_close_inbreeding = True
        if fb and mother.id in (fb.father_id, fb.mother_id):
            is_close_inbreeding = True

        # Siblings: same litter, full siblings, or half-siblings
        if mb and fb:
            if mother.breeding_id == father.breeding_id:
                is_close_inbreeding = True
            elif (
                mb.mother_id
                and mb.father_id
                and fb.mother_id
                and fb.father_id
                and mb.mother_id == fb.mother_id
                and mb.father_id == fb.father_id
            ):
                is_close_inbreeding = True
            elif (mb.mother_id and fb.mother_id and mb.mother_id == fb.mother_id) or (
                mb.father_id and fb.father_id and mb.father_id == fb.father_id
            ):
                is_close_inbreeding = True

        if is_close_inbreeding:
            warnings.append("Nära inavelsparning (förälder-avkomma eller syskonpar)")

    return errors, warnings


# User functions

# The roles that keep an account on the association's Google login. Viewer and the older owner do not count.
ROLE_LEVELS = ("admin", "matrikel_admin", "manager", "helper")
# Fixed in code for accounts with a role, never a setting that can be missing.
ROLE_HOSTED_DOMAIN = "gotlandskaninen.se"
ROLE_DOMAIN = "@" + ROLE_HOSTED_DOMAIN


def storable_google_email(email, hosted_domain):
    """
    A Google token's verified address as google_email may hold it: one on the association's domain only from a token
    whose hd is that domain, whatever auth.ini says, so google_email on the domain is always the proof
    has_role_google_login reads. "" when the token contradicts it (the domain's address, another hd or none): the
    stored address is cleared. None when the token has no verified address: the same identity keeps the stored one.
    """
    if on_role_domain(email) and hosted_domain != ROLE_HOSTED_DOMAIN:
        return ""
    return email


def holds_role(user, *, password_override=True):
    """A protected role. Only password sign-in in development and tests can opt out."""
    return not (password_override and settings.service.allow_role_password_login) and any(
        p.get("level") in ROLE_LEVELS for p in user.privileges
    )


def on_role_domain(email):
    """A verified Google address on the association's domain."""
    return bool(email) and email.lower().endswith(ROLE_DOMAIN)


def has_role_google_login(user):
    """
    A Google identity whose verified address is on the association's domain. The identity stores no address, so the
    address is google_email, which link_account, unlink_account and google_login_generation keep in step with it.
    """
    return (
        on_role_domain(user.google_email)
        and Authenticators.select().where((Authenticators.user == user.id) & (Authenticators.auth == "google")).exists()
    )


def add_user(form, user_uuid=None):
    """
    if the user identified by `user_uuid` has admin or manager rights, the new
    user described by `form` is added to the database.

    the given form should be a dictionary on the form:
    {
        email: <string value>
        password: <string value>
        validated?: <boolean>
    }
    and the response will be on the format:
        JSON: {
                status: 'unchanged' | 'updated' | 'created' | 'success' | 'error',
                message?: string,
                data: any
            }
    """
    user = fetch_user_info(user_uuid)
    if user is None or not (user.is_admin or user.is_manager):
        return {"status": "error", "message": "forbidden"}

    email = form.get("email", None)
    password = form.get("password", None)
    username = form.get("username", None)
    validated = form.get("validated", False)
    privileges = [
        {"level": "viewer", "genebank": 1},
        {"level": "viewer", "genebank": 2},
    ]
    if not email or not password:
        return {"status": "error", "message": "missing data"}

    with DATABASE.atomic():
        try:
            user = register_user(email, password, username, validated, privileges, adopt_existing=False)
        except AddressInUseError:
            return {"status": "error", "message": "already exists"}
    return {"status": "created", "data": user.id}


def register_user(
    email,
    password,
    username=None,
    validated=False,
    privileges=None,
    fullname=None,
    adopt_existing=True,
):
    """
    Creates a new user from an e-mail and password, returning the new user
    object. An account that already has this exact e-mail is returned instead,
    unless adopt_existing is False: then an account holding the address in any
    casing raises AddressInUseError, and the user returned is always the row
    this call inserted. New registrations serialize on the normalized address.
    """
    if privileges is None:
        privileges = []

    with DATABASE.atomic():
        if adopt_existing:
            user = User.select().where(User.email == email).first()
        else:
            _lock_available_account_email(email)
            user = None
        if user is None:
            user = User.create(
                email=email,
                uuid=uuid.uuid4().hex,
                username=username,
                fullname=fullname,
                validated=validated,
                privileges=privileges,
            )

    user = User.get_by_id(user.id)
    auth_log.info("Registered user id=%s", user.id)

    # If no password is provided, don't create an authenticator
    if not password:
        return user

    try:
        # If we have a password authenticator already, update it instead of creating a new.
        authenticator = (
            Authenticators.select().where((Authenticators.user == user.id) & (Authenticators.auth == "password")).get()
        )
        authenticator.auth_data = generate_password_hash(password)
    except DoesNotExist:
        authenticator = Authenticators(
            user=user.id,
            auth="password",
            auth_data=generate_password_hash(password),
        )
    with DATABASE.atomic():
        authenticator.save()

    return user


class InactiveAccountError(Exception):
    """Login attempt for a deactivated account (layer 1)."""


class AddressInUseError(Exception):
    """Account `user_id` already holds the requested address."""

    def __init__(self, user_id):
        super().__init__(user_id)
        self.user_id = user_id


def account_with_email(email, excluding=None):
    accounts = User.select(User.id).where(fn.LOWER(fn.BTRIM(User.email)) == email.strip().lower())
    if excluding is not None:
        accounts = accounts.where(User.id != excluding)
    return accounts.first()


def _lock_available_account_email(email, excluding=None):
    """Hold the normalized address through the caller's insert or update."""
    from utils.login_code import lock_addresses

    lock_addresses([email])
    taken = account_with_email(email, excluding)
    if taken:
        raise AddressInUseError(taken.id)


def authenticate_user(name, password):
    """
    Authenticates an email or username and password against the database.
    Returns (user, generation) for the authenticated user on success, or
    (None, None) on failure. The account's row is locked from reading its
    mark (login_generation) to checking the password, so a password change
    cannot fall between them.
    """
    if not name or not password:
        return None, None
    user_info = None
    try:
        with DATABASE.atomic():
            user_info = User.select().where((User.email == name) | (User.username == name)).for_update().get()
            if user_info and not user_info.is_active:
                auth_log.info("Login refused: inactive account id=%s", user_info.id)
                raise InactiveAccountError()
            if user_info:
                generation = login_generation(user_info.uuid)
                authenticator = (
                    Authenticators.select()
                    .where((Authenticators.auth == "password") & (Authenticators.user == user_info.id))
                    .get()
                )
                if check_password_hash(authenticator.auth_data, password):
                    return user_info, generation
    except DoesNotExist:
        # Perform password check regardless of username to prevent timing
        # attacks
        check_password_hash("This-always-fails", password)
    auth_log.info("Login failed: %s", f"user id={user_info.id}" if user_info else "unknown user")
    return None, None


def change_password(active_user, changed_user, form, session_stamps=None):
    """
    Changes password for user changed_user. Returns
    something that evaluates as True on success.

    A request passes the session it came through (session_stamps): one
    revoked while the request waited for the account's row changes nothing,
    as in link_account. An admin is asked no old password, also for her own.
    Anyone else changes only her own: another account's old password is
    never checked here, so it cannot be guessed outside the login's limit.
    """
    if not active_user or not changed_user or not form:
        logger.info("Bad call to change_password, somethings is missing)")
        return None
    if not active_user.is_admin and str(changed_user) != str(active_user.id):
        return None

    # The account's row, as a login takes it: the new password and the new mark (new_generation) are one change.
    with DATABASE.atomic():
        try:
            # never an account an erasure emptied (#190), also one emptied while this waited for the lock
            target = User.select(User.id, User.uuid).where((User.id == changed_user) & not_erased()).for_update().get()
        except DoesNotExist:
            return None
        if _revoked_meanwhile(target, session_stamps):
            return None

        if not active_user.is_admin:
            try:
                authenticator = (
                    Authenticators.select()
                    .where((Authenticators.user == changed_user) & (Authenticators.auth == "password"))
                    .get()
                )
                if not check_password_hash(authenticator.auth_data, form["oldpassword"]):
                    # Incorrect password supplied
                    return None
            except PeeweeException:
                # Non-users need a password set to change it. Fall out on any other
                # exception as well.
                return None

        try:
            # If we have a password authenticator already, update it instead of creating a new.
            authenticator = (
                Authenticators.select()
                .where((Authenticators.user == changed_user) & (Authenticators.auth == "password"))
                .get()
            )
            authenticator.auth_data = generate_password_hash(form["newpassword"])
        except DoesNotExist:
            authenticator = Authenticators(
                user=changed_user,
                auth="password",
                auth_data=generate_password_hash(form["password"]),
            )
        authenticator.save()
        new_generation(target.uuid)

    return True


def authenticate_with_credentials(method, ident):
    """
    Authenticates a user through an external authentication service.
    Returns the user info for the authenticated user on success, or None on
    failure.
    """
    if not method or not ident:
        return None
    try:
        with DATABASE.atomic():
            authenticator = (
                Authenticators.select()
                .where((Authenticators.auth == method) & (Authenticators.auth_data == ident))
                .get()
            )
        if authenticator:
            user_info = User.select().where(User.id == authenticator.user).get()

            if user_info:
                return user_info
    except DoesNotExist:
        pass

    return None


def _revoked_meanwhile(account, session_stamps):
    """A request made through a session (`session_stamps`, its stamps) that the session no longer holds for: it was
    revoked while the request waited for the locked `account`."""
    if session_stamps is None or session_holds(session_stamps):
        return False
    auth_log.warning("Refusing a change of user #%d from a session revoked meanwhile", account.id)
    return True


def link_account(user, method, ident, email=None, from_google_session=False, session_stamps=None):
    """
    Registers an account linked to an external authentication service. Returns
    something that evaluates as True on success.

    For Google, under the account's row lock (update_role takes it too):
    replacing an identity needs a session from Google, an account with a role
    takes only an identity whose verified address `email` is on the
    association's domain, and google_email follows the identity. Replacing
    one revokes the account's sessions (new_generation). The holder's own
    request passes its session (session_stamps), and a session revoked while
    the request waited for the lock changes nothing (session_holds).
    """
    if not method or not ident or not user:
        return None

    try:
        with DATABASE.atomic():
            # The account's row first, as unlink_account does, then the identity.
            account = User.select().where(User.id == user.id).for_update().get()
            # Beside the unique index, which nothing checks at start: two accounts never take one identity at once.
            DATABASE.execute_sql("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"authenticator:{method}:{ident}",))
            if _revoked_meanwhile(account, session_stamps):
                return None
            old = Authenticators.get_or_none((Authenticators.user == user.id) & (Authenticators.auth == method))
            switch = old is not None and old.auth_data != ident
            if method == "google" and switch and not from_google_session:
                auth_log.warning("Refusing to switch google from a password session for user #%d", user.id)
                return None
            if method == "google" and holds_role(account) and not on_role_domain(email):
                auth_log.warning("Refusing a Google identity outside the domain for user #%d, who has a role", user.id)
                return None
            taken = Authenticators.select().where(
                (Authenticators.auth == method) & (Authenticators.auth_data == ident) & (Authenticators.user != user.id)
            )
            if taken.exists():
                # Someone else has this identity registered, do not allow the same external identity
                # for multiple users
                return None
            # At most one identity for each method. The old one goes in the new
            # one's transaction: a link that fails, also on the unique index
            # when another account takes the identity at the same time, leaves
            # the account as it was.
            Authenticators.delete().where((Authenticators.user == user.id) & (Authenticators.auth == method)).execute()
            Authenticators.create(user=user.id, auth=method, auth_data=ident)
            # The same identity linked again without a verified address keeps its address; another never keeps it,
            # and a contradicted one ("", storable_google_email) goes.
            if method == "google" and (email is not None or old is None or switch):
                User.update(google_email=email or None).where(User.id == user.id).execute()
            if switch:
                new_generation(account.uuid)
        auth_log.info("Linked user id=%s to service %s", user.id, method)
        return user
    except PeeweeException as auth_except:
        auth_log.info("Link failed: user id=%s service %s: %s", user.id, method, type(auth_except).__name__)

    auth_log.info("Link failed: user id=%s service %s", user.id, method)
    return None


def unlink_account(user, method, session_stamps=None):
    """
    Removes any linked identities for method method. Return somethings that
    evaluates to false on failure. Never the account's last way to sign in:
    the legacy Google login does not adopt an existing account, so only an
    admin could let the holder back in. Never the Google identity of an
    account with a role (holds_role). A removal revokes the account's
    sessions (new_generation), and google_email goes with the Google identity.
    The holder's own request passes its session, as for link_account.
    """
    if not method or not user:
        return None
    try:
        with DATABASE.atomic():
            # The account's row is the lock: two unlinks of different methods wait for each other, and a role grant
            # (update_role) and an unlink wait for each other.
            account = User.select().where(User.id == user.id).for_update().get()
            if _revoked_meanwhile(account, session_stamps):
                return None
            if method == "google" and holds_role(account):
                auth_log.warning("Refusing to unlink google for user #%d, who has a role", user.id)
                return None
            others = Authenticators.select().where((Authenticators.user == user.id) & (Authenticators.auth != method))
            if not others.exists():
                auth_log.warning("Refusing to unlink %s, the last way to sign in, for user #%d", method, user.id)
                return None
            removed = (
                Authenticators.delete()
                .where((Authenticators.user == user.id) & (Authenticators.auth == method))
                .execute()
            )
            if removed and method == "google":
                User.update(google_email=None).where(User.id == user.id).execute()
            if removed:
                new_generation(account.uuid)

        if removed:
            auth_log.info("Unlinked user id=%s from service %s", user.id, method)
        return True
    except DoesNotExist:
        return None

    logger.info("Failed to unlink idenities for service %s user %d", method, user.id)
    return None


def linked_accounts(user):
    """
    Returns any linked methods for the given account.
    """
    if not user:
        return None
    try:
        with DATABASE.atomic():
            auths = Authenticators.select().where(
                (Authenticators.user == user.id) & (Authenticators.auth != "password")
            )

        return [x.auth for x in auths]
    except DoesNotExist:
        return None

    logger.info("Failed to list linked idenities for user %d", user.id)
    return None


def fetch_user_info(user_id):
    """
    Fetches user information for a given user id.

    Returns None for deactivated accounts (layer 3): this is the
    single session→User resolver — flask-login's user_loader AND legacy
    handlers like /api/user — so an inactive user's existing session
    stops resolving on their next request. No Redis purge needed.
    """
    try:
        with DATABASE.atomic():
            user = User.get(User.uuid == user_id)
    except DoesNotExist:
        return None
    if not user.is_active:
        return None
    return user


def get_users(user_uuid=None):
    """
    Returns all users that the logged in user has access to. This is all users
    for admin, all users except admin users for managers, and None for regular
    users.
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return None
    try:
        if not user.is_admin and not user.is_manager:
            return None
        with DATABASE.atomic():
            users = list(User.select())
        if not user.is_admin:
            users = [user for user in users if not user.is_admin]

        return [
            {
                "email": u.email,
                "name": u.username,
                "id": u.id,
                "fullname": u.fullname,
            }
            for u in users
        ]
    except DoesNotExist:
        return None


def get_active_users(minutes, user_uuid=None):
    """
    Returns a list of currently active users

    """
    user = fetch_user_info(user_uuid)
    time_ago = datetime.now() - timedelta(minutes=minutes)
    if user is None:
        return {"status": "error", "message": "Not logged in"}
    if not (user.is_admin or user.is_manager):
        return {"status": "error", "message": "Forbidden"}
    try:
        active_users = User.select().where(User.last_active >= time_ago)
    except DoesNotExist:
        return None
    return [
        {
            "username": user.username,
            "fullname": user.fullname,
            "last_active": user.last_active,
        }
        for user in active_users
    ]


def get_user(user_id, user_uuid=None):
    """
    Returns the user with id `user_id`, if the user identified by
    `user_uuid` has admin or manager privileges. Note that the user does not
    need manager privileges over any particular genebank or herd.
    Returns:
        JSON: {
                status: 'success' | 'error',
                message?: <error message>,
                data?: <user-data>
            }
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return {"status": "error", "message": "Not logged in"}
    if not (user.is_admin or user.is_manager):
        return {"status": "error", "message": "Forbidden"}
    try:
        with DATABASE.atomic():
            target = User.get(int(user_id))
    except DoesNotExist:
        return {"status": "error", "message": "Unknown user"}

    return {
        "status": "success",
        "data": {
            "id": target.id,
            "email": target.email,
            "username": target.username,
            "fullname": target.fullname,
            "validated": target.validated,
            "privileges": target.privileges,
        },
    }


def update_user(form, user_uuid=None):
    """
    Takes a role change description `form` and updates the user given by
    `form.id` with the values in `form`, and returns a status message.

    The input data should be formatted like:
        {id: <number>, email: <string>, validated: <boolean>}

    The return value will be formatted as:
        JSON: {
                status: 'unchanged' | 'updated' | 'created' | 'success' | 'error',
                message?: string,
            }
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return {"status": "error", "message": "not logged in"}

    # Check data
    if (
        not isinstance(form, dict)
        or not form.get("id", None)
        or not form.get("email", None)
        or form.get("validated") not in [True, False]
    ):
        return {"status": "error", "message": f"malformed request: {form}"}

    # Check permissions - allow users to update e-mail only
    if not (user.is_admin or user.is_manager) and (form.get("validated") or form.get("username")):
        return {"status": "error", "message": "forbidden"}

    # Self-service callers may only edit their own account.
    if not (user.is_admin or user.is_manager) and str(form["id"]) != str(user.id):
        return {"status": "error", "message": "forbidden"}

    # check target user. By primary key: User.get("t") is WHERE 't', the first row of the table.
    try:
        with DATABASE.atomic():
            target_user = User.get_by_id(form["id"])
    except (DoesNotExist, DataError):  # DataError: an id that is no number
        return {"status": "error", "message": "unknown user"}

    if target_user.id == user.id:
        # An admin's mark that the holder took the web course: the holder can
        # neither set nor clear it (the legacy frontend's "Ändra e-postadress"
        # sends validated: false, which locked the member out of it). Decided
        # on the row read, not on form["id"]: "007" and 7.0 are account 7 too.
        del form["validated"]

    # Managers never edit admin accounts (get_users hides them too); the
    # email is the password-login key, so that edit is a takeover.
    if not user.is_admin and target_user.is_admin and target_user.id != user.id:
        return {"status": "error", "message": "forbidden"}

    if any(is_pseudonym(form.get(field)) for field in ("email", "username")):
        return {"status": "error", "message": "email already in use"}

    try:
        changed = _save_user_fields(target_user, form, ("email", "username", "validated", "fullname"))
    except User.DoesNotExist:
        return {"status": "error", "message": "unknown user"}
    except AddressInUseError:
        return {"status": "error", "message": "email already in use"}
    return {"status": "updated" if changed else "unchanged"}


def _save_user_fields(user, fields, allowed):
    changed = {name: fields[name] for name in allowed if name in fields and fields[name] != getattr(user, name)}
    if not changed:
        return False
    with DATABASE.atomic():
        if "email" in changed and str(fields["email"]).strip():
            _lock_available_account_email(str(fields["email"]), excluding=user.id)
        # Only the changed fields, and only if the account survived since it was read.
        if not User.update(changed).where((User.id == user.id) & not_erased()).execute():
            raise User.DoesNotExist
    return True


_ALLOWED_LEVELS = ("admin", "matrikel_admin", "manager", "helper", "viewer", "owner")


def validate_privileges(privileges):
    """Validate a proposed _privileges list before writing to hbuser.

    Accepts a list of dicts. Each dict must match one of these shapes:

    - {"level": "admin"}
    - {"level": "matrikel_admin"}
    - {"level": "manager", "genebank": <int>}
    - {"level": "helper",  "genebank": <int>}
    - {"level": "viewer",  "genebank": <int>}
    - {"level": "owner",   "herd":     <int>}   # numeric Herd.id

    Rejects unknown level names, missing required keys, wrong value types
    (including string-encoded integers — the picker always submits real
    ints), and unexpected extra keys. Returns the validated list
    (normalised — level strings stripped of surrounding whitespace).
    Raises ValueError with a Swedish user-facing message on any failure.

    Applied to every WRITE to hbuser._privileges. Reads stay
    lenient — existing rows may have been written before this validator
    existed; a strict read would reject legacy shapes.
    """
    if not isinstance(privileges, list):
        raise ValueError(f"_privileges måste vara en lista, inte {type(privileges).__name__}.")
    validated = []
    for entry in privileges:
        if not isinstance(entry, dict):
            raise ValueError(f"Varje behörighetspost måste vara ett objekt, inte {type(entry).__name__}.")
        if "level" not in entry:
            raise ValueError("Behörighetsposten saknar 'level'.")

        level = entry["level"]
        if isinstance(level, str):
            level = level.strip()

        if level not in _ALLOWED_LEVELS:
            raise ValueError(f"Okänd nivå: {level!r}. Tillåtna: {', '.join(_ALLOWED_LEVELS)}.")

        extra_keys = set(entry.keys()) - {"level"}

        if level in ("admin", "matrikel_admin"):
            if extra_keys:
                raise ValueError(f"Nivå {level!r} får inte ha extra fält (fick {sorted(extra_keys)}).")
            validated.append({"level": level})

        elif level in ("manager", "helper", "viewer"):
            if "genebank" not in entry:
                raise ValueError(f"Nivå {level!r} kräver 'genebank'.")
            gb = entry["genebank"]
            # bool is a subclass of int in Python — exclude explicitly.
            if not isinstance(gb, int) or isinstance(gb, bool):
                raise ValueError(f"'genebank' måste vara heltal (fick {type(gb).__name__} {gb!r}).")
            unexpected = extra_keys - {"genebank"}
            if unexpected:
                raise ValueError(f"Nivå {level!r} har oväntade fält: {sorted(unexpected)}.")
            validated.append({"level": level, "genebank": gb})

        elif level == "owner":
            if "herd" not in entry:
                raise ValueError("Nivå 'owner' kräver 'herd'.")
            herd = entry["herd"]
            if not isinstance(herd, int) or isinstance(herd, bool):
                raise ValueError(f"'herd' måste vara heltal (Herd.id) (fick {type(herd).__name__} {herd!r}).")
            unexpected = extra_keys - {"herd"}
            if unexpected:
                raise ValueError(f"Nivå 'owner' har oväntade fält: {sorted(unexpected)}.")
            validated.append({"level": "owner", "herd": herd})

    return validated


def _lock_role_rows(target_user_id):
    """Acquire ALL row locks a role transaction needs in ONE
    ordered query — the target user plus every current admin — sorted
    ascending by id. Concurrent role transactions acquire locks in the
    same global order, so the second waits instead of deadlocking
    (no AB-BA cycle). Must run as the FIRST statement inside the
    caller's atomic(). Returns the locked User rows.
    """
    return list(
        User.select()
        .where((User.id == target_user_id) | (User._privileges.contains('{"level": "admin"}')))
        .order_by(User.id)  # global lock order — prevents AB-BA
        .for_update()
    )


def _count_current_admins(locked_rows, exclude_user_id=None):
    """Count admins among the ALREADY-LOCKED rows — no second query (a
    fresh SELECT could see rows the lock query did not cover).
    Only ACTIVE users count toward the invariant.
    """
    return sum(
        1
        for u in locked_rows
        if u.id != exclude_user_id and u.is_active and any(p.get("level") == "admin" for p in u.privileges)
    )


def _is_deadlock(exc):
    """SQLSTATE 40P01 detection through the peewee wrapper. psycopg2 sets
    .pgcode on the ORIGINAL exception; peewee re-raises its own
    OperationalError with the original chained (__cause__/__context__)."""
    for candidate in (exc, exc.__cause__, exc.__context__):
        if candidate is not None and getattr(candidate, "pgcode", None) == "40P01":
            return True
    return False


def set_account_active(u_id, active, actor_user_id=None):
    """
    Activate/deactivate an account.

    Guard order matters: the last-active-admin
    invariant is checked FIRST, inside the ordered-lock
    transaction — the only endpoint-reachable violation is the sole
    ACTIVE admin deactivating themselves, and it must surface as
    `last-admin`. The self-guard covers the remaining self case.

    Raises ValidationError("last-admin", ...) / ("self-deactivation", ...)
    on guard violation, ValueError("user-not-found") for unknown ids.
    """
    for attempt in (1, 2):  # Single 40P01 retry (belt)
        try:
            with DATABASE.atomic():
                # FIRST statement: ordered FOR UPDATE of target + all admins.
                locked = _lock_role_rows(u_id)
                target = next((u for u in locked if u.id == u_id), None)
                if target is None:
                    raise ValueError("user-not-found")
                if active and target.email == f"raderad-{target.id}":  # not_erased(), on the locked row
                    raise ValidationError("erased", "Kontots uppgifter är raderade, så kontot kan inte aktiveras.")
                if not active and _count_current_admins(locked, exclude_user_id=u_id) == 0:
                    raise ValidationError(
                        "last-admin",
                        "Kan inte inaktivera sista aktiva admin-kontot. Minst en aktiv admin måste finnas.",
                    )
                if not active and actor_user_id == u_id:
                    raise ValidationError(
                        "self-deactivation",
                        "Du kan inte inaktivera kontot du själv är inloggad med.",
                    )
                target.is_active = bool(active)
                target.save()
                if not active:
                    # Activating again never brings the sessions back.
                    new_generation(target.uuid)
                return {"id": target.id, "is_active": bool(target.is_active)}
        except OperationalError as exc:
            # SQLSTATE 40P01 (deadlock_detected) — rare re-ordering under
            # READ COMMITTED; retry once (belt), then surface. _is_deadlock
            # unwraps the peewee wrapper (pgcode lives on the chained
            # psycopg2 exception), matching update_role's retry.
            if attempt == 2 or not _is_deadlock(exc):
                raise


def _is_int_id(value):
    """A real integer id: bool is an int subclass, str/float ids are not ids."""
    return isinstance(value, int) and not isinstance(value, bool)


def _owner_refused(user_id, herd_id):
    """Checked only when the owner role is granted (existing owner roles stay): the reason the account may not own the
    herd, or None when it is linked to an active person in the herd's active membership.

    Locks: the caller (update_role) holds the account's row, and link_member_user and unlink_member_user lock that
    row too, so a link or unlink of this account waits for the grant. Ending a person or changing the membership's
    status locks only the membership, so it can still commit between this read and the grant. The membership is not
    locked here: update_role must take the account rows first, and taking the membership after them is the reverse
    of link_member_user's order (membership, then account), which could deadlock."""
    herd = Herd.get_or_none(Herd.id == int(herd_id))
    if herd is None:
        return ValidationError("herd-not-found", f"Besättningen med id {int(herd_id)} finns inte.", status=404)
    if herd.membership_id is None:
        return ValidationError(
            "herd-without-membership",
            "Besättningen är inte kopplad till något medlemskap. "
            "Koppla den i matrikeln innan du ger rollen besättningsägare.",
        )
    in_membership = (
        Member.select()
        .join(Membership)
        .where(
            Member.membership == herd.membership_id,
            Member.user == user_id,
            Member.end_date.is_null(True),
            Membership.membership_status == "active",
        )
        .exists()
    )
    if in_membership:
        return None
    return ValidationError(
        "owner-requires-person",
        "Rollen besättningsägare kan bara ges till ett konto som är kopplat till en person "
        "(huvudmedlem, familjemedlem eller skötare) i besättningens medlemskap, och medlemskapet måste vara aktivt. "
        "Koppla kontot till en person i medlemskapet först.",
    )


def update_role(operation, user_uuid=None, skip_role_check=False):
    """
    Takes a role change description `operation`, and returns a status message.

    The input data should be formatted like:
        {action: add | remove,
         role: owner | manager | helper | viewer | admin | matrikel_admin,
         user: <id>,
         herd | genebank: <id>
        }

    The return value will be formatted like:
        JSON: {
            status: 'unchanged' | 'updated' | 'created' | 'success' | 'error',
            message?: string,
            data?: any
        }

    Optionally takes a flag to skip role verification for system use.

    The target fetch, the last-admin
    invariant, and the _privileges write share ONE atomic() whose first
    statement is the ordered lock query (_lock_role_rows). Raises
    ValidationError("last-admin") — rendered by Flask as HTTP 409
    application/problem+json — if the write would leave zero ACTIVE
    admins. Single retry on SQLSTATE 40P01.
    """
    user = fetch_user_info(user_uuid)
    if user is None and not skip_role_check:
        return {"status": "error", "message": "not logged in"}

    # Check data
    valid = True
    message = "malformed request"
    if (
        not isinstance(operation, dict)
        or operation.get("action", {}) not in ["add", "remove"]
        or (not isinstance(operation.get("user", ""), int) and not operation.get("user", "").isdigit())
    ):
        valid = False
    elif (
        operation.get("role", {}) not in ["owner", "manager", "helper", "viewer", "admin", "matrikel_admin"]
        or (
            operation["role"] in ["manager", "helper", "viewer"]
            and not (operation.get("genebank") and _is_int_id(operation["genebank"]))
        )
        or (operation["role"] == "owner" and not (operation.get("herd") and _is_int_id(operation["herd"])))
    ):
        valid = False

    # Check permissions
    permitted = True
    if valid and operation["role"] in ("admin", "matrikel_admin"):
        # Global roles have no genebank scope, so a manager role or a genebank
        # named in the body must never authorize them.
        if not (skip_role_check or user.is_admin):
            permitted = False
            message = "forbidden"
    elif skip_role_check or user.is_manager:
        genebank = operation.get("genebank", None)
        # An owner grant is scoped by the herd's real genebank, never by one
        # named in the body. An unknown herd has no genebank, so only
        # an admin (or the system) may touch it, e.g. to clean up the entry.
        if valid and operation["role"] == "owner":
            herd = Herd.get_or_none(Herd.id == operation["herd"])
            genebank = herd.genebank_id if herd else None
        if not (skip_role_check or user.is_admin or (genebank is not None and genebank in user.is_manager)):
            permitted = False
            message = "forbidden"
    elif not user.is_admin:
        permitted = False
        message = "forbidden"

    if not valid or not permitted:
        return {"status": "error", "message": message}

    # Target fetch, last-admin invariant, and the
    # _privileges write all share ONE atomic() whose FIRST statement is
    # the ordered lock query. Single 40P01 retry as belt (rare
    # EvalPlanQual re-ordering under READ COMMITTED).
    target_id = int(operation["user"])
    target = "herd" if operation["role"] == "owner" else "genebank"

    for attempt in (1, 2):
        try:
            with DATABASE.atomic():
                # FIRST statement: ordered lock of target + all admins.
                locked = _lock_role_rows(target_id)
                target_user = next((u for u in locked if u.id == target_id), None)
                # not_erased(), on the locked row: an emptied account (#190, #250) takes no role
                if target_user is None or target_user.email == f"raderad-{target_user.id}":
                    return {"status": "error", "message": "unknown user"}

                if operation["action"] == "remove" and operation["role"] == "admin":
                    # Att ta bort admin-nivån tar bort VARJE identisk
                    # {"level": "admin"}-post, så målet är per definition
                    # inte admin efteråt — ingen "still admin?"-simulering
                    # behövs (en filtrerad omkontroll vore tautologiskt
                    # False). Räkna övriga aktiva admins
                    # direkt ur den låsta mängden.
                    if _count_current_admins(locked, exclude_user_id=target_user.id) == 0:
                        raise ValidationError(
                            "last-admin",
                            "Den sista administratörsrollen kan inte tas bort. Minst en administratör måste finnas.",
                        )

                # Existing role-write logic, INSIDE the same atomic() so the
                # locks are held until COMMIT.
                has_role = target_user.has_role(operation["role"], operation.get(target))
                updated = False
                if has_role and operation["action"] == "remove":
                    auth_log.info(
                        f"User:{user.id} UPDATE: Role remove on user: "
                        f"{target_user.id} removed: {operation['role']} "
                        f"target:{operation.get(target)}"
                    )
                    target_user.remove_role(operation["role"], operation.get(target))
                    updated = True
                elif not has_role and operation["action"] == "add":
                    # Not for the Google sign-in's herd attribute (skip_role_check): the person is linked after it.
                    if operation["role"] == "owner" and not skip_role_check:
                        if refused := _owner_refused(target_user.id, operation["herd"]):
                            raise refused
                    if (
                        operation["role"] in ROLE_LEVELS
                        and not settings.service.allow_role_password_login
                        and not has_role_google_login(target_user)
                    ):
                        raise ValidationError(
                            "google-required",
                            "En roll kan bara ges till ett konto som loggar in med föreningens Google-konto. "
                            "Kontot kopplar sitt Google-konto först.",
                        )
                    auth_log.info(
                        f"User:{user.id} UPDATE: Role added on user: "
                        f"{target_user.id} added: {operation['role']} "
                        f"target:{operation.get(target)}"
                    )
                    target_user.add_role(operation["role"], operation.get(target))
                    if operation["role"] in ROLE_LEVELS and not settings.service.allow_role_password_login:
                        # Every earlier session ends, also on the demo, which leaves production's sessions to it.
                        new_generation(target_user.uuid)
                    updated = True

            return {"status": "updated" if updated else "unchanged"}
        except OperationalError as exc:
            # SQLSTATE 40P01 (deadlock_detected): retry ONCE, then re-raise.
            # ValidationError is an HTTPException, not an OperationalError —
            # it propagates to Flask untouched (renders 409 problem+json).
            if attempt == 2 or not _is_deadlock(exc):
                raise


# Phase 17 — admin/manage helpers


def edit_genebank(gb, fields, actor):
    """
    Update allowed fields on `gb` in place (allow-list enforced in the
    route layer). The genebank audit trigger captures the change — no
    explicit audit call needed.

    `name` accepts a non-empty string.
    Returns the updated genebank as a plain dict.
    """
    for key, value in fields.items():
        if key == "name":
            if not isinstance(value, str) or not value.strip():
                raise ValueError("Fältet name måste vara en icke-tom sträng.")
            gb.name = value.strip()
    with DATABASE.atomic():
        gb.save(only=[Genebank.name])  # never the limits as they were when gb was read (#671)
    logger.info(f"User:{actor.id} edited genebank {gb.id}")
    return {"id": gb.id, "name": gb.name}


def invalid_privacy_field(fields):
    """
    Returns the first Herd `*_privacy` column in `fields` that holds anything
    but None or a privacy level, else None. Reads treat unknown values as
    'private'; writers use this to keep them out of the table.
    """
    for key, value in fields.items():
        if key.endswith("_privacy") and key in Herd._meta.fields and value not in (None, *PRIVACY_LEVELS):
            return key
    return None


# Editable herd metadata. The original design said "phone",
# but the live Herd model has mobile_phone + wire_phone (database.py:244,
# :246) and no phone column — the real columns are used here.
HERD_EDITABLE_FIELDS = {
    "name",
    "name_privacy",
    "physical_address",
    "email",
    "mobile_phone",
    "wire_phone",
    "www",
    "is_active",
    "contact",  # the contact rows of a compared herd (#117): apply_contact_patch
    "place_shown",  # what the form showed of wire_phone, www and location (#117): check_place_shown
}


def _herd_owner_map():
    """
    Map numeric Herd.id -> list of owning Users: one scan of hbuser for the
    owner roles, then one query for the main members and one for their herds.

    `_privileges` is a TEXT JSON column, so owner roles cannot be found
    in SQL. One scan of the small hbuser table (hundreds of rows)
    replaces the per-herd scans a naive join-substitute would do.

    A herd can have MULTIPLE owners (legacy parity — e.g. museum herds
    and shared family herds); lists are sorted by user id for stable
    output. The owners are those of User.owned_herd_ids: legacy owner
    roles plus the active main member of the herd's membership (#214),
    never a caretaker with a herd-access grant.
    """
    owners = {}
    for u in User.select().order_by(User.id):
        for p in u.privileges:
            if p.get("level") == "owner" and isinstance(p.get("herd"), int):
                owners.setdefault(p["herd"], []).append(u)
    mains = {}
    for person in (
        Member.select(Member.membership, User)
        .join(User)
        .switch(Member)
        .join(Membership)
        .where(
            (Member.role == "huvudmedlem") & Member.end_date.is_null(True) & (Membership.membership_status == "active")
        )
    ):
        mains.setdefault(person.membership_id, []).append(person.user)
    for herd in Herd.select(Herd.id, Herd.membership).where(Herd.membership.in_(list(mains))):
        herd_owners = owners.setdefault(herd.id, [])
        known = {u.id for u in herd_owners}
        herd_owners += [u for u in mains[herd.membership_id] if u.id not in known]
        herd_owners.sort(key=lambda u: u.id)
    return owners


def list_all_herds(user, *also, genebank_id=None, active=None, has_owner=None, search=None, page=1, page_size=50):
    """
    Adminpanel herd list: every genebank for admin, only the managed
    genebanks for a manager (#214). With `also` (the snapshot's user next to
    the session's), only the genebanks all of them may see. Joins genebank name +
    owner usernames. Sorted by genebank + the numeric part of the herd
    code (an earlier design said herd.name asc, but `name` is the CONTACT person
    and NULL/empty for hundreds of rows — that order made specific herds
    impossible to find across 25 pages). `search` matches herd code,
    herd name and contact name, case-insensitively. All Python-side
    filters run BEFORE pagination so `total` and page sizes stay correct.
    Returns {"herds": [...], "total": N, "page": ..., "page_size": ...}.
    """
    scope = None  # every genebank
    for u in (user, *also):
        if u.is_admin:
            continue
        if not u.is_manager:
            raise ValueError("manager-required")
        scope = set(u.is_manager) if scope is None else scope & set(u.is_manager)
    q = Herd.select(Herd, Genebank).join(Genebank)
    if scope is not None:
        q = q.where(Herd.genebank.in_(list(scope)))
    if genebank_id is not None:
        q = q.where(Herd.genebank == genebank_id)
    if active:
        q = q.where(Herd.is_active == True)  # noqa: E712
    elif active is not None:  # a NULL status shows as Inaktiv, so it is found here (#214)
        q = q.where((Herd.is_active == False) | Herd.is_active.is_null(True))  # noqa: E712
    # Materialise before slicing: herd is a small table (~1200 rows) and
    # the owner/search filters can only run Python-side (TEXT JSON).
    herds = list(q)
    contacts = herd_contacts(herds)

    def contact_name(h):  # the resolved name; an own name stays exactly as stored
        row = contacts[h.id].rows["name"]
        return h.name if row.source == "egen" else row.value

    # Natural sort: G2 before G10 before G1274 (lexicographic herd-code
    # sort would interleave them).
    herds.sort(key=lambda h: (h.genebank_id, int(re.sub(r"\D", "", h.herd) or 0), h.herd))
    owners = _herd_owner_map()
    if has_owner is not None:
        herds = [h for h in herds if (h.id in owners) == has_owner]
    words = search_words(search)
    if words:
        herds = [h for h in herds if every_word_in(words, h.herd, h.herd_name, contact_name(h))]
    total = len(herds)
    page = max(page, 1)
    page_size = min(max(page_size, 1), 200)
    start = (page - 1) * page_size
    rows = []
    for h in herds[start : start + page_size]:
        herd_owners = owners.get(h.id, [])
        rows.append(
            {
                "id": h.id,
                "herd": h.herd,
                "herd_name": h.herd_name,
                "name": contact_name(h),
                "is_active": bool(h.is_active),
                "genebank_id": h.genebank_id,
                "genebank_name": h.genebank.name,
                "owner_usernames": [o.username or o.fullname or o.email for o in herd_owners],
            }
        )
    return {"herds": rows, "total": total, "page": page, "page_size": page_size}


def get_herd_for_admin(user, herd):
    """
    Herd payload for the adminpanel — same shape whether the
    caller is admin or manager(gb).
    """
    herd_owners = _herd_owner_map().get(herd.id, [])
    contact = herd_contact(herd)
    value = {f: getattr(herd, f) if row.source == "egen" else row.value for f, row in contact.rows.items()}
    return {
        "id": herd.id,
        "herd": herd.herd,
        "herd_name": herd.herd_name,
        "name": value["name"],
        "name_privacy": herd.name_privacy,
        "physical_address": value["physical_address"],
        "email": value["email"],
        "mobile_phone": value["mobile_phone"],
        "wire_phone": herd.wire_phone,
        "www": herd.www,
        "is_active": bool(herd.is_active),
        "genebank_id": herd.genebank_id,
        "genebank_name": herd.genebank.name,
        "owners": [{"id": o.id, "username": o.username or o.email, "fullname": o.fullname} for o in herd_owners],
        "contact": contact_field(user, herd, contact, reader=True, private_access=True),
    }


def edit_herd(herd, fields, actor):
    """
    Update allowed fields on `herd` (allow-list enforced in the route
    layer via HERD_EDITABLE_FIELDS). The existing herd audit trigger
    captures the change — no explicit audit call.
    Returns the updated herd as get_herd_for_admin would.
    """
    bad = invalid_privacy_field(fields)
    if bad:
        raise ValueError(f"Fältet {bad} måste vara public, authenticated, private eller null.")
    contact, place_shown = fields.get("contact"), fields.get("place_shown")
    fields = {k: v for k, v in fields.items() if k not in ("contact", "place_shown")}
    with DATABASE.atomic():
        # One transaction, decided on the row under the membership and herd locks (#117); ContactConflict,
        # ContactForbidden and ValueError roll back the whole call.
        herd = lock_herd(herd.id)
        # Both the herd's genebank and the actor's roles may have changed since the route checked them.
        actor = User.get_or_none(User.id == actor.id)
        if actor is None or not actor.is_active or not (actor.is_admin or herd.genebank_id in (actor.is_manager or [])):
            raise PermissionError(f"Kräver manager(gb={herd.genebank_id}) eller admin.")
        check_flat_fields(herd, fields, contact)
        check_place_shown(herd, fields, place_shown, with_privacy=False)  # the admin form shows no privacy
        if contact is not None:
            apply_contact_patch(herd.id, contact, actor)
        # Only write fields whose value actually changed, and skip the UPDATE
        # entirely when nothing did — avoids a redundant full-row write. No explicit
        # type cast is needed: every HERD_EDITABLE_FIELDS value
        # already arrives correctly typed from the RSC action (JSON bool for
        # is_active, strings for the rest), so payload and column types match.
        changed = []
        for key, value in fields.items():
            if getattr(herd, key) != value:
                setattr(herd, key, value)
                changed.append(key)
        if changed:
            # only= : a full-row save would write the stale ownership columns back
            # over a membership/genebank change committed since the row was loaded.
            herd.save(only=changed)
        logger.info(f"User:{actor.id} edited herd {herd.id} via adminpanel")
        return get_herd_for_admin(actor, Herd.get_by_id(herd.id))  # read under the locks it was decided on


# Genebank functions


def get_colors():
    """
    Returns all legal colors for all genebanks, like:

    {<genebank>: [{id: <color-id>, name: <color-name>, comment: <color-comment>}, [...]],
     [...]
    }
    """
    with DATABASE.atomic():
        return {
            genebank.name: [
                {"id": color.id, "name": color.name, "comment": color.comment}
                for color in Color.select().where(Color.genebank == genebank).order_by(Color.id)
            ]
            for genebank in Genebank.select()
        }


def get_genebank(genebank_id, user_uuid=None):
    """
    Returns the information about the genebank given by `genebank_id` that is
    accessible to the user identified by `user_uuid`.
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return None

    return user.get_genebank(genebank_id)


def get_genebanks(user_uuid=None):
    """
    Returns all genebanks that are accessible to the user identified by
    `user_uuid`.
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return None

    data = []
    with DATABASE.atomic():
        for genebank in user.get_genebanks():
            genebank_data = genebank.short_info()
            data += [genebank_data]

    return data


# Herd functions


def herd_to_herdid(lookup_herd):
    """
    Returns the id of the herd with the given name.
    """
    with DATABASE.atomic():
        try:
            herd = Herd.get(Herd.herd == lookup_herd)
        except DoesNotExist:
            return None
        return herd.id


def get_herd(herd_id, user_uuid=None):
    """
    Returns information on the herd given by `herd_id`, including a list of all
    individuals belonging to that herd. The returned data is limited to the
    access permission of the user identified by `user_uuid`.
    Call outside a transaction to read from a dedicated snapshot.
    """
    try:
        data = None
        with snapshot_read():
            user = fetch_user_info(user_uuid)
            if user is None:
                return None
            herd = Herd.get(Herd.herd == herd_id)
            data = herd.filtered_dict(user)
            if "bank_account_number" in data:  # the account's revision, which the old app sends back with the herd
                data["bank_account_revision"] = support_account_revision(herd.membership_id)
            data["individuals"] = []
            if data["genebank"] not in user.accessible_genebanks:
                return None

            # Holder row per individual: void-filtered, shared order. No active
            # row: the origin herd holds it, like individual detail and the explorer.
            latest = latest_ht_per_individual().alias("latest_ht")
            individuals = (
                Individual.select(Individual)
                .join(latest, JOIN.LEFT_OUTER, on=((Individual.id == latest.c.i_id) & (latest.c.rank == 1)))
                .where(fn.COALESCE(latest.c.herd, Individual.origin_herd_id) == herd.id)
                .where(not_voided())
            )

            # Create a mapping of individual numbers to their data to deduplicate
            individual_map = {}
            for individual in individuals:
                if individual.number not in individual_map:
                    individual_map[individual.number] = individual

            # Convert to list and sort by number
            unique_individuals = sorted(individual_map.values(), key=lambda x: x.number)

            # Prefetch related data
            weights = Weight.select().where(Weight.individual.in_([i.id for i in unique_individuals]))
            bodyfats = Bodyfat.select().where(Bodyfat.individual.in_([i.id for i in unique_individuals]))

            # Create a mapping of individual IDs to their weights and bodyfats
            weight_map = {}
            bodyfat_map = {}

            for weight in weights:
                if weight.individual_id not in weight_map:
                    weight_map[weight.individual_id] = []
                weight_map[weight.individual_id].append(weight)

            for bodyfat in bodyfats:
                if bodyfat.individual_id not in bodyfat_map:
                    bodyfat_map[bodyfat.individual_id] = []
                bodyfat_map[bodyfat.individual_id].append(bodyfat)

            # Get all herd tracking entries for each individual
            tracking_map = {}
            for tracking in (
                HerdTracking.select(HerdTracking, Herd)
                .join(Herd)
                .where(HerdTracking.individual.in_([i.id for i in unique_individuals]), ht_not_voided())
                .order_by(*ht_order_desc())
            ):
                if tracking.individual_id not in tracking_map:
                    tracking_map[tracking.individual_id] = []
                tracking_map[tracking.individual_id].append(
                    {
                        "herd_id": tracking.herd.id,
                        "herd": tracking.herd.herd,
                        "herd_name": tracking.herd.herd_name,
                        "date": tracking.herd_tracking_date.strftime("%Y-%m-%d")
                        if tracking.herd_tracking_date
                        else None,
                        "kind": tracking.kind,
                    }
                )

            # Attach the data to each individual
            for individual in unique_individuals:
                individual.weight_set = weight_map.get(individual.id, [])
                individual.bodyfat_set = bodyfat_map.get(individual.id, [])
                individual.herd_tracking_set = tracking_map.get(individual.id, [])

            # updated_at is additive: the Kaniner tab versions the photo URL with it (as_dict strips it)
            data["individuals"] = [
                {**i.as_dict(), "updated_at": i.updated_at.isoformat() if i.updated_at else None}
                for i in unique_individuals
            ]
            return data
    except DoesNotExist:
        return data


def add_herd(form, user_uuid):
    """
    Adds a new herd, defined by `form`, into the database, if the given `user`
    has sufficient permissions to insert herds.
    The response will be on the format:
        JSON: {
                status: 'unchanged' | 'updated' | 'created' | 'success' | 'error',
                message?: string,
                data: any
            }
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return {"status": "error", "message": "Not logged in"}
    try:
        genebank_id = int(form["genebank"])
        if not (user.is_admin or (user.is_manager and genebank_id in user.is_manager)):
            return {"status": "error", "message": "Forbidden"}
    except (ValueError, KeyError):
        return {"status": "error", "message": "Invalid genebank ID"}

    with DATABASE.atomic():
        try:
            Herd.select().where(Herd.herd == form["herd"]).get()
            return {"status": "error", "message": "herd ID already exists"}
        except (DoesNotExist, KeyError):
            pass
        if "id" in form:
            del form["id"]
        form = {k: v for k, v in form.items() if k not in BANK_PRIVACY_FIELDS}  # fixed 'private', issue #33
        if any(_account_text(form.get(field)) for field in HERD_BANK_FIELDS):  # blanks: the old app's empty form
            message = "Kontot för stödet sparas på medlemskapet. Koppla besättningen till ett medlemskap först."
            return {"status": "error", "message": message}
        bad = invalid_privacy_field(form)
        if bad:
            return {"status": "error", "message": f"Invalid value for {bad}"}
        # Real columns only: Herd(**form) also took _pk, genebank_id and __data__, which let a
        # manager overwrite another genebank's herd. membership and the contact columns have their own paths (#117).
        # The bank columns stay empty: the account is the membership's (migration 58), and a new herd has none.
        locked = {"id", "contact_member", "contact_pending", "membership", *HERD_BANK_FIELDS}
        herd = Herd(**{k: v for k, v in form.items() if k in Herd._meta.fields and k not in locked})
        try:
            herd.save(force_insert=True)
        except IntegrityError:
            return {"status": "error", "message": "missing data"}
        logger.info(f"User:{user.id} Added herd: {herd.id}")
        return {"status": "success"}


def save_yearly_report(herd_id, form_data, user):
    try:
        # Validate herd exists and user has permission
        try:
            herd = Herd.get_by_id(herd_id)
            if not user.can_edit(herd.herd):
                return {
                    "status": "error",
                    "message": "You don't have permission to modify this herd",
                }
        except DoesNotExist:
            return {"status": "error", "message": "Invalid herd ID"}

        # Prepare the data
        report_data_json = json.dumps(form_data.get("data", {}))
        report_date = date.today()
        report_name = form_data.get("name", f"Yearly Report {report_date.year}")
        version = form_data.get("version", "1.0")
        report_round_id = form_data.get("report_round_id")
        report_year = form_data.get("report_year")

        # Validate report round
        if not report_round_id:
            return {"status": "error", "message": "Missing report round ID"}

        try:
            report_round = YearlyReportRound.get_by_id(report_round_id)

            # Validate report round is active
            if not (report_round.is_active or report_round.manually_activated):
                return {
                    "status": "error",
                    "message": "Report round is not active",
                }

            # Validate report year matches
            if report_round.report_year != report_year:
                return {
                    "status": "error",
                    "message": "Report year does not match report round year",
                }

            # Legacy closes for a genebank once v2 activated it for the year, whatever the round's flags say
            if (
                YearlyReportRoundGenebank.select()
                .where(
                    (YearlyReportRoundGenebank.round == report_round.id)
                    & (YearlyReportRoundGenebank.genebank == herd.genebank_id)
                )
                .exists()
            ):
                return {"status": "error", "message": "Årsrapporten för den här genbanken lämnas i nya Stamboken."}

            # Validate that no other report exists for this herd in this year
            existing_reports = (
                YearlyHerdReport.select()
                .join(YearlyReportRound)
                .where(
                    (YearlyHerdReport.herd == herd_id)
                    & (YearlyReportRound.report_year == report_year)
                    & (YearlyHerdReport.round != report_round_id)
                    & (YearlyHerdReport.status == "legacy")
                )
            )
            if existing_reports.exists():
                return {
                    "status": "error",
                    "message": (
                        f"A report for year {report_year} already exists for this herd in a different report round"
                    ),
                }

        except YearlyReportRound.DoesNotExist:
            return {"status": "error", "message": "Invalid report round ID"}

        # Check if a report already exists for this herd and round
        existing_report = (
            YearlyHerdReport.select()
            .where(
                (YearlyHerdReport.herd == herd_id)
                & (YearlyHerdReport.round == report_round_id)
                & (YearlyHerdReport.status == "legacy")
            )
            .first()
        )

        if existing_report:
            # Update the existing report
            existing_report.data = report_data_json
            existing_report.name = report_name
            existing_report.generated_by = user.id
            existing_report.version = version
            existing_report.round = report_round_id  # Update the round
            existing_report.publish = form_data.get("publish", existing_report.publish)
            existing_report.publish_tel = form_data.get("publish_tel", existing_report.publish_tel)
            existing_report.publish_email = form_data.get("publish_email", existing_report.publish_email)
            existing_report.publish_address = form_data.get("publish_address", existing_report.publish_address)
            existing_report.save()
            return {"status": "success", "message": "Report updated"}
        else:
            # Create a new report
            YearlyHerdReport.create(
                herd=herd_id,
                report_date=report_date,
                generated_by=user.id,
                name=report_name,
                data=report_data_json,
                version=version,
                round=report_round_id,  # Link to the report round
                publish=form_data.get("publish", False),
                publish_tel=form_data.get("publish_tel", False),
                publish_email=form_data.get("publish_email", False),
                publish_address=form_data.get("publish_address", False),
            )
            return {"status": "success", "message": "Report created"}
    except Exception as e:
        logger.error(f"Error saving yearly report: {e}")
        return {"status": "error", "message": "Failed to save report"}


def _account_text(value):
    return None if value is None else str(value).strip() or None


STALE_ACCOUNT = "Kontot för stödet har ändrats sedan sidan lästes in. Ladda om sidan och försök igen."


def support_account_revision(membership_id):
    """
    Bind the form to its membership and latest logged account change, including a correction or erasure.
    Migration 58 logs no change, so two untouched memberships still need distinct revisions.
    """
    if membership_id is None:
        return None
    latest = MatrikelAudit.select(fn.MAX(MatrikelAudit.id)).where(
        MatrikelAudit.membership == membership_id,
        MatrikelAudit.action.in_(("kontakt_andrad", "person_anonymized")),
        SQL("payload->'fields' ?| %s", (list(SUPPORT_ACCOUNT_FIELDS),)),
    )
    return f"{membership_id}:{latest.scalar() or 0}"


def _herd_account_change(herd, sent, user, revision=None):
    """
    The herd PATCH's bank fields `sent` as a change to the herd's membership (migration 58): (columns to write, None)
    or (None, the error answer). Call it under lock_herd, which locks the membership first.

    What the user is shown now (filtered_dict: the end and the bank, or nothing) sent back unchanged, or blank for
    what is not shown, is no change. Only admin, matrikel_admin, the genebank's manager and the main member of an
    active membership change the account (U2), and only by typing the whole number (at least four digits): another
    destination (same_destination) replaces the type, which the legacy form does not have, the number and the bank
    together; the same account written otherwise changes at most the bank. Anything else is refused: a blank never
    clears, a bank alone never changes, and a mask that is not the stored account's any more is a stale form, which
    must not write an old account back. A non-writer gets the same Forbidden for every value, so it never tells
    whether a guess was right (as legacy_contact_form). A herd without a membership has no account. A change needs
    `revision`, the support_account_revision the form read, to be the current one: a form read before another change
    or a correction, or one without a revision (read before migration 58, when the herd page showed the whole number,
    or the old yearly report's contact step), gets a reload message instead of writing back what it read.
    """
    if not sent:
        return None, None
    shown = herd.filtered_dict(user, with_contact=False)
    if all(_account_text(value) == _account_text(shown.get(field)) for field, value in sent.items()):
        return None, None
    main = (
        Member.select()
        .join(Membership)
        .where(
            Member.user == user.id,
            Member.membership == herd.membership_id,
            Member.role == "huvudmedlem",
            Member.end_date.is_null(True),
            Membership.membership_status == "active",
        )
    )
    manager = herd.genebank_id in (user.is_manager or ())
    if not (user.is_admin or user.is_matrikel_admin or manager or (herd.membership_id and main.exists())):
        return None, {"status": "error", "message": "Forbidden"}
    number = _account_text(sent.get("bank_account_number"))
    digits = re.sub(r"\D", "", number or "")
    if herd.membership_id is None or ACCOUNT_MASK[0] in (number or "") or len(digits) < 4:
        return None, {"status": "error", "message": "Invalid value for bank_account_number"}
    stored = Membership.get_by_id(herd.membership_id)
    if same_destination(stored.bank_account_number, stored.bank_account_type, number):
        changes = {"bank_name": _account_text(sent["bank_name"])} if "bank_name" in sent else {}
    else:  # another destination: type, number and bank together
        bank = _account_text(sent.get("bank_name"))
        changes = {"bank_account_type": None, "bank_account_number": number, "bank_name": bank}
    changes = {column: value for column, value in changes.items() if value != _account_text(getattr(stored, column))}
    if changes and revision != support_account_revision(herd.membership_id):
        return None, {"status": "error", "message": STALE_ACCOUNT}
    return changes or None, None


def update_herd(form, user_uuid, *, legacy=False):
    """
    Updates a herd, identified by `form.id`, by the values in `form`, if the
    given `user` has sufficient permissions to do so.

    One transaction, decided on the row under the membership and herd locks (#117); membership is never written.
    `legacy` is the old app's route: legacy_contact_form keeps a linked herd's contact fields. Otherwise (v2)
    `contact` goes to apply_contact_patch, flat contact fields are refused on a compared herd and a place field
    needs `place_shown` (check_place_shown);
    ContactConflict and ContactForbidden are raised for the route to answer, after the rollback.
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return {"status": "error", "message": "Not logged in"}
    try:
        with DATABASE.atomic():
            herd = lock_herd(form["id"])

            if not user.can_edit(herd.herd):
                return {"status": "error", "message": "Forbidden"}

            if user.is_admin and "genebank" in form and str(form["genebank"]) != str(herd.genebank_id):
                # The genebank rule (#484): the numbers start with the genebank's letter and the litters and rabbits
                # born here belong to it; the trigger guards the same, for what is not born here yet.
                born_here = Breeding.breeding_herd_id == herd.id
                if (
                    Breeding.select().where(born_here).exists()
                    or Individual.select().where(Individual.origin_herd == herd.id).exists()
                ):
                    return {
                        "status": "error",
                        "message": "Besättningen har kullar eller kaniner födda i den och kan inte byta genbank.",
                    }
            # Bank privacy is fixed at 'private' (issue #33): dropped before validation, so a bad
            # stored value echoed by the legacy SPA cannot block the save. Response unchanged.
            form = {k: v for k, v in form.items() if k not in BANK_PRIVACY_FIELDS}
            # The account is the membership's (migration 58): decided here, written with the herd below.
            sent = {f: form[f] for f in HERD_BANK_FIELDS if f in form}
            account, refusal = _herd_account_change(herd, sent, user, form.get("bank_account_revision"))
            if refusal:
                return refusal
            bad = invalid_privacy_field(form)
            if bad:
                return {"status": "error", "message": f"Invalid value for {bad}"}
            if legacy:
                form = legacy_contact_form(herd, form, user)
            else:
                contact = form.get("contact")
                check_flat_fields(herd, form, contact)
                check_place_shown(herd, form, form.get("place_shown"))
                if contact is not None:
                    apply_contact_patch(herd.id, contact, user)

            # Real columns only (hasattr also matches genebank_id, membership_id and
            # methods such as save). Identity columns are admin-only; the legacy SPA
            # echoes the whole herd object, so locked keys are dropped, not refused.
            # The contact and membership columns are written only by their own paths, never by a general call.
            locked = {"id", "contact_member", "contact_pending", "membership", *HERD_BANK_FIELDS} | (
                set() if user.is_admin else {"herd", "genebank"}
            )
            written = [key for key in form if key in Herd._meta.fields and key not in locked]
            for key in written:
                setattr(herd, key, form[key])
            if written:
                # only= : a full-row save would write the stale ownership columns back
                # over a membership/genebank change committed since the row was loaded.
                herd.save(only=written)
            if account:  # lock_herd holds the membership's lock; the log names the fields, never a value
                Membership.update(**account, updated_at=datetime.now()).where(
                    Membership.id == herd.membership_id
                ).execute()
                from utils.matrikel import write_matrikel_audit  # pylint: disable=import-outside-toplevel

                payload = {"fields": list(account), "source": "herd", "herd_id": herd.id}
                # the matrikel's one writer of its log: it also revokes an older account change waiting for the link
                write_matrikel_audit(user, "kontakt_andrad", herd.membership_id, payload)
        logger.info(f"User:{user.id} Updated herd: {herd.id}")
        return {"status": "updated"}
    except DoesNotExist:
        return {"status": "error", "message": "Unknown herd"}
    except ValueError as err:
        return {"status": "error", "message": str(err)}
    except ContactConflict as err:  # on the old app's route only lock_herd's (a herd linked meanwhile)
        if legacy:
            return {"status": "error", "message": str(err)}
        raise


# Individual functions
@number_assets.finishing
def update_origin_herd_ind(individual, new_herd, user):
    """
    Updates origin_herd + number for the individual and replaces its BIRTH row
    (void + new BIRTH in the new herd) — in one transaction.
    """
    old_number = individual.number
    with DATABASE.atomic():
        individual.origin_herd = new_herd
        individual.number = f"{new_herd.herd}-{number_suffix(individual.number)}"  # update_breeding checked it
        individual.save()
        replace_birth_row(individual, user, herd=new_herd, reason=BIRTH_HERD_CHANGED_REASON)
        if individual.number != old_number:
            number_assets.record(
                individual.id, old_number, individual.number, individual.digital_certificate is not None
            )


def get_individual(individual_id, user_uuid=None):
    """
    Returns information on a given individual id, if it's accessible to the user
    identified by `user_uuid`.
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return None
    try:
        with DATABASE.atomic():
            individual = Individual.select().where(Individual.number == individual_id).where(not_voided()).get()

        if individual and individual.current_herd.genebank.id in user.accessible_genebanks:
            return individual.as_dict()
        return None
    except DoesNotExist:
        return None


def _visible(individual, user):
    """get_individual's rule: not voided, and held in a genebank the user may see (an unknown holder: not seen)."""
    herd = individual.current_herd
    return not individual.voided and herd is not None and herd.genebank_id in user.accessible_genebanks


def number_lookup(number, user_uuid):
    """
    The number today of the rabbit `number` leads to (#484), for reading: get_individual and the write paths still
    answer an old number with 404. The rabbit that has the number today decides alone, a voided one too; else the
    last rabbit that had it. None when there is none, or the user may not see it.
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return None
    rabbit = Individual.get_or_none(Individual.number == number)
    if rabbit is None:
        last = IndividualFormerNumber.select().where(IndividualFormerNumber.number == number)
        last = last.order_by(IndividualFormerNumber.id.desc()).first()
        rabbit = last.individual if last is not None else None
    return rabbit.number if rabbit is not None and _visible(rabbit, user) else None


def former_numbers(rabbit, user_uuid):
    """
    The rabbit's numbers before today's, oldest first (#484). An old certificate may lead to one that another rabbit
    has or had: `other_rabbit` says so, and `other_number` is that rabbit's number today when the user may see it
    (the one holding it today, else the last one that had it).
    """
    user = fetch_user_info(user_uuid)
    F = IndividualFormerNumber
    numbers = [n for (n,) in F.select(F.number).where(F.individual == rabbit.id).order_by(F.id).tuples()]
    result = []
    for number in dict.fromkeys(n for n in numbers if n != rabbit.number):
        other = Individual.get_or_none(Individual.number == number)
        if other is None:
            last = F.select().where(F.number == number, F.individual != rabbit.id).order_by(F.id.desc()).first()
            other = last.individual if last is not None else None
        visible = other is not None and user is not None and _visible(other, user)
        result.append(
            {"number": number, "other_rabbit": other is not None, "other_number": other.number if visible else None}
        )
    return result


def certificate_number(cert):
    """
    The number a digital certificate was issued with, when the rabbit has another today (#484), or None: the first
    former number that changed after the issue. `until` is when the number changed, under the rabbit's lock, which
    the issue holds too; issued_at is the app's local time. A backfilled row's `until` is its transaction's start, a
    lower bound: a change that waited on the issue's lock may then hide the certificate's number.
    """
    for row in (
        IndividualFormerNumber.select()
        .where(IndividualFormerNumber.individual == cert.individual_id)
        .order_by(IndividualFormerNumber.id)
    ):
        if row.until.astimezone().replace(tzinfo=None) > cert.issued_at:
            return row.number if row.number != cert.individual.number else None
    return None


# Individual columns form_to_individual copies from a POST form. digital_certificate is not one:
# only issuance assigns it (IssueDigitalCertificate).
FORM_WRITABLE_FIELDS = (
    "origin_herd",
    "name",
    "certificate",
    "foot_ring",
    "number",
    "sex",
    "color",
    "color_note",
    "death_date",
    "death_note",
    "notes",
    "breeding",
    "eye_color",
    "claw_color",
    "belly_color",
    "hair_notes",
    "is_active",
    "has_photo",
    "butchered",
    "castration_date",
)


# Feel free to clean this up!
# pylint: disable=too-many-branches
def form_to_individual(form, user=None):
    """
    The rabbit a POST form describes (add_individual): the columns of FORM_WRITABLE_FIELDS, looked up
    as the write commands look them up (IR-13), unsaved and without a permission check. A rabbit that
    already has the number is returned with the values set but not saved, and add_individual refuses
    it (IR-58). Raises ValueError for an unknown value.
    """

    # check if the individual exists in the datbase
    with DATABASE.atomic():
        try:
            individual = Individual.get(Individual.number == form["number"])
        except DoesNotExist:
            individual = Individual()

    # If the form has an id - make sure that it points to the same individual as
    # the number.
    if "id" in form and form["id"] != individual.id:
        raise ValueError("Number can not be updated")

    # The write commands' lookups, in today's order, with the ValueError add_individual answers (IR-13).
    try:
        if "breeding" in form:
            form["breeding"] = known_litter(form["breeding"])
        if "color" in form and form["color"] is not None:
            # The rabbit's current herd, as the v2 create does: the form's herd for a new one.
            herd = individual.current_herd if individual.id else Herd.get_or_none(Herd.herd == form.get("herd"))
            if herd is None:
                raise IndividualRefused("Unknown color: no herd to look it up in")
            form["color"] = known_color(form["color"], herd.genebank_id)
        if "origin_herd" in form:
            form["origin_herd"] = known_origin_herd(form["origin_herd"]["herd"])
        for parent in ["mother", "father"]:
            if parent in form:
                form[parent] = known_parent(form[parent]["number"])
    except IndividualRefused as refused:
        raise ValueError(f"{refused}") from None

    # The paper number is a text column: decide on the text it is stored as. JSON 0 or false would pass the
    # first-certificate checks as "no certificate" and be stored as "0" or "False", a certificate.
    if form.get("certificate") is not None:
        form["certificate"] = str(form["certificate"])

    # Update the columns a form may write. An explicit allowlist, not vars(Individual): that also
    # holds voided/voided_at, id, updated_at and the FK id aliases (breeding_id, origin_herd_id,
    # color_id), which would bypass the checks on their canonical keys.
    for key in FORM_WRITABLE_FIELDS:
        if form.get(key, None) is not None:
            if key.endswith("date"):
                try:
                    datetime.strptime(form[key], "%Y-%m-%d")  # a malformed date is still a ValueError envelope
                    # IR-39, kept for now (Decision 3): a well-formed date on a new rabbit answers 500, as today.
                    raise RuntimeError(f"IR-39: {key} on a new rabbit")
                except TypeError:
                    setattr(individual, key, form[key])
            else:
                setattr(individual, key, form[key])

    return individual


def add_individual(form, user_uuid):
    """
    Adds a new individual, defined by `form`, into the database, if the given
    `user` has sufficient permissions to insert individuals into the herd
    specified in the form data.
    The response will be on the format:
        JSON: {
                status: 'unchanged' | 'updated' | 'created' | 'success' | 'error',
                message?: string,
                data: any
            }
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return {"status": "error", "message": "Not logged in"}
    try:
        with DATABASE.atomic():
            herd = Herd.get(Herd.herd == form["herd"])
    except DoesNotExist:
        return {
            "status": "error",
            "message": "Individual must have a valid herd",
        }

    if not user.can_edit(herd.herd):
        return {"status": "error", "message": "Forbidden"}
    try:  # one canonical id for the check, the lock and the write: the ORM would truncate 2.5 to 2
        breeding_id = canonical_breeding_id(form.get("breeding"))
    except ValueError as exception:
        return {"status": "error", "message": f"{exception}"}
    if breeding_id is not None:
        form["breeding"] = breeding_id

    # Take the breeding-row lock FOR UPDATE here in add_individual (below) and hold
    # it across mint + duplicate-check + insert + HerdTracking in ONE transaction, so
    # legacy create can't race roster promotion / renumber into a colliding number.
    # (next_individual_number is now a pure read — it no longer takes the lock itself.)
    with DATABASE.atomic() as txn:
        # A new rabbit joins a litter, and is born in a herd, of its own genebank only; the
        # litter under its lock. Not "a herd the user may edit": legacy registers a bought rabbit in
        # its breeder's litter.
        if breeding_id is not None:
            litter = Breeding.select().where(Breeding.id == breeding_id).for_update().first()
            if litter is not None and litter.breeding_herd_id.genebank_id != herd.genebank_id:
                return {"status": "error", "message": "Forbidden"}
        origin = form.get("origin_herd")
        origin_herd = Herd.get_or_none(Herd.herd == origin.get("herd")) if isinstance(origin, dict) else None
        if origin_herd is not None and origin_herd.genebank_id != herd.genebank_id:
            return {"status": "error", "message": "Forbidden"}
        if form.get("number", None) is None and "breeding" in form:
            # Lock the breeding row FIRST, holding it across mint→insert so the
            # minted number can't collide with a concurrent promote/renumber.
            try:
                Breeding.select().where(Breeding.id == form["breeding"]).for_update().get()
            except DoesNotExist:
                return {"status": "error", "message": "Breeding does not exist"}
            nextind = next_individual_number(
                herd=form["herd"],
                birth_date=form["birth_date"],
                breeding_event=form["breeding"],
            )
            logger.info(f"nextind is {nextind}")
            if nextind.get("status", None) == "success":
                form["number"] = nextind["number"]
            else:
                logger.error(f"Next in is not successfull: {nextind.get('message')}")
                return nextind

        if Individual.select().where(Individual.number == form["number"]).exists():
            return {
                "status": "error",
                "message": "Individual number already exists",
            }
        if form.get("certificate", None) is not None:
            if looks_like_date(form["certificate"]):  # #607
                return {"status": "error", "message": NOT_A_CERTIFICATE}
            if Individual.select().where(Individual.certificate == form["certificate"]).exists():
                return {
                    "status": "error",
                    "message": "Individual certificate already exists",
                }
        if breeding_id is not None and (refusal := _litter_number_refusal(form["number"], litter)):
            return refusal

        birth_date = form.get("birth_date", None)
        if birth_date is None:
            return {"status": "error", "message": "Birth date must be defined"}
        else:
            birth_date = validate_date(birth_date)

        try:
            individual = form_to_individual(form, user)
        except ValueError as exception:
            return {"status": "error", "message": f"{exception}"}
        # form_to_individual resolves the number again: a rabbit created (and voided) since the check above
        # would be updated in place, outside its litter's lock and the rules below.
        if individual.id is not None:
            return {"status": "error", "message": "Individual number already exists"}
        # A paper certificate on a new rabbit is a first certificate: the litter rules, under the litter lock
        # taken above, as on every other route that issues one.
        if individual.certificate and breeding_id is not None:
            try:
                validate_first_certificate(Breeding.get_by_id(breeding_id))
            except RosterAliveExceeds6w as exception:
                return {"status": "error", "message": f"{exception}", "must_mark_dead": exception.must_mark_dead}
            except ValueError as exception:
                return {"status": "error", "message": f"{exception}"}
        if "weights" in form:
            update_weights(individual, form["weights"])
        if "bodyfat" in form:
            update_bodyfat(individual, form["bodyfat"])

        if individual.certificate:  # a paper certificate on a new rabbit is its first certificate
            individual.certificate_date = datetime.now().date()
        individual.save()

        try:
            update_herdtracking_values(
                individual=individual,
                new_herd=individual.origin_herd,
                user_signature=user,
                tracking_date=birth_date,
                kind="BIRTH",
            )
        except ValueError as exception:
            # No Individual without its BIRTH row: undo the insert above, keep the legacy response.
            txn.rollback()
            return {"status": "error", "message": f"{exception}"}

        selling_date = form.get("selling_date", None)
        if selling_date is not None:
            selling_date = validate_date(selling_date)

        new_herd = herd
        if new_herd != individual.origin_herd:
            try:
                update_herdtracking_values(
                    individual=individual,
                    new_herd=new_herd,
                    user_signature=user,
                    tracking_date=datetime.utcnow() if not selling_date else selling_date,
                    kind="TRANSFER",
                )
            except ValueError as exception:
                raise exception

        return {
            "status": "success",
            "message": "Individual Created",
            "number": individual.number,
        }


def _litter_number_refusal(number, litter):
    """
    Legacy's minimal block: a number given for a litter must carry the litter's birth year
    and litter number; the choice between paper and Stamboken is made in v2. A litter without a litter number
    or birth date, or a number in another form, is checked for uniqueness only, as before.
    """
    parsed = parse_number(number)
    if litter is None or litter.birth_date is None or litter.litter_number is None or parsed is None:
        return None
    herd, year, litter_number, position = parsed
    if (year, litter_number) == (f"{litter.birth_date:%y}", litter.litter_number):
        return None
    right = f"{herd}-{litter.birth_date:%y}{litter.litter_number}{position}"
    return {"status": "error", "message": litter_mismatch(number, litter, right)}


def update_herdtracking_values(
    individual, new_herd, user_signature, tracking_date, kind, operation_id=None, notes=None
):
    """Legacy entry point, kept for its callers — delegates to the central writer."""
    return record_herd_tracking(individual, new_herd, tracking_date, kind, user_signature, operation_id, notes=notes)


# Legacy PATCH cannot carry a reason (ADR-0006): its admin genebank changes get this note.
LEGACY_GENEBANK_CHANGE_NOTE = "Genbanksbyte av admin via legacy"


@number_assets.finishing  # inside a caller's transaction, teardown_request finishes instead
def update_individual(
    form,
    user_uuid,
    issue_digital=False,
    genebank_change_reason=None,
    clear_nulls=False,
    buyer=None,
    legacy=False,
    herd_years=None,
):
    """
    Updates the individual `form["id"]` by the values in `form`, if the user identified by `user_uuid`
    may: translate (utils.individual_legacy) turns the form into write commands, which execute runs under
    the lock, and their refusals become today's responses. `issue_digital` (the certificate routes only,
    never a request field) assigns the next digital certificate number. `genebank_change_reason` is the
    required note for an admin's move into another genebank (legacy PATCH passes
    LEGACY_GENEBANK_CHANGE_NOTE, the v2 certificate routes the body's reason; the legacy certificate
    routes pass none, and their form drops herd). `clear_nulls` (v2) clears the death and castration
    fields sent as null. `buyer` (v2) is the buyer outside the association on a sale to GX1/MX1, which every
    caller requires except the legacy app's two routes (`legacy`), whose forms cannot send one. `herd_years`: the
    origin_move_herd_years a caller holding the rabbit's lock already locked first (None: read here).
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return {"status": "error", "message": "Not logged in"}

    if not user.can_edit(form["id"]):
        return {"status": "error", "message": "Forbidden"}
    form.pop("new_individual", None)  # an update is never a creation
    # Before translate keeps only the changed fields: null, 0, 1 and "false" would pass for "unchanged" or truthy.
    if "rex" in form and not isinstance(form["rex"], bool):
        return {"status": "error", "message": "rex must be true or false"}
    if "breeding" in form:  # one canonical id for the lock set and the write
        try:
            form["breeding"] = canonical_breeding_id(form["breeding"])
        except ValueError as exception:
            return {"status": "error", "message": f"{exception}"}
    if Individual.get(Individual.id == form["id"]).voided:
        return {"status": "error", "message": "Individual not found"}
    # A numbered litter that follows its single kit to another herd takes its next number there (#397).
    if herd_years is None:
        herd_years = origin_move_herd_years(form["id"], form.get("breeding"), form.get("origin_herd"))
    try:
        individual = execute(
            user,
            form["id"],
            lambda ctx: translate(
                form,
                ctx,
                issue_digital=issue_digital,
                clear_nulls=clear_nulls,
                genebank_change_reason=genebank_change_reason,
                buyer=buyer,
                legacy=legacy,
            ),
            target_breeding=form.get("breeding"),
            herd_years=herd_years,
        )
    except IndividualRefused as exc:
        return exc.envelope
    except HerdTrackingError as exc:
        # The transaction has rolled back: no partial Individual write is committed.
        logger.warning(f"Rejected update of individual {form.get('id')}:{form.get('number')}: {exc.detail}")
        return {
            "status": "error",
            "message": exc.detail,
            "problem_status": exc.status,
            "title": exc.title,
            "rows": exc.rows,
        }
    except GenebankMixed as exc:  # the database's guard at the commit execute made
        return genebank_mixed(str(exc))
    except Exception as e:
        if hasattr(e, "individual_stage"):  # today's checks before the lock: legacy 500, v2 400/500
            raise
        logger.error(f"Expetion in update individual {form.get('id')}, user: {user.id} exception: {type(e).__name__}")
        return {"status": "error", "message": "Kunde inte uppdatera individ."}
    return {
        "status": "success",
        "message": "Individual Updated",
        "digital_certificate": individual.digital_certificate,
    }


def get_individuals(genebank_id, user_uuid=None):
    """
    Returns all individuals for a given `genebank_id` that the user identified
    by `user_uuid` has access to.
    """
    user = fetch_user_info(user_uuid)
    if user is None or genebank_id not in user.accessible_genebanks:
        return None  # not logged in
    try:
        # Holder row per individual (void-filtered, shared order) plus life-sign date
        current_herd = latest_ht_per_individual().alias("current_herd")
        # count children for individuals. This can be done in two ways - total
        # number of children, or number of children that is available in the
        # database.

        # total_children = Breeding.select(fn.SUM(Breeding.litter_size)) \
        #                          .where((Breeding.father == Individual.id) |
        #                                 (Breeding.mother == Individual.id))

        # pylint: disable=invalid-name
        Children = Individual.alias()
        children_in_db = (
            Children.select(fn.COUNT(Children.id))
            .join(Breeding)
            .where((Breeding.father == Individual.id) | (Breeding.mother == Individual.id))
            .where(not_voided(Children))
        )

        # use the children in the database for the result
        children = children_in_db

        # pylint: disable=invalid-name
        Father = Individual.alias()
        Mother = Individual.alias()
        # Join all the needed tables
        g_query = (
            Individual.select(
                Individual,
                Breeding,
                Color.id.alias("color_id"),
                Color.name.alias("color_name"),
                Father.id.alias("father_id"),
                Father.name.alias("father_name"),
                Father.number.alias("father_number"),
                Mother.id.alias("mother_id"),
                Mother.name.alias("mother_name"),
                Mother.number.alias("mother_number"),
                current_herd.c.life_sign_date,
                Herd.id.alias("herd_id"),
                Herd.herd,
                Herd.herd_name,
                Herd.is_active.alias("herd_active"),
                Genebank.name.alias("genebank_name"),
                children.alias("children"),
            )
            .join(Breeding)
            .join(Father, JOIN.LEFT_OUTER, on=(Father.id == Breeding.father_id))
            .join(Mother, JOIN.LEFT_OUTER, on=(Mother.id == Breeding.mother_id))
            .join(Color, JOIN.LEFT_OUTER, on=(Individual.color_id == Color.id))
            # No active row: fall back to the origin herd, like individual detail and the explorer.
            .join(
                current_herd,
                JOIN.LEFT_OUTER,
                on=((Individual.id == current_herd.c.i_id) & (current_herd.c.rank == 1)),
            )
            .join(Herd, on=(Herd.id == fn.COALESCE(current_herd.c.herd, Individual.origin_herd_id)))
            .join(Genebank, on=(Herd.genebank == Genebank.id))
            .where(Genebank.id == genebank_id)
            .where(not_voided())
        )

        # individuals are considered invalid if they have no life sign (spec
        # 999.5) newer than the active window.
        max_report_time = (datetime.now() - timedelta(days=ACTIVE_WINDOW_DAYS)).date()

        with DATABASE.atomic():
            # return as a list of certain fields
            return [
                {
                    "id": i["id"],
                    "name": i["name"],
                    "certificate": (i["digital_certificate"] if i["certificate"] is None else i["certificate"]),
                    "digital_certificate": i["digital_certificate"],
                    "number": i["number"],
                    "sex": i["sex"],
                    "birth_date": (i["birth_date"].strftime("%Y-%m-%d") if i["birth_date"] else None),
                    "death_date": (i["death_date"].strftime("%Y-%m-%d") if i["death_date"] else None),
                    "death_note": i["death_note"],
                    "castration_date": i["castration_date"],
                    "litter_size": i["litter_size"],
                    "notes": i["notes"],
                    "color_note": i["color_note"],
                    "father": {
                        "id": i["father_id"],
                        "name": i["father_name"],
                        "number": i["father_number"],
                    },
                    "mother": {
                        "id": i["mother_id"],
                        "name": i["mother_name"],
                        "number": i["mother_number"],
                    },
                    "color": {"id": i["color_id"], "name": i["color_name"]},
                    "herd": {
                        "id": i["herd_id"],
                        "herd": i["herd"],
                        "herd_name": i["herd_name"],
                    },
                    "genebank": i["genebank_name"],
                    "herd_active": i["herd_active"],
                    "is_active": i["herd_active"]
                    and i["herd"] not in OUTSIDE_GENEBANK_HERDS
                    and (i["certificate"] or i["digital_certificate"])
                    and not i["death_date"]
                    and not i["death_note"]
                    and not i["castration_date"]
                    and latest_activity_date(i["life_sign_date"], i["certificate_date"]) is not None
                    and latest_activity_date(i["life_sign_date"], i["certificate_date"]) > max_report_time,
                    "alive": i["death_date"] is None and not i["death_note"],
                    "children": i["children"],
                }
                for i in g_query.dicts()
            ]
    except DoesNotExist:
        return []


def get_offspring(individual_id, user):
    """
    The litters and registered offspring of the rabbit with database id `individual_id` (#52). The caller has
    checked that `user` may see the rabbit; each offspring is listed and counted only if `user` may see it too, and
    the other parent is named only then. A litter in a genebank the user may not see is left out with its offspring.

    A litter is a breeding with a birth date or a registered offspring: a mating without a birth is none.
    Of a litter whose herd's breedings the user may not all see, only the rabbits with a certificate count, and not
    its size, as in the herd's litter list (`_outsider_view`). `born_count` is the sum for the `born_litter_count`
    litters whose size the user may read and that have one, None when no litter has.
    `status` is the explorer's, except "outside_genebank" for a living rabbit sold out of the genebank
    (the order of the genetics' `band_reason`: dead first).
    """
    mine = (Breeding.father == individual_id) | (Breeding.mother == individual_id)
    with_offspring = Individual.select(Individual.breeding).where(Individual.breeding.is_null(False), not_voided())
    litters = list(
        Breeding.select(Breeding, Herd)
        .join(Herd)
        .where(mine, Breeding.birth_date.is_null(False) | Breeding.id.in_(with_offspring))
        .where(Herd.genebank.in_(user.accessible_genebanks))
    )
    other_parent = {b.id: b.mother_id if b.father_id == individual_id else b.father_id for b in litters}
    others = Individual.select().where(Individual.id.in_(set(other_parent.values()) - {None}))
    named = {rabbit.id: {"number": rabbit.number, "name": rabbit.name} for rabbit in others if _visible(rabbit, user)}
    herds = {litter.breeding_herd_id.id: litter.breeding_herd_id for litter in litters}
    open_herds = {herd_id for herd_id, herd in herds.items() if _sees_all_breedings(user, herd)}
    open_litters = {litter.id for litter in litters if litter.breeding_herd_id.id in open_herds}
    current_herd = latest_ht_per_individual().alias("current_herd")
    rows = (
        Individual.select(
            Individual,
            Breeding.id.alias("litter_id"),
            Breeding.birth_date,
            current_herd.c.life_sign_date,
            Herd.herd,
            Herd.is_active.alias("herd_active"),
        )
        .join(Breeding)
        .join(
            current_herd,
            JOIN.LEFT_OUTER,
            on=((Individual.id == current_herd.c.i_id) & (current_herd.c.rank == 1)),
        )
        .join(Herd, on=(Herd.id == fn.COALESCE(current_herd.c.herd, Individual.origin_herd_id)))
        .where(Breeding.id.in_(list(other_parent)), not_voided(), Herd.genebank.in_(user.accessible_genebanks))
        .order_by(Breeding.birth_date, Breeding.id, Individual.number)
        .dicts()
    )
    max_report_time = (datetime.now() - timedelta(days=ACTIVE_WINDOW_DAYS)).date()
    offspring, counts = [], {"active": 0, "inactive": 0, "dead": 0, "outside_genebank": 0}
    for row in rows:
        if row["litter_id"] not in open_litters and not (row["certificate"] or row["digital_certificate"]):
            continue
        status = individual_death_status(row)
        group = "dead" if status else None
        if not status:
            outside = row["herd"] in OUTSIDE_GENEBANK_HERDS
            status = group = "outside_genebank" if outside else _derive_individual_status(row, max_report_time)
        counts[group] += 1
        offspring.append(
            {
                "number": row["number"],
                "name": row["name"],
                "sex": row["sex"],
                "birth_date": row["birth_date"].isoformat() if row["birth_date"] else None,
                "litter_id": row["litter_id"],
                "other_parent": named.get(other_parent[row["litter_id"]]),
                "status": status,
                "herd": row["herd"],
            }
        )

    seen = open_litters | {row["litter_id"] for row in offspring}
    sizes = [b.litter_size for b in litters if b.id in open_litters and b.litter_size is not None]
    return {
        "individual_id": individual_id,
        "litter_count": len(seen),
        "born_count": sum(sizes) if sizes or not seen else None,
        "born_litter_count": len(sizes),
        "offspring_count": len(offspring),
        "active_count": counts["active"],
        "inactive_count": counts["inactive"],
        "dead_count": counts["dead"],
        "outside_count": counts["outside_genebank"],
        "offspring": offspring,
    }


def individual_death_status(ind):
    """The v2 list's status for a dead or missing rabbit, or None for a living rabbit."""
    note = (ind.get("death_note") or "").lower()
    is_escaped = any(w in note for w in ("rymt", "rymde", "försvann", "stulen"))
    is_slaughtered = ind.get("butchered") or any(w in note for w in ("slakt", "kött"))
    is_euthanized = "avliv" in note
    alive = ind.get("death_date") is None and not ind.get("death_note")

    if ind.get("death_date"):
        if is_slaughtered:
            return "slaktad"
        if is_euthanized:
            return "avlivad"
        return "död"

    if not alive and is_escaped:
        return "försvunnen"
    if not alive and is_slaughtered:
        return "slaktad"
    if not alive and is_euthanized:
        return "avlivad"
    if not alive:
        return "död"
    return None


def _derive_individual_status(ind, max_report_time):
    if status := individual_death_status(ind):
        return status

    # Derive is_active (same logic as get_individuals)
    def as_date_val(value):
        if isinstance(value, date):
            return value
        if value is None:
            return None
        return datetime.strptime(str(value), "%Y-%m-%d").date()

    life_sign = latest_activity_date(as_date_val(ind.get("life_sign_date")), ind.get("certificate_date"))
    is_active = (
        ind.get("herd_active")
        and ind.get("herd") not in OUTSIDE_GENEBANK_HERDS
        and (ind.get("certificate") or ind.get("digital_certificate"))
        and not ind.get("castration_date")
        and life_sign is not None
        and life_sign > max_report_time
    )
    if not is_active:
        return "inactive"
    return "active"


def in_herd_during(herd, first, last):
    """The condition that an Individual was in `herd` some day from `first` to `last`."""
    rows = HerdTracking.select(HerdTracking.individual).where(ht_not_voided())
    # a row here during it, or the herd as holder on the first day
    during = rows.where(HerdTracking.herd == herd.id, HerdTracking.herd_tracking_date.between(first, last))
    ever_here = rows.where(HerdTracking.herd == herd.id)
    holder = latest_ht_per_individual(as_of=first).where(HerdTracking.individual.in_(ever_here)).alias("holder")
    held = Individual.alias()
    on_first = held.select(held.id).join(holder, on=((holder.c.i_id == held.id) & (holder.c.rank == 1)))
    on_first = on_first.where(holder.c.herd == herd.id)
    # no row by then: the origin herd holds it until its first row, as the commands' fallback
    tracked = rows.where(HerdTracking.individual == Individual.id, HerdTracking.herd_tracking_date <= first)
    untracked = (Individual.origin_herd == herd.id) & ~fn.EXISTS(tracked)
    return Individual.id.in_(during) | Individual.id.in_(on_first) | untracked


def get_paginated_individuals(
    user_uuid,
    page=1,
    per_page=50,
    sort="name",
    order="asc",
    genebank_id=None,
    search=None,
    status=None,
    sex=None,
    herd_id=None,
    include_historical=False,
    rex=False,
    parents=False,
):
    """
    Returns paginated individuals with filtering, sorting, and search.
    For the Next.js Rabbit Explorer.

    `parents` (#875), with `herd_id`: the choices for a litter's mother or father, the herd's own active ones first.
    Without `search` only those and the rabbits that were in the herd since last year began; the rest are searched for.
    """
    # Clamp per_page and page before any early returns so response metadata is always valid
    per_page = min(per_page, 200)
    if per_page < 1:
        per_page = 50
    if page < 1:
        page = 1

    user = fetch_user_info(user_uuid)
    if user is None:
        return None

    accessible = user.accessible_genebanks
    if not accessible:
        return {"items": [], "total_count": 0, "page": page, "per_page": per_page, "total_pages": 0}

    try:
        # Holder row per individual (DISTINCT ON, PostgreSQL) — void-filtered, in the herd-tracking order.
        current_herd = latest_ht_per_individual(distinct_on=True).alias("current_herd")

        # Core query: JOINs needed for filtering + access control.
        # LEFT OUTER JOINs ensure individuals without Breeding or HerdTracking
        # are still included — Individual.breeding is nullable and not all
        # rabbits have herd-tracking history.
        core_query = (
            Individual.select(
                Individual.id,
                Individual.name,
                Individual.number,
                Individual.sex,
                Individual.certificate,
                Individual.digital_certificate,
                Individual.death_date,
                Individual.death_note,
                Individual.is_active,
                Individual.has_photo,
                Individual.butchered,
                Individual.castration_date,
                Individual.certificate_date,
                Breeding.birth_date,
                current_herd.c.life_sign_date,
                Herd.herd,
                Herd.is_active.alias("herd_active"),
            )
            .join(Breeding, JOIN.LEFT_OUTER)
            .switch(Individual)
            .join(current_herd, JOIN.LEFT_OUTER, on=(Individual.id == current_herd.c.i_id))
            .join(
                Herd,
                on=(Herd.id == fn.COALESCE(current_herd.c.herd, Individual.origin_herd_id)),
            )
            .join(Genebank, on=(Herd.genebank == Genebank.id))
            .where(Genebank.id.in_(accessible))
            .where(not_voided())
        )

        # --- Filters (applied to core_query so count skips parent/color JOINs) ---

        # Genebank filter
        if genebank_id is not None:
            if genebank_id not in accessible:
                return {"items": [], "total_count": 0, "page": page, "per_page": per_page, "total_pages": 0}
            core_query = core_query.where(Genebank.id == genebank_id)

        # Search filter (partial, case-insensitive)
        if search:
            # a whole former number finds its rabbit too, once (#484)
            had = IndividualFormerNumber.select(IndividualFormerNumber.individual).where(
                fn.LOWER(IndividualFormerNumber.number) == search.strip().lower()
            )
            core_query = core_query.where(
                (fn.LOWER(Individual.name).contains(search.lower()))
                | (fn.LOWER(Individual.number).contains(search.lower()))
                | Individual.id.in_(had)
            )

        # Sex filter
        if sex:
            core_query = core_query.where(Individual.sex == sex)

        # Rex filter: only rex-coated rabbits; False means no filter
        if rex:
            core_query = core_query.where(Individual.rex == True)  # noqa: E712

        # Status filter
        max_report_time = (datetime.now() - timedelta(days=ACTIVE_WINDOW_DAYS)).date()

        alive_cond = Individual.death_date.is_null() & (Individual.death_note.is_null() | (Individual.death_note == ""))
        # Truthy certificate: non-NULL and non-empty (matches Python truthiness)
        has_certificate = (
            Individual.certificate.is_null(False) & (Individual.certificate != "")
        ) | Individual.digital_certificate.is_null(False)
        active_cond = (
            alive_cond
            & (Herd.is_active == True)  # noqa: E712
            & has_certificate
            & Individual.castration_date.is_null()
            & Herd.herd.not_in(OUTSIDE_GENEBANK_HERDS)
            & ((current_herd.c.life_sign_date > max_report_time) | (Individual.certificate_date > max_report_time))
        )

        if status:
            not_alive_cond = Individual.death_date.is_null(False) | (
                Individual.death_note.is_null(False) & (Individual.death_note != "")
            )
            note_lower = fn.LOWER(fn.COALESCE(Individual.death_note, ""))

            # Shared death-note keyword conditions (used by multiple status branches)
            slaughtered = (
                (Individual.butchered == True)  # noqa: E712
                | note_lower.contains("slakt")
                | note_lower.contains("kött")
            )
            escaped = (
                note_lower.contains("rymt")
                | note_lower.contains("rymde")
                | note_lower.contains("försvann")
                | note_lower.contains("stulen")
            )
            euthanized = note_lower.contains("avliv")

            if status == "active":
                core_query = core_query.where(active_cond)
            elif status == "inactive":
                core_query = core_query.where(alive_cond)
                core_query = core_query.where(
                    (Herd.is_active == False)  # noqa: E712
                    | Herd.is_active.is_null()
                    | ~has_certificate
                    | Individual.castration_date.is_null(False)
                    | Herd.herd.in_(OUTSIDE_GENEBANK_HERDS)
                    | (
                        (current_herd.c.life_sign_date.is_null() | (current_herd.c.life_sign_date <= max_report_time))
                        & (Individual.certificate_date.is_null() | (Individual.certificate_date <= max_report_time))
                    )
                )
            elif status == "slaktad":
                core_query = core_query.where(
                    (Individual.death_date.is_null(False) & slaughtered)
                    | (Individual.death_date.is_null() & not_alive_cond & slaughtered & ~escaped)
                )
            elif status == "avlivad":
                core_query = core_query.where(
                    (Individual.death_date.is_null(False) & ~slaughtered & euthanized)
                    | (Individual.death_date.is_null() & not_alive_cond & euthanized & ~escaped & ~slaughtered)
                )
            elif status == "försvunnen":
                core_query = core_query.where(Individual.death_date.is_null() & not_alive_cond & escaped)
            elif status in ("dead", "död"):
                core_query = core_query.where(
                    (Individual.death_date.is_null(False) & ~slaughtered & ~euthanized)
                    | (Individual.death_date.is_null() & not_alive_cond & ~escaped & ~slaughtered & ~euthanized)
                )

        # Historical herd filter
        if herd_id and include_historical:
            try:
                target_herd = Herd.get(Herd.herd == herd_id)
                historical_ids = (
                    HerdTracking.select(HerdTracking.individual)
                    .where(HerdTracking.herd == target_herd.id, ht_not_voided())
                    .distinct()
                )
                been_here = Individual.id.in_(historical_ids)
                if parents:  # the origin herd holds a rabbit without a row of its own there (#875)
                    been_here |= Individual.origin_herd == target_herd.id
                core_query = core_query.where(been_here)
            except DoesNotExist:
                pass

        active_here = (Herd.herd == herd_id) & active_cond
        home = Herd.get_or_none(Herd.herd == herd_id) if parents and herd_id else None
        if home and genebank_id not in (None, home.genebank_id):
            home = None  # the trial mating's other genebank: the herd has no rabbits there
        if home and not search:
            first = date(date.today().year - 1, 1, 1)
            since = first - timedelta(days=1)  # the annual report attests on 31 December
            litters = Breeding.alias()
            bred = [
                Individual.id.in_(litters.select(parent).where(litters.birth_date >= first))
                for parent in (litters.mother, litters.father)
            ]
            seen = (current_herd.c.life_sign_date >= since) | (Individual.certificate_date >= since)
            seen |= bred[0] | bred[1] | (Breeding.birth_date >= first)
            lived = (Individual.death_date >= first) | (Individual.death_date.is_null() & seen)
            core_query = core_query.where(active_here | (in_herd_during(home, first, date.today()) & lived))

        # --- Full query: extend core with parent/color JOINs for response data ---
        Mother = Individual.alias()
        Father = Individual.alias()
        query = (
            core_query.select_extend(
                Breeding.litter_size,
                Breeding.litter_size6w,
                Color.name.alias("color_name"),
                Mother.number.alias("mother_number"),
                Mother.name.alias("mother_name"),
                Father.number.alias("father_number"),
                Father.name.alias("father_name"),
            )
            .switch(Breeding)
            .join(Mother, JOIN.LEFT_OUTER, on=(Breeding.mother == Mother.id))
            .switch(Breeding)
            .join(Father, JOIN.LEFT_OUTER, on=(Breeding.father == Father.id))
            .switch(Individual)
            .join(Color, JOIN.LEFT_OUTER, on=(Individual.color_id == Color.id))
        )

        # Sorting (with deterministic tiebreaker to prevent page drift)
        # TRIM + Swedish collation: ignore leading spaces, Å/Ä/Ö sort after Z
        name_sort = fn.TRIM(Individual.name).collate('"sv-SE-x-icu"')
        sort_columns = {
            "name": name_sort,
            "birth_date": Breeding.birth_date,
            "number": Individual.number,
        }
        sort_col = sort_columns.get(sort, name_sort)
        if order == "desc":
            # Postgres puts NULLs first on DESC; keep rows without a value last
            sort_col = sort_col.desc(nulls="LAST")

        # When herd_id is specified, sort own-herd individuals first; parents always the active ones
        if herd_id or parents:
            herd_priority = Case(Herd.herd, [(herd_id, Value(0))], Value(1))
            if parents:
                others = [] if home and not search else [(active_cond, Value(1)), (Herd.herd == herd_id, Value(2))]
                herd_priority = Case(None, [(active_here, Value(0)), *others], Value(3))
            query = query.order_by(herd_priority, sort_col, Individual.id)
        else:
            query = query.order_by(sort_col, Individual.id)

        with DATABASE.atomic():
            total_count = core_query.count()
            total_pages = math.ceil(total_count / per_page) if total_count > 0 else 0

            items = []
            for i in query.paginate(page, per_page).dicts():
                status_val = _derive_individual_status(i, max_report_time)
                items.append(
                    {
                        "number": i["number"],
                        "name": i["name"].strip() if i["name"] else None,
                        "sex": i["sex"],
                        "birth_date": i["birth_date"].strftime("%Y-%m-%d") if i["birth_date"] else None,
                        "status": status_val,
                        "herd": i["herd"],
                        "color": i["color_name"],
                        "has_photo": bool(i["has_photo"]),
                        "litter_size": i.get("litter_size"),
                        "litter_size6w": i.get("litter_size6w"),
                        "mother_number": i.get("mother_number"),
                        "mother_name": i.get("mother_name"),
                        "father_number": i.get("father_number"),
                        "father_name": i.get("father_name"),
                    }
                )

            return {
                "items": items,
                "total_count": total_count,
                "page": page,
                "per_page": per_page,
                "total_pages": total_pages,
                # the list is one herd's own: a rabbit in another herd has left it
                **({"herd_list": bool(home and not search)} if parents else {}),
            }
    except DoesNotExist:
        return {"items": [], "total_count": 0, "page": page, "per_page": per_page, "total_pages": 0}


def work_list_details(numbers, genebanks):
    """Name, sex, birth date and current herd per individual number, in the explorer's form.

    For the genetics work list. Read per request, never memoized with the priorities: a sale moves
    the rabbit without changing the pedigree. Left out: a number the database no longer has, and a
    rabbit whose current herd is outside `genebanks`, the user's accessible genebanks, by the rule of
    the individual's own page (get_individual), which a move to the other genebank closes.
    """
    if not numbers:
        return {}
    wanted = Individual.select(Individual.id).where(Individual.number.in_(numbers))
    holder = latest_ht_per_individual().where(HerdTracking.individual.in_(wanted)).alias("holder")
    rows = (
        Individual.select(Individual.number, Individual.name, Individual.sex, Breeding.birth_date, Herd.herd)
        .join(Breeding, JOIN.LEFT_OUTER, on=(Individual.breeding == Breeding.id))
        .switch(Individual)
        .join(holder, JOIN.LEFT_OUTER, on=((holder.c.i_id == Individual.id) & (holder.c.rank == 1)))
        .join(Herd, on=(Herd.id == fn.COALESCE(holder.c.herd, Individual.origin_herd_id)))
        .where(Individual.number.in_(numbers), not_voided(), Herd.genebank.in_(list(genebanks)))
        .dicts()
    )
    return {
        r["number"]: {
            "name": r["name"].strip() if r["name"] else None,
            "sex": r["sex"],
            "birth_date": r["birth_date"].strftime("%Y-%m-%d") if r["birth_date"] else None,
            "herd": r["herd"],
        }
        for r in rows
    }


def get_all_genebanks():
    """
    Returns a list of all genebanks.
    """
    query = Genebank().select()

    # Using a list comprehension here will turn the iterator into a list
    return [g for g in query.execute()]  # pylint: disable=unnecessary-comprehension


def get_all_individuals():
    """
    Returns the neccessary information about all individuals for computing genetic coefficients.

    :return: A list of dictionaries containing genetic features of the individuals
    :rtype: list(dict)
    """
    try:
        individuals_dict = []
        with DATABASE.atomic():
            for data in Individual.select(Individual, Breeding).join(Breeding).where(not_voided()).dicts():
                ind = dict()
                ind["id"] = str(data["id"])
                ind["father"] = str(data["father"]) if (data["father"] and data["mother"]) else "0"
                ind["mother"] = str(data["mother"]) if (data["mother"] and data["father"]) else "0"
                ind["sex"] = "M" if data["sex"] == "male" else "F"
                ind["phenotype"] = str(data["color"]) if data["color"] else "0"
                individuals_dict.append(ind)
            return individuals_dict
    except DoesNotExist:
        return []


# Breeding and birth functions


# What another member may not read about a herd's litters (#594): the matings and the unregistered kits
_HIDDEN_FROM_OUTSIDERS = (
    "breed_date",
    "breed_notes",
    "birth_notes",
    "litter_size",
    "litter_size6w",
    "litter_size6w_preliminary",
)


def _sees_all_breedings(user, herd):
    """The herd's own users, its genebank's manager and helper, and admin."""
    staff = [*(user.is_manager or []), *(user.is_helper or [])]
    return user.is_admin or herd.genebank_id in staff or herd.id in user.effective_herd_ids()


def _outsider_view(breeding):
    """A litter as another member reads it: same keys (ADR-0006), matings and notes blank."""
    return {**breeding, **dict.fromkeys(_HIDDEN_FROM_OUTSIDERS)}


def _has_registered_rabbit(breeding_id):
    rabbits = Individual.select().where(Individual.breeding_id == breeding_id).where(not_voided())
    return any(rabbit.certificate or rabbit.digital_certificate for rabbit in rabbits)


def get_breeding_event(breed_id, user_uuid, as_reader=False):
    """
    Returns a list of all breeding events given by `herd_id`.
    `as_reader` gives another member the view of #594; the v2 routes read the whole row and check permission themselves.
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return []

    try:
        with DATABASE.atomic():
            breed = Breeding.select().where(Breeding.id == breed_id).get().as_dict()
            herd = Herd.get(Herd.herd == breed["breeding_herd"])

            if herd.genebank.id not in user.accessible_genebanks:
                return []

            if not as_reader or _sees_all_breedings(user, herd):
                return breed
            return _outsider_view(breed) if _has_registered_rabbit(breed["id"]) else []
    except DoesNotExist:
        logging.warning("Unknown herd %s", breed_id)

    return []


def get_breeding_events(herd_id, user_uuid):
    """
    Returns a list of all breeding events given by `herd_id`.
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return []

    try:
        herd = Herd.get(Herd.herd == herd_id)
        if herd.genebank.id not in user.accessible_genebanks:
            return []

        with DATABASE.atomic():
            query = Breeding.select().where(Breeding.breeding_herd_id == herd)
            return [b.as_dict() for b in query.iterator()]
    except DoesNotExist:
        logger.warning("Unknown herd %s", herd_id)

    return []


def _held_in_birth_window(herd, mating):
    """Whether the doe stood in `herd` on any day a litter of the mating could be born, 26–38 days after it."""
    first = mating.breed_date + timedelta(days=MIN_GESTATION_DAYS)
    return (
        litter_birth_herd(mating.mother, first) == herd
        or HerdTracking.select()
        .where(
            HerdTracking.individual == mating.mother_id,
            HerdTracking.herd == herd,
            HerdTracking.herd_tracking_date.between(first, mating.breed_date + timedelta(days=MAX_GESTATION_DAYS)),
            ht_not_voided(),
        )
        .exists()
    )


def get_breeding_events_with_ind(herd_id, user_uuid, matches=None):
    """
    Returns a list of all breeding events given by `herd_id`
    and all individuals with the same breeding id.
    `matches` picks among the whole rows, before another member's view blanks the mating date.
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return []
    try:
        herd = Herd.get(Herd.herd == herd_id)
        if herd.genebank.id not in user.accessible_genebanks:
            return []
        breedings_dict = []
        sees_all = _sees_all_breedings(user, herd)
        with DATABASE.atomic():
            herd_breedings = list(Breeding.select().where(Breeding.breeding_herd_id == herd))
            # Roster rows without a registered rabbit, one grouped query for the herd:
            # decided = fate accounted for, undecided = a kit still waiting for one.
            decided_fates = ["kept_unregistered", "sold_unregistered", "culled", "died"]
            roster_counts = {
                row.breeding_id: (int(row.decided or 0), int(row.undecided or 0))
                for row in Bunny.select(
                    Bunny.breeding.alias("breeding_id"),
                    fn.SUM(Case(None, [(Bunny.fate.in_(decided_fates), 1)], 0)).alias("decided"),
                    fn.SUM(Case(None, [((Bunny.fate == "undecided") & Bunny.individual.is_null(), 1)], 0)).alias(
                        "undecided"
                    ),
                )
                .where(Bunny.breeding.in_([x.id for x in herd_breedings]))
                .group_by(Bunny.breeding)
            }
            for breedings in herd_breedings:
                individuals_dict = []
                for data in (
                    Individual.select(
                        Individual.number,
                        Individual.name,
                        Individual.color,
                        Individual.sex,
                        Individual.id,
                        Individual.origin_herd,
                        Individual.certificate,
                        Individual.digital_certificate,
                    )
                    .where(Individual.breeding_id == breedings.id)
                    .where(not_voided())
                    .order_by(Individual.number)
                ):
                    ind = dict()
                    if data:
                        ind["number"] = data.number
                        ind["name"] = data.name
                        ind["sex"] = data.sex
                        ind["color"] = data.color.name if data.color else None
                        ind["current_herd"] = data.current_herd.herd
                        ind["is_registered"] = True if data.certificate or data.digital_certificate else False
                    individuals_dict.append(ind)
                b = breedings.as_dict()
                b["individuals"] = individuals_dict
                b["bunnies_decided"], b["bunnies_undecided"] = roster_counts.get(breedings.id, (0, 0))
                b["registration_closed"] = registration_closed(herd_id, breedings)
                # An open mating whose doe was elsewhere on every day a litter could be born: the buyer's (#355)
                b["mother_moved"] = bool(
                    breedings.mother_id
                    and breedings.breed_date
                    and not breedings.birth_date
                    and not _held_in_birth_window(herd, breedings)
                )
                if matches and not matches(b):
                    continue
                if not sees_all:
                    registered = [i for i in individuals_dict if i.get("is_registered")]
                    if not registered:
                        continue
                    b = _outsider_view(b)
                    b.update(individuals=registered, bunnies_decided=0, bunnies_undecided=0, registration_closed=None)
                    b["mother_moved"] = None
                breedings_dict.append(b)

            return breedings_dict

    except DatabaseError as exception:
        logger.error("Database error: %s", exception)
    # except DoesNotExist:
    #     logger.warning("Unknown herd %s", herd_id)

    return []


def get_breeding_events_by_date(birth_date, user_uuid):
    """
    Returns breeding events with `birth_date` in genebanks the user can access.
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return []

    try:
        with DATABASE.atomic():
            query = (
                Breeding.select()
                .join(Herd, on=(Breeding.breeding_herd_id == Herd.id))
                .where(Breeding.birth_date == birth_date)
                .where(Herd.genebank.in_(user.accessible_genebanks))
            )
            found = []
            for event in query.iterator():
                if _sees_all_breedings(user, event.breeding_herd_id):
                    found.append(event.as_dict())
                elif _has_registered_rabbit(event.id):
                    found.append(_outsider_view(event.as_dict()))
            return found
    except DatabaseError as exception:
        logger.error("Database error: %s", exception)

    return []


def register_breeding(form, user_uuid):
    """
    Registers a breeding event between two rabbits, defined by `form`, into the
    database (if the given `user` has sufficient permissions).

    The form should be formatted like:
    {
        mother: <individual-number>,
        father: <individual-number>,
        breeding_herd: <herd-number>,
        date: <breeding-date, as %Y-%m-%d>,
        notes: <text>,
    }

    The response will be on the format:
    JSON:  {
            status: 'success' | 'error',
            message?: string
           }
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return {"status": "error", "message": "Not logged in"}

    errors = []
    try:
        with DATABASE.atomic():
            herd = Herd.get(Herd.herd == form.get("breeding_herd", None))
    except DoesNotExist:
        errors += ["Unknown herd"]
    # Check if the parents are valid
    try:
        mother = Individual.get(Individual.number == form.get("mother", None))
    except DoesNotExist:
        errors += ["Unknown mother"]
    try:
        father = Individual.get(Individual.number == form.get("father", None))
    except DoesNotExist:
        errors += ["Unknown father"]

    if errors:
        return {"status": "error", "message": ", ".join(errors)}

    # A user can insert a breeding event if they have permission to edit the
    # current herd.
    if not (user.can_edit(herd.herd)):
        return {"status": "error", "message": "Forbidden"}

    # check if the breeding date is valid
    try:
        breed_date = validate_date(form.get("date", None))
    except ValueError as error:
        return {"status": "error", "message": str(error)}

    # LOCK the parents first (ascending) and hold them through the insert: a seller's
    # undo-sale locks the doe and then checks for dependent breedings, so ownership must be decided under the same lock.
    with DATABASE.atomic():
        lock_individuals([mother.id, father.id])
        mother, father = Individual.get_by_id(mother.id), Individual.get_by_id(father.id)
        # An unpromoted (voided) rabbit cannot become a parent; decided under the lock unpromote takes.
        if mother.voided or father.voided:
            return {"status": "error", "message": "Unknown mother" if mother.voided else "Unknown father"}
        # The genebank rule (#484), for every role: the litter's herd and both parents in one genebank
        if text := genebank_refusal(herd, mother, father):
            return genebank_mixed(text)
        # Ownership check: the mother must be in the breeding herd now or have been
        # there at breed_date (Story 2.7, relaxed for the bought-pregnant case).
        # Admins and managers of the breeding herd's genebank bypass this check
        if not user.is_admin and herd.genebank_id not in (user.is_manager or []):
            if not mother_belongs_to_herd(mother, herd.id, breed_date):
                return {"status": "error", "message": "Honan tillhörde inte din besättning vid det angivna datumet"}

        # Check for duplicate breeding (existing behavior — must run before new validations)
        same = (
            Breeding.select()
            .where(Breeding.father == father)
            .where(Breeding.mother == mother)
            .where(Breeding.breed_date == breed_date)
        )
        herds = [b.breeding_herd_id for b in same]
        if herds and herd not in herds:  # the seller's mating (#355): whoever bought the doe cannot see it
            where = other_herd_text(herds[0], herd)
            return {
                "status": "error",
                "message": f"Parningen {breed_date:%Y-%m-%d} är redan registrerad i {where}.",
                "problem_status": 409,
                "title": "Registration failed",
            }
        if herds:
            return {"status": "error", "message": "Breeding already registered"}

        # Validate breeding date constraints
        date_errors, date_warnings = validate_breeding_dates(
            breed_date=breed_date, mother=mother, father=father, breeding_herd_id=herd.id
        )
        if date_errors:
            return {"status": "error", "message": " ".join(date_errors)}

        breeding = Breeding(
            father=father,
            mother=mother,
            breed_date=breed_date,
            breeding_herd_id=herd,
            breed_notes=form.get("notes", None),
        )
        breeding.save()
        logger.info(f"User:{user.id} added breeding: {breeding.id}")
        result = {"status": "success", "breeding_id": breeding.id}
        if date_warnings:
            result["warnings"] = date_warnings
        return result


BIRTH_KEPT = "Kullen har en registrerad födsel och tas inte bort."
HAS_ROSTER = "Kullen har ungar i kullistan. Ta bort dem i kullistan först."


def delete_empty_litter(breeding, user_id, *, only_open=False, keep_roster=False, roster=None, mating=None, born=None):
    """
    The part of delete_breeding that runs under the Breeding row lock, without its permission check: `breeding` is
    the row as locked, and the caller has decided who may delete it (undoing a registration, #429, has).
    Answers like delete_breeding.
    """
    roster_changed = {
        "status": "error",
        "title": "roster_changed",
        "message": "Kullen har ändrats sedan du fick frågan. Sidan laddas om, titta igen och försök på nytt.",
    }
    if born is not None and breeding.birth_date != born:
        return roster_changed

    rows = Bunny.select().where(Bunny.breeding == breeding)
    in_litter = Individual.breeding == breeding
    confirmed = roster is not None or mating is not None
    if confirmed:
        in_litter |= Individual.id.in_(rows.select(Bunny.individual).where(Bunny.individual.is_null(False)))
        rows = rows.where(Bunny.individual.is_null())
    individuals = Individual.select().where(in_litter).count()
    if individuals and confirmed:
        detail = (
            "1 registrerad kanin. Ångra registreringen på kaninens sida först."
            if individuals == 1
            else f"{individuals} registrerade kaniner. Ångra registreringarna på kaninernas sidor först."
        )
        return {
            "status": "error",
            "title": "has_individuals",
            "message": f"Kullen har {detail} Har det gått mer än sju dagar, kontakta genbanksansvarig.",
        }

    if roster is not None and rows.count() != roster:
        return roster_changed
    if roster is None and keep_roster and rows.exists():
        return {"status": "error", "message": HAS_ROSTER}
    if only_open and (breeding.birth_date or breeding.birth_notes):
        return {"status": "error", "message": BIRTH_KEPT}
    # Callers without confirmation parameters keep their original error and check order.
    if individuals:
        return {
            "status": "error",
            "message": f"Parningstillfället innehåller {individuals} individer \
                kan ej ta bort! prova att uppdatera sidan.",
        }

    from utils import annonser  # pylint: disable=import-outside-toplevel  # it imports this module

    # A reopened mating has no kits either; and the cascade would leave the ads' mails in the queue. Before the roster:
    # an erasure locks the ad first, and deletes its kits' rows after.
    annonser.forget_litter(breeding.id)
    # Unpromoted roster rows go with the litter: legacy cannot see them, v2 confirmed their count (roster).
    bunny_count = Bunny.delete().where(Bunny.breeding == breeding).execute()
    if bunny_count:
        logger.info(f"User:{user_id} deleted {bunny_count} bunny roster rows with breeding {breeding.id}")
    if mating == "keep" and breeding.breed_date:
        Breeding.update(
            birth_date=None,
            birth_notes=None,
            litter_size=None,
            litter_size6w=None,
            litter_number=None,
            litter_size6w_preliminary=False,
            updated_at=datetime.now(),
        ).where(Breeding.id == breeding.id).execute()
    else:
        Breeding.delete().where(Breeding.id == breeding.id).execute()
        logger.info(f"User:{user_id} deleted empty breeding: {breeding.id}")
    return {"status": "success"}


def delete_breeding(id, user_uuid, only_open=False, keep_roster=False, *, roster=None, mating=None, born=None):
    """
    Delete an empty breeding with `id` (if the
    given `user` has sufficient permissions). `only_open`: only a mating without a birth, decided under the row lock
    (+ Ny kull's undo of the mating it created, whose birth a lost answer may have saved after all, #352).
    `keep_roster` (v2) protects rows unless their count was confirmed. `mating="keep"` reopens a dated mating.

    The response will be on the format:
    JSON:  {
            status: 'success' | 'error',
            message?: string
           }
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return {
            "status": "error",
            "message": "Du är inte inloggad. Logga in och försök igen",
        }

    try:
        breeding = Breeding.get(id)
    except (DoesNotExist, KeyError):
        return {
            "status": "error",
            "message": f"Kan inte hitta parningen med id {id} i databasen",
        }

    def may_delete(herd):
        return user.is_admin or herd.genebank_id in (user.is_manager or []) or user.owns_herd_of(herd)

    if not may_delete(breeding.breeding_herd_id):
        return {"status": "error", "message": "Du har inte rätt behörighet"}

    try:
        with DATABASE.atomic():
            # LOCK ORDER: Breeding first, then Bunny — the same order v2
            # promotion takes (bunny_v2.py:93/328, individual_v2_create.py:99/274).
            # Taking it the other way round deadlocks against a promotion that
            # already holds the Breeding row and is about to write its Bunny.
            # This must stay the FIRST statement inside the transaction, before
            # the individuals check, so the check reads state nobody can change
            # under us.
            breeding = Breeding.select().where(Breeding.id == id).for_update().get()
            # Authorize again under the lock: the litter may have moved to another herd since the check above.
            if not may_delete(breeding.breeding_herd_id):
                return {"status": "error", "message": "Du har inte rätt behörighet"}
            return delete_empty_litter(
                breeding, user.id, only_open=only_open, keep_roster=keep_roster, roster=roster, mating=mating, born=born
            )
    except DoesNotExist:
        return {
            "status": "error",
            "message": f"Kan inte hitta parningen med id {id} i databasen",
        }


CHOSEN_NUMBER_TAKEN = "Årets kullnummer har ändrats sedan du valde. Kontrollera svaret och försök igen."


def birth_registration_herd(mating, birth_date):
    """Where the open mating can get its birth: its herd, or the herd that bought the pregnant doe from it."""
    if mating.mother_id is None:  # an old mating without a mother has no holder to check
        return mating.breeding_herd_id
    buyer = litter_birth_herd(mating.mother, birth_date)
    if buyer is None or buyer == mating.breeding_herd_id:
        return buyer
    if has_rabbits(mating.id):  # an old row without a birth date: its rabbits have the seller's number and origin
        return None
    # The seller is the holder just before the last move, also within a day. A stored from_herd is what the history said
    # when the sale was written: older sales lack it, and a move registered or voided later leaves it behind.
    history = HerdTracking.select(HerdTracking.kind, HerdTracking.herd, HerdTracking.herd_tracking_date).where(
        HerdTracking.individual == mating.mother_id, HerdTracking.herd_tracking_date <= birth_date, ht_not_voided()
    )
    holder, seller, move = mating.mother.origin_herd_id, None, None
    for row in reversed(list(history.order_by(*ht_order_desc()))):
        if row.herd_id != holder:
            seller, move = holder, row
        holder = row.herd_id
    if move is None or move.kind != "TRANSFER" or seller != mating.breeding_herd_id_id or mating.breed_date is None:
        return None
    # Mated there: not a mating the seller took over itself, open again since its litter was undone
    mated_there = move.herd_tracking_date == mating.breed_date or (
        litter_birth_herd(mating.mother, mating.breed_date) == mating.breeding_herd_id
    )
    return buyer if mated_there else None


MATED_BEFORE_SALE = "Parad i besättning {herd} före flytten. Kontakta den besättningen för eventuella detaljer."


def take_over_mating(mating, herd):
    """
    Set the open mating's herd to the one that bought the doe, as its birth is registered there (#355). The seller's
    notes and litter number stay behind, in the audit log. Not saved; nothing changes for a mating already in `herd`.
    Call leave_sellers_photos once it is saved.
    """
    if mating.breeding_herd_id_id == herd.id:
        return
    mating.breed_notes = MATED_BEFORE_SALE.format(herd=mating.breeding_herd_id.herd)
    mating.breeding_herd_id = herd
    mating.litter_number = None


def leave_sellers_photos(litter):
    """Photos of a mating taken over stay behind too (#60): only once it is saved, as a refusal keeps them."""
    RabbitPhoto.delete().where(
        RabbitPhoto.breeding == litter.id, RabbitPhoto.herd != litter.breeding_herd_id_id
    ).execute()


def register_birth(form, user_uuid, litter_number=None, *, new_litter=False):
    """
    Updates a breeding event with birth information, defined by `form` (if the
    given `user` has sufficient permissions).

    The form should be formatted like:
    {
        id: <breeding database id>
        date: <birth-date, as %Y-%m-%d>,
        litter_size: <total litter size (including stillborn)>
        litter_size6w: <number of litter alive 6 weeks after birth, can be null>
        notes: <text>,
    }

    The response will be on the format:
    JSON:  {
            status: 'success' | 'error',
            message?: string
           }
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return {"status": "error", "message": "Not logged in"}

    try:
        breeding = Breeding.get(form.get("id", None))
    except (DoesNotExist, KeyError):
        return {"status": "error", "message": "Breeding does not exist"}

    # Permission check: admins and managers bypass ownership validation (AC5)
    if not user.is_admin:
        if user.is_manager and breeding.breeding_herd_id.genebank_id in user.is_manager:
            pass  # Manager of this genebank — bypass temporal check
        elif user.is_owner:
            pass  # Owner — temporal check deferred until birth_date is parsed
        else:
            return {"status": "error", "message": "Forbidden"}

    errors = []
    date_warnings = []
    birth_date = None
    # check if the birth date is valid
    try:
        birth_date = validate_date(form.get("date", None))
    except ValueError as error:
        errors += [str(error)]

    # Legacy: the mother must be in one of the user's herds now or have
    # been there at birth_date (Story 2.7, relaxed for the bought-pregnant case).
    # Re-run under the parent locks below. Only a manager of THIS litter's genebank skips it.
    manages_here = breeding.breeding_herd_id.genebank_id in (user.is_manager or [])
    owner_checked = not new_litter and not user.is_admin and not manages_here and user.is_owner and birth_date

    def _mother_in_user_herd(mother):
        return any(mother_belongs_to_herd(mother, Herd.get(Herd.herd == h).id, birth_date) for h in user.is_owner)

    if (
        not new_litter
        and litter_number is not None
        and not (user.is_admin or manages_here or user.owns_herd_of(breeding.breeding_herd_id))
    ):
        return {"status": "error", "message": "Forbidden"}

    not_owned = "Honan tillhörde inte din besättning vid det angivna datumet"
    if owner_checked and not _mother_in_user_herd(breeding.mother):
        errors += [not_owned]

    # check if the litter_size size is valid
    try:
        litter_size = int(form.get("litter_size", None))
        if litter_size <= 0:
            errors += ["Litter size must be larger than zero."]
        elif form.get("litter_size6w") is not None and int(form["litter_size6w"]) < 0:
            errors += [LITTER_SIZE6W_NEGATIVE]
        elif form.get("litter_size6w") is not None and int(form["litter_size6w"]) > litter_size:
            errors += [LITTER_SIZE6W_ABOVE_BORN]
    except ValueError:
        errors += ["Unknown litter size."]
    except TypeError:
        errors += ["Missing litter size."]

    if breeding.birth_date or breeding.birth_notes:
        errors += ["Birth already registered."]

    # Validate birth date constraints (only if no prior parsing errors)
    if birth_date and not errors:
        date_errors, date_warnings = validate_breeding_dates(
            breed_date=breeding.breed_date,
            birth_date=birth_date,
            mother=breeding.mother,
            father=breeding.father,
            breeding_herd_id=breeding.breeding_herd_id_id,
            exclude_breeding_id=breeding.id,
            litter_size=litter_size,
            new_litter=new_litter,
        )
        errors += date_errors

    if errors:
        return {"status": "error", "message": ", ".join(errors)}

    # Assign the stored Breeding.litter_number at birth registration. The mint helper only
    # backfills existing litters in the migration; a brand-new litter would stay
    # NULL and be unpromotable (create/promote require a non-null litter_number).
    # The litter takes a free number that keeps its year in birth order, as every way in (#490,
    # birth_litter_number); when none does (an out-of-order birth) we append at the end so the
    # birth still registers, and surface the conflict for an explicit renumber.
    #
    # Fix 1: compute AND save the litter_number INSIDE the transaction, under the herd/year
    # lock (lock_herd_year), so two concurrent register_birth for the same herd/year are
    # serialised and can't compute the same number → collide on idx_breeding_herd_year_litter (→ 500).
    birth_date_only = birth_date.date() if isinstance(birth_date, datetime) else birth_date
    mating_herd = breeding.breeding_herd_id
    birth_herd = birth_registration_herd(breeding, birth_date_only) if new_litter else mating_herd

    def wrong_herd(mating, expected):
        if litter_birth_herd(mating.mother, birth_date_only) is None:
            return {"status": "error", "message": unknown_birth_herd(birth_date_only)}
        return {"status": "error", "message": mother_not_in_herd(mating.mother, expected, birth_date_only)}

    if birth_herd is None:
        return wrong_herd(breeding, mating_herd)

    def _max_litter_number() -> int:
        existing_numbers = [
            b.litter_number
            for b in Breeding.select(Breeding.litter_number).where(
                (Breeding.breeding_herd_id == birth_herd)
                & (Breeding.id != breeding.id)
                & (Breeding.litter_number.is_null(False))
                & (
                    DATABASE.extract_date("year", fn.COALESCE(Breeding.birth_date, Breeding.breed_date + 30))
                    == birth_date_only.year
                )
            )
        ]
        return max(existing_numbers) if existing_numbers else 0

    with DATABASE.atomic():
        # #584: the report's litter waiting for this doe on this day, finished below when it is this one. Locked first,
        # as the report and a rabbit's registration lock it.
        pending = (
            PendingLitter.select()
            .where(
                PendingLitter.herd == birth_herd,
                PendingLitter.mother == breeding.mother_id,
                PendingLitter.birth_date == birth_date_only,
            )
            .for_update()
            .first()
            if breeding.mother_id is not None
            else None
        )
        # The mother's litters first, as RegisterLitter: the dates are decided again under it below.
        if breeding.mother_id is not None:
            lock_mother_litters(breeding.mother_id)
        # Serialise the herd/year litter-number space before reading it, in the global lock order.
        # This litter is in the same ascending lock call even when its breed date falls in another year.
        old_year = litter_year(breeding)
        old_space = (mating_herd, old_year) if birth_herd != mating_herd and old_year is not None else None
        lock_herd_year(birth_herd, birth_date_only.year, also=breeding.id, other=old_space)
        # Then both parents in ONE ascending call, re-read, and the ownership check again:
        # a seller's undo-sale locks the doe and checks for a dependent birth.
        locked = Breeding.get_by_id(breeding.id)
        # Everything above was decided on the unlocked read: authority (the litter's genebank), the date rules
        # (mating and parents) and that no birth is registered. If any of it changed before the lock, refuse
        # instead of deciding on stale data; below, only the birth columns of the locked row are written.
        decided_on = ("breeding_herd_id_id", "mother_id", "father_id", "breed_date", "birth_date", "birth_notes")
        if any(getattr(locked, field) != getattr(breeding, field) for field in decided_on):
            return {"status": "error", "message": "Kullen ändrades samtidigt. Försök igen."}
        lock_individuals([p for p in (locked.mother_id, locked.father_id) if p is not None])
        # The parents as locked: every check below reads their rows from after the lock (a death meanwhile)
        mother = Individual.get_by_id(locked.mother_id) if locked.mother_id else None
        father = Individual.get_by_id(locked.father_id) if locked.father_id else None
        # The form names the mating with the parents it showed (#484, `parents`: their numbers): a mating whose
        # parents were corrected since is not the one meant. Legacy sends no `parents`.
        if isinstance(shown := form.get("parents"), dict) and (shown.get("mother"), shown.get("father")) != (
            getattr(mother, "number", None),
            getattr(father, "number", None),
        ):
            return {
                "status": "error",
                "message": "Parningen har ändrats sedan sidan öppnades. Kontrollera kullen och spara igen.",
                "problem_status": 409,
                "title": "mating_changed",
            }
        if new_litter:
            target = birth_registration_herd(locked, birth_date_only)
            if target != birth_herd:
                refused_herd = mating_herd if target is None else birth_herd
                return wrong_herd(locked, refused_herd)
            if not (is_manager_of(user, birth_herd.genebank_id) or user.owns_herd_of(birth_herd)):
                message = (
                    mother_not_in_herd(mother, mating_herd, birth_date_only)
                    if birth_herd != mating_herd
                    else "Forbidden"
                )
                return {"status": "error", "message": message, "problem_status": 403}
            if birth_herd != mating_herd:
                if text := genebank_refusal(birth_herd, mother, father):
                    return genebank_mixed(text)
                take_over_mating(locked, birth_herd)
        if owner_checked and not _mother_in_user_herd(mother):
            return {"status": "error", "message": not_owned}
        # The date rules again under the mother's lock: a litter of hers registered meanwhile counts.
        date_errors, date_warnings = validate_breeding_dates(
            breed_date=locked.breed_date,
            birth_date=birth_date,
            mother=mother,
            father=father,
            breeding_herd_id=locked.breeding_herd_id_id,
            exclude_breeding_id=locked.id,
            litter_size=litter_size,
            new_litter=new_litter,
        )
        if date_errors:
            return {"status": "error", "message": ", ".join(date_errors)}

        if litter_number is not None and not chosen_number_fits(
            locked.breeding_herd_id, birth_date_only, litter_number, locked
        ):
            return {"status": "error", "message": CHOSEN_NUMBER_TAKEN}
        assigned_litter_number = birth_litter_number(
            locked.breeding_herd_id, birth_date_only, lock=False, mating=locked, wanted=litter_number
        )  # under the lock above
        litter_conflicts = []
        if assigned_litter_number is None:  # no free number fits: the renumber the UI offers puts it in order
            assigned_litter_number = _max_litter_number() + 1
            if assigned_litter_number > MAX_LITTER_NUMBER:
                return {
                    "status": "error",
                    "message": "Inget kullnummer under 32768 passar kullen. Numrera om kullarna.",
                }
            suggestion = suggest_litter_number(birth_herd.herd, birth_date_only, exclude_breeding_id=breeding.id)
            litter_conflicts = suggestion["conflicts"] or [{"reason": "litter_order"}]

        breeding = locked
        birth_columns = [
            Breeding.birth_date,
            Breeding.litter_size,
            Breeding.litter_size6w,
            Breeding.birth_notes,
            Breeding.litter_number,
            Breeding.updated_at,
        ]
        if birth_herd != mating_herd:
            birth_columns += [Breeding.breeding_herd_id, Breeding.breed_notes]
        breeding.birth_date = birth_date
        breeding.litter_size = litter_size
        breeding.litter_size6w = form.get("litter_size6w", None)
        breeding.birth_notes = form.get("notes", None)
        breeding.litter_number = assigned_litter_number
        try:
            with DATABASE.atomic():  # savepoint
                breeding.save(only=birth_columns)
        except IntegrityError:
            # Secondary guard: a herd/year with no pre-existing dated sibling can't be
            # serialised by the FOR UPDATE above, so a simultaneous first birth may have
            # claimed our number. Append max+1 and retry, surfacing it as a conflict.
            if litter_number is not None:
                return {"status": "error", "message": CHOSEN_NUMBER_TAKEN}
            assigned_litter_number = _max_litter_number() + 1
            if assigned_litter_number > MAX_LITTER_NUMBER:
                return {
                    "status": "error",
                    "message": "Inget kullnummer under 32768 passar kullen. Numrera om kullarna.",
                }
            breeding.litter_number = assigned_litter_number
            breeding.save(only=birth_columns)
            litter_conflicts = litter_conflicts or [{"reason": "litter_number_taken"}]
        leave_sellers_photos(breeding)

        # Seed the roster with one row per kit born so the list matches the
        # reported litter size; only when the litter has no rows yet, so a
        # re-registered birth never duplicates manually managed rows.
        if litter_size and not Bunny.select().where(Bunny.breeding == breeding).exists():
            for slot in range(1, litter_size + 1):
                Bunny.create(breeding=breeding, slot_order=slot)
        from utils.inbox import finish_pending_litter, kit_ready  # pylint: disable=import-outside-toplevel

        # only the same litter: its father, the doe in the herd on the day, no count saved in the report lost; any
        # other is left for Slutför in the report
        if (
            pending is not None
            and pending.father_id == breeding.father_id
            and pending.litter_size == breeding.litter_size
            and pending.litter_size6w in (None, breeding.litter_size6w)
            and kit_ready(pending)
        ):
            finish_pending_litter(pending, breeding)

        logger.info(f"User:{user.id} added birth: {breeding.id}")
        result = {"status": "success", "litter_number": assigned_litter_number}
        if litter_conflicts:
            result["litter_number_conflicts"] = litter_conflicts
        if date_warnings:
            result["warnings"] = date_warnings
        return result


AUDIT_REASON_MAX = 500
REASON_NEEDED = "Ange en anledning. Andra än ägaren och skötaren anger varför datum eller besättning ändras."
REASON_PRIVACY = "Skriv inga kontaktuppgifter i anledningen."
# #484 §6: the new app's other ways to a registered rabbit's number, litter and parents point to the correction
NUMBER_BY_CORRECTION = "Nummer och kull rättas med Rätta nummer, kull eller föräldrar i menyn ⋮ på kaninens sida."
PARENTS_BY_CORRECTION = (
    "Kullen har registrerade kaniner, så mor och far rättas på en av kaninernas sida: "
    "Rätta nummer, kull eller föräldrar i menyn ⋮."
)
# the same refusals to a user who may not correct (CorrectionGrant): the genebank manager does it
NUMBER_BY_MANAGER = "Nummer och kull rättas av genbanksansvarig. Be genbanksansvarig rätta kaninen."
PARENTS_BY_MANAGER = (
    "Kullen har registrerade kaniner, så mor och far rättas av genbanksansvarig. Be genbanksansvarig rätta kullen."
)


def reason_problem(message):
    """The 400 for a missing or unusable change reason, shown at the reason field."""
    return {"status": "error", "message": message, "problem_status": 400, "title": "Bad Request", "field": "reason"}


@number_assets.finishing
def update_breeding(
    form,
    user_uuid,
    *,
    check_birth_herd=False,
    require_date_reason=False,
    herd_needs_reason=True,
    parents_by_correction=False,
    parents=None,
):
    """
    Updates a breeding event with the information in `form` (if the
    given `user` has sufficient permissions).

    The form should be formatted like:
    {
        id: <breeding database id>
        breeding_herd: <herdnumber>
        breed_date?: <date, as %Y-%m-%d>,
        breed_notes?: string,
        father?: <individual-number>,
        mother?: <individual-number>,
        birth_date?: <date, as %Y-%m-%d>,
        birth_notes?: string,
        litter_size?: <total litter size (including stillborn)>,
        litter_size6w: <number of litter alive 6 weeks after birth, can be null>
        reason?: why it changes, kept in the change history
    }

    `require_date_reason` (the v2 route, and the old app's, which answers 410 for it): a changed birth date on a
    litter with registered rabbits needs a reason from anyone who is neither owner nor caretaker of the litter's
    herd (#484), and so does a changed herd unless `herd_needs_reason` is False (the old app's route: the new app's
    litter form has no herd field).
    `parents_by_correction` (the v2 route only): a changed mother or father on a litter with registered rabbits is
    refused and pointed to the correction (#484 §6); an echoed parent passes.
    `parents` (the correction's Hela kullen only, #484 §4): {"mother" | "father": id or None} instead of the form's
    numbers, where None makes a known parent unknown and a role left out stays as it is.

    The response will be on the format:
    JSON:  {
            status: 'success' | 'error',
            message?: string
           }
    """
    user = fetch_user_info(user_uuid)
    if user is None:
        return {"status": "error", "message": "Not logged in"}

    try:
        breeding = Breeding.get(form["id"])
    except (DoesNotExist, KeyError):
        return {"status": "error", "message": "Breeding does not exist"}

    # Authority is the litter's own herd (as in delete_breeding), not holding a parent: a date or
    # parent change rewrites every kit's BIRTH row and number. Re-checked under the lock below.
    if not user.can_edit(breeding.breeding_herd_id.herd):
        return {"status": "error", "message": "Forbidden"}
    errors = []
    date_warnings = []
    reason = form.get("reason")
    if reason is not None:
        reason = reason.strip() if isinstance(reason, str) else ""
        try:
            reject_contact_details(reason)
        except HerdTrackingError:
            return reason_problem(REASON_PRIVACY)
        if len(reason) > AUDIT_REASON_MAX:
            return reason_problem(f"Anledningen får vara högst {AUDIT_REASON_MAX} tecken.")
    # `breeding` is the row as this request found it, read before the lock. Legacy PATCHes the
    # WHOLE breeding object, unchanged fields included, so a field counts as changed only when
    # the form differs from that read. Only those changes are applied to the row re-read under
    # the lock: an echoed value cannot revert a correction committed in between. A no-op
    # echo (or a notes-only edit) does not re-validate the row's existing state either; only a
    # change to breed_date, birth_date, mother, father or litter_size triggers validation.
    changes = {}
    # Check if the parents are valid
    # An unknown parent echoed back as null is no change: the litter keeps it unknown (S7, #484).
    old_mother = breeding.mother.number if breeding.mother_id is not None else None
    if parents is not None:  # by id, None for unknown
        for role, wanted in parents.items():
            if wanted != getattr(breeding, f"{role}_id"):
                changes[role] = Individual.get_or_none(Individual.id == wanted) if wanted is not None else None
                errors += [f"Unknown {role}"] if wanted is not None and changes[role] is None else []
    elif "mother" in form and form["mother"] != old_mother:
        try:
            changes["mother"] = Individual.get(Individual.number == form["mother"])
        except DoesNotExist:
            errors += ["Unknown mother"]
    old_father = breeding.father.number if breeding.father_id is not None else None
    if parents is None and "father" in form and form["father"] != old_father:
        try:
            changes["father"] = Individual.get(Individual.number == form["father"])
        except DoesNotExist:
            errors += ["Unknown father"]

    for bdate in ["breed_date", "birth_date"]:
        if bdate in form:
            try:
                new_date = validate_date(form[bdate])
                if getattr(breeding, bdate) != new_date.date():
                    changes[bdate] = new_date
            except ValueError as error:
                errors += [str(error)]

    stored_sizes = (breeding.litter_size, breeding.litter_size6w)
    # check if the litter_size is valid (null keeps the stored value: v2 sends it for a pending mating)
    if form.get("litter_size") is not None:
        try:
            new_litter_size = int(form["litter_size"])
            if new_litter_size != breeding.litter_size:
                changes["litter_size"] = new_litter_size
            if new_litter_size <= 0:
                errors += ["Litter size must be larger than zero."]
        except (TypeError, ValueError):
            errors += ["Unknown litter size."]
    # Alive at 6 weeks cannot exceed born (once the rest is valid). Checked only when either changes:
    # legacy echoes the whole row, and an old row that breaks the rule must still save its other edits.
    try:
        new_litter_size6w = form.get("litter_size6w", breeding.litter_size6w)
        new_sizes = (
            changes.get("litter_size", breeding.litter_size),
            None if new_litter_size6w is None else int(new_litter_size6w),
        )
        if not errors and new_sizes != stored_sizes and (new_sizes[1] or 0) < 0:
            errors += [LITTER_SIZE6W_NEGATIVE]
        elif not errors and new_sizes != stored_sizes and None not in new_sizes and new_sizes[1] > new_sizes[0]:
            errors += [LITTER_SIZE6W_ABOVE_BORN]
        # Compared as an int: a string echo ("3") of the read value is no change and must not revert
        # a correction committed before the lock.
        if new_sizes[1] != breeding.litter_size6w:
            changes["litter_size6w"] = new_sizes[1]
            changes["litter_size6w_preliminary"] = False  # a typed count is not the guess
    except (TypeError, ValueError):
        errors += ["Unknown litter size."]

    for field in ("birth_notes", "breed_notes"):
        if field in form and form[field] != getattr(breeding, field):
            changes[field] = form[field]

    if errors:
        return {"status": "error", "message": ", ".join(errors)}

    parents_changed = "mother" in changes or "father" in changes
    litter_dates_changed = bool(changes.keys() & {"mother", "father", "breed_date", "birth_date"})
    validation_input_changed = bool(changes.keys() & {"mother", "father", "breed_date", "birth_date", "litter_size"})
    # The BIRTH rows move below, in the same transaction as the breeding save.
    new_birth_date = changes.get("birth_date")
    # A litter moved to another year or herd takes its new number there (save_moved_litter): both herd/years' litters
    # are locked in ONE ascending call before the litter's own row, as lock_litter orders them. Only for a move: a
    # certificate calls this for a count, holding the litter's row already.
    seen = (breeding.breeding_herd_id_id, litter_year(breeding))
    form_herd = Herd.get_or_none(Herd.herd == form["breeding_herd"]) if "breeding_herd" in form else None
    born, mated = changes.get("birth_date", breeding.birth_date), changes.get("breed_date", breeding.breed_date)
    moved_to = (
        form_herd.id if form_herd is not None else seen[0],
        litter_year(Breeding(birth_date=born, breed_date=mated)),
    )

    def may_move(new_herd, genebank):
        """Into another herd: within the genebank admins and its managers, into another genebank an admin only."""
        return user.is_admin or (new_herd.genebank_id == genebank and genebank in (user.is_manager or []))

    # Before another herd's litters are locked; decided again on the locked row below.
    seen_genebank = breeding.breeding_herd_id.genebank_id
    if form_herd not in (None, breeding.breeding_herd_id) and not may_move(form_herd, seen_genebank):
        return {"status": "error", "message": "Forbidden"}

    # Birth-row replacements, kit origin changes and the breeding save are ONE transaction: a
    # refused sibling (HerdTrackingError) must leave every kit and the breeding untouched.
    try:
        with DATABASE.atomic():
            # A parent or date change takes the litter's mothers first, as RegisterLitter takes its mother's (the 3- and
            # 26-day rules): the one it has now (read afresh, since a correction may have come after this request's
            # read) and any new one, in ascending order. A count alone takes none: a certificate calls this holding
            # the litter's row already, and that row lock serializes it with ConfirmLitterSize.
            mothers = []
            if litter_dates_changed:
                now_mother = Breeding.select(Breeding.mother).where(Breeding.id == breeding.id).scalar()
                mothers = sorted({m for m in (now_mother, getattr(changes.get("mother"), "id", None)) if m})
            for mother_id in mothers:
                lock_mother_litters(mother_id)
            if moved_to != seen and None not in (seen[1], moved_to[1]):
                lock_herd_year(*seen, other=moved_to)
            # LOCK ORDER: Breeding first, then individuals in ascending id in ONE call — the order
            # delete_breeding and set_litter_number/renumber_litters take.
            stored = Breeding.select().where(Breeding.id == breeding.id).for_update().get()
            locked_herd, locked_year, locked_birth = stored.breeding_herd_id, litter_year(stored), stored.birth_date
            if litter_dates_changed and stored.mother_id is not None and stored.mother_id not in mothers:  # not ours
                return {"status": "error", "message": "Kullen ändrades samtidigt. Försök igen."}
            # Authorize again under the lock: the pre-check above read an unlocked herd.
            if not user.can_edit(stored.breeding_herd_id.herd):
                return {"status": "error", "message": "Forbidden"}
            kits = Individual.select().where(Individual.breeding_id == breeding.id).order_by(Individual.id)
            if parents_by_correction and parents_changed and kits.clone().where(not_voided()).exists():
                corrector = user.is_admin or stored.breeding_herd_id.genebank_id in (user.is_manager or [])
                return {
                    "status": "error",
                    "message": PARENTS_BY_CORRECTION if corrector else PARENTS_BY_MANAGER,
                    "problem_status": 409,
                    "title": "use_correction",
                }
            new_herd = Herd.get(Herd.herd == form["breeding_herd"]) if "breeding_herd" in form else None
            # A move only when the form differs from this request's read (legacy echoes the herd) and the row.
            herd_changed = new_herd is not None and new_herd not in (breeding.breeding_herd_id, stored.breeding_herd_id)
            # Moving the litter rewrites every kit's origin, number and BIRTH row: the same rule as an
            # individual's origin_herd change. Within the genebank admins and its managers; into another
            # genebank an admin correction only, decided here: a kit sold on keeps its holder, so the
            # herd-tracking checks downstream see no genebank change.
            stored_genebank = stored.breeding_herd_id.genebank_id
            if herd_changed and not may_move(new_herd, stored_genebank):
                return {"status": "error", "message": "Forbidden"}
            # Parents and birth date are part of a registered kit's identity: the same manager-only rule as
            # MoveToLitter (CERT_GUARDED) for a certified rabbit, so the litter is no way around it.
            if (
                changes.keys() & {"mother", "father", "birth_date"}
                and not is_manager_of(user, stored_genebank)
                and kits.clone().where(certified()).exists()
            ):
                return {
                    "status": "error",
                    "message": (
                        "Bara genbanksansvarig kan ändra föräldrar eller födelsedatum"
                        " på en kull med registrerade ungar."
                    ),
                    "problem_status": 403,
                    "title": "Forbidden",
                }
            # Kit writes need the kit locks. The stored parents and any new parents (validated
            # below) are locked too, so a concurrent undo-sale serialises with us.
            kit_writes = new_birth_date is not None or herd_changed
            locked = [kit.id for kit in kits.clone().select(Individual.id)] if kit_writes else []
            stored_parents = [p for p in (stored.mother_id, stored.father_id) if p is not None]
            locked += stored_parents
            if parents_changed:
                locked += [changes[role].id for role in ("mother", "father") if changes.get(role) is not None]
            lock_individuals(locked)
            # This request's changes go onto the locked row; everything else stays as committed.
            for field, value in changes.items():
                setattr(stored, field, value)
            # Alive at 6 weeks ≤ born again on the locked row: the other size may have been corrected
            # since this request's read (certificates count against litter_size6w).
            locked_sizes = (stored.litter_size, stored.litter_size6w)
            if new_sizes != stored_sizes and None not in locked_sizes and locked_sizes[1] > locked_sizes[0]:
                return {"status": "error", "message": LITTER_SIZE6W_ABOVE_BORN}
            # The kits already in the litter are the floor of a count this request writes, as in ConfirmLitterSize.
            if refusal := count_floor_refusal(stored, changes.get("litter_size"), changes.get("litter_size6w")):
                return {"status": "error", "message": refusal}
            if parents_changed:  # re-read under the lock
                stored.mother = Individual.get_or_none(Individual.id == stored.mother_id)
                stored.father = Individual.get_or_none(Individual.id == stored.father_id)
                # A new parent must not be an unpromoted (voided) rabbit; decided under its lock.
                for role in ("mother", "father"):
                    parent = getattr(stored, role)
                    if role in changes and parent is not None and parent.voided:
                        errors += [f"Unknown {role}"]
            check_holder = locked_birth is None or (
                ("mother" in changes or ("birth_date" in changes and stored.mother_id is not None))
                and not is_manager_of(user, stored_genebank)
            )  # an old litter without a mother has no holder to check
            if not errors and check_birth_herd and stored.birth_date is not None and check_holder:
                target = new_herd if herd_changed else locked_herd
                held = litter_birth_herd(stored.mother, stored.birth_date)
                if held is None:
                    return {"status": "error", "message": unknown_birth_herd(stored.birth_date)}
                if held != target:
                    return {"status": "error", "message": mother_outside_herd_at_birth(target.herd, stored.birth_date)}
            # Validate the resulting row, but only when the form actually changed one of the
            # validated fields (see the comment above `changes`).
            if not errors and validation_input_changed:
                # Identity and sex are never downgraded — the same individual as both
                # parents, or a parent in a role its sex contradicts, is a broken edit
                # for every role, not a historical-data artefact.
                errors += validate_parent_roles(stored.mother, stored.father)
                date_errors, date_warnings = validate_breeding_dates(
                    breed_date=stored.breed_date,
                    birth_date=stored.birth_date,
                    mother=stored.mother,
                    father=stored.father,
                    breeding_herd_id=stored.breeding_herd_id_id,
                    exclude_breeding_id=stored.id,
                    litter_size=stored.litter_size,
                    include_parent_roles=False,
                    new_litter=locked_birth is None and stored.birth_date is not None,
                )
                if date_errors and (
                    user.is_admin or (user.is_manager and stored.breeding_herd_id.genebank_id in user.is_manager)
                ):
                    # Admins and genebank managers may correct historical rows that no
                    # longer satisfy today's rules — same bypass as register_breeding.
                    for error in date_errors:
                        if isinstance(error, ParentDeathMessage):
                            errors.append(error)  # a first birth date registers a new litter
                        else:
                            date_warnings.append(error)
                else:
                    errors += date_errors
            if errors:
                return {"status": "error", "message": ", ".join(errors)}
            # The genebank rule (#484), for every role, admin too: the parents this request sets, or both when the
            # litter moves, and the kits as parents of litters of another genebank when it does.
            if parents_changed or herd_changed:
                target = new_herd if herd_changed else stored.breeding_herd_id
                text = genebank_refusal(
                    target,
                    stored.mother if herd_changed or "mother" in changes else None,
                    stored.father if herd_changed or "father" in changes else None,
                    list(kits.clone()) if herd_changed else (),
                )
                if text:
                    return genebank_mixed(text)
            # Under the litter + parent locks, before any write: no kit may become its own ancestor.
            # After the validation errors, so an existing refusal keeps its message.
            if parents_changed:
                kit_ids = [kit.id for kit in kits.clone().select(Individual.id)]
                if pedigree_cycle_error(kit_ids, stored.father_id, stored.mother_id):
                    return dict(CYCLE_PROBLEM)
            # Last of the refusals, before the first write: a new birth date or herd gives the registered kits new
            # numbers (#484).
            if (
                require_date_reason
                and ("birth_date" in changes or (herd_changed and herd_needs_reason))
                and not reason
                and not _herd_roles(user, stored.breeding_herd_id) & set(HOLDERS)
                and kits.clone().where(not_voided()).exists()
            ):
                return reason_problem(REASON_NEEDED)
            if herd_changed:  # every kit's number follows the herd with its whole suffix, or nothing is written
                for kit in kits.clone():
                    if not number_suffix(kit.number):
                        return {
                            "status": "error",
                            "message": f"Kullen kan inte flyttas: individnumret {kit.number} har inget nummer efter "
                            "besättningen. Inget har ändrats.",
                        }
            set_audit_reason(reason)
            if herd_changed:
                stored.breeding_herd_id = new_herd
            # Moved to another year or herd with its number: the next free number there, the kits' numbers following
            # before their own writes below, which then keep them (#397).
            now_at = (stored.breeding_herd_id_id, litter_year(stored))
            if stored.litter_number is not None and now_at != (locked_herd.id, locked_year):
                if ((locked_herd.id, locked_year), now_at) != (seen, moved_to):  # not what was locked
                    return {"status": "error", "message": "Kullen ändrades samtidigt. Försök igen."}
                save_moved_litter(stored, locked_herd, locked_year)
            else:
                stored.save()
            if new_birth_date is not None:
                for ind in kits.clone():  # read after the lock
                    logger.info(f"Indi: {ind.number} birth: {locked_birth}")
                    update_birth_date_herd_tracking(ind, user, new_date=new_birth_date, old_date=locked_birth)
            if herd_changed:
                for ind in kits.clone():
                    update_origin_herd_ind(ind, new_herd, user)
    except HerdTrackingError as exc:
        logger.warning(f"Rejected update of breeding {breeding.id}: {exc.detail}")
        return {
            "status": "error",
            "message": exc.detail,
            "problem_status": exc.status,
            "title": exc.title,
            "rows": exc.rows,
        }
    except number_assets.AssetMoveError as exc:  # rolled back; legacy keeps its 200 error envelope
        logger.error(f"Breeding {breeding.id} not updated, a kit's certificate/photo could not follow: {exc}")
        return {"status": "error", "message": "Intyg eller foto kunde inte flyttas till det nya numret."}
    except IndividualNumberConflict as exc:  # a moved litter's new number: rolled back
        taken = ", ".join(exc.conflicts)
        return {
            "status": "error",
            "message": f"Kullen kan inte flyttas: individnumret {taken} finns redan. Inget har ändrats.",
            "problem_status": 409,
            "title": "Conflict",
        }
    except LitterMoveRefused as exc:  # a rabbit's number that cannot follow the litter: rolled back
        return {"status": "error", "message": str(exc), "problem_status": 409, "title": "Conflict"}
    except GenebankMixed as exc:  # the database's guard, at commit: a write the checks above did not see
        return genebank_mixed(str(exc))
    except IntegrityError as exc:  # another litter has the mother, father and date, or the herd's year has the number
        table = getattr(getattr(exc.__context__, "diag", None), "table_name", None)
        if table == "individual":  # a kit's number moving with a litter without a litter number
            return {
                "status": "error",
                "message": "Ett av kullens individnummer finns redan. Inget har ändrats.",
                "problem_status": 409,
                "title": "Conflict",
            }
        if table != "breeding":
            raise
        return {
            "status": "error",
            "message": "En annan kull har redan samma mor, far och datum eller samma kullnummer. Inget har ändrats.",
            "problem_status": 409,
            "title": "Conflict",
        }
    result = {"status": "success"}
    if date_warnings:
        result["warnings"] = date_warnings
    return result


def create_yearly_report_round(form, user_uuid=None):
    """
    Creates a new YearlyReportRound based on the form data.
    Only accessible to admin or manager users.
    """
    user = fetch_user_info(user_uuid)
    if not user or not (user.is_admin or user.is_manager):
        return {"status": "error", "message": "Forbidden"}
    try:
        new_round = YearlyReportRound.create(
            report_year=form.get("report_year"),
            start_date=form.get("start_date"),
            end_date=form.get("end_date"),
            is_active=form.get("is_active", False),
            created_by=user,
            # creation_date is set automatically
        )
        return {"status": "success", "round": new_round.id}
    except Exception as e:
        # ...existing error handling...
        return {"status": "error", "message": str(e)}


def update_yearly_report_round(round_id, form, user_uuid):
    """
    Updates an existing YearlyReportRound with data from the form.
    Only accessible to admin or manager users.
    """
    import utils.arsrapport as arsrapport  # pylint: disable=import-outside-toplevel  # it imports half the app

    user = fetch_user_info(user_uuid)
    if not (user.is_admin or user.is_manager):
        return {"status": "error", "message": "Forbidden"}
    try:
        with DATABASE.atomic():  # as save_round: the UPDATE holds the round row until the end_date has been followed
            yr_round = YearlyReportRound.get(YearlyReportRound.id == round_id)
            yr_round.start_date = form.get("start_date", yr_round.start_date)
            yr_round.end_date = form.get("end_date", yr_round.end_date)
            yr_round.is_active = form.get("is_active", yr_round.is_active)
            yr_round.manually_activated = form.get("manually_activated", yr_round.manually_activated)
            yr_round.report_year = form.get("report_year", yr_round.report_year)
            # Do not update 'created_by' or 'creation_date'
            yr_round.save()
            # Always, from the row read back under its lock: save() writes every column, so a form without end_date
            # may still write back one read before a save_round that moved it
            arsrapport.follow_end_date(YearlyReportRound.get_by_id(round_id))
        return {"status": "success", "round": yr_round.id}
    except YearlyReportRound.DoesNotExist:
        return {"status": "error", "message": "YearlyReportRound not found."}
    except Exception as e:
        # ...existing error handling...
        return {"status": "error", "message": str(e)}


def get_yearly_report_rounds_with_counts(user_uuid=None):
    """
    Retrieves all YearlyReportRounds along with the count of submitted YearlyHerdReports per round.
    Accessible to all users.
    """
    _user = fetch_user_info(user_uuid)
    try:
        rounds_query = (
            YearlyReportRound.select(
                YearlyReportRound,
                fn.COUNT(YearlyHerdReport.id).alias("report_count"),
                User.username.alias("created_by_username"),
            )
            .join(User, on=(YearlyReportRound.created_by == User.id))
            .switch(YearlyReportRound)
            .join(
                YearlyHerdReport,
                JOIN.LEFT_OUTER,
                on=((YearlyHerdReport.round == YearlyReportRound.id) & (YearlyHerdReport.status == "legacy")),
            )
            .group_by(YearlyReportRound, User.username)
            .dicts()
        )
        rounds = list(rounds_query)
        return rounds
    except Exception as e:
        logger.error(f"Error retrieving yearly report rounds: {e}")
        return []  # Return an empty list in case of error


def delete_yearly_report_round(round_id, user_uuid=None):
    """
    Deletes a YearlyReportRound entry if the user has the required permissions.
    """
    user = fetch_user_info(user_uuid)
    if not user or not (user.is_admin or user.is_manager):
        return {"status": "error", "message": "Unauthorized"}

    try:
        round_entry = YearlyReportRound.get_by_id(round_id)
        round_entry.delete_instance()
        return {"status": "success", "message": "Yearly report round deleted"}
    except YearlyReportRound.DoesNotExist:
        return {"status": "error", "message": "Yearly report round not found"}
    except Exception as e:
        logger.error(f"Error deleting yearly report round: {e}")
        return {
            "status": "error",
            "message": "An error occurred while deleting the round",
        }


def get_yearly_report_by_round(herd_id, round_id):
    try:
        report = (
            YearlyHerdReport.select()
            .where(
                (YearlyHerdReport.herd == herd_id)
                & (YearlyHerdReport.round == round_id)
                & (YearlyHerdReport.status == "legacy")
            )
            .get()
        )
        report_data = report.as_dict()
        # Parse the JSON data field
        report_data["data"] = json.loads(report_data["data"])
        return report_data
    except YearlyHerdReport.DoesNotExist:
        return None


def get_yearly_reports(round_id: int, genebank_id: int, full_account: bool = False) -> list[dict]:
    """
    Get all yearly reports for a specific round and genebank. The bank account is the herd's membership's
    (migration 58), its number cut to the last two digits unless `full_account` (admin, matrikel_admin; U2).
    """
    try:
        with DATABASE.atomic():
            account = (Membership.id, Membership.bank_account_number, Membership.bank_name)
            reports = (
                YearlyHerdReport.select(YearlyHerdReport, Herd, *account)
                .join(Herd)
                .join(Membership, JOIN.LEFT_OUTER)
                .where(
                    (YearlyHerdReport.round == round_id)
                    & (Herd.genebank == genebank_id)
                    & (YearlyHerdReport.status == "legacy")
                )
            )

            formatted_reports = []
            for r in reports:
                # Parse the JSON data field
                form_data = json.loads(r.data) if r.data else {}

                # Determine status based on the report data
                status = "Aktiv genbank"  # Default status
                if form_data.get("endingGenbank", False):
                    status = "Vill avsluta genbank"
                else:
                    males = form_data.get("numberOfMalesWithCertificate", 0)
                    females = form_data.get("numberOfFemalesWithCertificate", 0)
                    if males == 0 and females == 0:
                        status = "Automatisk avslutad: Saknar djur med intyg"
                    elif males == 0:
                        status = "Automatisk avslutad: Saknar hane med intyg"
                    elif females == 0:
                        status = "Automatisk avslutad: Saknar hona med intyg"

                # Format publish information based on allowPublication array
                publish_info = "Nej, ingen publicering"
                allow_publication = form_data.get("allowPublication") or []

                if "noPublication" in allow_publication:
                    publish_info = "Nej, ingen publicering"
                elif "all" in allow_publication:
                    excluded = []
                    if "noPhone" in allow_publication:
                        excluded.append("telefonnummer")
                    if "noEmail" in allow_publication:
                        excluded.append("e-postadress")
                    if "noAddress" in allow_publication:
                        excluded.append("postnummer och ort")

                    if not excluded:
                        publish_info = "Ja för publicering i Koharen"
                    else:
                        publish_info = f"Ja, men inte {' och '.join(excluded)}"
                else:
                    # Handle individual publication settings
                    excluded = []
                    if "noPhone" in allow_publication:
                        excluded.append("telefonnummer")
                    if "noEmail" in allow_publication:
                        excluded.append("e-postadress")
                    if "noAddress" in allow_publication:
                        excluded.append("postnummer och ort")

                    if excluded:
                        publish_info = f"Ja, men inte {' och '.join(excluded)}"
                    else:
                        # No tick is no answer: a legacy answer is never consent (GDPR session, Jonas 2026-11-23)
                        publish_info = "Ej angivet"

                membership = r.herd.membership if r.herd.membership_id else None
                number = membership and membership.bank_account_number
                report = {
                    "herd": r.herd.herd,  # Changed from genebank_number to herd
                    "name": r.herd.herd_name,
                    "status": status,
                    # Form data fields
                    "litter_count": form_data.get("numberOfLitters", 0),
                    "total_kits_born": form_data.get("totalBorn", 0),
                    "living_kits_6weeks": form_data.get("totalAliveAfterSixWeeks", 0),
                    "registered_females_yearend": form_data.get("numberOfFemalesWithCertificate", 0),
                    "registered_males_yearend": form_data.get("numberOfMalesWithCertificate", 0),
                    "breeding_females_used": form_data.get("numberOfFemalesUsedInBreeding", 0),
                    "breeding_males_used": form_data.get("numberOfMalesUsedInBreeding", 0),
                    # Privacy settings
                    "publish": publish_info,
                    # Contact and bank info - access through the joined Herd model
                    "email": (r.herd.email if "noEmail" not in allow_publication else None),
                    "phone": (r.herd.mobile_phone if "noPhone" not in allow_publication else None),
                    "address": (r.herd.physical_address if "noAddress" not in allow_publication else None),
                    "bank_account": (number if full_account else account_end(number)),
                    "bank_name": membership and membership.bank_name,
                    # Additional fields
                    "eligible_for_support": form_data.get("eligibleForSupport", False),
                    "defects_malformations": form_data.get("defectsMalformations", ""),
                    # Disease cases from form data
                    "disease_cases": format_disease_cases(form_data.get("diseases", {})),
                    "submission_date": (r.report_date.strftime("%Y-%m-%d") if r.report_date else None),
                    "fullname": r.generated_by.fullname,
                }
                formatted_reports.append(report)

            return formatted_reports
    except Exception as e:
        logger.error(f"Failed to get yearly reports: {str(e)}")
        raise


def format_disease_cases(diseases: dict) -> str:
    """Format disease cases into a readable string."""
    cases = []
    for disease, data in diseases.items():
        if data.get("numberOfAffectedRabbits"):
            if disease == "other" and data.get("diseaseName"):
                cases.append(f"{data['diseaseName']}: {data['numberOfAffectedRabbits']} ({data.get('age', '')})")
            else:
                cases.append(f"{disease}: {data['numberOfAffectedRabbits']} ({data.get('age', '')})")
    return "; ".join(cases) if cases else "Inga rapporterade sjukdomsfall"


def export_yearly_reports_csv(round_id: int, genebank_id: int, full_account: bool = False) -> str:
    """Export yearly reports as CSV data."""
    try:
        reports = get_yearly_reports(round_id, genebank_id, full_account)

        # CSV Headers in Swedish - exactly matching the table view
        headers = [
            "Besättningsnummer",
            "Namn",
            "Status",
            "Antal kullar under året",
            "Totalt antal födda ungar under året",
            "Totalt antal levande ungar efter 6 veckor",
            "Registrerade honor vid årsskiftet i genbanken, antal",
            "Registrerade hanar vid årsskiftet i genbanken, antal",
            "Använda honor i avel under året, antal",
            "Använda hanar i avel under året, antal",
            "Publicering i Koharen",
            "E-post",
            "Uppfyller kraven för stöd",
            "Bankkontonr",
            "Bank",
            "Defekter/missbildningar",
            "Sjukdomsfall under året",
            "Datum för ifyllnad",
            "Ifylld av",
        ]

        buf = io.StringIO()
        # QUOTE_ALL: a CR, LF or separator inside a value can never start a new cell or row.
        writer = csv.writer(buf, delimiter=";", lineterminator="\n", quoting=csv.QUOTE_ALL)
        writer.writerow(headers)
        for report in reports:
            writer.writerow(
                [
                    csv_cell(v)
                    for v in (
                        report["herd"],
                        report["name"],
                        report["status"],
                        report["litter_count"],
                        report["total_kits_born"],
                        report["living_kits_6weeks"],
                        report["registered_females_yearend"],
                        report["registered_males_yearend"],
                        report["breeding_females_used"],
                        report["breeding_males_used"],
                        report["publish"],
                        report["email"],
                        "Ja" if report["eligible_for_support"] else "Nej",
                        report["bank_account"],
                        report["bank_name"],
                        report["defects_malformations"],
                        report["disease_cases"] or "Inga rapporterade sjukdomsfall",
                        report["submission_date"],
                        report["fullname"],
                    )
                ]
            )

        # Add BOM for Excel to properly detect UTF-8
        return "\ufeff" + buf.getvalue().rstrip("\n")
    except Exception as e:
        logger.error(f"Failed to export yearly reports as CSV: {str(e)}")
        raise


# ---------------------------------------------------------------------------
# Audit log helpers
# ---------------------------------------------------------------------------

# Maps audited table → lambda to resolve genebank_id from record_id.
# hbuser is intentionally excluded — audit access for hbuser is admin-only.
_AUDIT_GENEBANK_LOOKUP = {
    "individual": lambda rid: Individual.get_by_id(int(rid)).origin_herd.genebank_id,
    "breeding": lambda rid: Breeding.get_by_id(int(rid)).breeding_herd_id.genebank_id,
    "bunny": lambda rid: Bunny.get_by_id(int(rid)).breeding.breeding_herd_id.genebank_id,
    "herd": lambda rid: Herd.get_by_id(int(rid)).genebank_id,
    "weight": lambda rid: Weight.get_by_id(int(rid)).individual.origin_herd.genebank_id,
    "bodyfat": lambda rid: Bodyfat.get_by_id(int(rid)).individual.origin_herd.genebank_id,
    "individualdisease": lambda rid: IndividualDisease.get_by_id(int(rid)).individual.origin_herd.genebank_id,
    "herd_tracking": lambda rid: HerdTracking.get_by_id(int(rid)).herd.genebank_id,
    "color": lambda rid: Color.get_by_id(int(rid)).genebank_id,
}


def get_audit_genebank_id(table_name, record_id):
    """Resolve genebank_id from a table name and record ID.
    Returns genebank_id or None if table is hbuser or record not found."""
    lookup = _AUDIT_GENEBANK_LOOKUP.get(table_name)
    if lookup is None:
        return None
    try:
        return lookup(record_id)
    except (DoesNotExist, AttributeError, ValueError):  # ValueError: a marker row such as an export's
        return None


# Broad safety net. Primary target is auth_data
# (current schema); password_hash / password / salt cover any pre-v6
# rows and future accidental leaks from renamed columns.
SENSITIVE_AUDIT_KEYS = frozenset(
    {
        "auth_data",  # authenticators.auth_data — current password path
        "password_hash",  # hbuser.password_hash — belt for pre-v6 audit rows
        "password",  # generic — any table
        "salt",  # generic — any table
        "registration_key",  # individual.registration_key — answers a registration, #426
    }
)
# Extend when adding a new sensitive column anywhere in AUDITED_TABLES.


def _strip_sensitive(row):
    for key in ("old_data", "new_data"):
        payload = row.get(key)
        if isinstance(payload, dict):
            for k in SENSITIVE_AUDIT_KEYS:
                payload.pop(k, None)
    return row


def query_audit_log(
    *,
    table_name=None,
    record_id=None,
    changed_by=None,
    date_from=None,
    date_to=None,
    operation=None,
    page=1,
    per_page=50,
):
    """
    Paginated audit_log reader for the v2 adminpanel.

    Default sort changed_at DESC (index-served); per_page hard-capped at
    200. Every returned row passes _strip_sensitive() regardless of age. Runs under a 5 s statement_timeout — a tripped
    timeout surfaces as peewee.OperationalError, which the route maps to a 503
    problem+json. `refs` and `titles` name what the numbers in the rows point at (#663, utils/audit_refs.py).
    """
    q = AuditLog.select()
    if table_name:
        q = q.where(AuditLog.table_name == table_name)
    if record_id:
        q = q.where(AuditLog.record_id == record_id)
    if changed_by:
        q = q.where(AuditLog.changed_by == changed_by)
    if date_from:
        q = q.where(AuditLog.changed_at >= date_from)
    if date_to:
        q = q.where(AuditLog.changed_at <= date_to)
    if operation:
        q = q.where(AuditLog.operation == operation)

    page = max(page, 1)
    per_page = min(max(per_page, 1), 200)  # hard cap

    with DATABASE.atomic():
        # Flask-side query timeout — scoped to this transaction.
        DATABASE.execute_sql("SET LOCAL statement_timeout = '5s'")
        total = q.count()
        rows = [
            _strip_sensitive(
                {
                    "id": r.id,
                    "table_name": r.table_name,
                    "record_id": r.record_id,
                    "operation": r.operation,
                    "old_data": r.old_data,
                    "new_data": r.new_data,
                    "changed_fields": r.changed_fields,
                    "changed_by": r.changed_by,
                    "changed_at": r.changed_at.isoformat() if r.changed_at else None,
                }
            )
            for r in q.order_by(AuditLog.changed_at.desc()).paginate(page, per_page)
        ]
        refs, titles = audit_refs_and_titles(rows)
    return {"rows": rows, "refs": refs, "titles": titles, "total": total, "page": page, "per_page": per_page}


def get_online_users(minutes=5):
    """
    Users active within the last `minutes`. Thin read for the
    admin-only endpoint — auth lives in @admin_required, unlike the
    legacy get_active_users() which serves /api/active_users and stays
    untouched.
    """
    threshold = datetime.now() - timedelta(minutes=minutes)
    q = User.select().where(User.last_active >= threshold).order_by(User.last_active.desc())
    return [
        {
            "username": u.username,
            "fullname": u.fullname,
            "last_active": u.last_active.isoformat() if u.last_active else None,
        }
        for u in q
    ]


def get_demo_sync_status():
    """
    Latest demo_sync_status row + staleness flag.

    Raw SQL by design: the table is operational telemetry written by
    scripts/sync-demo-db.sh, not member data (not in AUDITED_TABLES).
    `stale` = the newest FINISHED run is older than 26 h — the cron is
    nightly, so >26 h means it did not run; a still-running latest row
    does not reset staleness. Empty table → stale with all-null fields.
    """
    cursor = DATABASE.execute_sql(
        """
        SELECT started_at, finished_at, success, detail, rows_synced,
               (SELECT coalesce(max(finished_at) >= now() - interval '26 hours', false)
                FROM demo_sync_status WHERE finished_at IS NOT NULL) AS fresh
        FROM demo_sync_status
        ORDER BY id DESC
        LIMIT 1
        """
    )
    row = cursor.fetchone()
    if row is None:
        return {
            "started_at": None,
            "finished_at": None,
            "success": None,
            "detail": None,
            "rows_synced": None,
            "stale": True,
        }
    started_at, finished_at, success, detail, rows_synced, fresh = row
    return {
        "started_at": started_at.isoformat() if started_at else None,
        "finished_at": finished_at.isoformat() if finished_at else None,
        "success": success,
        "detail": detail,
        "rows_synced": rows_synced,
        "stale": not fresh,
    }


def _genebank_letters():
    """Genebank id -> initial letter (Gotland→G, Mellerud→M) for role_summary."""
    return {gb.id: gb.name[:1].upper() for gb in Genebank.select()}


def _role_summary(user, letters):
    """
    Short computed role label:
    "admin" | "manager(G,M)" | "helper(G)" | "viewer(G)" | "owner(2 besättningar)" |
    "ingen roll". Precedence: admin > manager > viewer > owner.
    matrikel_admin is no studbook role and is never hidden by that
    precedence: it is appended ("manager(G) + matrikel_admin") or stands
    alone, so the panel shows who may write the member registry.
    """
    privs = user.privileges
    label = _studbook_role_summary(privs, letters)
    if any(p.get("level") == "matrikel_admin" for p in privs):
        return "matrikel_admin" if label == "ingen roll" else f"{label} + matrikel_admin"
    return label


def _studbook_role_summary(privs, letters):
    if any(p.get("level") == "admin" for p in privs):
        return "admin"
    for level in ("manager", "helper", "viewer"):
        ids = [p.get("genebank") for p in privs if p.get("level") == level]
        if ids:
            return f"{level}({','.join(letters.get(i, '?') for i in ids)})"
    owners = [p for p in privs if p.get("level") == "owner"]
    if owners:
        n = len(owners)
        return f"owner({n} besättning{'ar' if n != 1 else ''})"
    return "ingen roll"


def _admin_user_row(u, letters):
    """List-row shape (S3.8 AdminUserListItem) — detail extends this."""
    return {
        "id": u.id,
        "username": u.username,
        "email": u.email,
        "fullname": u.fullname,
        "validated": bool(u.validated),
        "v2_prod_access": bool(u.v2_prod_access),
        "is_active": bool(u.is_active),
        "last_active": u.last_active.isoformat() if u.last_active else None,
        "role_summary": _role_summary(u, letters),
        "google_linked": bool(u.google_email),
    }


def list_admin_users(
    *,
    role=None,
    validated=None,
    active=None,
    v2_prod_access=None,
    active_since=None,
    search=None,
    page=1,
    per_page=25,
    sort="last_active",
    direction="desc",
):
    """
    Paginated admin user list. validated/active/v2_prod_access/
    active_since/search sort in SQL; the role filter runs Python-side
    (privileges live in a TEXT JSON column) BEFORE total/slicing so
    pagination stays correct — hbuser is small (hundreds of rows).
    """
    q = User.select()
    if validated is not None:
        q = q.where(User.validated == validated)
    if active is not None:
        q = q.where(User.is_active == active)
    if v2_prod_access is not None:
        q = q.where(User.v2_prod_access == v2_prod_access)
    if active_since is not None:
        q = q.where(User.last_active >= active_since)
    words = search_words(search)
    if words:
        # A word that is a number may be the account number: "174", "Anna 174".
        match = words_or_number(words, lambda ws: every_word(ws, User.username, User.email, User.fullname), User.id)
        # "Konto 174" and "konto174", as the inbox names an account. ASCII digits, bounded to int4.
        number = re.fullmatch(r"(?:konto\s*)?([0-9]{1,10})", search.strip(), re.IGNORECASE)
        if number and int(number[1]) <= 2_147_483_647:
            match = match | (User.id == int(number[1]))
        q = q.where(match)
    sort_map = {
        "username": User.username,
        "email": User.email,
        "fullname": User.fullname,
        "last_active": User.last_active,
    }
    field = sort_map.get(sort, User.last_active)
    q = q.order_by(field.desc() if direction == "desc" else field.asc())

    users = list(q)
    if role == "none":
        users = [u for u in users if not u.privileges]
    elif role:
        users = [u for u in users if any(p.get("level") == role for p in u.privileges)]

    total = len(users)
    page = max(page, 1)
    per_page = min(max(per_page, 1), 200)
    start = (page - 1) * per_page
    letters = _genebank_letters()
    return {
        "users": [_admin_user_row(u, letters) for u in users[start : start + per_page]],
        "total": total,
        "page": page,
        "per_page": per_page,
    }


def get_admin_user_detail(u_id):
    """
    Full admin user detail: the list row + uuid, _privileges,
    picture/google fields (S3.8 AdminUserDetail). Returns None if the
    user does not exist. NOTE: hbuser has no created_at column today
    (database.py:929) — omitted per the spec's verify-at-impl clause.
    """
    u = User.get_or_none(User.id == u_id)
    if u is None:
        return None
    row = _admin_user_row(u, _genebank_letters())
    row.update(
        {
            "uuid": str(u.uuid),
            "_privileges": u.privileges,
            "profile_picture": u.profile_picture,
            "google_picture": u.google_picture,
            "google_name": u.google_name,
            "google_email": u.google_email,
            "use_google_picture": bool(u.use_google_picture),
        }
    )
    return row


def edit_admin_user(u_id, fields):
    """
    Admin-only profile update. `fields` is a pre-validated
    subset of {fullname, email} — role writes go through update_role
    (POST /api/v2/admin/role) and flags through their dedicated endpoints;
    the endpoint rejects everything else before calling this.
    """
    user = User.get_or_none((User.id == u_id) & not_erased())
    if user is None:
        raise ValueError("user-not-found")
    if is_pseudonym(fields.get("email")):
        raise ValidationError("reserved-address", "Adressen är reserverad för konton som har tömts.")
    try:
        _save_user_fields(user, fields, ("fullname", "email"))
    except User.DoesNotExist as exc:
        raise ValueError("user-not-found") from exc
    return get_admin_user_detail(u_id)


def set_v2_prod_access(u_id, enabled):
    """Toggle hbuser.v2_prod_access. Audited via trigger."""
    user = User.get_or_none(User.id == u_id)
    if user is None:
        raise ValueError("user-not-found")
    user.v2_prod_access = bool(enabled)
    user.save(only=[User.v2_prod_access])  # never a stale is_active/_privileges
    return {"id": user.id, "v2_prod_access": bool(user.v2_prod_access)}


def set_validated(u_id, validated):
    """
    Toggle hbuser.validated: the course is done. The legacy Google login
    requires it, and so do the legacy frontend's functions and the token login
    when the access rules are off (legacy_compat.refusal). Audited via trigger.
    """
    user = User.get_or_none(User.id == u_id)
    if user is None:
        raise ValueError("user-not-found")
    user.validated = bool(validated)
    user.save(only=[User.validated])  # never a stale is_active/_privileges
    return {"id": user.id, "validated": bool(user.validated)}


LITTER_FIELDS = ("mother_id", "father_id", "birth_date", "breeding_herd_id")  # why a litter row is in the history
# _apply_changes' first pass moves a number aside as "~" + the new one: a renumber's step that is never shown
_MOVED_ASIDE = fn.COALESCE(fn.LEFT(fn.jsonb_extract_path_text(AuditLog.new_data, "number"), 1), "") == "~"


def _litter_at(litter_id, audit_id):
    """
    The litter as it was at the change `audit_id`, as the page names it (kull 1 född 2026-06-10). Each of its number
    and birth date from its latest audit row before that holds the field, else the first later row's old values that
    hold it (a renumber or delete since), else as it is now: an imported v1 row holds only the fields it changed.
    """
    rows = AuditLog.select(AuditLog.old_data, AuditLog.new_data).where(
        (AuditLog.table_name == "breeding") & (AuditLog.record_id == str(litter_id))
    )
    snaps = [row.new_data for row in rows.where(AuditLog.id < audit_id).order_by(AuditLog.id.desc())]
    snaps += [row.old_data for row in rows.where(AuditLog.id > audit_id).order_by(AuditLog.id)]
    if (litter := Breeding.get_or_none(Breeding.id == litter_id)) is not None:
        snaps.append({"litter_number": litter.litter_number, "birth_date": litter.birth_date})
    known = {
        key: next((snap[key] for snap in snaps if snap and key in snap), None)
        for key in ("litter_number", "birth_date")
    }
    if not any(snap and ("litter_number" in snap or "birth_date" in snap) for snap in snaps):
        return "okänd"
    number, born = known["litter_number"], known["birth_date"]
    # a renumber's first pass moves the number aside as its negative (_apply_changes)
    name = f"kull {abs(number)}" if number is not None else "kull utan nummer"
    return f"{name} född {str(born)[:10]}" if born else name


def _rabbit_rows(entries):
    """
    The rabbit's own rows as people know them: its litter by number and date, and a renumber's number from the one
    before the first pass (the row that only moved it aside is not read, _audit_history). Returns the rows to show.
    """
    shown = []
    for e in entries:
        if e.table_name == "individual" and e.operation == "UPDATE" and e.changed_fields:
            old = (e.old_data or {}).get("number")
            if isinstance(old, str) and old.startswith("~"):
                aside = (
                    AuditLog.select(AuditLog.old_data)
                    .where(
                        (AuditLog.table_name == "individual")
                        & (AuditLog.record_id == e.record_id)
                        & (AuditLog.transaction_id == e.transaction_id)
                        & (AuditLog.id < e.id)
                        & (fn.jsonb_extract_path_text(AuditLog.new_data, "number") == old)
                    )
                    .order_by(AuditLog.id.desc())
                    .first()
                )
                if aside is not None:
                    e.old_data = {**e.old_data, "number": aside.old_data.get("number")}
                else:  # never a "~" number on the page
                    e.changed_fields = [f for f in e.changed_fields if f != "number"]
                    if not e.changed_fields:
                        continue
            if "breeding_id" in e.changed_fields:
                for snap in (e.old_data, e.new_data):
                    if snap and snap.get("breeding_id") is not None:
                        snap["breeding_id"] = _litter_at(snap["breeding_id"], e.id)
        shown.append(e)
    return shown


def _litter_periods(individual_id):
    """(breeding id, after, before) for each litter the rabbit was in: audit ids of its INSERT or its move into the
    litter, and of its move out. Ids, not times, since one transaction's rows share a time. None: no bound."""
    own = (AuditLog.table_name == "individual") & (AuditLog.record_id == str(individual_id))
    created = AuditLog.select(AuditLog.id).where(own & (AuditLog.operation == "INSERT")).order_by(AuditLog.id).scalar()
    moves = list(
        AuditLog.select(AuditLog.id, AuditLog.old_data, AuditLog.new_data)
        .where(own & (AuditLog.operation == "UPDATE") & AuditLog.changed_fields.contains("breeding_id"))
        .order_by(AuditLog.id)
    )
    if not moves:
        now_in = Individual.select(Individual.breeding).where(Individual.id == individual_id).scalar()
        return [(now_in, created, None)] if now_in is not None else []
    periods = [(moves[0].old_data.get("breeding_id"), created, moves[0].id)]
    for move, following in zip(moves, [*moves[1:], None], strict=True):
        periods.append((move.new_data.get("breeding_id"), move.id, following.id if following else None))
    return [period for period in periods if period[0] is not None]


def get_audit_history(table_name, record_id, page=1, per_page=25, changed_by=None, from_date=None, to_date=None):
    """Returns paginated audit log entries for a specific record."""
    with snapshot_read():  # a rabbit's litter periods and the rows they pick, from one snapshot
        return _audit_history(table_name, record_id, page, per_page, changed_by, from_date, to_date)


def _audit_history(table_name, record_id, page, per_page, changed_by, from_date, to_date):
    per_page = min(per_page, 100)

    wanted = (AuditLog.table_name == table_name) & (AuditLog.record_id == str(record_id))
    if table_name == "individual":  # its litters' parents and birth date, while the rabbit was in each (#484)
        for litter_id, after, before in _litter_periods(int(record_id)):
            litter = (AuditLog.table_name == "breeding") & (AuditLog.record_id == str(litter_id))
            litter &= (AuditLog.operation == "UPDATE") & AuditLog.changed_fields.contains_any(*LITTER_FIELDS)
            if after is not None:
                litter &= AuditLog.id > after
            if before is not None:
                litter &= AuditLog.id < before
            wanted |= litter
        wanted &= ~((AuditLog.table_name == "individual") & _MOVED_ASIDE)
    query = AuditLog.select().where(wanted)

    if changed_by:
        query = query.where(AuditLog.changed_by == changed_by)
    if from_date:
        query = query.where(AuditLog.changed_at >= from_date)
    if to_date:
        query = query.where(AuditLog.changed_at <= to_date)

    total = query.count()
    # id too: one transaction's rows share a time, and pages must not repeat or skip one of them
    entries = list(query.order_by(AuditLog.changed_at.desc(), AuditLog.id.desc()).paginate(page, per_page))
    if table_name == "individual":  # a litter row shows what it is there for, its parents by number as the page does
        litter_rows = []
        for e in (e for e in entries if e.table_name == "breeding"):
            e.changed_fields = [f for f in e.changed_fields if f in LITTER_FIELDS]
            e.old_data, e.new_data = (
                {k: v for k, v in snap.items() if k in ("breeding_id", *LITTER_FIELDS)} if snap else snap
                for snap in (e.old_data, e.new_data)
            )
            litter_rows += [snap for snap in (e.old_data, e.new_data) if snap]
        ids = {snap[key] for snap in litter_rows for key in ("mother_id", "father_id") if snap.get(key)}
        numbers = dict(Individual.select(Individual.id, Individual.number).where(Individual.id.in_(ids)).tuples())
        herd_ids = {snap["breeding_herd_id"] for snap in litter_rows if snap.get("breeding_herd_id")}
        herds = dict(Herd.select(Herd.id, Herd.herd).where(Herd.id.in_(herd_ids)).tuples())
        # Ids become today's numbers, as the page names rabbits and herds; an id no longer there is no number.
        for snap in litter_rows:
            for key, names in (("mother_id", numbers), ("father_id", numbers), ("breeding_herd_id", herds)):
                if snap.get(key) is not None:
                    snap[key] = names.get(snap[key], "okänd")
        entries = _rabbit_rows(entries)

    return {
        "status": "success",
        "data": [
            {
                "id": e.id,
                "schema_name": e.schema_name,
                "operation": e.operation,
                "changed_fields": e.changed_fields,
                "old_data": e.old_data,
                "new_data": e.new_data,
                "changed_by": e.changed_by,
                "changed_at": e.changed_at.isoformat() if e.changed_at else None,
                "transaction_id": e.transaction_id,
                "reason": e.reason,
                "table_name": e.table_name,
            }
            for e in entries
        ],
        "refs": audit_refs((snap for e in entries for snap in (e.old_data, e.new_data)), RECORD_KINDS),
        "total": total,
        "page": page,
        "per_page": per_page,
    }


# Columns the generic audit undo never writes. The domain services keep state derived from
# them in step and guard the change; a raw UPDATE here would bypass both.
# - bunny.individual_id: the roster link, owned by promote/unpromote (certificate guard, voiding).
#   bunny.fate is not listed: the bunny CHECK refuses a fate that disagrees with the link, so
#   undoing the fate of an unlinked bunny works and a lifecycle undo cannot half-apply. A restore
#   whose snapshot holds another link skips fate along with it.
# - individual: origin_herd_id and breeding_id (the BIRTH herd_tracking row, the litter's pedigree
#   check), number (certificate PDF and photo keys), digital_certificate and certificate (digital
#   is issued only with a signed PDF, never beside a paper one; clearing either opens unpromote's
#   certificate guard), voided, voided_at, is_active, sex (#368: ChangeSex's rules, the
#   certificate's and the litters', and a sex request's approval).
# - breeding: birth_date and breeding_herd_id (the kits' BIRTH rows and numbers), litter_number
#   (the kits' numbers; renumbering passes through a temporary negative value).
_AUDIT_UNDO_SKIP = {
    "bunny": {"individual_id"},
    "individual": {
        "origin_herd_id",
        "breeding_id",
        "number",
        "digital_certificate",
        "certificate",
        "certificate_date",
        "voided",
        "voided_at",
        "is_active",
        "sex",
    },
    "breeding": {"birth_date", "breeding_herd_id", "litter_number"},
}


# A herd's identity and ownership are admin-only (the primary key herd_id is never written by
# undo). Its *_privacy columns hold None or one of the levels update_herd accepts.
_AUDIT_HERD_ADMIN_COLUMNS = {"herd", "genebank_id"}
# #117, spec Granskningsloggen: the contact changes only where its rules run (link_herd, the contact
# patch, the lifecycle), not by undo, not even by admin. The history keeps no contact values, so an
# old privacy written back would apply to a newer value.
_AUDIT_HERD_CONTACT_COLUMNS = {
    "membership_id",
    "contact_member_id",
    "contact_pending",
    *(f"{column}_privacy" for column in HERD_CONTACT_COLUMNS),
}
# Migration 58: the support account is the membership's, and old herd snapshots never write it back to the herd.
_AUDIT_HERD_BANK_COLUMNS = set(HERD_BANK_FIELDS)
_AUDIT_PRIVACY_LEVELS = ("public", "authenticated", "private")


# shortcut: same contract as invalid_privacy_field in the herd-privacy fix; call that once it is merged.
def _audit_invalid_privacy_field(fields):
    """The first *_privacy column in `fields` that holds anything but None or a privacy level, else None."""
    bad = (k for k, v in fields.items() if k.endswith("_privacy") and v not in (None, *_AUDIT_PRIVACY_LEVELS))
    return next(bad, None)


def _audit_undo_locked(table_name, is_admin):
    """The columns of `table_name` that an audit revert/restore by this user must not write."""
    locked = _AUDIT_UNDO_SKIP.get(table_name, set())
    if table_name == "herd":
        locked = locked | _AUDIT_HERD_CONTACT_COLUMNS | _AUDIT_HERD_BANK_COLUMNS
        return locked | (set() if is_admin else _AUDIT_HERD_ADMIN_COLUMNS)
    return locked


def _audit_undo_refusal(table_name, values, is_admin):
    """
    Why an audit revert/restore that writes `values` (column -> value) to `table_name` is refused,
    or None. A restore leaves the locked columns out of `values` first: it skips them.
    """
    held = set(values) & _audit_undo_locked(table_name, is_admin)
    if contact := ", ".join(sorted(held & _AUDIT_HERD_CONTACT_COLUMNS)):  # only a herd's locked set holds them
        return f"{contact} kan inte ångras eller återställas här. Ändra besättningens kontakt i stället."
    if held & _AUDIT_HERD_BANK_COLUMNS:
        return "Kontot för stödet finns nu på medlemskapet och kan inte ångras eller återställas här."
    held = ", ".join(sorted(held))
    if held and table_name == "herd":
        return f"Bara admin kan ändra {held} på en besättning."
    if held:
        return f"{held} kan inte ångras eller återställas här. Ändra via kaninen, kullen eller kullplatsen i stället."
    if table_name == "herd" and (bad := _audit_invalid_privacy_field(values)):
        return f"Ogiltigt värde för {bad}: måste vara public, authenticated, private eller null."
    return None


def _stored_row(table_name, pk_col, record_id):
    """The stored row of `table_name`/`record_id` as the JSON the audit snapshots use, or None."""
    row = DATABASE.execute_sql(
        f'SELECT row_to_json(t) FROM "{table_name}" t WHERE "{pk_col}" = %s', (record_id,)
    ).fetchone()
    return row[0] if row else None


def _audit_pedigree_cycle_error(table_name, record_id, values):
    """
    Why an audit revert/restore that writes `values` (column -> value) to `table_name`/`record_id`
    is refused (a pedigree cycle or a voided parent), or None. Takes the herd-tracking locks in the global
    order first, so a concurrent update_breeding/update_individual/unpromote on the same rows
    serialises with the check. Also refuses litter sizes that would leave more alive at 6 weeks than born, or a
    size below the kits in the litter, the rules update_breeding enforces, decided on the row locked here and, as
    there, only when a size changes: a restore that writes back a historical row's unchanged sizes is not refused.
    """
    if table_name == "breeding" and ("litter_size" in values or "litter_size6w" in values):
        stored = Breeding.select().where(Breeding.id == int(record_id)).for_update().get_or_none()
        if stored is not None:
            stored_sizes = (stored.litter_size, stored.litter_size6w)
            sizes = (values.get("litter_size", stored_sizes[0]), values.get("litter_size6w", stored_sizes[1]))
            if sizes != stored_sizes and None not in sizes and int(sizes[1]) > int(sizes[0]):
                return LITTER_SIZE6W_ABOVE_BORN
            written = [None if new in (None, old) else int(new) for new, old in zip(sizes, stored_sizes, strict=True)]
            if refusal := count_floor_refusal(stored, *written):  # the kits in the litter, as update_breeding
                return refusal
    if table_name == "breeding" and ("father_id" in values or "mother_id" in values):
        stored = Breeding.select().where(Breeding.id == int(record_id)).for_update().get_or_none()
        if stored is None:
            return None
        father = values.get("father_id", stored.father_id)
        mother = values.get("mother_id", stored.mother_id)
        if (father, mother) == (stored.father_id, stored.mother_id):
            return None
        kits = Individual.select(Individual.id).where(Individual.breeding_id == stored.id)
        if kits.clone().where(not_voided()).exists():  # the registered rabbits' parents: the correction (#484 §6)
            return PARENTS_BY_CORRECTION
        kit_ids = [kit.id for kit in kits]
        new_parents = [p for p in (father, mother) if p is not None and p not in (stored.father_id, stored.mother_id)]
        lock_individuals(kit_ids + [p for p in (father, mother) if p is not None])  # a sex change waits (#368)
        # An unpromoted (voided) rabbit cannot become a parent again; decided under its lock.
        if Individual.select().where(Individual.id.in_(new_parents) & Individual.voided).exists():
            return "Föräldern är makulerad och kan inte återställas"
        # A role its sex contradicts, as the litter's own writes check it: the sex may have changed since (#368).
        # Both resulting parents, also a stored one swapped into the other role or named twice.
        rows = {row.id: row for row in Individual.select().where(Individual.id.in_([father, mother]))}
        if errors := validate_parent_roles(rows.get(mother), rows.get(father)):
            return errors[0]
        return pedigree_cycle_error(kit_ids, father, mother)
    return None


# Rows not written by the trigger (schema_name 'v1': the old Stamboken's change
# logs, imported once at cutover by a script in the ops repo) hold partial
# snapshots in v1's value format.
IMPORTED_AUDIT_MESSAGE = "Historik från gamla Stamboken kan inte ångras"
# the herd's contact columns as the admin history names them (auditLabels.ts)
_HERD_CONTACT_LABELS = {
    "name": "Namn",
    "email": "E-post",
    "mobile_phone": "Mobiltelefon",
    "wire_phone": "Fast telefon",
    "physical_address": "Adress",
    "www": "Hemsida",
}


def revert_audit_entry(audit_id, fields=None, is_admin=False):
    """Revert specific fields (or all) from an UPDATE audit entry.
    Returns (dict, status_code) tuple."""
    try:
        entry = AuditLog.get_by_id(audit_id)
    except AuditLog.DoesNotExist:
        return {"status": "error", "message": "Granskningsposten finns inte"}, 404

    if entry.schema_name != "public":
        return {"status": "error", "message": IMPORTED_AUDIT_MESSAGE}, 400

    if entry.operation != "UPDATE":
        return {"status": "error", "message": "Kan bara ångra UPDATE-poster"}, 400

    if entry.old_data is None:
        return {"status": "error", "message": "Ingen gammal data att ångra till"}, 400

    table_name = entry.table_name
    if table_name not in AUDITED_TABLES:
        return {"status": "error", "message": "Okänd tabell"}, 400

    pk_col = AUDITED_TABLES[table_name][0]

    if fields is None:
        fields = entry.changed_fields or []
    else:
        # Only allow fields that were actually changed in this entry
        allowed = set(entry.changed_fields or [])
        invalid = [f for f in fields if f not in allowed]
        if invalid:
            return {"status": "error", "message": f"Fälten ändrades inte i denna post: {invalid}"}, 400

    valid_cols = {c.name for c in DATABASE.get_columns(table_name)}

    set_clauses = []
    params = []
    values = {}
    bank_ignored = False
    skipped = []  # #117: the history keeps no herd contact values, so they cannot be written back
    for field in fields:
        if table_name == "herd" and field in BANK_PRIVACY_FIELDS:  # fixed 'private' (#33): ignored, not an error
            bank_ignored = True
            continue
        if field == pk_col:
            continue
        if field not in valid_cols:
            return {"status": "error", "message": f"Ogiltigt fält: {field}"}, 400
        if field in entry.old_data:
            set_clauses.append(f'"{field}" = %s')
            params.append(entry.old_data[field])
            values[field] = entry.old_data[field]
        elif table_name == "herd" and field in HERD_CONTACT_COLUMNS:
            skipped.append(field)
    skipped_labels = ", ".join(_HERD_CONTACT_LABELS[f] for f in HERD_CONTACT_COLUMNS if f in skipped)
    done = "Ändring ångrad"
    if skipped:
        done += f" utom {skipped_labels}: historiken sparar inte de värdena."

    if refusal := _audit_undo_refusal(table_name, values, is_admin):
        return {"status": "error", "message": refusal}, 409

    if not set_clauses:
        if bank_ignored:  # only bank privacy was selected (e.g. a migration 40 entry): nothing to write
            return {"status": "success", "message": done}, 200
        if skipped:
            message = f"Inga fält att ångra: historiken sparar inte värdena för {skipped_labels}."
            return {"status": "error", "message": message}, 400
        return {"status": "error", "message": "Inga fält att ångra"}, 400

    params.append(entry.record_id)

    try:
        with DATABASE.atomic():
            if cycle := _audit_pedigree_cycle_error(table_name, entry.record_id, values):
                return {"status": "error", "message": cycle}, 409
            cursor = DATABASE.execute_sql(
                f'UPDATE "{table_name}" SET {", ".join(set_clauses)} WHERE "{pk_col}" = %s',
                params,
            )
            if cursor.rowcount == 0:
                return {"status": "error", "message": "Posten hittades inte"}, 404
    except Exception as e:
        return {"status": "error", "message": f"Ångra misslyckades: {e}"}, 409

    return {"status": "success", "message": done}, 200


def restore_record(table_name, record_id, audit_id, is_admin=False):
    """Restore a record to the state before a specific audit entry.
    Returns (dict, status_code) tuple."""
    if table_name not in AUDITED_TABLES:
        return {"status": "error", "message": "Okänd tabell"}, 400

    try:
        entry = AuditLog.get_by_id(audit_id)
    except AuditLog.DoesNotExist:
        return {"status": "error", "message": "Granskningsposten finns inte"}, 404

    if entry.table_name != table_name or entry.record_id != str(record_id):
        return {"status": "error", "message": "Granskningsposten matchar inte posten"}, 400

    if entry.schema_name != "public":
        return {"status": "error", "message": IMPORTED_AUDIT_MESSAGE}, 400

    if entry.operation != "UPDATE":
        return {"status": "error", "message": "Kan bara återställa från UPDATE-poster"}, 400

    snapshot = entry.old_data
    if snapshot is None:
        return {"status": "error", "message": "Ingen ögonblicksbild tillgänglig"}, 400

    # Restore-time excluded set = snapshot_excluded: those fields are absent
    # from snapshots and cannot be restored.
    pk_col, snapshot_excluded, _cde = AUDITED_TABLES[table_name]
    valid_cols = {c.name for c in DATABASE.get_columns(table_name)}
    # Skip PK, snapshot-excluded columns, and unknown columns
    skip = {pk_col} | set(snapshot_excluded)

    wanted = {field: value for field, value in snapshot.items() if field not in skip and field in valid_cols}
    current = _stored_row(table_name, pk_col, record_id)
    if current is None:
        return {"status": "error", "message": "Posten hittades inte"}, 404
    # Locked columns are skipped and the rest of the snapshot is restored. They are never written,
    # not even with the value they already hold: a domain service may change them before the UPDATE.
    locked = _audit_undo_locked(table_name, is_admin)
    if table_name == "bunny" and current.get("individual_id") != wanted.get("individual_id"):
        locked = locked | {"fate"}  # the bunny CHECK ties fate to the link, which restore skips
    bank = set(BANK_PRIVACY_FIELDS) if table_name == "herd" else set()  # fixed 'private' (#33): never restored
    values = {field: value for field, value in wanted.items() if field not in locked | bank}
    if refusal := _audit_undo_refusal(table_name, values, is_admin):
        return {"status": "error", "message": refusal}, 409
    skipped = sorted(field for field in locked & wanted.keys() if current.get(field) != wanted[field])
    set_clauses = [f'"{field}" = %s' for field in values]
    params = list(values.values())

    if not set_clauses:
        return {"status": "error", "message": "Inget att återställa"}, 400

    params.append(record_id)

    try:
        with DATABASE.atomic():
            if cycle := _audit_pedigree_cycle_error(table_name, record_id, values):
                return {"status": "error", "message": cycle}, 409
            cursor = DATABASE.execute_sql(
                f'UPDATE "{table_name}" SET {", ".join(set_clauses)} WHERE "{pk_col}" = %s',
                params,
            )
            if cursor.rowcount == 0:
                return {"status": "error", "message": "Posten hittades inte"}, 404
    except Exception as e:
        return {"status": "error", "message": f"Återställning misslyckades: {e}"}, 409

    if skipped:
        why = (
            "de ändras bara av admin eller i besättningens kontakt"
            if table_name == "herd"
            else "de ändras via kaninen, kullen eller kullplatsen"
        )
        return {"status": "success", "message": f"Post återställd utom {', '.join(skipped)}: {why}."}, 200
    return {"status": "success", "message": "Post återställd"}, 200


# GDPR — jsonb keys stripped from audit_log snapshots when a user
# exercises the right to erasure. Every hbuser field whose snapshot
# identifies the person.
# Extend when adding new PII columns to hbuser.
PII_KEYS = [
    "email",
    "fullname",
    "google_email",
    "google_name",
    "profile_picture",
    "google_picture",
    "username",
    "uuid",
]


def is_pseudonym(value):
    """The form of erase_account's e-mail and purge_user_audit_pii's author, which no account may take."""
    return isinstance(value, str) and re.fullmatch(r"raderad-\d+", value.strip(), re.IGNORECASE) is not None


def not_erased():
    """A WHERE term: the account is not one erase_account emptied (its e-mail is the pseudonym)."""
    return User.email != fn.CONCAT("raderad-", User.id)


def profile_pictures_of(user):
    """Every picture file the account `user` has had, from its row and its audit snapshots: read before the purge."""
    cursor = DATABASE.execute_sql(
        """
        SELECT DISTINCT v FROM audit_log,
            LATERAL (VALUES (old_data->>'profile_picture'), (new_data->>'profile_picture')) AS picture(v)
        WHERE table_name = 'hbuser' AND record_id = %s AND v IS NOT NULL
        """,
        (str(user.id),),
    )
    return {row[0] for row in cursor} | ({user.profile_picture} if user.profile_picture else set())


def erase_account(user):
    """
    Empties the account `user` (#190), inside the caller's transaction with its row locked: no name, address or
    picture, no way to sign in and no role. The row stays, as other tables name its id; its e-mail (NOT NULL) becomes
    the audit pseudonym. The caller keeps `user` as read before, for purge_user_audit_pii and
    remove_profile_picture. The acceptance of the account rules (#187) holds no personal data and stays.

    The account's messages about rabbit ads go here, as the row stays and no cascade runs: the caller has called
    annonser.lock_ads before it locked the row.
    """
    from utils import annonser  # pylint: disable=import-outside-toplevel  # it imports this module

    annonser.delete_messages(annonser.AdMessage.sender_user == user.id)
    Authenticators.delete().where(Authenticators.user == user.id).execute()
    rabbit_photo.erase_user(user.id)  # their ticks and photographers' names; the photos stay (#703)
    User.update(
        username=None,
        fullname=None,
        email=f"raderad-{user.id}",  # not_erased() knows the account by it
        uuid=uuid.uuid4().hex,  # the session key and in PII_KEYS: the old one leads nowhere, also on the demo
        google_email=None,
        google_name=None,
        google_picture=None,
        profile_picture=None,
        is_active=False,
        _privileges="[]",
    ).where(User.id == user.id).execute()
    new_generation(user.uuid)  # the old key's mark, for a session store shared with the demo


def remove_profile_picture(name):
    """After the commit: removes an uploaded profile picture that no row names any more. Logs no names."""
    base = os.path.basename(name or "")  # the row holds a bare file name; never let it reach outside the folder
    if not base:
        return
    try:
        os.remove(os.path.join(os.getenv("UPLOAD_FOLDER", "/app/uppladdningar"), "profiler", base))
    except FileNotFoundError:
        pass
    except OSError:
        logger.error("Could not remove the profile picture of an erased account")


def purge_user_audit_pii(user_id: int, username: str, email: str) -> int:
    """GDPR Article 17 right-to-erasure helper for audit_log.

    Redacts PII_KEYS from old_data/new_data on every audit_log row about
    the user (table_name='hbuser' AND record_id=<user_id>). On those and on
    the rows WRITTEN BY them (changed_by IN (username, email) — changed_by
    stores current_user.username-or-email, never the numeric id), whose
    values are another record's and stay, it pseudonymises changed_by to
    'raderad-<user_id>' and NULLs ip_address. One transaction with the same DROP RULE → UPDATE → marker →
    CREATE RULE sequence as the credential-redaction migration; Postgres DDL is
    transactional, so a rollback also restores the rule.
    In the same transaction the free text of the user's command log rows
    goes too (ADR-0017); the actor id stays as their pseudonym.

    The caller must capture username and email BEFORE emptying the hbuser
    row. The names the account had before them (its own hbuser snapshots) are
    matched too. A name another account has or had is not, current or not:
    changed_by is only a name, and such a row may be the other account's
    (logged when it is a current name). Returns the number of
    rows redacted (0 for a fresh account). Called by anonymize_person (#190),
    last in its transaction: from the DROP RULE on, audit_log is locked until
    the commit, and a lock wait over AUDIT_IP_LOCK_TIMEOUT raises instead.
    """
    pseudonym = f"raderad-{user_id}"
    marker_id = "purge-user-{}-{}".format(user_id, datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ"))
    with DATABASE.atomic():
        # Before the DROP RULE: it locks audit_log exclusively until commit, and an Undo that holds one of these
        # rows writes audit_log through its trigger, so the other order can deadlock.
        purge_command_free_text(datetime.now(timezone.utc), actor_id=user_id)  # the actor stays: a pseudonym
        # changed_by holds the username or e-mail as it was at the time; read them before the snapshots go
        earlier = {
            row[0]
            for row in DATABASE.execute_sql(
                """
                SELECT DISTINCT v FROM audit_log,
                    LATERAL (VALUES (old_data->>'username'), (old_data->>'email'),
                                    (new_data->>'username'), (new_data->>'email')) AS earlier(v)
                WHERE table_name = 'hbuser' AND record_id = %s AND v IS NOT NULL
                """,
                (str(user_id),),
            )
        }
        candidates = list((earlier | {username, email}) - {None})
        shared = {
            row[0]
            for row in DATABASE.execute_sql(
                """
                SELECT v FROM hbuser, LATERAL (VALUES (username), (email)) AS now(v)
                WHERE user_id <> %s AND v = ANY(%s::text[])
                UNION
                SELECT v FROM audit_log,
                    LATERAL (VALUES (old_data->>'username'), (old_data->>'email'),
                                    (new_data->>'username'), (new_data->>'email')) AS before(v)
                WHERE table_name = 'hbuser' AND record_id <> %s AND v = ANY(%s::text[])
                """,
                (user_id, candidates, str(user_id), candidates),
            )
        }
        names = sorted((earlier | {username, email}) - shared - {None})
        if shared & {username, email}:  # changed_by is only a name: such a row may be the other account's
            logger.warning("purge_user_audit_pii: user %s keeps a current name another account has or had", user_id)
        # A queued DROP RULE would hold up every audited write behind it, as in purge_audit_ip.
        DATABASE.execute_sql("SELECT set_config('lock_timeout', %s, true)", (AUDIT_IP_LOCK_TIMEOUT,))
        DATABASE.execute_sql("DROP RULE IF EXISTS audit_log_no_update ON audit_log")
        # A form download carries the account's id (blueprints/blanketter.py), so it is theirs also under a
        # name that another account shares.
        download = "(record_id LIKE 'export-blankett-%%' AND new_data->>'actor_id' = %s)"
        cursor = DATABASE.execute_sql(
            f"""
            UPDATE audit_log
            SET old_data   = CASE WHEN table_name = 'hbuser' AND record_id = %s
                                  THEN old_data - %s::text[] ELSE old_data END,
                new_data   = CASE WHEN table_name = 'hbuser' AND record_id = %s
                                  THEN new_data - %s::text[] ELSE new_data END,
                changed_by = CASE WHEN changed_by = ANY(%s::text[]) OR {download}
                                  THEN %s ELSE changed_by END,
                ip_address = NULL,
                reason     = CASE WHEN changed_by = ANY(%s::text[]) OR {download} THEN NULL ELSE reason END
            WHERE (table_name = 'hbuser' AND record_id = %s)
               OR changed_by = ANY(%s::text[])
               OR {download}
            """,  # nosec B608: {download} is the literal above, the values are parameters
            (
                str(user_id),
                PII_KEYS,
                str(user_id),
                PII_KEYS,
                names,
                str(user_id),
                pseudonym,
                names,
                str(user_id),
                str(user_id),
                names,
                str(user_id),
            ),
        )
        rows_redacted = cursor.rowcount or 0
        if rows_redacted == 0:
            logger.warning(
                "purge_user_audit_pii: no audit rows matched user %s "
                "(fine for a fresh account, suspicious for an old one)",
                user_id,
            )
        # Marker row — documents the erasure, not the erased content; only
        # the numeric user_id survives, which IS the pseudonym key.
        _write_redact_marker(marker_id, rows_redacted)
        DATABASE.execute_sql(AUDIT_LOG_NO_UPDATE_RULE)
    return rows_redacted


def _write_redact_marker(record_id, rows_redacted):
    """A REDACT row in audit_log: when and how many rows were redacted, never which."""
    DATABASE.execute_sql(
        """
        INSERT INTO audit_log
            (table_name, record_id, operation, new_data, changed_by)
        VALUES
            ('audit_log', %s, 'REDACT',
             jsonb_build_object('rows_redacted', %s::int), 'system')
        """,
        (record_id, rows_redacted),
    )


AUDIT_IP_RETENTION = "12 months"  # a PostgreSQL interval: calendar months, as the privacy policy says
AUDIT_IP_BATCH = 5000
AUDIT_IP_LOCK_TIMEOUT = "5s"


def purge_audit_ip(now, batch=AUDIT_IP_BATCH) -> int:
    """Removes ip_address from audit_log rows older than AUDIT_IP_RETENTION; the rest of the row stays."""
    return _purge_audit_column("ip_address", AUDIT_IP_RETENTION, "purge-ip", now, batch)


def purge_audit_reason(now, batch=AUDIT_IP_BATCH) -> int:
    """Removes the free-text reason (#484) from audit_log rows older than FREE_TEXT_RETENTION."""
    return _purge_audit_column("reason", FREE_TEXT_RETENTION, "purge-reason", now, batch)


def _purge_audit_column(column, retention, marker_prefix, now, batch) -> int:
    """
    Nulls `column` (a literal from the callers) on audit_log rows older than `retention`; the rest of the row stays.
    Each batch is found without a lock through idx_audit_log_ip_retention, then the no-update rule is lifted
    only for one short UPDATE of those ids (the purge_user_audit_pii mechanism), which commits together with
    its REDACT marker row. A lock timeout raises (the scheduler logs it); committed batches stay, and the
    next run continues. Returns the rows changed.
    """
    cutoff = DATABASE.execute_sql("SELECT %s::timestamptz - %s::interval", (now, retention)).fetchone()[0]
    marker_id = f"{marker_prefix}-{now.astimezone(timezone.utc):%Y%m%dT%H%M%SZ}"
    total, last = 0, (datetime.min.replace(tzinfo=timezone.utc), 0)
    while True:
        rows = DATABASE.execute_sql(
            f"""
            SELECT changed_at, id FROM audit_log
            WHERE {column} IS NOT NULL AND changed_at < %s AND (changed_at, id) > (%s, %s)
            ORDER BY changed_at, id LIMIT %s
            """,  # nosec B608: column is a literal
            (cutoff, *last, batch),
        ).fetchall()
        if not rows:
            return total
        with DATABASE.atomic():
            # DROP RULE locks audit_log exclusively until commit: never queue every audited write behind it.
            DATABASE.execute_sql("SELECT set_config('lock_timeout', %s, true)", (AUDIT_IP_LOCK_TIMEOUT,))
            DATABASE.execute_sql("DROP RULE IF EXISTS audit_log_no_update ON audit_log")
            cursor = DATABASE.execute_sql(
                f"UPDATE audit_log SET {column} = NULL WHERE id = ANY(%s) AND {column} IS NOT NULL",  # nosec B608
                ([row[1] for row in rows],),
            )
            changed = cursor.rowcount or 0
            if changed:
                _write_redact_marker(marker_id, changed)
            DATABASE.execute_sql(AUDIT_LOG_NO_UPDATE_RULE)
        total += changed
        last = rows[-1]


APPLICATION_RETENTION = "12 months"  # a PostgreSQL interval: calendar months, as the privacy policy says


def purge_member_applications(now) -> int:
    """
    Deletes member_application rows that never led to membership (rejected or pending) 12 calendar months after
    submission, as the privacy policy promises; the decision date does not matter. Approved rows stay.
    The table is not in AUDITED_TABLES, so audit_log holds no copy; matrikel_audit has no row for these.
    Returns the rows deleted.
    """
    # The columns are naive local times (datetime.now()): compare in that clock, and add the interval to the
    # row's date so the 29 February case lands on 28 February instead of rounding down from today.
    # One day of margin: the job runs nightly, so a normal run keeps every row within its 12 months (the policy's
    # upper bound); a missed run can still leave one a day too long.
    cutoff = now.astimezone().replace(tzinfo=None) + timedelta(days=1)  # a calendar day in the local clock
    from utils.mail import forget_recipient  # pylint: disable=import-outside-toplevel  # utils.mail imports this

    with DATABASE.atomic():
        cursor = DATABASE.execute_sql(
            """
            DELETE FROM member_application
            WHERE status IN ('rejected', 'pending') AND created_at + %s::interval <= %s
            RETURNING member_application_id
            """,
            (APPLICATION_RETENTION, cutoff),
        )
        ids = [row_id for (row_id,) in cursor.fetchall()]
        for row_id in ids:  # the receipt's address goes from the queue and its copy from Sent
            forget_recipient("application", row_id)
    return len(ids)


# Session-store counter of mass logouts. Outside 'session:*', so the sweep never
# deletes it, and without a TTL: it must outlive every session issued before it.
LOGOUT_EPOCH_KEY = "logout-epoch"


def logout_epoch():
    return int(session_redis.get(LOGOUT_EPOCH_KEY) or 0)


def _generation_key(user_uuid):
    # Beside LOGOUT_EPOCH_KEY, for the same reasons. Keyed on the uuid the session holds, read before any user is.
    return f"generation:{uuid.UUID(str(user_uuid)).hex}"


def account_generation(user_uuid):
    """The account's mark: a session is valid only while it carries this one. None when the account has none."""
    mark = session_redis.get(_generation_key(user_uuid))
    return mark.decode() if mark else None


def session_holds(stamps):
    """
    Whether a session with a user still holds, by its stamps (the session itself): the account's current mark and the
    latest logout epoch. herdbook._session_revoked asks it before every request; a change of credentials asks it again
    under the account's row lock, for a request that waited there while its session was revoked.
    """
    if not stamps.get("user_id"):
        return False
    generation = account_generation(stamps["user_id"])
    epoch = logout_epoch()
    return generation is not None and stamps.get("generation") == generation and stamps.get("logout_epoch", 0) >= epoch


def login_generation(user_uuid):
    """
    The mark a login stamps, read under the account's row lock before the credential is checked. A missing mark is
    created without overwriting one someone else has set (SET NX, then GET), so two first logins get the same one, and
    one a password change replaces in between leaves the login with the old.
    """
    session_redis.set(_generation_key(user_uuid), uuid.uuid4().hex, nx=True)
    return account_generation(user_uuid)


def new_generation(user_uuid):
    """
    Revokes every session of the account. Called inside the transaction that changes its credentials, after the
    write: a Redis error rolls the change back. Only production changes a mark: the demo's accounts are a copy, and
    the store is shared.
    """
    if not settings.service.demo_instance:
        session_redis.set(_generation_key(user_uuid), uuid.uuid4().hex)


def revoke_sessions(user_id):
    """
    For Logga ut överallt: a new mark under the account's row lock, as a change of credentials takes it. False when
    there is no such account.
    """
    with DATABASE.atomic():
        account = User.select(User.id, User.uuid).where(User.id == user_id).for_update().first()
        if account is None:
            return False
        new_generation(account.uuid)
    return True


def google_login_generation(user, method, ident, email=None):
    """
    login_generation for a login through `method` (Google): under the account's row lock the identity is looked up
    once more, and a deactivation, switch or removal that got there first refuses the login (None). The identity's
    verified address `email` becomes google_email under the same lock, so it can never land on a newer identity; ""
    (a contradicted domain address, storable_google_email) clears it, and None keeps it. An account with a role
    (holds_role, read under the lock) is then refused unless `email` is on the association's domain.
    """
    with DATABASE.atomic():
        account = User.select(User.id, User.is_active, User._privileges).where(User.id == user.id).for_update().get()
        if not account.is_active:
            return None
        generation = login_generation(user.uuid)
        again = authenticate_with_credentials(method, ident)
        if not again or again.id != user.id:
            return None
        if email is not None:
            User.update(google_email=email or None).where(User.id == user.id).execute()
        if holds_role(account) and not on_role_domain(email):
            auth_log.warning("Login refused: Google identity outside the domain for user #%d, who has a role", user.id)
            return None
    return generation


def mass_logout_sessions(redis_client, changed_by):
    """
    Emergency mass logout: SCAN+DEL every
    'session:*' key in the Flask-Session Redis store (db 2). SCAN+DEL,
    not FLUSHDB — an unrelated key in the db is never collateral.

    No DB table changes → the Phase 4 trigger cannot record this, so an
    explicit audit_log marker row is written (same pattern as the audit PII
    purge marker). Returns the number of deleted session keys.

    Deleting the keys is not enough on its own: a request in flight during
    the sweep writes its session back when it ends. So the logout
    epoch is incremented first, and every session stamped with an older one
    is refused (herdbook._session_revoked); the sweep only cleans up. INCR,
    not a timestamp: it is atomic and needs no clock, so overlapping mass
    logouts can never move the epoch backwards.
    """
    redis_client.incr(LOGOUT_EPOCH_KEY)
    cleared = 0
    batch = []
    for key in redis_client.scan_iter(match="session:*", count=500):
        batch.append(key)
        if len(batch) >= 500:
            cleared += redis_client.delete(*batch)
            batch = []
    if batch:
        cleared += redis_client.delete(*batch)

    AuditLog.create(
        table_name="hbuser",
        record_id=f"mass-logout-{datetime.now(timezone.utc).isoformat()}",
        operation="SYSTEM",
        new_data={"sessions_cleared": cleared},
        changed_by=changed_by,
    )
    return cleared
