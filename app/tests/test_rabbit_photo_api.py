"""
The endpoints for a rabbit's photos (#703), blueprints/rabbit_photos.py. All photos are generated here.

isort:skip_file
"""

import io
import os
import unittest
import uuid
from datetime import date, datetime, timedelta, timezone
from unittest import mock

import herdbook
import pillow_heif
import utils.data_access as da
import utils.database as db
import utils.rabbit_photo as rp
import utils.settings as settings
from blueprints.common import DEMO_EXPORT_REFUSED
from blueprints.uploads import MAX_FILE_REQUEST
from herdbook import APP, limiter
from pdfrw import PdfReader
from PIL import Image
from utils import herd_tracking, individual_commands
from utils.cert_acess import filename_part, get_certificate, get_certificate_data

from tests.ht_helpers import ht_row
from tests.inbox_fixtures import encoded, pdf
from tests.test_rabbit_photo import BLUE, GREEN, RED, PhotoTest, colour_of, image
from tests.test_uploads import _bomb_png

pillow_heif.register_heif_opener()

DEMO = "Bilder går bara att ändra i riktiga Stamboken."


def jpeg(colour=RED, size=(64, 48)):
    return encoded(image(colour, size))


class ApiTest(PhotoTest):
    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        super().setUp()

    def client(self, user=None):
        client = APP.test_client(use_cookies=True)
        if user is not None:
            resp = client.post("/api/login", json={"username": user.email, "password": "pass"})
            self.assertEqual(resp.status_code, 200)
        return client

    def post(self, client, data=None, *, number=None, photo_id=None, **form):
        fields = {"id": str(photo_id or uuid.uuid4()), "individual_id": str(self.rabbit.id), **form}
        fields["file"] = (io.BytesIO(jpeg() if data is None else data), "photo.jpg")
        return client.post(f"/api/v2/individual/{number or self.NUMBER}/foton", data=fields)

    def listing(self, client, number=None):
        return client.get(f"/api/v2/individual/{number or self.NUMBER}/foton")

    def url(self, photo, size=None):
        return f"/api/v2/foton/{photo.id}" + (f"/{size}" if size else "")

    def caretaker(self):
        membership = db.Membership.create(member_number=6, membership_status="active")
        self.g1.membership = membership
        self.g1.save()
        user = self._user("skotare", "viewer", self.genebanks[0].id)
        member = db.Member.create(
            membership=membership, first_name="Test", last_name="Skötare", role="skotare", user=user
        )
        db.HerdAccessGrant.create(member=member, herd=self.g1, granted_by=self.admin)
        return user

    def assert_no_store(self, resp):
        self.assertEqual((resp.status_code, resp.mimetype), (200, "image/jpeg"), resp.data[:200])
        self.assertEqual(resp.headers["Cache-Control"], "no-store, private")


class TestPhotos(ApiTest):
    def test_who_may_see_and_change(self):
        photo = self.add(RED)
        other_genebank = self._user("other", "manager", self.genebanks[1].id)
        for user, may_edit in (
            (self.owner, True),
            (self.caretaker(), True),
            (self.buyer, False),  # another herd of the genebank: sees, changes nothing
            (self.manager, True),
        ):
            with self.subTest(user=user.email):
                client = self.client(user)
                body = self.listing(client).get_json()
                self.assertEqual((body["may_edit"], body["max"]), (may_edit, 8))
                # the uploader alone may tick; who may edit may take the tick back
                expected = {
                    "id": str(photo.id),
                    "first": True,
                    "allowed": False,
                    "photographer": None,
                    "large": False,
                    "may_tick": user == self.owner,
                    "may_untick": may_edit,
                    "in_ad_from_start": True,
                }
                self.assertEqual(body["photos"], [expected])
                self.assert_no_store(client.get(self.url(photo, "liten")))
                self.assert_no_store(client.get(self.url(photo, "stor")))
                ticked = client.patch(self.url(photo), json={"allowed": True})
                self.assertEqual(ticked.status_code, 200 if user == self.owner else 403)
                changed = client.patch(self.url(photo), json={"first": True})
                self.assertEqual(changed.status_code, 200 if may_edit else 403)
                self.assertEqual(self.post(client).status_code, 201 if may_edit else 403)
                for extra in rp.photos(self.rabbit)[1:]:
                    rp.remove(extra, self.seller)
                rp.change(photo, self.seller, allowed=False)
        rp.change(photo, self.seller, allowed=True)  # ticked, and still unknown to a stranger
        for user, status in ((other_genebank, 404), (None, 401)):
            with self.subTest(user=user and user.email):
                client = self.client(user)
                statuses = [
                    self.listing(client).status_code,
                    self.post(client).status_code,
                    client.get(self.url(photo, "liten")).status_code,
                    client.patch(self.url(photo), json={"first": True}).status_code,
                    client.delete(self.url(photo)).status_code,
                    client.patch(self.url(photo), json={"allowed": False}).status_code,
                ]
                self.assertEqual(statuses, [status] * 6)
        self.assertIsNotNone(self.fresh(photo).allowed_at)

    def test_a_photo_from_before_is_served_from_the_public_file(self):
        photo = self.legacy(GREEN)
        client = self.client(self.owner)
        self.assertEqual(client.get(self.url(photo, "stor")).data, open(self.public(), "rb").read())
        self.assertEqual(client.get(self.url(photo, "liten")).data, open(self.public("_thumb"), "rb").read())
        os.remove(self.public())
        self.assertEqual(client.get(self.url(photo, "stor")).status_code, 404)
        self.assertEqual(client.get(self.url(photo, "original")).status_code, 404)  # unticked: no download

    def test_the_buyer_removes_the_sellers_ticked_photo(self):
        theirs = self.add(RED, allowed=True)
        self.sell()
        manager = self.client(self.manager)
        tillatna = f"/api/v2/foton/tillatna?genebank={self.genebanks[0].id}"
        self.assertEqual(len(manager.get(tillatna).get_json()["photos"]), 1)
        self.assertEqual(self.client(self.buyer).delete(self.url(theirs)).status_code, 204)

        self.assertIsNone(self.fresh(theirs))
        self.assertEqual(self.listing(manager).get_json()["photos"], [])
        self.assertEqual(manager.get(tillatna).get_json()["photos"], [])
        self.assertEqual(self.private_files(), [])
        self.assertEqual(os.listdir(self.kaniner), [])

    def test_the_buyer_cannot_speak_for_the_sellers_photo(self):
        theirs = self.add(RED)
        self.sell()
        client = self.client(self.buyer)
        own = self.post(client).get_json()
        for body in ({"allowed": True}, {"photographer": "Testfotografen"}):
            self.assertEqual(client.patch(self.url(theirs), json=body).status_code, 403, body)
        first, second = self.listing(client).get_json()["photos"]
        self.assertEqual((first["may_tick"], first["may_untick"]), (False, True))
        self.assertEqual((second["id"], second["may_tick"], second["may_untick"]), (own["id"], True, True))
        resp = client.patch(f"/api/v2/foton/{own['id']}", json={"allowed": True, "photographer": "Testfotografen"})
        self.assertEqual(resp.status_code, 200)

    def test_the_seller_after_the_sale(self):
        theirs = self.add(RED, allowed=True)
        other = self.add(GREEN)
        self.sell()
        client = self.client(self.seller)
        photos = self.listing(client).get_json()["photos"]
        self.assertEqual([p["id"] for p in photos], [str(theirs.id), str(other.id)])
        self.assertEqual([(p["may_tick"], p["may_untick"]) for p in photos], [(False, True), (False, True)])
        self.assertEqual(self.post(client).status_code, 403)
        self.assertEqual(client.patch(self.url(other), json={"first": True}).status_code, 403)
        self.assertEqual(client.delete(self.url(other)).status_code, 403)
        resp = client.patch(self.url(theirs), json={"allowed": False})
        self.assertEqual((resp.status_code, resp.get_json()["allowed"]), (200, False))

    def test_sold_outside_the_association(self):
        db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför", is_active=True)
        theirs = self.add(RED)
        buyer = {"not_recorded": True, "no_proof_reason": "annan"}  # the reason is asked for from 2027 (#501)
        individual_commands.record_sale(self.admin, self.rabbit.id, "GX1", date.today().isoformat(), buyer=buyer)
        seller = self.client(self.seller)
        self.assertEqual([p["id"] for p in self.listing(seller).get_json()["photos"]], [str(theirs.id)])
        self.assertEqual(seller.delete(self.url(theirs)).status_code, 403)
        self.assertEqual(self.client(self.manager).delete(self.url(theirs)).status_code, 204)

    def test_the_buyer_of_eight_photos(self):
        photos = [self.add(RED) for _ in range(8)]
        self.sell()
        client = self.client(self.buyer)
        self.assertEqual(self.post(client).status_code, 409)
        self.assertEqual(client.delete(self.url(photos[3])).status_code, 204)
        self.assertEqual(self.post(client).status_code, 201)

    def test_a_member_without_a_herd_takes_the_photos_over_with_the_herd(self):
        gx1 = db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför", is_active=True)
        profile = self.add(RED)
        other = self.add(GREEN)
        membership = db.Membership.create(member_number=7, membership_status="active")
        user = da.register_user("member", "pass")
        member = db.Member.create(
            membership=membership, first_name="Test", last_name="Köpare", role="huvudmedlem", user=user
        )
        bought = date.today() - timedelta(days=10)
        herd_tracking.record_herd_tracking(
            self.rabbit, gx1, bought.isoformat(), "TRANSFER", self.admin, buyer={"member": member.id}
        )
        for night in range(1, 41):
            rp.nightly(datetime.now(timezone.utc) + timedelta(days=night))
        self.assertEqual(self.ids(rp.photos(self.rabbit)), [profile.id, other.id])

        db.Herd.create(genebank=self.genebanks[0], herd="G7", membership=membership, is_active=True, start_date=bought)
        client = self.client(db.User.get_by_id(user.id))
        resp = client.post("/api/v2/kopta-kaniner", json={"individuals": [self.NUMBER]})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        photos = self.listing(client).get_json()["photos"]
        self.assertEqual([p["id"] for p in photos], [str(profile.id), str(other.id)])
        self.assertEqual(client.patch(self.url(other), json={"first": True}).status_code, 200)
        self.assertEqual(client.delete(self.url(profile)).status_code, 204)
        self.assertEqual(self.ids(rp.photos(self.rabbit)), [other.id])

    def test_the_uploader_unticks_without_access_to_the_rabbit(self):
        uploader = self._user("gone", "owner", self.g1.id)
        uploader.add_role("viewer", self.genebanks[1].id)
        theirs = self.add(GREEN, uploader, allowed=True)
        self.sell()
        uploader.remove_role("owner", self.g1.id)
        client = self.client(uploader)
        self.assertEqual(self.listing(client).status_code, 404)
        for body in ({"allowed": False, "first": True}, {"allowed": False, "photographer": ""}):
            self.assertEqual(client.patch(self.url(theirs), json=body).status_code, 404, body)
        self.assertEqual(client.delete(self.url(theirs)).status_code, 404)
        self.assertIsNotNone(self.fresh(theirs).allowed_at)
        resp = client.patch(self.url(theirs), json={"allowed": False})
        self.assertEqual((resp.status_code, resp.data), (204, b""))
        self.assertIsNone(self.fresh(theirs).allowed_at)

    def test_the_body_of_a_patch(self):
        photo = self.add(RED)
        client = self.client(self.owner)
        for body in (
            None,
            [],
            {},
            {"allowed": "false"},
            {"allowed": 0},
            {"allowed": None},
            {"first": False},
            {"first": "true"},
            {"photographer": 1},
            {"large": True},
            {"allowed": True, "herd": 1},
        ):
            self.assertEqual(client.patch(self.url(photo), json=body).status_code, 400, body)
        self.assertEqual(client.patch(self.url(photo), data="x").status_code, 400)
        resp = client.patch(self.url(photo), json={"allowed": True, "photographer": "Testfotografen"})
        body = resp.get_json()
        self.assertEqual((body["allowed"], body["photographer"]), (True, "Testfotografen"))
        self.assertEqual(client.patch(self.url(photo), json={"photographer": "x" * 81}).status_code, 400)


class TestPost(ApiTest):
    def test_no_gps_and_the_right_way_up(self):
        client = self.client(self.owner)
        source = image(RED, (2000, 1000))  # large enough to be "large"
        exif = source.getexif()
        exif[0x0112] = 6  # turned a quarter
        exif.get_ifd(0x8825)[1] = "N"
        for fmt in ("JPEG", "HEIF"):
            with self.subTest(fmt):
                data = encoded(source, fmt, exif=exif.tobytes())
                if fmt == "HEIF":
                    self.assertIn(b"irot", data)  # stored unturned, as an iPhone does: pillow-heif turns it
                with Image.open(io.BytesIO(data)) as sent:  # or the test proves nothing
                    self.assertTrue(sent.getexif().get_ifd(0x8825))
                resp = self.post(client, data, allowed="true")
                self.assertEqual(resp.status_code, 201, resp.get_json())
                body = resp.get_json()
                self.assertEqual((body["allowed"], body["large"]), (True, True))
                for size, turned in (("liten", (200, 400)), ("stor", (800, 1600))):
                    served = client.get(f"/api/v2/foton/{body['id']}/{size}").data
                    with Image.open(io.BytesIO(served)) as img:
                        self.assertEqual(img.size, turned)
                        self.assertEqual(dict(img.getexif()), {})

    def test_broken_files(self):
        client = self.client(self.owner)
        unreadable = b"\xff\xd8\xff\xe0" + b"\x00" * 100
        for name, data, status in (
            ("empty", b"", 415),
            ("text", b"not a photo", 415),
            ("pdf", pdf(image(RED)), 415),
            ("41 megapixels", _bomb_png(6500, 6400).getvalue(), 413),
            ("damaged", unreadable, 422),
            ("too big", b"\xff\xd8\xff" + b"\x00" * (25 * 1024 * 1024), 413),
        ):
            with self.subTest(name):
                resp = self.post(client, data)
                self.assertEqual(resp.status_code, status, resp.get_json())
                self.assertTrue(resp.get_json()["detail"])
        self.assertEqual(db.RabbitPhoto.select().count(), 0)
        for fmt in ("PNG", "WEBP"):
            self.assertEqual(self.post(client, encoded(image(BLUE), fmt)).status_code, 201, fmt)

    def test_the_same_post_twice(self):
        client = self.client(self.owner)
        photo_id = uuid.uuid4()
        first = self.post(client, photo_id=photo_id, photographer="Testfotografen")
        second = self.post(client, photo_id=photo_id, photographer="Testfotografen")
        self.assertEqual((first.status_code, second.status_code), (201, 201))
        self.assertEqual(first.get_json(), second.get_json())
        self.assertEqual(db.RabbitPhoto.select().count(), 1)

    def test_damaged_exif(self):
        """Both calls took such a file or must: the pixels are fine, only the metadata is broken."""
        client = self.client(self.owner)
        for name, exif in (("garbage", b"Exif\0\0garbagegarbage"), ("cut off", b"Exif\0\0II*\0")):
            data = encoded(image(RED), exif=exif)
            old = client.post(f"/api/v2/upload/photo/{self.NUMBER}", data={"file": (io.BytesIO(data), "a.jpg")})
            new = self.post(client, data)
            with self.subTest(name):
                self.assertEqual((old.status_code, new.status_code), (201, 201))
                served = client.get(f"/api/v2/foton/{new.get_json()['id']}/stor").data
                with Image.open(io.BytesIO(served)) as img:
                    self.assertEqual(dict(img.getexif()), {})

    def test_an_id_reveals_nothing(self):
        self.add(RED)
        sent = uuid.uuid4()
        hidden = self.add(GREEN, photo_id=sent)
        self.sell()
        client = self.client(self.buyer)
        for known in (sent, hidden.id):
            resp = self.post(client, jpeg(BLUE), photo_id=known)
            self.assertEqual(resp.status_code, 201, resp.get_json())
            self.assertNotEqual(resp.get_json()["id"], str(hidden.id))
        self.assertEqual(self.fresh(hidden).uploaded_by_id, self.seller.id)
        self.assertEqual(colour_of(rp.path(hidden, "stor")), GREEN)

    def test_a_nul_in_the_photographer(self):
        client = self.client(self.owner)
        self.assertEqual(self.post(client, photographer="a\0b").status_code, 400)
        photo = self.add(RED)
        self.assertEqual(client.patch(self.url(photo), json={"photographer": "a\0b"}).status_code, 400)

    def test_a_body_over_the_limit(self):
        resp = self.post(self.client(self.owner), b"\xff\xd8\xff" + b"\0" * MAX_FILE_REQUEST)
        self.assertEqual((resp.status_code, resp.mimetype), (413, "application/problem+json"))

    def test_two_hundred_an_hour(self):
        limiter.reset()
        self.addCleanup(limiter.reset)
        client = self.client(self.owner)
        with mock.patch.object(limiter, "enabled", True):
            for _ in range(2):  # eight at once, twice over
                answers = [self.post(client) for _ in range(rp.MAX_PHOTOS)]
                self.assertEqual([a.status_code for a in answers], [201] * rp.MAX_PHOTOS)
                for photo in rp.photos(self.rabbit):
                    rp.remove(photo, self.seller)
            codes = {self.post(client, b"text").status_code for _ in range(200 - 2 * rp.MAX_PHOTOS)}
            self.assertEqual(codes, {415})
            resp = self.post(client)
        self.assertEqual((resp.status_code, resp.mimetype), (429, "application/problem+json"))

    def test_the_form(self):
        client = self.client(self.owner)
        for form in ({"id": "1"}, {"id": ""}, {"allowed": "on"}, {"allowed": ""}, {"individual_id": ""}):
            fields = {"id": str(uuid.uuid4()), "individual_id": str(self.rabbit.id), **form}
            fields["file"] = (io.BytesIO(jpeg()), "photo.jpg")
            resp = client.post(f"/api/v2/individual/{self.NUMBER}/foton", data=fields)
            self.assertEqual(resp.status_code, 400, form)
        resp = client.post(f"/api/v2/individual/{self.NUMBER}/foton", data={"id": str(uuid.uuid4())})
        self.assertEqual(resp.status_code, 400)
        other = self.post(client, individual_id=str(self.rabbit.id + 1))
        self.assertEqual(other.status_code, 409)
        self.assertEqual(db.RabbitPhoto.select().count(), 0)
        unticked = self.post(client, allowed="false").get_json()
        self.assertEqual((unticked["allowed"], unticked["large"]), (False, False))

    def test_the_list_says_which_rabbit_it_is(self):
        resp = self.listing(self.client(self.owner))
        self.assertEqual(resp.get_json()["individual_id"], self.rabbit.id)

    def test_the_ninth_and_remove(self):
        client = self.client(self.owner)
        photos = [self.add(RED) for _ in range(8)]
        self.assertEqual(self.post(client).status_code, 409)
        self.assertEqual(client.delete(self.url(photos[0])).status_code, 204)
        self.assertEqual(self.post(client).status_code, 201)
        self.assertEqual(colour_of(self.public()), RED)


class TestTheDemo(ApiTest):
    def test_the_demo_refuses_every_write(self):
        photo = self.add(RED, allowed=True)
        client = self.client(self.owner)
        with client.session_transaction() as session:
            session["demo_login"] = True
        demo = mock.patch.object(settings.service, "demo_instance", True)
        rules = mock.patch.object(settings.service, "access_rules", "off")
        with demo, rules:
            body = self.listing(client).get_json()
            flags = [body["may_edit"], body["photos"][0]["may_tick"], body["photos"][0]["may_untick"]]
            self.assertEqual(flags, [False, False, False])
            self.assert_no_store(client.get(self.url(photo, "liten")))
            for resp in (
                self.post(client),
                client.patch(self.url(photo), json={"allowed": False}),
                client.delete(self.url(photo)),
            ):
                self.assertEqual((resp.status_code, resp.get_json()["detail"]), (403, DEMO))
        self.assertIsNotNone(self.fresh(photo).allowed_at)


class TestTheAssociationsPage(ApiTest):
    """GET /foton/tillatna and /foton/<id>/original: the photos the association may use."""

    def tillatna(self, client, genebank=0, **query):
        query = {"genebank": self.genebanks[genebank].id, **query}
        return client.get("/api/v2/foton/tillatna", query_string=query)

    def listed(self, client, genebank=0):
        resp = self.tillatna(client, genebank)
        self.assertEqual(resp.status_code, 200, resp.data)
        return [item["id"] for item in resp.get_json()["photos"]]

    def logged(self):
        query = db.AuditLog.select().where(db.AuditLog.table_name == "rabbit_photo").order_by(db.AuditLog.id)
        return list(query)

    def other_manager(self):
        return self._user("other", "manager", self.genebanks[1].id)

    def test_a_page_of_pictures_is_not_rate_limited(self):
        photo = self.add(RED, allowed=True)
        limiter.reset()
        self.addCleanup(limiter.reset)
        client = self.client(self.manager)
        with mock.patch.object(limiter, "enabled", True):
            codes = {client.get(self.url(photo, "liten")).status_code for _ in range(101)}
        self.assertEqual(codes, {200})

    def test_a_rabbit_whose_latest_row_has_no_herd(self):
        """Old rows can lack it: held nowhere known, so neither listed nor opened, and nothing fails."""
        photo = self.add(RED, allowed=True)
        ht_row("TRANSFER", individual=self.rabbit, herd=None, herd_tracking_date=datetime.now().date())
        for user in (self.manager, self.admin):
            with self.subTest(user=user.email):
                client = self.client(user)
                self.assertEqual(self.listed(client), [])
                statuses = [client.get(self.url(photo, size)).status_code for size in ("liten", "stor", "original")]
                statuses.append(client.patch(self.url(photo), json={"allowed": False}).status_code)
                self.assertEqual(statuses, [404] * 4)

    def test_a_photo_without_the_tick_is_never_listed_or_downloaded(self):
        self.add(RED, allowed=True)
        unticked = self.add(GREEN)
        for user in (self.manager, self.admin):
            with self.subTest(user=user.email):
                client = self.client(user)
                self.assertNotIn(str(unticked.id), self.listed(client))
                self.assertEqual(client.get(self.url(unticked, "original")).status_code, 404)
        self.assertEqual(self.logged(), [])

    def test_a_voided_rabbits_photo_is_gone(self):
        photo = self.add(RED, allowed=True)
        db.Individual.update(voided=True).where(db.Individual.id == self.rabbit.id).execute()
        client = self.client(self.manager)
        self.assertEqual(self.listed(client), [])
        for size in ("liten", "original"):
            self.assertEqual(client.get(self.url(photo, size)).status_code, 404, size)

    def test_the_manager_sees_her_own_genebank(self):
        photo = self.add(RED, allowed=True)
        other = self.other_manager()
        self.assertEqual(self.listed(self.client(self.manager)), [str(photo.id)])
        self.assertEqual(self.listed(self.client(other), 1), [])
        self.assertEqual(self.listed(self.client(self.admin)), [str(photo.id)])
        self.assertEqual(self.listed(self.client(self.admin), 1), [])
        for user, genebank in ((self.manager, 1), (other, 0), (self.owner, 0), (self.caretaker(), 0)):
            with self.subTest(user=user.email):
                resp = self.tillatna(self.client(user), genebank)
                self.assertEqual((resp.status_code, "photos" in resp.get_json()), (403, False))
        self.assertEqual(self.tillatna(self.client()).status_code, 401)
        self.assertEqual(self.client(self.admin).get("/api/v2/foton/tillatna").status_code, 400)
        for user in (other, self.owner, self.buyer):
            with self.subTest("download", user=user.email):
                self.assertEqual(self.client(user).get(self.url(photo, "original")).status_code, 404)
        self.assertEqual(self.client().get(self.url(photo, "original")).status_code, 401)
        self.assertEqual(self.logged(), [])

    def test_the_list_follows_the_current_herd(self):
        """A rabbit's genebank is its holder's, as change() decides. No sale crosses genebanks: the row is made."""
        photo = self.add(RED, allowed=True)
        other_herd = db.Herd.create(genebank=self.genebanks[1], herd="M900", is_active=True)
        ht_row(
            "TRANSFER",
            individual=self.rabbit,
            from_herd=self.g1,
            herd=other_herd,
            herd_tracking_date=datetime.now().date(),
        )
        other = self.client(self.other_manager())
        self.assertEqual(self.listed(other, 1), [str(photo.id)])
        self.assertEqual(self.listed(self.client(self.manager)), [])
        self.assertEqual(self.client(self.manager).get(self.url(photo, "original")).status_code, 404)

    def test_a_picture_no_larger_than_the_large_size_is_listed_as_small(self):
        self.add(RED, allowed=True, size=(800, 600))  # the page says it may be too small for print
        (item,) = self.tillatna(self.client(self.manager)).get_json()["photos"]
        self.assertFalse(item["large"])

    def test_what_the_list_carries(self):
        color = db.Color.create(name="Testfärg", genebank=self.genebanks[0])
        db.Individual.update(name="Testnamn", color=color).where(db.Individual.id == self.rabbit.id).execute()
        older = self.add(RED, allowed=True, photographer="Testfotografen")
        newer = self.add(GREEN, allowed=True)
        db.RabbitPhoto.update(created_at=datetime(2026, 1, 1, 23, 30, tzinfo=timezone.utc), large=False).where(
            db.RabbitPhoto.id == older.id
        ).execute()
        self.sell()
        body = self.tillatna(self.client(self.manager)).get_json()
        self.assertEqual((body["total"], body["per_page"]), (2, 48))
        self.assertEqual([item["id"] for item in body["photos"]], [str(newer.id), str(older.id)])
        self.assertEqual(
            body["photos"][1],
            {
                "id": str(older.id),
                "number": self.NUMBER,
                "name": "Testnamn",
                "color": "Testfärg",
                "photographer": "Testfotografen",
                "date": "2026-01-02",  # the day in Sweden
                "large": False,
            },
        )

    def test_forty_eight_a_page(self):
        for _ in range(49):
            db.RabbitPhoto.create(
                id=uuid.uuid4(), individual=self.rabbit, herd=self.g1, allowed_at=datetime.now(timezone.utc)
            )
        client = self.client(self.manager)
        first = self.tillatna(client).get_json()
        second = self.tillatna(client, sida=2).get_json()
        self.assertEqual((len(first["photos"]), len(second["photos"]), second["total"]), (48, 1, 49))
        self.assertNotIn(second["photos"][0], first["photos"])
        self.assertEqual(self.tillatna(client, sida="x").get_json()["photos"], first["photos"])
        beyond = self.tillatna(client, sida=10**30)
        self.assertEqual((beyond.status_code, beyond.get_json()["photos"], beyond.get_json()["total"]), (200, [], 49))

    def test_the_tick_taken_back_leaves_the_list_at_once(self):
        photo = self.add(RED, allowed=True)
        client = self.client(self.manager)
        self.assertEqual(client.patch(self.url(photo), json={"allowed": False}).status_code, 200)
        self.assertEqual(self.listed(client), [])
        self.assertEqual(client.get(self.url(photo, "original")).status_code, 404)

    def test_each_download_is_logged(self):
        photo = self.add(RED, allowed=True, size=(2000, 1000))
        client = self.client(self.manager)
        resp = client.get(self.url(photo, "original"))
        self.assert_no_store(resp)
        with Image.open(io.BytesIO(resp.data)) as img:
            self.assertEqual(img.size, (2000, 1000))  # the large one, not the 1600 one
        self.assertEqual(resp.headers["Content-Disposition"], f"attachment; filename={self.NUMBER}.jpg")
        self.assertNotIn("Last-Modified", resp.headers)
        self.assertNotIn("ETag", resp.headers)
        self.assertEqual(client.head(self.url(photo, "original")).status_code, 200)  # sends no file
        (row,) = self.logged()
        part = client.get(self.url(photo, "original"), headers={"Range": "bytes=0-9"})  # a whole file, logged
        self.assertEqual((part.status_code, part.data), (200, resp.data))
        self.assertEqual(self.logged()[1].new_data, row.new_data)
        self.assertEqual((row.operation, row.changed_by), ("READ", self.manager.email))
        self.assertEqual(row.new_data, {"action": "bild", "photo_id": str(photo.id), "actor_id": self.manager.id})
        with (
            mock.patch.dict(APP.config, {"PROPAGATE_EXCEPTIONS": False}),
            mock.patch("blueprints.rabbit_photos.log_export", side_effect=RuntimeError("audit down")),
        ):
            failed = client.get(self.url(photo, "original"))
        self.assertEqual(failed.status_code, 500)
        self.assertNotIn(resp.data[:200], failed.data)
        os.remove(rp.path(photo, "original"))
        self.assertEqual(client.get(self.url(photo, "original")).status_code, 404)
        self.assertEqual(len(self.logged()), 2)

    def test_the_file_is_named_by_the_rabbit(self):
        db.Individual.update(name='Åke "Lill"/..\r\n').where(db.Individual.id == self.rabbit.id).execute()
        photo = self.add(RED, allowed=True)
        resp = self.client(self.admin).get(self.url(photo, "original"))
        header = f"attachment; filename=Ake-Lill-{self.NUMBER}.jpg; filename*=UTF-8''%C3%85ke-Lill-{self.NUMBER}.jpg"
        self.assertEqual(resp.headers["Content-Disposition"], header)

    def test_a_photo_from_before_downloads_the_public_file(self):
        photo = self.legacy(GREEN)
        db.RabbitPhoto.update(allowed_at=datetime.now(timezone.utc)).where(db.RabbitPhoto.id == photo.id).execute()
        resp = self.client(self.manager).get(self.url(photo, "original"))
        self.assertEqual(resp.data, open(self.public(), "rb").read())

    def test_a_photo_from_before_is_not_read_during_an_unfinished_renumbering(self):
        photo = self.legacy(GREEN)
        db.RabbitPhoto.update(allowed_at=datetime.now(timezone.utc)).where(db.RabbitPhoto.id == photo.id).execute()
        image(RED).save(self.public(number="~" + self.NUMBER), "JPEG")  # the file at the number may be another's
        client = self.client(self.manager)
        for size in ("liten", "stor", "original"):
            self.assertEqual(client.get(self.url(photo, size)).status_code, 404, size)
        self.assertEqual(self.logged(), [])

    def test_a_download_reads_the_photo_again_under_the_lock(self):
        old = self.legacy(GREEN)
        db.RabbitPhoto.update(allowed_at=datetime.now(timezone.utc)).where(db.RabbitPhoto.id == old.id).execute()
        new = self.add(RED)
        client = self.client(self.manager)
        changed = []

        def change_between(value):  # called for the file's name, between reading the row and opening its file
            if not changed:
                changed.append(rp.change(new, self.owner, first=True))
            return filename_part(value)

        with mock.patch("blueprints.rabbit_photos.filename_part", side_effect=change_between):
            resp = client.get(self.url(old, "original"))
        with Image.open(io.BytesIO(resp.data)) as picture:  # the old photo, not the one now at the public address
            red, green, _ = picture.convert("RGB").getpixel((0, 0))
        self.assertGreater(green, red)

    def test_no_download_in_the_demo(self):
        photo = self.add(RED, allowed=True)
        client = self.client(self.manager)
        client.set_cookie("sb_mode", "demo")  # a saved link, while the user believes they are in the testmiljö
        answers = [client.get(self.url(photo, "original"))]
        client.delete_cookie("sb_mode")
        with mock.patch.dict(os.environ, {"TEST_HOST": "localhost"}):  # nginx sends the test host's /api/ to production
            answers.append(client.get(self.url(photo, "original")))
        with client.session_transaction() as session:
            session["demo_login"] = True
        demo = mock.patch.object(settings.service, "demo_instance", True)
        rules = mock.patch.object(settings.service, "access_rules", "off")
        with demo, rules:
            answers.append(client.get(self.url(photo, "original")))
        for resp in answers:
            self.assertEqual((resp.status_code, resp.get_json()["detail"]), (403, DEMO_EXPORT_REFUSED))
        self.assertEqual(self.logged(), [])


class TestCertificatePicture(ApiTest):
    def certificate(self, data):
        path = os.path.join(self._dir, "cert.pdf")
        with open(path, "wb") as file:
            file.write(data)
        db.DigitalCertificateV2.create(individual=self.rabbit, issued_by=self.admin, file_path=path, checksum="0" * 64)
        update = db.Individual.update(certificate=None, digital_certificate=1)
        update.where(db.Individual.id == self.rabbit.id).execute()

    def picture(self, user):
        return self.client(user).get(f"/api/v2/certificates/{self.NUMBER}/bild")

    def download(self, user):
        return self.client(user).get(f"/api/v2/certificates/{self.NUMBER}")

    def test_the_picture_of_the_certificate(self):
        for resp in (self.picture(self.owner), self.download(self.owner)):
            self.assertEqual((resp.status_code, resp.get_json()["detail"]), (404, "Inget certifikat finns"))
        data = pdf(image(RED, (300, 600)), image(BLUE, (300, 600)))
        self.certificate(data)
        member = self._user("member", "viewer", self.genebanks[0].id)
        self.sell()
        for user in (self.seller, self.buyer, self.manager):  # the breeder, the keeper, the genebank manager
            with self.subTest(user=user.email):
                resp = self.picture(user)
                self.assert_no_store(resp)
                with Image.open(io.BytesIO(resp.data)) as img:
                    self.assertEqual(img.size, (800, 1600))  # the first page
                    self.assertGreater(img.convert("RGB").getpixel((400, 800))[0], 150)
                download = self.download(user)
                answer = (download.status_code, download.mimetype, download.data)
                self.assertEqual(answer, (200, "application/pdf", data))
        refused = self.picture(member)
        self.assertEqual((refused.status_code, refused.get_json()), (403, self.download(member).get_json()))
        self.assertEqual(self.picture(None).status_code, 401)

    def test_a_v1_certificate_shows_its_values(self):
        """v1 keeps the values in form fields, which pdfium draws only with a form environment."""
        db.Individual.update(digital_certificate=100000).where(db.Individual.id == self.rabbit.id).execute()
        data = dict(da.get_individual(self.NUMBER, self.admin.uuid), birth_date="2026-02-01")
        v1 = get_certificate(get_certificate_data(data, self.admin.uuid)).getvalue()
        (field,) = [a for a in PdfReader(fdata=v1).pages[0].Annots if a.T and a.T.to_unicode() == "IdGenbanksNummer"]
        self.assertTrue(field.V.to_unicode())
        with mock.patch("utils.cert_acess.download_certificate_s3", return_value=v1):
            resp = self.picture(self.owner)
        self.assert_no_store(resp)
        x0, y0, x1, y1 = (float(v) for v in field.Rect)
        with Image.open(io.BytesIO(resp.data)) as img:
            _, _, width, height = (float(v) for v in PdfReader(fdata=v1).pages[0].inheritable.MediaBox)
            scale = img.height / height
            box = (x0 * scale + 3, (height - y1) * scale + 3, x1 * scale - 3, (height - y0) * scale - 3)
            darkest = img.convert("L").crop(tuple(round(v) for v in box)).getextrema()[0]
        self.assertLess(darkest, 120)

    def test_a_pdf_that_cannot_be_drawn(self):
        self.certificate(b"%PDF-1.7\nbroken")
        with self.assertLogs("herdbook.photos", "ERROR"):
            self.assertEqual(self.picture(self.owner).status_code, 404)

    def test_the_demo_draws_the_demo_certificate(self):
        self.certificate(b"never read")
        client = self.client(self.owner)
        with client.session_transaction() as session:
            session["demo_login"] = True
        demo = mock.patch.object(settings.service, "demo_instance", True)
        rules = mock.patch.object(settings.service, "access_rules", "off")
        stamped = mock.patch("utils.cert_service_v2.demo_certificate_pdf", return_value=pdf(image(GREEN)))
        with demo, rules, stamped:
            resp = client.get(f"/api/v2/certificates/{self.NUMBER}/bild")
        self.assert_no_store(resp)


class TestJobs(ApiTest):
    def test_erasing_the_account_takes_the_tick(self):
        photo = self.add(RED, allowed=True, photographer="Testfotografen")
        with db.DB_PROXY.atomic():
            da.erase_account(self.seller)
        photo = self.fresh(photo)
        self.assertEqual((photo.allowed_at, photo.photographer, photo.uploaded_by_id), (None, None, None))

    def test_the_nightly_job(self):
        with mock.patch.object(rp, "nightly") as nightly:
            herdbook._tidy_rabbit_photos()
        ((now,), _) = nightly.call_args
        self.assertIsNotNone(now.tzinfo)


if __name__ == "__main__":
    unittest.main()
