#!/usr/bin/env python3
"""Build app/utils/data/orter.json, the towns the rabbit ads use, from GeoNames' SE.zip (CC BY 4.0).

Usage: python3 -I scripts/build-orter.py <path to SE.zip> <date of the download, YYYY-MM-DD>
"""

import json
import re
import sys
import zipfile
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path
from statistics import median

OUT = Path(__file__).resolve().parent.parent / "app" / "utils" / "data" / "orter.json"
NAME = re.compile(r"[A-Za-zÅÄÖÉÜåäöéü]+([ -][A-Za-zÅÄÖÉÜåäöéü]+)*")


def build(rows):
    # A few rows have no county: take it from the postal codes with the same first three digits.
    nearby = defaultdict(set)
    for row in rows:
        if row[3]:
            nearby[row[1][:3]].add(row[3])

    towns = defaultdict(list)
    for row in rows:
        code = row[1].replace(" ", "")
        # GeoNames has a few names with Â for Ä, in capitals, or in lower case.
        name = row[2].replace("Â", "Ä").title()
        region = row[3]
        if not region:
            if len(nearby[row[1][:3]]) != 1:
                sys.exit(f"No county can be chosen for {code} {name}")
            (region,) = nearby[row[1][:3]]
        if not (re.fullmatch(r"\d{5}", code) and NAME.fullmatch(name) and NAME.fullmatch(region)):
            sys.exit(f"Odd row: {code!r} {name!r} {region!r}")
        towns[name, region].append((float(row[9]), float(row[10]), code))

    # A postal code finds one town, so it may be in only one.
    uses = Counter(code for places in towns.values() for code in {place[2] for place in places})
    shared = sorted(code for code, count in uses.items() if count > 1)
    if shared:
        sys.exit(f"Postal codes in more than one town: {shared}")

    return [
        [
            name,
            region,
            round(median(place[0] for place in places), 2),
            round(median(place[1] for place in places), 2),
            sorted({place[2] for place in places}),
        ]
        for (name, region), places in sorted(towns.items())
    ]


def main(source, day):
    with zipfile.ZipFile(source) as archive:
        text = archive.read("SE.txt").decode("utf-8")
    data = {
        "source": "GeoNames, CC BY 4.0",
        "date": date.fromisoformat(day).isoformat(),
        "towns": build([line.split("\t") for line in text.splitlines()]),
    }
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(data['towns'])} towns, {OUT.stat().st_size} bytes")


if __name__ == "__main__":
    main(*sys.argv[1:])
