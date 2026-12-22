"""
Nightly checks of the data already stored (#15): each finds what a rule written since refuses, so a wrong value
that came in before the rule, or by a path that skips it, is seen. Findings go to the log as a warning.
"""

import json
import logging

from extensions import session_redis

from utils.arsrapport import first_sale_day, sold_after_death
from utils.database import DB_PROXY, HerdTracking, Individual, coerce_date, ht_not_voided, not_voided
from utils.herd_tracking import MOVES
from utils.individual_commands import looks_like_date

logger = logging.getLogger(__name__)
SHOWN = 20  # rabbit numbers named in the log line; the count is always whole


def certificate_dates():
    """#607: the numbers of the rabbits whose paper certificate number looks like a date."""
    candidates = Individual.select(Individual.number, Individual.certificate).where(
        Individual.certificate.regexp(r"^\s*[0-9]{4}-?[0-9]{2}-?[0-9]{2}\s*$") & not_voided()
    )
    return sorted(rabbit.number for rabbit in candidates if looks_like_date(rabbit.certificate))


# What the invariants read. The two tables with voided rows are shadowed, so that no check counts one.
_VIEWS = """
individual as (select * from public.individual where not voided),
herd_tracking as (select * from public.herd_tracking where voided_at is null),
ind as (
  select i.individual_id, i.number, i.origin_herd_id, i.breeding_id, i.death_date,
         split_part(i.number, '-', 1) as prefix, split_part(i.number, '-', 2) as suffix,
         h.herd as origin_code, h.genebank_id,
         b.birth_date, b.litter_number, b.litter_size, b.litter_size6w, b.mother_id, b.father_id, b.breeding_herd_id
  from individual i
  join herd h on h.herd_id = i.origin_herd_id
  left join breeding b using (breeding_id)),
numbered as (  -- a number parse_number reads: herd, year, litter (one digit or more) and place
  select *, substr(suffix, 3, length(suffix) - 3)::numeric as litter
  from ind where number ~ '^[A-Za-z]+[0-9]+-[0-9]{4,}$'),
modern as (select * from numbered where birth_date >= '2015-01-01'),
litters as (  -- a litter's number as its kits carry it
  select breeding_id, breeding_herd_id, extract(year from birth_date) as year,
         min(litter) as litter, count(distinct litter) as litters
  from modern group by 1, 2, 3),
history as (  -- in the history's own order: the birth first on its day
  select ht.*, row_number() over w as pos, lag(herd_id) over w as previous_herd
  from herd_tracking ht
  window w as (partition by individual_id order by herd_tracking_date, (kind <> 'BIRTH'), herd_tracking_id)),
latest as (
  select distinct on (individual_id) * from history order by individual_id, pos desc),
certified as (
  select individual_id from individual where certificate <> '' or digital_certificate is not null
  union select individual_id from digitalcertificatev2 where is_current)
"""

# (id, what is wrong, the count of it): the association's invariants, with the ids of its own list. Left out are the
# four that rise in ordinary use: a kit without a certificate (I1b), a living rabbit no report has named for 13 months
# (I7c), one sold outside the genebank without a certificate (I9b), and a note that sounds like a duplicate (I10b).
INVARIANTS = (
    (
        "I1a",
        "kaniner med både pappersintyg och digitalt intyg",
        "count(*) from individual where certificate is not null and digital_certificate is not null",
    ),
    (
        "I1c",
        "pappersintyg vars nummer inte bara är siffror",
        "count(*) from individual where certificate !~ '^[0-9]+$'",
    ),
    (
        "I2a",
        "nummer med en annan besättning än ursprungsbesättningen",
        "count(*) from ind where prefix <> origin_code",
    ),
    (
        "I2b",
        "nummer med ett annat år än födelseåret",
        "count(*) from ind where suffix ~ '^[0-9]{4,}$' and birth_date >= '2015-01-01' "
        "and substr(suffix, 1, 2)::int <> mod(extract(year from birth_date)::int, 100)",
    ),
    ("I2c", "nummer som inte går att tolka", "count(*) from individual where number !~ '^[GM][0-9]+-[0-9]{3,}$'"),
    (
        "I2d",
        "nummer utan giltigt kullnummer eller plats",
        "count(*) from ind where suffix ~ '^[0-9]+$' and suffix !~ '^[0-9]{2}[1-9][0-9]*[1-9]$' "
        "and birth_date >= '2015-01-01'",
    ),
    ("I2e", "nummer med kull 0", "count(*) from modern where litter = 0"),
    (
        "I3a",
        "kullnummer som två kullar i samma besättning och år delar",
        "count(*) from (select 1 from litters group by breeding_herd_id, year, litter having count(*) > 1) k",
    ),
    (
        "I3b",
        "kullar vars nummer inte följer födelseordningen",
        "count(*) from (select litter_number, lag(litter_number) over (partition by breeding_herd_id, "
        "extract(year from coalesce(birth_date, breed_date + 30)) "
        "order by coalesce(birth_date, breed_date + 30), breeding_id) as previous "
        "from breeding where litter_number is not null) k where litter_number <= previous",
    ),
    (
        "I3c",
        "par av kullar med samma mor inom 35 dagar",
        "count(*) from breeding a join breeding b using (mother_id) where a.breeding_id < b.breeding_id "
        "and abs(a.birth_date - b.birth_date) < 35 and a.birth_date >= '2015-01-01'",
    ),
    (
        "I3d",
        "kullar med ungar men utan födelsedatum",
        "count(distinct breeding_id) from ind where birth_date is null",
    ),
    ("I3e", "kullar vars ungar har olika kullnummer", "count(*) from litters where litters > 1"),
    ("I3f", "nummer med ett annat kullnummer än kullens", "count(*) from numbered where litter_number <> litter"),
    (
        "I4a",
        "kullar med fler levande ungar än antalet levande vid 6 veckor",
        "count(*) from (select 1 from ind group by breeding_id, litter_size6w "
        "having count(*) filter (where death_date is null) > litter_size6w) k",
    ),
    (
        "I4b",
        "kullar med fler registrerade ungar än antalet födda",
        "count(*) from (select 1 from ind group by breeding_id, litter_size having count(*) > litter_size) k",
    ),
    (
        "I4c",
        "kullar med fler levande vid 6 veckor än födda",
        "count(*) from breeding where litter_size6w > litter_size",
    ),
    (
        "I4d",
        "kullar med fler än 9 registrerade ungar",
        "count(*) from (select 1 from ind where breeding_id is not null group by breeding_id having count(*) > 9) k",
    ),
    (
        "I5a",
        "kaniner utan besättningshistorik",
        "count(*) from individual where individual_id not in (select individual_id from herd_tracking)",
    ),
    (
        "I5b",
        "kaniner vars historik inte börjar i ursprungsbesättningen",
        "count(*) from history join individual i using (individual_id) where pos = 1 and herd_id <> i.origin_herd_id",
    ),
    (
        "I5c",
        "flyttar från en annan besättning än den kaninen stod i",
        "count(*) from history where pos > 1 and from_herd_id <> previous_herd",
    ),
    (
        "I5d",
        "dubbla rader i besättningshistoriken",
        "count(*) - count(distinct (individual_id, from_herd_id, herd_id, herd_tracking_date)) from herd_tracking",
    ),
    (
        "I5e",
        "händelser före födelsen",
        "count(*) from herd_tracking join ind using (individual_id) where herd_tracking_date < birth_date",
    ),
    (
        "I5f",
        "kaniner med en annan ursprungsbesättning än kullens",
        "count(*) from ind where breeding_herd_id <> origin_herd_id",
    ),
    (
        "I6a",
        "intygsnummer som flera kaniner har",
        "count(*) from (select 1 from individual where certificate is not null "
        "group by certificate having count(*) > 1) k",
    ),
    (
        "I6b",
        "individnummer som flera kaniner har",
        "count(*) from (select 1 from individual group by number having count(*) > 1) k",
    ),
    (
        "I7a",
        "händelser efter kaninens dödsdatum",
        None,  # _after_death: SQL cannot tell which of the two dates have a made-up day
    ),
    ("I7b", "dödsdatum före födelsen", "count(*) from ind where death_date < birth_date"),
    (
        "I7d",
        "kullar parade efter moderns dödsdatum",
        "count(*) from breeding b join individual m on m.individual_id = b.mother_id "
        "where coalesce(b.breed_date, b.birth_date - 31) > m.death_date",
    ),
    (
        "I7f",  # not on the association's list: a death registered after the litter is held to its mother alone
        "kullar som en förälder dog för tidigt för",
        "count(*) from breeding b left join individual m on m.individual_id = b.mother_id "
        "left join individual f on f.individual_id = b.father_id "
        "where b.birth_date > m.death_date or coalesce(b.birth_date - 38, b.breed_date) > f.death_date",
    ),
    (
        "I7e",
        "dödsdatum i framtiden",
        "count(*) from individual where death_date > (now() at time zone 'Europe/Stockholm')::date",
    ),
    (
        "I8a",
        "kullar med ungar men utan mor eller far",
        "count(distinct breeding_id) from ind where mother_id is null or father_id is null",
    ),
    (
        "I8b",
        "kaniner med en förälder från en annan genbank",
        "count(*) from ind k join ind p on p.individual_id in (k.mother_id, k.father_id) "
        "where p.genebank_id <> k.genebank_id",
    ),
    (
        "I8c",
        "kaniner med en förälder som inte är född före dem",
        "count(*) from ind k join ind p on p.individual_id in (k.mother_id, k.father_id) "
        "where p.birth_date >= k.birth_date",
    ),
    (
        "I8d",
        "kullar med fel kön på en förälder",
        "count(*) from breeding b join individual m on m.individual_id = b.mother_id "
        "join individual f on f.individual_id = b.father_id where m.sex <> 'female' or f.sex <> 'male'",
    ),
    (
        "I9a",
        "kaniner utan intyg som flyttat till en annan medlems besättning",
        "count(*) from latest l join individual i using (individual_id) join herd h on h.herd_id = l.herd_id "
        "where l.herd_id <> i.origin_herd_id and h.herd not in ('GX1', 'MX1') "
        "and individual_id not in (select individual_id from certified)",
    ),
    (
        "I10a",
        "namn som två ungar i samma kull delar",
        "count(*) from (select 1 from individual where name <> '' group by breeding_id, name having count(*) > 1) k",
    ),
)


def _after_death():
    """The events after the rabbit's death, by the rule a new sale meets (sold_after_death)."""
    rows = (
        HerdTracking.select(HerdTracking, Individual)
        .join(Individual)
        .where(ht_not_voided(), not_voided(), HerdTracking.herd_tracking_date > Individual.death_date)
    )
    return sum(
        sold_after_death(
            row.individual_id,
            coerce_date(row.individual.death_date),
            first_sale_day(row) if row.kind in MOVES else coerce_date(row.herd_tracking_date),
        )
        is not None
        for row in rows
    )


def invariant_counts():
    """{id: how many break it}."""
    counts = " union all ".join(f"select '{key}', {count}" for key, _, count in INVARIANTS if count)
    return dict(DB_PROXY.execute_sql(f"with {_VIEWS} {counts}").fetchall()) | {"I7a": _after_death()}


def risen():
    """
    [(id, what is wrong, before, now)] of the invariants more rabbits break than the night before. The old register
    left some broken, so a count warns only when it rises. The counts of the last night are kept in Redis; without
    them (the first night) nothing has risen.
    """
    # Production and the demo share the store, so each database has its own key.
    key, now = f"data-checks:{DB_PROXY.database}", invariant_counts()
    before = json.loads(session_redis.get(key) or "{}")
    session_redis.set(key, json.dumps(now))
    return [(k, text, before[k], now[k]) for k, text, _ in INVARIANTS if now[k] > before.get(k, now[k])]


def run():
    """The nightly leader job's checks (herdbook._data_checks)."""
    if found := certificate_dates():
        shown = ", ".join(found[:SHOWN]) + (" …" if len(found) > SHOWN else "")
        logger.warning("%s kaniner har ett intygsnummer som ser ut som ett datum: %s", len(found), shown)
    for key, text, before, now in risen():
        logger.warning("Fler %s än i går: %s, i går %s (%s)", text, now, before, key)
