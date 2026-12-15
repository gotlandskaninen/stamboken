"""
Undoing a registration (#429): step A releases the rabbit, step B the litter it was registered in. Both run in the
caller's transaction, after the caller's permission checks and blocks (sold, report, offspring, ...) and with the
locks taken in the order of the plan: inbox item, the herd-year's litters, the rabbit, the number locks.
"""

import uuid
from dataclasses import replace
from datetime import datetime, timezone
from typing import NamedTuple

from peewee import DoesNotExist, fn

import utils.data_access as da
from utils import number_assets
from utils.certificate_lifecycle import CertState, Event, check
from utils.database import DB_PROXY as DATABASE
from utils.database import (
    Breeding,
    Bunny,
    DigitalCertificateV2,
    HerdTracking,
    Individual,
    IndividualCommand,
    SaleProposal,
    SaleRequest,
    YearlyHerdReport,
    YearlyReportSubmission,
    ht_not_voided,
    lock_individuals,
)
from utils.herd_tracking import (
    CONTACT_MANAGER,
    MOVES,
    HerdTrackingError,
    require_reason,
    void_all_for_unpromote,
)
from utils.inbox import lock_item
from utils.individual_commands import UNDO_WINDOW, _herd_roles, actor_role, state_for
from utils.individual_number_v2 import RosterActionError, lock_litter
from utils.individual_policy import EDITORS, HOLDERS, Role, allowed
from utils.registration_post import litter_values
from utils.sex_request import open_request

POST_COMMANDS = ("RegisterRabbit", "CorrectRegistration")  # a correction's post has the same shape
# Columns that are restored together: the count and its preliminary mark, the births of a mating as one unit.
COLUMNS = (("litter_size",), ("litter_size6w", "litter_size6w_preliminary"), ("litter_number",))
BIRTH = (("birth_date",), *COLUMNS)


class LitterReleased(NamedTuple):
    deleted: bool
    restored: tuple[str, ...]  # the columns put back
    kept: tuple[str, ...]  # columns someone changed since: left as they are
    birth_kept: bool  # a mating's birth that someone changed since: left as it is
    released: bool  # no valid rabbit was left, so the litter is released: the undo logs it (`released_litter`)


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
        return LitterReleased(False, (), (), False, False)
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
            return LitterReleased(True, (), (), False, True)
    before = posts[0]["before"]
    if before is None:  # created here and kept: there is no earlier state
        return LitterReleased(False, (), (), False, True)
    unit = any(post["birth_written"] for post in posts)  # a mating's birth goes back as one
    if unit and not (empty and not litter.birth_notes and left([key for group in BIRTH for key in group])):
        return LitterReleased(False, (), (), True, True)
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
    return LitterReleased(False, tuple(restored), tuple(kept), False, True)


NOT_ALLOWED = "Du får inte ångra den här registreringen."
CHANGED = "Kaninen har ändrats sedan du öppnade registreringen. Ladda om sidan och försök igen."
UNDONE = "Registreringen är redan ångrad."
SOLD = "Kaninen är såld. Registreringen kan inte ångras."
MOVED = "Kaninen är såld eller flyttad till en annan besättning. Registreringen kan inte ångras."
TOO_OLD = f"Registreringen gjordes för mer än 7 dagar sedan. {CONTACT_MANAGER}"
NO_POST = f"Kaninen registrerades innan det gick att ångra en registrering, eller i gamla appen. {CONTACT_MANAGER}"


def _in_report(individual_id):
    """The rabbit is in a submitted report that has not been withdrawn."""
    return (
        YearlyReportSubmission.select()
        .join(YearlyHerdReport, on=(YearlyReportSubmission.report == YearlyHerdReport.id))
        .where(
            YearlyHerdReport.status == "submitted",
            YearlyReportSubmission.data["rabbits"].as_json().has_key(str(individual_id)),
        )
        .exists()
    )


def undo_block(individual, posts, shown_number=None):
    """What stops the undo, as (title, detail) in the order of the spec, or None. `shown_number`: what the user saw."""
    if not posts:
        return "no_registration_post", NO_POST
    last = posts[-1].after
    row = last["row"]
    if individual.voided and individual.number == tombstone(individual.id):
        return "already_undone", UNDONE
    if (
        individual.voided
        or individual.number != last["number"]
        or shown_number not in (None, individual.number)
        or individual.breeding_id != last["litter"]["id"]
        or individual.origin_herd_id != last["origin_herd"]
        or (row and not Bunny.select().where(Bunny.id == row["id"], Bunny.individual == individual.id).exists())
    ):
        return "rabbit_changed", CHANGED
    others = HerdTracking.select().where(
        HerdTracking.individual == individual.id, ht_not_voided(), HerdTracking.id != last["birth_row"]
    )
    moves = others.where(HerdTracking.kind.in_(MOVES))
    if moves.exists():
        return "sold", SOLD if moves.where(HerdTracking.kind == "TRANSFER").exists() else MOVED
    if Breeding.select().where((Breeding.mother == individual.id) | (Breeding.father == individual.id)).exists():
        return "has_offspring", "Kaninen är förälder i en kull eller en parning. Registreringen kan inte ångras."
    if open_request(individual.id) is not None:
        return "sex_request_open", "Ett ärende om kön väntar på kaninen. Avgör det på kaninens sida först."
    if SaleRequest.select().where(SaleRequest.individual == individual.id, SaleRequest.state == "vantar").exists():
        return "sale_request_open", "En köpbegäran väntar. Avvisa den först, så kan registreringen ångras."
    proposed = SaleProposal.select().where(SaleProposal.individual == individual.id, SaleProposal.state == "foreslagen")
    if proposed.exists():
        return "sale_proposal_open", "Ett försäljningsförslag väntar. Avvisa det först, så kan registreringen ångras."
    if others.exists() or _in_report(individual.id):
        return "in_submitted_report", "Kaninen finns i en årsrapport. Registreringen kan inte ångras."
    return None


def _standing(user, individual, posts, grant, item):
    """
    (editor, holder) for a user who may undo, else None. The rights are those in the herd it was registered in, also
    after a sale, so the seller is told that it was sold and the buyer's herd is no one. A handler's rights come from
    the item, and count only for a registration she made from that item. `holder`: the registration is the user's own
    to undo within the window.
    """
    roles = _herd_roles(user, individual.origin_herd) | (grant.roles(user, individual) if grant else frozenset())
    handler = (
        Role.HANDLAGGARE in roles
        and item is not None
        and bool(posts)
        and bool(actor_role(user, posts[0]))
        and posts[0].after["source"] == {"kind": "inkorg", "item": item.id}
    )
    roles = roles if handler else roles - {Role.HANDLAGGARE}
    state = replace(state_for(individual), outside_genebank=False, at_origin=True)  # as registered, whatever came after
    if not allowed("UndoRegistration", roles, state):
        return None
    return bool(roles & set(EDITORS)), bool(roles & set(HOLDERS)) or handler


def _window_open(posts):
    return bool(posts) and datetime.now(timezone.utc) <= posts[0].created_at + UNDO_WINDOW


def registration_status(user, individual, grant=None, item=None):
    """What the registration box shows: may the user undo, with a reason or not, until when, and what stops it."""
    status = {"can_undo": False, "can_correct": False, "needs_reason": False, "until": None, "blocked": None}
    status["values"] = None  # the correction's form values: Task 5
    posts = posts_of(individual.id)
    standing = _standing(user, individual, posts, grant, item)
    if standing is None:
        return status
    editor, holder = standing
    start = posts[0].created_at.date() if posts else individual.certificate_date
    if holder and start is not None:
        status["until"] = (start + UNDO_WINDOW).isoformat()
    window = holder and _window_open(posts)
    status["needs_reason"] = bool(posts) and editor and not window
    block = ("window_closed", TOO_OLD) if posts and not editor and not window else undo_block(individual, posts)
    if block is not None:
        status["blocked"] = {"title": block[0], "detail": block[1]}
        return status
    status["can_undo"] = status["can_correct"] = True
    return status


def _refuse(status, title, detail):
    raise RosterActionError(status, title, detail)


def undo_registration(user, individual_id, *, shown_number, reason=None, grant=None, item=None):
    """
    Undoes the rabbit's registration: steps A and B, the certificate retired, one UndoRegistration row. Locks, in
    order: the inbox item the registration came from, the litter's herd-year, the rabbit; everything is read after.
    A refusal is a RosterActionError, rolled back.
    """
    try:
        return _undo(user, individual_id, shown_number, reason, grant, item)
    except HerdTrackingError as exc:
        raise RosterActionError(exc.status, exc.title, exc.detail) from exc


@number_assets.finishing
def _undo(user, individual_id, shown_number, reason, grant, item):
    with DATABASE.atomic():
        seen = Individual.get_or_none(Individual.id == individual_id)
        if seen is None:
            _refuse(404, "Not Found", "Kaninen finns inte.")
        posts = posts_of(individual_id)
        items = {post.after["source"]["item"] for post in posts if post.after["source"]["kind"] == "inkorg"}
        for item_id in sorted(items | ({item.id} if item is not None else set())):
            lock_item(item_id)
        litter_id = posts[-1].after["litter"]["id"] if posts else None
        try:
            if litter_id is not None:
                lock_litter(litter_id)
        except DoesNotExist:  # the litter is gone: another undo took it
            litter_id = None
        # lock_litter has taken the herd-year and the litter; the rabbit's own lock comes after
        lock_individuals([individual_id])
        individual = Individual.get_by_id(individual_id)
        posts = posts_of(individual_id)
        if individual.origin_herd.genebank_id not in user.accessible_genebanks:
            _refuse(404, "Not Found", "Kaninen finns inte.")
        standing = _standing(user, individual, posts, grant, item)
        if standing is None:
            _refuse(403, "Forbidden", NOT_ALLOWED)
        editor, holder = standing
        note = None
        if posts and not (holder and _window_open(posts)):
            if not editor:
                _refuse(403, "window_closed", TOO_OLD)
            note = require_reason(reason)
        block = undo_block(individual, posts, shown_number)
        if block is not None:
            _refuse(409, *block)
        last = posts[-1]
        state = individual.cert_state()
        if state == CertState.DIGITAL:
            DigitalCertificateV2.retire_current(individual.id)
            check(state, Event.REVOKE, individual.cert_state())
        old_number = individual.number
        release_rabbit(individual, last, user)
        released = release_litter(last.after["litter"]["id"], user) if litter_id is not None else None
        freed = litter_id if released and released.released else None
        IndividualCommand.create(
            operation_id=uuid.uuid4(),
            request_id=uuid.uuid4(),
            command="UndoRegistration",
            individual=individual.id,
            actor=user.id,
            access_code_id=getattr(user, "access_code_id", None),
            before=last.after,
            after={"number": individual.number, "released_litter": freed},
            undoes=posts[0].operation_id,
            reason=note,
        )
    kept = [*released.kept, *(("birth_date",) if released.birth_kept else ())] if released else []
    return {"number": old_number, "litter_deleted": bool(released and released.deleted), "kept": kept}
