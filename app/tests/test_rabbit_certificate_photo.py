"""Ladda upp intyg on the rabbit's page (#532): a photo of its paper certificate, bound to it at once for the queue.

isort:skip_file
"""

import io
from datetime import datetime

import utils.database as db  # noqa: E402
import utils.inbox as inbox  # noqa: E402
import utils.inbox_interpreter as interpreter  # noqa: E402

from tests.ht_helpers import ht_row  # noqa: E402
from tests.inbox_fixtures import InboxTest, encoded, pdf, photo  # noqa: E402

NOT_YOURS = "Bara den som har kaninen och uppfödaren kan ladda upp kaninens intyg."


class RabbitPhotoTest(InboxTest):
    def send(self, number="G1-2111", *, attested=True, note=None, content=None, name="intyg.jpg", individual_id=...):
        data = {"file": (io.BytesIO(content or encoded(photo())), name)}
        if individual_id is ...:  # the rabbit the page showed: the one with the number now
            shown = db.Individual.get_or_none(db.Individual.number == number)
            individual_id = shown.id if shown else 0
        if individual_id is not None:
            data["individual_id"] = str(individual_id)
        if attested is not None:
            data["attested"] = "true" if attested is True else attested
        if note is not None:
            data["note"] = note
        return self.client.post(
            f"/api/v2/individual/{number}/intygsfoto", data=data, content_type="multipart/form-data"
        )

    def items(self):
        return db.InboxItem.select().count()

    def state(self, number="G1-2111"):
        return self.client.get(f"/api/v2/individual/{number}").get_json()["paper_certificate_photo"]

    def move(self, rabbit, herd):
        ht_row("TRANSFER", herd=herd, signature=self.manager, individual=rabbit, herd_tracking_date=datetime.now())


class TestRabbitPhoto(RabbitPhotoTest):
    def test_the_holder_sends_it_bound_to_the_rabbit_and_the_queue_hears(self):
        self.login("owner")
        rabbit = self.individuals[0]  # G1-2111, paper certificate 12, born and kept in G1
        response = self.send()
        self.assertEqual(response.status_code, 201, response.get_json())
        item = db.InboxItem.get_by_id(response.get_json()["item_id"])
        self.assertEqual(
            (item.kind, item.ref_type, item.ref_id, item.ref_data, item.sender_user_id, item.herd_id),
            ("kontroll", "individual", rabbit.id, None, self.owner.id, self.herds[0].id),
        )
        (document,) = item.documents
        self.assertEqual(
            (document.doc_type, document.individual_id, document.saved_certificate, document.saved_number),
            ("intyg", rabbit.id, "12", "G1-2111"),
        )
        # read as any rabbit's photo, not held as a registration's is until it binds
        self.assertEqual(document.interpretation_status, interpreter.initial_status(document.quality))
        saved = db.InboxEvent.get((db.InboxEvent.item == item) & (db.InboxEvent.kind == "sparad"))
        self.assertEqual(
            saved.detail,
            {"document": document.id, "action": "pappersintyg", "individual": "G1-2111", "attested": True},
        )
        notified = sorted(n.user_id for n in db.Notice.select().where(db.Notice.kind == "ny_post"))
        self.assertEqual(notified, sorted([self.manager.id, self.helper.id]))
        self.assertTrue(inbox.report_photo(item))  # the queue checks it as a report photo: Stämmer or Rättat

    def test_the_breeder_sends_it_after_a_sale_and_the_buyer_too(self):
        bred, bought = self.individuals[0], self.individuals[1]
        self.move(bred, self.herds[1])  # G1-2111 sold from G1 to G2: the owner of G1 bred it
        self.move(bought, self.herds[0])  # G2-2011 bought into G1: the owner of G1 holds it
        self.login("owner")
        for rabbit in (bred, bought):
            with self.subTest(rabbit=rabbit.number):
                response = self.send(rabbit.number)
                self.assertEqual(response.status_code, 201, response.get_json())
                self.assertEqual(db.InboxItem.get_by_id(response.get_json()["item_id"]).herd_id, self.herds[0].id)

    def test_someone_without_a_role_in_its_herds_is_refused(self):
        before = self.items()
        for user, number in (("owner", "G2-2011"), ("man", "G1-2111"), ("admin", "G1-2111"), ("spec", "G1-2111")):
            with self.subTest(user=user):
                self.login(user)
                response = self.send(number)
                self.assertEqual(response.status_code, 403, response.get_json())
                self.assertEqual(response.get_json()["detail"], NOT_YOURS)
        self.login("owner")
        self.assertEqual(self.send("G1-9999").status_code, 404)
        self.assertEqual(self.items(), before)

    def test_a_rabbit_without_a_paper_certificate_or_with_a_digital_one_is_refused(self):
        self.login("owner")
        before = self.items()
        response = self.send("G1-2112")  # registered without a certificate number
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertEqual(response.get_json()["detail"], inbox.NO_PAPER_CERTIFICATE)
        db.Individual.update(digital_certificate=100533).where(db.Individual.id == self.individuals[0].id).execute()
        response = self.send()
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertEqual(response.get_json()["detail"], inbox.NO_PAPER_CERTIFICATE)
        self.assertEqual(self.items(), before)

    def test_a_number_that_now_names_another_rabbit_is_refused(self):
        """Codex r1: a tab read before a renumbering must not bind the photo to the rabbit that has the number now."""
        self.login("owner")
        before = self.items()
        response = self.send(individual_id=self.individuals[3].id)  # the page showed G1-2112, now G1-2111
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertEqual(response.get_json()["detail"], inbox.RABBIT_RENUMBERED)
        response = self.send(individual_id=None)
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertEqual(response.get_json()["field"], "individual_id")
        response = self.send(individual_id="9" * 5000)  # Opus r2: past Python's limit for int()
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertEqual(response.get_json()["field"], "individual_id")
        # Opus r2: the number passed to a rabbit someone else keeps: 409 for the page's rabbit, not "not yours"
        response = self.send("G2-2011", individual_id=self.individuals[0].id)
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertEqual(response.get_json()["detail"], inbox.RABBIT_RENUMBERED)
        self.assertEqual(self.items(), before)

    def test_a_rabbit_in_a_genebank_the_user_cannot_see_is_not_found(self):
        """Codex r2: the answer must not tell a hidden genebank's number from one that does not exist."""
        self.login("owner")  # Gotland only
        hidden, missing = self.send("M3-2111"), self.send("G1-9999")
        self.assertEqual((hidden.status_code, missing.status_code), (404, 404))
        self.assertEqual(hidden.get_json()["detail"], missing.get_json()["detail"])

    def test_a_waiting_photo_whose_original_is_gone_does_not_block_a_new_one(self):
        """Codex r2: an open item with its original erased can never be copied."""
        self.login("owner")
        first = self.send()
        self.assertEqual(first.status_code, 201, first.get_json())
        db.InboxDocument.update(original_path=None).where(
            db.InboxDocument.item == first.get_json()["item_id"]
        ).execute()
        self.assertEqual(self.state(), "ladda_upp")
        self.assertEqual(self.send().status_code, 201)

    def test_an_undone_registration_is_not_found(self):
        db.Individual.update(voided=True).where(db.Individual.id == self.individuals[0].id).execute()
        self.login("owner")
        self.assertEqual(self.send().status_code, 404)

    def test_a_second_photo_waits_for_the_first_and_none_after_the_badge(self):
        self.login("owner")
        first = self.send()
        self.assertEqual(first.status_code, 201, first.get_json())
        before = self.items()
        response = self.send(attested=None, note="Färgen är fel.")
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertEqual(response.get_json()["detail"], inbox.PHOTO_WAITING)
        self.assertEqual(self.items(), before)
        # The queue made the copy without finding it in agreement: a new photo may be sent
        (document,) = db.InboxItem.get_by_id(first.get_json()["item_id"]).documents
        db.InboxDocument.update(done_at=datetime.now(), public_path="inkorg/kopia/a.jpg").where(
            db.InboxDocument.id == document.id
        ).execute()
        second = self.send()
        self.assertEqual(second.status_code, 201, second.get_json())
        # That one in agreement: the badge, and no new photo
        (checked,) = db.InboxItem.get_by_id(second.get_json()["item_id"]).documents
        done = {"done_at": datetime.now(), "public_path": "inkorg/kopia/b.jpg", "verified_at": datetime.now()}
        db.InboxDocument.update(**done).where(db.InboxDocument.id == checked.id).execute()
        response = self.send()
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertEqual(response.get_json()["detail"], inbox.ALREADY_CHECKED)

    def test_a_photo_the_queue_still_works_on_for_the_rabbit_counts_as_waiting(self):
        """A photo from Ladda upp intyg saved on the rabbit but not yet copied, as one from the registration."""
        item = self.item()
        (document,) = item.documents
        db.InboxDocument.update(individual=self.individuals[0].id, doc_type="intyg").where(
            db.InboxDocument.id == document.id
        ).execute()
        self.login("owner")
        self.assertEqual(self.send().get_json()["detail"], inbox.PHOTO_WAITING)
        db.InboxItem.update(state="skrap").where(db.InboxItem.id == item.id).execute()  # scrapped: no longer
        self.assertEqual(self.send().status_code, 201)

    def test_the_tick_or_a_note_is_needed_and_the_note_is_kept_masked(self):
        self.login("owner")
        before = self.items()
        for attested in (None, "false", "ja"):
            with self.subTest(attested=attested):
                response = self.send(attested=attested)
                self.assertEqual(response.status_code, 400, response.get_json())
                self.assertEqual(response.get_json()["field"], "attested")
        response = self.send(attested=None, note="x" * 501)
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertEqual(response.get_json()["field"], "note")
        self.assertEqual(self.items(), before)
        token = "12." + "a" * 22  # a mail link's token is a credential: masked as #531's note is
        note = f"Färgen ska vara viltgrå. Länken {token} fungerade inte."
        response = self.send(attested=None, note=f" {note} ")
        self.assertEqual(response.status_code, 201, response.get_json())
        (document,) = db.InboxItem.get_by_id(response.get_json()["item_id"]).documents
        kept = document.transcription["anteckning"]
        self.assertEqual(kept, "Färgen ska vara viltgrå. Länken 12.*** fungerade inte.")
        self.assertIsNone(document.transcription_proposal)
        saved = db.InboxEvent.get((db.InboxEvent.item == document.item_id) & (db.InboxEvent.kind == "sparad"))
        self.assertNotIn("attested", saved.detail)  # the note, not the tick

    def test_one_photo_a_pdf_of_one_page(self):
        self.login("owner")
        two = self.send(content=pdf(photo(), photo(seed=2)), name="intyg.pdf")
        self.assertEqual(two.status_code, 400, two.get_json())
        missing = self.client.post(
            "/api/v2/individual/G1-2111/intygsfoto",
            data={"attested": "true", "individual_id": str(self.individuals[0].id)},
            content_type="multipart/form-data",
        )
        self.assertEqual(missing.status_code, 400, missing.get_json())
        self.assertEqual(self.items(), 0)
        self.assertEqual(self.send(content=pdf(photo()), name="intyg.pdf").status_code, 201)

    def test_the_page_says_whether_a_photo_can_be_sent_or_waits(self):
        self.login("owner")
        self.assertEqual(self.state(), "ladda_upp")
        self.assertIsNone(self.state("G1-2112"))  # no paper certificate
        self.assertIsNone(self.state("G2-2011"))  # not the owner's
        self.assertEqual(self.send().status_code, 201)
        self.assertEqual(self.state(), "vantar")
        self.login("man")  # the queue's: the manager sees none of it on the page
        self.assertIsNone(self.state())


class TestRabbitPhotoInTheQueue(RabbitPhotoTest):
    def test_the_check_and_the_masking_give_the_rabbit_its_badge(self):
        self.login("owner")
        response = self.send()
        self.assertEqual(response.status_code, 201, response.get_json())
        item_id = response.get_json()["item_id"]
        (document,) = db.InboxItem.get_by_id(item_id).documents
        self.login("man")
        detail = self.client.get(f"/api/v2/inkorg/{item_id}").get_json()
        self.assertEqual(detail["registered"]["paper_number"], "G1-2111")
        self.assertTrue(detail["registered"]["existing"])  # sent for a rabbit already in Stamboken
        self.assertTrue(detail["registered"]["attested"])
        self.assertEqual(self.post(f"/{item_id}/ta").status_code, 200)
        checked = self.post(f"/{item_id}/dokument/{document.id}/kontrollerad", outcome="stammer")
        self.assertEqual(checked.status_code, 200, checked.get_json())
        masked = self.post(
            f"/{item_id}/dokument/{document.id}/maskning",
            rotation=0,
            mask_rects=[],
            no_personal_data=True,
            matches_registry=True,
        )
        self.assertEqual(masked.status_code, 200, masked.get_json())
        self.login("owner")
        rabbit = self.client.get("/api/v2/individual/G1-2111").get_json()
        self.assertIsNotNone(rabbit["paper_certificate_checked"])
        self.assertIsNone(rabbit["paper_certificate_photo"])  # checked: no button

    def test_a_certificate_number_corrected_to_the_paper_still_gets_the_badge(self):
        """Codex r1: the member wrote that the number is wrong; the handler corrects it and checks Rättat."""
        self.login("owner")
        response = self.send(attested=None, note="Intygsnumret ska vara 120.")
        self.assertEqual(response.status_code, 201, response.get_json())
        item_id = response.get_json()["item_id"]
        (document,) = db.InboxItem.get_by_id(item_id).documents
        self.login("man")
        self.assertEqual(self.post(f"/{item_id}/ta").status_code, 200)
        db.Individual.update(certificate="120").where(db.Individual.id == self.individuals[0].id).execute()
        checked = self.post(f"/{item_id}/dokument/{document.id}/kontrollerad", outcome="rattat")
        self.assertEqual(checked.status_code, 200, checked.get_json())
        masked = self.post(
            f"/{item_id}/dokument/{document.id}/maskning",
            rotation=0,
            mask_rects=[],
            no_personal_data=True,
            matches_registry=True,
        )
        self.assertEqual(masked.status_code, 200, masked.get_json())
        self.assertIsNotNone(self.client.get("/api/v2/individual/G1-2111").get_json()["paper_certificate_checked"])

    def test_rattat_on_a_reopened_photo_does_not_bring_back_an_old_badge(self):
        """Codex r2: the badge of an earlier check must not come back with the corrected numbers before the masking."""
        self.login("owner")
        response = self.send()
        self.assertEqual(response.status_code, 201, response.get_json())
        item_id = response.get_json()["item_id"]
        (document,) = db.InboxItem.get_by_id(item_id).documents
        earlier = datetime(2026, 1, 2)  # checked and copied before; reopened, so not done
        db.InboxDocument.update(
            public_path="inkorg/kopia/x.jpg", verified_at=earlier, verified_by=self.manager.id
        ).where(db.InboxDocument.id == document.id).execute()
        db.Individual.update(certificate="120").where(db.Individual.id == self.individuals[0].id).execute()
        self.login("man")
        self.assertEqual(self.post(f"/{item_id}/ta").status_code, 200)
        checked = self.post(f"/{item_id}/dokument/{document.id}/kontrollerad", outcome="rattat")
        self.assertEqual(checked.status_code, 200, checked.get_json())
        self.assertIsNone(self.client.get("/api/v2/individual/G1-2111").get_json()["paper_certificate_checked"])

    def _taken(self):
        """The owner's photo of G1-2111, taken by the manager: (item id, document id)."""
        self.login("owner")
        response = self.send()
        self.assertEqual(response.status_code, 201, response.get_json())
        item_id = response.get_json()["item_id"]
        (document,) = db.InboxItem.get_by_id(item_id).documents
        self.login("man")
        self.assertEqual(self.post(f"/{item_id}/ta").status_code, 200)
        return item_id, document.id

    def _mask(self, item_id, document_id):
        return self.post(
            f"/{item_id}/dokument/{document_id}/maskning",
            rotation=0,
            mask_rects=[],
            no_personal_data=True,
            matches_registry=True,
        )

    def test_a_rabbit_renumbered_before_the_check_needs_rattat_for_the_badge(self):
        item_id, document_id = self._taken()
        db.Individual.update(number="G1-2113").where(db.Individual.id == self.individuals[0].id).execute()
        self.assertEqual(
            self.post(f"/{item_id}/dokument/{document_id}/kontrollerad", outcome="stammer").status_code, 200
        )
        refused = self._mask(item_id, document_id)  # Stämmer was a check of the old number
        self.assertEqual(refused.status_code, 409, refused.get_json())
        self.assertEqual(
            self.post(f"/{item_id}/dokument/{document_id}/kontrollerad", outcome="rattat").status_code, 200
        )
        self.assertEqual(self._mask(item_id, document_id).status_code, 200)
        self.assertIsNotNone(self.client.get("/api/v2/individual/G1-2113").get_json()["paper_certificate_checked"])

    def test_a_rabbit_sold_before_the_check_still_gets_its_copy_and_badge(self):
        item_id, document_id = self._taken()
        self.move(self.individuals[0], self.herds[1])  # sold from G1 to G2 while the photo waits
        self.assertEqual(
            self.post(f"/{item_id}/dokument/{document_id}/kontrollerad", outcome="stammer").status_code, 200
        )
        self.assertEqual(self._mask(item_id, document_id).status_code, 200)
        self.assertIsNotNone(self.client.get("/api/v2/individual/G1-2111").get_json()["paper_certificate_checked"])
