"""
A genebank manager's or an admin's correction of a registered rabbit (#484, step 4): a wrong place in its litter (a free
or former place, or a swap with a sibling), a number that does not follow its litter, and a wrong tattoo, written in
the note. One way in, POST /api/v2/individual/<id>/correction. The preview is the save, run and rolled back, so the
two never say different things; Spara sends the hash of the plan it showed (`expected`).
"""

import hashlib
import json
import logging
import uuid

from peewee import OperationalError
from psycopg2.errors import LockNotAvailable

from utils import number_assets
from utils.certificate_lifecycle import CertState
from utils.data_access import _visible
from utils.database import DB_PROXY as DATABASE
from utils.database import (
    Breeding,
    Individual,
    IndividualCommand,
    IndividualFormerNumber,
    User,
    former_positions,
    lock_individuals,
    not_voided,
    set_audit_reason,
)
from utils.herd_tracking import HerdTrackingError, require_reason
from utils.inbox import lock_item, registration_items
from utils.individual_commands import EditDescription, IndividualRefused, certified, execute, state_for
from utils.individual_number_v2 import (
    IndividualNumberConflict,
    RosterActionError,
    _apply_changes,
    _certificates,
    _check_number_conflicts,
    _get_litter_state,
    _held_elsewhere,
    _litter_position,
    dealing_order,
    litter_year,
    lock_herd_years,
    parse_number,
    row_numbers,
    row_positions,
)
from utils.individual_policy import Role, allowed

KINDS = ("place", "follow", "tattoo")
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
    owner and the caretaker neither.
    """

    def roles(self, user, individual):
        corrects = user.is_admin or individual.origin_herd.genebank_id in (user.is_manager or [])
        return frozenset({Role.CORRECTOR}) if corrects else frozenset()

    def roles_in(self, user, herd):
        return frozenset()

    def record(self, ctx):
        return None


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
    }


def places(litter, rabbit):
    """
    The litter's places 1–9 and what holds each (§3's table): the rabbit's own, a sibling's, a row of the kullista
    without a rabbit, a number a voided rabbit or one in another litter holds (blocked), a former place, or free.
    """
    herd = litter.breeding_herd_id.herd
    state = _get_litter_state(herd, litter)
    rows = {p for p in row_positions(litter, state).values() if p is not None}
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
    order = dealing_order(litter, state)
    return found, order


def _todo(rabbits, origin):
    """What is left to do after the correction (§4 Intyg): no certificate is changed here."""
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
                f"Digitalt intyg för {label}: tryck Rätta intyget på kaninens sida. Till dess visar intyget det "
                "gamla numret."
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
        if numbers := sorted(kit.number for kit in kits):
            lines.append(f"{label} har ungarna {', '.join(numbers)}. Deras intyg visar det gamla numret.")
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
    about = {
        "id": litter.id,
        "herd": herd.herd,
        "litter_number": litter.litter_number,
        "birth_date": litter.birth_date.isoformat(),
        "year": litter.birth_date.year,
    }
    if litter.litter_number is None:  # the litter rides along: the dialog explains the renumber that numbers it
        text = "Kullen saknar kullnummer. Ge kullen ett nummer först, så rättar du kaninen sedan."
        _refuse(409, "no_litter_number", text, litter=about)
    own = _litter_position(rabbit.number, herd.herd, litter)
    if kind == "place" and own is None:
        _refuse(409, "number_off_litter", "Numret hör inte till kullen. Välj Numret följer inte kullen.")
    if kind == "follow" and own is not None:
        _refuse(409, "number_follows", "Numret följer redan kullen. Välj Fel plats i kullen.")
    found, order = places(litter, rabbit)
    choosable = ("sibling", "former", "free") if kind == "place" else ("former", "free")
    for place in found:
        if place["kind"] == "sibling" and not _visible(kit := Individual.get_by_id(place["sibling"]["id"]), user):
            place["kind"] = "blocked"  # taken, by a rabbit the reader may not see (or held nowhere known)
            del place["sibling"]
        place["choosable"] = place["kind"] in choosable
        if place["kind"] == "sibling" and place["choosable"]:  # an old mixed litter: its own genebank corrects it
            place["choosable"] = _may_correct(user, kit)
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


def _log(user, change):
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
    return any(isinstance(e, LockNotAvailable) for e in (exc, exc.__cause__, exc.__context__))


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
        return _number(user, individual_id, kind, position, body, confirm)
    except _Preview as preview:
        return preview.args[0]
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
        if confirm:
            _apply_changes([change])
            _log(user, change)
            return answer
        with number_assets.trial():
            _apply_changes([change])
            _log(user, change)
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
