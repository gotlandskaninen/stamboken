"""#927: a certificate number typed as the individual number, and digits written in pairs. Synthetic data only.

isort:skip_file
"""

from datetime import date

from tests.test_number_check import CREATE, NumberCheckMixin
from tests.database_test import DatabaseTest
from utils.individual_number_v2 import parse_number

CERTIFICATE_AS_NUMBER = "Det här är intygsnumret. Skriv individnumret här, till exempel G1274-2611."
PAPER_NUMBER_REQUIRED = (
    "Individnumret börjar med besättningen, till exempel G1274-2611. Intygsnumret skriver du i fältet Intygsnummer."
)


class TestPaperNumber927(NumberCheckMixin, DatabaseTest):
    def test_pairs_are_year_litter_kit(self):
        for written in ("G1-2611", "G1-260101", "G1-26 01 01"):
            self.assertEqual(parse_number(written), ("G1", "26", 1, 1), written)
        self.assertEqual(parse_number("G1-261201"), ("G1", "26", 12, 1))
        self.assertEqual(parse_number("G1-26101"), ("G1", "26", 10, 1))  # litter 10
        self.assertEqual(parse_number("G1-25012"), ("G1", "25", 1, 2))  # read as before

    def test_a_row_stored_in_pairs_is_the_same_rabbit(self):
        try:
            from utils.individual_number_v2 import rabbits_numbered  # pylint: disable=import-outside-toplevel
        except ImportError:  # a release without it (#927 is picked onto v2.41.4)
            self.skipTest("rabbits_numbered")
        litter = self._litter(date(2025, 4, 3), 1)
        self._rabbit("G1-250101", litter)
        self.assertEqual([r.number for r in rabbits_numbered("G1-2511")], ["G1-250101"])

    def test_an_unnumbered_litter_takes_only_the_kit_from_another_years_number(self):
        litter = self._litter(date(2025, 4, 3), None, **self._parents())
        self._login()
        for typed in ("G1-23121", "G1-24441"):  # another herd is refused before the check
            data = self._check(breeding_id=litter.id, paper_number=typed, paper_certificate="P-1").get_json()
            self.assertEqual(data.get("stamboken_number"), "G1-2511", data)
        # the last digit is still the kit: a wrong year alone keeps it. The two boxes send this litter's year.
        data = self._check(breeding_id=litter.id, paper_number="G1-23999", paper_certificate="P-1").get_json()
        self.assertEqual(data.get("stamboken_number"), "G1-2519", data)

    def test_an_unnumbered_litter_still_takes_the_papers_number_of_its_year(self):
        litter = self._litter(date(2025, 4, 3), None, **self._parents())
        self._login()
        for typed, given in (("G1-2531", "G1-2531"), ("G1-250301", "G1-2531"), ("G1-25121", "G1-25121")):
            data = self._check(breeding_id=litter.id, paper_number=typed).get_json()
            self.assertEqual((data["status"], data["stamboken_number"]), ("match", given), typed)

    def test_the_certificate_number_is_said_to_be_one(self):
        numbered = self._litter(date(2025, 4, 3), 1)
        new = {"mother": self.parents[0].number, "father": self.parents[1].number, "birth_date": "2025-06-01"}
        self._login()
        before = self._written()
        for litter in ({"breeding_id": numbered.id}, new):
            for typed in ("G1-23999", "23999"):
                body = {**litter, "paper_number": typed, "paper_certificate": "23999"}
                response = self._check(**body)
                self.assertEqual(
                    (response.status_code, response.get_json()["detail"]), (400, CERTIFICATE_AS_NUMBER), body
                )
        self.assertEqual(self._written(), before)

    def test_digits_that_match_the_number_are_not_refused(self):
        litter = self._litter(date(2025, 4, 3), 1)
        self._login()
        data = self._check(breeding_id=litter.id, paper_number="G1-2511", paper_certificate="2511").get_json()
        self.assertEqual(data["status"], "match", data)

    def test_an_unreadable_number_names_the_herd(self):
        litter = self._litter(date(2025, 4, 3), 1)
        self._login()
        response = self._check(breeding_id=litter.id, paper_number="2511", paper_certificate="P-1")
        self.assertEqual(response.get_json()["detail"], PAPER_NUMBER_REQUIRED)

    def test_saving_the_certificate_number_writes_nothing(self):
        litter = self._litter(date(2025, 4, 3), 1)
        self._login()
        before = self._written()
        body = {"breeding_id": litter.id, "sex": "female", "color": "bleighe", "litter_size6w": 4}
        body.update(certificate_type="paper", paper_certificate="23999")
        for typed in ("G1-23999", "23999"):
            response = self.client.post(CREATE, json={**body, "paper_number": typed})
            self.assertEqual((response.status_code, response.get_json()["detail"]), (400, CERTIFICATE_AS_NUMBER), typed)
        self.assertEqual(self._written(), before)

    def test_the_inbox_puts_the_refusal_at_the_individual_number(self):
        from blueprints.inbox import _field_of  # pylint: disable=import-outside-toplevel

        for detail in (CERTIFICATE_AS_NUMBER, PAPER_NUMBER_REQUIRED):
            self.assertEqual(_field_of("Bad Request", detail), "paper_number", detail)

    def test_another_conflict_keeps_its_dialog_when_the_numbers_agree(self):
        litter = self._litter(date(2025, 4, 3), 1, **self._parents())
        self._rabbit("G1-2512", litter)  # a sibling without a certificate
        self._login()
        data = self._check(breeding_id=litter.id, paper_number="G1-2511", paper_certificate="2511")
        self.assertEqual(data.get_json().get("status"), "conflict", data.get_json())

    def test_an_unnumbered_litter_says_it_too_on_save(self):
        litter = self._litter(date(2025, 4, 3), None, **self._parents())
        self._login()
        body = {"breeding_id": litter.id, "sex": "female", "color": "bleighe", "litter_size6w": 4}
        body.update(certificate_type="paper", paper_certificate="26440", paper_number="G1-26440")
        response = self.client.post(CREATE, json=body)
        self.assertEqual((response.status_code, response.get_json()["detail"]), (400, CERTIFICATE_AS_NUMBER))

    def test_the_inbox_comparison_reads_pairs(self):
        from utils.inbox_reconcile import _number  # pylint: disable=import-outside-toplevel

        for typed in ("G1-260101", "g1-26 01 01", "G1 26 01 01"):
            self.assertEqual(_number(typed), "G1-2611", typed)
