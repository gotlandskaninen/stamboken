"""
The endpoints of the rabbit ads (#60), blueprints/annonser.py, under /api/v2/marknad.

isort:skip_file
"""

import io
import os
import re
import uuid
from datetime import date, timedelta
from unittest import mock

import utils.annonser as annonser
import utils.database as db
import utils.orter as orter
import utils.rabbit_photo as rp
import utils.settings as settings
from herdbook import APP, limiter
from PIL import Image
from utils import legacy_compat
from utils.legacy_compat import NOT_PROMOTED

from tests.annonser_fixtures import AdTest
from tests.concurrency import in_thread, join_started, lock_waiter, until
from tests.ht_helpers import ht_row

limiter.enabled = False

BASE = "/api/v2/marknad"
NEW = "https://gotlandskaninen.se"
FIELDS = {"town": "Visby", "region": "Gotland", "audience": "alla"}
RED, GREEN, BLUE = (200, 0, 0), (0, 200, 0), (0, 0, 200)
GPS = 0x8825


def colour_of(data):
    """The picture's colour (JPEG rounds it)."""
    with Image.open(io.BytesIO(data)) as image:
        pixel = image.convert("RGB").getpixel((0, 0))
    return min((RED, GREEN, BLUE), key=lambda c: sum(abs(a - b) for a, b in zip(c, pixel, strict=True)))


class ApiTest(AdTest):
    def setUp(self):
        super().setUp()
        patcher = mock.patch.object(settings.annonser, "enabled", True)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.herd = self.herds[0]
        self.anonymous = APP.test_client()

    def as_user(self, user):
        client = APP.test_client(use_cookies=True)
        resp = client.post("/api/login", json={"username": user.username or user.email, "password": "pass"})
        self.assertEqual(resp.status_code, 200, resp.data)
        return client

    def ok(self, response, status=200):
        self.assertEqual(response.status_code, status, response.get_data(as_text=True))
        return response.get_json()

    def draft(self, client, *rabbits, **fields):
        ids = [r.id for r in rabbits]
        fields.setdefault("konto", f"konto-{self.owner.id}")
        return self.ok(client.post(BASE, json={**FIELDS, "individuals": ids, **fields}), 201)

    def fresh(self, ad):
        return db.Ad.get_by_id(ad.id)


class FlagTest(ApiTest):
    def test_status_answers_with_the_flag_on_and_off(self):
        self.assertEqual(self.ok(self.anonymous.get(f"{BASE}/status")), {"enabled": True})
        with mock.patch.object(settings.annonser, "enabled", False):
            self.assertEqual(self.ok(self.anonymous.get(f"{BASE}/status")), {"enabled": False})

    def test_everything_is_404_when_the_flag_is_off(self):
        self.seller()
        (rabbit,) = self.rabbits(self.herd, 1)
        photo = rp.add(rabbit, self.admin, Image.new("RGB", (8, 8)), uuid.uuid4(), False, None)
        ad = self.ad(individuals=[rabbit])
        client = self.as_user(self.owner)
        calls = []
        for rule in APP.url_map.iter_rules():
            if not rule.endpoint.startswith("marknad.") or rule.endpoint in ("marknad.status", "marknad.towns"):
                continue
            path = rule.rule.replace("<int:ad_id>", str(ad.id)).replace("<uuid:photo_id>", str(photo.id))
            method = next(m for m in ("GET", "POST", "PATCH") if m in rule.methods)
            query = f"?kanin={rabbit.number}&id={rabbit.id}" if path.endswith("underlag") else ""
            calls.append((method, path + query))
        self.assertGreaterEqual(len(calls), 13, calls)
        calls.sort(key=lambda call: call[1].endswith("/avsluta"))  # it ends the ad the others need
        with mock.patch.object(settings.annonser, "enabled", False):
            for method, path in calls:
                for who in (client, self.anonymous):
                    with self.subTest(f"{method} {path}"):
                        self.assertEqual(who.open(path, method=method, json={}).status_code, 404)
        for method, path in calls:
            with self.subTest(f"on: {method} {path}"):
                response = client.open(path, method=method, json={})
                status = response.status_code
                if "/lank/" in path:  # no token: the route's own 404, not the one for a page that is off
                    self.assertEqual(response.get_json()["detail"], "Länken gäller inte längre.")
                else:
                    self.assertNotIn(status, (404, 405))
                if "/bild/" in path:
                    self.assertEqual(status, 200)


class WriteTest(ApiTest):
    def setUp(self):
        super().setUp()
        self.main = self.seller()
        self.rabbit, self.second = self.rabbits(self.herd, 2)
        self.client = self.as_user(self.owner)

    def test_the_flow(self):
        draft = self.draft(self.client, self.rabbit, body="Snäll hona.")
        self.assertEqual(draft["state"], "utkast")
        url = f"{BASE}/{draft['id']}"
        self.assertEqual(self.ok(self.anonymous.get(BASE)), {"ads": []})
        preview = self.ok(self.client.post(f"{url}/forhandsgranska", json={}))
        self.assertEqual(sorted(preview), ["besattning", "medlem", "utan_konto"])
        published = self.ok(self.client.post(f"{url}/publicera", json={"seen_updated_at": draft["updated_at"]}))
        self.assertEqual(published["state"], "publik")
        (listed,) = self.ok(self.anonymous.get(BASE))["ads"]
        self.assertEqual(listed["id"], draft["id"])
        extended = self.ok(self.client.post(f"{url}/forlang"))
        self.assertGreater(extended["updated_at"], published["updated_at"])
        self.assertEqual(self.ok(self.client.post(f"{url}/avsluta", json={})), {"state": "borttagen"})
        self.assertEqual(self.ok(self.anonymous.get(BASE)), {"ads": []})

    def test_writing_needs_a_login(self):
        ad = self.ad(individuals=[self.rabbit], publish=False)
        calls = [("POST", BASE), ("PATCH", f"{BASE}/{ad.id}"), ("GET", f"{BASE}/{ad.id}/redigera")]
        calls += [("POST", f"{BASE}/{ad.id}/{x}") for x in ("publicera", "forlang", "avsluta", "forhandsgranska")]
        for method, path in calls:
            with self.subTest(f"{method} {path}"):
                self.assertEqual(self.anonymous.open(path, method=method, json={}).status_code, 401)

    def test_a_draft_is_made_for_the_account_that_wrote_it(self):
        for konto in (None, "konto-999999", "ingen"):
            with self.subTest(konto):
                fields = {**FIELDS, "individuals": [self.rabbit.id], "konto": konto}
                body = self.ok(self.client.post(BASE, json=fields), 409)
                self.assertEqual(body["detail"], "Ett annat konto är inloggat nu.")
        self.assertEqual(db.Ad.select().count(), 0)

    def test_an_error_names_its_field(self):
        konto = f"konto-{self.owner.id}"
        resp = self.client.post(BASE, json={**FIELDS, "individuals": [self.rabbit.id], "price": -1, "konto": konto})
        body = self.ok(resp, 400)
        self.assertEqual((resp.mimetype, body["field"]), ("application/problem+json", "price"))

    def test_only_the_advertiser(self):
        ad = self.ad(individuals=[self.rabbit], publish=False)
        keeper = self.keeper_with_grant(self.herd)
        stranger = self.user("framling")
        url = f"{BASE}/{ad.id}"
        calls = [("GET", f"{url}/redigera"), ("PATCH", url)]
        calls += [("POST", f"{url}/{x}") for x in ("forhandsgranska", "publicera", "forlang")]
        body = {"seen_updated_at": ad.updated_at.isoformat()}
        for user in (keeper, stranger, self.admin):
            client = self.as_user(user)
            for method, path in calls:
                with self.subTest(f"{user.username} {method} {path}"):
                    self.assertEqual(client.open(path, method=method, json=body).status_code, 403)
        self.ok(self.client.get(f"{url}/redigera"))
        self.ok(self.client.patch(url, json={"seen_updated_at": self.fresh(ad).updated_at.isoformat()}))

    def test_an_edited_draft_publishes_the_new_text(self):
        draft = self.draft(self.client, self.rabbit, body="Gammal text.")
        url = f"{BASE}/{draft['id']}"
        change = {"body": "Ny text.", "show_number": True, "seen_updated_at": draft["updated_at"]}
        changed = self.ok(self.client.patch(url, json=change))
        self.assertEqual(changed["fields"]["body"], "Ny text.")
        stale = self.ok(self.client.patch(url, json=change), 409)
        self.assertIn("ändrats", stale["detail"])
        self.assertEqual(self.ok(self.client.post(f"{url}/forhandsgranska", json={}))["utan_konto"]["body"], "Ny text.")
        self.ok(self.client.post(f"{url}/publicera", json={"seen_updated_at": changed["updated_at"]}))
        seen = self.ok(self.anonymous.get(url))
        self.assertEqual(seen["body"], "Ny text.")
        self.assertEqual(seen["rabbits"][0]["number"], self.rabbit.number)

    def test_the_association_gives_a_reason(self):
        ad = self.ad(individuals=[self.rabbit])
        client = self.as_user(self.manager)
        self.ok(client.post(f"{BASE}/{ad.id}/avsluta", json={}), 400)
        self.assertEqual(self.ok(client.post(f"{BASE}/{ad.id}/avsluta", json={"note": "Regel."})), {"state": "nekad"})


class PreviewAndReadTest(ApiTest):
    def setUp(self):
        super().setUp()
        self.main = self.seller()
        self.main.phone = "070-000 00 00"
        self.main.save()
        self.rabbit, self.second, self.third = self.rabbits(self.herd, 3)
        self.client = self.as_user(self.owner)

    def readers(self):
        """An anonymous client, a member without a herd, and a member with another herd of the genebank."""
        other = self.user("granne")
        self.link(self.main_member(self.herds[1], email="granne@example.invalid"), other)
        assert self.herds[1].genebank_id == self.herd.genebank_id
        plain = self.user("medlem")
        member = db.Member.create(
            first_name="Test",
            last_name="Medlem",
            email="medlem@example.invalid",
            membership=db.Membership.create(),
            role="huvudmedlem",
        )
        self.link(member, plain)
        return {"utan_konto": self.anonymous, "medlem": self.as_user(plain), "besattning": self.as_user(other)}

    def test_the_preview_equals_the_published_ad(self):
        readers = self.readers()
        for audience in ("besattning", "medlem", "alla"):
            fields = {"audience": audience, "show_phone": True, "show_email": True, "body": audience}
            rabbit = {"besattning": self.rabbit, "medlem": self.second, "alla": self.third}[audience]
            draft = self.draft(self.client, rabbit, **fields)
            url = f"{BASE}/{draft['id']}"
            preview = self.ok(self.client.post(f"{url}/forhandsgranska", json={}))
            self.ok(self.client.post(f"{url}/publicera", json={"seen_updated_at": draft["updated_at"]}))
            for name, client in readers.items():
                with self.subTest(f"{audience} {name}"):
                    seen = self.ok(client.get(url))
                    for key in ("published_at", "expires_at"):
                        self.assertTrue(seen.pop(key))
                        preview[name].pop(key)
                    self.assertEqual(preview[name], seen)
            may = {name: preview[name]["viewer"]["may_contact"] for name in preview}
            self.assertEqual(may["besattning"], True)
            self.assertEqual(may["medlem"], audience != "besattning")
            self.assertEqual(may["utan_konto"], audience == "alla")

    def test_the_preview_saves_nothing(self):
        draft = self.draft(self.client, self.rabbit)
        url = f"{BASE}/{draft['id']}"

        def saved():
            ad = db.Ad.get_by_id(draft["id"])
            rows = [(r.individual_id, r.position) for r in db.AdRabbit.select().order_by(db.AdRabbit.id)]
            return dict(ad.__data__), rows, db.AuditLog.select().count(), db.MailMessage.select().count()

        before = saved()
        change = {"individuals": [self.second.id], "body": "Ny.", "show_phone": True, "audience": "medlem"}
        preview = self.ok(self.client.post(f"{url}/forhandsgranska", json=change))
        self.assertEqual(preview["utan_konto"]["body"], "Ny.")
        self.assertEqual(saved(), before)

    def test_the_preview_refuses_what_publishing_would(self):
        draft = self.draft(self.client, self.rabbit)
        url = f"{BASE}/{draft['id']}/forhandsgranska"
        body = self.ok(self.client.post(url, json={"body": "Ring 070-000 00 00"}), 400)
        self.assertEqual(body["field"], "body")

    def test_the_list_by_reader(self):
        self.ad(individuals=[self.rabbit])
        (ad,) = self.ok(self.anonymous.get(BASE))["ads"]
        self.assertNotIn("number", ad["rabbits"][0])
        self.assertNotIn("viewer", ad)
        (ad,) = self.ok(self.client.get(BASE))["ads"]
        self.assertEqual(ad["rabbits"][0]["number"], self.rabbit.number)

    def test_one_ad_for_each_reader(self):
        ad = self.ad(individuals=[self.rabbit], publish=False)
        url = f"{BASE}/{ad.id}"
        other = self.as_user(self.user("framling"))
        resp = self.client.get(url)
        self.assertEqual((self.ok(resp)["id"], resp.headers["Cache-Control"]), (ad.id, "no-store"))
        for client in (self.anonymous, other):
            self.ok(client.get(url), 404)
        ad = annonser.publish(self.owner, ad, ad.updated_at)
        self.assertEqual(self.ok(self.anonymous.get(url))["viewer"]["signed_in"], False)
        annonser.end(self.owner, ad)
        self.ok(self.anonymous.get(url), 404)
        self.ok(self.client.get(url), 404)

    def test_the_error_names_no_number(self):
        ad = self.ad(individuals=[self.rabbit], publish=False)
        answers = [self.anonymous.get(f"{BASE}/{ad.id}"), self.anonymous.get(f"{BASE}/999999")]
        self.assertEqual([r.status_code for r in answers], [404, 404])
        self.assertEqual(answers[0].get_data(), answers[1].get_data())
        for resp in answers:
            for secret in (self.rabbit.number, self.herd.herd, self.rabbit.certificate):
                self.assertNotIn(secret, resp.get_data(as_text=True))


class ImageTest(ApiTest):
    def setUp(self):
        super().setUp()
        self.main = self.seller()
        self.rabbit, self.second, self.third = self.rabbits(self.herd, 3)
        self.client = self.as_user(self.owner)

    def add(self, rabbit, colour, size=(64, 48)):
        return rp.add(rabbit, self.admin, Image.new("RGB", size, colour), uuid.uuid4(), False, None)

    def public(self, rabbit, suffix=""):
        return os.path.join(os.environ["UPLOAD_FOLDER"], "kaniner", f"{rabbit.number}{suffix}.jpg")

    def legacy(self, rabbit, colour, size=(64, 48), exif=None):
        """A photo from before #703: public files and a row with stored false."""
        os.makedirs(os.path.dirname(self.public(rabbit)), exist_ok=True)
        for suffix in ("", "_thumb"):
            image = Image.new("RGB", size, colour)
            if suffix:
                image.thumbnail((200, 200))
            image.save(self.public(rabbit, suffix), "JPEG", **({"exif": exif} if exif else {}))
        return db.RabbitPhoto.create(id=uuid.uuid4(), individual=rabbit, herd=self.herd, is_first=True, stored=False)

    def url(self, ad, photo, size="stor"):
        return f"{BASE}/{ad.id}/bild/{photo.id}?s={size}"

    def get(self, ad, photo, size="stor", client=None, status=200):
        resp = (client or self.anonymous).get(self.url(ad, photo, size))
        self.assertEqual(resp.status_code, status, resp.data[:200])
        return resp

    def test_a_picture_in_two_sizes_with_an_etag(self):
        photo = self.add(self.rabbit, RED, (2000, 1000))
        ad = self.ad(individuals=[self.rabbit])
        for size, expected in (("stor", (1600, 800)), ("liten", (400, 200))):
            resp = self.get(ad, photo, size)
            with Image.open(io.BytesIO(resp.data)) as image:
                self.assertEqual(image.size, expected)
            self.assertEqual((resp.mimetype, resp.headers["Cache-Control"]), ("image/jpeg", "private, no-cache"))
            again = self.anonymous.get(self.url(ad, photo, size), headers={"If-None-Match": resp.headers["ETag"]})
            self.assertEqual(again.status_code, 304)
        self.get(ad, photo, "original", status=404)
        self.assertEqual(self.anonymous.get(f"{BASE}/{ad.id}/bild/{uuid.uuid4()}").status_code, 404)

    def test_no_request_gets_a_file_as_it_is_stored(self):
        exif = Image.Exif()
        exif[GPS] = {1: "N", 2: (57.0, 38.0, 0.0)}
        photo = self.legacy(self.rabbit, RED, exif=exif)
        ad = self.ad(individuals=[self.rabbit])
        for size in ("stor", "liten"):
            etag = self.get(ad, photo, size).headers["ETag"]
            headers = [{"If-Match": etag, "If-None-Match": etag}, {"If-Match": '"annan"', "If-None-Match": etag}]
            for sent in headers + [{"If-Match": '"annan"'}, {"Range": "bytes=0-"}]:
                resp = self.anonymous.get(self.url(ad, photo, size), headers=sent)
                if resp.data:
                    with Image.open(io.BytesIO(resp.data)) as image:
                        self.assertNotIn(GPS, image.getexif(), (size, sent, resp.status_code))

    def test_only_the_pictures_of_the_ad(self):
        (mother,) = self.rabbits(self.herds[1], 1)
        litter = self.rabbit.breeding
        litter.mother = mother
        litter.save()
        first, second = self.add(mother, RED), self.add(mother, GREEN)
        rp.change(first, self.admin, allowed=True)  # she lives in another herd
        mine, other = self.add(self.rabbit, BLUE), self.add(self.second, GREEN)
        ad = self.ad(individuals=[self.rabbit])
        self.get(ad, mine)
        self.get(ad, first)
        for photo in (second, other):
            self.get(ad, photo, status=404)
        self.get(ad, other, client=self.client)  # the advertiser: every rabbit of the herd, for the preview
        self.get(ad, second, client=self.client, status=404)

    def test_the_image_of_a_draft_is_only_the_advertisers(self):
        photo = self.add(self.rabbit, RED)
        ad = self.ad(individuals=[self.rabbit], publish=False)
        self.get(ad, photo, client=self.client)
        self.get(ad, photo, status=404)
        self.get(ad, photo, client=self.as_user(self.keeper_with_grant(self.herd)), status=404)

    def test_an_image_is_gone_when_the_photo_is_removed(self):
        photo = self.add(self.rabbit, RED)
        ad = self.ad(individuals=[self.rabbit])
        url = f"{BASE}/{ad.id}"
        self.get(ad, photo)
        self.assertEqual(self.ok(self.anonymous.get(url))["rabbits"][0]["photos"][0]["id"], str(photo.id))
        rp.remove(photo, self.admin)
        self.assertEqual(self.ok(self.anonymous.get(url))["rabbits"][0]["photos"], [])
        self.get(ad, photo, status=404)

    def test_the_preview_of_other_rabbits(self):
        photos = {self.rabbit: RED, self.second: GREEN, self.third: BLUE}
        for rabbit, colour in photos.items():
            self.add(rabbit, colour)
        ad = self.ad(individuals=[self.rabbit, self.second], publish=False)
        change = {"individuals": [self.second.id, self.third.id]}
        preview = self.ok(self.client.post(f"{BASE}/{ad.id}/forhandsgranska", json=change))
        shown = preview["utan_konto"]["rabbits"]
        colours = [
            colour_of(self.client.get(f"{BASE}/{ad.id}/bild/{p['id']}").data) for r in shown for p in r["photos"]
        ]
        self.assertEqual(colours, [GREEN, BLUE])

    def test_an_old_photo_with_gps(self):
        exif = Image.Exif()
        exif[GPS] = {1: "N", 2: (57.0, 38.0, 0.0)}
        exif[0x0112] = 6  # turned by the camera
        old = self.legacy(self.rabbit, RED, (2000, 1000), exif.tobytes())
        with Image.open(self.public(self.rabbit)) as source:
            self.assertTrue(source.getexif().get_ifd(GPS))
        ad = self.ad(individuals=[self.rabbit])

        def check(when, large):
            for size, expected in (("stor", large), ("liten", (200, 400))):
                with self.subTest(f"{when} {size}"), Image.open(io.BytesIO(self.get(ad, old, size).data)) as image:
                    self.assertEqual(image.size, expected)
                    self.assertEqual(dict(image.getexif()), {})

        check("before", (800, 1600))
        new = self.add(self.rabbit, GREEN)
        rp.change(new, self.admin, first=True)
        self.assertTrue(db.RabbitPhoto.get_by_id(old.id).stored)
        check("after", (1000, 2000))  # the only copy left keeps its size

    def test_an_old_photo_whose_file_is_away_is_404(self):
        old = self.legacy(self.rabbit, RED)
        ad = self.ad(individuals=[self.rabbit])
        os.remove(self.public(self.rabbit))
        resp = self.get(ad, old, status=404)
        self.assertNotIn(self.rabbit.number, resp.get_data(as_text=True))

    def test_the_image_has_no_number_in_any_header(self):
        old, new = self.legacy(self.rabbit, RED), self.add(self.second, GREEN)
        ad = self.ad(individuals=[self.rabbit, self.second])
        for photo in (old, new):
            for size in ("stor", "liten"):
                headers = str(self.get(ad, photo, size).headers)
                headers = re.sub(r"'nonce-[^']*'", "", headers)  # random, so it may spell the herd's "G1"
                for secret in (self.rabbit.number, self.second.number, self.herd.herd):
                    self.assertNotIn(secret, headers)

    def test_the_number_moves_between_the_check_and_the_file(self):
        self.legacy(self.second, BLUE)
        old = self.legacy(self.rabbit, RED)
        ad = self.ad(individuals=[self.rabbit])
        url, results = self.url(ad, old), {}

        def fetch():
            resp = APP.test_client().get(url)
            return resp.status_code, resp.data

        def swap():
            numbers = self.rabbit.number, self.second.number
            for rabbit, number in ((self.rabbit, "G1-0"), (self.second, numbers[0]), (self.rabbit, numbers[1])):
                db.Individual.update(number=number).where(db.Individual.id == rabbit.id).execute()
            mine, theirs = (self.public(r) for r in (self.rabbit, self.second))
            os.replace(mine, mine + ".x")
            os.replace(theirs, mine)
            os.replace(mine + ".x", theirs)

        thread = in_thread(results, "answer", fetch)
        try:
            with db.DB_PROXY.atomic():
                db.lock_individuals([self.rabbit.id])
                swap()  # the files have moved, the new numbers are not committed
                thread.start()
                self.assertTrue(until(lambda: lock_waiter() or "answer" in results))
        finally:
            join_started(thread)
        status, data = results["answer"]
        self.assertEqual((status, colour_of(data)), (200, RED))

    def test_the_photos_of_ten_ads_in_a_minute(self):
        pictures = []
        for rabbit in self.rabbits(self.herd, 10):
            photo = self.add(rabbit, RED)
            pictures.append((self.ad(individuals=[rabbit]), photo))
        with mock.patch.object(limiter, "enabled", True):
            limiter.reset()
            self.addCleanup(limiter.reset)
            for _ in range(6):
                for ad, photo in pictures:
                    for size in ("stor", "liten"):
                        self.get(ad, photo, size)
            missing = f"{BASE}/{ad.id}/bild/{uuid.uuid4()}"
            codes = [self.anonymous.get(missing).status_code for _ in range(600 - 120 + 1)]
        self.assertEqual(codes, [404] * 480 + [429])  # the 601st of the minute


class SellerTest(ApiTest):
    def setUp(self):
        super().setUp()
        self.main = self.seller()
        self.main.phone = "070-000 00 00"
        self.main.save()
        self.rabbit, self.second = self.rabbits(self.herd, 2)
        self.client = self.as_user(self.owner)

    def mine(self, client=None):
        return {ad["id"]: ad for ad in self.ok((client or self.client).get(f"{BASE}/mina"))["ads"]}

    def rabbit_page(self, client, rabbit=None):
        return self.ok(client.get(f"/api/v2/individual/{(rabbit or self.rabbit).number}"))["ad"]

    def underlag(self, client, number=None, rabbit_id=None):
        query = f"kanin={number or self.rabbit.number}&id={rabbit_id or self.rabbit.id}"
        return client.get(f"{BASE}/underlag?{query}")

    def test_underlag(self):
        basis = self.ok(self.underlag(self.client))
        self.assertLessEqual({self.rabbit.id, self.second.id}, {r["id"] for r in basis["rabbits"]})
        self.assertIn("valuable", basis["rabbits"][0])
        self.assertEqual((basis["phone"], basis["email"]), (self.main.phone, self.main.email))
        moved = self.ok(self.underlag(self.client, number=self.second.number), 409)
        self.assertNotIn(self.second.number, moved["detail"])
        stranger = self.as_user(self.user("framling"))
        theirs, missing = self.underlag(stranger), self.underlag(stranger, rabbit_id=999999)
        self.assertEqual((theirs.status_code, theirs.get_data()), (404, missing.get_data()))
        self.assertEqual(self.underlag(stranger, number="G1-0").get_data(), missing.get_data())

    def test_mine_for_the_advertiser_and_the_herd(self):
        ad = self.ad(individuals=[self.rabbit])
        keeper = self.as_user(self.keeper_with_grant(self.herd))
        own, shared = self.mine()[ad.id], self.mine(keeper)[ad.id]
        self.assertEqual((own["state"], own["reason"], own["mine"], shared["mine"]), ("publik", None, True, False))
        self.assertEqual(shared["advertiser_name"], "Test Huvudmedlem")
        self.assertEqual(self.mine(self.as_user(self.user("framling"))), {})
        self.assertEqual(self.anonymous.get(f"{BASE}/mina").status_code, 401)

    def test_mine_says_who_may_advertise_a_rabbit(self):
        def sale(user):
            return self.ok(self.as_user(user).get(f"{BASE}/mina"))["sale"]

        self.assertEqual(self.ok(self.client.get(f"{BASE}/mina"))["sale"], "kan")
        self.assertEqual(sale(self.keeper_with_grant(self.herd)), "kan")
        # the old role, which gives the herd's pages but no right to advertise
        self.assertEqual(sale(self.user("gammal", ("owner", self.herd.id))), "ej_kopplad")
        # an active member with the old role has a membership, but no right to the herd
        keeper = self.keeper_with_grant(self.herd)
        keeper.add_role("owner", self.herd.id)
        self.assertEqual(sale(keeper), "kan")
        db.HerdAccessGrant.update(valid_until=date.today() - timedelta(days=1)).where(
            db.HerdAccessGrant.member == db.Member.get(db.Member.user == keeper.id).id
        ).execute()
        self.assertEqual(sale(keeper), "ingen_ratt")
        self.assertEqual(self.rabbit_page(self.as_user(keeper))["state"], "ingen_ratt")
        db.Membership.update(membership_status="inactive").where(
            db.Membership.id == db.Member.get(db.Member.user == keeper.id).membership_id
        ).execute()
        self.assertEqual(sale(keeper), "ej_kopplad")
        self.assertIsNone(sale(self.user("framling")))
        self.assertIsNone(sale(self.user("ansvarig", ("manager", self.herd.genebank_id))))

    def test_why_an_ad_rests(self):
        cases = {
            "sald": lambda r: ht_row("TRANSFER", herd=self.herds[1], individual=r, herd_tracking_date=date.today()),
            "borta": lambda r: db.Individual.update(death_date=date.today()).where(db.Individual.id == r.id).execute(),
            "angrad": lambda r: db.Individual.update(voided=True).where(db.Individual.id == r.id).execute(),
            "utan_intyg": lambda r: db.Individual.update(certificate=None).where(db.Individual.id == r.id).execute(),
        }
        for case, happens in cases.items():
            with self.subTest(case):
                (rabbit,) = self.rabbits(self.herd, 1)
                rabbit.name = "Greta"
                rabbit.save()
                ad = self.ad(individuals=[rabbit])
                happens(rabbit)
                row = self.mine()[ad.id]
                reason = "borta" if case == "angrad" else case
                title = f"{rabbit.number} Greta"
                self.assertEqual((row["state"], row["reason"], row["title"]), ("vilar", reason, title))
                self.assertFalse(row["extendable"])
                self.assertEqual(self.ok(self.client.get(f"{BASE}/{ad.id}/redigera"))["reason"], reason)
                db.Ad.update(expires_at=annonser._now()).where(db.Ad.id == ad.id).execute()
                row = self.mine()[ad.id]
                self.assertEqual((row["state"], row["reason"], row["extendable"]), ("utgangen", reason, False))
        older, newer = self.ad(individuals=[self.rabbit]), self.ad(individuals=[self.second])
        db.AdRabbit.create(ad=newer, individual=self.rabbit.id, position=1)
        self.assertEqual((self.mine()[older.id]["reason"], self.mine()[newer.id]["state"]), ("annan_annons", "publik"))
        self.assertEqual((self.mine()[older.id]["extendable"], self.mine()[newer.id]["extendable"]), (False, True))
        self.main.role = "skotare"  # no longer the main member, and without a grant
        self.main.save()
        self.assertEqual({row["reason"] for row in self.mine().values() if row["state"] == "vilar"}, {"ratt"})

    def test_the_form_says_which_rabbits_another_ad_has(self):
        self.second.name = "Greta"
        self.second.save()
        other = self.ad(individuals=[self.second])
        draft = self.draft(self.client, self.rabbit)

        def taken(basis):
            return {r["id"]: r["taken"] for r in basis["rabbits"] if r["id"] in (self.rabbit.id, self.second.id)}

        expected = {self.rabbit.id: False, self.second.id: True}
        self.assertEqual(taken(self.ok(self.underlag(self.client))), expected)
        self.assertEqual(taken(self.ok(self.client.get(f"{BASE}/{draft['id']}/redigera"))["underlag"]), expected)
        # the ad's own rabbits are not taken in its own form
        own = self.ok(self.client.get(f"{BASE}/{other.id}/redigera"))["underlag"]
        self.assertFalse(taken(own)[self.second.id])
        both = {"individuals": [self.rabbit.id, self.second.id]}
        refused = self.ok(self.client.post(f"{BASE}/{draft['id']}/forhandsgranska", json=both), 409)
        self.assertEqual(refused["detail"], "Greta finns redan i en annan annons. Ta bort den ur en av annonserna.")

    def test_two_drafts_with_one_title(self):
        for rabbit in (self.rabbit, self.second):
            rabbit.name = "Greta"
            rabbit.save()
        first = self.draft(self.client, self.rabbit)
        second = self.draft(self.client, self.second)
        rows = self.mine()
        self.assertEqual(
            [rows[first["id"]]["title"], rows[second["id"]]["title"]],
            [f"{self.rabbit.number} Greta", f"{self.second.number} Greta"],
        )
        self.assertEqual(sorted(rows), [first["id"], second["id"]])

    def test_mine_says_why_the_association_removed_an_ad(self):
        refused, own = self.ad(individuals=[self.rabbit]), self.ad(individuals=[self.second])
        annonser.end(self.manager, refused, "Priset stämmer inte.")
        annonser.end(self.owner, own)
        rows = self.mine()
        self.assertEqual((rows[refused.id]["ended_note"], rows[own.id]["ended_note"]), ("Priset stämmer inte.", None))

    def test_an_ended_ad_is_gone_also_for_the_seller(self):
        ad = self.ad(individuals=[self.rabbit])
        self.ok(self.client.get(f"{BASE}/{ad.id}"))
        annonser.end(self.owner, ad)
        self.ok(self.client.get(f"{BASE}/{ad.id}"), 404)
        self.assertEqual(self.mine()[ad.id]["state"], "borttagen")

    def test_the_rabbit_says_what_can_be_done(self):
        nothing = {"id": None, "expires_at": None, "mine": False, "advertiser_name": None}
        self.assertEqual(self.rabbit_page(self.client), {"state": "kan", **nothing})
        draft = self.draft(self.client, self.rabbit)
        state = self.rabbit_page(self.client)
        self.assertEqual((state["state"], state["id"], state["mine"]), ("utkast", draft["id"], True))
        self.assertEqual(self.ok(self.underlag(self.client))["draft"], draft["id"])
        keeper = self.keeper_with_grant(self.herd)
        theirs = self.ad(user=keeper, individuals=[self.rabbit])
        self.assertEqual(self.rabbit_page(self.client)["id"], theirs.id)
        self.assertEqual(self.ok(self.underlag(self.client))["draft"], draft["id"])  # also behind another's ad
        annonser.end(keeper, theirs)
        self.ok(self.client.post(f"{BASE}/{draft['id']}/publicera", json={"seen_updated_at": draft["updated_at"]}))
        state = self.rabbit_page(self.client)
        self.assertEqual((state["state"], state["id"]), ("publik", draft["id"]))
        self.assertEqual(state["expires_at"], db.Ad.get_by_id(draft["id"]).expires_at.isoformat())
        self.assertEqual(self.rabbit_page(self.client, self.second)["state"], "kan")
        db.Individual.update(certificate=None).where(db.Individual.id == self.second.id).execute()
        self.assertEqual(self.rabbit_page(self.client, self.second), {"state": "utan_intyg", **nothing})
        self.assertIsNone(self.rabbit_page(self.as_user(self.user("granne", ("viewer", self.herd.genebank_id)))))
        self.assertEqual(self.anonymous.get(f"/api/v2/individual/{self.rabbit.number}").status_code, 401)
        with mock.patch.object(settings.annonser, "enabled", False):
            self.assertIsNone(self.rabbit_page(self.client))
        old_role = self.as_user(self.user("gammal", ("owner", self.herd.id)))
        self.assertEqual(self.rabbit_page(old_role), {"state": "ej_kopplad", **nothing})
        db.Individual.update(death_date=date.today()).where(db.Individual.id == self.second.id).execute()
        self.assertIsNone(self.rabbit_page(self.client, self.second))

    def test_two_people_in_one_herd(self):
        keeper = self.as_user(self.keeper_with_grant(self.herd))
        draft = self.draft(self.client, self.rabbit)
        self.assertEqual(self.rabbit_page(keeper)["state"], "kan")
        self.ok(self.client.post(f"{BASE}/{draft['id']}/publicera", json={"seen_updated_at": draft["updated_at"]}))
        state = self.rabbit_page(keeper)
        self.assertEqual(
            (state["state"], state["mine"], state["advertiser_name"]), ("publik", False, "Test Huvudmedlem")
        )
        buyer = self.user("kopare")
        self.link(self.main_member(self.herds[1], email="kopare@example.invalid"), buyer)
        ht_row("TRANSFER", herd=self.herds[1], individual=self.rabbit, herd_tracking_date=date.today())
        self.assertEqual(self.rabbit_page(self.as_user(buyer))["state"], "kan")

    def test_an_advertiser_who_lost_the_right(self):
        photo = rp.add(self.rabbit, self.admin, Image.new("RGB", (64, 48), RED), uuid.uuid4(), False, None)
        ad = self.ad(individuals=[self.rabbit])
        url = f"{BASE}/{ad.id}"
        self.ok(self.client.get(f"{url}/redigera"))
        self.assertEqual(self.client.get(f"{url}/bild/{photo.id}").status_code, 200)
        self.ok(self.underlag(self.client))
        self.main.role = "skotare"
        self.main.save()
        self.assertEqual(self.client.get(f"{url}/bild/{photo.id}").status_code, 404)
        self.assertEqual(self.underlag(self.client).status_code, 404)
        self.ok(self.client.get(url), 404)
        for method, path in (("GET", "redigera"), ("POST", "forhandsgranska"), ("POST", "forlang")):
            with self.subTest(path):
                body = self.ok(self.client.open(f"{url}/{path}", method=method, json={}), 403)
                self.assertIn("ta bort", body["detail"])
        self.assertEqual(self.ok(self.client.post(f"{url}/avsluta", json={})), {"state": "borttagen"})


class TownTest(ApiTest):
    def test_the_answer_holds_the_postal_codes(self):
        resp = self.anonymous.get(f"{BASE}/orter")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers["Cache-Control"], "public, max-age=86400")
        self.assertEqual(resp.data, orter.PATH.read_bytes())
        self.assertIn('"62355"', resp.get_data(as_text=True))
        with mock.patch.object(settings.annonser, "enabled", False):  # the buyer's address fields use it (#840)
            self.assertEqual(self.anonymous.get(f"{BASE}/orter").status_code, 200)


class AccessRulesTest(ApiTest):
    """ACCESS_RULES=enforce: an account without v2_prod_access reads, and ends its own ad."""

    def setUp(self):
        super().setUp()
        self.main = self.seller()
        (rabbit,) = self.rabbits(self.herd, 1)
        self.photo = rp.add(rabbit, self.admin, Image.new("RGB", (64, 48), RED), uuid.uuid4(), False, None)
        self.published = self.ad(individuals=[rabbit])
        db.User.update(v2_prod_access=False).where(db.User.id == self.owner.id).execute()
        patcher = mock.patch.object(settings.service, "access_rules", "enforce")
        patcher.start()
        self.addCleanup(patcher.stop)
        self.client = APP.test_client(use_cookies=True)
        login = {"username": "owner", "password": "pass"}
        self.ok(self.client.post("/api/login", json=login, base_url=NEW))

    def test_every_public_route_without_production_access(self):
        url = f"{BASE}/{self.published.id}"
        for path in (f"{BASE}/status", BASE, url, f"{url}/bild/{self.photo.id}", f"{BASE}/mina"):
            with self.subTest(path):
                self.assertEqual(self.client.get(path, base_url=NEW).status_code, 200)
        closed = [("GET", f"{BASE}/underlag"), ("GET", f"{url}/redigera"), ("POST", BASE), ("PATCH", url)]
        closed += [("POST", f"{url}/{x}") for x in ("forhandsgranska", "publicera", "forlang")]
        for method, path in closed:
            with self.subTest(f"{method} {path}"):
                resp = self.client.open(path, method=method, json={}, base_url=NEW)
                self.assertEqual((resp.status_code, resp.get_json()["message"]), (403, NOT_PROMOTED))

    def test_mina_says_what_the_rules_close(self):
        def reason():
            (ad,) = self.ok(self.client.get(f"{BASE}/mina", base_url=NEW))["ads"]
            return ad["reason"]

        def sale():
            return self.ok(self.client.get(f"{BASE}/mina", base_url=NEW))["sale"]

        self.assertEqual((reason(), sale()), ("atkomst", "atkomst"))
        with mock.patch.object(settings.service, "access_rules", "off"):
            self.assertEqual(self.client.get(f"{BASE}/{self.published.id}/redigera", base_url=NEW).status_code, 200)
            self.assertEqual((reason(), sale()), (None, "kan"))

    def test_only_a_refused_request_is_logged(self):
        with self.assertNoLogs(legacy_compat.logger, "WARNING"):
            self.ok(self.client.get(f"{BASE}/mina", base_url=NEW))
        with self.assertLogs(legacy_compat.logger, "WARNING") as log:
            self.client.get(f"{BASE}/underlag", base_url=NEW)
        self.assertIn("Access rules refused GET marknad.basis", log.output[0])

    def test_the_list_without_production_access(self):
        self.assertEqual(self.client.get(f"{BASE}/orter", base_url=NEW).status_code, 200)

    def test_ending_works_without_production_access(self):
        resp = self.client.post(f"{BASE}/{self.published.id}/avsluta", json={}, base_url=NEW)
        self.assertEqual(self.ok(resp), {"state": "borttagen"})


class ReviewTest(ApiTest):
    def setUp(self):
        super().setUp()
        self.seller()
        self.rabbit, self.second = self.rabbits(self.herd, 2)
        self.client = self.as_user(self.owner)

    def add(self, rabbit):
        return rp.add(rabbit, self.admin, Image.new("RGB", (64, 48), RED), uuid.uuid4(), False, None)

    def test_an_account_that_is_no_member_gets_no_numbers(self):
        self.ad(individuals=[self.rabbit])
        client = self.as_user(self.user("framling"))
        (ad,) = self.ok(client.get(BASE))["ads"]
        self.assertNotIn("number", ad["rabbits"][0])

    def test_the_picture_of_a_sold_rabbit_is_gone(self):
        photo = self.add(self.second)
        ad = self.ad(individuals=[self.rabbit, self.second])
        url = f"{BASE}/{ad.id}/bild/{photo.id}"
        self.assertEqual(self.anonymous.get(url).status_code, 200)
        ht_row("TRANSFER", herd=self.herds[1], individual=self.second, herd_tracking_date=date.today())
        for client in (self.anonymous, self.client):
            self.assertEqual(client.get(url).status_code, 404)

    def test_a_locked_rabbit_is_a_409_and_another_herds_is_not_locked(self):
        (other,) = self.rabbits(self.herds[1], 1)
        draft = self.draft(self.client, self.rabbit)
        url = f"{BASE}/{draft['id']}"
        results = {}

        def change(key, rabbit, held):
            def work():
                body = {"individuals": [rabbit.id], "seen_updated_at": draft["updated_at"]}
                resp = self.client.patch(url, json=body)
                return resp.status_code, resp.get_json().get("detail")

            thread = in_thread(results, key, work)
            try:
                with db.DB_PROXY.atomic():
                    db.lock_individuals([held.id])
                    thread.start()
                    thread.join(10)
                    self.assertIn(key, results, "still waiting for the lock")
            finally:
                join_started(thread)
            return results[key]

        self.assertEqual(change("other", other, other)[0], 400)
        status, detail = change("own", self.second, self.second)
        self.assertEqual((status, detail), (409, annonser.BUSY))

    def test_at_most_20_rabbits(self):
        ids = [r.id for r in self.rabbits(self.herd, 21)]
        fields = {**FIELDS, "konto": f"konto-{self.owner.id}"}
        body = self.ok(self.client.post(BASE, json={**fields, "individuals": ids}), 400)
        self.assertIn("högst 20 ", body["detail"])
        self.ok(self.client.post(BASE, json={**fields, "individuals": ids[:20]}), 201)

    def test_the_association_cannot_end_a_draft(self):
        ad = self.ad(individuals=[self.rabbit], publish=False)
        manager = self.as_user(self.manager)
        resp = manager.post(f"{BASE}/{ad.id}/avsluta", json={"note": "Regel."})
        self.assertEqual(resp.get_data(), manager.post(f"{BASE}/999999/avsluta", json={}).get_data())
        self.assertEqual(resp.status_code, 404)
        self.assertIsNone(self.fresh(ad).ended_at)

    def test_a_304_encodes_nothing(self):
        photo = self.legacy_photo(self.rabbit)
        ad = self.ad(individuals=[self.rabbit])
        url = f"{BASE}/{ad.id}/bild/{photo.id}?s=liten"
        first = self.anonymous.get(url)
        self.assertEqual(first.status_code, 200)
        self.assertNotEqual(first.headers["ETag"], self.anonymous.get(url.replace("liten", "stor")).headers["ETag"])
        with mock.patch.object(rp, "jpeg", side_effect=AssertionError("encoded")):
            again = self.anonymous.get(url, headers={"If-None-Match": first.headers["ETag"]})
        self.assertEqual(again.status_code, 304)

    def test_the_demo_shows_no_photo_from_before(self):
        old, new = self.legacy_photo(self.rabbit), self.add(self.second)
        ad = self.ad(individuals=[self.rabbit, self.second])
        with mock.patch.object(settings.service, "demo_instance", True):
            codes = [self.anonymous.get(f"{BASE}/{ad.id}/bild/{p.id}").status_code for p in (old, new)]
        self.assertEqual(codes, [404, 200])

    def legacy_photo(self, rabbit):
        folder = os.path.join(os.environ["UPLOAD_FOLDER"], "kaniner")
        os.makedirs(folder, exist_ok=True)
        Image.new("RGB", (640, 480), RED).save(os.path.join(folder, f"{rabbit.number}.jpg"), "JPEG")
        return db.RabbitPhoto.create(id=uuid.uuid4(), individual=rabbit, herd=self.herd, is_first=True, stored=False)
