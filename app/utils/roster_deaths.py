"""
A certificate on a litter whose kullista has more kits alive than the litter had at 6 weeks (#931): the save marks the
kits too many as dead, in its own transaction and under the litter's lock. Empty rows cannot be told apart, so the last
of them are taken; otherwise the one who saves chooses. Nothing is marked that the form has not shown (`shown`), and
without it the save is refused as before, with what would be marked (`mark_dead` on the problem). Undoing the
registration takes the marks back.
"""

import uuid
from typing import NamedTuple

from utils.database import AdKit, Bunny, IndividualCommand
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
        known = (row.label, _SEX.get(row.observed_sex), row.observed_color, row.color_note, row.notes)
        facts = [text for text in (*known, _FATE.get(row.fate), "finns i en annons" * (row.id in offered)) if text]
        described.append(
            {"id": row.id, "name": name, "text": f"{name}{number}: {', '.join(facts) or 'inga uppgifter'}"}
        )
    return described


def settle(breeding, shown, *, reviving=0, taking=None, released=NO_RELEASE):
    """
    Mark the kits too many as dead, before the first certificate of a rabbit in the locked `breeding` is validated.
    `shown`: {count, alive, rows}, what the form told and the kits chosen in it; None: the form told nothing. `taking`
    is the row the registration takes, never marked, `reviving` as validate_first_certificate has it. Returns the
    marked rows as [{id, fate}] and what was marked, as a refusal has it ({count, alive, rows, text}). Too few kits to
    mark: nothing and None, and the validation refuses.
    """
    if shown is not None and not isinstance(shown, Trial) and not _well_formed(shown):
        raise RosterActionError(400, "Bad Request", "mark_dead måste vara {count, alive, rows}.", field="mark_dead")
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
    told_now = isinstance(shown, Trial) or (shown or {}).get("count") == count and shown["alive"] == alive
    offer = {"count": count, "alive": alive, "rows": described, "text": told(count, alive)}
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


def _log(command, individual_id, breeding_id, actor, rows, undoes=None):
    IndividualCommand.create(
        operation_id=uuid.uuid4(),
        request_id=uuid.uuid4(),
        command=command,
        individual=individual_id,
        actor=actor.id,  # None for the report link, which signs with its access code
        access_code_id=getattr(actor, "access_code_id", None),
        after={"litter": breeding_id, "rows": rows},
        undoes=undoes,
    )


def log_marked(individual, breeding, actor, marked):
    """Remember what was marked for this rabbit's certificate, for take_back."""
    if marked:
        _log(MARKED, individual.id, breeding.id, actor, marked)


def take_back(individual_id, breeding_id, actor):
    """
    The registration is undone, or moved to another litter: the kits marked for the rabbit's certificate in this litter
    (locked) get their fate back. One changed or registered since stays as it is.
    """
    undone = IndividualCommand.select(IndividualCommand.undoes).where(
        IndividualCommand.individual == individual_id, IndividualCommand.command == TAKEN_BACK
    )
    marks = IndividualCommand.select().where(
        IndividualCommand.individual == individual_id,
        IndividualCommand.command == MARKED,
        IndividualCommand.after["litter"] == str(breeding_id),
        IndividualCommand.operation_id.not_in(undone),
    )
    for mark in list(marks):
        back = []
        for kit in mark.after["rows"]:
            still = (Bunny.id == kit["id"]) & (Bunny.breeding == breeding_id) & (Bunny.fate == "died")
            if Bunny.update(fate=kit["fate"]).where(still).execute():
                back.append(kit)
        _log(TAKEN_BACK, individual_id, breeding_id, actor, back, undoes=mark.operation_id)
