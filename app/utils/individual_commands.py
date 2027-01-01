"""
Write commands on an individual (ADR-0015).

`execute` locks (Breeding → individual), re-reads the row under the lock, derives the user's
roles and the rabbit's state, and runs the commands' checks stage by stage, in the error order
of update_individual, before anything
is written. Errors are not mapped here: callers turn them into their responses.
data_access.py imports this module; this module never imports data_access.py at load time (RegisterLitter
reads its date rules from it when it runs).
"""

import logging
import re
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from enum import IntEnum
from typing import ClassVar, Protocol

from peewee import DateField, fn

from utils import number_assets, wrong_certificate
from utils.buyer_mail import sv_date
from utils.certificate_lifecycle import CertState, Event, check
from utils.database import DB_PROXY as DATABASE
from utils.database import (
    OUTSIDE_GENEBANK_HERDS,
    Bodyfat,
    Breeding,
    Bunny,
    Color,
    DigitalCertificateV2,
    Herd,
    HerdTracking,
    Individual,
    IndividualCommand,
    IndividualFormerNumber,
    User,
    Weight,
    audit_reason,
    coerce_date,
    current_holder_row,
    ht_not_voided,
    lock_breedings,
    lock_individuals,
    not_voided,
    validate_date,
)
from utils.genebank_rule import genebank_mixed, genebank_refusal
from utils.herd_tracking import (
    BIRTH_DATE_CHANGED_REASON,
    BIRTH_HERD_CHANGED_REASON,
    CONTACT_MANAGER,
    NO_PROOF_REASON_FROM,
    REPORT_ROW,
    UNDO_REASON,
    HerdTrackingConflict,
    HerdTrackingError,
    HerdTrackingForbidden,
    HerdTrackingInvalid,
    HerdTrackingNotFound,
    latest_death_op,
    record_herd_tracking,
    replace_birth_row,
    report_owners,
    require_reason,
    resolve_herd,
    void_herd_tracking,
)
from utils.individual_number_v2 import (
    HARD_CEILING,
    LITTER_SIZE6W_ABOVE_BORN,
    IndividualNumberConflict,
    LitterMoveRefused,
    ReleasedRabbit,
    RosterAliveExceeds6w,
    conflict_extensions,
    has_certificate,
    kept_litter_number,
    litter_mismatch,
    litter_year,
    lock_herd_year,
    number_check,
    parse_number,
    registration_closed,
    save_moved_litter,
    validate_first_certificate,
)
from utils.individual_policy import COMMAND_FIELDS, Role, State, allowed
from utils.pedigree_guard import CYCLE_PROBLEM, pedigree_cycle_error
from utils.report_code import actor_key

logger = logging.getLogger("herdbook.da")  # the helpers moved from data_access keep their log name


class Stage(IntEnum):
    """One step per row of today's error order; checks run in this order."""

    NUMBER_UNIQUE = 1  # IR-15 (reads form["number"]: a KeyError goes on raw)
    CERT_UNIQUE = 2  # IR-16
    DIGITAL_ECHO = 3  # IR-17
    ORIGIN_PRE = 4  # IR-27 (unknown code and form["breeding"]: go on raw)
    HERD = 5  # IR-08 (form["herd"]: a KeyError goes on raw)
    REAUTH = 6  # IR-03 can_edit, then IR-05 voided (shared guards in the executor)
    MANAGER_ONLY = 7  # IR-18 number, IR-19 breeding
    ID_NUMBER = 8  # IR-06
    CERT_AUTH = 9  # IR-18 in admin_fields order: digital_certificate, then certificate
    BREEDING_EXISTS = 10  # IR-13 breeding (presence, null too)
    COLOR = 11  # IR-13 color
    ORIGIN_SHAPE = 12  # IR-41 origin_herd null or not an object
    PARENTS = 13  # IR-13 mother/father (presence, null too)
    DATES = 14  # IR-12, in FORM_WRITABLE_FIELDS order (death_date before castration_date)
    LITTER = 15  # IR-24
    CYCLE = 16  # IR-25
    QUOTA = 17  # IR-22, against the litter after the move
    ORIGIN_AUTH = 18  # IR-28, another genebank first (GenebankCorrection, IR-54)


RAW_UNTIL = Stage.HERD  # unexpected errors up to here are not mapped (today they come before the try)
MISSING = object()  # a key the form does not have


NOT_A_CERTIFICATE = "Ser inte ut som ett intygsnummer."


def looks_like_date(certificate) -> bool:
    """
    #607: a certificate number that is a date, NNNN-NN-NN or eight digits that make one (a date typed in the
    number's box); a new one is refused on every path, and the nightly check (utils.data_checks) finds the old.
    """
    text = str(certificate).strip() if certificate is not None else ""
    if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", text):  # ASCII, as the nightly check's SQL
        return True
    if not re.fullmatch(r"[0-9]{8}", text):
        return False
    try:
        datetime.strptime(text, "%Y%m%d")
    except ValueError:
        return False
    return True


class IndividualRefused(Exception):
    """A typed refusal; `envelope` is the response body ({"status": "error", "message": …} unless given)."""

    def __init__(self, message: str | None = None, *, envelope: dict | None = None):
        self.envelope = envelope if envelope is not None else {"status": "error", "message": message}
        super().__init__(self.envelope.get("message"))


class MotherOutsideHerdAtBirth(IndividualRefused):
    """The registered holder on the birth date differs from the litter's herd."""


class SameLitter(IndividualRefused):
    """
    409, code samma_kull: the mother has a litter (`breeding`) born within LITTER_DUPLICATE_DAYS, which the caller
    asks about.
    """

    status = 409

    def __init__(self, breeding, message):
        envelope = {"status": "error", "message": message, "code": "samma_kull", "breeding_id": breeding.id}
        super().__init__(envelope=envelope)


@dataclass
class WriteContext:
    user: User
    individual: Individual  # re-read under the lock; the commands write here
    stored: Individual  # the same row, re-read separately, never touched
    roles: frozenset[Role]
    state: State
    breeding_after: int | None  # the litter after the request; set before any check runs
    request_id: uuid.UUID = field(default_factory=uuid.uuid4)  # shared by the log rows of one execute()
    log_rows: list = field(default_factory=list)  # inserted together once every command has run
    number_verified: bool = False  # _verify_number runs once per request, whichever command asks
    granted: frozenset[Role] = frozenset()  # the roles a Grant added to `roles`
    grant: "Grant | None" = None
    herd_years: tuple = ()  # the (herd id, year) pairs execute locked first (origin_move_herd_years)
    commands: tuple = ()  # every command of the request, set before any check runs

    def record(self, command, before, after, *, undoes=None, reason=None) -> uuid.UUID:
        """A command log row (ADR-0017); its operation_id now, the row with the others at the end of execute."""
        operation_id = uuid.uuid4()
        self.log_rows.append(
            {
                "operation_id": operation_id,
                "request_id": self.request_id,
                "command": command,
                "individual": self.individual.id,
                "actor": self.user.id,
                "access_code_id": getattr(self.user, "access_code_id", None),
                "before": before,
                "after": after,
                "undoes": undoes,
                "reason": reason,
            }
        )
        return operation_id


class Command(Protocol):
    """A write intent. Subclass it to inherit the no-op defaults."""

    apply_rank: ClassVar[int] = 0  # apply/after_save order across commands (stable)
    # Authorizes against a herd it names (the litter's), not the rabbit it runs on: execute leaves out can_edit.
    herd_scoped: ClassVar[bool] = False

    def check(self, stage: Stage, ctx: WriteContext) -> None:
        return None

    def pre_write(self, ctx: WriteContext) -> dict:
        """Fields to clear in one UPDATE of their own, before apply (IR-51)."""
        return {}

    def apply(self, ctx: WriteContext) -> None:
        """Before the save."""
        return None

    def after_save(self, ctx: WriteContext) -> None:
        return None

    def verify(self, ctx: WriteContext) -> None:
        """After every after_save, on the final row; a refusal still rolls the whole request back."""
        return None

    def logged_columns(self) -> frozenset[str]:
        """The columns whose before and after execute logs under the class name, when they changed."""
        return frozenset()


class PolicyCommand(Command):
    """
    A command that asks the policy table, under its class name, at `policy_stage` (None: in its
    apply) and refuses with `denied()`. Its own checks are `check_<stage>` methods.
    """

    policy_stage: ClassVar[Stage | None] = Stage.REAUTH

    def __init_subclass__(cls, **kwargs):
        super().__init_subclass__(**kwargs)
        # check() finds the hooks by name, so a misspelled one would silently never run.
        stages = {f"check_{stage.name.lower()}" for stage in Stage}
        unknown = [name for name in vars(cls) if name.startswith("check_") and name not in stages]
        if unknown:
            raise TypeError(f"{cls.__name__}: no Stage for {', '.join(unknown)}")

    def denied(self) -> Exception:
        return IndividualRefused("Forbidden")

    def authorize(self, ctx: WriteContext) -> None:
        if not allowed(type(self).__name__, ctx.roles, ctx.state):
            raise self.denied()

    def check(self, stage: Stage, ctx: WriteContext) -> None:
        if stage == self.policy_stage:
            self.authorize(ctx)
        hook = getattr(self, f"check_{stage.name.lower()}", None)
        if hook is not None:
            hook(ctx)


class Grant(Protocol):
    """
    Roles on a rabbit that come from something the user holds rather than from their own roles, such as an
    inbox item they have taken (utils.inbox.InboxGrant). execute asks `roles` under the rabbit's lock, in the
    write transaction: what it returns joins roles_for's, and a call it gives any role passes the can_edit
    guard, so the policy table alone decides. Anything the grant itself depends on (its own row) the caller
    locks before calling execute, since the rabbit's locks come after it. `record` writes the grant's trace
    once every command has run and been logged (ctx.log_rows). A new grant brings its own Role and rows in
    individual_policy.POLICY.
    """

    def roles(self, user, individual) -> frozenset[Role]: ...

    def roles_in(self, user, herd) -> frozenset[Role]:
        """What `roles` gives for a write in `herd`, whichever rabbit it runs on (the litter commands)."""
        ...

    def record(self, ctx: WriteContext) -> None: ...


def roles_for(user, individual, grant: Grant | None = None) -> frozenset[Role]:
    """The user's roles on `individual`, from the same sources as User.can_edit and User.can_transfer, and `grant`."""
    # the holder row's herd, else the origin herd (current_holder_row)
    held = _herd_roles(user, individual.current_herd)
    if individual.origin_herd.genebank_id in (user.is_manager or []):
        held |= {Role.MANAGER_ORIGIN}
    return held | grant.roles(user, individual) if grant is not None else held


def _herd_roles(user, herd) -> frozenset[Role]:
    """The user's own roles for writing in `herd`."""
    owned = user.owned_herd_ids()
    roles = {
        Role.ADMIN: user.is_admin,
        Role.MANAGER_CURRENT: herd.genebank_id in (user.is_manager or []),
        Role.OWNER: herd.id in owned,
        Role.CARETAKER: herd.id in user.effective_herd_ids() - owned,
    }
    return frozenset(role for role, held in roles.items() if held)


def state_for(individual) -> State:
    current_pdf = DigitalCertificateV2.select().where(  # a current certificate whose number was lost (37→38)
        DigitalCertificateV2.individual == individual.id, DigitalCertificateV2.is_current
    )
    return State(
        certified=bool(individual.certificate or individual.digital_certificate) or current_pdf.exists(),
        outside_genebank=individual.current_herd.herd in OUTSIDE_GENEBANK_HERDS,
        at_origin=individual.current_herd.id == individual.origin_herd_id,
    )


def certified():
    """The rabbits state_for counts as certified, as a query condition: a paper or digital number, or a current PDF."""
    current = DigitalCertificateV2.select(DigitalCertificateV2.individual).where(DigitalCertificateV2.is_current)
    paper = Individual.certificate.is_null(False) & (Individual.certificate != "")
    return paper | Individual.digital_certificate.is_null(False) | Individual.id.in_(current)


def _shared_guards(ctx, commands):
    """Every write, whatever its commands: permission, then voided, both under the lock (IR-03, IR-05)."""
    herd_scoped = bool(commands) and all(
        command.herd_scoped for command in commands
    )  # they ask the policy for their own herd
    if not (ctx.granted or herd_scoped or ctx.user.can_edit(ctx.individual.id)):
        raise IndividualRefused("Forbidden")
    if ctx.individual.voided:  # unpromoted while this request waited: its slot is free again
        raise IndividualRefused("Individual not found")


@number_assets.finishing  # inside a caller's transaction, teardown_request finishes instead
def execute(
    user: User,
    individual_id: int,
    translate: Callable[[WriteContext], list[Command]],
    *,
    target_breeding: int | None = None,
    with_parents: bool = False,
    grant: Grant | None = None,
    lock_also: tuple[int, ...] = (),
    herd_years: tuple = (),
    litter_birth_date: date | None = None,
) -> Individual:
    """
    Run the commands `translate` builds from the locked row; raises their refusals unmapped. See Grant.
    `lock_also`: other individuals the commands read or write (RegisterLitter's father), locked with this one.
    `herd_years`: origin_move_herd_years, the number spaces a litter that follows its kit moves between.
    """
    with DATABASE.atomic():
        if not lock_individual_for_edit(individual_id, target_breeding, with_parents, lock_also, herd_years):
            raise IndividualRefused("Individual not found")  # an unknown id: a 404 to the caller, not a 500
        individual = Individual.get_by_id(individual_id)
        # RegisterLitter needs a known holder before the grant or the policy can read the mother's herd.
        if litter_birth_date is not None and litter_birth_herd(individual, litter_birth_date) is None:
            raise IndividualRefused(unknown_birth_herd(litter_birth_date))
        target = canonical_breeding_id(target_breeding)
        granted = grant.roles(user, individual) if grant is not None else frozenset()
        ctx = WriteContext(
            user=user,
            individual=individual,
            stored=Individual.get_by_id(individual_id),
            roles=roles_for(user, individual) | granted,
            state=state_for(individual),
            breeding_after=individual.breeding_id if target is None else target,
            granted=granted,
            grant=grant,
            herd_years=herd_years,
        )
        commands = translate(ctx)
        ctx.commands = tuple(commands)
        if not any(isinstance(command, MoveToLitter) for command in commands):
            ctx.breeding_after = individual.breeding_id  # a lock target alone moves nothing (the quota's litter)
        for stage in Stage:
            if stage == Stage.REAUTH:
                _shared_guards(ctx, commands)
            for command in commands:
                try:
                    command.check(stage, ctx)
                except (IndividualRefused, HerdTrackingError):
                    raise
                except Exception as exc:
                    if stage <= RAW_UNTIL:  # the adapter lets these through raw (today's 500s)
                        exc.individual_stage = stage
                    raise
        # The audit rows of every write below carry the command's reason (#484), and only they.
        reason = next((r.strip() for c in commands if isinstance(r := getattr(c, "reason", None), str)), None)
        with audit_reason(reason):
            cleared = {}
            for command in commands:
                cleared.update(command.pre_write(ctx))
            if cleared:
                Individual.update(**cleared).where(Individual.id == individual_id).execute()
                ctx.individual = Individual.get_by_id(individual_id)
            ordered = sorted(commands, key=lambda command: command.apply_rank)
            for command in ordered:
                command.apply(ctx)
            ctx.individual.save()
            for command in ordered:
                command.after_save(ctx)
            for command in ordered:
                command.verify(ctx)
            _log_changes(ctx, commands, Individual.get_by_id(individual_id))
            if grant is not None:
                grant.record(ctx)
    return ctx.individual


def _j(value):
    """The JSON form a value is logged and compared in."""
    return value.isoformat() if isinstance(value, (date, datetime)) else value


def _column_value(individual, name):
    return _j(individual.__data__.get(name))


def _db_value(name, value):
    if value is not None and isinstance(Individual._meta.fields[name], DateField):
        return date.fromisoformat(value)
    return value


def _log_changes(ctx, commands, saved):
    """One row per command whose columns changed, in list order (an echo logs nothing), then every row at once."""
    for command in commands:
        changed = sorted(c for c in command.logged_columns() if _column_value(ctx.stored, c) != _column_value(saved, c))
        if changed:
            before = {c: _column_value(ctx.stored, c) for c in changed}
            ctx.record(type(command).__name__, before, {c: _column_value(saved, c) for c in changed})
    if ctx.log_rows:
        IndividualCommand.insert_many(ctx.log_rows).execute()


def number_suffix(number):
    """All of a rabbit number after its herd and first hyphen ("" when there is none): what follows a new herd."""
    return number.partition("-")[2]


def canonical_breeding_id(value):
    """
    The target breeding id as an int (None stays None). Values the ORM would coerce silently
    (1.0, " 1 ") are canonicalised so the lock set and the write agree; non-integral values are
    refused with form_to_individual's message.
    """
    if value is None:
        return None
    if isinstance(value, Breeding):
        return value.id
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    raise ValueError(f"Unknown breeding event: '{value}''")


def lock_individual_for_edit(individual_id, breeding_id=None, with_parents=False, also=(), herd_years=()):
    """
    Lock an individual edit in the global order: its Breeding
    row(s) first — the stored one plus `breeding_id` if the edit moves it — then the
    individual. update_breeding holds Breeding → kits, so individual-first could deadlock.
    `with_parents`: the edit also runs update_breeding (certificates), which locks the
    litter's parents — lock them with the individual in the same ascending call, and so for `also`.
    `herd_years`: origin_move_herd_years, the number spaces locked before any litter, the stored one in the
    same ascending call, as update_breeding's move takes them (#397).
    Returns the locked individual rows ([] if it does not exist).

    The stored breeding is read before any lock; if a concurrent edit moved the rabbit to
    another litter in between, abort with 409 instead of locking that Breeding while
    holding the individual — the caller retries the whole request.
    """
    breeding_id = canonical_breeding_id(breeding_id)
    stored = Individual.select(Individual.breeding).where(Individual.id == individual_id).scalar()
    if herd_years:
        lock_herd_year(*herd_years[0], other=herd_years[1], also=stored)
    breeding_ids = {b for b in (stored, breeding_id) if b is not None}
    lock_breedings(breeding_ids)
    wanted = {individual_id, *also}
    if with_parents and breeding_ids:  # read under the Breeding locks: parents cannot change now
        for parents in Breeding.select(Breeding.mother, Breeding.father).where(Breeding.id.in_(breeding_ids)):
            wanted |= {p for p in (parents.mother_id, parents.father_id) if p is not None}
    locked = [row for row in lock_individuals(wanted) if row.id == individual_id]
    current = Individual.select(Individual.breeding).where(Individual.id == individual_id).scalar()
    if locked and current is not None and current not in breeding_ids:
        raise HerdTrackingConflict("Kaninen ändrades samtidigt. Försök igen.")
    return locked


def update_weights(individual, weights):
    """
    Updates the weight measurements of `individual` to match those in `weights`.

    `weights` should be a list formatted like:
    [{weight: <float>, date: 'yyyy-mm-dd'}, [...]]
    """
    with DATABASE.atomic():
        current_weights = Weight.select().where(Weight.individual == individual.id)
        current_list = [(w.weight_date.strftime("%Y-%m-%d"), w.weight) for w in current_weights]
        new_list = [(w["date"], w["weight"]) for w in weights]

        # check for current measurements to delete
        for weight in current_list:
            if weight not in new_list:
                Weight.delete().where(
                    Weight.individual == individual,
                    Weight.weight_date == weight[0],
                    Weight.weight == weight[1],
                ).execute()

        # check for new measurements to add
        for weight in new_list:
            if weight not in current_list:
                Weight(
                    individual=individual,
                    weight_date=weight[0],
                    weight=weight[1],
                ).save()


def update_bodyfat(individual, bodyfat):
    """
    Updates the bodufat measurements of `individual` to match those in `bodyfat`.

    `bodyfat` should be a list formatted like:
    [{bodyfat: 'low' | 'normal' | 'high', date: 'yyyy-mm-dd'}, [...]]
    """
    with DATABASE.atomic():
        logger.warning("bodyfat: %s", bodyfat)
        current_bodyfat = Bodyfat.select().where(Bodyfat.individual == individual.id)
        current_list = [(b.bodyfat_date.strftime("%Y-%m-%d"), b.bodyfat) for b in current_bodyfat]
        new_list = [(b["date"], b["bodyfat"]) for b in bodyfat]

        # check for current measurements to delete
        for measure in current_list:
            if measure not in new_list:
                Bodyfat.delete().where(
                    Bodyfat.individual == individual,
                    Bodyfat.bodyfat_date == measure[0],
                    Bodyfat.bodyfat == measure[1],
                ).execute()

        # check for new measurements to add
        for measure in new_list:
            if measure not in current_list:
                if measure[1] not in ["low", "normal", "high"]:
                    logger.error("Unknown bodyfat level: %s", measure[1])
                else:
                    Bodyfat(
                        individual=individual,
                        bodyfat_date=measure[0],
                        bodyfat=measure[1],
                    ).save()


@number_assets.finishing
def update_birth_date_herd_tracking(individual, user, new_date, old_date):
    """Moves the BIRTH row to `new_date` (void + new BIRTH) and fixes the number's year digits."""
    old_number = individual.number
    with DATABASE.atomic():
        if new_date.strftime("%y") != old_date.strftime("%y"):
            individual.number = (
                individual.number.split("-")[0] + "-" + new_date.strftime("%y") + individual.number.split("-")[1][2:]
            )
            logger.info(f"New number Year change for id: {individual.id} is: {individual.number}")
            individual.save()
        replace_birth_row(individual, user, date=new_date, reason=BIRTH_DATE_CHANGED_REASON)
        if individual.number != old_number:
            number_assets.record(
                individual.id, old_number, individual.number, individual.digital_certificate is not None
            )


def _form_date(value):
    """form_to_individual's date: '%Y-%m-%d' with strptime's message, a non-string as it is (IR-12)."""
    try:
        return datetime.strptime(value, "%Y-%m-%d").date()
    except TypeError:
        return value
    except ValueError as exc:
        raise IndividualRefused(f"{exc}") from None


# The form's lookups (IR-13), shared with add_individual's form_to_individual.
def known_litter(breeding_id):
    litter = Breeding.get_or_none(Breeding.id == breeding_id)
    if litter is None:
        raise IndividualRefused(f"Unknown breeding event: '{breeding_id}''")
    return litter


def known_color(name, genebank_id):
    """The colour so named in the genebank: two genebanks may name one alike (Albino)."""
    color = Color.get_or_none(Color.name == name, Color.genebank == genebank_id)
    if color is None:
        raise IndividualRefused(f"Unknown color: '{name}''")
    return color


def _color_of(name, individual):
    """The colour within the rabbit's genebank; a stored colour sent back unchanged stays (legacy always sends it)."""
    try:
        return known_color(name, individual.current_herd.genebank_id)
    except IndividualRefused:
        if individual.color_id is not None and individual.color.name == name:
            return individual.color
        raise


def known_origin_herd(code):
    """A ValueError when unknown: on PATCH it goes on raw (IR-27)."""
    herd = Herd.get_or_none(Herd.herd == code)
    if herd is None:
        raise ValueError(f"Unknown origin herd: '{code}''")
    return herd


def known_parent(number):
    """Looked up although never written: parents are the litter's."""
    parent = Individual.get_or_none(Individual.number == number)
    if parent is None:
        raise IndividualRefused("Invalid parents")
    return parent


def _writes_only(command, fields):
    if unknown := set(fields) - set(COMMAND_FIELDS[type(command).__name__]):
        raise ValueError(f"{type(command).__name__} does not write {sorted(unknown)}")


@dataclass(frozen=True)
class _FormFields(PolicyCommand):
    """Plain columns, set and logged as form_to_individual's update branch did (IR-11, IR-12, IR-13, IR-50)."""

    changes: dict

    def __post_init__(self):
        _writes_only(self, self.changes)

    def logged_columns(self):
        return frozenset(self.changes)

    def check_color(self, ctx):
        if "color" in self.changes:
            _color_of(self.changes["color"], ctx.individual)

    def check_dates(self, ctx):
        for key, value in self.changes.items():
            if key.endswith("date"):
                _form_date(value)

    def apply(self, ctx):
        ind = ctx.individual
        for key, value in self.changes.items():
            if key.endswith("date"):
                setattr(ind, key, _form_date(value))
                continue
            if key == "color":
                value = _color_of(value, ind)
            setattr(ind, key, value)


class EditDescription(_FormFields):
    apply_rank = 10


class ChangeSex(_FormFields):
    """
    The sex (#368): the policy's ChangeSex rows say who, on every path, the old app's too (a buyer of a rabbit with
    a certificate sends a request, utils/sex_request.py), and a parent keeps the sex its litters name it by.
    """

    apply_rank = 10

    def denied(self):
        return HerdTrackingConflict(SEX_ON_CERTIFICATE)

    def authorize(self, ctx):
        if self.changes["sex"] != ctx.stored.sex:  # an echo changes nothing, whoever sends it
            super().authorize(ctx)

    def verify(self, ctx):
        if parent_sex_conflict(ctx.individual.id, _column_value(ctx.individual, "sex")):
            raise HerdTrackingConflict(PARENT_KEEPS_SEX)


def _guard_report_death(ctx):
    """
    The rabbit's death, written by a submitted yearly report, is changed on the rabbit page only by an editor:
    the page leads to Ändra (spec 8). The report's own writes come with RAPPORT and pass.
    """
    if ctx.stored.death_date is None or ctx.roles & {Role.MANAGER_CURRENT, Role.ADMIN, Role.RAPPORT}:
        return
    if report_owners([latest_death_op(ctx.individual.id)]):
        raise HerdTrackingForbidden(REPORT_ROW)


def _guard_death_date(ctx):
    """
    #15: the death date the request leaves is refused by the yearly report's own rules: before the birth, after today
    or before the rabbit's latest life sign. The report's own writes (ReportGrant) pass: it has asked, with its own
    rows set aside.
    """
    from utils import arsrapport  # pylint: disable=import-outside-toplevel,cyclic-import  # it imports this module

    rabbit = ctx.individual
    if rabbit.death_date is None or isinstance(ctx.grant, arsrapport.ReportGrant):
        return
    died, on = coerce_date(rabbit.death_date), arsrapport.today()
    dod = {"ar": died.year, "manad": died.month, "dag": died.day}
    birth = _j(rabbit.breeding.birth_date) if rabbit.breeding_id else None
    if not arsrapport._death_possible(dod, birth, on):  # pylint: disable=protected-access
        text = arsrapport.REFUSALS["dodsdatum_ogiltigt"]
    elif refusal := arsrapport._lived_after(rabbit.id, dod, set(), on):  # pylint: disable=protected-access
        text = refusal.message
    else:
        return
    if not ctx.roles & {Role.MANAGER_CURRENT, Role.ADMIN}:  # they put the register right themselves
        text += " Är uppgifterna i Stamboken fel, kontakta genbanksansvarig."
    raise HerdTrackingInvalid(text)


class RecordDeath(_FormFields):
    apply_rank = 10

    def verify(self, ctx):
        # A change, not an echo (as _log_changes sees it): it would become the latest RecordDeath and free
        # "Ångra död" of the report's death in a second request.
        if any(_column_value(ctx.stored, c) != _column_value(ctx.individual, c) for c in self.changes):
            _guard_report_death(ctx)
        # an old date sent back as it is stored is no new one: the note can still be changed
        if _column_value(ctx.stored, "death_date") != _column_value(ctx.individual, "death_date"):
            _guard_death_date(ctx)


def _saved_death(ctx):
    """The death date the request saves: RecordDeath's or ClearFields' in it (checked at Stage.DATES), else stored."""
    death = ctx.stored.death_date
    for command in ctx.commands:
        if isinstance(command, RecordDeath) and "death_date" in command.changes:
            death = _form_date(command.changes["death_date"])
        elif isinstance(command, ClearFields) and "death_date" in command.fields:
            death = None
    return death


@dataclass(frozen=True)
class ClearFields(PolicyCommand):
    """v2's undo of a death or castration: nulls in an UPDATE of their own, without a CSV line (IR-51)."""

    fields: frozenset[str]

    def __post_init__(self):
        _writes_only(self, self.fields)

    def logged_columns(self):
        return self.fields

    def pre_write(self, ctx):
        return dict.fromkeys(self.fields)

    def check_reauth(self, ctx):
        """The rabbit page's "Ångra död" of a death the yearly report wrote leads to Ändra (spec 8)."""
        if any(getattr(ctx.stored, f) for f in self.fields & set(COMMAND_FIELDS["RecordDeath"])):
            _guard_report_death(ctx)


@dataclass(frozen=True)
class SetMeasurements(PolicyCommand):
    """Each given list replaces the stored one; null is passed on, and fails as today (IR-14, IR-42)."""

    weights: object = MISSING
    bodyfat: object = MISSING
    apply_rank = 60

    def apply(self, ctx):
        if self.weights is not MISSING:
            update_weights(ctx.individual, self.weights)
        if self.bodyfat is not MISSING:
            update_bodyfat(ctx.individual, self.bodyfat)


def _target(herd):
    """A herd as code, id, {"herd": code} or Herd; unknown is HerdTrackingInvalid (IR-52)."""
    return resolve_herd(herd.get("herd") if isinstance(herd, dict) else herd)


def _holder(ctx):
    """The holder under the lock; with no active row, the stored origin herd (IR-31)."""
    row = current_holder_row(ctx.individual.id)
    return row.herd if row and row.herd_id else ctx.stored.origin_herd


@dataclass(frozen=True)
class RecordAttestation(PolicyCommand):
    """A yearly report in the holder's herd (IR-30, IR-31, IR-33)."""

    herd: object
    date: str
    report: int | None = None  # the yearly herd report that writes it (yearly_herd_report_id)
    apply_rank = 70
    policy_stage = None  # asked in apply, after the measurements are written (IR-52)

    def apply(self, ctx):
        when = validate_date(self.date)
        target = _target(self.herd)
        self.authorize(ctx)
        if target.herd != _holder(ctx).herd:
            raise AssertionError(f"{target.herd} does not hold the rabbit: that is a TransferIndividual")
        # The herd-tracking row with the same operation_id holds what was written.
        op = ctx.record(type(self).__name__, None, None)
        record_herd_tracking(
            ctx.individual, target, when, "ATTESTATION", ctx.user, operation_id=op, yearly_herd_report=self.report
        )


def _genebank_correction(ctx, from_herd, to_herd, reason):
    """Into another genebank only as an admin's correction with a reason, logged (IR-54); returns the note."""
    if not allowed("GenebankCorrection", ctx.roles, ctx.state):
        raise HerdTrackingForbidden("Bara administratör kan flytta en individ till en annan genbank.")
    note = require_reason(reason)
    # Ids only: the reason is free text that could name a buyer before the herd-tracking guard has read it.
    logger.warning(
        f"Genebank change by admin user {ctx.user.id}: individual {ctx.stored.id} from herd {from_herd.id} "
        f"(genebank {from_herd.genebank_id}) to herd {to_herd.id} (genebank {to_herd.genebank_id})"
    )
    return note


BUYER_REQUIRED = "Ange köparens namn och ort för en försäljning utanför föreningen."


@dataclass(frozen=True)
class TransferIndividual(PolicyCommand):
    """
    A sale or move out of the holder's herd; into another genebank an admin's correction (IR-32, IR-54). On a sale
    to GX1/MX1, `buyer` is the buyer outside the association (herd_tracking.buyer_contact_fields), never logged,
    and required (ADR-0016), except on the legacy app's form, which cannot send one (`legacy`). `buyer_contact_id`
    is a buyer kept across Dra tillbaka, linked again in place of `buyer` (K1); only utils.arsrapport sets it.
    """

    herd: object
    date: str
    reason: str | None = None
    buyer: dict | None = None
    legacy: bool = False
    buyer_contact_id: int | None = None
    address_optional: bool = False  # the report corrects its own registered sale, or enters a paper form as written
    buyer_removed: bool = False
    buyer_stored: bool = False  # `buyer` was saved earlier (an approved proposal), so it may be read as it was
    corrects_sale: bool = False  # the report corrects its own registered sale the old way (#273)
    month_only: bool = False  # the report's sale dialog gave no day (5.3): the log says so, the date is made up
    notify: bool = False  # #540: a user's own route tells a buyer whose report is in; a script never does
    apply_rank = 70
    policy_stage = None  # asked in apply, after the measurements are written (IR-52)

    def denied(self):
        return HerdTrackingForbidden("Du får inte sälja eller flytta individen till den besättningen.")

    def _refuse_after_death(self, ctx, when):
        """#428: a sale after the rabbit's death is refused. The report asks it itself, with its own rows set aside."""
        from utils import arsrapport  # pylint: disable=import-outside-toplevel,cyclic-import  # it imports this module

        died = ctx.individual.death_date
        if died is None or isinstance(ctx.grant, arsrapport.ReportGrant):
            return
        if self.month_only:  # the first day it can have been
            when = when.replace(day=1)
        if text := arsrapport.sold_after_death(ctx.individual.id, coerce_date(died), when):
            raise HerdTrackingInvalid(text)

    def apply(self, ctx):
        when = validate_date(self.date)
        target = _target(self.herd)
        self.authorize(ctx)
        holder = _holder(ctx)
        if (
            target.herd in OUTSIDE_GENEBANK_HERDS
            and self.buyer is None
            and self.buyer_contact_id is None
            and not self.legacy
            and not self.buyer_removed
        ):
            raise HerdTrackingInvalid(BUYER_REQUIRED)
        self._refuse_after_death(ctx, when.date())
        note = None
        if target.genebank_id != holder.genebank_id:
            note = _genebank_correction(ctx, holder, target, self.reason)
        op = ctx.record(type(self).__name__, None, {"month_only": True} if self.month_only else None)
        record_herd_tracking(
            ctx.individual,
            target,
            when,
            "TRANSFER",
            ctx.user,
            operation_id=op,
            notes=note,
            buyer=self.buyer,
            holder_contact=self.buyer_contact_id,
            address_optional=self.address_optional,
            buyer_removed=self.buyer_removed,
            new_sale=not self.corrects_sale,
            buyer_stored=self.buyer_stored,
            notify=self.notify,
            # the old form cannot ask why there is no bevis (#501): a sale from 2027 says it does not tell
            no_proof_reason="framgar_inte"
            if self.legacy
            and self.buyer is None
            and when.date() >= NO_PROOF_REASON_FROM
            and target.herd in OUTSIDE_GENEBANK_HERDS
            else None,
        )


def record_sale(
    user,
    individual_id,
    herd,
    date,
    buyer=None,
    grant=None,
    buyer_stored=False,
    notify=False,
    month_only=False,
    address_optional=False,
):
    """A sale under the policy, with the buyer outside the association when given (ADR-0016): the queue's way in."""
    return execute(
        user,
        individual_id,
        lambda ctx: [
            TransferIndividual(
                herd,
                date,
                buyer=buyer,
                buyer_stored=buyer_stored,
                notify=notify,
                month_only=month_only,
                address_optional=address_optional,
            )
        ],
        grant=grant,
    )


def _first_certificate(ctx, certificate):
    """IR-22: a first certificate (truthy, IR-55) takes one of the slots of the litter after the request."""
    if ctx.stored.certificate or ctx.stored.digital_certificate or not certificate or ctx.breeding_after is None:
        return
    try:
        validate_first_certificate(Breeding.get_by_id(ctx.breeding_after))
    except RosterAliveExceeds6w as exc:
        envelope = {"status": "error", "message": f"{exc}", "must_mark_dead": exc.must_mark_dead}
        raise IndividualRefused(envelope=envelope) from None
    except ValueError as exc:
        raise IndividualRefused(f"{exc}") from None


def _verify_number(ctx, paper_number):
    """
    An uncertified rabbit's number after the request (a first paper certificate or a rename,
    in one call or two) must be the one its litter gives, and the paper's when the caller sends it; without
    it the number the user typed is what the paper says. Checked once, on the saved row.
    """
    if ctx.number_verified or ctx.state.certified:
        return
    ctx.number_verified = True
    ind = ctx.individual
    # The stored number must be the one the litter gives, and the paper's too: a paper agreeing with the litter
    # must not certify a rabbit stored under another number.
    for claim in [ind.number] if paper_number is None else [ind.number, paper_number]:
        if parse_number(claim) is None:
            raise IndividualRefused(
                "Individnumret ska skrivas som besättningsnummer-år, kullnummer och plats, till exempel G1274-2512."
            )
        check = number_check(ctx.user, claim, individual=ind)
        # shortcut: a litter without litter_number or birth_date cannot be checked and passes as before (the paper
        # is then not compared with the stored number either); refuse it too once every litter has a number.
        if check["status"] != "conflict":
            continue
        litter = Breeding.get_by_id(ind.breeding_id)
        right = check["stamboken_number"]
        message = (
            litter_mismatch(check["paper_number"], litter, right)
            if right and right != check["paper_number"]
            else f"Numret {check['paper_number']} finns redan på en annan kanin. Kontakta genbanksansvarig."
        )
        envelope = {"status": "error", "message": message, "problem_status": 409, "title": "number_conflict"}
        raise IndividualRefused(envelope={**envelope, **conflict_extensions(check)})


@dataclass(frozen=True)
class AssignPaperCertificate(PolicyCommand):
    """
    The paper number, stored as text (IR-55), replacing a digital one (IR-20). Null writes nothing (IR-40).
    A first certificate is issued for the rabbit's number only if the paper's individual number matches
    (paper_number, else the number after the request).
    """

    certificate: str | None
    paper_number: str | None = None
    corrected: bool = False  # from the queue, which has compared the certificate with the rabbit
    apply_rank = 20
    policy_stage = Stage.CERT_AUTH

    def denied(self):
        return IndividualRefused("Bara managers kan uppdatera certificate")

    def logged_columns(self):
        return frozenset({"certificate", "digital_certificate"})

    def check_cert_unique(self, ctx):
        value = self.certificate
        # Raw, as today: an int echo of the stored text is a change and finds the rabbit itself (IR-49).
        # A blank number is stored as NULL (apply), so it is never taken.
        if value is None or value == "" or value == ctx.stored.certificate:
            return
        if looks_like_date(value):  # #607: before the lookup, which would find another date's rabbit
            raise IndividualRefused(NOT_A_CERTIFICATE)
        another = has_certificate(value) & (Individual.id != ctx.stored.id)
        if Individual.select().where((Individual.certificate == value) | another).exists():
            logger.warning(
                f"User: {ctx.user.id} trying to change {ctx.stored.id}:{ctx.stored.number} "
                f"intyg number already exists {value}"
            )
            raise IndividualRefused("Individual certificate already exists")
        # #870: held for the rabbit whose wrong certificate has it, and none but the corrected one goes on that rabbit
        if holder := wrong_certificate.holder_of(value, Individual.id != ctx.stored.id):
            why = wrong_certificate.held_by(holder, value, ctx.user)
            if why is None:
                raise IndividualRefused("Individual certificate already exists")
        else:
            why = None if self.corrected else wrong_certificate.refused_by_hand(value, ctx.stored)
        if why:
            envelope = {"status": "error", "message": why, "problem_status": 409, "title": "paper_waits"}
            raise IndividualRefused(envelope=envelope)

    @property
    def event(self):
        """Blank is what state_of calls no certificate: the legacy form sends "" to clear the paper number."""
        return Event.ASSIGN_PAPER if str(self.certificate) else Event.CLEAR_PAPER

    def check_quota(self, ctx):
        if self.certificate is not None:
            _first_certificate(ctx, str(self.certificate))

    def apply(self, ctx):
        if self.certificate is None:
            return
        # A cleared number is NULL: the column is unique, so "" would fit one rabbit in the whole registry.
        ind, value = ctx.individual, str(self.certificate) or None
        changed = ind.certificate != value
        if changed:
            before = ind.cert_state()
            # Only a paper number replaces the digital one (IR-20); a blank number clears the paper number alone.
            if self.event is Event.ASSIGN_PAPER and ind.digital_certificate is not None:
                ind.digital_certificate = None
            if ind.digital_certificate is None:
                DigitalCertificateV2.retire_current(ind)  # else verify and download keep answering for the PDF
            if self.event is Event.ASSIGN_PAPER:
                stamp_first_certificate(ind, before)
        ind.certificate = value
        if changed:
            check(before, self.event, ind.cert_state())

    def verify(self, ctx):
        if self.certificate:
            _verify_number(ctx, self.paper_number)


@dataclass(frozen=True)
class RenameIndividual(PolicyCommand):
    """A new number; its certificate and photo follow once the transaction commits (IR-15, IR-23)."""

    number: str
    # the old form's number under a new origin herd, on a rabbit without a certificate: part of that change, so it
    # is the origin change's to allow; on a certified rabbit the number policy decides
    follows_origin: bool = False
    apply_rank = 50
    policy_stage = Stage.MANAGER_ONLY

    def denied(self):
        return IndividualRefused("Bara managers kan uppdatera number")

    def authorize(self, ctx):
        if not (self.follows_origin and not ctx.state.certified and allowed("ChangeOriginHerd", ctx.roles, ctx.state)):
            super().authorize(ctx)

    def logged_columns(self):
        return frozenset({"number"})

    def check_number_unique(self, ctx):
        if Individual.select().where(Individual.number == self.number).exists():
            logger.warning(
                f"User: {ctx.user.id} trying to update {ctx.stored.id}:{ctx.stored.number} "
                f"new number already exists {self.number}"
            )
            raise IndividualRefused("Individual number already exists")

    def apply(self, ctx):
        ctx.individual.number = self.number

    def after_save(self, ctx):
        # To the final number: MoveToLitter's birth-year fix may have changed it again since apply.
        ind = ctx.individual
        number_assets.record(ind.id, ctx.stored.number, ind.number, ind.digital_certificate is not None)

    def verify(self, ctx):
        _verify_number(ctx, None)


MOVE_NOT_BORN = "Kullen har ingen födsel registrerad. Registrera födseln under Kullar och parningar först."
MOVE_AFTER_DEATH = "Kullen är född {born}, efter att kaninen dog {death}."
MOVE_UNNUMBERED = (
    "Kullen saknar kullnummer men har registrerade kaniner. Ge kullen ett nummer under Kullar och parningar först."
)
MOVE_FULL = "Kullen är full: {born} födda, och {kits} finns redan i kullistan ({held}). {then}"
FULL_FIX_BORN = "Rätta antal födda under Kullar och parningar först, om kaninen hör till kullen."
FULL_TAKE_ROW = "Välj en öppen rad, så behöver antal födda inte ändras."


def move_full(born, registered, open_rows, other, row=False):
    """
    MOVE_FULL with the kits counted as the dialog's heading counts them: registered rabbits, the open rows (Obestämd)
    and the kullista's other kits, that are not registered. `row`: an open row can be chosen, the way in.
    """
    held = [
        f"{registered} registrerad kanin" if registered == 1 else f"{registered} registrerade kaniner",
        f"{open_rows} öppen rad" if open_rows == 1 else f"{open_rows} öppna rader",
        f"{other} unge som inte registreras" if other == 1 else f"{other} ungar som inte registreras",
    ]
    held = [h for h in held if not h.startswith("0 ")]
    named = " och ".join([", ".join(held[:-1]), held[-1]] if len(held) > 1 else held)
    kits = registered + open_rows + other
    return MOVE_FULL.format(born=born, kits=kits, held=named, then=FULL_TAKE_ROW if row else FULL_FIX_BORN)


MOVE_NO_PLACE = "Kullen har ingen plats kvar: alla platser är tagna av kaniner som är eller har varit registrerade."
MOVE_ROW_ELSEWHERE = (
    "Kaninens rad står i kullistan för en annan kull än den den ligger i, så den kan inte ta en öppen rad. Välj en "
    "ledig plats."
)
MOVE_ALIVE_6W = (
    "Kullen hade {alive} levande vid 6 veckor, och så många finns redan i Stamboken. Rätta antalet under Kullar och "
    "parningar först, om kaninen hör till kullen."
)


@dataclass(frozen=True)
class MoveToLitter(PolicyCommand):
    """
    Into another litter of the rabbit's genebank; the birth date and its year digits follow (IR-24–IR-26). Checked
    under the litter's lock, for every way in (#484 §4): born before the rabbit died, a number when it has rabbits,
    room for one more kit and one more place, counted apart (a voided rabbit's open row once in each), and room at 6
    weeks. The rabbit brings its kullista row, or takes the open `row_id` of the litter; the row it leaves is then
    open and keeps its number.
    """

    breeding_id: int
    row_id: int | None = None
    apply_rank = 30
    policy_stage = Stage.MANAGER_ONLY

    def denied(self):
        return IndividualRefused("Bara managers kan uppdatera breeding")

    def logged_columns(self):
        return frozenset({"breeding", "number"})  # the number's year digits follow the litter

    def check_breeding_exists(self, ctx):
        if ctx.breeding_after != self.breeding_id:
            raise AssertionError("execute's target_breeding must be the litter moved to: it is locked first")
        known_litter(self.breeding_id)

    def check_litter(self, ctx):
        litter = Breeding.get_by_id(self.breeding_id)
        herd = litter.breeding_herd_id
        if herd.genebank_id != ctx.stored.origin_herd.genebank_id or not ctx.user.can_edit(herd.herd):
            raise IndividualRefused("Forbidden")
        # the litter's parents against the rabbit's origin (the rabbit against the litter's herd is the test above)
        if text := genebank_refusal(ctx.stored.origin_herd, litter.mother, litter.father):
            raise IndividualRefused(envelope=genebank_mixed(text))
        if ctx.stored.breeding_id != self.breeding_id:
            self._room(ctx, litter)

    def _room(self, ctx, litter):
        if (text := self.refusal(ctx.stored, litter, death=_saved_death(ctx))) is not None:
            raise IndividualRefused(text)

    def refusal(self, rabbit, litter, death=MISSING, open_row=False):
        """
        Why `rabbit` may not move into `litter`, or None (#484 §4): the correction's places are asked the same.
        `death`: the death date the request saves, when it writes one (the old app's form, with the move).
        `open_row`: an open row of the litter can be chosen instead, which a full litter's text points to.
        """
        death = rabbit.death_date if death is MISSING else death
        if litter.birth_date is None:
            return MOVE_NOT_BORN
        if death is not None and litter.birth_date > death:
            return MOVE_AFTER_DEATH.format(born=sv_date(litter.birth_date), death=sv_date(death))
        others = Individual.select().where((Individual.breeding == litter.id) & not_voided())
        if litter.litter_number is None and others.exists():
            return MOVE_UNNUMBERED
        if self.row_id is not None:
            row = Bunny.get_or_none(Bunny.id == self.row_id)
            # open as the kullista's registration takes it (_named_row): no rabbit, and Obestämd as its fate
            if row is None or row.breeding_id != litter.id or row.individual_id is not None or row.fate != "undecided":
                return LITTER_CHANGED
            # _take_row opens its own row only in the litter it leaves: one in a third litter is not locked, and a
            # rabbit has one row (unique)
            if Bunny.select().where((Bunny.individual == rabbit.id) & (Bunny.breeding != rabbit.breeding_id)).exists():
                return MOVE_ROW_ELSEWHERE
        registered, open_rows, other = kits_held(litter.id)
        kits = registered + open_rows + other + (self.row_id is None)  # a taken row was a kit already
        # the kullista may list more kits than 9 (add_bunnies caps at the count born); registration_closed below
        # keeps the 9 registered places
        born = litter.litter_size or HARD_CEILING
        if kits > born:
            return move_full(born, registered, open_rows, other, row=open_row)
        # its places, voided ones too; the number the correction gave the rabbit first is no other's place
        if registration_closed(litter.breeding_herd_id.herd, litter, ReleasedRabbit(id=rabbit.id)) is not None:
            return MOVE_NO_PLACE
        alive = death is None or death >= litter.birth_date + timedelta(weeks=6)
        if alive and litter.litter_size6w is not None and kits_alive_at_6_weeks(litter) >= litter.litter_size6w:
            return MOVE_ALIVE_6W.format(alive=litter.litter_size6w)
        return None

    def check_cycle(self, ctx):
        litter = Breeding.get_by_id(self.breeding_id)
        if pedigree_cycle_error([ctx.individual.id], litter.father_id, litter.mother_id):
            raise IndividualRefused(envelope=dict(CYCLE_PROBLEM))

    def apply(self, ctx):
        ctx.individual.breeding = self.breeding_id

    def after_save(self, ctx):
        ind, new = ctx.individual, Breeding.get_by_id(self.breeding_id).birth_date
        old = ctx.stored.breeding.birth_date if ctx.stored.breeding_id is not None else None
        if old is None:  # no litter, or a mating without a birth (#484): its birth row follows the litter
            birth = HerdTracking.get_or_none(
                (HerdTracking.individual == ind.id) & (HerdTracking.kind == "BIRTH") & ht_not_voided()
            )
            if birth is None:  # none at all: one in its origin herd, checked as any new row
                record_herd_tracking(ind, ind.origin_herd, new, "BIRTH", ctx.user)
            elif birth.herd_tracking_date != new:
                update_birth_date_herd_tracking(ind, ctx.user, new_date=new, old_date=birth.herd_tracking_date)
        elif old != new:
            update_birth_date_herd_tracking(ind, ctx.user, new_date=new, old_date=old)
        if ctx.stored.breeding_id == self.breeding_id:
            return  # no move: the roster keeps its order
        if self.row_id is not None:
            self._take_row(ctx)
            return
        # The roster row follows the rabbit, last in the new litter: left behind it would hold a place there
        last = Bunny.select(fn.MAX(Bunny.slot_order)).where(Bunny.breeding == self.breeding_id).scalar() or 0
        # Only from the litter it leaves (locked by execute), never a row left in a third litter earlier
        Bunny.update(breeding=self.breeding_id, slot_order=last + 1).where(
            (Bunny.individual == ind.id) & (Bunny.breeding == ctx.stored.breeding_id)
        ).execute()

    def _take_row(self, ctx):
        """The open row it takes; its own row stays open in the litter it left, with its number (#556, #484 §3)."""
        ind = ctx.individual
        own = (Bunny.individual == ind.id) & (Bunny.breeding == ctx.stored.breeding_id)  # never a third litter's row
        left = Bunny.update(individual=None, fate="undecided").where(own).execute()
        Bunny.update(individual=ind.id, fate="registered").where(Bunny.id == self.row_id).execute()
        if left:  # so the place is no former one: the history row this transaction wrote gets no litter
            F = IndividualFormerNumber
            F.update(breeding_id=None, position=None).where(
                F.individual == ind.id,
                F.tx == fn.current_setting("herdbook.former_number_tx", True),
                F.breeding_id == ctx.stored.breeding_id,  # a place in the litter it joins stays a former one
            ).execute()


@dataclass(frozen=True)
class ChangeOriginHerd(PolicyCommand):
    """
    A new origin herd: the BIRTH row is replaced and a single kit's litter follows; into another
    genebank an admin's correction, for a rabbit never moved (IR-27–IR-29, IR-54, IR-56).
    """

    herd_code: str
    reason: str | None = None
    apply_rank = 40
    policy_stage = Stage.ORIGIN_AUTH

    def denied(self):
        return HerdTrackingForbidden("Endast genbanksansvarig eller administratör kan ändra ursprungsbesättning.")

    def logged_columns(self):
        return frozenset({"origin_herd"})

    def _herd(self):
        return Herd.get(Herd.herd == self.herd_code)

    def check_origin_pre(self, ctx):
        known_origin_herd(self.herd_code)
        # Counted in the litter after the request, as today's form["breeding"] (IR-27).
        if Individual.select().where(Individual.breeding_id == ctx.breeding_after).count() != 1:
            raise IndividualRefused("origin_herd more inds")

    def authorize(self, ctx):
        old, new = ctx.stored.origin_herd, self._herd()
        if new.genebank_id != old.genebank_id:  # the genebank first, also for a manager of the origin (IR-28)
            _genebank_correction(ctx, old, new, self.reason)
        else:
            super().authorize(ctx)

    def apply(self, ctx):
        ctx.individual.origin_herd = self._herd()

    def after_save(self, ctx):
        ind, old = ctx.individual, ctx.stored.origin_herd
        new = ind.origin_herd
        reason = BIRTH_HERD_CHANGED_REASON
        if new.genebank_id != old.genebank_id:
            # Also a move this request wrote: its TRANSFER rows would still start in the old genebank (IR-56).
            moved = HerdTracking.select().where(
                HerdTracking.individual == ind.id,
                HerdTracking.kind.in_(("TRANSFER", "CORRECTION")),
                ht_not_voided(),
            )
            if moved.exists():
                raise HerdTrackingConflict(
                    "Kaninen har flyttats. Rätta besättningshistoriken innan ursprungsbesättningen "
                    "byts till en annan genbank."
                )
            reason = f"{BIRTH_HERD_CHANGED_REASON}: {require_reason(self.reason)}"
        if Individual.select().where(Individual.breeding_id == ind.breeding_id).count() == 1:
            litter = Breeding.get_by_id(ind.breeding_id)
            # the genebank rule (#484): the litter follows with its parents, and the litters the rabbit is a parent of
            if text := genebank_refusal(new, litter.mother, litter.father, [ind]):
                raise IndividualRefused(envelope=genebank_mixed(text))
            self._move_litter(ctx, litter, new)
        replace_birth_row(ind, ctx.user, herd=new, reason=reason)

    @staticmethod
    def _move_litter(ctx, litter, new):
        """The kit's litter follows it; a numbered one as update_breeding moves one, its next number there (#397)."""
        old, year = litter.breeding_herd_id, litter_year(litter)
        litter.breeding_herd_id = new.id
        if litter.litter_number is None or old.id == new.id:
            litter.save()
            return
        if ctx.herd_years != ((old.id, year), (new.id, year)):  # not the number spaces execute locked
            raise IndividualRefused(LITTER_CHANGED)
        try:
            save_moved_litter(litter, old, year)
        except IndividualNumberConflict as exc:
            taken = ", ".join(exc.conflicts)
            raise IndividualRefused(
                f"Kullen kan inte flyttas: individnumret {taken} finns redan. Inget har ändrats."
            ) from exc
        except LitterMoveRefused as exc:
            raise IndividualRefused(str(exc)) from exc
        ctx.individual.number = Individual.get_by_id(ctx.individual.id).number  # moved: a later save keeps it


def origin_move_herd_years(individual_id, breeding_id, origin):
    """
    The (herd id, year) number spaces a numbered litter `breeding_id` moves between when its single kit's origin
    herd becomes the form's `origin` (ChangeOriginHerd), for lock_individual_for_edit to lock before the litter and
    the rabbit; () when no numbered litter would move: an origin echoed as stored (the certificate routes) moves none.
    """
    herd_code = origin.get("herd") if isinstance(origin, dict) else None
    try:
        breeding_id = canonical_breeding_id(breeding_id)
    except ValueError:  # refused by update_individual with its own message
        return ()
    litter = Breeding.get_or_none(Breeding.id == breeding_id) if breeding_id is not None else None
    new = Herd.get_or_none(Herd.herd == herd_code) if isinstance(herd_code, str) else None
    stored = Individual.select(Individual.origin_herd).where(Individual.id == individual_id).scalar()
    year = litter_year(litter) if litter is not None else None
    if new is None or year is None or litter.litter_number is None or new.id in (stored, litter.breeding_herd_id_id):
        return ()
    return ((litter.breeding_herd_id_id, year), (new.id, year))


def stamp_first_certificate(individual, before):
    """The day a rabbit goes from no certificate to one (Aktiv counts it as a life sign). Never overwritten."""
    if before is CertState.NONE and individual.certificate_date is None:
        individual.certificate_date = date.today()


HAS_PAPER = "Kaninen har ett pappersintyg."


def has_paper(individual):
    """Jonas 2027-01-01: such a rabbit never gets a digital certificate, whether the paper is right or wrong (#919)."""
    return individual.digital_certificate is None and (
        bool(individual.certificate) or wrong_certificate.is_wrong(individual)
    )


def _refuse_paper(individual):
    if has_paper(individual):
        raise HerdTrackingConflict(HAS_PAPER)


@dataclass(frozen=True)
class IssueDigitalCertificate(PolicyCommand):
    """The next digital number, under the lock (IR-21), for a rabbit without a paper one. The certificate route only."""

    apply_rank = 20

    def logged_columns(self):
        return frozenset({"certificate", "digital_certificate"})

    def check_quota(self, ctx):
        _refuse_paper(ctx.stored)
        _first_certificate(ctx, True)

    def apply(self, ctx):
        ind = ctx.individual
        before = ind.cert_state()
        latest = Individual.select(fn.MAX(Individual.digital_certificate)).scalar()
        number = 100000 if latest is None else latest + 1
        ind.certificate = None  # legacy stores a blank one
        ind.digital_certificate = number
        stamp_first_certificate(ind, before)
        check(before, Event.ISSUE_NUMBER, ind.cert_state())


def assign_certificate_number(individual):
    """Assign the next digital certificate number directly to the individual.

    Scoped write for issuance by the breeder (origin herd) when the rabbit
    has moved to another herd: can_issue_certificate() authorizes on
    origin_herd, but update_individual() requires can_edit() on the current
    herd and would reject the request. Mirrors IssueDigitalCertificate, which
    update_individual() runs for issue_digital: the next number, for a rabbit without a paper certificate.

    Writes only the certificate columns: `individual` may have been read
    before the caller's lock, and a full save would restore a death, origin
    correction or renumber committed since.
    """
    _refuse_paper(individual)
    before = individual.cert_state()
    nextval = 100000
    max_number = Individual.select(fn.MAX(Individual.digital_certificate)).scalar()
    if max_number is not None:
        nextval = max_number + 1
    individual.digital_certificate = nextval
    individual.certificate = None  # legacy stores a blank one
    stamp_first_certificate(individual, before)
    individual.save(
        only=[
            Individual.digital_certificate,
            Individual.certificate,
            Individual.certificate_date,
            Individual.updated_at,
        ]
    )
    check(before, Event.ISSUE_NUMBER, individual.cert_state())


GESTATION_DAYS = 31  # the middle of a rabbit's 26–38 days: the mating is put this long before a litter's birth
BORN_BELOW_KITS = "Kullen har redan {kits} ungar i registret. Antal födda kan inte vara färre."
ALIVE_BELOW_KITS = (
    "Kullen har {kits} registrerade ungar som levde vid 6 veckor. Antal levande vid 6 veckor kan inte vara färre."
)
CERTIFIED_LITTER = "Kontakta genbanksansvarig för att ändra en kull med intyg."
BORN_MISSING = "Kullen saknar antal födda. Fyll i det tillsammans med antalet vid 6 veckor."
CERTIFIED_LITTER_MISSING = (
    "Kullen har intyg och saknar {missing}. Genbanksansvarig fyller i det under Kullar och parningar i besättningen."
)
COUNT_ALREADY_CONFIRMED = "Kullens antal vid 6 veckor bekräftades nyss. Ladda om och jämför med pappret."
LITTER_CHANGED = "Kullen ändrades samtidigt. Försök igen."  # a 409 to the callers
LITTER_DUPLICATE_DAYS = 3  # a litter of the same mother this close may be the same one (spec 5.8, G2)
_LITTER_LOCK = 0x48424C52  # "HBLR": classid of the advisory lock on the mother while a litter is added


def estimated_mating(mother, birth_date):
    """
    The mating date of a litter registered without one: GESTATION_DAYS before the birth, but never before the
    mother's latest litter born in between, since a doe can be mated the day she kindles.
    """
    estimate = birth_date - timedelta(days=GESTATION_DAYS)
    if mother is None:
        return estimate
    kindled = (
        Breeding.select(fn.MAX(Breeding.birth_date))
        .where((Breeding.mother == mother) & Breeding.birth_date.between(estimate, birth_date - timedelta(days=1)))
        .scalar()
    )
    return kindled or estimate


def open_mating(herd, mother, father, birth_date, breed_date=None):
    """
    The parents' mating without a birth, 26–38 days (a gestation) before `birth_date`, that gets its birth in `herd`
    (gets_birth_in), the herd's own first, then the one nearest 31 days; with `breed_date`, only one of that date.
    None if there is none. A litter born then is that mating's birth, as legacy's add form found it ("En parning är
    funnen"), never a second mating (#352).
    """
    matings = _open_matings(mother, father, birth_date)
    if breed_date is not None:
        matings = matings.where(Breeding.breed_date == breed_date)
    return min(
        (b for b in matings if gets_birth_in(herd, b, birth_date)),
        key=lambda b: (b.breeding_herd_id_id != herd.id, abs((birth_date - b.breed_date).days - GESTATION_DAYS)),
        default=None,
    )


def gets_birth_in(herd, mating, birth_date):
    """
    Whether a birth registered in `herd` is written on the open `mating`: its own, or one of the herd that sold it
    the pregnant doe, in the same genebank (#355). The writer moves that one with take_over_mating.
    """
    from utils import data_access  # pylint: disable=import-outside-toplevel,cyclic-import

    return mating.breeding_herd_id_id == herd.id or (
        mating.breeding_herd_id.genebank_id == herd.genebank_id
        and data_access.birth_registration_herd(mating, birth_date) == herd
    )


def sellers_mating(seller, mother, father, birth_date, sold):
    """The mating open_mating finds for the buyer once the doe's sale from `seller` on `sold` is registered (#355)."""
    matings = _open_matings(mother, father, birth_date).where(
        Breeding.breeding_herd_id == seller, Breeding.breed_date <= sold
    )
    return next(
        (m for m in matings if not has_rabbits(m.id) and litter_birth_herd(mother, m.breed_date) == seller), None
    )


def _open_matings(mother, father, birth_date):
    """The parents' matings without a birth, 26–38 days (a gestation) before `birth_date`, in any herd."""
    from utils import data_access  # pylint: disable=import-outside-toplevel,cyclic-import

    earliest = birth_date - timedelta(days=data_access.MAX_GESTATION_DAYS)
    latest = birth_date - timedelta(days=data_access.MIN_GESTATION_DAYS)
    return Breeding.select().where(
        (Breeding.mother == mother)
        & (Breeding.father == father)
        & Breeding.birth_date.is_null()
        & (Breeding.birth_notes.is_null() | (Breeding.birth_notes == ""))  # notes count as a birth (register_birth)
        & Breeding.breed_date.between(earliest, latest)
    )


def mating_elsewhere(herd, mother, father, birth_date):
    """
    The refusal text when a new litter would overlap an open mating in another herd, one that open_mating does not
    take over: the doe did not come straight from there by a sale.
    """
    other = _open_matings(mother, father, birth_date).where(Breeding.breeding_herd_id != herd).first()
    if other is None:
        return None
    where = other_herd_text(other.breeding_herd_id, herd)
    return f"Parningen {other.breed_date} är registrerad i {where}. Kontakta genbanksansvarig."


def other_herd_text(other, herd):
    # a herd of another genebank stays unnamed, as in validate_breeding_dates: a report link reaches these texts
    return f"besättning {other.herd}" if other.genebank_id == herd.genebank_id else "en annan besättning"


def mating_unchanged(locked, seen):
    """The open mating as `seen` before the lock, still open and the same parents, herd and date in `locked`."""
    decided_on = ("breeding_herd_id_id", "mother_id", "father_id", "breed_date")
    return (
        locked is not None
        and locked.birth_date is None
        and not locked.birth_notes
        and all(getattr(locked, f) == getattr(seen, f) for f in decided_on)
    )


def lock_mother_litters(mother_id):
    """
    Serializes the writers of a mother's litters until the transaction ends; taken before any row lock. Keyed on the
    mother alone: a doe that changed herd around a birth date must give the writers one lock, not two.
    """
    DATABASE.execute_sql("SELECT pg_advisory_xact_lock(%s, %s)", (_LITTER_LOCK, mother_id))


def _authorize_litter(command, ctx, herd, year):
    """
    The actor's right to write a litter of `herd` (L2): the litter's herd, which is the mother's holder on the birth
    date and may not be her herd now, never the report list. A link only for its own report year.
    """
    roles = _herd_roles(ctx.user, herd)
    if ctx.grant is not None:
        roles |= ctx.grant.roles_in(ctx.user, herd)
    state = State(certified=False, outside_genebank=herd.herd in OUTSIDE_GENEBANK_HERDS)
    code = getattr(ctx.user, "code", None)
    if not allowed(type(command).__name__, roles, state) or (code is not None and year != code.round.report_year):
        raise command.denied()


MOTHER_OUTSIDE_HERD_AT_BIRTH = (
    "Modern stod inte i {herd} på födelsedagen {date}. Registrera först köpet av modern, med rätt datum."
)


def mother_outside_herd_at_birth(herd_code, birth_date):
    return MOTHER_OUTSIDE_HERD_AT_BIRTH.format(herd=herd_code, date=sv_date(birth_date))


def mother_not_in_herd(mother, herd, birth_date):
    """mother_outside_herd_at_birth, but no purchase is asked for in a herd that sold her before the birth (#355)."""
    held = HerdTracking.select().where(
        HerdTracking.individual == mother.id,
        HerdTracking.herd == herd,
        HerdTracking.herd_tracking_date <= birth_date,
        ht_not_voided(),
    )
    if mother.current_herd != herd and (mother.origin_herd_id == herd.id or held.exists()):
        return (
            f"Modern stod inte i {herd.herd} på födelsedagen {sv_date(birth_date)}. "
            "Kullen hör till den besättning där hon stod när ungarna föddes."
        )
    return mother_outside_herd_at_birth(herd.herd, birth_date)


def litter_birth_herd(mother, birth_date):
    if mother is None:
        return None
    holder = current_holder_row(mother.id, as_of=birth_date)
    return holder.herd if holder is not None else mother.origin_herd


def unknown_birth_herd(birth_date):
    return f"Stamboken vet inte var modern stod på födelsedagen {sv_date(birth_date)}. Kontakta genbanksansvarig."


def litter_mother_in_herd(mother, herd, birth_date):
    held = litter_birth_herd(mother, birth_date)
    if held is None:
        raise IndividualRefused(unknown_birth_herd(birth_date))
    return held == herd


def litter_father(herd, father_id):
    father = Individual.get_or_none(Individual.id == father_id)
    # one text for a father missing and one of another genebank: nothing is told outside the genebank
    if father is None or father.voided or father.origin_herd.genebank_id != herd.genebank_id:
        raise IndividualRefused("Fadern måste vara registrerad i samma genbank som modern.")
    return father


def check_litter_date_and_counts(year, birth_date, litter_size, litter_size6w):
    if birth_date > date.today():
        raise IndividualRefused("Födelsedatum kan inte vara i framtiden.")
    if birth_date.year != year:
        raise IndividualRefused(f"Kullen måste vara född under {year}.")
    if litter_size < 1:
        raise IndividualRefused("Ange antal födda (minst 1).")
    if litter_size6w is not None:
        if litter_size6w < 0:
            raise IndividualRefused("Ange antal levande vid 6 veckor (0 eller fler).")
        if litter_size6w > litter_size:
            raise IndividualRefused(LITTER_SIZE6W_ABOVE_BORN)


def check_litter_breeding_dates(mother, father, birth_date, litter_size, mating, herd_id):
    from utils import data_access  # pylint: disable=import-outside-toplevel,cyclic-import

    errors, _warnings = data_access.validate_breeding_dates(
        breed_date=mating.breed_date if mating else estimated_mating(mother.id if mother else None, birth_date),
        birth_date=birth_date,
        mother=mother,
        father=father,
        litter_size=litter_size,
        breeding_herd_id=herd_id,
        exclude_breeding_id=mating.id if mating else None,
        new_litter=True,
    )
    if errors:
        message = " ".join(errors)
        if any(isinstance(error, data_access.ParentDeathMessage) for error in errors):
            refused = IndividualRefused(envelope={"status": "error", "message": message, "code": "parent_death"})
        else:
            refused = IndividualRefused(message)
        refused.errors = [str(error) for error in errors]  # each for itself, where a caller lists them (#484)
        raise refused


@dataclass(frozen=True)
class RegisterLitter(PolicyCommand):
    """
    A litter without a certificate (spec 5.8): the mating and the birth in one step, in `herd` (the mother's holder
    on the birth date), run on the mother. `litter_number` stays NULL until a certificate numbers it. A missing
    `litter_size6w` is the count born, marked preliminary (fråga 17). A litter of the mother within
    LITTER_DUPLICATE_DAYS is a SameLitter (a doe does not litter twice in 3 days).
    """

    father_id: int
    birth_date: date
    litter_size: int
    litter_size6w: int | None
    herd: str
    year: int  # the report year: a litter is born in it
    mating_id: int | None = None  # the open mating that gets the birth (#352), locked by register_litter
    apply_rank = 80
    herd_scoped = True

    def _herd(self):
        return Herd.get(Herd.herd == self.herd)

    def _mating(self):
        return Breeding.get_or_none(Breeding.id == self.mating_id) if self.mating_id is not None else None

    def authorize(self, ctx):
        herd = Herd.get_or_none(Herd.herd == self.herd)
        if herd is None:
            raise self.denied()
        _authorize_litter(self, ctx, herd, self.year)

    def check_parents(self, ctx):
        herd = self._herd()
        if not litter_mother_in_herd(ctx.stored, herd, self.birth_date):
            raise MotherOutsideHerdAtBirth(mother_not_in_herd(ctx.stored, herd, self.birth_date))
        litter_father(herd, self.father_id)
        if text := genebank_refusal(herd, ctx.individual):
            raise IndividualRefused(envelope=genebank_mixed(text))

    def check_dates(self, ctx):
        check_litter_date_and_counts(self.year, self.birth_date, self.litter_size, self.litter_size6w)

    def check_litter(self, ctx):
        window = timedelta(days=LITTER_DUPLICATE_DAYS)
        near = Breeding.select().where(
            (Breeding.mother == ctx.individual.id)
            & Breeding.birth_date.between(self.birth_date - window, self.birth_date + window)
        )
        near = near.order_by(Breeding.birth_date, Breeding.id)
        if (found := near.first()) is not None:  # includes the unique (mother, father, birth_date)
            raise SameLitter(found, f"Modern har redan en kull född {found.birth_date}.")
        herd = self._herd()
        mating = self._mating()
        if mating is None and (elsewhere := mating_elsewhere(herd, ctx.individual.id, self.father_id, self.birth_date)):
            raise IndividualRefused(elsewhere)
        if self.mating_id is not None and not (
            mating is not None
            and mating.mother_id == ctx.individual.id
            and mating.father_id == self.father_id
            and gets_birth_in(herd, mating, self.birth_date)
            and mating_unchanged(mating, mating)
        ):
            raise IndividualRefused(LITTER_CHANGED)
        check_litter_breeding_dates(
            ctx.individual, Individual.get_by_id(self.father_id), self.birth_date, self.litter_size, mating, herd.id
        )

    def apply(self, ctx):
        preliminary = self.litter_size6w is None
        birth = {
            "birth_date": self.birth_date,
            "litter_size": self.litter_size,
            "litter_size6w": self.litter_size if preliminary else self.litter_size6w,
            "litter_size6w_preliminary": preliminary,
        }
        if self.mating_id is None:
            breeding = Breeding.create(
                breeding_herd_id=self._herd(),
                mother=ctx.individual.id,
                father=self.father_id,
                breed_date=estimated_mating(ctx.individual.id, self.birth_date),
                **birth,
            )
        else:  # the open mating gets the birth; a number a renumber gave it stays only where it still fits
            from utils import data_access  # pylint: disable=import-outside-toplevel,cyclic-import

            mating, herd = Breeding.get_by_id(self.mating_id), self._herd()
            data_access.take_over_mating(mating, herd)
            # Born in another year than its mating counted in: unnumbered, as a new report litter (kept_litter_number)
            number = kept_litter_number(herd, mating, self.birth_date)
            # the birth columns, and the herd and notes of one taken over (#355): the parents are not written
            for field, value in {**birth, "litter_number": number}.items():
                setattr(mating, field, value)
            columns = (*birth, "litter_number", "breeding_herd_id", "breed_notes")
            mating.save(only=[getattr(Breeding, field) for field in columns])
            data_access.leave_sellers_photos(mating)
            breeding = mating
        after = {"breeding": breeding.id, "birth_date": self.birth_date.isoformat()}
        ctx.record(type(self).__name__, None, {**after, "litter_size": self.litter_size, "preliminary": preliminary})


def kits_held(litter_id):
    """A litter's registered rabbits, the roster's open rows (Obestämd) and its other rows without a rabbit."""
    registered = Individual.select().where((Individual.breeding == litter_id) & not_voided()).count()
    rows = Bunny.select().where((Bunny.breeding == litter_id) & Bunny.individual.is_null(True))
    open_rows = rows.where(Bunny.fate == "undecided").count()
    return registered, open_rows, rows.count() - open_rows


def kits_in_litter(litter_id):
    """The floor of a litter's count born: its registered rabbits and the roster's rows without one."""
    return sum(kits_held(litter_id))


def has_rabbits(litter_id):
    """Whether any rabbit or roster row names the litter, a voided one too: it keeps the litter from a first number."""
    return (
        Individual.select().where(Individual.breeding == litter_id).exists()
        or Bunny.select().where(Bunny.breeding == litter_id).exists()
    )


def kits_alive_at_6_weeks(litter):
    """The floor of a litter's count alive at 6 weeks: its registered rabbits alive then (the roster: #79)."""
    six_weeks = litter.birth_date + timedelta(weeks=6)
    alive = Individual.death_date.is_null(True) | (Individual.death_date >= six_weeks)
    return Individual.select().where((Individual.breeding == litter.id) & not_voided() & alive).count()


def count_floor_refusal(litter, born=None, alive_6w=None):
    """
    Why writing the count born or alive at 6 weeks (None: not written) to the locked `litter` is refused, or None:
    never below the kits already in the litter (ConfirmLitterSize's floors). update_breeding and the audit undo.
    """
    if born is not None and born < (kits := kits_in_litter(litter.id)):
        return BORN_BELOW_KITS.format(kits=kits)
    if alive_6w is not None and litter.birth_date and alive_6w < (kits := kits_alive_at_6_weeks(litter)):
        return ALIVE_BELOW_KITS.format(kits=kits)
    return None


@dataclass(frozen=True)
class ConfirmLitterSize(PolicyCommand):
    """
    The count alive at 6 weeks of a litter, confirmed or changed: it clears the preliminary mark. Run on the
    litter's mother, in the litter's herd (L2). No correction, so it moves no `received_at` (spec 5.8).
    """

    breeding_id: int
    litter_size6w: int | None  # None keeps the count preliminary (the count born)
    year: int | None = None  # the report year, when the caller knows it; a link's own is always checked
    litter_size: int | None = None  # the count born, changed in the same step (the report's "Ja, ändra den")
    herd: str | None = None  # the report's herd: the litter must still be in it under the lock
    only_if_missing: bool = False  # the inbox fills in a missing count; a confirmed one, seen under the lock, stays
    apply_rank = 80
    herd_scoped = True

    def _litter(self, ctx):
        litter = Breeding.get_or_none(Breeding.id == self.breeding_id)
        if litter is None:
            raise IndividualRefused("Kullen finns inte.")
        if litter.mother_id != ctx.individual.id:  # its mother corrected since the caller read it
            raise IndividualRefused(LITTER_CHANGED)
        return litter

    def authorize(self, ctx):
        litter = self._litter(ctx)
        born = litter.birth_date
        # the right first: whether the litter has a birth or is in the year is told only to whoever may write it
        _authorize_litter(self, ctx, litter.breeding_herd_id, born.year if born else None)
        if born is None:
            raise IndividualRefused("Kullen har ingen födelse registrerad.")
        if self.year is not None and self.year != born.year:
            raise IndividualRefused(f"Kullen är inte född under {self.year}.")
        if self.herd is not None and litter.breeding_herd_id.herd != self.herd:  # moved since the caller looked
            raise IndividualRefused("Kullen finns inte i besättningens rapport.")

    def check_dates(self, ctx):
        litter = self._litter(ctx)
        confirmed = litter.litter_size6w is not None and not litter.litter_size6w_preliminary
        # a 6-week count without its count born is not yet the whole answer, but it stays as it is (#566)
        if (
            self.only_if_missing
            and confirmed
            and (litter.litter_size is not None or self.litter_size6w != litter.litter_size6w)
        ):
            raise IndividualRefused(COUNT_ALREADY_CONFIRMED)
        if self.only_if_missing and self.litter_size is not None and litter.litter_size not in (None, self.litter_size):
            raise IndividualRefused(COUNT_ALREADY_CONFIRMED)  # the born count was set meanwhile, to another
        if self.litter_size is not None and self.litter_size < (kits := kits_in_litter(litter.id)):
            raise IndividualRefused(BORN_BELOW_KITS.format(kits=kits))
        born = self.litter_size if self.litter_size is not None else litter.litter_size
        if born is None:
            raise IndividualRefused(BORN_MISSING)
        if born < 1 or (self.litter_size6w is not None and not 0 <= self.litter_size6w <= born):
            raise IndividualRefused(LITTER_SIZE6W_ABOVE_BORN)
        if self.litter_size6w is not None and self.litter_size6w < (kits := kits_alive_at_6_weeks(litter)):
            raise IndividualRefused(ALIVE_BELOW_KITS.format(kits=kits))
        # Legacy stores "" for no paper certificate (as in certified_count).
        paper = Individual.certificate.is_null(False) & (Individual.certificate != "")
        certified = paper | Individual.digital_certificate.is_null(False)
        # confirming a preliminary count is no correction (5.8), nor is giving a missing one (#828): the born count
        # stays and the 6-week count is given
        born_stays = self.litter_size in (None, litter.litter_size)
        unconfirmed = litter.litter_size6w is None or litter.litter_size6w_preliminary
        confirms = unconfirmed and self.litter_size6w is not None and born_stays
        if not confirms and Individual.select().where((Individual.breeding == litter.id) & certified).exists():
            counts = (("antal födda", litter.litter_size), ("antal vid 6 veckor", litter.litter_size6w))
            missing = " och ".join(name for name, count in counts if count is None)
            # under the litter's lock: a kit's certificate is counted in it
            if missing and (born_stays or litter.litter_size is None):
                raise IndividualRefused(CERTIFIED_LITTER_MISSING.format(missing=missing))
            raise IndividualRefused(CERTIFIED_LITTER)
        # shortcut: no roster lock yet (4b Task 3, issue #79); add the refusal when count_at_6_weeks exists

    def apply(self, ctx):
        litter = self._litter(ctx)
        before = {"breeding": litter.id, "litter_size": litter.litter_size, "litter_size6w": litter.litter_size6w}
        before["preliminary"] = litter.litter_size6w_preliminary
        if self.litter_size is not None:
            litter.litter_size = self.litter_size
        preliminary = self.litter_size6w is None
        litter.litter_size6w = litter.litter_size if preliminary else self.litter_size6w
        litter.litter_size6w_preliminary = preliminary
        litter.save(
            only=[Breeding.litter_size, Breeding.litter_size6w, Breeding.litter_size6w_preliminary, Breeding.updated_at]
        )
        after = {
            "breeding": litter.id,
            "litter_size": litter.litter_size,
            "litter_size6w": litter.litter_size6w,
            "preliminary": preliminary,
        }
        ctx.record(type(self).__name__, before, after)


def register_litter(user, mother_id, father_id, birth_date, litter_size, litter_size6w, herd, *, year, grant=None):
    """
    RegisterLitter on the mother; returns the new Breeding. Two requests for the same mother run one
    after the other (advisory lock, taken before the rows: the 3-day window is read under it), so two tabs
    give one litter and a samma_kull (L3).
    """
    with DATABASE.atomic():
        lock_mother_litters(mother_id)
        # An open mating of the parents gets the birth (#352): execute locks its row with the mother's own litter, in
        # id order before the individuals, and check_litter decides it again under that lock
        litter_herd = Herd.get_or_none(Herd.herd == herd)
        mating = open_mating(litter_herd, mother_id, father_id, birth_date) if litter_herd is not None else None
        mating_id = mating.id if mating is not None else None
        command = RegisterLitter(father_id, birth_date, litter_size, litter_size6w, herd, year, mating_id)
        execute(
            user,
            mother_id,
            lambda ctx: [command],
            grant=grant,
            lock_also=(father_id,),
            target_breeding=mating_id,
            litter_birth_date=birth_date,
        )
        return Breeding.get(
            Breeding.mother == mother_id, Breeding.father == father_id, Breeding.birth_date == birth_date
        )


def confirm_litter_size(
    user, breeding_id, litter_size6w, *, year=None, grant=None, litter_size=None, herd=None, only_if_missing=False
):
    """ConfirmLitterSize on the litter's mother; returns the litter. A litter without a mother is not one to confirm."""
    litter = Breeding.get_or_none(Breeding.id == breeding_id)
    if litter is None or litter.mother_id is None:
        raise IndividualRefused("Kullen finns inte.")
    command = ConfirmLitterSize(litter.id, litter_size6w, year, litter_size, herd, only_if_missing)
    execute(user, litter.mother_id, lambda ctx: [command], target_breeding=litter.id, grant=grant)
    return Breeding.get_by_id(litter.id)


def confirm_pending_litter_size(user, pending, litter, grant, *, litter_size6w=None):
    if litter_size6w is None:
        litter_size6w = pending.litter_size6w
    if litter_size6w is not None and (litter.litter_size6w is None or litter.litter_size6w_preliminary):
        confirm_litter_size(
            user,
            litter.id,
            litter_size6w,
            year=pending.birth_date.year,
            grant=grant,
            herd=pending.herd.herd,
            litter_size=pending.litter_size if litter.litter_size is None else None,
            only_if_missing=True,
        )


UNDO_WINDOW = timedelta(days=7)  # as undoing a sale or an attestation in herd-tracking
UNDOABLE = frozenset({"EditDescription", "ChangeSex", "RecordDeath", "ClearFields", "RecordAttestation"})
REPORT_UNDO_REASON = "Årsrapporten ändrades eller drogs tillbaka"
# The TextFields of FORM_WRITABLE_FIELDS; not name, the rabbit's name.
FREE_TEXT_FIELDS = ("notes", "hair_notes", "color_note", "death_note", "eye_color", "claw_color", "belly_color")
FREE_TEXT_RETENTION = timedelta(days=396)  # 13 months, rounded up


SEX_ON_CERTIFICATE = "Uppfödaren har intygat könet. Ändringen görs av genbanksansvarig."  # #368
PARENT_KEEPS_SEX = "Kaninen är förälder i en kull och kan inte byta kön."


def parent_sex_conflict(individual_id, sex):
    """
    `sex` contradicts a litter that names the rabbit as its mother or father. A blank one does too:
    validate_parent_roles lets a null fit both, so a later litter could name the rabbit in the other role.
    """
    wrong = [column for column, fits in ((Breeding.mother, "female"), (Breeding.father, "male")) if sex != fits]
    return any(Breeding.select().where(column == individual_id).exists() for column in wrong)


def actor_role(user, entry) -> frozenset[Role]:
    """{ACTOR} when `user` ran the logged command `entry`: only Undo derives it, never roles_for."""
    ran = ("code", entry.access_code_id) if entry.access_code_id is not None else ("user", entry.actor_id)
    return frozenset({Role.ACTOR}) if ran == actor_key(user) else frozenset()


def _active_attestation_rows(entry):
    # The rabbit's own ATTESTATION rows: herd-tracking accepts a client's operation id per individual, so the
    # same UUID can name another rabbit's rows.
    return list(
        HerdTracking.select().where(
            HerdTracking.operation_id == entry.operation_id,
            HerdTracking.individual == entry.individual_id,
            HerdTracking.kind == "ATTESTATION",
            ht_not_voided(),
        )
    )


def _undone(entry):
    """An attestation by its herd-tracking rows, which herd-tracking's own API also voids; else by the log."""
    if entry.command == "RecordAttestation":
        return not _active_attestation_rows(entry)
    return IndividualCommand.select().where(IndividualCommand.undoes == entry.operation_id).exists()


@dataclass(frozen=True)
class Undo(Command):
    """
    Undoes a logged command: its actor within UNDO_WINDOW, or a correction by an editor with a reason
    (ADR-0017). The steps run in apply, under the individual's lock, in this order. With Role.RAPPORT granted,
    `report_ops` (str operation ids) are the yearly report's own commands, which the report's right may undo
    whoever ran them and however old they are (ADR-0017, addendum 2026-11-14); WriteContext carries only roles.
    """

    operation_id: uuid.UUID
    reason: str | None = None
    report_ops: frozenset[str] = frozenset()

    def apply(self, ctx):
        # FOR UPDATE: the free-text purge's UPDATE waits for this undo, or this undo reads the purged row.
        entry = (
            IndividualCommand.select()
            .where(
                IndividualCommand.operation_id == self.operation_id, IndividualCommand.individual == ctx.individual.id
            )
            .for_update()
            .first()
        )
        if entry is None:
            raise HerdTrackingNotFound("Ändringen finns inte.")
        if entry.command not in UNDOABLE or (entry.command == "EditDescription" and "has_photo" in entry.after):
            raise HerdTrackingInvalid(f"Den här ändringen kan inte ångras. {CONTACT_MANAGER}")
        if _undone(entry):
            raise HerdTrackingConflict("Ändringen är redan ångrad.")
        actor = actor_role(ctx.user, entry)
        report = Role.RAPPORT in ctx.granted and str(self.operation_id) in self.report_ops
        roles = ctx.roles if report else ctx.roles - {Role.RAPPORT}  # RAPPORT reaches only the report's own ops
        # ChangeSex's row is asked with the sex below, refused as the edit is (#368).
        command_ok = entry.command == "ChangeSex" or allowed(entry.command, ctx.roles, ctx.state)
        if not (allowed("Undo", roles | actor, ctx.state) and command_ok):
            raise HerdTrackingForbidden(f"Bara den som gjorde ändringen kan ångra den. {CONTACT_MANAGER}")
        editor = ctx.roles & {Role.MANAGER_CURRENT, Role.ADMIN}
        # First: the report's backout often runs as the original actor within the window.
        if report:
            note = self.reason or REPORT_UNDO_REASON
        elif not editor and report_owners([entry.operation_id]):
            raise HerdTrackingForbidden(REPORT_ROW)
        elif actor and datetime.now(timezone.utc) - entry.created_at <= UNDO_WINDOW:
            note = UNDO_REASON
        elif editor:
            note = require_reason(self.reason)
        else:
            raise HerdTrackingForbidden(f"Ändringen gjordes för mer än 7 dagar sedan. {CONTACT_MANAGER}")
        if entry.redacted_at is not None:
            raise HerdTrackingConflict("Uppgifterna är rensade och kan inte återställas.")
        if entry.command == "RecordAttestation":
            undo_op = ctx.record("Undo", None, None, undoes=entry.operation_id, reason=note)
            ops = self.report_ops if report else None  # an empty set would refuse every row as not the report's
            for row in _active_attestation_rows(entry):  # herd-tracking's void rules, or the report's
                void_herd_tracking(
                    row.id,
                    ctx.user,
                    note,
                    operation_id=undo_op,
                    typed=note not in (UNDO_REASON, REPORT_UNDO_REASON),
                    report_ops=ops,
                )
            return
        changed = sorted(key for key, value in entry.after.items() if _column_value(ctx.individual, key) != value)
        if changed:
            raise HerdTrackingConflict("Någon har ändrat samma uppgifter efteråt.", rows=changed)
        # The rabbit page's rules for the sex (#368), also for an EditDescription logged with it before ChangeSex: the
        # ChangeSex row, and a parent keeps the sex its litters name it by.
        if "sex" in entry.before:
            if not allowed("ChangeSex", ctx.roles, ctx.state):
                raise HerdTrackingConflict(SEX_ON_CERTIFICATE)
            if parent_sex_conflict(ctx.individual.id, entry.before["sex"]):
                raise HerdTrackingConflict(PARENT_KEEPS_SEX)
        for key, value in entry.before.items():
            setattr(ctx.individual, key, _db_value(key, value))
        ctx.record("Undo", entry.after, entry.before, undoes=entry.operation_id, reason=note)


def own_recent_commands(user, individual_id):
    """The user's own commands on the individual within UNDO_WINDOW, newest first, without the undos."""
    rows = (
        IndividualCommand.select()
        .where(
            IndividualCommand.individual == individual_id,
            IndividualCommand.actor == user.id,
            IndividualCommand.command != "Undo",
            IndividualCommand.created_at >= datetime.now(timezone.utc) - UNDO_WINDOW,
        )
        .order_by(IndividualCommand.created_at.desc(), IndividualCommand.id.desc())
    )
    return [
        {
            "operation_id": str(row.operation_id),
            "command": row.command,
            "created_at": row.created_at.isoformat(),
            "before": row.before,
            "after": row.after,
            "undone": _undone(row),
        }
        for row in rows
    ]


WITHOUT_PHOTO = "RegisterWithoutPhoto"  # Registrera utan foto (#334)


def record_without_photo(individual, actor_id, reason):
    """Why a registration has no photo of its certificate; purge_command_free_text removes the reason in time."""
    IndividualCommand.create(
        operation_id=uuid.uuid4(),
        request_id=uuid.uuid4(),
        command=WITHOUT_PHOTO,
        individual=individual,
        actor=actor_id,
        after={"number": individual.number},
        reason=reason,
    )


def without_photo_note(individual_id):
    """
    The change history's line for a registration without a photo, or None: the reason (None once purged after
    FREE_TEXT_RETENTION or with the actor's data), when, and the actor as audit_log names users.
    """
    row = (
        IndividualCommand.select()
        .where(IndividualCommand.individual == individual_id, IndividualCommand.command == WITHOUT_PHOTO)
        .order_by(IndividualCommand.id.desc())
        .first()
    )
    if row is None:
        return None
    actor = row.actor
    return {
        "reason": row.reason,
        "created_at": row.created_at.isoformat(),
        "changed_by": (actor.username or actor.email) if actor is not None else None,
    }


def purge_command_free_text(now, *, actor_id=None) -> int:
    """
    Removes the free text from old command log rows (FREE_TEXT_RETENTION), or with `actor_id` from every
    row of that actor (purge_user_audit_pii): the FREE_TEXT_FIELDS keys of before and after, and the reason.
    Only a row that lost a field gets redacted_at, since only there would an undo restore a value that is
    gone. Returns the number of rows changed.
    """
    which = ("actor_id = %s", actor_id) if actor_id is not None else ("created_at < %s", now - FREE_TEXT_RETENTION)
    keys = list(FREE_TEXT_FIELDS)
    # The UPDATE takes the row lock an Undo holds (FOR UPDATE), so it waits for that undo to commit.
    cursor = DATABASE.execute_sql(
        f"""
        UPDATE individual_command
        SET before = before - %s::text[],
            after = after - %s::text[],
            reason = NULL,
            redacted_at = CASE WHEN before ?| %s::text[] OR after ?| %s::text[] THEN %s ELSE redacted_at END
        WHERE {which[0]} AND (before ?| %s::text[] OR after ?| %s::text[] OR reason IS NOT NULL)
        """,
        (keys, keys, keys, keys, now, which[1], keys, keys),
    )
    return cursor.rowcount or 0
