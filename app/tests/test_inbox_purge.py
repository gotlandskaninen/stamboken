"""The intake queue's retention (utils/inbox_purge.py): each rule at its limit, the files with the rows, run twice.

Synthetic data only: the "photos" are a few bytes, the phone number is made up.

isort:skip_file
"""

import os
import shutil
import tempfile
import uuid
from datetime import date, datetime, timedelta, timezone
from unittest import mock

import herdbook  # noqa: E402
import utils.buyer_contact as buyer_contact  # noqa: E402
import utils.cache_invalidation as ci  # noqa: E402
import utils.database as db  # noqa: E402
import utils.inbox as inbox  # noqa: E402
import utils.inbox_purge as purge  # noqa: E402
import utils.mail as mail  # noqa: E402
import utils.settings as settings  # noqa: E402

from tests.ht_helpers import ht_row  # noqa: E402
from tests.inbox_fixtures import QUALITY, InboxTest  # noqa: E402

NOW = datetime(2027, 11, 14, 3, 45, tzinfo=timezone.utc)
MINUTE = timedelta(minutes=1)
PHONE = "0700-12 34 56"  # made up


class PurgeTest(InboxTest):
    def write(self, relative):
        path = os.path.join(self.folder, relative)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as out:
            out.write(b"synthetic jpeg")
        return relative

    def exists(self, relative):
        return os.path.exists(os.path.join(self.folder, relative))

    def make(self, received_at=NOW, *, state="ny", closed_at=None, kind="upload", documents=1, doc_type="intyg"):
        """An item with a message holding PHONE, a question about it, and `documents` originals on disk."""
        stored = [(self.write(f"inkorg/original/{uuid.uuid4().hex}.jpg"), "0" * 64, QUALITY) for _ in range(documents)]
        item, _ = inbox.create_upload(self.owner, self.herds[0], f"Ring mig på {PHONE}", stored)
        inbox.log_event(item, self.manager, "fraga", text=f"Står det {PHONE}?")
        db.InboxItem.update(received_at=received_at, state=state, closed_at=closed_at, kind=kind).where(
            db.InboxItem.id == item.id
        ).execute()
        db.InboxDocument.update(doc_type=doc_type).where(db.InboxDocument.item == item.id).execute()
        return self.reload(item)

    def document(self, item):
        return db.InboxDocument.get(db.InboxDocument.item == item.id)

    def with_copy(self, item, number="G1-2112"):
        """The document saved as `number`'s paper certificate, with its masked copy on disk."""
        document = self.document(item)
        db.InboxDocument.update(
            public_path=self.write(f"inkorg/kopia/{document.id}.jpg"),
            individual=db.Individual.get(db.Individual.number == number),
            mask_rects=[],
            done_at=NOW,
        ).where(db.InboxDocument.id == document.id).execute()
        return db.InboxDocument.get_by_id(document.id)

    def text(self, item):
        """Everything the item says in words: its message and its events' details."""
        item = self.reload(item)
        return " ".join([item.message or ""] + [str(e.detail) for e in item.events])

    def snapshot(self):
        tables = (
            db.InboxItem,
            db.InboxDocument,
            db.InboxEvent,
            db.InboxOperation,
            db.Notice,
            db.GmailProcessed,
            db.MailMessage,
        )
        rows = [list(model.select().order_by(model._meta.primary_key).tuples()) for model in tables]
        files = sorted(os.path.join(root, name) for root, _, names in os.walk(self.folder) for name in names)
        return rows, files

    def assertIdempotent(self, rule):  # pylint: disable=invalid-name
        before = self.snapshot()
        rule(NOW)
        self.assertEqual(self.snapshot(), before)


class TestOriginals(PurgeTest):
    limit = NOW - inbox.months(12)

    def test_subject_and_attachment_names_and_reasons_go_with_the_message(self):
        item = self.make(self.limit - MINUTE, kind="mail")
        arrived = item.events.where(db.InboxEvent.kind == "inkommen").get()
        arrived.detail = {
            "documents": 1,
            "subject": "Bilaga till intyg",
            "not_saved": ["logo.png"],
            "not_saved_reasons": [{"name": "logo.png", "reason": "Bilden är för liten."}],
        }
        arrived.save()
        reply = inbox.log_event(item, None, "svar", subject="Komplettering", text="Se bilagan.", documents=[])
        db.InboxEvent.update(at=self.limit - MINUTE).where(db.InboxEvent.id == reply.id).execute()

        purge.purge_originals(NOW)

        self.assertEqual(db.InboxEvent.get_by_id(arrived.id).detail, {"documents": 1})
        self.assertEqual(db.InboxEvent.get_by_id(reply.id).detail, {"documents": []})
        self.assertIsNone(self.reload(item).message)

    def test_the_original_goes_after_the_months_with_the_text_and_the_copy_stays(self):
        kept, gone = self.make(self.limit + MINUTE), self.make(self.limit - MINUTE)
        kept_document, gone_document = self.with_copy(kept), self.with_copy(gone, "G1-2111")
        events = [(e.kind, e.user_id, e.at) for e in self.reload(gone).events.order_by(db.InboxEvent.id)]

        purge.purge_originals(NOW)

        self.assertEqual(self.document(kept).original_path, kept_document.original_path)
        self.assertTrue(self.exists(kept_document.original_path))
        self.assertIn(PHONE, self.text(kept))
        document = self.document(gone)
        self.assertIsNone(document.original_path)
        self.assertFalse(self.exists(gone_document.original_path))
        self.assertEqual(document.public_path, gone_document.public_path)
        self.assertTrue(self.exists(gone_document.public_path))  # the copy on the rabbit stays
        self.assertNotIn(PHONE, self.text(gone))
        self.assertIsNone(self.reload(gone).message)
        self.assertEqual(
            [(e.kind, e.user_id, e.at) for e in self.reload(gone).events.order_by(db.InboxEvent.id)], events
        )
        self.assertIdempotent(purge.purge_originals)

    def test_an_answer_or_a_marking_restarts_the_months(self):
        old = self.limit - MINUTE
        answered, marked, untouched = self.make(old), self.make(old, state="ofullstandig"), self.make(old)
        recent = NOW - inbox.months(6)
        inbox.log_event(answered, None, "svar", text="Här är bilderna.", documents=[])
        inbox.log_event(marked, self.helper, "lage", **{"from": "tagen", "to": "ofullstandig"})
        db.InboxEvent.update(at=recent).where(db.InboxEvent.kind.in_(("svar", "lage"))).execute()

        purge.purge_originals(NOW)

        self.assertIsNotNone(self.document(answered).original_path)
        self.assertIsNotNone(self.document(marked).original_path)
        self.assertIsNone(self.document(untouched).original_path)
        self.assertIn(PHONE, self.text(answered))
        self.assertIdempotent(purge.purge_originals)

    def test_the_setting_gives_the_months(self):
        item = self.make(NOW - inbox.months(6) - MINUTE)
        purge.purge_originals(NOW)
        self.assertIsNotNone(self.document(item).original_path)
        with mock.patch.object(settings.inbox, "original_months", 6):
            purge.purge_originals(NOW)
        self.assertIsNone(self.document(item).original_path)

    def test_only_certificates_and_proofs_lose_their_original(self):
        for doc_type, goes in (("intyg", True), ("bevis", True), ("annat", False), ("arsblankett", False)):
            with self.subTest(doc_type):
                item = self.make(self.limit - MINUTE, doc_type=doc_type)
                path = self.document(item).original_path
                purge.purge_originals(NOW)
                self.assertEqual(self.document(item).original_path is None, goes)
                self.assertEqual(self.exists(path), not goes)
                self.assertNotIn(PHONE, self.text(item))  # the text goes with the item's year all the same

    def test_a_document_goes_at_its_own_purge_after_unless_a_form(self):
        cases = {"due": (NOW - MINUTE, True), "not yet": (NOW + MINUTE, False), "unset": (None, False)}
        for name, (purge_after, goes) in cases.items():
            with self.subTest(name):
                item = self.make(NOW, doc_type="annat")  # no months have passed; a form waits for the board (#306)
                db.InboxDocument.update(purge_after=purge_after, interpretation={"namn": "x"}).where(
                    db.InboxDocument.item == item.id
                ).execute()
                path = self.document(item).original_path
                purge.purge_due(NOW)
                document = self.document(item)
                self.assertEqual((document.original_path is None, document.interpretation is None), (goes, goes))
                self.assertEqual(self.exists(path), not goes)
        self.assertIdempotent(purge.purge_due)

    def test_an_item_without_documents_keeps_its_text(self):
        item = self.make(self.limit - MINUTE, kind="meddelande", documents=0)
        purge.purge_originals(NOW)
        self.assertIn(PHONE, self.text(item))  # a message's text follows the message's own rule

    def test_the_models_transcription_goes_with_the_original(self):
        reading = {"namn": "Testa", "mor": {"genbanksnr": "G9001", "ar_kull_individ": "2211", "namn": "Mira"}}
        proposal = {"fields": {"name": {"value": "Testa", "source": "läst", "read": "Testa"}}, "checks": []}
        items = {"purged": self.make(NOW - inbox.months(13)), "erased": self.make(), "person": self.make()}
        db.InboxDocument.update(interpretation=reading, proposal=proposal, interpretation_status="klar").execute()
        seller = db.Member.create(
            first_name="Saljare", last_name="Test", membership=db.Membership.create(member_number=990)
        )
        db.InboxDocument.update(seller_member=seller).where(db.InboxDocument.item == items["person"].id).execute()

        purge.purge_originals(NOW)
        with db.DB_PROXY.atomic():
            purge.erase_document(items["erased"], self.document(items["erased"]), self.manager)
            purge.erase_person_from_inbox(seller)

        for name, item in items.items():
            with self.subTest(name):
                document = self.document(item)
                self.assertEqual((document.original_path, document.interpretation, document.proposal), (None,) * 3)

    def test_waiting_for_the_reading_stops_with_the_original(self):
        for waiting in ("vantar", "for_litet"):  # a photo too small waits for "Tolka igen", which needs the original
            with self.subTest(waiting):
                item = self.make(self.limit - MINUTE)
                db.InboxDocument.update(interpretation_status=waiting).where(db.InboxDocument.item == item).execute()
                purge.purge_originals(NOW)
                self.assertEqual(self.document(item).interpretation_status, "av")
        # Turned into a certificate after the purge, it has no photo to read: not for_litet, whatever its size was.
        db.InboxDocument.update(doc_type="bevis", quality={"short_side": 600}).where(
            db.InboxDocument.item == item
        ).execute()
        inbox.take(self.reload(item), self.manager, over=False)
        with mock.patch.object(settings.interpretation, "interpreter", "gemma"):
            inbox.update_document(self.reload(item), self.document(item), self.manager, {"doc_type": "intyg"})
        self.assertEqual(self.document(item).interpretation_status, "av")

    def test_the_queue_and_the_images_after_the_purge(self):
        item = self.make(self.limit - MINUTE, state="tagen")
        db.InboxItem.update(assigned_to=self.manager).execute()
        document = self.with_copy(item)
        purge.purge_originals(NOW)
        self.login("man")

        resp = self.client.get(f"/api/v2/inkorg/{item.id}")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        (shown,) = resp.get_json()["documents"]
        self.assertEqual((shown["has_original"], shown["has_copy"]), (False, True))
        self.assertIsNone(resp.get_json()["message"])
        self.assertNotIn(PHONE, resp.get_data(as_text=True))

        resp = self.client.get(f"/api/v2/inkorg/{item.id}/dokument/{document.id}/original")
        self.assertEqual((resp.status_code, resp.content_type), (404, "application/problem+json"))
        self.assertEqual(resp.get_json()["detail"], "Originalet är raderat.")
        self.assertFalse(self.reload(item).events.where(db.InboxEvent.kind == "original_visat").exists())

        resp = self.client.get("/api/v2/individual/G1-2112/paper-certificate")
        self.assertEqual((resp.status_code, resp.content_type), (200, "image/jpeg"))

        resp = self.client.patch(f"/api/v2/inkorg/{item.id}/dokument/{document.id}", json={"rotation": 90})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertTrue(self.exists(document.public_path))


class TestSoldProofs(PurgeTest):
    def test_the_proofs_original_goes_when_the_rabbit_is_sold_on_and_not_before(self):
        rabbit = db.Individual.get(db.Individual.number == "G1-2111")
        g1, g2 = self.herds[0], self.herds[1]
        sale = ht_row("TRANSFER", herd=g2, from_herd=g1, individual=rabbit, herd_tracking_date=date(2027, 3, 1))
        item = self.make(NOW - timedelta(days=30), doc_type="bevis")
        db.InboxDocument.update(herd_tracking_id=sale.id, individual=rabbit, done_at=NOW).execute()
        path = self.document(item).original_path
        # None of these sells it on: before the sale, not a sale, undone.
        ht_row("TRANSFER", herd=g1, from_herd=g2, individual=rabbit, herd_tracking_date=date(2027, 2, 1))
        ht_row("ATTESTATION", herd=g2, from_herd=g2, individual=rabbit, herd_tracking_date=date(2027, 4, 1))
        undone = {"voided_at": NOW, "voided_by_user": self.manager, "voided_operation_id": uuid.uuid4()}
        ht_row(
            "TRANSFER",
            herd=g1,
            from_herd=g2,
            individual=rabbit,
            herd_tracking_date=date(2027, 5, 1),
            voided_reason="fel",
            **undone,
        )

        purge.purge_sold_proofs(NOW)
        self.assertEqual(self.document(item).original_path, path)
        self.assertTrue(self.exists(path))

        ht_row("TRANSFER", herd=g1, from_herd=g2, individual=rabbit, herd_tracking_date=date(2027, 6, 1))
        purge.purge_sold_proofs(NOW)
        self.assertIsNone(self.document(item).original_path)
        self.assertFalse(self.exists(path))
        self.assertEqual(self.document(item).herd_tracking_id, sale.id)
        self.assertIsNone(db.HerdTracking.get_by_id(sale.id).voided_at)  # the sale's row stays
        self.assertIn(PHONE, self.text(item))  # the item's text waits for the item's year
        self.assertIdempotent(purge.purge_sold_proofs)

    def test_a_member_taking_the_rabbit_home_is_no_resale_but_selling_on_is(self):  # #507
        rabbit = db.Individual.get(db.Individual.number == "G1-2111")
        g1, g2 = self.herds[0], self.herds[1]
        gx1 = db.Herd.create(genebank=g1.genebank, herd="GX1", herd_name="Utanför genbanken")
        household = db.Membership.create(member_number=5001, membership_status="active")
        member = db.Member.create(first_name="Berit", last_name="Exempel", membership=household, role="huvudmedlem")
        db.Herd.update(membership=household, is_active=True).where(db.Herd.id == g2.id).execute()
        sale = ht_row(
            "TRANSFER",
            herd=gx1,
            from_herd=g1,
            individual=rabbit,
            herd_tracking_date=date(2027, 3, 1),
            buyer_member=member,
        )
        item = self.make(NOW - timedelta(days=30), doc_type="bevis")
        db.InboxDocument.update(herd_tracking_id=sale.id, individual=rabbit, done_at=NOW).execute()
        path = self.document(item).original_path
        ht_row("TRANSFER", herd=g2, from_herd=gx1, individual=rabbit, herd_tracking_date=date(2027, 4, 1))
        purge.purge_sold_proofs(NOW)
        self.assertEqual(self.document(item).original_path, path)
        self.assertTrue(self.exists(path))

        ht_row("TRANSFER", herd=g1, from_herd=g2, individual=rabbit, herd_tracking_date=date(2027, 6, 1))
        purge.purge_sold_proofs(NOW)
        self.assertIsNone(self.document(item).original_path)


class TestDeletedItems(PurgeTest):
    @mock.patch.object(inbox, "now", return_value=NOW)
    def test_buyer_retention_keeps_the_pending_litters_original(self, _now):
        purchase = self.make()
        db.PendingLitter.create(
            herd=self.herds[0],
            round=db.YearlyReportRound.create(report_year=2025, end_date=NOW.date(), created_by=self.admin),
            mother_item=purchase,
            father=self.parents[1],
            birth_date=date(2025, 6, 1),
            litter_size=3,
        )
        buyer = db.BuyerContact.create(
            name="Test", town="Visby", created_by_user=self.manager, purge_at=NOW - MINUTE, eight_year_rule=False
        )
        sale = ht_row(
            "TRANSFER",
            individual=self.parents[0],
            herd=self.herds[1],
            holder_contact=buyer,
            herd_tracking_date=date(2021, 5, 1),
        )
        document = self.document(purchase)
        db.InboxDocument.update(herd_tracking_id=sale.id).where(db.InboxDocument.id == document.id).execute()
        self.assertEqual(buyer_contact.purge_expired(NOW), 1)
        self.assertEqual(self.document(purchase).original_path, document.original_path)
        self.assertTrue(self.exists(document.original_path))

    @mock.patch.object(inbox, "now", return_value=NOW)
    def test_retention_keeps_pending_purchase_and_awake_certificate_with_originals(self, _now):
        old = NOW - inbox.months(24)
        purchase = self.make(old, state="skrap", closed_at=old)
        kit = self.make(old, state="ofullstandig")
        pending = db.PendingLitter.create(
            herd=self.herds[0],
            round=db.YearlyReportRound.create(report_year=2025, end_date=NOW.date(), created_by=self.admin),
            mother_item=purchase,
            father=self.parents[1],
            birth_date=date(2025, 4, 1),
            litter_size=3,
        )
        db.InboxItem.update(ref_data={inbox.WAITING_KIT: {"pending_id": pending.id}}).where(
            db.InboxItem.id == kit.id
        ).execute()
        db.InboxDocument.update(purge_after=old).where(db.InboxDocument.item.in_([purchase.id, kit.id])).execute()
        for rule in (purge.purge_originals, purge.purge_due, purge.purge_junk, purge.purge_incomplete):
            rule(NOW)
            self.assertTrue(db.PendingLitter.get_by_id(pending.id))
            for item in (purchase, kit):
                path = self.document(item).original_path
                self.assertIsNotNone(path, rule.__name__)
                self.assertTrue(self.exists(path))
        with db.DB_PROXY.atomic():
            purge.erase_user_from_inbox(self.owner.id)
        self.assertFalse(db.PendingLitter.select().exists())
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.id.in_([purchase.id, kit.id])).exists())

    @mock.patch.object(inbox, "now", return_value=NOW)
    def test_an_abandoned_litters_photos_go_a_year_after_the_round(self, _now):
        old = NOW - inbox.months(24)
        purchase = self.make(old, state="skrap", closed_at=old)
        kit = self.make(old, state=inbox.WAITING_FOR_LITTER)
        last = (NOW - inbox.months(12)).date()
        round_ = db.YearlyReportRound.create(report_year=2025, end_date=last, created_by=self.admin)
        pending = db.PendingLitter.create(
            herd=self.herds[0],
            round=round_,
            mother_item=purchase,
            father=self.parents[1],
            birth_date=date(2025, 4, 1),
            litter_size=3,
        )
        db.InboxItem.update(ref_data={inbox.WAITING_KIT: {"pending_id": pending.id}}).where(
            db.InboxItem.id == kit.id
        ).execute()
        purge.purge_originals(NOW)
        self.assertIsNotNone(self.document(kit).original_path)
        db.YearlyReportRound.update(end_date=last - timedelta(days=1)).execute()
        purge.purge_originals(NOW)
        self.assertIsNone(self.document(kit).original_path)
        self.assertEqual(purge.purge_junk(NOW), 1)
        self.assertFalse(db.PendingLitter.select().exists())

    def queued_mail(self, item):
        """A mail to the item's sender, sent once, so the queue holds a trace of the address."""
        row_id = mail.enqueue_mail("inlasning.klar", "inbox_sender", item.id, {"item_id": item.id})
        db.MailMessage.update(address_hash="ab" * 32).where(db.MailMessage.id == row_id).execute()
        return row_id

    def assertDeleted(self, item, paths):  # pylint: disable=invalid-name
        self.assertIsNone(db.InboxItem.get_or_none(db.InboxItem.id == item.id))
        self.assertFalse(db.InboxEvent.select().where(db.InboxEvent.item == item.id).exists())
        self.assertFalse(any(self.exists(path) for path in paths))

    def test_junk_goes_30_days_after_it_closed_and_the_trace_stays(self):
        limit = NOW - timedelta(days=30)
        kept = self.make(state="skrap", closed_at=limit + MINUTE)
        gone = self.make(state="skrap", closed_at=limit - MINUTE)
        paths = [self.document(gone).original_path]
        row_id = self.queued_mail(gone)

        self.assertEqual(purge.purge_junk(NOW), 1)

        self.assertDeleted(gone, paths)
        self.assertTrue(self.exists(self.document(kept).original_path))
        self.assertIsNone(db.MailMessage.get_by_id(row_id).address_hash)
        self.assertIdempotent(purge.purge_junk)

    def test_an_incomplete_item_goes_a_year_after_it_came_in(self):
        limit = NOW - inbox.months(12)
        kept = self.make(limit + MINUTE, state="ofullstandig")
        gone = self.make(limit - MINUTE, state="ofullstandig")
        paths = [self.document(gone).original_path]
        row_id = self.queued_mail(gone)

        self.assertEqual(purge.purge_incomplete(NOW), 1)

        self.assertDeleted(gone, paths)
        self.assertTrue(self.exists(self.document(kept).original_path))
        self.assertIsNone(db.MailMessage.get_by_id(row_id).address_hash)
        self.assertIdempotent(purge.purge_incomplete)

    def test_an_item_marked_incomplete_late_is_kept_a_year_from_the_marking(self):
        old = NOW - inbox.months(12) - MINUTE
        late = self.make(old, state="ofullstandig")
        marking = inbox.log_event(late, self.helper, "lage", **{"from": "tagen", "to": "ofullstandig"})
        db.InboxEvent.update(at=NOW - inbox.months(6)).where(db.InboxEvent.id == marking.id).execute()
        gone = self.make(old, state="ofullstandig")

        self.assertEqual(purge.purge_incomplete(NOW), 1)

        self.assertIsNotNone(db.InboxItem.get_or_none(db.InboxItem.id == late.id))
        self.assertIsNone(db.InboxItem.get_or_none(db.InboxItem.id == gone.id))
        self.assertIdempotent(purge.purge_incomplete)

    def test_a_closed_message_goes_13_months_after_it_closed(self):
        limit = NOW - inbox.months(13)
        kept = self.make(state="klar", closed_at=limit + MINUTE, kind="meddelande", documents=0)
        gone = self.make(state="klar", closed_at=limit - MINUTE, kind="meddelande", documents=0)
        open_one = self.make(limit - MINUTE, state="tagen", kind="meddelande", documents=0)
        with_document = self.make(state="klar", closed_at=limit - MINUTE, kind="meddelande")
        mail_with_document = self.make(state="klar", closed_at=limit - MINUTE, kind="mail")

        self.assertEqual(purge.purge_messages(NOW), 1)

        self.assertDeleted(gone, [])
        for item in (kept, open_one, with_document, mail_with_document):
            self.assertIsNotNone(db.InboxItem.get_or_none(db.InboxItem.id == item.id))
        self.assertIdempotent(purge.purge_messages)

    def test_an_item_that_put_something_on_a_rabbit_is_never_deleted(self):
        old = NOW - inbox.months(24)
        junk = self.make(state="skrap", closed_at=old)
        incomplete = self.make(old, state="ofullstandig")
        copy = self.with_copy(junk)
        db.InboxDocument.update(individual=db.Individual.get(db.Individual.number == "G1-2111")).where(
            db.InboxDocument.item == incomplete.id
        ).execute()
        purge.purge_junk(NOW)
        purge.purge_incomplete(NOW)
        for item in (junk, incomplete):
            self.assertIsNotNone(db.InboxItem.get_or_none(db.InboxItem.id == item.id))
        self.assertTrue(self.exists(copy.public_path))

    def test_a_document_a_write_was_traced_to_is_never_deleted(self):
        """A sale from a certificate leaves only its trace; the item keeps the document, without original or text."""
        old = NOW - inbox.months(24)
        items = {"junk": self.make(state="skrap", closed_at=old), "incomplete": self.make(old, state="ofullstandig")}
        traces = {}
        for name, item in items.items():
            document = self.document(item)
            traces[name] = db.InboxOperation.create(operation_id=uuid.uuid4(), user=self.helper, document=document)

        self.assertEqual(purge.purge_junk(NOW) + purge.purge_incomplete(NOW), 0)

        for name, item in items.items():
            with self.subTest(name):
                document = self.document(item)
                self.assertEqual(db.InboxOperation.get_by_id(traces[name].id).document_id, document.id)
                self.assertIsNone(document.original_path)
                self.assertNotIn(PHONE, self.text(item))
        self.assertEqual([p for _, _, names in os.walk(self.folder) for p in names], [])
        self.assertIdempotent(purge.purge_junk)
        self.assertIdempotent(purge.purge_incomplete)

    def test_old_purge_after_cannot_delete_completed_form(self):
        """
        A typed-in yearly report form keeps its photo until the board decides how long (#306, #568): past its
        purge_after, and in an item closed, or reopened and marked junk or incomplete, traced to a write or not. A
        certificate with the same purge_after, a form never typed in, and one whose photo is already erased go as
        before in the same run.
        """
        old = NOW - inbox.months(24)

        def form(state):
            closed_at = old if state in inbox.CLOSED_STATES else None
            return self.make(old, state=state, closed_at=closed_at, doc_type="arsblankett")

        forms = {state: form(state) for state in ("klar", "skrap", "ofullstandig")}
        forms["spårad"] = form("skrap")
        db.InboxOperation.create(operation_id=uuid.uuid4(), user=self.helper, document=self.document(forms["spårad"]))
        certificate, erased = self.make(NOW), form("skrap")
        db.InboxDocument.update(done_at=old, purge_after=NOW - MINUTE).where(
            db.InboxDocument.item.in_([item.id for item in (*forms.values(), certificate, erased)])
        ).execute()
        db.InboxDocument.update(original_path=None).where(db.InboxDocument.item == erased.id).execute()
        not_typed_in = [form("skrap"), form("ofullstandig")]
        kept = {name: self.document(item).original_path for name, item in forms.items()}
        gone = [self.document(item).original_path for item in (certificate, *not_typed_in)]

        purge.run(NOW)

        for name, path in kept.items():
            with self.subTest(name):
                self.assertEqual(self.document(forms[name]).original_path, path)
                self.assertTrue(self.exists(path))
        self.assertIsNone(self.document(certificate).original_path)
        for item in (*not_typed_in, erased):
            self.assertIsNone(db.InboxItem.get_or_none(db.InboxItem.id == item.id))
        self.assertFalse(any(self.exists(path) for path in gone))

    def test_a_typed_in_form_keeps_only_its_own_photo(self):
        """Its item, marked junk or incomplete, loses its other originals and its text as one kept would (#306)."""
        cases = {
            "skrap": (NOW - inbox.months(2), "skrap", NOW - timedelta(days=31)),
            "ofullstandig": (NOW - inbox.months(13), "ofullstandig", None),
        }
        for name, (received_at, state, closed_at) in cases.items():
            with self.subTest(name):
                item = self.make(received_at, state=state, closed_at=closed_at, documents=2, doc_type="arsblankett")
                page, other = item.documents.order_by(db.InboxDocument.id)
                db.InboxDocument.update(purge_after=NOW - MINUTE).where(db.InboxDocument.id == page.id).execute()
                db.InboxDocument.update(doc_type="annat").where(db.InboxDocument.id == other.id).execute()

                purge.run(NOW)

                self.assertEqual(db.InboxDocument.get_by_id(page.id).original_path, page.original_path)
                self.assertTrue(self.exists(page.original_path))
                self.assertIsNone(db.InboxDocument.get_by_id(other.id).original_path)
                self.assertFalse(self.exists(other.original_path))
                self.assertNotIn(PHONE, self.text(item))

    def test_a_typed_in_page_keeps_its_type(self):
        """Reopened, a form's page cannot be retyped out of the block: the report is saved from it (#306)."""
        typed_in, not_yet = (self.make(state="tagen", doc_type="arsblankett") for _ in range(2))
        db.InboxItem.update(assigned_to=self.manager).where(db.InboxItem.id.in_([typed_in.id, not_yet.id])).execute()
        db.InboxDocument.update(purge_after=NOW - MINUTE).where(db.InboxDocument.item == typed_in.id).execute()

        with self.assertRaises(inbox.InboxError) as refused:
            inbox.update_document(self.reload(typed_in), self.document(typed_in), self.manager, {"doc_type": "annat"})
        inbox.update_document(self.reload(not_yet), self.document(not_yet), self.manager, {"doc_type": "annat"})

        self.assertEqual(refused.exception.status, 409)
        self.assertEqual([self.document(item).doc_type for item in (typed_in, not_yet)], ["arsblankett", "annat"])

    def test_the_copy_on_the_rabbit_survives_every_rule(self):
        old = NOW - inbox.months(36)
        copies = []
        for state in ("klar", "skrap", "ofullstandig", "tagen", "dubblett"):
            item = self.make(old, state=state, closed_at=old if state in inbox.CLOSED_STATES else None)
            copies.append(self.with_copy(item))
        db.InboxItem.update(state_changed_at=old).execute()

        purge.run(NOW)

        for copy in copies:
            self.assertEqual(db.InboxDocument.get_by_id(copy.id).public_path, copy.public_path)
            self.assertTrue(self.exists(copy.public_path))
            self.assertIsNone(db.InboxDocument.get_by_id(copy.id).original_path)  # the original did go


class TestLogs(PurgeTest):
    def test_who_opened_an_item_is_forgotten_after_13_months(self):
        limit = NOW - inbox.months(13)
        item = self.make()
        kept = db.InboxEvent.create(item=item, user=self.manager, kind="oppnad", at=limit + MINUTE)
        gone = db.InboxEvent.create(item=item, user=self.manager, kind="oppnad", at=limit - MINUTE)
        other = db.InboxEvent.create(item=item, user=self.manager, kind="tagen", at=limit - MINUTE)
        self.assertEqual(purge.purge_opened(NOW), 1)
        self.assertEqual(
            {e.id for e in db.InboxEvent.select().where(db.InboxEvent.id.in_([kept.id, gone.id, other.id]))},
            {kept.id, other.id},
        )
        self.assertIdempotent(purge.purge_opened)

    def test_the_gmail_readers_rows_go_after_60_days(self):
        limit = NOW - timedelta(days=60)
        db.GmailProcessed.create(gmail_message_id="kept", kind="ignored", at=limit + MINUTE)
        db.GmailProcessed.create(gmail_message_id="gone", kind="item", item=self.make(), at=limit - MINUTE)
        self.assertEqual(purge.purge_gmail_processed(NOW), 1)
        self.assertEqual([r.gmail_message_id for r in db.GmailProcessed.select()], ["kept"])
        self.assertIdempotent(purge.purge_gmail_processed)


class TestSenderAddress(PurgeTest):
    def test_the_nightly_job_drops_a_closed_items_address_also_with_the_gmail_job_off(self):
        limit = NOW - timedelta(days=30)
        kept = self.make(state="klar", closed_at=limit + MINUTE, kind="mail")
        gone = self.make(state="klar", closed_at=limit - MINUTE, kind="mail")
        rows = {}
        for item in (kept, gone):
            db.InboxItem.update(sender_address="avsandare@example.org").where(db.InboxItem.id == item.id).execute()
            rows[item.id] = mail.enqueue_mail("inlasning.klar", "inbox_sender", item.id, {"item_id": item.id})
            db.MailMessage.update(address_hash="cd" * 32).where(db.MailMessage.id == rows[item.id]).execute()
        self.assertEqual(settings.gmail.mode, "off")

        purge.run(NOW)

        self.assertEqual(self.reload(kept).sender_address, "avsandare@example.org")  # its mail is on its way
        self.assertIsNone(self.reload(gone).sender_address)
        self.assertIsNone(db.MailMessage.get_by_id(rows[gone.id]).address_hash)
        self.assertIsNotNone(db.MailMessage.get_by_id(rows[kept.id]).address_hash)


class TestSafety(PurgeTest):
    def test_a_path_outside_the_originals_folder_is_never_removed(self):
        outside = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, outside, True)
        victim = os.path.join(outside, "keep.jpg")
        with open(victim, "wb") as out:
            out.write(b"not the queue's")
        named = [
            victim,
            os.path.relpath(victim, self.folder),
            "inkorg/original/../../../" + os.path.relpath(victim, os.path.dirname(self.folder)),
            self.write("inkorg/kopia/elsewhere.jpg"),
        ]
        items = [self.make(NOW - inbox.months(13)) for _ in named]
        for item, path in zip(items, named, strict=True):
            db.InboxDocument.update(original_path=path).where(db.InboxDocument.item == item.id).execute()

        with self.assertLogs(purge.logger, "WARNING") as logs:
            purge.purge_originals(NOW)

        self.assertTrue(os.path.exists(victim))
        self.assertTrue(self.exists("inkorg/kopia/elsewhere.jpg"))
        self.assertEqual(
            logs.output, ["WARNING:herdbook.inbox_purge:Kept 4 inbox files named outside the originals folder"]
        )


class TestOrphans(PurgeTest):
    def aged(self, relative, age):
        path = os.path.join(self.folder, self.write(relative))
        os.utime(path, ((NOW - age).timestamp(),) * 2)
        return relative

    def test_files_no_row_names_go_after_a_day_and_nothing_else(self):
        document = self.with_copy(self.make())
        os.utime(self.stored(document), ((NOW - timedelta(days=30)).timestamp(),) * 2)  # named: stays however old
        old = timedelta(days=2)
        orphans = [
            self.aged("inkorg/original/lost.jpg", old),  # its removal failed after the commit
            self.aged("inkorg/original/lost.jpg.0a1b.tmp", old),  # a write that died half way
            self.aged("inkorg/kopia/999.jpg", old),
        ]
        kept = [
            self.aged("inkorg/original/uploading.jpg", timedelta(hours=1)),  # its upload has not committed yet
            self.aged("inkorg/original/sub/deeper.jpg", old),  # not directly in the folder
            self.aged("inkorg/elsewhere.jpg", old),
        ]
        outside = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, outside, True)
        victim = os.path.join(outside, "keep.jpg")
        with open(victim, "wb") as out:
            out.write(b"not the queue's")
        os.symlink(victim, os.path.join(self.folder, "inkorg/original/link.jpg"))
        os.utime(os.path.join(self.folder, "inkorg/original/link.jpg"), ((NOW - old).timestamp(),) * 2)

        with self.assertLogs(purge.logger, "INFO") as logs:
            purge.run(NOW)

        for relative in orphans:
            self.assertFalse(self.exists(relative), relative)
        for relative in kept + [document.original_path, document.public_path, "inkorg/original/link.jpg"]:
            self.assertTrue(os.path.lexists(os.path.join(self.folder, relative)), relative)
        self.assertTrue(os.path.exists(victim))
        self.assertIn("INFO:herdbook.inbox_purge:Inbox purge remove_orphans: 3", logs.output)
        self.assertFalse(any("lost" in line or "999" in line for line in logs.output))  # counts, never names
        self.assertIdempotent(purge.remove_orphans)


class TestJob(PurgeTest):
    def test_the_leader_runs_the_purge_at_night(self):
        lock = os.path.join(tempfile.mkdtemp(), "scheduler.lock")
        with (
            mock.patch.object(herdbook, "SCHEDULER_LOCK_PATH", lock),
            mock.patch.object(ci, "init_redis"),
            mock.patch.object(ci, "start_pubsub_listener"),
            mock.patch.object(ci, "set_cache_and_functions"),
            mock.patch.object(herdbook, "_warm_genetics_in_background"),
            mock.patch.object(herdbook.apscheduler.schedulers.background, "BackgroundScheduler") as scheduler_cls,
        ):
            herdbook.initialize_app()
        (job,) = [c for c in scheduler_cls.return_value.add_job.call_args_list if herdbook._purge_inbox in c.args]
        self.assertEqual(job.args[1], "cron")
        self.assertEqual(
            {k: job.kwargs[k] for k in ("hour", "minute", "id", "max_instances")},
            {"hour": 3, "minute": 45, "id": "inbox_purge", "max_instances": 1},
        )
        (wake,) = [
            c for c in scheduler_cls.return_value.add_job.call_args_list if herdbook._wake_waiting_items in c.args
        ]
        self.assertEqual(
            {k: wake.kwargs[k] for k in ("trigger", "hours", "id")},
            {"trigger": "interval", "hours": 1, "id": "inbox_wake"},
        )

        gone = self.make(state="skrap", closed_at=datetime.now(timezone.utc) - timedelta(days=31))  # the job's clock
        with mock.patch.object(herdbook.genetics.ps, "_close_db_connection") as close:
            herdbook._purge_inbox()
        self.assertIsNone(db.InboxItem.get_or_none(db.InboxItem.id == gone.id))
        close.assert_called_once()

    def test_a_failing_rule_skips_none_of_the_others(self):
        gone = self.make(state="skrap", closed_at=NOW - timedelta(days=31))

        def broken(now):
            raise RuntimeError("database gone")

        with (
            mock.patch.object(purge, "RULES", (broken, purge.purge_junk)),
            self.assertLogs(purge.logger, "ERROR"),
        ):
            purge.run(NOW)
        self.assertIsNone(db.InboxItem.get_or_none(db.InboxItem.id == gone.id))
