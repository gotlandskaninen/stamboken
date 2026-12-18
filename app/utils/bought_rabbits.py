"""
Rabbits a member bought and that wait in GX1/MX1 until the member's herd takes them (#507).

A sale into GX1/MX1 can name a member (herd_tracking.buyer_member). Once that member's membership has an active
herd in the rabbit's genebank, any person in the membership may move the rabbit there: a TRANSFER under the policy
table through `BoughtGrant`, dated the herd's start date, never before the purchase and never after today.
"""

from datetime import datetime
from zoneinfo import ZoneInfo

from utils.arsrapport import lock_report
from utils.database import (
    DB_PROXY,
    OUTSIDE_GENEBANK_HERDS,
    Genebank,
    HerdTracking,
    Individual,
    Member,
    Membership,
    YearlyHerdReport,
    YearlyReportRound,
    coerce_date,
    current_holder_row,
    ht_not_voided,
    not_voided,
)
from utils.herd_tracking import active_herd_in
from utils.individual_commands import IndividualRefused, certified, record_sale
from utils.individual_policy import Role

NOT_WAITING = "Kaninen väntar inte på att flyttas till din besättning. Ladda om sidan."


def _today():
    return datetime.now(ZoneInfo("Europe/Stockholm")).date()


def user_membership_ids(user):
    """The active memberships the user belongs to through a person row that has not ended."""
    query = (
        Member.select(Member.membership)
        .join(Membership)
        .where(Member.user == user.id, Member.end_date.is_null(True), Membership.membership_status == "active")
    )
    return {row.membership_id for row in query}


def _waiting_sale(individual_id, membership_ids):
    """
    The active sale row that holds the rabbit in GX1/MX1 for a member of `membership_ids`, with the herd it may move
    to; None when the rabbit is held elsewhere, by another buyer, or the membership has no active herd in its genebank.
    A rabbit without a certificate stays outside the genebank (individuals._validate_sale), so it does not wait.
    """
    rabbit = Individual.select().where(Individual.id == individual_id, certified(), not_voided()).first()
    if rabbit is None or not rabbit.alive:  # a dead or voided rabbit is not moved
        return None
    row = current_holder_row(individual_id)
    if row is None or row.kind not in ("TRANSFER", "CORRECTION") or row.herd.herd not in OUTSIDE_GENEBANK_HERDS:
        return None
    if row.buyer_member_id is None:
        return None
    buyer = Member.get_or_none(Member.id == row.buyer_member_id)
    if buyer is None or buyer.end_date is not None or buyer.membership_id not in membership_ids:
        return None
    herd = active_herd_in(buyer.membership_id, row.herd.genebank_id)
    return (row, herd) if herd is not None else None


def move_date(herd, bought_on, today=None):
    """
    The herd's start date, but not before the purchase and not after today. Today when the herd has no start date or
    a yearly report for the year of that date (start clamped to the purchase and today), or a later year, is
    submitted already.
    """
    today = today or _today()
    start = herd.start_date
    if start is None:
        return today
    day = min(max(start, coerce_date(bought_on)), today)
    submitted = (
        YearlyHerdReport.select()
        .join(YearlyReportRound)
        .where(
            YearlyHerdReport.herd == herd.id,
            YearlyHerdReport.status == "submitted",
            YearlyReportRound.report_year >= day.year,  # a later year's report holds the rabbit's place too
        )
        .exists()
    )
    return today if submitted else day


def waiting(user):
    """The rabbits waiting for the user's membership: number, name, genebank, bought_on, herd, move_date."""
    membership_ids = user_membership_ids(user)
    if not membership_ids:
        return []
    candidates = (
        HerdTracking.select(HerdTracking.individual)
        .join(Member, on=(HerdTracking.buyer_member == Member.id))
        .where(Member.membership.in_(membership_ids), ht_not_voided())
        .distinct()
    )
    found = []
    for individual in Individual.select().where(Individual.id.in_(candidates)).order_by(Individual.id):
        hit = _waiting_sale(individual.id, membership_ids)
        if hit is None:
            continue
        row, herd = hit
        bought_on = coerce_date(row.herd_tracking_date)
        found.append(
            {
                "individual_id": individual.id,
                "number": individual.number,
                "name": individual.name,
                "genebank": Genebank.get_by_id(row.herd.genebank_id).name,
                "bought_on": bought_on,
                "herd": herd.herd,
                "move_date": move_date(herd, bought_on),
                "target": herd,
                "sale_id": row.id,
            }
        )
    return found


class BoughtGrant:
    """
    BUYER_MEMBER on a rabbit that waits in GX1/MX1 for the user's membership (individual_commands.Grant). It takes
    the rabbit to one herd only: `record` runs after the commands, in their transaction, and refuses anything else.
    `sale_id`: the purchase the move was dated from; read under the rabbit's lock, a corrected one is no longer it.
    """

    def __init__(self, herd_id, sale_id=None):
        self.herd_id, self.sale_id = herd_id, sale_id

    def roles(self, user, individual):
        hit = _waiting_sale(individual.id, user_membership_ids(user))
        ok = hit is not None and hit[1].id == self.herd_id and self.sale_id in (None, hit[0].id)
        return frozenset({Role.BUYER_MEMBER}) if ok else frozenset()

    def roles_in(self, user, herd):
        return frozenset()

    def record(self, ctx):
        row = current_holder_row(ctx.individual.id)
        if row is None or row.herd_id != self.herd_id:
            raise IndividualRefused("Forbidden")


def move_waiting(user, numbers):
    """
    Moves the rabbits `numbers` to the membership's herds, all or none. Returns the moved rabbits as listed by
    `waiting`; raises IndividualRefused(NOT_WAITING) when one of them does not wait for the user, or no longer does
    when its lock is taken.
    """
    todo = {w["number"]: w for w in waiting(user)}
    if not set(numbers) <= todo.keys():
        raise IndividualRefused(NOT_WAITING)
    moves = sorted((todo[n] for n in set(numbers)), key=lambda w: w["individual_id"])
    with DB_PROXY.atomic():
        # The reports a move can fall in, locked as Skicka locks them, before the rabbits; the date is read again
        # under them, so a report sent meanwhile dates the move today.
        first_year = min(w["bought_on"].year for w in moves)  # a move is never dated before the purchase
        rounds = list(YearlyReportRound.select().where(YearlyReportRound.report_year >= first_year))
        for herd in sorted({w["target"].id: w["target"] for w in moves}.values(), key=lambda h: h.id):
            for round_ in sorted(rounds, key=lambda r: r.id):
                lock_report(round_, herd)
        for w in moves:
            w["move_date"] = move_date(w["target"], w["bought_on"])
            try:
                record_sale(
                    user,
                    w["individual_id"],
                    w["target"].herd,
                    w["move_date"].isoformat(),
                    grant=BoughtGrant(w["target"].id, w["sale_id"]),
                )
            except IndividualRefused as refused:
                if str(refused) == "Forbidden":
                    raise IndividualRefused(NOT_WAITING) from refused
                raise
    return moves
