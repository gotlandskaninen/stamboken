"""The mean F of the last closed report year's litters, next to the limits for Provparning (#681)."""

import os
import threading

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

from datetime import date  # noqa: E402
from unittest import mock  # noqa: E402

import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
import utils.genetics_service as gs  # noqa: E402
import utils.reference_population as rp  # noqa: E402
from herdbook import APP, limiter  # noqa: E402

from tests.database_test import DatabaseTest  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402


class Today(date):
    @classmethod
    def today(cls):
        return cls(2026, 12, 22)


class LitterInbreedingTest(DatabaseTest):
    def setUp(self):
        APP.config["TESTING"] = True  # nosemgrep
        limiter.enabled = False
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        patcher = mock.patch.object(gs, "date", Today)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.own, self.other = self.genebanks[0].id, self.genebanks[1].id
        self.g1, self.g2, self.m3 = self.herds
        self.outside = db.Herd.create(genebank=self.own, herd="GX1", herd_name="Utanför")

    def rabbit(self, number, sex, mother=None, father=None, herd=None, **fields):
        """A rabbit born in 2024, outside the counted year."""
        herd = herd or self.g1
        litter = mother and self.litter(mother, father, date(2024, 5, 1), herd=herd)
        return db.Individual.create(origin_herd=herd, number=number, sex=sex, breeding=litter, **fields)

    def litter(self, mother, father, born, herd=None, **fields):
        return db.Breeding.create(
            breeding_herd_id=herd or self.g1, mother=mother, father=father, birth_date=born, **fields
        )

    def family(self):
        """Two founder pairs: `sister` and `brother` are full siblings, `half` shares only their father."""
        self.dam, self.sire = self.rabbit("G1-1", "female"), self.rabbit("G1-2", "male")
        self.other_dam = self.rabbit("G1-3", "female")
        self.unrelated = self.rabbit("GX1-1", "male", herd=self.outside)  # bought from outside the genebank
        self.sister = self.rabbit("G1-11", "female", self.dam, self.sire)
        # The full brother is dead, the half brother is another herd's and sold: both are still fathers.
        self.brother = db.Individual.create(
            origin_herd=self.g1, number="G1-13", sex="male", breeding=self.sister.breeding, death_date=date(2025, 9, 1)
        )
        self.half = self.rabbit("G2-1", "male", self.other_dam, self.sire, herd=self.g2)
        ht_row("TRANSFER", individual=self.half, herd=self.outside, herd_tracking_date=date(2025, 8, 1))

    def litters(self):
        """Counted by hand: full siblings 25 %, half siblings 12,5 %, unrelated 0. Mean 12,5 % per litter."""
        self.full = self.litter(self.sister, self.brother, date(2025, 1, 1), litter_size=8)
        for i in range(3):  # per rabbit the mean would be higher
            db.Individual.create(origin_herd=self.g1, number=f"G1-25{i}", sex="female", breeding=self.full)
        self.litter(self.sister, self.half, date(2025, 6, 1), herd=self.g2, litter_size=1)
        self.litter(self.dam, self.unrelated, date(2025, 12, 31), litter_size=0)

    def login(self, user):
        self.client.get("/api/logout")
        self.client.post("/api/login", json={"username": user.email, "password": "pass"})

    def get(self, genebank_id):
        return self.client.get(f"/api/v2/genetics/{genebank_id}/litter-inbreeding")


class TestLitterInbreeding(LitterInbreedingTest):
    def test_the_mean_is_the_one_counted_by_hand(self):
        self.family()
        self.litters()
        self.login(self.manager)
        answer = {"year": 2025, "mean": 12.5, "litters": 3, "uncounted": 0}
        self.assertEqual(self.get(self.own).get_json(), answer)
        # and the one Provparning gives for the same parents
        body = {"genebank_id": self.own, "female": "G1-11", "males": [{"number": "G1-13"}, {"number": "G2-1"}]}
        tested = self.client.post("/api/v2/testbreed", json=body).get_json()["results"]
        self.assertEqual([result["offspring_f"] for result in tested], [25.0, 12.5])

    def test_the_mean_is_rounded_to_one_decimal(self):
        self.family()
        self.litters()
        self.litter(self.other_dam, self.unrelated, date(2025, 7, 1))
        self.litter(self.other_dam, self.unrelated, date(2025, 8, 1))
        self.litter(self.sister, self.brother, date(2025, 8, 1))
        mean = gs.litter_inbreeding(self.own)  # (25 + 12,5 + 0 + 0 + 0 + 25) / 6 = 10,41…
        self.assertEqual((mean["mean"], mean["litters"]), (10.4, 6))

    def test_a_mean_halfway_between_two_decimals_is_rounded_up(self):
        self.family()
        self.litter(self.sister, self.half, date(2025, 6, 1))
        self.litter(self.dam, self.unrelated, date(2025, 7, 1))
        self.assertEqual(gs.litter_inbreeding(self.own)["mean"], 6.3)  # (12,5 + 0) / 2 = 6,25

    def test_only_litters_born_in_the_genebank_that_year(self):
        self.family()
        self.litters()
        expected = gs.litter_inbreeding(self.own)
        self.litter(self.sister, self.brother, None, breed_date=date(2025, 5, 1))  # a mating is not a litter
        self.litter(self.sister, self.brother, date(2024, 12, 31))
        self.litter(self.sister, self.brother, date(2026, 1, 1))
        self.litter(self.sister, self.brother, date(2025, 3, 1), herd=self.outside)
        self.litter(self.parents[2], self.parents[3], date(2025, 3, 1), herd=self.m3)
        self.assertEqual(gs.litter_inbreeding(self.own), expected)
        self.assertEqual(gs.litter_inbreeding(self.other), {"year": 2025, "mean": 0.0, "litters": 1, "uncounted": 0})

    def test_a_litter_without_a_known_parent_is_not_a_zero(self):
        self.family()
        self.litters()
        voided = self.rabbit("G1-19", "male", voided=True)
        for i, father in enumerate((None, voided)):  # unknown, and a registration taken back
            self.litter(self.sister, father, date(2025, 4, 1 + i))
        self.litter(None, self.sire, date(2025, 4, 1))
        self.assertEqual(gs.litter_inbreeding(self.own), {"year": 2025, "mean": 12.5, "litters": 3, "uncounted": 3})

    def test_an_undone_litter_does_not_count(self):
        self.family()
        gone = self.litter(self.sister, self.brother, date(2025, 3, 1))
        reopened = self.litter(self.sister, self.half, date(2025, 4, 1), breed_date=date(2025, 3, 1))
        self.login(self.manager)
        self.assertEqual(self.get(self.own).get_json()["litters"], 2)
        for litter, mating in ((gone, "delete"), (reopened, "keep")):
            answer = self.client.delete(f"/api/v2/breeding/{litter.id}?roster=0&mating={mating}")
            self.assertEqual(answer.status_code, 204, answer.get_data(as_text=True))
        self.assertTrue(db.Breeding.select().where(db.Breeding.id == reopened.id).exists())
        self.assertEqual(self.get(self.own).get_json(), {"year": 2025, "mean": None, "litters": 0, "uncounted": 0})

    def test_only_the_genebanks_manager_and_the_admin(self):
        self.assertEqual(self.get(self.own).status_code, 401)
        helper = da.register_user("hjalpare", "pass")
        helper.add_role("helper", self.own)
        for user in (self.viewer, self.owner, helper):
            self.login(user)
            response = self.get(self.own)
            self.assertEqual((response.status_code, response.mimetype), (403, "application/problem+json"))
        self.login(self.manager)
        self.assertEqual(self.get(self.own).status_code, 200)
        self.assertEqual(self.get(self.other).status_code, 403)
        self.login(self.admin)
        self.assertEqual(self.get(self.other).status_code, 200)
        self.assertEqual(self.get(999999).status_code, 404)

    def test_a_corrected_parent_is_never_answered_from_the_old_pedigree(self):
        self.family()
        self.litters()
        self.login(self.manager)
        self.assertEqual(self.get(self.own).get_json()["mean"], 12.5)
        gate, build = threading.Event(), gs.ps._build
        patcher = mock.patch.object(gs.ps, "_build", lambda genebank_id: gate.wait(30) and build(genebank_id))
        patcher.start()
        # last in, first out: open the gate, drain the build, then unpatch
        self.addCleanup(patcher.stop)
        self.addCleanup(lambda: gs.ps.wait_for_builds(self.own, timeout=30))
        self.addCleanup(gate.set)
        # The half brother gets another father: every parent's number is the same, but he is unrelated now.
        self.half.breeding.father = self.unrelated
        self.half.breeding.save()
        with mock.patch.object(gs, "REFRESH_WAIT_SECONDS", 0.5):
            self.assertEqual(self.get(self.own).status_code, 503)
        gate.set()
        self.assertEqual(self.get(self.own).get_json()["mean"], 8.3)  # (25 + 0 + 0) / 3

    def test_a_parent_renumbered_while_the_litters_are_read_is_not_a_missing_one(self):
        self.family()
        self.litters()
        self.login(self.manager)
        last_closed_year = rp.last_closed_year

        def renumbered(today):  # after the pedigree is fetched, before the litters are
            self.brother.number = "G1-14"
            self.brother.save()
            return last_closed_year(today)

        with mock.patch.object(rp, "last_closed_year", renumbered):
            self.assertEqual(self.get(self.own).status_code, 503)
        self.assertEqual(self.get(self.own).get_json(), {"year": 2025, "mean": 12.5, "litters": 3, "uncounted": 0})

    def test_no_pedigree_is_a_503_and_not_a_zero(self):
        self.login(self.manager)
        with mock.patch.object(gs, "snapshot_status", return_value=(None, False)):
            response = self.get(self.own)
        self.assertEqual((response.status_code, response.headers["Retry-After"]), (503, "30"))


class TestLastClosedYear(DatabaseTest):
    DAYS = (date(2026, 12, 22), date(2027, 1, 15), date(2027, 2, 15), date(2027, 3, 30), date(2027, 3, 31))

    def years(self, *days):
        return [rp.last_closed_year(day) for day in days]

    def test_the_year_changes_when_its_round_has_closed(self):
        db.YearlyReportRound.create(report_year=2025, end_date=date(2026, 3, 30), created_by=self.admin)
        round_ = db.YearlyReportRound.create(report_year=2026, end_date=date(2027, 3, 30), created_by=self.admin)
        self.assertEqual(self.years(*self.DAYS), [2025, 2025, 2025, 2025, 2026])
        round_.end_date = None  # open until it gets a date
        round_.save()
        self.assertEqual(self.years(date(2027, 6, 1)), [2025])

    def test_a_round_closed_before_new_year_does_not_make_this_year_the_last(self):
        db.YearlyReportRound.create(report_year=2026, end_date=date(2026, 12, 20), created_by=self.admin)
        self.assertEqual(self.years(date(2026, 12, 22), date(2027, 1, 1)), [2025, 2026])

    def test_a_year_without_a_round_closes_on_1_april(self):
        self.assertEqual(self.years(*self.DAYS, date(2027, 4, 1)), [2025, 2025, 2025, 2025, 2025, 2026])
