"""
#420: Min besättning's "Gamla kaniner att se över". Synthetic herds and rabbits only.

isort:skip_file
"""

from datetime import date, datetime, timezone
from unittest import mock

import utils.arsrapport as arsrapport
import utils.database as db
import utils.gamla_kaniner as gamla_kaniner
from utils.genetics import extract_death_year

from tests.arsrapport_fixtures import ArsrapportTest
from tests.ht_helpers import ht_row

DAY = date(2026, 12, 15)  # before the 2026 round opens (31 December): the list keeps out of the 2026 report
LONG_AGO = datetime(2015, 5, 2, 12, tzinfo=timezone.utc)  # birth rows written then: no registration life sign


class GamlaKaninerTest(ArsrapportTest):
    def setUp(self):
        super().setUp()
        self.at(DAY)
        self.g1, self.g2, self.m3 = self.herds
        db.Herd.create(genebank=self.gotland, herd="GX1", is_active=True)
        self.mine = set()

    def old(self, herd=None, born=date(2015, 5, 1), seen=date(2019, 12, 31), n=1, **kwargs):
        """`n` rabbits in `herd` (G1) last attested `seen`, their birth rows written long ago."""
        rabbits = self.rabbits(herd or self.g1, n, born=born, registered=LONG_AGO, **kwargs)
        for rabbit in rabbits:
            if seen:
                ht_row("ATTESTATION", herd=herd or self.g1, individual=rabbit, herd_tracking_date=seen)
            self.mine.add(rabbit.number)
        return rabbits

    def listed(self, herd=None):
        return {r["number"] for r in gamla_kaniner.old_rabbits(herd or self.g1)[1]} & self.mine

    def get(self, herd="G1"):
        return self.client.get(f"/api/v2/besattning/{herd}/gamla-kaniner")

    def post(self, rabbits, val, herd="G1", **details):
        """`rabbits` as Individuals, or (id, number) pairs for a stale or made-up row."""
        pairs = [(r.id, r.number) if isinstance(r, db.Individual) else r for r in rabbits]
        body = {"individuals": [{"id": i, "number": n} for i, n in pairs], "val": val, **details}
        return self.client.post(f"/api/v2/besattning/{herd}/gamla-kaniner", json=body)

    def reload(self, rabbit):
        return db.Individual.get_by_id(rabbit.id)

    # The list

    def test_list_rule(self):
        [over_eight] = self.old()
        [no_cert] = self.old(born=date(2010, 5, 1))
        db.Individual.update(certificate="").where(db.Individual.id == no_cert.id).execute()
        [optional] = self.old(born=date(2021, 5, 1), seen=date(2022, 12, 31))  # #541's part of the 2026 report
        [seen] = self.old(seen=date(2025, 3, 1))
        [dead] = self.old()
        db.Individual.update(death_date=date(2020, 1, 1)).where(db.Individual.id == dead.id).execute()
        [noted] = self.old()
        db.Individual.update(death_note="slaktad").where(db.Individual.id == noted.id).execute()
        [sold] = self.old()
        ht_row("TRANSFER", from_herd=self.g1, herd=self.g2, individual=sold, herd_tracking_date=date(2020, 3, 1))
        [voided] = self.old()
        db.Individual.update(voided=True).where(db.Individual.id == voided.id).execute()
        [kit] = self.old(born=date(2026, 5, 1), seen=None)  # without a certificate, but registered now: seen
        db.Individual.update(certificate=None).where(db.Individual.id == kit.id).execute()
        db.HerdTracking.update(created_at=arsrapport.now()).where(db.HerdTracking.individual == kit.id).execute()
        [parent] = self.old(sexes=("female",))  # the mother of a litter this year is seen
        db.Breeding.create(breeding_herd_id=self.g1, birth_date=date(2026, 4, 1), mother=parent, litter_size=1)

        self.assertEqual(self.listed(), {over_eight.number, no_cert.number})
        self.assertEqual(self.listed(self.g2), {sold.number})  # an old rabbit of the herd it was sold to
        year, rows = gamla_kaniner.old_rabbits(self.g1)
        self.assertEqual(year, 2026)
        row = next(r for r in rows if r["number"] == over_eight.number)
        self.assertEqual(
            {k: row[k] for k in ("sex", "birth_date", "seen", "certificate")},
            {"sex": "female", "birth_date": "2015-05-01", "seen": "2019-12-31", "certificate": True},
        )

    def test_never_overlaps_the_report_also_reopened(self):
        """An open round's report is the year's: its list and a submitted report's own rabbits stay out."""
        self.at(date(2027, 1, 20))
        self.round(2026)
        rabbits = self.old(n=3)
        self.assertEqual(self.listed(), {r.number for r in rabbits})
        # the report's latest submission holds the first (Ändra, a report opened again): the list drops it
        report = self.reported(self.g1, year=2026)
        db.YearlyReportSubmission.create(
            report=report,
            submission_key="00000000-0000-0000-0000-000000000420",
            created_at=arsrapport.now(),
            source="login",
            user=self.admin,
            operation_ids=[],
            data={"rabbits": {str(rabbits[0].id): {"val": "ej_angiven"}}},
            request_hash="test",
        )
        self.assertEqual(self.listed(), {rabbits[1].number, rabbits[2].number})
        shown = {r["number"] for r in arsrapport.report_list(self.g1, 2026, report)}
        self.assertEqual(shown & self.listed(), set())

    def test_report_year(self):
        self.assertEqual(gamla_kaniner.report_year(self.g1, date(2027, 1, 20)), 2027)  # no round
        round_ = self.round(2026)
        self.assertEqual(gamla_kaniner.report_year(self.g1, date(2026, 12, 30)), 2026)
        self.assertEqual(gamla_kaniner.report_year(self.g1, round_.start_date), 2026)
        self.assertEqual(gamla_kaniner.report_year(self.g1, round_.end_date), 2026)  # the round's last day
        self.assertEqual(gamla_kaniner.report_year(self.g1, date(2027, 3, 31)), 2027)
        self.assertEqual(gamla_kaniner.report_year(self.m3, date(2027, 1, 20)), 2027)  # not activated for Mellerud

    def test_mellerud_waits(self):
        [rabbit] = self.old(herd=self.m3)
        self.assertEqual(self.listed(self.m3), set())
        self.user("m3owner", ("owner", self.m3.id))
        self.login("m3owner")
        self.assertEqual(self.get("M3").get_json(), {"year": 2026, "shown": False, "rabbits": []})
        result = self.post([rabbit], "lever", herd="M3").get_json()
        self.assertEqual(result["results"], [{"number": rabbit.number, "error": gamla_kaniner.NOT_LISTED}])

    def test_access(self):
        [rabbit] = self.old()
        self.assertEqual(self.get().status_code, 401)
        self.login("spec")  # a viewer of the genebank
        self.assertEqual(self.get().status_code, 404)
        self.assertEqual(self.post([rabbit], "lever").status_code, 404)
        self.assertEqual(self.get("G1X").status_code, 404)
        for user in ("owner", "man", "admin"):
            self.login(user)
            response = self.get()
            self.assertEqual(response.status_code, 200)
            self.assertIn(rabbit.number, {r["number"] for r in response.get_json()["rabbits"]})
        self.login("owner")
        self.assertEqual(self.get("G2").status_code, 404)

    # The choices

    def test_alive_puts_the_rabbit_on_the_report(self):
        """Acceptance: a rabbit last seen 2023 gets Lever, and the year's report lists it."""
        [rabbit] = self.old(seen=date(2023, 12, 31))
        self.login("owner")
        response = self.post([rabbit], "lever")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"results": [{"number": rabbit.number, "rapport": True}]})
        row = db.HerdTracking.get(individual=rabbit.id, kind="ATTESTATION", herd_tracking_date=DAY)
        self.assertEqual(row.herd_id, self.g1.id)
        self.assertIsNone(self.reload(rabbit).death_note)
        self.assertEqual(self.listed(), set())
        self.assertIn(rabbit.number, {r["number"] for r in arsrapport.report_list(self.g1, 2026)})

    def test_dead_without_a_date_and_undo(self):
        """Acceptance: Död, datum okänt is undone with Ångra död, and the rabbit is back on the list."""
        rabbits = self.old(n=2)
        self.login("owner")
        response = self.post(rabbits, "dod", dod={"ar": None, "slaktad": False})
        self.assertEqual(response.get_json()["results"], [{"number": r.number} for r in rabbits])
        stored = self.reload(rabbits[0])
        self.assertEqual((stored.death_date, stored.death_note, stored.butchered), (None, "Död, datum okänt", False))
        self.assertEqual(self.listed(), set())
        undo = {"death_date": None, "death_note": None, "butchered": False, "herd": "G1"}  # the rabbit page's
        self.assertEqual(self.client.patch(f"/api/individual/{rabbits[0].number}", json=undo).status_code, 200)
        self.assertEqual(self.listed(), {rabbits[0].number})

    def test_dead_with_year_and_butchered(self):
        [rabbit] = self.old()
        self.login("owner")
        self.post([rabbit], "dod", dod={"ar": 2020, "slaktad": True})
        stored = self.reload(rabbit)
        self.assertEqual((stored.death_note, stored.butchered), ("2020 Slaktad, datum okänt", True))
        self.assertEqual(extract_death_year(stored.death_note), 2020)

    def test_a_refused_rabbit_leaves_the_others_saved(self):
        [ok] = self.old(born=date(2014, 5, 1), seen=date(2015, 12, 31))
        [young] = self.old(born=date(2017, 5, 1), seen=date(2018, 12, 31))
        [late] = self.old(born=date(2014, 5, 1), seen=date(2021, 12, 31))
        self.login("owner")
        results = self.post(
            [ok, young, late, (999999, "G1-9999")], "dod", dod={"ar": 2016, "slaktad": False}
        ).get_json()["results"]
        self.assertEqual(
            results,
            [
                {"number": ok.number},
                {"number": young.number, "error": gamla_kaniner.BEFORE_BIRTH},
                {"number": late.number, "error": gamla_kaniner.BEFORE_SEEN.format("2021-12-31")},
                {"number": "G1-9999", "error": gamla_kaniner.NOT_LISTED},
            ],
        )
        self.assertEqual(self.reload(ok).death_note, "2016 Död, datum okänt")
        self.assertIsNone(self.reload(young).death_note)
        self.assertEqual(self.listed(), {young.number, late.number})

    def test_sold_outside_the_genebank_without_a_buyer(self):
        rabbits = self.old(n=2)
        contacts = db.BuyerContact.select().count()
        self.login("owner")
        response = self.post(rabbits, "sald", sald={"ar": 2020, "manad": 2, "dag": None})
        self.assertEqual(response.get_json()["results"], [{"number": r.number} for r in rabbits])
        row = db.HerdTracking.get(individual=rabbits[0].id, kind="TRANSFER")
        self.assertEqual((row.herd.herd, row.herd_tracking_date), ("GX1", date(2020, 2, 29)))  # the month's last day
        self.assertIsNone(row.holder_contact_id)
        self.assertEqual(db.BuyerContact.select().count(), contacts)  # nothing kept about the buyer
        command = db.IndividualCommand.get(operation_id=row.operation_id)
        self.assertTrue(command.after.get("month_only") if isinstance(command.after, dict) else False)
        self.assertEqual(self.listed(), set())

    def test_sale_with_a_day_and_its_limits(self):
        [rabbit] = self.old()
        [early] = self.old()
        self.login("owner")
        self.post([rabbit], "sald", sald={"ar": 2020, "manad": 2, "dag": 3})
        sale = db.HerdTracking.get(individual=rabbit.id, kind="TRANSFER")
        self.assertEqual(sale.herd_tracking_date, date(2020, 2, 3))
        # before the rabbit was last seen: the herd-tracking chain refuses it, the rabbit stays
        result = self.post([early], "sald", sald={"ar": 2019, "manad": 6}).get_json()["results"][0]
        self.assertIn("error", result)
        self.assertEqual(self.listed(), {early.number})
        for sald in ({"ar": 2027, "manad": 1}, {"ar": 2020, "manad": 13}, {"ar": "2020", "manad": 1}, {"ar": 2020}):
            self.assertEqual(self.post([early], "sald", sald=sald).status_code, 400, sald)

    def test_a_sale_from_2027_says_why_there_is_no_bevis(self):
        self.at(date(2027, 4, 10))
        rabbits = self.old(n=2)
        self.login("owner")
        result = self.post([rabbits[0]], "sald", sald={"ar": 2027, "manad": 2}).get_json()["results"][0]
        self.assertIn("error", result)
        self.assertEqual(self.listed(), {r.number for r in rabbits})
        sald = {"ar": 2027, "manad": 2, "orsak": "framgar_inte"}
        results = self.post([rabbits[1]], "sald", sald=sald).get_json()["results"]
        self.assertEqual(results, [{"number": rabbits[1].number}])
        self.assertEqual(db.HerdTracking.get(individual=rabbits[1].id, kind="TRANSFER").no_proof_reason, "framgar_inte")

    def test_a_rabbit_changed_meanwhile_is_refused(self):
        """Two actors: the list was read before another one marked the rabbit dead."""
        [rabbit] = self.old()
        stale = gamla_kaniner.old_rabbits(self.g1)
        db.Individual.update(death_date=date(2026, 12, 1)).where(db.Individual.id == rabbit.id).execute()
        owner = db.User.get_by_id(self.owner.id)
        with mock.patch.object(gamla_kaniner, "old_rabbits", return_value=stale):
            results = gamla_kaniner.settle(owner, self.g1, [(rabbit.id, rabbit.number)], "lever", {}, DAY)
        self.assertEqual(results, [{"number": rabbit.number, "error": gamla_kaniner.CHANGED}])
        written = db.HerdTracking.select().where(
            db.HerdTracking.individual == rabbit.id, db.HerdTracking.herd_tracking_date == DAY
        )
        self.assertFalse(written.exists())

    def test_bad_bodies(self):
        [rabbit] = self.old()
        pick = [{"id": rabbit.id, "number": rabbit.number}]
        self.login("owner")
        for body in (
            {"individuals": [], "val": "lever"},
            {"individuals": rabbit.number, "val": "lever"},
            {"individuals": [rabbit.number], "val": "lever"},  # a number alone: renumbering could move it
            {"individuals": [{"id": str(rabbit.id), "number": rabbit.number}], "val": "lever"},
            {"individuals": pick, "val": "flytt"},
            {"individuals": pick, "val": "dod", "dod": {"ar": 2027}},
            {"individuals": pick, "val": "dod", "dod": {"slaktad": "ja"}},
            {"individuals": pick, "val": "dod", "dod": False},
            {"individuals": pick, "val": "dod"},  # no dod at all is no death
            {"individuals": pick, "val": "dod", "dod": "x"},
            {"individuals": pick, "val": "sald", "sald": "x"},
            {"individuals": pick, "val": "sald", "sald": {"ar": 2020, "manad": 1, "dag": 0}},
        ):
            response = self.client.post("/api/v2/besattning/G1/gamla-kaniner", json=body)
            self.assertEqual(response.status_code, 400, body)
        self.assertEqual(self.listed(), {rabbit.number})

    # Codex round 1

    def test_a_renumbered_rabbit_is_not_mistaken_for_another(self):
        """The number the member chose went to another old rabbit meanwhile: the choice is refused, not moved."""
        chosen, other = self.old(n=2)
        db.Individual.update(number="G1-15998").where(db.Individual.id == chosen.id).execute()
        db.Individual.update(number=chosen.number).where(db.Individual.id == other.id).execute()
        self.login("owner")
        results = self.post([(chosen.id, chosen.number)], "dod", dod={"ar": None, "slaktad": False}).get_json()
        self.assertEqual(results["results"], [{"number": chosen.number, "error": gamla_kaniner.NOT_LISTED}])
        self.assertIsNone(self.reload(other).death_note)
        self.assertIsNone(self.reload(chosen).death_note)

    def test_a_rabbit_seen_meanwhile_is_refused(self):
        """Two actors: one says Lever after the other read the list; the other's Död is refused."""
        [rabbit] = self.old()
        stale = gamla_kaniner.old_rabbits(self.g1)
        ht_row("ATTESTATION", herd=self.g1, individual=rabbit, herd_tracking_date=DAY)
        owner = db.User.get_by_id(self.owner.id)
        with mock.patch.object(gamla_kaniner, "old_rabbits", return_value=stale):
            dead = {"ar": None, "slaktad": False}
            results = gamla_kaniner.settle(owner, self.g1, [(rabbit.id, rabbit.number)], "dod", dead, DAY)
        self.assertEqual(results, [{"number": rabbit.number, "error": gamla_kaniner.CHANGED}])
        self.assertIsNone(self.reload(rabbit).death_note)

    def test_the_death_year_after_the_rabbit_was_last_alive(self):
        [attested] = self.old(seen=date(2019, 12, 31))  # a report: alive on 31 December 2019
        [moved] = self.old(seen=None)
        ht_row("TRANSFER", from_herd=self.g2, herd=self.g1, individual=moved, herd_tracking_date=date(2019, 5, 1))
        [mother] = self.old(seen=date(2018, 12, 31), sexes=("female",))
        db.Breeding.create(breeding_herd_id=self.g1, birth_date=date(2021, 4, 1), mother=mother, litter_size=1)
        self.login("owner")
        results = self.post([attested, moved, mother], "dod", dod={"ar": 2019, "slaktad": False}).get_json()["results"]
        self.assertEqual(
            results,
            [
                {"number": attested.number, "error": gamla_kaniner.ALIVE_IN_REPORT.format("2019-12-31")},
                {"number": moved.number},  # bought in 2019, dead later that year
                {"number": mother.number, "error": gamla_kaniner.BEFORE_SEEN.format("2021-04-01")},
            ],
        )

    # Codex round 2

    def test_lever_says_which_rabbits_the_report_shows(self):
        [certified, without] = self.old(n=2)
        db.Individual.update(certificate=None).where(db.Individual.id == without.id).execute()
        self.login("owner")
        results = self.post([certified, without], "lever").get_json()["results"]
        self.assertEqual(
            results, [{"number": certified.number, "rapport": True}, {"number": without.number, "rapport": False}]
        )

    def test_a_father_was_alive_at_his_litters_mating(self):
        [june, january] = self.old(n=2, sexes=("male",), seen=date(2018, 12, 31))
        db.Breeding.create(breeding_herd_id=self.g2, birth_date=date(2021, 6, 1), father=june, litter_size=1)
        db.Breeding.create(breeding_herd_id=self.g2, birth_date=date(2021, 1, 10), father=january, litter_size=1)
        self.login("owner")
        results = self.post([june, january], "dod", dod={"ar": 2020, "slaktad": False}).get_json()["results"]
        self.assertEqual(
            results,
            [
                {"number": june.number, "error": gamla_kaniner.FATHER_LATER.format("2021-06-01")},
                {"number": january.number},
            ],
        )

    def test_a_litter_registered_meanwhile_is_refused(self):
        """Another herd names the rabbit as a litter's father after the list was read: it is seen, not old."""
        [rabbit] = self.old(sexes=("male",))
        stale = gamla_kaniner.old_rabbits(self.g1)
        db.Breeding.create(breeding_herd_id=self.g2, birth_date=date(2026, 4, 1), father=rabbit, litter_size=1)
        owner = db.User.get_by_id(self.owner.id)
        with mock.patch.object(gamla_kaniner, "old_rabbits", return_value=stale):
            dead = {"ar": None, "slaktad": False}
            results = gamla_kaniner.settle(owner, self.g1, [(rabbit.id, rabbit.number)], "dod", dead, DAY)
        self.assertEqual(results, [{"number": rabbit.number, "error": gamla_kaniner.CHANGED}])
