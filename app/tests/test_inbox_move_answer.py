"""An answer that came in as an item of its own moves into the item it answers, and back (#412)."""

from datetime import timedelta

import utils.database as db
import utils.inbox as inbox
import utils.inbox_purge as purge

from tests.inbox_fixtures import encoded, photo
from tests.test_inbox_gmail import GmailTest, message

OTHER = "annan@example.net"


class TestMoveAnswer(GmailTest):
    def setUp(self):
        super().setUp()
        self.fake.deliver(message(body="Hej, ett intyg."))
        self.read()
        (self.target,) = self.items()
        db.InboxItem.update(genebank=self.herds[0].genebank_id, herd=self.herds[0]).where(
            db.InboxItem.id == self.target.id
        ).execute()
        self.login("hjalp")

    def asked(self, **detail):
        """The target waits for the answer to a question since eight days."""
        event = inbox.log_event(self.target, self.helper, "fraga", text="Färg?", to="avsandaren", **detail)
        since = inbox.now() - timedelta(days=8)
        db.InboxEvent.update(at=since).where(db.InboxEvent.id == event.id).execute()
        db.InboxItem.update(state="vantar_uppfodare", assigned_to=self.manager, state_changed_at=since).where(
            db.InboxItem.id == self.target.id
        ).execute()
        return event

    def reply(self, *images, sender=OTHER, auth=None):
        """A mail from another address with the case number in its subject: an item of its own."""
        auth = f"spf=pass smtp.mailfrom={sender}" if auth is None else auth
        subject = f"Re: Fråga (ärende {self.target.id})"
        files = [(f"foto{n}.jpg", "image/jpeg", encoded(image)) for n, image in enumerate(images)]
        self.fake.deliver(message(files=files, sender=sender, auth=auth, subject=subject, body="Svart."))
        self.read()
        item = self.items()[-1]
        self.assertNotEqual(item.id, self.target.id)
        item.received_at = inbox.now()  # the fake Gmail's mails are older than any question here
        item.save(only=[db.InboxItem.received_at])
        return item

    def move(self, item, to=None):
        return self.client.post(f"/api/v2/inkorg/{item.id}/flytta-svar", json={"to": to or self.target.id})

    def undo(self, event):
        return self.client.post(f"/api/v2/inkorg/{self.target.id}/angra-flytt", json={"event": event.id})

    def moved(self):
        return self.target.events.where(db.InboxEvent.kind == "svar").order_by(db.InboxEvent.id.desc()).get()

    def state(self, item):
        return db.InboxItem.get_by_id(item.id).state

    def test_the_answer_ends_the_wait_with_its_photo_and_the_mails_item_closes(self):
        question = self.asked()
        item = self.reply(photo())
        offered = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["answer_to"]
        self.assertEqual((offered["id"], offered["refusal"]), (self.target.id, None))
        self.assertEqual(offered["waiting_on"]["to"], "avsandaren")
        response = self.move(item)
        self.assertEqual((response.status_code, response.get_json()["id"]), (200, self.target.id))
        answer = self.moved().detail
        self.assertEqual((answer["text"].strip(), answer["question"]), ("Svart.", question.id))
        self.assertEqual((answer["moved_from"], answer["unknown_sender"]), (item.id, True))
        self.assertNotIn(OTHER, str(answer))  # never the address
        self.assertEqual(self.state(self.target), "tagen")
        self.assertEqual([d.id for d in self.target.documents if d.id in answer["documents"]], answer["documents"])
        closed = db.InboxItem.get_by_id(item.id)
        self.assertEqual((closed.state, closed.duplicate_of_id, closed.message), ("dubblett", self.target.id, None))
        self.assertEqual(closed.documents.count(), 0)
        notices = db.Notice.select().where(db.Notice.kind == "svar", db.Notice.item == self.target.id)
        self.assertEqual([n.user_id for n in notices], [self.manager.id])  # as for any answer

    def test_it_is_not_the_other_senders_in_mina_inskick(self):
        db.InboxItem.update(sender_user=self.owner).where(db.InboxItem.id == self.target.id).execute()
        self.asked()
        item = self.reply(photo())
        self.move(item)
        (mine,) = inbox.my_uploads(self.owner)
        self.assertNotIn("Svart.", str(mine))
        self.assertEqual(inbox._others_documents([self.target]), set(self.moved().detail["documents"]))

    def test_an_undone_move_restores_both_items_and_the_wait(self):
        self.asked()
        item = self.reply(photo())
        before = {i.id: (i.state, i.state_changed_at) for i in self.items()}
        documents = [d.id for d in item.documents]
        self.move(item)
        response = self.undo(self.moved())
        self.assertEqual((response.status_code, response.get_json()["id"]), (200, item.id))
        self.assertEqual({i.id: (i.state, i.state_changed_at) for i in self.items()}, before)
        back = db.InboxItem.get_by_id(item.id)
        self.assertEqual((back.message.strip(), back.duplicate_of_id, back.sender_address), ("Svart.", None, OTHER))
        self.assertEqual([d.id for d in back.documents], documents)
        self.assertFalse(self.target.events.where(db.InboxEvent.kind == "svar").exists())
        self.assertEqual(self.move(back).status_code, 200)  # and may be moved again

    def test_an_undone_move_leaves_a_state_changed_since(self):
        self.asked()
        self.move(self.reply())
        db.InboxItem.update(state="tagen").where(db.InboxItem.id == self.target.id).execute()
        inbox.log_event(self.target, self.manager, "lage", to="tagen")
        self.assertEqual(self.undo(self.moved()).status_code, 200)
        self.assertEqual(self.state(self.target), "tagen")

    def test_a_saved_photo_stops_the_move_and_its_undo(self):
        item = self.reply(photo())
        document = item.documents.get()
        individual = db.Individual.select().first()
        link = db.InboxDocument.update(individual=individual).where(db.InboxDocument.id == document.id)
        link.execute()
        self.assertEqual(self.move(item).status_code, 409)
        db.InboxDocument.update(individual=None).where(db.InboxDocument.id == document.id).execute()
        self.assertEqual(self.move(item).status_code, 200)
        link.execute()
        self.assertEqual(self.undo(self.moved()).status_code, 409)
        self.assertEqual(self.state(item), "dubblett")

    def test_only_into_the_open_item_it_may_be_about_and_by_one_who_works_there(self):
        item = self.reply()
        other = db.InboxItem.create(kind="mail", genebank=self.target.genebank_id)
        self.assertEqual(self.move(item, other.id).status_code, 409)
        self.assertEqual(self.move(item, "1").status_code, 400)
        db.InboxItem.update(assigned_to=self.manager, state="tagen").where(db.InboxItem.id == item.id).execute()
        self.assertEqual(self.move(item).status_code, 409)  # a colleague's
        db.InboxItem.update(assigned_to=None, state="ny").where(db.InboxItem.id == item.id).execute()
        db.InboxItem.update(state="klar").where(db.InboxItem.id == self.target.id).execute()
        self.assertEqual(self.move(item).status_code, 409)
        db.InboxItem.update(state="ny").where(db.InboxItem.id == self.target.id).execute()
        self.login("mhjalp")
        self.assertEqual(self.move(item).status_code, 409)
        self.assertIsNone(self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["answer_to"])
        self.assertEqual(self.state(item), "ny")

    def test_a_mail_gmail_did_not_confirm_says_so(self):
        self.move(self.reply(auth=""))
        self.assertTrue(self.moved().detail["unverified"])

    def test_erasing_the_sender_takes_the_text_and_the_photo_also_when_known_only_later(self):
        for known_later, herd in ((False, self.herds[1]), (True, self.herds[2])):
            with self.subTest(known_later=known_later):
                member = self.holder(herd)
                item = self.reply(photo())
                sender = db.InboxItem.update(member=None if known_later else member).where(db.InboxItem.id == item.id)
                sender.execute()
                self.move(item)
                event = self.moved()
                (document,) = event.detail["documents"]
                db.InboxItem.update(member=member).where(db.InboxItem.id == item.id).execute()
                path = db.InboxDocument.get_by_id(document).original_path
                self.assertIn(path, purge.erase_person_from_inbox(member))
                self.assertNotIn("text", db.InboxEvent.get_by_id(event.id).detail)
                self.assertIsNone(db.InboxDocument.get_by_id(document).original_path)
                self.assertTrue(db.InboxItem.select().where(db.InboxItem.id == self.target.id).exists())

    def test_it_is_purged_with_the_item_it_lies_in_not_with_the_one_it_came_in_as(self):
        item = self.reply(photo())
        self.move(item)
        event = self.moved()
        later = inbox.now() + timedelta(days=31 * 14)
        purge.purge_messages(later)
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.id == item.id).exists())
        self.assertIn("text", db.InboxEvent.get_by_id(event.id).detail)
        self.assertTrue(db.InboxDocument.select().where(db.InboxDocument.id == event.detail["documents"][0]).exists())
        self.assertEqual(self.undo(event).status_code, 409)
