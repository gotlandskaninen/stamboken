"""The registration dialog's photo of the paper certificate (#463): …/intygsfoto and both registration routes.

isort:skip_file
"""

import io
import uuid
from datetime import date

import utils.database as db  # noqa: E402
import utils.inbox as inbox  # noqa: E402

from tests.inbox_fixtures import InboxTest, encoded, pdf, photo  # noqa: E402
from tests.test_individual_v2_shortcut import URL, ShortcutMixin  # noqa: E402

UPLOAD = "/api/v2/individual/intygsfoto"
PHOTO_MISSING = "Ta ett foto av pappersintyget och ladda upp det."
NOT_ATTESTED = "Kryssa i att uppgifterna stämmer med pappersintyget."


class PhotoTest(ShortcutMixin, InboxTest):
    photo_client = False  # the plain client: what a member sends is what the rules see

    def upload_photo(self, *, herd="G1", content=None, name="intyg.jpg"):
        data = {"file": (io.BytesIO(content or encoded(photo())), name)}
        return self.client.post(f"{UPLOAD}?herd={herd}", data=data, content_type="multipart/form-data")

    def held(self, **overrides):
        """The dialog's body for a paper registration with a photo just uploaded as the logged-in user."""
        response = self.upload_photo()
        self.assertEqual(response.status_code, 201, response.get_json())
        return self._body(photo_item_id=response.get_json()["item_id"], attested=True, **overrides)

    def test_the_owner_uploads_a_photo_held_for_a_rabbit(self):
        self.login("owner")
        response = self.upload_photo()
        self.assertEqual(response.status_code, 201, response.get_json())
        item = db.InboxItem.get_by_id(response.get_json()["item_id"])
        self.assertEqual(
            (item.kind, item.ref_type, item.ref_id, item.ref_data, item.sender_user_id, item.herd_id),
            ("kontroll", "individual", None, {inbox.PURPOSE: inbox.HELD_RABBIT}, self.owner.id, self.herds[0].id),
        )
        (document,) = item.documents
        self.assertEqual((document.id, document.doc_type), (response.get_json()["document_id"], "intyg"))
        self.assertFalse(
            db.Notice.select().where(db.Notice.kind == "ny_post").exists()
        )  # no one hears until it is bound

    def test_the_upload_refuses_another_herd_no_file_and_two_pages(self):
        self.login("owner")
        response = self.upload_photo(herd="G2")
        self.assertEqual(response.status_code, 403, response.get_json())
        self.assertEqual(response.get_json()["detail"], "Du får inte registrera kaniner i den här besättningen.")
        self.assertEqual(self.upload_photo(herd="X9").status_code, 404)
        response = self.client.post(f"{UPLOAD}?herd=G1", data={}, content_type="multipart/form-data")
        self.assertEqual(response.status_code, 400, response.get_json())
        two = pdf(photo(), photo(seed=2))
        response = self.upload_photo(content=two, name="intyg.pdf")
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertFalse(db.InboxItem.select().exists())
        self.assertEqual(self.upload_photo(content=pdf(photo()), name="intyg.pdf").status_code, 201)

    def test_a_paper_number_that_is_a_digital_certificate_is_refused_before_anything_is_written(self):
        db.Individual.update(digital_certificate=100533).where(db.Individual.id == self.individuals[0].id).execute()
        self.login("man")  # a manager: only the digital block can refuse
        before = self._written()
        for spelling in ("100533", "0100533", "100 533"):
            with self.subTest(spelling=spelling):
                response = self.client.post(URL, json=self._body(paper_certificate=spelling))
                self.assertEqual(response.status_code, 409, response.get_json())
                self.assertEqual(response.get_json()["field"], "paper_certificate")
                self.assertIn("digitalt intygs nummer", response.get_json()["detail"])
                self.assertNotIn(self.individuals[0].number, response.get_json()["detail"])
        self.assertEqual(self._written(), before)

    def test_a_member_cannot_register_from_paper_without_a_photo_on_either_route(self):
        self.login("owner")
        before = self._written()
        response = self.client.post(URL, json=self._body())
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertEqual(response.get_json()["field"], "photo")
        self.assertEqual(response.get_json()["detail"], PHOTO_MISSING)
        row = self._row()
        before = self._written()
        promote = self.client.post(f"/api/v2/bunny/{row.id}/promote", json=self._promote())
        self.assertEqual(promote.status_code, 400, promote.get_json())
        self.assertEqual(promote.get_json()["field"], "photo")
        self.assertEqual(self._written(), before)
        self.assertIsNone(db.Bunny.get_by_id(row.id).individual_id)

    def _row(self):
        return db.Bunny.create(breeding=self._litter(date(2025, 5, 10), 1), slot_order=1, observed_sex="female")

    def _promote(self, **extra):
        paper = {"certificate_type": "paper", "paper_certificate": "SC-9", "paper_number": "G1-2511"}
        return {**paper, "sex": "female", "color": "bleighe", **extra}

    def test_a_photo_needs_the_tick_and_a_paper_certificate(self):
        self.login("owner")
        body = self.held()
        before = self._written()
        response = self.client.post(URL, json={key: v for key, v in body.items() if key != "attested"})
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertEqual(response.get_json()["field"], "attested")
        self.assertEqual(response.get_json()["detail"], NOT_ATTESTED)
        response = self.client.post(URL, json={**body, "attested": "true"})  # only the boolean counts
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertEqual(response.get_json()["field"], "attested")
        db.User.update(fullname="Test Namn").where(db.User.id == self.owner.id).execute()  # may sign
        digital = {**body, "certificate_type": "digital"}
        for key in ("paper_certificate", "paper_number"):
            digital.pop(key)
        response = self.client.post(URL, json=digital)
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertEqual(response.get_json()["field"], "photo")
        self.assertEqual(self._written(), before)
        self.assertIsNone(db.InboxItem.get_by_id(body["photo_item_id"]).ref_id)  # nothing bound

    def test_a_photo_and_the_tick_register_the_rabbit_and_queue_the_photo(self):
        self.login("owner")
        body = self.held()
        response = self.client.post(URL, json=body)
        self.assertEqual(response.status_code, 201, response.get_json())
        rabbit = db.Individual.get_by_id(response.get_json()["individual"]["id"])
        item = db.InboxItem.get_by_id(body["photo_item_id"])
        self.assertEqual((item.ref_id, item.ref_data), (rabbit.id, None))
        (document,) = item.documents
        self.assertEqual((document.individual_id, document.saved_number), (rabbit.id, "G1-2511"))
        saved = db.InboxEvent.get((db.InboxEvent.item == item) & (db.InboxEvent.kind == "sparad"))
        self.assertEqual(
            saved.detail, {"document": document.id, "action": "ny_kanin", "individual": rabbit.number, "attested": True}
        )
        notified = sorted(n.user_id for n in db.Notice.select().where(db.Notice.kind == "ny_post"))
        self.assertEqual(notified, sorted([self.manager.id, self.helper.id]))

    def test_a_photo_binds_on_the_promote_route_too(self):
        self.login("owner")
        response = self.upload_photo()
        item_id = response.get_json()["item_id"]
        row = self._row()
        body = self._promote(photo_item_id=item_id, attested=True)
        promote = self.client.post(f"/api/v2/bunny/{row.id}/promote", json=body)
        self.assertEqual(promote.status_code, 201, promote.get_json())
        self.assertEqual(db.InboxItem.get_by_id(item_id).ref_id, promote.get_json()["individual"]["id"])

    def test_another_users_item_and_a_bound_one_are_refused(self):
        self.login("man")
        theirs = self.held()["photo_item_id"]
        self.login("owner")
        before = self._written()
        response = self.client.post(URL, json=self._body(photo_item_id=theirs, attested=True))
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertEqual(response.get_json()["field"], "photo")
        self.assertNotIn("rapport", response.get_json()["detail"])
        # another's item is never locked, and answers as one that does not exist: nothing tells it exists
        missing = self.client.post(URL, json=self._body(photo_item_id=theirs + 1000, attested=True))
        self.assertEqual((missing.status_code, missing.get_json()["detail"]), (409, response.get_json()["detail"]))
        body = self.held()
        self.assertEqual(self.client.post(URL, json=body).status_code, 201)
        other = {"registration_key": str(uuid.uuid4()), "paper_certificate": "SC-2", "paper_number": "G1-2512"}
        again = self.client.post(URL, json={**body, **other})
        self.assertEqual(again.status_code, 409, again.get_json())
        self.assertEqual(again.get_json()["field"], "photo")
        self.assertEqual(self._written()[1], before[1] + 1)

    def test_a_replay_with_the_same_key_is_not_refused_and_binds_once(self):
        self.login("owner")
        key = str(uuid.uuid4())
        body = self.held(registration_key=key)
        first = self.client.post(URL, json=body)
        self.assertEqual(first.status_code, 201, first.get_json())
        for replay in (body, self._body(registration_key=key)):  # a reopened dialog has no photo id
            second = self.client.post(URL, json=replay)
            self.assertEqual(second.status_code, 200, second.get_json())
            self.assertEqual(second.get_json()["individual"]["id"], first.get_json()["individual"]["id"])
        saved = db.InboxEvent.select().where(db.InboxEvent.kind == "sparad").count()
        self.assertEqual(saved, 1)

    def test_a_manager_registers_from_paper_without_a_photo_and_a_member_may_not_give_a_reason(self):
        self.login("man")
        self.assertEqual(self.client.post(URL, json=self._body()).status_code, 201)
        self.login("owner")
        before = self._written()
        reason = {"without_photo_reason": "Pappret finns inte kvar", "paper_number": "G1-2512"}
        reason["paper_certificate"] = "SC-2"
        response = self.client.post(URL, json=self._body(**reason))
        self.assertEqual(response.status_code, 403, response.get_json())
        self.assertEqual(response.get_json()["field"], "without_photo_reason")
        self.assertEqual(response.get_json()["detail"], "Bara genbanksansvarig och admin kan registrera utan foto.")
        self.assertEqual(self._written(), before)

    def test_a_photo_and_a_reason_together_are_refused(self):
        """Opus r2: the rabbit's history would say "without photo" beside the photo it binds."""
        self.login("man")
        before = self._written()
        response = self.client.post(URL, json=self.held(without_photo_reason="Pappret finns inte kvar"))
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertEqual(response.get_json()["field"], "without_photo_reason")
        self.assertEqual(self._written(), before)

    def test_what_does_not_match_goes_with_the_photo_to_the_one_who_checks_it(self):
        self.login("owner")
        note = "Farfar står fel på intyget, det ska vara G1-2401."
        response = self.client.post(URL, json=self.held(photo_note=f" {note} "))
        self.assertEqual(response.status_code, 201, response.get_json())
        (document,) = db.InboxItem.get_by_id(self._item()).documents
        self.assertEqual((document.transcription, document.transcription_proposal), ({"anteckning": note}, None))
        self.login("man")
        shown = self.client.get(f"/api/v2/inkorg/{document.item_id}").get_json()["documents"][0]
        self.assertEqual(shown["transcription"], {"anteckning": note})

    def test_a_note_without_a_photo_or_too_long_is_refused(self):
        self.login("man")  # staff: a paper without a photo is allowed, a note to no photo is not
        before = self._written()
        response = self.client.post(URL, json=self._body(photo_note="Farfar står fel."))
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertEqual(response.get_json()["field"], "photo_note")
        response = self.client.post(URL, json=self.held(photo_note="x" * 501))
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertEqual(response.get_json()["field"], "photo_note")
        self.assertEqual(self._written(), before)

    def _item(self):
        return db.InboxItem.select().where(db.InboxItem.kind == "kontroll").get().id
