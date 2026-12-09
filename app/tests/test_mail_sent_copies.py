"""The copies of our mail in the mailbox's Sent (#455, docs/mejl.md "Kopian i Skickat"): forget_recipient marks a
recipient's rows, and trash_sent_copies moves the marked copies and every old one of ours to Gmail's trash."""

import email
import email.policy
import time
from email.message import EmailMessage

import requests
import utils.database as db
import utils.mail as mail
from utils.gmail import Gmail

from tests.test_inbox_gmail import FakeGmail, _Response
from tests.test_mail_queue import MailTest

DAY_MS = 24 * 3600 * 1000


class SentGmail(FakeGmail):
    """FakeGmail with the two things the sweep asks: a search (rfc822msgid:, older_than:Nd) and one header."""

    def sent(self, message_id_header, days_old=0):
        msg = EmailMessage()
        msg["From"] = "Stamboken <stamboken@example.org>"
        msg["To"] = "mottagare@example.org"
        msg["Subject"] = "Ett utskick"
        if message_id_header:
            msg["Message-ID"] = message_id_header
        msg.set_content("Hej!")
        gmail_id = self.deliver(msg, labels=("SENT",))
        self.messages[gmail_id]["internalDate"] = str(int(time.time() * 1000) - days_old * DAY_MS)
        return gmail_id

    def _headers(self, gmail_id):
        return email.message_from_bytes(self.messages[gmail_id]["raw"], policy=email.policy.default)

    def request(self, method, url, params=None, json=None, timeout=None):
        path = url.split("/users/me/", 1)[1]
        params = params or {}
        if path == "messages" and params.get("q"):
            listed = super().request(method, url, params={"labelIds": params["labelIds"]}).json()["messages"]
            key, _, value = params["q"].partition(":")
            if key == "rfc822msgid":
                keep = [m for m in listed if (self._headers(m["id"])["Message-ID"] or "").strip("<>") == value]
            else:  # older_than:<n>d
                cutoff = time.time() * 1000 - int(value.rstrip("d")) * DAY_MS
                keep = [m for m in listed if int(self.messages[m["id"]]["internalDate"]) < cutoff]
            self.calls.append((method, path))
            return _Response(200, {"messages": keep})
        if method == "GET" and params.get("format") == "metadata":
            self.calls.append((method, path))
            gmail_id = path.removeprefix("messages/")
            if gmail_id not in self.messages:
                return _Response(404, {"error": "not found"})
            value = self._headers(gmail_id)[params["metadataHeaders"]]
            headers = [{"name": params["metadataHeaders"], "value": str(value)}] if value else []
            return _Response(200, {"id": gmail_id, "payload": {"headers": headers}})
        return super().request(method, url, params=params, json=json, timeout=timeout)


class TestSentCopies(MailTest):
    def setUp(self):
        super().setUp()
        self.fake = SentGmail()
        self.gmail = Gmail(self.fake)
        self.relay()

    def trashed(self, gmail_id):
        return self.fake.labelled(gmail_id, "TRASH")

    def test_forget_recipient_marks_every_row_of_the_recipient(self):
        sent, other = self.queue(), self.queue("annan@example.org")
        mail.send_pending()
        a = db.MailMessage.get_by_id(sent).recipient_id
        queued = mail.enqueue_mail("ansokan.mottagen", "application", a, {"application_id": a})
        mail.forget_recipient("application", a)
        marked = {r.id for r in db.MailMessage.select().where(db.MailMessage.trash_sent_copy)}
        self.assertEqual(marked, {sent, queued})  # also the one just cancelled: it may have gone out
        self.assertNotIn(other, marked)

    def test_the_marked_copies_go_to_the_trash_and_nothing_else(self):
        forgotten, kept = self.queue(), self.queue("annan@example.org")
        mail.send_pending()
        copy = self.fake.sent(mail.message_id(forgotten))
        resent = self.fake.sent(mail.message_id(forgotten))  # a mail sent twice has two copies, one Message-ID
        other = self.fake.sent(mail.message_id(kept))
        by_hand = self.fake.sent("<CAhandskrivet@mail.gmail.com>")
        mail.forget_recipient("application", db.MailMessage.get_by_id(forgotten).recipient_id)
        self.assertEqual(mail.trash_sent_copies(self.gmail), 2)
        self.assertTrue(self.trashed(copy) and self.trashed(resent))
        self.assertFalse(self.trashed(other) or self.trashed(by_hand))
        self.assertFalse(db.MailMessage.get_by_id(forgotten).trash_sent_copy)
        self.assertEqual(mail.trash_sent_copies(self.gmail), 0)  # the trash is never searched: done once

    def test_a_failed_call_leaves_the_mark_for_the_next_night(self):
        row = self.queue()
        mail.send_pending()
        copy = self.fake.sent(mail.message_id(row))
        mail.forget_recipient("application", db.MailMessage.get_by_id(row).recipient_id)
        self.fake.failures.append(("POST", f"{copy}/trash"))
        with self.assertRaises(requests.HTTPError):
            mail.trash_sent_copies(self.gmail)
        self.assertTrue(db.MailMessage.get_by_id(row).trash_sent_copy)
        self.assertEqual(mail.trash_sent_copies(self.gmail), 1)
        self.assertTrue(self.trashed(copy))

    def test_old_copies_of_ours_go_from_any_environment_and_written_mail_stays(self):
        days = mail.RETENTION.days
        ours = self.fake.sent("<mail-17.0123456789abcdef@stambok.example.org>", days_old=days + 1)
        demo = self.fake.sent("<mail-17.fedcba9876543210@demo.example.org>", days_old=days + 1)
        young = self.fake.sent("<mail-18.0123456789abcdef@stambok.example.org>", days_old=days - 1)
        by_hand = self.fake.sent("<CAhandskrivet@mail.gmail.com>", days_old=days + 30)
        no_id = self.fake.sent(None, days_old=days + 30)
        self.assertEqual(mail.trash_sent_copies(self.gmail), 2)
        self.assertTrue(self.trashed(ours) and self.trashed(demo))
        self.assertFalse(self.trashed(young) or self.trashed(by_hand) or self.trashed(no_id))
