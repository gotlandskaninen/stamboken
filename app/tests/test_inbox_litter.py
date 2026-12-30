"""What Stamboken has of the parents' litter beside what the certificate says, when they do not fit (#808)."""

import json
from datetime import date

import utils.database as db
import utils.inbox_proposal as inbox_proposal
from utils.inbox_reconcile import TAKEN

from tests.ht_helpers import count_queries, ht_row
from tests.test_inbox_proposal import ancestor, reading
from tests.test_inbox_reconcile import ReconcileTest

LITTER = "Mor Mira (G9001-2211) och far Max (G9003-2311) har kull 1 år 2025 i G9001, född 2025-05-10."


class LitterTest(ReconcileTest):
    def born(self, when=date(2025, 5, 10), number=1, kits=("G9001-2512", "G9001-2513")):
        rabbits = [(n, "female", f"Unge {n}") for n in kits]
        self.litter("G9001", "G9001-2211", "G9003-2311", when, rabbits, size=5, number=number)

    def proposed(self, typed=False, **changes):
        raw = reading(**{"levande_efter_6_veckor": "5", **changes})
        return inbox_proposal.build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, typed=typed)

    def facts(self, proposal):
        return [c["text"] for c in proposal["checks"] if c.get("explains")]

    def said(self, proposal):
        return " ".join(c["text"] for c in proposal["checks"])


class TestTheLitter(LitterTest):
    def test_the_number_does_not_fit(self):
        self.born()
        proposal = self.proposed(ar_kull_individ="2524")
        self.assertEqual(
            self.facts(proposal),
            [f"{LITTER} Där finns G9001-2512 och G9001-2513. Intyget säger G9001-2524, född 2025-05-10."],
        )
        texts = self.texts(self.answer(paper_number="G9001-2524"))
        self.assertIn(self.facts(proposal)[0], texts)

    def test_no_litter_born_that_day_and_no_conclusion(self):
        self.born()
        proposal = self.proposed(typed=True, fodelsedatum="250520")
        self.assertEqual(
            self.facts(proposal),
            [f"{LITTER} Där finns G9001-2512 och G9001-2513. Insändaren skrev G9001-2511, född 2025-05-20."],
        )
        self.assertNotIn("förmodligen", self.said(proposal))
        self.assertNotIn("Kullen med samma mor och far", self.said(proposal))  # said once

    def test_two_litters_near_the_date_are_told_alike(self):
        self.born()
        self.born(date(2025, 6, 1), number=2, kits=())
        (text,) = self.facts(self.proposed(fodelsedatum="250515"))
        self.assertIn("född 2025-05-10. Där finns G9001-2512 och G9001-2513. De har också kull 2", text)
        self.assertIn("född 2025-06-01.", text)

    def test_the_litter_the_number_points_out_outside_the_window(self):
        self.born()
        self.born(date(2025, 8, 1), number=2, kits=())
        (text,) = self.facts(self.proposed(ar_kull_individ="2521", fodelsedatum="250401"))
        self.assertIn("född 2025-08-01.", text)

    def test_a_full_litter_the_number_does_not_fit(self):
        self.born(kits=("G9001-2511", "G9001-2512", "G9001-2513", "G9001-2514", "G9001-2515"))
        quota, text = self.facts(self.proposed(ar_kull_individ="2524", levande_efter_6_veckor="5"))
        self.assertIn("intygskvot är fylld", quota)
        self.assertIn("Intyget säger G9001-2524, född 2025-05-10.", text)
        self.assertIn(text, self.texts(self.answer(paper_number="G9001-2524")))

    def test_without_a_number_the_date_is_still_called_born(self):
        self.born()
        (text,) = self.facts(self.proposed(fodelsedatum="250520", genbanksnr="", ar_kull_individ=""))
        self.assertIn("Intyget säger född 2025-05-20.", text)

    def test_another_father_s_litter_the_same_day_is_still_listed(self):
        self.born()
        self.litter("G9001", "G9001-2211", "G9002-2311", date(2025, 5, 10), [], size=3, number=2)
        said = " ".join(self.texts(self.answer(birth_date="2025-05-12")))
        self.assertIn("far G9002-2311, mor G9001-2211", said)
        self.assertNotIn("far G9003-2311, mor G9001-2211", said)

    def test_a_parent_not_confirmed_leaves_it_as_it_was(self):
        self.born()
        self.assertEqual(self.facts(self.proposed(ar_kull_individ="2524", mor=ancestor("G9001", "2999"))), [])

    def test_no_litter_near_and_a_number_that_fits_say_nothing(self):
        self.assertEqual(self.facts(self.proposed(fodelsedatum="250520")), [])
        self.born(kits=())
        self.assertEqual(self.facts(self.proposed()), [])

    def test_only_rabbits_the_reader_may_read(self):
        self.born()
        rabbit = db.Individual.get(db.Individual.number == "G9001-2513")
        ht_row(
            "TRANSFER",
            from_herd=rabbit.origin_herd,
            herd=self.h["M9005"],
            individual=rabbit,
            herd_tracking_date=date(2025, 8, 1),
        )
        gotland = self.genebanks[0].id
        reader = inbox_proposal.SimpleNamespace(accessible_genebanks={gotland}, is_admin=False, is_manager=[])
        proposal = inbox_proposal.build_proposal(reading(ar_kull_individ="2524"), gotland, None, viewer=reader)
        self.assertNotIn("G9001-2513", json.dumps(proposal))
        self.assertIn("G9001-2512", self.said(proposal))


class TestAGrandparent(LitterTest):
    def test_both_are_named_without_a_conclusion(self):
        proposal = self.proposed(farfar=ancestor("G9004", "2011"))
        (text,) = self.facts(proposal)
        self.assertEqual(
            text,
            "Farfar skiljer sig. På intyget står G9004-2011. I Stamboken har far G9003-2311 Max fadern G9003-2011."
            " G9004-2011 står också som morfar på intyget.",
        )
        self.assertNotIn("går inte att pröva", self.said(proposal))

    def test_the_sender_s_other_box_is_hers(self):
        (text,) = self.facts(self.proposed(typed=True, farfar=ancestor("G9004", "2011")))
        self.assertIn("Insändaren skrev G9004-2011 också som morfar.", text)


class TestSecondRound(LitterTest):
    def test_two_possible_litters_name_no_date_for_the_field(self):
        self.born()
        self.born(date(2025, 6, 1), number=2, kits=())
        field = self.proposed(typed=True, fodelsedatum="250515")["fields"]["birth_date"]
        self.assertEqual(field["source"], "avviker")
        self.assertNotIn("registry", field)

    def test_a_voided_grandparent_is_said_to_be_voided(self):
        # a number no other rabbit is close to, so that the identical one written is not found either
        gp = db.Individual.number == "G9003-2011"
        db.Individual.update(voided=True, number="G9003-2088").where(gp).execute()
        for number in ("2088", "2015"):
            said = self.said(self.proposed(farfar=ancestor("G9003", number)))
            self.assertIn("Farfar: Stamboken har G9003-2088, men det numret är makulerat.", said)
            self.assertNotIn("Farfar skiljer sig", said)

    def test_another_letter_is_not_the_same_number(self):
        said = self.said(self.proposed(farfar=ancestor("G9004", "2011"), morfar=ancestor("M9004", "2011")))
        self.assertIn("Farfar skiljer sig", said)
        self.assertNotIn("står också som", said)

    def test_a_number_that_cannot_be_read_still_tells_of_the_litter(self):
        self.born()
        said = self.texts(self.answer(paper_number="G9001-25?"))
        self.assertTrue(any("har kull 1 år 2025" in t for t in said), said)

    def test_the_litters_cost_the_same_however_many_the_pair_has_had(self):
        self.born(kits=("G9001-2511", "G9001-2512"))
        mother, father = self.r["G9001-2211"], self.r["G9003-2311"]

        def told():
            return inbox_proposal.litter_facts(
                "Intyget säger", mother, father, date(2025, 5, 10), "G9001-2524", {self.genebanks[0].id}
            )

        with count_queries() as few:
            told()
        for year in range(2012, 2019):
            self.born(date(year, 5, 10), kits=())
        self.born(date(2025, 6, 1), number=2, kits=[f"G9001-253{i}" for i in range(1, 8)])
        with count_queries() as many:
            found = told()
        self.assertIn("och 2 till", found["text"])
        self.assertEqual(few["n"], many["n"])


FULL = "Kullens intygskvot är fylld: lika många har intyg som levde efter 6 veckor (1)."


class TestAFullQuota(LitterTest):
    """#825: a litter whose certificate quota is full gives no number."""

    def setUp(self):
        super().setUp()
        self.born(kits=("G9001-2511",))  # one certificate, and one alive at six weeks
        db.Breeding.update(litter_size=2, litter_size6w=1).where(db.Breeding.birth_date == date(2025, 5, 10)).execute()

    def test_neither_the_proposal_nor_the_table_suggests_a_number(self):
        proposal = self.proposed(ar_kull_individ="2512", levande_efter_6_veckor="1", fodda_i_kullen="2")
        self.assertIsNone(proposal["fields"]["paper_number"]["value"])
        self.assertNotIn("registry", proposal["fields"]["paper_number"])
        self.assertIn(FULL, self.said(proposal))
        answer = self.answer(paper_number="G9001-2512", litter_size=2, litter_size6w="1")
        self.assertEqual(self.row(answer, "paper_number"), ("skiljer", None))
        self.assertEqual(self.note(answer, "paper_number"), "kvoten är fylld")
        self.assertIn(FULL, self.texts(answer))

    def test_a_number_that_does_not_fit_is_given_no_other(self):
        answer = self.answer(paper_number="G9001-2524")
        self.assertIsNone(answer["rows"]["paper_number"]["registry"])
        self.assertNotIn("Stamboken ger", " ".join(self.texts(answer)))
        self.assertNotIn("Stamboken ger", self.said(self.proposed(ar_kull_individ="2524")))

    def test_a_litter_the_first_certificate_will_number_is_as_full(self):
        db.Breeding.update(litter_number=None).where(db.Breeding.birth_date == date(2025, 5, 10)).execute()
        answer = self.answer(paper_number="G9001-2512")
        self.assertIsNone(answer["rows"]["paper_number"]["registry"])
        self.assertIn(FULL, self.texts(answer))


class TestASpellingOfARabbitThatExists(LitterTest):
    """#826: G9001-25011 is G9001-2511 written with a nought more, in the proposal as in the table."""

    def setUp(self):
        super().setUp()
        self.born(kits=("G9001-2511",))

    def test_no_other_number_is_suggested(self):
        for typed in (False, True):
            proposal = self.proposed(typed=typed, ar_kull_individ="25011")
            self.assertIsNone(proposal["fields"]["paper_number"]["value"], typed)
            self.assertNotIn("Stamboken ger", self.said(proposal))
            self.assertIn("G9001-2511 finns redan i Stamboken", self.said(proposal))
        answer = self.answer(paper_number="G9001-25011")
        self.assertEqual(self.note(answer, "paper_number"), "finns redan i registret")

    def test_with_the_herd_one_character_off(self):
        proposal = self.proposed(genbanksnr="G901", ar_kull_individ="25011")
        self.assertNotIn("Stamboken ger", self.said(proposal))
        text = "G9001-2511 finns redan i Stamboken, men pappret skriver G901-25011. Jämför med fotot."
        self.assertIn(text, self.texts(proposal))

    def test_one_the_viewer_may_not_read_is_not_named(self):
        ht_row(
            "TRANSFER",
            from_herd=self.h["G9001"],
            herd=self.h["M9005"],
            individual=self.r["G9001-2511"],
            herd_tracking_date=date(2025, 8, 1),
        )
        raw = reading(ar_kull_individ="25011")
        viewer = inbox_proposal._viewer(self.genebanks[0].id)
        proposal = inbox_proposal.build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, viewer=viewer)
        self.assertIn("G9001-2511 finns redan i Stamboken, men går inte att visa här.", self.said(proposal))
        self.assertNotIn("Stamboken ger", self.said(proposal))

    def test_the_proposal_marks_what_the_form_shows_without_a_transcription(self):
        (check,) = [c for c in self.proposed(ar_kull_individ="25011")["checks"] if "finns redan" in c["text"]]
        self.assertTrue(check["explains"])

    def test_the_year_is_still_checked(self):
        proposal = self.proposed(ar_kull_individ="25011", fodelsedatum="240510")
        self.assertEqual(proposal["fields"]["birth_date"]["source"], "osäker")
        self.assertIn("Årssiffrorna i individnumret stämmer inte med födelsedatumet.", self.said(proposal))


class TestAPaddedNumberInStamboken(LitterTest):
    def setUp(self):
        super().setUp()
        self.born(kits=("G9001-25011",))

    def test_no_other_number_is_suggested(self):
        proposal = self.proposed(ar_kull_individ="2511")
        self.assertIn("G9001-25011 finns redan", self.said(proposal))
        self.assertNotIn("Stamboken ger", self.said(proposal))
        row = self.answer(paper_number="G9001-2511")
        self.assertEqual(self.note(row, "paper_number"), TAKEN)


class TestTheQuotaOfTheCountSaved(LitterTest):
    def setUp(self):
        super().setUp()
        self.born(kits=("G9001-2511",))

    def stored(self, size6w, preliminary=False):
        db.Breeding.update(litter_size=5, litter_size6w=size6w, litter_size6w_preliminary=preliminary).where(
            db.Breeding.birth_date == date(2025, 5, 10)
        ).execute()

    def test_without_a_confirmed_count_the_papers_is_counted(self):
        for size6w, preliminary in ((None, False), (1, True)):
            self.stored(size6w, preliminary)
            full = self.answer(paper_number="G9001-2512", litter_size6w="1")
            self.assertEqual(self.note(full, "paper_number"), "kvoten är fylld", size6w)
            room = self.answer(paper_number="G9001-2512", litter_size6w="2")
            self.assertEqual(self.note(room, "paper_number"), "passar kullen", size6w)
            proposal = self.proposed(ar_kull_individ="2512", levande_efter_6_veckor="1")
            self.assertIn(FULL, self.said(proposal))
            self.assertTrue(next(c for c in proposal["checks"] if c["text"] == FULL)["explains"])
