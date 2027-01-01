"""
#879, #850: the letters about a wrong paper certificate once the rabbit is sold: the breeder is asked what is right, the
one who has the original waits, then corrects it, or hears that it was right; and a herd without an address.
"""

from datetime import date

import utils.database as db
import utils.inbox as inbox
import utils.mail as mail
import utils.wrong_certificate as wrong_certificate

from tests.ht_helpers import ht_row
from tests.test_inbox_reconcile import TYPED
from tests.test_inbox_skiljer import NewRabbitCase


class TestLetters(NewRabbitCase):
    def setUp(self):
        super().setUp()
        resp = self.post(f"{self.path}/spara", **self.body, **self.answers(), **self.SALE)
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.rabbit = self.born()
        for herd in ("G9001", "G1"):
            self.holder(herd)

    def holder(self, number, email="default"):
        herd = db.Herd.get(db.Herd.herd == number)
        membership = db.Membership.create(member_number=900 + herd.id)
        db.Herd.update(membership=membership).where(db.Herd.id == herd.id).execute()
        address = f"{number.lower()}@example.com" if email == "default" else email
        return db.Member.create(first_name="Inne", last_name=number, email=address, membership=membership)

    def write(self, herd, letter=None, **extra):
        body = {"herd": herd, "text": "Hej! Ett brev.", "new_paper_for": self.document.id, **extra}
        if letter:
            body["paper_letter"] = letter
        return self.post(f"/{self.queue_item.id}/fraga-besattning", **body)

    def sent(self, herd, letter=None, **extra):
        """The letter's event id."""
        resp = self.write(herd, letter, **extra)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return self.last().id

    def last(self):
        asked = db.InboxEvent.select().where(db.InboxEvent.kind == "fraga")
        return asked.order_by(db.InboxEvent.id.desc()).first()

    def mails(self):
        return [
            (db.Herd.get_by_id(m.herd).herd, mail.render(m.kind, mail.MAIL_KINDS[m.kind].build(m.params)))
            for m in db.MailMessage.select().where(db.MailMessage.kind == "inlasning.fraga").order_by(db.MailMessage.id)
        ]

    def case_state(self):
        return db.InboxItem.get_by_id(self.queue_item.id).state

    def answer(self, question):
        inbox.add_answer(inbox.lock_item(self.queue_item.id), {"text": "Ok", "question": question})
        return self.case_state()

    def page(self):
        self.login("spec")
        shown = self.client.get(f"/api/v2/individual/{self.rabbit.number}").get_json()
        self.login("man")
        return shown["paper_certificate_told"]

    def waits(self):
        return self.shown()["paper_waits"]

    def outside(self):
        genebank = self.h["G9001"].genebank_id
        return db.Herd.get_or_none(db.Herd.herd == "GX1") or db.Herd.create(herd="GX1", genebank=genebank)

    def sell(self, herd, day):
        ht_row(individual=self.rabbit, herd=herd, kind="TRANSFER", herd_tracking_date=day)

    def test_the_case_says_who_has_the_original(self):
        waits = self.waits()
        self.assertEqual((waits["holder"], waits["holder_mail"]), ("G9001", True))
        self.assertEqual(waits["sold"], {"herd": "G1", "outside": False, "mail": True})
        self.sell(self.h["G9003"], date(2025, 9, 1))
        self.assertEqual(self.waits()["sold"], {"herd": "G9003", "outside": False, "mail": False})
        outside = self.outside()
        self.sell(outside, date(2025, 10, 1))
        self.assertEqual(self.waits()["sold"], {"herd": "G9003", "outside": True, "mail": False})  # not the breeder
        self.sell(self.h["G9001"], date(2025, 11, 1))  # bought back
        self.assertIsNone(self.waits()["sold"])

    def test_the_wait_is_for_the_breeder_and_then_for_the_one_who_corrects(self):
        told = self.sent("G1", "vanta")
        self.assertEqual(self.case_state(), "tagen")  # nothing to wait for yet
        asked = self.sent("G9001")
        self.assertEqual(self.case_state(), "vantar_uppfodare")
        late = self.sent("G1", "vanta")  # also during the wait
        self.assertNotIn("further", self.last().detail)
        for letter in (told, late):
            self.assertEqual(self.answer(letter), "vantar_uppfodare")
        self.assertFalse(self.page())
        self.assertEqual(self.answer(asked), "tagen")
        corrects = self.sent("G1", "ratta")
        self.assertEqual(self.case_state(), "vantar_uppfodare")
        self.assertTrue(self.page())
        self.assertEqual(self.answer(corrects), "tagen")
        self.sent("G1", "klart")
        self.assertEqual(self.case_state(), "tagen")
        # the letter to the breeder is the one that the save must have seen (#832)
        self.assertEqual(self.shown()["new_paper_asked"], asked)
        self.sell(self.h["G9003"], date(2025, 9, 1))  # the next owner has no letter
        self.assertFalse(self.page())

    def test_each_letter_goes_only_to_the_one_it_is_for(self):
        self.holder("G9003")
        for letter in inbox.PAPER_LETTERS:
            for herd, status in (("G9001", 409), ("G9003", 409), (self.outside().herd, 400)):
                with self.subTest(letter=letter, herd=herd):
                    self.assertEqual(self.write(herd, letter).status_code, status)
        self.assertEqual(self.write("G1").status_code, 409)  # what is right is the breeder's to say
        self.assertEqual(self.write("G1", "annat").status_code, 400)
        resp = self.post(f"/{self.queue_item.id}/fraga-besattning", herd="G1", text="Hej!", paper_letter="vanta")
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(self.mails(), [])

    def test_no_part_of_the_photo_goes_along(self):
        part = {"document": self.document.id, "crop": {"x": 0, "y": 0, "w": 1, "h": 0.5}, "rotation": 0}
        for herd, letter in (("G9001", None), ("G1", "vanta")):
            with self.subTest(herd):
                resp = self.write(herd, letter, **part, straighten=0)
                self.assertEqual(resp.status_code, 400, resp.get_json())
                self.assertIn("en del av fotot", resp.get_json()["detail"])
        self.assertEqual(self.mails(), [])

    def test_nothing_to_correct_once_it_is_saved_as_right(self):
        self.sent("G1", "vanta")
        seen = {"seen_wrong": self.waits()["event"]}
        right = {**self.paper_of(self.rabbit), "compared": {"farfar": TYPED["farfar"]}}
        resp = self.post(f"{self.path}/spara", **right, **seen)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        for letter in ("vanta", "ratta"):
            self.assertEqual(self.write("G1", letter).status_code, 409)
        self.sent("G1", "klart")

    def test_the_mail_is_the_letter(self):
        self.sent("G9001")
        self.sent("G1", "vanta")
        subject = f"Om ett pappersintyg i Stamboken (ärende {self.queue_item.id})"
        last = {
            "G9001": "Behåll ärendenumret i ämnesraden när du svarar.",
            "G1": "Vill du svara? Behåll ärendenumret i ämnesraden.",
        }
        self.assertEqual([herd for herd, _ in self.mails()], ["G9001", "G1"])
        for herd, (title, text, *_) in self.mails():
            self.assertEqual(title, subject)
            self.assertTrue(text.startswith(f"Hej! Ett brev.\n\n{last[herd]}"), text)

    def test_a_herd_without_an_address_is_noted_by_hand(self):
        """#850"""
        db.Member.update(email=None).execute()
        self.assertEqual((self.waits()["holder_mail"], self.waits()["sold"]["mail"]), (False, False))
        self.assertEqual(self.write("G9001").status_code, 409)
        asked = self.sent("G9001", by_hand=True)
        self.assertEqual(self.case_state(), "vantar_uppfodare")
        self.assertEqual(self.shown()["new_paper_asked"], asked)
        self.assertTrue(self.last().detail["by_hand"])
        inbox.take(inbox.lock_item(self.queue_item.id), self.manager, over=False)
        self.sent("G1", "ratta", by_hand=True)
        self.assertEqual((self.case_state(), self.page()), ("vantar_uppfodare", True))
        self.assertEqual(self.mails(), [])

    def test_a_corrected_copy_when_the_original_is_gone(self):
        new, path = self.new_photo()
        body = self.paper_of(self.rabbit)
        resp = self.post(f"{path}/spara", **body, original_gone=True)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        saved = db.InboxEvent.select().where(db.InboxEvent.kind == "sparad").order_by(db.InboxEvent.id.desc()).first()
        self.assertEqual((saved.detail["document"], saved.detail["original_gone"]), (new.id, True))
        self.assertEqual(wrong_certificate.warning(self.born()), "kontrolleras")

    def test_the_form_says_that_it_is_sold(self):
        _, path = self.new_photo()
        asked = {"mode": "pappersintyg", "individual": self.rabbit.number}
        self.assertIs(self.post(f"{path}/avstamning", **asked).get_json().get("sold"), True)
        self.assertNotIn("sold", self.post(f"{path}/avstamning", **asked, buying=True).get_json())
