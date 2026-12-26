"""
The towns of Sweden that the rabbit ads use (#60), from data/orter.json.

A town is a (name, county) pair. scripts/build-orter.py writes the file; nothing is fetched at run time.
"""

import json
from functools import cache
from pathlib import Path
from typing import NamedTuple

from utils.postal import normalize_postal_code

PATH = Path(__file__).resolve().parent / "data" / "orter.json"


class Town(NamedTuple):
    name: str
    region: str
    lat: float
    lon: float


@cache
def _index():
    by_pair, by_code = {}, {}
    for *fields, codes in json.loads(PATH.read_text(encoding="utf-8"))["towns"]:
        town = Town(*fields)
        by_pair[town.name, town.region] = town
        by_code.update(dict.fromkeys(codes, town))
    return by_pair, by_code


def find(name, region):
    """The town with exactly this name and county, or None."""
    return _index()[0].get((name, region))


def by_postal_code(code):
    """The town of a postal code, written "623 55" or "62355"; anything else → None."""
    try:
        code = normalize_postal_code(code)
    except ValueError:
        return None
    return _index()[1].get(code.replace(" ", "")) if code else None
