"""The reconciliation table (POST …/avstamning, utils/inbox_reconcile.py): what the handler typed off the paper,
beside the registry row by row, and the checks in words.

The synthetic registry of test_inbox_proposal: made-up herds G9001–G9004 in Gotland and M9005 in Mellerud. No real
certificate or number.
"""

from datetime import date, datetime
from unittest import mock
from uuid import uuid4
from zoneinfo import ZoneInfo

import utils.database as db
import utils.inbox as inbox
import utils.inbox_proposal as inbox_proposal
from utils.inbox_reconcile import DIGITAL_PHOTO, HIDDEN, NOT_SEARCHED

from tests.ht_helpers import ht_row, make_individual
from tests.inbox_fixtures import InboxTest
from tests.test_inbox_proposal import ProposalTest, ancestor

# The new rabbit G9001-2511, typed right: mother G9001-2211 (Mira), father G9003-2311 (Max).
TYPED = {
    "mode": "ny_kanin",
    "paper_number": "G9001-2511",
    "paper_certificate": "50501",
    "name": "Testa",
    "sex": "female",
    "birth_date": "2025-05-10",
    "color": "bleighe",
    "litter_size": 5,
    "litter_size6w": "4",
    "mother": "G9001-2211",
    "father": "G9003-2311",
    "morfar": "G9004-2011",
    "mormor": "G9004-2112",
    "farfar": "G9003-2011",
    "farmor": "G9003-2112",
}


class ReconcileTest(InboxTest, ProposalTest):
    def setUp(self):
        super().setUp()
        self.queue_item = self.item()  # sent in for G1: Gotland's
        self.document = self.queue_item.documents.get()
        self.login("man")

    def reconcile(self, item=None, document=None, body=None, **typed):
        item, document = item or self.queue_item, document or self.document
        path = f"/api/v2/inkorg/{item.id}/dokument/{document.id}/avstamning"
        return self.client.post(path, json=typed if body is None else body)

    def answer(self, item=None, **changes):
        resp = self.reconcile(item, item and item.documents.get(), **{**TYPED, **changes})
        self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))
        return resp.get_json()

    def row(self, answer, key):
        found = answer["rows"][key]
        return found["status"], found["registry"]

    def note(self, answer, key):
        return answer["rows"][key].get("note")

    def near(self, answer, key):
        return [rabbit["number"] for rabbit in answer["rows"][key].get("near", [])]

    def read(self, **fields):
        """The stored proposal: what the model read, field by field."""
        proposal = {"fields": {k: {"value": None, "source": "osäker", "read": v} for k, v in fields.items()}}
        db.InboxDocument.update(interpretation_status="klar", proposal={**proposal, "checks": []}).where(
            db.InboxDocument.id == self.document.id
        ).execute()


class TestNewRabbit(ReconcileTest):
    def test_the_rabbits_named_are_links_only_for_who_may_read_them(self):
        answer = self.answer()
        links = {key: row.get("link") for key, row in answer["rows"].items()}
        for key in ("mother", "father", "morfar", "mormor", "farfar", "farmor"):
            self.assertEqual(links[key], TYPED[key], key)
        self.assertIsNone(links["paper_number"])
        make_individual(self.h["M9005"], "M9005-2511", date(2025, 5, 10))
        self.assertNotIn("link", self.answer(mother="M9005-2511")["rows"]["mother"])  # no right to Mellerud
        self.assertNotIn("link", self.answer(mother="G9001-9999")["rows"]["mother"])

    def test_a_voided_grandparent_is_no_link(self):
        db.Individual.update(voided=True).where(db.Individual.number == "G9004-2011").execute()
        self.assertNotIn("link", self.answer()["rows"]["morfar"])
        self.assertNotIn("link", self.answer(morfar="")["rows"]["morfar"])

    def test_a_certificate_holder_moved_to_the_other_genebank_is_not_named_by_the_reading(self):
        db.Individual.update(certificate="50501").where(db.Individual.number == "G9001-2211").execute()
        holder = db.Individual.get(db.Individual.number == "G9001-2211")
        ht_row(
            "TRANSFER",
            from_herd=self.h["G9001"],
            herd=self.h["M9005"],
            individual=holder,
            herd_tracking_date=date(2025, 1, 10),
        )
        proposal = inbox_proposal.build_proposal({"intygsnummer": "50501"}, self.genebanks[0].id, self.h["G9001"].id)
        self.assertNotIn("G9001-2211", str(proposal["checks"]))

    def test_a_holder_without_a_current_herd_is_not_named(self):
        db.Individual.update(certificate="50501").where(db.Individual.number == "G9001-2211").execute()
        holder = db.Individual.get(db.Individual.number == "G9001-2211")
        moved = date(2025, 1, 10)
        ht_row("TRANSFER", from_herd=self.h["G9001"], herd=None, individual=holder, herd_tracking_date=moved)
        genebank = self.genebanks[0].id
        proposal = inbox_proposal.build_proposal({"intygsnummer": "50501"}, genebank, self.h["G9001"].id)
        self.assertIn("Intygsnumret 50501 används redan.", [c["text"] for c in proposal["checks"]])

    def test_the_certificate_holder_is_a_link(self):
        db.Individual.update(certificate="50501").where(db.Individual.number == "G9001-2211").execute()
        checks = self.answer()["checks"]
        self.assertIn("G9001-2211", [check.get("rabbit") for check in checks])
        self.assertEqual(self.answer()["rows"]["paper_certificate"]["link"], "G9001-2211")

    def test_typed_right_agrees_with_the_registry(self):
        answer = self.answer()
        self.assertNotIn("individual", answer["rows"])
        self.assertEqual(self.row(answer, "mother"), ("stammer", "G9001-2211 Mira"))
        self.assertEqual(self.row(answer, "father"), ("stammer", "G9003-2311 Max"))
        for key, number in (("morfar", "G9004-2011"), ("mormor", "G9004-2112"), ("farfar", "G9003-2011")):
            self.assertEqual(self.row(answer, key), ("stammer", number), key)
        self.assertEqual(self.row(answer, "paper_number"), ("stammer", "Stamboken ger G9001-2511"))  # its new litter
        self.assertEqual(self.note(answer, "paper_number"), "passar en ny kull")
        self.assertEqual(self.row(answer, "paper_certificate"), ("stammer", "ledigt"))
        self.assertEqual(self.row(answer, "color"), ("stammer", "bleighe"))
        for key in ("name", "sex", "birth_date", "litter_size", "litter_size6w"):  # no litter in Stamboken yet
            self.assertEqual(self.row(answer, key), ("ingen", None), key)
        for text in ("Mor och far finns i Stamboken.", "Numret stämmer med kullen.", "Intygsnumret är ledigt."):
            self.assertIn(text, self.texts(answer, True))
        self.assertEqual(self.texts(answer, False), [])

    def test_numbers_are_normalised_as_the_registry_writes_them(self):
        answer = self.answer(mother="g9001 2211", father=" G9003 - 2311", paper_number="g9001 2511")
        self.assertEqual(self.row(answer, "mother"), ("stammer", "G9001-2211 Mira"))
        self.assertEqual(self.row(answer, "father"), ("stammer", "G9003-2311 Max"))
        self.assertEqual(self.row(answer, "paper_number"), ("stammer", "Stamboken ger G9001-2511"))

    def test_the_litter_in_stamboken_gives_the_date_and_counts(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=3)
        answer = self.answer(litter_size="3")
        self.assertEqual(self.row(answer, "birth_date"), ("stammer", "2025-05-10"))
        self.assertEqual(self.row(answer, "litter_size"), ("stammer", 3))
        self.assertEqual(self.row(answer, "litter_size6w"), ("skiljer", 3))  # 4 typed

    def test_a_number_its_litter_does_not_give_differs(self):
        self.litter("G9001", "G9004-2112", "G9004-2011", date(2025, 3, 1), [])  # kull 1, born before (#490)
        answer = self.answer()  # the paper says kull 1
        self.assertEqual(self.row(answer, "paper_number"), ("skiljer", "Stamboken ger G9001-2521"))
        self.assertEqual(self.note(answer, "paper_number"), "passar inte kullen")
        self.assertIn("Individnumret stämmer inte med kullen. Stamboken ger G9001-2521.", self.texts(answer, False))

    def test_a_number_already_in_stamboken_differs(self):
        answer = self.answer(paper_number="G9003-2312")
        self.assertEqual(self.row(answer, "paper_number"), ("skiljer", "finns redan: G9003-2312 Mats"))
        self.assertEqual(self.note(answer, "paper_number"), "finns redan i registret")
        self.assertEqual(answer["rows"]["paper_number"]["existing"], "G9003-2312")  # to switch to
        # The litter number written with a zero finds him, but offers no switch: saving takes the number as written.
        answer = self.answer(paper_number="G9003-23012")
        self.assertEqual(self.row(answer, "paper_number"), ("skiljer", "finns redan: G9003-2312 Mats"))
        self.assertNotIn("existing", answer["rows"]["paper_number"])
        self.assertIn(
            "G9003-2312 finns redan i Stamboken, men pappret skriver G9003-23012. Jämför med fotot.",
            self.texts(answer, False),
        )
        self.assertNotIn("Välj Pappersintyg", " ".join(self.texts(answer)))

    def test_a_number_of_another_genebank_is_answered_alike_taken_or_free(self):
        make_individual(self.h["M9005"], "M9005-2511", date(2025, 5, 10))
        make_individual(self.h["M9005"], "M9005-2512", date(2025, 5, 10))
        db.Individual.update(voided=True).where(db.Individual.number == "M9005-2512").execute()
        # Each beside a free number of the same place in its litter, in a herd that has no rabbits.
        for taken, free in (("M9005-2511", "M9006-2511"), ("M9005-2512", "M9006-2512")):
            with self.subTest(taken):
                answer, other = self.answer(paper_number=taken), self.answer(paper_number=free)
                self.assertEqual(answer["rows"], other["rows"])
                self.assertEqual(
                    [c["text"].replace(taken, "N") for c in answer["checks"]],
                    [c["text"].replace(free, "N") for c in other["checks"]],
                )

    def test_a_number_a_voided_rabbit_had_is_used_not_misfitting(self):
        other = self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 6, 1), [], size=1)[0]
        db.Individual.create(origin_herd=self.h["G9001"], breeding=other, number="G9001-2511", voided=True)
        answer = self.answer()  # the new litter gives kull 1, and the first place no rabbit holds (#490)
        self.assertEqual(self.row(answer, "paper_number"), ("skiljer", "Stamboken ger G9001-2512"))
        self.assertEqual(self.note(answer, "paper_number"), "numret är redan använt")
        self.assertNotIn("existing", answer["rows"]["paper_number"])
        # As it usually is, in the very litter: Stamboken gives the next free place.
        litter = self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)[0]
        db.Individual.update(breeding=litter).where(db.Individual.number == "G9001-2511").execute()
        answer = self.answer()
        self.assertEqual(self.row(answer, "paper_number"), ("skiljer", "Stamboken ger G9001-2512"))
        self.assertEqual(self.note(answer, "paper_number"), "numret är redan använt")

    def test_an_unconfirmed_count_at_six_weeks_is_not_compared(self):
        litter = self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)[0]
        db.Breeding.update(litter_size6w_preliminary=True).where(db.Breeding.id == litter.id).execute()
        for typed in ("4", "5"):
            self.assertEqual(self.row(self.answer(litter_size6w=typed), "litter_size6w"), ("ingen", None), typed)

    def test_a_rabbit_without_a_current_herd_is_no_ones(self):
        # A transfer to no herd: the rabbit is not named, and the table is still answered.
        rabbit = self.r["G9003-2312"]
        ht_row(
            "TRANSFER", from_herd=self.h["G9003"], herd=None, individual=rabbit, herd_tracking_date=date(2025, 1, 10)
        )
        answer = self.answer(paper_number="G9003-2312")
        self.assertEqual(self.row(answer, "paper_number"), ("skiljer", f"finns redan: {HIDDEN}"))
        self.assertNotIn("existing", answer["rows"]["paper_number"])

    def test_each_green_row_says_what_it_was_checked_against(self):
        # Jonas 2026-11-30: a new rabbit's number "stämmer" read as a rabbit already in the registry.
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)
        answer = self.answer()
        notes = {
            "paper_number": "passar kullen",  # the litter born that day is in Stamboken
            "paper_certificate": "ledigt",
            "birth_date": "kullen finns i registret",
            "color": "finns i färglistan",
            "litter_size": "stämmer med registret",
            "mother": "finns i registret",
            "father": "finns i registret",
            "morfar": "stämmer med registret",
            "farmor": "stämmer med registret",
        }
        for key, note in notes.items():
            self.assertEqual((self.row(answer, key)[0], self.note(answer, key)), ("stammer", note), key)
        self.assertNotIn("existing", answer["rows"]["paper_number"])
        answer = self.answer(farfar="G9002-2011", color="Bleighe", mother="G9001-2219", morfar="", mormor="")
        self.assertEqual(self.note(answer, "farfar"), "skiljer sig från registret")
        self.assertEqual(self.note(answer, "color"), "stavas annorlunda i färglistan")
        self.assertEqual(self.note(answer, "mother"), "finns inte i registret")
        self.assertEqual(self.note(self.answer(color="lila"), "color"), "finns inte i färglistan")
        self.assertEqual(self.note(self.answer(mother="G9003-2311"), "mother"), "är en hane i registret")

    def test_the_number_waits_for_mother_father_and_a_whole_date(self):
        for changes in ({"father": ""}, {"birth_date": "2025-05"}):
            with self.subTest(changes):
                answer = self.answer(**changes)
                self.assertEqual(self.row(answer, "paper_number"), ("ingen", None))
                self.assertIn(
                    "Individnumret går inte att pröva mot kullen utan mor, far och födelsedatum.", self.texts(answer)
                )

    def test_a_grandparent_that_is_not_the_parents_parent_differs(self):
        answer = self.answer(farfar="G9002-2011")
        self.assertEqual(self.row(answer, "farfar"), ("skiljer", "G9003-2011"))

    def test_a_grandparent_typed_as_its_own_parent(self):
        answer = self.answer(mormor="G9001-2211")
        self.assertIn("Mormor har samma nummer som mor.", self.texts(answer, False))

    def test_a_parent_of_the_wrong_sex_differs(self):
        answer = self.answer(mother="G9003-2311", morfar="", mormor="")
        self.assertEqual(self.row(answer, "mother"), ("skiljer", "G9003-2311 Max (hane)"))
        self.assertIn("Mor G9003-2311 är en hane i Stamboken.", self.texts(answer, False))

    def test_a_zero_padded_litter_number_is_shown_as_registration_writes_it(self):
        # G9001-25011 is the year's first litter, written with a zero: registration gives it as G9001-2511.
        answer = self.answer(paper_number="G9001-25011")
        self.assertEqual(self.row(answer, "paper_number"), ("stammer", "Stamboken ger G9001-2511"))

    def test_a_certificate_number_too_long_to_save_differs(self):
        answer = self.answer(paper_certificate="X" * 21)
        self.assertEqual(self.row(answer, "paper_certificate"), ("skiljer", None))
        self.assertIn("Intygsnumret är för långt: högst 20 tecken.", self.texts(answer, False))
        self.assertNotIn("Intygsnumret är ledigt.", self.texts(answer))

    def test_a_certificate_number_in_use_differs(self):
        db.Individual.update(certificate="55312").where(db.Individual.number == "G9003-2312").execute()
        answer = self.answer(paper_certificate="55312")
        self.assertEqual(self.row(answer, "paper_certificate"), ("skiljer", "G9003-2312"))
        self.assertIn("Intygsnumret 55312 finns redan på G9003-2312.", self.texts(answer, False))

    def test_a_colour_only_as_the_genebank_spells_it(self):
        # Registration looks a colour up as typed: another case is not the listed one.
        self.assertEqual(self.row(self.answer(color="bleighe"), "color"), ("stammer", "bleighe"))
        self.assertEqual(self.row(self.answer(color="Bleighe"), "color"), ("skiljer", "bleighe"))
        self.assertEqual(self.row(self.answer(color="lila"), "color"), ("skiljer", "finns inte"))

    def test_a_letter_that_is_not_the_genebanks_is_named(self):
        # The rabbit in Stamboken is Gotland's, the paper's number a Mellerud one: which is wrong, the photo shows.
        typed = {key: "" for key in TYPED} | {"mode": "pappersintyg", "individual": "G9001-2211"}
        answer = self.reconcile(**typed | {"paper_number": "M9001-2211"}).get_json()
        self.assertIn(
            "Individnumret börjar med M på pappret, men genbankens nummer börjar med G.", self.texts(answer, False)
        )


class TestNearMatches(ReconcileTest):
    def test_a_number_not_found_lists_those_one_character_off(self):
        answer = self.answer(father="G9000-2311", farfar="", farmor="")  # one digit from G9002 and from G9003
        self.assertEqual(self.row(answer, "father"), ("skiljer", "finns inte"))
        self.assertEqual(sorted(self.near(answer, "father")), ["G9002-2311", "G9003-2311"])
        self.assertEqual(answer["rows"]["father"]["near"][0], {"number": "G9002-2311", "name": "Max", "sex": "male"})
        self.assertIn("Far G9000-2311 finns inte i Stamboken.", self.texts(answer, False))
        alone = {"farfar": "", "farmor": ""}  # else the paper's grandparents say who it may be (#874)
        answer = self.answer(father="G9013-2311", **alone)  # a single one is listed too, never taken
        self.assertEqual(self.row(answer, "father"), ("skiljer", "finns inte"))
        self.assertEqual(self.near(answer, "father"), ["G9003-2311"])
        answer = self.answer(father="G9013-2311")
        self.assertEqual(self.row(answer, "farfar"), ("ingen", "G9003-2011"))  # no father, nothing to compare
        db.Individual.update(sex="eunuch").where(db.Individual.number == "G9003-2311").execute()
        self.assertEqual(self.answer(father="G9013-2311", **alone)["rows"]["father"]["near"][0]["sex"], "male")
        answer = self.answer(father="G7777-2311", **alone)
        self.assertEqual(self.row(answer, "father"), ("skiljer", "finns inte"))
        self.assertNotIn("near", answer["rows"]["father"])


class TestGenebankScope(ReconcileTest):
    def test_only_the_certificates_genebank_is_searched(self):
        # M9003-2311 is not G9003-2311: a typed letter is never swapped for the genebank's.
        answer = self.answer(father="G9005-2399")
        self.assertEqual(self.row(answer, "father"), ("skiljer", "finns inte"))
        self.assertNotIn("M9005-2399", self.near(answer, "father"))
        # A parent with the other genebank's letter on a Gotland rabbit's paper: never said not to exist (#600).
        for number in ("M9003-2311", "M9005-2399"):
            with self.subTest(number):
                answer = self.answer(father=number)
                self.assertEqual(self.row(answer, "father"), ("skiljer", None))
                self.assertEqual(self.note(answer, "father"), "hör till en annan genbank")
                self.assertIn(f"Far {number} hör till en annan genbank.", self.texts(answer, False))
                self.assertNotIn("finns inte", " ".join(self.texts(answer)))
                self.assertNotIn("M9005-2399", self.near(answer, "father"))
        # On a Mellerud item, a Gotland paper is searched only by someone who works Gotland.
        mellerud = self.item(herd=2)
        self.login("mhjalp")
        answer = self.answer(item=mellerud)
        self.assertEqual(self.row(answer, "father"), ("ingen", None))
        self.assertEqual(self.near(answer, "father"), [])
        self.assertEqual(
            self.texts(answer),
            ["G9001-2511 hör till gotland, där du inte arbetar. Flytta ärendet dit vid Genbank, så stäms det av där."],
        )

    def test_a_certificate_in_another_genebank_is_not_named(self):
        db.Individual.update(certificate="55999").where(db.Individual.number == "M9005-2399").execute()
        answer = self.answer(paper_certificate="55999")
        self.assertEqual(self.row(answer, "paper_certificate"), ("skiljer", "används redan"))
        self.assertNotIn("M9005", " ".join(self.texts(answer)))

    def test_a_transcribed_certificate_in_another_genebank_is_not_named(self):  # #463
        db.Individual.update(certificate="SYN-999").where(db.Individual.number == "M9005-2399").execute()
        proposal = inbox_proposal.build_proposal({"intygsnummer": "SYN-999"}, self.queue_item.genebank_id)
        text = " ".join(check["text"] for check in proposal["checks"])
        self.assertIn("används redan", text)
        self.assertNotIn("M9005", text)

    def test_an_item_without_a_genebank_searches_the_one_its_letter_names(self):
        db.InboxItem.update(genebank=None).where(db.InboxItem.id == self.queue_item.id).execute()
        self.assertEqual(self.row(self.answer(), "mother"), ("stammer", "G9001-2211 Mira"))
        answer = self.answer(paper_number="9001-2511")  # no letter: no genebank to search
        self.assertEqual(self.row(answer, "mother"), ("ingen", None))
        self.assertEqual(self.texts(answer), [NOT_SEARCHED])


MOVE = "{} hör till mellerud, men ärendet ligger hos gotland. Flytta det dit vid Genbank."
NOT_WORKED = "{} hör till mellerud, där du inte arbetar. Flytta ärendet dit vid Genbank, så stäms det av där."


class TestTheNumbersGenebank(ReconcileTest):
    """#600: a Mellerud rabbit's paper sent in under a Gotland herd is looked up in Mellerud, never "finns inte"."""

    def setUp(self):
        super().setUp()
        self.r["M9005-2112"] = make_individual(self.h["M9005"], "M9005-2112", date(2021, 4, 1), sex="female")
        kits = [("M9005-2511", "female", "Mella", {"certificate": None})]  # in a litter, without a certificate
        self.litter("M9005", "M9005-2112", "M9005-2399", date(2025, 5, 10), kits)
        make_individual(self.h["M9005"], "M9005-2412", date(2024, 4, 20), certificate=False)  # no parents either

    def existing(self, number, **typed):
        body = {key: "" for key in TYPED} | {"mode": "pappersintyg", "individual": number, "paper_number": number}
        resp = self.reconcile(**body | typed)
        self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))
        return resp.get_json()

    def test_one_who_works_the_rabbits_genebank_compares_it(self):
        self.login("admin")
        answer = self.existing("M9005-2511", mother="M9005-2112", father="M9005-2399")
        self.assertEqual(self.row(answer, "individual"), ("stammer", "M9005-2511 Mella"))
        self.assertEqual(self.row(answer, "paper_number"), ("stammer", "M9005-2511"))
        self.assertEqual(self.row(answer, "mother"), ("stammer", "M9005-2112"))
        self.assertEqual(self.row(answer, "paper_certificate"), ("ingen", None))
        self.assertIn(MOVE.format("M9005-2511"), self.texts(answer, False))
        self.assertNotIn("finns inte", " ".join(self.texts(answer)))
        self.assertNotIn("börjar med", " ".join(self.texts(answer)))
        # Found as well without a litter or a certificate.
        answer = self.existing("M9005-2412")
        self.assertEqual(self.row(answer, "individual"), ("stammer", "M9005-2412"))
        self.assertIn(MOVE.format("M9005-2412"), self.texts(answer, False))

    def test_a_new_rabbit_is_compared_with_its_own_genebank(self):
        self.login("admin")
        answer = self.answer(
            paper_number="M9005-2512",
            mother="M9005-2112",
            father="M9005-2399",
            color="bläåh",
            **dict.fromkeys(("morfar", "mormor", "farfar", "farmor"), ""),
        )
        self.assertEqual(self.row(answer, "mother"), ("stammer", "M9005-2112"))
        self.assertEqual(self.row(answer, "father"), ("stammer", "M9005-2399"))
        self.assertEqual(self.row(answer, "color"), ("stammer", "bläåh"))  # Mellerud's list of colours
        self.assertIn(MOVE.format("M9005-2512"), self.texts(answer, False))
        self.assertNotIn("finns inte", " ".join(self.texts(answer)))

    def test_one_who_does_not_work_it_is_told_only_its_genebank(self):
        # Gotland's manager and helper: nothing of Mellerud is searched, so a rabbit there and a number no rabbit has
        # are answered alike.
        for user in ("man", "hjalp"):
            self.login(user)
            for mode in ("pappersintyg", "ny_kanin"):
                with self.subTest(user=user, mode=mode):
                    there, free = (
                        self.existing(number, mode=mode, mother="M9005-2112", name="Mella")
                        for number in ("M9005-2511", "M9005-2599")
                    )
                    self.assertEqual(there["rows"], free["rows"])
                    self.assertEqual(there["checks"], [{"ok": False, "text": NOT_WORKED.format("M9005-2511")}])
                    self.assertEqual(free["checks"], [{"ok": False, "text": NOT_WORKED.format("M9005-2599")}])
                    key = "individual" if mode == "pappersintyg" else "paper_number"
                    self.assertEqual(self.row(there, key), ("ingen", HIDDEN if mode == "pappersintyg" else None))
                    self.assertEqual(self.row(there, "mother"), ("ingen", None))

    def test_only_a_number_picks_the_genebank(self):
        # A name typed in the number box is no Mellerud number because it starts with M.
        answer = self.existing("Mira")
        self.assertIn("Mira finns inte i Stamboken.", self.texts(answer, False))
        self.assertNotIn("hör till", " ".join(self.texts(answer)))
        inbox.take(self.queue_item, self.manager, over=False)
        body = {
            "action": "pappersintyg",
            "individual": "Mira",
            "paper_number": "G9001-2511",
            "paper_certificate": "55001",
        }
        saved = self.post(f"/{self.queue_item.id}/dokument/{self.document.id}/spara", **body)
        self.assertEqual((saved.status_code, saved.get_json()["detail"]), (404, "Kaninen finns inte i Stamboken."))

    def test_a_name_picks_no_genebank_on_an_item_without_one_either(self):
        db.InboxItem.update(genebank=None).where(db.InboxItem.id == self.queue_item.id).execute()
        self.login("admin")
        self.assertEqual(self.texts(self.existing("Mira")), [NOT_SEARCHED])

    def test_saving_says_no_more_than_the_table(self):
        # Gotland's manager on Gotland's item: a Mellerud number is refused alike whether its rabbit exists.
        inbox.take(self.queue_item, self.manager, over=False)
        path = f"/{self.queue_item.id}/dokument/{self.document.id}"
        for number in ("M9005-2511", "M9005-2599"):
            mine = {
                "action": "pappersintyg",
                "individual": number,
                "paper_number": number,
                "paper_certificate": "55001",
            }
            new = {**TYPED, "action": "ny_kanin", "paper_number": number, "litter_size6w": 4}
            for body in (mine, new):
                with self.subTest(number=number, action=body["action"]):
                    saved = self.post(f"{path}/spara", **body)
                    self.assertEqual(saved.status_code, 403, saved.get_json())
                    self.assertEqual(saved.get_json()["detail"], NOT_WORKED.format(number))
                    trial = self.post(f"{path}/provspara", **body).get_json()
                    self.assertEqual((trial["refused"], trial["problem"]["detail"]), (True, NOT_WORKED.format(number)))
        self.assertIsNone(db.Individual.get(db.Individual.number == "M9005-2511").certificate)
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual)

    def test_a_number_of_another_shape_says_no_more_either(self):
        # Spaces around a number are no way past the refusal, and a number _number cannot read (a renumber in place
        # leaves one of another form) is as missing as one no rabbit has.
        inbox.take(self.queue_item, self.manager, over=False)
        path = f"/{self.queue_item.id}/dokument/{self.document.id}/spara"
        body = {"action": "pappersintyg", "paper_number": "G9001-2311", "paper_certificate": "55001"}
        saved = self.post(path, **body, individual="M9005-2511" + " " * 100)
        self.assertEqual((saved.status_code, saved.get_json()["detail"]), (403, NOT_WORKED.format("M9005-2511")))
        db.Individual.update(number="M9005-251101").where(db.Individual.number == "M9005-2511").execute()
        for number in ("M9005-251101", "M9005-259901"):
            with self.subTest(number=number):
                saved = self.post(path, **body, individual=number)
                self.assertEqual(
                    (saved.status_code, saved.get_json()["detail"]), (404, "Kaninen finns inte i Stamboken.")
                )
        self.assertIsNone(db.Individual.get(db.Individual.number == "M9005-251101").certificate)


class TestExistingRabbit(ReconcileTest):
    def setUp(self):
        super().setUp()
        rabbits = [
            ("G9001-2411", "female", "Elsa", {"certificate": "SYN-777"}),
            ("G9001-2412", "male", "Ebbe", {"certificate": None}),
        ]
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), rabbits)
        db.Individual.update(color=self.colors[0]).where(db.Individual.number == "G9001-2411").execute()

    def existing(self, **changes):
        typed = {key: "" for key in TYPED} | {"mode": "pappersintyg", "individual": "g9001 2411"}
        resp = self.reconcile(**{**typed, **changes})
        self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))
        return resp.get_json()

    def test_every_row_comes_from_the_rabbit(self):
        answer = self.existing()
        self.assertEqual(self.row(answer, "individual"), ("stammer", "G9001-2411 Elsa"))
        expected = {
            "paper_number": "G9001-2411",
            "paper_certificate": "SYN-777",
            "name": "Elsa",
            "sex": "female",
            "birth_date": "2024-04-20",
            "color": "bleighe",
            "litter_size": 2,
            "litter_size6w": 2,
            "mother": "G9001-2211 Mira",
            "father": "G9003-2311 Max",
            "morfar": "G9004-2011",
            "mormor": "G9004-2112",
            "farfar": "G9003-2011",
            "farmor": "G9003-2112",
        }
        for key, theirs in expected.items():
            self.assertEqual(self.row(answer, key), ("ingen", theirs), key)  # nothing typed, nothing read
        self.assertIn("G9001-2411 finns i Stamboken.", self.texts(answer))

    def test_the_paper_typed_against_the_rabbit(self):
        answer = self.existing(
            paper_number="G9001-2411",
            paper_certificate="SYN-777",
            name="elsa",
            sex="female",
            birth_date="2024-04-21",
            color="bleighe",
            litter_size=2,
            mother="G9001-2212",
            father="G9003-2311",
            farmor="G9003-2112",
        )
        for key in ("paper_number", "paper_certificate", "name", "sex", "color", "litter_size", "father", "farmor"):
            self.assertEqual(self.row(answer, key)[0], "stammer", key)
        self.assertEqual(self.row(answer, "birth_date"), ("skiljer", "2024-04-20"))
        self.assertEqual(self.row(answer, "mother"), ("skiljer", "G9001-2211 Mira"))  # Sara, her sister
        self.assertEqual(self.note(answer, "individual"), "finns i registret")
        for key in ("paper_number", "name", "father", "farmor"):
            self.assertEqual(self.note(answer, key), "stämmer med registret", key)
        self.assertEqual(self.note(answer, "mother"), "skiljer sig från registret")
        self.assertIn("Intygsnumret är kaninens.", self.texts(answer, True))
        self.assertEqual(self.row(self.existing(color="Bleighe"), "color"), ("skiljer", "bleighe"))
        answer = self.existing(paper_certificate="55778")
        self.assertEqual(self.row(answer, "paper_certificate"), ("skiljer", "SYN-777"))
        self.assertIn("G9001-2411 har redan intyg SYN-777 i Stamboken.", self.texts(answer, False))

    def test_a_rabbit_without_a_certificate_takes_a_free_one(self):
        answer = self.existing(individual="G9001-2412", paper_certificate="55801")
        self.assertEqual(self.row(answer, "paper_certificate"), ("stammer", "ledigt"))

    def test_a_number_not_in_stamboken(self):
        answer = self.existing(individual="G9001-2419", name="Elsa")
        self.assertEqual(self.row(answer, "individual"), ("skiljer", "finns inte"))
        self.assertEqual(self.note(answer, "individual"), "finns inte i registret")
        self.assertEqual(self.row(answer, "name"), ("ingen", None))
        self.assertIn("G9001-2419 finns inte i Stamboken.", self.texts(answer, False))
        answer = self.existing(individual="")
        self.assertEqual(self.row(answer, "individual"), ("ingen", None))


class TestOnlyTypedValuesLookUp(ReconcileTest):
    def test_an_empty_row_that_was_read_is_unsure(self):
        self.read(father="G9003 2311", birth_date="10/5")
        answer = self.answer(father="", farfar="", farmor="", birth_date="")
        self.assertEqual(self.row(answer, "father"), ("osaker", None))
        self.assertEqual(self.row(answer, "birth_date"), ("osaker", None))
        self.assertEqual(self.row(answer, "farfar"), ("ingen", None))  # not G9003-2011: the reading looks up nothing
        self.assertEqual(self.row(answer, "morfar"), ("stammer", "G9004-2011"))
        answer = self.answer(mother="", morfar="")
        self.assertEqual(self.row(answer, "morfar"), ("ingen", None))  # no mother typed: no registry either

    def test_a_parent_only_read_never_picks_the_litter(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=3)
        self.read(father="G9003 2311")
        answer = self.answer(father="")
        self.assertEqual(self.row(answer, "birth_date"), ("ingen", None))
        self.assertEqual(self.row(answer, "litter_size"), ("ingen", None))
        self.assertEqual(self.row(answer, "paper_number"), ("ingen", None))

    def test_an_empty_row_with_a_registry_value_shows_it(self):
        self.read(morfar="G9004 2011")
        answer = self.answer(morfar="")
        self.assertEqual(self.row(answer, "morfar"), ("osaker", "G9004-2011"))


class TestRequests(ReconcileTest):
    def test_only_the_queue_and_only_its_documents(self):
        self.login("owner")
        self.assertEqual(self.reconcile(**TYPED).status_code, 403)
        self.login("mhjalp")  # in the queue, but a worker of the other genebank
        self.assertEqual(self.reconcile(**TYPED).status_code, 403)
        self.login("hjalp")
        self.assertEqual(self.reconcile(**TYPED).status_code, 200)
        other = self.item()
        self.assertEqual(self.reconcile(document=other.documents.get(), **TYPED).status_code, 404)
        missing = db.InboxItem(id=self.queue_item.id + 1000)
        self.assertEqual(self.reconcile(item=missing, **TYPED).status_code, 404)

    def test_nothing_is_written(self):
        self.read(father="G9003 2311")
        tables = (
            db.Individual,
            db.Breeding,
            db.HerdTracking,
            db.InboxItem,
            db.InboxDocument,
            db.InboxEvent,
            db.AuditLog,
        )

        def everything():
            return [list(table.select().order_by(table.id).dicts()) for table in tables]

        before = everything()
        for typed in (TYPED, {**TYPED, "paper_number": "G9001-2521"}, {**TYPED, "mode": "pappersintyg"}):
            self.assertEqual(self.reconcile(**typed).status_code, 200)
        self.assertEqual(everything(), before)

    def test_half_typed_and_garbage_values_are_answered(self):
        for body in (
            [],
            {},
            {"mode": 3, "paper_number": ["G9001"], "mother": {"x": 1}, "litter_size": True},
            {**TYPED, "paper_number": "G9001-25", "birth_date": "2025-0", "litter_size": "fem"},
            {**TYPED, "paper_number": "G", "mother": "G9001-", "father": "9003", "birth_date": "2025-13-40"},
            {**TYPED, "paper_number": "G9001-2511" * 20, "paper_certificate": "x" * 300},
        ):
            with self.subTest(body=str(body)[:60]):
                resp = self.reconcile(body=body)
                self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))
                self.assertIn("paper_number", resp.get_json()["rows"])

    def test_an_item_without_a_genebank_takes_a_manager(self):
        db.InboxItem.update(genebank=None).where(db.InboxItem.id == self.queue_item.id).execute()
        self.login("hjalp")
        self.assertEqual(self.reconcile(**TYPED).status_code, 403)
        self.login("man")
        self.assertEqual(self.reconcile(**TYPED).status_code, 200)


class TestNumberCheckNames(ReconcileTest):
    """The number check names the rabbits and litters the user would see in the 409 from …/spara."""

    def sibling_line(self, answer):
        return next(text for text in self.texts(answer) if "i kullen saknar intyg" in text)

    def test_a_helpers_line_names_what_her_409_would(self):
        self.litter(
            "G9001",
            "G9001-2211",
            "G9003-2311",
            date(2025, 5, 10),
            [("G9001-2512", "female", "Syster", {"certificate": None})],
        )
        self.login("hjalp")
        with mock.patch.object(inbox_proposal, "number_check", wraps=inbox_proposal.number_check) as check:
            answer = self.answer()
        self.assertEqual(check.call_args.args[0].id, self.helper.id)  # the helper herself, as …/spara asks
        self.assertEqual(self.sibling_line(answer), "G9001-2512 i kullen saknar intyg. Är det samma kanin?")
        # Kept in a herd of the other genebank, the sibling is no longer hers to see: the line without its number.
        ht_row(
            "TRANSFER",
            from_herd=self.h["G9001"],
            herd=self.h["M9005"],
            individual=self.r["G9001-2512"],
            herd_tracking_date=date(2025, 8, 1),
        )
        self.assertEqual(self.sibling_line(self.answer()), "En kanin i kullen saknar intyg. Är det samma kanin?")


class TestTheYearTheNumberCarries(ReconcileTest):
    """#763: "Numret börjar med 22, så kaninen är född 2022", only where the number surely carries a year."""

    def tip(self, number, birth, **more):
        answer = self.answer(paper_number=number, birth_date=birth, **more)
        return answer["rows"]["birth_date"].get("tip")

    def test_the_typed_year_is_not_the_numbers(self):
        said = "Numret börjar med 22, så kaninen är född 2022."
        self.assertEqual(self.tip("G9001-2212", "2020-05-10"), said)
        self.assertEqual(self.tip("G9001-22102", "2020-05-10"), said)  # a litter number of two digits

    def test_no_tip_when_they_agree_or_the_number_is_not_sure(self):
        for number, birth in (
            ("G9001-2212", "2022-05-10"),
            ("G9001-221", "2020-05-10"),  # an older form: no year
            ("G9001-9912", "2020-05-10"),  # after this year: not a year of this century
            ("G9001-2212", ""),
        ):
            with self.subTest(number, birth=birth):
                self.assertIsNone(self.tip(number, birth))

    def test_the_letter_is_the_breeders_whoever_has_the_rabbit(self):  # #870
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), [("G9001-2412", "female", "Elsa")])
        outside = db.Herd.get_or_create(herd="GX1", defaults={"genebank": self.h["G9001"].genebank_id})[0]
        rabbit = db.Individual.get(db.Individual.number == "G9001-2412")
        db.HerdTracking.create(
            individual=rabbit, herd=outside, herd_tracking_date=date(2025, 1, 1), kind="TRANSFER", operation_id=uuid4()
        )
        asked = {"mode": "pappersintyg", "individual": "G9001-2412"}
        self.assertEqual(self.answer(**asked)["holder"], "G9001")
        self.assertNotIn("holder", self.answer(**asked, buying=True))  # it is asked who has it, and nobody does

    def test_no_tip_against_the_rabbits_own_litter(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), [("G9001-2277", "female", "Elsa")])
        rabbit = {"mode": "pappersintyg", "individual": "G9001-2277"}  # born 2024 in Stamboken, its number says 22
        self.assertIsNone(self.tip("G9001-2277", "2020-05-10", **rabbit))
        self.assertEqual(self.answer(**rabbit)["holder"], "G9001")


def rows_of(order, **changes):
    """Every row of an answer: nothing to compare with, unless `changes` (status, registry[, note]) says otherwise."""
    rows = {key: {"registry": None, "status": "ingen"} for key in order}
    for key, (status, registry, *note) in changes.items():
        rows[key] = {"registry": registry, "status": status} | ({"note": note[0]} if note else {})
    return rows


NEW_ROWS = (
    "paper_number",
    "paper_certificate",
    "name",
    "sex",
    "birth_date",
    "color",
    "color_note",
    "eye_color",
    "claw_color",
    "belly_color",
    "litter_size",
    "litter_size6w",
    "mother",
    "morfar",
    "mormor",
    "father",
    "farfar",
    "farmor",
)


class TestWhatTheUserMayRead(ReconcileTest):
    """A rabbit is named only to someone who may read it (GET /v2/individual): its herd in one of their genebanks."""

    def test_an_item_without_a_genebank_searches_none_the_user_does_not_work(self):
        # Mellerud's numbers on an item without a genebank, asked by Gotland's manager: nothing is searched.
        db.InboxItem.update(genebank=None).where(db.InboxItem.id == self.queue_item.id).execute()
        self.r["M9005-2112"] = make_individual(self.h["M9005"], "M9005-2112", date(2021, 4, 1), sex="female")
        self.litter("M9005", "M9005-2112", "M9005-2399", date(2025, 5, 10), [("M9005-2512", "female", "Syster")])
        typed = {"paper_number": "M9005-2511", "mother": "M9005-2112", "father": "M9005-2399", "farfar": "M9005-2511"}
        answer = self.answer(**typed)
        self.assertEqual(answer, {"rows": rows_of(NEW_ROWS), "checks": [{"ok": None, "text": NOT_SEARCHED}]})
        self.login("admin")  # an admin works every genebank
        self.assertEqual(self.row(self.answer(**typed), "mother"), ("stammer", "M9005-2112"))

    def test_read_access_to_the_genebank_is_not_enough(self):
        # Gotland's manager may read Mellerud, but does not work it: an item without a genebank searches nothing there.
        self.manager.add_role("viewer", self.genebanks[1].id)
        db.InboxItem.update(genebank=None).where(db.InboxItem.id == self.queue_item.id).execute()
        typed = {"paper_number": "M9005-2511", "father": "M9005-2399", "farfar": "", "farmor": ""}
        answer = self.answer(**typed)
        self.assertEqual(answer, {"rows": rows_of(NEW_ROWS), "checks": [{"ok": None, "text": NOT_SEARCHED}]})

    def test_a_rabbit_moved_to_another_genebank_is_never_named(self):
        # Max, the father, now lives in a Mellerud herd: Gotland's helper may no longer read him.
        ht_row(
            "TRANSFER",
            from_herd=self.h["G9003"],
            herd=self.h["M9005"],
            individual=self.father,
            herd_tracking_date=date(2025, 1, 10),
        )
        self.login("hjalp")
        seen = {
            "paper_certificate": ("stammer", "ledigt", "ledigt"),
            "color": ("stammer", "bleighe", "finns i färglistan"),
            "mother": ("stammer", "G9001-2211 Mira", "finns i registret"),
            "morfar": ("stammer", "G9004-2011", "stämmer med registret"),
            "mormor": ("stammer", "G9004-2112", "stämmer med registret"),
            "farfar": ("ingen", "G9003-2011"),  # not compared: his son is not hers to see
            "farmor": ("ingen", "G9003-2112"),
        }
        answer = self.answer()
        expected_rows = rows_of(NEW_ROWS, **seen, father=("ingen", HIDDEN))
        links = {key: row.pop("link") for key, row in answer["rows"].items() if "link" in row}
        known = [key for key, row in answer["rows"].items() if row.pop("known", False)]
        self.assertEqual(sorted(known), ["morfar", "mormor"])  # #809: nor that his parents are known
        self.assertEqual(sorted(links), ["farfar", "farmor", "morfar", "mormor", "mother"])  # none to the father
        self.assertEqual(answer["rows"], expected_rows)
        self.assertEqual(
            answer["checks"],
            [
                {"ok": False, "text": f"Far G9003-2311 är {HIDDEN}."},
                {"ok": None, "text": "Individnumret går inte att pröva mot kullen utan mor, far och födelsedatum."},
                {"ok": True, "text": "Intygsnumret är ledigt."},
            ],
        )
        # One character off, his certificate, his number: never his number or name.
        db.Individual.update(certificate="55311").where(db.Individual.id == self.father.id).execute()
        answer = self.answer(father="G9013-2311", paper_certificate="55311", paper_number="G9003-2311")
        changed = {
            "father": ("skiljer", "finns inte", "finns inte i registret"),  # no "near": only he is one off
            "paper_number": ("skiljer", f"finns redan: {HIDDEN}", "finns redan i registret"),  # no "existing"
            "paper_certificate": ("skiljer", "används redan", "används redan"),
        }
        expected_rows = rows_of(NEW_ROWS, **(seen | changed))
        expected_rows["birth_date"]["tip"] = "Numret börjar med 23, så kaninen är född 2023."  # G9003-2311 typed
        # #874: his brother has the paper's grandparents too; he himself is only counted
        text = "Kan vara G9003-2312 Mats (uppfödarens besättning). Farfar och farmor stämmer."
        brother = {"number": "G9003-2312", "name": "Mats", "text": text, "asks": []}  # nothing was read
        expected_rows["father"]["suggested"] = {"rabbits": [brother], "more": 1}
        links = {key: row.pop("link") for key, row in answer["rows"].items() if "link" in row}
        known = [key for key, row in answer["rows"].items() if row.pop("known", False)]
        self.assertEqual(sorted(known), ["morfar", "mormor"])  # #809: nor that his parents are known
        self.assertNotIn(self.father.number, links.values())
        self.assertEqual(answer["rows"], expected_rows)
        self.assertEqual(
            answer["checks"],
            [
                {
                    "ok": False,
                    "text": "Årssiffrorna i individnumret stämmer inte med födelsedatumet.",
                    "about": ["birth_date"],
                },
                {"ok": False, "text": "Far G9013-2311 finns inte i Stamboken."},
                {"ok": False, "text": "G9003-2311 finns redan i Stamboken. Välj Pappersintyg på en kanin som finns."},
                {"ok": False, "text": "Intygsnumret 55311 används redan."},
            ],
        )
        # Chosen as the rabbit in Stamboken: nothing of his is shown or compared.
        answer = self.reconcile(mode="pappersintyg", individual="G9003-2311", name="Max").get_json()
        self.assertEqual(
            answer,
            {
                "rows": rows_of(("individual", *NEW_ROWS), individual=("ingen", HIDDEN)),
                "checks": [{"ok": False, "text": f"G9003-2311 är {HIDDEN}."}],
            },
        )


class TestCheckedAsSavingTakesIt(ReconcileTest):
    def test_a_digital_certificate_is_said_and_never_free(self):
        rabbits = [("G9001-2411", "male", "Digge", {"certificate": None, "digital_certificate": 9001})]
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), rabbits)
        digital = "G9001-2411 har digitalt intyg. Sparar du pappersintyget ersätts det digitala."
        for certificate, row in (("", ("ingen", "digitalt intyg")), ("SYN-801", ("skiljer", "digitalt intyg"))):
            with self.subTest(certificate=certificate):
                answer = self.reconcile(mode="pappersintyg", individual="G9001-2411", paper_certificate=certificate)
                answer = answer.get_json()
                self.assertEqual(self.row(answer, "paper_certificate"), row)
                self.assertIn(digital, self.texts(answer, False))
                self.assertNotIn("Intygsnumret är ledigt.", self.texts(answer))

    def test_a_photo_of_the_rabbits_digital_certificate_is_never_saved_as_paper(self):
        # A printed digital certificate read as a paper one (item 10, 2026-12-06): saving replaced the digital one.
        rabbits = [("G9001-2411", "male", "Digge", {"certificate": None, "digital_certificate": 9001})]
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), rabbits)
        own = "9001 är det digitala intyget på G9001-2411. " + DIGITAL_PHOTO
        answer = self.reconcile(mode="pappersintyg", individual="G9001-2411", paper_certificate=" 9001").get_json()
        self.assertEqual(self.row(answer, "paper_certificate"), ("skiljer", "digitalt intyg"))
        self.assertIn(own, self.texts(answer, False))
        self.assertNotIn("ersätts det digitala", " ".join(self.texts(answer)))
        # The rabbit's number not yet typed (it was unsure on the photo): whose certificate it is, never "ledigt".
        answer = self.reconcile(mode="pappersintyg", individual="", paper_certificate="9001").get_json()
        self.assertEqual(self.row(answer, "paper_certificate"), ("skiljer", "G9001-2411"))
        self.assertEqual(answer["rows"]["paper_certificate"]["link"], "G9001-2411")
        self.assertIn(own, self.texts(answer, False))
        self.assertNotIn("Intygsnumret är ledigt.", self.texts(answer))
        inbox.take(self.queue_item, self.manager, over=False)
        body = {
            "action": "pappersintyg",
            "individual": "G9001-2411",
            "paper_certificate": "9001",
            "paper_number": "G9001-2411",
        }
        saved = self.post(f"/{self.queue_item.id}/dokument/{self.document.id}/spara", **body)
        self.assertEqual(saved.status_code, 409, saved.get_json())
        self.assertIn(own, str(saved.get_json()))
        # With a leading zero or a space inside it is the same number to the integer column: refused alike.
        for typed in ("09001", "9 001", "0000009001"):
            path = f"/{self.queue_item.id}/dokument/{self.document.id}/spara"
            saved = self.post(path, **{**body, "paper_certificate": typed})
            self.assertEqual(saved.status_code, 409, saved.get_json())
        # Nor as a new rabbit's paper certificate.
        saved = self.post(path, **{**TYPED, "action": "ny_kanin", "paper_certificate": "9001"})
        self.assertEqual(saved.status_code, 409, saved.get_json())
        self.assertIn(own, str(saved.get_json()))
        rabbit = db.Individual.get(db.Individual.number == "G9001-2411")
        self.assertEqual((rabbit.certificate, rabbit.digital_certificate), (None, 9001))
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual)

    def test_another_rabbits_digital_certificate_is_never_saved_as_paper_either(self):
        # The photo is of one rabbit's digital certificate, the number typed (misread) is a sibling's with a paper one.
        rabbits = [
            ("G9001-2411", "male", "Papper", {"certificate": "P-42"}),
            ("G9001-2412", "female", "Digge", {"certificate": None, "digital_certificate": 9002}),
        ]
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), rabbits)
        text = "9002 är det digitala intyget på G9001-2412. " + DIGITAL_PHOTO
        answer = self.reconcile(mode="pappersintyg", individual="G9001-2411", paper_certificate="9002").get_json()
        self.assertEqual(self.row(answer, "paper_certificate"), ("skiljer", "G9001-2412"))
        self.assertIn(text, self.texts(answer, False))
        inbox.take(self.queue_item, self.manager, over=False)
        body = {"action": "pappersintyg", "individual": "G9001-2411", "paper_number": "G9001-2411"}
        saved = self.post(f"/{self.queue_item.id}/dokument/{self.document.id}/spara", **body, paper_certificate="9002")
        self.assertEqual(saved.status_code, 409, saved.get_json())
        self.assertIn(text, str(saved.get_json()))
        self.assertEqual(db.Individual.get(db.Individual.number == "G9001-2411").certificate, "P-42")
        self.assertEqual(db.Individual.get(db.Individual.number == "G9001-2412").digital_certificate, 9002)

    def test_a_document_marked_digital_is_never_saved_as_paper_whatever_is_typed(self):
        # Its number misread as a free one; the old app's printed PDF carries the digital number too (cert_v1.py).
        rabbits = [("G9001-2411", "male", "Utan", {"certificate": None, "digital_certificate": 9001})]
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), rabbits)
        typed = {"individual": "G9001-2411", "paper_certificate": "9999", "paper_number": "G9001-2411"}
        inbox.take(self.queue_item, self.manager, over=False)
        for cert_format, label in (("digitalt_v2", "Digitalt med QR-kod"), ("v1_pdf", "Utskriven PDF")):
            with self.subTest(cert_format=cert_format):
                self.document.cert_format = cert_format
                self.document.save()
                text = f"Formatet är {label}. {DIGITAL_PHOTO}"
                answer = self.reconcile(mode="pappersintyg", **typed).get_json()
                self.assertIn(text, self.texts(answer, False))
                self.assertEqual(self.row(answer, "paper_certificate"), ("skiljer", "digitalt intyg"))
                self.assertNotIn("Intygsnumret är ledigt.", self.texts(answer))
                self.assertNotIn("ersätts det digitala", " ".join(self.texts(answer)))
                path = f"/{self.queue_item.id}/dokument/{self.document.id}/spara"
                saved = self.post(path, action="pappersintyg", **typed)
                self.assertEqual(saved.status_code, 409, saved.get_json())
                self.assertIn(text, str(saved.get_json()))
        rabbit = db.Individual.get(db.Individual.number == "G9001-2411")
        self.assertEqual((rabbit.certificate, rabbit.digital_certificate), (None, 9001))

    def test_whose_digital_certificate_it_is_only_for_one_who_may_read_the_rabbit(self):
        # Gotland's manager, on Gotland's item, typing a Mellerud rabbit and its digital number.
        rabbit = make_individual(self.h["M9005"], "M9005-2411", date(2024, 4, 20))
        rabbit.digital_certificate, rabbit.certificate = 9005, None
        rabbit.save()
        answer = self.reconcile(mode="pappersintyg", individual="", paper_certificate="9005").get_json()
        self.assertEqual(self.row(answer, "paper_certificate"), ("skiljer", "används redan"))
        self.assertIn(f"9005 är det digitala intyget på {HIDDEN}. {DIGITAL_PHOTO}", self.texts(answer, False))
        inbox.take(self.queue_item, self.manager, over=False)
        # Typed on a Gotland rabbit, so that it is the certificate's check that answers (a Mellerud rabbit's number is
        # refused before it, #600).
        body = {"action": "pappersintyg", "individual": "G9001-2211", "paper_number": "G9001-2211"}
        saved = self.post(f"/{self.queue_item.id}/dokument/{self.document.id}/spara", **body, paper_certificate="9005")
        self.assertEqual(saved.status_code, 409, saved.get_json())
        self.assertNotIn("M9005-2411", str(saved.get_json()))
        self.assertEqual(db.Individual.get_by_id(rabbit.id).digital_certificate, 9005)

    def test_a_certificate_number_only_as_saving_takes_it(self):
        # Saving trims the number and keeps the spaces inside: "AB 12" is not the stored "AB12".
        rabbits = [("G9001-2411", "female", "Elsa", {"certificate": "AB12"})]
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), rabbits)
        typed = {"mode": "pappersintyg", "individual": "G9001-2411", "paper_number": "G9001-2411"}
        self.assertEqual(
            self.row(self.reconcile(**typed, paper_certificate="AB 12").get_json(), "paper_certificate"),
            ("skiljer", "AB12"),
        )
        answer = self.reconcile(**typed, paper_certificate=" AB12 ").get_json()
        self.assertEqual(self.row(answer, "paper_certificate"), ("stammer", "AB12"))
        # What stämmer saves as a link: the stored number is untouched.
        inbox.take(self.queue_item, self.manager, over=False)
        body = {
            "action": "pappersintyg",
            "individual": "G9001-2411",
            "paper_certificate": "AB12",
            "paper_number": "G9001-2411",
        }
        saved = self.post(f"/{self.queue_item.id}/dokument/{self.document.id}/spara", **body)
        self.assertEqual(saved.status_code, 200, saved.get_json())
        self.assertEqual(db.Individual.get(db.Individual.number == "G9001-2411").certificate, "AB12")
        self.assertEqual(db.InboxDocument.get_by_id(self.document.id).individual.number, "G9001-2411")


NOT_A_NUMBER = "Ser inte ut som ett intygsnummer."


class TestCertificateNumberFormat(ReconcileTest):
    """#600: a paper certificate's number is 1–7 digits and at most 3 letters; a date read into the box is not one."""

    def test_a_value_that_is_no_certificate_number_differs(self):
        for value in ("2025-03-08", "20250308", "08/03/2025", "8/3-25", "SYN-501", "12 345", "12345678", "1234ABCD"):
            with self.subTest(value):
                answer = self.answer(paper_certificate=value)
                row = answer["rows"]["paper_certificate"]
                self.assertEqual(
                    (row["status"], row["registry"], row.get("note")),
                    ("skiljer", None, "ser inte ut som ett intygsnummer"),
                )
                self.assertIn(NOT_A_NUMBER, self.texts(answer, False))
                self.assertNotIn("Intygsnumret är ledigt.", self.texts(answer))
        for value in ("7", "55001", "055001", "1234567", "1234A", "12ab", "99999ABC", " 55002 "):
            with self.subTest(value):
                self.assertEqual(
                    self.row(self.answer(paper_certificate=value), "paper_certificate"), ("stammer", "ledigt")
                )

    def test_saving_refuses_it_with_the_same_words(self):
        inbox.take(self.queue_item, self.manager, over=False)
        path = f"/{self.queue_item.id}/dokument/{self.document.id}"
        body = {**TYPED, "action": "ny_kanin", "litter_size6w": 4, "paper_certificate": "2025-03-08"}
        saved = self.post(f"{path}/spara", **body)
        self.assertEqual(saved.status_code, 400, saved.get_json())
        self.assertEqual((saved.get_json()["detail"], saved.get_json()["field"]), (NOT_A_NUMBER, "paper_certificate"))
        self.assertFalse(db.Individual.select().where(db.Individual.number == "G9001-2511").exists())
        trial = self.post(f"{path}/provspara", **body).get_json()
        self.assertEqual((trial["refused"], trial["problem"]["detail"]), (True, NOT_A_NUMBER))
        # Nor on a rabbit in Stamboken without a certificate.
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), [("G9001-2411", "male", "Utan", {})])
        db.Individual.update(certificate=None).where(db.Individual.number == "G9001-2411").execute()
        mine = {"action": "pappersintyg", "individual": "G9001-2411", "paper_number": "G9001-2411"}
        saved = self.post(f"{path}/spara", **mine, paper_certificate="20250308")
        self.assertEqual(saved.status_code, 400, saved.get_json())
        self.assertEqual(saved.get_json()["detail"], NOT_A_NUMBER)
        self.assertIsNone(db.Individual.get(db.Individual.number == "G9001-2411").certificate)

    def test_an_empty_box_is_asked_for_not_called_no_number(self):
        inbox.take(self.queue_item, self.manager, over=False)
        body = {**TYPED, "action": "ny_kanin", "litter_size6w": 4, "paper_certificate": ""}
        saved = self.post(f"/{self.queue_item.id}/dokument/{self.document.id}/spara", **body)
        self.assertEqual(saved.status_code, 400, saved.get_json())
        self.assertNotEqual(saved.get_json()["detail"], NOT_A_NUMBER)
        self.assertEqual(saved.get_json()["field"], "paper_certificate")

    def test_a_rabbits_own_number_in_an_old_form_still_matches(self):
        rabbits = [("G9001-2411", "female", "Elsa", {"certificate": "P-42"})]
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), rabbits)
        typed = {"mode": "pappersintyg", "individual": "G9001-2411", "paper_number": "G9001-2411"}
        answer = self.reconcile(**typed, paper_certificate="P-42").get_json()
        self.assertEqual(self.row(answer, "paper_certificate"), ("stammer", "P-42"))
        self.assertNotIn(NOT_A_NUMBER, self.texts(answer))

    def test_a_placeholder_typed_is_never_saved_as_the_rabbits_certificate(self):
        rabbits = [("G9001-2411", "female", "Elsa", {"certificate": "SAKNAS-G9001"})]
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), rabbits)
        inbox.take(self.queue_item, self.manager, over=False)
        body = {"action": "pappersintyg", "individual": "G9001-2411", "paper_number": "G9001-2411"}
        saved = self.post(
            f"/{self.queue_item.id}/dokument/{self.document.id}/spara", **body, paper_certificate="SAKNAS-G9001"
        )
        self.assertEqual(saved.status_code, 400, saved.get_json())
        self.assertEqual(saved.get_json()["detail"], NOT_A_NUMBER)
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual)

    def test_a_placeholder_of_the_old_registry_is_no_certificate(self):
        # The old registry's SAKNAS-… and FOUNDER-… stand where a rabbit has no certificate (Jonas 2026-12-17).
        rabbits = [
            ("G9001-2411", "female", "Elsa", {"certificate": "SAKNAS-G9001"}),
            ("G9001-2412", "male", "Ebbe", {"certificate": "FOUNDER-12"}),
        ]
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), rabbits)
        inbox.take(self.queue_item, self.manager, over=False)
        for number, placeholder in (("G9001-2411", "SAKNAS-G9001"), ("G9001-2412", "FOUNDER-12")):
            with self.subTest(placeholder):
                typed = {"mode": "pappersintyg", "individual": number, "paper_number": number}
                answer = self.reconcile(**typed, paper_certificate="").get_json()
                self.assertEqual(self.row(answer, "paper_certificate"), ("ingen", "intyg saknas"))
                answer = self.reconcile(**typed, paper_certificate="55001").get_json()
                self.assertEqual(self.row(answer, "paper_certificate"), ("stammer", "ledigt"))
                self.assertIn(f"Platshållaren {placeholder} ersätts av intygsnumret.", self.texts(answer))
                self.assertNotIn("har redan intyg", " ".join(self.texts(answer)))
                path = f"/{self.queue_item.id}/dokument/{self.document.id}/provspara"
                trial = self.post(path, action="pappersintyg", **typed, paper_certificate="55001").get_json()
                self.assertIn(
                    f"{number} får pappersintyget 55001. Det ersätter platshållaren {placeholder}.", trial["plan"]
                )
                answer = self.reconcile(**typed, paper_certificate=placeholder).get_json()
                self.assertEqual(self.row(answer, "paper_certificate"), ("skiljer", "intyg saknas"))
                self.assertIn(NOT_A_NUMBER, self.texts(answer, False))


class TestTheReadingsChecksFromWhatIsTyped(ReconcileTest):
    def test_a_herd_not_in_stamboken(self):
        answer = self.answer(paper_number="G9009-2511")
        self.assertIn("Besättningen G9009 finns inte i Stamboken.", self.texts(answer, False))
        self.assertNotIn("Besättningen", " ".join(self.texts(self.answer())))

    def test_the_year_digits_against_the_birth_date(self):
        text = "Årssiffrorna i individnumret stämmer inte med födelsedatumet."
        self.assertIn(text, self.texts(self.answer(paper_number="G9001-2411"), False))
        self.assertNotIn(text, self.texts(self.answer()))
        self.assertNotIn(text, self.texts(self.answer(paper_number="G9001-2411", birth_date="")))

    def test_the_parents_litters_when_none_was_born_that_day(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 12), [], size=3)
        line = "Kull i Stamboken: född 2025-05-12, far G9003-2311, mor G9001-2211, 3 födda."
        # typed born the 10th: with both parents there, the litter is told of as a fact instead (#808)
        self.assertIn("har kull 1 år 2025 i G9001, född 2025-05-12.", " ".join(self.texts(self.answer())))
        self.assertIn(line, self.texts(self.answer(father="", birth_date="")))  # the mother's litters
        self.assertNotIn(line, self.texts(self.answer(birth_date="2025-05-12")))  # that one is the litter


class TestTheStoredProposalShown(ReconcileTest):
    """Everyone in the queue may open the item; the registry's side of its reading only those who work it."""

    def test_only_what_the_photo_shows_to_someone_who_does_not_work_the_genebank(self):
        proposal = {
            "fields": {
                "mother": {"value": "G9001-2211", "source": "läst", "read": "G9001 2211"},
                "farfar": {"value": None, "source": "avviker", "read": "G9002 2011", "registry": "G9003-2011"},
                "farmor": {"value": "G9003-2112", "source": "härlett"},
            },
            "checks": [
                {"ok": False, "text": "Far: far- och morföräldrarna på intyget är inte registrets för G9003-2311."}
            ],
        }
        db.InboxDocument.update(interpretation_status="klar", proposal=proposal).where(
            db.InboxDocument.id == self.document.id
        ).execute()

        def shown(username):
            self.login(username)
            resp = self.client.get(f"/api/v2/inkorg/{self.queue_item.id}")
            self.assertEqual(resp.status_code, 200, resp.get_json())
            return resp.get_json()["documents"][0]["proposal"]

        gotland, mellerud = self.genebanks
        both = self.user("bada", ("helper", gotland.id), ("helper", mellerud.id))
        db.User.update(v2_prod_access=True).where(db.User.id == both.id).execute()
        self.assertEqual(shown("bada"), proposal)  # reads every genebank: as stored
        self.assertEqual(
            shown("mhjalp"),
            {
                "fields": {
                    "mother": {"source": "läst", "read": "G9001 2211"},
                    "farfar": {"source": "avviker", "read": "G9002 2011"},
                    "farmor": {"source": "härlett"},
                },
                "checks": [],
            },
        )


class TestWhyAGrandparentDiffers(ReconcileTest):
    """
    #348: when the paper's farfar or farmor is not the registry's parent of the father, the checks say which
    explanations fit, with the number a button would fill in; none is chosen, and Spara is never stopped.
    """

    NONE_FITS = (
        "Pappret och registret anger olika föräldrar till far. Fråga uppfödaren eller lämna ärendet till "
        "genbanksansvarig."
    )

    def checks(self, answer, start):
        return [c for c in answer["checks"] if c["text"].startswith(start)]

    def test_the_papers_grandparents_are_another_bucks_parents(self):
        # Another buck of theirs, one of unknown sex, a doe and a buck born after the rabbit: only bucks born before
        # it are offered, the one near the number typed first.
        mio_and_kit = [("G9004-2711", "male", "Mio"), ("G9004-2712", None, "Okänd")]
        self.litter("G9004", "G9002-2112", "G9002-2011", date(2024, 6, 1), mio_and_kit)
        self.litter("G9001", "G9002-2112", "G9002-2011", date(2024, 7, 1), [("G9001-2812", "female", "Mia")])
        self.litter("G9002", "G9002-2112", "G9002-2011", date(2025, 6, 1), [("G9002-2511", "male", "Sen")])
        answer = self.answer(farfar="G9002-2011", farmor="G9002-2112")
        self.assertEqual(
            self.checks(answer, "Farfar och farmor på pappret är föräldrar till"),
            [
                {
                    "ok": None,
                    "text": "Farfar och farmor på pappret är föräldrar till G9002-2311 Max.",
                    "about": ["farfar", "farmor"],
                },
                {
                    "ok": None,
                    "text": "Farfar och farmor på pappret är föräldrar till G9004-2711 Mio.",
                    "about": ["farfar", "farmor"],
                },
            ],
        )
        # the buttons are on the father's row (#874)
        suggested = answer["rows"]["father"]["suggested"]["rabbits"]
        self.assertEqual([r["number"] for r in suggested], ["G9002-2311", "G9004-2711"])
        # Each typed one character off the registry's: a typo fits too, and all that fit are said.
        self.assertEqual(
            self.checks(answer, "Farfar:") + self.checks(answer, "Farmor:"),
            [
                {
                    "ok": None,
                    "text": "Farfar: kanske felskrivet eller felläst. Stamboken har G9003-2011.",
                    "fill": {"key": "farfar", "value": "G9003-2011"},
                    "about": ["farfar", "farmor"],
                },
                {
                    "ok": None,
                    "text": "Farmor: kanske felskrivet eller felläst. Stamboken har G9003-2112.",
                    "fill": {"key": "farmor", "value": "G9003-2112"},
                    "about": ["farfar", "farmor"],
                },
            ],
        )
        self.assertNotIn(self.NONE_FITS, self.texts(answer))
        self.assertEqual(self.checks(answer, "Morfar"), [])  # the mother's side agrees

    def test_on_a_rabbit_in_stamboken_the_father_is_not_filled_in(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [("G9001-2511", "female", "Testa")])
        # A buck of theirs born after the rabbit: with no date typed, the rabbit's litter tells.
        self.litter("G9002", "G9002-2112", "G9002-2011", date(2025, 6, 1), [("G9002-2511", "male", "Sen")])
        answer = self.answer(
            mode="pappersintyg", individual="G9001-2511", farfar="G9002-2011", farmor="G9002-2112", birth_date=""
        )
        self.assertEqual(self.row(answer, "father"), ("stammer", "G9003-2311 Max"))
        self.assertEqual(
            self.checks(answer, "Farfar och farmor på pappret är föräldrar till"),
            [
                {
                    "ok": None,
                    "text": "Farfar och farmor på pappret är föräldrar till G9002-2311 Max.",
                    "about": ["farfar", "farmor"],
                }
            ],
        )

    def test_no_parent_is_offered_before_the_rabbits_birth_is_known(self):
        answer = self.answer(farfar="G9002-2011", farmor="G9002-2112", birth_date="")
        self.assertEqual(self.checks(answer, "Farfar och farmor på pappret är föräldrar till"), [])

    def test_a_mating_of_close_kin_is_no_misread_box(self):
        # The mother is Max's daughter: morfar is the father, as the registry has it. The paper's mormor is another
        # doe, who had a daughter by Max before the rabbit was born.
        mother = self.litter("G9004", "G9004-2112", "G9003-2311", date(2024, 3, 1), [("G9004-2411", "female", "Ina")])
        self.litter("G9001", "G9002-2112", "G9003-2311", date(2024, 4, 1), [("G9001-2411", "female", "Dora")])
        answer = self.answer(mother=mother[0].number, morfar="G9003-2311", mormor="G9002-2112")
        self.assertEqual(self.row(answer, "morfar"), ("stammer", "G9003-2311 Max"))
        self.assertNotIn("Morfar har samma nummer som far.", self.texts(answer))
        self.assertIn(
            "Morfar och mormor på pappret är föräldrar till G9001-2411 Dora. Menar du G9001-2411?", self.texts(answer)
        )

    def test_a_grandparent_with_the_other_parents_number_is_a_misread_box(self):
        answer = self.answer(farfar="G9001-2211")  # the mother's number
        self.assertIn("Farfar har samma nummer som mor.", self.texts(answer, False))
        self.assertNotIn(self.NONE_FITS, self.texts(answer))

    def test_a_move_explains_only_the_parent_it_changed(self):
        # The father moved to a litter with the same father and another mother: farmor changed, farfar did not.
        other = self.litter("G9004", "G9004-2112", "G9003-2011", date(2023, 4, 1), [])[0]
        db.Individual.update(breeding=other).where(db.Individual.id == self.father.id).execute()
        moved = self.answer(farfar="G9001-1999", farmor="G9004-2112")  # only farfar differs
        self.assertEqual(self.checks(moved, "Fars föräldrar ändrades"), [])
        self.assertIn(self.NONE_FITS, self.texts(moved, False))
        self.assertEqual(len(self.checks(self.answer(), "Fars föräldrar ändrades")), 1)  # farmor typed as before

    def test_the_papers_grandparents_had_a_litter_the_day_the_father_was_born(self):
        self.litter("G9004", "G9002-2112", "G9002-2011", date(2023, 4, 1), [("G9004-2315", "female", "Lisa")])
        answer = self.answer(farfar="G9002-2011", farmor="G9002-2112")
        self.assertIn(
            "Farfar och farmor på pappret har en kull född 2023-04-01, samma dag som G9003-2311 Max. Far står "
            "kanske i fel kull i Stamboken.",
            self.texts(answer, None),
        )

    def test_a_change_of_the_fathers_parents_is_dated_for_whoever_may_read_the_history(self):
        db.Breeding.update(father=self.r["G9002-2011"]).where(db.Breeding.id == self.father.breeding_id).execute()
        today = datetime.now(ZoneInfo("Europe/Stockholm")).date()
        line = f"Fars föräldrar ändrades i Stamboken {today}. Är intyget skrivet före dess kan det förklara skillnaden."
        self.assertEqual(self.row(self.answer(), "farfar"), ("skiljer", "G9002-2011"))
        self.assertIn(line, self.texts(self.answer()))  # a manager of Gotland
        self.login("hjalp")  # a helper may not read the history (GET /api/audit-log)
        self.assertNotIn(line, self.texts(self.answer()))

    def test_a_change_of_the_other_grandparent_explains_nothing(self):
        db.Breeding.update(mother=self.r["G9004-2112"]).where(db.Breeding.id == self.father.breeding_id).execute()
        answer = self.answer(farmor="G9004-2112", farfar="G9001-1999")  # farmor as changed; farfar differs
        self.assertEqual(self.row(answer, "farmor"), ("stammer", "G9004-2112"))
        self.assertEqual(self.checks(answer, "Fars föräldrar ändrades"), [])
        self.assertIn(self.NONE_FITS, self.texts(answer, False))

    def test_when_nothing_fits_the_handler_is_told_whom_to_ask(self):
        answer = self.answer(farfar="G9001-1999")
        self.assertEqual(self.row(answer, "farfar"), ("skiljer", "G9003-2011"))
        self.assertIn(self.NONE_FITS, self.texts(answer, False))
        self.assertEqual(self.checks(answer, "Fars eget intyg"), [])  # no copy of his

    def test_the_fathers_own_copy_is_linked(self):
        copy = self.item().documents.get()
        db.InboxDocument.update(individual=self.father, public_path="inkorg/kopia/syn.jpg").where(
            db.InboxDocument.id == copy.id
        ).execute()
        answer = self.answer(farfar="G9001-1999")
        self.assertEqual(
            self.checks(answer, "Fars eget intyg"),
            [{"ok": None, "text": "Fars eget intyg finns som kopia på hans sida.", "rabbit": "G9003-2311"}],
        )
        self.assertEqual(self.checks(self.answer(), "Fars eget intyg"), [])  # only when a grandparent differs
        self.login("hjalp")  # neither owner nor breeder of Max: GET …/paper-certificate gives her 403
        self.assertEqual(self.checks(self.answer(farfar="G9001-1999"), "Fars eget intyg"), [])

    def test_a_rabbit_the_user_may_not_read_is_never_offered(self):
        ht_row(
            "TRANSFER",
            from_herd=self.h["G9002"],
            herd=self.h["M9005"],
            individual=self.r["G9002-2311"],
            herd_tracking_date=date(2024, 1, 1),
        )
        answer = self.answer(farfar="G9002-2011", farmor="G9002-2112")
        self.assertEqual(self.checks(answer, "Farfar och farmor på pappret är föräldrar till"), [])
        self.assertNotIn("G9002-2311", " ".join(self.texts(answer)))

    def test_a_shifted_row_never_offers_the_rabbits_own_brother(self):
        # An earlier litter of the mother and father, with a buck: farfar and farmor typed with their numbers.
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 5, 1), [("G9001-2411", "male", "Bror")])
        answer = self.answer(farfar="G9003-2311", farmor="G9001-2211")
        self.assertNotIn("G9001-2411", " ".join(self.texts(answer)))
        self.assertEqual(self.checks(answer, "Farfar och farmor"), [])

    def test_a_voided_grandparent_in_the_registry_is_said_and_never_filled_in(self):
        db.Individual.update(voided=True).where(db.Individual.number == "G9003-2011").execute()
        text = "Farfar: Stamboken har G9003-2011, men det numret är makulerat."
        line = {"ok": None, "text": text, "about": ["farfar"]}
        for typed in ("G9003-2011", "G9003-2012"):  # the registry's own number, and one character off
            with self.subTest(typed):
                answer = self.answer(farfar=typed)
                self.assertEqual(self.row(answer, "farfar")[0], "skiljer")
                self.assertEqual(self.checks(answer, "Farfar:"), [line])
                self.assertNotIn(self.NONE_FITS, self.texts(answer))
                # #829: the same number on both sides says why it still differs
                note = answer["rows"]["farfar"]["note"]
                self.assertEqual(note == "makulerat i Stamboken", typed == "G9003-2011")

    def test_a_grandparent_typed_as_its_parent_is_only_the_misread_box(self):
        answer = self.answer(farfar="G9003-2311")
        self.assertIn("Farfar har samma nummer som far.", self.texts(answer, False))
        self.assertNotIn(self.NONE_FITS, self.texts(answer))


class TestSameAsStamboken(ReconcileTest):
    """`value` (#706): what "Samma som Stamboken" fills the field with."""

    OTHER = {
        "paper_number": "G9001-2512",
        "paper_certificate": "99999",
        "name": "Fel",
        "sex": "male",
        "birth_date": "2024-01-01",
        "color": "svart",
        "litter_size": "9",
        "litter_size6w": "8",
        "mother": "G9004-2112",
        "father": "G9004-2011",
    }

    def existing(self, **typed):
        body = {"mode": "pappersintyg", "individual": "G9001-2211", **typed}
        resp = self.reconcile(body=body)
        self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))
        return resp.get_json()["rows"]

    def values(self, rows):
        return {key: row["value"] for key, row in rows.items() if "value" in row}

    def test_every_value_typed_back_agrees(self):
        offered = self.values(self.existing())
        self.assertGreaterEqual(set(offered), {"paper_number", "name", "sex"})
        rows = self.existing(**offered)
        self.assertEqual({k: rows[k]["status"] for k in offered}, dict.fromkeys(offered, "stammer"))
        # and the same value is offered for a field that differs
        differing = self.existing(**{key: self.OTHER[key] for key in offered if key in self.OTHER})
        for key in offered:
            if differing[key]["status"] == "skiljer":
                self.assertEqual(differing[key].get("value"), offered[key], key)

    def test_the_forms_shape_not_the_text_shown(self):
        offered = self.values(self.existing())
        self.assertEqual(offered["paper_number"], "G9001-2211")
        self.assertIn(offered["sex"], ("female", "male"))

    def test_nothing_offered_for_words_or_rabbits_only_looked_up(self):
        rows = self.existing(paper_certificate="")
        self.assertNotIn("value", rows["individual"])
        new = self.answer(paper_certificate="77777", color="BLEIGHE")["rows"]
        for key in ("paper_number", "paper_certificate", "mother", "father", "color"):
            self.assertNotIn("value", new[key], key)


class TestTypoOrAnotherParent(ReconcileTest):
    """
    #869: a grandparent that differs says what is likeliest: a slip of the pen, or another father or mother. The father
    is G9003-2311 of G9003-2011 and G9003-2112; the paper has the buck G9004-1905 as farfar.
    """

    CANNOT = "Det går inte att avgöra om det är ett skrivfel eller fel far. "
    NO_BUCK = "Troligen ett skrivfel. Ingen annan hane i Stamboken med föräldrarna på intyget kan vara far."

    def setUp(self):
        super().setUp()
        self.r["G9004-1905"] = make_individual(self.h["G9004"], "G9004-1905", date(2019, 5, 1), sex="male")

    def buck(self, number, name=None, born=None, sex="male", **extra):
        """Another child of the paper's farfar and farmor, born in the herd of its number, a litter a day."""
        herd = number.split("-")[0]
        made = db.Breeding.select().where(db.Breeding.father == self.r["G9004-1905"]).count()
        born = born or date(2024, 5, 1 + made)
        return self.litter(herd, "G9003-2112", "G9004-1905", born, [(number, sex, name, extra)], number=2 + made)[0]

    def advice(self, key="farfar", **changes):
        answer = self.answer(**{"farfar": "G9004-1905", **changes})
        found = answer["rows"][key].get("advice")
        return found and (found["kind"], found["text"])

    def same_as(self, **changes):
        return self.answer(**changes)["rows"]["farfar"]["advice"].get("same_as")

    def test_no_other_buck_fits(self):
        self.assertEqual(self.advice(), ("skrivfel", self.NO_BUCK))
        self.assertIsNone(self.advice("farmor"))  # agrees
        self.assertIsNone(self.advice(farfar="G9003-2011"))

    def test_a_number_one_character_off(self):
        slip = ("skrivfel", "Troligen ett skrivfel. Numret är ett tecken från det i Stamboken.")
        self.assertEqual(self.advice(farfar="G9002-2011"), slip)  # another rabbit's
        self.assertEqual(self.advice(farfar="G9003-2021"), slip)  # no rabbit's

    def test_a_buck_in_the_breeders_own_herd(self):
        self.buck("G9001-2411", "Egon")
        text = "Kan vara fel far. G9001-2411 Egon (uppfödarens besättning) har föräldrarna som står på intyget."
        self.assertEqual(self.advice(), ("foralder", text))

    def test_a_buck_bought_by_the_breeder_before_the_mating_is_the_breeders(self):
        buck = self.buck("G9004-2411", "Egon")
        sold = {"from_herd": self.h["G9004"], "herd": self.h["G9001"], "individual": buck}
        row = ht_row("TRANSFER", herd_tracking_date=date(2025, 1, 1), **sold)
        self.assertIn("(uppfödarens besättning)", self.advice()[1])
        db.HerdTracking.update(herd_tracking_date=date(2025, 6, 1)).where(db.HerdTracking.id == row.id).execute()
        self.assertNotIn("(uppfödarens besättning)", self.advice()[1])

    def test_a_buck_in_another_herd(self):
        self.buck("G9002-2411", "Bo")
        text = "Kan vara fel far. G9002-2411 Bo har föräldrarna som står på intyget."
        self.assertEqual(self.advice(), ("foralder", text))

    def test_three_are_named_the_own_herd_first(self):
        for number in ("G9002-2425", "G9002-2426", "G9003-2425", "G9004-2425", "G9001-2425"):
            self.buck(number)
        text = (
            "Kan vara fel far. G9001-2425 (uppfödarens besättning), G9002-2425, G9002-2426 och 2 till har föräldrarna "
            "som står på intyget."
        )
        self.assertEqual(self.advice(), ("foralder", text))

    def test_a_father_one_character_from_one_that_fits(self):
        self.buck("G9002-2411")
        near = self.buck("G9004-2311", "Nära")
        text = (
            "Kan vara fel far. G9004-2311 Nära och G9002-2411 har föräldrarna som står på intyget. Numret på fadern är "
            "ett tecken från G9004-2311."
        )
        self.assertEqual(self.advice(), ("foralder", text))
        self.assertEqual(near.number, "G9004-2311")

    def test_a_buck_dead_before_the_mating(self):
        buck = self.buck("G9001-2411")
        for died, kind in ((date(2025, 4, 1), "skrivfel"), (date(2025, 4, 2), "foralder")):  # 39 and 38 days before
            db.Individual.update(death_date=died).where(db.Individual.id == buck.id).execute()
            self.assertEqual(self.advice()[0], kind, died)
        db.Individual.update(death_date=None, castration_date=date(2025, 1, 1)).where(
            db.Individual.id == buck.id
        ).execute()
        self.assertEqual(self.advice()[0], "skrivfel")

    def test_a_buck_too_young(self):
        self.buck("G9001-2411", born=date(2024, 11, 12))  # 179 days
        self.assertEqual(self.advice(), ("skrivfel", self.NO_BUCK))
        self.buck("G9001-2412", born=date(2024, 11, 11))
        self.assertEqual(self.advice()[0], "foralder")

    def test_a_buck_of_the_other_genebank_and_a_doe_do_not_fit(self):
        self.buck("G9001-2411", sex="female")
        buck = self.buck("G9002-2411")
        self.assertEqual(self.advice()[0], "foralder")
        moved = {"origin_herd": self.h["M9005"], "number": "M9005-2411"}
        with db.DATABASE.atomic():  # the breeds are never mixed, so only a row the database's own guard missed
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            db.Individual.update(**moved).where(db.Individual.id == buck.id).execute()
        gotland, mellerud = self.genebanks
        self.user("bada", ("manager", gotland.id), ("manager", mellerud.id))
        self.login("bada")
        self.assertEqual(self.advice(), ("skrivfel", self.NO_BUCK))

    def test_a_number_copied_from_another_box(self):
        text = "Samma kanin står som farfar och morfar. Farfar är troligen avskriven från fel ruta."
        self.assertEqual(self.advice(farfar="G9004-2011"), ("skrivfel", text))
        text = "Samma kanin står som farfar och far. Farfar är troligen avskriven från fel ruta."
        self.assertEqual(self.advice(farfar="G9003-2311"), ("skrivfel", text))
        self.assertEqual(self.same_as(farfar="G9004-2011"), "morfar")
        self.assertEqual(self.same_as(farfar="G9003-2311"), "far")
        # a buck of morfar's and farmor's: the same number twice may well be right
        self.litter("G9002", "G9003-2112", "G9004-2011", date(2024, 5, 1), [("G9002-2411", "male", "Bo")])
        self.assertEqual(self.advice(farfar="G9004-2011")[0], "foralder")

    def test_farfars_number_in_the_box_for_far_too_may_be_what_is_wrong(self):  # #880, Opus 2027-01-01
        # the paper's far is his own father's number: farfar is right, and farmor differs as he does
        typed = {"farfar": "G9003-2311", "farmor": "G9004-2112"}
        self.assertEqual(self.advice(**typed), ("oklart", self.CANNOT + "Farfar har samma nummer som far."))
        self.assertIsNone(self.same_as(**typed))

    def test_the_mothers_and_fathers_own_litter_is_no_answer(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 5, 1), [("G9001-2411", "male", "Bror")])
        shifted = {"farfar": "G9003-2311", "farmor": "G9001-2211"}
        self.assertEqual(self.advice(**shifted)[0], "skrivfel")
        text = "Samma kanin står som farmor och mor. Farmor är troligen avskriven från fel ruta."
        self.assertEqual(self.advice("farmor", **shifted), ("skrivfel", text))

    def test_a_parents_number_in_a_grandparents_box_is_never_searched_with(self):
        # the rabbit's half-brother has the paper's farfar as father, and the mother in the farmor box as mother
        self.litter("G9001", "G9001-2211", "G9004-1905", date(2024, 5, 1), [("G9001-2411", "male", "Halvbror")])
        typed = {"farfar": "G9004-1905", "farmor": "G9001-2211"}
        answer = self.answer(**typed)
        self.assertNotIn("G9001-2411", str(answer))
        text = "Samma kanin står som farmor och mor. Farmor är troligen avskriven från fel ruta."
        self.assertEqual(self.advice("farmor", **typed), ("skrivfel", text))
        self.assertEqual(self.advice(**typed), ("oklart", self.CANNOT + "Farmor har samma nummer som mor."))

    def test_the_other_box_is_right_only_when_it_agrees(self):
        # morfar is compared with nothing while the mother is not typed: he may be the one in the wrong box
        text = "Troligen ett skrivfel. Numret är ett tecken från det i Stamboken."
        self.assertEqual(self.advice(farfar="G9004-2011", mother=""), ("skrivfel", text))

    def test_a_voided_grandparent_in_stamboken(self):
        db.Individual.update(voided=True).where(db.Individual.number == "G9003-2011").execute()
        text = self.CANNOT + "Stamboken har G9003-2011, men det numret är makulerat."
        self.assertEqual(self.advice(), ("oklart", text))
        self.assertEqual(self.advice(farfar="G9003-2021"), ("oklart", text))

    def test_the_check_is_no_surer_than_the_advice(self):
        def said(**changes):
            checks = self.answer(farfar="G9002-2011", **changes)["checks"]
            return next(c["text"] for c in checks if c["text"].startswith("Farfar: "))

        self.assertIn("troligen felskrivet", said())
        self.assertIn("kanske felskrivet", said(farmor=""))

    def test_a_row_said_to_be_misread_counts_as_stamboken_has_it(self):
        # the buck of the misread pair; without the misread farmor nobody has the parents on the paper
        self.litter("G9002", "G9004-2112", "G9004-1905", date(2024, 5, 1), [("G9002-2411", "male", "Bo")])
        typed = {"farmor": "G9004-2112"}
        self.assertEqual(self.advice(**typed)[0], "foralder")
        self.assertEqual(self.advice(**typed, misread="farmor"), ("skrivfel", self.NO_BUCK))
        rows = self.answer(farfar="G9004-1905", **typed, misread="farmor")["rows"]
        self.assertEqual(rows["farmor"]["status"], "skiljer")  # compared as before
        self.assertNotIn("advice", rows["farmor"])

    def test_without_the_birth_date_nothing_is_guessed(self):
        self.buck("G9001-2411")
        self.assertEqual(self.advice(birth_date=""), ("oklart", self.CANNOT + "Kaninens födelsedatum saknas."))
        text = "Kaninens födelsedatum saknas. G9004-2011 står också som morfar."
        self.assertEqual(self.advice(farfar="G9004-2011", birth_date=""), ("oklart", self.CANNOT + text))

    def test_a_number_that_cannot_be_looked_up(self):
        for farmor, why in (
            ("", "Farmors nummer saknas."),
            ("oläsligt", "Farmors nummer går inte att läsa."),
            ("G9003-1999", "G9003-1999 går inte att slå upp i Stamboken."),
        ):
            with self.subTest(farmor):
                self.assertEqual(self.advice(farmor=farmor), ("oklart", self.CANNOT + why))
        text = self.CANNOT + "G9001-1999 går inte att slå upp i Stamboken."
        self.assertEqual(self.advice(farfar="G9001-1999"), ("oklart", text))

    def test_a_grandparent_the_user_may_not_read_is_answered_as_one_that_is_not_there(self):
        moved = {"from_herd": self.h["G9004"], "herd": self.h["M9005"], "individual": self.r["G9004-1905"]}
        ht_row("TRANSFER", herd_tracking_date=date(2024, 1, 1), **moved)
        self.buck("G9001-2411")
        text = self.CANNOT + "G9004-1905 går inte att slå upp i Stamboken."
        self.assertEqual(self.advice(), ("oklart", text))

    def test_a_father_with_one_parent_in_stamboken(self):
        db.Breeding.update(mother=None).where(db.Breeding.id == self.father.breeding_id).execute()
        text = self.CANNOT + "Faderns mor går inte att jämföra med Stamboken."
        self.assertEqual(self.advice(), ("oklart", text))
        self.buck("G9001-2411")
        self.assertEqual(self.advice()[0], "foralder")

    def test_a_buck_stamboken_knows_too_little_of(self):
        buck = self.buck("G9001-2411", "Egon")
        text = (
            self.CANNOT + "G9001-2411 Egon har föräldrarna som står på intyget, men Stamboken saknar uppgifter om den."
        )
        for change in ({"sex": None}, {"death_note": "Slaktad"}, {"breeding": "undated"}):
            with self.subTest(change):
                with db.DATABASE.atomic() as saved:
                    if "breeding" in change:
                        db.Breeding.update(birth_date=None).where(db.Breeding.id == buck.breeding_id).execute()
                    else:
                        db.Individual.update(**change).where(db.Individual.id == buck.id).execute()
                    self.assertEqual(self.advice(), ("oklart", text))
                    saved.rollback()
        self.assertEqual(self.advice()[0], "foralder")

    def test_a_misread_row_advises_as_the_value_in_stamboken_would(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [("G9001-2511", "female", "Testa")])
        existing = {"mode": "pappersintyg", "individual": "G9001-2511"}
        self.buck("G9001-2411", born=date(2024, 11, 11))  # 180 days before 10 May
        for key, typed, right, more in (
            ("birth_date", "2025-05-01", "2025-05-10", existing),
            ("father", "G9002-2311", "G9003-2311", existing),
            ("farmor", "G9004-2112", "G9003-2112", {}),
        ):
            with self.subTest(key):
                said = self.advice(**more, **{key: typed}, misread=key)
                self.assertEqual(said, self.advice(**more, **{key: right}))
                self.assertEqual(said[0], "foralder")
                self.assertNotEqual(self.advice(**more, **{key: typed}), said)
        # voided: no lookup finds it, so there is nothing to search with
        db.Individual.update(voided=True).where(db.Individual.number == "G9003-2112").execute()
        self.assertEqual(self.advice(farmor="G9004-2112", misread="farmor")[0], "oklart")

    def test_a_misread_box_of_close_kin_is_no_wrong_box(self):
        # the rabbit's mother is its father's mother too
        db.Breeding.update(mother=self.r["G9001-2211"]).where(db.Breeding.id == self.father.breeding_id).execute()
        self.litter("G9002", "G9001-2211", "G9004-1905", date(2024, 5, 1), [("G9002-2411", "male", "Bo")])
        self.assertEqual(self.advice(farmor="G9004-2112", misread="farmor")[0], "foralder")

    def test_castrated_some_day(self):
        buck = self.buck("G9001-2411")
        db.Individual.update(sex="eunuch").where(db.Individual.id == buck.id).execute()
        self.assertEqual(self.advice()[0], "oklart")
        db.Individual.update(castration_date=date(2025, 5, 1)).where(db.Individual.id == buck.id).execute()
        self.assertEqual(self.advice()[0], "foralder")

    def test_a_buck_the_user_may_not_read_is_not_named(self):
        buck = self.buck("G9002-2411", "Bo")
        moved = {"from_herd": self.h["G9002"], "herd": self.h["M9005"], "individual": buck}
        ht_row("TRANSFER", herd_tracking_date=date(2025, 5, 1), **moved)
        answer = self.answer(farfar="G9004-1905")
        text = "Kan vara fel far. En annan hane passar, men du kan inte se vilken här."
        self.assertEqual(answer["rows"]["farfar"]["advice"], {"kind": "foralder", "text": text})
        self.assertNotIn("G9002-2411", str(answer))
        self.buck("G9004-2411")
        text = "Kan vara fel far. G9004-2411 och 1 till har föräldrarna som står på intyget."
        self.assertEqual(self.advice(), ("foralder", text))

    def test_a_mother_is_looked_for_in_the_breeders_herd_only(self):
        typed = {"farfar": "G9003-2011", "morfar": "G9004-1905"}
        made = {}
        for day, number in enumerate(("G9001-2411", "G9002-2411"), 1):
            herd = number.split("-")[0]
            made[number] = self.litter(herd, "G9004-2112", "G9004-1905", date(2024, 5, day), [(number, "female", None)])
        text = (
            "Kan vara fel mor. G9001-2411 har föräldrarna som står på intyget. Numret på modern är ett tecken från "
            "G9001-2411."
        )
        self.assertEqual(self.advice("morfar", **typed), ("foralder", text))
        doe = made["G9001-2411"][0]
        sold = {"from_herd": self.h["G9001"], "herd": self.h["G9002"], "individual": doe}
        row = ht_row("TRANSFER", herd_tracking_date=date(2025, 1, 1), **sold)
        text = "Troligen ett skrivfel. Ingen annan hona i besättning G9001 med föräldrarna på intyget kan vara mor."
        self.assertEqual(self.advice("morfar", **typed), ("skrivfel", text))
        # sold between the mating and the birth, or bought pregnant: she stood in the herd
        db.HerdTracking.update(herd_tracking_date=date(2025, 5, 1)).where(db.HerdTracking.id == row.id).execute()
        self.assertEqual(self.advice("morfar", **typed)[0], "foralder")
        # there for some days in between only
        db.HerdTracking.update(herd_tracking_date=date(2025, 1, 1)).where(db.HerdTracking.id == row.id).execute()
        back = {"from_herd": self.h["G9002"], "herd": self.h["G9001"], "individual": doe}
        away = {"from_herd": self.h["G9001"], "herd": self.h["G9002"], "individual": doe}
        ht_row("TRANSFER", herd_tracking_date=date(2025, 4, 5), **back)
        left = ht_row("TRANSFER", herd_tracking_date=date(2025, 4, 14), **away)
        self.assertEqual(self.advice("morfar", **typed)[0], "foralder")
        # nobody knows where she stood
        db.HerdTracking.update(herd=None).where(db.HerdTracking.herd == self.h["G9001"].id).where(
            db.HerdTracking.individual == doe.id
        ).execute()
        self.assertEqual(self.advice("morfar", **typed)[0], "oklart")
        db.HerdTracking.update(herd=self.h["G9001"].id).where(db.HerdTracking.id == left.id).execute()
        db.Individual.update(castration_date=date(2025, 1, 1)).where(db.Individual.id == doe.id).execute()
        self.assertEqual(self.advice("morfar", **typed)[0], "skrivfel")
        db.Individual.update(castration_date=None).where(db.Individual.id == doe.id).execute()
        # dead before the birth
        db.Individual.update(death_date=date(2025, 5, 9)).where(db.Individual.id == doe.id).execute()
        self.assertEqual(self.advice("morfar", **typed)[0], "skrivfel")
        text = "Det går inte att avgöra om det är ett skrivfel eller fel mor. Kaninens besättning är inte känd."
        self.assertEqual(self.advice("morfar", **typed, paper_number=""), ("oklart", text))

    def test_a_rabbit_in_stamboken_has_the_advice_too(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [("G9001-2511", "female", "Testa")])
        existing = {"mode": "pappersintyg", "individual": "G9001-2511", "birth_date": ""}
        self.assertEqual(self.advice(**existing), ("skrivfel", self.NO_BUCK))
        self.buck("G9001-2411")
        self.assertEqual(self.advice(**existing)[0], "foralder")

    def test_the_buttons_offer_only_those_that_fit(self):
        self.buck("G9001-2411", born=date(2024, 12, 1))
        self.buck("G9002-2411")
        answer = self.answer(farfar="G9004-1905")
        self.assertEqual([c for c in answer["checks"] if "fill" in c], [])
        offered = answer["rows"]["father"]["suggested"]["rabbits"]  # #874: on the row itself
        self.assertEqual([r["number"] for r in offered], ["G9002-2411"])


class TestWhoTheParentMayBe(ReconcileTest):
    """
    #874: a father or mother the reading or the sender has wrong is suggested from what the rest of the paper says,
    never by the number alone, and never filled in. The father is G9003-2311 Max, with the brother G9003-2312 Mats; a
    buck of other parents, G9002-2311, is called Max too.
    """

    def setUp(self):
        super().setUp()
        self.raw = {
            "far": ancestor("G9003", "2331", "Max"),
            "farfar": ancestor("G9003", "2011"),
            "farmor": ancestor("G9003", "2112"),
            "mor": ancestor("G9001", "2211", "Mira"),
            "morfar": ancestor("G9004", "2011"),
            "mormor": ancestor("G9004", "2112"),
        }

    def suggested(self, role="father", raw=None, sender=None, **typed):
        """What the row says with the box empty, as the form sends it when nothing read was confirmed."""
        db.InboxDocument.update(
            interpretation_status="klar", interpretation={**self.raw, **(raw or {})}, transcription=sender
        ).where(db.InboxDocument.id == self.document.id).execute()
        empty = {key: "" for key in (role, *(("farfar", "farmor") if role == "father" else ("morfar", "mormor")))}
        self.rows = self.answer(**{**empty, **typed})["rows"]
        return self.rows[role].get("suggested")

    def texts_of(self, *args, **kwargs):
        found = self.suggested(*args, **kwargs)
        return found and ([r["text"] for r in found["rabbits"]], found["more"])

    def test_the_grandparents_and_the_name(self):
        row = self.suggested()
        text = "Troligen G9003-2311 Max. Farfar, farmor och namnet stämmer. Ett tecken i numret skiljer."
        asks = [{"number": "G9003-2331", "from": "photo"}]  # what taking it answers
        rabbit = {"number": "G9003-2311", "name": "Max", "text": text, "asks": asks}
        self.assertEqual(row, {"rabbits": [rabbit], "more": 0})
        self.assertEqual((self.rows["father"]["status"], self.rows["father"]["registry"]), ("ingen", None))
        self.assertNotIn("value", self.rows["father"])  # nothing to fill in by itself

    def test_two_digits_that_have_changed_places(self):
        text = "Troligen G9003-2311 Max. Farfar, farmor och namnet stämmer. Två siffror i numret har bytt plats."
        for read in ("3211", "2131"):
            with self.subTest(read):
                self.assertEqual(self.texts_of(raw={"far": ancestor("G9003", read, "Max")}), ([text], 0))

    def test_brothers_are_told_apart_only_by_the_name(self):
        unnamed = {"far": ancestor("G9003", "2331")}
        text = "Kan vara G9003-231{} {}. Farfar och farmor stämmer.{}"
        both = [text.format(1, "Max", " Ett tecken i numret skiljer."), text.format(2, "Mats", "")]
        self.assertEqual(self.texts_of(raw=unnamed), (both, 0))
        text = "Troligen G9003-2312 Mats. Farfar, farmor och namnet stämmer."  # though 2311 is nearer
        self.assertEqual(self.texts_of(raw={"far": ancestor("G9003", "2331", "Mats")}), ([text], 0))
        # the number read is the brother's, whom the name speaks against
        found = self.suggested(raw={"far": ancestor("G9003", "2312", "Max")})
        self.assertEqual([r["number"] for r in found["rabbits"]], ["G9003-2311"])
        # a name neither has: one that is not in Stamboken
        self.assertIsNone(self.suggested(raw={"far": ancestor("G9003", "2331", "Sixten")}))

    def test_a_kennel_name_does_not_make_two_brothers_alike(self):
        for number, name in (("G9003-2311", "Ekuddens Max"), ("G9003-2312", "Ekuddens Sam")):
            db.Individual.update(name=name).where(db.Individual.number == number).execute()
        found = self.suggested(raw={"far": ancestor("G9003", "2331", "Ekuddens Sam")})
        self.assertEqual([r["number"] for r in found["rabbits"]], ["G9003-2312"])

    def test_the_number_alone_is_never_enough(self):
        alone = {"farfar": ancestor(), "farmor": ancestor()}
        self.assertIsNone(self.suggested(raw={**alone, "far": ancestor("G9003", "2331")}))
        # the name, and a number nothing like it
        self.assertIsNone(self.suggested(raw={**alone, "far": ancestor("G9003", "1999", "Max")}))
        text = "Troligen G9003-2311 Max. Namnet stämmer. Ett tecken i numret skiljer."
        self.assertEqual(self.texts_of(raw={**alone, "far": ancestor("G9003", "2331", "Max")}), ([text], 0))

    def test_a_grandparent_that_is_another_speaks_against_it(self):
        one = {"farmor": ancestor()}
        text = "Troligen G9003-2311 Max. Farfar och namnet stämmer. Ett tecken i numret skiljer."
        self.assertEqual(self.texts_of(raw=one), ([text], 0))
        self.assertIsNone(self.suggested(raw={**one, "farfar": ancestor("G9001", "1999")}))
        # one character off may be misread too: neither for nor against
        text = "Troligen G9003-2311 Max. Farmor och namnet stämmer. Ett tecken i numret skiljer."
        self.assertEqual(self.texts_of(raw={"farfar": ancestor("G9003", "2017")}), ([text], 0))

    def test_what_the_sender_wrote_is_searched_alike(self):
        photo = {key: ancestor() for key in ("far", "farfar", "farmor")}
        sender = {key: self.raw[key] for key in photo}
        found = self.suggested(raw=photo, sender=sender)
        self.assertEqual([r["number"] for r in found["rabbits"]], ["G9003-2311"])
        # she has the father wrong, the photo the grandparents
        found = self.suggested(raw={"far": ancestor()}, sender={"far": self.raw["far"]})
        self.assertEqual([r["number"] for r in found["rabbits"]], ["G9003-2311"])

    def test_nothing_when_the_number_there_is_as_likely(self):
        self.assertIsNone(self.suggested(father="G9003-2311", farfar="G9003-2011", farmor="G9003-2112"))
        # read right, only not confirmed: "Ta inläst" is there
        self.assertIsNone(self.suggested(raw={"far": ancestor("G9003", "2311", "Max")}))
        self.assertIsNone(self.suggested(raw={"far": ancestor("G9003", "2312")}))

    def test_a_number_that_is_another_buck(self):
        """2101 for 2011 is mostly a rabbit too: the father typed is there, and his parents are not the paper's."""
        said = {"far": ancestor("G9002", "2311", "Max")}
        found = self.suggested(raw=said, father="G9002-2311", farfar="G9003-2011", farmor="G9003-2112")
        self.assertEqual([r["number"] for r in found["rabbits"]], ["G9003-2311"])
        self.assertEqual(self.rows["father"]["status"], "stammer")
        # the handler says both grandparents were misread: then the paper has the father's own
        answer = self.answer(father="G9002-2311", farfar="G9003-2011", farmor="G9003-2112", misread="farfar,farmor")
        self.assertNotIn("suggested", answer["rows"]["father"])

    def test_a_number_typed_that_neither_of_them_has(self):
        found = self.suggested(raw={"far": ancestor()}, father="G9003-2331")
        self.assertEqual([r["number"] for r in found["rabbits"]], ["G9003-2311", "G9003-2312"])
        # "Menar du" goes by the number alone: not beside a suggestion
        self.assertEqual(self.near({"rows": self.rows}, "father"), [])

    def test_one_that_cannot_be_the_father(self):
        for change in ({"sex": "female"}, {"death_date": date(2024, 1, 1)}, {"castration_date": date(2024, 1, 1)}):
            with self.subTest(change):
                was = {key: getattr(self.father, key) for key in change}
                db.Individual.update(**change).where(db.Individual.id == self.father.id).execute()
                self.assertIsNone(self.suggested())
                db.Individual.update(**was).where(db.Individual.id == self.father.id).execute()
        self.assertIsNone(self.suggested(birth_date=""))
        self.assertIsNone(self.suggested(birth_date="2023-06-01", paper_number="G9001-2311"))  # two months old

    def test_one_stamboken_knows_too_little_of_is_counted_and_not_named(self):
        db.Individual.update(sex=None).where(db.Individual.number == "G9003-2312").execute()
        texts, more = self.texts_of(raw={"far": ancestor("G9003", "2331")})
        self.assertEqual(more, 1)
        self.assertEqual(len(texts), 1)
        self.assertTrue(texts[0].startswith("Kan vara G9003-2311 Max."), texts)

    def test_at_most_three_and_the_rest_counted(self):
        brothers = [(f"G9003-234{i}", "male", None) for i in range(1, 4)]
        self.litter("G9003", "G9003-2112", "G9003-2011", date(2023, 8, 1), brothers, number=4)
        found = self.suggested(raw={"far": ancestor("G9003", "2341")})
        self.assertIsNone(found)  # it is one of them
        found = self.suggested(raw={"far": ancestor("G9003", "2349")})
        self.assertEqual([r["number"] for r in found["rabbits"]], ["G9003-2341", "G9003-2342", "G9003-2343"])
        self.assertEqual(found["more"], 2)

    def test_the_breeders_own_buck_is_first_and_said(self):
        mating = date(2025, 1, 1)
        brother = self.r["G9003-2312"]
        sold = {"from_herd": self.h["G9003"], "herd": self.h["G9001"], "individual": brother}
        ht_row("TRANSFER", herd_tracking_date=mating, **sold)
        found = self.suggested(raw={"far": ancestor("G9003", "1999")})
        self.assertEqual([r["number"] for r in found["rabbits"]], ["G9003-2312", "G9003-2311"])
        text = "Kan vara G9003-2312 Mats (uppfödarens besättning). Farfar och farmor stämmer."
        self.assertEqual(found["rabbits"][0]["text"], text)

    def test_the_mother_is_looked_for_in_the_breeders_herd(self):
        read = {"mor": ancestor("G9001", "2221", "Mira")}
        text = "Troligen G9001-2211 Mira. Morfar, mormor och namnet stämmer. Ett tecken i numret skiljer."
        self.assertEqual(self.texts_of("mother", raw=read), ([text], 0))
        self.assertIsNone(self.suggested("mother", raw=read, paper_number=""))  # the breeder is not known
        self.assertIsNone(self.suggested("mother", raw=read, paper_number="G9002-2511"))

    def test_a_box_with_the_parents_own_number_never_finds_the_rabbits_brother(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 5, 1), [("G9001-2411", "male", None)])
        shifted = {"far": ancestor("G9003", "2311"), "farfar": ancestor("G9003", "2311")}
        self.assertIsNone(self.suggested(raw={**shifted, "farmor": ancestor("G9001", "2211")}))

    def test_what_is_struck_through_or_of_the_other_genebank_is_not_searched(self):
        self.assertIsNone(self.suggested(raw={"overstruket": ["farfar", "far"]}))
        self.assertIsNone(self.suggested(raw={"far": ancestor("M9003", "2331"), "farmor": ancestor()}))

    def test_a_rabbit_the_user_may_not_read_is_counted_and_not_named(self):
        buck = self.r["G9003-2311"]
        moved = {"from_herd": self.h["G9003"], "herd": self.h["M9005"], "individual": buck}
        ht_row("TRANSFER", herd_tracking_date=date(2025, 5, 1), **moved)
        self.assertIsNone(self.suggested())  # Mats is not the name on the paper
        found = self.suggested(raw={"far": ancestor("G9003", "2331")})
        self.assertEqual(([r["number"] for r in found["rabbits"]], found["more"]), (["G9003-2312"], 1))
        self.assertNotIn("G9003-2311", str(self.rows["father"]))

    def name(self, number, name):
        db.Individual.update(name=name).where(db.Individual.number == number).execute()

    def test_the_number_read_stands_when_nothing_speaks_for_another(self):
        mine = {"far": ancestor("G9003", "2311", "Putte")}  # a pet name
        self.name("G9003-2312", None)
        self.assertIsNone(self.suggested(raw=mine))
        # his own parents are not in Stamboken, or one is misread: his brother is no likelier
        unnamed = {"far": ancestor("G9003", "2311")}
        for litter in (None, self.r["G9003-2311"].breeding):
            db.Individual.update(breeding=litter).where(db.Individual.number == "G9003-2311").execute()
            self.assertIsNone(self.suggested(raw=unnamed))
        other = self.litter("G9003", "G9003-2112", "G9003-2011", date(2021, 8, 1), [("G9003-2017", "male", "Ove")])
        self.litter(
            "G9003", "G9003-2112", other[0].number, date(2023, 9, 1), [("G9003-2391", "male", "Nisse")], number=5
        )
        self.assertIsNone(self.suggested(raw={**unnamed, "farfar": ancestor("G9003", "2017")}))

    def test_a_name_one_letter_off_is_not_the_name(self):
        self.name("G9003-2311", "Kalle")
        self.name("G9003-2312", "Palle")
        text = "Troligen G9003-2312 Palle. Farfar, farmor och namnet stämmer."
        self.assertEqual(self.texts_of(raw={"far": ancestor("G9003", "2331", "Palle")}), ([text], 0))
        self.name("G9003-2312", "Sixten")
        text = "Kan vara G9003-2311 Kalle. Farfar och farmor stämmer. Ett tecken i numret skiljer."
        self.assertEqual(self.texts_of(raw={"far": ancestor("G9003", "2331", "Palle")}), ([text], 0))

    def test_the_kennel_name_alone_is_not_the_name(self):
        alone = {"farfar": ancestor(), "farmor": ancestor()}
        for own, read, agrees in (
            ("Max von Ekudden", "von Ekudden", False),
            ("Ekuddens Max", "Ekuddens", False),
            ("Ekuddens Max", "Ekuddens Fran", False),
            ("Max 1", "Max 2", False),
            ("Max von Ekudden", "Max", True),
            ("Ekuddens Max", "max", True),
            ("Fran", "Fran", True),
        ):
            with self.subTest(own=own, read=read):
                self.name("G9003-2311", own)
                found = self.suggested(raw={**alone, "far": ancestor("G9003", "2331", read)})
                self.assertEqual(bool(found), agrees)

    def test_a_name_box_that_names_nobody_is_empty(self):
        for read in ("-", "?", "okänd", "Saknas"):
            with self.subTest(read):
                found = self.suggested(raw={"far": ancestor("G9003", "2331", read)})
                self.assertEqual([r["number"] for r in found["rabbits"]], ["G9003-2311", "G9003-2312"])

    def test_the_sender_and_the_photo_against_each_other(self):
        """Neither says farfar G9003-2011 and farmor G9003-2112; the box the handler fills in settles it."""
        raw, sender = {"farfar": ancestor("G9001", "1999")}, {"farmor": ancestor("G9001", "1998")}
        sender |= {"farfar": self.raw["farfar"]}
        self.assertIsNone(self.suggested(raw=raw, sender=sender))
        self.assertIsNone(self.suggested(raw=raw, sender=sender, farfar="G9003-2011"))
        found = self.suggested(raw=raw, sender=sender, farfar="G9003-2011", farmor="G9003-2112")
        self.assertEqual([r["number"] for r in found["rabbits"]], ["G9003-2311"])
        # picked, so that what the photo read is no longer said
        self.assertIsNone(self.suggested(sender=sender, farfar="G9001-1999", farmor="G9003-2112"))
        # two names
        named = {"far": ancestor("G9003", "2331", "Sixten")}
        self.assertIsNone(self.suggested(raw=named, sender={"far": self.raw["far"]}))

    def test_a_father_of_the_other_genebank_is_not_looked_for_in_this_one(self):
        alone = {"farfar": ancestor(), "farmor": ancestor()}
        foreign = {**alone, "far": ancestor("M9003", "2311", "Max")}
        self.assertIsNone(self.suggested(raw=foreign))
        self.assertIsNone(self.suggested(raw=foreign, father="M9003-2311"))

    def test_a_reading_that_is_being_done_again_is_not_used(self):
        self.assertIsNotNone(self.suggested())
        db.InboxDocument.update(interpretation_status="vantar").where(db.InboxDocument.id == self.document.id).execute()
        self.assertNotIn("suggested", self.answer(father="", farfar="", farmor="")["rows"]["father"])

    def test_garbage_in_the_stored_reading(self):
        for raw in ({"far": "Max", "farfar": 3}, {"far": {"genbanksnr": None, "namn": 7}}, {"overstruket": [[], 1]}):
            with self.subTest(raw):
                self.suggested(raw=raw)

    def test_a_rabbit_in_stamboken_has_its_parents_there(self):
        made = self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [("G9001-2511", "female", "Testa")])
        self.assertIsNone(self.suggested(mode="pappersintyg", individual=made[0].number))
