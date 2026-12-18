"""#607: the nightly checks of the data already stored (#15) find what a rule written since would refuse."""

import utils.data_checks as data_checks
import utils.database as db
from utils.individual_commands import looks_like_date

from tests.database_test import DatabaseTest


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
