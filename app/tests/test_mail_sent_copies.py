"""The copies of our mail in the mailbox's Sent (#455, docs/mejl.md "Kopian i Skickat"): forget_recipient marks a
recipient's rows, and trash_sent_copies moves the marked copies and every old one of ours to Gmail's trash."""

import email
import email.policy
import time
from datetime import datetime, timedelta
from email.message import EmailMessage
from unittest import mock

import requests
import utils.data_access as da
import utils.database as db
import utils.mail as mail
import utils.settings as settings
from utils.gmail import Gmail

from tests.database_test import rewind_migrations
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
        for failure in self.failures:  # as FakeGmail, also for the calls answered here
            if failure[0] == method and path.endswith(failure[1]):
                self.failures.remove(failure)
                return _Response(500, {"error": "fail"})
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
        self.assertEqual(mail.trash_sent_copies(self.gmail, self.now), 2)
        self.assertTrue(self.trashed(copy) and self.trashed(resent))
        self.assertFalse(self.trashed(other) or self.trashed(by_hand))
        self.assertTrue(db.MailMessage.get_by_id(forgotten).trash_sent_copy)  # Codex r3: a later copy may yet come
        self.assertEqual(mail.trash_sent_copies(self.gmail, self.now), 0)  # the trash is never searched: done once
        mail.trash_sent_copies(self.gmail, self.now + timedelta(days=1, seconds=1))
        self.assertFalse(db.MailMessage.get_by_id(forgotten).trash_sent_copy)

    def test_a_failed_call_leaves_the_mark_for_the_next_night(self):
        row = self.queue()
        mail.send_pending()
        copy = self.fake.sent(mail.message_id(row))
        mail.forget_recipient("application", db.MailMessage.get_by_id(row).recipient_id)
        self.fake.failures.append(("POST", f"{copy}/trash"))
        with self.assertRaises(requests.HTTPError):
            mail.trash_sent_copies(self.gmail, self.now)
        self.assertTrue(db.MailMessage.get_by_id(row).trash_sent_copy)
        self.assertEqual(mail.trash_sent_copies(self.gmail, self.now), 1)
        self.assertTrue(self.trashed(copy))

    def test_a_failing_row_stops_neither_the_others_nor_the_sweep_by_age(self):
        """Opus and Codex r1 and r2: one row's error must not keep every later copy for good."""
        first, second = self.queue(), self.queue("annan@example.org")
        mail.send_pending()
        copy = self.fake.sent(mail.message_id(second))
        old = self.fake.sent(mail.message_id(999999), days_old=mail.RETENTION.days + 1)
        self.forget(first)
        self.forget(second)
        self.fake.failures.append(("GET", "messages"))  # the first row's search
        with self.assertRaises(requests.HTTPError):
            mail.trash_sent_copies(self.gmail, self.now + timedelta(days=2))
        self.assertTrue(self.trashed(copy) and self.trashed(old))
        self.assertTrue(db.MailMessage.get_by_id(first).trash_sent_copy)  # tried again the next night
        self.assertFalse(db.MailMessage.get_by_id(second).trash_sent_copy)

    def test_old_copies_of_ours_go_from_any_environment_and_written_mail_stays(self):
        days = mail.RETENTION.days
        ours = self.fake.sent("<mail-17.0123456789abcdef@stambok.example.org>", days_old=days + 1)
        demo = self.fake.sent("<mail-17.fedcba9876543210@demo.example.org>", days_old=days + 1)
        young = self.fake.sent("<mail-18.0123456789abcdef@stambok.example.org>", days_old=days - 1)
        by_hand = self.fake.sent("<CAhandskrivet@mail.gmail.com>", days_old=days + 30)
        no_id = self.fake.sent(None, days_old=days + 30)
        self.assertEqual(mail.trash_sent_copies(self.gmail, self.now), 2)
        self.assertTrue(self.trashed(ours) and self.trashed(demo))
        self.assertFalse(self.trashed(young) or self.trashed(by_hand) or self.trashed(no_id))

    def forget(self, row_id):
        mail.forget_recipient("application", db.MailMessage.get_by_id(row_id).recipient_id)

    def test_a_copy_sent_under_an_earlier_host_name_is_found(self):
        """Opus and Codex r1: the Message-ID carries the host; LINK_HOSTS keeps the earlier ones."""
        row = self.queue()
        mail.send_pending()
        copy = self.fake.sent(mail.message_id(row, "gammal.example.org"))
        self.forget(row)
        with mock.patch.object(settings.mail, "link_hosts", ["gammal.example.org"]):
            self.assertEqual(mail.trash_sent_copies(self.gmail, self.now), 1)
        self.assertTrue(self.trashed(copy))

    def test_a_copy_not_there_yet_is_looked_for_again(self):
        """Codex r1: a mail handed over as its recipient was forgotten may have no copy at 04:10."""
        row = self.queue()
        mail.send_pending()
        self.forget(row)
        self.assertEqual(mail.trash_sent_copies(self.gmail, self.now), 0)
        self.assertTrue(db.MailMessage.get_by_id(row).trash_sent_copy)  # recent: kept for the next night
        copy = self.fake.sent(mail.message_id(row))
        self.assertEqual(mail.trash_sent_copies(self.gmail, self.now + timedelta(days=1, hours=1)), 1)
        self.assertTrue(self.trashed(copy))
        self.assertFalse(db.MailMessage.get_by_id(row).trash_sent_copy)

    def test_a_late_mail_cut_off_in_flight_is_looked_for_a_day_after_the_forgetting(self):
        """Codex and Opus r4: the relay took it, but the forgetting took the claim before sent_at was written."""
        row = self.queue()
        db.MailMessage.update(status="sending", next_attempt_at=self.now - timedelta(days=2)).where(
            db.MailMessage.id == row
        ).execute()
        self.forget(row)
        self.assertEqual(mail.trash_sent_copies(self.gmail, self.now), 0)
        self.assertTrue(db.MailMessage.get_by_id(row).trash_sent_copy)

    def test_a_mail_sent_late_is_looked_for_a_day_after_it_went(self):
        """Codex and Opus r3: due two days before the relay took it, it still gets its next night."""
        row = self.queue()
        db.MailMessage.update(next_attempt_at=self.now - timedelta(days=2)).where(db.MailMessage.id == row).execute()
        mail.send_pending()
        self.forget(row)
        self.assertEqual(mail.trash_sent_copies(self.gmail, self.now), 0)
        self.assertTrue(db.MailMessage.get_by_id(row).trash_sent_copy)

    def test_a_mail_with_no_copy_is_let_go_after_a_day(self):
        row = self.queue()  # never sent: cancelled by the forgetting, no copy will come
        self.forget(row)
        mail.trash_sent_copies(self.gmail, self.now)
        self.assertTrue(db.MailMessage.get_by_id(row).trash_sent_copy)
        mail.trash_sent_copies(self.gmail, self.now + timedelta(days=1, seconds=1))
        self.assertFalse(db.MailMessage.get_by_id(row).trash_sent_copy)

    def test_the_queue_keeps_a_marked_row_until_its_copy_is_gone(self):
        """Codex r1: the 03:30 purge must not take the mark before the 04:10 job, where that job runs."""
        row = self.queue()
        self.forget(row)
        later = self.now + mail.RETENTION + timedelta(days=1)
        with mock.patch.object(settings.gmail, "mode", "on"):
            self.assertEqual(mail.purge_old_mail(later), 0)
            db.MailMessage.update(trash_sent_copy=False).where(db.MailMessage.id == row).execute()
            self.assertEqual(mail.purge_old_mail(later), 1)
        row = self.queue()
        self.forget(row)
        with mock.patch.object(settings.gmail, "mode", "off"):  # no job to wait for (demo, dev)
            self.assertEqual(mail.purge_old_mail(later), 1)

    def test_a_purged_application_forgets_its_receipt(self):
        """Opus r1: the 12-month purge of applications also takes the receipt's copy."""
        row = self.queue()
        application = db.MailMessage.get_by_id(row).recipient_id
        db.MemberApplication.update(created_at=datetime(2020, 1, 1)).where(
            db.MemberApplication.id == application
        ).execute()
        self.assertEqual(da.purge_member_applications(self.now), 1)
        self.assertTrue(db.MailMessage.get_by_id(row).trash_sent_copy)

    def test_the_migration_marks_mails_whose_recipient_was_forgotten_before_it(self):
        """Opus and Codex r1: the copies have been kept since before this version."""
        if not isinstance(db.DATABASE, db.PostgresqlDatabase):
            self.skipTest("column introspection requires PostgreSQL")
        self.addCleanup(db.check_migrations)
        forgotten, _kept, logged, retried = (self.queue(f"{c}@example.org") for c in "abcd")
        purged, alive = self.queue("e@example.org"), self.queue("f@example.org")
        mail.send_pending()
        db.MailMessage.update(address_hash=None).where(db.MailMessage.id.in_([forgotten, logged, retried])).execute()
        db.MailMessage.update(status="logged", sent_at=None).where(db.MailMessage.id == logged).execute()
        db.MailMessage.update(status="cancelled").where(db.MailMessage.id == retried).execute()  # Codex r3
        cut = self.queue("g@example.org")  # Codex r4: cut off in flight by the forgetting, no sent_at
        db.MailMessage.update(
            status="cancelled", sent_at=None, address_hash=None, last_error="mottagaren är raderad"
        ).where(db.MailMessage.id == cut).execute()
        # Codex and Opus r3: purged before the purge called forget_recipient, its hash still there
        db.MemberApplication.delete().where(
            db.MemberApplication.id == db.MailMessage.get_by_id(purged).recipient_id
        ).execute()
        old_address = db.MailMessage.create(  # its change request erased (a kept one: test_arsrapport_kontakt)
            kind="arsrapport.A23",
            recipient_kind="email_change_old",
            recipient_id=999999,
            priority=1,
            category="T",
            status="sent",
            sent_at=self.now,
            address_hash="h",
        ).id
        rows = {}
        for number, first, address in (  # erased; mailed at an earlier address; Codex r3: her contact address cleared
            (9101, "Borttagen", None),
            (9102, "T", "nu@example.org"),
            (9103, "T", None),
        ):
            person = db.Member.create(
                membership=db.Membership.create(member_number=number),
                first_name=first,
                last_name="person" if first == "Borttagen" else "M",
                email=address,
            )
            rows[number] = db.MailMessage.create(
                kind="ansokan.godkand",
                recipient_kind="member",
                recipient_id=person.id,
                priority=1,
                category="T",
                status="sent",
                attempts=1,
            ).id
        forgotten = {forgotten, retried, cut, purged, old_address, rows[9101]}
        db.DATABASE.execute_sql("ALTER TABLE mail_message DROP COLUMN trash_sent_copy")
        rewind_migrations(68)
        db.check_migrations()
        marked = {r.id for r in db.MailMessage.select().where(db.MailMessage.trash_sent_copy)}
        self.assertEqual(marked, forgotten)
        hashed = {r.id for r in db.MailMessage.select().where(db.MailMessage.address_hash.is_null(False))}
        self.assertEqual(hashed & {purged, old_address}, set())
        self.assertIn(alive, hashed)
