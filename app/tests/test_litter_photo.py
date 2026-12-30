"""
A litter's photos (#60): the same photos as a rabbit's, seen and changed by the litter's herd. All photos are
generated here.

isort:skip_file
"""

import io
import os
import uuid
from datetime import date, datetime, timedelta, timezone
from unittest import mock

import utils.database as db
import utils.rabbit_photo as rp

from tests.concurrency import in_thread, join_started, lock_waiter, until
from tests.test_rabbit_photo import BLUE, GREEN, RED, image
from tests.test_rabbit_photo_api import ApiTest, jpeg


class LitterPhotoTest(ApiTest):
    def setUp(self):
        super().setUp()
        self.litter = db.Breeding.create(birth_date=date(2026, 11, 2), litter_size=7, breeding_herd_id=self.g1)

    def post_litter(self, client, colour=RED, *, litter=None, photo_id=None, **form):
        litter = litter or self.litter
        fields = {"id": str(photo_id or uuid.uuid4()), "breeding_id": str(litter.id), **form}
        fields["file"] = (io.BytesIO(jpeg(colour)), "photo.jpg")
        return client.post(f"/api/v2/kull/{litter.id}/foton", data=fields)

    def litter_list(self, client, litter=None):
        return client.get(f"/api/v2/kull/{(litter or self.litter).id}/foton")

    def added(self, colour=RED, **form):
        resp = self.post_litter(self.client(self.owner), colour, **form)
        self.assertEqual(resp.status_code, 201, resp.data)
        return db.RabbitPhoto.get_by_id(uuid.UUID(resp.json["id"]))


class TestLitterPhotos(LitterPhotoTest):
    def test_add_list_change_remove(self):
        first, second = self.added(RED), self.added(GREEN, allowed="true", photographer="Ada Test")
        self.assertEqual((first.breeding_id, first.individual_id, first.herd_id), (self.litter.id, None, self.g1.id))
        self.assertTrue(first.stored and first.is_first)
        self.assertFalse(os.listdir(self.kaniner))  # never a public file
        owner = self.client(self.owner)
        body = self.litter_list(owner).json
        self.assertEqual((body["breeding_id"], body["may_edit"], body["max"]), (self.litter.id, True, 8))
        self.assertEqual([p["id"] for p in body["photos"]], [str(first.id), str(second.id)])
        self.assertEqual(
            body["photos"][1],
            {
                "id": str(second.id),
                "first": False,
                "allowed": True,
                "photographer": "Ada Test",
                "large": False,
                "may_tick": True,
                "may_untick": True,
                "in_ad_from_start": True,
            },
        )
        self.assert_no_store(owner.get(self.url(second, "liten")))

        self.assertEqual(owner.patch(self.url(second), json={"first": True}).status_code, 200)
        self.assertEqual([p["id"] for p in self.litter_list(owner).json["photos"]], [str(second.id), str(first.id)])
        self.assertEqual(owner.delete(self.url(second)).status_code, 204)
        self.assertEqual([p["id"] for p in self.litter_list(owner).json["photos"]], [str(first.id)])
        self.assertFalse(os.path.exists(rp.path(second, "stor")))

    def test_the_first_is_per_litter_and_a_rabbits_photos_are_apart(self):
        rabbits = self.add(BLUE)
        other = db.Breeding.create(birth_date=date(2026, 11, 3), breeding_herd_id=self.g1)
        mine, second = self.added(), self.added(GREEN)
        theirs = self.post_litter(self.client(self.owner), litter=other).json
        self.assertTrue(theirs["first"])
        rp.change(second, self.owner, first=True)
        flags = {str(p.id): p.is_first for p in db.RabbitPhoto.select()}
        self.assertEqual(flags, {str(mine.id): False, str(second.id): True, theirs["id"]: True, str(rabbits.id): True})
        self.assertEqual(rp.photos(self.rabbit), [rabbits])
        self.assertEqual(rp.litter_photos(self.litter.id), [second, mine])

    def test_eight_and_a_repeated_call(self):
        photo_id = uuid.uuid4()
        rabbits = self.add(RED, photo_id=photo_id)
        owner = self.client(self.owner)
        first = self.post_litter(owner, photo_id=photo_id).json
        self.assertNotEqual(first["id"], str(rabbits.id))
        self.assertEqual(self.post_litter(owner, photo_id=photo_id).json["id"], first["id"])
        for _ in range(7):
            self.assertEqual(self.post_litter(owner).status_code, 201)
        full = self.post_litter(owner)
        self.assertEqual((full.status_code, full.json["detail"]), (409, "Kullen har redan åtta bilder."))
        wrong = self.post_litter(owner, breeding_id=str(self.litter.id + 1))
        self.assertEqual(wrong.status_code, 409)

    def test_who_may_see_and_change(self):
        photo = self.added(allowed="true")
        for user, sees, edits in (
            (self.owner, True, True),
            (self.caretaker(), True, True),
            (self.manager, True, False),
            (self.admin, True, False),
            (self.buyer, False, False),
            (self._user("other", "manager", self.genebanks[1].id), False, False),
        ):
            with self.subTest(user=user.email):
                client = self.client(user)
                listed = self.litter_list(client)
                self.assertEqual(listed.status_code, 200 if sees else 404)
                for size in ("liten", "stor"):
                    self.assertEqual(client.get(self.url(photo, size)).status_code, 200 if sees else 404)
                if not edits:
                    refused = 403 if sees else 404
                    self.assertEqual(self.post_litter(client).status_code, refused)
                    self.assertEqual(client.patch(self.url(photo), json={"first": True}).status_code, refused)
                    self.assertEqual(client.delete(self.url(photo)).status_code, refused)
                    if sees:
                        self.assertFalse(listed.json["may_edit"])
        self.assertEqual(db.RabbitPhoto.select().count(), 1)
        self.assertEqual(self.client().get(self.url(photo, "liten")).status_code, 401)
        self.assertEqual(self.client(self.owner).get("/api/v2/kull/999999/foton").status_code, 404)

    def test_the_uploader_takes_the_tick_back_without_the_right(self):
        keeper = self.caretaker()
        resp = self.post_litter(self.client(keeper), allowed="true")
        photo = db.RabbitPhoto.get_by_id(uuid.UUID(resp.json["id"]))
        db.HerdAccessGrant.delete().execute()
        client = self.client(keeper)
        self.assertEqual(client.patch(self.url(photo), json={"first": True}).status_code, 404)
        self.assertEqual(client.patch(self.url(photo), json={"allowed": False}).status_code, 204)
        self.assertIsNone(db.RabbitPhoto.get_by_id(photo.id).allowed_at)

    def test_the_association_gives_the_permission_back(self):
        """Admin → Bilder, when someone asks the association to stop: the tick only, and never back on."""
        photo = self.added(allowed="true", photographer="Ada Test")
        manager = self.client(self._user("ansvarig", "manager", self.genebanks[0].id))
        other = self.client(self._user("annan", "manager", self.genebanks[1].id))
        self.assertEqual(other.patch(self.url(photo), json={"allowed": False}).status_code, 404)
        for body in ({"allowed": False, "first": True}, {"photographer": "Bo"}, {"allowed": True}):
            self.assertEqual(manager.patch(self.url(photo), json=body).status_code, 403, body)
        self.assertEqual(manager.delete(self.url(photo)).status_code, 403)
        self.assertEqual(manager.patch(self.url(photo), json={"allowed": False}).status_code, 200)
        kept = db.RabbitPhoto.get_by_id(photo.id)
        self.assertEqual((kept.allowed_at, kept.photographer), (None, "Ada Test"))
        self.assertEqual(manager.patch(self.url(photo), json={"allowed": True}).status_code, 403)

    def test_the_ticked_ones_are_the_associations(self):
        rabbits = self.add(BLUE, allowed=True)
        photo = self.added(allowed="true", photographer="Ada Test")
        self.added(GREEN)  # not ticked
        manager = self.client(self.manager)
        body = manager.get(f"/api/v2/foton/tillatna?genebank={self.genebanks[0].id}").json
        self.assertEqual(body["total"], 2)
        rows = {row["id"]: row for row in body["photos"]}
        self.assertEqual(set(rows), {str(photo.id), str(rabbits.id)})
        self.assertNotIn("breeding_id", rows[str(rabbits.id)])
        litter = rows[str(photo.id)]
        self.assertEqual(
            (litter["breeding_id"], litter["number"], litter["name"], litter["color"], litter["photographer"]),
            (self.litter.id, None, "Kull född 2 november 2026", None, "Ada Test"),
        )
        download = manager.get(self.url(photo, "original"))
        self.assertEqual(download.status_code, 200, download.data[:200])
        self.assertIn(f"kull-{self.litter.id}.jpg", download.headers["Content-Disposition"])
        other = self.client(self._user("other", "manager", self.genebanks[1].id))
        self.assertEqual(other.get(self.url(photo, "original")).status_code, 404)
        self.assertEqual(self.client(self.owner).get(self.url(photo, "original")).status_code, 404)

    def test_an_erased_account_and_the_nightly_job(self):
        self.add(BLUE)  # with a rabbit's beside it: the job sorts the owners it visits
        photo = self.added(allowed="true", photographer="Ada Test")
        rp.erase_user(self.owner.id)
        kept = db.RabbitPhoto.get_by_id(photo.id)
        self.assertEqual((kept.allowed_at, kept.photographer, kept.uploaded_by_id), (None, None, None))
        later = datetime.now(timezone.utc) + timedelta(days=2)
        rp.nightly(later)
        self.assertTrue(os.path.exists(rp.path(kept, "stor")))
        stale = rp.path(kept, "liten")
        kept.delete_instance()  # as the cascade of a removed litter
        rp.nightly(later)
        self.assertFalse(os.path.exists(stale))

    def test_an_erasure_and_an_upload_at_once(self):
        """The erasure waits for the upload and then clears its photo; after it, nothing more is saved."""

        def erase():
            with db.DB_PROXY.atomic():
                db.User.update(is_active=False).where(db.User.id == self.owner.id).execute()
                db.User.select().where(db.User.id == self.owner.id).for_update().first()
                rp.erase_user(self.owner.id)

        write, results, waited = rp._write_sizes, {}, []
        other = in_thread(results, "erase", erase)

        def slow(photo, image):
            write(photo, image)
            other.start()
            waited.append(until(lock_waiter))

        def upload():
            return rp.add_litter(self.litter.id, self.owner, image(RED), uuid.uuid4(), True, "Ada Test")

        with mock.patch.object(rp, "_write_sizes", slow):
            photo = upload()
        join_started(other)
        self.assertEqual((waited, results), ([True], {"erase": None}))
        photo = db.RabbitPhoto.get_by_id(photo.id)
        self.assertEqual((photo.uploaded_by_id, photo.photographer, photo.allowed_at), (None, None, None))
        for late in (upload, lambda: rp.change(photo, self.owner, allowed=True)):
            with self.assertRaises(rp.PhotoError) as caught:
                late()
            self.assertEqual(caught.exception.status, 409, caught.exception.detail)
        self.assertEqual(db.RabbitPhoto.select().count(), 1)


class TestGoneLitter(LitterPhotoTest):
    def test_the_photos_go_with_the_litter(self):
        photo = self.added()
        db.Breeding.delete_by_id(self.litter.id)
        self.assertEqual(self.client(self.owner).get(self.url(photo, "liten")).status_code, 404)
