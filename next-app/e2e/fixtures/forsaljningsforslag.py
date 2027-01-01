"""Fixture for manager-inkorg-forsaljning.spec.ts, run inside the isolated Playwright API: a new herd whose report of a
closed 2019 round has two sales waiting. New herds each run, so a retry never meets a decided sale."""

import json
import os
import secrets
import uuid
from datetime import date, datetime, timezone


def main():
    if not (
        os.getenv("FLASK_ENV") == "testing"
        and os.getenv("POSTGRES_DB") == "herdbook_test"
        and os.getenv("MAIL_MODE", "log") == "log"
        and os.getenv("DEMO_INSTANCE", "false").lower() == "false"
    ):
        raise RuntimeError("Expected the isolated test-api with log-only mail")
    from utils import sale_proposal
    from utils.database import (
        DB_PROXY,
        Breeding,
        Genebank,
        Herd,
        HerdTracking,
        Individual,
        User,
        YearlyHerdReport,
        YearlyReportRound,
        YearlyReportRoundGenebank,
        YearlyReportSubmission,
    )

    genebank = Genebank.get(Genebank.name == "Gotlandskanin")
    manager = User.get(User.username == "test-gk-manager")
    born = date(2017, 5, 1)

    def herd():
        name = f"G{secrets.randbelow(900000) + 100000}"  # a herd code has at most six digits
        return Herd.create(genebank=genebank, herd=name, is_active=True)

    with DB_PROXY.atomic():
        seller, buyer = herd(), herd()
        round_, _ = YearlyReportRound.get_or_create(
            report_year=2019,
            defaults={"start_date": date(2019, 12, 1), "end_date": date(2020, 3, 1), "created_by": manager},
        )
        # activated, so that the status view still lists the closed round's herds
        YearlyReportRoundGenebank.get_or_create(
            round=round_, genebank=genebank, defaults={
                "activated_by": manager,
                "activated_at": datetime(2019, 12, 1, tzinfo=timezone.utc),
                "send_at": date(2019, 12, 1),
                "sent_at": datetime(2019, 12, 1, tzinfo=timezone.utc),
            },
        )
        report = YearlyHerdReport.create(
            herd=seller, round=round_, report_date=date(2020, 1, 5), data="{}", status="submitted", source="login"
        )
        submission = YearlyReportSubmission.create(
            report=report,
            submission_key=uuid.uuid4(),
            created_at=datetime(2020, 1, 5, tzinfo=timezone.utc),
            source="login",
            user=manager,
            data={},
            request_hash="e2e",
        )
        numbers = []
        for place in (1, 2):
            litter = Breeding.create(breeding_herd_id=seller, birth_date=born, litter_size=1, litter_size6w=1)
            number = f"{seller.herd}-171{place}"
            rabbit = Individual.create(
                origin_herd=seller, breeding=litter, number=number, sex="female", certificate=f"E2E-{number}"
            )
            HerdTracking.create(
                kind="BIRTH", individual=rabbit, herd=seller, herd_tracking_date=born, operation_id=uuid.uuid4()
            )
            sale_proposal.propose(
                report, submission, rabbit, to_herd=buyer, buyer=None, sale_date=date(2019, 6, 1)
            )
            numbers.append(number)
        return {"herd": seller.herd, "buyer": buyer.herd, "numbers": numbers, "genebank": genebank.id}


if __name__ == "__main__":
    print(json.dumps(main()))
