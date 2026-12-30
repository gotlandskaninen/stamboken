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
        source = image(RED, (2000, 1000))  # large enough to get an "original"
        exif = source.getexif()
        exif[0x0112], exif[0x010F] = 6, "Kameran"  # turned a quarter; the maker
        buffer = io.BytesIO()
        source.save(buffer, "JPEG", exif=exif)
        photo = rp.add(self.rabbit, self.seller, Image.open(buffer), uuid.uuid4(), True, None)

        for size, turned in (("liten", (200, 400)), ("stor", (800, 1600)), ("original", (1000, 2000))):
            with Image.open(rp.path(photo, size)) as img:
                self.assertEqual(img.size, turned)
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
        self.assertEqual(rp.photos(self.rabbit)[0].id, second.id)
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
        self.assertEqual(rp.path(old, "stor"), self.public())
        self.assertEqual(rp.path(old, "liten"), self.public("_thumb"))
        new = self.add(GREEN)
        self.assertEqual(self.shown(), RED, "an added photo is not the first")
        rp.change(new, self.seller, first=True)

        old = self.fresh(old)
        self.assertTrue(old.stored)
        for size in ("stor", "liten"):
            self.assertEqual(colour_of(rp.path(old, size)), RED)
            with Image.open(rp.path(old, size)) as copy:
                self.assertEqual(copy.size, (64, 48))
        self.assertEqual(self.shown(), GREEN)

    def test_the_copy_holds_nothing_the_phone_wrote(self):
        old = self.legacy(RED)
        exif = Image.Exif()
        exif[0x010F] = "Phone"
        exif.get_ifd(0x8825).update({1: "N", 2: (57.0, 38.0, 0.0), 3: "E", 4: (18.0, 17.0, 0.0)})  # GPS
        image(RED).save(self.public(), "JPEG", exif=exif)
        with Image.open(self.public()) as public:
            self.assertTrue(public.getexif().get_ifd(0x8825))

        rp.change(self.add(GREEN), self.seller, first=True)

        for size in ("stor", "liten"):
            with Image.open(rp.path(self.fresh(old), size)) as copy:
                self.assertEqual(dict(copy.getexif()), {})
                self.assertNotIn("exif", copy.info)

    def test_the_copy_keeps_the_size_of_a_large_photo(self):
        old = self.legacy(RED)
        image(RED, (2400, 1800)).save(self.public(), "JPEG")
        rp.change(self.add(GREEN), self.seller, first=True)
        with Image.open(rp.path(self.fresh(old), "stor")) as copy:
            self.assertEqual(copy.size, (2400, 1800))

    def test_a_cut_photo_from_before_is_not_replaced(self):
        old = self.legacy(RED)
        image(RED).save(self.public(), "JPEG", progressive=True)
        cut = read(self.public())[:-10]  # a browser shows it, Pillow gives black
        with open(self.public(), "wb") as file:
            file.write(cut)
        new = self.add(GREEN)
        with self.assertRaises(rp.PhotoError) as caught:
            rp.change(new, self.seller, first=True)
        self.assertEqual(caught.exception.status, 409)
        old = self.fresh(old)
        self.assertEqual((old.stored, old.is_first), (False, True))
        self.assertEqual(read(self.public()), cut)

        rp.remove(old, self.seller)  # as the message says
        self.assertEqual(self.shown(), GREEN)

    def test_a_photo_from_before_is_neither_removed_nor_replaced_while_its_file_is_away(self):
        old = self.legacy(RED)
        os.remove(self.public())  # the volume away: the row would go and the file come back public
        self.refused(409, rp.remove, old, self.seller)
        self.refused(409, rp.replace_first, self.rabbit, self.seller, image(GREEN))
        self.assertIsNotNone(self.fresh(old))
        self.assertEqual(db.RabbitPhoto.select().count(), 1)

    def _flag_without_file(self):
        """A row the migration made of has_photo, with no public file behind it."""
        old = self.legacy(RED)
        for suffix in ("", "_thumb"):
            os.remove(self.public(suffix))
        return old

    def test_an_old_photo_whose_file_is_away_never_gets_another_picture(self):
        old = self.legacy(RED)
        self.add(GREEN)
        away = os.path.join(self._dir, "away")
        os.rename(self.kaniner, away)
        os.makedirs(self.kaniner)  # as a volume that is mounted empty
        with self.assertLogs(rp.logger, "WARNING"):
            rp.nightly(NOW)
            self.add(BLUE)
        self.assertEqual(os.listdir(self.kaniner), [])
        self.assertIsNotNone(self.fresh(old))
        self.assertTrue(self.has_photo())
        self.assertNotIn(old.id, self.ids(rp.photos(self.rabbit)))

        os.rmdir(self.kaniner)
        os.rename(away, self.kaniner)
        rp.nightly(NOW)
        self.assertEqual(self.shown(), RED)
        self.assertEqual(rp.photos(self.rabbit)[0].id, old.id)

    def test_the_tick_is_taken_back_while_the_file_is_away(self):
        old = self.legacy(RED)
        rp.change(old, self.seller, allowed=True)
        os.remove(self.public())
        rp.change(old, self.seller, allowed=False)
        self.assertIsNone(self.fresh(old).allowed_at)

    def test_a_missing_folder_or_a_renumbering_removes_no_row(self):
        for case in ("no folder", "renumbering"):
            with self.subTest(case):
                db.RabbitPhoto.delete().execute()
                old = self._flag_without_file()
                if case == "no folder":
                    os.rmdir(self.kaniner)  # as a mount that is not there
                else:
                    image(RED).save(self.public(number="~" + self.NUMBER), "JPEG")
                rp.nightly(NOW)
                new = self.add(GREEN)
                self.assertFalse(self.fresh(new).is_first)
                self.refused(409, rp.change, new, self.seller, first=True)
                self.assertIsNotNone(self.fresh(old))
                os.makedirs(self.kaniner, exist_ok=True)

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
        # a litter's photo has no rabbit: a NULL among the rabbits with photos
        litter = db.Breeding.create(breeding_herd_id=db.Herd.get(), birth_date=NOW.date())
        db.RabbitPhoto.create(id=uuid.uuid4(), breeding=litter, herd=db.Herd.get())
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

    def test_nightly_removes_a_left_over_file_also_when_has_photo_is_set_by_hand(self):
        photo = self.add(RED)
        with mock.patch.object(rp, "sync_mirror"):
            rp.remove(photo, self.seller)
        db.Individual.update(has_photo=True).where(db.Individual.id == self.rabbit.id).execute()  # the old form
        rp.nightly(NOW)
        self.assertEqual(os.listdir(self.kaniner), [])
        self.assertFalse(self.has_photo())

    def test_nightly_keeps_a_flag_set_by_hand_on_an_old_file(self):
        self._old_public_file()
        db.Individual.update(has_photo=True).where(db.Individual.id == self.rabbit.id).execute()
        with self.assertLogs(rp.logger, "WARNING"):
            rp.nightly(NOW)
        self.assertEqual(self.shown(), RED)
        self.assertTrue(self.has_photo())

    def test_nightly_deletes_no_public_file_without_the_migration_date(self):
        for row in db.SchemaHistory.select().where(db.SchemaHistory.version >= 81):
            this = db.SchemaHistory.version == row.version
            self.addCleanup(db.SchemaHistory.update(applied=row.applied).where(this).execute)
        with mock.patch.object(rp, "sync_mirror"):
            photo = self.add(RED)
        rp.sync_mirror(self.rabbit.id)
        with mock.patch.object(rp, "sync_mirror"):
            rp.remove(photo, self.seller)
        db.SchemaHistory.update(applied=None).where(db.SchemaHistory.version >= 81).execute()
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
    def marked(self):
        query = db.RabbitPhoto.select().where(db.RabbitPhoto.is_first, db.RabbitPhoto.individual == self.rabbit.id)
        return self.ids(query)

    def test_the_buyer_sees_every_photo_in_the_same_order(self):
        older = self.add(RED)
        profile = self.add(GREEN)
        last = self.add(BLUE)
        rp.change(profile, self.seller, first=True)
        before = read(self.public())
        self.sell()

        self.assertEqual(self.ids(rp.photos(self.rabbit)), [profile.id, older.id, last.id])
        self.assertEqual(read(self.public()), before)
        self.assertTrue(self.has_photo())

    def test_the_buyer_removes_the_profile_photo(self):
        oldest = self.add(RED)
        profile = self.add(GREEN)
        self.add(BLUE)
        rp.change(profile, self.seller, first=True)
        self.sell()
        rp.remove(profile, self.buyer)

        self.assertEqual(rp.photos(self.rabbit)[0].id, oldest.id)
        self.assertEqual(self.shown(), RED)

    def test_the_old_call_replaces_the_profile_photo_whoever_added_it(self):
        theirs = self.add(RED, allowed=True)
        self.sell()
        new = rp.replace_first(self.rabbit, self.buyer, image(GREEN))

        self.assertIsNone(self.fresh(theirs))
        self.assertEqual(self.private_files(), [f"{new.id}_liten.jpg", f"{new.id}_stor.jpg"])
        self.assertEqual(self.ids(rp.photos(self.rabbit)), [new.id])
        self.assertEqual(self.shown(), GREEN)

    def test_an_undone_sale_changes_nothing(self):
        first = self.add(RED)
        self.sell()
        own = self.add(GREEN, self.buyer)
        rp.change(own, self.buyer, first=True)
        self.undo_sale()

        self.assertEqual(self.ids(rp.photos(self.rabbit)), [own.id, first.id])
        self.assertEqual(self.marked(), [own.id])
        self.assertEqual(self.shown(), GREEN)

    def test_two_marked_rows_show_one_and_the_next_choice_leaves_one(self):
        first = self.add(RED)
        second = self.add(GREEN)
        third = self.add(BLUE)
        # only a database without the index can hold them
        index = db.DATABASE.execute_sql("SELECT pg_get_indexdef('rabbit_photo_one_first'::regclass)").fetchone()[0]
        db.DATABASE.execute_sql("DROP INDEX rabbit_photo_one_first")
        self.addCleanup(db.DATABASE.execute_sql, index)
        db.RabbitPhoto.update(is_first=True, herd=self.g2).where(db.RabbitPhoto.id == second.id).execute()

        self.assertEqual(self.ids(rp.photos(self.rabbit)), [first.id, second.id, third.id])
        rp.change(third, self.seller, first=True)
        self.assertEqual(self.marked(), [third.id])

    def test_nightly_removes_no_photo_40_days_after_a_sale(self):
        first = self.add(RED)
        other = self.add(GREEN)
        self.sell(date.today() - timedelta(days=60))
        rp.nightly(NOW)
        rp.nightly(NOW + timedelta(days=40))

        self.assertEqual(self.ids(rp.photos(self.rabbit)), [first.id, other.id])
        self.assertEqual(len(self.private_files()), 4)
        self.assertEqual(self.shown(), RED)

    def test_who_may_take_the_tick_back_after_the_sale(self):
        keeper = self._user("keeper", "owner", self.g1.id)
        first = self.add(RED, allowed=True)
        second = self.add(GREEN, allowed=True)
        third = self.add(BLUE, allowed=True)
        self.sell()

        for user in (keeper, self._user("other", "owner", self.herds[2].id)):
            self.refused(403, rp.change, first, user, allowed=False)
        self.refused(403, rp.change, first, self.seller, allowed=True)
        self.refused(403, rp.change, first, self.seller, first=True)
        self.refused(403, rp.change, first, self.seller, allowed=False, first=True)
        self.refused(403, rp.change, first, self.seller, allowed=False, photographer="Någon")
        self.refused(403, rp.remove, first, self.seller)
        self.assertIsNotNone(self.fresh(first).allowed_at)

        for photo, user in ((first, self.seller), (second, self.buyer), (third, self.manager)):
            rp.change(photo, user, allowed=False)
            self.assertIsNone(self.fresh(photo).allowed_at)
        self.assertFalse(os.path.exists(rp.path(first, "original")))
        self.assertEqual(self.shown(), RED)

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

    def test_the_buyer_removes_a_ticked_photo_from_before(self):
        old = self.legacy(RED)
        rp.change(old, self.seller, allowed=True)
        self.sell()
        rp.remove(old, self.buyer)

        self.assertIsNone(self.fresh(old))
        self.assertEqual(os.listdir(self.kaniner), [])
        self.assertEqual(self.private_files(), [])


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

    def test_no_original_of_a_picture_that_is_not_larger(self):
        small = self.add(RED, allowed=True, size=(800, 600))
        self.assertFalse(small.large)
        self.assertFalse(os.path.exists(rp.path(small, "original")))
        self.assertTrue(self.add(RED, allowed=True, size=(rp.SIDE + 1, 10)).large)

    def test_a_voided_rabbit_takes_no_change(self):
        photo = self.add(RED, allowed=True)
        second = self.add(GREEN)
        # self.rabbit still says not voided, as the page that was checked before the lock
        db.Individual.update(voided=True).where(db.Individual.id == self.rabbit.id).execute()
        self.refused(404, self.add, BLUE)
        self.refused(404, rp.replace_first, self.rabbit, self.seller, image(BLUE))
        self.refused(404, rp.change, second, self.seller, first=True)
        self.refused(404, rp.change, photo, self.seller, photographer="Kim")
        self.refused(404, rp.remove, photo, self.seller)
        rp.change(photo, self.seller, allowed=False)
        self.assertIsNone(self.fresh(photo).allowed_at)
        self.assertEqual(db.RabbitPhoto.select().count(), 2)

    def test_nightly_removes_a_left_over_original(self):
        photo = self.add(RED, allowed=True, size=(2000, 1000))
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
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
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

    def _migrate(self, flagged, files):
        """Upgrades from 80 with `flagged` rabbits and the public folder holding `files`; None: no folder."""
        db.RabbitPhoto.delete().execute()
        shutil.rmtree(self.kaniner, ignore_errors=True)
        if files is not None:
            os.makedirs(self.kaniner)
            for name in files:
                image(RED).save(os.path.join(self.kaniner, name), "JPEG")
        for rabbit in flagged:
            db.Individual.update(has_photo=True).where(db.Individual.id == rabbit.id).execute()
        rewind_migrations(81)
        db.check_migrations()
        return sorted(r.individual_id for r in db.RabbitPhoto.select())

    def test_the_migration_drops_only_rows_without_a_file(self):
        here, staged, gone = self.individuals[:3]
        all_three = sorted(r.id for r in (here, staged, gone))
        files = [f"{here.number}.jpg", f"~{staged.number}.jpg"]
        self.assertEqual(self._migrate((here, staged, gone), None), all_three)
        self.assertEqual(self._migrate((here, staged, gone), []), all_three)
        self.assertEqual(self._migrate((here, staged, gone), files), sorted((here.id, staged.id)))

    def test_a_flag_without_a_file_is_no_photo_after_the_migration(self):
        other, rabbit = self.individuals[:2]
        self.assertEqual(self._migrate((other, rabbit), [f"{other.number}.jpg"]), [other.id])
        photo = rp.add(rabbit, self.admin, image(GREEN), uuid.uuid4(), False, None)
        self.assertTrue(db.RabbitPhoto.get_by_id(photo.id).is_first)
        self.assertEqual(colour_of(os.path.join(self.kaniner, f"{rabbit.number}.jpg")), GREEN)

    def test_the_backfill_runs_also_when_the_table_is_already_there(self):
        flagged = self.individuals[:3]
        for rabbit in flagged:
            db.Individual.update(has_photo=True).where(db.Individual.id == rabbit.id).execute()
        for rows_before in (0, 1):
            with self.subTest(rows_before=rows_before):
                db.RabbitPhoto.delete().execute()
                if rows_before:
                    db.RabbitPhoto.create(id=uuid.uuid4(), individual=flagged[0], herd=self.herds[0], is_first=True)
                rewind_migrations(81)
                db.check_migrations()
                rows = sorted(r.individual_id for r in db.RabbitPhoto.select())
                self.assertEqual(rows, sorted(i.id for i in flagged))

    def test_upgrade_from_80(self):
        g1, g2 = self.herds[0], self.herds[1]
        sold, at_home = self.individuals[0], self.individuals[3]
        ht_row("TRANSFER", individual=sold, from_herd=g1, herd=g2, herd_tracking_date=date(2022, 1, 1))
        for rabbit in (sold, at_home, self.individuals[2]):
            db.Individual.update(has_photo=True).where(db.Individual.id == rabbit.id).execute()
        db.DATABASE.execute_sql("DROP TABLE ad_photo, rabbit_photo")
        rewind_migrations(81)

        db.check_migrations()
        db.check_migrations()

        self.assertIn("rabbit_photo", db.DATABASE.get_tables())
        index = {i.name: i for i in db.DATABASE.get_indexes("rabbit_photo")}["rabbit_photo_one_first"]
        self.assertTrue(index.unique)
        self.assertEqual(index.columns, ["individual_id"])
        self.assertIn("WHERE", index.sql)
        rows = {r.individual_id: r for r in db.RabbitPhoto.select()}
        self.assertEqual(db.RabbitPhoto.select().count(), 3)
        self.assertEqual(rows[sold.id].herd_id, g2.id)
        self.assertEqual(rows[at_home.id].herd_id, g1.id)
        self.assertEqual(rows[self.individuals[2].id].herd_id, self.individuals[2].current_herd.id)
        for row in rows.values():
            self.assertEqual((row.is_first, row.stored, row.large), (True, False, False))
            self.assertEqual((row.uploaded_by_id, row.allowed_at), (None, None))
