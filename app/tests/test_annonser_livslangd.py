"""
What happens to a rabbit ad with time (#60): the reminder and its link, the nightly purge, and the erasure of a member
or an account. Synthetic data only.

isort:skip_file
"""

import os
import re
import tempfile
import threading
from datetime import date, datetime, timedelta, timezone
from unittest import mock

import herdbook
import utils.annonser as annonser
import utils.annonser_kontakt as kontakt
import utils.cache_invalidation as ci
import utils.database as db
import utils.mail as mail
import utils.matrikel as matrikel
import utils.settings as settings
from utils.log_masking import mask_tokens

from tests.concurrency import in_thread, join_started, lock_waiter, until
from tests.test_annonser_api import BASE
from tests.test_annonser_kontakt import ContactTest
from tests.test_mail_queue import HOST

SELLER = "g1@example.invalid"
EARLIER = "forra@example.com"


def now():
    return datetime.now(timezone.utc)


class LifeTest(ContactTest):
    def set_ad(self, ad=None, **values):
        ad = ad or self.listing
        db.Ad.update(**values).where(db.Ad.id == ad.id).execute()
        return db.Ad.get_by_id(ad.id)

    def due(self, ad=None, days=5):
        """The ad's end date, `days` from now."""
        return self.set_ad(ad, expires_at=now() + timedelta(days=days))

    def token(self, ad=None, address=SELLER):
        ad = db.Ad.get_by_id((ad or self.listing).id)
        return mail.link_token(kontakt.link_purpose(ad, address), ad.id)

    def by_link(self, action, token, status=200):
        return self.ok(self.anonymous.post(f"{BASE}/lank/{action}", json={"token": token}), status)

    def sell(self, ad):
        for row in db.AdRabbit.select().where(db.AdRabbit.ad == ad.id):
            self.sold(row.individual_id)

    def sold(self, individual_id):
        from tests.ht_helpers import ht_row  # noqa: PLC0415

        ht_row("TRANSFER", herd=self.herds[1], individual=individual_id, herd_tracking_date=date.today())

    def change_address(self, new="ny@example.com"):
        """The seller's new address waits its seven days; the earlier one still counts."""
        db.MemberPreviousAddress.create(
            member=self.advertiser,
            address=SELLER,
            login_until=now() + timedelta(days=6),
            purge_at=now() + timedelta(days=30),
            created_by=self.admin,
        )
        db.Member.update(email=new, email_login_from=now() + timedelta(days=6)).where(
            db.Member.id == self.advertiser.id
        ).execute()

    def mailed_token(self, message):
        return re.search(rf"https://{HOST}/annonser/forlang#(\S+)", message.get_content()).group(1)


class ReminderTest(LifeTest):
    def test_the_link_is_masked_in_logs(self):
        self.due()
        token = self.token()
        masked = mask_tokens(f"https://{HOST}/annonser/forlang#{token}")
        self.assertNotIn(token.partition(".")[2], masked)

    def test_the_reminder_goes_once(self):
        later, draft = self.ad(), self.ad(publish=False)
        self.due(later, days=8)
        self.due()
        self.assertEqual(kontakt.remind(now()), 1)
        self.assertEqual(kontakt.remind(now()), 0)
        self.assertEqual(db.Ad.get_by_id(self.listing.id).updated_at, self.listing.updated_at)
        (row,) = self.mails()
        self.assertEqual(
            (row.kind, row.recipient_kind, row.recipient_id), ("annons.paminnelse", "member", self.advertiser.id)
        )
        (sent,) = self.send_all()
        self.assertEqual(sent["To"], SELLER)
        self.assertEqual(self.mailed_token(sent), self.token())
        self.assertIsNone(db.Ad.get_by_id(later.id).reminded_at)
        self.assertIsNone(db.Ad.get_by_id(draft.id).reminded_at)

    def test_no_reminder_when_the_rabbit_is_sold(self):
        other = self.ad()
        self.due()
        self.due(other)
        self.sell(self.listing)
        self.assertEqual(kontakt.remind(now()), 1)
        self.assertEqual([row.ref_id for row in self.mails()], [other.id])
        self.assertIsNone(db.Ad.get_by_id(self.listing.id).reminded_at)
        self.sell(other)  # sold after the reminder was queued
        self.assertEqual(self.send_all(), [])
        self.assertEqual([row.status for row in self.mails()], ["cancelled"])

    def test_extended_after_the_reminder_was_queued(self):
        self.due()
        kontakt.remind(now())
        annonser.extend(db.Ad.get_by_id(self.listing.id))
        self.assertEqual(self.send_all(), [])

    def test_switched_off_after_the_reminder_was_queued(self):
        self.due()
        kontakt.remind(now())
        with mock.patch.object(settings.annonser, "enabled", False):
            self.assertEqual(self.send_all(), [])

    def test_the_mails_name_the_rabbits_by_number(self):
        rabbits = self.rabbits(self.herds[0], 2)
        db.Individual.update(name="Greta").where(db.Individual.id == rabbits[0].id).execute()
        ad = self.due(self.ad(individuals=rabbits))
        kontakt.remind(now())
        self.post(self.manager, f"{ad.id}/avsluta", 200, note="Fel pris.")
        other = self.due(self.ad(individuals=self.rabbits(self.herds[0], 1)))
        kontakt.remind(now())
        self.post(self.manager, f"{self.listing.id}/avsluta", 200, note="Fel pris.")
        texts = [sent.get_content() for sent in self.send_all()]
        number = db.Individual.get(db.Individual.id == db.AdRabbit.get(db.AdRabbit.ad == other.id).individual_id).number
        self.assertTrue(any(f'"{number}" slutar' in text for text in texts), texts)
        self.assertTrue(any(f'"{rabbits[0].number} Greta och {rabbits[1].number}"' in text for text in texts), texts)

    def test_no_reminder_with_the_feature_off(self):
        self.due()
        with mock.patch.object(settings.annonser, "enabled", False):
            self.assertEqual(kontakt.remind(now()), 0)
        self.assertEqual(self.mails(), [])

    def test_one_bad_ad_does_not_stop_the_rest(self):
        other = self.ad()
        self.due()
        self.due(other)
        real = kontakt.is_live

        def fail_first(ad, at=None):
            if ad.id == self.listing.id:
                raise RuntimeError("Huvudmedlem")
            return real(ad, at)

        with mock.patch.object(kontakt, "is_live", fail_first), self.assertLogs(kontakt.logger) as logs:
            self.assertEqual(kontakt.remind(now()), 1)
        self.assertNotIn("Huvudmedlem", "\n".join(logs.output))

    def test_the_reminder_during_a_change_of_address(self):
        self.change_address()
        self.due()
        self.assertEqual(kontakt.remind(now()), 1)
        (sent,) = self.send_all()
        self.assertEqual(sent["To"], SELLER)
        self.by_link("forlang", self.mailed_token(sent))

    def test_a_second_period_gets_its_own_reminder(self):
        self.due()
        kontakt.remind(now())
        (first,) = self.send_all()
        self.by_link("forlang", self.mailed_token(first))
        self.assertIsNone(db.Ad.get_by_id(self.listing.id).reminded_at)
        self.due(days=6)
        self.assertEqual(kontakt.remind(now()), 1)
        (second,) = self.send_all()
        self.by_link("forlang", self.mailed_token(second))


class LinkTest(LifeTest):
    def together(self, *actions):
        """The calls with one token, all waiting for the ad's row when it is let go; how many succeeded."""
        token, results = self.token(), {}

        def call(action):
            return lambda: action(token) and "ok"

        threads = [in_thread(results, n, call(action)) for n, action in enumerate(actions)]
        with db.DB_PROXY.atomic():
            db.Ad.select().where(db.Ad.id == self.listing.id).for_update().get()
            for thread in threads:
                thread.start()
            self.assertTrue(until(lambda: self.waiting() == len(threads)), results)
        for thread in threads:
            thread.join(30)
        refused = [r for r in results.values() if r != "ok"]
        self.assertTrue(all("Länken gäller inte längre" in r for r in refused), results)
        return len(results) - len(refused)

    def waiting(self):
        db.DB_PROXY.execute_sql("SELECT pg_stat_clear_snapshot()")
        (count,) = db.DB_PROXY.execute_sql(
            "SELECT count(DISTINCT l.pid) FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid "
            "WHERE NOT l.granted AND a.datname = current_database()"
        ).fetchone()
        return count

    def test_the_link_used_twice_at_once(self):
        self.due()
        self.assertEqual(self.together(kontakt.link_extend, kontakt.link_extend), 1)
        self.due()
        self.assertEqual(self.together(kontakt.link_extend, kontakt.link_end), 1)

    def test_the_link_extends_once(self):
        self.due()
        token = self.token()
        answer = self.by_link("forlang", token)
        ad = db.Ad.get_by_id(self.listing.id)
        self.assertEqual(datetime.fromisoformat(answer["expires_at"]), ad.expires_at)
        self.assertGreater(ad.expires_at, now() + timedelta(days=89))
        self.by_link("forlang", token, 404)
        self.by_link("avsluta", token, 404)
        self.assertIsNone(db.Ad.get_by_id(ad.id).ended_at)

    def test_the_link_dies_with_the_address(self):
        self.due()
        token = self.token()
        self.by_link("visa", token)
        db.Member.update(email="annan@example.com").where(db.Member.id == self.advertiser.id).execute()
        for action in ("visa", "forlang", "avsluta"):
            self.by_link(action, token, 404)

    def test_the_link_dies_with_the_ad(self):
        self.due()
        token = self.token()
        self.assertEqual(self.by_link("avsluta", token), {"state": "borttagen"})
        ad = db.Ad.get_by_id(self.listing.id)
        self.assertEqual((ad.ended_reason, ad.ended_by_id), ("borttagen", None))
        for action in ("visa", "forlang", "avsluta"):
            self.by_link(action, token, 404)
        ad.delete_instance()
        self.by_link("visa", token, 404)

    def test_the_link_dies_after_30_days(self):
        ad = self.due()
        token = self.token()
        with db.DB_PROXY.atomic():
            self.assertIsNotNone(kontakt.link_ad(token, ad.expires_at + timedelta(days=29)))
            self.assertIsNone(kontakt.link_ad(token, ad.expires_at + timedelta(days=31)))
        self.due(days=-29)
        self.by_link("forlang", self.token())  # an ad that has run out can still be extended

    def test_a_token_that_is_not_one(self):
        self.due()
        for token in (None, 7, "", "x.y", f"{self.listing.id}.{'a' * 22}", "9999999999999999999.a", self.token() + "a"):
            self.by_link("visa", token, 404)

    def test_opening_the_link_changes_nothing(self):
        before = self.due()
        token = self.token()
        shown = self.by_link("visa", token)
        self.assertEqual(shown["id"], before.id)
        self.assertTrue(shown["may_extend"])
        self.assertIsNone(shown["reason"])
        self.assertEqual(shown["title"], annonser.own_title_of(before))
        after = db.Ad.get_by_id(before.id)
        for column in ("expires_at", "updated_at", "ended_at", "reminded_at"):
            self.assertEqual(getattr(after, column), getattr(before, column), column)
        with mock.patch.object(settings.annonser, "enabled", False):
            for action in ("visa", "forlang", "avsluta"):
                self.by_link(action, token, 404)
        self.by_link("forlang", token)

    def test_extending_when_the_rabbit_is_in_another_ad(self):
        rabbit = db.AdRabbit.get(db.AdRabbit.ad == self.listing.id).individual_id
        self.due(days=-1)
        self.ad(individuals=[rabbit])
        before = db.Ad.get_by_id(self.listing.id).expires_at
        self.by_link("forlang", self.token(), 409)
        self.assertEqual(db.Ad.get_by_id(self.listing.id).expires_at, before)

    def test_no_extension_offered_when_one_of_two_is_in_another_ad(self):
        first, second = self.rabbits(self.herds[0], 2)
        ad = self.ad(individuals=[first, second])
        self.due(ad, days=-1)
        self.ad(individuals=[first])
        self.due(ad)
        token = self.token(ad)
        shown = self.by_link("visa", token)
        self.assertFalse(shown["may_extend"])
        self.assertIn("finns redan i en annan annons", shown["reason"])
        self.assertEqual(self.by_link("forlang", token, 409)["detail"], shown["reason"])

    def test_no_extension_of_an_ad_that_could_not_be_published(self):
        self.due(days=-1)
        token = self.token()
        before = db.Ad.get_by_id(self.listing.id).expires_at
        rabbit = db.AdRabbit.get(db.AdRabbit.ad == self.listing.id).individual_id
        db.Individual.update(certificate=None, digital_certificate=None).where(db.Individual.id == rabbit).execute()
        shown = self.by_link("visa", token)
        self.assertFalse(shown["may_extend"])
        self.assertIn("saknar intyg", shown["reason"])
        self.by_link("forlang", token, 400)
        self.post(self.owner, f"{self.listing.id}/forlang", 400)
        self.assertEqual(db.Ad.get_by_id(self.listing.id).expires_at, before)

    def test_too_many_calls_of_a_link_answer_as_the_ads_do(self):
        with mock.patch.object(herdbook.limiter, "enabled", True):
            herdbook.limiter.reset()
            self.addCleanup(herdbook.limiter.reset)
            for _ in range(20):
                self.by_link("visa", "x", 404)
            refused = self.by_link("visa", "x", 429)
        self.assertEqual(refused["type"], "rate-limit-exceeded")
        self.assertEqual(refused["detail"], "Det har gjorts för många försök. Försök igen senare.")

    def test_no_extension_when_no_rabbit_applies(self):
        self.due()
        token = self.token()
        before = db.Ad.get_by_id(self.listing.id).expires_at
        self.sell(self.listing)
        self.assertFalse(self.by_link("visa", token)["may_extend"])
        refused = self.by_link("forlang", token, 409)
        self.assertIn("ingen kanin som kan säljas", refused["detail"])
        self.post(self.owner, f"{self.listing.id}/forlang", 409)
        self.assertEqual(db.Ad.get_by_id(self.listing.id).expires_at, before)
        self.by_link("avsluta", token)

    def test_the_link_of_someone_who_lost_the_right(self):
        self.due()
        token = self.token()
        db.Herd.update(membership=db.Membership.create()).where(db.Herd.id == self.herds[0].id).execute()
        self.assertFalse(self.by_link("visa", token)["may_extend"])
        self.by_link("forlang", token, 403)
        self.by_link("avsluta", token)


class CleanupTest(LifeTest):
    """What purge and the erasures leave of messages and their mails."""

    def message(self, ad=None, age=timedelta(0), confirmed=True, kind="svar", mails=("ad_message_seller",), **fields):
        """A message `age` old, with a sent mail of each recipient kind."""
        written = now() - age
        message = db.AdMessage.create(
            ad=ad or self.listing,
            kind=kind,
            body="Hej",
            created_at=written,
            confirmed_at=written if confirmed else None,
            **fields,
        )
        for recipient in mails:
            db.MailMessage.create(
                kind="annons.svar",
                params={"message_id": message.id},
                recipient_kind=recipient,
                recipient_id=message.id,
                status="sent",
                priority=1,
                category="T",
                address_hash="h",
                dedupe_key=f"{recipient}:{message.id}",
                next_attempt_at=written,
            )
        return message

    def forgotten(self, message_id):
        """The recipient kinds of the message's mails whose copy in Sent goes to the trash."""
        query = db.MailMessage.select().where(
            db.MailMessage.recipient_id == message_id,
            db.MailMessage.recipient_kind.startswith("ad_message"),
            db.MailMessage.trash_sent_copy,
        )
        return sorted(row.recipient_kind for row in query)

    def left(self, *rows):
        return [type(row).get_or_none(type(row).id == row.id) is not None for row in rows]


ALL_KINDS = ["ad_message_code", "ad_message_manager", "ad_message_seller"]


class PurgeTest(CleanupTest):
    def test_purge(self):
        days, hours = lambda n: timedelta(days=n), lambda n: timedelta(hours=n)
        at = now()
        published = {"published_at": at - days(200)}
        cases = []  # (name, ad, is it kept)
        for name, kept, values in (
            ("draft untouched 31 days", False, {"updated_at": at - days(31)}),
            ("draft untouched 29 days", True, {"updated_at": at - days(29)}),
            ("live, untouched for long", True, {**published, "expires_at": at + days(1), "updated_at": at - days(99)}),
            ("ran out 31 days ago", False, {**published, "expires_at": at - days(31)}),
            ("ran out 29 days ago", True, {**published, "expires_at": at - days(29)}),
            ("removed 31 days ago", False, {"ended_at": at - days(31), "ended_reason": "borttagen"}),
            ("removed 29 days ago", True, {"ended_at": at - days(29), "ended_reason": "borttagen"}),
            ("refused 91 days ago", False, {"ended_at": at - days(91), "ended_reason": "nekad"}),
            ("refused 89 days ago", True, {"ended_at": at - days(89), "ended_reason": "nekad"}),
            (
                "refused 40 days ago, ran out 60 days ago",
                True,
                {**published, "expires_at": at - days(60), "ended_at": at - days(40), "ended_reason": "nekad"},
            ),
        ):
            cases.append((name, self.set_ad(self.ad(publish=False), **values), kept))

        messages = []  # (name, message, is it kept)
        for name, kept, fields in (
            ("unconfirmed 25 hours", False, {"age": hours(25), "confirmed": False}),
            ("unconfirmed 23 hours", True, {"age": hours(23), "confirmed": False}),
            ("confirmed 31 days", False, {"age": days(31)}),
            ("confirmed 29 days", True, {"age": days(29)}),
            ("report 31 days", False, {"age": days(31), "kind": "anmalan"}),
            ("report 29 days", True, {"age": days(29), "kind": "anmalan"}),
        ):
            messages.append((name, self.message(mails=ALL_KINDS, **fields), kept))
        code_old = self.message(age=hours(25), mails=("ad_message_code", "ad_message_seller"))
        code_new = self.message(age=hours(23), mails=("ad_message_code",))
        with_a_dead_ad = self.message(ad=cases[5][1])  # young, but its ad goes

        kontakt.purge(at)

        for name, ad, kept in cases:
            self.assertEqual(self.left(ad), [kept], name)
        for name, message, kept in messages:
            self.assertEqual(self.left(message), [kept], name)
            if not kept:
                self.assertEqual(self.forgotten(message.id), ALL_KINDS, name)
        self.assertEqual(self.left(code_old, code_new, with_a_dead_ad), [True, True, False])
        self.assertEqual(self.forgotten(code_old.id), ["ad_message_code"])
        self.assertEqual(self.forgotten(code_new.id), [])
        self.assertEqual(self.forgotten(with_a_dead_ad.id), ["ad_message_seller"])

        # a copy that has gone to the trash is not asked for again the next night
        db.MailMessage.update(trash_sent_copy=False).execute()
        kontakt.purge(at)
        self.assertEqual(self.forgotten(code_old.id), [])

    def test_an_ad_extended_while_purge_runs_is_left(self):
        self.set_ad(expires_at=now() - timedelta(days=31))
        real = kontakt._lock_ad

        def extended_first(ad_id):  # after purge picked the ad, before it has the row
            results = {}
            thread = in_thread(results, "extend", lambda: annonser.extend(db.Ad.get_by_id(ad_id)) and None)
            thread.start()
            thread.join(30)
            self.assertEqual(results, {"extend": None})
            return real(ad_id)

        with mock.patch.object(kontakt, "_lock_ad", extended_first):
            self.assertEqual(kontakt.purge(now()), 0)
        self.assertEqual(self.left(self.listing), [True])

    def test_the_advertisers_mails_go_with_the_ad(self):
        other = self.ad()
        self.due()
        self.due(other)
        kontakt.remind(now())
        self.send_all()
        self.set_ad(expires_at=now() - timedelta(days=31))
        kontakt.purge(now())
        marked = {row.ref_id: row.trash_sent_copy for row in self.mails("annons.paminnelse")}
        self.assertEqual(marked, {self.listing.id: True, other.id: False})

    def test_the_copies_are_forgotten_with_the_row(self):
        old = self.message(age=timedelta(days=31), mails=ALL_KINDS)
        kept = self.message(mails=("ad_message_seller",))
        with mock.patch.object(settings.annonser, "enabled", False):  # erasure and purge run all the same
            self.assertEqual(kontakt.purge(now()), 1)
        self.assertEqual(self.forgotten(old.id), ALL_KINDS)
        rows = db.MailMessage.select().where(db.MailMessage.recipient_id == old.id)
        self.assertEqual({(row.address_hash, row.dedupe_key) for row in rows}, {(None, None)})
        self.assertEqual(self.forgotten(kept.id), [])

    def test_one_bad_ad_does_not_stop_the_purge(self):
        other = self.ad()
        bad, good = self.message(age=timedelta(days=31)), self.message(ad=other, age=timedelta(days=31))
        real = kontakt.delete_messages

        def fail_first(where):
            if real_ad[0] == self.listing.id:
                raise RuntimeError("Huvudmedlem")
            return real(where)

        real_ad = [None]
        real_lock = kontakt._lock_ad

        def note(ad_id):
            real_ad[0] = ad_id
            return real_lock(ad_id)

        with mock.patch.object(kontakt, "_lock_ad", note), mock.patch.object(kontakt, "delete_messages", fail_first):
            with self.assertLogs(kontakt.logger) as logs:
                kontakt.purge(now())
        self.assertEqual(self.left(bad, good), [True, False])
        self.assertNotIn("Huvudmedlem", "\n".join(logs.output))


class ErasureTest(CleanupTest):
    def queued(self, message):
        return db.MailMessage.get(
            db.MailMessage.recipient_kind == "ad_message_seller", db.MailMessage.recipient_id == message.id
        )

    def test_erasing_a_member(self):
        breeder, person = self.member("uppfodare", 9903, herd=self.herds[1])
        own = self.ad(breeder, individuals=self.rabbits(self.herds[1], 1))
        to_own = self.message(ad=own, sender_email="annan@example.com")
        with_member = self.message(sender_member=person, sender_email="uppfodare@example.com")
        at = now()
        ran = {"published_at": at - timedelta(days=99)}
        others = [  # every other state an ad of theirs can be in
            self.set_ad(self.ad(breeder, individuals=self.rabbits(self.herds[1], 1), publish=False), **values)
            for values in (
                {"updated_at": at},  # a draft
                {**ran, "expires_at": at - timedelta(days=9)},
                {"ended_at": at, "ended_reason": "borttagen"},
                {"ended_at": at, "ended_reason": "nekad"},
            )
        ]
        with_account = self.message(sender_user=breeder, kind="anmalan", mails=("ad_message_manager",))
        anothers = self.message(sender_user=self.buyer, sender_member=self.buyer_member)
        db.MailMessage.update(status="queued").where(db.MailMessage.id == self.queued(with_member).id).execute()
        self.due(own)
        kontakt.remind(now())

        with mock.patch.object(settings.annonser, "enabled", False):
            matrikel.anonymize_person(db.Member.get_by_id(person.id), self.admin)

        self.assertEqual(self.left(own, self.listing), [False, True])
        self.assertEqual(self.left(*others), [False] * 4)
        self.assertEqual(self.left(to_own, with_member, with_account, anothers), [False, False, False, True])
        for message in (to_own, with_member):
            self.assertEqual(self.forgotten(message.id), ["ad_message_seller"])
        self.assertEqual(self.forgotten(with_account.id), ["ad_message_manager"])
        self.assertEqual(self.forgotten(anothers.id), [])
        self.assertEqual(self.queued(with_member).status, "cancelled")
        (reminder,) = self.mails("annons.paminnelse")
        self.assertEqual((reminder.status, reminder.trash_sent_copy), ("cancelled", True))
        self.assertEqual(self.send_all(), [])

    def test_erasing_a_member_takes_what_they_sent_signed_out(self):
        _, person = self.member("skrivare", 9904)
        db.Member.update(email="Skrivare@Example.com", workspace_email="ws@example.com").where(
            db.Member.id == person.id
        ).execute()
        db.MemberPreviousAddress.create(
            member=person.id, address="Gammal@example.com", login_until=now(), purge_at=now() + timedelta(days=9)
        )
        current = self.message(sender_email="skrivare@example.com", mails=ALL_KINDS)
        waiting = self.message(sender_email="ws@example.com", confirmed=False, mails=("ad_message_code",))
        report = self.message(sender_email="gammal@example.com", kind="anmalan", mails=("ad_message_manager",))
        stranger = self.message(sender_email="frammande@example.com")
        account = self.message(sender_user=self.user("utan"), sender_email="skrivare@example.com")
        db.MailMessage.update(status="queued").where(db.MailMessage.id == self.queued(current).id).execute()

        matrikel.anonymize_person(db.Member.get_by_id(person.id), self.admin)

        self.assertEqual(self.left(current, waiting, report, stranger, account), [False, False, True, True, True])
        self.assertEqual(self.forgotten(current.id), ALL_KINDS)
        self.assertEqual(db.MailMessage.select().where(db.MailMessage.status == "queued").count(), 0)

    def test_an_address_that_never_counted_keeps_the_messages(self):
        _, person = self.member("rattad", 9910)
        db.MemberPreviousAddress.create(
            member=person.id, address="felskriven@example.com", login_until=None, purge_at=now() + timedelta(days=2)
        )
        message = self.message(sender_email="felskriven@example.com")

        matrikel.anonymize_person(db.Member.get_by_id(person.id), self.admin)

        self.assertEqual(self.left(message), [True])

    def test_the_accounts_google_address_takes_the_messages(self):
        user, person = self.member("googlad", 9911)
        loose = self.user("fristaende")
        for account, address in ((user, "Egen@example.com"), (loose, "Los@example.com")):
            db.User.update(google_email=address).where(db.User.id == account.id).execute()
        linked = self.message(sender_email="egen@example.com")
        alone = self.message(sender_email="los@example.com")

        matrikel.anonymize_person(db.Member.get_by_id(person.id), self.admin)
        self.assertEqual(self.left(linked, alone), [False, True])
        matrikel.erase_unlinked_account(loose.id, self.admin.id)
        self.assertEqual(self.left(alone), [False])

    def test_a_signed_out_report_stays_without_the_address(self):
        _, person = self.member("anmalare", 9919)
        report = self.message(sender_email="anmalare@example.com", kind="anmalan", mails=("ad_message_manager",))
        waiting = self.message(sender_email="anmalare@example.com", kind="anmalan", mails=("ad_message_manager",))
        db.MailMessage.update(status="queued", trash_sent_copy=False).where(
            db.MailMessage.recipient_id == waiting.id
        ).execute()

        matrikel.anonymize_person(db.Member.get_by_id(person.id), self.admin)

        self.assertEqual([db.AdMessage.get_by_id(m.id).sender_email for m in (report, waiting)], [None, None])
        self.assertEqual(self.forgotten(report.id), ["ad_message_manager"])
        self.assertEqual(self.forgotten(waiting.id), [])
        query = db.MailMessage.select().where(db.MailMessage.recipient_id == waiting.id)
        self.assertEqual([row.status for row in query], ["queued"])

    def test_a_shared_address_keeps_the_signed_out_messages(self):
        _, first = self.member("ena", 9905, email="delad@example.com")
        _, second = self.member("andra", 9906, email="Delad@example.com")
        message = self.message(sender_email="delad@example.com")

        matrikel.anonymize_person(db.Member.get_by_id(first.id), self.admin)
        self.assertEqual(self.left(message), [True])
        matrikel.anonymize_person(db.Member.get_by_id(second.id), self.admin)
        self.assertEqual(self.left(message), [False])

    def test_another_accounts_sign_in_address_keeps_the_messages(self):
        _, person = self.member("kontakt", 9908, email="familjen@example.com")
        other, _ = self.member("granne", 9909)
        db.User.update(google_email="Familjen@example.com").where(db.User.id == other.id).execute()
        message = self.message(sender_email="familjen@example.com")

        matrikel.anonymize_person(db.Member.get_by_id(person.id), self.admin)

        self.assertEqual(self.left(message), [True])

    def test_the_nightly_erasure_takes_what_they_sent_signed_out(self):
        _, person = self.member("slutat", 9907)
        db.Member.update(end_date=date.today() - timedelta(days=500), user=None).where(
            db.Member.id == person.id
        ).execute()
        message = self.message(sender_email="slutat@example.com")

        matrikel.anonymize_ended_persons(datetime.now())

        self.assertEqual(self.left(message), [False])

    def test_erasing_an_account_without_a_member(self):
        loose, other = self.user("los"), self.user("annan")
        theirs = self.message(sender_user=loose, sender_email="los@example.com", mails=ALL_KINDS)
        report = self.message(sender_user=loose, kind="anmalan", mails=("ad_message_manager",))
        anothers = self.message(sender_user=other, sender_email="annan@example.com")
        matrikel.erase_unlinked_account(loose.id, self.admin.id)
        self.assertEqual(self.left(theirs, report, anothers, self.listing), [False, False, True, True])
        self.assertEqual(self.forgotten(theirs.id), ALL_KINDS)
        self.assertEqual(self.forgotten(report.id), ["ad_message_manager"])
        self.assertEqual(self.forgotten(anothers.id), [])


class RemovedMailTest(LifeTest):
    def remove(self, client_user, note=None, status=200):
        return self.post(client_user, f"{self.listing.id}/avsluta", status, note=note)

    def test_the_reason_is_mailed_when_the_association_removes_an_ad(self):
        self.change_address()
        self.remove(self.manager, "Priset stämmer inte.\nGör en ny annons.")
        (sent,) = self.send_all()
        self.assertEqual(sent["To"], SELLER)
        self.assertIn("Priset stämmer inte.\nGör en ny annons.", sent.get_content())
        self.assertIn(annonser.own_title_of(db.Ad.get_by_id(self.listing.id)), sent.get_content())

    def test_no_mail_when_the_seller_removes_it(self):
        self.remove(self.owner)
        self.assertEqual(self.mails(), [])


class ErasureOrderTest(CleanupTest):
    """The ads' rows first, then the membership and the user: `end` takes an ad and then the user (`ended_by`)."""

    def setUp(self):
        super().setUp()
        self.breeder, self.person = self.member("uppfodare", 9903, herd=self.herds[1])
        self.loose = self.user("los")

    def waits_for_the_ad_first(self, erase, user):
        """While `erase` waits for the ad that is held here, it holds neither the membership nor the user."""
        results = {}
        thread = in_thread(results, "erase", lambda: erase() and None)
        with db.DB_PROXY.atomic():
            db.Ad.select().where(db.Ad.id == self.listing.id).for_update().get()
            thread.start()
            self.assertTrue(until(lock_waiter), results)
            db.User.select().where(db.User.id == user.id).for_update("FOR UPDATE NOWAIT").get()
            db.Membership.select().where(db.Membership.id == self.person.membership_id).for_update(
                "FOR UPDATE NOWAIT"
            ).get()
        thread.join(30)
        self.assertEqual(results, {"erase": None})

    def test_anonymising_a_member_who_has_written(self):
        self.message(sender_member=self.person)
        self.waits_for_the_ad_first(lambda: matrikel.anonymize_person(self.person, self.admin), self.breeder)

    def test_erasing_an_account_that_has_written(self):
        self.message(sender_user=self.loose)
        self.waits_for_the_ad_first(lambda: matrikel.erase_unlinked_account(self.loose.id, self.admin.id), self.loose)

    def test_the_nightly_anonymising(self):
        self.message(sender_user=self.breeder)
        db.Member.update(end_date=date.today() - timedelta(days=500)).where(db.Member.id == self.person.id).execute()
        db.Herd.update(is_active=False).where(db.Herd.id == self.herds[1].id).execute()
        results = []

        def nightly():
            results.append(matrikel.anonymize_ended_persons(now()))

        self.waits_for_the_ad_first(nightly, self.breeder)
        self.assertEqual(results[0][:2], (1, 0))

    def test_the_seller_removes_the_ad_while_anonymised(self):
        ended_now, resume, results = threading.Event(), threading.Event(), {}
        real = annonser._store

        def held(*args):  # the ad's row is locked, the user's not yet touched
            ended_now.set()
            resume.wait(30)
            real(*args)

        seller = db.Member.get_by_id(self.advertiser.id)
        erasing = in_thread(results, "erase", lambda: matrikel.anonymize_person(seller, self.admin) and None)
        ending = in_thread(results, "end", lambda: annonser.end(self.owner, self.listing).ended_reason)
        with mock.patch.object(annonser, "_store", held):
            try:
                ending.start()
                self.assertTrue(ended_now.wait(30), results)
                erasing.start()
                self.assertTrue(until(lock_waiter), results)
            finally:
                resume.set()
                join_started(ending, erasing)
        self.assertEqual(results, {"end": "borttagen", "erase": None})
        self.assertEqual(self.left(self.listing), [False])


class AccountRaceTest(CleanupTest):
    """A write by a signed-in account and the erasure of its member, in either order: nothing of theirs is left."""

    def erasure(self, user):
        member = db.Member.get(db.Member.user == user.id)
        results = {}
        return results, in_thread(results, "erase", lambda: matrikel.anonymize_person(member, self.admin) and None)

    def erased_first(self, target, name, user, request):
        """The erasure commits when `target.name` is called, before the write's transaction has locked anything."""
        real, (results, thread) = getattr(target, name), self.erasure(user)

        def hook(*args, **kwargs):
            if thread.ident is None:
                thread.start()
                thread.join(30)
            return real(*args, **kwargs)

        self.client_of(user)
        with mock.patch.object(target, name, hook):
            refused = request()
        self.assertEqual(results, {"erase": None})
        self.assertEqual(refused["detail"], "Ett annat konto är inloggat nu.")

    def erased_meanwhile(self, target, name, user, request):
        """The erasure starts when `target.name` has read the account's data, before anything is written."""
        real, (results, thread) = getattr(target, name), self.erasure(user)

        def hook(*args, **kwargs):
            answer = real(*args, **kwargs)
            if thread.ident is None:
                thread.start()
                self.assertTrue(until(lambda: lock_waiter() or not thread.is_alive()), results)
            return answer

        self.client_of(user)
        with mock.patch.object(target, name, hook):
            try:
                request()
            finally:
                join_started(thread)
        self.assertEqual(results, {"erase": None})

    def reply_as_buyer(self, status):
        return self.reply(self.listing, self.buyer, status=status, email="egen@example.com")

    def report_as_buyer(self, status):
        return self.post(self.buyer, f"{self.listing.id}/anmal", status, body="Fel pris", email="egen@example.com")

    def draft_as_seller(self):
        """Not through the route, whose answer is read after the write and so also depends on the erasure."""
        fields = {"individuals": [self.fresh_rabbit.id], "town": "Visby", "region": "Gotland"}
        try:
            annonser.save_draft(self.owner, fields)
        except annonser.AdError as exc:
            return {"detail": exc.detail}
        return {}

    def nothing_of_the_buyer(self):
        self.assertEqual(db.AdMessage.select().count(), 0)
        self.assertEqual(self.send_all(), [])

    def test_reply_after_the_erasure(self):
        self.erased_first(kontakt, "_locked", self.buyer, lambda: self.reply_as_buyer(409))
        self.nothing_of_the_buyer()

    def test_report_after_the_erasure(self):
        self.erased_first(kontakt, "_locked", self.buyer, lambda: self.report_as_buyer(409))
        self.nothing_of_the_buyer()

    def setUp(self):
        super().setUp()
        (self.fresh_rabbit,) = self.rabbits(self.herds[0], 1)

    def test_draft_after_the_erasure(self):
        self.erased_first(annonser, "_clean", self.owner, self.draft_as_seller)
        self.assertEqual(db.Ad.select().count(), 0)

    def test_reply_before_the_erasure(self):
        self.erased_meanwhile(kontakt, "_limit", self.buyer, lambda: self.reply_as_buyer(202))
        self.nothing_of_the_buyer()

    def test_report_before_the_erasure(self):
        self.message(sender_member=self.buyer_member, sender_user=self.buyer)  # so the erasure locks the ad
        db.MailMessage.delete().execute()
        self.erased_meanwhile(kontakt, "active_member", self.buyer, lambda: self.report_as_buyer(202))
        self.nothing_of_the_buyer()

    def test_draft_before_the_erasure(self):
        self.erased_meanwhile(annonser, "advertiser_for", self.owner, self.draft_as_seller)
        self.assertEqual(db.Ad.select().count(), 0)


class JobTest(LifeTest):
    def test_the_jobs_are_scheduled(self):
        lock = os.path.join(tempfile.mkdtemp(), "scheduler.lock")
        with (
            mock.patch.object(herdbook, "SCHEDULER_LOCK_PATH", lock),
            mock.patch.object(ci, "init_redis"),
            mock.patch.object(ci, "start_pubsub_listener"),
            mock.patch.object(ci, "set_cache_and_functions"),
            mock.patch.object(herdbook, "_warm_genetics_in_background"),
            mock.patch.object(herdbook.apscheduler.schedulers.background, "BackgroundScheduler") as scheduler,
        ):
            herdbook.initialize_app()
        jobs = {c.kwargs["id"]: (c.args[0], c.kwargs) for c in scheduler.return_value.add_job.call_args_list}
        for job_id, job, hour, minute in (
            ("ad_reminders", herdbook._remind_ads, 8, 5),
            ("ad_purge", herdbook._purge_ads, 4, 5),
        ):
            self.assertEqual((jobs[job_id][0], jobs[job_id][1]["hour"], jobs[job_id][1]["minute"]), (job, hour, minute))
