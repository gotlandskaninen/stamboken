"""Mail to an account goes to its person's address in the matrikel, not to the account's own (#748)."""

import json
import threading
import uuid
from datetime import date, timedelta
from types import SimpleNamespace
from unittest import mock

import utils.database as db
import utils.inbox as inbox
import utils.mail as mail
import utils.purchase_notice as purchase_notice
import utils.sale_request as sale_request
import utils.settings as settings
from utils.matrikel import anonymize_person, unlink_member_user

from tests.test_inbox_gmail import SENDER, GmailTest, message
from tests.test_mail_queue import MailTest
from tests.test_sale_request import SaleRequestCase
from tests.test_tyck_till_api import TyckTillTest

ACCOUNT, REGISTER = "konto@example.org", "matrikel@example.org"


def link(user, address=REGISTER, account=ACCOUNT, status="active", role="huvudmedlem", **membership):
    """`user` gets the account address `account` and a person in the matrikel with `address`."""
    db.User.update(email=account).where(db.User.id == user.id).execute()
    household = db.Membership.create(membership_status=status, **membership)
    return db.Member.create(
        first_name="Test", last_name="Medlem", email=address, user=user.id, membership=household, role=role
    )


class TestUserAddress(MailTest):
    def address(self, user=None):
        return mail.RECIPIENT_KINDS["user"]((user or self.owner).id).address

    def test_the_matriklens_address_else_the_accounts(self):
        cases = {
            "active": ({}, REGISTER),
            "typed otherwise": ({"address": " Matrikel@Example.org "}, REGISTER),
            "the same on both": ({"address": ACCOUNT}, ACCOUNT),
            "nothing in the matrikel": ({"address": None}, ACCOUNT),
            "empty in the matrikel": ({"address": ""}, ACCOUNT),
            "not an address": ({"address": "saknas"}, ACCOUNT),
            "two addresses in the field": ({"address": f"{REGISTER}, annan@example.org"}, ACCOUNT),
            "nothing on the account": ({"account": ""}, REGISTER),
            "neither": ({"address": None, "account": ""}, None),
            "inactive membership": ({"status": "inactive"}, REGISTER),
            "friexemplar": ({"status": "friexemplar"}, REGISTER),
            "organisation": ({"organization_name": "Testparken AB"}, REGISTER),
            "family member": ({"role": "familjemedlem"}, REGISTER),
            "keeper": ({"role": "skotare"}, REGISTER),
        }
        for name, (given, expected) in cases.items():
            with self.subTest(name):
                person = link(self.owner, **given)
                self.assertEqual(self.address(), expected)
                person.delete_instance()

    def test_a_person_who_ended_or_none_at_all_leaves_the_accounts_address(self):
        db.User.update(email=ACCOUNT).where(db.User.id == self.admin.id).execute()
        self.assertEqual(self.address(self.admin), ACCOUNT)  # an account with a role and no person
        person = link(self.owner)
        db.Member.update(end_date=date(2026, 1, 1)).where(db.Member.id == person.id).execute()
        self.assertEqual(self.address(), ACCOUNT)

    def test_a_family_member_with_an_address_of_their_own_never_gets_the_main_members(self):
        main = link(self.owner, address="huvud@example.org")
        db.User.update(email="familj-konto@example.org").where(db.User.id == self.viewer.id).execute()
        family = db.Member.create(
            first_name="Test", last_name="Familj", user=self.viewer.id, membership=main.membership, role="familjemedlem"
        )
        self.assertEqual(self.address(self.viewer), "familj-konto@example.org")
        db.Member.update(email="familj@example.org").where(db.Member.id == family.id).execute()
        self.assertEqual(self.address(self.viewer), "familj@example.org")
        db.Member.update(email="huvud@example.org").where(db.Member.id == family.id).execute()  # one shared mailbox
        self.assertEqual(self.address(self.viewer), "huvud@example.org")

    def test_an_address_waiting_to_count_for_login_gets_mail_without_a_link_at_once(self):
        person = link(self.owner)
        db.Member.update(email_login_from=self.now + timedelta(days=7)).where(db.Member.id == person.id).execute()
        self.assertEqual(self.address(), REGISTER)

    def send(self, user):
        row_id = mail.enqueue_mail("ansokan.ny", "user", user.id, {"application_id": self.application().id})
        relay = self.relay()
        mail.send_pending(self.now)
        return self.row(row_id), [to for _, _, to in relay.sent]

    def test_the_mail_goes_there(self):
        link(self.owner)
        row, sent = self.send(self.owner)
        self.assertEqual((row.status, sent), ("sent", [[REGISTER]]))
        self.assertEqual(row.address_hash, mail.address_hash(REGISTER))

    def test_the_test_environment_blocks_an_address_not_on_its_list(self):
        link(self.owner)
        with mock.patch.multiple(settings.mail, mode="allowlist", allowlist=[ACCOUNT]):
            row, sent = self.send(self.owner)
        self.assertEqual((row.status, sent), ("blocked", []))

    def test_erasing_a_person_forgets_the_accounts_mail_also_after_an_unlink(self):
        for unlinked in (False, True):
            with self.subTest(unlinked=unlinked):
                user = self.viewer if unlinked else self.owner
                person = link(user)
                row, _ = self.send(user)
                waiting = mail.enqueue_mail("ansokan.ny", "user", user.id, {"application_id": 1})
                if unlinked:
                    unlink_member_user(person.id, actor=self.admin)
                    self.assertEqual(self.row(waiting).status, "queued")  # still the account's, to its own address
                anonymize_person(db.Member.get_by_id(person.id), self.admin)
                row = self.row(row.id)
                self.assertEqual((row.address_hash, row.trash_sent_copy), (None, True))

    def test_an_unlink_takes_the_address_from_a_mail_on_its_way(self):
        kind, connect = mail.MAIL_KINDS["ansokan.ny"], mail._connect
        person = link(self.owner)

        def unlink():
            if db.Member.get_by_id(person.id).user_id:
                unlink_member_user(person.id, actor=self.admin)

        def built(params):
            unlink()
            return kind.build(params)

        def connected(conn):
            connect(conn)
            unlink()

        for step, patched in (
            ("build", mock.patch.dict(mail.MAIL_KINDS, {"ansokan.ny": kind._replace(build=built)})),
            ("connect", mock.patch.object(mail, "_connect", connected)),
        ):
            with self.subTest(step):
                db.Member.update(user=self.owner.id).where(db.Member.id == person.id).execute()
                with patched:
                    row, sent = self.send(self.owner)
                self.assertNotIn([REGISTER], sent)
                self.assertNotEqual(row.address_hash, mail.address_hash(REGISTER))
                mail.send_pending(mail._utcnow() + timedelta(minutes=1))
                row = self.row(row.id)
                self.assertEqual((row.status, row.address_hash), ("sent", mail.address_hash(ACCOUNT)))

    def test_the_sender_takes_no_mail_while_an_unlink_is_uncommitted(self):
        person = link(self.owner)
        row_id = mail.enqueue_mail("ansokan.ny", "user", self.owner.id, {"application_id": self.application().id})
        relay = self.relay()

        def send():
            try:
                mail.send_pending(self.now)
            finally:
                db.DB_PROXY.close()

        with db.DB_PROXY.atomic():
            unlink_member_user(person.id, actor=self.admin)
            sender = threading.Thread(target=send)
            sender.start()
            sender.join(timeout=10)
            self.assertFalse(sender.is_alive())
        self.assertEqual((relay.sent, self.row(row_id).status), ([], "queued"))
        mail.send_pending(self.now)
        self.assertEqual([to for _, _, to in relay.sent], [[ACCOUNT]])

    def test_an_unlink_forgets_a_mail_the_relay_may_have_taken_without_saying_so(self):
        person = link(self.owner)
        row_id = mail.enqueue_mail("ansokan.ny", "user", self.owner.id, {"application_id": self.application().id})
        db.MailMessage.update(attempts=1).where(db.MailMessage.id == row_id).execute()  # as _failed leaves it
        unlink_member_user(person.id, actor=self.admin)
        self.assertTrue(self.row(row_id).trash_sent_copy)

    def test_an_unlink_forgets_a_bounced_mail_that_waits_to_go_again(self):
        person = link(self.owner)
        row, _ = self.send(self.owner)
        db.MailMessage.update(status="queued").where(db.MailMessage.id == row.id).execute()  # "Försök igen"
        unlink_member_user(person.id, actor=self.admin)
        row = self.row(row.id)
        self.assertEqual((row.status, row.address_hash, row.trash_sent_copy), ("queued", None, True))


class TestTyckTill(TyckTillTest):
    def test_the_form_the_receipt_and_the_mail_say_the_same_address(self):
        self.login("hjalp")  # by the old address, so before it is changed
        person = link(self.helper)
        for address, shown, expected in ((REGISTER, REGISTER, REGISTER), (None, None, ACCOUNT)):
            with self.subTest(address=address):
                db.Member.update(email=address).where(db.Member.id == person.id).execute()
                me = self.client.get("/api/user").get_json()
                self.assertEqual((me["email"], me["register_email"]), (ACCOUNT, shown))
                self.assertTrue(me["can_change_email"])
                inskick_id = uuid.uuid4()
                sent = self.send(inskick_id=str(inskick_id), email="annan@example.org", kontakt="1").get_json()
                built = mail._tyck_till(self.mails()[-1].params)
                self.assertEqual((sent["reply_to"], built["email"], built["reply_to"]), (expected,) * 3)
                self.assertNotIn("example.org", json.dumps(self.github.created[-1]))

    def test_the_address_of_a_friexemplar_or_an_ended_person_cannot_be_changed_in_min_profil(self):
        self.login("hjalp")
        person = link(self.helper, status="friexemplar")
        self.assertFalse(self.client.get("/api/user").get_json()["can_change_email"])
        db.Membership.update(membership_status="inactive").execute()
        self.assertTrue(self.client.get("/api/user").get_json()["can_change_email"])
        db.Member.update(end_date=date(2026, 1, 1)).where(db.Member.id == person.id).execute()
        self.assertFalse(self.client.get("/api/user").get_json()["can_change_email"])

    def test_the_matriklens_address_cut_off_in_what_was_pointed_at_leaves_the_issue(self):
        self.login("hjalp")
        link(self.helper)
        self.send(email=None, kontakt="1", pekat="raden ”E-post matrikel@exam…”")
        self.assertNotIn("matrikel@", self.github.created[-1]["body"])


class TestNotice(GmailTest):
    """The one notice to the accounts whose mail moved (Jonas 2026-12-27)."""

    def notices(self):
        rows = db.Notice.select().where(db.Notice.kind == "mejladress").order_by(db.Notice.id)
        return [row.user_id for row in rows]

    def test_only_an_active_member_with_another_address_is_told(self):
        cases = {
            "another": ({}, True),
            "typed otherwise": ({"address": " Konto@Example.org"}, False),
            "none in the matrikel": ({"address": None}, False),
            "none on the account": ({"account": "namn"}, False),
            "inactive membership": ({"status": "inactive"}, False),
            "family member": ({"role": "familjemedlem"}, True),
        }
        for name, (given, told) in cases.items():
            with self.subTest(name):
                person = link(self.owner, **given)
                self.assertEqual((inbox.tell_of_register_address(), self.notices()), (told, [self.owner.id] * told))
                db.Notice.delete().execute()
                person.delete_instance()
        person = link(self.owner)
        db.Member.update(end_date=date(2026, 1, 1)).where(db.Member.id == person.id).execute()
        gone = link(self.helper)
        db.User.update(is_active=False).where(db.User.id == gone.user_id).execute()
        self.assertEqual(inbox.tell_of_register_address(), 0)

    def test_it_is_sent_once_whatever_happens_after(self):
        person = link(self.owner)
        self.assertEqual(inbox.tell_of_register_address(), 1)
        inbox.mark_read(self.owner)
        db.Member.update(email="ny@example.org").where(db.Member.id == person.id).execute()
        link(self.helper, address="hjalp@example.org")  # a member linked later
        self.assertEqual((inbox.tell_of_register_address(), self.notices()), (0, [self.owner.id]))

    def test_it_names_the_address_and_is_never_in_the_digest(self):
        person = link(self.owner)
        inbox.tell_of_register_address()
        (shown,) = inbox.notices_json(self.owner, unread_only=True, limit=5, offset=0)
        self.assertEqual(shown["text"], f"Mejl från Stamboken går nu till adressen i matrikeln: {REGISTER}")
        self.assertEqual(inbox.queue_digests(), 0)
        inbox.notify(self.owner, "svar", None)  # another notice's digest does not bring it along
        self.assertEqual(inbox.queue_digests(), 1)
        built = mail.MAIL_KINDS["notis.sammandrag"].build({"user_id": self.owner.id})
        self.assertEqual([row["text"] for row in built["notices"]], ["Ett svar har kommit in"])
        db.Member.update(user=None).where(db.Member.id == person.id).execute()
        shown = [row["text"] for row in inbox.notices_json(self.owner, unread_only=True, limit=5, offset=0)]
        self.assertIn("Mejl från Stamboken går till adressen på ditt konto", shown)


class TestInbox(GmailTest):
    """An uploader whose account has another address, or none, than the matrikel."""

    def setUp(self):
        super().setUp()
        self.login("owner")  # by the old address, so before it is changed
        self.dkim = "dkim=pass header.i=@example.org header.s=s1 header.b=AbC1"

    def uploaded(self):
        resp = self.upload()
        self.assertEqual(resp.status_code, 201, resp.get_json())
        return db.InboxItem.get_by_id(resp.get_json()["item"]["id"])

    def receipts(self):
        return list(db.MailMessage.select().where(db.MailMessage.kind == "inlasning.kvitto"))

    def answers(self, item):
        return [event.detail for event in item.events.where(db.InboxEvent.kind == "svar").order_by(db.InboxEvent.id)]

    def reply(self, row, sender, auth=None):
        self.fake.deliver(
            message(sender=sender, auth=auth or self.dkim, body="Ja.", In_Reply_To=mail.message_id(row.id))
        )
        self.read()

    def reply_by_number(self, item, sender):
        """Not to our mail, but with its case number in the subject."""
        self.fake.deliver(message(sender=sender, auth=self.dkim, body="Ja.", subject=f"Sv: Intyg (ärende {item.id})"))
        self.read()

    def test_an_answer_is_the_uploaders_from_either_address_and_from_no_other(self):
        link(self.owner, address=SENDER)
        item = self.uploaded()
        (row,) = self.receipts()
        self.reply(row, SENDER)
        self.reply(row, ACCOUNT)
        whose = {"sender_user": self.owner.id, "uploader": True}
        self.assertEqual([{key: a.get(key) for key in whose} for a in self.answers(item)], [whose, whose])
        self.reply(row, "okand@example.org")
        self.reply(row, SENDER, auth="spf=fail smtp.mailfrom=annan@example.net")
        self.assertEqual(len(self.answers(item)), 2)

    def test_an_answer_with_only_the_case_number_counts_from_the_matriklens_address(self):
        link(self.owner, address=SENDER)
        item = self.uploaded()
        self.reply_by_number(item, "okand@example.org")
        self.assertEqual(self.answers(item), [])
        self.reply_by_number(item, SENDER)
        self.assertEqual([a["sender_user"] for a in self.answers(item)], [self.owner.id])

    def test_an_answer_from_the_address_we_mailed_counts_after_it_was_changed(self):
        person = link(self.owner, address=SENDER)
        item = self.uploaded()
        (row,) = self.receipts()
        db.Member.update(email="ny@example.org").where(db.Member.id == person.id).execute()
        self.reply(row, SENDER)
        self.assertEqual(self.answers(item), [])  # nobody's address any more
        now = inbox.now()
        db.MemberPreviousAddress.create(
            member=person, address=SENDER, login_until=now + timedelta(days=7), purge_at=now + timedelta(days=60)
        )
        self.reply(row, SENDER)
        self.assertEqual([a["uploader"] for a in self.answers(item)], [True])
        db.MemberPreviousAddress.update(login_until=now - timedelta(days=1)).execute()  # kept, but counts no more
        self.reply(row, SENDER)
        self.assertEqual(len(self.answers(item)), 1)

    def test_the_address_of_a_person_who_ended_is_not_the_accounts(self):
        person = link(self.owner, address=SENDER)
        item = self.uploaded()
        (row,) = self.receipts()
        db.Member.update(end_date=date(2026, 1, 1)).where(db.Member.id == person.id).execute()
        self.reply(row, SENDER)
        self.assertEqual(self.answers(item), [])

    def test_an_account_without_an_address_gets_its_receipts_and_can_be_answered(self):
        link(self.owner, account="")
        item = self.uploaded()
        notice = db.InboxItem.create(kind="kontroll", state="ny", genebank=item.genebank_id, ref_type="kopanmalan")
        purchase_notice.receipt_for(notice, 0, SimpleNamespace(code=None), self.owner)
        self.assertEqual([r.ref_id for r in self.receipts()], [item.id, notice.id])
        self.assertEqual(inbox.reply_recipient(item), ("user", self.owner.id))
        db.Member.update(email=None).where(db.Member.user == self.owner.id).execute()
        self.assertIsNone(inbox.reply_recipient(item))

    def test_a_manager_is_asked_at_the_matriklens_address_and_answers_from_it(self):
        link(self.manager, address=SENDER, account="")
        item = self.uploaded()
        self.assertIn(self.manager.id, [manager.id for manager in inbox.other_managers(item, self.helper)])
        event = db.InboxEvent.create(item=item, user=self.helper.id, kind="fraga", detail={"to": "genbanksansvarig"})
        params = {"item_id": item.id, "event_id": event.id, "manager": self.manager.id}
        row_id = mail.enqueue_mail("inlasning.fraga", "user", self.manager.id, params, ref=("inbox_item", item.id))
        self.reply(db.MailMessage.get_by_id(row_id), SENDER)
        self.reply_by_number(item, SENDER)
        whose = [(answer["sender_user"], answer.get("uploader")) for answer in self.answers(item)]
        self.assertEqual(whose, [(self.manager.id, None)] * 2)


class TestSaleAnswer(SaleRequestCase):
    def test_a_family_member_is_mailed_unless_the_main_members_mail_reached_their_mailbox(self):
        family = self.user("familj", ("owner", self.buyer_herd.id))
        main = db.Member.get(db.Member.user == self.owner.id)
        person = db.Member.create(
            first_name="Test", last_name="Familj", user=family.id, membership=main.membership, role="familjemedlem"
        )
        for address, expected in (
            ("familj@example.invalid", [("member", main.id), ("user", family.id)]),
            (main.email, [("member", main.id)]),
        ):
            with self.subTest(address=address):
                db.MailMessage.delete().execute()
                db.Member.update(email=address).where(db.Member.id == person.id).execute()
                self.refuse(self.ask(user=family).get_json()["id"])
                told = [(row.recipient_kind, row.recipient_id) for row, *_ in self.mails("forsaljning.svar")]
                self.assertEqual(told, expected)

    def test_the_senders_own_answer_is_weighed_by_the_matriklens_address(self):
        family = self.user("familj", ("owner", self.buyer_herd.id))
        link(family)
        item = self.item(herd=0)
        db.InboxItem.update(sender_user=family.id).where(db.InboxItem.id == item.id).execute()
        self.assertEqual(sale_request._sender_address(self.reload(item)), REGISTER)
