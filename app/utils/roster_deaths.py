"""
A certificate on a litter whose kullista has more kits alive than the litter had at 6 weeks (#931): the save marks the
kits too many as dead, in its own transaction and under the litter's lock. Empty rows cannot be told apart, so the last
of them are taken; otherwise the one who saves chooses. Nothing is marked that the form has not shown (`shown`), and
without it the save is refused as before, with what would be marked (`mark_dead` on the problem). Undoing the
registration takes the marks back.
"""

import uuid
from typing import NamedTuple

from utils.database import AdKit, Breeding, Bunny, IndividualCommand
from utils.individual_number_v2 import (
    DEAD_FATES,
    NO_RELEASE,
    RosterActionError,
    RosterAliveExceeds6w,
    first_kit,
    kits_too_many,
    row_positions,
)

MARKED, TAKEN_BACK = "MarkKitsDead", "UnmarkKitsDead"  # individual_command rows, on the rabbit that got the certificate
CHANGED = "Kullistan har ändrats sedan du öppnade formuläret. Läs vad som gäller nu och spara igen."
_TOLD_APART_BY = ("label", "observed_sex", "observed_color", "color_note", "notes")  # a photo is never a kit's
_SEX = {"female": "hona", "male": "hane"}
_FATE = {"kept_unregistered": "behålls oregistrerad", "sold_unregistered": "såld utan intyg"}


class Trial(NamedTuple):
    """`shown` of a trial save (…/provspara), which is what shows it: nothing to compare with. Never from a body."""

    rows: list | None = None


def trial(body):
    """The body for a trial save, with the kits chosen so far."""
    shown = body.get("mark_dead")
    return {**body, "mark_dead": Trial(shown.get("rows") if isinstance(shown, dict) else None)}


def told(count, alive, names=None):
    """What the save does, in the words of every form."""
    who = " och ".join(names) if names else f"{count} {'unge' if count == 1 else 'ungar'}"
    return (
        f"{who} i kullistan markeras som {'död' if count == 1 else 'döda'}, så att kullen har {alive} levande efter "
        "6 veckor."
    )


def _is_count(value):
    return type(value) is int and value >= 0


def _well_formed(shown):
    return (
        isinstance(shown, dict)
        and _is_count(shown.get("count"))
        and _is_count(shown.get("alive"))
        and _is_count(shown.get("litter"))
        and (shown.get("rows") is None or isinstance(shown["rows"], list))
    )


def _empty(row, offered):
    return (
        row.fate == "undecided"
        and row.id not in offered
        and not any((getattr(row, key) or "").strip() for key in _TOLD_APART_BY)
    )


def _described(breeding, rows, offered, released):
    """The rows to choose from: [{id, name, text}], named by their Nr in the kullista."""
    listed = Bunny.select(Bunny.id).where(Bunny.breeding == breeding).order_by(Bunny.slot_order, Bunny.id)
    place = {row.id: n for n, row in enumerate(listed, first_kit(breeding, released))}
    positions = row_positions(breeding, released=released) if breeding.litter_number else {}
    prefix = f"{breeding.breeding_herd_id.herd}-{breeding.birth_date:%y}{breeding.litter_number}"
    described = []
    for row in rows:
        name = f"Unge {place[row.id]}"
        number = f" ({prefix}{positions[row.id]})" if positions.get(row.id) else ""
        note = bool((row.color_note or "").strip() or (row.notes or "").strip())  # its text is the herd's own
        known = (row.label, _SEX.get(row.observed_sex), row.observed_color, "har en anteckning" * note)
        facts = [text for text in (*known, _FATE.get(row.fate), "finns i en annons" * (row.id in offered)) if text]
        described.append(
            {"id": row.id, "name": name, "text": f"{name}{number}: {', '.join(facts) or 'inga uppgifter'}"}
        )
    return described


def settle(breeding, shown, *, reviving=0, taking=None, released=NO_RELEASE):
    """
    Mark the kits too many as dead, before the first certificate of a rabbit in the locked `breeding` is validated.
    `shown`: {litter, count, alive, rows}, what the form told and the kits chosen in it; None: it told nothing. `taking`
    is the row the registration takes, never marked, `reviving` as validate_first_certificate has it. Returns the
    marked rows as [{id, fate}] and what was marked, as a refusal has it ({count, alive, rows, text}). Too few kits to
    mark: nothing and None, and the validation refuses.
    """
    if shown is not None and not isinstance(shown, Trial) and not _well_formed(shown):
        raise RosterActionError(
            400, "Bad Request", "mark_dead måste vara {litter, count, alive, rows}.", field="mark_dead"
        )
    count, alive = kits_too_many(breeding, reviving), breeding.litter_size6w
    if count <= 0:
        return [], None
    rows = list(
        Bunny.select()
        .where(Bunny.breeding == breeding, Bunny.individual.is_null(), Bunny.fate.not_in(DEAD_FATES))
        .where(Bunny.id != (taking.id if taking is not None else 0))
        .order_by(Bunny.slot_order, Bunny.id)
    )
    if len(rows) < count:
        return [], None
    offered = {ad.bunny_id for ad in AdKit.select(AdKit.bunny).where(AdKit.bunny.in_(rows))}
    empty = [row for row in rows if _empty(row, offered)]
    described = None
    chosen = empty[-count:]
    if len(empty) < count:
        described = _described(breeding, rows, offered, released)
        picked = shown.rows if isinstance(shown, Trial) else (shown or {}).get("rows")
        picked = picked if isinstance(picked, list) else []
        chosen = [row for row in rows if row.id in picked]
        if len(chosen) != count or len(picked) != count:
            chosen = None
    # a chosen kit is never exchanged for an empty row that is there now, nor the other way around
    told_now = isinstance(shown, Trial) or (
        shown is not None
        and (shown["litter"], shown["count"], shown["alive"]) == (breeding.id, count, alive)
        and (shown.get("rows") is None) == (described is None)
    )
    offer = {"litter": breeding.id, "count": count, "alive": alive, "rows": described, "text": told(count, alive)}
    if chosen is None or not told_now:
        refusal = RosterAliveExceeds6w(alive + count, alive)
        if described is not None:
            which = "vilken unge som är död" if count == 1 else f"vilka {count} ungar som är döda"
            offer["text"] = (
                f"Kullistan har {alive + count} levande ungar, men kullen hade {alive} levande efter 6 veckor. "
                f"Välj {which}."
            )
        extra = {"must_mark_dead": count, "mark_dead": offer}
        if shown is not None and not isinstance(shown, Trial):
            raise RosterActionError(409, "mark_dead_changed", CHANGED, **extra)
        raise RosterActionError(422, str(refusal), refusal.detail, **extra)
    marked = [{"id": row.id, "fate": row.fate} for row in chosen]
    for row in chosen:
        row.fate = "died"
        row.save()
    if described is not None:
        ids = {row.id for row in chosen}
        offer["text"] = told(count, alive, [row["name"] for row in described if row["id"] in ids])
    return marked, offer


def _log(command, individual_id, breeding_id, actor, rows, undoes=None, **more):
    IndividualCommand.create(
        operation_id=uuid.uuid4(),
        request_id=uuid.uuid4(),
        command=command,
        individual=individual_id,
        actor=actor.id,  # None for the report link, which signs with its access code
        access_code_id=getattr(actor, "access_code_id", None),
        after={"litter": breeding_id, "rows": rows, **more},
        undoes=undoes,
    )


def log_marked(individual, breeding, actor, marked, offer):
    """Remember what settle marked for this rabbit's certificate, for take_back and the mail to the breeder."""
    if marked:
        _log(
            MARKED,
            individual.id,
            breeding.id,
            actor,
            marked,
            alive=offer["alive"],
            chosen=offer["rows"] is not None,
        )


def _active(individual_id, breeding_id):
    """The marks made for this rabbit's certificate in this litter, each with the kits it still accounts for."""
    of_rabbit = IndividualCommand.individual == individual_id
    closed = {}
    for done in IndividualCommand.select().where(of_rabbit, IndividualCommand.command == TAKEN_BACK):
        closed.setdefault(done.undoes, set()).update(
            kit["id"] for key in ("rows", "held", "by_hand") for kit in done.after.get(key, ())
        )
    marks = IndividualCommand.select().where(
        of_rabbit, IndividualCommand.command == MARKED, IndividualCommand.after["litter"] == str(breeding_id)
    )
    for mark in marks.order_by(IndividualCommand.id):
        kits = [kit for kit in mark.after["rows"] if kit["id"] not in closed.get(mark.operation_id, ())]
        if kits:
            yield mark, kits


def take_back(individual_id, breeding_id, actor, most=None):
    """
    The registration is undone, or moved to another litter: the kits marked for the rabbit's certificate in this litter
    (locked) get their fate back, at most `most` of them. One that is registered since is `held`: fate_before gives it
    its own fate when its registration is undone.
    """
    for mark, kits in list(_active(individual_id, breeding_id)):
        back, held = [], []
        for kit in kits:
            row = Bunny.get_or_none(Bunny.id == kit["id"], Bunny.breeding == breeding_id)
            if row is not None and row.individual_id is not None:
                held += [kit] if most is None else []
            elif row is not None and row.fate == "died" and (most is None or most > 0):
                row.fate = kit["fate"]
                row.save()
                back.append(kit)
                most = most - 1 if most is not None else None
        if back or held:
            _log(TAKEN_BACK, individual_id, breeding_id, actor, back, undoes=mark.operation_id, held=held)


def latest_mark(individual_id):
    """The id of the newest mark made for the rabbit's certificate."""
    return (
        IndividualCommand.select(IndividualCommand.id)
        .where(IndividualCommand.individual == individual_id, IndividualCommand.command == MARKED)
        .order_by(IndividualCommand.id.desc())
        .scalar()
    )


def marked_kits(mark_id):
    """
    What the breeder is told of a mark: {litter, number, alive, kits, last}, each kit as {nr, text} with its Nr in the
    kullista. None once it is taken back, or a kit has been changed or registered since: then they know.
    """
    mark = IndividualCommand.get_or_none(IndividualCommand.id == mark_id)
    if mark is None:
        return None
    breeding = Breeding.get_or_none(Breeding.id == mark.after["litter"])
    active = {m.id: kits for m, kits in _active(mark.individual_id, mark.after["litter"])}
    if breeding is None or active.get(mark.id) != mark.after["rows"]:
        return None
    ids = {kit["id"] for kit in mark.after["rows"]}
    listed = list(Bunny.select().where(Bunny.breeding == breeding).order_by(Bunny.slot_order, Bunny.id))
    places = {row.id: n for n, row in enumerate(listed, first_kit(breeding))}
    positions = row_positions(breeding) if breeding.litter_number else {}
    rows = [row for row in listed if row.id in ids and row.fate == "died" and row.individual_id is None]
    if len(rows) != len(ids):
        return None
    kits = []
    for row in rows:
        number = f"{breeding.breeding_herd_id.herd}-{breeding.birth_date:%y}{breeding.litter_number}"
        facts = (_SEX.get(row.observed_sex), row.observed_color)
        kits.append(
            {
                "nr": places[row.id],
                "number": f"{number}{positions[row.id]}" if positions.get(row.id) else None,
                "facts": [fact for fact in facts if fact] if mark.after["chosen"] else [],
            }
        )
    return {
        "litter": breeding,
        "number": mark.individual.number,
        "alive": mark.after["alive"],
        "chosen": mark.after["chosen"],
        "kits": kits,
        "last": {row.id for row in listed[-len(rows) :]} == ids,
    }


def kits_back(individual_id, breeding_id):
    """How many kits take_back gives their fate back."""
    ids = [kit["id"] for _, kits in _active(individual_id, breeding_id) for kit in kits]
    return Bunny.select().where(Bunny.id.in_(ids), Bunny.breeding == breeding_id, Bunny.fate == "died").count()


def take_back_surplus(individual_id, breeding_id, actor):
    """
    A correction moved the rabbit off a dead row of the litter, which is dead again: the mark made to make room for it
    there is not needed any more.
    """
    if kits_too_many(Breeding.get_by_id(breeding_id)) < 0:
        take_back(individual_id, breeding_id, actor, most=1)


def set_by_hand(row, actor):
    """The breeder gives a kit another fate in the kullista: from now on it is theirs, and no undo changes it."""
    for mark in IndividualCommand.select().where(
        IndividualCommand.command == MARKED, IndividualCommand.after.contains({"rows": [{"id": row.id}]})
    ):
        for active, kits in list(_active(mark.individual_id, row.breeding_id)):
            if active.operation_id == mark.operation_id and any(kit["id"] == row.id for kit in kits):
                _log(
                    TAKEN_BACK,
                    mark.individual_id,
                    row.breeding_id,
                    actor,
                    [],
                    undoes=mark.operation_id,
                    by_hand=[{"id": row.id}],
                )


def fate_before(row, post):
    """
    The fate a kullista row gets back when the registration `post` is undone: as it was, but a death that was only a
    mark, and whose own registration was undone while the row was registered, is no death.
    """
    held = (
        IndividualCommand.select()
        .where(
            IndividualCommand.command == TAKEN_BACK,
            IndividualCommand.id > post.id,
            IndividualCommand.after.contains({"held": [{"id": row["id"]}]}),
        )
        .order_by(IndividualCommand.id)
        .first()
    )
    if row["fate"] != "died" or held is None:
        return row["fate"]
    return next(kit["fate"] for kit in held.after["held"] if kit["id"] == row["id"])
