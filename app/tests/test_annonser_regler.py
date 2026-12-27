"""
The rules of the public rabbit ads (#60), utils/annonser.py: who may advertise, publishing, changing and ending.

isort:skip_file
"""

import threading
from datetime import date, datetime, timedelta, timezone
from unittest import mock

import utils.annonser as annonser
import utils.database as db
import utils.genetics_service as genetics_service
import utils.matrikel as matrikel
from utils import herd_tracking, individual_commands
from utils.genetics import MAX_RABBIT_AGE_DAYS

from tests.annonser_fixtures import AdTest
from tests.concurrency import in_thread, join_started, lock_waiter, run_all, until
from tests.ht_helpers import ht_row

STOPPED = [
    "ring 070-174 06 05",
    "+46701740605",
    "mejla a@example.com",
    "från G1274",
    "M902-2603",
    "g1274-2512",
    "G 1274",
    "M-902",
    "från g1274",
    "från besättning M3",
]
ALLOWED = ["född 2026-05-04", "400 kr", "väger 3,5 kg", "7 ungar", "623 55 Visby", "ute året om"]
ALLOWED += ["väger 900 g 2026", "väger 3500 g 1200 kr", "200 g 100 kr", "m 150 kr", "hage på 6 m2", "3 m3 hö"]


def now():
    return datetime.now(timezone.utc)


class RightsTest(AdTest):
    def test_who_may_advertise(self):
        herd = self.herds[0]
        main = self.main_member(herd)
        self.link(main, self.owner)
        self.assertEqual(annonser.advertiser_for(self.owner, herd), main)
        self.assertEqual(annonser.active_member(self.owner), main)
        keeper = self.keeper_with_grant(herd)  # a person row in another membership
        self.assertIsNotNone(annonser.advertiser_for(keeper, herd))
        old = self.user("gammal", ("owner", herd.id))  # privileges only
        self.assertIsNone(annonser.advertiser_for(old, herd))
        self.assertIsNone(annonser.active_member(old))
        self.assertIsNone(annonser.advertiser_for(None, herd))
        db.Membership.update(membership_status="inactive").where(db.Membership.id == herd.membership_id).execute()
        self.assertIsNone(annonser.advertiser_for(self.owner, herd))
        self.assertFalse(annonser.member_has_right(main, herd))

    def test_an_ended_person_row_gives_no_right(self):
        herd = self.herds[0]
        main = self.seller()
        ad = self.ad()
        db.Member.update(end_date=date.today()).where(db.Member.id == main.id).execute()
        self.assertIsNone(annonser.active_member(self.owner))
        self.assertIsNone(annonser.advertiser_for(self.owner, herd))
        self.assertFalse(annonser.member_has_right(main, herd))
        self.assertFalse(annonser.is_live(db.Ad.get_by_id(ad.id)))

    def test_nobody_advertises_from_outside_the_genebank(self):
        gx1 = db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför", is_active=True)
        self.seller(gx1)
        self.assertIsNone(annonser.advertiser_for(self.owner, gx1))

    def _linked(self, name, herd, email):
        user = self.user(name)
        self.link(self.main_member(herd, email=email), user)
        return user

    def test_may_contact(self):
        g1, g2, m3 = self.herds
        same = self._linked("samma", g2, "samma@example.invalid")
        other = self._linked("andra", m3, "andra@example.invalid")
        plain = self.user("medlem")  # an active member without a herd
        self.link(self._person("medlem@example.invalid"), plain)
        resting = self.user("vilande")
        self.link(self._person("vilande@example.invalid", status="inactive"), resting)
        old = self.user("gammal", ("owner", g2.id))
        inactive_herd = db.Herd.create(genebank=self.genebanks[0], herd="G9", herd_name="Vilande", is_active=False)
        idle = self._linked("tom", inactive_herd, "tom@example.invalid")
        keeper = self.keeper_with_grant(g2)
        elsewhere = self.user("mforvaltare", ("manager", self.genebanks[1].id))
        left = db.Herd.create(genebank=self.genebanks[0], herd="G8", herd_name="Lämnad", is_active=True)
        ended = self._linked("slutat", left, "slutat@example.invalid")
        db.Member.update(end_date=date.today()).where(db.Member.user == ended.id).execute()
        table = [
            # reader, besattning, medlem, alla
            (None, False, False, True),
            (plain, False, True, True),
            (same, True, True, True),
            (other, False, True, True),
            (idle, False, True, True),
            (resting, False, False, True),
            (old, False, False, True),
            (self.manager, True, True, True),
            (self.admin, True, True, True),
            (keeper, True, True, True),
            (elsewhere, False, True, True),
            (ended, False, False, True),
        ]
        for user, *expected in table:
            for audience, may in zip(("besattning", "medlem", "alla"), expected, strict=True):
                ad = db.Ad(genebank=g1.genebank, herd=g1, audience=audience)
                with self.subTest(user=user and user.username, audience=audience):
                    self.assertIs(annonser.may_contact(user, ad), may)

    def _person(self, email, status="active"):
        membership = db.Membership.create(membership_status=status)
        return db.Member.create(first_name="Test", last_name="Person", email=email, membership=membership)

    def test_an_address_the_queue_refuses(self):
        member = self.seller()
        self.assertEqual(annonser.member_address(member, now()), "g1@example.invalid")
        db.Member.update(email="o'neil@example.invalid").where(db.Member.id == member.id).execute()
        self.assertIsNone(annonser.member_address(db.Member.get_by_id(member.id), now()))


class TextTest(AdTest):
    def test_the_text_check(self):
        for text in STOPPED:
            with self.subTest(text=text):
                self.assertIsNotNone(annonser.check_text(f"Fin kanin, {text}."))
        for text in ALLOWED + ["", None]:
            with self.subTest(text=text):
                self.assertIsNone(annonser.check_text(text))


class WritingTest(AdTest):
    """Writing an ad. self.owner is G1's main member with a phone; `rabbit` and `second` live there."""

    def setUp(self):
        super().setUp()
        self.herd = self.herds[0]
        self.main = self.seller()
        self.main.phone = "070-000 00 00"
        self.main.save()
        self.rabbit, self.second = self.rabbits(self.herd, 2)

    def refused(self, status, call, *args, field=None):
        with self.assertRaises(annonser.AdError) as caught:
            call(*args)
        self.assertEqual(caught.exception.status, status, caught.exception.detail)
        if field:
            self.assertEqual(caught.exception.field, field, caught.exception.detail)
        return caught.exception

    def draft(self, *rabbits, user=None, **fields):
        return self.ad(user=user, publish=False, individuals=rabbits or [self.rabbit], **fields)

    def published(self, *rabbits, user=None, **fields):
        return self.ad(user=user, individuals=rabbits or [self.rabbit], **fields)

    def fresh(self, ad):
        return db.Ad.get_by_id(ad.id)

    def change(self, ad, user=None, **fields):
        return annonser.update(user or self.owner, ad, fields, self.fresh(ad).updated_at)

    def publish(self, ad, user=None):
        return annonser.publish(user or self.owner, ad, self.fresh(ad).updated_at)

    def ids(self, ad):
        return [r.id for r in annonser.applying(self.fresh(ad))]

    def rows(self, ad):
        query = db.AdRabbit.select().where(db.AdRabbit.ad == ad.id).order_by(db.AdRabbit.position)
        return [row.individual_id for row in query]

    def sell(self, rabbit, to="G2"):
        individual_commands.record_sale(self.admin, rabbit.id, to, date.today().isoformat())

    def undo_sale(self, rabbit):
        sale = db.HerdTracking.get(db.HerdTracking.individual == rabbit.id, db.HerdTracking.kind == "TRANSFER")
        herd_tracking.void_herd_tracking(sale.id, self.admin, "Fel besättning")

    def buyer(self):
        """An account that is the main member of G2."""
        user = self.user("kopare")
        self.link(self.main_member(self.herds[1], email="g2@example.invalid"), user)
        return user


class FixtureTest(AdTest):
    def test_an_ad_without_arguments_but_the_audience(self):
        first, second = self.ad(audience="medlem"), self.ad()
        self.assertTrue(annonser.is_live(first) and annonser.is_live(second))


class DraftTest(WritingTest):
    def test_a_draft(self):
        ad = self.fresh(self.draft(self.second, self.rabbit, price=400, body=" Snäll kanin. ", show_phone=True))
        self.assertEqual((ad.herd_id, ad.genebank_id), (self.herd.id, self.herd.genebank_id))
        self.assertEqual((ad.advertiser_id, ad.created_by_id), (self.main.id, self.owner.id))
        self.assertEqual((ad.body, ad.price, ad.published_at), ("Snäll kanin.", 400, None))
        self.assertIsNotNone(ad.contact_consent_at)
        self.assertEqual(self.ids(ad), [self.second.id, self.rabbit.id])
        self.assertFalse(annonser.is_live(ad))

    def test_the_ad_takes_only_a_listed_town(self):
        self.refused(400, lambda: self.draft(town="Ingenstans"), field="town")
        self.refused(400, lambda: self.draft(town=["Visby"]), field="town")
        ad = self.fresh(self.draft(town_lat=1.0, town_lon=2.0))
        self.assertEqual((ad.town, ad.town_region, ad.town_lat, ad.town_lon), ("Visby", "Gotland", 57.64, 18.3))

    def test_values_of_the_wrong_kind_are_400(self):
        base = {"individuals": [self.rabbit.id]}
        for field, value in [
            ("individuals", None),
            ("individuals", []),
            ("individuals", "1"),
            ("individuals", [True]),
            ("individuals", [10**20]),
            ("individuals", [self.rabbit.id, self.rabbit.id]),
            ("body", 5),
            ("body", "a\0b"),
            ("body", "halv \ud83d"),
            ("body", "x" * 2001),
            ("individuals", list(range(1, 52))),
            ("region", 5),
            ("price", "400"),
            ("price", True),
            ("price", -1),
            ("price", 100001),
            ("audience", "ingen"),
            ("audience", ["alla"]),
            ("show_phone", "ja"),
            ("show_email", None),
            ("show_number", 1),
        ]:
            with self.subTest(field=field, value=ascii(value)):
                self.refused(400, annonser.save_draft, self.owner, {**base, field: value})
        self.refused(400, annonser.save_draft, self.owner, ["inte ett objekt"])
        self.assertEqual(db.Ad.select().count(), 0)

    def test_which_rabbits(self):
        foreign = self.rabbits(self.herds[1], 1)[0]
        dead, sold, voided = self.rabbits(self.herd, 3)
        db.Individual.update(death_date=date.today()).where(db.Individual.id == dead.id).execute()
        db.Individual.update(voided=True).where(db.Individual.id == voided.id).execute()
        self.sell(sold)
        ad = self.draft(self.rabbit, self.second)
        for bad in (foreign.id, dead.id, sold.id, voided.id, 999999):
            with self.subTest(rabbit=repr(bad)):
                self.refused(400, annonser.save_draft, self.owner, {"individuals": [bad]})
                self.refused(400, annonser.save_draft, self.owner, {"individuals": [self.rabbit.id, bad]})
                self.refused(400, lambda bad=bad: self.change(ad, individuals=[self.rabbit.id, bad]))
        self.sell(self.second)
        self.change(ad, individuals=[self.rabbit.id])  # the form never saw the sold one
        self.assertEqual(self.rows(ad), [self.rabbit.id, self.second.id])
        self.sell(self.rabbit)
        self.refused(409, self.publish, ad)

    def test_a_rabbit_the_seller_takes_out_is_gone(self):
        ad = self.draft(self.rabbit, self.second)
        self.change(ad, individuals=[self.second.id])
        self.assertEqual(self.rows(ad), [self.second.id])


class PublishTest(WritingTest):
    BAD = [
        ({"body": "ring 070-174 06 05"}, 400, "body"),
        ({"town": None, "region": None}, 400, "town"),
        ({"audience": None}, 400, "audience"),
    ]

    def test_publish(self):
        ad = self.draft()
        before = now()
        ad = self.fresh(self.publish(ad))
        self.assertTrue(before <= ad.published_at <= now())
        self.assertEqual(ad.expires_at, ad.published_at + annonser.LIFETIME)
        self.assertEqual(annonser.LIFETIME, timedelta(days=90))
        self.assertTrue(annonser.is_live(ad))
        self.assertFalse(annonser.is_live(ad, ad.expires_at))
        self.refused(409, self.publish, ad)

    def test_publish_and_update_have_the_same_rules(self):
        published = self.published()
        for fields, status, field in self.BAD:
            with self.subTest(field=field, fields=str(fields)[:40]):
                draft = self.draft(self.second, **fields)
                self.refused(status, self.publish, draft, field=field)
                self.assertIsNone(self.fresh(draft).published_at)
                before = self.fresh(published).__data__
                self.refused(status, lambda fields=fields: self.change(published, **fields), field=field)
                self.assertEqual(self.fresh(published).__data__, before)

    def test_a_rabbit_without_a_certificate_is_not_advertised(self):
        db.Individual.update(certificate=None).where(db.Individual.id == self.second.id).execute()
        ad = self.published(audience="medlem")
        rows = self.rows(ad)
        both = [self.rabbit.id, self.second.id]
        for audience in ("besattning", "medlem", "alla"):
            with self.subTest(audience=audience):
                self.refused(
                    400,
                    lambda audience=audience: self.change(ad, individuals=both, audience=audience),
                    field="individuals",
                )
                self.assertEqual(self.rows(ad), rows)
                draft = self.draft(self.second, audience=audience)
                self.refused(400, self.publish, draft, field="individuals")
                self.assertIsNone(self.fresh(draft).published_at)
        db.Individual.update(digital_certificate=100077).where(db.Individual.id == self.second.id).execute()
        self.change(ad, individuals=both)
        self.assertEqual(len(self.rows(ad)), 2)

    def test_the_old_registrys_marker_is_no_certificate(self):
        for marker in ("SAKNAS-12", "FOUNDER-3", "F", " "):
            with self.subTest(marker=marker):
                db.Individual.update(certificate=marker).where(db.Individual.id == self.second.id).execute()
                self.refused(400, self.publish, self.draft(self.second), field="individuals")

    def test_a_current_certificate_whose_number_was_lost_counts(self):
        db.Individual.update(certificate=None).where(db.Individual.id == self.second.id).execute()
        db.DigitalCertificateV2.create(individual=self.second, issued_by=self.admin, file_path="x.pdf", checksum="0")
        ad = self.fresh(self.publish(self.draft(self.second)))
        self.assertEqual(self.ids(ad), [self.second.id])

    def test_without_an_address_the_phone_must_show(self):
        db.Member.update(email=None).where(db.Member.id == self.main.id).execute()
        ad = self.draft()
        self.refused(400, self.publish, ad, field="show_phone")
        self.change(ad, show_phone=True)
        db.Member.update(phone=" ").where(db.Member.id == self.main.id).execute()
        self.refused(400, self.publish, ad, field="show_phone")
        db.Member.update(phone="070-000 00 00").where(db.Member.id == self.main.id).execute()
        self.publish(ad)

    def test_a_published_ad_keeps_a_way_to_answer_and_a_rabbit(self):
        ad = self.published(show_phone=True)
        db.Member.update(email=None).where(db.Member.id == self.main.id).execute()
        self.refused(400, lambda: self.change(ad, show_phone=False), field="show_phone")
        self.assertTrue(self.fresh(ad).show_phone)
        self.sell(self.rabbit)
        self.refused(409, lambda: self.change(ad, body="Ny"), field="individuals")

    def test_the_consent_follows_the_ticks(self):
        ad = self.published()
        self.assertIsNone(self.fresh(ad).contact_consent_at)
        self.change(ad, show_email=True)
        given = self.fresh(ad).contact_consent_at
        self.assertIsNotNone(given)
        self.change(ad, show_phone=True)
        self.assertEqual(self.fresh(ad).contact_consent_at, given)
        self.change(ad, show_phone=False, show_email=False)
        self.assertIsNone(self.fresh(ad).contact_consent_at)

    def test_publishing_what_was_not_previewed(self):
        ad = self.draft()
        previewed = self.fresh(ad).updated_at.isoformat()
        self.change(ad, show_phone=True)  # another tab
        self.refused(409, annonser.publish, self.owner, ad, previewed)
        self.assertIsNone(self.fresh(ad).published_at)

    def test_stale_update(self):
        ad = self.draft()
        read = self.fresh(ad).updated_at
        for bad in (None, "", "igår", 5, read - timedelta(microseconds=1), read.replace(tzinfo=None)):
            with self.subTest(seen=repr(bad)):
                self.refused(409, annonser.update, self.owner, ad, {"body": "Ny"}, bad)
        annonser.update(self.owner, ad, {"body": "Ny"}, read.isoformat())  # as it goes out and comes back
        self.refused(409, annonser.update, self.owner, ad, {"body": "Nyare"}, read.isoformat())
        self.assertEqual(self.fresh(ad).body, "Ny")

    def test_only_the_advertiser_edits(self):
        ad = self.published()
        keeper = self.keeper_with_grant(self.herd)
        stranger = self.user("framling")
        for user in (keeper, stranger, self.admin, None):
            with self.subTest(user=user and user.username):
                self.refused(403, lambda user=user: annonser.update(user, ad, {}, self.fresh(ad).updated_at))
                self.refused(403, lambda user=user: annonser.publish(user, ad, self.fresh(ad).updated_at))
        self.refused(403, annonser.end, stranger, ad)
        self.refused(403, annonser.end, None, ad)
        self.assertEqual(annonser.removes_as(self.owner, ad), "egen")
        self.assertEqual(annonser.removes_as(keeper, ad), "egen")
        self.assertEqual(annonser.removes_as(self.manager, ad), "forening")
        self.assertEqual(annonser.removes_as(self.admin, ad), "forening")
        self.assertIsNone(annonser.removes_as(stranger, ad))
        elsewhere = self.user("mforvaltare", ("manager", self.genebanks[1].id))
        self.assertIsNone(annonser.removes_as(elsewhere, ad))
        self.refused(403, annonser.end, elsewhere, ad, "Skälet")
        self.assertIsNone(annonser.removes_as(None, ad))
        self.assertEqual(annonser.end(keeper, ad).ended_reason, "borttagen")

    def test_an_advertiser_who_lost_the_right_can_only_end(self):
        ad = self.published()
        db.Membership.update(membership_status="inactive").where(db.Membership.id == self.herd.membership_id).execute()
        self.assertFalse(annonser.is_live(self.fresh(ad)))
        self.refused(404, annonser.live_or_error, ad.id)
        self.refused(403, lambda: self.change(ad, body="Ny"))
        self.assertEqual(annonser.removes_as(self.owner, ad), "egen")
        annonser.end(self.owner, ad)

    def test_live_or_error(self):
        ad = self.published()
        self.assertEqual(annonser.live_or_error(ad.id), ad)
        self.refused(404, annonser.live_or_error, self.draft(self.second).id)
        self.refused(404, annonser.live_or_error, 999999)

    def test_live_ads(self):
        first = self.published()
        second = self.published(self.second)
        self.draft()
        self.assertEqual(annonser.live_ads(), [second, first])
        self.assertEqual(annonser.live_ads(now=now() + annonser.LIFETIME + timedelta(days=1)), [])


class EndTest(WritingTest):
    def test_the_seller_removes_it(self):
        ad = self.fresh(annonser.end(self.owner, self.published(), "behövs inte"))
        self.assertEqual((ad.ended_reason, ad.ended_note, ad.ended_by_id), ("borttagen", None, self.owner.id))
        self.assertFalse(annonser.is_live(ad))
        self.refused(409, annonser.end, self.owner, ad)
        self.refused(409, self.publish, ad)
        self.refused(409, lambda: self.change(ad, body="Ny"))
        self.refused(409, annonser.extend, ad)

    def test_an_ad_removed_by_the_association_stays_removed(self):
        ad = self.published()
        for note in (None, "  ", 5, "a\0b", "halv \ud83d"):
            self.refused(400, annonser.end, self.manager, ad, note, field="note")
        ad = self.fresh(annonser.end(self.manager, ad, " Fel kaniner. "))
        self.assertEqual((ad.ended_reason, ad.ended_note), ("nekad", "Fel kaniner."))
        self.refused(409, self.publish, ad)
        self.refused(409, annonser.extend, ad)

    def test_extend(self):
        ad = self.published()
        db.Ad.update(reminded_at=now()).where(db.Ad.id == ad.id).execute()
        later = now() + timedelta(days=120)  # also an expired ad
        extended = self.fresh(annonser.extend(ad, later))
        self.assertEqual(extended.expires_at, later + annonser.LIFETIME)
        self.assertIsNone(extended.reminded_at)
        self.assertGreater(extended.updated_at, ad.updated_at)
        self.refused(409, annonser.extend, self.draft(self.second))

    def test_the_log_names_the_ticks_and_no_value(self):
        ad = self.draft(show_phone=True, body="Hemlig text")
        self.publish(ad)
        self.change(ad, body="Annan text")  # no tick changed: no row
        self.change(ad, show_email=True, show_number=True)
        annonser.end(self.manager, ad, "Skälet")
        seller, manager = (u.username or u.email for u in (self.owner, self.manager))
        rows = list(db.AuditLog.select().where(db.AuditLog.table_name == "ad").order_by(db.AuditLog.id))
        self.assertEqual({r.record_id for r in rows}, {str(ad.id)})
        self.assertEqual(
            [(r.new_data, r.changed_fields, r.changed_by) for r in rows],
            [
                ({"action": "publicerad"}, ["show_phone"], seller),
                ({"action": "kryss"}, ["show_email", "show_number"], seller),
                (
                    {"action": "borttagen_av_foreningen"},
                    ["ended_reason", "ended_note"],
                    self.manager.username or self.manager.email,
                ),
            ],
        )
        logged = str([r.__data__ for r in rows])
        for value in ("Hemlig text", "Annan text", "070-000 00 00", "g1@example.invalid"):
            self.assertNotIn(value, logged)


class LifetimeTest(WritingTest):
    def test_a_sold_rabbit_leaves_the_ad_and_returns_when_the_sale_is_undone(self):
        ad = self.published(self.rabbit, self.second)
        stamp = self.fresh(ad).updated_at
        self.sell(self.rabbit)
        self.assertEqual(self.ids(ad), [self.second.id])
        self.assertEqual(self.fresh(ad).updated_at, stamp)  # nothing is written
        self.undo_sale(self.rabbit)
        self.assertEqual(self.ids(ad), [self.rabbit.id, self.second.id])

    def test_a_rabbit_that_loses_its_certificate_leaves_the_ad_until_it_has_one_again(self):
        ad = self.published(self.rabbit, self.second)

        def certificate(rabbit, value):
            db.Individual.update(certificate=value).where(db.Individual.id == rabbit.id).execute()

        for lost in (None, "", " ", "SAKNAS-12", "founder-3", "F"):
            with self.subTest(lost=lost):
                certificate(self.rabbit, lost)
                self.assertEqual(self.ids(ad), [self.second.id])
                self.assertTrue(annonser.is_live(self.fresh(ad)))
                certificate(self.second, None)  # the number is unique
                self.assertFalse(annonser.is_live(self.fresh(ad)))
                self.assertEqual(self.rows(ad), [self.rabbit.id, self.second.id])  # the seller's own list is kept
                certificate(self.rabbit, "P-1")
                certificate(self.second, "P-2")
                self.assertEqual(self.ids(ad), [self.rabbit.id, self.second.id])

    def test_the_buyer_may_advertise_while_the_sellers_ad_remains(self):
        ad = self.published(self.rabbit, self.second)
        buyer = self.buyer()
        self.sell(self.rabbit)
        theirs = self.published(user=buyer)
        self.assertEqual(self.ids(theirs), [self.rabbit.id])
        self.assertEqual(self.ids(ad), [self.second.id])
        self.undo_sale(self.rabbit)
        self.assertEqual(self.ids(ad), [self.rabbit.id, self.second.id])
        self.assertFalse(annonser.is_live(self.fresh(theirs)))

    def test_the_seller_keeps_the_right_when_one_of_two_is_sold(self):
        ad = self.published(self.rabbit, self.second)
        self.sell(self.rabbit)
        self.change(ad, body="En kvar")
        annonser.end(self.owner, ad)

    def test_two_ads_for_one_rabbit(self):
        first, second = self.draft(), self.draft(self.second)
        self.change(second, individuals=[self.second.id, self.rabbit.id])
        self.publish(first)
        self.refused(409, self.publish, second)
        self.assertIsNone(self.fresh(second).published_at)
        self.change(second, individuals=[self.second.id])
        self.publish(second)
        self.refused(409, lambda: self.change(second, individuals=[self.second.id, self.rabbit.id]))
        self.assertEqual(self.rows(second), [self.second.id])

    def test_a_draft_or_an_expired_ad_blocks_nobody(self):
        self.draft()
        old = self.published()
        db.Ad.update(expires_at=now()).where(db.Ad.id == old.id).execute()
        new = self.published()
        self.assertEqual(self.ids(new), [self.rabbit.id])
        self.refused(409, annonser.extend, old)
        self.refused(409, lambda: self.change(old, body="Ny"))

    def test_the_ad_hides_when_the_keepers_grant_ends(self):
        keeper = self.keeper_with_grant(self.herd)
        ad = self.published(user=keeper)
        self.assertTrue(annonser.is_live(self.fresh(ad)))
        db.HerdAccessGrant.update(valid_until=date.today() - timedelta(days=1)).execute()
        self.assertFalse(annonser.is_live(self.fresh(ad)))

    def test_a_renewed_grant_does_not_give_two_ads(self):
        keeper = self.keeper_with_grant(self.herd)
        member = db.Member.get(db.Member.user == keeper.id)
        theirs = self.published(self.rabbit, self.second, user=keeper)
        db.HerdAccessGrant.update(valid_until=date.today() - timedelta(days=1)).execute()
        mine = self.published()
        grant = matrikel.create_grant(member, self.herd, date.today() - timedelta(days=1), self.admin)
        matrikel.renew_grant(grant, self.admin)
        self.assertEqual(self.ids(mine), [self.rabbit.id])
        self.assertEqual(self.ids(theirs), [self.second.id])
        self.refused(409, lambda: self.change(theirs, user=keeper, body="Ny"))
        self.refused(409, annonser.extend, theirs)
        self.change(mine, body="Ny")  # the newer one goes on as usual
        annonser.extend(mine)
        self.change(theirs, user=keeper, individuals=[self.second.id])  # the way out: take it out
        self.assertEqual(self.rows(theirs), [self.second.id])


class ConcurrencyTest(WritingTest):
    def race(self, first, second):
        """Runs `second` while `first` has done its writes but not committed; the two results."""
        results, done = {}, threading.Event()

        def held():
            with db.DB_PROXY.atomic():
                first()
                done.set()
                until(lock_waiter)
            return "ok"

        def waiting():
            done.wait(30)
            second()
            return "ok"

        self.assertTrue(run_all(in_thread(results, "first", held), in_thread(results, "second", waiting)))
        self.assertEqual(results["first"], "ok")
        return results["second"]

    def test_two_publishing_the_same_rabbit(self):
        one, two = self.draft(), self.draft()
        stamps = [self.fresh(a).updated_at for a in (one, two)]
        second = self.race(
            lambda: annonser.publish(self.owner, one, stamps[0]), lambda: annonser.publish(self.owner, two, stamps[1])
        )
        self.assertIn("finns redan i en annan annons", second)
        self.assertEqual([self.fresh(a).published_at is None for a in (one, two)], [False, True])

    def test_an_update_read_before_publishing(self):
        for act, detail in (("publish", "Annonsen har ändrats"), ("end", "Annonsen är borttagen")):
            with self.subTest(act=act):
                ad = self.draft(body="Den visade texten")
                read = self.fresh(ad).updated_at
                first = {
                    "publish": lambda ad=ad, read=read: annonser.publish(self.owner, ad, read),
                    "end": lambda ad=ad: annonser.end(self.owner, ad),
                }[act]
                fields = {"body": "Ny text", "show_phone": True}
                second = self.race(
                    first, lambda ad=ad, read=read, fields=fields: annonser.update(self.owner, ad, fields, read)
                )
                self.assertIn(detail, second)
                ad = self.fresh(ad)
                self.assertEqual((ad.body, ad.show_phone), ("Den visade texten", False))


class ValuableTest(AdTest):
    def data(self, **over):
        return {"band": "A", "in_reference": True, "stale": False, **over}

    def test_valuable(self):
        rabbit = self.rabbits(self.herds[0], 1, born=date.today() - timedelta(days=400))[0]
        for over, expected in [
            ({}, True),
            ({"band": "B"}, True),
            ({"band": "C"}, False),
            ({"band": "D"}, False),
            ({"band": "E"}, False),
            ({"band": None}, False),
            ({"in_reference": False}, False),
            ({"stale": True}, False),
        ]:
            with self.subTest(over=over):
                self.assertIs(annonser.advises_breeding(self.data(**over), rabbit), expected)
        for field, value in [("castration_date", date.today()), ("sex", "eunuch")]:
            with self.subTest(field=field):
                changed = db.Individual.get_by_id(rabbit.id)
                setattr(changed, field, value)
                self.assertFalse(annonser.advises_breeding(self.data(), changed))
        litter = db.Breeding.id == rabbit.breeding_id
        for days, expected in [(MAX_RABBIT_AGE_DAYS - 1, True), (MAX_RABBIT_AGE_DAYS, False)]:
            with self.subTest(days=days):
                db.Breeding.update(birth_date=date.today() - timedelta(days=days)).where(litter).execute()
                self.assertIs(annonser.advises_breeding(self.data(), db.Individual.get_by_id(rabbit.id)), expected)
        db.Breeding.update(birth_date=None).where(litter).execute()
        self.assertFalse(annonser.advises_breeding(self.data(), db.Individual.get_by_id(rabbit.id)))

    def test_is_valuable_reads_the_snapshot_of_the_origin_genebank(self):
        rabbit = self.rabbits(self.herds[0], 1, born=date.today() - timedelta(days=400))[0]
        with mock.patch.object(genetics_service, "snapshot_status", return_value=(None, False)) as status:
            self.assertFalse(annonser.is_valuable(rabbit))
        status.assert_called_once_with(self.herds[0].genebank_id)
        with mock.patch.object(genetics_service, "snapshot_status", side_effect=RuntimeError("no key")):
            self.assertFalse(annonser.is_valuable(rabbit))
        with (
            mock.patch.object(genetics_service, "snapshot_status", return_value=("snap", False)),
            mock.patch.object(genetics_service, "individual_genetics", return_value=self.data()) as genetics,
        ):
            self.assertTrue(annonser.is_valuable(rabbit))
        genetics.assert_called_once_with("snap", rabbit.number, alive=True, outside=False, stale=False)


class UnknownHerdTest(WritingTest):
    """Legacy data: the latest herd-tracking row names no herd."""

    def test_a_rabbit_with_an_unknown_herd_is_in_no_herd(self):
        both = self.published(self.rabbit, self.second)
        ht_row("TRANSFER", herd=None, individual=self.rabbit.id, herd_tracking_date=date.today())
        self.assertEqual(self.ids(both), [self.second.id])
        self.assertEqual(annonser.live_ads(), [both])
        offered = [r["id"] for r in annonser.form_basis(self.owner, self.herd)["rabbits"]]
        for ids in (offered, [r.id for r in annonser._in_herd(self.herd.id)]):
            self.assertNotIn(self.rabbit.id, ids)
            self.assertIn(self.second.id, ids)
        ads = db.Ad.select().count()
        self.refused(400, self.draft, self.rabbit, field="individuals")
        self.assertEqual(db.Ad.select().count(), ads)


class EndRaceTest(WritingTest):
    def test_the_right_revoked_while_end_waits_for_its_locks(self):
        keeper = self.keeper_with_grant(self.herd)
        ad = self.published()
        results = {}
        ending = in_thread(results, "end", lambda: annonser.end(keeper, ad) and "ended")
        try:
            with db.DB_PROXY.atomic():
                db.lock_individuals([self.rabbit.id])
                ending.start()
                self.assertTrue(until(lock_waiter))
                db.HerdAccessGrant.update(revoked_at=datetime.now()).execute()
        finally:
            join_started(ending)
        self.assertIn("Du kan inte ta bort", results["end"])
        self.assertIsNone(self.fresh(ad).ended_at)
