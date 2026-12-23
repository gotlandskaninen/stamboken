"""#676: "Skriv till genbanksansvarig" on a rabbit's page, and why a rabbit is inactive."""

import uuid
from datetime import date, datetime, timedelta

import utils.database as db
import utils.inbox as inbox
import utils.inbox_purge as inbox_purge
import utils.mail as mail
import utils.rabbit_question as rabbit_question
from utils.arsrapport import HELP_LIMIT

from tests.test_endpoints import FlaskTest


class TestRabbitQuestion(FlaskTest):
    def setUp(self):
        super().setUp()
        self.rabbit = self.individuals[3]  # G1-2112 in the owner's herd
        db.User.update(email="owner@example.com").where(db.User.id == self.owner.id).execute()
        self.owner = db.User.get_by_id(self.owner.id)

    def login(self, user):
        self.app.get("/api/logout")
        response = self.app.post("/api/login", json={"username": user.email, "password": "pass"})
        self.assertEqual(response.status_code, 200)

    def ask(self, text="Fel födelsedatum, ska vara 1 maj.", user=None, **body):
        self.login(user or self.owner)
        url = f"/api/v2/individual/{self.rabbit.number}/fraga"
        return self.app.post(url, json={"id": self.rabbit.id, "text": text, **body})

    def questions(self):
        return db.InboxItem.select().where(db.InboxItem.ref_data.has_key(inbox.RABBIT_QUESTION))

    def test_the_question_reaches_the_queue_with_a_receipt(self):
        response = self.ask("  Fel födelsedatum, ska vara 1 maj. ")
        self.assertEqual(response.status_code, 201, response.get_json())
        item = db.InboxItem.get_by_id(response.get_json()["id"])
        self.assertEqual(
            (item.kind, item.state, item.ref_type, item.sender_user_id, item.herd_id, item.message),
            (
                "meddelande",
                "ny",
                None,
                self.owner.id,
                self.rabbit.current_herd.id,
                f"Fråga om {self.rabbit.number}: Fel födelsedatum, ska vara 1 maj.",
            ),
        )
        told = db.Notice.select().where(db.Notice.item == item.id, db.Notice.kind == "ny_post")
        self.assertEqual({n.user_id for n in told}, {self.manager.id})
        (row,) = db.MailMessage.select().where(db.MailMessage.ref_id == item.id)
        self.assertEqual((row.kind, row.recipient_kind, row.recipient_id), ("inlasning.kvitto", "user", self.owner.id))
        subject, _ = mail.render(row.kind, mail.MAIL_KINDS[row.kind].build(row.params))
        self.assertEqual(subject, f"Vi har fått ditt meddelande (ärende {item.id})")
        self.assertEqual(inbox.sender_recipient(item), ("user", self.owner.id))  # who the manager's answer goes to
        self.login(self.manager)
        shown = self.app.get(f"/api/v2/inkorg/{item.id}").get_json()
        self.assertEqual(shown["mentioned_individuals"], [self.rabbit.number])  # the manager's link to the rabbit

    def test_the_same_open_question_again_is_the_same_item(self):
        first = self.ask().get_json()["id"]
        self.assertEqual(self.ask().get_json()["id"], first)
        self.assertNotEqual(self.ask("Något annat").get_json()["id"], first)
        db.InboxItem.update(state="klar", closed_at=datetime.now()).where(db.InboxItem.id == first).execute()
        self.assertNotEqual(self.ask().get_json()["id"], first)  # answered, and asked anew

    def test_at_most_five_about_one_rabbit(self):
        for n in range(HELP_LIMIT):
            self.assertEqual(self.ask(f"Fråga {n}").status_code, 201)
        response = self.ask("En till")
        self.assertEqual(response.status_code, 409)
        self.assertIn("fem frågor om den här kaninen", response.get_json()["detail"])
        self.assertEqual(self.questions().count(), HELP_LIMIT)
        self.rabbit = self.individuals[0]
        self.assertEqual(self.ask().status_code, 201)  # another rabbit has its own five

    def test_refused(self):
        self.login(self.owner)
        cases = [
            ("no text", self.ask("  "), 400),
            ("text that is not text", self.ask(5), 400),
            ("too long", self.ask("a" * (inbox.MAX_NOTE + 1)), 400),
            ("another rabbit has the number now", self.ask(id=self.individuals[0].id), 409),
            ("no id", self.ask(id=None), 409),
            ("someone who only may see the rabbit", self.ask(user=self.viewer), 403),
            ("the manager, who corrects it directly", self.ask(user=self.manager), 403),
        ]
        for name, response, status in cases:
            with self.subTest(name):
                self.assertEqual(response.status_code, status, response.get_json())
        self.assertEqual(self.questions().count(), 0)

    def test_a_sold_rabbit_is_no_longer_the_sellers_to_ask_about(self):
        other = self.herds[1]
        db.HerdTracking.create(
            individual=self.rabbit.id,
            herd=other,
            from_herd=self.rabbit.current_herd,
            herd_tracking_date=date.today(),
            kind="TRANSFER",
            operation_id=uuid.uuid4(),
        )
        self.assertEqual(self.ask().status_code, 403)

    def test_the_number_changes_after_the_question(self):
        """The number in the text may be another rabbit's by then: the item still leads to the one asked about."""
        sibling, old = self.individuals[0], self.rabbit.number
        item_id = self.ask().get_json()["id"]
        for number, rabbit in (("G1-9999", sibling), (sibling.number, self.rabbit), (old, sibling)):
            db.Individual.update(number=number).where(db.Individual.id == rabbit.id).execute()
        self.rabbit = db.Individual.get_by_id(self.rabbit.id)
        self.login(self.manager)
        shown = self.app.get(f"/api/v2/inkorg/{item_id}").get_json()
        self.assertEqual(shown["mentioned_individuals"], [self.rabbit.number])
        self.assertEqual(self.ask().get_json()["id"], item_id)  # the same question, sent again from the new page

    def test_the_number_repeated_in_the_question_is_not_the_siblings(self):
        sibling, old = self.individuals[0], self.rabbit.number
        text = f"{old} har fel födelsedatum, {sibling.number} har rätt"
        item_id = self.ask(text).get_json()["id"]
        self.login(self.manager)
        read = lambda: self.app.get(f"/api/v2/inkorg/{item_id}").get_json()["mentioned_individuals"]  # noqa: E731
        self.assertEqual(read(), sorted([old, sibling.number]))
        db.Individual.update(number="G1-9999").where(db.Individual.id == self.rabbit.id).execute()
        db.Individual.update(number=old).where(db.Individual.id == sibling.id).execute()
        self.assertEqual(read(), ["G1-9999"])

    def test_the_number_changes_while_the_question_is_sent(self):
        with self.assertRaises(rabbit_question.RabbitQuestionError) as refused:
            rabbit_question.ask_about(self.owner, self.rabbit.id, "G1-9999", "Fel datum")
        self.assertEqual(refused.exception.status, 409)
        self.assertEqual(self.questions().count(), 0)

    def test_the_sender_reads_the_question_under_mina_inskick(self):
        self.ask()
        mine = self.app.get("/api/v2/inkorg/mina-inskick").get_json()
        rows = mine if isinstance(mine, list) else mine["items"]
        self.assertEqual(rows[0]["question"], f"Fråga om {self.rabbit.number}: Fel födelsedatum, ska vara 1 maj.")

    def test_purged_with_the_other_messages(self):
        item_id = self.ask().get_json()["id"]
        now = datetime.now()
        db.InboxItem.update(state="klar", closed_at=now).where(db.InboxItem.id == item_id).execute()
        inbox_purge.purge_messages(now + timedelta(days=380))
        self.assertTrue(db.InboxItem.select().where(db.InboxItem.id == item_id).exists())
        inbox_purge.purge_messages(now + timedelta(days=420))
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.id == item_id).exists())


class TestInactiveReason(FlaskTest):
    def said(self):
        return self.app.get(f"/api/v2/individual/{self.rabbit.number}").get_json()["inactive_reason"]

    def reason(self):
        self.app.get("/api/logout")
        self.app.post("/api/login", json={"username": self.owner.email, "password": "pass"})
        shown = self.app.get(f"/api/v2/individual/{self.rabbit.number}").get_json()
        self.assertEqual(shown["is_active"], shown["alive"] and shown["inactive_reason"] is None)
        return shown["inactive_reason"]

    def update(self, **fields):
        db.Individual.update(**fields).where(db.Individual.id == self.rabbit.id).execute()

    def test_each_reason_and_which_one_is_said_first(self):
        self.rabbit = self.individuals[3]
        herd = self.rabbit.current_herd
        tracking = db.HerdTracking.update(herd_tracking_date=date.today()).where(
            db.HerdTracking.individual == self.rabbit.id
        )
        tracking.execute()
        db.Herd.update(is_active=True).where(db.Herd.id == herd.id).execute()
        self.update(certificate="T-676", certificate_date=date.today(), castration_date=None)
        self.assertIsNone(self.reason())
        long_ago = date.today() - timedelta(days=db.ACTIVE_WINDOW_DAYS + 1)
        self.update(certificate_date=long_ago)
        db.HerdTracking.update(herd_tracking_date=long_ago).where(
            db.HerdTracking.individual == self.rabbit.id
        ).execute()
        self.assertEqual(self.reason(), "not_reported")
        db.Herd.update(is_active=False).where(db.Herd.id == herd.id).execute()
        self.assertEqual(self.reason(), "herd")
        self.update(certificate=None)
        self.assertEqual(self.reason(), "no_certificate")
        current = db.DigitalCertificateV2.create(
            individual=self.rabbit, issued_by=self.admin, file_path="x.pdf", checksum="0"
        )
        self.assertEqual(self.said(), "herd")  # it has one, only the number was lost: the next reason
        db.Herd.update(is_active=True).where(db.Herd.id == herd.id).execute()
        self.assertEqual(self.said(), "not_reported")
        self.update(certificate_date=date.today())
        self.assertIsNone(self.said())
        self.update(certificate_date=long_ago)
        db.Herd.update(is_active=False).where(db.Herd.id == herd.id).execute()
        current.delete_instance()
        db.Herd.update(herd="GX1").where(db.Herd.id == herd.id).execute()
        self.assertEqual(self.reason(), "outside")
        self.update(castration_date=date.today())
        self.assertEqual(self.reason(), "castrated")
        self.update(death_note="2024, slaktad")  # a dead rabbit is dead, not inactive
        self.assertIsNone(self.reason())
