"""What leaves the queue is only what the handler may read, filtered when read (#808), also from a stored proposal."""

import json
from datetime import date

import utils.database as db
import utils.inbox_transcription as transcription
from utils.inbox_proposal import build_proposal

from tests.ht_helpers import ht_row
from tests.test_inbox_proposal import ancestor, reading
from tests.test_inbox_reconcile import ReconcileTest


class AccessTest(ReconcileTest):
    """A Gotland item; `hjalp` works Gotland only, `bada` both genebanks."""

    def setUp(self):
        super().setUp()
        gotland, mellerud = self.genebanks
        both = self.user("bada", ("helper", gotland.id), ("helper", mellerud.id))
        db.User.update(v2_prod_access=True).where(db.User.id == both.id).execute()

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
        self.assertEqual(fields["father"]["value"], "G9003-2311")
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
        written = {"genbanksnr": "G9001", "ar_kull_individ": "2524", "far": ancestor("G9003", "2311"), "farfar": ancestor("G9003", "2012")}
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
        self.assertNotIn("Stamboken ger", proposal)

    def test_a_look_alike_of_a_hidden_parent_is_never_filled_in(self):
        twin = db.Individual.get(db.Individual.number == "G9001-2212")
        db.Individual.update(number="G9002-2211", name="Mira", breeding=self.r["G9001-2211"].breeding_id).where(
            db.Individual.id == twin.id
        ).execute()
        self.store()
        self.move("G9001-2211")
        self.assertNotIn("G9002-2211", json.dumps(self.document_for("hjalp")["proposal"]))
