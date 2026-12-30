"""
Wanted ads (#60): kind "sok", by any active member, with or without a herd.

isort:skip_file
"""

from datetime import datetime, timedelta, timezone

import utils.annonser as annonser
import utils.annonser_kontakt as kontakt
import utils.database as db

from tests.test_annonser_api import BASE
from tests.test_annonser_kontakt import OUTSIDER, ContactTest

WANTED = {"kind": "sok", "title": "Hona till min besättning", "body": "Gärna viltgrå.", "breed": "bada"}
PLACE = {"town": "Visby", "region": "Gotland"}
MEMBERS_ONLY = "Bara medlemmar kan svara på den här annonsen."


class SokTest(ContactTest):
    """self.buyer is an active member without a herd, and the advertiser here."""

    def call(self, user, method, path="", status=200, **body):
        url = f"{BASE}/{path}" if path else BASE
        return self.ok(self.client_of(user).open(url, method=method, json=body or None), status)

    def draft(self, user=None, status=201, **fields):
        user = user or self.buyer
        fields = {**WANTED, **PLACE, "konto": f"konto-{user.id}", **fields}
        return self.call(user, "POST", status=status, **fields)

    def publish(self, ad, user=None, status=200):
        seen = db.Ad.get_by_id(ad["id"]).updated_at.isoformat()
        return self.call(user or self.buyer, "POST", f"{ad['id']}/publicera", status, seen_updated_at=seen)

    def wanted(self, **fields):
        return self.publish(self.draft(**fields)) | {"id": db.Ad.select().order_by(db.Ad.id.desc()).first().id}

    def change(self, ad, user=None, status=200, **fields):
        fields["seen_updated_at"] = db.Ad.get_by_id(ad["id"]).updated_at.isoformat()
        return self.call(user or self.buyer, "PATCH", str(ad["id"]), status, **fields)

    def listed(self, user=None):
        return [ad for ad in self.call(user, "GET")["ads"] if ad["kind"] == "sok"]

    def end_membership(self):
        membership = db.Membership.update(membership_status="inactive")
        membership.where(db.Membership.id == self.buyer_member.membership_id).execute()


class WritingSokTest(SokTest):
    def test_a_member_without_a_herd_writes_changes_extends_and_removes(self):
        draft = self.draft(show_email=True)
        self.assertEqual((draft["kind"], draft["state"]), ("sok", "utkast"))
        self.assertEqual(
            draft["fields"],
            {**WANTED, **PLACE, "show_phone": False, "show_email": True, "koharen": False},
        )
        self.assertEqual(draft["underlag"]["email"], "kopare@example.com")
        self.assertEqual(draft["underlag"]["rabbits"], [])
        ad = db.Ad.get_by_id(draft["id"])
        self.assertEqual((ad.herd_id, ad.genebank_id, ad.audience), (None, None, "medlem"))
        preview = self.call(self.buyer, "POST", f"{draft['id']}/forhandsgranska")
        self.assertEqual(preview["utan_konto"]["title"], WANTED["title"])
        self.assertFalse(preview["utan_konto"]["viewer"]["may_contact"])
        self.assertTrue(preview["medlem"]["viewer"]["may_contact"])

        self.assertEqual(self.publish(draft)["state"], "publik")
        (view,) = self.listed()
        self.assertEqual(
            (view["breed"], view["title"], view["rabbits"], view["price"], view["audience"]),
            ("bada", WANTED["title"], [], None, "medlem"),
        )
        self.assertNotIn("koharen", view)
        self.assertEqual(self.call(None, "GET", str(draft["id"]))["kind"], "sok")

        changed = self.change(draft, breed="mellerudskanin", title="Hane sökes", kind="sok")
        self.assertEqual(changed["fields"]["breed"], "mellerudskanin")
        self.assertEqual(self.listed()[0]["breed"], "mellerudskanin")
        self.assertEqual(self.call(self.buyer, "GET", f"{draft['id']}/redigera")["fields"]["title"], "Hane sökes")
        self.assertEqual(self.call(self.buyer, "POST", f"{draft['id']}/forlang")["state"], "publik")
        (mine,) = self.call(self.buyer, "GET", "mina")["ads"]
        self.assertEqual(
            (mine["kind"], mine["title"], mine["state"], mine["reason"], mine["extendable"]),
            ("sok", "Hane sökes", "publik", None, True),
        )
        self.assertEqual(self.call(self.buyer, "POST", f"{draft['id']}/avsluta"), {"state": "borttagen"})
        self.assertEqual(self.listed(), [])

    def test_the_form_of_a_new_wanted_ad(self):
        basis = self.call(self.buyer, "GET", "underlag?typ=sok")
        self.assertEqual((basis["rabbits"], basis["email"]), ([], "kopare@example.com"))
        self.call(self.user("utanmedlem"), "GET", "underlag?typ=sok", 403)

    def test_fields_of_the_other_kind_are_refused(self):
        for field, value in (("individuals", []), ("price", 100), ("audience", "alla"), ("show_number", True)):
            with self.subTest(field=field):
                self.assertEqual(self.draft(status=400, **{field: value})["field"], field)
        draft = self.draft()
        self.assertEqual(self.change(draft, status=400, price=None)["field"], "price")
        self.assertEqual(self.change(draft, status=400, kind="salj")["field"], "kind")
        self.assertEqual(self.draft(status=400, kind="byte")["field"], "kind")
        self.assertEqual(self.draft(status=400, breed="angora")["field"], "breed")
        self.assertEqual(self.draft(status=400, breed=None)["field"], "breed")
        for field, value in (("title", "Hej"), ("breed", "bada")):
            with self.subTest(field=field):
                answer = self.change({"id": self.listing.id}, self.owner, 400, **{field: value})
                self.assertEqual(answer["field"], field)
        self.assertEqual(self.change({"id": self.listing.id}, self.owner, 400, kind="sok")["field"], "kind")

    def test_what_publishing_needs(self):
        for field, value in (
            ("title", ""),
            ("title", "Hona med ring 070-000 00 00"),
            ("body", "Skriv till a@example.com"),
            ("town", None),
        ):
            with self.subTest(field=field, value=value):
                draft = self.draft(**({field: value} if field != "town" else {"town": None, "region": None}))
                self.assertEqual(self.publish(draft, status=400)["field"], field)
        for title in ("x" * 81, "Hona\nsökes", "Hona\u2028sökes", 7):
            with self.subTest(title=title):
                self.assertEqual(self.draft(status=400, title=title)["field"], "title")
        self.assertEqual(self.publish(self.draft(title="x" * 80, body=""))["state"], "publik")
        db.Member.update(email=None).where(db.Member.id == self.buyer_member.id).execute()
        self.assertEqual(self.publish(self.draft(), status=400)["field"], "show_phone")


class RightsSokTest(SokTest):
    def test_only_an_active_member_writes(self):
        self.draft(self.user("utanmedlem"), status=403)
        self.end_membership()
        self.draft(status=403)

    def test_an_ended_membership_hides_the_ad(self):
        ad = self.wanted()
        self.end_membership()
        self.assertEqual(self.listed(), [])
        self.call(None, "GET", str(ad["id"]), 404)
        (mine,) = self.call(self.buyer, "GET", "mina")["ads"]
        self.assertEqual((mine["state"], mine["reason"], mine["extendable"]), ("vilar", "ratt", True))
        self.assertIn("medlemskap", self.change(ad, status=403, body="Ny")["detail"])
        self.call(self.buyer, "POST", f"{ad['id']}/forlang", 403)
        db.Ad.update(expires_at=datetime.now(timezone.utc)).where(db.Ad.id == ad["id"]).execute()
        (mine,) = self.call(self.buyer, "GET", "mina")["ads"]
        self.assertEqual((mine["state"], mine["reason"]), ("utgangen", "ratt"))
        self.call(self.buyer, "POST", f"{ad['id']}/avsluta")

    def test_a_keeper_and_the_family_change_nothing(self):
        ad = self.wanted()
        family = self.user("familj")
        self.link(
            db.Member.create(
                first_name="Test", last_name="Familj", membership=self.buyer_member.membership, role="familjemedlem"
            ),
            family,
        )
        for user in (family, self.keeper_with_grant(self.herds[0]), self.owner):
            with self.subTest(user=user.username):
                self.change(ad, user, 403, body="Ny")
                self.call(user, "GET", f"{ad['id']}/redigera", 403)
                self.call(user, "POST", f"{ad['id']}/avsluta", 403)

    def test_who_removes_it(self):
        gotland = self.manager  # manages the first genebank
        mellerud = self.user("mforvaltare", ("manager", self.genebanks[1].id))
        for breed, refused, remover, reply_to in (
            ("gotlandskanin", mellerud, gotland, "gotlandskanin@gotlandskaninen.se"),
            ("mellerudskanin", gotland, mellerud, "mellerudskanin@gotlandskaninen.se"),
            ("bada", None, mellerud, "gotlandskanin@gotlandskaninen.se, mellerudskanin@gotlandskaninen.se"),
            ("bada", None, self.admin, "gotlandskanin@gotlandskaninen.se, mellerudskanin@gotlandskaninen.se"),
        ):
            with self.subTest(breed=breed, remover=remover.username):
                ad = self.wanted(breed=breed)
                if refused:
                    self.call(refused, "POST", f"{ad['id']}/avsluta", 403, note="Nej")
                self.call(remover, "POST", f"{ad['id']}/avsluta", note="Bryter mot reglerna")
                (message,) = [m for m in self.send_all() if "borttagen" in m["Subject"]]
                self.assertEqual(message["Reply-To"], reply_to)
                self.assertIn(WANTED["title"], message.get_content())


class ContactSokTest(SokTest):
    def test_only_members_reply(self):
        ad = db.Ad.get_by_id(self.wanted(show_email=True)["id"])
        nobody = self.user("utanmedlem")
        for user in (None, nobody, self.manager, self.admin):  # the staff here are no members
            with self.subTest(user=user and user.username):
                view = self.call(user, "GET", str(ad.id))
                self.assertEqual((view["title"], view["viewer"]["may_contact"]), (WANTED["title"], False))
                if user:
                    self.call(user, "POST", f"{ad.id}/kontaktuppgifter", 403)
                self.assertEqual(self.reply(ad, user, status=403, email=OUTSIDER)["detail"], MEMBERS_ONLY)
        self.send_all()
        self.reply(ad, self.owner)
        (message,) = self.send_all()
        self.assertEqual(message["To"], "kopare@example.com")
        self.assertIn(WANTED["title"], message.get_content())
        self.assertNotIn("kaninen såld", message.get_content())

    def test_a_report_goes_to_the_breeds_addresses(self):
        for breed, expected in (
            ("gotlandskanin", ["gotlandskanin@gotlandskaninen.se"]),
            ("mellerudskanin", ["mellerudskanin@gotlandskaninen.se"]),
            ("bada", ["gotlandskanin@gotlandskaninen.se", "mellerudskanin@gotlandskaninen.se"]),
        ):
            with self.subTest(breed=breed):
                ad = self.wanted(breed=breed)
                self.send_all()
                self.post(None, f"{ad['id']}/anmal", body="Det här stämmer inte.")
                self.assertEqual(sorted(m["To"] for m in self.send_all()), expected)
        ad = db.Ad.get_by_id(ad["id"])
        annonser.delete_messages(db.AdMessage.ad == ad.id)
        self.assertEqual([row.trash_sent_copy for row in self.mails("annons.anmalan")][-2:], [True, True])

    def test_the_reminder_the_link_and_the_purge(self):
        ad = self.wanted()
        now = datetime.now(timezone.utc)
        db.Ad.update(expires_at=now + timedelta(days=3)).where(db.Ad.id == ad["id"]).execute()
        self.send_all()
        self.assertEqual(kontakt.remind(now), 1)
        (message,) = self.send_all()
        self.assertIn(WANTED["title"], message.get_content())
        self.assertNotIn("kaninen såld", message.get_content())
        token = message.get_content().split("/annonser/forlang#")[1].split()[0]
        link = self.post(None, "lank/visa", 200, token=token)
        self.assertEqual((link["title"], link["may_extend"]), (WANTED["title"], True))
        self.post(None, "lank/forlang", 200, token=token)
        self.assertGreater(db.Ad.get_by_id(ad["id"]).expires_at, now + timedelta(days=80))
        kontakt.purge(now + timedelta(days=200))
        self.assertIsNone(db.Ad.get_or_none(db.Ad.id == ad["id"]))

    def test_erasing_the_member(self):
        ad = self.wanted()
        with db.DATABASE.atomic():
            annonser.lock_ads([self.buyer_member.id])
            annonser.erase_member(self.buyer_member.id, ())
        self.assertIsNone(db.Ad.get_or_none(db.Ad.id == ad["id"]))
