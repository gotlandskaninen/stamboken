"""
How a buyer reaches the seller of a rabbit ad (#60), utils/annonser_kontakt.py and its endpoints. Synthetic data only.

isort:skip_file
"""

import email
import email.policy
import threading
from datetime import date, datetime, timedelta, timezone
from unittest import mock

import utils.annonser as annonser
import utils.annonser_kontakt as kontakt
import utils.database as db
import utils.login_code as login_code
import utils.mail as mail
import utils.matrikel as matrikel
import utils.settings as settings
from herdbook import APP, limiter

from tests.concurrency import WAIT, in_thread, join_started, lock_waiter, run_all, until
from tests.ht_helpers import ht_row
from tests.test_annonser_api import BASE, ApiTest
from tests.test_mail_queue import HOST, SECRET, FakeRelay

BROWSER = "webblasare-ett-0123456789"
OTHER_BROWSER = "webblasare-tva-0123456789"
OUTSIDER = "utomstaende@example.com"
CLAIM = "Medlem i föreningen, medlemsnummer 9903."
NOT_A_MEMBER = ["Inte inloggad som medlem.", "E-postadressen är bekräftad med kod."]


class ContactTest(ApiTest):
    def setUp(self):
        super().setUp()
        self.relay = FakeRelay()
        for patch in (
            mock.patch.multiple(settings.mail, mode="live", link_secret=SECRET, allowlist=[]),
            mock.patch.object(settings.service, "host", f"https://{HOST}"),
            mock.patch.object(mail.smtplib, "SMTP", self.relay),  # nothing ever reaches a real server
        ):
            patch.start()
            self.addCleanup(patch.stop)
        self.listing = self.ad()
        self.advertiser = db.Member.get(db.Member.user == self.owner.id)
        self.buyer, self.buyer_member = self.member("kopare", 9912)
        self.clients = {}

    def member(self, name, number, email=None, herd=None):
        """An account and its active main member, of a membership of its own (or of `herd`'s)."""
        user = self.user(name)
        if herd:
            person = self.main_member(herd, email or f"{name}@example.com")
        else:
            person = db.Member.create(
                first_name="Test",
                last_name=name,
                email=email or f"{name}@example.com",
                membership=db.Membership.create(),
                role="huvudmedlem",
            )
        db.Membership.update(member_number=number).where(db.Membership.id == person.membership_id).execute()
        return user, self.link(person, user)

    def client_of(self, user):
        if user is None:
            return self.anonymous
        if user.id not in self.clients:
            self.clients[user.id] = self.as_user(user)
        return self.clients[user.id]

    def post(self, user, path, status=202, ip=None, **body):
        headers = {"X-Forwarded-For": ip} if ip else {}
        response = self.client_of(user).post(f"{BASE}/{path}", json=body, headers=headers)
        return self.ok(response, status)

    def reply(self, ad, user, body="Finns Greta kvar?", status=202, ip=None, **fields):
        fields.setdefault("konto", f"konto-{user.id}" if user else "ingen")
        if user is None:
            fields.setdefault("email", OUTSIDER)
        fields.setdefault("browser", BROWSER)
        return self.post(user, f"{ad.id}/svar", status, ip, body=body, **fields)

    def confirm(self, answer, user=None, status=202, ad=None, code=None, browser=BROWSER):
        ad = ad or self.listing
        code = code or self.code_of(answer["message_id"])
        fields = {"message_id": answer["message_id"], "browser": browser, "code": code}
        return self.post(user, f"{ad.id}/svar/kod", status, **fields)

    def code_of(self, message_id):
        message = db.AdMessage.get_by_id(message_id)
        return mail.one_time_code(message.id, message.nonce)

    def mails(self, kind=None):
        rows = db.MailMessage.select().order_by(db.MailMessage.id)
        return [row for row in rows if kind is None or row.kind == kind]

    def send_all(self):
        """One sender run; the messages it sent."""
        before = len(self.relay.sent)
        mail.send_pending()
        return [msg for msg, _sender, _to in self.relay.sent[before:]]

    def lines(self, message_id):
        return kontakt.sender_lines(db.AdMessage.get_by_id(message_id))


class MemberReplyTest(ContactTest):
    def test_a_member_replies_without_a_code(self):
        self.client_of(self.buyer)  # before the account's address, its sign-in name here, changes
        db.User.update(email="gammalt-google@example.com").where(db.User.id == self.buyer.id).execute()
        db.Member.update(email="matrikel@example.com").where(db.Member.id == self.buyer_member.id).execute()
        answer = self.reply(self.listing, self.buyer, email="annan@example.com")
        self.assertEqual(answer, {"message_id": mock.ANY, "code_required": False, "reply_to": "matrikel@example.com"})
        [sent] = self.send_all()
        self.assertEqual((sent["To"], sent["Reply-To"]), (self.advertiser.email, "matrikel@example.com"))
        self.assertEqual(sent["Subject"], "Någon har svarat på din annons")
        self.assertIn("Medlem i föreningen, medlemsnummer 9912.", sent.get_content())
        self.assertIn("Har ingen genbanksbesättning.", sent.get_content())
        self.assertIn("> Finns Greta kvar?", sent.get_content())
        [row] = self.mails()
        self.assertEqual(
            (row.kind, row.recipient_kind, row.recipient_id, row.priority, row.category, row.dedupe_key),
            ("annons.svar", "ad_message_seller", answer["message_id"], 1, "T", f"annons-svar:{answer['message_id']}"),
        )
        message = db.AdMessage.get_by_id(answer["message_id"])
        self.assertIsNotNone(message.confirmed_at)
        self.assertEqual((message.sender_user_id, message.sender_member_id), (self.buyer.id, self.buyer_member.id))

    def test_two_buyers_have_their_own_reply_to(self):
        other, _ = self.member("kopare2", 9913)
        self.reply(self.listing, self.buyer)
        self.reply(self.listing, other)
        self.assertEqual([m["Reply-To"] for m in self.send_all()], ["kopare@example.com", "kopare2@example.com"])

    def test_the_herds_and_the_keeper_are_named(self):
        user, _ = self.member("uppfodare", 9903, herd=self.herds[1])
        answer = self.reply(self.listing, user)
        breed = "gotlandskanin"
        self.assertEqual(
            self.lines(answer["message_id"]),
            [
                "Medlem i föreningen, medlemsnummer 9903.",
                f"Har genbanksbesättningen {self.herds[1].herd} ({breed}), som är aktiv.",
            ],
        )
        keeper = self.keeper_with_grant(self.herds[1])
        answer = self.reply(self.listing, keeper)
        self.assertEqual(
            self.lines(answer["message_id"])[1],
            f"Sköter genbanksbesättningen {self.herds[1].herd} ({breed}), som är aktiv.",
        )

    def test_an_inactive_herd_is_not_named(self):
        user, _ = self.member("uppfodare", 9903, herd=self.herds[1])
        db.Herd.update(is_active=False).where(db.Herd.id == self.herds[1].id).execute()
        self.assertEqual(
            self.shown_lines(user),
            ["Medlem i föreningen, medlemsnummer 9903.", "Har ingen genbanksbesättning."],
        )

    def test_a_keeper_of_the_own_memberships_herd_keeps_it(self):
        _, main = self.member("uppfodare", 9903, herd=self.herds[1])
        user = self.user("egenskotare")
        person = db.Member.create(
            first_name="Test", last_name="Skötare", membership=main.membership_id, role="skotare", user=user
        )
        matrikel.create_grant(person, self.herds[1], None, self.admin)
        self.assertTrue(self.shown_lines(user)[1].startswith(f"Sköter genbanksbesättningen {self.herds[1].herd} "))

    def test_a_grant_to_another_memberships_herd_is_keeping_it(self):
        self.member("uppfodare", 9903, herd=self.herds[1])
        matrikel.create_grant(self.buyer_member, self.herds[1], None, self.admin)
        self.assertTrue(
            self.shown_lines(self.buyer)[1].startswith(f"Sköter genbanksbesättningen {self.herds[1].herd} ")
        )

    def shown_lines(self, user):
        return self.ok(self.client_of(user).get(f"{BASE}/{self.listing.id}/avsandare"))["lines"]

    def test_a_manager_and_an_admin_without_membership_are_named_by_role(self):
        for user, line in ((self.manager, "Genbanksansvarig för gotlandskanin."), (self.admin, "Administratör.")):
            answer = self.reply(self.listing, user, email=f"{user.id}@example.com")
            self.assertTrue(answer["code_required"])
            self.assertEqual(self.lines(answer["message_id"]), [line])

    def test_an_account_unlinked_or_relinked_since_gives_no_member_lines(self):
        _, person = self.member("kopare3", 9920)
        self.link(person, self.manager)
        answer = self.reply(self.listing, self.manager)
        self.assertIn("Medlem i föreningen, medlemsnummer 9920.", self.lines(answer["message_id"]))
        db.Member.update(user=None).where(db.Member.id == person.id).execute()
        self.assertEqual(self.lines(answer["message_id"]), NOT_A_MEMBER[:1])
        _, other = self.member("kopare4", 9921)
        db.Member.update(user=None).where(db.Member.id == other.id).execute()
        self.link(other, self.manager)
        self.assertEqual(self.lines(answer["message_id"]), NOT_A_MEMBER[:1])
        written_without = self.reply(self.listing, None)
        self.assertEqual(self.lines(written_without["message_id"]), NOT_A_MEMBER)

    def test_the_sender_is_looked_up_once(self):
        answer = self.reply(self.listing, self.buyer)
        with mock.patch.object(kontakt, "active_member", side_effect=kontakt.active_member) as looked_up:
            self.lines(answer["message_id"])
        looked_up.assert_called_once()  # relinked between two, the second would name another member

    def test_the_reply_mail_says_that_only_the_sold_rabbit_leaves(self):
        self.reply(self.listing, self.buyer)
        [sent] = self.send_all()
        self.assertIn(
            "Är kaninen såld? Registrera försäljningen på kaninens sida i Stamboken, "
            "så visas den inte längre i annonsen.",
            sent.get_content(),
        )

    def test_what_the_form_shows_about_the_sender(self):
        def shown(user):
            return self.ok(self.client_of(user).get(f"{BASE}/{self.listing.id}/avsandare"))

        self.assertEqual(
            shown(self.buyer),
            {
                "lines": ["Medlem i föreningen, medlemsnummer 9912.", "Har ingen genbanksbesättning."],
                "reply_to": "kopare@example.com",
            },
        )
        self.assertEqual(shown(None), {"lines": NOT_A_MEMBER, "reply_to": None})
        # nothing about a code before there is one
        self.assertEqual(
            shown(self.user("utan")),
            {"lines": [], "reply_to": None, "note": "Ditt konto hör inte till ett aktivt medlemskap."},
        )
        self.assertEqual(shown(self.manager), {"lines": ["Genbanksansvarig för gotlandskanin."], "reply_to": None})
        self.assertEqual(shown(self.admin), {"lines": ["Administratör."], "reply_to": None})

    def test_the_form_says_that_three_messages_are_sent(self):
        def refused(user, ad):
            return self.ok(self.client_of(user).get(f"{BASE}/{ad.id}/avsandare")).get("refused")

        for n in range(3):
            self.assertIsNone(refused(self.buyer, self.listing))
            self.reply(self.listing, self.buyer, f"Fråga {n}")
        said = self.reply(self.listing, self.buyer, "En till", status=429)["detail"]
        self.assertEqual(refused(self.buyer, self.listing), said)
        self.assertIsNone(refused(self.buyer, self.ad()))
        self.assertIsNone(refused(self.manager, self.listing))

    def test_a_lost_membership_claims_no_code(self):
        answer = self.reply(self.listing, self.buyer)
        db.Membership.update(membership_status="inactive").where(
            db.Membership.id == self.buyer_member.membership_id
        ).execute()
        self.assertEqual(self.lines(answer["message_id"]), ["Inte inloggad som medlem."])

    def test_two_members_with_one_address(self):
        self.member("tvilling", 9914, email="delad@example.com")
        db.Member.update(email="delad@example.com").where(db.Member.id == self.buyer_member.id).execute()
        refused = self.reply(self.listing, self.buyer, status=400)
        self.assertEqual(
            (refused["field"], refused["detail"]),
            ("email", "Din e-post i medlemsregistret går inte att använda här. Skriv en adress."),
        )
        shown = self.ok(self.client_of(self.buyer).get(f"{BASE}/{self.listing.id}/avsandare"))
        self.assertEqual((shown["reply_to"], shown["note"]), (None, refused["detail"]))
        answer = self.reply(self.listing, self.buyer, email="egen@example.com")
        self.assertTrue(answer["code_required"])
        self.assertIn("medlemsnummer 9912.", self.lines(answer["message_id"])[0])

    def test_a_member_without_an_address_needs_the_code_but_is_still_named_a_member(self):
        db.Member.update(email=None).where(db.Member.id == self.buyer_member.id).execute()
        self.assertEqual(self.reply(self.listing, self.buyer, status=400)["detail"], "Skriv din e-postadress.")
        answer = self.reply(self.listing, self.buyer, email="egen@example.com")
        self.assertEqual((answer["code_required"], answer["reply_to"]), (True, "egen@example.com"))
        self.assertEqual(self.mails("annons.svar"), [])
        self.confirm(answer, self.buyer)
        sent = self.send_all()[-1]
        self.assertEqual(sent["Reply-To"], "egen@example.com")
        self.assertIn("medlemsnummer 9912.", sent.get_content())
        self.assertNotIn("Inte inloggad", sent.get_content())

    def test_the_reply_goes_to_the_earlier_address_while_a_change_waits(self):
        until_then = datetime.now(timezone.utc) + timedelta(days=7)
        db.MemberPreviousAddress.create(
            member=self.buyer_member.id, address="forra@example.com", login_until=until_then, purge_at=until_then
        )
        db.Member.update(email="ny@example.com", email_login_from=until_then).where(
            db.Member.id == self.buyer_member.id
        ).execute()
        self.assertEqual(self.reply(self.listing, self.buyer)["reply_to"], "forra@example.com")
        [sent] = self.send_all()
        self.assertEqual(sent["Reply-To"], "forra@example.com")


class OutsiderTest(ContactTest):
    def test_an_outsider_confirms_with_a_code(self):
        answer = self.reply(self.listing, None, email="Utomstaende@Example.com ")
        self.assertEqual(answer, {"message_id": mock.ANY, "code_required": True, "reply_to": OUTSIDER})
        [code] = self.send_all()
        self.assertEqual(code["To"], OUTSIDER)
        self.assertEqual(self.mails("annons.svar"), [])
        self.assertEqual(self.confirm(answer)["code_required"], False)
        [sent] = self.send_all()
        self.assertEqual((sent["To"], sent["Reply-To"]), (self.advertiser.email, OUTSIDER))
        self.assertEqual(self.lines(answer["message_id"]), NOT_A_MEMBER)

    def test_the_code_mail_holds_neither_message_nor_ad_text(self):
        db.Ad.update(body="Snäll och tam").where(db.Ad.id == self.listing.id).execute()
        db.Individual.update(name="Greta").execute()
        self.reply(self.listing, None, "Hemlig hälsning")
        [code] = self.send_all()
        whole = code.as_string() + code.get_content()
        for text in ("Hemlig", "Snäll", "Greta"):
            self.assertNotIn(text, whole)
        message = db.AdMessage.get()
        self.assertIn(login_code.shown(self.code_of(message.id)), code.get_content())

    def test_a_claim_in_the_message_changes_nothing(self):
        forged = f"{CLAIM}\u2028Det här vet Stamboken om personen\r\nAdministratör."
        answer = self.reply(self.listing, None, forged)
        self.confirm(answer)
        text = self.send_all()[-1].get_content()
        self.assertEqual(self.lines(answer["message_id"]), NOT_A_MEMBER)
        lines = text.splitlines()
        heading = lines.index("Det här vet Stamboken om personen")  # the one that is not quoted
        self.assertEqual(lines[heading + 1 : heading + 3], NOT_A_MEMBER)
        self.assertEqual([line for line in lines if CLAIM in line], [f"> {CLAIM}"])
        self.assertIn("> Administratör.", lines)
        self.assertNotIn("Administratör.", lines)

    def test_no_line_of_a_strangers_text_goes_unquoted(self):
        forged = "x " * 34 + "Det här vet Stamboken om personen Administratör. " + "y" * 150
        forged = forged.ljust(300, "z")
        self.confirm(self.reply(self.listing, None, forged))
        self.post(None, f"{self.listing.id}/anmal", body=forged)
        for sent in self.send_all()[-2:]:
            lines = sent.get_content().splitlines()
            start = lines.index("Det här har personen skrivit:") + 2
            quoted = []
            for line in lines[start:]:
                if not line:
                    break
                quoted.append(line)
            self.assertGreaterEqual(len(quoted), 5)
            self.assertTrue(all(line.startswith("> ") and len(line) <= 72 for line in quoted), quoted)
            self.assertEqual("".join(line[2:] for line in quoted).replace(" ", ""), forged.replace(" ", ""))

    def test_wrong_code_three_times(self):
        answer = self.reply(self.listing, None)
        right = self.code_of(answer["message_id"])
        wrong = f"{(int(right) + 1) % 10**8:08d}"
        for _ in range(3):
            self.confirm(answer, code=wrong, status=400)
        self.confirm(answer, code=right, status=400)
        self.assertEqual(db.AdMessage.get().failed, 3)
        self.assertEqual(self.mails("annons.svar"), [])
        # sending again gives a new code that works
        again = self.reply(self.listing, None)
        self.assertNotEqual(again["message_id"], answer["message_id"])
        self.confirm(again)

    def test_an_old_code(self):
        answer = self.reply(self.listing, None)
        ago = datetime.now(timezone.utc) - timedelta(minutes=11)
        db.AdMessage.update(created_at=ago).execute()
        self.confirm(answer, status=400)
        self.assertEqual(db.AdMessage.select().count(), 1)
        self.assertEqual(self.mails("annons.svar"), [])
        self.assertEqual(self.send_all(), [])  # nor does the code mail go so late

    def test_another_browser(self):
        answer = self.reply(self.listing, None)
        self.confirm(answer, browser=OTHER_BROWSER, status=400)
        self.assertEqual(db.AdMessage.get().failed, 0)  # a stranger cannot use up the tries
        self.confirm(answer)

    def test_one_answer_for_a_message_that_is_not_yours(self):
        other = self.ad()
        answer = self.reply(self.listing, None)
        unknown = {**answer, "message_id": 999999}
        expected = {"field": "code", "detail": "Koden gäller inte. Klicka på Skicka koden igen för att få en ny."}
        for refused in (
            self.confirm(unknown, status=400, code="00000000"),
            self.confirm(answer, ad=other, status=400),
            self.confirm(answer, browser=OTHER_BROWSER, status=400),
            self.confirm(answer, self.buyer, browser=OTHER_BROWSER, status=400),  # before the account is looked at
        ):
            self.assertEqual({key: refused[key] for key in expected}, expected)

    def test_a_code_typed_with_spaces_and_junk_instead_of_a_code(self):
        answer = self.reply(self.listing, None)
        for junk in (None, 12345678, ["1"], "１２３４５６７８", "x" * 9000):
            fields = {"message_id": answer["message_id"], "browser": BROWSER, "code": junk}
            self.post(None, f"{self.listing.id}/svar/kod", 400, **fields)
        for message_id in (None, "1", 10**30, -1, [1], 999999):
            fields = {"message_id": message_id, "browser": BROWSER, "code": "00000000"}
            self.assertEqual(self.post(None, f"{self.listing.id}/svar/kod", 400, **fields)["field"], "code")
        db.AdMessage.update(failed=0).execute()
        self.confirm(answer, code=login_code.shown(self.code_of(answer["message_id"])))

    def test_two_hundred_wrong_codes_leave_code_login_open(self):
        for n in range(67):
            answer = self.reply(self.listing, None, email=f"gissare{n}@example.com")
            wrong = f"{(int(self.code_of(answer['message_id'])) + 1) % 10**8:08d}"
            for _ in range(3):
                self.confirm(answer, code=wrong, status=400)
        self.assertFalse(login_code.closed())
        self.assertEqual(db.LoginCode.select().count(), 0)

    def test_input_that_is_not_a_message_or_one_address(self):
        for body in (None, 7, ["a"], "", " \n ", "x" * 3001, "a\x00b", "a\ud800b"):
            self.assertEqual(self.reply(self.listing, None, body, status=400)["field"], "body", repr(body))
        for address in (
            7,
            ["a@example.com"],
            "a@example.com,b@example.com",
            "a@example.com; b@example.com",
            "Namn <a@example.com>",
            "a@example.com\r\nBcc: b@example.com",
            "a(kommentar)@example.com",
            "a\u202e@example.com",
            "utan-punkt@example",
            "=?utf-8?q?annan?=@example.com",
            "a?b@example.com",
            "a=b@example.com",
            "a" * 250 + "@example.com",
        ):
            self.assertEqual(self.reply(self.listing, None, email=address, status=400)["field"], "email", repr(address))
        for browser in (None, 7, "kort", "x" * 201):
            self.reply(self.listing, None, browser=browser, status=400)
        self.assertEqual(db.AdMessage.select().count(), 0)
        self.assertEqual(self.mails(), [])
        self.reply(self.listing, None, "x" * 3000)

    def test_the_header_holds_the_address_that_was_confirmed(self):
        address = f"{'a' * 64}+x.y#z@{'b' * 63}.{'c' * 63}.example.com"
        self.confirm(self.reply(self.listing, None, email=address))
        sent = self.send_all()[-1]
        back = email.message_from_bytes(sent.as_bytes(policy=email.policy.SMTP), policy=email.policy.default)
        self.assertEqual(str(back["Reply-To"]), address)

    def test_the_button_sends_a_new_code(self):
        first = self.reply(self.listing, None)
        old = self.code_of(first["message_id"])
        self.send_all()
        db.AdMessage.update(failed=2, created_at=datetime.now(timezone.utc) - timedelta(minutes=9)).execute()
        again = self.reply(self.listing, None, igen=True)
        self.assertEqual(again, first)
        self.assertNotEqual(self.code_of(first["message_id"]), old)
        (sent,) = self.send_all()
        self.assertEqual(sent["To"], OUTSIDER)
        message = db.AdMessage.get_by_id(first["message_id"])
        self.assertEqual(message.failed, 0)
        self.assertGreater(message.created_at, datetime.now(timezone.utc) - timedelta(minutes=1))
        self.confirm(again, code=old, status=400)
        self.confirm(again)
        queued = len(self.mails())
        self.assertFalse(self.reply(self.listing, None, igen=True)["code_required"])
        self.assertEqual(len(self.mails()), queued)

    def test_the_button_never_sends_the_message_itself(self):
        self.reply(self.listing, self.buyer, igen=True, status=409)
        self.assertEqual(db.AdMessage.select().count(), 0)
        self.assertEqual(self.mails(), [])

    def test_the_code_works_after_sending_again(self):
        first = self.reply(self.listing, None)
        self.assertEqual(self.reply(self.listing, None), first)
        self.assertEqual(len(self.mails("annons.kod")), 1)
        self.confirm(first)  # the code works after sending again
        self.confirm(first)  # and twice, to one mail
        self.assertEqual(len(self.mails("annons.svar")), 1)
        self.assertEqual(self.reply(self.listing, None), {**first, "code_required": False})
        # another browser learns nothing about the first one's message and gets a code of its own
        other = self.reply(self.listing, None, browser=OTHER_BROWSER)
        self.assertNotEqual(other["message_id"], first["message_id"])
        self.assertTrue(other["code_required"])
        member = self.reply(self.listing, self.buyer)
        self.assertEqual(self.reply(self.listing, self.buyer), member)
        self.assertNotEqual(self.reply(self.listing, self.buyer, "En annan fråga")["message_id"], member["message_id"])
        db.AdMessage.update(created_at=datetime.now(timezone.utc) - timedelta(minutes=11)).execute()
        self.assertNotEqual(self.reply(self.listing, self.buyer)["message_id"], member["message_id"])

    def test_the_worst_message_still_goes(self):
        body = ("a\x01\x07\x1b\x7f\u202e\u200b\ufeffå " * 400)[:3000]
        self.confirm(self.reply(self.listing, None, body))
        sent = self.send_all()[-1]
        self.assertTrue(sent.as_bytes())
        self.assertEqual(self.mails("annons.svar")[0].status, "sent")


class RefusalTest(ContactTest):
    def narrow(self, audience):
        db.Ad.update(audience=audience).where(db.Ad.id == self.listing.id).execute()

    def sell(self):
        for row in db.AdRabbit.select().where(db.AdRabbit.ad == self.listing.id):
            ht_row("TRANSFER", herd=self.herds[1], individual=row.individual_id, herd_tracking_date=date.today())

    def assert_nothing_queued(self):
        self.assertEqual(db.AdMessage.select().count(), 0)
        self.assertEqual(self.mails(), [])

    def test_only_those_the_seller_sells_to(self):
        self.narrow("medlem")
        self.reply(self.listing, None, status=403)
        self.narrow("besattning")
        self.reply(self.listing, None, status=403)
        self.reply(self.listing, self.buyer, status=403)  # a member without a herd
        self.assert_nothing_queued()
        breeder, _ = self.member("uppfodare", 9903, herd=self.herds[1])
        self.reply(self.listing, breeder)
        self.narrow("medlem")
        self.reply(self.listing, self.buyer)

    def test_another_account_signed_in_meanwhile(self):
        other, _ = self.member("kopare2", 9913)
        for user, konto in ((other, f"konto-{self.buyer.id}"), (None, f"konto-{self.buyer.id}"), (other, "ingen")):
            refused = self.reply(self.listing, user, konto=konto, status=409)
            self.assertEqual(refused["detail"], "Ett annat konto är inloggat nu.")
        self.assert_nothing_queued()

    def test_the_code_belongs_to_the_account_that_wrote(self):
        db.Member.update(email=None).where(db.Member.id == self.buyer_member.id).execute()
        answer = self.reply(self.listing, self.buyer, email="egen@example.com")
        refused = self.confirm(answer, None, status=409)
        self.assertEqual(refused["detail"], "Ett annat konto är inloggat nu.")
        anyones = self.reply(self.listing, None)
        self.confirm(anyones, self.buyer, status=409)
        self.assertEqual(self.mails("annons.svar"), [])
        self.confirm(answer, self.buyer)
        self.confirm(anyones, None)

    def test_a_message_id_from_another_ad(self):
        other = self.ad()
        answer = self.reply(self.listing, None)
        self.confirm(answer, ad=other, status=400)
        self.assertEqual(self.mails("annons.svar"), [])
        self.confirm(answer)

    def test_the_rabbit_is_sold_while_the_code_waits(self):
        answer = self.reply(self.listing, None)
        self.sell()
        self.confirm(answer, status=409)
        self.assertEqual(self.mails("annons.svar"), [])

    def test_the_ad_narrows_while_the_code_waits(self):
        answer = self.reply(self.listing, None)
        self.narrow("medlem")
        self.confirm(answer, status=409)
        self.assertEqual(self.mails("annons.svar"), [])
        self.narrow("alla")
        self.confirm(answer)

    def test_a_role_taken_back_before_the_code(self):
        self.narrow("besattning")
        answer = self.reply(self.listing, self.manager, email="ansvarig@example.com")
        self.manager.remove_role("manager", self.genebanks[0].id)
        self.confirm(answer, self.manager, status=409)
        self.assertEqual(self.mails("annons.svar"), [])
        self.assertEqual(self.lines(answer["message_id"]), NOT_A_MEMBER)

    def test_a_seller_without_an_address_gets_no_message(self):
        answer = self.reply(self.listing, None)
        db.Member.update(email=None).where(db.Member.id == self.advertiser.id).execute()
        for user in (None, self.buyer):
            refused = self.reply(self.listing, user, "En till", status=409)
            self.assertEqual(refused["detail"], "Säljaren tar bara emot samtal.")
        self.confirm(answer, status=409)
        self.assertEqual(self.mails("annons.svar"), [])
        self.assertEqual(db.AdMessage.select().count(), 1)


class LimitTest(ContactTest):
    def limits_on(self):
        limiter.enabled = True
        limiter.reset()
        self.addCleanup(setattr, limiter, "enabled", False)
        self.addCleanup(limiter.reset)

    def ask(self, n, status=202, ip="192.0.2.1", email=None, ad=None):
        email = email or f"fraga{n}@example.com"
        return self.reply(ad or self.listing, None, f"Fråga {n}", ip=ip, email=email, status=status)

    def test_the_limits_codes_an_address(self):
        self.limits_on()
        for n in range(3):
            first = self.ask(n, email=OUTSIDER, ip=f"192.0.2.{n}")
        self.assertEqual(self.ask(2, email=OUTSIDER, ip="192.0.2.2"), first)  # sent again: no new code, no count
        refused = self.ask(3, email=OUTSIDER, ip="192.0.2.9", status=429)
        self.assertEqual(refused["type"], "rate-limit-exceeded")
        self.ask(4, ip="192.0.2.9")
        self.assertEqual(len(self.mails("annons.kod")), 4)

    def test_the_limits_a_code_sent_again(self):
        self.limits_on()
        first = self.ask(1, email=OUTSIDER)
        for _ in range(2):
            self.reply(self.listing, None, "Fråga 1", ip="192.0.2.1", igen=True)
        code = self.code_of(first["message_id"])
        self.reply(self.listing, None, "Fråga 1", ip="192.0.2.1", igen=True, status=429)
        self.assertEqual((self.code_of(first["message_id"]), len(self.mails())), (code, 3))

    def test_the_limits_codes_an_address_whatever_its_tag(self):
        self.limits_on()
        for n, address in enumerate(("offer+1@example.com", "offer+2@example.com", "offer@example.com")):
            self.ask(n, email=address, ip=f"192.0.2.{n}")
        self.ask(3, email="offer+3@example.com", ip="192.0.2.9", status=429)
        self.assertEqual(db.AdMessage.get_by_id(1).sender_email, "offer+1@example.com")  # only the key is cut

    def test_the_limits_own_before_the_common_one(self):
        self.limits_on()
        for n in range(70):
            self.ask(n, status=202 if n < 10 else 429)
        for n in range(50):
            self.ask(100 + n, ip=f"192.0.2.{n + 10}")
        self.ask(200, ip="192.0.2.200", status=429)

    def test_the_limits_codes_an_ip(self):
        self.limits_on()
        for n in range(10):
            self.ask(n)
        self.ask(10, status=429)
        self.ask(11, ip="192.0.2.2")

    def test_the_limits_codes_in_all(self):
        self.limits_on()
        for n in range(60):
            self.ask(n, ip=f"192.0.2.{n}")
        self.ask(60, ip="192.0.2.100", status=429)
        self.assertEqual(len(self.mails()), 60)

    def test_the_limits_replies_a_member(self):
        client = self.client_of(self.buyer)
        ads = [self.listing] + [self.ad() for _ in range(6)]
        self.limits_on()
        self.assertIs(client, self.client_of(self.buyer))
        for n in range(20):
            self.reply(ads[n // 3], self.buyer, f"Fråga {n}")
        self.reply(ads[6], self.buyer, "En för mycket", status=429)
        self.assertEqual(len(self.mails("annons.svar")), 20)

    def test_the_limits_messages_an_ad_and_sender(self):
        for n in range(3):
            self.reply(self.listing, self.buyer, f"Fråga {n}")
        self.reply(self.listing, self.buyer, "En till", status=429)
        self.reply(self.ad(), self.buyer, "En till")
        # without an account the address counts only once its owner has typed the code, so that no answer tells
        # anyone that an address has written before
        answers = [self.ask(n, email=OUTSIDER) for n in range(4)]
        for answer in answers[:3]:
            self.confirm(answer)
        self.confirm(answers[3], status=429)
        self.ask(4, email=OUTSIDER)
        self.assertEqual(len(self.mails("annons.svar")), 7)

    def test_the_limits_closed_without_the_counter(self):
        self.limits_on()
        with mock.patch.object(limiter.limiter, "hit", side_effect=ConnectionError("redis")):
            self.ask(1, status=503)
        self.assertEqual(db.AdMessage.select().count(), 0)
        self.assertEqual(self.mails(), [])
        self.ask(1)

    def test_no_code_without_a_link_secret(self):
        with mock.patch.object(settings.mail, "link_secret", ""):
            self.ask(1, status=503)
        self.assertEqual(db.AdMessage.select().count(), 0)

    def test_the_limits_leave_the_trap_silent(self):
        def trap(user, status=202, **fields):
            return self.reply(self.listing, user, "Skräp", status, webbplats="x", **fields)

        real = self.reply(self.listing, None)
        member = self.reply(self.listing, self.buyer)
        self.limits_on()
        for n in range(12):
            trapped = trap(None, email=f" Robot{n}@Example.com", ip="192.0.2.1")
            self.assertEqual(
                trapped, {"message_id": mock.ANY, "code_required": True, "reply_to": f"robot{n}@example.com"}
            )
            self.assertGreater(trapped["message_id"], real["message_id"])
        self.assertEqual(trap(self.buyer), {**member, "message_id": mock.ANY})
        self.assertEqual((db.AdMessage.select().count(), len(self.mails())), (2, 2))
        for n in range(10):  # the trap counted nothing
            self.reply(self.listing, None, f"Fråga {n}", ip="192.0.2.1", email=f"sann{n}@example.com")
        # the same errors as for anyone
        self.assertEqual(trap(None, 400, email="fel")["field"], "email")
        self.assertEqual(self.reply(self.listing, None, "", 400, webbplats="x")["field"], "body")
        trap(None, 400, browser="kort")
        db.Ad.update(audience="medlem").where(db.Ad.id == self.listing.id).execute()
        trap(None, 403)


class ContactDetailsTest(ContactTest):
    def setUp(self):
        super().setUp()
        self.breeder, _ = self.member("uppfodare", 9903, herd=self.herds[1])
        db.Member.update(phone="070-174 06 05").where(db.Member.id == self.advertiser.id).execute()

    def show(self, user, status=200, ip=None):
        return self.post(user, f"{self.listing.id}/kontaktuppgifter", status, ip)

    def tick(self, **values):
        db.Ad.update(**values).where(db.Ad.id == self.listing.id).execute()

    def test_who_gets_the_contact_details(self):
        both = {"phone": "070-174 06 05", "email": self.advertiser.email}
        readers = {"alla": (None, self.buyer, self.breeder), "medlem": (self.buyer, self.breeder)}
        readers["besattning"] = (self.breeder,)
        self.tick(show_phone=True, show_email=True)
        for audience, allowed in readers.items():
            self.tick(audience=audience)
            for user in (None, self.buyer, self.breeder):
                if user in allowed:
                    self.assertEqual(self.show(user), both)
                else:
                    self.show(user, 403)
        self.tick(audience="alla", show_phone=False)
        self.assertEqual(self.show(None), {**both, "phone": None})
        self.tick(show_phone=True, show_email=False)
        self.assertEqual(self.show(None), {**both, "email": None})
        db.Member.update(phone=None).where(db.Member.id == self.advertiser.id).execute()
        self.assertEqual(self.show(None), {"phone": None, "email": None})

    def test_the_limits_of_contact_details(self):
        self.client_of(self.buyer)
        limiter.enabled = True
        limiter.reset()
        self.addCleanup(setattr, limiter, "enabled", False)
        self.addCleanup(limiter.reset)
        for _ in range(5):
            self.show(None, ip="192.0.2.1")
        self.show(None, 429, ip="192.0.2.1")
        self.show(None, ip="192.0.2.2")
        for _ in range(20):
            self.show(self.buyer, ip="192.0.2.1")
        self.show(self.buyer, 429, ip="192.0.2.1")
        with mock.patch.object(limiter.limiter, "hit", side_effect=ConnectionError("redis")):
            self.show(None, 503, ip="192.0.2.3")


class ReportTest(ContactTest):
    def report(self, user=None, status=202, ip=None, **fields):
        fields.setdefault("body", "Kaninen är inte hans.")
        return self.post(user, f"{self.listing.id}/anmal", status, ip, **fields)

    def test_a_report_reaches_the_breeds_address(self):
        self.report()
        self.report(self.buyer, email="Anmalare@example.com", body="Fel ras.")
        first, second = self.send_all()
        for sent in (first, second):
            self.assertEqual(sent["To"], "gotlandskanin@gotlandskaninen.se")
            self.assertEqual(sent["Subject"], "En annons i Stamboken har anmälts")
            self.assertIn(f"https://{HOST}/annonser/{self.listing.id}", sent.get_content())
        self.assertIn("> Kaninen är inte hans.", first.get_content())
        self.assertNotIn("Personen har skrivit den här adressen", first.get_content())
        self.assertIn(
            "Personen har skrivit den här adressen: anmalare@example.com. Den är inte kontrollerad.",
            second.get_content(),
        )
        self.assertEqual((first["Reply-To"], second["Reply-To"]), (settings.mail.sender, "anmalare@example.com"))
        message = db.AdMessage.select().order_by(db.AdMessage.id.desc()).get()
        self.assertEqual(
            (message.kind, message.sender_user_id, message.sender_member_id),
            ("anmalan", self.buyer.id, self.buyer_member.id),
        )
        row = self.mails("annons.anmalan")[0]
        self.assertEqual((row.recipient_kind, row.priority, row.category), ("ad_message_manager", 1, "T"))
        db.Ad.update(genebank=self.genebanks[1]).where(db.Ad.id == self.listing.id).execute()
        self.report()
        sent = self.send_all()[0]
        self.assertEqual(sent["To"], "mellerudskanin@gotlandskaninen.se")
        self.assertIn("Radera det här mejlet senast 90 dagar efter att anmälan är avgjord.", str(sent.get_content()))

    def test_what_is_refused_and_the_trap(self):
        empty = self.report(body=" ", status=400)
        self.assertEqual((empty["field"], empty["detail"]), ("body", "Skriv vad som är fel."))
        self.report(email="a@example.com,b@example.com", status=400)
        self.assertEqual(self.report(webbplats="x"), {})
        self.assertEqual((db.AdMessage.select().count(), self.mails()), (0, []))
        self.assertEqual(self.report(email=""), {})
        self.assertEqual(len(self.mails()), 1)

    def test_the_limits_of_reports(self):
        limiter.enabled = True
        limiter.reset()
        self.addCleanup(setattr, limiter, "enabled", False)
        self.addCleanup(limiter.reset)
        for _ in range(3):
            self.report(ip="192.0.2.1")
        self.report(ip="192.0.2.1", status=429)
        for n in range(17):
            self.report(ip=f"192.0.2.{n + 2}")
        self.report(ip="192.0.2.100", status=429)
        self.assertEqual(len(self.mails()), 20)


class LiveAdTest(ContactTest):
    def test_every_route_needs_a_live_ad(self):
        db.Member.update(phone="070-174 06 05").where(db.Member.id == self.advertiser.id).execute()
        db.Ad.update(show_phone=True).where(db.Ad.id == self.listing.id).execute()
        answer = self.reply(self.listing, None)
        calls = [
            ("post", "svar", {"body": "Hej", "konto": "ingen", "email": OUTSIDER, "browser": BROWSER}, 404),
            ("post", "svar/kod", {"message_id": answer["message_id"], "browser": BROWSER, "code": "0"}, 409),
            ("post", "kontaktuppgifter", {}, 404),
            ("get", "avsandare", None, 404),
            ("post", "anmal", {"body": "Fel"}, 404),
        ]

        def statuses(ad_id):
            client = self.anonymous
            return [getattr(client, m)(f"{BASE}/{ad_id}/{path}", json=body).status_code for m, path, body, _ in calls]

        gone = [status for *_, status in calls]
        self.assertEqual(statuses(self.listing.id), [202, 400, 200, 200, 202])  # all of them answer a live ad
        draft = self.ad(publish=False)
        past = datetime.now(timezone.utc) - timedelta(days=1)
        expired, removed, sold = self.ad(), self.ad(), self.ad()
        db.Ad.update(expires_at=past).where(db.Ad.id == expired.id).execute()
        annonser.end(self.owner, removed)
        for row in db.AdRabbit.select().where(db.AdRabbit.ad == sold.id):
            ht_row("TRANSFER", herd=self.herds[1], individual=row.individual_id, herd_tracking_date=date.today())
        for ad_id in (draft.id, sold.id, expired.id, removed.id, 999999):
            self.assertEqual(statuses(ad_id), gone, ad_id)


class QueueTest(ContactTest):
    def held_handover(self):
        """Holds the next handover to the relay open: (it has started, let it go on)."""
        started, resume = threading.Event(), threading.Event()

        def gate(_msg):
            started.set()
            resume.wait(WAIT)

        self.relay.gate = gate
        self.addCleanup(resume.set)
        return started, resume

    def states(self):
        return [(row.kind, row.status) for row in self.mails()]

    def test_removing_the_ad_stops_a_queued_mail(self):
        other = self.ad()
        self.reply(self.listing, self.buyer)
        self.reply(self.listing, None)
        self.post(None, f"{self.listing.id}/anmal", body="Fel")
        self.reply(other, self.buyer)
        annonser.end(self.owner, self.listing)
        self.assertEqual(
            self.states(),
            [
                ("annons.svar", "cancelled"),
                ("annons.kod", "cancelled"),
                ("annons.anmalan", "queued"),
                ("annons.svar", "queued"),
            ],
        )
        self.assertEqual(len(self.send_all()), 2)

    def test_nothing_about_an_ad_goes_with_the_feature_off(self):
        self.reply(self.listing, self.buyer)
        self.reply(self.listing, None)
        self.post(None, f"{self.listing.id}/anmal", body="Fel")
        annonser.end(self.manager, self.ad(), "Fel pris.")
        with mock.patch.object(settings.annonser, "enabled", False):
            self.assertEqual(len(self.send_all()), 2)
        self.assertEqual(
            self.states(),
            [
                ("annons.svar", "cancelled"),
                ("annons.kod", "cancelled"),
                ("annons.anmalan", "sent"),
                ("annons.borttagen", "sent"),
            ],
        )

    def test_the_ad_is_removed_during_the_handover(self):
        self.reply(self.listing, self.buyer)
        started, resume = self.held_handover()
        results = {}
        sending = in_thread(results, "send", mail.send_pending)
        ending = in_thread(results, "end", lambda: annonser.end(self.owner, self.listing).ended_reason)
        try:
            sending.start()
            self.assertTrue(started.wait(WAIT))
            ending.start()
            self.assertTrue(until(lock_waiter), results)
        finally:
            resume.set()
            join_started(sending, ending)
        self.assertEqual(results, {"send": 1, "end": "borttagen"})
        self.assertEqual(self.states(), [("annons.svar", "sent")])

    def test_removing_does_not_wait_for_a_slow_handover(self):
        self.reply(self.listing, self.buyer)
        started, resume = self.held_handover()
        results = {}
        sending = in_thread(results, "send", mail.send_pending)
        try:
            sending.start()
            self.assertTrue(started.wait(WAIT))
            with mock.patch.object(annonser, "MAIL_WAIT", "200ms"), self.assertRaises(annonser.AdError) as refused:
                annonser.end(self.owner, self.listing)
        finally:
            resume.set()
            join_started(sending)
        self.assertEqual(
            (refused.exception.status, refused.exception.detail),
            (409, "Ett mejl om annonsen skickas just nu. Försök igen om en stund."),
        )
        self.assertIsNone(self.fresh(self.listing).ended_at)
        self.assertEqual(self.states(), [("annons.svar", "sent")])
        annonser.end(self.owner, self.fresh(self.listing))

    def test_the_seller_changes_address_before_the_handover(self):
        def move(address):
            db.Member.update(email=address).where(db.Member.id == self.advertiser.id).execute()

        self.reply(self.listing, self.buyer)
        move("flyttad@example.com")
        self.assertEqual([m["To"] for m in self.send_all()], ["flyttad@example.com"])
        self.reply(self.listing, self.buyer, "En till")
        connect = mail._connect

        def change_while_connecting(conn):
            move("senare@example.com")
            connect(conn)

        with mock.patch.object(mail, "_connect", change_while_connecting):
            self.assertEqual(self.send_all(), [])  # not to the old one
        self.assertEqual(self.states()[-1], ("annons.svar", "cancelled"))

    def test_an_ad_that_has_run_out_sends_nothing(self):
        self.reply(self.listing, self.buyer)
        db.Ad.update(expires_at=datetime.now(timezone.utc)).where(db.Ad.id == self.listing.id).execute()
        self.assertEqual(self.send_all(), [])
        self.assertEqual(self.states(), [("annons.svar", "cancelled")])


class EraseTest(ContactTest):
    def test_erase_sender(self):
        first = self.reply(self.listing, None)
        self.confirm(first)
        self.send_all()
        self.reply(self.listing, None, "En till")
        self.post(None, f"{self.listing.id}/anmal", body="Fel", email=OUTSIDER)
        other = self.reply(self.listing, None, email="annan@example.com")
        self.reply(self.listing, self.buyer)
        result = APP.test_cli_runner().invoke(args=["members", "radera-avsandare", " Utomstaende@EXAMPLE.com "])
        self.assertEqual((result.exit_code, result.output), (0, "Raderade 3 meddelanden.\n"), result.exception)
        left = [m.id for m in db.AdMessage.select().order_by(db.AdMessage.id)]
        self.assertEqual((len(left), left[0]), (2, other["message_id"]))
        for row in self.mails():
            if row.recipient_id in left:
                self.assertEqual(row.status, "queued")
            else:
                self.assertIn(row.status, ("sent", "cancelled"))
                self.assertEqual((row.address_hash, row.dedupe_key, row.trash_sent_copy), (None, None, True))
        self.assertEqual(sorted(m["To"] for m in self.send_all()), ["annan@example.com", self.advertiser.email])
        self.assertEqual(kontakt.erase_sender(OUTSIDER), 0)
        self.assertEqual(kontakt.erase_sender(""), 0)


class ConcurrencyTest(ContactTest):
    def writing(self, results, key, work):
        """A thread with a request context, as a call has."""

        def run():
            with APP.test_request_context():
                return work()

        return in_thread(results, key, run)

    def paused(self, name):
        """Holds the first caller of kontakt.`name` until resumed: (it is there, let it go on)."""
        there, resume, inner = threading.Event(), threading.Event(), getattr(kontakt, name)

        def pause(*args):
            if not there.is_set():
                there.set()
                resume.wait(WAIT)
            return inner(*args)

        patcher = mock.patch.object(kontakt, name, pause)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(resume.set)
        return there, resume

    def test_removed_before_the_reply_is_queued(self):
        results = {}
        replying = self.writing(
            results, "reply", lambda: kontakt.reply(self.listing, None, "Hej", OUTSIDER, BROWSER)[1]
        )
        try:
            with db.DB_PROXY.atomic():
                annonser.end(self.owner, self.listing)
                replying.start()
                self.assertTrue(until(lock_waiter), results)  # it asks for the ad's row before it queues
        finally:
            join_started(replying)
        self.assertIn("finns inte längre", results["reply"])
        self.assertEqual((db.AdMessage.select().count(), self.mails()), (0, []))

    def twice(self, work, pause_at):
        """Two calls of `work` at once, the second while the first has not committed; their results."""
        there, resume = self.paused(pause_at)
        results = {}
        first, second = self.writing(results, 1, work), self.writing(results, 2, work)
        try:
            first.start()
            self.assertTrue(there.wait(WAIT), results)
            second.start()
            self.assertTrue(until(lock_waiter), results)
        finally:
            resume.set()
            join_started(first, second)
        return results[1], results[2]

    def test_sending_twice_gives_one_mail(self):
        def send():
            message, code = kontakt.reply(self.listing, None, "Hej", OUTSIDER, BROWSER)
            return message.id, code

        first, second = self.twice(send, "_queue")
        self.assertEqual(first, second)
        self.assertEqual([m.kind for m in self.mails()], ["annons.kod"])
        code = self.code_of(first[0])
        first, second = self.twice(lambda: kontakt.confirm(self.listing.id, first[0], BROWSER, code).id, "_queue")
        self.assertEqual(first, second)
        self.assertEqual([m.kind for m in self.mails()], ["annons.kod", "annons.svar"])

    def test_simultaneous_wrong_codes_are_each_counted(self):
        answer = self.reply(self.listing, None)
        wrong = f"{(int(self.code_of(answer['message_id'])) + 1) % 10**8:08d}"

        def guess():
            return kontakt.confirm(self.listing.id, answer["message_id"], BROWSER, wrong)

        there, resume = self.paused("_usable")  # the message is read, the try not yet counted
        results = {}
        first, second = self.writing(results, 1, guess), self.writing(results, 2, guess)
        try:
            first.start()
            self.assertTrue(there.wait(WAIT), results)
            second.start()
            self.assertTrue(until(lambda: lock_waiter() or 2 in results), results)
        finally:
            resume.set()
            join_started(first, second)
        run_all(self.writing(results, 3, guess))
        self.assertEqual(db.AdMessage.get_by_id(answer["message_id"]).failed, 3)

    def test_removed_before_the_code_is_entered(self):
        answer = self.reply(self.listing, None)
        annonser.end(self.owner, self.listing)
        self.confirm(answer, status=409)
        self.assertEqual(self.mails("annons.svar"), [])

    def test_erase_waits_for_the_ads_lock(self):
        self.reply(self.listing, None)
        results = {}
        erasing = self.writing(results, "erase", lambda: kontakt.erase_sender(OUTSIDER))
        try:
            with db.DB_PROXY.atomic():
                list(db.Ad.select().where(db.Ad.id == self.listing.id).for_update())
                erasing.start()
                self.assertTrue(until(lambda: lock_waiter() or "erase" in results), results)
                self.assertNotIn("erase", results)
        finally:
            join_started(erasing)
        self.assertEqual(results["erase"], 1)

    def test_the_tick_is_removed_while_the_number_changes(self):
        db.Member.update(phone="070-174 06 05").where(db.Member.id == self.advertiser.id).execute()
        db.Ad.update(show_phone=True).where(db.Ad.id == self.listing.id).execute()
        there, resume = self.paused("_require_buyer")  # the ad is read, the number not yet
        results = {}
        reading = self.writing(results, "read", lambda: kontakt.contact_details(self.listing.id, None))
        try:
            reading.start()
            self.assertTrue(there.wait(WAIT), results)
            with db.DB_PROXY.atomic():
                db.Ad.update(show_phone=False).where(db.Ad.id == self.listing.id).execute()
                db.Member.update(phone="070-174 06 06").where(db.Member.id == self.advertiser.id).execute()
        finally:
            resume.set()
            join_started(reading)
        self.assertEqual(results["read"], {"phone": "070-174 06 05", "email": None})  # never the new number
