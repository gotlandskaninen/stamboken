"""
Undoing a registration (#429): step A releases the rabbit, step B the litter it was registered in. Both run in the
caller's transaction, after the caller's permission checks and blocks (sold, report, offspring, ...) and with the
locks taken in the order of the plan: inbox item, the herd-year's litters, the rabbit, the number locks.
"""

import logging
import uuid
from dataclasses import replace
from datetime import datetime, timezone
from typing import NamedTuple

from peewee import IntegrityError, fn

import utils.data_access as da
from utils import annonser, number_assets, rabbit_photo, roster_deaths, wrong_certificate
from utils.cert_service_v2 import (
    ATTESTER_GONE,
    ATTESTER_NAME_MISSING,
    CORRECTOR_NAME_MISSING,
    ONLY_V2_CORRECTED,
    AttesterGone,
    attester_name,
    generate_and_store,
    store_correction,
)
from utils.certificate_lifecycle import CertState, Event, check
from utils.certificates_v2 import SigningUnavailableError
from utils.database import DB_PROXY as DATABASE
from utils.database import (
    Breeding,
    Bunny,
    DigitalCertificateV2,
    HerdTracking,
    InboxDocument,
    Individual,
    IndividualCommand,
    IndividualFormerNumber,
    RabbitPhoto,
    SaleProposal,
    SaleRequest,
    User,
    YearlyHerdReport,
    YearlyReportSubmission,
    ht_not_voided,
    lock_individuals,
    set_audit_reason,
)
from utils.herd_tracking import (
    CONTACT_MANAGER,
    MOVES,
    HerdTrackingError,
    require_reason,
    void_all_for_unpromote,
)
from utils.inbox import (
    lock_item,
    note_registration_undone,
    parent_registered,
    registration_items,
    release_undone_registration,
)
from utils.individual_commands import (
    HAS_PAPER,
    UNDO_WINDOW,
    _herd_roles,
    actor_role,
    assign_certificate_number,
    has_paper,
    state_for,
)
from utils.individual_correction import CORRECTED, corrected_since
from utils.individual_number_v2 import (
    DEAD_FATES,
    ReleasedRabbit,
    RosterActionError,
    litter_year,
    lock_herd_years,
    parse_number,
    released_place,
)
from utils.individual_policy import EDITORS, HOLDERS, Role, allowed
from utils.registration import DIGITAL_FORBIDDEN, Registered, may_register, register_rabbit, registration_args
from utils.registration_post import POST_COMMANDS, litter_values, posts_of, tombstone
from utils.sex_request import open_request

logger = logging.getLogger(__name__)

# Columns that are restored together: the count and its preliminary mark, the births of a mating as one unit.
COLUMNS = (("litter_size",), ("litter_size6w", "litter_size6w_preliminary"), ("litter_number",))
BIRTH = (("birth_date",), *COLUMNS)


class LitterReleased(NamedTuple):
    deleted: bool
    restored: tuple[str, ...]  # the columns put back
    kept: tuple[str, ...]  # columns someone changed since: left as they are
    birth_kept: bool  # a mating's birth that someone changed since: left as it is
    released: bool  # no valid rabbit was left, so the litter is released: the undo logs it (`released_litter`)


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
    Bunny.update(individual=None, fate=roster_deaths.fate_before(row, post) if row else "undecided").where(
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

    # a void rabbit that still names the litter (the old unpromote) keeps it, like a row of the kullista or a photo
    empty = not (
        Bunny.select().where(Bunny.breeding == breeding_id).exists()
        or RabbitPhoto.select().where(RabbitPhoto.breeding == breeding_id).exists()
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
        if "birth_date" in update:
            annonser.forget_litter(breeding_id)  # a draft without kits is all there can be
        try:
            Breeding.update(**update).where(Breeding.id == breeding_id).execute()
        except IntegrityError as exc:
            if "idx_breeding_herd_year_litter" not in str(exc):
                raise
            raise RosterActionError(
                409, "litter_number_taken", "Kullnumret är upptaget i besättningen det året."
            ) from exc
    return LitterReleased(False, tuple(restored), tuple(kept), False, True)


NOT_ALLOWED = "Du får inte ångra den här registreringen."
CHANGED = "Kaninen har ändrats sedan du öppnade registreringen. Ladda om sidan och försök igen."
UNDONE = "Registreringen är redan ångrad."
PAPER_BEING_CORRECTED = (
    "Kaninens intyg är fel och ska rättas i inkorgen. Är något fel i Stamboken: ångra registreringen och registrera "
    "kaninen igen."
)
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
    if corrected_since(individual.id, posts[-1].id):  # its number was corrected by the genebank (#484)
        return "corrected", CORRECTED
    if (
        individual.voided
        or individual.number != last["number"]
        or shown_number not in (None, individual.number)
        or individual.breeding_id != last["litter"]["id"]
        or individual.origin_herd_id != last["origin_herd"]
        or (
            row
            and not Bunny.select()
            .where(Bunny.id == row["id"], Bunny.individual == individual.id, Bunny.breeding == individual.breeding_id)
            .exists()
        )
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
        return "sex_request_open", "Ett ärende om kön väntar på kaninen. Avgör det i inkorgen först."
    if SaleRequest.select().where(SaleRequest.individual == individual.id, SaleRequest.state == "vantar").exists():
        return "sale_request_open", "En köpbegäran väntar. Avvisa den först, så kan registreringen ångras."
    proposed = SaleProposal.select().where(SaleProposal.individual == individual.id, SaleProposal.state == "foreslagen")
    if proposed.exists():
        return "sale_proposal_open", "Ett försäljningsförslag väntar. Avvisa det först, så kan registreringen ångras."
    if others.exists() or _in_report(individual.id):
        return "in_submitted_report", "Kaninen finns i en årsrapport. Registreringen kan inte ångras."
    return None


def _handlers_registration(user, posts, grant, item):
    return (
        grant is not None
        and item is not None
        and grant.item_id == item.id
        and bool(posts)
        and bool(actor_role(user, posts[0]))
        and posts[0].after["source"] == {"kind": "inkorg", "item": item.id}
    )


def _standing(user, individual, posts, grant, item, command="UndoRegistration"):
    """
    (editor, holder) for a user who may undo, else None. The rights are those in the herd it was registered in, also
    after a sale, so the seller is told that it was sold and the buyer's herd is no one. A handler's rights come from
    the item, and count only for a registration she made from that item. `holder`: the registration is the user's own
    to undo within the window.
    """
    roles = _herd_roles(user, individual.origin_herd)
    if _handlers_registration(user, posts, grant, item):
        roles |= grant.roles(user, individual)
    editor = not roles.isdisjoint(EDITORS)
    holder = not roles.isdisjoint(HOLDERS) or (Role.HANDLAGGARE in roles and not editor)
    state = replace(state_for(individual), outside_genebank=False, at_origin=True)  # as registered, whatever came after
    if not allowed(command, roles, state):
        return None
    return editor, holder


def _window_open(posts):
    return bool(posts) and datetime.now(timezone.utc) <= posts[0].created_at + UNDO_WINDOW


def _form_values(individual, post):
    """Prefill the form with the rabbit and litter as they stand and the number transcribed from the paper."""
    litter = individual.breeding
    row = post.after["row"]
    certificate_type = post.after["certificate_type"]  # includes a digital registration still awaiting its first PDF
    if individual.digital_certificate is not None:
        certificate_type = "digital"
    elif individual.certificate:
        certificate_type = "paper"
    return {
        "number": individual.number,
        "position": parse_number(individual.number)[3],
        "breeding_id": litter.id,
        "bunny_id": row["id"] if row else None,
        "litter_size": litter.litter_size,
        "litter_size6w": None if litter.litter_size6w_preliminary else litter.litter_size6w,
        "sex": individual.sex,
        "color": individual.color.name if individual.color_id else None,
        **{
            field: getattr(individual, field)
            for field in ("name", "color_note", "eye_color", "claw_color", "belly_color", "hair_notes", "rex")
        },
        "certificate_type": certificate_type,
        "paper_certificate": individual.certificate,
        "paper_number": post.after["paper_number"],
    }


def registration_status(user, individual, grant=None, item=None):
    """What the registration box shows: may the user undo, with a reason or not, until when, and what stops it."""
    status = {"can_undo": False, "can_correct": False, "needs_reason": False, "until": None, "blocked": None}
    status["values"] = None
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
    # the correction's answer also once the window has closed (#484): undo_block reads it first
    late = posts and not editor and not window and not corrected_since(individual.id, posts[-1].id)
    block = ("window_closed", TOO_OLD) if late else undo_block(individual, posts)
    if block is not None:
        status["blocked"] = {"title": block[0], "detail": block[1]}
        return status
    status["can_undo"] = True
    status["kits_back"] = roster_deaths.kits_back(individual.id, individual.breeding_id)
    status["can_correct"] = not _paper_to_correct(individual)  # correct_registration's rule
    status["values"] = _form_values(individual, posts[-1])
    return status


def _paper_to_correct(individual):
    """#870: its only certificate is wrong. Dismissed or not, a corrected one is what gives it a number."""
    bare = individual.certificate is None and individual.digital_certificate is None
    return bare and wrong_certificate.is_wrong(individual)


def _refuse(status, title, detail):
    raise RosterActionError(status, title, detail)


def _lock_litters(old_id, target_id):
    """Lock the source, target and the year a reopened mating returns to, before the rabbit."""

    def years_of(row):
        reopening = row.id == old_id and old_id != target_id
        return row.breeding_herd_id_id, litter_year(row), litter_year(row, before_birth=True) if reopening else None

    rows = Breeding.select().where(Breeding.id.in_((old_id, target_id))).order_by(Breeding.id)
    seen = {row.id: years_of(row) for row in rows}
    years = {(herd, year) for herd, born, mating in seen.values() for year in (born, mating) if year is not None}
    if years:
        lock_herd_years(years)
    locked = {row.id: row for row in rows.for_update()}
    if any(years_of(row) != seen.get(row.id) for row in locked.values()):
        _refuse(409, "Conflict", "Kullen ändrades samtidigt. Försök igen.")
    return locked


def _locked_registration(user, individual_id, command, shown_number, reason, grant, item, target_id=None):
    if not Individual.select().where(Individual.id == individual_id).exists():
        _refuse(404, "Not Found", "Kaninen finns inte.")
    posts = posts_of(individual_id)
    items = registration_items(individual_id)
    if item is not None:
        items.add(item.id)
    for item_id in sorted(items):
        lock_item(item_id)
    old_id = posts[-1].after["litter"]["id"] if posts else None
    litters = _lock_litters(old_id, target_id)
    lock_individuals([individual_id])
    individual = Individual.get_by_id(individual_id)
    user = User.get_by_id(user.id)
    posts = posts_of(individual_id)
    if individual.origin_herd.genebank_id not in user.accessible_genebanks:
        _refuse(404, "Not Found", "Kaninen finns inte.")
    standing = _standing(user, individual, posts, grant, item, command)
    if standing is None:
        detail = "Du får inte rätta den här registreringen." if command == "CorrectRegistration" else NOT_ALLOWED
        _refuse(403, "Forbidden", detail)
    editor, holder = standing
    note = None
    if posts and not (holder and _window_open(posts)):
        if not editor:
            _refuse(403, "window_closed", TOO_OLD)
        note = require_reason(reason)
        set_audit_reason(note)  # the rabbit's change history shows it too (#484)
    block = undo_block(individual, posts, shown_number)
    if block is not None:
        _refuse(409, *block)
    if individual.breeding_id != old_id or old_id not in litters:
        _refuse(409, "rabbit_changed", CHANGED)
    if not registration_items(individual_id) <= items:
        _refuse(409, "rabbit_changed", CHANGED)
    return user, individual, posts, note, litters, items


def undo_registration(user, individual_id, *, shown_number, reason=None, grant=None, item=None):
    """
    Release the rabbit and its litter, retire the certificate and log the undo in one transaction. The caller takes
    "copies" out of the answer and removes those files after its commit.
    """
    try:
        return _undo(user, individual_id, shown_number, reason, grant, item)
    except HerdTrackingError as exc:
        raise RosterActionError(exc.status, exc.title, exc.detail) from exc


@number_assets.finishing
def _undo(user, individual_id, shown_number, reason, grant, item):
    with DATABASE.atomic():
        user, individual, posts, note, _, _ = _locked_registration(
            user, individual_id, "UndoRegistration", shown_number, reason, grant, item
        )
        last = posts[-1]
        litter_id = individual.breeding_id
        state = individual.cert_state()
        if state == CertState.DIGITAL:
            DigitalCertificateV2.retire_current(individual.id)
            check(state, Event.REVOKE, individual.cert_state())
        old_number = individual.number
        rabbit_photo.remove_all(individual)
        release_rabbit(individual, last, user)
        roster_deaths.take_back(individual.id, litter_id, user)
        released = release_litter(litter_id, user)
        freed = litter_id if released.released else None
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
        copies = release_undone_registration(individual.id, user)
    kept = [*released.kept, *(("birth_date",) if released.birth_kept else ())]
    return {"number": old_number, "litter_deleted": released.deleted, "kept": kept, "copies": copies}


def _first_digital_number(individual):
    # MAX + 1 is shared by all herds. Retry a collision in a savepoint, as for a new registration.
    for attempt in range(3):
        try:
            with DATABASE.atomic():
                assign_certificate_number(individual)
            return individual
        except IntegrityError as exc:
            if "digital_certificate" not in str(exc):
                raise
            if attempt == 2:
                raise RosterActionError(409, "Conflict", "Ett intyg utfärdades samtidigt. Försök igen.") from exc
            individual = Individual.get_by_id(individual.id)


def _sign_correction(individual, user):
    """Issue a first PDF, reissue as the breeder, or retain the attester on a manager's correction."""
    if user.can_issue_certificate(individual):
        if not attester_name(user):
            _refuse(400, "attester_name_missing", ATTESTER_NAME_MISSING)
        if individual.digital_certificate is None:
            individual = _first_digital_number(individual)
        generate_and_store(individual, user, individual.as_dict(), user.uuid)
    elif individual.cert_state() == CertState.DIGITAL and user.can_correct_certificate(individual):
        if not attester_name(user):
            _refuse(400, "corrector_name_missing", CORRECTOR_NAME_MISSING)
        store_correction(individual, user, user.uuid)
    else:
        _refuse(403, "digital_certificate_forbidden", DIGITAL_FORBIDDEN)
    return individual


def _invalidate_paper_checks(rabbit, previous, user):
    current = _form_values(rabbit, posts_of(rabbit.id)[-1])
    # The paper shows the number (including its position), the rabbit's particulars and the litter's counts.
    if all(current[key] == previous[key] for key in previous.keys() - {"bunny_id", "position"}):
        return
    InboxDocument.update(verified_at=None, verified_by=None).where(
        InboxDocument.individual == rabbit.id, InboxDocument.doc_type == "intyg"
    ).execute()
    note_registration_undone(rabbit.id, user, "kanin_rattad")


def _correction_args(values):
    if not isinstance(values, dict) or values.get("breeding_id") is None:
        raise RosterActionError(400, "Bad Request", "Välj en befintlig kull.", field="breeding_id")
    for key in ("registration_key", "photo_item_id", "attested"):
        if key in values:
            raise RosterActionError(400, "Bad Request", "Fältet ingår inte i en rättelse.", field=key)
    for key in ("breeding_id", "bunny_id"):
        if values.get(key) is not None and type(values[key]) is not int:
            raise RosterActionError(400, "Bad Request", f"{key} måste vara ett heltal.", field=key)
    return {**registration_args(values), "bunny_id": values.get("bunny_id")}


@number_assets.finishing
def correct_registration(
    user, individual_id, values: dict, *, shown: dict, reason=None, grant=None, item=None, check=None
) -> Registered:
    """Correct a registration on its original row. Signing and the caller's paper check can roll back every write."""
    if not isinstance(shown, dict):
        raise RosterActionError(400, "Bad Request", "Ange uppgifterna som visades.", field="shown")
    args = _correction_args(values)
    target_id = args["breeding_id"]
    try:
        with DATABASE.atomic():
            user, individual, posts, note, litters, items = _locked_registration(
                user, individual_id, "CorrectRegistration", None, reason, grant, item, target_id
            )
            if _paper_to_correct(individual):  # a correction takes the certificate's number (#870)
                _refuse(409, "Conflict", PAPER_BEING_CORRECTED)
            # one with a certificate, and another that is wrong: the number is not chosen here
            number = args.get("paper_certificate") if args.get("certificate_type") == "paper" else None
            number = number.strip() if isinstance(number, str) else None  # register_rabbit refuses anything else
            if number and (refused := wrong_certificate.refused_by_hand(number, individual)):
                _refuse(409, "Conflict", refused)
            previous = _form_values(individual, posts[-1])
            if previous != shown:
                _refuse(409, "rabbit_changed", "Någon har ändrat kaninen. Ladda om sidan.")
            target = litters.get(target_id)
            if target is None or target.breeding_herd_id.genebank_id != individual.origin_herd.genebank_id:
                _refuse(404, "Not Found", "Kullen finns inte i kaninens genbank.")
            if target.birth_date is None or (individual.death_date and target.birth_date > individual.death_date):
                raise RosterActionError(
                    400, "Bad Request", "Välj en född kull som stämmer med kaninens livstid.", field="breeding_id"
                )
            if previous["certificate_type"] == "digital" and args.get("certificate_type") == "paper":
                _refuse(400, "Bad Request", "Ångra registreringen och registrera kaninen igen med pappersintyget.")
            if args.get("certificate_type") == "digital" and has_paper(individual):
                _refuse(409, "Conflict", HAS_PAPER)
            if individual.digital_certificate is not None and individual.cert_state() != CertState.DIGITAL:
                _refuse(409, "Conflict", ONLY_V2_CORRECTED)

            old_id, old_number = individual.breeding_id, individual.number
            kept = None
            if args.get("position", previous["position"]) == previous["position"] and all(
                args.get(k) == previous[k] for k in ("breeding_id", "bunny_id", "paper_number", "paper_certificate")
            ):
                kept = previous["position"]
                args["expected_number"] = old_number

            def may(herd):
                return may_register(user, herd) or (
                    _handlers_registration(user, posts, grant, item) and grant.allows(user, herd)
                )

            def after_registration(row):
                if check is not None:
                    check(row)
                if old_id == row.breeding_id:
                    if left is not None and Bunny.get_by_id(left.id).fate in DEAD_FATES:
                        roster_deaths.take_back_surplus(row.id, old_id, user)
                    return None
                roster_deaths.take_back(row.id, old_id, user)
                return old_id if release_litter(old_id, user).released else None

            active = individual.is_active
            left = Bunny.get_or_none(Bunny.individual == individual.id)
            released = ReleasedRabbit(place=released_place(individual))  # the places as the preview counted them
            release_rabbit(individual, posts[-1], user)
            individual.is_active = active
            registered = register_rabbit(
                user,
                may,
                individual=individual,
                kept_position=kept,
                correction_from={
                    **posts[-1].after,
                    "certificate": previous["paper_certificate"],
                    "certificate_type": previous["certificate_type"],
                },
                reason=note,
                created=after_registration,
                source={"kind": "inkorg", "item": item.id} if item is not None else None,
                released=released,
                **args,
            )
            if left is not None and Bunny.select().where(Bunny.id == left.id, Bunny.individual.is_null()).exists():
                # The row it left keeps its number (#556), so the place is not a former one; the old number stays in
                # the history for the lookup and the search (#484)
                F = IndividualFormerNumber
                F.update(breeding_id=None, position=None).where(
                    F.individual == individual.id, F.tx == fn.current_setting("herdbook.former_number_tx", True)
                ).execute()
            if args["certificate_type"] == "digital":
                registered = registered._replace(individual=_sign_correction(registered.individual, user))
            rabbit = registered.individual
            if rabbit.number != old_number:
                parent_registered(rabbit.number)
            if items:
                _invalidate_paper_checks(rabbit, previous, user)
            return registered
    except HerdTrackingError as exc:
        raise RosterActionError(exc.status, exc.title, exc.detail) from exc
    except AttesterGone as exc:
        raise RosterActionError(409, "Conflict", ATTESTER_GONE) from exc
    except SigningUnavailableError as exc:
        raise RosterActionError(503, "Service Unavailable", "Certifikatsignering är tillfälligt otillgänglig") from exc
    except (number_assets.AssetMoveError, OSError) as exc:
        logger.exception("Could not store registration correction assets for individual %s", individual_id)
        raise RosterActionError(
            503, "Service Unavailable", "Registreringen kunde inte rättas. Försök igen senare."
        ) from exc
