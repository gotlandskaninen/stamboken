"""
The register extract (before the report) and the receipt (after it) as PDFs, from one template (spec 9, fråga 36).
Neither carries the account or a buyer's name, town or contact details.
"""

import re
from datetime import date
from pathlib import Path

from jinja2 import Environment, FileSystemLoader
from peewee import JOIN
from weasyprint import HTML

import utils.arsrapport as arsrapport
from utils.database import Breeding, HerdTracking, Individual, Weight, ht_not_voided
from utils.herd_tracking import latest_death_op

_TEMPLATE_DIR = Path(__file__).resolve().parent.parent / "templates" / "arsrapport"
# nosemgrep: python.flask.security.xss.audit.direct-use-of-jinja2.direct-use-of-jinja2
_ENV = Environment(loader=FileSystemLoader(str(_TEMPLATE_DIR)), autoescape=True)
_SEX = {"female": "hona", "male": "hane", "eunuch": "kastrat"}
_HEALTH = {None: "Ej besvarad", "inga": "Inga sjukdomsfall eller defekter"}
_HULL = {"low": "mager", "normal": "normal", "high": "fet"}


# Mails are plain text: no autoescape, or names would be garbled (as in utils/mail.py).
_TEXT_ENV = Environment(loader=FileSystemLoader(str(_TEMPLATE_DIR)), autoescape=False)  # nosemgrep


def render_pdf(context) -> bytes:
    """The PDF of a context from `extract_context` or `receipt_context`."""
    html = _ENV.get_template("registerutdrag.html").render(**context)
    # base_url: the template finds fonts and logo under ../certificates/ with no network.
    return HTML(string=html, base_url=str(_TEMPLATE_DIR)).write_pdf()


def render_text(context) -> str:
    """The same facts as plain text, for the mail. Build the context once and render both from it."""
    text = _TEXT_ENV.get_template("registerutdrag.txt").render(**context)
    return re.sub(r"\n{3,}", "\n\n", text).strip()  # the macros leave blank lines; one is enough


def _numbers(ids):
    return dict(Individual.select(Individual.id, Individual.number).where(Individual.id.in_(list(ids))).tuples())


def _latest_weights(ids):
    """The newest weight of each rabbit: the rows run oldest first, so the last one read wins."""
    rows = Weight.select().where(Weight.individual.in_(list(ids))).order_by(Weight.weight_date, Weight.id)
    return {row.individual_id: row.weight for row in rows}


def _sold_and_dead(herd, round_):
    """The rabbits the herd sold (a TRANSFER out of it) or lost (a death date, held by it then) during the year."""
    year = round_.report_year
    first, last = date(year, 1, 1), date(year, 12, 31)
    report = arsrapport.current_report(herd, round_)
    written = (  # the submissions' data by operation id: a sale given without its day shows its month (5.3)
        {str(op): sub.data for sub in arsrapport._submissions(report) for op in sub.operation_ids}  # pylint: disable=protected-access
        if report
        else {}
    )
    sold = (
        HerdTracking.select(HerdTracking.individual, HerdTracking.herd_tracking_date, HerdTracking.operation_id)
        .where(
            HerdTracking.kind == "TRANSFER",
            HerdTracking.from_herd == herd.id,
            HerdTracking.herd_tracking_date.between(first, last),
            ht_not_voided(),
        )
        .order_by(HerdTracking.herd_tracking_date, HerdTracking.id)
    )
    sold = list(sold)
    dialog = arsrapport.month_only([row.operation_id for row in sold])  # the sale dialog's, without their day
    sold = [
        (
            row.individual_id,
            row.herd_tracking_date,
            str(row.operation_id) in dialog
            or arsrapport.dayless(written.get(str(row.operation_id)), row.individual_id, "sald"),
        )
        for row in sold
    ]
    deaths = Individual.select(Individual.id, Individual.death_date).where(Individual.death_date.between(first, last))
    dead = [
        (row.id, row.death_date, arsrapport.death_precision(row.id, latest_death_op(row.id)))
        for row in deaths.order_by(Individual.death_date, Individual.id)
        if arsrapport._holder_on(row.id, row.death_date, set()) == herd.id  # pylint: disable=protected-access
    ]
    numbers = _numbers([i for i, _, _ in sold + dead])
    width = {arsrapport.DAY: 10, arsrapport.MONTH: 7, arsrapport.YEAR: 4}  # "2025-11-12", "2025-11", "2025"
    return (
        [{"number": numbers[i], "date": day.isoformat()[: 7 if dayless_ else 10]} for i, day, dayless_ in sold],
        [{"number": numbers[i], "date": day.isoformat()[: width[precision]]} for i, day, precision in dead],
    )


def _litters(herd, year):
    mother, father = Individual.alias(), Individual.alias()
    rows = (
        Breeding.select(
            Breeding,
            mother.number.alias("mother_number"),
            mother.name.alias("mother_name"),
            father.number.alias("father_number"),
            father.name.alias("father_name"),
        )
        .join(mother, on=(Breeding.mother == mother.id), join_type=JOIN.LEFT_OUTER)
        .join(father, on=(Breeding.father == father.id), join_type=JOIN.LEFT_OUTER)
        .where(Breeding.breeding_herd_id == herd.id, Breeding.birth_date.between(date(year, 1, 1), date(year, 12, 31)))
        .order_by(Breeding.birth_date, Breeding.id)
        .objects()
    )
    return [
        {
            "date": row.birth_date.isoformat(),
            "number": row.litter_number,
            "mother": row.mother_number,
            "mother_name": row.mother_name,
            "father": row.father_number,
            "father_name": row.father_name,
            "born": row.litter_size,
            "alive": row.litter_size6w,
        }
        for row in rows
    ]


def extract_context(herd, round_) -> dict:
    year = round_.report_year
    rows = [row for row in arsrapport.report_list(herd, year) if not row["frivillig"]]  # #541: the list only
    weights = _latest_weights(row["id"] for row in rows)
    sold, dead = _sold_and_dead(herd, round_)
    rabbits = [
        {
            "number": row["number"],
            "name": row["name"],
            "sex": _SEX.get(row["sex"], row["sex"]),
            "born": row["birth_date"],
            "last_reported": row["last_reported"],
            "weight": weights.get(row["id"]),
        }
        for row in rows
    ]
    return {
        "mode": "utdrag",
        "herd": herd.herd,
        "year": year,
        "rabbits": rabbits,
        "sold": sold,
        "dead": dead,
        "litters": _litters(herd, year),
    }


def register_extract_pdf(herd, round_) -> bytes:
    """The rabbits the register holds in `herd` on 31 December, and its sold, dead and litters that year."""
    return render_pdf(extract_context(herd, round_))


def _choice(entry, waiting=False):
    if entry.val == "kvar":
        return "Finns kvar"
    if entry.val == "dod":
        return "Död"
    if entry.val == "sald":
        sold = "Såld " + ("utanför genbanken" if entry.sald["till"] == "utanfor" else f"till {entry.sald['till']}")
        return sold + (", väntar på genbanksansvarig" if waiting else "")  # a proposal (5.9)
    return "Ej angiven"


def receipt_context(report, submission) -> dict:
    """What the submission reported: each rabbit's choice, weight and hull, and the health answer."""
    data = submission.data
    entries = arsrapport._entries(data.get("rabbits") or {})  # pylint: disable=protected-access
    numbers, waiting = _numbers(entries), arsrapport._waiting_sales(data)  # pylint: disable=protected-access
    rabbits = [
        {
            "number": numbers[rabbit],
            "choice": _choice(entry, str(rabbit) in waiting),
            "when": _when(entry.dod or entry.sald),
            "weight": entry.vikt,
            "hull": _HULL.get(entry.hull),
        }
        for rabbit, entry in sorted(entries.items(), key=lambda item: numbers[item[0]])
    ]
    besides = data.get("salda_direkt") or []  # sold in the year without the report: the sale dialog's, or Sälj
    sold_numbers = _numbers(sale["individual_id"] for sale in besides)
    rabbits += [
        {
            "number": sold_numbers[sale["individual_id"]],
            "choice": "Såld " + ("utanför genbanken" if sale["till"] == "utanfor" else f"till {sale['till']}"),
            "when": _when(sale),
            "weight": None,
            "hull": None,
        }
        for sale in besides
    ]
    health = data.get("health")
    diseases = [_disease(name, value) for name, value in (data.get("diseases") or {}).items()]
    named = _numbers(d["individual_id"] for d in data.get("defects") or [])
    defects = [{"number": named.get(d["individual_id"]), "text": d["beskrivning"]} for d in data.get("defects") or []]
    # a paper form came in on received_on; created_at is only when it was entered (the mail text says the same). An
    # answer by link to a paper report keeps the day the form came (step 6), which decides "i tid".
    received = data.get("received_on") if submission.source == "paper" else None
    if received is None and arsrapport.from_paper(report):
        received = f"{report.received_at.astimezone(arsrapport.STOCKHOLM):%Y-%m-%d}"
    return {
        "mode": "kvittens",
        "herd": report.herd.herd,
        "year": report.round.report_year,
        "received": received or submission.created_at.astimezone(arsrapport.STOCKHOLM).strftime("%Y-%m-%d %H:%M"),
        "rabbits": rabbits,
        "health": _HEALTH.get(health, "Sjukdomsfall eller defekter"),
        "diseases": diseases,
        "defects": defects,
    }


def receipt_pdf(report, submission) -> bytes:
    """What the submission reported: each rabbit's choice, weight and hull, and the health answer."""
    return render_pdf(receipt_context(report, submission))


def _disease(name, value):
    label = (value.get("namn") or name) if name == "annat" else name
    return f"{label}: {value['antal']} st" + (f", {value['alder']}" if value.get("alder") else "")


def _when(month):
    """A death's or sale's date as given: "2025-05-12", "2025-05", or a death's year alone, "2025" (#167)."""
    if not month:
        return None
    parts = [f"{month['ar']}"] + [f"{month[key]:02d}" for key in ("manad", "dag") if month.get(key)]
    return "-".join(parts)
