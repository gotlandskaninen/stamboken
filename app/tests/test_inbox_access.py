"""What leaves the queue is only what the handler may read, filtered when read (#808), also from a stored proposal."""

import json
from datetime import date
from types import SimpleNamespace
from unittest import mock

import utils.database as db
import utils.inbox_transcription as transcription
from utils.inbox import _rabbit_numbers, registered_rabbit
from utils.inbox_proposal import build_proposal
from utils.sale_request import _paper_number

from tests.ht_helpers import count_queries, ht_row
from tests.test_inbox_proposal import ancestor, reading
from tests.test_inbox_reconcile import ReconcileTest


def register_part(proposal):
    """The proposal as JSON without each field's `number`, which is the paper's own, written as the registry would."""
    fields = {key: {k: v for k, v in field.items() if k != "number"} for key, field in proposal["fields"].items()}
    return json.dumps({**proposal, "fields": fields})


class AccessTest(ReconcileTest):
    """A Gotland item; `hjalp` works Gotland only, `bada` both genebanks."""

    def setUp(self):
        super().setUp()
        gotland, mellerud = self.genebanks
        both = self.user("bada", ("helper", gotland.id), ("helper", mellerud.id))
        db.User.update(v2_prod_access=True).where(db.User.id == both.id).execute()
        self.both = db.User.get_by_id(both.id)

    def move(self, number):
        rabbit = db.Individual.get(db.Individual.number == number)
        ht_row(
            "TRANSFER",
            from_herd=rabbit.origin_herd,
            herd=self.h["M9005"],
            individual=rabbit,
            herd_tracking_date=date(2025, 8, 1),
        )

    def store(self, **changes):
        """The reading of the queue's document, its proposal stored before anything moved."""
        raw = reading(**changes)
        proposal = build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id)
        db.InboxDocument.update(interpretation=raw, interpretation_status="klar", proposal=proposal).where(
            db.InboxDocument.id == self.document.id
        ).execute()
        return proposal

    def got(self, username):
        self.login(username)
        response = self.client.get(f"/api/v2/inkorg/{self.queue_item.id}")
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return response.get_json()

    def document_for(self, username):
        return next(d for d in self.got(username)["documents"] if d["id"] == self.document.id)


class TestFilteredWhenRead(AccessTest):
    def test_a_stored_proposal_does_not_hand_out_a_parent_moved_since(self):
        self.store(mor=ancestor())
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5, number=1)
        self.store(mor=ancestor())
        self.move("G9001-2211")
        self.assertNotIn("G9001-2211", json.dumps(self.document_for("hjalp")))
        self.assertIn("G9001-2211", json.dumps(self.document_for("bada")["proposal"]))

    def test_a_handler_of_both_genebanks_gets_what_is_stored(self):
        stored = self.store()
        self.move("G9001-2211")
        self.assertEqual(self.document_for("bada")["proposal"], stored)

    def test_a_hidden_relative_does_not_empty_the_rest(self):
        self.store()
        self.move("G9003-2011")  # the father's father
        fields = self.document_for("hjalp")["proposal"]["fields"]
        self.assertEqual(fields["mother"]["value"], "G9001-2211")
        self.assertIsNone(fields["father"].get("value"))  # its father is written and may not be shown: not confirmed
        self.assertNotIn("G9003-2011", json.dumps(fields["farfar"].get("value")))
        self.assertNotIn("registry", fields["farfar"])

    def test_the_sender_s_stored_proposal_of_a_closed_item(self):
        written = {"genbanksnr": "G9001", "ar_kull_individ": "2524", "mor": ancestor("G9001", "2211")}
        stored = transcription.propose(written, self.queue_item)
        stored["checks"].append({"ok": None, "text": "G9001-2211"})
        db.InboxDocument.update(transcription=written, transcription_proposal=stored, done_at=date.today()).where(
            db.InboxDocument.id == self.document.id
        ).execute()
        self.move("G9001-2211")
        self.assertNotIn('"G9001-2211"', json.dumps(self.document_for("hjalp")["transcription_proposal"]))

    def test_the_answers_to_the_sender_are_asked_again(self):
        written = {"genbanksnr": "G9001", "ar_kull_individ": "2524"}
        written |= {"far": ancestor("G9003", "2311"), "farfar": ancestor("G9003", "2012")}
        db.InboxDocument.update(transcription={**written, "svar": {"farfar": "gammalt"}}).where(
            db.InboxDocument.id == self.document.id
        ).execute()
        self.move("G9003-2011")
        self.assertNotEqual(self.document_for("hjalp")["transcription"].get("svar", {}).get("farfar"), "gammalt")

    def test_a_report_photo_s_registered_rabbit(self):
        self.litter(
            "G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [("G9001-2511", "female", "T")], size=5, number=1
        )
        rabbit = db.Individual.get(db.Individual.number == "G9001-2511")
        db.InboxItem.update(kind="kontroll", ref_type="individual", ref_id=rabbit.id).where(
            db.InboxItem.id == self.queue_item.id
        ).execute()
        raw = reading(mor=ancestor("G9001", "2212"))
        proposal = build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, rabbit)
        db.InboxDocument.update(
            individual=rabbit, interpretation=raw, interpretation_status="klar", proposal=proposal
        ).where(db.InboxDocument.id == self.document.id).execute()
        self.move("G9001-2211")
        got = self.got("hjalp")
        self.assertNotIn("G9001-2211", json.dumps([got["registered"], got["documents"]]))
        self.assertEqual(got["registered"]["father"], "G9003-2311")

    def test_a_hidden_rabbit_s_number_is_neither_free_nor_another_s(self):
        self.litter(
            "G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [("G9001-2511", "female", "T")], size=5, number=1
        )
        self.store()
        self.move("G9001-2511")
        proposal = json.dumps(self.document_for("hjalp")["proposal"], ensure_ascii=False)
        self.assertIn("G9001-2511 finns redan i Stamboken", proposal)
        self.assertNotIn("individual", self.document_for("hjalp")["proposal"]["fields"])
        self.assertNotIn("Stamboken ger", proposal)

    def test_a_look_alike_of_a_hidden_parent_is_never_filled_in(self):
        twin = db.Individual.get(db.Individual.number == "G9001-2212")
        db.Individual.update(number="G9002-2211", name="Mira", breeding=self.r["G9001-2211"].breeding_id).where(
            db.Individual.id == twin.id
        ).execute()
        self.store()
        self.move("G9001-2211")
        got = register_part(self.document_for("hjalp")["proposal"])
        self.assertNotIn("G9002-2211", got)  # the number on the paper is the hidden rabbit's, not this one's
        self.assertNotIn('"G9001-2211"', got)

    def test_a_renumbered_hidden_parent_s_name_is_not_handed_out(self):
        self.store()
        db.Individual.update(number="G9001-2218").where(db.Individual.id == self.r["G9001-2211"].id).execute()
        self.move("G9001-2218")
        got = register_part(self.document_for("hjalp")["proposal"])
        self.assertNotIn('"G9001-2211"', got)
        self.assertNotIn("G9001-2218", got)

    def test_one_of_two_near_numbers_hidden_picks_neither(self):
        twin = db.Individual.get(db.Individual.number == "G9001-2212")
        db.Individual.update(number="G9002-2211").where(db.Individual.id == twin.id).execute()
        self.store(mor=ancestor("G9004", "2211"))
        db.Individual.update(number="G9005-2211").where(db.Individual.id == self.r["G9001-2211"].id).execute()
        self.move("G9005-2211")
        got = self.document_for("hjalp")["proposal"]
        self.assertIsNone(got["fields"].get("mother", {}).get("value"))
        self.assertNotIn("G9002-2211", json.dumps(got))

    def test_a_report_photo_s_hidden_litter(self):
        """A rabbit born in the other genebank that now lives here: its keeper's handler may not read its litter."""
        litter = db.Breeding.create(
            breeding_herd_id=self.h["M9005"], breed_date=date(2024, 4, 10), birth_date=date(2024, 5, 10)
        )
        rabbit = db.Individual.create(number="M9005-2411", origin_herd=self.h["M9005"], breeding=litter)
        ht_row(
            "TRANSFER",
            from_herd=rabbit.origin_herd,
            herd=self.h["G9001"],
            individual=rabbit,
            herd_tracking_date=date(2025, 8, 1),
        )
        db.InboxItem.update(kind="kontroll", ref_type="individual", ref_id=rabbit.id).where(
            db.InboxItem.id == self.queue_item.id
        ).execute()
        raw = reading(genbanksnr="M9005", ar_kull_individ="2411", fodelsedatum="240101")
        proposal = build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, rabbit)
        db.InboxDocument.update(
            individual=rabbit, interpretation=raw, interpretation_status="klar", proposal=proposal
        ).where(db.InboxDocument.id == self.document.id).execute()
        self.assertIn("2024-05-10", json.dumps(self.document_for("bada")["proposal"]))
        self.assertNotIn("2024-05-10", json.dumps(self.document_for("hjalp")["proposal"]))

    def test_no_answer_is_made_up_for_the_sender(self):
        written = {"genbanksnr": "G9001", "ar_kull_individ": "2524", "far": ancestor("G9003", "2311")}
        written |= {"farfar": ancestor("G9003", "2011")}
        db.InboxDocument.update(transcription={**written, "svar": {"mor": "saknas"}}).where(
            db.InboxDocument.id == self.document.id
        ).execute()
        self.move("G9003-2011")
        self.assertNotIn("farfar", self.document_for("hjalp")["transcription"].get("svar", {}))

    def test_a_proposal_that_cannot_be_built_leaves_what_the_photo_shows(self):
        self.store()
        with mock.patch("utils.inbox.build_proposal", side_effect=ValueError("boom")):
            proposal = self.document_for("hjalp")["proposal"]
        self.assertEqual(proposal["checks"], [])
        self.assertNotIn("value", proposal["fields"]["mother"])


class TestAHiddenNumberStops(AccessTest):
    """A written number that may not be shown is not an empty box: the branch is not confirmed."""

    def built(self, typed=False, **changes):
        reader = SimpleNamespace(accessible_genebanks={self.genebanks[0].id}, is_admin=False, is_manager=[])
        args = (reading(**changes), self.genebanks[0].id, self.h["G9001"].id)
        return build_proposal(*args, typed=typed, viewer=reader)

    def test_a_grandparent(self):
        self.move("G9004-2011")  # someone else's number, moved out of sight, written as the father's mother
        for typed in (False, True):
            fields = self.built(typed, farmor=ancestor("G9004", "2011"))["fields"]
            self.assertNotEqual(fields["father"]["source"], "läst", typed)
            self.assertIsNone(fields["farfar"].get("value"))

    def test_the_parent_of_a_registered_rabbit(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [("G9001-2511", "female", "Bus")])
        self.move("G9004-2011")
        mor, far = ancestor("G9001", "2211"), ancestor("G9004", "2011")
        raw = {"ar_kull_individ": "2511", "namn": "Bus", "kon": "Hona", "mor": mor, "far": far}
        checks = [c["text"] for c in self.built(**raw)["checks"]]
        self.assertNotIn("Föräldrarna på intyget stämmer med registret.", checks)


class TestNoCurrentHerd(AccessTest):
    def herdless(self, number):
        rabbit = db.Individual.get(db.Individual.number == number)
        ht_row(
            "TRANSFER",
            from_herd=rabbit.origin_herd,
            herd=None,
            individual=rabbit,
            herd_tracking_date=date(2025, 8, 1),
        )
        return db.Individual.get_by_id(rabbit.id)

    def test_it_is_seen_as_in_its_herd_of_origin(self):
        rabbit = self.herdless("G9001-2211")
        self.queue_item.kind, self.queue_item.ref_type = "kontroll", "individual"
        self.queue_item.ref_id = rabbit.id
        reader = self.both
        self.assertEqual(registered_rabbit(self.queue_item, reader)["paper_number"], "G9001-2211")

    def test_a_number_named_in_a_mail(self):
        self.herdless("G9001-2211")
        self.queue_item.kind, self.queue_item.message = "mail", "Gäller G9001-2211"
        reader = self.both
        self.assertEqual(_rabbit_numbers(self.queue_item, [], reader), ["G9001-2211"])


class TestMoreWhenRead(AccessTest):
    def test_a_report_photo_that_is_done_is_not_built_again(self):
        rabbit = db.Individual.get(db.Individual.number == "G9001-2211")
        self.queue_item.kind, self.queue_item.ref_type, self.queue_item.ref_id = "kontroll", "individual", rabbit.id
        self.queue_item.save()
        self.store()
        db.InboxDocument.update(individual=rabbit, done_at=date.today()).where(
            db.InboxDocument.id == self.document.id
        ).execute()
        self.assertEqual(self.document_for("hjalp")["proposal"]["checks"], [])

    def test_litters_are_cut_in_the_query(self):
        for number in range(1, 9):
            self.litter("G9001", "G9001-2211", "G9003-2311", date(2016 + number, 5, 10), [], size=3, number=number)
        reader = SimpleNamespace(accessible_genebanks={self.genebanks[0].id}, is_admin=False, is_manager=[])

        def built():
            raw = reading(far=ancestor("G9003", "2999"), fodelsedatum="")
            return build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, viewer=reader)

        with count_queries() as eight:
            listed = built()
        self.assertEqual(sum(c["text"].startswith("Kull i Stamboken") for c in listed["checks"]), 5)
        for number in range(9, 16):
            self.litter("G9001", "G9001-2211", "G9003-2311", date(2000 + number, 5, 10), [], size=3, number=number)
        with count_queries() as fifteen:
            built()
        self.assertEqual(eight["n"], fifteen["n"])


class TestSaleReadsThePaperNumber(AccessTest):
    def test_registered_after_the_reading(self):
        document = SimpleNamespace(proposal={"fields": {"paper_number": {"source": "läst", "read": "G9001 2211"}}})
        request = SimpleNamespace(individual=SimpleNamespace(number="G9001-2211"))
        self.assertEqual(_paper_number(document, request), "G9001-2211")
