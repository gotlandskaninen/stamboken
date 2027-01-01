"""Undo, correct and preview a registration through its original inbox document (#429)."""

import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import utils.database as db
from utils import inbox

from tests.inbox_fixtures import QUALITY, encoded, photo
from tests.test_inbox_grant import NEW_RABBIT, GrantTest
from tests.test_renumber_assets import FakeS3


class TestInboxRegistration(GrantTest):
    def setUp(self):
        super().setUp()
        self.login("hjalp")

    def registered(self, *, count=1, **fields):
        item = self.item(documents=count)
        inbox.take(item, self.helper, over=False)
        doc = item.documents.order_by(db.InboxDocument.id).first()
        original = Path(self.stored(doc))
        original.parent.mkdir(parents=True, exist_ok=True)
        original.write_bytes(encoded(photo()))
        body = {**NEW_RABBIT, **fields}
        response = self.save(item, doc, **body)
        self.assertEqual(response.status_code, 201, response.get_json())
        rabbit = db.Individual.get_by_id(response.get_json()["individual"]["id"])
        return item, doc, rabbit

    def act(self, item, doc, verb, **body):
        return self.client.post(f"/api/inkorg/{item.id}/dokument/{doc.id}/{verb}", json=body)

    def again(self, item, doc, **body):
        """Save a released document as the page does: naming the undo it shows (#803)."""
        response = self.client.get(f"/api/v2/inkorg/{item.id}")
        document = next(d for d in response.get_json()["documents"] if d["id"] == doc.id)
        return self.save(item, doc, seen_undo=document["registration_undone"]["id"], **body)

    def shown(self, item, doc):
        response = self.client.get(f"/api/v2/inkorg/{item.id}")
        self.assertEqual(response.status_code, 200, response.get_json())
        saved = next(d for d in response.get_json()["documents"] if d["id"] == doc.id)
        return saved["registration"]["values"]

    def mask(self, item, doc):
        original = Path(self.stored(doc))
        original.parent.mkdir(parents=True, exist_ok=True)
        original.write_bytes(encoded(photo()))
        response = self.post(
            f"/{item.id}/dokument/{doc.id}/maskning",
            rotation=0,
            mask_rects=[],
            no_personal_data=True,
            matches_registry=True,
        )
        self.assertEqual(response.status_code, 200, response.get_json())
        # #599: the masking leaves the item open; the tests below start from the closed item
        if (
            self.reload(item).state == "tagen"
            and not item.documents.where(db.InboxDocument.done_at.is_null(True)).exists()
        ):
            closed = self.post(f"/{item.id}/lage", state="klar")
            self.assertEqual(closed.status_code, 200, closed.get_json())

    def test_handler_previews_a_full_litter_then_corrects_and_undoes_from_the_closed_item(self):
        item, doc, rabbit = self.registered(litter_size=1, litter_size6w=1)
        self.mask(item, doc)
        self.assertEqual(self.reload(item).state, "klar")
        self.assertFalse(self.helper.owns_herd_of(rabbit.origin_herd))
        shown = self.shown(item, doc)
        body = {"individual_id": rabbit.id, "shown": shown, "values": {**shown, "sex": "male"}}
        events = item.events.count()
        trial = self.act(item, doc, "provratta", **body)
        self.assertEqual(trial.status_code, 200, trial.get_json())
        self.assertFalse(trial.get_json()["refused"], trial.get_json())
        self.assertTrue(trial.get_json()["plan"])
        self.assertEqual((self.reload(item).state, item.events.count()), ("klar", events))
        self.assertEqual(db.Individual.get_by_id(rabbit.id).sex, "female")
        self.assertIsNotNone(db.InboxDocument.get_by_id(doc.id).verified_at)
        saved = self.act(item, doc, "ratta", **body)
        self.assertEqual(saved.status_code, 200, saved.get_json())
        self.assertEqual(db.Individual.get_by_id(rabbit.id).sex, "male")
        self.assertIsNone(db.InboxDocument.get_by_id(doc.id).verified_at)
        self.assertEqual(self.reload(item).state, "klar")
        changes = [e.detail["to"] for e in item.events.order_by(db.InboxEvent.id) if e.kind == "lage"]
        self.assertEqual(changes[-2:], ["tagen", "klar"])
        result = self.act(item, doc, "angra", individual_id=rabbit.id, number=rabbit.number)
        self.assertEqual(result.status_code, 200, result.get_json())
        self.assertTrue(result.get_json()["litter_deleted"])
        self.assertFalse(db.Breeding.select().where(db.Breeding.id == rabbit.breeding_id).exists())
        self.assertEqual((self.reload(item).state, self.reload(item).assigned_to_id), ("tagen", self.helper.id))
        document = db.InboxDocument.get_by_id(doc.id)
        self.assertEqual((document.individual_id, document.done_at, document.public_path), (None, None, None))
        self.assertEqual(item.events.where(db.InboxEvent.kind == "registrering_angrad").count(), 1)
        for command in ("CorrectRegistration", "UndoRegistration"):
            operation = db.IndividualCommand.get(individual=rabbit.id, command=command)
            trace = db.InboxOperation.get(operation_id=operation.operation_id)
            self.assertEqual((trace.document_id, trace.user_id), (doc.id, self.helper.id))

    def test_undo_preserves_the_only_copy_after_the_original_was_erased(self):
        item, doc, rabbit = self.registered()
        self.mask(item, doc)
        self.login("man")
        erased = self.post(f"/{item.id}/dokument/{doc.id}/radera-original")
        self.assertEqual(erased.status_code, 200, erased.get_json())
        self.login("hjalp")
        document = db.InboxDocument.get_by_id(doc.id)
        copy = Path(inbox.private_path(document.public_path))
        contents = copy.read_bytes()
        events = item.events.count()
        refused = self.act(item, doc, "angra", individual_id=rabbit.id, number=rabbit.number)
        self.assertEqual(refused.status_code, 409, refused.get_json())
        self.assertEqual(self.reload(item).state, "klar")
        self.assertEqual(item.events.count(), events)
        self.assertEqual(db.Individual.get_by_id(rabbit.id).number, rabbit.number)
        saved = db.InboxDocument.get_by_id(doc.id)
        self.assertEqual(
            (saved.individual_id, saved.public_path, saved.done_at), (rabbit.id, document.public_path, document.done_at)
        )
        self.assertEqual(copy.read_bytes(), contents)

    def undo_on_rabbit_page(self, rabbit):
        self.login("owner")
        response = self.client.post(f"/api/v2/individual/{rabbit.id}/undo-registration", json={"number": rabbit.number})
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertNotIn("copies", response.get_json())
        self.login("hjalp")

    def case(self, item):
        response = self.client.get(f"/api/v2/inkorg/{item.id}")
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def test_undo_on_the_rabbit_page_reopens_the_case_and_the_document_is_saved_again(self):  # #803
        item, doc, rabbit = self.registered()
        self.mask(item, doc)
        copy = Path(inbox.private_path(db.InboxDocument.get_by_id(doc.id).public_path))
        birth = db.HerdTracking.get(db.HerdTracking.individual == rabbit.id)  # as a sale voided since would be left
        db.InboxDocument.update(herd_tracking_id=birth.id).where(db.InboxDocument.id == doc.id).execute()
        self.undo_on_rabbit_page(rabbit)
        self.assertFalse(copy.exists())
        case = self.case(item)
        self.assertEqual(case["state"], "tagen")
        (document,) = case["documents"]
        self.assertEqual((document["status"], document["individual"], document["has_copy"]), ("ny", None, False))
        self.assertEqual(document["registration_undone"]["by"]["id"], self.owner.id)
        self.assertTrue(document["registration_undone"]["at"])
        self.assertNotIn("VOID-", json.dumps(case))
        notices = db.Notice.select().where(db.Notice.kind == "registrering_angrad")
        self.assertEqual([(n.user_id, n.item_id) for n in notices], [(self.helper.id, item.id)])
        again = self.again(item, doc, **NEW_RABBIT)
        self.assertEqual(again.status_code, 201, again.get_json())
        self.assertIsNone(self.case(item)["documents"][0]["registration_undone"])

    def test_a_released_document_that_is_dismissed_says_so_and_no_number_is_mailed(self):  # #803
        item, doc, rabbit = self.registered(count=2)
        self.mask(item, doc)
        self.undo_on_rabbit_page(rabbit)
        dismissed = self.client.patch(f"/api/v2/inkorg/{item.id}/dokument/{doc.id}", json={"dismissed": True})
        self.assertEqual(dismissed.status_code, 200, dismissed.get_json())
        document = next(d for d in self.case(item)["documents"] if d["id"] == doc.id)
        self.assertEqual((document["status"], document["registration_undone"]), ("avfardad", None))

    def test_the_done_mail_names_no_undone_registration(self):  # #803
        item, doc, rabbit = self.registered()
        self.mask(item, doc)
        self.login("man")
        self.post(f"/{item.id}/dokument/{doc.id}/radera-original")
        self.undo_on_rabbit_page(rabbit)  # the document keeps its link
        self.assertEqual(inbox._item_done_mail({"item_id": item.id})["numbers"], [])

    def test_an_uncopied_document_with_no_original_is_finished_by_dismissing_it(self):  # #803
        item, doc, rabbit = self.registered()
        self.login("man")
        erased = self.post(f"/{item.id}/dokument/{doc.id}/radera-original")
        self.assertEqual(erased.status_code, 200, erased.get_json())
        self.undo_on_rabbit_page(rabbit)
        dismissed = self.client.patch(f"/api/v2/inkorg/{item.id}/dokument/{doc.id}", json={"dismissed": True})
        self.assertEqual(dismissed.status_code, 200, dismissed.get_json())
        case = self.case(item)
        self.assertEqual(case["state"], "klar")
        self.assertNotIn("VOID-", json.dumps(case))

    def test_undo_on_the_rabbit_page_after_the_original_was_erased_keeps_the_copy_and_the_case(self):  # #803
        item, doc, rabbit = self.registered()
        self.mask(item, doc)
        self.login("man")
        erased = self.post(f"/{item.id}/dokument/{doc.id}/radera-original")
        self.assertEqual(erased.status_code, 200, erased.get_json())
        copy = Path(inbox.private_path(db.InboxDocument.get_by_id(doc.id).public_path))
        self.undo_on_rabbit_page(rabbit)
        self.assertTrue(copy.exists())
        case = self.case(item)
        self.assertEqual(case["state"], "klar")
        (document,) = case["documents"]
        self.assertEqual((document["individual"], document["has_original"]), (None, False))
        self.assertEqual(document["registration_undone"]["by"]["id"], self.owner.id)
        self.assertNotIn("VOID-", json.dumps(case))
        self.assertFalse(db.Notice.select().where(db.Notice.kind == "registrering_angrad").exists())

    def test_a_save_from_before_the_undo_is_refused(self):  # #803
        item, doc, rabbit = self.registered()
        self.undo_on_rabbit_page(rabbit)
        late = self.save(item, doc, **NEW_RABBIT)
        self.assertEqual(late.status_code, 409, late.get_json())
        self.assertIn("ångrats", late.get_json()["detail"])
        self.assertIsNone(db.InboxDocument.get_by_id(doc.id).individual_id)

    def test_a_released_document_whose_original_went_since_is_not_saved(self):  # #803
        item, doc, rabbit = self.registered()
        self.undo_on_rabbit_page(rabbit)
        Path(self.stored(doc)).unlink()
        refused = self.again(item, doc, **NEW_RABBIT)
        self.assertEqual(refused.status_code, 409, refused.get_json())
        self.assertIn("gallrat", refused.get_json()["detail"])

    def test_a_masking_from_before_the_undo_does_not_touch_the_new_rabbit(self):  # #803
        item, doc, first = self.registered()
        self.undo_on_rabbit_page(first)
        self.assertEqual(self.again(item, doc, **NEW_RABBIT).status_code, 201)
        path = f"/{item.id}/dokument/{doc.id}/maskning"
        mask = {"rotation": 0, "mask_rects": [], "no_personal_data": True}
        for stale in ({"matches_registry": False, "seen_individual_id": first.id}, {"matches_registry": True}):
            refused = self.post(path, **mask, **stale)
            self.assertEqual(refused.status_code, 409, refused.get_json())
        self.assertIsNone(db.InboxDocument.get_by_id(doc.id).done_at)

    def test_a_handler_who_lost_the_role_is_neither_kept_nor_told(self):  # #803
        item, doc, rabbit = self.registered()
        self.mask(item, doc)
        self.helper.remove_role("helper", self.genebanks[0].id)
        self.login("owner")
        response = self.client.post(f"/api/v2/individual/{rabbit.id}/undo-registration", json={"number": rabbit.number})
        self.assertEqual(response.status_code, 200, response.get_json())
        case = self.reload(item)
        self.assertEqual((case.state, case.assigned_to_id, case.assigned_at), ("ny", None, None))
        self.assertFalse(db.Notice.select().where(db.Notice.kind == "registrering_angrad").exists())

    def test_a_report_photo_read_before_the_undo_is_rebuilt_for_no_reader_beside_it(self):  # #803, #814
        item, doc, rabbit = self.registered()
        item.kind, item.ref_type, item.ref_id = "kontroll", "individual", rabbit.id
        item.save()
        db.InboxDocument.update(
            done_at=None, interpretation_status="klar", interpretation={"namn": "Testa"}, proposal={"fields": {}}
        ).where(db.InboxDocument.id == doc.id).execute()
        self.undo_on_rabbit_page(rabbit)
        self.assertNotIn("VOID-", json.dumps(self.case(item)))

    def test_second_document_waits_while_the_first_is_corrected_and_can_be_registered_again(self):
        item, doc, rabbit = self.registered(count=2)
        self.mask(item, doc)
        shown = self.shown(item, doc)
        result = self.act(item, doc, "ratta", individual_id=rabbit.id, shown=shown, values={**shown, "name": "Ny"})
        self.assertEqual(result.status_code, 200, result.get_json())
        self.assertEqual(self.reload(item).state, "tagen")
        undone = self.act(item, doc, "angra", individual_id=rabbit.id, number=rabbit.number)
        self.assertEqual(undone.status_code, 200, undone.get_json())
        again = self.again(item, doc, **NEW_RABBIT)
        self.assertEqual(again.status_code, 201, again.get_json())
        self.assertNotEqual(again.get_json()["individual"]["id"], rabbit.id)
        self.assertFalse(again.get_json()["document"]["has_copy"])
        stale = self.act(item, doc, "angra", individual_id=rabbit.id, number=rabbit.number)
        self.assertEqual(stale.status_code, 409, stale.get_json())
        self.assertEqual(self.reload(item).state, "tagen")

    def test_masking_compares_the_rabbit_shown_before_the_document_was_reused(self):
        item, doc, first = self.registered()
        path = f"/{item.id}/dokument/{doc.id}/maskning"
        mask = {"rotation": 0, "mask_rects": [], "no_personal_data": True, "matches_registry": True}
        undone = self.act(item, doc, "angra", individual_id=first.id, number=first.number)
        self.assertEqual(undone.status_code, 200, undone.get_json())
        again = self.again(item, doc, **NEW_RABBIT)
        self.assertEqual(again.status_code, 201, again.get_json())
        second = again.get_json()["individual"]
        self.assertEqual(second["number"], first.number)
        self.assertNotEqual(second["id"], first.id)
        self.assertNotIn("seen_correction", again.get_json()["document"])

        for stale in ({"seen_individual_id": first.id}, {}):
            refused = self.post(path, **mask, **stale)
            self.assertEqual(refused.status_code, 409, refused.get_json())
            saved = db.InboxDocument.get_by_id(doc.id)
            self.assertEqual((saved.individual_id, saved.verified_at, saved.done_at), (second["id"], None, None))
        detail = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["documents"][0]
        fresh = self.post(path, **mask, seen_individual_id=detail["individual_id"])
        self.assertEqual(fresh.status_code, 200, fresh.get_json())
        self.assertIsNotNone(db.InboxDocument.get_by_id(doc.id).verified_at)

    def test_manager_who_also_helps_must_give_a_reason_for_both_document_commands(self):
        self.helper.add_role("manager", self.genebanks[0].id)
        item, doc, rabbit = self.registered()
        self.assertFalse(self.helper.owns_herd_of(rabbit.origin_herd))
        shown = self.shown(item, doc)
        for verb, command, reason, body in (
            ("ratta", "CorrectRegistration", "Fel namn", {"shown": shown, "values": {**shown, "name": "Ny"}}),
            ("angra", "UndoRegistration", "Fel kanin", {"number": rabbit.number}),
        ):
            refused = self.act(item, doc, verb, individual_id=rabbit.id, **body)
            self.assertEqual(refused.status_code, 400, refused.get_json())
            self.assertEqual(refused.get_json()["detail"], "Ange en anledning.")
            accepted = self.act(item, doc, verb, individual_id=rabbit.id, reason=reason, **body)
            self.assertEqual(accepted.status_code, 200, accepted.get_json())
            recorded = db.IndividualCommand.get(individual=rabbit, command=command)
            self.assertEqual((recorded.actor_id, recorded.reason), (self.helper.id, reason))

    def test_a_taken_over_item_and_another_handlers_registration_are_refused(self):
        item, doc, rabbit = self.registered()
        shown = self.shown(item, doc)
        h2 = self.user("h2", ("helper", self.genebanks[0].id))
        db.User.update(v2_prod_access=True).where(db.User.id == h2.id).execute()
        inbox.take(self.reload(item), h2, over=True)
        self.login("h2")
        self.mask(item, doc)
        for handler in ("hjalp", "h2"):
            self.login(handler)
            events = item.events.count()
            for verb, body in (("angra", {"number": rabbit.number}), ("ratta", {"shown": shown, "values": shown})):
                response = self.act(item, doc, verb, individual_id=rabbit.id, **body)
                self.assertEqual(response.status_code, 403, response.get_json())
            self.assertEqual((self.reload(item).state, self.reload(item).assigned_to_id), ("klar", h2.id))
            self.assertEqual(item.events.count(), events)

    def test_handler_window_runs_from_first_registration(self):
        item, doc, rabbit = self.registered()
        shown = self.shown(item, doc)
        db.IndividualCommand.update(created_at=datetime.now(timezone.utc) - timedelta(days=8)).where(
            db.IndividualCommand.individual == rabbit.id, db.IndividualCommand.command == "RegisterRabbit"
        ).execute()
        for verb, body in (("angra", {"number": rabbit.number}), ("ratta", {"shown": shown, "values": shown})):
            response = self.act(item, doc, verb, individual_id=rabbit.id, **body)
            self.assertEqual(response.status_code, 403, response.get_json())
            self.assertEqual(response.get_json()["title"], "window_closed")
        self.assertFalse(db.Individual.get_by_id(rabbit.id).voided)

    def test_a_second_document_of_the_same_rabbit_cannot_change_its_registration(self):
        item, doc, rabbit = self.registered(count=2)
        other = item.documents.where(db.InboxDocument.id != doc.id).get()
        linked = self.save(
            item,
            other,
            action="pappersintyg",
            individual=rabbit.number,
            paper_number=rabbit.number,
            paper_certificate=rabbit.certificate,
        )
        self.assertEqual(linked.status_code, 200, linked.get_json())
        shown = self.shown(item, doc)
        events = item.events.count()
        for verb in ("angra", "ratta", "provratta"):
            result = self.act(
                item,
                other,
                verb,
                individual_id=rabbit.id,
                number=rabbit.number,
                shown=shown,
                values={**shown, "sex": "male"},
            )
            if verb == "provratta":
                self.assertEqual(result.status_code, 200, result.get_json())
                self.assertTrue(result.get_json()["refused"])
            else:
                self.assertEqual(result.status_code, 403, result.get_json())
        self.assertEqual(item.events.count(), events)
        self.assertEqual(self.reload(item).state, "tagen")
        self.assertEqual(db.Individual.get_by_id(rabbit.id).sex, "female")

    def test_paper_count_mismatch_rolls_back_trial_and_save(self):
        item, doc, rabbit = self.registered()
        self.mask(item, doc)
        target = db.Breeding.create(
            breeding_herd_id=self.herds[0], birth_date=date(2025, 8, 1), litter_number=2, litter_size=5, litter_size6w=5
        )
        shown = self.shown(item, doc)
        body = {
            "individual_id": rabbit.id,
            "shown": shown,
            "values": {**shown, "breeding_id": target.id, "paper_number": "G1-2521"},
        }
        for verb, expected in (("provratta", 200), ("ratta", 400)):
            response = self.act(item, doc, verb, **body)
            self.assertEqual(response.status_code, expected, response.get_json())
            answer = response.get_json()
            detail = answer["problem"]["detail"] if verb == "provratta" else answer["detail"]
            self.assertEqual(detail, "Kullen har 5 levande efter 6 veckor i Stamboken.")
            self.assertEqual(self.reload(item).state, "klar")
            self.assertEqual(db.Individual.get_by_id(rabbit.id).breeding_id, rabbit.breeding_id)
            self.assertIsNotNone(db.InboxDocument.get_by_id(doc.id).verified_at)

    def test_corrected_transcription_applies_only_to_the_document_read_again(self):
        item, doc, rabbit = self.registered(count=2)
        other = item.documents.where(db.InboxDocument.id != doc.id).get()
        linked = self.save(
            item,
            other,
            action="pappersintyg",
            individual=rabbit.number,
            paper_number=rabbit.number,
            paper_certificate=rabbit.certificate,
        )
        self.assertEqual(linked.status_code, 200, linked.get_json())
        self.mask(item, doc)
        shown = self.shown(item, doc)
        saved = self.act(
            item,
            doc,
            "ratta",
            individual_id=rabbit.id,
            shown=shown,
            values={**shown, "paper_certificate": "610002", "sex": "male"},
        )
        self.assertEqual(saved.status_code, 200, saved.get_json())
        corrected = db.InboxDocument.get_by_id(doc.id)
        self.assertEqual((corrected.saved_certificate, corrected.verified_at), ("610002", None))
        self.assertEqual(db.InboxDocument.get_by_id(other.id).saved_certificate, rabbit.certificate)
        body = {"rotation": 0, "mask_rects": [], "no_personal_data": True, "matches_registry": True}
        path = f"/{item.id}/dokument/{doc.id}/maskning"
        stale = self.post(path, **body)
        self.assertEqual(stale.status_code, 409, stale.get_json())
        fresh = self.post(path, **body, seen_correction=saved.get_json()["document"]["seen_correction"])
        self.assertEqual(fresh.status_code, 200, fresh.get_json())

    def test_a_date_is_never_corrected_in_as_the_certificate_number(self):  # #600
        item, doc, rabbit = self.registered()
        shown = self.shown(item, doc)
        for verb in ("provratta", "ratta"):
            values = {**shown, "paper_certificate": "2025-03-08"}
            answer = self.act(item, doc, verb, individual_id=rabbit.id, shown=shown, values=values).get_json()
            detail = answer["problem"]["detail"] if verb == "provratta" else answer["detail"]
            self.assertEqual(detail, "Ser inte ut som ett intygsnummer.", verb)
        self.assertEqual(db.Individual.get_by_id(rabbit.id).certificate, rabbit.certificate)
        # A number of an older form that stays as it is does not stop another correction.
        db.Individual.update(certificate="SC-7").where(db.Individual.id == rabbit.id).execute()
        shown = self.shown(item, doc)
        values = {**shown, "name": "Ny", "paper_certificate": " SC-7 "}  # as the stored, spaces around
        saved = self.act(item, doc, "ratta", individual_id=rabbit.id, shown=shown, values=values)
        self.assertEqual(saved.status_code, 200, saved.get_json())
        self.assertEqual(db.Individual.get_by_id(rabbit.id).certificate, "SC-7")

    def test_herd_undo_notes_the_source_and_all_three_photo_states(self):
        source, doc, rabbit = self.registered()
        self.mask(source, doc)
        photos = []
        for state in ("unchecked", "checked", "done"):
            item = self.item()
            item.kind, item.ref_type, item.ref_id = "kontroll", "individual", rabbit.id
            item.save()
            inbox.take(item, self.helper, over=False)
            d = item.documents.get()
            inbox.saved(item, d, self.helper, rabbit, "ny_kanin", rabbit.number)
            self.assertEqual(d.quality, QUALITY)
            if state != "unchecked":
                inbox.check_report_photo(item, d, self.helper, "stammer")
            if state == "done":
                self.mask(item, d)
            photos.append((item, d, self.reload(item).state))
        self.login("owner")
        result = self.client.post(f"/api/v2/individual/{rabbit.id}/undo-registration", json={"number": rabbit.number})
        self.assertEqual(result.status_code, 200, result.get_json())
        source_detail = {"individual": rabbit.id, "documents": [doc.id]}
        for item, document, state in [(source, doc, "tagen"), *photos]:
            self.assertEqual(self.reload(item).state, state)
            kept = None if item == source else rabbit.id  # a report photo keeps its link
            self.assertEqual(db.InboxDocument.get_by_id(document.id).individual_id, kept)
            events = item.events.where(db.InboxEvent.kind == "registrering_angrad")
            detail = source_detail if item == source else {"individual": rabbit.id}
            self.assertEqual([(e.user_id, e.detail) for e in events], [(self.owner.id, detail)])
            self.assertEqual(inbox.report_checks([item.id]), {})

    def test_revoked_digital_number_is_refused_even_on_an_unmarked_document(self):
        item, doc, rabbit = self.registered()
        db.Individual.update(digital_certificate=9001, certificate=None).where(db.Individual.id == rabbit.id).execute()
        with patch("utils.s3.get_s3_client", return_value=FakeS3({})):
            undone = self.act(item, doc, "angra", individual_id=rabbit.id, number=rabbit.number)
        self.assertEqual(undone.status_code, 200, undone.get_json())
        self.assertIsNone(db.InboxDocument.get_by_id(doc.id).cert_format)
        body = {**NEW_RABBIT, "paper_certificate": "009 001"}
        for action in ("ny_kanin", "pappersintyg"):
            refused = self.again(item, doc, **{**body, "action": action})
            self.assertEqual(refused.status_code, 409, refused.get_json())
            self.assertIn("Intyget är återkallat", refused.get_json()["detail"])
            self.assertNotIn("VOID-", refused.get_json()["detail"])
        check = self.post(f"/{item.id}/dokument/{doc.id}/avstamning", mode="ny_kanin", **body)
        self.assertEqual(check.status_code, 200, check.get_json())
        self.assertNotIn("VOID-", str(check.get_json()))
        self.assertTrue(any("Intyget är återkallat" in c["text"] for c in check.get_json()["checks"]))
        self.assertIsNone(db.InboxDocument.get_by_id(doc.id).individual_id)
        next_item, next_doc, other = self.registered()
        shown = self.shown(next_item, next_doc)
        for verb in ("provratta", "ratta"):
            result = self.act(
                next_item,
                next_doc,
                verb,
                individual_id=other.id,
                shown=shown,
                values={**shown, "paper_certificate": body["paper_certificate"]},
            )
            if verb == "provratta":
                self.assertEqual(result.status_code, 200, result.get_json())
                self.assertTrue(result.get_json()["refused"])
                detail = result.get_json()["problem"]["detail"]
            else:
                self.assertEqual(result.status_code, 409, result.get_json())
                detail = result.get_json()["detail"]
            self.assertIn("Intyget är återkallat", detail)
        self.assertEqual(db.Individual.get_by_id(other.id).certificate, other.certificate)
