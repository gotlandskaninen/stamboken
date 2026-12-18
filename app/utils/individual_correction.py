"""
A genebank manager's or an admin's correction of a registered rabbit (#484, step 4): a wrong place in its litter (a free
or former place, or a swap with a sibling), a number that does not follow its litter, and a wrong tattoo, written in
the note. One way in, POST /api/v2/individual/<id>/correction. The preview is the save, run and rolled back, so the
two never say different things; Spara sends the hash of the plan it showed (`expected`).
"""

import contextlib
import hashlib
import json
import logging
import uuid
from datetime import date, timedelta

from peewee import IntegrityError, OperationalError, fn
from psycopg2.errors import DeadlockDetected, LockNotAvailable

from utils import number_assets
from utils.certificate_lifecycle import CertState
from utils.data_access import (
    MIN_DAYS_BETWEEN_LITTERS,
    NearLitterMessage,
    ParentBirthMessage,
    _visible,
    update_breeding,
    validate_parent_roles,
)
from utils.database import DB_PROXY as DATABASE
from utils.database import (
    GENEBANK_MIXED_CODE,
    Breeding,
    Bunny,
    GenebankMixed,
    Herd,
    InboxDocument,
    Individual,
    IndividualCommand,
    IndividualFormerNumber,
    User,
    former_positions,
    lock_individuals,
    not_voided,
    set_audit_reason,
)
from utils.genebank_rule import genebank_refusal
from utils.herd_tracking import HerdTrackingError, require_reason
from utils.inbox import lock_item, note_registration_undone, registration_items
from utils.individual_commands import (
    MOVE_UNNUMBERED,
    EditDescription,
    IndividualRefused,
    MoveToLitter,
    RegisterLitter,
    certified,
    count_floor_refusal,
    execute,
    kits_alive_at_6_weeks,
    lock_mother_litters,
    open_mating,
    state_for,
)
from utils.individual_number_v2 import (
    LITTER_SIZE6W_ABOVE_BORN,
    NO_RELEASE,
    IndividualNumberConflict,
    LitterMoveRefused,
    ReleasedRabbit,
    RosterActionError,
    _apply_changes,
    _certificates,
    _check_number_conflicts,
    _get_litter_state,
    _held_elsewhere,
    _litter_position,
    birth_litter_number,
    check_litter_order,
    dealing_order,
    default_position,
    herd_year,
    litter_year,
    lock_herd_years,
    new_litter_number,
    parse_number,
    renumber_explanation,
    row_numbers,
    row_positions,
)
from utils.individual_policy import Role, allowed

KINDS = ("place", "follow", "tattoo", "litter", "parents")
CORRECTED = "Kaninen är rättad av genbanksansvarig."
FORBIDDEN = "Bara genbanksansvarig i kaninens genbank och administratören kan rätta kaninens nummer."
CHANGED = "Kaninen eller kullen ändrades medan du höll på. Här är det som gäller nu. Kontrollera och spara igen."
BUSY = "Någon annan sparar i kullen just nu. Försök igen om en stund."
ASSETS_NOT_MOVED = "Intyg eller foto kunde inte flyttas till det nya numret, så numret ändrades inte. Försök igen."
EAR_MAX = 40


class _Preview(Exception):
    """Rolls the preview's transaction back with what it would have written."""


class CorrectionGrant:
    """
    Role.CORRECTOR on a rabbit (individual_commands.Grant): for an admin, and for a manager of the rabbit's origin
    genebank, also when it is sold (#484 §4 Behörighet). Asked under the rabbit's lock; nobody else gets it, the
    owner and the caretaker neither. `mark`: the command log rows get the correction's mark (CORRECTED); `reason`:
    they get the correction's reason (#484 T5).
    """

    def __init__(self, mark=False, reason=None):
        self.mark, self.reason = mark, reason

    def roles(self, user, individual):
        corrects = user.is_admin or individual.origin_herd.genebank_id in (user.is_manager or [])
        return frozenset({Role.CORRECTOR}) if corrects else frozenset()

    def roles_in(self, user, herd):
        return frozenset()

    def record(self, ctx):
        C = IndividualCommand
        changes = {C.after: C.after.concat({"correction": True})} if self.mark else {}
        if self.reason:
            changes[C.reason] = self.reason
        if changes:
            C.update(changes).where(C.request_id == ctx.request_id).execute()


def _refuse(status, title, detail, **extra):
    raise RosterActionError(status, title, detail, **extra)


def _may_correct(user, rabbit):
    """The policy's answer for this rabbit (Role.CORRECTOR): its origin genebank's manager, or an admin."""
    return allowed("RenameIndividual", CorrectionGrant().roles(user, rabbit), state_for(rabbit))


def _hash(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def _label(rabbit):
    return f"{rabbit.name}, {rabbit.number}" if rabbit.name else rabbit.number


def _former_holder(litter_id, position, rabbit):
    """Who last had the former place, and until when, as the tile says it."""
    F = IndividualFormerNumber
    row = F.select().where(F.breeding_id == litter_id, F.position == position).order_by(F.id.desc()).first()
    if row is None:
        return None
    holder = row.individual
    return {
        "own": holder.id == rabbit.id,
        "number": holder.number,
        "name": holder.name,
        "until": row.until.date().isoformat(),
        "id": holder.id,  # for _hide_unseen, which takes it out
    }


def _hide_unseen(found, user):
    """
    A place taken by a rabbit the reader may not see (or held nowhere known) is blocked, without its details; a
    former place such a rabbit held stays as it is, without who held it.
    """
    for place in found:
        if place["kind"] == "sibling" and not _visible(Individual.get_by_id(place["sibling"]["id"]), user):
            place["kind"] = "blocked"
            del place["sibling"]
        if (former := place.get("former")) is not None:
            holder = Individual.get_by_id(former.pop("id"))
            if not former["own"] and not _visible(holder, user):
                former.update(number=None, name=None)


def places(litter, rabbit, released=NO_RELEASE):
    """
    The litter's places 1–9 and what holds each (§3's table): the rabbit's own, a sibling's, a row of the kullista
    without a rabbit, a number a voided rabbit or one in another litter holds (blocked), a former place, or free.
    `released`: a rabbit moving in, whose own number is no other's place.
    """
    herd = litter.breeding_herd_id.herd
    state = _get_litter_state(herd, litter, released)
    rows = {p for p in row_positions(litter, state, released).values() if p is not None}
    left = former_positions(litter.id)
    siblings = {}
    for kit in Individual.select().where(Individual.breeding == litter.id, not_voided()):
        if (position := _litter_position(kit.number, herd, litter)) is not None:
            siblings[position] = kit
    found = []
    for position in range(1, 10):
        number = f"{state['prefix']}{position}"
        kit = siblings.get(position)
        place = {"position": position, "number": number}
        if kit is not None and kit.id == rabbit.id:
            place["kind"] = "own"
        elif kit is not None:
            place.update(kind="sibling", sibling={"id": kit.id, "number": kit.number, "name": kit.name})
        elif position not in state["available_positions"]:
            place["kind"] = "blocked"
        elif position in rows:
            place["kind"] = "row"
        elif position in left:
            place.update(kind="former", former=_former_holder(litter.id, position, rabbit))
        else:
            place["kind"] = "free"
        found.append(place)
    order = dealing_order(litter, state, released)
    return found, order


OLD_ON_CERTIFICATE = {"number": "det gamla numret", "parents": "de gamla föräldrarna", "date": "det gamla datumet"}
OLD_ON_KITS = {"number": "det gamla numret", "parents": "de gamla mor- eller farföräldrarna"}


def _todo(rabbits, origin, what="number"):
    """
    What is left to do after the correction (§4 Intyg): no certificate is changed here. `what` the certificates show
    wrong: the number, or (Hela kullen with the numbers kept) the parents or the birth date.
    """
    lines = []
    for rabbit in rabbits:
        label = _label(rabbit)
        held = _certificates(rabbit.id)
        if held["digital"] and rabbit.digital_certificate is not None and rabbit.cert_state() != CertState.DIGITAL:
            lines.append(
                f"Digitalt intyg för {label}: intyget är utfärdat i gamla Stamboken och kan inte rättas här. "
                "Kontakta administratören."
            )
        elif held["digital"]:
            lines.append(
                f"Digitalt intyg för {label}: tryck Rätta intyget på kaninens sida. Till dess visar intyget "
                f"{OLD_ON_CERTIFICATE[what]}."
            )
        if held["paper"]:
            lines.append(f"Pappersintyg för {label}: stryk det som är fel och skriv det rätta bredvid.")
        if _held_elsewhere(rabbit.id, origin):
            lines.append(f"{label} finns i besättning {rabbit.current_herd.herd}. Den som har kaninen behöver få veta.")
        parent = (Breeding.mother == rabbit.id) | (Breeding.father == rabbit.id)
        kits = (
            Individual.select()
            .join(Breeding, on=(Individual.breeding == Breeding.id))
            .where(parent, not_voided(), certified())
        )
        if what in OLD_ON_KITS and (numbers := sorted(kit.number for kit in kits)):
            lines.append(f"{label} har ungarna {', '.join(numbers)}. Deras intyg visar {OLD_ON_KITS[what]}.")
    return lines


def _answer(user, rabbit, kind, position):
    """
    The choices, and with `position` the plan: what the save writes, every number, the kullista's rows, what is left
    to do and whether a reason is needed, with its hash. Refuses what the save would refuse.
    """
    litter = rabbit.breeding
    if litter is None or litter.birth_date is None:
        _refuse(409, "no_litter", "Kaninen ligger inte i en född kull. Det rättas med Fel kull.")
    herd = litter.breeding_herd_id
    about = _about(litter)
    if litter.litter_number is None:  # the litter rides along: the dialog explains the renumber that numbers it
        text = "Kullen saknar kullnummer. Ge kullen ett nummer först, så rättar du kaninen sedan."
        _refuse(409, "no_litter_number", text, litter=about)
    own = _litter_position(rabbit.number, herd.herd, litter)
    if kind == "place" and own is None:
        _refuse(409, "number_off_litter", "Numret hör inte till kullen. Välj Numret följer inte kullen.")
    if kind == "follow" and own is not None:
        _refuse(409, "number_follows", "Numret följer redan kullen. Välj Fel plats i kullen.")
    found, order = places(litter, rabbit)
    _hide_unseen(found, user)
    choosable = ("sibling", "former", "free") if kind == "place" else ("former", "free")
    for place in found:
        place["choosable"] = place["kind"] in choosable
        if place["kind"] == "sibling" and place["choosable"]:  # an old mixed litter: its own genebank corrects it
            place["choosable"] = _may_correct(user, Individual.get_by_id(place["sibling"]["id"]))
    answer = {
        "kind": kind,
        "rabbit": {"id": rabbit.id, "number": rabbit.number, "name": rabbit.name},
        "litter": about,
        "places": found,
        "suggested": None,
    }
    if kind == "follow":  # the same place in its litter when it is free, else the next one given out
        wanted = parsed[3] if (parsed := parse_number(rabbit.number)) else None  # unreadable: the next one
        free = [p["position"] for p in found if p["choosable"]]
        answer["suggested"] = wanted if wanted in free else next((p for p in order if p in free), None)
    if position is None:
        return answer, None
    place = next((p for p in found if p["position"] == position), None)
    if place is None or not place["choosable"]:
        _refuse(422, "place_not_choosable", _not_choosable(place, kind), field="position")
    sibling = Individual.get_by_id(place["sibling"]["id"]) if place["kind"] == "sibling" else None
    moved = [(rabbit, place["number"])] + ([(sibling, rabbit.number)] if sibling else [])
    plan = {
        "rabbit": {**answer["rabbit"], "new_number": place["number"]},
        "sibling": {"id": sibling.id, "number": sibling.number, "name": sibling.name, "new_number": rabbit.number}
        if sibling
        else None,
        "place": place,
        "parents": [litter.mother_id, litter.father_id],
        "rows": sorted(number for number in row_numbers(litter).values() if number),
        "todo": _todo([kit for kit, _ in moved], rabbit.origin_herd),
        "needs_reason": any(kit.current_herd.id not in user.effective_herd_ids() for kit, _ in moved),
    }
    plan["expected"] = _hash({**answer, **plan})
    answer["plan"] = plan
    change = {
        "breeding_id": litter.id,
        "old_litter_number": litter.litter_number,
        "new_litter_number": litter.litter_number,
        "individuals": [
            {
                "individual_id": kit.id,
                "old_number": kit.number,
                "new_number": number,
                "voided": False,
                "has_digital_certificate": kit.digital_certificate is not None,
                "has_paper_certificate": kit.certificate is not None,
            }
            for kit, number in moved
        ],
    }
    return answer, change


def _not_choosable(place, kind):
    if place is None:
        return "Välj en plats från 1 till 9."
    texts = {
        "own": f"Kaninen har redan plats {place['position']}.",
        "row": f"Plats {place['position']} hör till en unge i kullistan. Ska den byta plats med kaninen registrerar du "
        "den först.",
        "blocked": f"Numret {place['number']} finns redan på en annan kanin och kan inte väljas.",
        "sibling": f"Plats {place['position']} har ett syskon. Numret efter kullen byter aldrig med ett syskon."
        if kind == "follow"
        else f"Syskonet {place['number']} hör till en annan genbank, så dess nummer rättas inte här.",
    }
    return texts.get(place["kind"], f"Plats {place['position']} kan inte väljas.")


def _sibling_at(rabbit, position):
    """The sibling a swap to `position` names, read before any lock: its row is locked with the rabbit's."""
    litter = rabbit.breeding
    if position is None or litter is None or litter.litter_number is None or litter.birth_date is None:
        return None
    herd = litter.breeding_herd_id.herd
    for kit in Individual.select().where(Individual.breeding == litter.id, not_voided(), Individual.id != rabbit.id):
        if _litter_position(kit.number, herd, litter) == position:
            return kit.id
    return None


def _log(user, change, reason=None):
    """One RenameIndividual row per rabbit, marked as a correction: Registreringen answers CORRECTED after it."""
    request_id = uuid.uuid4()
    for moved in change["individuals"]:
        IndividualCommand.create(
            operation_id=uuid.uuid4(),
            request_id=request_id,
            command="RenameIndividual",
            individual=moved["individual_id"],
            actor=user.id,
            before={"number": moved["old_number"]},
            after={"number": moved["new_number"], "correction": True},
            reason=reason,
        )


def _reason(reason, required):
    """The reason, required when a corrected rabbit stands in a herd the user neither owns nor keeps (§2)."""
    if not required and not (isinstance(reason, str) and reason.strip()):
        return None
    try:
        return require_reason(reason)
    except HerdTrackingError as exc:
        raise RosterActionError(400, "reason_required", exc.detail, field="reason") from exc


def _busy(exc):
    """A lock not had in time (the preview's lock_timeout), or a deadlock PostgreSQL broke: try again."""
    return any(isinstance(e, (LockNotAvailable, DeadlockDetected)) for e in (exc, exc.__cause__, exc.__context__))


@number_assets.finishing
def correct(user, individual_id, body, *, confirm):
    """
    The correction: the choices without a place, the preview with one, and with `confirm` the save of the plan whose
    hash is `expected`. Lock order (§4): the rabbits' inbox items, the herd's year of litters, the rabbits; then the
    plan again, and a 409 with the new plan when it is not the one the locks were chosen for or the one shown.
    """
    kind, position = body.get("kind"), body.get("position")
    if kind not in KINDS:
        _refuse(400, "Bad Request", "Välj vad som är fel.", field="kind")
    if position is not None and (type(position) is not int or not 1 <= position <= 9):
        _refuse(400, "Bad Request", "Välj en plats från 1 till 9.", field="position")
    try:
        if kind == "tattoo":
            return _tattoo(user, individual_id, body, confirm)
        if kind in ("litter", "parents"):
            return _family_correction(user, individual_id, kind, position, body, confirm)
        return _number(user, individual_id, kind, position, body, confirm)
    except _Preview as preview:
        return preview.args[0]
    except IndividualRefused as exc:  # the commands' own refusals: nothing is written
        envelope = exc.envelope
        if envelope.get("code") == GENEBANK_MIXED_CODE:
            _refuse(409, "Conflict", envelope["message"], code=GENEBANK_MIXED_CODE)
        extra = {"code": envelope["code"]} if "code" in envelope else {}
        if len(getattr(exc, "errors", [])) > 1:  # the dialog lists them
            extra["errors"] = exc.errors
        _refuse(409, "refused", str(exc), **extra)
    except HerdTrackingError as exc:
        _refuse(exc.status, exc.title, exc.detail)
    except GenebankMixed as exc:
        _refuse(409, "Conflict", str(exc), code=GENEBANK_MIXED_CODE)
    except IntegrityError as exc:  # a litter written meanwhile with the same parents and date, or number
        logging.warning("Correction of %s refused: %s", individual_id, exc)
        _refuse(409, "changed", CHANGED)
    except number_assets.AssetMoveError:
        logging.exception("Correction of %s rolled back: a certificate/photo could not be staged", individual_id)
        _refuse(503, "Service Unavailable", ASSETS_NOT_MOVED)
    except OperationalError as exc:
        if not _busy(exc):
            raise
        _refuse(409, "busy", BUSY)


def _number(user, individual_id, kind, position, body, confirm):
    with DATABASE.atomic():
        if not confirm:  # a preview never waits long behind another write
            DATABASE.execute_sql("SET LOCAL lock_timeout = '2s'")
        seen = Individual.get_or_none(Individual.id == individual_id)
        if seen is None or seen.voided or seen.current_herd is None:  # held nowhere known: not seen (_visible)
            _refuse(404, "Not Found", "Kaninen finns inte.")
        if not _may_correct(user, seen):  # before any lock; asked again under it
            _refuse(403, "Forbidden", FORBIDDEN)
        ids = {seen.id} | ({sibling} if (sibling := _sibling_at(seen, position)) else set())
        for item_id in sorted(set().union(*(registration_items(i) for i in ids))):
            lock_item(item_id)
        litter = seen.breeding
        if litter is not None and (year := litter_year(litter)) is not None:
            lock_herd_years({(litter.breeding_herd_id_id, year)}, also=litter.id)
        lock_individuals(ids)
        rabbit, user = Individual.get_by_id(individual_id), User.get_by_id(user.id)
        if rabbit.voided:
            _refuse(404, "Not Found", "Kaninen finns inte.")
        if not _may_correct(user, rabbit):
            _refuse(403, "Forbidden", FORBIDDEN)
        if rabbit.breeding_id != seen.breeding_id:
            _refuse(409, "changed", CHANGED)
        answer, change = _answer(user, rabbit, kind, position)
        if change is None:
            raise _Preview(answer)
        plan = answer["plan"]
        unlocked = plan["sibling"] and plan["sibling"]["id"] not in ids  # the locks were chosen for another plan
        if unlocked or (confirm and body.get("expected") != plan["expected"]):
            _refuse(409, "changed", CHANGED, answer=answer)
        note = _reason(body.get("reason"), confirm and plan["needs_reason"])
        set_audit_reason(note)
        try:
            _check_number_conflicts([change])
        except IndividualNumberConflict:
            _refuse(409, "changed", CHANGED, answer=answer)
        renamed = [i["individual_id"] for i in change["individuals"]]  # their papers show the old numbers (#556)
        if confirm:
            _apply_changes([change])
            _log(user, change)
            _paper_checks(renamed, user)
            return answer
        with number_assets.trial():
            _apply_changes([change])
            _log(user, change)
            _paper_checks(renamed, user)
        raise _Preview(answer)


def _tattoo(user, individual_id, body, confirm):
    """
    'Kaninen är feltatuerad': the number stays, and the note says what the ear says (EditDescription). Spara sends the
    preview's `expected`, the hash of the line and the notes it was added to; the line already last is not added again.
    """
    ear = body.get("ear")
    ear = ear.strip() if isinstance(ear, str) else ""
    if not ear or len(ear) > EAR_MAX:
        _refuse(400, "Bad Request", "Skriv vad som står i örat.", field="ear")
    if (seen := Individual.get_or_none(Individual.id == individual_id)) and seen.current_herd is None:
        _refuse(404, "Not Found", "Kaninen finns inte.")  # held nowhere known: not seen (_visible), as in _number
    written = {}

    def translate(ctx):
        if not ctx.granted:  # the owner may edit the note, but not through the correction
            raise IndividualRefused("Forbidden")
        if ctx.individual.voided:  # its registration was undone: nothing about it is answered
            raise IndividualRefused("Individual not found")
        line = f"Feltatuerad: i örat står {ear}. Rätt nummer är {ctx.individual.number}."
        notes = ctx.individual.notes or ""
        if notes.endswith(line):  # a retry of a save that went through
            written.update(note=line, expected=None)
            return []
        new = f"{notes}\n{line}" if notes else line
        written.update(note=line, expected=_hash([line, notes]))
        if confirm and body.get("expected") != written["expected"]:
            _refuse(409, "changed", CHANGED, answer={"kind": "tattoo", **written})  # the line, not the notes
        return [EditDescription({"notes": new})]

    with DATABASE.atomic():
        if not confirm:
            DATABASE.execute_sql("SET LOCAL lock_timeout = '2s'")
        try:
            rabbit = execute(user, individual_id, translate, grant=CorrectionGrant())
        except IndividualRefused as exc:
            if str(exc) == "Forbidden":
                _refuse(403, "Forbidden", FORBIDDEN)
            if str(exc) == "Individual not found":
                _refuse(404, "Not Found", "Kaninen finns inte.")
            _refuse(400, "Bad Request", str(exc))
        answer = {"kind": "tattoo", "note": written["note"], "notes": rabbit.notes, "expected": written["expected"]}
        if not confirm:
            raise _Preview(answer)
    return answer


def corrected_since(individual_id, post_id):
    """A correction wrote the rabbit's number after its last registration post (`post_id`), Registreringen's answer."""
    return (
        IndividualCommand.select()
        .where(
            IndividualCommand.individual == individual_id,
            IndividualCommand.id > post_id,
            IndividualCommand.after["correction"] == "true",
        )
        .exists()
    )


# --- Fel kull and Hela kullen (#484 step 5) ---------------------------------------------------------------------

PARENT_UNKNOWN = {"mother": "Välj mor i listan.", "father": "Välj far i listan."}
NO_DATE = "Skriv födelsedatum som ÅÅÅÅ-MM-DD."
FUTURE = "Datumet ligger i framtiden."
ALREADY_THERE = "{name} ligger redan i den kullen."
OTHER_HERD = (
    "Kullen finns i besättning {herd}, men kaninen är född i {own}. Det är ett byte av ursprungsbesättning, som "
    "inte görs här."
)
BOTH_PARENTS = "Kullen finns inte i Stamboken. Välj både mor och far, så skapas den."
NEAR_SAME = "Samma föräldrar har en kull född {date}. Det är troligen den kullen: två kullar så nära varandra går inte."
NEAR_OTHER = (
    "Modern har en annan kull född {date}, med {father}. Två kullar så nära varandra går inte. Gäller felet hela den "
    "kullen? Rätta den då med Hela kullen har fel uppgifter, från en av kaninerna i den."
)
NEAR_OWN = (
    "Kaninens kull, född {date}, har {father}. Två kullar så nära varandra går inte. Gäller felet hela kullen? Rätta "
    "den då med Hela kullen har fel uppgifter."
)
CHOOSE = "Flera kullar har de föräldrarna och det datumet. Välj en av dem."
NO_SIZE = "Skriv hur många ungar som föddes."
MAX_SIZE = 30  # above the warning for more than 12 born; the column takes no more than an int
SIZE_RANGE = f"Antal födda kan vara från 1 till {MAX_SIZE}."
NO_SIZE6W = "Kullen saknar antal vid 6 veckor. Skriv hur många som levde vid 6 veckor."
ALIVE_WITH_RABBIT = (
    "Antal levande vid 6 veckor måste vara minst {least}. Så många av kullens registrerade ungar levde då, kaninen "
    "medräknad."
)
NOTHING_CHANGED = "Inget är ändrat än. Ändra mor, far eller datum."
TWIN = (
    "Kull {number} har redan de föräldrarna och det datumet. Är det samma kull? Flytta då kaninerna dit en i taget, "
    "med Kaninen ligger i fel kull."
)
ROW_NUMBERS_KEPT = (
    "Kaninen kan inte ta en öppen rad i kullen, eftersom raden den lämnar eller de öppna raderna i dess kull då skulle "
    "få andra nummer. Välj en ledig plats, så följer raden med kaninen."
)
WHOLE_UNNUMBERED = (
    "Kullen saknar kullnummer, så kaninernas nummer kan inte flyttas till {year}. Ge kullen ett nummer först, och "
    "rätta sedan datumet här."
)
PARENT_BORN_AFTER = "{number} är {role} i en kull {event} {day}. En förälder kan inte vara född efter sin kull."
LEFT_EMPTY = (
    "Kullen som kaninen lämnar, född {date}, har inga kaniner kvar. Skapades den av misstag kan du ta bort den under "
    "Kullar och parningar."
)


def _person(rabbit):
    return {"id": rabbit.id, "number": rabbit.number, "name": rabbit.name} if rabbit is not None else None


def _about(litter):
    if litter is None:
        return None
    born = litter.birth_date
    return {
        "id": litter.id,
        "herd": litter.breeding_herd_id.herd,
        "litter_number": litter.litter_number,
        "birth_date": born.isoformat() if born else None,
        "year": born.year if born else None,
        # what Fel kull and Hela kullen start from
        "mother": _person(litter.mother) if litter.mother_id else None,
        "father": _person(litter.father) if litter.father_id else None,
    }


def _count(body, key, message, *, low=1, high=None):
    value = body.get(key)
    if value is None:
        return None
    if type(value) is not int or value < low or (high is not None and value > high):
        _refuse(400, "Bad Request", message, field=key)
    return value


def _family(body, litter, herd):
    """
    Mother, father and birth date as the body names them, parents by id or individual number (null: unknown); a key
    left out is the rabbit's litter's own. The parents are read and checked: not voided, not of the other genebank,
    of their sex.
    """
    family = {}
    for role in ("mother", "father"):
        value = body[role] if role in body else (getattr(litter, f"{role}_id") if litter else None)
        if value is not None and type(value) is not int and not isinstance(value, str):
            _refuse(400, "Bad Request", PARENT_UNKNOWN[role], field=role)
        by = Individual.id == value if type(value) is int else Individual.number == str(value).strip().upper()
        row = Individual.get_or_none(by) if value is not None else None
        if value is not None and (row is None or row.voided):
            _refuse(422, "Unprocessable Entity", PARENT_UNKNOWN[role], field=role)
        family[role] = row
    born = body.get("birth_date", litter.birth_date.isoformat() if litter and litter.birth_date else None)
    try:
        family["birth_date"] = date.fromisoformat(born) if isinstance(born, str) else None
    except ValueError:
        family["birth_date"] = None
    if family["birth_date"] is None:
        _refuse(400, "Bad Request", NO_DATE, field="birth_date")
    if family["birth_date"] > date.today():
        _refuse(400, "Bad Request", FUTURE, field="birth_date")
    if text := genebank_refusal(herd, family["mother"], family["father"]):
        _refuse(409, "Conflict", text, code=GENEBANK_MIXED_CODE)
    if errors := validate_parent_roles(family["mother"], family["father"]):
        _refuse(422, "Unprocessable Entity", errors[0])
    return family


def _ids(family):
    return tuple(getattr(family[role], "id", None) for role in ("mother", "father"))


def _same(family):
    mother, father = _ids(family)

    def named(field, value):
        return field == value if value is not None else field.is_null()

    return (
        named(Breeding.mother, mother) & named(Breeding.father, father) & (Breeding.birth_date == family["birth_date"])
    )


def _find(rabbit, family, chosen):
    """
    Hitta kullen (§4), in the rabbit's origin herd: ("existing", litter), ("mating", the open mating that gets the
    birth), ("new", None), or ("choose", litters) when more than one fits and none is chosen. Refuses the litter the
    rabbit is in, one in another herd, a litter that needs both parents, and a mother's other litter too close.
    """
    herd = rabbit.origin_herd
    found = list(Breeding.select().where(_same(family), Breeding.breeding_herd_id == herd).order_by(Breeding.id))
    if len(found) > 1:
        if (pick := next((litter for litter in found if litter.id == chosen), None)) is None:
            return "choose", found
        found = [pick]
    if found:
        if found[0].id == rabbit.breeding_id:
            _refuse(409, "same_litter", ALREADY_THERE.format(name=_label(rabbit)))
        return "existing", found[0]
    others = Breeding.select().join(Herd, on=(Breeding.breeding_herd_id == Herd.id))
    elsewhere = others.where(_same(family), Herd.genebank == herd.genebank_id).first()
    if elsewhere is not None:
        _refuse(409, "other_herd", OTHER_HERD.format(herd=elsewhere.breeding_herd_id.herd, own=herd.herd))
    mother, father = _ids(family)
    if mother is None or father is None:
        _refuse(409, "parents_needed", BOTH_PARENTS)
    born, window = family["birth_date"], timedelta(days=MIN_DAYS_BETWEEN_LITTERS - 1)
    close = Breeding.select().where(
        (Breeding.mother == mother) & Breeding.birth_date.between(born - window, born + window)
    )
    if (near := min(close, key=lambda litter: abs((litter.birth_date - born).days), default=None)) is not None:
        day = near.birth_date.isoformat()
        named = f"{near.father.number} som far" if near.father_id else "okänd far"
        if near.id == rabbit.breeding_id:  # its own litter: the whole litter's date or father, from here
            _refuse(409, "near_own_litter", NEAR_OWN.format(date=day, father=named))
        if near.father_id == father:
            _refuse(409, "near_litter", NEAR_SAME.format(date=day), use_date=day)
        _refuse(409, "near_other_father", NEAR_OTHER.format(date=day, father=named), litter=_about(near))
    mating = open_mating(herd, mother, father, born)
    return ("mating", mating) if mating is not None else ("new", None)


def _explained(user, herd, born, **litter):
    """renumber_explanation, or 409 with why Numrera om cannot move an unnumbered litter's rabbits, as breeding_v2."""
    try:
        return renumber_explanation(user, herd, born, **litter)
    except LitterMoveRefused as exc:
        _refuse(409, "Conflict", str(exc))


def _renumber_needed(user, herd, how, target, family, size):
    """§4 punkt 5: the litter needs a number that is taken; explained as Numrera om would change it, nothing written."""
    born = family["birth_date"]
    if how == "existing" and target.litter_number is not None:
        return
    if how == "existing":  # one without rabbits, or with voided ones only: the number it would get now
        number = new_litter_number(herd, born, lock=False, exclude=target.id)
    else:
        number = birth_litter_number(herd, born, lock=False, mating=target)
    if number is not None and check_litter_order(herd, born.year, allow_gaps=True)["consistent"]:
        return
    mother, father = _ids(family)
    explanation = _explained(
        user,
        herd,
        born,
        litter=target if how == "existing" else None,
        mating=target if how == "mating" else None,
        mother_id=mother,
        father_id=father,
        size=size,
    )
    _refuse(409, "renumber_needed", explanation["title"], explanation=explanation)


def _family_correction(user, individual_id, kind, position, body, confirm):
    """
    Fel kull (`litter`): the rabbit to the litter its mother, father and birth date name, found, given to the open
    mating or created, with a place there. Hela kullen (`parents`): the rabbit's litter gets that mother, father and
    birth date. Lock order (§4): the inbox items, the mothers' litters, the herds' years and the litter rows, then
    the rabbits; the plan is read again under them and saved only as it was shown (`expected`).
    """
    with DATABASE.atomic():
        if not confirm:  # a preview never waits long behind another write
            DATABASE.execute_sql("SET LOCAL lock_timeout = '2s'")
        seen = Individual.get_or_none(Individual.id == individual_id)
        if seen is None or seen.voided or seen.current_herd is None:  # held nowhere known: not seen (_visible)
            _refuse(404, "Not Found", "Kaninen finns inte.")
        if not _may_correct(user, seen):  # before any lock; asked again under it
            _refuse(403, "Forbidden", FORBIDDEN)
        old = seen.breeding
        if kind == "parents" and (old is None or old.birth_date is None):
            _refuse(409, "no_litter", "Kaninen ligger inte i en född kull. Det rättas med Fel kull.")
        family = _family(body, old, seen.origin_herd)
        how, target = _find(seen, family, body.get("litter_id")) if kind == "litter" else ("whole", old)
        kits = [k.id for k in Individual.select().where(Individual.breeding == old.id)] if kind == "parents" else []
        rabbits = {seen.id, *kits}
        for item_id in sorted(set().union(*(registration_items(i) for i in rabbits))):
            lock_item(item_id)
        new_parents = set(_ids(family)) - {None}
        for mother_id in sorted({m for m in (old.mother_id if old else None, _ids(family)[0]) if m}):
            lock_mother_litters(mother_id)
        one = target if how in ("existing", "mating") else None  # "choose": nothing is written
        rows = {litter.id for litter in (old, one) if litter is not None}
        if family["mother"] is not None:
            rows |= {family["mother"].breeding_id} - {None}  # RegisterLitter runs on her: her litter, then her
        home = old.breeding_herd_id_id if kind == "parents" else seen.origin_herd_id  # where the litter will be
        years = {(home, family["birth_date"].year)}
        years |= {(litter.breeding_herd_id_id, litter_year(litter)) for litter in (old, one) if litter is not None}
        lock_herd_years({y for y in years if y[1] is not None}, also=sorted(rows))
        lock_individuals(rabbits | new_parents | ({old.mother_id, old.father_id} - {None} if old else set()))
        rabbit, user = Individual.get_by_id(individual_id), User.get_by_id(user.id)
        if rabbit.voided:
            _refuse(404, "Not Found", "Kaninen finns inte.")
        if not _may_correct(user, rabbit):
            _refuse(403, "Forbidden", FORBIDDEN)
        locked_ids = _ids(family)
        family = _family(body, rabbit.breeding, rabbit.origin_herd)  # the parents as they are now
        # The litter found again under the locks, read afresh (a count or number saved meanwhile); another litter,
        # or another mother than the one locked first (update_breeding locks the litter's own again), is a change
        now = _find(rabbit, family, body.get("litter_id")) if kind == "litter" else ("whole", rabbit.breeding)
        mother = rabbit.breeding.mother_id if rabbit.breeding else None
        if (
            rabbit.breeding_id != seen.breeding_id
            or (now[0], _litter_ids(now[1])) != (how, _litter_ids(target))
            or _ids(family) != locked_ids
            or mother != (old.mother_id if old else None)
        ):
            _refuse(409, "changed", CHANGED)
        how, target = now
        if kind == "parents":
            return _whole(user, rabbit, family, body, confirm)
        return _move(user, rabbit, family, how, target, position, body, confirm)


def _litter_ids(found):
    """The litters _find answered, by id: a model compares by its key alone, a list by its models."""
    return [litter.id for litter in found] if isinstance(found, list) else getattr(found, "id", None)


def _paper_checks(ids, user):
    """A paper marked as checked shows the old litter now: the mark goes, as in #556 (_invalidate_paper_checks)."""
    for kit_id in ids:
        InboxDocument.update(verified_at=None, verified_by=None).where(
            InboxDocument.individual == kit_id, InboxDocument.doc_type == "intyg"
        ).execute()
        note_registration_undone(kit_id, user, "kanin_rattad")


def _run(confirm):
    """The save, or in the preview the same writes with no file copied (number_assets' trial)."""
    return contextlib.nullcontext() if confirm else number_assets.trial()


def _guard():
    """The genebank rule's deferred check now: the preview never reaches the commit (#484 §4)."""
    DATABASE.execute_sql("SET CONSTRAINTS genebank_guard_ins, genebank_guard_upd IMMEDIATE")


def _family_of(family):
    return {
        "mother": _person(family["mother"]),
        "father": _person(family["father"]),
        "birth_date": family["birth_date"].isoformat(),
    }


def _move(user, rabbit, family, how, target, position, body, confirm):
    """Fel kull, under _family_correction's locks: the litter given its birth or created, then the place there."""
    herd, old, born = rabbit.origin_herd, rabbit.breeding, family["birth_date"]
    answer = {"kind": "litter", "rabbit": _person(rabbit), "litter": _about(old), "family": _family_of(family)}
    answer["how"] = how
    if how == "choose":
        answer["litters"] = [
            {
                **_about(litter),
                "kits": Individual.select().where(Individual.breeding == litter.id, not_voided()).count(),
            }
            for litter in target
        ]
        if confirm:
            _refuse(422, "choose", CHOOSE, field="litter_id", answer=answer)
        raise _Preview(answer)
    if born != getattr(old, "birth_date", None) and (text := _parent_born_after([rabbit], born)):
        _refuse(422, "Unprocessable Entity", text, errors=[text])
    if how == "existing" and target.litter_number is None and not_numbered_alone(target):
        _refuse(409, "no_litter_number", MOVE_UNNUMBERED, litter=_about(target))
    creating = how in ("new", "mating")
    size = _count(body, "litter_size", SIZE_RANGE, high=MAX_SIZE) if creating else None
    born_count = size if creating else target.litter_size  # alive at 6 weeks is never more than born
    answer["target"] = {
        "id": target.id if how == "existing" else None,
        "litter_number": target.litter_number if how == "existing" else None,
        "birth_date": born.isoformat(),
        "litter_size": target.litter_size if how == "existing" else size,
        "kits": Individual.select().where(Individual.breeding == target.id, not_voided()).count()
        if how == "existing"
        else 0,
        "mating_date": target.breed_date.isoformat() if how == "mating" else None,
    }
    # a count the litter has is never written here: the one sent is not read, and the plan shows the litter's
    asks6w = creating or target.litter_size6w is None
    try:
        size6w = (
            _count(body, "litter_size6w", LITTER_SIZE6W_ABOVE_BORN, low=0, high=born_count or 9) if asks6w else None
        )
        if how == "existing" and target.litter_size6w is None and size6w is not None:  # its kits alive then, at least
            alive = rabbit.death_date is None or rabbit.death_date >= target.birth_date + timedelta(weeks=6)
            if alive and size6w < (least := kits_alive_at_6_weeks(target) + 1):  # and the rabbit (MOVE_ALIVE_6W)
                _refuse(422, "Unprocessable Entity", ALIVE_WITH_RABBIT.format(least=least), field="litter_size6w")
            if text := count_floor_refusal(target, alive_6w=size6w):
                _refuse(422, "Unprocessable Entity", text, field="litter_size6w")
    except RosterActionError as exc:
        # Spara with the count its plan was made for: the litter changed since (its count born, say), so a new count
        if not (confirm and how == "existing" and exc.extra.get("field") == "litter_size6w"):
            raise
        answer["missing"] = ["litter_size6w"]
        _refuse(409, "changed", f"{CHANGED} {exc.detail}", field="litter_size6w", answer=answer)
    _renumber_needed(user, herd, how, target, family, size)
    missing = ["litter_size"] if creating and size is None else []
    if how == "existing" and target.litter_size6w is None and size6w is None:
        missing.append("litter_size6w")
    if missing:
        answer["missing"] = missing
        if confirm:
            _refuse(422, "missing", NO_SIZE if creating and size is None else NO_SIZE6W, field=missing[0])
        raise _Preview(answer)
    needs_reason = rabbit.current_herd.id not in user.effective_herd_ids()
    note = _reason(body.get("reason"), confirm and needs_reason)
    set_audit_reason(note)
    written = creating or (how == "existing" and target.litter_size6w is None)  # the counts this correction writes
    with _run(confirm):
        if creating:
            mother, father = family["mother"], family["father"]
            mating = target.id if how == "mating" else None
            command = RegisterLitter(father.id, born, size, size6w, herd.herd, born.year, mating)
            execute(
                user,
                mother.id,
                lambda ctx: [command],
                lock_also=(father.id,),
                target_breeding=mating,
                litter_birth_date=born,
                grant=CorrectionGrant(reason=note),
            )
            target = Breeding.get(
                Breeding.mother == mother.id, Breeding.father == father.id, Breeding.birth_date == born
            )
        if target.litter_number is None:  # one that fits: _renumber_needed said so under the year's lock
            number = new_litter_number(herd, born, lock=False, exclude=target.id)
            Breeding.update(litter_number=number).where(Breeding.id == target.id).execute()
        if how == "existing" and target.litter_size6w is None:  # the dialog asked for it (§4)
            Breeding.update(litter_size6w=size6w, litter_size6w_preliminary=False).where(
                Breeding.id == target.id
            ).execute()
        target = Breeding.get_by_id(target.id)
        answer["target"]["litter_number"] = target.litter_number
        # a number of this litter the rabbit already bears is its place there, dealt last: the open rows keep theirs
        mine = _litter_position(rabbit.number, herd.herd, target)
        released = ReleasedRabbit(id=rabbit.id, place=(target.id, mine) if mine is not None else None)
        found, order = places(target, rabbit, released)
        _hide_unseen(found, user)
        state = _get_litter_state(herd.herd, target, released)
        rows = {p: Bunny.get_by_id(b) for b, p in row_positions(target, state, released).items() if p is not None}
        # as MoveToLitter checks it: a new kit for a free place, an open row taken, and the row it leaves (§4)
        room = MoveToLitter(target.id).refusal(rabbit, target)
        leaves_open = _row_left_open(rabbit, old)
        blocked = []  # why an open row cannot be taken: the 6-week count, say, which more born would not mend
        for place in found:
            row = rows.get(place["position"]) if place["kind"] == "row" else None
            if row is not None:  # which kit of the kullista, and its fate: Fortsätt and Spara name them back
                place.update(row=row.id, fate=row.fate)
            if place["kind"] in ("free", "former"):
                place["choosable"] = room is None
            else:
                why = MoveToLitter(target.id, row.id).refusal(rabbit, target) if row is not None else None
                place["choosable"] = row is not None and leaves_open and why is None
                if why is not None and row.fate == "undecided":
                    blocked.append(why)
        if room is not None and any(p.get("row") and p["choosable"] for p in found):  # an open row is the way in
            room = MoveToLitter(target.id).refusal(rabbit, target, open_row=True)
        answer["notes"] = [room] if room else []
        if not leaves_open and rows:
            answer["notes"].append(ROW_NUMBERS_KEPT)
        free = [p["position"] for p in found if p["choosable"]]
        wanted = default_position(target, state, released)
        answer["places"] = found
        answer["suggested"] = wanted if wanted in free else next((p for p in order if p in free), None)
        place = next((p for p in found if p["position"] == position), None) if position is not None else None
        # a place chosen before (Fortsätt with its row, or Spara) that cannot be had now: the places as they are now
        if place is not None and (confirm or body.get("row") is not None):
            if not place["choosable"] or body.get("row") != place.get("row"):
                _refuse(409, "changed", CHANGED, answer=answer)
        if room is not None and not free:  # the open row's own reason first: it is the way in once that is mended
            _refuse(409, "refused", blocked[0] if blocked else room)
        if position is None:
            raise _Preview(answer)
        if place is None or not place["choosable"]:
            # the plan saved, or the row chosen, was made for it: it changed since
            if place is not None and (confirm or body.get("row") is not None):
                _refuse(409, "changed", CHANGED, answer=answer)
            _refuse(422, "place_not_choosable", _not_choosable(place, "follow"), field="position")
        if body.get("row") != place.get("row"):  # another kit of the kullista at the place since it was chosen
            _refuse(409, "changed", CHANGED, answer=answer)
        row = rows.get(position) if place["kind"] == "row" else None
        todo = _todo([rabbit], rabbit.origin_herd)
        kits = Individual.select().where(Individual.breeding == getattr(old, "id", None), not_voided())
        if old is not None and not kits.where(Individual.id != rabbit.id).exists():
            todo.append(LEFT_EMPTY.format(date=old.birth_date.isoformat() if old.birth_date else "okänt"))
        plan = {
            "rabbit": {**_person(rabbit), "new_number": place["number"]},
            "place": place,
            "row": row is not None,
            "parents": [getattr(family[role], "id", None) for role in ("mother", "father")],
            # the litter's counts after the save, read under the locks: one saved meanwhile makes another plan
            "counts": {
                "litter_size": target.litter_size,
                "litter_size6w": target.litter_size6w,
                "written": written,
            },
            "todo": todo,
            "needs_reason": needs_reason,
        }
        # the open row's id too: two rows swapped in the kullista show the same places but are other kits
        plan["expected"] = _hash({**answer, **plan, "row_id": getattr(row, "id", None)})
        answer["plan"] = plan
        if confirm and body.get("expected") != plan["expected"]:
            _refuse(409, "changed", CHANGED, answer=answer)
        if rabbit.number != place["number"]:  # the number of its new place first, then the litter (§4)
            change = {
                "breeding_id": old.id if old is not None else None,
                "old_litter_number": None,
                "new_litter_number": None,
                "individuals": [
                    {
                        "individual_id": rabbit.id,
                        "old_number": rabbit.number,
                        "new_number": place["number"],
                        "voided": False,
                        "has_digital_certificate": rabbit.digital_certificate is not None,
                        "has_paper_certificate": rabbit.certificate is not None,
                    }
                ],
            }
            try:
                _check_number_conflicts([change])
            except IndividualNumberConflict:
                _refuse(409, "changed", CHANGED, answer=answer)
            _apply_changes([change])
            _log(user, change, note)
        command = MoveToLitter(target.id, row.id if row is not None else None)
        grant = CorrectionGrant(mark=True, reason=note)
        execute(user, rabbit.id, lambda ctx: [command], target_breeding=target.id, grant=grant)
        _paper_checks([rabbit.id], user)  # another litter: its date, parents or the rabbit's number
        _guard()
    if not confirm:
        raise _Preview(answer)
    return answer


def _row_left_open(rabbit, old):
    """
    Whether the rabbit may take an open row: its own row is then left open in `old` (MoveToLitter._take_row), and
    must show the rabbit's number there (when it is one of that litter's) while every open row keeps its own (#556).
    Read before the rename, with the rabbit released as the move leaves it. A row in a third litter is never opened.
    """
    own = Bunny.get_or_none(Bunny.individual == rabbit.id)
    if own is None:
        return True
    if old is None or own.breeding_id != old.id:
        return False
    if old.litter_number is None or old.birth_date is None:  # its rows show no numbers
        return True
    after = row_positions(old, None, ReleasedRabbit(id=rabbit.id))
    place = _litter_position(rabbit.number, old.breeding_herd_id.herd, old)
    kept = all(after.get(row) == position for row, position in row_positions(old).items())
    return kept and (place is None or after.get(own.id) == place)


def _shown_wrong(kits, after, parents):
    """What the kits' certificates show wrong after Hela kullen: their numbers, else their parents, else the date."""
    if any(after[kit.id] != kit.number for kit in kits):
        return "number"
    return "parents" if parents else "date"


def _parent_born_after(rabbits, born):
    """
    Why `rabbits` cannot be born on `born`: one is the mother or father of a litter mated or born before it (a parent
    born after its own litter, which update_breeding checks only for the litter's own parents). None when none is.
    """
    ids = [rabbit.id for rabbit in rabbits]
    for litter in Breeding.select().where(Breeding.mother.in_(ids) | Breeding.father.in_(ids)).order_by(Breeding.id):
        for event, day in (("parad", litter.breed_date), ("född", litter.birth_date)):
            if day is not None and day < born:
                role, parent = ("mor", litter.mother) if litter.mother_id in ids else ("far", litter.father)
                return PARENT_BORN_AFTER.format(number=parent.number, role=role, event=event, day=day.isoformat())
    return None


def _out_of_order(herd, year):
    """
    The pairs of `herd`'s numbered litters of `year` whose numbers are not in their birth order (a gap is allowed):
    one flagged litter can hide a new inversion (1,3,2,4 to 1,3,4,2), a pair cannot.
    """
    born = fn.COALESCE(Breeding.birth_date, Breeding.breed_date + 30)  # check_litter_order's order
    numbered = herd_year(herd, year).where(Breeding.litter_number.is_null(False)).order_by(born, Breeding.id)
    litters = [(litter.id, litter.litter_number) for litter in numbered]
    return {(a, b) for i, (a, n) in enumerate(litters) for b, m in litters[i + 1 :] if n >= m}


def _order_kept(user, litter, born, before):
    """
    Hela kullen's new date, saved in the transaction: the year it is born in gets no litter out of birth order that
    `before` (_out_of_order read before the save) did not have (one taken out of a year leaves a gap, which the order
    allows), or 409 with what Numrera om would change (punkt 5). The way there changes the date under Kullar och
    parningar first, since the correction saves nothing.
    """
    herd = litter.breeding_herd_id
    if _out_of_order(herd, born.year) <= before:
        return
    explanation = _explained(user, herd, born, litter=Breeding.get_by_id(litter.id))
    explanation["link"] = {
        "herd": herd.herd,
        "year": born.year,
        "breeding": litter.id,
        "from_date": litter.birth_date.isoformat(),
        "birth_date": born.isoformat(),
    }
    _refuse(409, "renumber_needed", explanation["title"], explanation=explanation)


def not_numbered_alone(litter):
    """A litter without a number that has registered rabbits: the kullista gives it one first (§4 MoveToLitter)."""
    return Individual.select().where(Individual.breeding == litter.id, not_voided()).exists()


def _whole(user, rabbit, family, body, confirm):
    """
    Hela kullen, under _family_correction's locks: the litter's mother, father and birth date through
    update_breeding, with the parents by id (null: unknown). Its warnings for old dates are shown and the correction
    saves; a new year gives the litter its next number there and every rabbit a new number, as the kullista does.
    """
    litter = rabbit.breeding
    # every rabbit of the litter is corrected, voided ones too (a new year renames them): none of another genebank
    every = Individual.select().where(Individual.breeding == litter.id)
    if any(not CorrectionGrant().roles(user, kit) for kit in every):
        _refuse(403, "Forbidden", FORBIDDEN)
    mother, father = _ids(family)
    born = family["birth_date"]
    if (mother, father, born) == (litter.mother_id, litter.father_id, litter.birth_date):
        _refuse(409, "nothing_changed", NOTHING_CHANGED)
    twin = Breeding.select().where(
        _same(family), Breeding.id != litter.id, Breeding.breeding_herd_id == litter.breeding_herd_id
    )
    if (other := twin.first()) is not None:
        _refuse(409, "twin", TWIN.format(number=other.litter_number or "utan nummer"))
    if born != litter.birth_date and (text := _parent_born_after(every, born)):
        _refuse(422, "Unprocessable Entity", text, errors=[text])
    if litter.litter_number is None and born.year != litter.birth_date.year:  # the year digits only: another series
        _refuse(409, "no_litter_number", WHOLE_UNNUMBERED.format(year=born.year), litter=_about(litter))
    kits = list(Individual.select().where(Individual.breeding == litter.id, not_voided()).order_by(Individual.id))
    needs_reason = any(getattr(kit.current_herd, "id", None) not in user.effective_herd_ids() for kit in kits)
    answer = {"kind": "parents", "rabbit": _person(rabbit), "litter": _about(litter), "family": _family_of(family)}
    note = _reason(body.get("reason"), confirm and needs_reason)
    set_audit_reason(note)
    with _run(confirm):
        form = {"id": litter.id, **({"birth_date": born.isoformat()} if born != litter.birth_date else {})}
        if note:
            form["reason"] = note
        changed = {role: value for role, value in (("mother", mother), ("father", father))}
        changed = {role: value for role, value in changed.items() if value != getattr(litter, f"{role}_id")}
        before = _out_of_order(litter.breeding_herd_id, born.year)  # a year out of order already: only what it adds
        result = update_breeding(form, user.uuid, check_birth_herd=True, parents=changed)
        if result.get("status") == "error":
            extra = {"code": result["code"]} if "code" in result else {}
            _refuse(result.get("problem_status", 409), result.get("title", "refused"), result["message"], **extra)
        # a warning to a manager, as old dates are saved (§4); refused when this correction's date or parent causes it
        caused = [
            w
            for w in result.get("warnings", [])
            if isinstance(w, ParentBirthMessage) and (w.role in changed or (w.date == "birth" and "birth_date" in form))
        ]
        if impossible := [str(w) for w in caused]:
            _refuse(422, "Unprocessable Entity", " ".join(impossible), errors=impossible)
        # two litters of one doe closer than 26 days, by this new date or mother: never true, as in Fel kull (§4)
        near = next((w.litter for w in result.get("warnings", []) if isinstance(w, NearLitterMessage)), None)
        if near is not None and ("birth_date" in form or "mother" in changed):
            named = f"{near.father.number} som far" if near.father_id else "okänd far"
            text = NEAR_OTHER.format(date=near.birth_date.isoformat(), father=named)
            _refuse(409, "near_other_litter", text, litter=_about(near))
        if born != litter.birth_date:
            _order_kept(user, litter, born, before)
        after = {kit.id: Individual.get_by_id(kit.id).number for kit in kits}
        plan = {
            "kits": [{**_person(kit), "new_number": after[kit.id]} for kit in kits],
            "litter_number": Breeding.get_by_id(litter.id).litter_number,
            "parents": [mother, father],
            "warnings": [str(w) for w in result.get("warnings", [])],
            "todo": _todo(kits, litter.breeding_herd_id, _shown_wrong(kits, after, changed)),
            "needs_reason": needs_reason,
        }
        plan["expected"] = _hash({**answer, **plan})
        answer["plan"] = plan
        if confirm and body.get("expected") != plan["expected"]:
            _refuse(409, "changed", CHANGED, answer=answer)
        request_id = uuid.uuid4()
        old = {"mother": litter.mother_id, "father": litter.father_id, "birth_date": litter.birth_date.isoformat()}
        for kit in kits:  # Registreringen answers CORRECTED for every rabbit of the litter (§4)
            IndividualCommand.create(
                operation_id=uuid.uuid4(),
                request_id=request_id,
                command="CorrectLitter",
                individual=kit.id,
                actor=user.id,
                before={**old, "number": kit.number},
                after={"mother": mother, "father": father, "birth_date": born.isoformat(), "number": after[kit.id]}
                | {"correction": True},
                reason=note,
            )
        _paper_checks([kit.id for kit in kits], user)  # their parents or birth date (nothing unchanged is saved)
        _guard()
    if not confirm:
        raise _Preview(answer)
    return answer
