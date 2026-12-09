"""The queue's mails: inlasning.klar to the uploader and the daily notis.sammandrag, through the mail queue.

isort:skip_file
"""

import os
import tempfile
from unittest import mock

import herdbook  # noqa: E402
import utils.cache_invalidation as ci  # noqa: E402
import utils.database as db  # noqa: E402
import utils.inbox as inbox  # noqa: E402
import utils.mail as mail  # noqa: E402

from tests.inbox_fixtures import InboxTest  # noqa: E402
from tests.test_mail_queue import MailTest  # noqa: E402


class InboxMailTest(InboxTest, MailTest):
    def setUp(self):
        super().setUp()
        for user in (self.owner, self.manager, self.helper, self.mellerud_helper):  # synthetic addresses
            db.User.update(email=f"konto{user.id}@example.org").where(db.User.id == user.id).execute()
            user.email = f"konto{user.id}@example.org"

    def mails(self, kind):
        return list(db.MailMessage.select().where(db.MailMessage.kind == kind).order_by(db.MailMessage.id))

    def done_but_last(self):
        """An item of the owner's with one document left, held by the helper."""
        item = self.item(0)
        inbox.take(item, self.helper, over=False)
        document = item.documents.get()
        document.individual = db.Individual.get(db.Individual.number == "G1-2112")
        document.save()
        return item, document


class TestItemDoneMail(InboxMailTest):
    def test_queued_with_the_last_document_and_sent_to_the_uploader(self):
        item, document = self.done_but_last()
        document.done_at = inbox.now()  # saved, as …/spara does: nothing dismissed
        document.save()
        inbox.close_if_done(self.reload(item), self.helper)
        (row,) = self.mails("inlasning.klar")
        self.assertEqual(
            (row.recipient_kind, row.recipient_id, row.params), ("user", self.owner.id, {"item_id": item.id})
        )
        self.assertEqual(
            (row.ref_type, row.ref_id, row.herd_id, row.category), ("inbox_item", item.id, self.herds[0].id, "T")
        )
        relay = self.relay()
        mail.send_pending()
        ((msg, _, to),) = relay.sent
        self.assertEqual(to, [self.owner.email])
        self.assertEqual(msg["Subject"], f"G1-2112 är inlagd i Stamboken (ärende {item.id})")
        self.assertIn("G1-2112", msg.get_content())
        self.assertIn("/stamboken/inskick", msg.get_content())

    def test_a_dismissed_photo_makes_it_handled_and_names_the_photo_in_the_mail_and_the_notice(self):
        """Jonas 2026-12-09: "Ditt inskick är behandlat" and the lines Mina inskick shows; without one, "klart"."""
        item = self.item(0, documents=2)
        inbox.take(item, self.helper, over=False)
        saved, digital = item.documents.order_by(db.InboxDocument.id)
        saved.individual = db.Individual.get(db.Individual.number == "G1-2112")
        saved.done_at = inbox.now()
        saved.save()
        inbox.update_document(self.reload(item), digital, self.helper, {"cert_format": "v1_pdf", "dismissed": True})
        self.assertEqual(self.reload(item).state, "klar")
        line = "Intyg 2: Avfärdat. Intyget finns redan digitalt i Stamboken, så fotot behövs inte."
        relay = self.relay()
        mail.send_pending()
        ((msg, _, to),) = relay.sent
        self.assertEqual(msg["Subject"], f"Ditt inskick är behandlat (ärende {item.id})")
        body = msg.get_content()
        self.assertIn("Inlagt i Stamboken:\n\nG1-2112", body)
        self.assertIn(line, body)
        (notice,) = inbox.notices_json(self.owner, unread_only=False, limit=10, offset=0)
        self.assertEqual((notice["text"], notice["lines"]), ("Ditt inskick är behandlat", [line]))

        done, _ = self.done_but_last()  # nothing dismissed: the notice keeps its words
        (document,) = done.documents
        document.done_at = inbox.now()
        document.save()
        inbox.close_if_done(self.reload(done), self.helper)
        notices = inbox.notices_json(self.owner, unread_only=False, limit=10, offset=0)
        (kept,) = [n for n in notices if n["item_id"] == done.id]
        self.assertEqual((kept["text"], kept["lines"]), ("Ditt inskick är klart", []))

    def test_only_an_answer_marked_the_senders_counts_also_on_a_mailed_item_and_after_its_purge(self):
        """Codex r7/r8: the Gmail reader marks the sender's own answer (`uploader`); a purged or an unknown one is not."""
        item = self.item(0, documents=4)
        db.InboxItem.update(sender_user=None).where(db.InboxItem.id == item.id).execute()  # mailed: no account
        _, theirs, purged, unknown = item.documents.order_by(db.InboxDocument.id)
        inbox.log_event(item, None, "svar", text="Här är den.", documents=[theirs.id], uploader=True)
        inbox.log_event(item, None, "svar", documents=[purged.id])  # its text and marks purged
        inbox.log_event(item, None, "svar", text="Från samma adress.", documents=[unknown.id])  # not to our mail
        inbox.take(self.reload(item), self.helper, over=False)
        for document in (theirs, purged, unknown):
            inbox.update_document(self.reload(item), document, self.helper, {"dismissed": True})
        self.assertEqual(inbox.dismissed_lines([self.reload(item)]), {item.id: ["Intyg 2: Avfärdat."]})

    def test_only_rabbits_from_the_uploaders_own_documents_are_mailed_and_shown(self):
        """Jonas 2026-12-09: a rabbit saved from someone else's answer on the item is not the uploader's to see."""
        item = self.item(0, documents=2)
        own, breeders = item.documents.order_by(db.InboxDocument.id)
        inbox.log_event(item, None, "svar", text="Modern.", documents=[breeders.id], sender_user=self.manager.id)
        inbox.take(item, self.helper, over=False)
        for document, number in ((own, "G1-2112"), (breeders, "G1-2111")):
            document.individual = db.Individual.get(db.Individual.number == number)
            document.done_at = inbox.now()
            document.save()
        inbox.close_if_done(self.reload(item), self.helper)
        relay = self.relay()
        mail.send_pending()
        ((msg, _, _),) = relay.sent
        self.assertEqual(msg["Subject"], f"G1-2112 är inlagd i Stamboken (ärende {item.id})")
        self.assertNotIn("G1-2111", msg.get_content())
        (shown,) = inbox.my_uploads(self.owner)
        self.assertEqual((shown["status"], shown["individuals"]), ("klart", ["G1-2112"]))

    def test_a_rolled_back_write_queues_nothing(self):
        item, document = self.done_but_last()
        with self.assertRaises(RuntimeError), db.DB_PROXY.atomic():
            inbox.update_document(inbox.lock_item(item.id), document, self.helper, {"dismissed": True})
            self.assertEqual(len(self.mails("inlasning.klar")), 1)  # queued in the write's transaction
            raise RuntimeError("the write failed")
        self.assertEqual(self.mails("inlasning.klar"), [])
        self.assertEqual(self.reload(item).state, "tagen")

    def test_an_item_closed_again_does_not_tell_its_sender_twice(self):
        item, document = self.done_but_last()
        inbox.update_document(item, document, self.helper, {"dismissed": True})
        self.relay()
        mail.send_pending()  # sent, then reopened and closed again
        inbox.change_state(self.reload(item), self.manager, "tagen")
        reopened = self.reload(item)
        inbox.update_document(reopened, document, self.manager, {"dismissed": False})
        inbox.update_document(reopened, document, self.manager, {"dismissed": True})
        self.assertEqual(self.reload(item).state, "klar")
        self.assertEqual([row.status for row in self.mails("inlasning.klar")], ["sent"])
        klar = db.Notice.select().where((db.Notice.item == item.id) & (db.Notice.kind == "klar"))
        self.assertEqual(klar.count(), 1)

    def test_a_reopened_item_stops_its_mail(self):
        item, document = self.done_but_last()
        inbox.update_document(item, document, self.helper, {"dismissed": True})
        inbox.change_state(self.reload(item), self.manager, "tagen")
        self.relay()
        mail.send_pending()
        self.assertEqual(self.mails("inlasning.klar")[0].status, "cancelled")


class TestDigest(InboxMailTest):
    def test_one_mail_per_user_with_new_unread_notices(self):
        first, second = self.item(0), self.item(2)  # Gotland: manager and helper; Mellerud: its helper
        inbox.set_mail_enabled(self.mellerud_helper, False)
        self.assertEqual(inbox.queue_digests(), 2)
        rows = self.mails("notis.sammandrag")
        self.assertEqual(sorted(r.recipient_id for r in rows), sorted([self.manager.id, self.helper.id]))
        self.assertEqual({r.category for r in rows}, {"N"})
        mailed = db.Notice.select().where(db.Notice.mailed_at.is_null(False))
        self.assertEqual(sorted(n.user_id for n in mailed), sorted([self.manager.id, self.helper.id]))

        self.assertEqual(inbox.queue_digests(), 0)  # nothing new since
        self.item(1)
        self.assertEqual(inbox.queue_digests(), 0)  # the same day: one digest a day

        relay = self.relay()
        mail.send_pending()
        bodies = {to[0]: msg for msg, _, to in relay.sent}
        body = bodies[self.helper.email].get_content()
        self.assertEqual(bodies[self.helper.email]["Subject"], "Olästa notiser i Stamboken")
        self.assertIn(f"Ny post i inläsningskön (ärende {first.id})", body)
        self.assertNotIn(f"ärende {second.id}", body)

    def test_read_notices_and_klar_notices_are_left_out(self):
        item = self.item(0)
        inbox.mark_read(self.manager)
        inbox.notify(self.helper, "klar", item, mailed=True)
        inbox.mark_read(self.helper)
        self.assertEqual(inbox.queue_digests(), 0)

    def test_notices_read_before_the_mail_goes_stop_it(self):
        self.item(0)
        inbox.queue_digests()
        inbox.mark_read(self.helper)
        self.relay()
        mail.send_pending()
        status = {r.recipient_id: r.status for r in self.mails("notis.sammandrag")}
        self.assertEqual(status, {self.helper.id: "cancelled", self.manager.id: "sent"})

    def test_a_rolled_back_digest_queues_nothing(self):
        self.item(0)
        with mock.patch.object(inbox, "enqueue_mail", side_effect=[1, RuntimeError("database gone")]):
            with self.assertRaises(RuntimeError):
                inbox.queue_digests()
        self.assertEqual(self.mails("notis.sammandrag"), [])
        self.assertFalse(db.Notice.select().where(db.Notice.mailed_at.is_null(False)).exists())

    def test_the_leader_queues_the_digest_at_seven(self):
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
        (job,) = [
            c for c in scheduler_cls.return_value.add_job.call_args_list if herdbook._queue_notice_digests in c.args
        ]
        self.assertEqual(job.args[1], "cron")
        self.assertEqual(
            {k: job.kwargs[k] for k in ("hour", "id", "max_instances")},
            {"hour": 7, "id": "notice_digest", "max_instances": 1},
        )

        self.item(0)
        with mock.patch.object(herdbook.genetics.ps, "_close_db_connection") as close:
            herdbook._queue_notice_digests()
        self.assertEqual(len(self.mails("notis.sammandrag")), 2)
        close.assert_called_once()
        with (
            mock.patch.object(herdbook, "queue_digests", side_effect=RuntimeError("database gone")),
            mock.patch.object(herdbook.genetics.ps, "_close_db_connection") as close,
            self.assertLogs(herdbook.APP.logger, "ERROR"),
        ):
            herdbook._queue_notice_digests()  # logged, never raised into the scheduler
        close.assert_called_once()
