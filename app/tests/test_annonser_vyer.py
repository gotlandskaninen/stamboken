"""
What a rabbit ad shows, and to whom (#60), utils/annonser.py.

isort:skip_file
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from unittest import mock

import utils.annonser as annonser
import utils.database as db
import utils.orter as orter
import utils.rabbit_photo as rp
from PIL import Image
from utils.individual_commands import AssignPaperCertificate, execute

from tests.annonser_fixtures import AdTest
from tests.concurrency import in_thread
from tests.ht_helpers import ht_row


def anonymous(ad):
    return json.dumps(annonser.views(ad, None))


class ViewTest(AdTest):
    """self.rabbit (born 2026-05-04, in G1) has a mother who now lives in G2 and a father in G1."""

    def setUp(self):
        super().setUp()
        self.herd = self.herds[0]
        self.main = self.seller()
        self.main.phone = "070-000 00 00"
        self.main.save()
        self.color = db.Color.create(name="viltgrå", genebank=self.genebanks[0])
        self.rabbit, self.second = self.rabbits(self.herd, 2, born=date(2026, 5, 4))
        self.mother, self.father = self.rabbits(self.herd, 2)
        for rabbit, name in (
            (self.rabbit, "Greta"),
            (self.second, "Bertil"),
            (self.mother, "Mor"),
            (self.father, "Far"),
        ):
            rabbit.name, rabbit.color = name, self.color
            rabbit.save()
        litter = self.rabbit.breeding
        litter.mother, litter.father = self.mother, self.father
        litter.save()
        ht_row("TRANSFER", herd=self.herds[1], individual=self.mother, herd_tracking_date=date(2026, 1, 1))

    def published(self, *rabbits, user=None, **fields):
        return self.ad(user=user, individuals=list(rabbits or [self.rabbit]), **fields)

    def change(self, rabbit, **values):
        db.Individual.update(**values).where(db.Individual.id == rabbit.id).execute()

    def account(self, name, herd, email):
        user = self.user(name)
        return self.link(self.main_member(herd, email=email), user).user

    def add(self, rabbit, photographer=None, user=None):
        image = Image.new("RGB", (64, 48), (0, 200, 0))
        return str(rp.add(rabbit, user or self.owner, image, uuid.uuid4(), False, photographer).id)


class SecretTest(ViewTest):
    def secrets(self):
        numbers = (self.rabbit.number, self.mother.number, self.father.number)
        return (*numbers, self.herd.herd, self.rabbit.certificate, "2026-05-04", self.main.email, self.main.phone)

    def test_no_number_reaches_someone_who_is_not_a_member(self):
        self.add(self.rabbit)
        self.add(self.mother, user=self.admin)  # she lives in G2
        ad = self.published(show_phone=True, show_email=True)
        for audience in ("besattning", "medlem", "alla"):
            ad = annonser.update(self.owner, ad, {"audience": audience}, ad.updated_at)
            text = json.dumps(annonser.public_view(ad)) + anonymous(ad)
            for secret in self.secrets():
                with self.subTest(audience=audience, secret=secret):
                    self.assertNotIn(secret, text)
        member = json.dumps(annonser.member_view(ad))  # the same secrets are there to leak
        for number in (self.rabbit.number, self.mother.number, self.rabbit.certificate, "2026-05-04"):
            self.assertIn(number, member)
        for contact in (self.main.email, self.main.phone):
            self.assertNotIn(contact, member)

    def test_what_an_ad_shows(self):
        ad = self.published(price=400, body="Snäll.")
        view = annonser.public_view(ad)
        self.assertEqual(
            list(view),
            "id kind breed title body town region lat lon price audience published_at expires_at rabbits".split(),
        )
        self.assertEqual(
            (view["id"], view["breed"], view["title"], view["town"], view["region"], view["price"]),
            (ad.id, "gotlandskanin", "Greta", "Visby", "Gotland", 400),
        )
        self.assertEqual((view["lat"], view["lon"]), (ad.town_lat, ad.town_lon))
        self.assertEqual(view["published_at"], ad.published_at.isoformat())
        self.assertEqual(view["expires_at"], ad.expires_at.isoformat())
        parent = {"color": "viltgrå", "photo": None}
        self.assertEqual(
            view["rabbits"],
            [
                {
                    "name": "Greta",
                    "sex": "female",
                    "color": "viltgrå",
                    "rex": False,
                    "born_month": "2026-05",
                    "certificate": "papper",
                    "badge": None,
                    "photos": [],
                    "mother": {"name": "Mor", **parent},
                    "father": {"name": "Far", **parent},
                }
            ],
        )

    def test_show_number_shows_only_the_rabbits_number(self):
        ad = self.published(show_number=True)
        (rabbit,) = annonser.public_view(ad)["rabbits"]
        self.assertEqual(rabbit["number"], self.rabbit.number)
        text = anonymous(ad)
        for secret in (self.mother.number, self.father.number, self.rabbit.certificate, "2026-05-04"):
            self.assertNotIn(secret, text)

    def test_a_member_sees_the_numbers_whatever_the_audience(self):
        reader = self.account("kopare", self.herds[2], "m3@example.invalid")
        ad = self.published()
        for audience in ("besattning", "medlem", "alla"):
            ad = annonser.update(self.owner, ad, {"audience": audience}, ad.updated_at)
            (rabbit,) = annonser.views(ad, reader)["rabbits"]
            with self.subTest(audience=audience):
                self.assertEqual(
                    (rabbit["number"], rabbit["certificate_number"], rabbit["birth_date"]),
                    (self.rabbit.number, self.rabbit.certificate, "2026-05-04"),
                )
                self.assertEqual(
                    (rabbit["mother"]["number"], rabbit["father"]["number"]),
                    (self.mother.number, self.father.number),
                )

    def test_unknown_father(self):
        db.Breeding.update(father=None).where(db.Breeding.id == self.rabbit.breeding_id).execute()
        self.change(self.mother, death_date=date(2026, 6, 1))
        (rabbit,) = annonser.public_view(self.published())["rabbits"]
        self.assertIsNone(rabbit["father"])
        self.assertEqual(rabbit["mother"]["name"], "Mor")

    def test_a_rabbit_without_a_name_or_with_a_number_in_it(self):
        ad = self.published(self.rabbit, self.second)
        self.assertEqual(annonser.public_view(ad)["title"], "Greta och Bertil")
        for name in (None, "", "Greta G1274"):
            self.change(self.rabbit, name=name)
            with self.subTest(name=name):
                view = annonser.public_view(ad)
                self.assertEqual(view["title"], "Hona, viltgrå och Bertil")
                self.assertIsNone(view["rabbits"][0]["name"])
        # the register writes some colours with a capital
        db.Color.update(name="Viltgrå").where(db.Color.id == self.color.id).execute()
        self.assertEqual(annonser.public_view(ad)["title"], "Hona, viltgrå och Bertil")
        self.change(self.second, sex=None, color=None, name=None)
        self.assertEqual(annonser.public_view(ad)["title"], "Hona, viltgrå och Kanin")

    def test_names_are_checked_everywhere(self):
        ad = self.published()
        for bad in ("G1274-2512", "a@example.com"):
            for rabbit in (self.rabbit, self.mother, self.father):
                self.change(rabbit, name=bad)
            with self.subTest(bad=bad):
                self.assertNotIn(bad, anonymous(ad))

    def test_who_gets_the_numbers(self):
        def person(name, status="active", **fields):
            user = self.user(name)
            membership = db.Membership.create(membership_status=status)
            db.Member.create(first_name="Test", last_name="Person", membership=membership, user=user, **fields)
            return user

        ad = self.published()
        readers = [
            (None, False),
            (person("vilande", status="inactive"), False),
            (person("slutat", end_date=date.today()), False),
            (self.user("gammal", ("owner", self.herds[1].id)), False),
            (person("medlem"), True),
            (self.manager, True),
            (self.user("mforvaltare", ("manager", self.genebanks[1].id)), True),
            (self.admin, True),
        ]
        for user, sees in readers:
            (rabbit,) = annonser.views(ad, user)["rabbits"]
            for key in ("number", "certificate_number", "birth_date"):
                with self.subTest(user=user and user.email, key=key):
                    self.assertIs(key in rabbit, sees)

    def test_names_that_still_give_the_number(self):
        numbers = ("1274-2512", "GretaG1274-2512", "Greta_G1274-2512", "GX1-2512", "g 1274-2512")
        for number in numbers:
            self.add(self.rabbit, number)
        ad = self.published()
        for number in numbers:
            self.change(self.rabbit, name=number)
            with self.subTest(number=number):
                (rabbit,) = annonser.member_view(ad)["rabbits"]
                self.assertIsNone(rabbit["name"])
                self.assertEqual({p["photographer"] for p in rabbit["photos"]}, {None})
        for name in ("Greta 2", "Nr 12", "Anna-Karin"):
            self.change(self.rabbit, name=name)
            with self.subTest(name=name):
                self.assertEqual(annonser.public_view(ad)["title"], name)

    def test_a_deleted_ad(self):
        ad = self.published()
        db.Ad.delete_by_id(ad.id)
        with self.assertRaises(annonser.AdError) as caught:
            annonser.views(ad, None)
        self.assertEqual(caught.exception.status, 404)

    def test_the_band_is_nowhere(self):
        member = self.account("kopare", self.herds[2], "m3@example.invalid")
        ad = self.published(audience="besattning")
        text = "".join(json.dumps(annonser.views(ad, user), ensure_ascii=False) for user in (None, member, self.owner))
        for word in ("band", "valuable", "aveln"):
            self.assertNotIn(word, text)


class BadgeTest(ViewTest):
    def rabbit_now(self):
        return db.Individual.get_by_id(self.rabbit.id)

    def digital(self):
        self.change(self.rabbit, certificate=None, digital_certificate=100001)

    def check_paper(self):
        rabbit = self.rabbit_now()
        db.InboxDocument.create(
            item=db.InboxItem.create(kind="upload"),
            mime="image/jpeg",
            sha256="0" * 64,
            individual=rabbit,
            public_path="inkorg/kopia/x.jpg",
            saved_certificate=rabbit.certificate,
            saved_number=rabbit.number,
            verified_at=datetime.now(timezone.utc),
        )

    def shown(self):
        (rabbit,) = annonser.member_view(self.ad_)["rabbits"]
        return rabbit["certificate"], rabbit["badge"], rabbit["certificate_number"]

    def test_badge(self):
        self.ad_ = self.published()
        paper = self.rabbit.certificate
        self.assertEqual(self.shown(), ("papper", None, paper))
        self.check_paper()
        self.assertEqual(self.shown(), ("papper", "papper", paper))
        self.digital()
        self.assertEqual(self.shown(), ("digital", "digital_aldre", "100001"))
        db.DigitalCertificateV2.create(individual=self.rabbit, issued_by=self.admin, file_path="x.pdf", checksum="0")
        self.assertEqual(self.shown(), ("digital", "digital", "100001"))
        self.assertEqual(annonser.badge(self.rabbit_now()), "digital")

        number = self.rabbit.number
        execute(self.admin, self.rabbit.id, lambda ctx: [AssignPaperCertificate("P-77", number)])
        self.assertEqual(self.shown(), ("papper", None, "P-77"))
        self.check_paper()
        self.assertEqual(self.shown(), ("papper", "papper", "P-77"))

        self.change(self.rabbit, certificate=None)
        self.assertIsNone(annonser.badge(self.rabbit_now()))
        self.assertEqual(annonser.member_view(self.ad_)["rabbits"], [])  # not advertised without one


class PhotoViewTest(ViewTest):
    def test_the_photos(self):
        first = self.add(self.rabbit, "Anna Andersson")
        second = self.add(self.rabbit, "070-174 06 05")
        mothers = self.add(self.mother, "Anna", self.admin), self.add(self.mother, user=self.admin)
        for photo in mothers:  # the mother lives in another herd
            rp.change(db.RabbitPhoto.get_by_id(photo), self.admin, allowed=True)
        ad = self.published()
        (rabbit,) = annonser.member_view(ad)["rabbits"]
        self.assertEqual(
            rabbit["photos"],
            [{"id": first, "photographer": "Anna Andersson"}, {"id": second, "photographer": None}],
        )
        self.assertEqual(rabbit["mother"]["photo"], {"id": mothers[0], "photographer": "Anna"})
        # without an account: the photos, never who took them
        (rabbit,) = annonser.public_view(ad)["rabbits"]
        self.assertEqual(rabbit["photos"], [{"id": p, "photographer": None} for p in (first, second)])
        self.assertEqual(rabbit["mother"]["photo"], {"id": mothers[0], "photographer": None})
        rp.change(db.RabbitPhoto.get_by_id(mothers[1]), self.admin, first=True)
        rp.change(db.RabbitPhoto.get_by_id(second), self.owner, first=True)
        (rabbit,) = annonser.public_view(ad)["rabbits"]
        self.assertEqual([p["id"] for p in rabbit["photos"]], [second, first])
        self.assertEqual(rabbit["mother"]["photo"], {"id": mothers[1], "photographer": None})

    def test_a_photo_the_seller_took_follows_the_rabbit(self):
        photo = self.add(self.rabbit, "Anna")
        buyer = self.account("kopare", self.herds[1], "g2@example.invalid")
        self.published()
        ht_row("TRANSFER", herd=self.herds[1], individual=self.rabbit, herd_tracking_date=date.today())
        draft = {"individuals": [self.rabbit.id], "town": "Visby", "region": "Gotland", "audience": "alla"}
        ad = annonser.save_draft(buyer, {**draft, "photos": {photo: True}})
        ad = annonser.publish(buyer, ad, ad.updated_at)
        (rabbit,) = annonser.member_view(ad)["rabbits"]
        self.assertEqual(rabbit["photos"], [{"id": photo, "photographer": "Anna"}])


class ChosenPhotoTest(ViewTest):
    """The seller chooses (#841); a parent outside the seller's herd shows its photo only with the tick."""

    def ids(self, ad):
        (rabbit,) = annonser.public_view(ad)["rabbits"]
        return [p["id"] for p in rabbit["photos"]]

    def parent(self, ad, which):
        (rabbit,) = annonser.public_view(ad)["rabbits"]
        return rabbit[which]["photo"]

    def buyer_ad(self, **fields):
        buyer = self.account("kopare", self.herds[1], "g2@example.invalid")
        ht_row("TRANSFER", herd=self.herds[1], individual=self.rabbit, herd_tracking_date=date.today())
        draft = {"individuals": [self.rabbit.id], "town": "Visby", "region": "Gotland", "audience": "alla"}
        ad = annonser.save_draft(buyer, {**draft, **fields})
        return buyer, annonser.publish(buyer, ad, ad.updated_at)

    def test_an_earlier_owners_photo_is_chosen_only_by_the_buyer_or_with_the_tick(self):
        private = self.add(self.rabbit)
        ticked = self.add(self.rabbit)
        rp.change(db.RabbitPhoto.get_by_id(ticked), self.owner, allowed=True)
        buyer, ad = self.buyer_ad()
        self.assertEqual(self.ids(ad), [ticked])
        # it may be chosen
        ad = annonser.update(buyer, ad, {"photos": {private: True}}, ad.updated_at)
        self.assertEqual(self.ids(ad), [private, ticked])

    def test_the_seller_leaves_one_out_and_a_later_one_does_not_come_by_itself(self):
        first, second = self.add(self.rabbit), self.add(self.rabbit)
        ad = self.published(photos={first: True, second: False})
        self.assertEqual(self.ids(ad), [first])
        later = self.add(self.rabbit)
        self.assertEqual(self.ids(ad), [first])
        ad = annonser.update(self.owner, ad, {"body": "Ny text"}, ad.updated_at)
        ad = annonser.update(self.owner, ad, {"individuals": [self.rabbit.id]}, ad.updated_at)
        self.assertEqual(self.ids(ad), [first])
        self.assertEqual(annonser.edit_view(ad)["fields"]["photos"], {first: True, second: False, later: False})
        ad = annonser.update(self.owner, ad, {"photos": {later: True}}, ad.updated_at)  # uploaded from the form
        self.assertEqual(self.ids(ad), [first, later])

    def test_a_rabbit_added_to_an_ad_that_is_out_shows_only_what_the_seller_ticked(self):
        mine = self.add(self.second)
        ad = self.published()
        both = {"individuals": [self.rabbit.id, self.second.id]}
        ad = annonser.update(self.owner, ad, both, ad.updated_at)
        self.assertEqual(annonser.public_view(ad)["rabbits"][1]["photos"], [])
        ad = annonser.update(self.owner, ad, {"photos": {mine: True}}, ad.updated_at)
        self.assertEqual([p["id"] for p in annonser.public_view(ad)["rabbits"][1]["photos"]], [mine])

    def test_a_photo_the_form_did_not_list_stays_hidden_in_an_ad_that_is_out(self):
        listed = self.add(self.second)
        ad = self.published()
        later = self.add(self.second)  # after the preview, before the save
        fields = {"individuals": [self.rabbit.id, self.second.id], "photos": {listed: True}}
        ad = annonser.update(self.owner, ad, fields, ad.updated_at)
        self.assertEqual([p["id"] for p in annonser.public_view(ad)["rabbits"][1]["photos"]], [listed])
        self.assertIsNone(annonser.picture(None, ad.id, later, "stor"))

    def test_a_parent_in_the_same_ad_shows_no_photo_the_seller_left_out(self):
        photo = self.add(self.father, user=self.admin)
        ad = self.published(self.rabbit, self.father, photos={photo: False})
        for rabbit in annonser.public_view(ad)["rabbits"]:
            self.assertNotIn(photo, str(rabbit))
        self.assertIsNone(annonser.picture(None, ad.id, photo, "stor"))

    def test_a_photo_the_form_did_not_list_is_hidden_at_the_first_publication(self):
        listed = self.add(self.rabbit)
        later = self.add(self.rabbit)  # uploaded after the form listed the photos, before its first save
        draft = self.published(publish=False, photos={listed: True})
        ad = annonser.publish(self.owner, draft, draft.updated_at)
        self.assertEqual(self.ids(ad), [listed])
        self.assertIsNone(annonser.picture(None, ad.id, later, "stor"))

    def test_the_form_gets_no_sold_rabbits_photos(self):
        mine, sold = self.add(self.rabbit), self.add(self.second)
        ad = self.published(self.rabbit, self.second)
        ht_row("TRANSFER", herd=self.herds[1], individual=self.second, herd_tracking_date=date.today())
        fields = annonser.edit_view(ad)["fields"]
        self.assertEqual(fields["photos"], {mine: True})
        self.assertNotIn(sold, fields["photos"])

    def test_the_form_reads_the_saved_version_whole(self):
        ad = self.published()
        stale = db.Ad.get_by_id(ad.id)
        annonser.update(self.owner, ad, {"body": "Ny text"}, ad.updated_at)
        self.assertEqual(annonser.edit_view(stale)["fields"]["body"], "Ny text")

    def test_the_preview_is_what_is_saved(self):
        first, second = self.add(self.rabbit), self.add(self.rabbit)
        ad = self.published()
        shown = annonser.preview(self.owner, ad, {"photos": {first: False}})["utan_konto"]["rabbits"][0]["photos"]
        self.assertEqual([p["id"] for p in shown], [second])
        self.assertEqual(self.ids(ad), [first, second])

    def test_a_parent_in_the_own_herd_and_elsewhere(self):
        fathers = self.add(self.father, user=self.admin)  # in the seller's herd, not ticked
        mothers = self.add(self.mother, user=self.admin)  # in another herd, not ticked
        ad = self.published()
        self.assertEqual(self.parent(ad, "father")["id"], fathers)
        self.assertIsNone(self.parent(ad, "mother"))
        self.assertIsNone(annonser.preview(self.owner, ad, {})["utan_konto"]["rabbits"][0]["mother"]["photo"])
        for user in (None, self.owner):
            self.assertIsNone(annonser.picture(user, ad.id, mothers, "stor"))
        photo = rp.change(db.RabbitPhoto.get_by_id(mothers), self.admin, allowed=True)
        self.assertEqual(self.parent(ad, "mother")["id"], mothers)
        self.assertIsNotNone(annonser.picture(None, ad.id, mothers, "stor"))
        rp.change(photo, self.admin, allowed=False)
        self.assertIsNone(self.parent(ad, "mother"))
        self.assertIsNone(annonser.picture(None, ad.id, mothers, "stor"))

    def test_a_parent_sold_while_the_ad_is_out(self):
        photo = self.add(self.father, user=self.admin)
        ad = self.published()
        self.assertIsNotNone(annonser.picture(None, ad.id, photo, "stor"))
        outside = db.Herd.create(herd="GX1", genebank=self.genebanks[0])
        ht_row("TRANSFER", herd=outside, individual=self.father, herd_tracking_date=date.today())
        self.assertIsNone(self.parent(ad, "father"))
        self.assertIsNone(annonser.picture(None, ad.id, photo, "stor"))

    def test_a_photo_that_is_not_chosen_is_not_at_its_address(self):
        first, second = self.add(self.rabbit), self.add(self.rabbit)
        ad = self.published(photos={first: True, second: False})
        other = self.account("annan", self.herds[1], "g2@example.invalid")
        for user in (None, other):
            self.assertIsNotNone(annonser.picture(user, ad.id, first, "stor"))
            self.assertIsNone(annonser.picture(user, ad.id, second, "stor"))
        self.assertIsNotNone(annonser.picture(self.owner, ad.id, second, "stor"))  # to choose it again


class ViewerTest(ViewTest):
    FLAGS = "signed_in is_member is_advertiser may_contact can_message has_phone has_email removes_as".split()

    def assert_viewer(self, ad, user, *expected):
        # as JSON, so that "" or a phone number does not pass for False
        viewer = annonser.views(ad, user)["viewer"]
        self.assertEqual(json.dumps(viewer), json.dumps(dict(zip(self.FLAGS, expected, strict=True))))

    def test_the_viewer_flags(self):
        T, F = True, False
        co_owner = self.keeper_with_grant(self.herd)
        no_right = self.user("medlem")  # an active member without a herd
        membership = db.Membership.create()
        db.Member.create(first_name="Test", last_name="Person", membership=membership, user=no_right)
        with_right = self.account("annan", self.herds[2], "m3@example.invalid")
        resting = self.account("vilande", self.herds[1], "vilande@example.invalid")
        db.Membership.update(membership_status="inactive").where(
            db.Membership.id == self.herds[1].membership_id
        ).execute()
        manager_with_right = self.keeper_with_grant(self.herd)
        manager_with_right.add_role("manager", self.genebanks[0].id)
        manager_with_right = db.User.get_by_id(manager_with_right.id)
        ad = self.published(audience="besattning", show_phone=True, show_email=True)
        # signed_in, is_member, is_advertiser, may_contact, can_message, has_phone, has_email, removes_as
        self.assert_viewer(ad, None, F, F, F, F, F, F, F, None)
        self.assert_viewer(ad, self.owner, T, T, T, T, T, T, T, "egen")
        self.assert_viewer(ad, co_owner, T, T, F, T, T, T, T, "egen")
        self.assert_viewer(ad, self.manager, T, F, F, T, T, T, T, "forening")
        self.assert_viewer(ad, manager_with_right, T, T, F, T, T, T, T, "egen")
        self.assert_viewer(ad, no_right, T, T, F, F, F, F, F, None)
        self.assert_viewer(ad, resting, T, F, F, F, F, F, F, None)

        db.Member.update(email=None).where(db.Member.id == self.main.id).execute()
        self.assert_viewer(ad, with_right, T, T, F, F, F, F, F, None)
        ad = annonser.update(self.owner, ad, {"audience": "alla"}, ad.updated_at)
        self.assert_viewer(ad, None, F, F, F, T, F, T, F, None)
        db.Member.update(phone=" ").where(db.Member.id == self.main.id).execute()
        self.assert_viewer(ad, None, F, F, F, T, F, F, F, None)

    def test_no_contact_details_without_the_ticks(self):
        viewer = annonser.views(self.published(), None)["viewer"]
        self.assertEqual((viewer["may_contact"], viewer["has_phone"], viewer["has_email"]), (True, False, False))

    def test_one_reading(self):
        ad = self.published(show_number=True)
        number, listed = self.rabbit.number, annonser._listed
        results = {}

        def change():
            db.Ad.update(show_number=False).where(db.Ad.id == ad.id).execute()
            self.change(self.rabbit, number="G1-99999")

        def meanwhile(ad_id):
            if not results:
                writer = in_thread(results, "change", change)
                writer.start()
                writer.join(10)
            return listed(ad_id)

        with mock.patch.object(annonser, "_listed", meanwhile):
            (rabbit,) = annonser.views(ad, None)["rabbits"]
        self.assertEqual(results, {"change": None})
        self.assertEqual(rabbit["number"], number)
        (rabbit,) = annonser.views(ad, None)["rabbits"]  # `ad` is read again, not taken as it was passed
        self.assertNotIn("number", rabbit)


class EditTest(ViewTest):
    def test_the_edit_view(self):
        ad = self.published(self.rabbit, self.second, price=400, show_phone=True)
        ht_row("TRANSFER", herd=self.herds[1], individual=self.second, herd_tracking_date=date.today())
        ad = db.Ad.get_by_id(ad.id)
        view = annonser.edit_view(ad)
        json.dumps(view)
        self.assertEqual(list(view), ["kind", "state", "reason", "updated_at", "expires_at", "fields", "underlag"])
        self.assertEqual(view["expires_at"], annonser._iso(ad.expires_at))
        self.assertEqual((view["state"], view["updated_at"]), ("publik", ad.updated_at.isoformat()))
        self.assertEqual(
            view["fields"],
            {
                "individuals": [self.rabbit.id],
                "body": "",
                "town": "Visby",
                "region": "Gotland",
                "price": 400,
                "audience": "alla",
                "show_phone": True,
                "show_email": False,
                "show_number": False,
                "koharen": False,
                "photos": {},
            },
        )
        self.assertEqual(view["underlag"], annonser.form_basis(self.owner, self.herd, ad))

    def test_a_parent_without_a_name(self):
        self.change(self.mother, name=None)
        db.Individual.update(breeding=None).where(db.Individual.id == self.second.id).execute()
        listed = {r["id"]: r for r in annonser.form_basis(self.owner, self.herd)["rabbits"]}
        self.assertEqual(listed[self.rabbit.id]["mother"], self.mother.number)
        self.assertEqual((listed[self.second.id]["mother"], listed[self.second.id]["father"]), (None, None))

    def test_mina_gives_the_reason_for_what_the_seller_cannot_do(self):
        def reasons(user):
            return [ad["reason"] for ad in annonser.own_ads(user)]

        ad = self.published()
        annonser.save_draft(self.owner, {"individuals": [self.second.id]})
        self.assertEqual(reasons(self.owner), [None, None])
        db.Ad.update(expires_at=annonser._now() - timedelta(days=1)).where(db.Ad.id == ad.id).execute()
        self.assertEqual(reasons(self.owner), [None, None])
        db.Membership.update(membership_status="inactive").where(db.Membership.id == self.herd.membership_id).execute()
        self.assertEqual(reasons(self.owner), ["ratt", "ratt"])

    def test_the_form_basis(self):
        db.Membership.update(postal_code="621 55").where(db.Membership.id == self.herd.membership_id).execute()
        self.change(self.second, death_date=date(2026, 6, 1))
        basis = annonser.form_basis(self.owner, self.herd)
        self.assertEqual(list(basis), ["rabbits", "town", "region", "phone", "email"])
        self.assertEqual(
            (basis["town"], basis["region"], basis["phone"], basis["email"]),
            ("Visby", "Gotland", self.main.phone, self.main.email),
        )
        listed = {r["id"]: r for r in basis["rabbits"]}  # beside DatabaseTest's own rabbits
        self.assertIn(self.father.id, listed)
        self.assertNotIn(self.second.id, listed)  # dead
        self.assertNotIn(self.mother.id, listed)  # lives in G2
        self.assertEqual(
            listed[self.rabbit.id],
            {
                "id": self.rabbit.id,
                "number": self.rabbit.number,
                "name": "Greta",
                "sex": "female",
                "color": "viltgrå",
                "born": "2026-05-04",
                "certificate": "papper",
                "valuable": False,
                "badge": None,
                "breed": "gotlandskanin",
                "mother": self.mother.name,
                "father": self.father.name,
                "taken": False,
            },
        )
        with self.assertRaises(annonser.AdError) as caught:
            annonser.form_basis(self.manager, self.herd)
        self.assertEqual(caught.exception.status, 403)

    def test_a_keeper_gets_their_own_details(self):
        keeper = self.keeper_with_grant(self.herd)
        own = db.Member.get(db.Member.user == keeper.id)
        own.phone = "070-000 00 01"
        own.save()
        for membership, code in ((self.herd.membership_id, "621 55"), (own.membership_id, "623 55")):
            db.Membership.update(postal_code=code).where(db.Membership.id == membership).execute()
        basis = annonser.form_basis(keeper, self.herd)
        town = orter.by_postal_code("623 55")
        self.assertNotEqual(town, orter.by_postal_code("621 55"))
        self.assertEqual(
            (basis["phone"], basis["email"], basis["town"], basis["region"]),
            (own.phone, own.email, town.name, town.region),
        )

    def test_the_states(self):
        ad = self.published(publish=False)
        self.assertEqual(annonser.edit_view(ad)["state"], "utkast")
        ad = annonser.publish(self.owner, ad, ad.updated_at)
        ht_row("TRANSFER", herd=self.herds[1], individual=self.rabbit, herd_tracking_date=date.today())
        self.assertEqual(annonser.edit_view(ad)["state"], "vilar")
        ad.expires_at = ad.published_at
        ad.save()
        self.assertEqual(annonser.edit_view(ad)["state"], "utgangen")
        ad = annonser.end(self.owner, ad)
        self.assertEqual(annonser.edit_view(ad)["state"], "borttagen")
