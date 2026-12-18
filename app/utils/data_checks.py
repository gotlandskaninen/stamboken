"""
Nightly checks of the data already stored (#15): each finds what a rule written since refuses, so a wrong value
that came in before the rule, or by a path that skips it, is seen. Findings go to the log as a warning.
"""

import logging

from utils.database import Individual, not_voided
from utils.individual_commands import looks_like_date

logger = logging.getLogger(__name__)
SHOWN = 20  # rabbit numbers named in the log line; the count is always whole


def certificate_dates():
    """#607: the numbers of the rabbits whose paper certificate number looks like a date."""
    candidates = Individual.select(Individual.number, Individual.certificate).where(
        Individual.certificate.regexp(r"^\s*[0-9]{4}-?[0-9]{2}-?[0-9]{2}\s*$") & not_voided()
    )
    return sorted(rabbit.number for rabbit in candidates if looks_like_date(rabbit.certificate))


def run():
    """The nightly leader job's checks (herdbook._data_checks)."""
    if found := certificate_dates():
        shown = ", ".join(found[:SHOWN]) + (" …" if len(found) > SHOWN else "")
        logger.warning("%s kaniner har ett intygsnummer som ser ut som ett datum: %s", len(found), shown)
