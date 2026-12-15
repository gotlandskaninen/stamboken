"""
Undoing a registration (#429): step A releases the rabbit, step B the litter it was registered in. Both run in the
caller's transaction, after the caller's permission checks and blocks (sold, report, offspring, ...) and with the
locks taken in the order of the plan: inbox item, the herd-year's litters, the rabbit, the number locks.
"""

from datetime import datetime
from typing import NamedTuple

from peewee import fn

import utils.data_access as da
from utils import number_assets
from utils.certificate_lifecycle import Event, check
from utils.database import Breeding, Bunny, Individual, IndividualCommand
from utils.herd_tracking import void_all_for_unpromote
from utils.individual_number_v2 import RosterActionError
from utils.registration_post import litter_values

POST_COMMANDS = ("RegisterRabbit", "CorrectRegistration")  # a correction's post has the same shape
# Columns that are restored together: the count and its preliminary mark, the births of a mating as one unit.
COLUMNS = (("litter_size",), ("litter_size6w", "litter_size6w_preliminary"), ("litter_number",))
BIRTH = (("birth_date",), *COLUMNS)


class LitterReleased(NamedTuple):
    deleted: bool
    restored: tuple[str, ...]  # the columns put back
    kept: tuple[str, ...]  # columns someone changed since: left as they are
    birth_kept: bool  # a mating's birth that someone changed since: left as it is


def tombstone(individual_id):
    """The number of a released rabbit: it fits no individual number, so nothing finds or reuses it."""
    return f"VOID-{individual_id}"


def posts_of(individual_id):
    """The registration posts of a rabbit, oldest first."""
    return list(
        IndividualCommand.select()
        .where(IndividualCommand.individual == individual_id, IndividualCommand.command.in_(POST_COMMANDS))
        .order_by(IndividualCommand.id)
    )


def litter_posts(breeding_id):
    """
    The posts whose litter section is this litter, whichever rabbit they are for, oldest first. Only those since the
    litter was last released (`released_litter`, on the row of the undo or the correction that did it): what was
    registered before that is already put back, and the litter may have been filled in by hand since.
    """
    released = IndividualCommand.select(fn.COALESCE(fn.MAX(IndividualCommand.id), 0)).where(
        IndividualCommand.after["released_litter"] == str(breeding_id)
    )
    return list(
        IndividualCommand.select()
        .where(
            IndividualCommand.command.in_(POST_COMMANDS),
            IndividualCommand.after["litter"]["id"] == str(breeding_id),
            IndividualCommand.id > released,
        )
        .order_by(IndividualCommand.id)
    )


def release_rabbit(individual, post, user):
    """Step A. `post`: the rabbit's last post. digital_certificate, certificate_date and registration_key stay."""
    # A sale's originals cannot be left (the caller has blocked sales), so there are none to remove
    void_all_for_unpromote(individual, user, files=[], items=set())
    # Back in its place in the kullista: slot_order is not touched, so the row holds the position it held before
    row = post.after["row"]
    Bunny.update(individual=None, fate=row["fate"] if row else "undecided").where(
        Bunny.individual == individual.id
    ).execute()
    old, individual.number = individual.number, tombstone(individual.id)
    number_assets.record(individual.id, old, individual.number, individual.digital_certificate is not None)
    state = individual.cert_state()
    individual.certificate = None
    check(state, Event.CLEAR_PAPER, individual.cert_state())
    individual.breeding = None
    individual.voided, individual.voided_at, individual.is_active = True, datetime.now(), False
    individual.save()


def _after(posts, key):
    """What the registrations left in `key`: the value of the last post that changed it."""
    value = (posts[0]["before"] or posts[0]["after"])[key]
    for post in posts:
        if post["before"] is None or post["before"][key] != post["after"][key]:
            value = post["after"][key]
    return value


def release_litter(breeding_id, user):
    """
    Step B. Nothing happens while a valid rabbit is left in the litter. Otherwise the litter a registration created is
    deleted (when it is as the registrations left it), or its columns are put back one by one, or the mating is
    opened again. A column someone changed since stays.
    """
    litter = Breeding.select().where(Breeding.id == breeding_id).for_update().get()
    posts = [post.after["litter"] for post in litter_posts(breeding_id)]
    valid = Individual.select().where(Individual.breeding == breeding_id, Individual.voided == False)  # noqa: E712
    if not posts or valid.exists():
        return LitterReleased(False, (), (), False)
    now = litter_values(litter)

    # a void rabbit that still names the litter (the old unpromote) keeps it, like a row of the kullista
    empty = not (
        Bunny.select().where(Bunny.breeding == breeding_id).exists()
        or Individual.select().where(Individual.breeding == breeding_id).exists()
    )

    def left(columns):
        return all(now[key] == _after(posts, key) for key in columns)

    if any(post["created"] for post in posts):
        if empty and not litter.breed_notes and not litter.birth_notes and left(now):
            result = da.delete_empty_litter(litter, user.id, keep_roster=True)
            if result["status"] != "success":  # the caller's transaction must roll back
                raise RosterActionError(409, "Conflict", result["message"])
            return LitterReleased(True, (), (), False)
    before = posts[0]["before"]
    if before is None:  # created here and kept: there is no earlier state
        return LitterReleased(False, (), (), False)
    unit = any(post["birth_written"] for post in posts)  # a mating's birth goes back as one
    if unit and not (empty and not litter.birth_notes and left([key for group in BIRTH for key in group])):
        return LitterReleased(False, (), (), True)
    restored, kept, update = [], [], {}
    for group in BIRTH if unit else COLUMNS:
        if all(now[key] == before[key] for key in group):
            continue
        if unit or left(group):
            update.update({key: before[key] for key in group})
            restored.append(group[0])
        else:
            kept.append(group[0])
    if update:  # birth_date only as None: a mating that is opened again
        Breeding.update(**update).where(Breeding.id == breeding_id).execute()
    return LitterReleased(False, tuple(restored), tuple(kept), False)
