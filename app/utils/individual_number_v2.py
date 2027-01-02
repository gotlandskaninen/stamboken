"""
V2 individual number helpers.

Uses stored Breeding.litter_number instead of computed ROW_NUMBER ranking.
Keeps the format: {herd}-{YY}{litter_number}{position}
"""

import hashlib
import json
import re
import uuid
from datetime import date, datetime, timedelta
from typing import NamedTuple

from peewee import IntegrityError, fn

from utils import number_assets
from utils.certificate_lifecycle import CertState, Event, check
from utils.database import (
    DATABASE,
    Breeding,
    Bunny,
    Color,
    DigitalCertificateV2,
    Herd,
    Individual,
    IndividualCommand,
    audit_reason,
    current_holder_row,
    dealt_last,
    former_positions,
    lock_individuals,
    not_voided,
)
from utils.herd_tracking import record_herd_tracking

RENUMBER_OTHER_GENEBANK = (
    "Omnumreringen ger nya nummer åt kaniner i en genbank där du inte är genbanksansvarig. Kontakta administratören."
)


def may_change(user, herd, changes):
    """
    Whether `user` may give every rabbit in `changes` (renumber_litters') its new number: one of the herd's genebank,
    or one of a genebank the user manages (a kit of the other genebank in an old mixed litter).
    """
    if user.is_admin:
        return True
    ids = [rabbit["individual_id"] for change in changes for rabbit in change["individuals"]]
    others = (
        Herd.select(Herd.genebank)
        .join(Individual, on=Individual.origin_herd == Herd.id)
        .where(Individual.id.in_(ids), Herd.genebank != herd.genebank_id)
        .distinct()
    )
    return all(other.genebank_id in (user.is_manager or []) for other in others)


class IndividualRenumberNotAllowed(Exception):
    """Raised inside the renumber lock when a renumber would change a LIVE (registered)
    Individual but the caller is not authorised for individual-affecting renumbers.

    Raising aborts the surrounding ``DATABASE.atomic()`` so no mutation is applied.
    """


class IndividualNumberConflict(Exception):
    """Raised inside the renumber lock when a target number is already held by an
    Individual outside the change set (e.g. a verbatim-imported number).

    Raising aborts the surrounding ``DATABASE.atomic()`` so no mutation is applied.
    ``conflicts`` lists the colliding numbers.
    """

    def __init__(self, conflicts: list[str]):
        super().__init__(", ".join(conflicts))
        self.conflicts = conflicts


class RenumberChanged(Exception):
    """Raised inside the renumber lock when the change list is not the one the caller showed: nothing is written."""


class LitterMoveRefused(Exception):
    """A moved litter whose rabbits' numbers cannot follow it, raised before any write; the text is the refusal."""


class RosterActionError(Exception):
    """Service-layer failure carrying an RFC 9457 status/title/detail.

    Routes catch this and translate it into a ``problem(...)`` response so the
    promote/unpromote service stays Flask-free (and unit/concurrency testable).
    """

    def __init__(self, status, title, detail, **extra):
        super().__init__(detail)
        self.status = status
        self.title = title
        self.detail = detail
        self.extra = extra


def suggest_litter_number(herd_identifier: str, birth_date: date, exclude_breeding_id: int | None = None) -> dict:
    """Suggest a litter number for a new litter and detect conflicts.

    Args:
        herd_identifier: Herd string (e.g. "G1274")
        birth_date: Birth date of the candidate litter
        exclude_breeding_id: Optional Breeding id to leave out of the existing set
            (used at birth registration, where the candidate already exists as a
            row and must not be double-counted against itself).

    Returns:
        {"suggested": int, "conflicts": list[dict]}
    """
    herd = Herd.get(Herd.herd == herd_identifier)
    year = birth_date.year

    # Get all litters for this herd/year with litter_number set
    query = (
        Breeding.select(
            Breeding.id,
            Breeding.birth_date,
            Breeding.breed_date,
            Breeding.litter_number,
            Breeding.mother,
        )
        .where(Breeding.breeding_herd_id == herd)
        .where(
            DATABASE.extract_date(
                "year",
                fn.COALESCE(Breeding.birth_date, Breeding.breed_date + 30),
            )
            == year
        )
        .where(Breeding.birth_date.is_null(False) | Breeding.breed_date.is_null(False))
    )
    if exclude_breeding_id is not None:
        query = query.where(Breeding.id != exclude_breeding_id)
    litters = list(
        query.order_by(
            fn.COALESCE(Breeding.birth_date, Breeding.breed_date + 30),
            Breeding.id,
        )
    )

    # Build the correct chronological order including the candidate
    all_entries = []
    for lit in litters:
        lit_date = lit.birth_date or (lit.breed_date + timedelta(days=30) if lit.breed_date else None)
        all_entries.append(
            {
                "breeding_id": lit.id,
                "birth_date": str(lit_date),
                "current_litter_number": lit.litter_number,
                "mother": lit.mother.number if lit.mother else None,
                "is_candidate": False,
            }
        )
    all_entries.append(
        {
            "breeding_id": None,
            "birth_date": str(birth_date),
            "current_litter_number": None,
            "is_candidate": True,
        }
    )

    # Born the same day: ordered by row id, as check_litter_order; a new row comes after every one
    own = exclude_breeding_id if exclude_breeding_id is not None else float("inf")
    all_entries.sort(key=lambda e: (e["birth_date"], own if e["is_candidate"] else e["breeding_id"]))

    # Assign correct numbers
    suggested = None
    conflicts = []
    for i, entry in enumerate(all_entries):
        correct_number = i + 1
        if entry["is_candidate"]:
            suggested = correct_number
        elif entry["current_litter_number"] != correct_number:
            conflicts.append(
                {
                    "breeding_id": entry["breeding_id"],
                    "current_litter_number": entry["current_litter_number"],
                    "suggested_litter_number": correct_number,
                    "birth_date": entry["birth_date"],
                    "mother": entry.get("mother"),
                }
            )

    return {"suggested": suggested, "conflicts": conflicts}


SIX_WEEKS = timedelta(days=42)
HARD_CEILING = 9
NO_LITTER_NUMBER = "Kullen saknar kullnummer. Kontakta genbanksansvarig."


class ReleasedRabbit(NamedTuple):
    """
    The rabbit a correction preview treats as released, with the fate its kullista row would regain. `place`: (litter
    id, position) of a rabbit without a row, given out last as the former place it becomes (released_place).
    """

    id: int | None = None
    prior_fate: str = "undecided"
    place: tuple[int, int] | None = None

    @property
    def others(self):
        return Individual.id != self.id

    def row_fate(self, row):
        return self.prior_fate if self.id is not None and row.individual_id == self.id else row.fate


NO_RELEASE = ReleasedRabbit()


def _litter_position(number, herd_identifier, breeding):
    """Moved rabbits keep their number, and litter 1 shares a prefix with litter 10."""
    own = (herd_identifier.upper(), str(breeding.birth_date.year)[2:4], breeding.litter_number)
    parsed = parse_number(number)
    return parsed[3] if parsed and parsed[:3] == own and parsed[3] >= 1 else None


def released_place(rabbit) -> tuple[int, int] | None:
    """
    The place in its litter of a rabbit a correction releases, when it has no kullista row (#484): after the commit
    it is a former place, so the correction gives it out last too and the open rows keep their numbers. With a row,
    None: the row holds the place.
    """
    litter = rabbit.breeding
    if litter is None or litter.litter_number is None or litter.birth_date is None:
        return None
    if Bunny.select().where(Bunny.individual == rabbit.id).exists():
        return None
    position = _litter_position(rabbit.number, litter.breeding_herd_id.herd, litter)
    return (litter.id, position) if position else None


def _litter_counts(herd_identifier: str, breeding: Breeding, released=NO_RELEASE) -> tuple[dict, bool]:
    existing = list(
        Individual.select(
            Individual.number,
            Individual.certificate,
            Individual.digital_certificate,
            Individual.voided,
        )
        .where(Individual.breeding == breeding, released.others)
        .order_by(Individual.number)
    )

    used_positions: set[int] = set()
    retired_positions: set[int] = set()
    certified_count = live_count = 0
    for ind in existing:
        pos = _litter_position(ind.number, herd_identifier, breeding)
        # Voided (unpromoted) siblings retire their slot: never live, never reissued.
        if ind.voided:
            if pos is not None:
                retired_positions.add(pos)
            continue
        live_count += 1  # a rabbit moved in counts against the litter's size, its number of another litter or not
        if pos is not None:
            used_positions.add(pos)
        if ind.certificate or ind.digital_certificate:
            certified_count += 1

    # Registration cap: hard ceiling + litter_size (no 6w here — it only gates certs)
    max_count = HARD_CEILING
    limited_by = "ceiling"
    if breeding.litter_size is not None and breeding.litter_size < max_count:
        max_count = breeding.litter_size
        limited_by = "litter_size"

    return {
        "used_positions": sorted(used_positions),
        "retired_positions": sorted(retired_positions),
        "current_count": live_count,
        "blocked_count": live_count + len(retired_positions),
        "max_count": max_count,
        "limited_by": limited_by,
        "certified_count": certified_count,
    }, bool(existing)


def registration_closed(herd_identifier: str, breeding: Breeding, released=NO_RELEASE) -> str | None:
    """Return the reason this litter cannot take another registration. `released`: a rabbit moved in, whose new
    number is not yet its place there (MoveToLitter)."""
    if breeding.birth_date is None:
        return None
    if breeding.litter_number is None:
        counts, has_rabbits = _litter_counts(herd_identifier, breeding, released)
        reason = "no_litter_number" if has_rabbits else None
    else:
        counts = _get_litter_state(herd_identifier, breeding, released)
        reason = None if counts["available_positions"] else "ceiling"
    if counts["blocked_count"] >= counts["max_count"]:
        return counts["limited_by"]
    return reason


def _get_litter_state(herd_identifier: str, breeding: Breeding, released=NO_RELEASE) -> dict:
    """Compute the available/used positions and capacity for a litter.

    Registration cap (max_count) only considers HARD_CEILING and litter_size —
    NOT litter_size6w. Certificate issuance has its own separate quota.

    Returns a dict with:
        prefix: number prefix (e.g. "G1274-261")
        used_positions: sorted list of currently used (live) positions
        retired_positions: sorted list of slots held by voided siblings (never reissued)
        available_positions: sorted free positions in 1..9 minus (used ∪ retired) and minus positions whose
            number, in parse_number's form, a rabbit outside the litter holds (one moved away keeps its number)
        current_count: number of live (non-voided) registered individuals, one moved in included
        blocked_count: current_count + retired positions — what counts against the cap
        max_count: smallest of HARD_CEILING, litter_size
        limited_by: None or one of "ceiling" / "litter_size"
        certified_count: number of live individuals in this litter with a certificate
        certified_max_count: litter_size6w (only enforced past 6w), else None
        past_6w: whether today >= birth_date + 42 days (registration's minimum age)
    """
    if breeding.litter_number is None:
        raise ValueError(NO_LITTER_NUMBER)
    birth_date = breeding.birth_date
    if birth_date is None:
        raise ValueError("Breeding record has no birth_date")

    year_suffix = str(birth_date.year)[2:4]
    prefix = f"{herd_identifier}-{year_suffix}{breeding.litter_number}"

    counts, _ = _litter_counts(herd_identifier, breeding, released)

    # The day registration opens (age >= 42 days, MIN_PROMOTE_AGE_DAYS) the quota applies too.
    past_6w = date.today() >= birth_date + SIX_WEEKS
    certified_max_count = breeding.litter_size6w if past_6w else None

    # A position whose number any rabbit holds, one moved to another litter too, is taken.
    held = Individual.select(Individual.number).where(
        Individual.number.startswith(f"{herd_identifier}-{year_suffix}"), released.others
    )
    taken = set(counts["used_positions"]) | set(counts["retired_positions"])
    taken.update(_litter_position(number, herd_identifier, breeding) for (number,) in held.tuples())
    available_positions = sorted(p for p in range(1, HARD_CEILING + 1) if p not in taken)

    return {
        **counts,
        "prefix": prefix,
        "available_positions": available_positions,
        "certified_max_count": certified_max_count,
        "past_6w": past_6w,
    }


def suggest_individual_number(herd_identifier: str, breeding: Breeding, released=NO_RELEASE) -> dict:
    """Suggest the next individual number for a litter without creating anything.

    Returns a dict combining registration state and certificate state.
    Certificate issuance is gated separately from registration (see design 2026-03-30).

    Raises:
        ValueError: if litter_number or birth_date is missing
    """
    state = _get_litter_state(herd_identifier, breeding, released)

    # The cap counts (used ∪ retired): retired slots are gone for good.
    can_register = state["blocked_count"] < state["max_count"] and len(state["available_positions"]) > 0
    suggested_position = default_position(breeding, state, released) if can_register else None
    suggested = f"{state['prefix']}{suggested_position}" if suggested_position is not None else None

    # Certificate eligibility: requires litter_size6w set, and quota not exceeded
    # (only enforced past 6w — before that we don't know yet how many will survive)
    litter_size6w_set = breeding.litter_size6w is not None
    if state["past_6w"] and not litter_size6w_set:
        can_issue_certificate = False
        certificate_blocked_reason = "litter_size6w_required"
    elif state["past_6w"] and state["certified_count"] >= breeding.litter_size6w:
        can_issue_certificate = False
        certificate_blocked_reason = "certificate_quota_exceeded"
    else:
        can_issue_certificate = True
        certificate_blocked_reason = None

    return {
        "suggested": suggested,
        "suggested_position": suggested_position,
        "used_positions": state["used_positions"],
        "available_positions": state["available_positions"],
        "current_count": state["current_count"],
        "max_count": state["max_count"],
        "limited_by": state["limited_by"],
        "can_register": can_register,
        "certified_count": state["certified_count"],
        "certified_max_count": state["certified_max_count"],
        "past_6w": state["past_6w"],
        "can_issue_certificate": can_issue_certificate,
        "certificate_blocked_reason": certificate_blocked_reason,
    }


def certificate_quota_full(breeding: Breeding, alive: int | None) -> bool:
    """
    certificate_quota_exceeded, for `alive` at six weeks: past 6w and that many rabbits certified. Asked without a
    number too, of a litter that its next certificate will number (#825).
    """
    if alive is None or breeding.birth_date is None or date.today() < breeding.birth_date + SIX_WEEKS:
        return False
    counts, _ = _litter_counts(breeding.breeding_herd_id.herd, breeding)
    return counts["certified_count"] >= alive


def validate_certificate_allowed(herd_identifier: str, breeding: Breeding) -> None:
    """Raise ValueError if a certificate cannot be issued for this litter right now.

    Error keys (for i18n translation on frontend):
        - "litter_size6w_required": past 6w but litter_size6w not set
        - "certificate_quota_exceeded": past 6w and certified >= litter_size6w
    """
    state = _get_litter_state(herd_identifier, breeding)
    if not state["past_6w"]:
        return  # Before 6w, no certificate cap
    if breeding.litter_size6w is None:
        raise ValueError("litter_size6w_required")
    if certificate_quota_full(breeding, breeding.litter_size6w):
        raise ValueError("certificate_quota_exceeded")


# Roster fates of a kit that is no longer alive ("culled" is the roster's Slaktad).
DEAD_FATES = ("died", "culled")

# Refusal where litter_size6w (alive at 6 weeks) is written above litter_size (born).
LITTER_SIZE6W_ABOVE_BORN = "Antal levande vid 6 veckor kan inte vara fler än antal födda."
LITTER_SIZE6W_NEGATIVE = "Antal levande vid 6 veckor kan inte vara negativt."


class RosterAliveExceeds6w(ValueError):
    """More kits alive in the roster than litter_size6w says were alive at 6 weeks."""

    def __init__(self, alive: int, litter_size6w: int):
        super().__init__("roster_alive_exceeds_6w")
        self.must_mark_dead = alive - litter_size6w
        self.detail = (
            f"Kullen har {alive} levande i kullistan men {litter_size6w} levande vid 6 veckor. "
            f"Markera {self.must_mark_dead} {'kanin som död' if self.must_mark_dead == 1 else 'kaniner som döda'} "
            "innan intyg kan utfärdas."
        )


def kits_too_many(breeding: Breeding, reviving: int = 0) -> int:
    """
    How many more kits the kullista of a roster litter has alive than litter_size6w says; 0 or less when it agrees.
    `reviving`: a dead row the registration takes (#454) is alive from now on.
    """
    if breeding.litter_number is None or breeding.birth_date is None or breeding.litter_size6w is None:
        return 0
    alive = Bunny.select().where((Bunny.breeding == breeding) & Bunny.fate.not_in(DEAD_FATES)).count()
    return alive + reviving - breeding.litter_size6w


def validate_first_certificate(breeding: Breeding, reviving: int = 0) -> None:
    """The rules for a rabbit's FIRST certificate, on every route that issues one.

    Call under the Breeding lock, with the litter read after any litter-size update, before the
    certificate is written. Reissues are already counted: skip them.
    In a roster litter (litter_number and birth_date set) litter_size6w must be declared
    (litter_size6w_required), the roster may not have more kits alive than it
    (RosterAliveExceeds6w), and past 6 weeks the certificates may not exceed it
    (certificate_quota_exceeded). Pre-roster litters are exempt. Raises ValueError.
    """
    if breeding.litter_number is None or breeding.birth_date is None:
        return
    if breeding.litter_size6w is None:
        raise ValueError("litter_size6w_required")
    # Never marked here: a route whose form has told it does so first (roster_deaths.settle, #931)
    if (too_many := kits_too_many(breeding, reviving)) > 0:
        raise RosterAliveExceeds6w(breeding.litter_size6w + too_many, breeding.litter_size6w)
    validate_certificate_allowed(breeding.breeding_herd_id.herd, breeding)


def generate_individual_number(
    herd_identifier: str,
    breeding: Breeding,
    position: int | None = None,
    state: dict | None = None,
    released=NO_RELEASE,
) -> str:
    """Generate (or validate) an individual number within a litter.

    Format: {herd}-{YY}{litter_number}{position}

    Args:
        herd_identifier: Herd string (e.g. "G1274")
        breeding: Breeding record with litter_number set
        position: Optional explicit position 1-9. If None, picks lowest available.
        state: The litter's _get_litter_state, when the caller has just read it.

    Returns:
        Generated number string

    Raises:
        ValueError: with an error key as message:
            - "litter_size" — litter_size cap reached
            - "max_reached" — 9-rabbit ceiling reached
            - "position_out_of_range" — position not in 1-9
            - "position_taken" — explicit position already in use

    Note: litter_size6w is NOT enforced here. It gates certificate issuance
    only, which is validated separately in the POST endpoint.
    """
    state = state or _get_litter_state(herd_identifier, breeding, released)

    # Capacity check — (used ∪ retired) against HARD_CEILING and litter_size.
    # Retired slots are permanently consumed, so they count toward the cap.
    if state["blocked_count"] >= state["max_count"]:
        raise ValueError(state["limited_by"] if state["limited_by"] != "ceiling" else "max_reached")
    if not state["available_positions"]:  # the rest held by rabbits moved to other litters
        raise ValueError("max_reached")

    if position is not None:
        if not (1 <= position <= HARD_CEILING):
            raise ValueError("position_out_of_range")
        if position not in state["available_positions"]:
            raise ValueError("position_taken")
        return f"{state['prefix']}{position}"

    return f"{state['prefix']}{default_position(breeding, state, released)}"


def _create_individual_record(
    herd,
    breeding,
    *,
    position=None,
    sex=None,
    color=None,
    name=None,
    color_note=None,
    eye_color=None,
    claw_color=None,
    belly_color=None,
    hair_notes=None,
    rex=False,
    paper_certificate=None,
    signature,
    registration_key=None,
    individual=None,
) -> Individual:
    """Create a single individual within a litter, or re-register the released row of a correction.

    Must be called inside the caller's atomic+locked block (e.g. Breeding FOR UPDATE).
    The mint runs here so it is included in the caller's lock, preventing races.

    Args:
        herd: Herd model instance
        breeding: Breeding model instance (locked FOR UPDATE by caller)
        position: Optional explicit slot 1–9; if None, picks the lowest available
        sex: "male", "female", or None
        color: Color name string or None; resolved against herd.genebank
        name, color_note, eye_color, claw_color, belly_color, hair_notes: Optional trait fields
        rex: The coat, True for rex, False for normal
        paper_certificate: When given, stored as individual.certificate
        signature: HbUser instance written to HerdTracking.signature
        registration_key: UUID of the registration, kept to answer its retry (#426)
        individual: the existing row after release_rabbit, locked by the correction

    Returns:
        Created Individual.

    Raises:
        ValueError: if the number cannot be minted (see generate_individual_number).
    """
    number = generate_individual_number(herd.herd, breeding, position=position)

    values = dict(
        number=number,
        origin_herd=herd,
        breeding=breeding,
        sex=sex,
        name=name,
        color_note=color_note,
        eye_color=eye_color,
        claw_color=claw_color,
        belly_color=belly_color,
        hair_notes=hair_notes,
        rex=rex,
    )
    correcting = individual is not None
    if correcting:
        number_assets.record(individual.id, individual.number, number, individual.digital_certificate is not None)
        individual.voided = False
        individual.voided_at = None
        for field, value in values.items():
            setattr(individual, field, value)
        individual.save()
    else:
        individual = Individual.create(**values, registration_key=registration_key)
    if color:
        color_obj = Color.get_or_none(Color.name == color, Color.genebank == herd.genebank)
        if color_obj is not None:
            individual.color = color_obj
            individual.save()
    if paper_certificate:
        individual.certificate = paper_certificate
        if not correcting:
            individual.certificate_date = date.today()
        individual.save()
        check(CertState.NONE, Event.REGISTER_WITH_PAPER, individual.cert_state())

    record_herd_tracking(individual, herd, breeding.birth_date or datetime.now().date(), "BIRTH", signature)

    return individual


def dealing_order(breeding: Breeding, state: dict, released=NO_RELEASE) -> list:
    """The available positions in the order they are given out: free ones lowest first, then the places rabbits had
    and left, the last left last (#484)."""
    left = former_positions(breeding.id)
    if released.place and released.place[0] == breeding.id:  # the correction's rabbit leaves its place now
        left = [p for p in left if p != released.place[1]] + [released.place[1]]
    return sorted(state["available_positions"], key=dealt_last(left))


def row_positions(breeding: Breeding, state: dict | None = None, released=NO_RELEASE) -> dict:
    """The position each kullista row without a rabbit holds (#454): the litter's free positions dealt out in the
    list's order to every such row, whatever its fate, a place a rabbit left only after the free ones (#484). A kit
    that dies or is not registered leaves its number unused, and the rows below keep theirs; a row past the free
    positions holds None. {bunny id: position}. A litter added without a certificate has no rabbit yet
    (numbered_by_certificate): every position is free."""
    if breeding.birth_date is None:
        return {}
    if breeding.litter_number is None:
        free = iter(range(1, HARD_CEILING + 1))
    else:
        state = state or _get_litter_state(breeding.breeding_herd_id.herd, breeding, released)
        free = iter(dealing_order(breeding, state, released))
    rows = (
        Bunny.select(Bunny.id)
        .where(Bunny.breeding == breeding, Bunny.individual.is_null() | (Bunny.individual == released.id))
        .order_by(Bunny.slot_order, Bunny.id)
    )
    return {row.id: next(free, None) for row in rows}


def default_position(breeding: Breeding, state: dict | None = None, released=NO_RELEASE) -> int | None:
    """The position a registration that names no position takes: the first open row's in the list (#454), else the
    first free one no row holds, else the first free one (a row with a fate then takes the rabbit), free ones before
    the places rabbits left (dealing_order, #484)."""
    if breeding.litter_number is None:  # added without a certificate: no rabbit, every position free
        state = {"available_positions": list(range(1, HARD_CEILING + 1))}
    state = state or _get_litter_state(breeding.breeding_herd_id.herd, breeding, released)
    if released.place and released.place[0] == breeding.id and released.place[1] in state["available_positions"]:
        return released.place[1]  # a corrected rabbit without a row keeps its place (#484)
    held = row_positions(breeding, state, released)  # in the list's order
    rows = Bunny.select(Bunny.id, Bunny.fate, Bunny.individual).where(Bunny.id.in_(list(held)))
    fates = {row.id: released.row_fate(row) for row in rows}
    # a row deleted since row_positions read it (suggest-number holds no lock) is not read here: skipped
    first_open = [p for row, p in held.items() if p is not None and fates.get(row) == "undecided"]
    order = dealing_order(breeding, state, released)
    unheld = [p for p in order if p not in held.values()]
    candidates = first_open or unheld or order
    return candidates[0] if candidates else None


def row_numbers(breeding: Breeding) -> dict:
    """The number the kullista shows on each row without a rabbit (row_positions): {bunny id: number or None}. An open
    kit shows none once the litter may take no more registrations (litter size, retired slots), as generate refuses
    them; while it may, every open kit can be the one registered."""
    if breeding.litter_number is None or breeding.birth_date is None:
        return {}
    state = _get_litter_state(breeding.breeding_herd_id.herd, breeding)
    positions = row_positions(breeding, state)
    full = state["blocked_count"] >= state["max_count"]
    numbers = {}
    for row in Bunny.select(Bunny.id, Bunny.fate).where(Bunny.id.in_(list(positions))):
        position = None if full and row.fate == "undecided" else positions[row.id]
        numbers[row.id] = None if position is None else f"{state['prefix']}{position}"
    return numbers


def litter_full(breeding: Breeding) -> bool:
    """The litter takes no more registrations (litter size or nine, retired slots counted), as row_numbers shows it."""
    if breeding.litter_number is None or breeding.birth_date is None:
        return False
    state = _get_litter_state(breeding.breeding_herd_id.herd, breeding)
    return state["blocked_count"] >= state["max_count"]


def provisional_number(breeding: Breeding, bunny: Bunny) -> str | None:
    """The number the kullista shows for one row without a rabbit, or None."""
    return row_numbers(breeding).get(bunny.id)


def _renumbered(include=None):
    """
    The litters a renumber orders: those with a number, and one born without a number that has no rabbit yet
    (numbered_by_certificate), which can take no number of its own when a numbered litter is born later (#397). An
    unnumbered litter with rabbits is left out unless it is `include`, asked for by id: its rabbits' numbers then
    follow by their places (_order_change, #484 step 5).
    """
    has_rabbits = Breeding.id.in_(Individual.select(Individual.breeding).where(Individual.breeding.is_null(False)))
    ordered = Breeding.litter_number.is_null(False) | (Breeding.birth_date.is_null(False) & ~has_rabbits)
    return ordered if include is None else ordered | ((Breeding.id == include) & Breeding.birth_date.is_null(False))


def _order_change(herd_identifier, year_suffix, litter, new_number):
    """A renumber's change of one litter; one without a number moves every rabbit by its place, or refuses
    (LitterMoveRefused) a number that has none."""
    to = (herd_identifier, year_suffix) if litter.litter_number is None else None
    return _litter_change(herd_identifier, year_suffix, litter, new_number, to=to)


def check_litter_order(herd_identifier: "str | Herd", year: int, allow_gaps: bool = False, include=None) -> dict:
    """Check if litter numbers match chronological birth_date order.

    `allow_gaps`: only an order that is not rising is a conflict, since a paper certificate may give a litter a
    number above the next free one (L4); the suggested number stays the consecutive one. Without it (the renumber
    view) a litter the renumber would number counts too, with current_litter_number None; `include`: also that
    unnumbered litter with rabbits (_renumbered).

    Returns:
        {"consistent": bool, "conflicts": list[dict], "digest": str}; the digest binds a renumber's confirm to this
        list: every conflicting litter's id and old and new number, and the id and number of each rabbit in it.
    """
    # A herd code is unique only within its genebank: a caller that has the herd passes it
    herd = herd_identifier if isinstance(herd_identifier, Herd) else Herd.get(Herd.herd == herd_identifier)

    litters = list(
        Breeding.select(
            Breeding.id,
            Breeding.birth_date,
            Breeding.breed_date,
            Breeding.litter_number,
            Breeding.mother,
        )
        .where(Breeding.breeding_herd_id == herd)
        .where(
            DATABASE.extract_date(
                "year",
                fn.COALESCE(Breeding.birth_date, Breeding.breed_date + 30),
            )
            == year
        )
        .where(Breeding.litter_number.is_null(False) if allow_gaps else _renumbered(include))
        .order_by(
            fn.COALESCE(Breeding.birth_date, Breeding.breed_date + 30),
            Breeding.id,
        )
    )

    conflicts, bound = [], []
    for i, lit in enumerate(litters):
        correct_number = i + 1
        if allow_gaps:
            wrong = i > 0 and lit.litter_number <= litters[i - 1].litter_number
        else:
            wrong = lit.litter_number != correct_number
        if wrong:
            # Count affected individuals
            affected = list(
                Individual.select(Individual.id, Individual.number)
                .where(Individual.breeding == lit.id)
                .order_by(Individual.id)
            )
            bound.append([lit.id, lit.litter_number, correct_number, [[ind.id, ind.number] for ind in affected]])
            conflicts.append(
                {
                    "breeding_id": lit.id,
                    "current_litter_number": lit.litter_number,
                    "suggested_litter_number": correct_number,
                    "birth_date": str(lit.birth_date or lit.breed_date),
                    "mother": lit.mother.number if lit.mother else None,
                    "affected_individuals": [ind.number for ind in affected],
                }
            )

    digest = hashlib.sha256(json.dumps(bound).encode()).hexdigest()
    return {"consistent": len(conflicts) == 0, "conflicts": conflicts, "digest": digest}


def explain_renumber(herd: Herd, year: int, order: dict) -> dict:
    """
    What the renumber in `order` (check_litter_order's answer for `herd`'s `year`) means for the breeder (#490), added
    to each conflict: the father, the parents' names, each registered rabbit's new number, certificate and whether it
    is held elsewhere, and the kullista's unregistered kits whose shown numbers follow the litter number (maybe
    tattooed). For the dialog only: registration and the renumber's own check read the order without it.
    """
    for conflict in order["conflicts"]:
        litter = Breeding.get_by_id(conflict["breeding_id"])
        moved = _order_change(herd.herd, str(year)[2:4], litter, conflict["suggested_litter_number"])["individuals"]
        conflict["father"] = litter.father.number if litter.father else None
        # names first in the dialog, the numbers under them (#490)
        conflict["mother_name"] = litter.mother.name if litter.mother else None
        conflict["father_name"] = litter.father.name if litter.father else None
        conflict["rabbits"] = [
            {
                "number": c["old_number"],
                "new_number": c["new_number"],
                **_certificates(c["individual_id"]),
                "sold": _held_elsewhere(c["individual_id"], herd),
            }
            for c in moved
            if not c["voided"]
        ]
        # the kits the kullista shows a number for: only theirs follow the litter number
        conflict["open_kits"] = sum(
            provisional_number(litter, kit) is not None for kit in Bunny.select().where(Bunny.breeding == litter.id)
        )
    return order


_EXPLAINED_CHANGED = "Kullen eller parningen ändrades medan förklaringen räknades. Försök igen."


class _RolledBack(Exception):
    """Ends renumber_explanation's savepoint: nothing it wrote is kept."""


def _plural(count, one, many):
    return f"{count} {one if count == 1 else many}"


def renumber_explanation(
    user, herd, birth_date, *, litter=None, mating=None, mother_id=None, father_id=None, size=None
):
    """
    Why a litter born on `birth_date` in `herd` cannot take a free number, and what Numrera om would change (#484 §4,
    "När kullen behöver ett nummer som är taget"): the list is check_litter_order's and explain_renumber's with the
    litter saved as + Ny kull saves it, max + 1 (or the birth on the open `mating`), in a savepoint that is rolled
    back. `litter`: one that exists without a number, counted as it is. `may_renumber` is the renumber's own gate on
    the whole year's list (_may_renumber): an editor, or the herd's holder when no registered rabbit gets a new number.
    """
    year = birth_date.year
    try:
        with DATABASE.atomic():
            # The year's numbers read and the litter written under the birth registration's lock; a GET never
            # waits long behind a save (lock_timeout: the caller's 409)
            DATABASE.execute_sql("SET LOCAL lock_timeout = '2s'")
            known = litter if litter is not None else mating
            lock_herd_years({(herd.id, year)}, also=known.id if known is not None else None)
            if known is not None:  # read before the lock: gone, moved or born meanwhile is the caller's 409
                now = Breeding.get_or_none(Breeding.id == known.id)
                if (
                    now is None
                    or now.breeding_herd_id_id != known.breeding_herd_id_id
                    or (now.birth_date is None) != (litter is None)
                ):
                    raise RosterActionError(409, "changed", _EXPLAINED_CHANGED)
                litter, mating = (now, None) if litter is not None else (None, now)
            own = litter
            if own is None:
                number = (herd_year(herd, year).select(fn.MAX(Breeding.litter_number)).scalar() or 0) + 1
                fields = {"birth_date": birth_date, "litter_number": number, "litter_size": size or 1}
                if mating is not None:
                    # in `herd`, as the birth is saved: the mating may still be the seller's (#355)
                    Breeding.update(breeding_herd_id=herd, **fields).where(Breeding.id == mating.id).execute()
                    own = Breeding.get_by_id(mating.id)
                else:
                    own = Breeding.create(
                        breeding_herd_id=herd,
                        mother=mother_id,
                        father=father_id,
                        breed_date=birth_date - timedelta(days=31),
                        **fields,
                    )
            order = explain_renumber(herd, year, check_litter_order(herd, year, include=own.id))
            yy = str(year)[2:4]
            changes = [
                _order_change(herd.herd, yy, Breeding.get_by_id(c["breeding_id"]), c["suggested_litter_number"])
                for c in order["conflicts"]
            ]
            try:
                _check_number_conflicts(changes)
                taken = []
            except IndividualNumberConflict as exc:
                taken = exc.conflicts
            raise _RolledBack(_explanation(user, herd, own, order, taken, may_change(user, herd, changes)))
    except _RolledBack as done:
        answer = done.args[0]
    if litter is not None:  # it exists: the button leads straight to Numrera om, with it when it has no number
        answer["link"]["renumber"] = True
        if litter.litter_number is None and not numbered_by_certificate(litter):  # Numrera om skips it otherwise
            answer["link"]["include"] = litter.id
    else:  # + Ny kull filled in: the parents by id, and the mating, since + Ny kull looks 20–45 days back itself
        answer["link"].update(mother=mother_id, father=father_id, birth_date=birth_date.isoformat(), litter_size=size)
        answer["link"]["mating"] = mating.id if mating is not None else None
    return answer


def _explanation(user, herd, own, order, taken, allowed):
    """The explanation's parts, read inside renumber_explanation's savepoint."""
    year = own.birth_date.year
    mine = next((c for c in order["conflicts"] if c["breeding_id"] == own.id), None)
    number = mine["suggested_litter_number"] if mine else own.litter_number
    # its own registered rabbits move too: an existing litter with a number is listed with them
    listed = [c for c in order["conflicts"] if c["breeding_id"] != own.id or c["rabbits"]]
    numbered = herd_year(herd, year).where(Breeding.litter_number.is_null(False), Breeding.id != own.id)
    before = [lit for lit in numbered if _born(lit) < _born(own)]
    after = [lit for lit in numbered if _born(lit) > _born(own)]

    def named(lit):  # a neighbour born the same day comes before or after by its row (_born)
        born = _born(lit)[0]
        return f"kull {lit.litter_number} (född {'samma dag' if born == own.birth_date else born.isoformat()})"

    near = [
        named(lit)
        for lit in (max(before, key=_born, default=None), min(after, key=_born, default=None))
        if lit is not None
    ]
    where = f", mellan {near[0]} och {near[1]}" if len(near) == 2 else ""
    if len(near) == 1:
        where = f", {'efter' if before else 'före'} {near[0]}"
    rabbits = sum(len(c["rabbits"]) for c in listed)
    changed = sum(1 for c in listed if c["rabbits"])
    manager = bool(user.is_admin or herd.genebank_id in (user.is_manager or []))
    registered = any(c["rabbits"] for c in order["conflicts"])
    return {
        "title": f"Kullen ska ha nummer {number}, och kullarna efter den får nya nummer"
        if number is not None
        else "Årets kullar behöver numreras om",  # a litter the renumber gives no number (_renumbered)
        "why": f"Kullen föddes {own.birth_date.isoformat()}{where}. Kullarna numreras i den "
        "ordning de föddes, så årets kullar måste numreras om.",
        "litters": listed,
        "summary": (
            f"Numren ändras på {_plural(rabbits, 'registrerad kanin', 'registrerade kaniner')} i "
            f"{_plural(changed, 'kull', 'kullar')}."
            if rabbits
            else "Ingen registrerad kanin får nytt nummer."
        ),
        "taken": taken,
        # the litter's parents by number, for Få hjälp's item when the registration names the litter by id
        "mother": own.mother.number if own.mother_id else None,
        "father": own.father.number if own.father_id else None,
        "manager": manager,
        # allowed: Numrera om's check of every rabbit's genebank (may_change); else the admin does it
        "may_renumber": allowed and (manager or (bool(user.owns_herd_of(herd)) and not registered)),
        **({} if allowed else {"renumber_info": RENUMBER_OTHER_GENEBANK}),
        "link": {"herd": herd.herd, "year": year},
    }


def _certificates(individual_id):
    """The rabbit's certificates as state_for counts them: an empty paper number is none, and a current PDF whose
    number was lost (37→38) is a digital one."""
    rabbit = Individual.get_by_id(individual_id)
    current = DigitalCertificateV2.select().where(
        DigitalCertificateV2.individual == individual_id, DigitalCertificateV2.is_current
    )
    return {"digital": rabbit.digital_certificate is not None or current.exists(), "paper": bool(rabbit.certificate)}


def _held_elsewhere(individual_id, herd):
    """Whether the rabbit is now held in another herd than its litter's (sold, or with a keeper): they need the
    new number."""
    row = current_holder_row(individual_id)
    return row is not None and row.herd_id is not None and row.herd_id != herd.id


def registration_blocked(herd_identifier: str, year: int, litter: Breeding) -> bool:
    """
    Whether registering a rabbit in `litter` waits for a renumber: the year's numbered litters out of order
    (promotion's gate), or the litter without a number and born before a numbered one, an open mating counted from
    its mating date + 30 days, so that it can take no number of its own (new_litter_number, #397).
    """
    if not check_litter_order(herd_identifier, year, allow_gaps=True)["consistent"]:
        return True
    return (
        numbered_by_certificate(litter)
        and litter.birth_date is not None
        and new_litter_number(litter.breeding_herd_id, litter.birth_date, lock=False, exclude=litter.id) is None
    )


def _litter_change(
    herd_identifier: str, year_suffix: str, breeding: Breeding, new_number: int, to: tuple | None = None
) -> dict:
    """Build the change dict for moving one breeding to ``new_number``.

    Moves ALL individuals with the breeding — voided ones too (Fix 2). A voided
    number must track its breeding's litter digit; the ``voided`` flag is carried
    so the renumber gate counts only LIVE individuals. ``to``: the (herd identifier,
    year suffix) of a litter moved to another herd or year (save_moved_litter); then
    every rabbit of the litter follows, one moved in with another litter's number too, or
    LitterMoveRefused when one has no position or two share one.
    Positions are read with parse_number: litter 1's prefix starts litter 10's numbers.
    """
    individuals = list(Individual.select().where(Individual.breeding == breeding.id).order_by(Individual.id))

    own = (herd_identifier.upper(), year_suffix, breeding.litter_number)
    new_herd, new_year_suffix = to or (herd_identifier, year_suffix)
    new_prefix = f"{new_herd}-{new_year_suffix}{new_number}"

    ind_changes = []
    for ind in individuals:
        parsed = parse_number(ind.number)  # a renumber in place leaves a number of another form as it is
        if parsed is None and to is not None:
            raise LitterMoveRefused(
                f"Kullen kan inte flyttas: numret {ind.number} går inte att läsa som kull och plats. "
                "Rätta numret först. Inget har ändrats."
            )
        if parsed and (parsed[:3] == own or to is not None):
            ind_changes.append(
                {
                    "individual_id": ind.id,
                    "old_number": ind.number,
                    "new_number": f"{new_prefix}{parsed[3]}",
                    "voided": bool(ind.voided),
                    "has_digital_certificate": ind.digital_certificate is not None,
                    "has_paper_certificate": ind.certificate is not None,
                }
            )
    at = {}
    for change in ind_changes if to is not None else ():
        at.setdefault(change["new_number"], []).append(change["old_number"])
    if same := next((sorted(olds) for olds in at.values() if len(olds) > 1), None):
        raise LitterMoveRefused(
            f"Kullen kan inte flyttas: två kaniner har samma plats i kullen: {' och '.join(same)}. "
            "Rätta det ena numret först. Inget har ändrats."
        )

    return {
        "breeding_id": breeding.id,
        "old_litter_number": breeding.litter_number,
        "new_litter_number": new_number,
        "individuals": ind_changes,
    }


def _check_number_conflicts(changes: list[dict]) -> None:
    """Raise ``IndividualNumberConflict`` if a target number is already held by an
    Individual outside the change set (e.g. a verbatim-imported number).

    Must run under the caller's lock, right before ``_apply_changes`` — pass 2
    would otherwise hit the global unique index on ``Individual.number``.
    """
    change_ids = {ic["individual_id"] for c in changes for ic in c["individuals"]}
    new_numbers = [ic["new_number"] for c in changes for ic in c["individuals"]]
    if not new_numbers:
        return
    if twice := sorted({number for number in new_numbers if new_numbers.count(number) > 1}):  # two at one position
        raise IndividualNumberConflict(twice)
    # Compared in parse_number's form: a legacy G1-26032 holds litter 3's position 2, as G1-2632 does.
    targets = {parse_number(number) for number in new_numbers}
    held = []
    for herd, year in {target[:2] for target in targets}:
        query = Individual.select(Individual.number).where(Individual.number.startswith(f"{herd}-{year}"))
        if change_ids:
            query = query.where(Individual.id.not_in(change_ids))
        held += [number for (number,) in query.tuples()]
    conflicts = sorted(number for number in held if parse_number(number) in targets)
    if conflicts:
        raise IndividualNumberConflict(conflicts)


def _apply_changes(changes: list[dict]) -> None:
    """Apply litter/individual number changes under the caller's lock.

    Two-pass to dodge the unique indexes on Breeding.litter_number and
    Individual.number while the rows pass through transient values.

    The caller holds the Breeding locks; every affected Individual is then locked in ONE
    ascending call before the first UPDATE — updating in
    litter order would take them in an order that deadlocks against breeding registration.
    """
    lock_individuals([ic["individual_id"] for c in changes for ic in c["individuals"]])
    # A litter whose number stays is not written (a correction within it, #484): the number history reads the litter
    # by its number, and a negative one would give the place a rabbit leaves no litter.
    for change in changes:
        if change["old_litter_number"] != change["new_litter_number"]:
            Breeding.update(litter_number=-change["new_litter_number"]).where(
                Breeding.id == change["breeding_id"]
            ).execute()
        for ind_change in change["individuals"]:
            Individual.update(number="~" + ind_change["new_number"]).where(
                Individual.id == ind_change["individual_id"]
            ).execute()

    for change in changes:
        if change["old_litter_number"] != change["new_litter_number"]:
            Breeding.update(litter_number=change["new_litter_number"]).where(
                Breeding.id == change["breeding_id"]
            ).execute()
        for ind_change in change["individuals"]:
            # updated_at is the photo URL's cache version: a swapped number must not reuse the old URL.
            Individual.update(number=ind_change["new_number"], updated_at=datetime.now()).where(
                Individual.id == ind_change["individual_id"]
            ).execute()

    # Certificates and photos follow the number: staged now, put in place after the commit.
    for change in changes:
        for ic in change["individuals"]:
            number_assets.record(ic["individual_id"], ic["old_number"], ic["new_number"], ic["has_digital_certificate"])


@number_assets.finishing
def renumber_litters(
    herd_identifier: str,
    year: int,
    confirm: bool = False,
    allow_individual_changes: bool = True,
    expected: str | None = None,
    include: int | None = None,
    may_change=None,
) -> dict:
    """Renumber all litters for a herd/year to match chronological birth_date order; a litter born without a
    number and with no rabbit yet gets one too, and `include`, one without a number that has rabbits (_renumbered).
    `expected`: the digest of the check_litter_order list the caller showed; another list under the lock raises
    RenumberChanged with nothing written.

    Args:
        herd_identifier: Herd string
        year: Year to renumber
        confirm: If False, returns preview only. If True, applies changes.
        allow_individual_changes: When ``confirm`` is True, if a LIVE (registered)
            Individual would be renumbered and this is False, raise
            ``IndividualRenumberNotAllowed`` *inside the lock* (aborts the
            transaction). Lets the caller enforce the auth atomically with the apply.

    Returns:
        ``{"changes": list[dict], "affected_individuals": int}`` -- preview or applied
        changes plus the count of LIVE Individuals whose number changes (the renumber gate).

    When ``confirm`` is True the affected ``Breeding`` rows are locked
    ``FOR UPDATE`` (deterministic order) *before* the change set is recomputed
    inside the lock — a stale pre-lock preview could otherwise miss a concurrent
    promote/direct-create in the same litter space.

    Raises ``IndividualNumberConflict`` under the lock (aborting the transaction)
    when a target number is already held by an Individual outside the change set.

    Fix 2: a renumbered breeding moves **all** its Individuals — including voided
    ones — so every number reflects its breeding's current ``litter_number``. A
    voided slot stays retired in the *new* namespace (``_get_litter_state`` re-reads
    it against the new prefix), so the slot is never reissued to a live individual
    in its litter, but it also never orphans a stale ``…{old}X`` that a litter
    swapping into the old namespace could collide with.
    """
    herd = Herd.get(Herd.herd == herd_identifier)
    year_suffix = str(year)[2:4]

    def _year_filter():
        return (
            Breeding.select()
            .where(Breeding.breeding_herd_id == herd)
            .where(
                DATABASE.extract_date(
                    "year",
                    fn.COALESCE(Breeding.birth_date, Breeding.breed_date + 30),
                )
                == year
            )
            .where(_renumbered(include))
        )

    def _compute_changes():
        litters = list(
            _year_filter().order_by(
                fn.COALESCE(Breeding.birth_date, Breeding.breed_date + 30),
                Breeding.id,
            )
        )
        changes = []
        for i, lit in enumerate(litters):
            new_number = i + 1
            if lit.litter_number == new_number:
                continue
            changes.append(_order_change(herd_identifier, year_suffix, lit, new_number))
        return changes

    def _affected_live(changes: list[dict]) -> int:
        # Renumber gate: only LIVE (non-voided) individuals count as "renumbering a
        # registered individual"; voided slots are bookkeeping.
        return sum(1 for c in changes for ic in c["individuals"] if not ic["voided"])

    if not confirm:
        changes = _compute_changes()
        return {"changes": changes, "affected_individuals": _affected_live(changes)}

    with DATABASE.atomic(), audit_reason("Numrera om"):
        # Lock ALL litters for this herd/year first (deterministic order), then
        # recompute the change set under the lock.
        lock_herd_year(herd, year)
        changes = _compute_changes()
        affected_live = _affected_live(changes)
        if expected is not None and expected != check_litter_order(herd_identifier, year, include=include)["digest"]:
            raise RenumberChanged()

        # Under the lock: abort (rollback) if a live individual would change and
        # the caller is not authorised — a promote could have landed a live
        # individual into a renumbered litter since any unlocked preview.
        if affected_live and not allow_individual_changes:
            raise IndividualRenumberNotAllowed()
        # `may_change(changes)`: the caller's right to every rabbit that gets a new number, asked under the lock
        if may_change is not None and not may_change(changes):
            raise IndividualRenumberNotAllowed("other_genebank")

        if changes:
            _check_number_conflicts(changes)
            _apply_changes(changes)

    return {"changes": changes, "affected_individuals": affected_live}


@number_assets.finishing
def set_litter_number(
    breeding_id: int,
    new_litter_number: int,
    allow_individual_changes: bool = True,
    expected_rabbits: int | None = None,
    herd_id: int | None = None,
    may_change=None,
) -> dict:
    """Set the litter number for a single breeding, moving its Individuals with it.

    Locks the herd/year and then the Breeding row (lock_litter) and re-reads it, then reuses the same
    change/apply machinery as ``renumber_litters``: every Individual whose number
    carries the old prefix moves to the new prefix — voided ones too — and
    certificate flags are carried in the change set.

    Args:
        breeding_id: Breeding id
        new_litter_number: Target litter number
        allow_individual_changes: When False and any LIVE (non-voided) Individual
            belongs to the breeding, raise ``IndividualRenumberNotAllowed`` inside
            the lock (aborts the transaction) — the renumber gate.
        expected_rabbits: the live rabbits whose numbers follow the litter, as the
            caller showed them (#490); another count under the lock raises
            ``RenumberChanged`` and nothing is written.
        herd_id: the herd the caller checked its rights against; the litter locked in another raises 409.
        may_change: the caller's right to every rabbit that gets a new number (renumber_litters'), asked under
            the lock; False raises ``IndividualRenumberNotAllowed("other_genebank")``.

    Returns:
        One change dict (same shape as the ``renumber_litters`` changes entries).

    Raises:
        DoesNotExist: the breeding disappeared before the lock was taken.
        RosterActionError: the litter moved to another herd or year before its lock (409, lock_litter), or is
            not in `herd_id`.
        IndividualRenumberNotAllowed: renumber gate (see ``allow_individual_changes``).
        IndividualNumberConflict: a target number is held outside the change set.
    """
    with DATABASE.atomic(), audit_reason("Ändrat kullnummer"):
        breeding = lock_litter(breeding_id)  # the year first: the range below reads its other litters
        if herd_id is not None and breeding.breeding_herd_id_id != herd_id:  # moved before the caller's check held
            raise RosterActionError(409, "Conflict", "Kullen ändrades samtidigt. Försök igen.")

        change = {
            "breeding_id": breeding.id,
            "old_litter_number": breeding.litter_number,
            "new_litter_number": new_litter_number,
            "individuals": [],
        }
        if breeding.litter_number == new_litter_number:
            return change

        has_live = (
            Individual.select(Individual.id)
            .where(Individual.breeding == breeding)
            .where(Individual.voided == False)  # noqa: E712 — peewee ORM requires == not `is`
            .exists()
        )
        if has_live and not allow_individual_changes:
            raise IndividualRenumberNotAllowed()

        ref_date = breeding.birth_date or (breeding.breed_date + timedelta(days=30) if breeding.breed_date else None)
        if ref_date is not None:
            low, high = litter_number_range(breeding)
            if not low <= new_litter_number <= (new_litter_number if high is None else high):
                raise LitterNumberOutOfOrder(low, high)
            herd_identifier = breeding.breeding_herd_id.herd
            change = _litter_change(herd_identifier, str(ref_date.year)[2:4], breeding, new_litter_number)
        live = sum(1 for moved in change["individuals"] if not moved["voided"])
        if expected_rabbits is not None and live != expected_rabbits:  # a rabbit registered since it was shown
            raise RenumberChanged()
        if may_change is not None and not may_change([change]):
            raise IndividualRenumberNotAllowed("other_genebank")

        if change["individuals"]:
            _check_number_conflicts([change])
            _apply_changes([change])
        else:
            breeding.litter_number = new_litter_number
            breeding.save(only=[Breeding.litter_number])

    return change


MAX_LITTER_NUMBER = 32767  # Breeding.litter_number is a SmallIntegerField


class LitterNumberOutOfOrder(Exception):
    """A litter number that would break its year's birth order (#490): `low`–`high` are the numbers it may take."""

    def __init__(self, low, high):
        super().__init__(f"{low}–{high}")
        self.low, self.high = low, high


def _born(litter):
    """A litter's place in its year: its birth date (an open mating's mating date + 30 days), then its row id."""
    return (litter.birth_date or litter.breed_date + timedelta(days=30), litter.id)


def _number_range(herd, own, exclude=None):
    """
    The litter numbers a litter at `own` ((date, row id), as _born) may take in `herd`'s year and keep it in birth
    order (#490), gaps allowed: above every numbered litter born before it, below every one born after, ordered as
    check_litter_order orders them. `exclude`: its own row. (low, high): high None when no numbered litter is born
    after it; low > high when none fits (the neighbours' numbers follow each other, or the year is out of order).
    Every number from low to high is free: the others are below low or above high.
    """
    low, high = 1, None
    others = herd_year(herd, own[0].year).where(Breeding.litter_number.is_null(False))
    if exclude is not None:
        others = others.where(Breeding.id != exclude)
    for other in others:
        if _born(other) < own:
            low = max(low, other.litter_number + 1)
        else:
            high = other.litter_number - 1 if high is None else min(high, other.litter_number - 1)
    return low, high


def litter_number_range(breeding):
    """The litter numbers `breeding` may take and keep its year in birth order (_number_range)."""
    return _number_range(breeding.breeding_herd_id, _born(breeding), exclude=breeding.id)


# ---------------------------------------------------------------------------
# The paper certificate's individual number against Stamboken's
# ---------------------------------------------------------------------------

# Herd, two year digits, the litter number, one position digit: G1274-2512, G1274-25102.
# shortcut: litter 100's 261001 reads as litter 10, kit 1; a herd has nowhere near 100 litters a year
NUMBER_PATTERN = re.compile(r"([A-Za-z]+\d+)-(\d{2})(\d+)(\d)")
# As a certificate may write it, year, litter and kit in pairs (#927): 260101 or 26 01 01 is 2611.
PAIRED_DIGITS = re.compile(r"(?:(?<=-)|^)(\d{2}) ?(\d{2}) ?0(\d)$")
PAPER_NUMBER_REQUIRED = (
    "Individnumret börjar med besättningen, till exempel G1274-2611. Intygsnumret skriver du i fältet Intygsnummer."
)
CERTIFICATE_AS_NUMBER = "Det här är intygsnumret. Skriv individnumret här, till exempel G1274-2611."
# A litter of the same mother this close is the same litter registered twice: closer than data_access's
# MIN_DAYS_BETWEEN_LITTERS (26 days, a doe mated the day she kindles), which imports this module.
DUPLICATE_LITTER_DAYS = 25
CHOICES = ("use_stamboken_number", "paper_is_right")
ONLY_PAPER_IS_RIGHT = {
    "litter_order",
    "litter_number_taken",
    "litter_number_invalid",
    "prefix",
    "year",
}  # facts the breeder must correct, not the paper


def digital_holder(value):
    """The rabbit whose digital certificate `value` is, or None. An integer column: 0100533 and 100 533 are 100533."""
    value = re.sub(r"\s", "", value).lstrip("0") if isinstance(value, str) else ""  # 0000100533 too
    return (
        Individual.get_or_none(Individual.digital_certificate == int(value))
        if re.fullmatch(r"[0-9]{1,9}", value)
        else None
    )


def plain_certificate(number):
    """A certificate number as compared: 620801 A is 620801a."""
    return re.sub(r"\s", "", str(number)).upper()


def has_certificate(number, column=Individual.certificate):
    """The rabbits with that paper certificate, however it is written; a legacy row may hold spaces."""
    # the number as Postgres writes it too: what UPPER makes of å depends on the database's locale
    plain = [fn.UPPER(fn.REGEXP_REPLACE(text, r"\s", "", "g")) for text in (column, str(number))]
    return plain[0] == plain[1]


def unpaired(text):
    """`text` with the digits of a number written in pairs as registration writes them."""
    return PAIRED_DIGITS.sub(lambda m: f"{m[1]}{int(m[2])}{m[3]}", text)


def is_certificate_number(paper_number, paper_certificate):
    """The individual number field holds the certificate number: by itself or after a herd."""
    if not isinstance(paper_number, str) or not paper_certificate:
        return False
    typed = plain_certificate(paper_number)
    return plain_certificate(paper_certificate) in (typed, typed.partition("-")[2])


def paper_number_problem(paper_number, paper_certificate):
    """The refusal of a paper number parse_number cannot read."""
    return CERTIFICATE_AS_NUMBER if is_certificate_number(paper_number, paper_certificate) else PAPER_NUMBER_REQUIRED


def refuse_certificate_number(check, paper_number, paper_certificate):
    """In place of "the numbers differ" (number_check) when what differs is the certificate number typed there."""
    differs = check["stamboken_number"] != check["paper_number"]  # another conflict keeps its own dialog
    if check["status"] != "match" and differs and is_certificate_number(paper_number, paper_certificate):
        raise RosterActionError(400, "Bad Request", CERTIFICATE_AS_NUMBER, field="paper_number")


def parse_number(number):
    """(herd, year digits, litter number, position) of an individual number, or None when it has another form."""
    if not isinstance(number, str) or len(number.strip()) > Individual.number.max_length:
        return None
    match = NUMBER_PATTERN.fullmatch(unpaired(number.strip()))
    return (match[1].upper(), match[2], int(match[3]), int(match[4])) if match else None


def rabbits_numbered(number):
    """
    The live rabbits whose number means the same herd, year, litter and position as `number`, the one stored as
    written first: a legacy row may hold G1-25011 for G1-2511.
    """
    parts = parse_number(number)
    if parts is None:
        return []
    near = Individual.select().where(Individual.number.startswith(f"{parts[0]}-{parts[1]}") & not_voided())
    held = [rabbit for rabbit in near if parse_number(rabbit.number) == parts]
    return sorted(held, key=lambda rabbit: rabbit.number != number.strip().upper())


def litter_mismatch(number, litter, right):
    """The refusal of a number its litter does not give (legacy's add form and the write commands)."""
    return (
        f"Numret {number} stämmer inte med kullen (kull {litter.litter_number} år {litter.birth_date.year}). "
        f"Använd {right} eller kontakta genbanksansvarig."
    )


def _in_herd_year(herd, year):
    return (Breeding.breeding_herd_id == herd) & (
        DATABASE.extract_date("year", fn.COALESCE(Breeding.birth_date, Breeding.breed_date + 30)) == year
    )


def herd_year(herd, year):
    """The herd's litters of `year`; a litter not born yet counts from its mating date + 30 days."""
    return Breeding.select().where(_in_herd_year(herd, year))


_HERD_YEAR_LOCK = 0x48424859  # "HBHY": classid of the advisory lock on a herd's year of litter numbers


def lock_herd_year(herd, year, also=None, other=None):
    """
    Lock the herd's litters of `year` in id order: the litter-number space, locked before any own litter. `also`: a
    litter id or iterable of ids locked in the same ascending call (a parent's birth litter or an open mating). `other`:
    a second (herd, year) locked in the same call (a litter moved between them, save_moved_litter).

    An advisory lock per herd/year comes first, in sorted order: a year without litters has no row to lock, and two
    writers that each read it empty would both take numbers from it (#490).
    """
    years = {(getattr(herd, "id", herd), year)}
    if other is not None:
        years.add((getattr(other[0], "id", other[0]), other[1]))
    return lock_herd_years(years, also=also)


def lock_herd_years(years, also=None):
    """Take all advisory locks in key order before locking any litter row."""
    keys = sorted(years)
    for herd_id, key_year in keys:
        DATABASE.execute_sql(
            "SELECT pg_advisory_xact_lock(%s, hashtext(%s))", (_HERD_YEAR_LOCK, f"{herd_id}/{key_year}")
        )
    query = herd_year(*keys[0])
    for herd_id, key_year in keys[1:]:
        query = query.orwhere(_in_herd_year(herd_id, key_year))
    if also is not None:
        query = query.orwhere(Breeding.id.in_([also] if isinstance(also, int) else also))
    return list(query.order_by(Breeding.id).for_update())


def litter_year(breeding, *, before_birth=False):
    ref = None if before_birth else breeding.birth_date
    if ref is None and breeding.breed_date:
        ref = breeding.breed_date + timedelta(days=30)
    return ref.year if ref else None


def save_moved_litter(litter, old_herd, old_year):
    """
    Save `litter`, its new herd or date set but not saved, moved from `old_herd`'s `old_year` with its number: it takes
    the next free number of its new herd/year, max + 1 as a birth registered out of order gets (a renumber then puts
    it in birth order), and its rabbits' numbers follow (#397). Call under lock_herd_year of both herd/years, before
    the kits' own writes (their BIRTH rows), which then find their numbers already moved. Returns the change; raises
    IndividualNumberConflict, with nothing written, when a new number is held outside the litter.
    """
    new_year = litter_year(litter)
    others = herd_year(litter.breeding_herd_id, new_year).where(Breeding.id != litter.id)
    to = (litter.breeding_herd_id.herd, str(new_year)[2:4])
    old_number = litter.litter_number
    for retry in (False, True):
        number = (others.select(fn.MAX(Breeding.litter_number)).scalar() or 0) + 1
        change = _litter_change(old_herd.herd, str(old_year)[2:4], litter, number, to=to)
        try:
            _check_number_conflicts([change])
            litter.litter_number = number
            with DATABASE.atomic():  # savepoint: herd, date and number in one write
                litter.save()
            break
        except (IntegrityError, IndividualNumberConflict):
            # A herd/year without a litter has no row to lock: a litter moved there meanwhile took the number, and its
            # rabbits that number's positions, as register_birth's retry finds. Read the next one after it.
            litter.litter_number = old_number
            if retry or not others.where(Breeding.litter_number == number).exists():
                raise
    _apply_changes([change])  # the rabbits; its litter writes repeat the number on the row saved there
    return change


def lock_litter(breeding_id):
    """The litter locked in the global order: its herd/year's litters in id order first (the litter-number space
    the number check reads), then the litter itself. Moved to another herd or year meanwhile: 409, retry.
    Raises DoesNotExist when the litter is gone.
    """
    seen = Breeding.get_by_id(breeding_id)
    key = (seen.breeding_herd_id_id, litter_year(seen))
    if key[1] is not None:
        lock_herd_year(*key)
    locked = Breeding.select().where(Breeding.id == breeding_id).for_update().get()
    if (locked.breeding_herd_id_id, litter_year(locked)) != key:
        raise RosterActionError(409, "Conflict", "Kullen ändrades samtidigt. Försök igen.")
    return locked


def new_litter_number(herd, birth_date, *, lock, exclude=None, wanted=None):
    """
    The number of a new litter born on `birth_date` in `herd`: `wanted` (a paper certificate's) when it is free and
    keeps the year in birth order, else the lowest that does (_number_range), or None when none does. Litters may be
    registered in any order, as in legacy (#490): born before kull 3, a litter gets 1, and one born between them 2.
    A litter born after every numbered one gets max+1, never a number of a gap before it.

    With `lock`, the herd/year is locked first, so two registrations cannot take the same number. `exclude`: the
    litter's own row (an open mating that gets the birth, or a litter added without a number), not counted against
    itself; it orders same-day litters by row id, as check_litter_order, and a new row comes after every one.
    """
    if lock:
        lock_herd_year(herd, birth_date.year)
    low, high = _number_range(herd, (birth_date, exclude if exclude is not None else float("inf")), exclude)
    if (high is not None and low > high) or low > MAX_LITTER_NUMBER:
        return None
    if wanted is not None and low <= wanted <= min(high or MAX_LITTER_NUMBER, MAX_LITTER_NUMBER):
        return wanted
    return low


def kept_litter_number(herd, mating, birth_date):
    """
    The number an open `mating` already has (a renumber gave it one) when it still fits its birth on `birth_date`:
    no other litter of the birth year has it, and the year's other numbered litters stay in birth order. Else None,
    as for a mating of the herd that sold the doe to `herd` (#355): its number is that herd's.
    """
    number = mating.litter_number
    # a number of the year the mating counted in (mating + 30 days): born in another year, it is not that year's
    if number is None or litter_year(mating) != birth_date.year or mating.breeding_herd_id_id != herd.id:
        return None
    own = (birth_date, mating.id)  # born the same day: ordered by row id, as check_litter_order
    for other in herd_year(mating.breeding_herd_id, birth_date.year).where(Breeding.id != mating.id):
        if other.litter_number is None:
            continue
        later = (other.birth_date or other.breed_date + timedelta(days=30), other.id) > own
        if other.litter_number == number or later != (other.litter_number > number):
            return None
    return number


def first_litter_choice(herd, birth_date, litter=None):
    """
    Whether Stamboken asks "Är det årets första kull?" before a litter born on `birth_date` in `herd` is numbered
    without a paper (#513): no numbered litter of the year is born before it, and both 1 and 2 fit, so the lowest
    (new_litter_number) could take the number of a litter not registered yet. None when there is nothing to ask,
    else {"high": the highest number that fits, None without a limit}. `litter`: its own row, an open mating that
    gets the birth or a litter without a number; one that has a number, or that no certificate numbers
    (numbered_by_certificate), is not asked about, nor a mating that keeps its own (kept_litter_number).
    """
    if litter is not None:
        born = litter.birth_date is not None
        if not numbered_by_certificate(litter) if born else kept_litter_number(herd, litter, birth_date) is not None:
            return None
    own = litter.id if litter is not None else None
    low, high = _number_range(herd, (birth_date, own if own is not None else float("inf")), own)
    return {"high": high} if low == 1 and (high is None or high >= 2) else None


def chosen_number_fits(herd, birth_date, number, litter=None):
    """
    Whether the litter (`litter` as for first_litter_choice) may still take `number`, the answer to its question.
    Call under the herd/year lock: False when the number no longer fits, or the mating has got one it keeps.
    """
    if litter is not None and (kept := kept_litter_number(herd, litter, birth_date)) is not None:
        return number == kept
    own = litter.id if litter is not None else None
    return new_litter_number(herd, birth_date, lock=False, exclude=own, wanted=number) == number


def birth_litter_number(herd, birth_date, *, lock, mating=None, wanted=None):
    """
    new_litter_number for a litter born on `birth_date`; written on an open `mating` (#352), `wanted` (the paper's,
    or the one the user chose: first_litter_choice) when it fits (#490), else the mating's own number when it still
    fits (kept_litter_number), else a fitting one, never counting the mating itself. With `lock`, the herd/year rows
    are locked first.
    """
    if lock:
        lock_herd_year(herd, birth_date.year)
    exclude = mating.id if mating is not None else None
    number = new_litter_number(herd, birth_date, lock=False, exclude=exclude, wanted=wanted)
    if mating is not None and number != wanted and (kept := kept_litter_number(herd, mating, birth_date)) is not None:
        return kept
    return number


def number_from_certificate(breeding, paper_number):
    """
    The litter number an unnumbered litter takes from its first paper certificate (spec 5.8, L4): the paper's own
    when it is of the litter's herd and year and is free and keeps the year in birth order, else the lowest that
    does (new_litter_number), which the number check then
    shows against the paper. Returns (number, None), or (None, the numbered litter born next after it) when no
    number fits: a renumber, so nothing is written. A number below 1 (G1-2501) is no litter
    number: (None, None). Call under the herd/year lock (lock_litter) when writing.
    """
    herd, birth_date = breeding.breeding_herd_id, breeding.birth_date
    paper = parse_number(paper_number)
    same_year = paper[:2] == (herd.herd.upper(), f"{birth_date:%y}")  # another's says nothing of this litter
    wanted = paper[2] if same_year else None
    if wanted is not None and wanted < 1:
        return None, None
    number = new_litter_number(herd, birth_date, lock=False, exclude=breeding.id, wanted=wanted)
    if number is not None:
        return number, None
    born = fn.COALESCE(Breeding.birth_date, Breeding.breed_date + 30)  # as _born counts
    later = (born > birth_date) | ((born == birth_date) & (Breeding.id > breeding.id))  # same day: by id
    blocker = (
        herd_year(herd, birth_date.year)
        .where(Breeding.litter_number.is_null(False) & later & (Breeding.id != breeding.id))
        .order_by(born, Breeding.id)
        .first()
    )
    return None, blocker


def numbered_by_certificate(breeding, released=NO_RELEASE):
    """
    A litter added without a certificate, which its first certificate numbers (L4): no number and no rabbit yet,
    voided ones included. An older litter without a number that has rabbits keeps the refusal NO_LITTER_NUMBER.
    """
    return (
        breeding.litter_number is None
        and not Individual.select().where(Individual.breeding == breeding.id, released.others).exists()
    )


LITTER_BORN_BEFORE_NUMBERED = (
    "Inget ledigt kullnummer passar kullens födelsedatum: kullarna som är födda före och efter den har nummer i "
    "följd det året. Registrera den med + Ny kull under Kullar och parningar och numrera om kullarna. Har kullarna "
    "registrerade kaniner gör genbanksansvarig det."
)
# The same order conflict for a litter that exists: it is already under Kullar och parningar, only its number is missing
EXISTING_LITTER_BEFORE_NUMBERED = (
    "Inget ledigt kullnummer passar kullens födelsedatum: kullarna som är födda före och efter den (eller samma dag) "
    "har nummer i följd det året. Numrera om kullarna under Kullar och parningar och försök igen. Har kullarna "
    "registrerade kaniner gör genbanksansvarig det."
)


def number_unnumbered_litter(
    user,
    breeding,
    certificate_type,
    paper_number,
    paper_certificate,
    resolution,
    row_position=None,
    wanted=None,
    typed_certificate=None,
):
    """
    The first certificate of a litter added without one numbers it (spec 5.8, L4), under lock_litter and in the
    caller's transaction: a paper one from the paper's individual number (number_check, then number_to_register:
    a conflict is a 409 number_conflict with nothing written), a digital one `wanted` (the user's choice,
    first_litter_choice) when it fits, else the lowest that does. Returns (check, position) for the caller's
    registration; check is None for a digital certificate. An older unnumbered litter that has rabbits is refused
    with a 400 (numbered_by_certificate).
    """
    if not numbered_by_certificate(breeding):
        raise RosterActionError(400, "Bad Request", NO_LITTER_NUMBER)
    check = position = None
    if certificate_type == "paper":
        check = number_check(
            user, paper_number, breeding=breeding, paper_certificate=paper_certificate, position=row_position
        )
        refuse_certificate_number(check, paper_number, typed_certificate or paper_certificate)
        _, number, position = parse_number(number_to_register(check, resolution))[1:]
    else:
        # the litter's own row, ordered among same-day litters by id as check_litter_order
        number = new_litter_number(
            breeding.breeding_herd_id, breeding.birth_date, lock=True, exclude=breeding.id, wanted=wanted
        )
        if number is None:
            raise RosterActionError(409, "litter_order_conflict", EXISTING_LITTER_BEFORE_NUMBERED)
    breeding.litter_number = number
    breeding.save(only=[Breeding.litter_number])
    return check, position


def _litter_text(litter):
    parts = [f"parning {litter.breed_date}" if litter.breed_date else None]
    parts.append(f"född {litter.birth_date}" if litter.birth_date else None)
    return ", ".join(part for part in parts if part) or None


def _number_in(litter, released=NO_RELEASE):
    first = (
        Individual.select(Individual.number)
        .where(Individual.breeding == litter, released.others)
        .order_by(Individual.number)
    )
    return first.scalar()


def number_check(
    user,
    paper_number,
    *,
    breeding=None,
    individual=None,
    herd=None,
    birth_date=None,
    mother=None,
    father=None,
    paper_certificate=None,
    mating=None,
    position=None,
    released=NO_RELEASE,
):
    """Compare the individual number a paper certificate says with the one Stamboken gives (the dry run).

    Stamboken's number never comes from the paper: in an existing `breeding` the slot generate_individual_number
    mints, at the paper's position when that is free and not retired; for a litter not created yet (`herd`,
    `birth_date`, `mother`, `father`) the litter new_litter_number creates, at the paper's position; for an
    existing `individual` (the write commands) its own number under its litter's prefix. A pure read: callers
    that write lock the herd/year rows first. `paper_number` must parse (parse_number). `mating`: the open mating
    a new litter is written on (#352). `position`: the kullista row the registration names holds it, and Stamboken's
    number is that row's (#454).

    Returns {stamboken_number, paper_number, status (match | conflict | uncomputable), conflicts, choices,
    actions}, plus reason (generate_individual_number's error key) when the litter has no slot to give.
    """
    paper = parse_number(paper_number)
    canonical = f"{paper[0]}-{paper[1]}{paper[2]}{paper[3]}"
    new_litter = breeding is None and individual is None
    if individual is not None:
        breeding = Breeding.get_or_none(Breeding.id == individual.breeding_id)
    if breeding is not None:
        herd, birth_date = breeding.breeding_herd_id, breeding.birth_date
        mother, father = breeding.mother, breeding.father
    stamboken, reason, later_litter, unusable = None, None, None, False
    # a litter added without a certificate (not an existing rabbit's: its check stays as it was)
    unnumbered = breeding is not None and individual is None and numbered_by_certificate(breeding, released)
    if (new_litter or unnumbered) and birth_date is not None:
        if unnumbered:
            litter_number, later_litter = number_from_certificate(breeding, paper_number)
        else:
            # the paper's litter number when it is free and keeps the year in birth order (#490): then no conflict
            same_year = paper[:2] == (herd.herd.upper(), f"{birth_date:%y}")  # another's says nothing of this year
            wanted = paper[2] if same_year else None
            litter_number = birth_litter_number(herd, birth_date, lock=False, mating=mating, wanted=wanted)
            if litter_number is None:
                born = fn.COALESCE(Breeding.birth_date, Breeding.breed_date + 30)  # as new_litter_number counts
                later_litter = (
                    herd_year(herd, birth_date.year)
                    .where(Breeding.litter_number.is_null(False) & (born > birth_date))
                    .order_by(born, Breeding.id)
                    .first()
                )
        if litter_number is not None and position is None:  # the kullista row's when one is named (#454)
            position = _free_position(herd, birth_date, litter_number, paper[3], released)
        if litter_number is not None and position is not None:
            stamboken = f"{herd.herd}-{birth_date:%y}{litter_number}{position}"
        elif unnumbered or litter_number is not None:
            unusable = True
    elif breeding is not None and breeding.litter_number is not None and birth_date is not None:
        if individual is not None:
            own = parse_number(individual.number)
            if own is not None:
                stamboken = f"{herd.herd}-{birth_date:%y}{breeding.litter_number}{own[3]}"
        else:
            state = _get_litter_state(herd.herd, breeding, released)
            if position is None and paper[3] in state["available_positions"]:
                position = paper[3]
            try:
                stamboken = generate_individual_number(
                    herd.herd, breeding, position=position, state=state, released=released
                )
            except ValueError as exc:
                reason = str(exc)

    accessible = set(user.accessible_genebanks)
    managed = set(user.is_manager or [])

    def holder(rabbit=None, litter=None):
        """The rabbit or litter that holds what the paper says, if it is in a genebank the user may see."""
        if litter is None and rabbit is not None:
            litter = Breeding.get_or_none(Breeding.id == rabbit.breeding_id)
        place = rabbit.current_herd if rabbit is not None else litter.breeding_herd_id
        if place is None or place.genebank_id not in accessible:
            return None
        found = {
            "number": rabbit.number if rabbit is not None else _number_in(litter, released),
            "herd": place.herd,
            "breeding_id": litter.id if litter is not None else None,
            "litter_number": litter.litter_number if litter is not None else None,
            "litter": _litter_text(litter) if litter is not None else None,
        }
        if user.is_admin or place.genebank_id in managed:
            found["contactable"] = place.membership_id is not None  # reachable through the member register
        return found

    from utils import inbox, wrong_certificate  # pylint: disable=import-outside-toplevel  # they import us

    others = Individual.id != individual.id if individual is not None else released.others
    conflicts = []
    if stamboken is not None:
        ours = parse_number(stamboken)
        for kind, i in (("prefix", 0), ("year", 1), ("litter", 2), ("position", 3)):
            if paper[i] == ours[i]:
                continue
            found = None
            if kind == "litter":  # a litter without a number in Stamboken yet, or one that has its own
                kind = "litter_missing" if new_litter or unnumbered else "litter"
                other = herd_year(herd, birth_date.year).where(Breeding.litter_number == paper[2]).first()
                found = holder(litter=other) if other is not None else None
            elif kind == "position":
                sibling = Individual.get_or_none((Individual.number == f"{stamboken[:-1]}{paper[3]}") & released.others)
                found = (
                    holder(rabbit=sibling) if sibling is not None else _kullista_holder(breeding, paper[3], released)
                )
            conflicts.append({"kind": kind, "paper": str(paper[i]), "stamboken": str(ours[i]), "holder": found})
    elif unusable:  # a litter that has no number takes the paper's, and cannot (L4)
        kind = "litter_number_taken" if later_litter is not None else "litter_number_invalid"
        conflicts.append(
            {
                "kind": kind,
                "paper": str(paper[2]),
                "stamboken": None,
                "holder": holder(litter=later_litter) if later_litter else None,
            }
        )
    elif later_litter is not None:
        conflicts.append(
            {"kind": "litter_order", "paper": str(paper[2]), "stamboken": None, "holder": holder(litter=later_litter)}
        )

    # As typed too: a legacy row may hold the zero-padded form (G1274-25012) parse_number canonicalises away.
    taken = Individual.get_or_none(Individual.number.in_([canonical, paper_number.strip().upper()]) & others)
    if taken is not None:  # voided too: a retired number is never reissued
        conflicts.append({"kind": "number_taken", "paper": canonical, "stamboken": stamboken, "holder": holder(taken)})
    owner = None
    if paper_certificate:
        owner = Individual.get_or_none(has_certificate(paper_certificate) & others)
        # one held back until it is corrected is taken too (#870)
        held = None if owner else wrong_certificate.holder_of(paper_certificate, others)
        owner = owner or held
        if owner is not None:
            litter = Breeding.get_or_none(Breeding.id == owner.breeding_id)
            known = mother is not None and father is not None and litter is not None
            same = known and (litter.mother_id, litter.father_id, litter.birth_date) == (
                mother.id,
                father.id,
                birth_date,
            )
            kind = "duplicate_rabbit" if same else "certificate_taken"
            found = {"kind": kind, "paper": paper_certificate, "stamboken": None, "holder": holder(owner)}
            if held and found["holder"]:  # only for who may read the rabbit
                found["to_correct"] = True
            conflicts.append(found)
    if individual is None and breeding is not None and (mother is not None or father is not None):
        # A sibling registered without a certificate (and not a roster kit) may be this very rabbit; not in a
        # litter without known parents (legacy founders and imports), whose rabbits are not siblings.
        siblings = Individual.select().where(
            (Individual.breeding == breeding)
            & released.others
            & not_voided()
            & Individual.certificate.is_null()
            & Individual.digital_certificate.is_null()
            & Individual.id.not_in(Bunny.select(Bunny.individual).where(Bunny.individual.is_null(False)))
        )
        siblings = list(siblings.order_by(Individual.number))
        if siblings:
            # the certificate of one that waits for a corrected one is known (#870): it is asked for above
            waiting = inbox.rabbits_waiting_for_paper([s.id for s in siblings])
            siblings = [s for s in siblings if not waiting.get(s.id)]
        for sibling in siblings:
            conflicts.append({"kind": "duplicate_rabbit", "paper": None, "stamboken": None, "holder": holder(sibling)})
    if individual is None and mother is not None and birth_date is not None:
        window = timedelta(days=DUPLICATE_LITTER_DAYS)
        near = Breeding.select().where(
            (Breeding.mother == mother)
            & Breeding.birth_date.between(birth_date - window, birth_date + window)
            & (Breeding.id != (breeding.id if breeding is not None else 0))
        )
        for other in near.order_by(Breeding.birth_date, Breeding.id):
            found = holder(litter=other)
            conflicts.append(
                {"kind": "duplicate_litter", "paper": None, "stamboken": str(other.birth_date), "holder": found}
            )

    if stamboken is None and later_litter is None and not unusable:
        status = "uncomputable"
    else:
        status = "conflict" if conflicts else "match"
    choices = [] if status == "match" else ["paper_is_right"]
    # Stamboken's number with this certificate must also survive the unique indexes (number, certificate).
    collides = owner is not None or (taken is not None and canonical == stamboken)
    if (
        status == "conflict"
        and stamboken is not None
        and not collides
        and not ONLY_PAPER_IS_RIGHT & {c["kind"] for c in conflicts}
    ):
        choices.insert(0, "use_stamboken_number")
    litter_facts = {
        "herd": herd.herd if herd is not None else None,
        "birth_date": birth_date,
        "mother": getattr(mother, "number", None),
        "father": getattr(father, "number", None),
    }
    result = {
        "stamboken_number": stamboken,
        "paper_number": canonical,
        "status": status,
        "conflicts": conflicts,
        "choices": choices,
        "actions": [_action(c, canonical, stamboken, litter_facts) for c in conflicts],
    }
    if reason is not None:
        result["reason"] = reason
    return result


def _action(conflict, paper, stamboken, litter):
    """
    What the breeder must do when the paper is right, per kind: a text, a link and a message to the manager.
    """
    kind, held = conflict["kind"], conflict["holder"] or {}
    herd, born = litter["herd"], litter["birth_date"]
    litters = f"/stamboken/min-besattning?herd={herd}&tab=breeding"
    rabbit = f"/stamboken/individ/{held['number']}" if held.get("number") else None
    where = (
        f"kanin {held['number']} i besättning {held['herd']}" if held.get("number") else "en kanin i en annan genbank"
    )
    claim = None
    if kind == "litter":
        first = "inte registrerad i Stamboken"
        if held:
            first = f"kullen {held['litter']}" + (f" ({held['number']}…)" if held["number"] else "")
        text = (
            f"Kull {conflict['paper']} år {born.year} är {first}. Är din kanin född före den: rätta kullens "
            "födelsedatum eller lägg in den kull som saknas. Sedan måste årets kullar numreras om; det gör "
            "genbanksansvarig, skicka meddelandet."
        )
        link = litters
        claim = f"kaninen är född i kull {conflict['paper']} år {born.year}; årets kullar behöver numreras om"
    elif kind == "litter_missing":
        wanted, given = int(conflict["paper"]), int(conflict["stamboken"])
        if wanted < given:  # litters born earlier have it already: a birth date is wrong, the breeder checks it
            text = (
                f"Pappret säger kull {wanted}, men kullar som är födda före den här har redan nummer upp till "
                f"{given - 1} år {born.year}. Kontrollera födelsedatumen under Kullar och parningar."
            )
            link = litters
        else:
            taken = f" Kull {wanted} finns redan ({held['litter']})." if held.get("litter") else ""
            text = (
                f"Pappret säger kull {wanted}, men Stamboken ger kullen kull {given} år {born.year}, så att årets "
                f"kullar står i födelseordning.{taken} Stämmer pappret behöver årets kullar numreras om under "
                "Kullar och parningar. Har kullarna registrerade kaniner gör genbanksansvarig det: skicka "
                "meddelandet."
            )
            link, claim = litters, f"kullen är kull {wanted} år {born.year}; årets kullar behöver numreras om"
    elif kind == "litter_number_taken":  # no number fits the litter (number_from_certificate)
        later = f"kull {held['litter_number']}" if held.get("litter_number") else "en kull som har nummer"
        text = (
            f"Inget ledigt kullnummer passar: kullen är född före {later}, och numren före den är upptagna år "
            f"{born.year}. Årets kullar behöver numreras om under Kullar och parningar. Har kullarna registrerade "
            "kaniner gör genbanksansvarig det: skicka meddelandet."
        )
        link, claim = litters, f"kullen är kull {conflict['paper']} år {born.year}; årets kullar behöver numreras om"
    elif kind == "litter_number_invalid":
        text = "Kullnumret på intyget måste vara 1 eller högre. Kontakta genbanksansvarig."
        link = litters
    elif kind == "litter_order":  # no number fits the new litter
        later = f"kull {held['litter_number']}" if held else "en kull som har nummer"
        text = (
            f"Inget ledigt kullnummer passar: kullen är född före {later}, och numren före den är upptagna år "
            f"{born.year}. Lägg in kullen med + Ny kull och numrera om årets kullar under Kullar och parningar. "
            "Har kullarna registrerade kaniner gör genbanksansvarig det: skicka meddelandet."
        )
        link, claim = litters, f"kullen är kull {conflict['paper']} år {born.year}; året behöver numreras om"
    elif kind == "position" and held.get("row"):  # a kullista row holds it, no rabbit (#454)
        kit = held.get("label") or f"unge {held['row']}"
        text = (
            f"Plats {conflict['paper']} hör till {kit} på rad {held['row']} i kullistan. Är pappret den ungens: "
            "registrera på dess rad i stället. Annars byter du nummer mellan ungarna i kullistan, med pennan eller "
            "genom att dra raderna."
        )
        link = litters
    elif kind == "position" and held.get("free"):
        # not Lägg till kanin: the kit's own row would stay open and the litter would count it twice
        text = (  # no button named: with another conflict "Pappret rättas" may not be offered
            f"Ingen unge i kullistan har plats {conflict['paper']}. Är pappret fel: rätta det. Är det rätt: skicka "
            "meddelandet till genbanksansvarig."
        )
        link, claim = None, f"kaninen har plats {conflict['paper']} i kullen"
    elif kind == "position":
        text = (
            f"Plats {conflict['paper']} är upptagen av {held.get('number') or 'en annan kanin'} (eller annullerad). "
            "Är det samma kanin: registrera intyget på den i stället. Annars är det den kaninens papper som är fel: "
            "kontakta genbanksansvarig."
        )
        link, claim = rabbit, f"kaninen har plats {conflict['paper']} i kullen"
    elif kind == "year":
        text = f"Kullen är född {born}, pappret säger {conflict['paper']}. "
        text += "Är födelsedatumet fel: rätta det. Annars pappret."
        link = litters
    elif kind == "prefix":
        text = (
            f"Kullen ligger i besättning {conflict['stamboken']}, pappret säger {conflict['paper']}. Är kullen född i "
            f"{conflict['paper']} (dräktig hona såld): kullen flyttas av genbanksansvarig, skicka meddelandet."
        )
        link, claim = litters, f"kullen är född i besättning {conflict['paper']}"
    elif kind == "duplicate_litter":
        text = f"Modern har en kull född {conflict['stamboken']}. Är det den kullen: registrera kaninen där."
        link = litters
    else:  # number_taken, certificate_taken, duplicate_rabbit
        what = {"number_taken": "Numret", "certificate_taken": "Intyget"}.get(kind, "En kanin utan intyg")
        text = (
            f"{what} finns redan på {where}. Är det samma kanin: registrera intyget på den. "
            "Annars: kontakta genbanksansvarig."
        )
        if kind == "duplicate_rabbit" and conflict["paper"] is None:
            text = f"{where[0].upper()}{where[1:]} har samma föräldrar och födelsedatum men inget intyg. "
            text += "Är det samma kanin: registrera intyget på den. Annars: kontakta genbanksansvarig."
        shown = paper
        if conflict.get("to_correct"):  # #870: nothing is registered on it but a corrected certificate, in the queue
            text = f"Intyget hör till {where}, och ska rättas. "
            text += "Är numret fel läst rättar genbanksansvarig det i inkorgen."
            shown = f"intygsnummer {conflict['paper']}"
        link, claim = rabbit, f"{shown} hör till den här kaninen, inte till {held.get('number') or 'den andra'}"
    message = None
    if claim is not None:
        facts = [f"besättning {herd}" if herd else None, f"mor {litter['mother'] or 'okänd'}"]
        facts += [f"far {litter['father'] or 'okänd'}", f"född {born}" if born else None]
        message = (
            f"Pappersintyget säger {paper}, Stamboken ger {stamboken or 'inget nummer'}. "
            f"Kullen: {', '.join(fact for fact in facts if fact)}. Jag menar att pappret stämmer: {claim}. Varför: "
        )
    return {"kind": kind, "text": text, "self_service": link, "manager_message": message}


def first_kit(breeding, released=NO_RELEASE):
    """The Nr of the kullista's first row: the list shows the litter's rabbits without a row before it."""
    listed = Bunny.select().where((Bunny.individual == Individual.id) & (Bunny.breeding == breeding))
    unlisted = Individual.select().where(
        Individual.breeding == breeding, not_voided(), ~fn.EXISTS(listed), released.others
    )
    return unlisted.count() + 1


def _kullista_holder(breeding, position, released=NO_RELEASE):
    """No rabbit has the paper's position: the kullista row that holds it (#454), as {row: its Nr, label}, or
    {free: True}. The Nr counts the litter's rabbits without a row first, as the list shows them."""
    if breeding is None:
        return None
    rows = list(Bunny.select().where(Bunny.breeding == breeding).order_by(Bunny.slot_order, Bunny.id))
    held = row_positions(breeding, released=released)
    for n, row in enumerate(rows, first_kit(breeding, released)):
        if held.get(row.id) == position:
            return {"row": n, "label": row.label}
    return {"free": True}


def conflict_extensions(check):
    """The dry-run fields as RFC 9457 extensions: its status as check_status, since status is the HTTP code."""
    return {**{key: value for key, value in check.items() if key != "status"}, "check_status": check["status"]}


NUMBER_CONFLICT = "Individnumret på pappersintyget stämmer inte med Stambokens. Inget sparas förrän du väljer."


def free_positions(herd, birth_date, litter_number, released=NO_RELEASE):
    """
    The positions of a new litter's numbers no rabbit holds, in order. A lower litter number may be a gap's (#490),
    whose numbers a voided or moved rabbit still holds.
    """
    own = (herd.herd.upper(), f"{birth_date:%y}", litter_number)
    held = Individual.select(Individual.number).where(
        Individual.number.startswith(f"{herd.herd}-{birth_date:%y}"), released.others
    )
    taken = {parsed[3] for (number,) in held.tuples() if (parsed := parse_number(number)) and parsed[:3] == own}
    return [p for p in range(1, HARD_CEILING + 1) if p not in taken]


def _free_position(herd, birth_date, litter_number, wanted, released=NO_RELEASE):
    """The position a new litter's first rabbit takes: the paper's when it is free, else the first free one, or None."""
    free = free_positions(herd, birth_date, litter_number, released)
    return wanted if wanted in free else next(iter(free), None)


def number_to_register(check, resolution):
    """The number a paper registration gets after number_check (recomputed under the lock): the match, or
    Stamboken's when the breeder chose it while seeing that same number (and, with `kinds`, no other conflict than
    those: #787). Otherwise a 409 number_conflict with
    the dry-run fields, raised so nothing in the transaction commits ("pappret stämmer" writes nothing either).
    A litter without a slot to give keeps its error (ValueError with generate_individual_number's key).
    """
    if check["status"] == "match":
        return check["stamboken_number"]
    if "reason" in check:
        raise ValueError(check["reason"])
    chosen = resolution or {}
    kinds = chosen.get("kinds")
    if (
        chosen.get("choice") == "use_stamboken_number"
        and "use_stamboken_number" in check["choices"]
        and chosen.get("expected_number") == check["stamboken_number"]
        and not (isinstance(kinds, list) and any(c["kind"] not in kinds for c in check["conflicts"]))
    ):
        return check["stamboken_number"]
    raise RosterActionError(409, "number_conflict", NUMBER_CONFLICT, **conflict_extensions(check))


def record_number_choice(individual, user, check):
    """ "Pappret rättas" in the rabbit's change history (ADR-0017's table); the paper's number is not stored."""
    IndividualCommand.create(
        operation_id=uuid.uuid4(),
        request_id=uuid.uuid4(),
        command="UseStambokenNumber",
        individual=individual,
        actor=user.id,  # None for the report link, which signs with its access code
        access_code_id=getattr(user, "access_code_id", None),
        before={"paper_number": check["paper_number"]},
        after={"number": individual.number, "conflicts": sorted({c["kind"] for c in check["conflicts"]})},
    )
