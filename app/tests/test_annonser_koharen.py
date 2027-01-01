"""
The tick for the member magazine Koharen (#60) and the download of the ticked ads.

isort:skip_file
"""

import io
import os
import uuid
import zipfile
from datetime import date, datetime, timedelta, timezone
from unittest import mock
from zoneinfo import ZoneInfo

import utils.annonser as annonser
import utils.database as db
import utils.rabbit_photo as rp
import utils.settings as settings
from PIL import Image

from tests.ht_helpers import ht_row
from tests.test_annonser_api import BASE
from tests.test_annonser_sokes import WANTED, SokTest

NEEDS_CONTACT = "Koharens läsare behöver ditt telefonnummer eller din e-post. Kryssa för något av dem."
FILE = f"{BASE}/koharen/fil"


class TickTest(SokTest):
    def set_member(self, **values):
        db.Member.update(values).where(db.Member.id == self.buyer_member.id).execute()

    def test_the_tick_needs_a_printable_contact(self):
        for ticks in ({}, {"show_phone": True}):  # the member has no phone
            with self.subTest(ticks=ticks):
                answer = self.publish(self.draft(koharen=True, **ticks), status=400)
                self.assertEqual((answer["field"], answer["detail"]), ("koharen", NEEDS_CONTACT))
        self.set_member(phone="070-000 00 00")
        ad = self.wanted(koharen=True, show_phone=True)
        self.assertEqual(self.change(ad, status=400, show_phone=False)["field"], "koharen")
        self.set_member(phone=None)
        self.assertEqual(self.call(self.buyer, "POST", f"{ad['id']}/forlang", 400)["field"], "koharen")
        self.change(ad, show_phone=False, show_email=True)
        self.assertEqual(self.change(ad, status=400, show_email=False)["field"], "koharen")
        self.change(ad, show_email=False, koharen=False)

    def test_the_tick_on_a_sale_ad(self):
        ad = {"id": self.listing.id}
        self.assertEqual(self.change(ad, self.owner, 400, koharen=True)["field"], "koharen")
        changed = self.change(ad, self.owner, koharen=True, show_email=True)
        self.assertTrue(changed["fields"]["koharen"])
        self.assertIsNotNone(db.Ad.get_by_id(self.listing.id).koharen_at)

    def test_when_it_was_ticked(self):
        ad = self.wanted(show_email=True)
        stamp = lambda: db.Ad.get_by_id(ad["id"]).koharen_at  # noqa: E731
        self.assertIsNone(stamp())
        self.assertTrue(self.change(ad, koharen=True)["fields"]["koharen"])
        ticked = stamp()
        self.assertIsNotNone(ticked)
        self.change(ad, body="Ny text", koharen=True)
        self.change(ad, body="En till")
        self.assertEqual(stamp(), ticked)
        self.assertFalse(self.change(ad, koharen=False)["fields"]["koharen"])
        self.assertIsNone(stamp())
        self.assertEqual(self.change(ad, status=400, koharen="ja")["field"], "koharen")
        self.assertNotIn("koharen", self.listed()[0])


class FileTest(SokTest):
    def download(self, user=None, status=200):
        response = self.client_of(user or self.manager).get(FILE)
        self.assertEqual(response.status_code, status, response.get_data()[:200])
        return response

    def unzip(self, response):
        with zipfile.ZipFile(io.BytesIO(response.get_data())) as archive:
            return {name: archive.read(name) for name in archive.namelist()}

    def count(self, user=None, status=200):
        return self.call(user or self.manager, "GET", "koharen", status).get("count")

    def sale(self, **values):
        """self.listing as the plan's example, ticked."""
        rabbit = db.Individual.get_by_id(db.AdRabbit.get(db.AdRabbit.ad == self.listing.id).individual_id)
        mother = db.Individual.create(origin_herd=self.herds[1], number="G9001-2401", name="Rosa", sex="female")
        litter = rabbit.breeding
        litter.mother = mother
        litter.save()
        color = db.Color.create(name="viltgrå", genebank=self.genebanks[0])
        db.Individual.update(name="Greta", color=color).where(db.Individual.id == rabbit.id).execute()
        db.Ad.update(
            body="Lugn hona.", price=600, audience="besattning", show_phone=True, koharen_at=datetime.now(timezone.utc)
        ).where(db.Ad.id == self.listing.id).execute()
        db.Member.update(phone="070-000 00 00").where(db.Member.id == self.advertiser.id).execute()
        return db.Individual.get_by_id(rabbit.id)

    def test_who_may_download(self):
        self.sale()
        for user in (self.user("kassor", ("matrikel_admin", None)), self.owner, self.keeper_with_grant(self.herds[0])):
            with self.subTest(user=user.username):
                self.count(user, 403)
                self.download(user, 403)
        self.assertEqual(self.anonymous.get(FILE).status_code, 401)
        mellerud = self.user("mforvaltare", ("manager", self.genebanks[1].id))
        for user in (self.manager, mellerud, self.admin):
            with self.subTest(user=user.username):
                self.assertEqual(self.count(user), 1)
                self.download(user)

    def test_the_test_environment(self):
        client = self.client_of(self.manager)
        with mock.patch.object(settings.service, "demo_instance", True):
            self.assertEqual(client.get(FILE).status_code, 403)
        with mock.patch.dict(os.environ, {"TEST_HOST": "localhost"}):  # the test host, as nginx would name it
            self.assertEqual(client.get(FILE).status_code, 403)
        self.assertEqual(client.get(FILE).status_code, 200)

    def choose(self, *photos):
        """In self.listing, as the seller's form does for one uploaded there."""
        ad = db.Ad.get_by_id(self.listing.id)
        annonser.update(self.owner, ad, {"photos": {str(p.id): True for p in photos}}, ad.updated_at)

    def test_the_file(self):
        rabbit = self.sale()
        small = rp.add(rabbit, self.admin, Image.new("RGB", (8, 8)), uuid.uuid4(), True, "Anna Test")
        large = rp.add(rabbit, self.admin, Image.new("RGB", (2000, 10)), uuid.uuid4(), True, None)
        lost = rp.add(rabbit, self.admin, Image.new("RGB", (8, 8)), uuid.uuid4(), True, None)
        os.remove(rp.path(lost, "stor"))
        self.choose(small, large, lost)
        db.Member.update(phone="070-000 00 01").where(db.Member.id == self.buyer_member.id).execute()  # not ticked
        wanted = self.wanted(koharen=True, show_email=True)
        unticked = self.wanted(title="Inte med")

        response = self.download()

        today = datetime.now(ZoneInfo("Europe/Stockholm")).date()
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(
            response.headers["Content-Disposition"], f'attachment; filename="koharen-annonser-{today}.zip"'
        )
        files = self.unzip(response)
        first, second = f"annons-{self.listing.id}-1.jpg", f"annons-{self.listing.id}-2.jpg"
        self.assertEqual(sorted(files), sorted(["annonser.txt", first, second]))
        with Image.open(io.BytesIO(files[second])) as image:
            self.assertEqual(image.width, 2000)  # the original of a large one
        self.assertTrue(small.stored and large.large)
        self.assertTrue(files["annonser.txt"].startswith(b"\xef\xbb\xbf"))
        until = lambda ad_id: db.Ad.get_by_id(ad_id).expires_at.astimezone(ZoneInfo("Europe/Stockholm")).date()  # noqa
        self.assertEqual(
            files["annonser.txt"].decode("utf-8-sig"),
            f"""SÄLJES: gotlandskanin
Greta, {rabbit.number}. Hona, viltgrå, född 2024-05-01.
Mor: Rosa.
Lugn hona.
Finns i Visby, Gotland. Pris: 600 kr. Säljs till genbanksbesättningar.
Kontakt: Test Huvudmedlem, G1. Telefon: 070-000 00 00.
Bilder: {first} (foto: Anna Test), {second}
Annonsen gäller till {until(self.listing.id)}.

SÖKES: gotlandskanin och mellerudskanin
{WANTED["title"]}
Gärna viltgrå.
Finns i Visby, Gotland.
Kontakt: Test kopare. E-post: kopare@example.com.
Annonsen gäller till {until(wanted["id"])}.
""",
        )
        self.assertNotIn("Inte med", files["annonser.txt"].decode("utf-8-sig"))
        (row,) = db.AuditLog.select().where(db.AuditLog.record_id.startswith("export-koharen-annonser-"))
        self.assertEqual((row.table_name, row.operation), ("ad", "READ"))
        self.assertEqual(row.new_data, {"action": "koharen-annonser", "ads": [self.listing.id, wanted["id"]]})
        self.assertNotIn(unticked["id"], row.new_data["ads"])

    def test_the_order(self):
        for title, breed in (("Båda", "bada"), ("Mellerud", "mellerudskanin"), ("Gotland äldst", "gotlandskanin")):
            self.wanted(title=title, breed=breed, koharen=True, show_email=True)
        self.wanted(title="Gotland nyast", breed="gotlandskanin", koharen=True, show_email=True)
        self.sale()
        text = self.unzip(self.download())["annonser.txt"].decode("utf-8-sig")
        heads = [block.split("\n")[:2] for block in text.split("\n\n")]
        self.assertEqual(heads[0][0], "SÄLJES: gotlandskanin")
        self.assertEqual([title for _, title in heads[1:]], ["Gotland nyast", "Gotland äldst", "Mellerud", "Båda"])

    def test_sold_and_run_out_ads_are_not_in_it(self):
        rabbit = self.sale()
        wanted = self.wanted(koharen=True, show_email=True)
        self.assertEqual(self.count(), 2)
        ht_row("TRANSFER", herd=self.herds[1], individual=rabbit.id, herd_tracking_date=date.today())
        db.Ad.update(expires_at=datetime.now(timezone.utc) - timedelta(seconds=1)).where(
            db.Ad.id == wanted["id"]
        ).execute()
        self.assertEqual(self.count(), 0)
        files = self.unzip(self.download())
        self.assertEqual(files, {"annonser.txt": b"\xef\xbb\xbf"})
        self.assertEqual(db.AuditLog.select().where(db.AuditLog.record_id.startswith("export-koharen")).count(), 1)

    def test_only_photos_the_association_may_use(self):
        rabbit = self.sale()
        unticked = rp.add(rabbit, self.owner, Image.new("RGB", (8, 8)), uuid.uuid4(), False, "Eva Test")
        taken_back = rp.add(rabbit, self.owner, Image.new("RGB", (8, 8)), uuid.uuid4(), True, "Ulf Test")
        self.choose(unticked, taken_back)
        self.assertEqual(len(self.unzip(self.download())), 2)
        self.listing = db.Ad.get_by_id(self.listing.id)
        chosen = {str(taken_back.id): False}
        annonser.update(self.owner, self.listing, {"photos": chosen}, self.listing.updated_at)
        self.assertEqual(list(self.unzip(self.download())), ["annonser.txt"])  # ticked, but not in the ad
        self.listing = db.Ad.get_by_id(self.listing.id)
        annonser.update(self.owner, self.listing, {"photos": {str(taken_back.id): True}}, self.listing.updated_at)
        rp.change(taken_back, self.owner, allowed=False)
        files = self.unzip(self.download())
        self.assertEqual(list(files), ["annonser.txt"])
        self.assertNotIn("Bilder", files["annonser.txt"].decode("utf-8-sig"))

    def test_an_ad_whose_contact_is_gone_waits(self):
        self.sale()
        self.assertEqual(self.count(), 1)
        db.Member.update(phone=" ").where(db.Member.id == self.advertiser.id).execute()
        self.assertEqual(self.count(), 0)
        self.assertEqual(list(self.unzip(self.download())), ["annonser.txt"])
        db.Member.update(phone="070-000 00 00").where(db.Member.id == self.advertiser.id).execute()
        self.assertEqual(self.count(), 1)

    def test_an_organisation_is_named(self):
        self.wanted(koharen=True, show_email=True)
        db.Membership.update(organization_name="Testgården").where(
            db.Membership.id == self.buyer_member.membership_id
        ).execute()
        db.Member.update(first_name="", last_name="").where(db.Member.id == self.buyer_member.id).execute()
        self.assertIn("Kontakt: Testgården.", self.unzip(self.download())["annonser.txt"].decode("utf-8-sig"))

    def test_a_photo_from_before_the_private_files(self):
        rabbit = self.sale()
        public = rp._public(rabbit.number)[0]
        os.makedirs(os.path.dirname(public), exist_ok=True)
        exif = Image.Exif()
        exif[0x010E] = "hemlig"
        Image.new("RGB", (8, 8)).save(public, "JPEG", exif=exif)
        old = db.RabbitPhoto.create(
            id=uuid.uuid4(), individual=rabbit, herd=self.herds[0], stored=False, allowed_at=datetime.now(timezone.utc)
        )
        db.AdPhoto.create(ad=self.listing, photo=old)  # added behind the form's back
        picture = self.unzip(self.download())[f"annons-{self.listing.id}-1.jpg"]
        self.assertNotIn(b"hemlig", picture)
