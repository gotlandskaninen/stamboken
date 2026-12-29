"""Which litter a certificate means (#808): the evidence rule, the same in the proposal and the table, and that
only what the handler may read is shown. The synthetic registry of test_inbox_proposal."""

import json
from datetime import date

import utils.database as db
import utils.inbox_proposal as inbox_proposal

from tests.ht_helpers import ht_row
from tests.test_inbox_proposal import ancestor, reading
from tests.test_inbox_reconcile import ReconcileTest


class LitterTest(ReconcileTest):
    def born(self, when=date(2025, 5, 10), mother="G9001-2211", herd="G9001", number=1, kits=(), size=9):
        rabbits = [(n, "female", f"Unge {n}") for n in kits]
        self.litter(herd, mother, "G9003-2311", when, rabbits, size=size if kits else 5, number=number)
        return db.Breeding.get((db.Breeding.birth_date == when) & (db.Breeding.mother == self.r[mother]))

    def proposed(self, typed=False, **changes):
        raw = reading(**{"levande_efter_6_veckor": "5", **changes})
        return inbox_proposal.build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, typed=typed)

    def said(self, proposal):
        return " ".join(c["text"] for c in proposal["checks"])

    def move(self, number):
        rabbit = db.Individual.get(db.Individual.number == number)
        ht_row(
            "TRANSFER",
            from_herd=rabbit.origin_herd,
            herd=self.h["M9005"],
            individual=rabbit,
            herd_tracking_date=date(2025, 8, 1),
        )


class TestOnlyWhatTheHandlerMayRead(LitterTest):
    def test_an_item_without_a_genebank(self):
        self.born(kits=("G9001-2512",))
        raw = reading(ar_kull_individ="2524")
        proposal = inbox_proposal.build_proposal(raw, None, None)
        self.assertIn("G9001-2512", json.dumps(proposal))
        db.InboxItem.update(genebank=None, herd=None).where(db.InboxItem.id == self.queue_item.id).execute()
        db.InboxDocument.update(interpretation=raw, interpretation_status="klar", proposal=proposal).where(
            db.InboxDocument.id == self.document.id
        ).execute()
        for user, sees in (("mhjalp", False), ("hjalp", True)):
            with self.subTest(user):
                self.login(user)
                response = self.client.get(f"/api/v2/inkorg/{self.queue_item.id}")
                self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
                self.assertEqual("G9001-2512" in response.get_data(as_text=True), sees)

    def test_a_grandparent_of_another_genebank(self):
        self.move("G9003-2011")
        proposal = self.proposed(farfar=ancestor("G9002", "2112"))
        self.assertNotIn("G9003-2011", json.dumps(proposal))

    def test_a_parent_of_another_genebank(self):
        self.born()
        self.move("G9001-2211")
        proposal = self.proposed(mor=ancestor("G9001", "2113"))
        self.assertNotIn("G9001-2211", json.dumps(proposal))


class TestEvidence(LitterTest):
    def test_two_litters_born_the_same_day(self):
        self.born()
        self.born(mother="G9001-2212", number=2)
        texts = self.said(self.proposed(ar_kull_individ="2521"))
        self.assertIn("kull 2 år 2025", texts)
        self.assertNotIn("förmodligen", texts)

    def test_a_padded_number_of_a_rabbit_in_another_litter(self):
        self.born()
        kit = self.born(date(2025, 6, 20), mother="G9001-2212", herd="G9002", kits=("G9002-2519",))
        db.Individual.update(number="G9001-2511").where(db.Individual.breeding == kit).execute()
        texts = " ".join(self.texts(self.answer(paper_number="G9001-25011", birth_date="2025-05-20")))
        self.assertNotIn("förmodligen", texts)
        self.assertNotIn("numret på intyget hör dit", texts)

    def test_no_new_number_while_the_date_is_disputed(self):
        self.born()
        answer = self.answer(paper_number="G9001-2511", birth_date="2025-05-20")
        self.assertIsNone(answer["rows"]["paper_number"]["registry"])

    def test_a_number_of_the_other_genebank_is_written(self):
        self.born()
        texts = self.said(self.proposed(typed=True, genbanksnr="M9001", ar_kull_individ="2521", fodelsedatum="250520"))
        self.assertNotIn("förmodligen", texts)

    def test_a_full_litter(self):
        self.born(kits=("G9001-2511",), size=1)
        proposal = self.proposed(ar_kull_individ="2524", fodda_i_kullen="1", levande_efter_6_veckor="1")
        texts = self.said(proposal)
        self.assertIn("har kull 1 år 2025 i G9001, född 2025-05-10. Kullen är full", texts)
        self.assertNotIn("Stamboken ger", texts)

    def test_the_wrong_box_needs_the_other_grandparent(self):
        texts = " ".join(self.texts(self.answer(farfar="G9004-2011", farmor="")))
        self.assertNotIn("fel ruta", texts)

    def test_year_digits_that_may_not_be_this_century(self):
        self.born()
        texts = " ".join(self.texts(self.answer(paper_number="G9001-9911")))
        self.assertNotIn("2099", texts)
