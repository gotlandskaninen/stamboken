"""The nightly checks of the data already stored (#15, #607) find what a rule written since would refuse."""

import uuid
from datetime import date, timedelta

import utils.data_checks as data_checks
import utils.database as db
from extensions import session_redis
from utils.individual_commands import looks_like_date

from tests.database_test import DatabaseTest
from tests.ht_helpers import _void, ht_row


class TestCertificateDates(DatabaseTest):
    def test_rabbits_whose_certificate_number_is_a_date_are_listed(self):
        rabbits = list(db.Individual.select().order_by(db.Individual.id).limit(4))
        for rabbit, certificate in zip(rabbits, ("2025-03-08", " 20240229 ", "20251340", "500001"), strict=True):
            db.Individual.update(certificate=certificate).where(db.Individual.id == rabbit.id).execute()
        self.assertEqual(data_checks.certificate_dates(), sorted([rabbits[0].number, rabbits[1].number]))

    def test_the_write_check_and_the_night_agree_on_the_digits(self):
        """ASCII digits in both, as the night's [0-9]: a date the write refuses is one the night finds."""
        values = ("２０２５-０３-０８", "２０２５０３０８", "2025-03-08", "20250308")
        self.assertEqual([looks_like_date(value) for value in values], [False, False, True, True])

    def test_the_night_logs_them_and_says_nothing_when_none(self):
        with self.assertNoLogs("utils.data_checks", level="WARNING"):
            data_checks.run()
        rabbit = db.Individual.select().first()
        db.Individual.update(certificate="2025-03-08").where(db.Individual.id == rabbit.id).execute()
        with self.assertLogs("utils.data_checks", level="WARNING") as logged:
            data_checks.run()
        self.assertEqual(
            logged.records[0].getMessage(), f"1 kaniner har ett intygsnummer som ser ut som ett datum: {rabbit.number}"
        )


class TestInvariants(DatabaseTest):
    KEY = f"data-checks:{db.DATABASE.database}"

    def setUp(self):
        super().setUp()
        session_redis.delete(self.KEY)
        self.addCleanup(session_redis.delete, self.KEY)
        self.rabbit = db.Individual.get(db.Individual.number == "G1-2111")

    def broken(self, before):
        """The invariants whose count has changed since `before`, with the change."""
        now = data_checks.invariant_counts()
        return {key: now[key] - before[key] for key in now if now[key] != before[key]}

    def die(self, day):
        db.Individual.update(death_date=day).where(db.Individual.id == self.rabbit.id).execute()

    def test_the_death_dates_are_found(self):
        before = data_checks.invariant_counts()
        self.assertEqual(set(before), {key for key, _, _ in data_checks.INVARIANTS})
        latest = max(row.herd_tracking_date for row in db.HerdTracking.filter(individual=self.rabbit))
        self.die(date.today())
        self.assertEqual(self.broken(before), {})
        self.die(date.today() + timedelta(days=2))  # the database's clock is UTC
        self.assertEqual(self.broken(before), {"I7e": 1})
        self.die(self.rabbit.breeding.birth_date - timedelta(days=1))
        found = self.broken(before)
        self.assertEqual(found["I7b"], 1)
        self.assertGreaterEqual(found["I7a"], 1)

        day = latest.replace(year=latest.year + 1, month=6, day=10)
        self.die(day)
        self.assertEqual(self.broken(before), {})
        sale = {"herd": self.herds[1], "from_herd": self.rabbit.current_herd, "individual": self.rabbit}
        row = ht_row("TRANSFER", **sale, herd_tracking_date=day.replace(day=30))
        self.assertEqual(self.broken(before), {"I7a": 1})  # sold on 30 June, a known day

        logged = {"individual": self.rabbit, "actor": self.manager, "request_id": uuid.uuid4()}
        db.IndividualCommand.create(
            command="TransferIndividual", operation_id=row.operation_id, after={"month_only": True}, **logged
        )
        for stored in (30, 15):  # sold "in June": the day is made up, the month's last or the day it was saved
            db.HerdTracking.update(herd_tracking_date=day.replace(day=stored)).where(
                db.HerdTracking.id == row.id
            ).execute()
            self.assertEqual(self.broken(before), {})
        self.die(day.replace(month=5))
        self.assertEqual(self.broken(before), {"I7a": 1})

    def test_a_count_warns_when_it_rises_and_only_then(self):
        with self.assertNoLogs("utils.data_checks", level="WARNING"):
            data_checks.run()  # the first night: what is broken already is the baseline
            data_checks.run()
        self.die(self.rabbit.breeding.birth_date - timedelta(days=1))
        with self.assertLogs("utils.data_checks", level="WARNING") as logged:
            data_checks.run()
        self.assertIn(
            "Fler dödsdatum före födelsen än i går: 1, i går 0 (I7b)", [r.getMessage() for r in logged.records]
        )
        with self.assertNoLogs("utils.data_checks", level="WARNING"):
            data_checks.run()
            self.die(None)
            data_checks.run()

    def test_voided_rabbits_and_rows_are_not_counted(self):
        before = data_checks.invariant_counts()
        row = ht_row("ATTESTATION", herd=self.herds[0], individual=self.rabbit, herd_tracking_date=date(2020, 1, 1))
        self.assertEqual(self.broken(before)["I5e"], 1)  # before the birth
        _void(row, self.manager)
        self.assertEqual(self.broken(before), {})
