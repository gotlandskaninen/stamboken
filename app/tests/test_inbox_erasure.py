"""Erasure in the intake queue: who a document shows, erase_person_from_inbox, anonymize_person, …/radera-original.

isort:skip_file
"""

import os
from datetime import date
from unittest import mock

import utils.database as db  # noqa: E402
import utils.herd_tracking as herd_tracking  # noqa: E402
import utils.inbox as inbox  # noqa: E402
import utils.inbox_purge as purge  # noqa: E402
import utils.mail as mail  # noqa: E402
import utils.matrikel as matrikel  # noqa: E402

from tests.test_inbox_purge import PHONE, PurgeTest  # noqa: E402


class ErasureTest(PurgeTest):
    def setUp(self):
        super().setUp()
        self.seller = self.holder(self.herds[0], "Saljare")
        self.buyer = self.holder(self.herds[1], "Kopare")

    def holder(self, herd, first_name):
        """The herd's holder in the member register (synthetic)."""
        membership = db.Membership.create(member_number=900 + herd.id)
        db.Herd.update(membership=membership).where(db.Herd.id == herd.id).execute()
        return db.Member.create(
            first_name=first_name,
            last_name="Test",
            email=f"{first_name.lower()}@example.org",
            role="huvudmedlem",
            membership=membership,
        )

    def uploaded(self):
        """The owner's upload of one certificate, with PHONE in its message and in a question, taken by the helper."""
        self.login("owner")
        resp = self.upload(message=f"Ring mig på {PHONE}")
        item = db.InboxItem.get_by_id(resp.get_json()["item"]["id"])
        inbox.log_event(item, self.manager, "fraga", text=f"Står det {PHONE}?")
        self.login("hjalp")
        self.post(f"/{item.id}/ta")
        return item, item.documents.get()

    def certified(self):
        """The upload saved as G1-2112's paper certificate and masked: the copy is on the rabbit."""
        item, document = self.uploaded()
        body = {
            "action": "pappersintyg",
            "individual": "G1-2112",
            "paper_certificate": "60001",
            "paper_number": "G1-2112",
        }
        resp = self.post(f"/{item.id}/dokument/{document.id}/spara", **body)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        resp = self.post(
            f"/{item.id}/dokument/{document.id}/maskning", rotation=0, mask_rects=[{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        )
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return item, db.InboxDocument.get_by_id(document.id)

    def proof(self, herd="G2"):
        """The upload as a proof of G1-2111's sale to `herd`."""
        item, document = self.uploaded()
        self.client.patch(f"/api/v2/inkorg/{item.id}/dokument/{document.id}", json={"doc_type": "bevis"})
        # A sale outside the association needs its buyer (ADR-0016).
        buyer = {"name": "Köpare Test", "town": "Visby", "postal_address": "Väg 1"} if herd in ("GX1", "MX1") else None
        resp = self.post(
            f"/{item.id}/dokument/{document.id}/overlat",
            individual="G1-2111",
            herd=herd,
            date=date.today().isoformat(),
            buyer=buyer,
        )
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return item, db.InboxDocument.get_by_id(document.id)

    def certificate_served(self):
        self.login("man")
        resp = self.client.get("/api/v2/individual/G1-2112/paper-certificate")
        return resp.status_code


class TestWhoADocumentShows(ErasureTest):
    def test_a_saved_certificate_shows_the_holder_of_the_rabbits_herd(self):
        _, document = self.certified()
        self.assertEqual((document.seller_member_id, document.buyer_member_id), (self.seller.id, None))

    def test_a_sale_shows_its_seller_and_a_members_buyer(self):
        _, document = self.proof()
        self.assertEqual((document.seller_member_id, document.buyer_member_id), (self.seller.id, self.buyer.id))

    def test_a_buyer_outside_the_association_is_no_member(self):
        db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför genbanken")
        _, document = self.proof("GX1")
        self.assertEqual((document.seller_member_id, document.buyer_member_id), (self.seller.id, None))


class TestProofNeedsNoReason(ErasureTest):
    def test_a_proof_is_saved_without_the_reason_a_missing_bevis_needs_from_the_cutoff(self):  # #501
        db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför genbanken")
        item, document = self.uploaded()
        self.client.patch(f"/api/v2/inkorg/{item.id}/dokument/{document.id}", json={"doc_type": "bevis"})
        buyer = {
            "notice_only": True,
            "name": "Köpare Test",
            "town": "Visby",
            "postal_address": "Väg 1",
            "email": "k@example.org",
        }
        with mock.patch.object(herd_tracking, "NO_PROOF_REASON_FROM", date(2026, 1, 1)):
            resp = self.post(
                f"/{item.id}/dokument/{document.id}/overlat",
                individual="G1-2111",
                herd="GX1",
                date=date.today().isoformat(),
                buyer=buyer,
            )
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIsNone(
            db.HerdTracking.select()
            .where(db.HerdTracking.kind == "TRANSFER")
            .order_by(db.HerdTracking.id.desc())
            .first()
            .no_proof_reason
        )


class TestErasePerson(ErasureTest):
    def test_the_original_is_replaced_by_the_copy_and_the_text_goes(self):
        item, document = self.certified()
        other, other_document = self.uploaded()  # shows nobody recorded
        arrived = item.events.where(db.InboxEvent.kind == "inkommen").get()
        arrived.detail = {**arrived.detail, "subject": "Första ämnet"}
        arrived.save()
        reply = inbox.log_event(item, None, "svar", subject="Andra ämnet", text="Svarstext", documents=[])

        with db.DB_PROXY.atomic():
            paths = purge.erase_person_from_inbox(self.seller)
        self.assertTrue(self.exists(document.original_path))  # the file waits for the commit
        purge.remove_originals(paths)

        erased = db.InboxDocument.get_by_id(document.id)
        self.assertIsNone(erased.original_path)
        self.assertFalse(self.exists(document.original_path))
        self.assertEqual(erased.public_path, document.public_path)
        self.assertTrue(self.exists(document.public_path))  # only the masked copy is left
        self.assertEqual(self.certificate_served(), 200)
        self.assertNotIn("subject", db.InboxEvent.get_by_id(arrived.id).detail)
        self.assertEqual(db.InboxEvent.get_by_id(reply.id).detail, {"documents": []})
        self.assertNotIn(PHONE, self.text(item))
        self.assertIn(PHONE, self.text(other))
        self.assertTrue(self.exists(other_document.original_path))

        with db.DB_PROXY.atomic():
            self.assertEqual(purge.erase_person_from_inbox(self.seller), [])

    def test_without_a_copy_the_original_is_deleted(self):
        item, document = self.proof()
        with db.DB_PROXY.atomic():
            paths = purge.erase_person_from_inbox(self.buyer)
        purge.remove_originals(paths)
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).original_path)
        self.assertFalse(self.exists(document.original_path))
        self.assertNotIn(PHONE, self.text(item))
        self.assertEqual(db.InboxDocument.get_by_id(document.id).herd_tracking_id, document.herd_tracking_id)

    def test_anonymizing_the_member_erases_it(self):
        item, document = self.certified()
        matrikel.anonymize_person(self.seller, self.admin)
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).original_path)
        self.assertFalse(self.exists(document.original_path))
        self.assertTrue(self.exists(document.public_path))
        self.assertNotIn(PHONE, self.text(item))


class TestEraseEndpoint(ErasureTest):
    def erase(self, item, document):
        return self.post(f"/{item.id}/dokument/{document.id}/radera-original")

    def test_a_manager_erases_one_original_on_request(self):
        item, document = self.certified()
        self.login("man")
        resp = self.erase(item, document)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        body = resp.get_json()
        self.assertEqual((body["document"]["has_original"], body["document"]["has_copy"]), (False, True))
        self.assertFalse(body["item"]["has_message"])
        self.assertFalse(self.exists(document.original_path))
        self.assertTrue(self.exists(document.public_path))
        self.assertNotIn(PHONE, self.text(item))
        (event,) = self.reload(item).events.where(db.InboxEvent.kind == "original_raderat")
        self.assertEqual((event.user_id, event.detail), (self.manager.id, {"document": document.id}))

        resp = self.client.get(f"/api/v2/inkorg/{item.id}")
        self.assertEqual(resp.status_code, 200)
        self.assertNotIn(PHONE, resp.get_data(as_text=True))
        resp = self.client.get(f"/api/v2/inkorg/{item.id}/dokument/{document.id}/original")
        self.assertEqual((resp.status_code, resp.get_json()["detail"]), (404, "Originalet är raderat."))
        self.assertEqual(self.certificate_served(), 200)
        self.login("man")
        self.assertEqual(self.erase(item, document).status_code, 200)  # again: nothing left to do

    def test_refused_to_a_helper_and_to_someone_outside_the_queue(self):
        item, document = self.certified()
        for username in ("hjalp", "owner"):
            with self.subTest(username):
                self.login(username)
                self.assertEqual(self.erase(item, document).status_code, 403)
        self.assertTrue(os.path.exists(os.path.join(self.folder, document.original_path)))
        self.assertIn(PHONE, self.text(item))


class TestRemoveCopy(ErasureTest):
    def remove(self, item, document):
        return self.client.delete(f"/api/v2/inkorg/{item.id}/dokument/{document.id}/kopia")

    def test_a_manager_removes_a_copy_that_cannot_be_remade(self):
        item, document = self.certified()
        self.login("man")
        self.assertEqual(self.post(f"/{item.id}/dokument/{document.id}/radera-original").status_code, 200)
        self.assertEqual(self.certificate_served(), 200)
        self.login("man")
        resp = self.remove(item, document)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertFalse(resp.get_json()["document"]["has_copy"])
        self.assertFalse(self.exists(document.public_path))
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).public_path)
        self.assertEqual(self.certificate_served(), 404)
        (event,) = self.reload(item).events.where(db.InboxEvent.kind == "kopia_borttagen")
        self.assertEqual((event.user_id, event.detail), (self.manager.id, {"document": document.id}))
        self.assertEqual(self.remove(item, document).status_code, 409)  # nothing left

    def test_refused_to_a_helper_another_genebank_and_a_missing_document(self):
        item, document = self.certified()
        for username in ("hjalp", "mhjalp", "owner"):
            with self.subTest(username):
                self.login(username)
                self.assertEqual(self.remove(item, document).status_code, 403)
        self.assertTrue(self.exists(document.public_path))
        self.login("man")
        self.assertEqual(self.remove(item, db.InboxDocument(id=document.id + 99)).status_code, 404)


class TestEraseWhatThePersonSent(ErasureTest):
    def mailed(self, member):
        """A mail from the member, matched to them, with one photo and a queued mail to its address."""
        path = self.write(f"inkorg/original/{member.id}-mejl.jpg")
        item = db.InboxItem.create(
            kind="mail", member=member, sender_address=member.email, message=f"Ring mig på {PHONE}"
        )
        db.InboxDocument.create(item=item, original_path=path, mime="image/jpeg", sha256="1" * 64)
        row = mail.enqueue_mail(
            "inlasning.klar", "inbox_sender", item.id, {"item_id": item.id}, ref=("inbox_item", item.id)
        )
        db.MailMessage.update(address_hash="ab" * 32).where(db.MailMessage.id == row).execute()
        return item, path, row

    def test_a_mail_they_sent_with_nothing_saved_is_deleted(self):
        item, path, row = self.mailed(self.seller)
        other, other_path, _ = self.mailed(self.buyer)
        with db.DB_PROXY.atomic():
            paths = purge.erase_person_from_inbox(self.seller)
        self.assertTrue(os.path.exists(os.path.join(self.folder, path)))  # the file waits for the commit
        purge.remove_originals(paths)
        self.assertIsNone(db.InboxItem.get_or_none(db.InboxItem.id == item.id))
        self.assertFalse(self.exists(path))
        mailed = db.MailMessage.get_by_id(row)
        self.assertEqual((mailed.status, mailed.address_hash), ("cancelled", None))
        self.assertIsNotNone(db.InboxItem.get_or_none(db.InboxItem.id == other.id))
        self.assertTrue(self.exists(other_path))

    def test_what_their_account_uploaded_is_erased_and_a_saved_item_keeps_only_the_copy(self):
        db.Member.update(user=self.owner).where(db.Member.id == self.buyer.id).execute()  # not the rabbit's seller
        item, document = self.certified()  # uploaded by the owner's account, the copy on G1-2112
        unsaved, unsaved_document = self.uploaded()
        mailed = {"sender_address": "kopare@example.org", "message_id_hash": "ab" * 32}
        db.InboxItem.update(**mailed).where(db.InboxItem.id == item.id).execute()
        row = mail.enqueue_mail(
            "inlasning.klar", "user", self.owner.id, {"item_id": item.id}, ref=("inbox_item", item.id)
        )

        matrikel.anonymize_person(db.Member.get_by_id(self.buyer.id), self.admin)  # detaches the account first

        self.assertIsNone(db.InboxItem.get_or_none(db.InboxItem.id == unsaved.id))
        self.assertFalse(self.exists(unsaved_document.original_path))
        kept = self.reload(item)
        self.assertEqual((kept.message, kept.sender_address, kept.message_id_hash), (None, None, None))
        self.assertNotIn(PHONE, self.text(item))
        erased = db.InboxDocument.get_by_id(document.id)
        self.assertIsNone(erased.original_path)
        self.assertFalse(self.exists(document.original_path))
        self.assertTrue(self.exists(erased.public_path))
        self.assertEqual(self.certificate_served(), 200)
        self.assertEqual(db.MailMessage.get_by_id(row).status, "cancelled")

    def test_erasing_an_account_without_a_person_erases_what_it_sent(self):
        item, document = self.certified()  # uploaded by the owner's account, the copy on G1-2112
        unsaved, unsaved_document = self.uploaded()
        reply = inbox.log_event(item, None, "svar", text=f"Ring mig på {PHONE}", sender_user=self.owner.id)
        db.InboxItem.update(sender_address="agare@example.org").where(db.InboxItem.id == item.id).execute()
        db.User.update(_privileges="[]").where(db.User.id == self.owner.id).execute()  # #250: no role, no person

        matrikel.erase_unlinked_account(self.owner.id, self.admin.id)

        self.assertIsNone(db.InboxItem.get_or_none(db.InboxItem.id == unsaved.id))
        self.assertFalse(self.exists(unsaved_document.original_path))
        kept = self.reload(item)
        self.assertEqual((kept.message, kept.sender_address), (None, None))
        self.assertNotIn(PHONE, self.text(item))
        self.assertNotIn("sender_user", db.InboxEvent.get_by_id(reply.id).detail or {})
        erased = db.InboxDocument.get_by_id(document.id)
        self.assertIsNone(erased.original_path)
        self.assertFalse(self.exists(document.original_path))
        self.assertTrue(self.exists(erased.public_path))  # the rabbit keeps its masked certificate
