"""
Min besättning's "Gamla kaniner att se över" (#420): the herd's rabbits that the register holds as alive, that nobody
has seen since the year before the report year, and that the year's report does not show. Only the herd knows what
became of them, so the herd says it: dead with the date unknown, alive, or sold outside the genebank without a buyer.

The list and the report never overlap: the list leaves out every rabbit `report_list` shows, the optional part
(#541) and the submitted report's own rabbits included.
"""

from datetime import date, timedelta

from peewee import JOIN, fn

from utils.arsrapport import (
    _last_sign,
    _seen_since_year_before,
    current_report,
    get_round,
    lock_report,
    partial_date,
    report_list,
    today,
)
from utils.data_access import MAX_GESTATION_DAYS
from utils.database import (
    DB_PROXY,
    LIFE_SIGN_KINDS,
    OUTSIDE_GENEBANK_HERDS,
    Breeding,
    Herd,
    HerdTracking,
    Individual,
    YearlyReportRound,
    YearlyReportRoundGenebank,
    current_holder_row,
    ht_not_voided,
    latest_ht_per_individual,
    not_voided,
)
from utils.herd_tracking import HerdTrackingError
from utils.individual_commands import (
    IndividualRefused,
    RecordAttestation,
    RecordDeath,
    TransferIndividual,
    execute,
)

NOT_LISTED = "Kaninen står inte längre på listan. Ladda om sidan."
CHANGED = "Kaninen har ändrats under tiden. Ladda om sidan."
FORBIDDEN = "Du får inte ändra kaninen."
BEFORE_BIRTH = "Året är före kaninens födelse."
BEFORE_SEEN = "Kaninen sågs i Stamboken senare än så: {}."
ALIVE_IN_REPORT = "Kaninen levde {} enligt en årsrapport. Välj ett senare år."
FATHER_LATER = "Kaninen är far till en kull född {}. Välj ett senare år."


def shown_for(herd):
    """
    shortcut: Gotland only. Mellerud's register waits for its correction (Jonas 2026-12-17); add it here after that.
    """
    return herd.herd not in OUTSIDE_GENEBANK_HERDS and herd.genebank.name.startswith("Gotland")


def report_year(herd, day):
    """The year whose report the list keeps out of: the genebank's open round (the oldest), else `day`'s year."""
    open_round = (
        YearlyReportRound.select(YearlyReportRound.report_year)
        .join(YearlyReportRoundGenebank)
        .where(
            YearlyReportRoundGenebank.genebank == herd.genebank_id,
            YearlyReportRound.start_date <= day,
            YearlyReportRound.end_date >= day,
        )
        .order_by(YearlyReportRound.report_year)
        .first()
    )
    return open_round.report_year if open_round else day.year


def old_rabbits(herd, day=None):
    """The list, sorted on number: (year, rows) with each rabbit's id, number, name, sex, birth date and last sign."""
    day = day or today()
    year = report_year(herd, day)
    if not shown_for(herd):
        return year, []
    in_herd = HerdTracking.select(HerdTracking.individual).where(HerdTracking.herd == herd.id)
    holder = latest_ht_per_individual().where(HerdTracking.individual.in_(in_herd)).alias("holder")
    rows = (
        Individual.select(
            Individual.id,
            Individual.number,
            Individual.name,
            Individual.sex,
            Individual.death_note,
            Individual.certificate,
            Individual.digital_certificate,
            Breeding.birth_date,
            holder.c.life_sign_date.alias("seen"),
        )
        .join(holder, on=((holder.c.i_id == Individual.id) & (holder.c.rank == 1)))
        .switch(Individual)
        .join(Breeding, JOIN.LEFT_OUTER, on=(Individual.breeding == Breeding.id))
        .where(holder.c.herd == herd.id, not_voided(), Individual.death_date.is_null())
        .order_by(Individual.number)
    )
    # any note is a death, as on the report's list (_alive_on_list); one of blanks is none there either
    alive = {row["id"]: row for row in rows.dicts() if not (row["death_note"] or "").strip()}
    # A set, not NOT(...): the rule's NULL parents and death dates would make a negation drop every rabbit.
    seen = Individual.select(Individual.id).where(Individual.id.in_(sorted(alive)), _seen_since_year_before(year))
    round_ = get_round(year)
    report = current_report(herd, round_) if round_ else None
    shown = {row["id"] for row in report_list(herd, year, report)}
    keep = alive.keys() - {rabbit for (rabbit,) in seen.tuples()} - shown
    return year, [
        {
            "id": row["id"],
            "number": row["number"],
            "name": row["name"],
            "sex": row["sex"],
            "birth_date": row["birth_date"].isoformat() if row["birth_date"] else None,
            "seen": row["seen"].isoformat() if row["seen"] else None,
            "certificate": bool(row["certificate"] or row["digital_certificate"]),
        }
        for row in alive.values()
        if row["id"] in keep
    ]


def death_note(year, butchered):
    """The note a death without a date gets; a known year goes first, where ADR-0011 reads it."""
    text = f"{'Slaktad' if butchered else 'Död'}, datum okänt"
    return f"{year} {text}" if year else text


def _still_old(ctx, herd, row, year):
    """
    Under the rabbit's lock, the rabbit is still the list's `row`: the same number (a renumbering may have moved
    it), alive by date and note, held by `herd`, not seen since the year before `year` (another actor's Lever, or a
    litter it is a parent of), and no other life sign since the list was read (a backdated one).
    """
    stored, rabbit = ctx.stored, ctx.individual.id
    holder = current_holder_row(rabbit)
    seen = (
        HerdTracking.select(fn.MAX(HerdTracking.herd_tracking_date))
        .where(HerdTracking.individual == rabbit, ht_not_voided(), HerdTracking.kind.in_(LIFE_SIGN_KINDS))
        .scalar()
    )
    if (
        stored.number != row["number"]
        or stored.death_date is not None
        or (stored.death_note or "").strip()
        or holder is None
        or holder.herd_id != herd.id
        or (seen.isoformat() if seen else None) != row["seen"]
        or Individual.select().where(Individual.id == rabbit, _seen_since_year_before(year)).exists()
    ):
        raise IndividualRefused(CHANGED)


def _death_year(rabbit, year, row):
    """A death in `year` after the rabbit's birth and after it was last alive, as the report's _lived_after asks."""
    if row["birth_date"] and year < int(row["birth_date"][:4]):
        raise IndividualRefused(BEFORE_BIRTH)
    sign = _last_sign(rabbit, set())  # its litters as the mother too
    if sign is not None:
        seen, strict, _ = sign
        if year < seen.year:
            raise IndividualRefused(BEFORE_SEEN.format(seen.isoformat()))
        if year == seen.year and strict:  # alive on 31 December, so not dead that year
            raise IndividualRefused(ALIVE_IN_REPORT.format(seen.isoformat()))
    # a father lived at the mating: its registered date, else the earliest the birth allows
    litters = Breeding.select(Breeding.birth_date, Breeding.breed_date).where(
        Breeding.father == rabbit, Breeding.birth_date.is_null(False)
    )
    for born, mated in litters.order_by(Breeding.birth_date.desc()).tuples():
        if year < (mated or born - timedelta(days=MAX_GESTATION_DAYS)).year:
            raise IndividualRefused(FATHER_LATER.format(born.isoformat()))


def _commands(choice, herd, row, details, day):
    """The rabbit's command for `choice`, built under its lock; the checks the commands do not make themselves."""
    if choice == "lever":
        return lambda ctx: [RecordAttestation(herd.herd, day.isoformat())]
    if choice == "dod":
        year = details["ar"]
        changes = {"death_note": death_note(year, details["slaktad"]), "butchered": details["slaktad"]}

        def death(ctx):
            if year is not None:
                _death_year(ctx.individual.id, year, row)
            return [RecordDeath(changes)]

        return death
    outside = Herd.select(Herd.herd).where(Herd.genebank == herd.genebank_id, Herd.herd.in_(OUTSIDE_GENEBANK_HERDS))
    when = partial_date(details["ar"], details["manad"], details.get("dag"), day)
    buyer = {"not_recorded": True, **({"no_proof_reason": details["orsak"]} if details.get("orsak") else {})}
    month_only = details.get("dag") is None
    return lambda ctx: [TransferIndividual(outside.scalar(), when.isoformat(), buyer=buyer, month_only=month_only)]


def settle(user, herd, rabbits, choice, details, day=None):
    """
    Saves `choice` (dod, lever, sald) for each of `rabbits`, (id, number) pairs as the list showed them, each on its
    own: one refused leaves the others saved. Returns [{"number", "error"?}] in the order given. Under the report's
    lock, as Skicka takes it, the list is read again, so a rabbit the report took meanwhile is refused.
    """
    day = day or today()
    results = []
    with DB_PROXY.atomic():
        year = report_year(herd, day)
        round_ = get_round(year)
        if round_ is not None:
            lock_report(round_, herd)
        listed = {row["id"]: row for row in old_rabbits(herd, day)[1]}
        for rabbit, number in rabbits:
            row = listed.get(rabbit)
            try:
                if row is None or row["number"] != number:
                    raise IndividualRefused(NOT_LISTED)
                build = _commands(choice, herd, row, details, day)
                with DB_PROXY.atomic():  # a savepoint: a refusal undoes this rabbit only

                    def translate(ctx, build=build, row=row):
                        _still_old(ctx, herd, row, year)
                        return build(ctx)

                    execute(user, rabbit, translate)
                results.append({"number": number, "id": rabbit})
            except (IndividualRefused, HerdTrackingError) as refused:
                message = str(refused)
                results.append({"number": number, "error": FORBIDDEN if message == "Forbidden" else message})
        if choice == "lever":  # which of them the report's list now shows: certified, held on 31 December
            report = current_report(herd, round_) if round_ else None
            shown = {row["id"] for row in report_list(herd, year, report)}
            for result in results:
                if "error" not in result:
                    result["rapport"] = result["id"] in shown
    for result in results:
        result.pop("id", None)
    return results


def valid_details(choice, body, day):
    """The body's details for `choice`, or a Swedish ValueError (a 400)."""
    if choice == "lever":
        return {}
    if choice == "dod":
        dod = body.get("dod")
        if not isinstance(dod, dict):
            raise ValueError("Skicka dödsfallet som ett objekt.")
        year, butchered = dod.get("ar"), dod.get("slaktad", False)
        if not isinstance(butchered, bool):
            raise ValueError("Slaktad är ja eller nej.")
        if year is not None and (not _is_int(year) or not 1900 <= year <= day.year):
            raise ValueError(f"Ange ett år mellan 1900 och {day.year}, eller inget år.")
        return {"ar": year, "slaktad": butchered}
    if choice == "sald":
        sald = body.get("sald")
        if not isinstance(sald, dict):
            raise ValueError("Ange år och månad, och dagen om den är känd.")
        year, month, dom, reason = sald.get("ar"), sald.get("manad"), sald.get("dag"), sald.get("orsak")
        try:
            if not (_is_int(year) and _is_int(month) and (dom is None or _is_int(dom))):
                raise ValueError
            when = date(year, month, 1 if dom is None else dom)
        except (ValueError, OverflowError) as exc:
            raise ValueError("Ange år och månad, och dagen om den är känd.") from exc
        if when > day:
            raise ValueError("Försäljningen kan inte ligga i framtiden.")
        if reason is not None and not isinstance(reason, str):
            raise ValueError("Välj en av orsakerna till att försäljningsbeviset saknas.")
        return {"ar": year, "manad": month, "dag": dom, "orsak": reason}
    raise ValueError("Välj död, lever eller såld.")


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)
