"""GET /api/v2/individual/<number>/offspring (#52).

isort:skip_file
"""

import os
from datetime import date, timedelta

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.database as db  # noqa: E402
from herdbook import APP, limiter  # noqa: E402

from tests.database_test import DatabaseTest  # noqa: E402
from tests.ht_helpers import ht_row, make_individual  # noqa: E402

limiter.enabled = False

RECENT = date.today() - timedelta(days=30)


class TestIndividualOffspring(DatabaseTest):
    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        self.herd = self.herds[0]
        db.Herd.update(is_active=True).where(db.Herd.id == self.herd.id).execute()
        gx1 = db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför", is_active=True)
        self.doe = make_individual(self.herd, "G1-1001", date(2020, 1, 1))
        self.buck = make_individual(self.herd, "G1-1002", date(2020, 1, 1), sex="male")

        first = self._litter(date(2022, 4, 1), 4)
        second = self._litter(date(2023, 4, 1), 3)
        self._litter(date(2024, 4, 1), 2)  # born, none registered: a litter still
        self._litter(None, None)  # a mating without a birth: no litter

        self._kit(first, "G1-2201", ATTESTATION=RECENT)  # active
        self._kit(first, "G1-2202", certificate=None)  # no certificate: inactive
        self._kit(first, "G1-2203", death_date=date(2023, 1, 1))  # dead
        sold = self._kit(second, "G1-2301", sex="male", ATTESTATION=RECENT)
        ht_row("TRANSFER", individual=sold, from_herd=self.herd, herd=gx1, herd_tracking_date=RECENT)
        gone = self._kit(second, "G1-2302", death_note="Slakt")  # dead and sold outside: dead first
        ht_row("TRANSFER", individual=gone, from_herd=self.herd, herd=gx1, herd_tracking_date=RECENT)
        self._kit(second, "G1-2303", voided=True)

    def _litter(self, birth, size):
        return db.Breeding.create(
            breeding_herd_id=self.herd,
            mother=self.doe,
            father=self.buck,
            breed_date=(birth or date(2025, 1, 1)) - timedelta(days=31),
            birth_date=birth,
            litter_size=size,
        )

    def _kit(self, litter, number, sex="female", certificate="x", ATTESTATION=None, **kw):
        kit = db.Individual.create(
            origin_herd=self.herd,
            breeding=litter,
            number=number,
            name=f"Namn {number}",
            sex=sex,
            certificate=certificate and f"C-{number}",
            **kw,
        )
        if ATTESTATION:
            ht_row("ATTESTATION", individual=kit, herd=self.herd, herd_tracking_date=ATTESTATION)
        return kit

    def _login(self, username="admin"):
        self.client.post("/api/login", json={"username": username, "password": "pass"})

    def _get(self, number):
        response = self.client.get(f"/api/v2/individual/{number}/offspring")
        return response.status_code, response.get_json()

    def test_doe_with_several_litters_and_statuses(self):
        self._login()
        status, data = self._get("G1-1001")
        self.assertEqual(status, 200)
        rows = data.pop("offspring")
        self.assertEqual(
            data,
            {
                "individual_id": self.doe.id,
                "litter_count": 3,
                "born_count": 9,
                "born_litter_count": 3,
                "offspring_count": 5,
                "active_count": 1,
                "inactive_count": 1,
                "dead_count": 2,
                "outside_count": 1,
            },
        )
        self.assertEqual(
            [(r["number"], r["status"], r["herd"]) for r in rows],
            [
                ("G1-2201", "active", "G1"),
                ("G1-2202", "inactive", "G1"),
                ("G1-2203", "död", "G1"),
                ("G1-2301", "outside_genebank", "GX1"),
                ("G1-2302", "slaktad", "GX1"),
            ],
        )
        self.assertEqual(rows[0]["name"], "Namn G1-2201")
        self.assertEqual(rows[0]["sex"], "female")
        self.assertEqual(rows[0]["birth_date"], "2022-04-01")
        self.assertEqual(rows[0]["other_parent"]["number"], "G1-1002")
        self.assertEqual(len({r["litter_id"] for r in rows}), 2)

    def test_buck_gets_the_same_litters_with_the_doe_as_other_parent(self):
        self._login()
        _, data = self._get("G1-1002")
        self.assertEqual((data["litter_count"], data["born_count"], data["offspring_count"]), (3, 9, 5))
        self.assertEqual({r["other_parent"]["number"] for r in data["offspring"]}, {"G1-1001"})

    def test_a_litter_with_unknown_date_and_size_counts_by_its_registered_offspring(self):
        litter = db.Breeding.create(breeding_herd_id=self.herd, father=self.doe)
        self._kit(litter, "G1-9901")
        self._login()
        _, data = self._get("G1-1001")
        self.assertEqual((data["litter_count"], data["offspring_count"]), (4, 6))
        self.assertEqual((data["born_count"], data["born_litter_count"]), (9, 3))  # the sum is for 3 of the 4
        unknown = next(r for r in data["offspring"] if r["number"] == "G1-9901")
        self.assertIsNone(unknown["birth_date"])
        self.assertIsNone(unknown["other_parent"])

    def test_only_unknown_sizes_give_no_born_count_instead_of_zero(self):
        doe = make_individual(self.herd, "G1-1003", date(2020, 1, 1))
        self._kit(db.Breeding.create(breeding_herd_id=self.herd, mother=doe), "G1-9902")
        self._login()
        _, data = self._get("G1-1003")
        self.assertEqual((data["litter_count"], data["offspring_count"]), (1, 1))
        self.assertEqual((data["born_count"], data["born_litter_count"]), (None, 0))

    def test_no_offspring(self):
        self._login()
        _, data = self._get("G1-2201")
        self.assertEqual((data["litter_count"], data["born_count"], data["offspring_count"]), (0, 0, 0))
        self.assertEqual(data["offspring"], [])

    def test_offspring_in_a_genebank_the_user_cannot_see_is_left_out(self):
        other = db.Individual.get(db.Individual.number == "G1-2201")
        ht_row("TRANSFER", individual=other, from_herd=self.herd, herd=self.herds[2], herd_tracking_date=date.today())
        self._login("spec")  # viewer of the Gotland genebank only
        _, data = self._get("G1-1001")
        # nor G1-2202, without a certificate: only the herd's own see it in the litter (#594)
        self.assertEqual((data["offspring_count"], data["active_count"]), (3, 0))
        self.assertNotIn("G1-2201", [r["number"] for r in data["offspring"]])

    def test_a_litter_in_a_genebank_the_user_cannot_see_is_left_out(self):
        """The doe and one kit moved here, the litter and its buck stayed: not read, as in the herd's litter list."""
        m3 = self.herds[2]
        doe = make_individual(m3, "M3-9901", date(2020, 1, 1))
        buck = make_individual(m3, "M3-9902", date(2020, 1, 1), sex="male")
        litter = db.Breeding.create(
            breeding_herd_id=m3, mother=doe, father=buck, birth_date=date(2022, 4, 1), litter_size=7
        )
        kit = db.Individual.create(origin_herd=m3, breeding=litter, number="M3-2201", certificate="C-M3-2201")
        for rabbit in (doe, kit):
            ht_row("TRANSFER", individual=rabbit, from_herd=m3, herd=self.herd, herd_tracking_date=RECENT)
        self._login("spec")
        _, data = self._get("M3-9901")
        self.assertEqual(data["offspring"], [])
        self.assertEqual((data["litter_count"], data["offspring_count"], data["active_count"]), (0, 0, 0))
        self.client.get("/api/logout")
        self._login()  # admin sees every genebank
        _, data = self._get("M3-9901")
        self.assertEqual((data["litter_count"], data["offspring_count"], data["born_count"]), (1, 1, 7))
        self.assertEqual(data["offspring"][0]["other_parent"], {"number": "M3-9902", "name": None})

    def test_an_other_parent_the_user_cannot_see_is_not_named(self):
        ht_row("TRANSFER", individual=self.buck, from_herd=self.herd, herd=self.herds[2], herd_tracking_date=RECENT)
        self._login("spec")
        _, data = self._get("G1-1001")
        self.assertEqual((data["litter_count"], data["offspring_count"]), (2, 4))
        self.assertEqual([r["other_parent"] for r in data["offspring"]], [None] * 4)
        self.client.get("/api/logout")
        self._login()
        _, data = self._get("G1-1001")
        self.assertEqual({r["other_parent"]["number"] for r in data["offspring"]}, {"G1-1002"})

    def test_same_404_as_the_rabbit_itself(self):
        make_individual(self.herds[2], "M3-9901", date(2020, 1, 1))
        self._login("spec")
        self.assertEqual(self._get("M3-9901")[0], 404)
        self.assertEqual(self._get("G1-NOPE")[0], 404)

    def test_requires_login(self):
        self.assertEqual(self._get("G1-1001")[0], 401)
