"""
#602: a buyer's certificate of a rabbit born in another herd. "Ny kanin" saves the rabbit and its sale to the item's
herd in one step, and the item never closes while a bought rabbit lacks its sale. The synthetic registry of
test_inbox_proposal: the item is sent in for G1, the new rabbit G9001-2511 is born in its mother's herd G9001.
"""

import uuid
from datetime import date

import utils.database as db
import utils.inbox as inbox
import utils.sale_request as sale_request
from blueprints.inbox import AFTER_SAVE_SOLD as COPY

from tests.ht_helpers import ht_row
from tests.test_inbox_provspara import TrialTest

SALE_DATE = "2025-08-01"
NUMBER = "G9001-2511"


class BuyerTest(TrialTest):
    def save(self, **changes):
        return self.call("spara", self.body(**changes))

    def rabbit(self):
        return db.Individual.get_or_none(db.Individual.number == NUMBER)

    def masked(self):
        """As …/maskning leaves the document (its copy made): done, with a copy on the rabbit."""
        db.InboxDocument.update(done_at=inbox.now(), public_path="inkorg/kopia/test.jpg").where(
            db.InboxDocument.id == self.document.id
        ).execute()
        item = db.InboxItem.get_by_id(self.queue_item.id)
        inbox.close_if_done(item, self.manager)
        return db.InboxItem.get_by_id(item.id)

    def decide(self, document=None, number=NUMBER):
        """The "Köpt kanin" card on a copied certificate: genbanksansvarig registers the sale at once (#450)."""
        body = {"document": (document or self.document).id, "number": number, "seller": "G9001", "buyer": "G1"}
        sold = self.post(f"/{self.queue_item.id}/forsaljningsbegaran", sale_date=SALE_DATE, decide=True, **body)
        self.assertEqual(sold.status_code, 201, sold.get_json())

    def detail(self):
        resp = self.client.get(f"/api/v2/inkorg/{self.queue_item.id}")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return resp.get_json()


class TestTheSaleComesWithTheRabbit(BuyerTest):
    def test_one_save_registers_the_rabbit_and_its_sale_to_the_items_herd(self):
        saved = self.save(sale={"date": SALE_DATE, "buyer": "G1"})
        self.assertEqual(saved.status_code, 201, saved.get_json())
        rabbit = self.rabbit()
        self.assertEqual(rabbit.current_herd.herd, "G1")
        self.assertEqual(saved.get_json()["individual"]["herd"]["herd"], "G1")  # the answer too, after the sale (Codex)
        document = db.InboxDocument.get_by_id(self.document.id)
        self.assertIsNotNone(document.herd_tracking_id)
        row = db.HerdTracking.get_by_id(document.herd_tracking_id)
        self.assertEqual((row.herd.herd, row.herd_tracking_date), ("G1", date(2025, 8, 1)))
        events = [(e.kind, (e.detail or {}).get("action")) for e in self.queue_item.events.order_by(db.InboxEvent.id)]
        self.assertIn(("sparad", "ny_kanin"), events)
        self.assertIn(("sparad", "overlatelse"), events)
        self.assertIsNone(self.detail()["sale_missing"])
        self.assertEqual(self.masked().state, "klar")  # nothing missing: the copy closes it, as before

    def test_a_refused_sale_saves_no_rabbit(self):
        for name, sale, field in (
            ("before 43 days", {"date": "2025-05-20", "buyer": "G1"}, "sale"),
            ("no date", {}, "sale"),
            ("not a date", {"date": "1 augusti", "buyer": "G1"}, "sale"),
        ):
            with self.subTest(name):
                saved = self.save(sale=sale)
                self.assertEqual(saved.status_code, 400, saved.get_json())
                self.assertEqual(saved.get_json().get("field"), field)
                self.assertIsNone(self.rabbit())
                self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual_id)

    def test_the_trial_says_the_sale_is_registered(self):
        plan = self.trial(self.body(sale={"date": SALE_DATE, "buyer": "G1"}))["plan"]
        self.assertEqual(
            plan[-2:],
            [
                f"Försäljningen till G1 registreras med datum {SALE_DATE}.",
                COPY,
            ],
        )
        self.assertIsNone(self.rabbit())

    def test_the_buyer_the_form_showed_must_still_be_the_items_herd(self):
        # Codex 2026-12-18: a tab left open while the item's herd was changed in another
        for sale, status in (({"date": SALE_DATE}, 400), ({"date": SALE_DATE, "buyer": "G9003"}, 409)):
            with self.subTest(sale):
                saved = self.save(sale=sale)
                self.assertEqual(saved.status_code, status, saved.get_json())
                self.assertIsNone(self.rabbit())

    def test_an_item_without_a_herd_has_nothing_to_sell_to(self):
        db.InboxItem.update(herd=None).where(db.InboxItem.id == self.queue_item.id).execute()
        saved = self.save(sale={"date": SALE_DATE, "buyer": "G1"})
        self.assertEqual(saved.status_code, 400, saved.get_json())
        self.assertIsNone(self.rabbit())

    def test_the_helper_saves_both_as_well(self):
        inbox.take(db.InboxItem.get_by_id(self.queue_item.id), self.helper, over=True)
        self.login("hjalp")
        saved = self.save(sale={"date": SALE_DATE, "buyer": "G1"})
        self.assertEqual(saved.status_code, 201, saved.get_json())
        self.assertEqual(self.rabbit().current_herd.herd, "G1")


class TestTheItemWaitsForTheSale(BuyerTest):
    def test_a_bought_rabbit_without_its_sale_keeps_the_item_open(self):
        saved = self.save()  # the rabbit only: it stays in G9001
        self.assertEqual(saved.status_code, 201, saved.get_json())
        self.assertEqual(self.masked().state, "tagen")
        missing = self.detail()["sale_missing"]
        rabbits = [{"document": self.document.id, "number": NUMBER, "herd": "G9001"}]
        self.assertEqual(missing, {"document": self.document.id, "number": NUMBER, "herd": "G9001", "rabbits": rabbits})
        closed = self.post(f"/{self.queue_item.id}/lage", state="klar")
        self.assertEqual(closed.status_code, 409, closed.get_json())
        self.assertEqual(
            closed.get_json()["detail"],
            f"{NUMBER} står i G9001. Registrera försäljningen till G1 innan ärendet blir klart.",
        )
        self.decide()
        self.assertEqual(db.InboxItem.get_by_id(self.queue_item.id).state, "klar")  # the sale was all that was left

    def test_the_answer_to_another_certificate_does_not_close_it(self):
        # Two bought rabbits: the mother's sale registered from her certificate, the new rabbit's not.
        other = db.InboxDocument.create(
            item=self.queue_item.id,
            original_path="inkorg/original/y.jpg",
            sha256="2".rjust(64, "0"),
            mime="image/jpeg",
            doc_type="intyg",
            individual=self.mother.id,
            done_at=inbox.now(),
            public_path="inkorg/kopia/y.jpg",
        )
        self.save()
        self.assertEqual(self.masked().state, "tagen")
        self.decide(document=other, number="G9001-2211")
        self.assertEqual(db.InboxItem.get_by_id(self.queue_item.id).state, "tagen")
        self.assertEqual(self.detail()["sale_missing"]["number"], NUMBER)

    def test_a_voided_sale_to_the_items_herd_is_not_one(self):
        self.save()
        ht_row(
            "TRANSFER",
            individual=self.rabbit(),
            herd=db.Herd.get(db.Herd.herd == "G1"),
            herd_tracking_date=date(2025, 8, 1),
            voided_at=inbox.now(),
            voided_by_user_id=self.manager.id,
            voided_operation_id=uuid.uuid4(),
            voided_reason="Fel kanin.",
        )
        self.assertEqual(self.masked().state, "tagen")

    def test_the_sale_saved_with_the_rabbit_voided_is_none(self):
        # Codex 2026-12-18: the document kept its herd_tracking_id, so the voided sale still counted.
        saved = self.save(sale={"date": SALE_DATE, "buyer": "G1"})
        self.assertEqual(saved.status_code, 201, saved.get_json())
        row = db.InboxDocument.get_by_id(self.document.id).herd_tracking_id
        db.HerdTracking.update(
            voided_at=inbox.now(),
            voided_by_user_id=self.manager.id,
            voided_operation_id=uuid.uuid4(),
            voided_reason="Fel köpare.",
        ).where(db.HerdTracking.id == row).execute()
        self.assertEqual(self.rabbit().current_herd.herd, "G9001")
        self.assertEqual(self.masked().state, "tagen")

    def test_an_old_no_does_not_answer_for_the_rabbit_saved_since(self):
        # Codex 2026-12-18: a request answered no, the certificate opened again and saved as another rabbit.
        inbox.log_event(self.queue_item, self.manager, inbox.SALE_REQUEST_ENDED, request=0, state="avvisad")
        db.InboxEvent.update(detail={"request": 0, "state": "avvisad", "document": self.document.id}).where(
            db.InboxEvent.kind == inbox.SALE_REQUEST_ENDED
        ).execute()
        self.save()
        self.assertEqual(self.masked().state, "tagen")

    def test_no_sale_on_an_item_with_a_yearly_form(self):
        db.InboxDocument.create(
            item=self.queue_item.id,
            original_path="inkorg/original/z.jpg",
            sha256="3".rjust(64, "0"),
            mime="image/jpeg",
            doc_type="arsblankett",
        )
        saved = self.save(sale={"date": SALE_DATE, "buyer": "G1"})
        self.assertEqual(saved.status_code, 400, saved.get_json())
        self.assertIsNone(self.rabbit())

    def test_klar_utan_forsaljning_closes_it_and_says_so(self):
        self.save()
        self.masked()
        for sent in (True, "ja", [], ["G9001-2512"]):  # only the rabbits the handler saw, all of them
            with self.subTest(sent):
                refused = self.post(f"/{self.queue_item.id}/lage", state="klar", without_sale=sent)
                self.assertEqual(refused.status_code, 409, refused.get_json())
        closed = self.post(f"/{self.queue_item.id}/lage", state="klar", without_sale=[NUMBER])
        self.assertEqual(closed.status_code, 200, closed.get_json())
        item = db.InboxItem.get_by_id(self.queue_item.id)
        self.assertEqual(item.state, "klar")
        last = item.events.order_by(db.InboxEvent.id.desc()).first()
        self.assertEqual((last.kind, last.detail), ("lage", {"from": "tagen", "to": "klar", "without_sale": [NUMBER]}))
        self.assertEqual(self.rabbit().current_herd.herd, "G9001")  # nothing sold

    def test_klar_utan_forsaljning_names_every_bought_rabbit(self):
        # Codex and Opus 2026-12-18: the second bought rabbit went unnamed and closed with the first.
        other = db.InboxDocument.create(
            item=self.queue_item.id,
            original_path="inkorg/original/y.jpg",
            sha256="2".rjust(64, "0"),
            mime="image/jpeg",
            doc_type="intyg",
            individual=self.mother.id,
            done_at=inbox.now(),
            public_path="inkorg/kopia/y.jpg",
        )
        self.save()
        self.masked()
        rabbits = self.detail()["sale_missing"]["rabbits"]
        expected = [
            {"document": self.document.id, "number": NUMBER, "herd": "G9001"},
            {"document": other.id, "number": "G9001-2211", "herd": "G9001"},
        ]
        self.assertEqual(rabbits, expected)
        one = self.post(f"/{self.queue_item.id}/lage", state="klar", without_sale=[NUMBER])
        self.assertEqual(one.status_code, 409, one.get_json())
        both = self.post(f"/{self.queue_item.id}/lage", state="klar", without_sale=[NUMBER, "G9001-2211"])
        self.assertEqual(both.status_code, 200, both.get_json())

    def test_a_dismissed_document_does_not_wait(self):
        db.InboxDocument.update(done_at=inbox.now()).where(db.InboxDocument.id == self.document.id).execute()
        item = db.InboxItem.get_by_id(self.queue_item.id)
        inbox.close_if_done(item, self.manager)
        self.assertEqual(db.InboxItem.get_by_id(item.id).state, "klar")

    def test_skrap_and_dubblett_still_close(self):
        self.save()
        self.masked()
        closed = self.post(f"/{self.queue_item.id}/lage", state="skrap")
        self.assertEqual(closed.status_code, 200, closed.get_json())

    def test_a_rabbit_sold_on_from_the_items_herd_does_not_wait(self):
        saved = self.save(sale={"date": SALE_DATE, "buyer": "G1"})  # in G1 from 2025-08-01
        self.assertEqual(saved.status_code, 201, saved.get_json())
        db.InboxDocument.update(herd_tracking_id=None).where(db.InboxDocument.id == self.document.id).execute()
        ht_row("TRANSFER", individual=self.rabbit(), herd=self.h["G9003"], herd_tracking_date=date(2025, 9, 1))
        self.assertEqual(self.rabbit().current_herd.herd, "G9003")
        self.assertEqual(self.masked().state, "klar")

    def test_the_breeders_rabbit_without_a_birth_row_is_not_bought(self):
        # Opus 2026-12-18, round 2: an old rabbit whose first row is a sale; its breeder sends the paper
        db.Individual.update(origin_herd=db.Herd.get(db.Herd.herd == "G1")).where(
            db.Individual.id == self.mother.id
        ).execute()
        db.InboxDocument.update(individual=self.mother.id).where(db.InboxDocument.id == self.document.id).execute()
        self.assertEqual(self.masked().state, "klar")

    def test_the_sellers_own_upload_closes_as_before(self):
        seller_herd = db.Herd.get(db.Herd.herd == "G9001")
        db.InboxItem.update(herd=seller_herd).where(db.InboxItem.id == self.queue_item.id).execute()
        saved = self.save()
        self.assertEqual(saved.status_code, 201, saved.get_json())
        self.assertEqual(self.masked().state, "klar")


class TestTheCopyOfABoughtRabbit(BuyerTest):
    """The certificate of a rabbit in Stamboken, bought: its sale registered from "Köpt kanin", then its copy."""

    def setUp(self):
        super().setUp()
        reading = {"fields": {"individual": {"value": "G9001-2211", "source": "läst"}}, "checks": []}
        db.InboxDocument.update(interpretation_status="klar", proposal=reading).where(
            db.InboxDocument.id == self.document.id
        ).execute()

    def test_the_photo_goes_to_the_rabbit_and_its_copy_closes_the_item(self):
        self.decide(number="G9001-2211")
        document = db.InboxDocument.get_by_id(self.document.id)
        self.assertEqual((document.individual_id, document.done_at), (self.mother.id, None))
        self.assertEqual((document.saved_certificate, document.saved_number), (self.mother.certificate, "G9001-2211"))
        saved = self.queue_item.events.where(db.InboxEvent.kind == "sparad").get()
        self.assertEqual((saved.detail["action"], saved.detail["individual"]), ("pappersintyg", "G9001-2211"))
        self.assertIsNone(saved.user_id)  # Stamboken saved it: the answer did, not whoever gave it (Opus)
        self.assertEqual(db.InboxItem.get_by_id(self.queue_item.id).state, "tagen")  # the copy is left
        self.assertEqual(self.masked().state, "klar")
        ended = self.queue_item.events.where(db.InboxEvent.kind == inbox.SALE_REQUEST_ENDED).get()
        self.assertFalse(ended.detail["told"])  # this sender has no address: the copy's closing mail is the one
        closed = db.MailMessage.select().where(
            (db.MailMessage.kind == "inlasning.klar") & (db.MailMessage.ref_id == self.queue_item.id)
        )
        self.assertEqual(closed.count(), 1)

    def test_the_certificate_sells_no_other_rabbit(self):
        self.decide(number="G9001-2211")
        body = {"document": self.document.id, "number": "G9001-2212", "seller": "G9001", "buyer": "G1"}
        again = self.post(f"/{self.queue_item.id}/forsaljningsbegaran", sale_date=SALE_DATE, decide=True, **body)
        self.assertEqual(again.status_code, 409, again.get_json())

    def test_an_item_closed_before_the_answer_keeps_no_photo(self):
        body = {"document": self.document.id, "number": "G9001-2211", "seller": "G9001", "buyer": "G1"}
        sent = self.post(f"/{self.queue_item.id}/forsaljningsbegaran", sale_date=SALE_DATE, **body)
        self.assertEqual(sent.status_code, 201, sent.get_json())
        db.InboxItem.update(state="skrap").where(db.InboxItem.id == self.queue_item.id).execute()
        request = db.SaleRequest.get(db.SaleRequest.inbox_item_id == self.queue_item.id)
        sale_request.approve(self.manager, request.id, as_manager=True)
        document = db.InboxDocument.get_by_id(self.document.id)
        self.assertIsNone(document.individual_id)
        self.assertIsNotNone(document.done_at)

    def test_the_register_number_alone_is_not_the_papers(self):
        # Codex and Opus 2026-12-18: the form's number is the register's, so the copy is never ticked as checked by it.
        db.InboxDocument.update(proposal={"fields": {}, "checks": []}).where(
            db.InboxDocument.id == self.document.id
        ).execute()
        self.decide(number="G9001-2211")
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).saved_number)

    def test_no_copy_without_the_original(self):
        # Codex 2026-12-18: an original erased while the request waited left a masking that cannot be done.
        db.InboxDocument.update(original_path=None).where(db.InboxDocument.id == self.document.id).execute()
        self.decide(number="G9001-2211")
        document = db.InboxDocument.get_by_id(self.document.id)
        self.assertEqual((document.individual_id, document.done_at is not None), (None, True))

    def test_a_digital_certificate_read_off_the_photo_has_no_copy(self):
        # Codex 2026-12-18: cert_format is seldom set; the number read is a digital certificate's.
        db.Individual.update(digital_certificate=700123).where(db.Individual.id == self.mother.id).execute()
        reading = {
            "fields": {"paper_certificate": {"value": "700123", "source": "läst"}},
            "checks": [],
        }
        db.InboxDocument.update(proposal=reading).where(db.InboxDocument.id == self.document.id).execute()
        self.decide(number="G9001-2211")
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual_id)

    def test_a_dismissed_duplicate_does_not_mail_again(self):
        # Opus 2026-12-18: the answer told the sender; a dismissed second photo must not bring inlasning.klar.
        db.InboxDocument.create(
            item=self.queue_item.id,
            original_path="inkorg/original/d.jpg",
            sha256="4".rjust(64, "0"),
            mime="image/jpeg",
            doc_type="intyg",
            done_at=inbox.now(),
        )
        self.decide(number="G9001-2211")
        ended = self.queue_item.events.where(db.InboxEvent.kind == inbox.SALE_REQUEST_ENDED).get()
        ended.detail = {**ended.detail, "told": True}  # as when forsaljning.svar reached the sender
        ended.save()
        self.assertEqual(self.masked().state, "klar")
        closed = db.MailMessage.select().where(
            (db.MailMessage.kind == "inlasning.klar") & (db.MailMessage.ref_id == self.queue_item.id)
        )
        self.assertFalse(closed.exists())

    def test_an_approved_sale_voided_before_the_copy_is_none(self):
        # Codex 2026-12-18, round 2: the answer's event hid the voided sale, and the copy closed the item
        self.decide(number="G9001-2211")
        row = db.SaleRequest.get(db.SaleRequest.inbox_item_id == self.queue_item.id).herd_tracking_id
        db.HerdTracking.update(
            voided_at=inbox.now(),
            voided_by_user_id=self.manager.id,
            voided_operation_id=uuid.uuid4(),
            voided_reason="Fel köpare.",
        ).where(db.HerdTracking.id == row).execute()
        self.assertEqual(self.masked().state, "tagen")

    def test_a_rabbit_with_a_digital_certificate_gets_no_paper_copy(self):
        # Codex 2026-12-18, round 2: a digital certificate recognised leaves no paper_certificate in the proposal
        db.Individual.update(digital_certificate=700124).where(db.Individual.id == self.mother.id).execute()
        self.decide(number="G9001-2211")
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual_id)

    def test_a_number_the_reading_derived_is_not_the_papers(self):
        # Codex 2026-12-18, round 2: read M9001 2211, derived G9001-2211 from the register
        field = {"value": "G9001-2211", "source": "härlett", "read": "M9001 2211"}
        db.InboxDocument.update(proposal={"fields": {"individual": field}, "checks": []}).where(
            db.InboxDocument.id == self.document.id
        ).execute()
        self.decide(number="G9001-2211")
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).saved_number)

    def test_an_old_told_answer_does_not_silence_the_closing_mail(self):
        # Codex 2026-12-18, round 2: a told no, then the certificate saved again: its closing is news
        item = db.InboxItem.get_by_id(self.queue_item.id)
        inbox.log_event(item, self.manager, inbox.SALE_REQUEST_ENDED, request=0, state="avvisad", told=True)
        ended = item.events.where(db.InboxEvent.kind == inbox.SALE_REQUEST_ENDED).get()
        ended.detail = {**ended.detail, "document": self.document.id}
        ended.save()
        self.assertTrue(inbox.told_by_answers(item))
        inbox.log_event(item, self.manager, "sparad", document=self.document.id, action="pappersintyg")
        self.assertFalse(inbox.told_by_answers(item))

    def test_a_digital_certificate_has_no_copy(self):
        db.InboxDocument.update(cert_format="digitalt_v2").where(db.InboxDocument.id == self.document.id).execute()
        self.decide(number="G9001-2211")
        document = db.InboxDocument.get_by_id(self.document.id)
        self.assertIsNone(document.individual_id)
        self.assertEqual(self.detail()["documents"][0]["sold_individual"], "G9001-2211")  # still shown (Opus)
        self.assertIsNotNone(document.done_at)
        self.assertEqual(db.InboxItem.get_by_id(self.queue_item.id).state, "klar")


class TestReopen(BuyerTest):
    def test_a_closed_item_opens_again_with_an_event_and_closes_on_its_sale(self):
        self.save()
        db.InboxDocument.update(done_at=inbox.now(), public_path="inkorg/kopia/test.jpg").where(
            db.InboxDocument.id == self.document.id
        ).execute()
        # As an item closed before #602: the sale was never registered.
        db.InboxItem.update(state="klar", closed_at=inbox.now()).where(db.InboxItem.id == self.queue_item.id).execute()
        opened = self.post(f"/{self.queue_item.id}/lage", state="tagen")
        self.assertEqual(opened.status_code, 200, opened.get_json())
        last = self.queue_item.events.order_by(db.InboxEvent.id.desc()).first()
        self.assertEqual((last.kind, last.detail), ("lage", {"from": "klar", "to": "tagen"}))
        self.decide()
        self.assertEqual(db.InboxItem.get_by_id(self.queue_item.id).state, "klar")


HAND = "Numret G9001-2511 är inskrivet för hand. Kontrollera det mot intyget."


class TestAHandTypedNumber(BuyerTest):
    def test_a_number_the_reading_did_not_give_is_named(self):
        for name, status, read, line in (
            ("no reading", "av", None, HAND),
            ("nothing read", "klar", None, f"{HAND} Bildtolkningen läste inget nummer."),
            (
                "read unsure",
                "klar",
                "G9001 2521",
                "Bildtolkningen läste G9001 2521, inte G9001-2511. Kontrollera numret mot intyget.",
            ),
        ):
            with self.subTest(name):
                if read is None:
                    proposal = {"fields": {}, "checks": []} if status == "klar" else None
                    db.InboxDocument.update(proposal=proposal, interpretation_status=status).where(
                        db.InboxDocument.id == self.document.id
                    ).execute()
                else:
                    self.read(paper_number=read)
                self.assertIn(line, self.trial(self.body())["plan"])

    def test_stambokens_number_chosen_in_the_dialog_is_not(self):
        # The paper's number as read; Stamboken gives another, and the handler chose it (number_conflict).
        self.litter("G9001", "G9004-2112", "G9004-2011", date(2025, 3, 1), [])
        proposal = {"fields": {"paper_number": {"value": NUMBER, "source": "läst", "read": "G9001 2511"}}, "checks": []}
        db.InboxDocument.update(interpretation_status="klar", proposal=proposal).where(
            db.InboxDocument.id == self.document.id
        ).execute()
        chosen = {"expected_number": "G9001-2521", "choice": "use_stamboken_number"}
        plan = self.trial(self.body(resolution=chosen))["plan"]
        self.assertIn("Kaninen registreras som G9001-2521. Intyget läggs in när det är rättat.", plan)
        self.assertFalse([line for line in plan if "inskrivet för hand" in line], plan)

    def test_the_herds_end_is_part_of_the_number(self):
        # G900-12511 is another rabbit than G9001-2511: the same digits, the herd cut elsewhere
        db.InboxDocument.update(transcription={"genbanksnr": "G900-12511"}).where(
            db.InboxDocument.id == self.document.id
        ).execute()
        self.assertIn(HAND, self.trial(self.body())["plan"])

    def test_the_senders_number_written_another_way_is_not(self):
        for written in ("G 9001-2511", "9001-2511", "g9001 2511"):
            with self.subTest(written):
                db.InboxDocument.update(transcription={"genbanksnr": written}).where(
                    db.InboxDocument.id == self.document.id
                ).execute()
                plan = self.trial(self.body())["plan"]
                self.assertFalse([line for line in plan if "inskrivet för hand" in line], plan)

    def test_a_number_as_read_is_not(self):
        proposal = {"fields": {"paper_number": {"value": NUMBER, "source": "läst", "read": "G9001 2511"}}, "checks": []}
        db.InboxDocument.update(interpretation_status="klar", proposal=proposal).where(
            db.InboxDocument.id == self.document.id
        ).execute()
        plan = self.trial(self.body())["plan"]
        self.assertFalse([line for line in plan if "inskrivet för hand" in line], plan)


class TestAColleaguesItem(BuyerTest):  # #701
    def arrived(self, **detail):
        db.InboxEvent.update(detail={"colleague": True, **detail}).where(
            (db.InboxEvent.item == self.queue_item.id) & (db.InboxEvent.kind == "inkommen")
        ).execute()

    def mailed(self):
        """A colleague's mail, sent or passed on: no uploader."""
        db.InboxItem.update(sender_user=None).where(db.InboxItem.id == self.queue_item.id).execute()
        self.arrived()

    def own_herd(self):
        """A colleague's upload for their own herd."""
        self.arrived(own_herds=[self.queue_item.herd_id])

    def test_no_sale_is_asked_of_a_colleagues_mail_or_upload_for_their_own_herd(self):
        self.save()  # the rabbit stays in G9001, not the item's herd
        for sent in (self.mailed, self.own_herd):
            with self.subTest(sent.__name__):
                sent()
                self.assertIsNone(self.detail()["sale_missing"])
        self.assertEqual(self.masked().state, "klar")

    def test_a_sale_is_asked_of_an_upload_for_anothers_herd(self):
        self.save()
        self.arrived(own_herds=[])
        self.assertEqual(self.detail()["sale_missing"]["number"], NUMBER)
        self.assertEqual(self.masked().state, "tagen")

    def test_a_sale_registered_through_it_and_voided_is_still_missed(self):
        self.own_herd()
        self.save(sale={"date": SALE_DATE, "buyer": "G1"})
        row = db.InboxDocument.get_by_id(self.document.id).herd_tracking_id
        db.HerdTracking.update(
            voided_at=inbox.now(),
            voided_by_user_id=self.manager.id,
            voided_operation_id=uuid.uuid4(),
            voided_reason="Fel kanin.",
        ).where(db.HerdTracking.id == row).execute()
        self.assertEqual(self.detail()["sale_missing"]["number"], NUMBER)
