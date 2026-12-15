"""The paper certificate's individual number against Stamboken's: dry run, conflict, choice, block.

Registration (promote, Lägg till) answers a paper whose number differs
with a 409 number_conflict and writes nothing until the breeder chooses.

isort:skip_file
"""

import os
import threading
import uuid
from datetime import date, timedelta

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.database as db  # noqa: E402
from blueprints.bunny_v2 import RosterActionError, promote_bunny  # noqa: E402
from herdbook import APP, limiter  # noqa: E402
from utils.database import DATABASE  # noqa: E402

from tests.database_test import _USE_POSTGRES, DatabaseTest  # noqa: E402
from tests.paper_photo import use_photo_client  # noqa: E402

limiter.enabled = False

CHECK = "/api/v2/individual/number-check"
CREATE = "/api/v2/individual"


class NumberCheckMixin:
    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        use_photo_client(self)
        self.client = APP.test_client(use_cookies=True)
        super().setUp()

    def _login(self, username="owner", password="pass"):  # nosemgrep: hardcoded-password-default-argument
        self.client = APP.test_client(use_cookies=True)  # a logged-in session ignores another login
        return self.client.post("/api/login", json={"username": username, "password": password})

    def _litter(self, birth_date, litter_number, *, mother=None, father=None, litter_size6w=5, herd=None):
        """A G1 litter of 2025 (past the six weeks), with the fixture doe and buck unless told otherwise."""
        return db.Breeding.create(
            breeding_herd_id=herd or self.herds[0],
            breed_date=birth_date - timedelta(days=31),
            birth_date=birth_date,
            litter_number=litter_number,
            litter_size=5,
            litter_size6w=litter_size6w,
            mother=mother,
            father=father,
        )

    def _parents(self):
        return {"mother": self.parents[0], "father": self.parents[1]}

    def _rabbit(self, number, litter, **fields):
        return db.Individual.create(number=number, origin_herd=litter.breeding_herd_id, breeding=litter, **fields)

    def _check(self, **body):
        return self.client.post(CHECK, json=body)

    def _kinds(self, data):
        return [c["kind"] for c in data["conflicts"]]

    def _written(self):
        return db.Breeding.select().count(), db.Individual.select().count(), db.IndividualCommand.select().count()


class TestDryRun(NumberCheckMixin, DatabaseTest):
    def test_match(self):
        litter = self._litter(date(2025, 4, 3), 1, **self._parents())
        self._login()
        before = self._written()
        response = self._check(breeding_id=litter.id, paper_number="G1-2511", paper_certificate="P-1")
        self.assertEqual(response.status_code, 200, response.get_json())
        data = response.get_json()
        self.assertEqual(
            (data["status"], data["stamboken_number"], data["paper_number"], data["conflicts"], data["choices"]),
            ("match", "G1-2511", "G1-2511", [], []),
        )
        self.assertEqual(self._written(), before)

    def test_litter_names_the_litter_that_holds_the_papers_digit(self):
        first = self._litter(date(2025, 4, 3), 1)
        self._rabbit("G1-2511", first, certificate="P-0")
        second = self._litter(date(2025, 5, 10), 2, **self._parents())
        self._login()
        data = self._check(breeding_id=second.id, paper_number="G1-2512").get_json()
        self.assertEqual((data["status"], data["stamboken_number"]), ("conflict", "G1-2522"))
        conflict = data["conflicts"][0]
        self.assertEqual(
            (conflict["kind"], conflict["paper"], conflict["stamboken"], conflict["holder"]["number"]),
            ("litter", "1", "2", "G1-2511"),
        )
        self.assertEqual(conflict["holder"]["litter"], "parning 2025-03-03, född 2025-04-03")
        self.assertEqual(data["choices"], ["use_stamboken_number", "paper_is_right"])
        action = data["actions"][0]
        self.assertEqual(action["self_service"], "/stamboken/min-besattning?herd=G1&tab=breeding")
        self.assertIn("Kull 1 år 2025 är kullen parning 2025-03-03, född 2025-04-03 (G1-2511…)", action["text"])
        self.assertIn("Pappersintyget säger G1-2512, Stamboken ger G1-2522", action["manager_message"])
        self.assertIn("mor G1-1911, far G2-1711", action["manager_message"])

    def test_position_held_by_a_sibling(self):
        litter = self._litter(date(2025, 4, 3), 1)
        self._rabbit("G1-2512", litter, certificate="P-0")
        self._login()
        data = self._check(breeding_id=litter.id, paper_number="G1-2512").get_json()
        self.assertEqual(data["stamboken_number"], "G1-2511")
        self.assertEqual(self._kinds(data), ["position", "number_taken"])
        self.assertEqual([c["holder"]["number"] for c in data["conflicts"]], ["G1-2512", "G1-2512"])
        self.assertEqual(data["choices"], ["use_stamboken_number", "paper_is_right"])  # G1-2511 is free

    def test_a_free_paper_position_is_taken(self):
        litter = self._litter(date(2025, 4, 3), 1)
        self._login()
        data = self._check(breeding_id=litter.id, paper_number="G1-2513").get_json()
        self.assertEqual((data["status"], data["stamboken_number"]), ("match", "G1-2513"))

    def test_a_retired_paper_position_is_not_taken(self):
        litter = self._litter(date(2025, 4, 3), 1)
        self._rabbit("G1-2513", litter, voided=True)
        self._login()
        data = self._check(breeding_id=litter.id, paper_number="G1-2513").get_json()
        self.assertEqual((data["stamboken_number"], self._kinds(data)), ("G1-2511", ["position", "number_taken"]))

    def test_wrong_year_offers_paper_is_right_but_wrong_herd_is_refused(self):
        litter = self._litter(date(2024, 12, 28), 1, **self._parents())
        self._login()
        data = self._check(breeding_id=litter.id, paper_number="G1-2511").get_json()
        self.assertEqual((self._kinds(data), data["choices"]), (["year"], ["paper_is_right"]))
        self.assertIsNotNone(data["actions"][0]["text"])
        refused = self._check(breeding_id=litter.id, paper_number="G2-2411")
        self.assertEqual(refused.status_code, 422, refused.get_json())
        self.assertEqual(refused.get_json()["field"], "paper_number")

    def test_number_taken_by_a_voided_rabbit_in_another_litter(self):
        other = self._litter(date(2024, 6, 1), 1)
        self._rabbit("G1-2511", other, voided=True)  # a verbatim number, voided since
        litter = self._litter(date(2025, 4, 3), 1)
        self._login()
        data = self._check(breeding_id=litter.id, paper_number="G1-2511").get_json()
        # A number held outside the litter is no free position (#397): Stamboken gives the next one.
        self.assertEqual((data["stamboken_number"], self._kinds(data)), ("G1-2512", ["position", "number_taken"]))
        self.assertEqual(data["choices"], ["use_stamboken_number", "paper_is_right"])

    def test_a_zero_padded_paper_number_finds_the_row_stored_as_typed(self):
        self._rabbit("G1-25012", self._litter(date(2024, 6, 1), 1))  # legacy, typed zero-padded
        litter = self._litter(date(2025, 4, 3), 1)
        self._login()
        data = self._check(breeding_id=litter.id, paper_number="g1-25012").get_json()
        # The padded row holds position 2 in parse_number's form: Stamboken gives the next free one (#397).
        self.assertEqual((data["paper_number"], data["stamboken_number"]), ("G1-2512", "G1-2511"))
        self.assertEqual(self._kinds(data), ["position", "number_taken"])
        self.assertEqual(data["conflicts"][1]["holder"]["number"], "G1-25012")

    def test_certificate_taken_and_duplicate_rabbit(self):
        litter = self._litter(date(2025, 4, 3), 1, **self._parents())
        self._rabbit("G1-2511", litter, certificate="P-SAME")
        self._login()
        same = self._check(breeding_id=litter.id, paper_number="G1-2512", paper_certificate="P-SAME").get_json()
        other = self._check(breeding_id=litter.id, paper_number="G1-2512", paper_certificate="12").get_json()
        self.assertEqual(self._kinds(same), ["duplicate_rabbit"])
        self.assertEqual(
            (same["conflicts"][0]["paper"], same["conflicts"][0]["holder"]["number"]), ("P-SAME", "G1-2511")
        )
        self.assertEqual(self._kinds(other), ["certificate_taken"])
        self.assertEqual(other["conflicts"][0]["holder"]["number"], "G1-2111")
        # The certificate number is unique: Stamboken's number with it would not save either.
        self.assertEqual((same["choices"], other["choices"]), (["paper_is_right"], ["paper_is_right"]))

    def test_a_stored_certificate_number_with_spaces_is_the_same_paper(self):
        """The old app stored " P-17" with its space: the same paper as a new "P-17"."""
        litter = self._litter(date(2025, 4, 3), 1, **self._parents())
        self._rabbit("G1-2511", litter, certificate=" P-17")
        other = self._litter(date(2025, 5, 3), 2, **self._parents())
        self._login()
        data = self._check(breeding_id=other.id, paper_number="G1-2521", paper_certificate="P-17").get_json()
        self.assertEqual(self._kinds(data), ["certificate_taken"])
        self.assertEqual(data["conflicts"][0]["holder"]["number"], "G1-2511")
        # The route trims what it is given, as the registration does
        padded = self._check(breeding_id=other.id, paper_number="G1-2521", paper_certificate=" P-17 ").get_json()
        self.assertEqual(padded["conflicts"][0]["paper"], "P-17")
        self.assertEqual(self._kinds(padded), ["certificate_taken"])

    def test_duplicate_rabbit_an_uncertified_sibling(self):
        litter = self._litter(date(2025, 4, 3), 1, **self._parents())
        self._rabbit("G1-2511", litter)  # registered (legacy) without a certificate, not a roster kit
        roster_kit = self._rabbit("G1-2513", litter)
        db.Bunny.create(breeding=litter, slot_order=1, fate="registered", individual=roster_kit)
        self._login()
        data = self._check(breeding_id=litter.id, paper_number="G1-2512").get_json()
        self.assertEqual((data["stamboken_number"], data["status"]), ("G1-2512", "conflict"))
        self.assertEqual(self._kinds(data), ["duplicate_rabbit"])
        self.assertEqual(data["conflicts"][0]["holder"]["number"], "G1-2511")
        self.assertEqual(data["choices"], ["use_stamboken_number", "paper_is_right"])

    def test_no_duplicate_rabbit_in_a_litter_without_parents(self):
        # Rabbits of a litter without known parents (legacy founders and imports) are not siblings of each other.
        litter = self._litter(date(2025, 4, 3), 1)
        self._rabbit("G1-2511", litter)
        self._login()
        data = self._check(breeding_id=litter.id, paper_number="G1-2512").get_json()
        self.assertEqual((data["stamboken_number"], data["status"], data["conflicts"]), ("G1-2512", "match", []))

    def test_duplicate_litter_of_the_same_doe_with_another_father(self):
        litter = self._litter(date(2025, 4, 3), 1, **self._parents())
        near = self._litter(date(2025, 4, 20), 2, mother=self.parents[0], father=self.individuals[1])
        self._litter(date(2025, 6, 1), 3, **self._parents())  # 59 days on: another litter
        self._login()
        data = self._check(breeding_id=near.id, paper_number="G1-2521").get_json()
        self.assertEqual(self._kinds(data), ["duplicate_litter"])
        self.assertEqual(
            (data["conflicts"][0]["stamboken"], data["conflicts"][0]["holder"]["breeding_id"]),
            ("2025-04-03", litter.id),
        )
        self.assertEqual(data["choices"], ["use_stamboken_number", "paper_is_right"])

    def test_missing_litter_is_numbered_by_new_litter_number_not_the_paper(self):
        # Litters 1 and 3 (2 deleted): the litter is created as 4 (max+1), whatever the paper says.
        self._litter(date(2025, 1, 5), 1)
        self._litter(date(2025, 2, 1), 3)
        self._login()
        body = {"mother": "G1-1911", "father": "G2-1711", "birth_date": "2025-05-10"}
        wrong = self._check(**body, paper_number="G1-2522").get_json()
        self.assertEqual((wrong["stamboken_number"], self._kinds(wrong)), ("G1-2542", ["litter_missing"]))
        self.assertEqual((wrong["conflicts"][0]["paper"], wrong["conflicts"][0]["stamboken"]), ("2", "4"))
        self.assertIsNone(wrong["actions"][0]["manager_message"])  # the breeder fixes this alone
        # shortcut: a paper agreeing with the litter to be created is a match (no dialog), not litter_missing.
        right = self._check(**body, paper_number="G1-2542").get_json()
        self.assertEqual((right["status"], right["stamboken_number"]), ("match", "G1-2542"))

    def test_a_new_litter_takes_the_papers_higher_litter_number(self):
        """No litter of the year in Stamboken, the paper says kull 3: 3 is free and fits, so it matches (#490)."""
        self._login()
        body = {"mother": "G1-1911", "father": "G2-1711", "birth_date": "2024-05-10"}
        data = self._check(**body, paper_number="G1-2431").get_json()
        self.assertEqual((data["status"], data["stamboken_number"], data["conflicts"]), ("match", "G1-2431", []))

    def test_an_open_mating_takes_the_papers_litter_number_over_its_own(self):
        mating = db.Breeding.create(breeding_herd_id=self.herds[0], breed_date=date(2024, 4, 9), **self._parents())
        self._login()
        body = {"mother": "G1-1911", "father": "G2-1711", "birth_date": "2024-05-10"}
        data = self._check(**body, paper_number="G1-2431").get_json()
        self.assertEqual((data["status"], data["stamboken_number"]), ("match", "G1-2431"))
        # a renumber gave the mating a number of its own: the paper's still wins when it is free and fits (#490)
        db.Breeding.update(litter_number=1).where(db.Breeding.id == mating.id).execute()
        data = self._check(**body, paper_number="G1-2431").get_json()
        self.assertEqual((data["status"], data["stamboken_number"]), ("match", "G1-2431"))
        # a kull 2 born later: the paper's 3 does not fit, the mating keeps its 1, the manager is told
        self._litter(date(2024, 8, 1), 2)
        data = self._check(**body, paper_number="G1-2431").get_json()
        self.assertEqual((data["stamboken_number"], self._kinds(data)), ("G1-2411", ["litter_missing"]))
        self.assertIn("skicka meddelandet", data["actions"][0]["text"])
        self.assertIn("kull 3 år 2024", data["actions"][0]["manager_message"])

    def test_a_taken_or_another_years_paper_number_is_a_conflict(self):
        self._litter(date(2024, 1, 5), 1)
        self._litter(date(2024, 2, 1), 2)
        self._login()
        body = {"mother": "G1-1911", "father": "G2-1711", "birth_date": "2024-05-10"}
        for paper, kind in (("G1-2421", "litter_missing"), ("G1-2551", "year")):  # kull 2 is taken; another year
            with self.subTest(paper=paper):
                data = self._check(**body, paper_number=paper).get_json()
                self.assertEqual((data["status"], kind in self._kinds(data)), ("conflict", True))

    def test_missing_litter_born_before_a_numbered_one_is_litter_order(self):
        self._litter(date(2025, 8, 1), 1)
        self._login()
        data = self._check(mother="G1-1911", father="G2-1711", birth_date="2025-05-10", paper_number="G1-2511")
        data = data.get_json()
        self.assertEqual(
            (data["status"], data["stamboken_number"], self._kinds(data), data["choices"]),
            ("conflict", None, ["litter_order"], ["paper_is_right"]),
        )
        self.assertEqual(data["conflicts"][0]["holder"]["litter_number"], 1)
        self.assertIn("född före kull 1", data["actions"][0]["text"])

    def test_missing_litter_born_before_an_unborn_numbered_one_is_litter_order(self):
        # Kull 1 is mated but not born yet: it counts from its mating date + 30 days, as new_litter_number does.
        db.Breeding.create(breeding_herd_id=self.herds[0], breed_date=date(2025, 7, 1), litter_number=1)
        self._login()
        data = self._check(mother="G1-1911", father="G2-1711", birth_date="2025-05-10", paper_number="G1-2511")
        data = data.get_json()
        self.assertEqual((data["status"], self._kinds(data)), ("conflict", ["litter_order"]))
        self.assertEqual(data["conflicts"][0]["holder"]["litter_number"], 1)

    def test_a_later_event_without_a_herd_does_not_change_the_birth_herd(self):
        db.HerdTracking.create(
            individual=self.parents[0],
            herd=None,
            herd_tracking_date=date.today(),
            kind="TRANSFER",
            operation_id=uuid.uuid4(),
        )
        self.assertIsNone(db.Individual.get_by_id(self.parents[0].id).current_herd)
        self._login()
        litter = {"mother": "G1-1911", "father": "G2-1711", "birth_date": "2025-05-10"}
        self.assertEqual(self._check(**litter, paper_number="G1-2511").get_json()["status"], "match")
        body = {**litter, "sex": "female", "color": "bleighe", "litter_size": 5, "litter_size6w": 4}
        paper = {"certificate_type": "paper", "paper_number": "G1-2511", "paper_certificate": "TEST-561"}
        self.assertEqual(self.client.post(CREATE, json=body | paper).status_code, 201)

    def test_a_litter_without_birth_date_leaves_it_out_of_the_message(self):
        litter = db.Breeding.create(
            breeding_herd_id=self.herds[0], breed_date=date(2025, 3, 3), litter_number=1, **self._parents()
        )
        self._rabbit("G1-2511", self._litter(date(2024, 6, 1), 1))
        self._login()
        data = self._check(breeding_id=litter.id, paper_number="G1-2511").get_json()
        self.assertEqual((data["status"], self._kinds(data)), ("uncomputable", ["number_taken"]))
        message = data["actions"][0]["manager_message"]
        self.assertIn("Kullen: besättning G1, mor G1-1911, far G2-1711. Jag menar", message)
        self.assertNotIn("None", message)

    def test_a_litter_without_a_litter_number_takes_the_papers(self):
        litter = self._litter(date(2025, 4, 3), None)
        self._login()
        data = self._check(breeding_id=litter.id, paper_number="G1-2511").get_json()
        self.assertEqual((data["status"], data["stamboken_number"], data["choices"]), ("match", "G1-2511", []))

    def test_uncomputable_without_a_birth_date(self):
        litter = db.Breeding.create(breeding_herd_id=self.herds[0], litter_size=5)
        self._login()
        data = self._check(breeding_id=litter.id, paper_number="G1-2511").get_json()
        self.assertEqual(
            (data["status"], data["stamboken_number"], data["choices"]), ("uncomputable", None, ["paper_is_right"])
        )

    def test_holder_only_in_accessible_genebanks_and_contactable_for_managers(self):
        mellerud = self._litter(date(2024, 6, 1), 1, herd=self.herds[2])
        self._rabbit("G1-2511", mellerud)  # a G1 number on a Mellerud rabbit: the owner may not see it
        membership = db.Membership.create()
        db.Herd.update(membership=membership).where(db.Herd.id == self.herds[0].id).execute()
        mine = self._litter(date(2025, 4, 3), 1)
        self._rabbit("G1-2512", mine, certificate="P-0")
        self._login()
        hidden = self._check(breeding_id=mine.id, paper_number="G1-2511").get_json()
        self.assertEqual([c["holder"] for c in hidden["conflicts"] if c["kind"] == "number_taken"], [None])
        seen = self._check(breeding_id=mine.id, paper_number="G1-2512").get_json()
        self.assertNotIn("contactable", seen["conflicts"][0]["holder"])
        self._login("man")
        managed = self._check(breeding_id=mine.id, paper_number="G1-2512").get_json()
        self.assertTrue(managed["conflicts"][0]["holder"]["contactable"])

    def test_refusals(self):
        litter = self._litter(date(2025, 4, 3), 1)
        mellerud = self._litter(date(2025, 4, 3), 1, herd=self.herds[2])
        self._login()
        self.assertEqual(self._check(breeding_id=litter.id, paper_number="2511").status_code, 400)
        self.assertEqual(self._check(breeding_id=litter.id).status_code, 400)
        self.assertEqual(self._check(breeding_id=mellerud.id, paper_number="M3-2511").status_code, 403)
        self.assertEqual(self._check(breeding_id=999999, paper_number="G1-2511").status_code, 404)


class TestRegistration(NumberCheckMixin, DatabaseTest):
    """POST /api/v2/individual (Lägg till) and promote with a paper certificate."""

    def setUp(self):
        super().setUp()
        self.first = self._litter(date(2025, 4, 3), 1)
        self._rabbit("G1-2511", self.first, certificate="P-0")
        # The rabbit's litter: number 2, alive at 6 weeks not declared yet.
        self.litter = self._litter(date(2025, 5, 10), 2, litter_size6w=None, **self._parents())

    def _body(self, **overrides):
        body = {
            "breeding_id": self.litter.id,
            "sex": "female",
            "color": "bleighe",
            "litter_size6w": 4,
            "certificate_type": "paper",
            "paper_certificate": "P-NEW",
            "paper_number": "G1-2512",  # kull 1 on the paper, kull 2 in Stamboken
        }
        return {**body, **overrides}

    def _assert_nothing_written(self, before):
        self.assertEqual(self._written(), before)
        self.assertIsNone(db.Breeding.get_by_id(self.litter.id).litter_size6w)

    def test_409_without_a_resolution_writes_nothing(self):
        self._login()
        before = self._written()
        response = self.client.post(CREATE, json=self._body())
        problem = response.get_json()
        self.assertEqual((response.status_code, problem["title"]), (409, "number_conflict"), problem)
        self.assertEqual(
            (problem["check_status"], problem["stamboken_number"], problem["paper_number"], self._kinds(problem)),
            ("conflict", "G1-2522", "G1-2512", ["litter"]),
        )
        self.assertEqual(problem["choices"], ["use_stamboken_number", "paper_is_right"])
        self.assertEqual(problem["status"], 409)  # the HTTP status; the check's own is check_status
        self._assert_nothing_written(before)

    def test_use_stamboken_number_registers_and_logs_the_choice(self):
        self._login()
        resolution = {"expected_number": "G1-2522", "choice": "use_stamboken_number"}
        response = self.client.post(CREATE, json=self._body(resolution=resolution))
        self.assertEqual(response.status_code, 201, response.get_json())
        rabbit = db.Individual.get(db.Individual.number == "G1-2522")
        self.assertEqual((rabbit.certificate, db.Breeding.get_by_id(self.litter.id).litter_size6w), ("P-NEW", 4))
        # The paper's number is stored nowhere on the rabbit, only in its change history.
        self.assertNotIn("G1-2512", [str(v) for v in rabbit.__data__.values()])
        entry = db.IndividualCommand.get(individual=rabbit, command="UseStambokenNumber")
        self.assertEqual(
            (entry.command, entry.actor_id, entry.before, entry.after),
            (
                "UseStambokenNumber",
                self.owner.id,
                {"paper_number": "G1-2512"},
                {"number": "G1-2522", "conflicts": ["litter"]},
            ),
        )

    def test_an_expected_number_that_changed_gives_a_new_409(self):
        self._login()
        before = self._written()
        resolution = {"expected_number": "G1-2521", "choice": "use_stamboken_number"}
        response = self.client.post(CREATE, json=self._body(resolution=resolution))
        self.assertEqual((response.status_code, response.get_json()["stamboken_number"]), (409, "G1-2522"))
        self._assert_nothing_written(before)

    def test_paper_is_right_writes_nothing_and_returns_the_actions(self):
        self._login()
        before = self._written()
        resolution = {"expected_number": "G1-2522", "choice": "paper_is_right"}
        response = self.client.post(CREATE, json=self._body(resolution=resolution))
        self.assertEqual(response.status_code, 409)
        self.assertEqual([a["kind"] for a in response.get_json()["actions"]], ["litter"])
        self._assert_nothing_written(before)

    def test_a_choice_not_offered_is_refused(self):
        self._login()
        before = self._written()
        resolution = {"expected_number": "G1-2522", "choice": "use_stamboken_number"}
        response = self.client.post(CREATE, json=self._body(paper_number="G1-2422", resolution=resolution))
        self.assertEqual((response.status_code, response.get_json()["choices"]), (409, ["paper_is_right"]))
        self._assert_nothing_written(before)

    def test_a_taken_certificate_is_a_number_conflict_not_a_failed_write(self):
        self._login()
        before = self._written()
        resolution = {"expected_number": "G1-2522", "choice": "use_stamboken_number"}
        response = self.client.post(CREATE, json=self._body(paper_certificate="P-0", resolution=resolution))
        problem = response.get_json()
        self.assertEqual(
            (response.status_code, problem["title"], problem["choices"]), (409, "number_conflict", ["paper_is_right"])
        )
        self._assert_nothing_written(before)

    def test_paper_needs_its_individual_number(self):
        self._login()
        for value in (None, "", "kull 2"):
            with self.subTest(paper_number=value):
                response = self.client.post(CREATE, json=self._body(paper_number=value))
                self.assertEqual(response.status_code, 400)
        response = self.client.post(CREATE, json=self._body(resolution={"choice": "renumber_stamboken"}))
        self.assertEqual(response.status_code, 400)

    def test_lagg_till_takes_the_papers_free_position(self):
        self._login()
        response = self.client.post(CREATE, json=self._body(paper_number="G1-2524", position=1))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["individual"]["number"], "G1-2524")
        (logged,) = db.IndividualCommand.select()
        self.assertEqual(logged.command, "RegisterRabbit")  # a match is not a choice

    def test_missing_litter_with_a_wrong_digit(self):
        self._login()
        body = {**self._body(), "breeding_id": None, "birth_date": "2025-06-20", "litter_size": 5}
        body.update(mother="G1-1911", father="G2-1711", paper_number="G1-2512")
        before = self._written()
        response = self.client.post(CREATE, json=body)
        problem = response.get_json()
        self.assertEqual(
            (response.status_code, problem["stamboken_number"], self._kinds(problem)),
            (409, "G1-2532", ["litter_missing"]),
        )
        self.assertEqual(self._written(), before)
        body["resolution"] = {"expected_number": "G1-2532", "choice": "use_stamboken_number"}
        response = self.client.post(CREATE, json=body)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(
            (response.get_json()["individual"]["number"], response.get_json()["breeding"]["litter_number"]),
            ("G1-2532", 3),
        )

    def test_a_new_litter_takes_the_papers_litter_number(self):
        """The paper says kull 3 and the year has none: the litter gets 3 and the rabbit the paper's number."""
        self._login()
        body = {**self._body(), "breeding_id": None, "birth_date": "2024-06-20", "litter_size": 5}
        body.update(mother="G1-1911", father="G2-1711", paper_number="G1-2433")
        response = self.client.post(CREATE, json=body)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(
            (response.get_json()["individual"]["number"], response.get_json()["breeding"]["litter_number"]),
            ("G1-2433", 3),
        )
        # the gap 1–2 does not hold up the litter's next registration; the year's own check still lists it
        litter = response.get_json()["breeding"]["id"]
        order = "/api/v2/breeding/check-order?herd=G1&year=2024"
        self.assertTrue(self.client.get(f"{order}&breeding_id={litter}").get_json()["consistent"])
        self.assertTrue(self.client.get(f"{order}&allow_gaps=1").get_json()["consistent"])
        self.assertFalse(self.client.get(order).get_json()["consistent"])

    def test_an_open_mating_is_born_with_the_papers_litter_number(self):
        mating = db.Breeding.create(breeding_herd_id=self.herds[0], breed_date=date(2024, 5, 20), **self._parents())
        self._login()
        body = {**self._body(), "breeding_id": None, "birth_date": "2024-06-20", "litter_size": 5}
        body.update(mother="G1-1911", father="G2-1711", paper_number="G1-2433")
        response = self.client.post(CREATE, json=body)
        self.assertEqual(response.status_code, 201, response.get_json())
        born = (response.get_json()["breeding"]["id"], db.Breeding.get_by_id(mating.id).litter_number)
        self.assertEqual(born, (mating.id, 3))

    def test_the_papers_litter_number_is_checked_again_under_the_lock(self):
        """A litter numbered after the check took the place: refused, nothing written (#490)."""
        from utils.registration import _create_litter

        plan = {
            "herd": self.herds[0],
            "birth_date": date(2024, 5, 10),
            "breed_date": date(2024, 4, 9),
            "litter_size": 5,
            "litter_size6w": None,
            "wanted": 3,
            **self._parents(),
        }
        for born, number in ((date(2024, 8, 1), 1), (date(2024, 2, 1), 3)):  # born later; the number taken
            with self.subTest(number=number):
                other = self._litter(born, number)
                before = self._written()
                with self.assertRaises(RosterActionError) as caught, DATABASE.atomic():
                    _create_litter(**plan)
                self.assertEqual((caught.exception.status, caught.exception.title), (409, "litter_numbers_changed"))
                self.assertEqual(self._written(), before)
                other.delete_instance()

    def test_missing_litter_born_before_a_numbered_one(self):
        self._login()
        body = {**self._body(), "breeding_id": None, "birth_date": "2025-03-20", "litter_size": 5}
        body.update(mother="G1-1911", father="G2-1711", paper_number="G1-2522")
        before = self._written()
        response = self.client.post(CREATE, json=body)
        problem = response.get_json()
        self.assertEqual(
            (response.status_code, problem["title"], self._kinds(problem)), (409, "number_conflict", ["litter_order"])
        )
        self.assertIsNone(problem["stamboken_number"])
        self.assertEqual(self._written(), before)

    def _roster(self, slots=2):
        db.Breeding.update(litter_size6w=4).where(db.Breeding.id == self.litter.id).execute()
        return [
            db.Bunny.create(breeding=self.litter, slot_order=i, observed_sex="female", observed_color="bleighe")
            for i in range(1, slots + 1)
        ]

    def _promote(self, bunny, **body):
        body = {"certificate_type": "paper", "paper_certificate": "P-NEW", **body}
        return self.client.post(f"/api/v2/bunny/{bunny.id}/promote", json=body)

    def test_promote_saves_alive_at_6_weeks_only_with_the_registration(self):
        bunny = db.Bunny.create(breeding=self.litter, slot_order=1, observed_sex="female", observed_color="bleighe")
        self._login()
        before = self._written()
        response = self._promote(bunny, paper_number="G1-2512", litter_size6w=4)
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "number_conflict"))
        self._assert_nothing_written(before)  # litter_size6w still unset
        resolution = {"expected_number": "G1-2521", "choice": "use_stamboken_number"}  # the row's own (#454)
        response = self._promote(bunny, paper_number="G1-2512", litter_size6w=4, resolution=resolution)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(db.Breeding.get_by_id(self.litter.id).litter_size6w, 4)

    def test_promote_with_another_free_position_on_the_paper_is_a_conflict(self):
        """A named row's Stamboken number is its own (#454), not the paper's free position."""
        first, _second = self._roster()
        self._login()
        response = self._promote(first, paper_number="G1-2523")
        problem = response.get_json()
        self.assertEqual((response.status_code, problem["stamboken_number"]), (409, "G1-2521"))
        self.assertEqual(self._kinds(problem), ["position"])

    def test_promote_conflict_writes_nothing_then_the_choice_registers(self):
        first, _second = self._roster()
        self._login()
        before = self._written()
        response = self._promote(first, paper_number="G1-2512")
        self.assertEqual((response.status_code, self._kinds(response.get_json())), (409, ["litter", "position"]))
        self.assertEqual(self._written(), before)
        self.assertEqual(db.Bunny.get_by_id(first.id).fate, "undecided")
        resolution = {"expected_number": "G1-2521", "choice": "use_stamboken_number"}
        response = self._promote(first, paper_number="G1-2512", resolution=resolution)
        self.assertEqual((response.status_code, response.get_json()["individual"]["number"]), (201, "G1-2521"))
        choice = db.IndividualCommand.get(command="UseStambokenNumber")
        self.assertEqual(choice.before, {"paper_number": "G1-2512"})

    def test_promote_a_taken_paper_position_is_position(self):
        first, second = self._roster()
        self._login()
        self.assertEqual(self._promote(first, paper_number="G1-2521").status_code, 201)
        response = self._promote(second, paper_number="G1-2521", paper_certificate="P-2")
        problem = response.get_json()
        self.assertEqual((response.status_code, problem["stamboken_number"]), (409, "G1-2522"))
        self.assertEqual(self._kinds(problem), ["position", "number_taken"])

    def _unnumbered(self):
        db.Breeding.update(litter_number=None, litter_size6w=4).where(db.Breeding.id == self.litter.id).execute()
        return db.Bunny.create(breeding=self.litter, slot_order=1, observed_sex="female", observed_color="bleighe")

    def test_promote_in_a_litter_without_litter_number_numbers_it(self):
        bunny = self._unnumbered()
        self._login()
        response = self._promote(bunny, paper_number="G1-2561")
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["individual"]["number"], "G1-2561")
        self.assertEqual(db.Breeding.get_by_id(self.litter.id).litter_number, 6)

    def test_promote_in_a_litter_without_litter_number_offers_the_lowest_that_fits_when_it_is_taken(self):
        """#490: kull 6 is born before ours, so the paper's 6 is taken; Stamboken's is the lowest that fits, 7."""
        bunny = self._unnumbered()
        self._litter(date(2025, 2, 1), 6)
        self._login()
        before = self._written()
        response = self._promote(bunny, paper_number="G1-2561")
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "number_conflict"))
        self.assertEqual(
            (self._kinds(response.get_json()), response.get_json()["stamboken_number"]), (["litter_missing"], "G1-2571")
        )
        self.assertEqual(self._written(), before)
        self.assertIsNone(db.Breeding.get_by_id(self.litter.id).litter_number)


class TestLittersInAnyOrder(NumberCheckMixin, DatabaseTest):
    """
    #490: litters are registered in any order, as in legacy. Kull 3 (born in August) is in first; a litter born
    before it takes a free lower number, the paper's when it fits, and one born between them the next. A conflict
    only when no free number fits.
    """

    def setUp(self):
        super().setUp()
        self._litter(date(2024, 8, 1), 3)
        db.User.update(fullname="Test Namn").where(db.User.id == self.owner.id).execute()  # a digital issuer
        self._login()

    def _register(self, born, paper=None, **fields):
        body = {"breeding_id": None, "mother": "G1-1911", "father": "G2-1711", "birth_date": born, "litter_size": 5}
        body.update(litter_size6w=4, sex="female", color="bleighe", certificate_type="digital")
        if paper is not None:
            body.update(certificate_type="paper", paper_certificate=f"P-{paper}", paper_number=paper)
        response = self.client.post(CREATE, json={**body, **fields})
        return response.status_code, response.get_json()

    def _registered(self, born, paper=None, **fields):
        status, data = self._register(born, paper, **fields)
        self.assertEqual(status, 201, data)
        return data["individual"]["number"], data["breeding"]["litter_number"]

    def _none_fits(self):
        """Born between kull 1 and kull 2: no free number fits, so the renumber as before."""
        data = self._check(mother="G1-1911", father="G2-1711", birth_date="2024-04-15", paper_number="G1-2491")
        self.assertEqual((data.get_json()["status"], self._kinds(data.get_json())), ("conflict", ["litter_order"]))
        status, problem = self._register("2024-04-15")
        self.assertEqual((status, problem["title"]), (409, "litter_order_conflict"), problem)

    def test_with_paper(self):
        self.assertEqual(self._registered("2024-03-01", "G1-2411"), ("G1-2411", 1))
        self.assertEqual(self._registered("2024-06-01", "G1-2421"), ("G1-2421", 2))
        self._none_fits()

    def test_without_paper(self):
        self.assertEqual(self._registered("2024-03-01"), ("G1-2411", 1))
        self.assertEqual(self._registered("2024-06-01"), ("G1-2421", 2))
        self._none_fits()

    def test_a_paper_that_does_not_fit_gets_the_lowest_number_that_does(self):
        status, problem = self._register("2024-03-01", "G1-2441")
        self.assertEqual(
            (status, problem["stamboken_number"], self._kinds(problem)), (409, "G1-2411", ["litter_missing"])
        )
        self.assertIn("Stamboken ger kullen kull 1 år 2024", problem["actions"][0]["text"])
        chosen = {"expected_number": "G1-2411", "choice": "use_stamboken_number"}
        self.assertEqual(self._registered("2024-03-01", "G1-2441", resolution=chosen), ("G1-2411", 1))

    def test_a_lower_number_skips_positions_retired_rabbits_hold(self):
        """A lower number may be one a deleted litter had: its voided rabbits' numbers are never reissued."""
        self._rabbit("G1-2411", self._litter(date(2023, 5, 1), 1), voided=True)
        self.assertEqual(self._registered("2024-03-01"), ("G1-2412", 1))
        status, problem = self._register("2024-06-01", "G1-2411")
        self.assertEqual((status, "number_taken" in self._kinds(problem)), (409, True), problem)

    def test_the_suggestion_for_a_new_litter_skips_a_held_position(self):
        self._rabbit("G1-2411", self._litter(date(2023, 5, 1), 1), voided=True)
        litter = {"mother": "G1-1911", "father": "G2-1711", "birth_date": "2024-03-01"}
        data = self.client.get("/api/v2/individual/suggest-number", query_string=litter).get_json()
        self.assertEqual((data["suggested"], data["suggested_position"]), ("G1-2412", 2), data)
        self.assertNotIn(1, data["available_positions"])

    def test_a_paper_of_another_year_does_not_choose_the_litter_number(self):
        """Kull 2 of 2023 on the paper of a rabbit born in 2024: Stamboken gives the lowest that fits, kull 1."""
        data = self._check(mother="G1-1911", father="G2-1711", birth_date="2024-03-01", paper_number="G1-2321")
        self.assertEqual(data.get_json()["stamboken_number"], "G1-2411", data.get_json())

    def test_stamboken_offers_a_number_no_rabbit_holds(self):
        """The lowest number that fits is a gap whose G1-2411 a voided rabbit holds: Stamboken offers G1-2412."""
        self._rabbit("G1-2411", self._litter(date(2023, 5, 1), 1), voided=True)
        status, problem = self._register("2024-03-01", "G1-2441")
        self.assertEqual((status, problem["stamboken_number"]), (409, "G1-2412"), problem)
        self.assertIn("use_stamboken_number", problem["choices"])
        chosen = {"expected_number": "G1-2412", "choice": "use_stamboken_number"}
        self.assertEqual(self._registered("2024-03-01", "G1-2441", resolution=chosen), ("G1-2412", 1))


class TestConcurrentRegistrations(NumberCheckMixin, DatabaseTest):
    def test_two_registrations_in_one_herd_year_do_not_deadlock(self):
        """Both lock the herd/year's litters first, then their own."""
        if not _USE_POSTGRES:
            self.skipTest("row locks need PostgreSQL")
        litters = [self._litter(date(2025, 4, 3), 1), self._litter(date(2025, 5, 10), 2)]
        bunnies = [
            db.Bunny.create(breeding=litter, slot_order=1, observed_sex="female", observed_color="bleighe")
            for litter in litters
        ]
        barrier, results = threading.Barrier(2), {}

        def worker(bunny, paper):
            try:
                DATABASE.connect(reuse_if_open=True)
                barrier.wait()
                ind, _cert, _err = promote_bunny(
                    bunny.id,
                    user=self.owner,
                    user_id=self.owner.uuid,
                    certificate_type="paper",
                    paper_certificate=f"P-{paper}",
                    paper_number=paper,
                )
                results[paper] = ind.number
            except RosterActionError as exc:
                results[paper] = exc.status
            except Exception as exc:  # noqa: BLE001 — a deadlock surfaces here
                results[paper] = repr(exc)
            finally:
                DATABASE.close()

        threads = [
            threading.Thread(target=worker, args=pair) for pair in zip(bunnies, ("G1-2511", "G1-2521"), strict=True)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=60)
        self.assertEqual(results, {"G1-2511": "G1-2511", "G1-2521": "G1-2521"})

    def test_a_year_without_litters_is_locked_too(self):
        """#490: no row to lock in an empty year, so two writers would both read it empty; the advisory lock holds."""
        if not _USE_POSTGRES:
            self.skipTest("advisory locks need PostgreSQL")
        from utils import individual_number_v2 as inv2

        herd = self.herds[0]
        self.assertFalse(inv2.herd_year(herd, 2031).exists())
        with DATABASE.atomic():
            inv2.lock_herd_year(herd, 2031)
            held = DATABASE.execute_sql(
                "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND granted"
                " AND classid = %s AND objsubid = 2"
                " AND objid::bigint = (hashtext(%s)::bigint + 4294967296) %% 4294967296",
                (inv2._HERD_YEAR_LOCK, f"{herd.id}/2031"),
            ).fetchone()[0]
        self.assertEqual(held, 1)


class TestFirstPaperCertificateOnAnExistingRabbit(NumberCheckMixin, DatabaseTest):
    """PATCH /api/individual/<number> (v2) and legacy PATCH /api/individual: the command layer checks."""

    def setUp(self):
        super().setUp()
        self.litter = self._litter(date(2025, 5, 10), 2, **self._parents())
        self.right = self._rabbit("G1-2521", self.litter)  # uncertified, its number agrees with kull 2
        self.wrong = self._rabbit("G1-2512", self.litter)  # uncertified, legacy-typed: kull 1 on kull 2
        self._login()

    def _legacy(self, rabbit, **fields):
        return self.client.patch(
            "/api/individual", json={"id": rabbit.id, "number": rabbit.number, "herd": "G1", **fields}
        )

    def _stored(self, rabbit):
        row = db.Individual.get_by_id(rabbit.id)
        return row.number, row.certificate

    def test_v2_needs_the_papers_number(self):
        response = self.client.patch(f"/api/individual/{self.right.number}", json={"certificate": "P-1"})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self._stored(self.right), ("G1-2521", None))

    def test_v2_paper_that_differs_is_409(self):
        body = {"certificate": "P-1", "paper_number": "G1-2511"}
        response = self.client.patch(f"/api/individual/{self.right.number}", json=body)
        problem = response.get_json()
        self.assertEqual((response.status_code, problem["title"]), (409, "number_conflict"), problem)
        self.assertEqual((problem["stamboken_number"], self._kinds(problem)), ("G1-2521", ["litter"]))
        self.assertEqual(self._stored(self.right), ("G1-2521", None))

    def test_v2_paper_that_agrees_with_the_litter_but_not_the_stored_number_is_409(self):
        # Stored G1-2512 in kull 2: the paper's G1-2522 is what the litter gives, not the rabbit's number.
        body = {"certificate": "P-1", "paper_number": "G1-2522"}
        response = self.client.patch(f"/api/individual/{self.wrong.number}", json=body)
        problem = response.get_json()
        self.assertEqual((response.status_code, problem["title"]), (409, "number_conflict"), problem)
        self.assertIn("Numret G1-2512 stämmer inte med kullen (kull 2 år 2025)", problem["detail"])
        self.assertEqual(self._stored(self.wrong), ("G1-2512", None))

    def test_v2_paper_that_agrees_is_stored(self):
        body = {"certificate": "P-1", "paper_number": "g1-2521"}
        response = self.client.patch(f"/api/individual/{self.right.number}", json=body)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self._stored(self.right), ("G1-2521", "P-1"))

    def test_legacy_on_a_rabbit_whose_number_differs(self):
        response = self._legacy(self.wrong, certificate="P-1")
        self.assertEqual(response.status_code, 200)
        envelope = response.get_json()
        self.assertEqual(
            (envelope["status"], envelope["message"]),
            (
                "error",
                "Numret G1-2512 stämmer inte med kullen (kull 2 år 2025). "
                "Använd G1-2522 eller kontakta genbanksansvarig.",
            ),
        )
        self.assertEqual(self._stored(self.wrong), ("G1-2512", None))

    def test_legacy_on_a_rabbit_whose_number_agrees(self):
        response = self._legacy(self.right, certificate="P-1")
        self.assertEqual(response.get_json()["status"], "success", response.get_json())
        self.assertEqual(self._stored(self.right), ("G1-2521", "P-1"))

    def test_legacy_number_and_certificate_in_one_call(self):
        response = self.client.patch(
            "/api/individual", json={"id": self.right.id, "number": "G1-2513", "herd": "G1", "certificate": "P-1"}
        )
        self.assertEqual(response.get_json()["status"], "error", response.get_json())
        self.assertEqual(self._stored(self.right), ("G1-2521", None))

    def test_a_rename_and_a_paper_that_disagrees_in_one_call(self):
        # The rename is one the litter gives, the paper says the old number: the paper must still be compared.
        body = {"id": self.right.id, "number": "G1-2523", "herd": "G1", "certificate": "P-1", "paper_number": "G1-2521"}
        response = self.client.patch("/api/individual", json=body)
        self.assertEqual(response.get_json()["status"], "error", response.get_json())
        self.assertEqual(self._stored(self.right), ("G1-2521", None))

    def test_legacy_number_and_certificate_in_two_calls(self):
        renamed = self.client.patch("/api/individual", json={"id": self.right.id, "number": "G1-2513", "herd": "G1"})
        self.assertIn("stämmer inte med kullen", renamed.get_json()["message"])
        self.assertEqual(self._stored(self.right), ("G1-2521", None))
        # A rename the litter agrees with passes, and the certificate after it.
        moved = self.client.patch("/api/individual", json={"id": self.right.id, "number": "G1-2523", "herd": "G1"})
        self.assertEqual(moved.get_json()["status"], "success", moved.get_json())
        self.right = db.Individual.get_by_id(self.right.id)
        self.assertEqual(self._legacy(self.right, certificate="P-1").get_json()["status"], "success")
        self.assertEqual(self._stored(self.right), ("G1-2523", "P-1"))

    def test_correcting_a_stored_certificate_number_is_unchanged(self):
        db.Individual.update(certificate="P-OLD").where(db.Individual.id == self.wrong.id).execute()
        self._login("man")
        response = self.client.patch(
            "/api/individual", json={"id": self.wrong.id, "number": "G1-2512", "herd": "G1", "certificate": "P-NEW"}
        )
        self.assertEqual(response.get_json()["status"], "success", response.get_json())
        self.assertEqual(self._stored(self.wrong), ("G1-2512", "P-NEW"))


class TestLegacyCreate(NumberCheckMixin, DatabaseTest):
    """Legacy POST /api/individual: the number's year and litter digit must be the litter's."""

    def _post(self, number):
        litter = self.litter
        body = {"herd": "G1", "origin_herd": {"herd": "G1"}, "birth_date": "2025-05-10", "breeding": litter.id}
        return self.client.post("/api/individual", json={**body, "number": number, "certificate": f"P-{number}"})

    def setUp(self):
        super().setUp()
        self.litter = self._litter(date(2025, 5, 10), 2, **self._parents())
        self._login()

    def test_wrong_litter_digit_or_year(self):
        for number, right in (("G1-2512", "G1-2522"), ("G1-2422", "G1-2522")):
            with self.subTest(number=number):
                response = self._post(number)
                self.assertEqual(
                    (response.status_code, response.get_json()),
                    (
                        200,
                        {
                            "status": "error",
                            "message": f"Numret {number} stämmer inte med kullen (kull 2 år 2025). "
                            f"Använd {right} eller kontakta genbanksansvarig.",
                        },
                    ),
                )
                self.assertFalse(db.Individual.select().where(db.Individual.number == number).exists())

    def test_the_right_number_is_created_as_today(self):
        response = self._post("G1-2523")
        self.assertEqual(response.get_json()["status"], "success", response.get_json())
        self.assertTrue(db.Individual.select().where(db.Individual.number == "G1-2523").exists())
