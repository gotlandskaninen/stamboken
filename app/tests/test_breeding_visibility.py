"""#594: a member sees another herd's litters only through its registered rabbits, never its matings."""

from datetime import date

import utils.database as db

from tests.test_register_litter import LitterTest

HIDDEN = ("breed_date", "breed_notes", "birth_notes", "litter_size", "litter_size6w")


class TestBreedingVisibility(LitterTest):
    def setUp(self):
        super().setUp()
        common = {"breeding_herd_id": self.g1, "mother": self.doe, "father": self.buck}
        self.mating = db.Breeding.create(breed_date=date(2026, 3, 1), breed_notes="hemlig", **common)
        self.kitless = db.Breeding.create(birth_date=date(2025, 3, 1), litter_size=4, **common)
        self.litter = db.Breeding.create(
            breed_date=date(2024, 4, 1),
            birth_date=date(2024, 5, 2),
            litter_size=5,
            litter_size6w=4,
            breed_notes="hemlig",
            birth_notes="hemlig",
            **common,
        )
        db.Individual.create(origin_herd=self.g1, breeding=self.litter, number="G1-2401", certificate="P1")
        db.Individual.create(origin_herd=self.g1, breeding=self.litter, number="G1-2402")  # not registered
        self.user("viewer", ("viewer", self.g1.genebank_id))
        self.user("helper", ("helper", self.g1.genebank_id))
        self.user("boss", ("manager", self.g1.genebank_id))

    def listed(self, username):
        self.login(username)
        breedings = self.client.get("/api/breeding/G1").get_json()["breedings"]
        return [b for b in breedings if b["id"] >= self.mating.id]  # not the base fixture's

    def login(self, username):
        self.client.post("/api/login", json={"username": username, "password": "pass"})

    def assert_redacted(self, breeding):
        for key in HIDDEN:
            self.assertIsNone(breeding[key], key)

    def test_another_member_gets_only_registered_litters_and_rabbits(self):
        for username in ("viewer", "owner2"):
            breedings = self.listed(username)
            self.assertEqual([b["id"] for b in breedings], [self.litter.id], username)
            self.assert_redacted(breedings[0])
            self.assertEqual([i["number"] for i in breedings[0]["individuals"]], ["G1-2401"])
            self.assertEqual(breedings[0]["birth_date"], "2024-05-02")

    def test_owner_manager_and_helper_get_everything(self):
        for username in ("owner", "boss", "helper"):
            breedings = {b["id"]: b for b in self.listed(username)}
            self.assertEqual(set(breedings), {self.mating.id, self.kitless.id, self.litter.id}, username)
            self.assertEqual(breedings[self.litter.id]["litter_size"], 5)

    def test_the_other_breeding_reads_follow(self):
        self.login("viewer")
        self.assertEqual(self.client.get(f"/api/breeding/id/{self.mating.id}").get_json()["breeding"], [])
        self.assert_redacted(self.client.get(f"/api/breeding/id/{self.litter.id}").get_json()["breeding"])
        self.assertEqual(self.client.get("/api/breeding/date/2025-03-01").get_json()["breedings"], [])

    def test_the_old_apps_date_search_matches_on_the_real_mating_date(self):
        """POST finds the litter by its mating date (1 April: births 27 April to 9 May), whoever asks."""
        for username in ("viewer", "owner"):
            self.login(username)
            form = {"birth_date": "2024-04-27", "mother": "G1-2411", "father": "G2-2412"}
            found = self.client.post("/api/breeding/G1", json=form).get_json()["breedings"]
            self.assertEqual(found["id"], self.litter.id, username)
