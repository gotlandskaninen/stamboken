"""
The intake queue's Gmail reader (docs/inkorg-gmail.md) against an in-memory Gmail: the client, the startup
guard and the consent command. Synthetic messages and example.org addresses only; nothing reaches Google.

isort:skip_file
"""

import base64
import email
import email.policy
import errno
import io
import math
import os
import re
import time
import uuid
from contextlib import closing
from datetime import date, timedelta
from email.message import EmailMessage
from email.utils import make_msgid
from types import SimpleNamespace
from unittest import mock

import herdbook
import peewee
import psycopg2
import requests
import utils.database as db
import utils.inbox as inbox
import utils.inbox_gmail as inbox_gmail
import utils.inbox_purge as purge
import utils.mail as mail
import utils.matrikel as matrikel
import utils.purchase_notice as purchase_notice
import utils.settings as settings
from PIL import Image
from utils.gmail import Gmail, HistoryTooOld
from utils.inbox_proposal import build_proposal

from tests.inbox_fixtures import APP, QUALITY, InboxTest, encoded, photo
from tests.test_inbox_proposal import ProposalTest, ancestor
from tests.test_inbox_proposal import reading as certificate
from tests.test_mail_queue import HOST, MailTest

# Token-shaped values are built from parts so that they are plainly synthetic.
FAKE_SECRET = "-".join(("synthetic", "client", "secret"))
FAKE_TOKEN = "-".join(("synthetic", "refresh", "token"))


class _Response:
    def __init__(self, status, body=None):
        self.status_code, self.body = status, body

    @property
    def content(self):
        return b"{}" if self.body is not None else b""

    @property
    def ok(self):
        return self.status_code < 400

    def json(self):
        return self.body

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(f"HTTP {self.status_code}", response=self)


class FakeGmail:
    """Gmail's REST API in memory, as utils.gmail calls it: a session whose `request` answers each call."""

    def __init__(self):
        self.messages = {}  # id -> {"raw": bytes, "labelIds": [...], "internalDate": str}
        self.labels = {"INBOX": "INBOX", "TRASH": "TRASH", "SPAM": "SPAM"}  # name -> id
        self.history = []  # (history id, message id), messageAdded to INBOX
        self.spam_history = []  # (history id, message id), messageAdded to SPAM
        self.label_history = []  # (history id, message id, label ids added), labelAdded
        self.history_id = 1000
        self.oldest_history = 0  # a startHistoryId below this is too old: 404
        self.failures = []  # (method, path suffix): the next matching call fails with 500
        self.calls = []

    def deliver(self, message, labels=("INBOX",)):
        """A message arrives; returns its Gmail id."""
        message_id = f"g{len(self.messages) + 1:04d}"
        raw = message if isinstance(message, bytes) else message.as_bytes()
        self.messages[message_id] = {"raw": raw, "labelIds": list(labels), "internalDate": "1763100000000"}
        self.history_id += 1
        if "INBOX" in labels:
            self.history.append((self.history_id, message_id))
        if "SPAM" in labels:
            self.spam_history.append((self.history_id, message_id))
        return message_id

    def move_to_inbox(self, message_id):
        """A message already here (in spam, say) gets the INBOX label: a labelAdded record, no messageAdded."""
        self.history_id += 1
        self.messages[message_id]["labelIds"] = ["INBOX"]
        self.label_history.append((self.history_id, message_id, ["INBOX"]))

    def labelled(self, message_id, name):
        return self.labels.get(name) in self.messages[message_id]["labelIds"]

    def request(self, method, url, params=None, json=None, timeout=None):
        path = url.split("/users/me/", 1)[1]
        self.calls.append((method, path))
        for failure in self.failures:
            if failure[0] == method and path.endswith(failure[1]):
                self.failures.remove(failure)
                return _Response(500, {"error": "fail"})
        params = params or {}
        if path == "profile":
            return _Response(200, {"historyId": str(self.history_id)})
        if path == "history":
            start = int(params["startHistoryId"])
            if start < self.oldest_history:
                return _Response(404, {"error": "too old"})
            types, label = params["historyTypes"], params["labelId"]
            delivered = self.spam_history if label == "SPAM" else self.history
            added = [{"messagesAdded": [{"message": {"id": m}}]} for h, m in delivered if h > start]
            added = added if "messageAdded" in types else []
            if "labelAdded" in types:
                added += [
                    {"labelsAdded": [{"message": {"id": m}, "labelIds": labels}]}
                    for h, m, labels in self.label_history
                    if h > start and label in labels
                ]
            return _Response(200, {"history": added, "historyId": str(self.history_id)})
        if path == "messages":
            label = params["labelIds"]
            hidden = {"SPAM", "TRASH"} - {label}  # listed only when asked for by name, as Gmail does
            found = [
                m
                for m, f in self.messages.items()
                if label in f.get("labelIds", []) and not hidden & {*f.get("labelIds", [])}
            ]
            return _Response(200, {"messages": [{"id": m} for m in reversed(found)]})  # newest first, as Gmail
        if path.startswith("labels/"):
            label = path.removeprefix("labels/")
            unread = [m for m, f in self.messages.items() if {label, "UNREAD"} <= {*f.get("labelIds", [])}]
            return _Response(200, {"id": label, "messagesUnread": len(unread)})
        if path == "labels" and method == "GET":
            return _Response(200, {"labels": [{"id": i, "name": n} for n, i in self.labels.items()]})
        if path == "labels":
            self.labels[json["name"]] = f"Label_{len(self.labels)}"  # an id that is not the name
            return _Response(200, {"id": self.labels[json["name"]], "name": json["name"]})
        message_id, _, action = path.removeprefix("messages/").partition("/")
        found = self.messages.get(message_id)
        if found is None:
            return _Response(404, {"error": "not found"})
        if action == "modify":
            found["labelIds"] = [i for i in found["labelIds"] if i not in json["removeLabelIds"]]
            found["labelIds"] += [i for i in json["addLabelIds"] if i not in found["labelIds"]]
            if moved := [i for i in json["addLabelIds"] if i in ("INBOX", "SPAM")]:  # Gmail records the move
                self.history_id += 1
                self.label_history.append((self.history_id, message_id, moved))
            return _Response(200, {"id": message_id})
        if action == "trash":
            found["labelIds"] = [i for i in found["labelIds"] if i != "INBOX"] + ["TRASH"]
            return _Response(200, {"id": message_id})
        raw = base64.urlsafe_b64encode(found["raw"]).rstrip(b"=").decode()  # Gmail leaves out the padding
        return _Response(200, {"id": message_id, **found, "raw": raw})


SENDER = "uppfodare@example.org"
PASS = f"spf=pass (google.com: domain of {SENDER} designates a server as permitted sender) smtp.mailfrom={SENDER}"


def message(
    sender=f"Test Uppfödare <{SENDER}>", subject="Intyg", body="Hej! Här är intygen.", files=(), auth=PASS, **headers
):
    """A synthetic mail as Gmail stores it: the receiving server's Authentication-Results on top."""
    msg = EmailMessage()
    if auth is not None:
        msg["Authentication-Results"] = f"mx.google.com; {auth}"
    msg["From"] = sender
    msg["To"] = "stamboken@example.org"
    msg["Subject"] = subject
    msg["Message-ID"] = make_msgid(domain="example.org")
    for name, value in headers.items():
        msg[name.replace("_", "-")] = value
    msg.set_content(body)
    for name, mime, data in files:
        maintype, subtype = mime.split("/")
        msg.add_attachment(data, maintype=maintype, subtype=subtype, filename=name)
    return msg


class GmailTest(InboxTest, MailTest):
    def setUp(self):
        super().setUp()
        self.fake = FakeGmail()
        self.gmail = Gmail(self.fake)

    def read(self):
        with APP.app_context():  # as the scheduler's job runs it
            inbox_gmail.run(self.gmail)

    def items(self):
        return list(db.InboxItem.select().order_by(db.InboxItem.id))

    def done(self, gmail_id):
        """Labelled "Inläst" and in the trash."""
        labels = self.fake.messages[gmail_id]["labelIds"]
        return self.fake.labelled(gmail_id, "Inläst") and "TRASH" in labels and "INBOX" not in labels

    def sync(self):
        return db.GmailSync.get_by_id(1)

    def holder(self, herd, address=SENDER, first_name="Test"):
        """The herd's holder in the member register: the main member of the membership that owns it."""
        membership = db.Membership.create(member_number=900 + herd.id)
        member = db.Member.create(first_name=first_name, last_name="Innehavare", email=address, membership=membership)
        db.Herd.update(membership=membership).where(db.Herd.id == herd.id).execute()
        return member

    def our_mail(self, item, kind="inlasning.klar"):
        """The Message-ID of a mail of ours about the item, as a reply's In-Reply-To carries it."""
        row_id = mail.enqueue_mail(kind, "user", self.owner.id, {"item_id": item.id}, ref=("inbox_item", item.id))
        return mail.message_id(row_id)

    def waiting(self):
        """An upload of G1 that the helper asked its breeder about."""
        item = self.item(0)
        inbox.take(item, self.helper, over=False)
        inbox._set_state(item, "vantar_uppfodare")
        item.save()
        return item


REPORT = """\
From: Mail Delivery Subsystem <mailer-daemon@example.org>
To: stamboken@example.org
Subject: Delivery Status Notification (Failure)
Auto-Submitted: auto-replied
MIME-Version: 1.0
Content-Type: multipart/report; report-type=delivery-status; boundary="gr"

--gr
Content-Type: text/plain; charset="utf-8"

Mejlet till mottagare@example.org kom inte fram.

--gr
Content-Type: message/delivery-status

Reporting-MTA: dns; relay.example.org

Final-Recipient: rfc822; mottagare@example.org
Action: failed
Status: 5.1.1
Diagnostic-Code: smtp; 550 5.1.1 <mottagare@example.org>: user unknown

--gr
Content-Type: {part}

Message-ID: {message_id}
From: stamboken@example.org
To: mottagare@example.org
Subject: Vi har fått dina bilder

{body}
--gr--
"""


def report(message_id, part="message/rfc822", action="failed", status="5.1.1"):
    """A delivery report on `message_id`; `action` or `status` None leaves that field out."""
    body = "Hej!\n" if part == "message/rfc822" else ""
    text = REPORT.replace("Action: failed\n", f"Action: {action}\n" if action else "")
    text = text.replace("Status: 5.1.1\n", f"Status: {status}\n" if status else "")
    return text.format(part=part, message_id=message_id, body=body).replace("\n", "\r\n").encode()


class TestSorting(GmailTest):
    def test_a_bounce_marks_our_mail_bounced_and_makes_no_item(self):
        for part in ("message/rfc822", "text/rfc822-headers"):
            with self.subTest(part=part):
                row_id = self.queue()
                db.MailMessage.update(status="sent").where(
                    db.MailMessage.id == row_id
                ).execute()  # only sent mail bounces
                gmail_id = self.fake.deliver(report(mail.message_id(row_id), part))
                self.read()
                row = self.row(row_id)
                self.assertEqual(row.status, "bounced")
                self.assertIn("5.1.1", row.last_error)
                self.assertNotIn("@", row.last_error)
                self.assertEqual(self.items(), [])
                self.assertEqual(db.GmailProcessed.get_by_id(gmail_id).kind, "bounce")
                self.assertTrue(self.done(gmail_id))

    def test_a_delay_report_is_no_bounce(self):  # a bounce deletes a buyer told without a bevis (#273)
        row_id = self.queue()
        db.MailMessage.update(status="sent").where(db.MailMessage.id == row_id).execute()
        gmail_id = self.fake.deliver(report(mail.message_id(row_id), action="delayed"))
        self.read()
        self.assertEqual(self.row(row_id).status, "sent")
        self.assertEqual(self.items(), [])
        self.assertEqual(db.GmailProcessed.get_by_id(gmail_id).kind, "ignored")

    def test_a_report_without_an_action_bounces_only_on_a_permanent_status(self):  # #273: a bounce deletes a buyer
        for status, kind, state in (
            ("4.2.0", "ignored", "sent"),
            ("5.1.1", "bounce", "bounced"),
            (None, "item", "sent"),
        ):
            with self.subTest(status=status):
                row_id = self.queue()
                db.MailMessage.update(status="sent").where(db.MailMessage.id == row_id).execute()
                gmail_id = self.fake.deliver(report(mail.message_id(row_id), action=None, status=status))
                self.read()
                self.assertEqual(self.row(row_id).status, state)
                self.assertEqual(db.GmailProcessed.get_by_id(gmail_id).kind, kind)

    def test_a_bounce_of_another_environments_mail_touches_nothing(self):
        row_id = self.queue()
        other = mail.message_id(row_id).replace(HOST, "demo.example.org")
        gmail_id = self.fake.deliver(report(other))
        self.read()
        self.assertEqual(self.row(row_id).status, "queued")
        self.assertEqual(self.items(), [])
        self.assertIsNone(db.GmailProcessed.get_or_none(db.GmailProcessed.gmail_message_id == gmail_id))
        self.assertTrue(self.fake.labelled(gmail_id, "Demo"))
        self.assertIn("INBOX", self.fake.messages[gmail_id]["labelIds"])

    def test_a_bounce_on_no_mail_of_ours_becomes_an_item(self):
        gmail_id = self.fake.deliver(report("<CAsomething@mail.example.org>"))
        self.read()
        (item,) = self.items()
        self.assertEqual(item.kind, "meddelande")
        self.assertIn("kom inte fram", item.message)
        self.assertTrue(self.done(gmail_id))

    def quoted_link(self):
        """A link as an invitation carries it, and its mac."""
        token = mail.link_token("rapport", 12)
        return f"https://{HOST}/rapport#{token}", token.split(".")[1]

    def test_a_reply_quoting_the_link_stores_no_token(self):  # FA3
        link, mac = self.quoted_link()
        self.holder(self.herds[0])
        item = self.waiting()
        self.fake.deliver(
            message(
                subject=f"Re: Fråga (ärende {item.id})",
                body=f"Tack!\n\n> Rapportera här:\n> {link}\n",
                In_Reply_To=self.our_mail(item),
            )
        )
        self.fake.deliver(message(subject="Re: Årsrapporten", body=f"Hej\n> {link}\n"))
        self.read()
        (event,) = item.events.where(db.InboxEvent.kind == "svar")
        self.assertNotIn(mac, str(event.detail))
        self.assertIn("Tack!", event.detail["text"])
        (new,) = [i for i in self.items() if i.id != item.id]
        self.assertNotIn(mac, new.message)

    def test_a_reply_to_the_missing_rabbits_question_is_an_ordinary_item(self):  # Å22 (step 6, D7)
        link, mac = self.quoted_link()
        asked = mail.enqueue_mail(
            "arsrapport.fraga_saknade", "member", 1, {"report_id": 7, "code_id": 12}, ref=("yearlyherdreport", 7)
        )
        self.holder(self.herds[0])
        for subtype, body in (("plain", f"Den är död.\n\n> {link}\n"), ("html", f"<p>Den är död.</p><p>{link}</p>")):
            reply = message(subject="Re: Kaniner saknas på årsblanketten för G1", In_Reply_To=mail.message_id(asked))
            reply.set_content(body, subtype=subtype)
            self.fake.deliver(reply)
        self.read()
        items = self.items()
        self.assertEqual([(i.kind, i.herd_id) for i in items], [("meddelande", self.herds[0].id)] * 2)
        for item in items:
            self.assertIn("Den är död.", item.message)
            self.assertNotIn(mac, item.message)
        self.assertFalse(db.InboxEvent.select().where(db.InboxEvent.kind == "svar").exists())

    def test_a_link_rebuilt_by_normalizing_is_masked_on_both_paths(self):  # FA3
        link, mac = self.quoted_link()
        row, secret = link.rpartition("#")[2].split(".")
        html = lambda inner: f"<p>Tack</p><p>{inner}</p>"  # noqa: E731
        variants = {
            "entity": html(f"{HOST}/rapport#{row}&#46;{secret}"),
            "wbr": html(f"{HOST}/rapport#{row}.{secret[:10]}<wbr>{secret[10:]}"),
            "nul": f"Tack {row}.{secret[:10]}\x00{secret[10:]}",
        }
        self.holder(self.herds[0])
        for name, body in variants.items():
            with self.subTest(name=name):
                item = self.waiting()
                known = {i.id for i in self.items()}
                reply, plain = (
                    message(In_Reply_To=self.our_mail(item), subject=f"Re: Fråga (ärende {item.id})"),
                    message(),
                )
                for msg in (reply, plain):
                    msg.set_content(body, subtype="plain" if name == "nul" else "html")
                    self.fake.deliver(msg)
                self.read()
                (event,) = item.events.where(db.InboxEvent.kind == "svar").order_by(db.InboxEvent.id.desc()).limit(1)
                self.assertNotIn(mac, str(event.detail))
                (new,) = [i for i in self.items() if i.id not in known and i.id != item.id]
                self.assertNotIn(mac, new.message)

    def test_a_token_ending_at_the_cut_is_masked(self):  # FA3
        link, mac = self.quoted_link()
        url = f"{HOST}/rapport#{link.rpartition('#')[2]}"
        body = "a" * (inbox_gmail.MAX_TEXT - len(url)) + url + "X"
        self.holder(self.herds[0])
        item = self.waiting()
        self.fake.deliver(message(body=body, subject=f"Re: Fråga (ärende {item.id})", In_Reply_To=self.our_mail(item)))
        self.fake.deliver(message(body=body))
        sentence = (
            "Mejlet till mottagare@example.org kom inte fram: "  # the report's own first line, as the text starts
        )
        text = sentence + "a" * (inbox_gmail.MAX_TEXT - len(sentence) - len(url)) + url + "X"
        self.assertEqual(text.index(url) + len(url), inbox_gmail.MAX_TEXT)  # the token ends exactly at the cut
        self.fake.deliver(
            report("<CAsomething@mail.example.org>").replace(
                b"Mejlet till mottagare@example.org kom inte fram.", text.encode()
            )
        )
        self.read()
        (event,) = item.events.where(db.InboxEvent.kind == "svar")
        self.assertNotIn(mac, str(event.detail))
        others = [i for i in self.items() if i.id != item.id]
        self.assertEqual(len(others), 2)
        for other in others:
            self.assertNotIn(mac, other.message)

    def test_no_token_from_file_names_notes_or_questions(self):  # FA3
        link, mac = self.quoted_link()
        token = link.rpartition("#")[2]
        self.holder(self.herds[0])
        item = self.waiting()
        self.fake.deliver(
            message(
                subject=f"Re: Fråga (ärende {item.id})",
                files=[(f"{token}.txt", "text/plain", b"x")],
                In_Reply_To=self.our_mail(item),
            )
        )
        self.fake.deliver(message(files=[(f"{token}.txt", "text/plain", b"x")]))
        self.read()
        (event,) = item.events.where(db.InboxEvent.kind == "svar")
        self.assertNotIn(mac, str(event.detail))
        (new,) = [i for i in self.items() if i.id != item.id]
        self.assertNotIn(mac, str(list(new.events.dicts())))
        upload, _ = inbox.create_upload(self.owner, self.herds[0], f"Se {link}", [])
        self.assertNotIn(mac, db.InboxItem.get_by_id(upload.id).message)
        taken = self.item(0)
        inbox.take(taken, self.helper, over=False)
        inbox.change_state(taken, self.helper, "ofullstandig", note=f"Saknas, se {link}")
        self.assertNotIn(mac, str(list(taken.events.dicts())))
        asked = self.item(0)
        inbox.take(asked, self.helper, over=False)
        inbox_gmail.ask_breeder(asked, self.helper, f"Är det din länk? {link}", herd="G1")
        self.assertNotIn(mac, str(list(asked.events.dicts())))

    def test_a_delivery_report_quoting_the_link_stores_no_token(self):  # FA3
        link, mac = self.quoted_link()
        row, secret = link.rpartition("#")[2].split(".")
        split = f"{row}.{secret[:10]}\x00{secret[10:]}"  # removing the NUL after masking would rebuild the token
        for quoted in (link, split):
            raw = report("<CAsomething@mail.example.org>").replace(
                b"kom inte fram.", f"kom inte fram: {quoted}".encode()
            )
            self.fake.deliver(raw)
        self.read()
        for item in self.items():
            self.assertIn("kom inte fram", item.message)
            self.assertNotIn(mac, item.message)

    def test_an_automatic_answer_is_ignored(self):
        for header in ({"Auto-Submitted": "auto-replied"}, {"X-Autoreply": "yes"}, {"Precedence": "auto_reply"}):
            with self.subTest(header=header):
                gmail_id = self.fake.deliver(message(subject="Frånvaro", **header))
                self.read()
                self.assertEqual(self.items(), [])
                self.assertEqual(db.GmailProcessed.get_by_id(gmail_id).kind, "ignored")
                self.assertTrue(self.done(gmail_id))

    def test_a_reply_to_another_environments_mail_is_labelled_demo_and_nothing_else(self):
        item = self.waiting()
        other = self.our_mail(item).replace(HOST, "demo.example.org")
        gmail_id = self.fake.deliver(message(In_Reply_To=other, References=other))
        self.read()
        self.assertEqual(self.items(), [item])
        self.assertTrue(self.fake.labelled(gmail_id, "Demo"))
        self.assertFalse(self.fake.labelled(gmail_id, "Inläst"))
        self.assertIsNone(db.GmailProcessed.get_or_none(db.GmailProcessed.gmail_message_id == gmail_id))

    def test_an_authenticated_reply_from_the_holder_goes_on_the_item(self):
        self.holder(self.herds[0])
        item = self.waiting()
        self.fake.deliver(
            message(subject=f"Re: Fråga (ärende {item.id})", body="Det är G1-2112.", In_Reply_To=self.our_mail(item))
        )
        self.read()
        self.assertEqual(self.items(), [item])
        self.assertEqual(self.reload(item).state, "tagen")
        (event,) = item.events.where(db.InboxEvent.kind == "svar")
        self.assertEqual(event.detail["text"], "Det är G1-2112.")
        self.assertEqual(event.detail["subject"], "Re: Fråga")
        self.assertNotIn("uploader", event.detail)  # not the uploader's address: not theirs on Mina inskick
        (notice,) = db.Notice.select().where(db.Notice.kind == "svar")
        self.assertEqual((notice.user_id, notice.item_id), (self.helper.id, item.id))

    def test_only_an_answer_to_our_mail_to_the_uploader_from_their_address_is_marked_theirs(self):
        holder = self.holder(self.herds[0])  # a member without an account, with the account's address
        db.User.update(email=SENDER).where(db.User.id == self.owner.id).execute()
        item = self.waiting()

        def answer(body, **headers):
            self.fake.deliver(message(subject=f"Re: Fråga (ärende {item.id})", body=body, **headers))
            self.read()
            return item.events.where(db.InboxEvent.detail.contains({"text": body})).get().detail

        to_uploader = self.our_mail(item, "inlasning.ofullstandig")
        ours = answer("Här är baksidan.", In_Reply_To=to_uploader)
        self.assertEqual(ours, {**ours, "sender_user": self.owner.id, "uploader": True})
        self.assertNotIn("sender_member", ours)  # the holder's erasure leaves it
        by_number = answer("Bara ärendenumret.")  # the address alone is the holder's too: as before, not marked
        self.assertEqual((by_number["sender_member"], by_number.get("uploader")), (holder.id, None))
        to_holder = mail.enqueue_mail(
            "inlasning.fraga", "member", holder.id, {"item_id": item.id}, ref=("inbox_item", item.id)
        )
        to_them = answer("Till innehavaren.", In_Reply_To=mail.message_id(to_holder))
        self.assertEqual((to_them["sender_member"], to_them.get("uploader")), (holder.id, None))

        db.User.update(email="ny@example.org").where(db.User.id == self.owner.id).execute()
        moved = answer("Från den gamla adressen.", In_Reply_To=to_uploader)  # the account's address is another now
        self.assertEqual((moved["sender_member"], moved.get("uploader")), (holder.id, None))

        matrikel.anonymize_person(holder, self.admin)  # the holder's erasure leaves the uploader's answer
        self.assertEqual(item.events.where(db.InboxEvent.detail.contains({"uploader": True})).get().detail, ours)

    def test_anonymizing_the_replier_erases_only_their_reply_on_another_users_upload(self):
        holder = self.holder(self.herds[0])
        owner_address = "uppladdare@example.org"
        db.User.update(email=owner_address).where(db.User.id == self.owner.id).execute()
        item = self.waiting()
        item.message = "Uppladdarens meddelande."
        item.save()
        subject = f"Komplettering (ärende {item.id})"
        self.fake.deliver(message(subject=subject, files=[("bilaga.txt", "text/plain", b"test")]))
        self.fake.deliver(message(subject=subject, sender=owner_address, body="Uppladdarens svar."))
        self.read()
        replies = item.events.where(db.InboxEvent.kind == "svar")
        reply = replies.where(db.InboxEvent.detail.contains({"not_saved": ["bilaga.txt"]})).get()
        other = replies.where(db.InboxEvent.detail.contains({"text": "Uppladdarens svar."})).get()
        self.assertIn("not_saved_reasons", reply.detail)

        matrikel.anonymize_person(holder, self.admin)

        self.assertEqual(db.InboxEvent.get_by_id(reply.id).detail, {"documents": [], "colleague": False})
        self.assertEqual(other.detail["sender_user"], self.owner.id)
        self.assertEqual(db.InboxEvent.get_by_id(other.id).detail, other.detail)
        self.assertEqual(self.reload(item).message, "Uppladdarens meddelande.")

    def test_a_reply_to_an_incomplete_item_returns_it_and_restarts_its_year(self):
        self.holder(self.herds[0])
        item = self.item(0)
        inbox.take(item, self.helper, over=False)
        inbox.change_state(item, self.helper, "ofullstandig", note="Pappersintyget saknas")
        year_ago = inbox.now() - inbox.months(13)
        db.InboxItem.update(received_at=year_ago).where(db.InboxItem.id == item.id).execute()
        (asked,) = db.MailMessage.select().where(db.MailMessage.kind == "inlasning.ofullstandig")
        files = [("intyg.jpg", JPEG, encoded(photo()))]
        self.fake.deliver(message(body="Här är det.", files=files, In_Reply_To=mail.message_id(asked.id)))
        self.read()
        self.assertEqual(self.items(), [item])
        self.assertEqual(self.reload(item).state, "tagen")
        (notice,) = db.Notice.select().where(db.Notice.kind == "svar")
        self.assertEqual(notice.user_id, self.helper.id)
        answer = item.events.where(db.InboxEvent.kind == "svar").get().detail
        self.assertIsNone(answer["question"])  # its In-Reply-To names our mail, which asked no question

        item = self.reload(item)
        inbox.change_state(item, self.helper, "ofullstandig", note="Beviset saknas också")
        self.assertEqual(purge.purge_incomplete(inbox.now()), 0)  # a year from the answer, not from coming in
        self.assertEqual(purge.remind_incomplete(inbox.now()), 0)
        self.assertEqual(len(self.reload(item).documents), 2)  # the photo the sender supplied stays
        later = inbox.now() + inbox.months(12) + timedelta(days=1)
        self.assertEqual(purge.remind_incomplete(later), 1)
        self.assertEqual(purge.purge_incomplete(later), 1)

    def test_a_reply_read_twice_gives_one_event_and_one_notice(self):
        self.holder(self.herds[0])
        item = self.waiting()
        gmail_id = self.fake.deliver(message(In_Reply_To=self.our_mail(item)))
        self.read()
        self.fake.messages[gmail_id]["labelIds"] = ["INBOX"]
        db.GmailSync.update(history_id=None).execute()
        self.read()
        self.assertEqual(item.events.where(db.InboxEvent.kind == "svar").count(), 1)
        self.assertEqual(db.Notice.select().where(db.Notice.kind == "svar").count(), 1)

    def test_a_forged_reply_becomes_a_new_item_pointing_at_the_case(self):
        self.holder(self.herds[0])
        stranger = "annan@example.net"
        cases = {
            "unauthenticated": message(auth="spf=fail smtp.mailfrom=" + SENDER),
            "no results": message(auth=None),
            "unrelated sender": message(
                sender=stranger, auth=f"spf=pass smtp.mailfrom={stranger}; dkim=pass header.i=@example.net"
            ),
            "pass for another domain": message(auth="spf=pass smtp.mailfrom=bounce@example.net"),
        }
        for name, forged in cases.items():
            with self.subTest(name):
                item = self.waiting()
                forged["In-Reply-To"] = self.our_mail(item)
                self.fake.deliver(forged)
                self.read()
                new = self.items()[-1]
                self.assertNotEqual(new.id, item.id)
                self.assertEqual(new.events.get().detail["maybe_item"], item.id)
                self.assertEqual(self.reload(item).state, "vantar_uppfodare")
                self.assertEqual(item.events.where(db.InboxEvent.kind == "svar").count(), 0)

    def test_the_case_number_in_the_subject_counts_only_for_a_related_sender(self):
        self.holder(self.herds[0])
        item = self.waiting()
        stranger = "annan@example.net"
        self.fake.deliver(
            message(sender=stranger, subject=f"Re: (ärende {item.id})", auth=f"spf=pass smtp.mailfrom={stranger}")
        )
        self.fake.deliver(message(subject=f"Re: Fråga om intyget (ärende {item.id})"))
        self.read()
        new = self.items()[-1]
        self.assertEqual(new.events.get().detail["maybe_item"], item.id)
        self.assertEqual(item.events.where(db.InboxEvent.kind == "svar").count(), 1)
        self.assertEqual(self.reload(item).state, "tagen")

    def test_a_reply_to_a_closed_item_becomes_a_new_item(self):
        self.holder(self.herds[0])
        item = self.waiting()
        inbox.change_state(item, self.helper, "skrap")
        self.fake.deliver(message(In_Reply_To=self.our_mail(item)))
        self.read()
        self.assertEqual(self.items()[-1].events.get().detail["maybe_item"], item.id)

    def test_a_reply_to_a_sale_request_becomes_a_new_item(self):
        """#374: an escalated request's item shows no answer, so the queue gets it; a sex request's does (#682)."""
        self.holder(self.herds[0])
        item = self.waiting()
        db.InboxItem.update(ref_type=inbox.SALE_REQUEST_ITEM).where(db.InboxItem.id == item.id).execute()
        self.fake.deliver(message(In_Reply_To=self.our_mail(item)))
        self.read()
        self.assertEqual(self.items()[-1].events.get().detail["maybe_item"], item.id)
        self.assertFalse(self.reload(item).events.where(db.InboxEvent.kind == "svar").exists())


JPEG = "image/jpeg"


def inline_png(data, filename="gmail_images20261124_132239.png"):
    msg = message(body="Se bilden.")
    msg.add_alternative('<p>Se bilden.</p><img src="cid:bild@example.org">', subtype="html")
    html = msg.get_body(preferencelist=("html",))
    html.add_related(
        data, maintype="image", subtype="png", cid="<bild@example.org>", disposition="inline", filename=filename
    )
    return msg


class TestReplyToOwnMail(GmailTest):
    """A reply to the sender's own mail, by its Message-ID, goes on the item that mail made (#578)."""

    def first(self, **kwargs):
        """The sender's mail that makes an item, and its Message-ID."""
        msg = message(**kwargs)
        self.fake.deliver(msg)
        self.read()
        return self.items()[-1], msg["Message-ID"]

    def answers(self, item):
        return [event.detail for event in item.events.where(db.InboxEvent.kind == "svar")]

    def maybe_item(self):
        return self.items()[-1].events.where(db.InboxEvent.kind == "inkommen").get().detail.get("maybe_item")

    def test_a_reply_to_the_senders_own_mail_goes_on_its_item_as_theirs(self):
        item, sent = self.first()
        files = [("b.jpg", JPEG, encoded(photo(seed=3)))]
        self.fake.deliver(message(subject="Re: Intyg", body="Här är det sista.", files=files, In_Reply_To=sent))
        self.read()
        self.assertEqual(self.items(), [item])
        (answer,) = self.answers(item)
        self.assertIn("Här är det sista.", answer["text"])
        self.assertEqual(len(answer["documents"]), 1)
        self.assertTrue(answer["uploader"])  # the sender's own documents, as in inlasning.klar

    def test_its_message_id_in_references_alone_is_enough(self):
        item, sent = self.first()
        later = "<senare@example.org>"
        self.fake.deliver(message(In_Reply_To=later, References=f"{sent} {later}"))
        self.read()
        self.assertEqual(self.items(), [item])
        self.assertEqual(len(self.answers(item)), 1)

    def test_a_reply_from_another_related_address_is_a_new_item_that_may_be_about_it(self):
        item, sent = self.first()
        other = "innehavare@example.net"
        self.holder(self.herds[0], address=other)  # related to the item's herd, so "(ärende N)" would let it answer
        db.InboxItem.update(herd=self.herds[0]).where(db.InboxItem.id == item.id).execute()
        self.fake.deliver(message(sender=other, auth=f"spf=pass smtp.mailfrom={other}", In_Reply_To=sent))
        self.read()
        self.assertEqual(len(self.items()), 2)
        self.assertEqual(self.maybe_item(), item.id)
        self.assertEqual(self.answers(item), [])

    def test_a_reply_to_the_senders_own_answer_to_our_mail_goes_on_the_item_as_theirs(self):
        item, _ = self.first()
        params = {"item_id": item.id}
        row_id = mail.enqueue_mail("inlasning.klar", "inbox_sender", item.id, params, ref=("inbox_item", item.id))
        ours = mail.message_id(row_id)
        answer = message(subject="Re: Ditt inskick", In_Reply_To=ours, References=ours)
        self.fake.deliver(answer)
        own = answer["Message-ID"]  # their answer, with the photo they forgot, by a reply to it and a new subject
        self.fake.deliver(message(subject="Bilden", In_Reply_To=own, References=f"{ours} {own}"))
        self.read()
        self.assertEqual(self.items(), [item])
        self.assertEqual([a["uploader"] for a in self.answers(item)], [True, True])

    def test_a_reply_further_down_the_thread_of_a_question_says_which_question(self):
        item, _ = self.first()
        params = {"item_id": item.id, "event_id": 4711}
        row_id = mail.enqueue_mail("inlasning.fraga", "inbox_sender", item.id, params, ref=("inbox_item", item.id))
        ours, own = mail.message_id(row_id), "<mitt-svar@example.org>"
        self.fake.deliver(message(subject="En sak till", In_Reply_To=own, References=f"{ours} {own}"))
        self.read()
        self.assertEqual([a.get("question") for a in self.answers(item)], [4711])

    def test_a_reply_to_someone_elses_reply_is_about_theirs_not_the_first_mail(self):
        item, sent = self.first()
        other = "annan@example.net"
        _, answered = self.first(sender=other, auth=f"spf=pass smtp.mailfrom={other}", In_Reply_To=sent)
        self.fake.deliver(message(In_Reply_To=answered, References=f"{sent} {answered}"))
        self.read()
        self.assertEqual(len(self.items()), 3)
        self.assertEqual(self.maybe_item(), self.items()[1].id)  # the other sender's item, which it answers
        self.assertEqual(self.answers(item), [])

    def test_a_reply_to_a_closed_item_is_a_new_item_that_may_be_about_it(self):
        item, sent = self.first()
        db.InboxItem.update(state="skrap", closed_at=inbox.now()).where(db.InboxItem.id == item.id).execute()
        self.fake.deliver(message(In_Reply_To=sent))
        self.read()
        self.assertEqual(len(self.items()), 2)
        self.assertEqual(self.maybe_item(), item.id)
        self.assertEqual(self.answers(item), [])

    def test_both_mails_must_be_authenticated(self):
        for first, reply in ((None, PASS), (PASS, None)):
            with self.subTest(first=first, reply=reply):
                item, sent = self.first(auth=first)
                self.fake.deliver(message(auth=reply, In_Reply_To=sent))
                self.read()
                self.assertEqual(self.maybe_item(), item.id)
                self.assertEqual(self.answers(item), [])

    def test_the_senders_own_item_counts_before_a_later_one_with_the_same_message_id(self):
        item, sent = self.first()
        other = message(sender="annan@example.net", auth="spf=pass smtp.mailfrom=annan@example.net")
        copies = [other, message(auth=None)]
        for copy in copies:  # another sender's, and a forged one from the sender's address
            copy.replace_header("Message-ID", sent)  # the sender writes it: anyone can reuse one
            self.fake.deliver(copy)
        self.fake.deliver(message(In_Reply_To=sent))
        self.read()
        self.assertEqual(len(self.items()), 3)
        self.assertEqual(len(self.answers(item)), 1)

    def test_a_hostile_in_reply_to_or_references_still_makes_an_item(self):
        for name in (b"In-Reply-To", b"References"):
            self.fake.deliver(name + b": " + b"(" * 5000 + b"\r\n" + message(subject=name.decode()).as_bytes())
        self.read()
        self.assertEqual(len(self.items()), 2)
        self.assertIsNone(self.sync().last_error)

    def test_a_missing_or_hostile_message_id_still_makes_an_item(self):
        missing = message(subject="Utan")
        del missing["Message-ID"]
        self.fake.deliver(missing)
        self.fake.deliver(b"Message-ID: " + b"(" * 5000 + b"\r\n" + message(subject="Djup").as_bytes())
        self.fake.deliver(b"Message-ID: <" + b"x" * 2000 + b"@example.org>\r\n" + message(subject="Lang").as_bytes())
        self.read()
        self.assertEqual(len(self.items()), 3)
        self.assertIsNone(self.items()[0].message_id_hash)


class TestItemsFromMail(GmailTest):
    def documents(self, item):
        return list(item.documents.order_by(db.InboxDocument.id))

    def notified(self):
        return sorted(n.user_id for n in db.Notice.select().where(db.Notice.kind == "ny_post"))

    def test_a_mail_with_two_images_is_one_item_with_two_documents_in_the_senders_herd(self):
        holder = self.holder(self.herds[0])
        files = [("a.jpg", JPEG, encoded(photo())), ("b.png", "image/png", encoded(photo(seed=2), "PNG"))]
        self.fake.deliver(message(sender=f"Test Uppfödare <{SENDER.upper()}>", files=files))
        self.read()
        (item,) = self.items()
        self.assertEqual(item.kind, "mail")
        self.assertEqual(
            (item.herd_id, item.genebank_id, item.member_id), (self.herds[0].id, self.genebanks[0].id, holder.id)
        )
        documents = self.documents(item)
        self.assertEqual(len(documents), 2)
        for document in documents:
            with Image.open(self.stored(document)) as image:
                self.assertEqual(image.format, "JPEG")
        self.assertEqual(item.events.get().detail, {"documents": 2, "subject": "Intyg", "colleague": False})
        self.assertEqual(self.notified(), sorted([self.manager.id, self.helper.id]))  # Gotland's workers

    def test_an_unknown_sender_is_seen_by_every_queue_worker(self):
        self.fake.deliver(message(sender="okand@example.net", body="Var skickar jag intyget?"))
        self.read()
        (item,) = self.items()
        self.assertEqual((item.kind, item.genebank_id, item.herd_id, item.member_id), ("meddelande", None, None, None))
        self.assertEqual(item.message, "Var skickar jag intyget?")
        self.assertEqual(self.notified(), sorted(u.id for u in inbox.queue_workers(None)))
        self.assertIn(self.mellerud_helper.id, self.notified())

    def test_a_case_reference_alone_does_not_become_a_subject(self):
        self.fake.deliver(message(subject="(ärende 98765)", body="En fråga"))
        self.read()
        (item,) = self.items()
        self.assertNotIn("subject", item.events.get().detail)
        self.assertEqual(item.message, "En fråga")

    def test_files_too_big_too_many_or_of_another_type_are_named_and_not_stored(self):
        big = encoded(photo()) + b"\0" * (25 * 1024 * 1024)  # a JPEG by its first bytes, over 25 MB
        docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        files = [("stor.jpg", JPEG, big), ("brev.docx", docx, b"PK\x03\x04syntetisk")]
        files += [(f"{n}.jpg", JPEG, encoded(photo((600, 800), seed=n))) for n in range(11)]
        self.fake.deliver(message(files=files))
        self.read()
        (item,) = self.items()
        self.assertEqual(len(self.documents(item)), 10)
        detail = item.events.get().detail
        self.assertEqual(detail["not_saved"], ["stor.jpg", "brev.docx", "10.jpg"])
        self.assertEqual([s["name"] for s in detail["not_saved_reasons"]], detail["not_saved"])
        reasons = ("för stor", "Otillåten filtyp", "Högst 10 bilder")
        for skipped, reason in zip(detail["not_saved_reasons"], reasons, strict=True):
            self.assertIn(reason, skipped["reason"])

    def test_png_size_limit_and_palette_and_alpha_images(self):
        side = inbox_gmail.MIN_SIDE
        files = [
            ("pixel.png", "image/png", encoded(Image.new("RGB", (1, 1), (255, 255, 255)), "PNG")),
            ("logo.png", "image/png", encoded(photo((400, side - 1)), "PNG")),
            ("palett.png", "image/png", encoded(photo((400, side)).convert("P"), "PNG")),
            ("alfa.png", "image/png", encoded(Image.new("RGBA", (400, side + 1), (0, 64, 0, 128)), "PNG")),
        ]
        self.fake.deliver(message(files=files))
        self.read()
        (item,) = self.items()
        documents = self.documents(item)
        self.assertEqual(len(documents), 2)
        for document, height in zip(documents, (side, side + 1), strict=True):
            with Image.open(self.stored(document)) as image:
                self.assertEqual((image.format, image.mode, image.size), ("JPEG", "RGB", (400, height)))
        detail = item.events.get().detail
        self.assertEqual(detail["not_saved"], ["pixel.png", "logo.png"])
        self.assertEqual(
            detail["not_saved_reasons"],
            [{"name": name, "reason": f"Bilden har en sida under {side} pixlar."} for name in detail["not_saved"]],
        )

    def test_gmail_related_png_becomes_a_document(self):
        size = (600, 800)
        rgb = photo(size)
        rgba = rgb.convert("RGBA")
        rgba.putalpha(128)
        exif = Image.Exif()
        exif[0x0112] = 6  # rotate 90 degrees clockwise
        broken_exif = b"XX" + exif.tobytes()[8:]  # invalid TIFF byte order, orientation tag still present
        for variant, msg, expected_size in (
            ("RGBA", inline_png(encoded(rgba, "PNG")), size),
            ("palette", inline_png(encoded(rgb.convert("P"), "PNG", transparency=0)), size),
            ("EXIF", inline_png(encoded(rgb, "PNG", exif=exif)), (800, 600)),
            ("broken EXIF", inline_png(encoded(rgb, "PNG", exif=broken_exif)), size),
            ("no filename", inline_png(encoded(rgb, "PNG"), filename=None), size),
        ):
            with self.subTest(variant):
                gmail_id = self.fake.deliver(msg)
                self.read()
                item = db.InboxItem.get(db.InboxItem.gmail_message_id == gmail_id)
                self.assertEqual(item.message, "Se bilden.")
                self.assertNotIn("not_saved", item.events.get().detail)
                (document,) = self.documents(item)
                with Image.open(self.stored(document)) as image:
                    self.assertEqual((image.format, image.mode, image.size), ("JPEG", "RGB", expected_size))
                    self.assertFalse(image.getexif())

    def test_a_small_inline_signature_is_skipped_with_its_reason(self):
        side = inbox_gmail.MIN_SIDE
        logo = Image.new("RGBA", (800, side - 1), (0, 64, 0, 128))
        self.fake.deliver(inline_png(encoded(logo, "PNG"), filename="signatur.png"))
        self.read()
        (item,) = self.items()
        self.assertEqual(self.documents(item), [])
        self.assertEqual(
            item.events.get().detail["not_saved_reasons"],
            [{"name": "signatur.png", "reason": f"Bilden har en sida under {side} pixlar."}],
        )

    def test_exif_is_gone_and_an_inline_photo_counts(self):
        exif = Image.Exif()
        exif[0x0110] = "SecretCam"  # camera model
        exif.get_ifd(0x8825)[2] = (57.0, 30.0, 0.0)  # GPS latitude
        msg = message(body="Se bilden")
        msg.add_attachment(encoded(photo(), exif=exif), maintype="image", subtype="jpeg", disposition="inline")
        self.fake.deliver(msg)
        self.read()
        (document,) = self.documents(self.items()[0])
        with open(self.stored(document), "rb") as stored:
            data = stored.read()
        self.assertNotIn(b"Exif", data)
        self.assertNotIn(b"SecretCam", data)

    def test_a_linked_image_without_a_mime_part_has_a_reason(self):
        msg = message(body="Här är intyget.")
        msg.add_alternative('<img src="https://example.org/intyg.png">', subtype="html")
        self.fake.deliver(msg)
        self.read()
        (item,) = self.items()
        self.assertEqual(item.message, "Här är intyget.")
        self.assertEqual(item.kind, "meddelande")
        self.assertEqual(self.documents(item), [])
        (skipped,) = item.events.get().detail["not_saved_reasons"]
        self.assertEqual(skipped["name"], "Länkad bild")
        self.assertIn("extern länk", skipped["reason"])

    def test_closed_mail_with_only_a_linked_image_or_a_refused_attachment_is_purged(self):
        linked = message()
        linked.add_alternative(
            '<img src="https://example.org/pixel.png" width="1">'
            f'<img src="https://example.org/logo.png" width="600" height="{inbox_gmail.MIN_SIDE - 1}">',
            subtype="html",
        )
        self.fake.deliver(linked)
        self.fake.deliver(message(files=[("bilaga.txt", "text/plain", b"test")]))
        self.read()
        items = self.items()
        details = {item.kind: item.events.get().detail for item in items}
        self.assertNotIn("not_saved", details["meddelande"])
        self.assertNotIn("not_saved_reasons", details["meddelande"])
        self.assertEqual(details["mail"]["not_saved"], ["bilaga.txt"])
        closed_at = inbox.now()
        for item in items:
            self.assertEqual(item.documents.count(), 0)
            item.state, item.closed_at = "klar", closed_at
            item.save()
        limit = closed_at + inbox.months(13)
        self.assertEqual(purge.purge_messages(limit), 0)
        self.assertEqual(purge.purge_messages(limit + timedelta(seconds=1)), 2)
        self.assertEqual(self.items(), [])
        self.assertFalse(db.InboxEvent.select().exists())

    def test_a_link_resolved_by_a_related_image_is_saved(self):
        url = "https://example.org/intyg.png"
        msg = message()
        msg.set_content(f'<img src="{url}">', subtype="html")
        msg.add_related(encoded(photo((600, 800)), "PNG"), maintype="image", subtype="png", disposition="inline")
        msg.get_payload()[-1]["Content-Location"] = url
        self.fake.deliver(msg)
        self.read()
        (item,) = self.items()
        self.assertEqual(len(self.documents(item)), 1)
        self.assertNotIn("not_saved", item.events.get().detail)

    def test_an_html_only_mail_becomes_text(self):
        msg = message()
        msg.set_content(
            "<html><head><style>p {color: red}</style></head><body><p>Hej!</p>"
            "<p>Intyget &amp; beviset<br>kommer snart</p><script>x()</script></body></html>",
            subtype="html",
        )
        self.fake.deliver(msg)
        self.read()
        self.assertEqual(self.items()[0].message, "Hej!\nIntyget & beviset\nkommer snart")

    def test_a_hostile_html_body_is_read_in_bounded_time(self):
        for name, body in (
            ("unclosed tags", "<" * 1024 * 1024),
            ("unclosed comments", "<!--" * 256 * 1024),
            ("unclosed script", "<script>" + "x<" * 512 * 1024),
            ("a head left open", "<html><head><title>x</title><body><p>Hej</p>" + "<b>" * 300_000),
        ):
            with self.subTest(name):
                msg = message()
                msg.set_content(body, subtype="html")
                started = time.monotonic()
                text, _ = inbox_gmail._body(msg)
                self.assertLess(time.monotonic() - started, 1.0)  # linear; the old regexes took minutes
                self.assertLessEqual(len(text or ""), inbox_gmail.MAX_TEXT)
                if name == "a head left open":
                    self.assertEqual(text, "Hej")

    def test_a_reply_brings_its_photos_as_new_documents_on_the_item(self):
        self.holder(self.herds[0])
        item = self.waiting()
        self.fake.deliver(message(files=[("ny.jpg", JPEG, encoded(photo()))], In_Reply_To=self.our_mail(item)))
        self.read()
        self.assertEqual(self.items(), [item])
        added = self.documents(item)[-1]
        self.assertEqual(len(self.documents(item)), 2)
        self.assertEqual(item.events.where(db.InboxEvent.kind == "svar").get().detail["documents"], [added.id])

    def test_a_reply_to_a_purchase_notice_brings_photos_that_are_not_read(self):
        self.holder(self.herds[0])
        item = self.waiting()
        db.InboxItem.update(ref_type="kopanmalan").where(db.InboxItem.id == item.id).execute()
        with mock.patch.object(settings.interpretation, "interpreter", "gemma"):
            self.fake.deliver(message(files=[("ny.jpg", JPEG, encoded(photo()))], In_Reply_To=self.our_mail(item)))
            self.read()
        self.assertEqual(len(self.documents(item)), 2)  # the reply's photo, not the item's first
        self.assertEqual(self.documents(item)[-1].interpretation_status, "av")

    def test_a_message_that_fails_leaves_no_files(self):
        self.fake.deliver(message(files=[("a.jpg", JPEG, encoded(photo()))]))
        with mock.patch.object(inbox_gmail, "_processed", side_effect=RuntimeError("fel")):
            self.read()
        self.assertEqual(self.items(), [])
        self.assertEqual([name for _, _, names in os.walk(self.folder) for name in names], [])


class TestReceipt(GmailTest):
    def receipts(self):
        return list(
            db.MailMessage.select().where(db.MailMessage.kind == "inlasning.kvitto").order_by(db.MailMessage.id)
        )

    def photos(self, count=1):
        return [(f"{n}.jpg", JPEG, encoded(photo(seed=n))) for n in range(count)]

    def test_a_mail_with_images_gets_a_receipt_with_the_case_number(self):
        self.fake.deliver(message(files=self.photos(2)))
        self.read()
        (item,) = self.items()
        (row,) = self.receipts()
        self.assertEqual((row.recipient_kind, row.recipient_id), ("inbox_sender", item.id))
        self.assertEqual(row.params, {"item_id": item.id, "images": 2})
        self.assertNotIn("@", row.dedupe_key)
        relay = self.relay()
        mail.send_pending()
        ((msg, _, to),) = relay.sent
        self.assertEqual(to, [SENDER])
        self.assertEqual(msg["Subject"], f"Vi har fått dina bilder (ärende {item.id})")
        self.assertIn("Vi har fått 2 bilder. Genbanksansvarig lägger in dem", msg.get_content())

    def test_no_receipt_without_an_spf_or_dkim_pass_nor_without_images(self):
        self.fake.deliver(message(files=self.photos(), auth=f"spf=softfail smtp.mailfrom={SENDER}"))
        self.fake.deliver(message(files=self.photos(), auth="spf=pass smtp.mailfrom=bounce@example.net"))
        self.fake.deliver(message(body="Bara text"))
        self.read()
        self.assertEqual(len(self.items()), 3)
        self.assertEqual(self.receipts(), [])

    def test_at_most_one_receipt_a_day_to_a_sender(self):
        self.fake.deliver(message(files=self.photos()))
        self.fake.deliver(message(sender=SENDER.upper(), files=self.photos()))
        self.read()
        self.assertEqual(len(self.receipts()), 1)
        tomorrow = inbox.now() + timedelta(days=1)
        self.fake.deliver(message(files=self.photos()))
        with mock.patch.object(inbox, "now", return_value=tomorrow):
            self.read()
        self.assertEqual(len(self.receipts()), 2)


class TestForwardedMail(GmailTest):
    """A mail a queue worker forwards gets its original sender, when the register knows the address (#601)."""

    WORKER = "handlaggare@example.org"
    AUTH = f"spf=pass smtp.mailfrom={WORKER}"

    def setUp(self):
        super().setUp()
        db.User.update(email=self.WORKER).where(db.User.id == self.helper.id).execute()  # works only gotlandskanin
        self.member = self.holder(self.herds[0])

    @staticmethod
    def block(sender=f"Test Uppfödare <{SENDER}>", marker="Forwarded message", label="Från", note="Kan någon ta den?"):
        return (
            f"{note}\n\n---------- {marker} ---------\n{label}: {sender}\n"
            "Date: mån 7 dec. 2026 kl 10:12\nSubject: Intyg\nTo: <handlaggare@example.org>\n\nHär är intygen.\n"
        )

    def forward(self, body=None, sender=WORKER, auth=AUTH, **kwargs):
        kwargs = {"subject": "Fwd: Intyg", "files": [("a.jpg", JPEG, encoded(photo()))], **kwargs}
        msg = message(sender=sender, body=self.block() if body is None else body, auth=auth, **kwargs)
        self.fake.deliver(msg)
        self.read()
        return self.items()[-1], msg["Message-ID"]

    def arrival(self, item):
        return item.events.where(db.InboxEvent.kind == "inkommen").get()

    def assert_original(self, item, worker=None):
        self.assertEqual((item.sender_address, item.member_id, item.herd_id), (SENDER, self.member.id, 1))
        self.assertEqual(item.genebank_id, self.herds[0].genebank_id)
        event = self.arrival(item)
        self.assertEqual((event.user_id, event.detail["forwarded"]), ((worker or self.helper).id, True))
        self.assertIsNone(item.sender_user_id)
        self.assertNotIn("@", str(event.detail))

    def assert_as_before(self, item, sender=WORKER):
        self.assertEqual(item.sender_address, sender)
        self.assertIsNone(item.member_id)
        event = self.arrival(item)
        self.assertIsNone(event.user_id)
        self.assertNotIn("forwarded", event.detail)

    def test_it_gets_the_original_sender_herd_and_genebank_and_logs_who_forwarded_it(self):
        for block in (
            {},
            {"label": "From"},
            {"marker": "Vidarebefordrat meddelande"},
            {"note": ""},
            {"sender": f"<{SENDER}>"},
            {"sender": f"{SENDER} <{SENDER.upper()}>"},
            {"sender": f"*Test Uppfödare med ett långt namn*\n<{SENDER}>"},
        ):
            with self.subTest(**block):
                item, _ = self.forward(self.block(**block))
                self.assert_original(item)
        self.assertIn("Här är intygen.", item.message)

    def test_an_html_only_forward_counts(self):
        msg = message(sender=self.WORKER, subject="Fwd: Intyg", auth=self.AUTH)
        msg.set_content(
            '<div dir="ltr">Kolla<br><br><div class="gmail_quote"><div class="gmail_attr">---------- Forwarded '
            f'message ---------<br>Från: <strong>Test</strong> <span>&lt;<a href="mailto:{SENDER}">{SENDER}</a>&gt;'
            "</span><br>Date: mån 7 dec. 2026<br>Subject: Intyg<br></div><p>Här är intygen.</p></div></div>",
            subtype="html",
        )
        self.fake.deliver(msg)
        self.read()
        self.assert_original(self.items()[-1])

    def test_a_mail_forwarded_as_an_attachment_brings_its_sender_text_and_photos(self):
        msg = message(sender=self.WORKER, subject="Fwd: Intyg", body="Se bilagan.", auth=self.AUTH)
        msg.add_attachment(message(body="Här är intygen.", files=[("a.jpg", JPEG, encoded(photo()))]))
        self.fake.deliver(msg)
        self.read()
        (item,) = self.items()
        self.assert_original(item)
        self.assertEqual(item.message, "Se bilagan.\n\nHär är intygen.")
        self.assertEqual(item.documents.count(), 1)

    def test_attached_mails_of_several_senders_change_nothing(self):
        self.holder(self.herds[1], address="annan@example.org")
        msg = message(sender=self.WORKER, body="Två mejl.", auth=self.AUTH)
        msg.add_attachment(message())
        msg.add_attachment(message(sender="annan@example.org"))
        self.fake.deliver(msg)
        self.read()
        self.assert_as_before(self.items()[-1])

    def test_a_block_and_an_attached_mail_of_different_senders_change_nothing(self):
        self.holder(self.herds[1], address="annan@example.org")
        msg = message(sender=self.WORKER, body=self.block(), auth=self.AUTH)
        msg.add_attachment(message(sender="annan@example.org"))
        self.fake.deliver(msg)
        self.read()
        self.assert_as_before(self.items()[-1])

    def test_an_attached_mail_sent_as_base64_is_read(self):
        inner = message(body="Här är intygen.", files=[("a.jpg", JPEG, encoded(photo()))])
        self.fake.deliver(
            f"Authentication-Results: mx.google.com; {self.AUTH}\nFrom: {self.WORKER}\nSubject: Fwd: Intyg\n"
            'MIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="b"\n\n'
            "--b\nContent-Type: text/plain\n\nSe bilagan.\n--b\n"
            'Content-Type: message/rfc822; name="Intyg.eml"\nContent-Disposition: attachment; filename="Intyg.eml"\n'
            f"Content-Transfer-Encoding: base64\n\n{base64.encodebytes(inner.as_bytes()).decode()}--b--\n".encode()
        )
        self.read()
        (item,) = self.items()
        self.assert_original(item)
        self.assertEqual(item.message, "Se bilagan.\n\nHär är intygen.")
        self.assertEqual(item.documents.count(), 1)
        self.assertNotIn("not_saved", self.arrival(item).detail)

    def test_a_broken_or_encoded_attached_mail_still_makes_an_item(self):
        encoded_mail = base64.b64encode(b"Not a mail, only text of some length.").decode()
        for name, attached in {
            "broken From": "Content-Type: message/rfc822\n\nFrom: ():]\nSubject: Intyg\n\nHej.\n",
            "raw bytes in the address": "Content-Type: message/rfc822\n\nFrom: Å <vå@example.org>\n\nHej.\n",
            "base64": f"Content-Type: message/rfc822\nContent-Transfer-Encoding: base64\n\n{encoded_mail}\n",
        }.items():
            with self.subTest(name):
                self.fake.deliver(
                    f"Authentication-Results: mx.google.com; {self.AUTH}\nFrom: {self.WORKER}\nSubject: Fwd\n"
                    'MIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="b"\n\n'
                    f"--b\nContent-Type: text/plain\n\nSe bilagan.\n--b\n{attached}--b--\n".encode()
                )
                before = len(self.items())
                self.read()
                self.assertEqual(len(self.items()), before + 1)
                item = self.items()[-1]
                self.assert_as_before(item)
                self.assertNotIn(encoded_mail[:40], item.message)
                unread = [skipped["name"] for skipped in self.arrival(item).detail.get("not_saved_reasons", [])]
                self.assertEqual(unread, ["Bifogat mejl"] if name == "base64" else [])

    def test_a_reply_that_quotes_a_forwarded_mail_changes_nothing(self):
        """An HTML-only reply loses its quote marks, so its subject says what it is."""
        for subject in ("Re: Fwd: Intyg", "SV: Intyg"):
            with self.subTest(subject):
                self.assert_as_before(self.forward(subject=subject)[0])
        self.assert_original(self.forward(subject="Fwd: Re: Intyg")[0])
        msg = message(sender=self.WORKER, subject="Komplettering", auth=self.AUTH, In_Reply_To="<okand@example.org>")
        quoted = self.block(note="").replace("<", "&lt;").replace("\n", "<br>")
        msg.set_content(f"<p>Här är det.</p><blockquote>{quoted}</blockquote>", subtype="html")
        self.fake.deliver(msg)
        self.read()
        self.assert_as_before(self.items()[-1])

    def test_a_member_being_anonymized_makes_the_mail_wait(self):
        lock = "SELECT 1 FROM member WHERE member_id = %s FOR NO KEY UPDATE"  # as an UPDATE of the address takes
        with closing(psycopg2.connect(**db.DATABASE.connect_params, dbname=db.DATABASE.database)) as other:
            with other.cursor() as cursor:
                cursor.execute(lock, (self.member.id,))
                self.fake.deliver(message(sender=self.WORKER, body=self.block(), auth=self.AUTH))
                self.read()
                self.assertEqual(self.items(), [])
        self.read()
        self.assert_original(self.items()[-1])

    def test_only_a_worker_of_the_queue_can_say_who_wrote(self):
        db.User.update(email="agare@example.org").where(db.User.id == self.owner.id).execute()
        for sender in ("agare@example.org", "okand@example.org"):
            with self.subTest(sender=sender):
                item, _ = self.forward(sender=sender, auth=f"spf=pass smtp.mailfrom={sender}")
                self.assert_as_before(item, sender)

    def test_an_inactive_worker_changes_nothing(self):
        db.User.update(is_active=False).where(db.User.id == self.helper.id).execute()
        self.assert_as_before(self.forward()[0])

    def test_a_worker_gmail_did_not_authenticate_changes_nothing(self):
        item, _ = self.forward(auth=f"spf=fail smtp.mailfrom={self.WORKER}")
        self.assert_as_before(item)
        self.assertFalse(item.sender_authenticated)

    def test_a_colleagues_forwarded_mail_stays_the_forwarders(self):
        """#698: the original sender works in the queue too, so the one who forwarded it is the sender."""
        address = "kollega@example.org"
        member = self.holder(self.herds[1], address=address)  # known in the register, so #601 alone would apply
        other = self.holder(self.herds[2], address="annan@example.org")
        worker = db.User.update(email="x@example.org", google_email=None).where(db.User.id == self.manager.id)
        worker.execute()
        known = {
            "account": (db.User.update(email=address), self.manager.id),
            "google": (db.User.update(google_email=address), self.manager.id),
            "member": (db.Member.update(user=self.manager.id), member.id),
            "workspace": (db.Member.update(user=self.manager.id, workspace_email=address), other.id),
        }
        for name, (query, target) in known.items():
            with db.DATABASE.atomic() as transaction:
                key = db.User.id if query.model is db.User else db.Member.id
                query.where(key == target).execute()
                with self.subTest(name, where="text"):
                    item, _ = self.forward(self.block(f"Kollega <{address}>"))
                    self.assert_as_before(item)
                    self.assertEqual(item.documents.count(), 1)
                with self.subTest(name, where="attachment"):
                    msg = message(sender=self.WORKER, subject="Fwd: Intyg", body="Se bilagan.", auth=self.AUTH)
                    msg.add_attachment(message(sender=address, files=[("a.jpg", JPEG, encoded(photo()))]))
                    self.fake.deliver(msg)
                    self.read()
                    self.assert_as_before(self.items()[-1])
                transaction.rollback()

    def test_an_address_the_register_does_not_know_changes_nothing(self):
        self.assert_as_before(self.forward(self.block("Någon <okand@example.org>"))[0])
        db.Member.update(end_date=date(2026, 1, 1)).where(db.Member.id == self.member.id).execute()  # left
        self.assert_as_before(self.forward()[0])

    def test_a_worker_is_known_by_each_address_of_the_account_and_its_member(self):
        db.User.update(email="annat@example.org").where(db.User.id == self.helper.id).execute()
        db.User.update(google_email=self.WORKER.upper()).where(db.User.id == self.helper.id).execute()
        self.assert_original(self.forward()[0])
        db.User.update(google_email=None).where(db.User.id == self.helper.id).execute()
        worker = self.holder(self.herds[1], address=self.WORKER)
        db.Member.update(user=self.helper.id).where(db.Member.id == worker.id).execute()
        self.assert_original(self.forward()[0])
        db.Member.update(email=None, workspace_email=self.WORKER).where(db.Member.id == worker.id).execute()
        self.assert_original(self.forward()[0])

    def test_a_worker_of_one_genebank_forwards_for_the_other(self):
        db.User.update(email="m@example.org").where(db.User.id == self.mellerud_helper.id).execute()
        item, _ = self.forward(sender="m@example.org", auth="spf=pass smtp.mailfrom=m@example.org")
        self.assert_original(item, self.mellerud_helper)

    def test_a_forward_that_does_not_name_one_sender_for_sure_changes_nothing(self):
        """The text of a forwarded mail is its writer's: a block typed there must not name someone else."""
        outside = "Utomstående <okand@example.org>"
        for name, body in {
            "a typed block inside the real one": self.block(outside) + self.block(),
            "a typed block below another mail program's header": f"Från: {outside}\nSkickat: i dag\n\n{self.block()}",
            "a display name that is an address": self.block(f'"{SENDER}" <okand@example.org>'),
            "a wrapped display name": self.block(f'"<{SENDER}>\nx" <okand@example.org>'),
            "a header without an address": self.block("Test Uppfödare") + self.block(),
            "a quoted local part": self.block(f'"{SENDER}" <"x"@evil.example.org>'),
            "a name wrapped at a date": self.block(f"{SENDER} x\nDate: x <okand@example.org>"),
            "a name wrapped at an address and a date": self.block(f"<{SENDER}>\nDate: x\n<okand@example.org>"),
            "a quoted block": "".join(f"> {line}\n" for line in self.block().splitlines()),
        }.items():
            with self.subTest(name):
                self.assert_as_before(self.forward(body)[0])

    def test_no_receipt_goes_out_but_an_answer_reaches_the_original_sender(self):
        item, _ = self.forward()
        self.assertEqual(db.MailMessage.select().count(), 0)
        inbox.take(item, self.helper, over=False)
        inbox.change_state(item, self.helper, "ofullstandig", note="Pappersintyget saknas")
        relay = self.relay()
        mail.send_pending()
        ((sent, _, to),) = relay.sent
        self.assertEqual(to, [SENDER])
        self.assertNotIn("Kan någon ta den?", sent.as_string())  # the worker's own note stays in the queue
        self.fake.deliver(message(subject="Re: Intyg", body="Här kommer det.", In_Reply_To=sent["Message-ID"]))
        self.read()
        self.assertEqual(self.items(), [item])
        (answer,) = item.events.where(db.InboxEvent.kind == "svar")
        self.assertEqual((answer.detail["sender_member"], answer.detail["uploader"]), (self.member.id, True))

    def test_the_workers_follow_up_goes_on_the_item_as_theirs(self):
        item, sent = self.forward()
        self.forward("En bild till.", subject="Re: Fwd: Intyg", In_Reply_To=sent)
        self.assertEqual(self.items(), [item])
        (answer,) = item.events.where(db.InboxEvent.kind == "svar")
        self.assertEqual(answer.detail["sender_user"], self.helper.id)
        self.assertNotIn("uploader", answer.detail)
        self.assertIsNone(answer.detail["question"])  # a question to the original sender is still unanswered

    def test_the_workers_follow_up_does_not_end_the_wait_for_the_original_sender(self):
        for state in ("vantar_uppfodare", "ofullstandig"):
            with self.subTest(state):
                item, sent = self.forward()
                db.InboxItem.update(state=state).where(db.InboxItem.id == item.id).execute()
                self.forward("En bild till.", subject="Re: Fwd: Intyg", In_Reply_To=sent)
                self.assertEqual(self.reload(item).state, state)

    def test_a_follow_up_is_a_new_item_from_anyone_else_unauthenticated_or_when_closed(self):
        item, sent = self.forward()
        db.User.update(email="m@example.org").where(db.User.id == self.mellerud_helper.id).execute()
        for sender, auth in (("m@example.org", "spf=pass smtp.mailfrom=m@example.org"), (self.WORKER, None)):
            self.forward("Mer.", sender=sender, auth=auth, In_Reply_To=sent)
        inbox.take(item, self.helper, over=False)
        inbox.change_state(item, self.helper, "skrap")
        self.forward("Mer.", In_Reply_To=sent)
        self.assertEqual(len(self.items()), 4)
        self.assertEqual(item.events.where(db.InboxEvent.kind == "svar").count(), 0)

    def test_erasure_follows_the_original_sender_not_the_worker(self):
        item, _ = self.forward()
        purge.erase_user_from_inbox(self.helper.id)
        self.assertEqual(self.reload(item).sender_address, SENDER)
        purge.erase_person_from_inbox(self.member)
        self.assertEqual(self.items(), [])


class TestReceiptForAppUpload(GmailTest):
    """An upload in the app gets the same receipt, and a reply to it lands on the item (#528)."""

    def uploaded(self):
        self.login("owner")
        db.User.update(email=SENDER).where(db.User.id == self.owner.id).execute()  # after the login, which is by email
        resp = self.upload(("a.jpg", encoded(photo())), ("b.jpg", encoded(photo(seed=2))))
        self.assertEqual(resp.status_code, 201, resp.get_json())
        return db.InboxItem.get_by_id(resp.get_json()["item"]["id"])

    def receipt(self, item):
        return db.MailMessage.select().where(
            (db.MailMessage.kind == "inlasning.kvitto") & (db.MailMessage.ref_id == item.id)
        )

    def test_the_upload_is_mailed_a_receipt_with_the_case_number(self):
        item = self.uploaded()
        (row,) = self.receipt(item)
        self.assertEqual((row.recipient_kind, row.recipient_id), ("user", self.owner.id))
        self.assertEqual(row.params, {"item_id": item.id, "images": 2, "user_id": self.owner.id})
        relay = self.relay()
        mail.send_pending()
        ((msg, _, to),) = relay.sent
        self.assertEqual(to, [SENDER])
        self.assertEqual(msg["Subject"], f"Vi har fått dina bilder (ärende {item.id})")

    def test_mail_turned_off_after_the_upload_stops_the_queued_receipt(self):
        item = self.uploaded()
        inbox.set_mail_enabled(self.owner, False)
        relay = self.relay()
        mail.send_pending()
        self.assertEqual(relay.sent, [])
        self.assertNotEqual(self.receipt(item).get().status, "sent")

    def test_no_receipt_when_the_sender_turned_mail_off_or_took_the_item(self):
        inbox.set_mail_enabled(self.owner, False)
        self.assertEqual(list(self.receipt(self.uploaded())), [])
        self.login("man")
        resp = self.upload(take="1")
        self.assertFalse(db.MailMessage.select().where(db.MailMessage.ref_id == resp.get_json()["item"]["id"]).exists())

    def test_a_reply_from_the_senders_address_goes_on_the_item_as_theirs(self):
        item = self.uploaded()
        (row,) = self.receipt(item)
        self.fake.deliver(
            message(
                subject=f"Re: Vi har fått dina bilder (ärende {item.id})",
                body="Ett intyg är handskrivet.",
                In_Reply_To=mail.message_id(row.id),
            )
        )
        self.read()
        self.assertEqual(self.items(), [item])
        (event,) = item.events.where(db.InboxEvent.kind == "svar")
        self.assertEqual(event.detail["text"], "Ett intyg är handskrivet.")
        self.assertEqual((event.detail["sender_user"], event.detail["uploader"]), (self.owner.id, True))


class TestReceiptForReportCase(GmailTest):
    """A case the report made (#543) gets the same receipt, and a reply to it lands on the case."""

    def test_a_reply_from_the_links_member_goes_on_the_notice(self):
        herd = self.herds[0]
        member = self.holder(herd)
        item = db.InboxItem.create(
            kind="kontroll",
            state="ny",
            genebank=herd.genebank_id,
            herd=herd,
            member=member,
            ref_type="kopanmalan",
            ref_data={"number": "G9002-2501", "from_herd": "G9002", "date": "2025-05-14", "individual_id": 1},
        )
        purchase_notice.receipt_for(item, 0, SimpleNamespace(code=object()), None)
        (row,) = db.MailMessage.select().where(db.MailMessage.kind == "inlasning.kvitto")
        self.assertEqual((row.recipient_kind, row.recipient_id), ("member", member.id))
        self.fake.deliver(
            message(
                subject=f"Re: Vi har tagit emot din köpanmälan (ärende {item.id})",
                body="Fotot visar fel kanin.",
                In_Reply_To=mail.message_id(row.id),
            )
        )
        self.read()
        self.assertEqual(self.items(), [item])
        (event,) = item.events.where(db.InboxEvent.kind == "svar")
        self.assertEqual(event.detail["text"], "Fotot visar fel kanin.")
        self.assertEqual(event.detail["sender_member"], member.id)


class TestReplyToReportReceipt(GmailTest):
    """Who a reply to the report's receipt is from (#543)."""

    def notice(self, member=None):
        herd = self.herds[0]
        return db.InboxItem.create(
            kind="kontroll",
            state="ny",
            genebank=herd.genebank_id,
            herd=herd,
            member=member,
            ref_type="kopanmalan",
            ref_data={"number": "G9002-2501", "from_herd": "G9002", "date": "2025-05-14", "individual_id": 1},
        )

    def reply_to(self, item, row, text):
        self.fake.deliver(message(subject="Re: kvitto", body=text, In_Reply_To=mail.message_id(row.id)))
        self.read()
        return item.events.where(db.InboxEvent.kind == "svar")

    def test_an_accounts_reply_lands_on_the_notice_it_got_a_receipt_for(self):
        db.User.update(email=SENDER).where(db.User.id == self.owner.id).execute()
        item = self.notice()
        purchase_notice.receipt_for(item, 0, SimpleNamespace(code=None), db.User.get_by_id(self.owner.id))
        (row,) = db.MailMessage.select().where(db.MailMessage.kind == "inlasning.kvitto")
        self.assertEqual((row.recipient_kind, row.recipient_id), ("user", self.owner.id))
        (event,) = self.reply_to(item, row, "Fel kanin.")
        self.assertEqual(event.detail["sender_user"], self.owner.id)

    def test_an_accounts_reply_is_its_own_when_the_holder_shares_the_address_and_leaves_the_wait_alone(self):
        db.User.update(email=SENDER).where(db.User.id == self.owner.id).execute()
        self.holder(self.herds[0], address=SENDER)  # the herd's main member has the same address
        item = self.notice()
        db.InboxItem.update(state="vantar_uppfodare").where(db.InboxItem.id == item.id).execute()
        purchase_notice.receipt_for(item, 0, SimpleNamespace(code=None), db.User.get_by_id(self.owner.id))
        (row,) = db.MailMessage.select().where(db.MailMessage.kind == "inlasning.kvitto")
        (event,) = self.reply_to(item, row, "Fel kanin.")
        self.assertEqual((event.detail["sender_user"], event.detail.get("uploader")), (self.owner.id, True))
        self.assertNotIn("sender_member", event.detail)
        self.assertEqual(db.InboxItem.get_by_id(item.id).state, "vantar_uppfodare")  # the seller's answer is awaited

    def test_a_closed_notice_without_documents_is_purged_with_its_text_answers(self):
        item = self.notice()
        db.InboxItem.update(state="klar", closed_at=inbox.now()).where(db.InboxItem.id == item.id).execute()
        later = inbox.now() + inbox.months(purge.MESSAGE_MONTHS + 1)
        self.assertEqual(purge.purge_messages(later), 1)

    def test_a_reply_from_the_members_earlier_address_lands_on_the_notice(self):
        member = self.holder(self.herds[0], address="ny@example.org")
        item = self.notice(member)
        db.Member.update(email_login_from=inbox.now() + timedelta(days=3)).where(db.Member.id == member.id).execute()
        db.MemberPreviousAddress.create(
            member=member,
            address=SENDER,
            login_until=inbox.now() + timedelta(days=30),
            purge_at=inbox.now() + timedelta(days=60),
        )
        purchase_notice.receipt_for(item, 0, SimpleNamespace(code=object()), None)
        (row,) = db.MailMessage.select().where(db.MailMessage.kind == "inlasning.kvitto")
        self.assertEqual(mail.MAIL_KINDS["inlasning.kvitto"].login_address(row.params), SENDER)
        (event,) = self.reply_to(item, row, "Från den gamla adressen.")
        self.assertEqual(event.detail["sender_member"], member.id)


class TestSenderAddress(GmailTest):
    def mailed_item(self, **kwargs):
        self.fake.deliver(message(files=[("a.jpg", JPEG, encoded(photo()))], **kwargs))
        self.read()
        return self.items()[-1]

    def test_the_address_stays_until_the_final_mail_is_sent_and_goes_after(self):
        item = self.mailed_item()
        inbox.take(item, self.helper, over=False)
        inbox.update_document(item, item.documents.get(), self.helper, {"dismissed": True})
        self.assertEqual(self.reload(item).state, "klar")
        (done,) = db.MailMessage.select().where(db.MailMessage.kind == "inlasning.klar")
        self.assertEqual((done.recipient_kind, done.recipient_id), ("inbox_sender", item.id))
        inbox_gmail.release_senders()
        self.assertEqual(self.reload(item).sender_address, SENDER)  # the receipt and the final mail still wait
        relay = self.relay()
        mail.send_pending()
        self.assertEqual([to for _, _, to in relay.sent], [[SENDER], [SENDER]])
        self.assertNotIn("/stamboken/inskick", relay.sent[-1][0].get_content())  # no account to see it in
        inbox_gmail.release_senders()
        self.assertIsNone(self.reload(item).sender_address)
        self.assertEqual({r.address_hash for r in db.MailMessage.select()}, {None})  # forgotten

    def test_an_item_closed_with_nothing_on_its_way_drops_it_at_once(self):
        item = self.mailed_item(auth=None)  # no receipt
        inbox.take(item, self.helper, over=False)
        inbox.change_state(item, self.helper, "skrap")
        self.assertIsNone(self.reload(item).sender_address)

    def test_thirty_days_after_closing_it_goes_whatever_waits(self):
        item = self.mailed_item()
        inbox.take(item, self.helper, over=False)
        inbox.change_state(item, self.helper, "skrap")
        self.assertEqual(self.reload(item).sender_address, SENDER)  # the receipt waits
        inbox_gmail.release_senders(at=inbox.now() + timedelta(days=31))
        self.assertIsNone(self.reload(item).sender_address)

    def test_mail_goes_back_only_to_a_sender_gmail_authenticated(self):
        """A forged From must never make the queue mail its victim: no klar, ofullstandig or paminnelse."""
        forged = self.mailed_item(auth=f"spf=fail smtp.mailfrom={SENDER}")
        genuine = self.mailed_item()
        self.login("hjalp")
        for item, expected in ((forged, False), (genuine, True)):
            with self.subTest(authenticated=expected):
                self.assertIs(self.reload(item).sender_authenticated, expected)
                listed = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()
                self.assertIs(listed["sender_authenticated"], expected)
                inbox.take(item, self.helper, over=False)
                inbox.change_state(item, self.helper, "ofullstandig", note="Pappersintyget saknas")
                long_ago = inbox.now() - inbox.months(12)  # it came in and was marked then
                db.InboxItem.update(received_at=long_ago).where(db.InboxItem.id == item.id).execute()
                db.InboxEvent.update(at=long_ago).where(db.InboxEvent.item == item.id).execute()
                purge.remind_incomplete(inbox.now())
                inbox.change_state(item, self.helper, "tagen")
                inbox.update_document(item, item.documents.get(), self.helper, {"dismissed": True})
                kinds = {
                    m.kind
                    for m in db.MailMessage.select().where(
                        (db.MailMessage.recipient_kind == "inbox_sender") & (db.MailMessage.recipient_id == item.id)
                    )
                }
                sent_back = {"inlasning.ofullstandig", "inlasning.paminnelse", "inlasning.klar"}
                self.assertEqual(kinds & sent_back, sent_back if expected else set())
        upload = self.item(0)
        self.assertIsNone(self.client.get("/api/v2/inkorg?scope=alla").get_json()["items"][-1]["sender_authenticated"])
        self.assertEqual(self.client.get("/api/v2/inkorg?scope=alla").get_json()["items"][-1]["id"], upload.id)

    def test_an_open_item_keeps_it(self):
        item = self.mailed_item(auth=None)
        inbox_gmail.release_senders(at=inbox.now() + timedelta(days=400))
        self.assertEqual(self.reload(item).sender_address, SENDER)


class TestAskBreeder(GmailTest):
    ASKED = "innehavare@example.org"

    def setUp(self):
        super().setUp()
        self.asked = self.holder(self.herds[0], address=self.ASKED)
        self.login("owner")
        resp = self.upload()  # one photo, 1200 x 1600
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.item_id = resp.get_json()["item"]["id"]
        self.document = db.InboxDocument.get(db.InboxDocument.item == self.item_id)
        inbox.take(db.InboxItem.get_by_id(self.item_id), self.helper, over=False)
        self.login("hjalp")

    def read_as(self, document, reading):
        db.InboxDocument.update(interpretation_status="klar", interpretation=reading).where(
            db.InboxDocument.id == document.id
        ).execute()

    def ask(self, **body):
        body = {"herd": "G1", **body}  # the herd the handler chose, as the UI sends it
        return self.client.post(f"/api/v2/inkorg/{self.item_id}/fraga-besattning", json=body)

    def questions(self):
        return list(db.MailMessage.select().where(db.MailMessage.kind == "inlasning.fraga"))

    def test_the_handler_asks_the_holder_with_a_part_of_the_photo_and_the_item_waits(self):
        db.InboxDocument.update(rotation=90).where(db.InboxDocument.id == self.document.id).execute()
        crop = {"x": 0, "y": 0, "w": 0.5, "h": 0.25}
        resp = self.ask(
            text="  Står det G1-2112 eller G1-2113?  ", document=self.document.id, crop=crop, rotation=90, straighten=0
        )
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(resp.get_json()["state"], "vantar_uppfodare")
        (event,) = db.InboxEvent.select().where(db.InboxEvent.kind == "fraga")
        self.assertEqual(event.user_id, self.helper.id)
        self.assertEqual(
            event.detail,
            {
                "text": "Står det G1-2112 eller G1-2113?",
                "document": self.document.id,
                "rotation": 90,
                "straighten": 0,
                "crop": crop,
                "to": "innehavaren",
                "herd": "G1",
            },
        )
        (row,) = self.questions()
        self.assertEqual((row.recipient_kind, row.recipient_id), ("member", self.asked.id))
        expected = {"item_id": self.item_id, "event_id": event.id, "holder": self.asked.id, "herd": self.herds[0].id}
        self.assertEqual(row.params, expected)  # whom it is for, checked again when it goes
        relay = self.relay()
        mail.send_pending()
        ((msg, _, to),) = relay.sent
        self.assertEqual(to, [self.ASKED])
        self.assertTrue(msg["Subject"].endswith(f"(ärende {self.item_id})"))
        self.assertIn("Står det G1-2112 eller G1-2113?", msg.get_body(("plain",)).get_content())
        (attachment,) = msg.iter_attachments()
        with Image.open(io.BytesIO(attachment.get_content())) as part:
            self.assertEqual((part.format, part.size), ("JPEG", (800, 300)))  # the turned photo is 1600 x 1200

    def test_a_letter_about_a_rabbit_goes_only_to_the_herd_that_has_it(self):
        """The letter that the paper needs correcting: the rabbit may have moved since the page compared it."""

        def born(number):
            return db.Individual.create(origin_herd=self.herds[0], number=number, name="Kanel", sex="female")

        gx1 = db.Herd.get_or_none(db.Herd.herd == "GX1") or db.Herd.create(
            herd="GX1", genebank=self.herds[0].genebank_id
        )
        here, hidden = "Kaninen står nu i besättning G2.", "Kaninen står inte längre i besättning G1."
        for number, to, says in (
            ("G1-2602", self.herds[1], here),
            ("G1-2603", self.herds[2], hidden),  # of a genebank the handler does not work in
            ("G1-2604", gx1, "Kaninen är såld utanför genbanken."),
        ):
            with self.subTest(to.herd):
                moved = born(number)
                db.HerdTracking.create(
                    kind="TRANSFER",
                    individual=moved,
                    from_herd=self.herds[0],
                    herd=to,
                    herd_tracking_date=date(2026, 6, 1),
                    operation_id=uuid.uuid4(),
                )
                resp = self.ask(text="Rätta pappret", held_rabbit=moved.id)
                self.assertEqual(resp.status_code, 409, resp.get_json())
                self.assertEqual(resp.get_json()["detail"], f"Mejlet är inte skickat. {says}")
                self.assertEqual(self.questions(), [])
                self.assertFalse(db.InboxEvent.select().where(db.InboxEvent.kind == "fraga").exists())
                self.assertEqual(db.InboxItem.get_by_id(self.item_id).state, "tagen")
        rabbit = born("G1-2601")
        gone = self.ask(text="Rätta pappret", held_rabbit=rabbit.id + 1000)
        self.assertEqual((gone.status_code, gone.get_json()["detail"]), (409, f"Mejlet är inte skickat. {hidden}"))
        for bad in ("1", True, 1.5):
            self.assertEqual(self.ask(text="Rätta pappret", held_rabbit=bad).status_code, 400)
        self.assertEqual(self.ask(text="Rätta pappret", held_rabbit=rabbit.id).status_code, 200)
        # an older page does not say which rabbit it is about, and a question to the breeder is about none held
        self.assertEqual(self.ask(text="Rätta pappret", herd="G1").status_code, 200)

    def test_the_part_of_the_photo_is_cut_from_the_photo_straightened_as_it_was_when_asked(self):
        db.InboxDocument.update(straighten=5).where(db.InboxDocument.id == self.document.id).execute()
        crop = {"x": 0, "y": 0, "w": 0.5, "h": 0.25}
        resp = self.ask(text="Står det G1-2112?", document=self.document.id, crop=crop, rotation=0, straighten=5)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        (event,) = db.InboxEvent.select().where(db.InboxEvent.kind == "fraga")
        self.assertEqual(event.detail["straighten"], 5)
        # Straightened again since: the question shows the part the handler framed, from the photo as it was then.
        db.InboxDocument.update(straighten=0).where(db.InboxDocument.id == self.document.id).execute()
        with Image.open(os.path.join(self.folder, self.document.original_path)) as original:
            width, height = original.rotate(-5, expand=True).size

        def attachment():
            params = {"item_id": self.item_id, "event_id": event.id}
            (part,) = inbox_gmail._question_mail(params)["attachments"]  # pylint: disable=protected-access
            with Image.open(io.BytesIO(part[2])) as image:
                return image.size

        self.assertEqual(attachment(), (math.ceil(width / 2), math.ceil(height / 4)))
        # A question asked before the photo could be straightened: cut from the photo turned by its rotation only.
        db.InboxEvent.update(detail={k: v for k, v in event.detail.items() if k != "straighten"}).where(
            db.InboxEvent.id == event.id
        ).execute()
        self.assertEqual(attachment(), (600, 400))

    def test_a_part_drawn_at_another_turn_than_the_documents_is_refused_before_anything_is_sent(self):
        db.InboxDocument.update(rotation=90, straighten=2.5).where(db.InboxDocument.id == self.document.id).execute()
        crop = {"x": 0, "y": 0, "w": 0.5, "h": 0.25}
        for turn, status in (
            ({"rotation": 0, "straighten": 2.5}, 409),  # turned since the part was drawn
            ({"rotation": 90, "straighten": 0}, 409),  # straightened since
            ({"rotation": 90}, 400),  # which turn is not said
            ({"rotation": 90, "straighten": 16}, 400),
        ):
            with self.subTest(turn):
                resp = self.ask(text="Står det G1-2112?", document=self.document.id, crop=crop, **turn)
                self.assertEqual(resp.status_code, status, resp.get_json())
        self.assertEqual(self.questions(), [])
        self.assertFalse(db.InboxEvent.select().where(db.InboxEvent.kind == "fraga").exists())
        self.assertEqual(db.InboxItem.get_by_id(self.item_id).state, "tagen")
        resp = self.ask(text="Står det G1-2112?", document=self.document.id, crop=crop, rotation=90, straighten=2.5)
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def test_who_may_ask_and_when(self):
        self.login("man")  # in the queue, but not the item's handler
        self.assertEqual(self.ask(text="Fråga").status_code, 409)
        self.login("owner")  # the uploader does not work in the queue
        self.assertEqual(self.ask(text="Fråga").status_code, 403)
        self.client.get("/api/logout")
        self.assertEqual(self.ask(text="Fråga").status_code, 401)
        self.login("hjalp")
        for body in (
            {},
            {"text": "   "},
            {"text": "x" * 2001},
            {"text": "Fråga", "document": None, "crop": {"x": 0, "y": 0, "w": 1, "h": 1}},
            {"text": "Fråga", "herd": None},  # never the item's herd by default
            {"text": "Fråga", "herd": "G99"},  # no such herd
            {"text": "Fråga", "document": self.document.id, "crop": {"x": 0.5, "y": 0, "w": 0.6, "h": 1}},
        ):
            with self.subTest(body=body):
                self.assertEqual(self.ask(**body).status_code, 400)
        other = self.item(2)
        self.assertEqual(
            self.ask(
                text="Fråga", document=other.documents.get().id, crop={"x": 0, "y": 0, "w": 1, "h": 1}
            ).status_code,
            404,
        )
        db.Herd.update(membership=None).where(db.Herd.id == self.herds[0].id).execute()
        self.assertEqual(self.ask(text="Fråga").status_code, 409)  # no holder to ask
        db.Herd.update(membership=self.asked.membership_id).where(db.Herd.id == self.herds[0].id).execute()
        self.assertEqual(self.ask(text="Fråga").status_code, 200)
        self.assertEqual(len(self.questions()), 1)
        self.assertEqual(db.InboxItem.get_by_id(self.item_id).state, "vantar_uppfodare")

    def test_another_question_goes_while_the_item_waits_and_the_first_one_keeps_the_wait(self):
        db.User.update(email="ansvarig@example.org").where(db.User.id == self.manager.id).execute()
        self.assertEqual(self.ask(text="Vilken färg har kaninen?").status_code, 200)
        began = inbox.now() - timedelta(days=8)
        db.InboxItem.update(state_changed_at=began).where(db.InboxItem.id == self.item_id).execute()
        purge.remind_waiting(inbox.now())
        reminded = db.InboxItem.get_by_id(self.item_id).reminded_at
        self.assertIsNotNone(reminded)
        db.InboxItem.update(follow_up_on=inbox.stockholm_day(began)).where(db.InboxItem.id == self.item_id).execute()
        self.assertEqual(self.ask(text="Och vilket kön?").status_code, 200)  # to the same
        self.assertIsNone(db.InboxItem.get_by_id(self.item_id).follow_up_on)  # followed up (#743)
        managers = f"/api/v2/inkorg/{self.item_id}/fraga-genbanksansvarig"
        self.assertEqual(self.client.post(managers, json={"text": "Godkänns färgen?"}).status_code, 200)
        item = db.InboxItem.get_by_id(self.item_id)
        self.assertEqual((item.state, item.state_changed_at, item.reminded_at), ("vantar_uppfodare", began, reminded))
        self.assertEqual(len(self.questions()), 3)
        waiting_on = self.client.get(f"/api/v2/inkorg/{self.item_id}").get_json()["waiting_on"]
        self.assertEqual(waiting_on, {"to": "innehavaren", "herd": "G1"})  # who has had it the longest
        self.assertEqual(inbox.queue_groups([item], self.manager)[item.id], "beslut")  # the managers were asked too
        inbox.add_answer(item, {"text": "Svart.", "question": self.questions()[0].params["event_id"]})
        self.assertEqual(db.InboxItem.get_by_id(self.item_id).state, "tagen")
        self.assertEqual(self.ask(text="Tack. Och åldern?").status_code, 200)  # begins a wait of its own
        last = db.InboxEvent.select().where(db.InboxEvent.kind == "fraga").order_by(db.InboxEvent.id.desc()).first()
        self.assertNotIn("further", last.detail)

    def test_a_wait_whose_every_mail_bounced_is_not_carried_on(self):
        self.assertEqual(self.ask(text="Fråga").status_code, 200)
        began = inbox.now() - timedelta(days=8)
        db.InboxItem.update(state_changed_at=began).where(db.InboxItem.id == self.item_id).execute()
        db.MailMessage.update(status="bounced").execute()
        self.assertEqual(self.ask(text="Igen").status_code, 200)
        self.assertGreater(db.InboxItem.get_by_id(self.item_id).state_changed_at, began)
        last = db.InboxEvent.select().where(db.InboxEvent.kind == "fraga").order_by(db.InboxEvent.id.desc()).first()
        self.assertNotIn("further", last.detail)

    def test_a_late_answer_to_an_earlier_question_does_not_end_the_wait_that_came_after(self):
        def add(kind, **detail):
            return inbox.log_event(self.item_id, self.helper, kind, **detail).id

        first = add("fraga", text="När?", to="avsandaren")
        late = add("fraga", text="Färg?", to="genbanksansvarig", further=True)
        db.InboxItem.update(state="vantar_uppfodare").where(db.InboxItem.id == self.item_id).execute()
        inbox.add_answer(db.InboxItem.get_by_id(self.item_id), {"text": "I maj.", "question": first, "uploader": True})
        self.assertEqual(db.InboxItem.get_by_id(self.item_id).state, "tagen")
        for kind in ("fraga", inbox.SALE_REQUEST_EVENT):
            with self.subTest(kind):
                newer = add(kind, text="Och modern?", to="innehavaren", herd="G1")
                db.InboxItem.update(state="vantar_uppfodare").where(db.InboxItem.id == self.item_id).execute()
                db.Notice.delete().execute()
                inbox.add_answer(db.InboxItem.get_by_id(self.item_id), {"text": "Svart.", "question": late})
                self.assertEqual(db.InboxItem.get_by_id(self.item_id).state, "vantar_uppfodare")
                self.assertEqual(db.Notice.select().where(db.Notice.kind == "svar").count(), 1)  # still told of it
        self.assertTrue(newer)
        # no mail answers a sale request, also one that says nothing of what it answers
        inbox.add_answer(db.InboxItem.get_by_id(self.item_id), {"text": "Hej.", "question": None})
        self.assertEqual(db.InboxItem.get_by_id(self.item_id).state, "vantar_uppfodare")
        # and what is missing is still to come from the sender, whose mail about it may be in the queue yet
        db.InboxItem.update(state="ofullstandig").where(db.InboxItem.id == self.item_id).execute()
        inbox.add_answer(db.InboxItem.get_by_id(self.item_id), {"text": "Svart.", "question": late})
        self.assertEqual(db.InboxItem.get_by_id(self.item_id).state, "ofullstandig")
        inbox.add_answer(
            db.InboxItem.get_by_id(self.item_id), {"text": "Här är den.", "question": first, "uploader": True}
        )
        self.assertEqual(db.InboxItem.get_by_id(self.item_id).state, "tagen")

    def test_a_question_that_one_of_two_managers_got_has_reached_someone(self):
        event = inbox.log_event(self.item_id, self.helper, "fraga", text="Färg?", to="genbanksansvarig")
        for status, reached in (("sent", "sent"), ("queued", "queued"), ("bounced", None)):
            with self.subTest(status):
                db.MailMessage.delete().execute()
                for user, state in ((self.manager, "bounced"), (self.helper, status)):
                    mail.enqueue_mail(
                        "inlasning.fraga",
                        "user",
                        user.id,
                        {"item_id": self.item_id, "event_id": event.id},
                        ref=("inbox_item", self.item_id),
                    )
                    db.MailMessage.update(status=state).where(db.MailMessage.recipient_id == user.id).execute()
                shown = inbox.questions_sent(db.InboxItem.get_by_id(self.item_id))[event.id]
                self.assertEqual((shown["status"], shown["reached"]), ("bounced", reached))

    def test_the_senders_own_text_answers_an_earlier_question_to_them(self):
        inbox.log_event(self.item_id, self.helper, "fraga", text="När?", to="avsandaren")
        inbox.log_event(self.item_id, self.helper, "fraga", text="Färg?", to="innehavaren", herd="G1", further=True)
        db.InboxItem.update(state="vantar_uppfodare").where(db.InboxItem.id == self.item_id).execute()
        inbox.add_answer(db.InboxItem.get_by_id(self.item_id), {"text": "I maj.", "uploader": True})
        self.assertEqual(db.InboxItem.get_by_id(self.item_id).state, "tagen")

    def test_no_question_goes_while_the_item_waits_for_a_sale(self):
        self.assertEqual(self.ask(text="Fråga").status_code, 200)
        inbox.log_event(self.item_id, self.helper, inbox.SALE_REQUEST_EVENT)
        self.assertEqual(self.ask(text="Fråga igen").status_code, 409)
        self.assertEqual(len(self.questions()), 1)

    def test_the_breeder_on_the_certificate_is_suggested_and_asked_never_the_holder_of_the_items_herd(self):
        # A buyer (the item's herd, G1) sends in the paper they got with a rabbit bred in G2.
        breeder = self.holder(self.herds[1], address="uppfodare@example.org", first_name="Uppfödare")
        for reading in ({"genbanksnr": "G2"}, {"genbanksnr": "2"}, {"forsaljning": {"saljare_besattning": "G2"}}):
            with self.subTest(reading=reading):
                self.read_as(self.document, reading)
                self.assertEqual(self.suggested(), "G2")
        resp = self.ask(text="Vilken färg har kaninen?", herd=self.suggested())  # the UI sends the suggestion
        self.assertEqual(resp.status_code, 200, resp.get_json())
        (row,) = self.questions()
        self.assertEqual((row.recipient_kind, row.recipient_id, row.herd_id), ("member", breeder.id, self.herds[1].id))
        self.assertEqual(db.InboxEvent.get(db.InboxEvent.kind == "fraga").detail["herd"], "G2")  # kept past the row
        relay = self.relay()
        mail.send_pending()
        self.assertEqual([to for _, _, to in relay.sent], [["uppfodare@example.org"]])

    def suggested(self):
        return self.client.get(f"/api/v2/inkorg/{self.item_id}").get_json()["documents"][0]["breeder_herd"]

    def test_the_breeder_and_the_managers_are_offered_only_to_those_who_work_the_genebank(self):
        self.read_as(self.document, {"genbanksnr": "G2"})
        db.User.update(email="ansvarig@example.org").where(db.User.id == self.manager.id).execute()
        detail = self.client.get(f"/api/v2/inkorg/{self.item_id}").get_json()
        self.assertEqual((detail["documents"][0]["breeder_herd"], detail["can_ask_managers"]), ("G2", True))
        mellerud_rabbit = db.Individual.select().where(db.Individual.origin_herd == self.herds[2].id).first()
        db.InboxDocument.update(individual=mellerud_rabbit).where(db.InboxDocument.id == self.document.id).execute()
        self.assertIsNone(self.suggested())  # M3: the helper works Gotland only, and could not ask it
        db.InboxDocument.update(individual=None).where(db.InboxDocument.id == self.document.id).execute()
        self.login("mhjalp")  # works the queue, in Mellerud only: the suggestion may come from the register
        detail = self.client.get(f"/api/v2/inkorg/{self.item_id}").get_json()
        self.assertEqual((detail["documents"][0]["breeder_herd"], detail["can_ask_managers"]), (None, False))

    def test_a_herd_code_in_two_genebanks_asks_nobody_and_a_reading_of_another_type_suggests_nothing(self):
        # A herd code is unique only within its genebank: M3 is Mellerud's, and here also a Gotland herd's.
        gotland, mellerud = self.herds[0].genebank_id, self.herds[2].genebank_id
        twin = db.Herd.create(genebank=gotland, herd=self.herds[2].herd)
        self.holder(twin, address="uppfodare@example.org")
        for genebank in (gotland, mellerud):
            self.assertIsNone(inbox.herd_named(twin.herd, genebank))  # "innehavaren av M3" would not say which
        self.assertEqual(self.ask(text="Fråga", herd=twin.herd).status_code, 400)
        self.assertEqual(self.questions(), [])
        # Without its letter, a number read is looked for among the item's genebank's herds: one, or none.
        number = twin.herd[1:]
        self.assertEqual(inbox.herd_named(number, mellerud), self.herds[2])
        self.assertEqual(inbox.herd_named(number, gotland), twin)
        db.Herd.create(genebank=gotland, herd=f"G{number}")
        self.assertIsNone(inbox.herd_named(number, gotland))  # G3 and M3 both: no guess
        mellerud_rabbit = db.Individual.select().where(db.Individual.origin_herd == self.herds[2].id).first()
        db.InboxDocument.update(individual=mellerud_rabbit).where(db.InboxDocument.id == self.document.id).execute()
        self.assertIsNone(self.suggested())  # its M3: the code sent back would not find it alone
        db.InboxDocument.update(individual=None).where(db.InboxDocument.id == self.document.id).execute()
        self.read_as(self.document, {"genbanksnr": "G2"})
        self.assertEqual(self.suggested(), "G2")
        db.InboxDocument.update(doc_type="arsblankett", interpretation_status="av").where(
            db.InboxDocument.id == self.document.id
        ).execute()  # the type changed: the certificate's reading stays, but is no longer the paper's
        self.assertIsNone(self.suggested())

    def test_the_old_route_that_mailed_the_items_herd_is_gone(self):
        # A client of an older version would send the herd chosen to …/fraga, whose API mailed the item's herd.
        resp = self.post(f"/{self.item_id}/fraga", text="Fråga", herd="G1")
        self.assertEqual(resp.status_code, 405)  # only the legacy app's GET catch-all has the path now
        self.assertEqual(self.questions(), [])

    def test_the_bound_rabbits_herd_comes_first_and_the_handler_chooses_when_there_is_no_other_breeder(self):
        rabbit = db.Individual.select().where(db.Individual.origin_herd == self.herds[1].id).first()
        db.InboxDocument.update(individual=rabbit).where(db.InboxDocument.id == self.document.id).execute()
        self.read_as(self.document, {"genbanksnr": "G1"})
        self.assertEqual(self.suggested(), "G2")  # the rabbit's herd of origin, not the G1 read on the paper
        db.InboxDocument.update(individual=None).where(db.InboxDocument.id == self.document.id).execute()
        for reading in ({"genbanksnr": "G99"}, {"genbanksnr": "G1"}):  # no such herd; the sender's own
            with self.subTest(reading=reading):
                self.read_as(self.document, reading)
                self.assertIsNone(self.suggested())
        # 1: no letter, so the form would not show the herd asked; M3: Mellerud, not the helper's.
        for herd, status in ((None, 400), (" " * 21 + "G1", 400), ("1", 400), ("M3", 403)):
            with self.subTest(herd=herd):
                self.assertEqual(self.ask(text="Fråga", herd=herd).status_code, status)
        self.assertEqual((self.questions(), db.InboxItem.get_by_id(self.item_id).state), ([], "tagen"))
        self.assertEqual(self.ask(text="Fråga", herd=" g1 ").status_code, 200)  # the handler's own choice
        (row,) = self.questions()
        self.assertEqual((row.recipient_id, row.herd_id), (self.asked.id, self.herds[0].id))

    def test_the_genebanks_other_managers_are_asked_and_their_answer_comes_back(self):
        db.User.update(email="ansvarig@example.org").where(db.User.id == self.manager.id).execute()
        ask = f"/api/v2/inkorg/{self.item_id}/fraga-genbanksansvarig"
        resp = self.client.post(ask, json={"text": "Godkänns färgen?"})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        (row,) = self.questions()
        self.assertEqual((row.recipient_kind, row.recipient_id), ("user", self.manager.id))
        (event,) = db.InboxEvent.select().where(db.InboxEvent.kind == "fraga")
        self.assertEqual(event.detail["to"], "genbanksansvarig")
        shown = self.client.get(f"/api/v2/inkorg/{self.item_id}").get_json()["events"]
        (mail_shown,) = [e["mail"] for e in shown if e["kind"] == "fraga"]
        name = inbox.person_names([self.manager.id])[self.manager.id]
        self.assertEqual((mail_shown["name"], mail_shown["herd"], mail_shown["status"]), (name, "G1", "queued"))
        relay = self.relay()
        mail.send_pending()
        ((msg, _, to),) = relay.sent
        self.assertEqual(to, ["ansvarig@example.org"])
        self.assertTrue(msg["Subject"].startswith("Fråga från inkorgen i Stamboken"))
        dkim = "dkim=pass header.i=@example.org header.s=s1 header.b=AbC1"
        self.fake.deliver(
            message(sender="ansvarig@example.org", auth=dkim, body="Ja.", In_Reply_To=mail.message_id(row.id))
        )
        self.read()
        item = db.InboxItem.get_by_id(self.item_id)
        self.assertEqual(item.state, "tagen")
        answer = item.events.where(db.InboxEvent.kind == "svar").get().detail
        self.assertEqual((answer["text"], answer["sender_user"]), ("Ja.", self.manager.id))
        shown = self.client.get(f"/api/v2/inkorg/{self.item_id}").get_json()["events"]
        self.assertEqual([e["from"] for e in shown if e["kind"] == "svar"], [name])  # who answered, by name

    def test_a_question_to_one_who_is_no_longer_a_manager_never_goes(self):
        db.User.update(email="ansvarig@example.org").where(db.User.id == self.manager.id).execute()
        resp = self.client.post(f"/api/v2/inkorg/{self.item_id}/fraga-genbanksansvarig", json={"text": "Fråga"})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        db.User.update(_privileges="[]").where(db.User.id == self.manager.id).execute()  # left the role meanwhile
        relay = self.relay()
        mail.send_pending()
        self.assertEqual(relay.sent, [])
        self.assertEqual([q.status for q in self.questions()], ["cancelled"])

    def test_a_question_to_a_herd_whose_holder_changed_before_it_went_never_goes(self):
        self.assertEqual(self.ask(text="Fråga", herd="G1").status_code, 200)
        membership = db.Membership.create(member_number=950)  # the herd changed hands meanwhile
        db.Member.create(first_name="Ny", last_name="Innehavare", email="ny@example.org", membership=membership)
        db.Herd.update(membership=membership).where(db.Herd.id == self.herds[0].id).execute()
        relay = self.relay()
        mail.send_pending()
        self.assertEqual(relay.sent, [])
        self.assertEqual([q.status for q in self.questions()], ["cancelled"])
        shown = self.client.get(f"/api/v2/inkorg/{self.item_id}").get_json()["events"]
        (mail_shown,) = [e["mail"] for e in shown if e["kind"] == "fraga"]
        self.assertEqual((mail_shown["name"], mail_shown["status"]), (None, "cancelled"))  # names nobody it missed

    def test_a_question_that_reached_one_manager_shows_as_sent(self):
        db.User.update(email="ansvarig@example.org").where(db.User.id == self.manager.id).execute()
        self.user("ansvarig2@example.org", ("manager", self.herds[0].genebank_id))
        resp = self.client.post(f"/api/v2/inkorg/{self.item_id}/fraga-genbanksansvarig", json={"text": "Fråga"})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        db.User.update(_privileges="[]").where(db.User.id == self.manager.id).execute()  # one left the role
        relay = self.relay()
        mail.send_pending()
        self.assertEqual([to for _, _, to in relay.sent], [["ansvarig2@example.org"]])
        shown = self.client.get(f"/api/v2/inkorg/{self.item_id}").get_json()["events"]
        (mail_shown,) = [e["mail"] for e in shown if e["kind"] == "fraga"]
        self.assertEqual(mail_shown["status"], "sent")  # the question went; one copy was stopped
        second = db.User.get(db.User.email == "ansvarig2@example.org")
        self.assertEqual(mail_shown["name"], inbox.person_names([second.id])[second.id])  # not the one stopped

    def test_a_manager_never_asks_only_themselves_and_an_item_without_a_genebank_asks_nobody(self):
        db.User.update(email="ansvarig@example.org").where(db.User.id == self.manager.id).execute()
        item = db.InboxItem.get_by_id(self.item_id)
        inbox.assign(item, self.manager, self.manager)
        self.login("ansvarig@example.org")  # the address is the account's login
        ask = f"/api/v2/inkorg/{self.item_id}/fraga-genbanksansvarig"
        self.assertEqual(self.client.post(ask, json={"text": "Fråga"}).status_code, 409)
        inbox.assign(db.InboxItem.get_by_id(self.item_id), self.manager, self.helper)
        db.InboxItem.update(genebank=None, herd=None).where(db.InboxItem.id == self.item_id).execute()
        self.login("hjalp")
        self.assertEqual(self.client.post(ask, json={"text": "Fråga"}).status_code, 409)
        self.assertEqual(self.questions(), [])

    def test_the_answer_of_the_one_asked_comes_back_to_the_handler(self):
        self.assertEqual(self.ask(text="Vilken färg har kaninen?").status_code, 200)
        (question,) = self.questions()
        db.Member.update(end_date=date.today()).where(db.Member.id == self.asked.id).execute()  # no longer the holder
        dkim = "dkim=pass header.i=@example.org header.s=s1 header.b=AbC1"
        self.fake.deliver(
            message(sender=self.ASKED, auth=dkim, body="Viltgrå.", In_Reply_To=mail.message_id(question.id))
        )
        self.read()
        item = db.InboxItem.get_by_id(self.item_id)
        self.assertEqual(item.state, "tagen")
        self.assertEqual(item.events.where(db.InboxEvent.kind == "svar").get().detail["text"], "Viltgrå.")
        (notice,) = db.Notice.select().where(db.Notice.kind == "svar")
        self.assertEqual(notice.user_id, self.helper.id)

    def answer(self, address, question, text="Ja."):
        dkim = "dkim=pass header.i=@example.org header.s=s1 header.b=AbC1"
        self.fake.deliver(message(sender=address, auth=dkim, body=text, In_Reply_To=mail.message_id(question.id)))
        self.read()

    def taken(self, item):
        inbox.take(item, self.helper, over=False)
        return self.reload(item)

    def test_svara_avsandaren_mails_the_uploader_the_links_member_or_a_confirmed_mail_sender_and_takes_the_answer(self):
        db.User.update(email="agare@example.org").where(db.User.id == self.owner.id).execute()
        by_account = db.InboxItem.get_by_id(self.item_id)
        membership = db.Membership.create(member_number=990)
        link_member = db.Member.create(
            first_name="Länk", last_name="Medlem", email="lank@example.org", membership=membership
        )
        stored = [("inkorg/original/l.jpg", "l".rjust(64, "0"), QUALITY)]
        by_link = self.taken(inbox.create_upload(None, self.herds[0], None, stored, member=link_member)[0])
        self.fake.deliver(message(files=[("a.jpg", JPEG, encoded(photo()))]))
        self.read()
        by_mail = self.taken(self.items()[-1])
        self.assertIsNone(by_mail.herd_id)  # an unknown sender: no herd, so no holder to ask
        self.assertEqual(self.post(f"/{by_mail.id}/fraga-besattning", text="Fråga").status_code, 400)  # whose?
        relay = self.relay()
        mail.send_pending()  # the mail's receipt
        for item, recipient, address, shown in (
            (by_account, ("user", self.owner.id), "agare@example.org", "Konto"),
            (by_link, ("member", link_member.id), "lank@example.org", "Länk Medlem"),
            (by_mail, ("inbox_sender", by_mail.id), SENDER, SENDER),
        ):
            with self.subTest(recipient[0]):
                self.assertIn(shown, self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["reply_to"])
                resp = self.post(f"/{item.id}/svara", text="Vilket år föddes den?")
                self.assertEqual(resp.status_code, 200, resp.get_json())
                self.assertEqual(resp.get_json()["state"], "vantar_uppfodare")
                (event,) = item.events.where(db.InboxEvent.kind == "fraga")
                self.assertEqual(event.detail, {"text": "Vilket år föddes den?", "to": "avsandaren"})
                (row,) = [q for q in self.questions() if q.ref_id == item.id]
                self.assertEqual((row.recipient_kind, row.recipient_id), recipient)
                relay.sent.clear()
                mail.send_pending()
                ((msg, _, to),) = relay.sent
                self.assertEqual(to, [address])
                self.assertEqual(msg["Subject"], f"Om ditt inskick till Stamboken (ärende {item.id})")
                body = msg.get_body(("plain",)).get_content()
                self.assertIn("Det här gäller det du skickade till Stamboken:", body)
                self.assertIn("Vilket år föddes den?", body)
                self.answer(address, row, text="2025.")
                item = self.reload(item)
                self.assertEqual(item.state, "tagen")
                answer = item.events.where(db.InboxEvent.kind == "svar").get().detail
                self.assertEqual((answer["text"], answer["question"]), ("2025.", event.id))  # by its In-Reply-To
                self.assertIs(answer.get("uploader"), True)  # the sender's own, also without an account (#463)

    def test_the_history_shows_whom_each_question_went_to_and_how_far_its_mail_got_never_the_address(self):
        self.assertEqual(self.ask(text="Vilken färg?").status_code, 200)

        def sent():
            events = self.client.get(f"/api/v2/inkorg/{self.item_id}").get_json()["events"]
            (question,) = [e for e in events if e["kind"] == "fraga"]
            self.assertTrue(all("mail" not in e for e in events if e["kind"] != "fraga"))
            return question["mail"]

        self.assertEqual(sent(), {"name": "Test Innehavare", "herd": "G1", "status": "queued", "reached": "queued"})
        self.relay()
        mail.send_pending()
        self.assertEqual(sent()["status"], "sent")
        self.fake.deliver(message(files=[("a.jpg", JPEG, encoded(photo()))]))
        self.read()
        by_mail = self.taken(self.items()[-1])
        self.assertEqual(self.post(f"/{by_mail.id}/svara", text="Fråga").status_code, 200)
        events = self.client.get(f"/api/v2/inkorg/{by_mail.id}").get_json()["events"]
        (question,) = [e for e in events if e["kind"] == "fraga"]
        self.assertEqual(question["mail"], {"name": None, "herd": None, "status": "queued", "reached": "queued"})
        self.assertNotIn(SENDER, str(question))

    def link_upload(self, email):
        membership = db.Membership.create(member_number=991)
        member = db.Member.create(first_name="Länk", last_name="Medlem", email=email, membership=membership)
        stored = [("inkorg/original/m.jpg", "m".rjust(64, "0"), QUALITY)]
        return self.taken(inbox.create_upload(None, self.herds[0], None, stored, member=member)[0])

    def test_a_link_member_without_an_address_is_not_offered_and_nothing_waits(self):
        item = self.link_upload(email=None)
        self.assertIsNone(self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["reply_to"])
        self.assertEqual(self.post(f"/{item.id}/svara", text="Fråga").status_code, 409)
        self.assertEqual((self.questions(), self.reload(item).state), ([], "tagen"))

    def test_a_link_members_answer_finds_the_item_by_its_number_alone(self):
        item = self.link_upload(email="lank@example.org")
        self.assertEqual(self.post(f"/{item.id}/svara", text="Vilket år?").status_code, 200)
        db.MailMessage.delete().execute()  # no mail of ours to point to: only the case number in the subject
        dkim = "dkim=pass header.i=@example.org header.s=s1 header.b=AbC1"
        subject = f"Sv: Om ditt inskick (ärende {item.id})"
        self.fake.deliver(message(sender="lank@example.org", auth=dkim, subject=subject))
        self.read()
        self.assertEqual(self.reload(item).state, "tagen")
        self.assertNotIn("question", item.events.where(db.InboxEvent.kind == "svar").get().detail)  # none named

    def test_a_body_naming_the_other_recipient_is_refused_and_mails_nobody(self):
        # A reply to the sender is …/svara, which an older API answers 404; a client that names the recipient
        # in the body of the other route is refused rather than mail the wrong person.
        self.assertEqual(self.ask(text="Fråga", to="avsandaren").status_code, 400)
        self.assertEqual(self.post(f"/{self.item_id}/svara", text="Fråga", to="innehavaren").status_code, 400)
        self.assertEqual(self.questions(), [])
        self.assertEqual(db.InboxItem.get_by_id(self.item_id).state, "tagen")

    def test_an_unconfirmed_mail_sender_is_never_mailed(self):
        self.fake.deliver(message(files=[("a.jpg", JPEG, encoded(photo()))], auth=None))
        self.read()
        item = self.taken(self.items()[-1])
        self.assertIsNone(self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["reply_to"])
        resp = self.post(f"/{item.id}/svara", text="Fråga")
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("inte bekräftad", resp.get_json()["detail"])
        self.assertEqual(self.questions(), [])
        self.assertFalse(item.events.where(db.InboxEvent.kind == "fraga").exists())
        self.assertEqual(self.reload(item).state, "tagen")

    def test_closing_the_item_stops_a_question_to_the_holder_or_the_managers_but_not_an_answer_to_the_sender(self):
        to_holder = db.InboxItem.get_by_id(self.item_id)
        to_sender, to_managers = self.taken(self.item(0)), self.taken(self.item(1))
        db.User.update(email="agare@example.org").where(db.User.id == self.owner.id).execute()
        db.User.update(email="ansvarig@example.org").where(db.User.id == self.manager.id).execute()
        self.assertEqual(self.post(f"/{to_holder.id}/fraga-besattning", text="Fråga", herd="G1").status_code, 200)
        self.assertEqual(self.post(f"/{to_sender.id}/svara", text="Svar").status_code, 200)
        self.assertEqual(self.post(f"/{to_managers.id}/fraga-genbanksansvarig", text="Fråga").status_code, 200)
        for item in (to_holder, to_sender, to_managers):
            inbox.change_state(self.reload(item), self.helper, "skrap")
        relay = self.relay()
        mail.send_pending()
        self.assertEqual([to for _, _, to in relay.sent], [["agare@example.org"]])
        statuses = {q.ref_id: q.status for q in self.questions()}
        self.assertEqual(statuses, {to_holder.id: "cancelled", to_sender.id: "sent", to_managers.id: "cancelled"})


class TestCorrectedCertificate(GmailTest, ProposalTest):
    """#832: a new rabbit's certificate has another farfar than Stamboken: it waits for a corrected one."""

    BREEDER = "innehavare@example.org"

    def read_as(self, document, **changes):
        """The photo read, as the interpreter leaves it."""
        raw = certificate(**changes)
        db.InboxDocument.update(
            doc_type="intyg",
            interpretation_status="klar",
            interpretation=raw,
            proposal=build_proposal(raw, self.genebanks[0].id),
        ).where(db.InboxDocument.id == document.id).execute()

    def body(self, document, **answers):
        """What the form sends: the boxes filled from the document's reading."""
        rows = ("mother", "father", "birth_date", "farfar", "farmor", "morfar", "mormor")
        fields = db.InboxDocument.get_by_id(document.id).proposal["fields"]
        typed = {key: fields[key].get("number") or fields[key].get("value") or fields[key]["read"] for key in rows}
        return {
            **{key: typed[key] for key in ("mother", "father", "birth_date")},
            "action": "ny_kanin",
            "paper_number": "G9001-2511",
            "paper_certificate": "50501",
            "sex": "female",
            "color": "bleighe",
            "litter_size": 5,
            "litter_size6w": 4,
            "compared": typed,
            "registry_kept": {},
            **answers,
        }

    MISREAD = {"registry_kept": {"farfar": "G9003-2011"}}

    def ask(self, item, document, **extra):
        """The letter from the form: (the question's event id, its mail)."""
        extra = extra or {"new_paper_for": document.id}
        resp = self.post(f"/{item.id}/fraga-besattning", herd="G9001", text="Farfar är fel.", **extra)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.reload(item).state, "vantar_uppfodare")
        question = db.MailMessage.select().where(db.MailMessage.kind == "inlasning.fraga")
        question = question.order_by(db.MailMessage.id.desc()).get()
        return question.params["event_id"], question

    def reply(self, question, *files):
        dkim = "dkim=pass header.i=@example.org header.s=s1 header.b=AbC1"
        reply_to = mail.message_id(question.id)
        self.fake.deliver(message(sender=self.BREEDER, auth=dkim, files=list(files), In_Reply_To=reply_to))
        self.read()

    def shown(self, item, document):
        documents = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["documents"]
        return next(d for d in documents if d["id"] == document.id)

    def wrong_paper(self, item):
        """The item in the helper's hands, its photo read with another farfar than Stamboken."""
        (document,) = item.documents
        self.read_as(document, farfar=ancestor("G9004", "2011"))
        inbox.take(item, self.helper, over=False)
        self.login("hjalp")
        return document

    def test_an_answer_given_before_the_letter_no_longer_saves_the_wrong_certificate(self):  # Codex 2026-12-30
        self.holder(self.h["G9001"], address=self.BREEDER)
        self.login("owner")
        item = db.InboxItem.get_by_id(self.upload().get_json()["item"]["id"])
        document = self.wrong_paper(item)
        self.assertIsNone(self.shown(item, document)["new_paper_asked"])
        event, question = self.ask(item, document)
        self.reply(question)  # only a text: the case is back, with the certificate that is wrong
        self.assertEqual(self.reload(item).state, "tagen")
        path = f"/{item.id}/dokument/{document.id}"
        stale = self.body(document, **self.MISREAD)
        self.assertIn("ombedd att rätta intyget", str(self.post(f"{path}/provspara", **stale).get_json()))
        resp = self.post(f"{path}/spara", **stale)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("ombedd att rätta intyget", resp.get_json()["detail"])
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).individual_id)
        # the page as it is now: the handler has seen the letter, and may still say that the photo was misread
        self.assertEqual(self.shown(item, document)["new_paper_asked"], event)
        resp = self.post(f"{path}/spara", **stale, seen_new_paper_asked=event)
        self.assertEqual(resp.status_code, 201, resp.get_json())

    def test_the_letter_names_a_certificate_of_the_item(self):
        self.holder(self.h["G9001"], address=self.BREEDER)
        self.login("owner")
        item = db.InboxItem.get_by_id(self.upload().get_json()["item"]["id"])
        document = self.wrong_paper(item)
        for bad, status in ((document.id + 1000, 404), ("x", 400), (True, 400)):
            with self.subTest(bad):
                body = {"herd": "G9001", "text": "Farfar är fel.", "new_paper_for": bad}
                self.assertEqual(self.post(f"/{item.id}/fraga-besattning", **body).status_code, status)
        self.assertEqual(self.reload(item).state, "tagen")

    def test_a_breeder_who_sent_it_by_the_reports_link_answers_as_the_holder_asked(self):  # Codex 2026-12-30
        breeder = self.holder(self.h["G9001"], address=self.BREEDER)
        stored = [("inkorg/original/l.jpg", "l".rjust(64, "0"), QUALITY)]
        item, _ = inbox.create_upload(None, self.h["G9001"], None, stored, member=breeder)
        document = self.wrong_paper(item)
        _, question = self.ask(item, document)
        self.reply(question, ("ny.jpg", JPEG, encoded(photo(seed=2))))
        self.assertIs(item.events.where(db.InboxEvent.kind == "svar").get().detail.get("uploader"), True)
        self.assertEqual(self.reload(item).state, "tagen")
        _, new = item.documents.order_by(db.InboxDocument.id)
        self.read_as(new)
        resp = self.post(f"/{item.id}/dokument/{new.id}/spara", **self.body(new))
        self.assertEqual(resp.status_code, 201, resp.get_json())

    def test_the_new_photo_of_a_colleagues_certificate_asks_for_no_sale(self):  # Codex 2026-12-30
        self.holder(self.h["G9001"], address=self.BREEDER)
        for corrects in (False, True):  # the second is registered
            with self.subTest(corrects):
                self.login("owner")
                item = db.InboxItem.get_by_id(self.upload(herd="G1").get_json()["item"]["id"])
                arrived = item.events.where(db.InboxEvent.kind == "inkommen").get()
                arrived.detail = {**arrived.detail, "colleague": True, "own_herds": [item.herd_id]}
                arrived.save()
                old = self.wrong_paper(item)
                self.assertTrue(self.shown(item, old)["from_colleague"])
                _, question = self.ask(item, old, **({} if corrects else {"to": "innehavaren"}))
                self.reply(question, ("ny.jpg", JPEG, encoded(photo(seed=3))))
                self.assertIs(item.events.where(db.InboxEvent.kind == "svar").get().detail["colleague"], False)
                _, new = item.documents.order_by(db.InboxDocument.id)
                self.read_as(new)
                # another photo someone else adds may be of a rabbit that was bought, as before
                self.assertEqual(self.shown(item, new)["from_colleague"], corrects)
                if corrects:
                    resp = self.post(f"/{item.id}/dokument/{new.id}/spara", **self.body(new))
                    self.assertEqual(resp.status_code, 201, resp.get_json())
                    self.assertIsNone(self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["sale_missing"])

    def test_the_rabbit_waits_for_the_corrected_certificate_and_is_saved_from_its_photo(self):
        self.holder(self.h["G9001"], address=self.BREEDER)
        self.login("owner")
        item = db.InboxItem.get_by_id(self.upload().get_json()["item"]["id"])
        old = self.wrong_paper(item)

        def path(document):
            return f"/{item.id}/dokument/{document.id}"

        wrong = {"registry_kept": {"farfar": "G9003-2011"}, "paper_wrong": ["farfar"]}
        resp = self.post(f"{path(old)}/spara", **self.body(old, **wrong))
        self.assertEqual(resp.status_code, 201, resp.get_json())
        born = db.Individual.get(db.Individual.number == "G9001-2511")
        self.assertIsNone(born.certificate)  # #870: registered without the wrong one

        _, question = self.ask(item, old)
        self.reply(question, ("ny.jpg", JPEG, encoded(photo(seed=2))))
        self.assertEqual(self.reload(item).state, "tagen")
        self.assertEqual(self.reload(item).assigned_to_id, self.helper.id)
        _, new = item.documents.order_by(db.InboxDocument.id)

        # the new photo is compared by itself: what the old one said does not follow it
        self.read_as(new)
        rows = self.post(f"{path(new)}/avstamning", mode="ny_kanin", **self.body(new)["compared"]).get_json()["rows"]
        self.assertEqual(rows["farfar"]["status"], "stammer")
        body = {k: v for k, v in self.body(new).items() if k != "color"}
        body |= {"action": "pappersintyg", "individual": "G9001-2511", "seen_wrong_before": ["farfar"]}
        resp = self.post(f"{path(new)}/spara", **body)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        new, old = db.InboxDocument.get_by_id(new.id), db.InboxDocument.get_by_id(old.id)
        self.assertEqual(new.individual_id, born.id)
        self.assertIsNotNone(db.Individual.get_by_id(born.id).certificate)
        self.assertIsNotNone(old.done_at)  # the wrong one has nothing left to do


class TestChooseHerd(GmailTest):
    """A known sender with herds in both genebanks: the mail gets no herd, and its handler chooses one (#377)."""

    def setUp(self):
        super().setUp()
        self.member = self.holder(self.herds[0])  # G1, Gotland
        db.Herd.update(membership=self.member.membership_id).where(db.Herd.id == self.herds[2].id).execute()  # M3
        self.fake.deliver(message(files=[("a.jpg", JPEG, encoded(photo()))], body="Två intyg."))
        self.read()
        self.mailed = self.items()[-1]
        known = (self.mailed.member_id, self.mailed.herd_id, self.mailed.genebank_id)
        self.assertEqual(known, (self.member.id, None, None))
        inbox.take(self.mailed, self.helper, over=False)
        self.login("hjalp")

    def choices(self):
        return self.client.get(f"/api/v2/inkorg/{self.mailed.id}").get_json()["herd_choices"]

    def choose(self, herd):
        return self.post(f"/{self.mailed.id}/besattning", herd=herd)

    def read_as(self, number):
        document = self.mailed.documents.get()
        db.InboxDocument.update(
            interpretation_status="klar", interpretation={"genbanksnr": number}, proposal={"fields": {}, "checks": []}
        ).where(db.InboxDocument.id == document.id).execute()

    def test_the_senders_herds_with_the_one_the_certificates_letter_points_to(self):
        self.assertEqual(
            self.choices(),
            [
                {"herd": "G1", "genebank_id": self.genebanks[0].id, "suggested": False},
                {"herd": "M3", "genebank_id": self.genebanks[1].id, "suggested": False},
            ],
        )
        self.read_as("M3-2201")
        self.assertEqual([c["herd"] for c in self.choices() if c["suggested"]], ["M3"])
        self.read_as("Nr 9001")  # no letter to speak of
        self.assertFalse(any(c["suggested"] for c in self.choices()))
        db.InboxItem.update(message="Gäller G1-2112 och M3-2201.").where(db.InboxItem.id == self.mailed.id).execute()
        self.assertFalse(any(c["suggested"] for c in self.choices()))  # both genebanks: no suggestion

    def test_the_handler_chooses_one_and_the_reading_is_checked_against_it(self):
        self.read_as("G1-2112")
        document = self.mailed.documents.get()
        retyped = {"done_at": inbox.now(), "doc_type": "bevis", "interpretation_status": "av"}  # it keeps its reading
        db.InboxDocument.update(**retyped).where(db.InboxDocument.id == document.id).execute()
        self.assertEqual(self.choose("G2").status_code, 400)  # not the sender's
        self.assertEqual(self.choose(None).status_code, 400)
        self.assertEqual(self.choose("M3").status_code, 403)  # a Gotland helper does not work in Mellerud's queue
        self.assertIsNone(self.reload(self.mailed).herd_id)
        resp = self.choose("G1")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual((resp.get_json()["herd"], resp.get_json()["genebank_id"]), ("G1", self.genebanks[0].id))
        (event,) = self.mailed.events.where(db.InboxEvent.kind == "besattning")
        self.assertEqual((event.user_id, event.detail), (self.helper.id, {"herd": "G1"}))
        self.assertIn("individual", self.reload_document(document).proposal["fields"])  # rebuilt in any state
        # A wrong choice can be made again until something is saved through the item.
        self.assertEqual([c["herd"] for c in self.choices()], ["G1", "M3"])
        self.assertEqual(self.choose("G1").status_code, 200)
        elsewhere = db.YearlyHerdReport.create(herd=self.herds[0].id, report_date=date.today(), data="{}")
        saves = {
            "rabbit": db.InboxDocument.update(individual=db.Individual.select().first()).where(
                db.InboxDocument.id == document.id
            ),
            "sale or litter from the form": db.InboxOperation.insert(operation_id=uuid.uuid4(), document=document.id),
            "matrikel": db.InboxEvent.insert(item=self.mailed.id, kind="matrikel_andrad", detail={}),
            "year form changed through another item": db.YearlyReportSubmission.insert(
                report=elsewhere,
                submission_key=uuid.uuid4(),
                source="paper",
                user=self.helper.id,
                data={"inbox_item_id": self.mailed.id},
                request_hash="h",
            ),
            "year form": db.YearlyHerdReport.insert(
                herd=self.herds[0].id, report_date=date.today(), data="{}", inbox_item_id=self.mailed.id
            ),
        }
        for name, save in saves.items():
            with self.subTest(name):
                save.execute()
                self.assertEqual(self.choices(), [])
                self.assertEqual(self.choose("G1").status_code, 409)
                db.InboxDocument.update(individual=None).where(db.InboxDocument.id == document.id).execute()
                db.InboxEvent.delete().where(db.InboxEvent.kind == "matrikel_andrad").execute()
                db.YearlyHerdReport.delete().where(db.YearlyHerdReport.inbox_item_id == self.mailed.id).execute()
                db.InboxOperation.delete().where(db.InboxOperation.document == document.id).execute()
                db.YearlyReportSubmission.delete().execute()

    def reload_document(self, document):
        return db.InboxDocument.get_by_id(document.id)

    def test_never_from_an_unconfirmed_address_nor_over_the_herd_the_item_came_with(self):
        self.fake.deliver(message(files=[("b.jpg", JPEG, encoded(photo(seed=2)))], auth=None))
        self.read()
        unconfirmed = self.items()[-1]
        self.assertEqual((unconfirmed.member_id, unconfirmed.sender_authenticated), (self.member.id, False))
        inbox.take(unconfirmed, self.helper, over=False)
        self.assertEqual(self.client.get(f"/api/v2/inkorg/{unconfirmed.id}").get_json()["herd_choices"], [])
        self.assertEqual(self.post(f"/{unconfirmed.id}/besattning", herd="G1").status_code, 409)
        self.assertIsNone(self.reload(unconfirmed).herd_id)
        db.Herd.update(membership=None).where(db.Herd.id == self.herds[2].id).execute()  # one herd: _match sets it
        self.fake.deliver(message(files=[("c.jpg", JPEG, encoded(photo(seed=3)))]))
        self.read()
        came_with = self.items()[-1]
        self.assertEqual(came_with.herd_id, self.herds[0].id)
        inbox.take(came_with, self.helper, over=False)
        self.assertEqual(self.client.get(f"/api/v2/inkorg/{came_with.id}").get_json()["herd_choices"], [])
        self.assertEqual(self.post(f"/{came_with.id}/besattning", herd="G1").status_code, 409)

    def test_only_the_handler_of_a_taken_item(self):
        self.login("man")
        self.assertEqual(self.choose("G1").status_code, 409)
        self.login("hjalp")
        inbox._set_state(self.mailed, "vantar_uppfodare")  # pylint: disable=protected-access
        self.mailed.save()
        self.assertEqual(self.choose("G1").status_code, 409)
        self.assertIsNone(self.reload(self.mailed).herd_id)


class TestStatus(GmailTest):
    def status(self):
        resp = self.client.get("/api/v2/inkorg/status")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return resp.get_json()["gmail"]

    def test_the_alarm_when_the_reader_stopped_or_failed(self):
        self.login("hjalp")
        with mock.patch.object(settings.gmail, "mode", "off"):
            self.assertEqual(
                self.status(),
                {"enabled": False, "last_run_at": None, "last_error": None, "alarm": False, "spam_unread": None},
            )
        with mock.patch.object(settings.gmail, "mode", "on"):
            self.assertTrue(self.status()["alarm"])  # never run
            self.read()
            self.assertFalse(self.status()["alarm"])
            self.assertIsNotNone(self.status()["last_run_at"])
            db.GmailSync.update(last_run_at=inbox.now() - timedelta(minutes=21)).execute()
            self.assertTrue(self.status()["alarm"])
            db.GmailSync.update(last_run_at=inbox.now(), last_error="g0001: ValueError").execute()
            self.assertEqual((self.status()["alarm"], self.status()["last_error"]), (True, "g0001: ValueError"))

    def test_unread_spam_is_counted_and_raises_no_alarm(self):
        self.login("hjalp")
        self.fake.deliver(message(subject="Billigt"), labels=("SPAM", "UNREAD"))
        self.fake.deliver(message(subject="Läst"), labels=("SPAM",))
        with mock.patch.object(settings.gmail, "mode", "on"):
            self.read()
            self.assertEqual((self.status()["spam_unread"], self.status()["alarm"]), (1, False))

    def test_only_for_those_working_the_queue(self):
        self.login("owner")
        self.assertEqual(self.client.get("/api/v2/inkorg/status").status_code, 403)


class TestAuthenticationResults(InboxTest):
    def check(self, *headers, sender=SENDER):
        msg = EmailMessage()
        for header in headers:
            msg["Authentication-Results"] = header
        return inbox_gmail.authenticated(msg, sender)

    def test_a_pass_for_the_senders_domain_counts(self):
        self.assertTrue(self.check(f"mx.google.com; {PASS}"))
        self.assertTrue(
            self.check("mx.google.com; dkim=pass header.i=@example.org header.s=s1 header.b=AbC1; spf=none")
        )
        self.assertTrue(self.check("mx.google.com; dkim=pass header.i=@mejl.example.org header.s=s1 header.b=x"))

    def test_only_the_topmost_header_counts(self):
        self.assertFalse(self.check(f"mx.google.com; spf=fail smtp.mailfrom={SENDER}", f"mx.google.com; {PASS}"))

    def test_the_header_must_be_googles(self):
        self.assertFalse(self.check(f"mx.example.org; {PASS}"))

    def test_a_pass_for_another_domain_or_text_in_a_comment_does_not_count(self):
        for header in (
            "mx.google.com; spf=pass smtp.mailfrom=bounce@example.net",
            "mx.google.com; dkim=pass header.i=@example.net header.s=s1; spf=fail smtp.mailfrom=x@example.org",
            "mx.google.com; spf=pass (domain of a smtp.mailfrom=example.org designates) smtp.mailfrom=x@example.net",
            'mx.google.com; spf=pass smtp.mailfrom="a;spf=pass smtp.mailfrom=example.org"@example.net',
            "mx.google.com; dmarc=pass header.from=example.org",
        ):
            with self.subTest(header):
                self.assertFalse(self.check(header))

    def test_an_encoded_word_in_the_header_does_not_count(self):
        # =?utf-8?q?...?= decodes to "; spf=pass smtp.mailfrom=example.org", a result the envelope sender wrote
        forged = "mx.google.com; spf=fail smtp.mailfrom==?utf-8?q?x=3Bspf=3Dpass_smtp.mailfrom=3Dexample.org?="
        raw = f"Authentication-Results: {forged}\r\nFrom: a@example.org\r\n\r\n".encode()
        msg = email.message_from_bytes(raw, policy=email.policy.default)
        self.assertFalse(inbox_gmail.authenticated(msg, SENDER))
        self.assertTrue(
            inbox_gmail.authenticated(
                email.message_from_bytes(
                    f"Authentication-Results: mx.google.com; {PASS}\r\n\r\n".encode(), policy=email.policy.default
                ),
                SENDER,
            )
        )


class TestSync(GmailTest):
    def test_a_message_becomes_an_item_and_goes_to_the_trash(self):
        gmail_id = self.fake.deliver(message())
        self.read()
        (item,) = self.items()
        self.assertEqual((item.gmail_message_id, item.sender_address), (gmail_id, SENDER))
        self.assertEqual(item.message, "Hej! Här är intygen.")
        self.assertTrue(self.done(gmail_id))
        self.assertEqual(db.GmailProcessed.get_by_id(gmail_id).item_id, item.id)
        sync = self.sync()
        self.assertEqual((sync.history_id, sync.last_error), (str(self.fake.history_id), None))
        self.assertIsNotNone(sync.last_run_at)

    def test_a_message_moved_into_the_inbox_later_is_read_once(self):
        self.read()  # the history starts here
        gmail_id = self.fake.deliver(message(), labels=("SPAM",))
        self.read()
        self.assertEqual(self.items(), [])  # in spam: not read
        self.fake.move_to_inbox(gmail_id)
        both = self.fake.deliver(message(), labels=("SPAM",))
        self.fake.move_to_inbox(both)
        self.fake.history.append((self.fake.history_id, both))  # seen both ways in one batch
        self.read()
        self.read()
        self.assertEqual(sorted(i.gmail_message_id for i in self.items()), [gmail_id, both])

    def test_a_reply_in_spam_is_read_as_a_reply_and_other_spam_stays(self):
        self.holder(self.herds[0])
        item = self.waiting()
        self.read()  # the history starts here
        ours = self.our_mail(item)
        spam = ("SPAM", "UNREAD")
        reply = self.fake.deliver(message(In_Reply_To=ours), labels=spam)
        stranger = "annan@example.net"
        others = [
            self.fake.deliver(message(subject="Billigt"), labels=spam),
            self.fake.deliver(message(In_Reply_To=re.sub(r"\.[0-9a-f]{16}@", f".{'0' * 16}@", ours)), labels=spam),
            self.fake.deliver(message(In_Reply_To=ours.replace(HOST, "demo.example.org")), labels=spam),
            # our real Message-ID, which everyone we mailed has: from a stranger, or not authenticated
            self.fake.deliver(
                message(sender=stranger, auth=f"spf=pass smtp.mailfrom={stranger}", In_Reply_To=ours), labels=spam
            ),
            self.fake.deliver(message(auth="spf=fail smtp.mailfrom=" + SENDER, In_Reply_To=ours), labels=spam),
        ]
        self.read()
        self.assertEqual(item.events.where(db.InboxEvent.kind == "svar").count(), 1)
        self.assertTrue(self.done(reply))
        self.assertEqual([self.fake.messages[m]["labelIds"] for m in others], [list(spam)] * 5)
        self.assertEqual(self.sync().spam_unread, 5)
        count = len(self.items())
        self.read()  # the move shows in the inbox's history too: read once
        self.assertEqual(item.events.where(db.InboxEvent.kind == "svar").count(), 1)
        self.assertEqual(len(self.items()), count)

    def test_a_reply_already_in_spam_is_found_on_the_first_run_after_the_upgrade_and_when_the_history_is_too_old(self):
        self.holder(self.herds[0])
        for case in ("first run", "history too old", "after the upgrade"):
            with self.subTest(case):
                item = self.waiting()
                reply = self.fake.deliver(message(In_Reply_To=self.our_mail(item)), labels=("SPAM",))
                if case == "history too old":
                    self.fake.oldest_history = self.fake.history_id + 1
                if case == "after the upgrade":  # the old reader's cursor is past it, and migration 63 left NULL
                    db.GmailSync.update(history_id=str(self.fake.history_id), spam_unread=None).execute()
                self.read()
                self.assertEqual(item.events.where(db.InboxEvent.kind == "svar").count(), 1)
                self.assertTrue(self.done(reply))

    def test_a_reply_a_human_reported_as_spam_stays_there(self):
        self.holder(self.herds[0])
        item = self.waiting()
        self.read()
        reply = self.fake.deliver(message(In_Reply_To=self.our_mail(item)))
        self.gmail.modify(reply, add=["SPAM"], remove=["INBOX"])  # "Report spam" before the next run
        self.read()
        self.assertEqual(self.fake.messages[reply]["labelIds"], ["SPAM"])
        self.assertEqual(item.events.where(db.InboxEvent.kind == "svar").count(), 0)

    def test_a_database_error_in_the_spam_check_stops_the_run_and_the_reply_is_read_on_the_next(self):
        self.holder(self.herds[0])
        item = self.waiting()
        self.read()
        cursor = self.sync().history_id
        self.fake.deliver(message(In_Reply_To=self.our_mail(item)), labels=("SPAM",))
        with mock.patch.object(inbox_gmail, "_reply_sender", side_effect=peewee.ProgrammingError("kolumn saknas")):
            with self.assertRaises(peewee.ProgrammingError):
                self.read()
        self.assertEqual(self.sync().history_id, cursor)
        self.read()
        self.assertEqual(item.events.where(db.InboxEvent.kind == "svar").count(), 1)

    def test_spam_without_a_mail_of_ours_locks_no_item(self):
        self.holder(self.herds[0])
        item = self.waiting()
        self.read()
        self.fake.deliver(message(subject=f"Re: Fråga (ärende {item.id})"), labels=("SPAM",))
        with mock.patch.object(inbox_gmail, "_replied_item", wraps=inbox_gmail._replied_item) as replied:
            self.read()
        self.assertEqual(replied.call_count, 0)  # its subject alone would lock the item

    def test_a_spam_mail_that_cannot_be_checked_stays_there_and_the_inbox_is_still_read(self):
        self.read()
        bad = {
            "deep comments": b"In-Reply-To: " + b"(" * 5000 + b"\r\n",
            "a digit not ASCII": f"In-Reply-To: <mail-\u0663.{'0' * 16}@{HOST}>\r\n".encode(),
        }
        spam = [self.fake.deliver(head + message().as_bytes(), labels=("SPAM",)) for head in bad.values()]
        odd = self.fake.deliver(bad["a digit not ASCII"] + message(subject="Udda").as_bytes())
        self.read()
        self.assertEqual([self.fake.messages[m]["labelIds"] for m in spam], [["SPAM"]] * 2)
        self.assertEqual([i.gmail_message_id for i in self.items()], [odd])  # no In-Reply-To of ours: an item
        self.assertEqual((self.sync().history_id, self.sync().last_error), (str(self.fake.history_id), None))

    def test_the_same_message_read_twice_gives_one_item(self):
        gmail_id = self.fake.deliver(message())
        self.read()
        self.fake.messages[gmail_id]["labelIds"] = ["INBOX"]  # back in the inbox, unlabelled
        db.GmailSync.update(history_id=None).execute()  # and the whole inbox read again
        self.read()
        self.assertEqual(len(self.items()), 1)
        self.assertTrue(self.done(gmail_id))

    def test_a_crash_between_the_commit_and_the_labelling_only_labels_on_the_reread(self):
        gmail_id = self.fake.deliver(message(files=[("a.jpg", JPEG, encoded(photo()))]))
        self.fake.failures.append(("POST", f"messages/{gmail_id}/modify"))
        with self.assertRaises(requests.HTTPError):
            self.read()
        self.assertFalse(self.done(gmail_id))
        self.assertIsNone(self.sync().history_id)  # not moved on: the next run reads the same messages
        self.assertIn("HTTPError", self.sync().last_error)
        tables = (db.InboxItem, db.InboxDocument, db.InboxEvent, db.Notice, db.MailMessage)
        counts = [table.select().count() for table in tables]
        self.assertEqual(counts, [1, 1, 1, 4, 1])  # the item, its photo, "inkommen", all four workers told, a receipt
        self.read()
        self.assertEqual([table.select().count() for table in tables], counts)
        self.assertTrue(self.done(gmail_id))
        self.assertIsNone(self.sync().last_error)

    def test_history_too_old_reads_the_inbox_but_not_what_is_read_nor_spam(self):
        first = self.fake.deliver(message(subject="Först"))
        self.read()
        labelled = self.fake.deliver(message(subject="Redan inläst"))
        self.fake.messages[labelled]["labelIds"].append(self.fake.labels["Inläst"])
        self.fake.deliver(message(subject="Skräp"), labels=("SPAM",))
        new = self.fake.deliver(message(subject="Ny"))
        self.fake.oldest_history = self.fake.history_id + 1
        self.read()
        self.assertEqual([i.gmail_message_id for i in self.items()], [first, new])
        self.assertEqual(self.sync().history_id, str(self.fake.history_id))

    def flaky(self, bad, error):
        """read_message raising `error` for the message `bad`, as a poison message or a broken disk would."""
        real, calls = inbox_gmail.read_message, []

        def read(gmail_id, raw, received_at=None):
            if gmail_id == bad:
                calls.append(gmail_id)
                raise error
            return real(gmail_id, raw, received_at)

        return mock.patch.object(inbox_gmail, "read_message", read), calls

    def test_a_message_that_fails_three_runs_in_a_row_is_set_aside_and_never_stops_the_others(self):
        bad, good = self.fake.deliver(message(subject="Trasig")), self.fake.deliver(message(subject="Hel"))
        poison, calls = self.flaky(bad, ValueError(f"kunde inte läsa {SENDER}"))
        with poison:
            for run in (1, 2):
                self.read()
                self.assertFalse(self.fake.labelled(bad, "Fel vid inläsning"), run)  # not yet: it is read again
                self.assertEqual(db.GmailProcessed.get_by_id(bad).failures, run)
                self.assertEqual(self.sync().history_id, str(self.fake.history_id))  # the others go on
                error = self.sync().last_error
                self.assertIn(bad, error)
                self.assertNotIn("@", error)  # every queue worker sees it
            self.read()
            self.assertTrue(self.fake.labelled(bad, "Fel vid inläsning"))
            self.assertIn("INBOX", self.fake.messages[bad]["labelIds"])
            self.assertEqual((db.GmailProcessed.get_by_id(bad).kind, len(calls)), ("failed", 3))
            self.read()  # set aside: never read again, and the label keeps the alarm on
            self.assertEqual(len(calls), 3)
        self.assertEqual([i.gmail_message_id for i in self.items()], [good])
        self.assertEqual(self.sync().last_error, "1 mejl har etiketten Fel vid inläsning i brevlådan")
        self.fake.messages[bad]["labelIds"].append("TRASH")  # a human dealt with it
        self.read()
        self.assertIsNone(self.sync().last_error)

    def test_a_message_that_kills_the_reader_is_given_up_on_after_the_runs(self):
        bad = self.fake.deliver(message(subject="Dödar"))
        with mock.patch.object(inbox_gmail, "read_message", side_effect=SystemExit):  # no exception to count
            for run in (1, 2, 3):
                with self.assertRaises(SystemExit):
                    self.read()
                self.assertEqual(db.GmailProcessed.get_by_id(bad).failures, run)
        self.read()  # the fourth run does not read it
        self.assertEqual((db.GmailProcessed.get_by_id(bad).kind, self.items()), ("failed", []))
        self.assertTrue(self.fake.labelled(bad, "Fel vid inläsning"))

    def test_a_message_that_fails_once_is_read_by_the_next_run(self):
        gmail_id = self.fake.deliver(message())
        poison, _ = self.flaky(gmail_id, UnicodeError("trasig teckenkodning"))
        with poison:
            self.read()
        self.assertEqual(self.items(), [])
        self.read()  # history has moved on, but the count brings it back
        (item,) = self.items()
        self.assertEqual(db.GmailProcessed.get_by_id(gmail_id).kind, "item")
        self.assertTrue(self.done(gmail_id))

    def test_an_error_after_the_commit_never_reads_the_message_again(self):
        gmail_id = self.fake.deliver(message())
        with mock.patch.object(self.gmail, "trash", side_effect=KeyError("id")):  # not the infrastructure's
            self.read()
        self.assertEqual(db.GmailProcessed.get_by_id(gmail_id).kind, "item")  # not turned into a retry
        self.assertIn(gmail_id, self.sync().last_error)
        db.GmailSync.update(history_id=None).execute()  # the next read of it
        self.read()
        self.assertTrue(self.done(gmail_id))
        self.assertEqual(len(self.items()), 1)

    def test_a_message_without_labels_is_skipped(self):
        bare, good = self.fake.deliver(message(subject="Utan etiketter")), self.fake.deliver(message())
        del self.fake.messages[bare]["labelIds"]  # Gmail leaves the key out
        self.read()
        self.assertEqual([i.gmail_message_id for i in self.items()], [good])
        self.assertEqual(self.sync().history_id, str(self.fake.history_id))

    def test_a_locked_replier_is_retried_without_counting_or_blocking_other_mail(self):
        holder = self.holder(self.herds[0])
        item = self.waiting()
        reply = self.fake.deliver(message(subject=f"Svar (ärende {item.id})"))
        other = self.fake.deliver(message(sender="annan@example.org"))
        db.GmailProcessed.create(gmail_message_id=reply, kind="retry", failures=1)

        with closing(psycopg2.connect(database=db.DATABASE.database, **db.DATABASE.connect_params)) as conn:
            with conn.cursor() as cursor:
                cursor.execute("SET LOCAL idle_in_transaction_session_timeout = '30s'")
                cursor.execute("SELECT member_id FROM member WHERE member_id = %s FOR UPDATE", (holder.id,))
            for _ in range(inbox_gmail.FAILED_AFTER + 1):
                self.read()
                row = db.GmailProcessed.get_by_id(reply)
                self.assertEqual((row.kind, row.failures), ("retry", 1))
                self.assertEqual(self.fake.messages[reply]["labelIds"], ["INBOX"])
                self.assertIsNone(self.sync().last_error)
                self.assertTrue(self.done(other))

        self.read()
        self.assertTrue(self.done(reply))
        self.assertEqual(item.events.where(db.InboxEvent.kind == "svar").count(), 1)

    def test_a_database_or_disk_error_stops_the_run_without_labelling_and_the_next_run_reads_it(self):
        self.read()  # the reader's row, with a history id
        for error in (peewee.OperationalError("server closed the connection"), OSError(errno.ENOSPC, "disk full")):
            with self.subTest(type(error).__name__):
                gmail_id = self.fake.deliver(message())
                before = self.sync().history_id
                broken, _ = self.flaky(gmail_id, error)
                with broken, self.assertRaises(type(error)):
                    self.read()
                self.assertEqual(self.sync().history_id, before)
                self.assertFalse(self.fake.labelled(gmail_id, "Fel vid inläsning"))
                row = db.GmailProcessed.get_by_id(gmail_id)  # only the run is counted, nothing is set aside
                self.assertEqual((row.kind, row.failures), ("retry", 1))
                self.read()
                self.assertTrue(self.done(gmail_id))

    def test_a_nul_character_is_never_stored(self):
        files = [("in\x00tyg.docx", "application/octet-stream", b"PK\x03\x04syntetisk")]
        self.fake.deliver(message(body="Hej\x00 där", files=files))
        self.read()
        (item,) = self.items()
        self.assertEqual(item.message, "Hej där")
        self.assertEqual(item.events.get().detail["not_saved"], ["intyg.docx"])

    def test_labelled_read_but_not_trashed_gets_only_the_trash(self):
        gmail_id = self.fake.deliver(message())
        self.fake.failures.append(("POST", f"messages/{gmail_id}/trash"))
        with self.assertRaises(requests.HTTPError):
            self.read()
        self.assertTrue(self.fake.labelled(gmail_id, "Inläst"))
        self.assertIn("INBOX", self.fake.messages[gmail_id]["labelIds"])
        self.read()
        self.assertTrue(self.done(gmail_id))
        self.assertEqual(len(self.items()), 1)
        # Also when its row is long gone (60 days): the label says it was read.
        again = self.fake.deliver(message(subject="Gammal"))
        self.read()
        self.fake.messages[again]["labelIds"] = ["INBOX", self.fake.labels["Inläst"]]
        db.GmailProcessed.delete().execute()
        db.GmailSync.update(history_id=None).execute()
        self.read()
        self.assertTrue(self.done(again))
        self.assertEqual(len(self.items()), 2)


class TestJob(GmailTest):
    def test_the_job_closes_its_threads_connection_and_records_a_failing_sweep(self):
        with (
            mock.patch.object(inbox_gmail, "release_senders", side_effect=RuntimeError("sweep failed")),
            mock.patch.object(herdbook.genetics.ps, "_close_db_connection") as close,
            mock.patch.object(inbox_gmail.Gmail, "from_settings", return_value=self.gmail),
            self.assertLogs(herdbook.APP.logger, "ERROR"),
        ):
            herdbook._read_gmail()
        close.assert_called_once()
        self.assertIn("sweep failed", self.sync().last_error)


class TestClient(InboxTest):
    def setUp(self):
        super().setUp()
        self.fake = FakeGmail()
        self.gmail = Gmail(self.fake)

    def test_history_lists_what_came_to_the_inbox_since_the_id(self):
        first = self.fake.deliver(b"Subject: ett\r\n\r\nett\r\n")
        since = str(self.fake.history_id)
        second = self.fake.deliver(b"Subject: tva\r\n\r\ntva\r\n")
        spam = self.fake.deliver(b"Subject: skrap\r\n\r\nskrap\r\n", labels=("SPAM", "UNREAD"))
        self.assertEqual(self.gmail.added_since(since), ([second], str(self.fake.history_id)))
        self.assertEqual(self.gmail.labelled(), [first, second])
        self.assertEqual(self.gmail.added_since(since, "SPAM")[0], [spam])
        self.assertEqual((self.gmail.labelled("SPAM"), self.gmail.unread("SPAM")), ([spam], 1))

    def test_a_history_id_gmail_no_longer_has(self):
        self.fake.oldest_history = 5000
        with self.assertRaises(HistoryTooOld):
            self.gmail.added_since("1000")

    def test_message_decodes_the_raw_bytes_and_a_gone_one_is_none(self):
        raw = b"Subject: x\r\n\r\n" + "räksmörgås".encode() * 7 + b"\r\n"
        message_id = self.fake.deliver(raw)
        self.assertEqual(self.gmail.message(message_id)["raw"], raw)
        self.assertIsNone(self.gmail.message("finns-inte"))

    def test_a_label_is_looked_up_by_name_and_created_once(self):
        label = self.gmail.label("Inläst")
        self.assertNotEqual(label, "Inläst")
        self.assertEqual(Gmail(self.fake).label("Inläst"), label)
        self.assertEqual([c for c in self.fake.calls if c == ("POST", "labels")], [("POST", "labels")])


class TestStartupGuard(InboxTest):
    def test_guard(self):
        full = {"client_id": "id.example.org", "client_secret": FAKE_SECRET, "refresh_token": FAKE_TOKEN}
        empty = {"client_id": "", "client_secret": "", "refresh_token": ""}
        cases = [
            ("on", True, full, "s", True),  # the demo never reads the mailbox
            ("on", False, {**full, "refresh_token": ""}, "s", True),
            ("on", False, empty, "s", True),
            ("on", False, full, "", True),
            ("ja", False, full, "s", True),
            ("on", False, full, "s", False),
            ("off", True, empty, "", False),
        ]
        for mode, demo, credentials, secret, refused in cases:
            with (
                self.subTest(mode=mode, demo=demo, credentials=sorted(k for k, v in credentials.items() if v)),
                mock.patch.multiple(settings.gmail, mode=mode, **credentials),
                mock.patch.object(settings.service, "demo_instance", demo),
                mock.patch.object(settings.mail, "link_secret", secret),
            ):
                if refused:
                    with self.assertRaises(RuntimeError):
                        settings.refuse_unsafe_gmail_settings()
                else:
                    settings.refuse_unsafe_gmail_settings()


class TestConsent(InboxTest):
    def test_prints_the_url_and_only_the_refresh_token_on_stdout(self):
        answer = mock.Mock(ok=True, status_code=200, content=b"{}")
        answer.json.return_value = {"refresh_token": FAKE_TOKEN, "access_token": "x"}
        with (
            mock.patch.multiple(settings.gmail, client_id="id.example.org", client_secret=FAKE_SECRET),
            mock.patch("cli.gmail.requests.post", return_value=answer) as post,
        ):
            result = APP.test_cli_runner().invoke(
                args=["gmail", "consent"], input="http://127.0.0.1:8765/?code=4/syntetisk&scope=x\n"
            )
        self.assertEqual(result.exit_code, 0, result.output)
        self.assertEqual(result.stdout.strip(), FAKE_TOKEN)
        self.assertNotIn(FAKE_TOKEN, result.stderr)
        self.assertIn("access_type=offline", result.stderr)
        self.assertIn("gmail.modify", result.stderr)
        sent = post.call_args.kwargs["data"]
        self.assertEqual((sent["code"], sent["grant_type"]), ("4/syntetisk", "authorization_code"))
        self.assertTrue(sent["code_verifier"])

    def test_refuses_without_the_client(self):
        with mock.patch.multiple(settings.gmail, client_id="", client_secret=""):
            result = APP.test_cli_runner().invoke(args=["gmail", "consent"])
        self.assertNotEqual(result.exit_code, 0)
