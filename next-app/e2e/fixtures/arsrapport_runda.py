"""Fixture for arsrapport-lank.spec.ts, run inside the isolated Playwright API: the seeded round's dates (#303).
`stang` closes it and prints the dates it had, which `aterstall` puts back. Not PUT /rundor: that takes no year more
than one from today's, and the seed's round is 2025."""

import json
import os
import sys
from datetime import date, timedelta


def main(action, *dates):
    if not (
        os.getenv("FLASK_ENV") == "testing"
        and os.getenv("POSTGRES_DB") == "herdbook_test"
        and action in ("stang", "aterstall")
    ):
        raise RuntimeError("Expected the isolated test-api, and stang or aterstall")
    from utils import arsrapport
    from utils.database import DATABASE, YearlyReportRound

    DATABASE.connect(reuse_if_open=True)
    round_ = YearlyReportRound.get(YearlyReportRound.report_year == 2025)
    before = [round_.deadline.isoformat(), round_.end_date.isoformat()]
    past = arsrapport.today() - timedelta(days=2)
    round_.deadline, round_.end_date = [date.fromisoformat(day) for day in dates] if dates else (past, past)
    round_.save()
    return before


if __name__ == "__main__":
    print(json.dumps(main(*sys.argv[1:])))
