"""
Several photos per rabbit (#703), utils/rabbit_photo.py. All photos are generated here.

isort:skip_file
"""

import io
import os
import shutil
import tempfile
import threading
import unittest
import uuid
from datetime import date, datetime, timedelta, timezone
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
import utils.rabbit_photo as rp  # noqa: E402
import utils.settings as settings  # noqa: E402
from herdbook import APP, limiter  # noqa: E402
from PIL import Image  # noqa: E402
from utils import herd_tracking, individual_commands  # noqa: E402

from tests.concurrency import advisory_locks, in_thread, join_started, lock_waiter, until  # noqa: E402
from tests.database_test import _USE_POSTGRES, DatabaseTest, IsolatedSchemaTest, rewind_migrations  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402
from tests.test_renumber_assets import FakeS3  # noqa: E402

limiter.enabled = False

RED, GREEN, BLUE, BLACK = (200, 0, 0), (0, 200, 0), (0, 0, 200), (0, 0, 0)
NOW = datetime.now(timezone.utc)


def image(colour, size=(64, 48)):
    return Image.new("RGB", size, colour)


def colour_of(path):
    """The photo's colour (JPEG rounds it), or None if there is no file."""
    if not os.path.exists(path):
        return None
    with Image.open(path) as img:
        pixel = img.convert("RGB").getpixel((0, 0))
    return min((RED, GREEN, BLUE, BLACK), key=lambda c: sum(abs(a - b) for a, b in zip(c, pixel, strict=True)))


def read(path):
    with open(path, "rb") as file:
        return file.read()


class PhotoTest(DatabaseTest):
    NUMBER = "G1-2641"

    def setUp(self):
        self._dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self._dir, ignore_errors=True)
        env = mock.patch.dict(os.environ, {"UPLOAD_FOLDER": os.path.join(self._dir, "public")})
        private = mock.patch.object(settings.service, "private_upload_folder", os.path.join(self._dir, "private"))
        for patcher in (env, private):
            patcher.start()
            self.addCleanup(patcher.stop)
        super().setUp()
        self.kaniner = os.path.join(self._dir, "public", "kaniner")
        os.makedirs(self.kaniner)
        for herd in self.herds:
            herd.is_active = True
            herd.save()
        self.g1, self.g2 = self.herds[0], self.herds[1]
        self.seller = self.owner  # rights to G1
        self.buyer = self._user("buyer", "owner", self.g2.id)
        self.rabbit = self._rabbit(self.NUMBER)

    def _user(self, name, level, target):
        user = da.register_user(name, "pass")
        user.add_role(level, target)
        return user

    def _rabbit(self, number, **fields):
        breeding = db.Breeding.create(
            breed_date=date(2026, 1, 1), birth_date=date(2026, 2, 1), litter_size=1, breeding_herd_id=self.herds[0]
        )
        rabbit = db.Individual.create(
            number=number, origin_herd=self.herds[0], breeding=breeding, sex="female", certificate=number, **fields
        )
        ht_row("BIRTH", individual=rabbit, herd=self.herds[0], herd_tracking_date=date(2026, 2, 1))
        return rabbit

    def add(self, colour, user=None, *, rabbit=None, allowed=False, photographer=None, photo_id=None, size=(64, 48)):
        return rp.add(
            rabbit or self.rabbit,
            user or self.seller,
            image(colour, size),
            photo_id or uuid.uuid4(),
            allowed,
            photographer,
        )

    def legacy(self, colour, number=None):
        """A photo from before #703: public files and a row with stored false."""
        rabbit = self.rabbit if number is None else db.Individual.get(db.Individual.number == number)
        for suffix in ("", "_thumb"):
            image(colour).save(os.path.join(self.kaniner, f"{rabbit.number}{suffix}.jpg"), "JPEG")
        db.Individual.update(has_photo=True).where(db.Individual.id == rabbit.id).execute()
        return db.RabbitPhoto.create(
            id=uuid.uuid4(), individual=rabbit, herd=rabbit.current_herd, is_first=True, stored=False
        )

    def public(self, suffix="", number=None):
        return os.path.join(self.kaniner, f"{number or self.NUMBER}{suffix}.jpg")

    def shown(self, number=None):
        """The colour at both old addresses."""
        both = {colour_of(self.public(number=number)), colour_of(self.public("_thumb", number))}
        self.assertEqual(len(both), 1, both)
        return both.pop()

    def has_photo(self):
        return db.Individual.get_by_id(self.rabbit.id).has_photo

    def ids(self, rows):
        return [r.id for r in rows]

    def fresh(self, photo):
        return db.RabbitPhoto.get_or_none(db.RabbitPhoto.id == photo.id)

    def age_public(self):
        """The public files as they were before the migration."""
        then = datetime(2020, 1, 1).timestamp()
        for name in os.listdir(self.kaniner):
            os.utime(os.path.join(self.kaniner, name), (then, then))

    def updated_at(self):
        return db.Individual.get_by_id(self.rabbit.id).updated_at

    def private_files(self):
        folder = os.path.join(self._dir, "private", "foton")
        return sorted(os.listdir(folder)) if os.path.isdir(folder) else []

    def sell(self, sale_date=None):
        individual_commands.record_sale(self.admin, self.rabbit.id, "G2", (sale_date or date.today()).isoformat())
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).current_herd.herd, "G2")

    def undo_sale(self):
        sale = db.HerdTracking.get(db.HerdTracking.individual == self.rabbit.id, db.HerdTracking.kind == "TRANSFER")
        herd_tracking.void_herd_tracking(sale.id, self.admin, "Fel besättning")
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).current_herd.herd, "G1")

    def refused(self, status, call, *args, **kwargs):
        with self.assertRaises(rp.PhotoError) as caught:
            call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status, caught.exception.detail)
        return caught.exception


class TestMirror(PhotoTest):
    def test_the_first_photo_is_mirrored(self):
        first = self.add(RED, size=(2000, 1000))
        self.add(GREEN)

        self.assertEqual(self.shown(), RED)
        self.assertEqual(read(self.public()), read(rp.path(first, "stor")))
        self.assertEqual(read(self.public("_thumb")), read(rp.path(first, "liten")))
        for size, width in (("stor", rp.SIDE), ("liten", rp.THUMB_SIDE)):
            with Image.open(rp.path(first, size)) as img:
                self.assertEqual(img.width, width)
        self.assertTrue(self.has_photo())

    def test_the_photo_is_turned_and_carries_no_exif(self):
        source = image(RED, (40, 20))
        exif = source.getexif()
        exif[0x0112], exif[0x010F] = 6, "Kameran"  # turned a quarter; the maker
        buffer = io.BytesIO()
        source.save(buffer, "JPEG", exif=exif)
        photo = rp.add(self.rabbit, self.seller, Image.open(buffer), uuid.uuid4(), True, None)

        for size in ("liten", "stor", "original"):
            with Image.open(rp.path(photo, size)) as img:
                self.assertEqual(img.size, (20, 40))
                self.assertEqual(dict(img.getexif()), {})

    def test_choosing_first_swaps_the_mirror(self):
        self.add(RED)
        second = self.add(GREEN)
        rp.change(second, self.seller, first=True)

        self.assertEqual(self.shown(), GREEN)
        self.assertEqual(rp.photos(self.rabbit)[0].id, second.id)

    def test_removing_the_first_moves_the_oldest_up(self):
        first = self.add(RED)
        second = self.add(GREEN)
        self.add(BLUE)
        rp.remove(first, self.seller)

        self.assertEqual(self.shown(), GREEN)
        self.assertTrue(self.fresh(second).is_first)
        self.assertNotIn(f"{first.id}_stor.jpg", self.private_files())

    def test_removing_the_only_one_clears_everything(self):
        photo = self.add(RED, allowed=True)
        rp.remove(photo, self.seller)

        self.assertEqual(os.listdir(self.kaniner), [])
        self.assertEqual(self.private_files(), [])
        self.assertEqual(db.RabbitPhoto.select().count(), 0)
        self.assertFalse(self.has_photo())

    def test_the_old_call_replaces_the_first_also_when_full(self):
        first = self.add(RED)
        for _ in range(rp.MAX_PHOTOS - 1):
            self.add(GREEN)
        new = rp.replace_first(self.rabbit, self.seller, image(BLUE))

        self.assertEqual(self.shown(), BLUE)
        self.assertEqual(rp.photos(self.rabbit)[0].id, new.id)
        self.assertEqual(len(rp.photos(self.rabbit)), rp.MAX_PHOTOS)
        self.assertIsNone(self.fresh(first))
        self.assertNotIn(f"{first.id}_stor.jpg", self.private_files())

    def test_a_photo_from_before_gets_its_copy_before_another_is_first(self):
        old = self.legacy(RED)
        original = read(self.public())
        self.assertEqual(rp.path(old, "stor"), self.public())
        self.assertEqual(rp.path(old, "liten"), self.public("_thumb"))
        new = self.add(GREEN)
        self.assertEqual(self.shown(), RED, "an added photo is not the first")
        rp.change(new, self.seller, first=True)

        old = self.fresh(old)
        self.assertTrue(old.stored)
        self.assertEqual(read(rp.path(old, "stor")), original)
        self.assertEqual(colour_of(rp.path(old, "liten")), RED)
        self.assertEqual(self.shown(), GREEN)

    def test_a_photo_from_before_with_no_file_is_dropped(self):
        old = self.legacy(RED)
        os.remove(self.public())
        rp.replace_first(self.rabbit, self.seller, image(GREEN))
        self.assertIsNone(self.fresh(old))
        self.assertEqual(self.shown(), GREEN)

    def test_a_failure_at_commit_leaves_the_public_file(self):
        self.add(RED)
        second = self.add(GREEN)
        before = read(self.public())
        atomic = db.DB_PROXY.atomic

        def failing_atomic(*args, **kwargs):
            context = atomic(*args, **kwargs)

            class FailAtCommit:
                def __enter__(self):
                    return context.__enter__()

                def __exit__(self, *exc):
                    context.__exit__(RuntimeError, RuntimeError(), None)  # rolls back
                    raise RuntimeError("injected commit failure")

            return FailAtCommit() if db.DB_PROXY.transaction_depth() == 0 else context

        with mock.patch.object(rp.DB_PROXY.obj, "atomic", failing_atomic), self.assertRaises(RuntimeError):
            rp.change(second, self.seller, first=True)

        self.assertEqual(read(self.public()), before)
        self.assertFalse(self.fresh(second).is_first)

    def test_nothing_is_written_inside_a_callers_transaction(self):
        with db.DB_PROXY.atomic():
            self.add(RED)
            self.assertIsNone(self.shown())
        rp.sync_mirror(self.rabbit.id)
        self.assertEqual(self.shown(), RED)

    def test_nightly_repairs_a_failed_mirror(self):
        with mock.patch.object(rp, "sync_mirror", side_effect=OSError("disk")):
            photo = self.add(RED)  # committed all the same
        self.assertIsNone(self.shown())
        rp.nightly(NOW)
        self.assertEqual(self.shown(), RED)

        with mock.patch.object(rp, "sync_mirror", side_effect=OSError("disk")):
            rp.remove(photo, self.seller)
        self.assertEqual(self.shown(), RED)
        rp.nightly(NOW)
        self.assertEqual(os.listdir(self.kaniner), [])

    def _old_public_file(self, number=None):
        """A photo uploaded before has_photo was set: public files from long ago, no flag, no row."""
        then = datetime(2020, 1, 1).timestamp()
        for suffix in ("", "_thumb"):
            file = self.public(suffix, number)
            image(RED).save(file, "JPEG")
            os.utime(file, (then, then))

    def test_nightly_keeps_an_old_unflagged_public_file(self):
        self._old_public_file()
        with self.assertLogs(rp.logger, "WARNING") as logs:
            rp.nightly(NOW)
        self.assertEqual(self.shown(), RED)
        self.assertEqual(len(logs.output), 1)
        self.assertIn("2 ", logs.output[0])
        self.assertIn(f"[{self.rabbit.id}]", logs.output[0])
        self.assertNotIn(self.NUMBER, logs.output[0])

    def test_nightly_keeps_the_old_file_when_the_last_hidden_row_goes(self):
        self._old_public_file()
        db.RabbitPhoto.create(id=uuid.uuid4(), individual=self.rabbit, herd=self.g2, hidden_at=NOW - timedelta(days=31))
        self.assertEqual(rp.nightly(NOW), 1)
        self.assertEqual(self.shown(), RED)

    def test_nightly_deletes_no_public_file_without_the_migration_date(self):
        version = db.SchemaHistory.version == 81
        applied = db.SchemaHistory.get(version).applied
        self.addCleanup(lambda: db.SchemaHistory.update(applied=applied).where(version).execute())
        with mock.patch.object(rp, "sync_mirror"):
            photo = self.add(RED)
        rp.sync_mirror(self.rabbit.id)
        with mock.patch.object(rp, "sync_mirror"):
            rp.remove(photo, self.seller)
        db.SchemaHistory.update(applied=None).where(version).execute()
        rp.nightly(NOW)
        self.assertEqual(self.shown(), RED)

    def test_an_unfinished_renumbering_refuses_to_remove_a_photo_from_before(self):
        old = self.legacy(RED)
        shutil.copyfile(self.public(), self.public(number="~" + self.NUMBER))
        self.refused(409, rp.remove, old, self.seller)
        self.assertIsNotNone(self.fresh(old))

    def test_a_removed_photo_from_before_goes_even_if_the_mirror_never_runs(self):
        old = self.legacy(RED)
        self.age_public()
        with db.DB_PROXY.atomic():  # as a crash between commit and mirror would leave it
            rp.remove(old, self.seller)
        self.assertEqual(self.shown(), RED)
        rp.nightly(NOW)
        self.assertEqual(os.listdir(self.kaniner), [])

    def test_an_unfinished_renumbering_refuses_to_replace_a_photo_from_before(self):
        old = self.legacy(RED)
        shutil.copyfile(self.public(), self.public(number="~" + self.NUMBER))
        self.refused(409, rp.replace_first, self.rabbit, self.seller, image(GREEN))
        self.assertIsNotNone(self.fresh(old))
        self.assertEqual(db.RabbitPhoto.select().count(), 1)

    def test_a_replaced_photo_from_before_goes_even_if_the_mirror_never_runs(self):
        self.legacy(RED)
        self.age_public()
        with db.DB_PROXY.atomic():
            new = rp.replace_first(self.rabbit, self.seller, image(GREEN))
        with db.DB_PROXY.atomic():
            rp.remove(new, self.seller)
        self.assertEqual(self.shown(), RED)
        rp.nightly(NOW)
        self.assertEqual(os.listdir(self.kaniner), [])

    def test_a_changed_public_file_bumps_updated_at(self):
        with mock.patch.object(rp, "sync_mirror"):
            photo = self.add(RED)
        before = self.updated_at()
        rp.nightly(NOW)  # repairs: writes
        written = self.updated_at()
        self.assertGreater(written, before)
        rp.nightly(NOW)
        rp.sync_mirror(self.rabbit.id)
        self.assertEqual(self.updated_at(), written, "nothing to do")

        with mock.patch.object(rp, "sync_mirror"):
            rp.remove(photo, self.seller)
        before = self.updated_at()
        rp.sync_mirror(self.rabbit.id)  # removes
        self.assertGreater(self.updated_at(), before)

    def test_nightly_does_nothing_in_the_demo(self):
        with mock.patch.object(rp, "sync_mirror"):
            self.add(RED)
        with mock.patch.object(settings.service, "demo_instance", True):
            rp.nightly(NOW)
        self.assertIsNone(self.shown())


class TestSale(PhotoTest):
    def test_sale(self):
        first = self.add(RED)
        other = self.add(GREEN)
        self.sell()

        self.assertEqual(self.ids(rp.photos(self.rabbit)), [first.id], "the buyer sees one photo")
        self.assertEqual(self.ids(rp.own_hidden(self.rabbit, self.seller)), [other.id])
        self.assertEqual(rp.own_hidden(self.rabbit, self.buyer), [])

        own = self.add(BLUE, self.buyer)
        self.assertEqual(self.ids(rp.photos(self.rabbit)), [first.id, own.id])
        rp.change(own, self.buyer, first=True)
        self.assertEqual(self.shown(), BLUE)

        self.undo_sale()
        self.assertEqual(self.ids(rp.photos(self.rabbit)), [first.id, other.id])
        self.assertEqual(self.shown(), RED)

    def test_the_buyer_removes_the_sellers_photo(self):
        first = self.add(RED)
        self.add(GREEN)
        self.sell()
        rp.remove(first, self.buyer)

        self.assertIsNone(self.fresh(first))
        self.assertEqual(os.listdir(self.kaniner), [])
        self.assertFalse(self.has_photo())
        self.assertEqual(rp.photos(self.rabbit), [], "a hidden photo never becomes the first")

    def test_removing_the_followed_photo_never_brings_back_an_older_one(self):
        g3 = db.Herd.create(genebank=self.genebanks[0], herd="G3", herd_name="Gotlandsherd3", is_active=True)
        third = self._user("third", "owner", g3.id)
        self.add(RED)
        self.sell()
        rp.change(self.add(GREEN, self.buyer), self.buyer, first=True)
        individual_commands.record_sale(self.admin, self.rabbit.id, "G3", date.today().isoformat())
        rp.remove(rp.photos(self.rabbit)[0], third)

        self.assertEqual(rp.photos(self.rabbit), [])
        rp.sync_mirror(self.rabbit.id)
        self.assertEqual(os.listdir(self.kaniner), [])

    def test_the_old_call_after_a_sale_keeps_the_sellers_photo_from_before(self):
        old = self.legacy(RED)
        self.sell()
        rp.replace_first(self.rabbit, self.buyer, image(GREEN))

        self.assertEqual(self.shown(), GREEN)
        self.assertEqual(colour_of(rp.path(self.fresh(old), "stor")), RED)
        self.assertEqual(self.ids(rp.own_hidden(self.rabbit, self.seller)), [old.id])

    def test_an_undone_sale_after_the_buyer_removed_the_photo(self):
        first = self.add(RED)
        oldest = self.add(GREEN)
        later = self.add(BLUE)
        self.sell()
        rp.remove(first, self.buyer)
        self.assertEqual(rp.photos(self.rabbit), [], "the buyer has no photo of their own")

        self.undo_sale()
        self.assertEqual(self.ids(rp.photos(self.rabbit)), [oldest.id, later.id])
        rp.nightly(NOW)
        self.assertEqual(self.shown(), GREEN)
        self.assertTrue(self.has_photo())
        self.assertEqual([r.id for r in db.RabbitPhoto.select().where(db.RabbitPhoto.is_first)], [oldest.id])
        self.sell()
        self.assertEqual(self.ids(rp.photos(self.rabbit)), [oldest.id], "and it follows the next sale")

    def test_the_uploader_takes_the_tick_back_after_the_sale(self):
        keeper = self._user("keeper", "owner", self.g1.id)
        first = self.add(RED, allowed=True)
        self.sell()

        for user in (keeper, self._user("other", "owner", self.herds[2].id)):
            self.refused(403, rp.change, first, user, allowed=False)
        self.refused(403, rp.change, first, self.seller, allowed=True)
        self.refused(403, rp.change, first, self.seller, first=True)
        self.refused(403, rp.change, first, self.seller, allowed=False, first=True)
        self.refused(403, rp.change, first, self.seller, allowed=False, photographer="Någon")
        self.refused(403, rp.remove, first, self.seller)
        self.assertIsNotNone(self.fresh(first).allowed_at)

        rp.change(first, self.seller, allowed=False)
        self.assertIsNone(self.fresh(first).allowed_at)
        self.assertFalse(os.path.exists(rp.path(first, "original")))
        self.assertEqual(self.ids(rp.photos(self.rabbit)), [first.id])
        self.assertEqual(self.shown(), RED)

    def test_a_voided_sale_gives_the_seller_none_of_the_buyers_photos(self):
        self.sell()
        theirs = self.add(RED, self.buyer)
        self.add(GREEN, self.buyer)
        self.undo_sale()

        self.assertEqual(rp.photos(self.rabbit), [])
        self.assertFalse(self.has_photo())
        self.assertEqual(os.listdir(self.kaniner), [])
        rp.nightly(NOW)
        self.assertEqual(os.listdir(self.kaniner), [])
        rp.remove(theirs, self.buyer)  # hidden, and theirs
        self.assertIsNone(self.fresh(theirs))

    def test_a_rabbit_without_rows_keeps_its_photo_when_sold(self):
        # herd_tracking rows are never deleted: a new rabbit that never had one
        breeding = db.Breeding.create(
            breed_date=date(2026, 1, 1), birth_date=date(2026, 2, 1), litter_size=1, breeding_herd_id=self.g1
        )
        self.rabbit = db.Individual.create(
            number="G1-2651", origin_herd=self.g1, breeding=breeding, sex="female", certificate="G1-2651"
        )
        photo = self.add(RED)
        self.sell()

        self.assertEqual(self.ids(rp.photos(self.rabbit)), [photo.id])
        self.assertTrue(self.has_photo())
        self.assertEqual(self.shown("G1-2651"), RED)
        rp.nightly(NOW)
        rp.nightly(NOW + timedelta(days=40))
        self.assertIsNotNone(self.fresh(photo))

        theirs = self.add(GREEN, self.buyer)
        rp.change(theirs, self.buyer, first=True)
        self.undo_sale()
        self.assertEqual(self.ids(rp.photos(self.rabbit)), [photo.id])
        self.assertEqual(self.shown("G1-2651"), RED)

    def test_a_voided_move_to_the_same_herd_code_gives_none_of_its_photos(self):
        twin = db.Herd.create(genebank=self.genebanks[1], herd="G1", herd_name="Tvillingen", is_active=True)
        theirs_user = self._user("twin", "owner", twin.id)
        move = ht_row("TRANSFER", individual=self.rabbit, from_herd=self.g1, herd=twin, herd_tracking_date=date.today())
        self.add(RED, theirs_user)
        herd_tracking.void_herd_tracking(move.id, self.admin, "Fel besättning")

        self.assertEqual(rp.photos(self.rabbit), [])
        self.assertEqual(os.listdir(self.kaniner), [])

    def test_a_photo_from_before_placed_at_the_buyer_stays_after_an_undo(self):
        self.sell()
        old = self.legacy(RED)  # as the migration places it
        self.undo_sale()
        rp.nightly(NOW + timedelta(days=40))

        self.assertEqual(self.ids(rp.photos(self.rabbit)), [old.id])
        self.assertEqual(self.shown(), RED)
        self.assertIsNone(self.fresh(old).hidden_at)

    def test_the_public_photo_follows_every_change_of_holder(self):
        self.add(RED)
        self.sell()
        rp.change(self.add(BLUE, self.buyer), self.buyer, first=True)
        sale = db.HerdTracking.get(db.HerdTracking.individual == self.rabbit.id, db.HerdTracking.kind == "TRANSFER")
        undo = uuid.uuid4()

        herd_tracking.void_herd_tracking(sale.id, self.admin, "Fel besättning", undo)
        self.assertEqual((self.shown(), self.has_photo()), (RED, True))
        herd_tracking.undo_herd_tracking_operation(undo, self.admin, "Den gällde ändå")
        self.assertEqual(self.shown(), BLUE)
        herd_tracking.correct_herd_tracking(self.rabbit.id, self.admin, None, [sale.id], [], "Fel besättning")
        self.assertEqual(self.shown(), RED)
        self.sell()  # back to the buyer, who keeps their own first photo
        self.assertEqual(self.shown(), BLUE)

    def test_a_mirror_that_fails_does_not_fail_the_sale(self):
        self.add(RED)
        with mock.patch.object(rp, "_sync", side_effect=OSError("disk")) as sync:
            self.sell()
        sync.assert_called_once_with(self.rabbit.id)

    def test_a_sale_leaves_an_old_public_file_of_a_rabbit_without_rows(self):
        image(RED).save(self.public(), "JPEG")
        self.sell()
        self.assertEqual(colour_of(self.public()), RED)

    def test_a_sale_in_the_demo_touches_no_public_file(self):
        with mock.patch.object(rp, "sync_mirror"):
            self.add(RED)
        with mock.patch.object(settings.service, "demo_instance", True):
            self.sell()
        self.assertIsNone(self.shown())

    def test_a_photo_without_uploader_takes_a_photographer_only_with_the_tick(self):
        old = self.legacy(RED)
        keeper = self._user("keeper", "owner", self.g1.id)
        self.refused(400, rp.change, old, keeper, photographer="Någon")
        self.assertIsNone(self.fresh(old).photographer)

        rp.change(old, self.seller, allowed=True, photographer="Fotografen")
        rp.change(old, self.seller, photographer="Rättad")
        self.refused(400, rp.change, old, keeper, photographer="Någon")
        self.refused(400, rp.change, old, keeper, allowed=True, photographer="Någon")
        self.assertEqual(self.fresh(old).photographer, "Rättad")

        rp.change(old, self.manager, allowed=False)
        self.assertIsNone(self.fresh(old).photographer)

    def test_who_ticked_a_photo_without_uploader_may_untick_it_after_the_sale(self):
        keeper = self._user("keeper", "owner", self.g1.id)
        old = self.legacy(RED)
        rp.change(old, self.seller, allowed=True, photographer="Fotografen")
        self.sell()

        self.refused(403, rp.change, old, keeper, allowed=False)
        rp.change(old, self.seller, allowed=False)
        ticked = self.fresh(old)
        self.assertEqual((ticked.allowed_at, ticked.photographer), (None, None))

    def test_the_buyer_cannot_touch_a_hidden_photo(self):
        self.add(RED)
        hidden = self.add(GREEN, allowed=True)
        self.sell()

        self.refused(403, rp.remove, hidden, self.buyer)
        self.refused(403, rp.change, hidden, self.buyer, allowed=False)
        self.refused(403, rp.change, hidden, self.buyer, first=True)
        self.assertIsNotNone(self.fresh(hidden).allowed_at)

    def test_the_seller_and_the_association_untick_a_hidden_photo(self):
        self.add(RED)
        hidden = self.add(GREEN, allowed=True)
        other = self.add(BLUE, allowed=True)
        self.sell()

        self.refused(403, rp.change, hidden, self.seller, first=True)
        rp.change(hidden, self.seller, allowed=False)
        rp.change(other, self.manager, allowed=False)
        self.assertIsNone(self.fresh(hidden).allowed_at)
        self.assertIsNone(self.fresh(other).allowed_at)
        rp.remove(hidden, self.seller)
        self.assertIsNone(self.fresh(hidden))

    def test_the_buyer_removes_a_ticked_photo(self):
        first = self.add(RED, allowed=True)
        self.sell()
        rp.remove(first, self.buyer)

        self.assertEqual(rp.photos(self.rabbit), [])
        self.assertEqual(os.listdir(self.kaniner), [])
        kept = self.fresh(first)  # the page Bilder lists the ticked rows
        self.assertIsNotNone(kept.allowed_at)
        self.assertEqual(colour_of(rp.path(kept, "original")), RED)
        rp.nightly(NOW)
        rp.nightly(NOW + timedelta(days=100))
        self.assertIsNotNone(self.fresh(first))

    def test_the_buyer_removes_a_ticked_photo_from_before(self):
        old = self.legacy(RED)
        rp.change(old, self.seller, allowed=True)
        self.sell()
        rp.remove(old, self.buyer)

        self.assertEqual(os.listdir(self.kaniner), [])
        self.assertEqual(colour_of(rp.path(self.fresh(old), "stor")), RED)

    def test_the_owner_removing_a_ticked_photo_removes_it_everywhere(self):
        photo = self.add(RED, allowed=True)
        rp.remove(photo, self.seller)
        self.assertIsNone(self.fresh(photo))

    def test_a_sale_dated_two_months_back_keeps_the_photos_30_days(self):
        self.add(RED)
        hidden = self.add(GREEN)
        self.sell(date.today() - timedelta(days=60))

        rp.nightly(NOW)
        self.assertIsNotNone(self.fresh(hidden).hidden_at)
        rp.nightly(NOW + timedelta(days=29))
        self.assertIsNotNone(self.fresh(hidden))
        self.assertEqual(rp.nightly(NOW + timedelta(days=31)), 1)
        self.assertIsNone(self.fresh(hidden))
        self.assertNotIn(f"{hidden.id}_stor.jpg", self.private_files())
        self.assertEqual(self.shown(), RED)

    def test_the_buyer_picks_a_new_first_on_day_40(self):
        first = self.add(RED)
        self.sell()
        own = self.add(GREEN, self.buyer)
        rp.nightly(NOW)
        self.assertIsNone(self.fresh(first).hidden_at)

        rp.change(own, self.buyer, first=True)
        rp.nightly(NOW + timedelta(days=40))
        rp.nightly(NOW + timedelta(days=69))
        self.assertIsNotNone(self.fresh(first))
        rp.nightly(NOW + timedelta(days=71))
        self.assertIsNone(self.fresh(first))
        self.assertEqual(self.shown(), GREEN)

    def test_an_undone_sale_restarts_the_clock(self):
        self.add(RED)
        hidden = self.add(GREEN)
        self.sell()
        rp.nightly(NOW)
        self.undo_sale()
        rp.nightly(NOW + timedelta(days=40))
        self.assertIsNone(self.fresh(hidden).hidden_at)


class TestRules(PhotoTest):
    def test_who_may_tick(self):
        keeper = self._user("keeper", "owner", self.g1.id)
        photo = self.add(RED)
        for user in (self.buyer, keeper, self.manager, self.admin):
            self.refused(403, rp.change, photo, user, allowed=True)
            self.refused(403, rp.change, photo, user, photographer="Någon")
        self.assertIsNone(self.fresh(photo).allowed_at)

        rp.change(photo, self.seller, allowed=True, photographer=" Fotografen ")
        ticked = self.fresh(photo)
        self.assertEqual(ticked.allowed_by_id, self.seller.id)
        self.assertEqual(ticked.allowed_text, rp.TEXT_VERSION)
        self.assertEqual(ticked.photographer, "Fotografen")
        self.assertIsNotNone(ticked.allowed_at)
        self.assertFalse(ticked.large, "ticked afterwards: only the smaller size exists")

        for user in (keeper, self.manager, self.admin):
            rp.change(photo, user, allowed=False)
            self.assertIsNone(self.fresh(photo).allowed_at)
            rp.change(photo, self.seller, allowed=True)

    def test_who_may_tick_a_photo_from_before(self):
        old = self.legacy(RED)
        for user in (self.buyer, self.manager, self.admin):
            self.refused(403, rp.change, old, user, allowed=True)
        rp.change(old, self.seller, allowed=True)
        self.assertIsNotNone(self.fresh(old).allowed_at)

        self.sell()
        rp.change(old, self.buyer, allowed=False)
        self.refused(403, rp.change, old, self.buyer, allowed=True)

    def test_same_herd_code_in_both_genebanks(self):
        twin = db.Herd.create(genebank=self.genebanks[1], herd="G1", herd_name="Tvillingen", is_active=True)
        other = self._user("twin", "owner", twin.id)
        photo = self.add(RED)

        self.refused(403, self.add, GREEN, other)
        self.refused(403, rp.replace_first, self.rabbit, other, image(GREEN))
        self.refused(403, rp.change, photo, other, first=True)
        self.refused(403, rp.remove, photo, other)

    def test_the_ninth_is_refused(self):
        for _ in range(rp.MAX_PHOTOS):
            sent = uuid.uuid4()
            last = self.add(RED, photo_id=sent)
        self.refused(409, self.add, GREEN)
        self.assertEqual(db.RabbitPhoto.select().count(), rp.MAX_PHOTOS)
        self.assertEqual(self.add(RED, photo_id=sent).id, last.id, "a retry is no ninth")

    def test_the_same_id_twice_is_one_photo(self):
        photo_id = str(uuid.uuid4())
        first = self.add(RED, photo_id=photo_id)
        again = self.add(GREEN, photo_id=photo_id)

        self.assertEqual(again.id, first.id)
        self.assertEqual(db.RabbitPhoto.select().count(), 1)
        self.assertEqual(colour_of(rp.path(first, "stor")), RED)
        # the same id from another user, or for another rabbit, is another photo: it tells nothing about this one
        others = [
            self.add(GREEN, self.admin, photo_id=photo_id),
            self.add(GREEN, rabbit=self._rabbit("G1-2642"), photo_id=photo_id),
        ]
        self.assertEqual(len({first.id, *(o.id for o in others)}), 3)
        self.assertEqual(colour_of(rp.path(first, "stor")), RED)

    def test_photographer_is_at_most_80_characters(self):
        self.refused(400, self.add, RED, photographer="x" * 81)
        self.assertEqual(self.add(RED, photographer="x" * 80).photographer, "x" * 80)

    def test_large_only_with_the_tick(self):
        plain = self.add(RED, size=(5000, 100))
        ticked = self.add(GREEN, size=(5000, 100), allowed=True)

        self.assertEqual((plain.large, ticked.large), (False, True))
        self.assertFalse(os.path.exists(rp.path(plain, "original")))
        with Image.open(rp.path(ticked, "original")) as img:
            self.assertEqual(img.width, rp.LARGE_SIDE)
        rp.change(ticked, self.seller, allowed=False)
        self.assertFalse(self.fresh(ticked).large)
        self.assertFalse(os.path.exists(rp.path(ticked, "original")))

    def test_nightly_removes_a_left_over_original(self):
        photo = self.add(RED, allowed=True)
        with mock.patch.object(rp, "_remove_files"):
            rp.change(photo, self.seller, allowed=False)
        folder = os.path.dirname(rp.path(photo, "stor"))
        stray = os.path.join(folder, f"{uuid.uuid4()}_stor.jpg")
        shutil.copyfile(rp.path(photo, "stor"), stray)

        rp.nightly(datetime.now(timezone.utc))
        self.assertTrue(os.path.exists(stray), "a file younger than a day stays")
        self.assertTrue(os.path.exists(rp.path(photo, "original")))
        rp.nightly(datetime.now(timezone.utc) + timedelta(days=2))
        self.assertFalse(os.path.exists(stray))
        self.assertEqual(self.private_files(), [f"{photo.id}_liten.jpg", f"{photo.id}_stor.jpg"])

    def test_erase_user(self):
        old = self.legacy(BLUE)
        rp.change(old, self.seller, allowed=True, photographer="Fotografen")
        photo = self.add(RED, allowed=True, photographer="Fotografen")
        others = self.add(GREEN, self.admin, allowed=True, photographer="Annan")
        files = self.private_files()

        rp.erase_user(self.seller.id)

        for row in (self.fresh(old), self.fresh(photo)):
            self.assertEqual(
                (row.uploaded_by_id, row.allowed_at, row.allowed_by_id, row.allowed_text, row.photographer),
                (None,) * 5,
            )
            self.assertFalse(row.large)
        self.assertEqual(self.fresh(others).photographer, "Annan")
        self.assertIsNotNone(self.fresh(others).allowed_at)
        self.assertEqual(self.private_files(), files)

    def test_photos_are_not_audited(self):
        self.add(RED, photographer="Fotografen")
        self.assertEqual(db.AuditLog.select().where(db.AuditLog.table_name == "rabbit_photo").count(), 0)
        self.assertNotIn("rabbit_photo", db.AUDITED_TABLES)


@unittest.skipUnless(_USE_POSTGRES, "row locks need PostgreSQL")
class TestConcurrencyAndNumbers(PhotoTest):
    NUMBER = "G1-2611"

    def setUp(self):
        super().setUp()
        self.partner = self._rabbit("G1-2621")

    def test_two_eighth_photos_at_once(self):
        for _ in range(rp.MAX_PHOTOS - 1):
            self.add(RED)
        write, inside, release = rp._write_sizes, threading.Event(), threading.Event()

        def slow(photo, img):
            write(photo, img)
            inside.set()
            release.wait(30)

        results = {}

        def eighth(colour):
            try:
                return self.add(colour).id and "added"
            except rp.PhotoError as exc:
                return exc.status

        one = in_thread(results, "one", lambda: eighth(GREEN))
        two = in_thread(results, "two", lambda: eighth(BLUE))
        with mock.patch.object(rp, "_write_sizes", slow):
            try:
                one.start()
                self.assertTrue(inside.wait(30))
                two.start()
                self.assertTrue(until(lock_waiter), "the second waits for the rabbit's lock")
            finally:
                release.set()
                join_started(one, two)

        self.assertEqual(results, {"one": "added", "two": 409})
        self.assertEqual(db.RabbitPhoto.select().count(), rp.MAX_PHOTOS)

    def _renumber(self):
        """Swaps G1-2611 and G1-2621 through the application, as test_renumber_assets does; returns ours."""
        # ours is born after the partner's, so a renumber swaps them
        for rabbit, birth, number in ((self.rabbit, date(2026, 3, 1), 1), (self.partner, date(2026, 2, 1), 2)):
            # their own litters: with a third one of the year the numbers would move on instead of swapping
            parents = {"mother": self.parents[0], "father": self.parents[1]}
            db.Breeding.update(birth_date=birth, litter_number=number, **parents).where(
                db.Breeding.id == rabbit.breeding_id
            ).execute()
        APP.config["TESTING"] = True
        client = APP.test_client(use_cookies=True)
        client.post("/api/login", json={"username": "admin", "password": "pass"})
        with mock.patch("utils.s3.get_s3_client", return_value=FakeS3({})):
            response = client.post("/api/v2/breeding/renumber", json={"herd_id": "G1", "year": 2026, "confirm": True})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return db.Individual.get_by_id(self.rabbit.id).number

    def test_a_renumbered_rabbit(self):
        photo = self.add(RED)
        self.assertEqual(self._renumber(), "G1-2621")

        self.assertEqual(self.shown("G1-2621"), RED)
        self.assertIsNone(self.shown())
        rp.change(self.add(GREEN), self.seller, first=True)
        self.assertEqual(self.shown("G1-2621"), GREEN)
        self.assertIsNone(self.shown())
        self.assertEqual(colour_of(rp.path(photo, "stor")), RED)

    def test_a_renumbered_old_file_still_counts_as_old(self):
        then = datetime(2020, 1, 1).timestamp()
        for suffix in ("", "_thumb"):
            image(RED).save(self.public(suffix), "JPEG")
            os.utime(self.public(suffix), (then, then))
        new = self._renumber()
        rp.nightly(NOW)
        self.assertEqual(self.shown(new), RED)

    def test_a_renumbering_between_commit_and_mirror(self):
        with mock.patch.object(rp, "sync_mirror"):
            self.add(RED)
        self._renumber()
        rp.sync_mirror(self.rabbit.id)

        self.assertEqual(self.shown("G1-2621"), RED)
        self.assertIsNone(self.shown())
        self.assertEqual(advisory_locks(0x48424E52), 0)

    def test_an_unfinished_renumbering_blocks_the_first_copy(self):
        ours = self.legacy(RED)
        theirs = self.legacy(GREEN, "G1-2621")
        with mock.patch("utils.number_assets.os.replace", side_effect=OSError("injected")):
            self._renumber()  # the numbers swap, the files stay staged and at their old names
        self.assertTrue(os.path.exists(self.public(number="~G1-2621")))
        new = self.add(BLUE)

        self.refused(409, rp.change, new, self.seller, first=True)
        self.refused(409, rp.change, self.add(BLUE, rabbit=self.partner), self.seller, first=True)
        for old in (ours, theirs):
            self.assertFalse(self.fresh(old).stored)
            self.assertNotIn(f"{old.id}_stor.jpg", self.private_files())
        rp.nightly(NOW)  # G1-2621 still holds the partner's photo: it is not overwritten
        self.assertEqual(colour_of(self.public(number="G1-2621")), GREEN)
        self.assertEqual(colour_of(self.public(number="~G1-2621")), RED)


class TestUpgrade(IsolatedSchemaTest):
    def test_upgrade_from_80(self):
        g1, g2 = self.herds[0], self.herds[1]
        sold, at_home = self.individuals[0], self.individuals[3]
        ht_row("TRANSFER", individual=sold, from_herd=g1, herd=g2, herd_tracking_date=date(2022, 1, 1))
        for rabbit in (sold, at_home, self.individuals[2]):
            db.Individual.update(has_photo=True).where(db.Individual.id == rabbit.id).execute()
        db.DATABASE.execute_sql("DROP TABLE rabbit_photo")
        rewind_migrations(81)

        db.check_migrations()
        db.check_migrations()

        self.assertIn("rabbit_photo", db.DATABASE.get_tables())
        index = {i.name: i for i in db.DATABASE.get_indexes("rabbit_photo")}["rabbit_photo_one_first"]
        self.assertTrue(index.unique)
        self.assertIn("WHERE", index.sql)
        rows = {r.individual_id: r for r in db.RabbitPhoto.select()}
        self.assertEqual(db.RabbitPhoto.select().count(), 3)
        self.assertEqual(rows[sold.id].herd_id, g2.id)
        self.assertEqual(rows[at_home.id].herd_id, g1.id)
        self.assertEqual(rows[self.individuals[2].id].herd_id, self.individuals[2].current_herd.id)
        for row in rows.values():
            self.assertEqual((row.is_first, row.stored, row.large), (True, False, False))
            self.assertEqual((row.uploaded_by_id, row.allowed_at), (None, None))
