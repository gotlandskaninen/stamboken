""" "Är det årets första kull?" (#513): a litter numbered without a paper takes the number the breeder chose.

isort:skip_file
"""

import os
from datetime import date

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.database as db  # noqa: E402

from tests.database_test import DatabaseTest  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402
from tests.test_certificates_v2_api import CertV2Mixin  # noqa: E402
from tests.test_individual_v2_shortcut import URL, ShortcutMixin  # noqa: E402

MARCH, MAY, AUGUST = "2025-03-10", "2025-05-10", "2025-08-10"


class FirstLitterTest(ShortcutMixin, CertV2Mixin, DatabaseTest):
    def setUp(self):
        super().setUp()
        self._start_mock_aws()
        self.mother = db.Individual.get(db.Individual.number == "G1-2111")
        self.father = db.Individual.get(db.Individual.number == "G2-2011")
        self._login()  # the owner of G1, no genebank manager

    def _digital(self, birth_date, **fields):
        body = self._body(mother="G1-2111", father="G2-2011", certificate_type="digital", birth_date=birth_date)
        del body["paper_certificate"], body["paper_number"]
        return self.client.post(URL, json={**body, **fields})

    def _ask(self, birth_date, herd="G1", **params):
        return self.client.get(
            "/api/v2/breeding/first-litter", query_string={"herd": herd, "birth_date": birth_date, **params}
        )

    def _born(self, birth_date, **fields):
        """A mating and its birth, as "+ Ny kull" and "Registrera födsel" save them."""
        born = date.fromisoformat(birth_date)
        mating = db.Breeding.create(
            breeding_herd_id=self.herds[0],
            mother=self.mother,
            father=self.father,
            breed_date=date.fromordinal(born.toordinal() - 31),
        )
        url = f"/api/v2/breeding/{mating.id}/birth"
        return mating, self.client.post(url, json={"date": birth_date, "litter_size": 4, "litter_size6w": 4, **fields})

    def _unnumbered(self, birth_date):
        """A litter added in the yearly report: no number until its first certificate."""
        litter = self._litter(date.fromisoformat(birth_date), None, mother=self.mother, father=self.father)
        return litter, db.Bunny.create(breeding=litter, slot_order=1)


class TestAnyOrderWithoutPaper(FirstLitterTest):
    """August first, digitally and without the genebank manager: the earlier litters still get their numbers."""

    def _register(self, birth_date, number, asked):
        self.assertEqual(self._ask(birth_date).get_json(), asked)
        response = self._digital(birth_date, **({"litter_number": number} if asked["ask"] else {}))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertIsNone(response.get_json()["certificate_error"])
        self.assertEqual(
            (response.get_json()["breeding"]["litter_number"], response.get_json()["individual"]["number"]),
            (number, f"G1-25{number}1"),
        )

    def test_august_then_march_then_may(self):
        self._register(AUGUST, 3, {"ask": True, "high": None})
        self._register(MARCH, 1, {"ask": True, "high": 2})
        self._register(MAY, 2, {"ask": False, "high": None})

    def test_august_then_may_then_march(self):
        self._register(AUGUST, 3, {"ask": True, "high": None})
        self._register(MAY, 2, {"ask": True, "high": 2})
        self._register(MARCH, 1, {"ask": False, "high": None})

    def test_a_litter_born_after_the_numbered_ones_takes_the_next(self):
        self._register(MARCH, 1, {"ask": True, "high": None})
        self._register(MAY, 2, {"ask": False, "high": None})


class TestEveryWayIn(FirstLitterTest):
    def test_births_take_the_chosen_number(self):
        for birth_date, number in ((AUGUST, 3), (MAY, 2), (MARCH, 1)):
            _mating, response = self._born(birth_date, litter_number=number)
            self.assertEqual(response.status_code, 200, response.get_json())
            self.assertEqual(response.get_json()["litter_number"], number)
            self.assertNotIn("litter_number_conflicts", response.get_json())

    def test_a_birth_without_a_choice_takes_the_lowest_number_as_before(self):
        self.assertEqual(self._born(AUGUST)[1].get_json()["litter_number"], 1)

    def test_the_first_digital_certificate_of_an_unnumbered_litter(self):
        litter, bunny = self._unnumbered(AUGUST)
        self.assertEqual(self._ask(AUGUST, breeding_id=litter.id).get_json(), {"ask": True, "high": None})
        fields = {"certificate_type": "digital", "sex": "female", "color": "bleighe", "litter_number": 3}
        response = self.client.post(f"/api/v2/bunny/{bunny.id}/promote", json=fields)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["individual"]["number"], "G1-2531")
        self.assertEqual(self._ask(AUGUST, breeding_id=litter.id).get_json()["ask"], False)  # numbered now

    def test_an_unnumbered_litter_registered_without_naming_a_row(self):
        litter, _bunny = self._unnumbered(AUGUST)
        shown = self.client.get(f"{URL}/suggest-number", query_string={"breeding_id": litter.id, "litter_number": 3})
        self.assertEqual((shown.get_json()["suggested"], shown.get_json()["litter_number"]), ("G1-2531", 3))
        fields = {"certificate_type": "digital", "sex": "female", "color": "bleighe", "litter_number": 3}
        response = self.client.post(URL, json={"breeding_id": litter.id, "expected_number": "G1-2531", **fields})
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["breeding"]["litter_number"], 3)

    def test_the_suggestion_skips_a_number_a_moved_rabbit_holds(self):
        litter, _bunny = self._unnumbered(AUGUST)
        db.Individual.create(number="G1-2531", origin_herd=self.herds[0], sex="female")
        query = {"breeding_id": litter.id, "litter_number": 3}
        shown = self.client.get(f"{URL}/suggest-number", query_string=query).get_json()
        self.assertEqual(shown["suggested"], "G1-2532")
        self.assertIsNone(db.Breeding.get_by_id(litter.id).litter_number)  # only shown
        fields = {"certificate_type": "digital", "sex": "female", "color": "bleighe", "litter_number": 3}
        body = {
            "breeding_id": litter.id,
            "expected_number": "G1-2532",
            "expected_row": shown["rows"][0]["id"],
            **fields,
        }
        response = self.client.post(URL, json=body)
        self.assertEqual(response.status_code, 201, response.get_json())

    def test_a_named_row_skips_a_number_a_moved_rabbit_holds(self):
        litter, first = self._unnumbered(AUGUST)
        second = db.Bunny.create(breeding=litter, slot_order=2)
        db.Individual.create(number="G1-2531", origin_herd=self.herds[0], sex="female")
        fields = {"certificate_type": "digital", "sex": "female", "color": "bleighe", "litter_number": 3}
        for row, number in ((second, "G1-2533"), (first, "G1-2532")):
            response = self.client.post(f"/api/v2/bunny/{row.id}/promote", json=fields)
            self.assertEqual(response.status_code, 201, response.get_json())
            self.assertEqual(response.get_json()["individual"]["number"], number)

    def test_the_suggestion_for_a_new_litter_follows_the_choice(self):
        query = {"mother": "G1-2111", "father": "G2-2011", "birth_date": AUGUST, "litter_number": 3}
        shown = self.client.get(f"{URL}/suggest-number", query_string=query)
        self.assertEqual((shown.get_json()["suggested"], shown.get_json()["litter_number"]), ("G1-2531", 3))


class TestRefusals(FirstLitterTest):
    def _refused(self, response, status=409, title="litter_numbers_changed"):
        self.assertEqual((response.status_code, response.get_json()["title"]), (status, title), response.get_json())

    def test_a_number_that_does_not_fit_writes_nothing(self):
        self._litter(date(2025, 6, 1), 2)  # registered by someone else since the question was answered
        before = self._written()
        self._refused(self._digital(AUGUST, litter_number=1))
        self._refused(self._digital(MARCH, litter_number=3))
        self._refused(self._digital(AUGUST, litter_number=0))
        self.assertEqual(self._written(), before)
        mating, response = self._born(AUGUST, litter_number=1)
        self._refused(response)
        self.assertIsNone(db.Breeding.get_by_id(mating.id).birth_date)

    def test_a_litter_numbered_meanwhile_is_refused(self):
        litter, bunny = self._unnumbered(AUGUST)
        db.Breeding.update(litter_number=1).where(db.Breeding.id == litter.id).execute()
        fields = {"certificate_type": "digital", "sex": "female", "color": "bleighe", "litter_number": 3}
        before = self._written()
        self._refused(self.client.post(f"/api/v2/bunny/{bunny.id}/promote", json=fields))
        self.assertEqual(self._written(), before)

    def test_the_number_must_be_an_integer(self):
        _litter, bunny = self._unnumbered(MAY)
        for wrong in ("tre", True, 2.9):
            self._refused(self._digital(AUGUST, litter_number=wrong), 400, "Bad Request")
            self._refused(self._born(AUGUST, litter_number=wrong)[1], 400, "Bad Request")
            db.Breeding.delete().where(db.Breeding.breed_date == date(2025, 7, 10)).execute()
            fields = {"certificate_type": "digital", "litter_number": wrong}
            self._refused(self.client.post(f"/api/v2/bunny/{bunny.id}/promote", json=fields), 400, "Bad Request")

    def test_a_mating_numbered_since_the_answer_keeps_its_number(self):
        for save in ("birth", "rabbit"):
            with self.subTest(save):
                mating = self._mating(date(2025, 7, 10))
                self.assertEqual(self._ask(AUGUST, breeding_id=mating.id).get_json()["ask"], True)
                db.Breeding.update(litter_number=2).where(db.Breeding.id == mating.id).execute()  # a renumber
                if save == "birth":
                    body = {"date": AUGUST, "litter_size": 4, "litter_size6w": 4, "litter_number": 3}
                    response = self.client.post(f"/api/v2/breeding/{mating.id}/birth", json=body)
                else:
                    response = self._digital(AUGUST, mother="G1-1911", father="G2-1711", litter_number=3)
                self._refused(response)
                self.assertEqual(db.Breeding.get_by_id(mating.id).litter_number, 2)
                db.Breeding.delete().where(db.Breeding.id == mating.id).execute()

    def test_no_number_left_since_the_answer_is_told_as_a_change(self):
        litter, bunny = self._unnumbered(MARCH)
        self._litter(date(2025, 8, 1), 1)  # a later litter took the only number before it
        fields = {"certificate_type": "digital", "sex": "female", "color": "bleighe", "litter_number": 3}
        self._refused(self.client.post(f"/api/v2/bunny/{bunny.id}/promote", json=fields))
        self.assertIsNone(db.Breeding.get_by_id(litter.id).litter_number)

    def test_the_buyer_of_a_pregnant_doe_numbers_the_litter_in_the_birth_herd(self):
        doe = db.Individual.get(db.Individual.number == "G1-1911")
        buyer, seller = self.herds[:2]
        ht_row("TRANSFER", individual=doe, from_herd=buyer, herd=seller, herd_tracking_date=date(2025, 4, 1))
        ht_row("TRANSFER", individual=doe, from_herd=seller, herd=buyer, herd_tracking_date=date.fromisoformat(AUGUST))
        mating = db.Breeding.create(
            breeding_herd_id=seller, mother=doe, father=self.father, breed_date=date(2025, 7, 10), litter_number=2
        )
        body = {"date": AUGUST, "litter_size": 4, "litter_size6w": 4, "litter_number": 5}
        self.assertEqual(
            self._ask(AUGUST, herd=seller.herd, breeding_id=mating.id).get_json(), {"ask": True, "high": None}
        )
        url = f"/api/v2/breeding/{mating.id}/birth"
        response = self.client.post(url, json=body)
        self.assertEqual(response.status_code, 200, response.get_json())
        litter = db.Breeding.get_by_id(mating.id)
        self.assertEqual(
            (litter.breeding_herd_id_id, litter.litter_number, litter.birth_date),
            (buyer.id, 5, date.fromisoformat(AUGUST)),
        )

    def test_a_paper_says_its_own_number(self):
        body = self._body(paper_number="G1-2541", birth_date=AUGUST, litter_number=3, without_photo_reason="Prov")
        self.client.get("/api/logout")
        self._login("man")
        response = self.client.post(URL, json=body)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["breeding"]["litter_number"], 4)


class TestTheQuestion(FirstLitterTest):
    def test_not_when_only_the_first_number_fits(self):
        self._litter(date(2025, 6, 1), 2)
        self.assertEqual(self._ask(MARCH).get_json(), {"ask": False, "high": None})

    def test_not_in_a_gap_after_a_numbered_litter(self):
        self._litter(date(2025, 2, 1), 1)
        self._litter(date(2025, 8, 1), 5)
        self.assertEqual(self._ask(MAY).get_json()["ask"], False)

    def test_not_for_an_open_mating_whose_number_fits(self):
        mating = self._mating(date(2025, 7, 10))
        db.Breeding.update(litter_number=2).where(db.Breeding.id == mating.id).execute()
        self.assertEqual(self._ask(AUGUST, breeding_id=mating.id).get_json()["ask"], False)
        # found by its parents, as "Lägg till kanin" and "+ Ny kull" ask before they know the mating
        self.assertEqual(self._ask(AUGUST, mother="G1-1911", father="G2-1711").get_json()["ask"], False)
        self.assertEqual(self._ask(AUGUST).get_json(), {"ask": False, "high": None})  # born the mating's estimate

    def test_not_for_a_numbered_litter_found_by_its_parents(self):
        self._litter(date.fromisoformat(AUGUST), 3, mother=self.mother, father=self.father)
        self.assertEqual(self._ask(AUGUST, mother="G1-2111", father="G2-2011").get_json()["ask"], False)

    def test_the_litter_of_a_doe_that_changed_herds_is_asked_about_in_its_own_herd(self):
        sold_to = self.herds[1].herd  # the herd the dialog names: where the doe stands now
        query = {"mother": "G1-2111", "father": "G2-2011"}
        ht_row("TRANSFER", individual=self.mother, herd=self.herds[1], herd_tracking_date=date(2025, 9, 1))
        self.assertEqual(self._ask(AUGUST, herd=sold_to, **query).get_json(), {"ask": True, "high": None})
        litter = self._litter(date.fromisoformat(AUGUST), 3, mother=self.mother, father=self.father)
        self.assertEqual(self._ask(AUGUST, herd=sold_to, **query).get_json(), {"ask": False, "high": None})
        db.Breeding.update(breeding_herd_id=self.herds[1]).where(db.Breeding.id == litter.id).execute()
        there = self._ask(AUGUST, **query)  # another's herd: answered as if there were no litter
        self.assertEqual((there.status_code, there.get_json()), (200, {"ask": True, "high": None}))
        db.Breeding.update(breeding_herd_id=self.herds[0]).where(db.Breeding.id == litter.id).execute()
        db.Breeding.update(litter_number=None).where(db.Breeding.id == litter.id).execute()
        self._litter(date(2025, 9, 1), 3)
        self.assertEqual(self._ask(AUGUST, herd=sold_to, **query).get_json(), {"ask": True, "high": 2})

    def test_another_years_litters_and_an_unnumbered_one_do_not_count(self):
        self._litter(date(2024, 5, 1), 4)
        self._unnumbered(MARCH)
        self.assertEqual(self._ask(AUGUST).get_json(), {"ask": True, "high": None})

    def test_only_who_may_number_the_herds_litters_is_told(self):
        self.assertEqual(self._ask(AUGUST, herd="M3").status_code, 403)
        self.assertEqual(self._ask(AUGUST, herd="G999").status_code, 404)
        self.assertEqual(self._ask("augusti").status_code, 400)
        other = db.Breeding.create(breeding_herd_id=self.herds[1], birth_date=date(2025, 8, 10))
        self.assertEqual(self._ask(AUGUST, breeding_id=other.id).status_code, 404)
