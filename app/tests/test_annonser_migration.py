"""
The tables behind the rabbit ads (#60): migrations 81 -> 82 and 83 -> 84, and what a deleted rabbit takes with it.

isort:skip_file
"""

import os
import uuid
from datetime import datetime, timezone

import peewee

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.database as db  # noqa: E402

from tests.database_test import DatabaseTest, IsolatedSchemaTest, rewind_migrations  # noqa: E402

AD_TABLES = ("ad", "ad_rabbit", "ad_message", "ad_kit", "ad_photo")
TABLES = (*AD_TABLES, "rabbit_photo")  # whose schema the migrations must give as init() does
NOW = datetime(2026, 1, 1, tzinfo=timezone.utc)


def make_ad(test):
    membership = db.Membership.create()
    member = db.Member.create(first_name="Test", last_name="Annonsör", membership=membership)
    return db.Ad.create(genebank=test.genebanks[0], herd=test.herds[0], advertiser=member)


def schema():
    """Columns, constraints and indexes of the ad tables, to compare a migrated database with a new one."""
    return [
        db.DATABASE.execute_sql(sql, (list(TABLES),)).fetchall()
        for sql in (
            "SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns "
            "WHERE table_name = ANY(%s) ORDER BY 1, 2",
            "SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint "
            "WHERE conrelid::regclass::text = ANY(%s) ORDER BY 1",
            "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = ANY(%s) ORDER BY 1",
        )
    ]


class TestUpgrade(IsolatedSchemaTest):
    def test_migration_creates_the_tables(self):
        new = schema()
        db.DATABASE.execute_sql("DROP TABLE IF EXISTS ad_photo, ad_message, ad_kit, ad_rabbit, ad")
        rewind_migrations(82)
        self.assertFalse(set(AD_TABLES) & set(db.DATABASE.get_tables()))

        db.check_migrations()

        self.assertLessEqual(set(AD_TABLES), set(db.DATABASE.get_tables()))
        self.assertEqual(schema(), new)
        rewind_migrations(82)
        db.check_migrations()  # the tables are already there
        self.assertEqual(schema(), new)

        ad = make_ad(self)
        message = db.AdMessage.create(ad=ad, kind="svar", body="Hej")
        bad = [
            (db.Ad, ad, {"audience": "ingen"}),
            (db.Ad, ad, {"ended_reason": "annat", "ended_at": NOW}),
            (db.Ad, ad, {"ended_at": NOW}),
            (db.Ad, ad, {"ended_reason": "nekad"}),
            (db.Ad, ad, {"published_at": NOW}),
            (db.Ad, ad, {"expires_at": NOW}),
            (db.Ad, ad, {"price": -1}),
            (db.Ad, ad, {"price": 100001}),
            (db.AdMessage, message, {"kind": "annat"}),
        ]
        for model, row, values in bad:
            with self.subTest(values=repr(values)), self.assertRaises(peewee.IntegrityError):
                with db.DATABASE.atomic():
                    model.update(values).where(model.id == row.id).execute()
        db.Ad.update(
            audience="alla", price=100000, published_at=NOW, expires_at=NOW, ended_at=NOW, ended_reason="borttagen"
        ).execute()

    def test_migration_to_wanted_ads_keeps_the_ads(self):
        new = schema()
        ad = make_ad(self)
        db.DATABASE.execute_sql(  # the table as it was at 83
            "ALTER TABLE ad DROP CONSTRAINT ad_kind_check, DROP COLUMN breeding_id, DROP COLUMN kind, "
            "DROP COLUMN title, "
            "DROP COLUMN koharen_at, ALTER COLUMN herd_id SET NOT NULL, ALTER COLUMN genebank_id SET NOT NULL"
        )
        rewind_migrations(83)

        db.check_migrations()

        self.assertEqual(schema(), new)
        kept = db.Ad.get_by_id(ad.id)
        self.assertEqual((kept.kind, kept.title, kept.koharen_at, kept.herd_id), ("salj", None, None, ad.herd_id))
        rewind_migrations(83)
        db.check_migrations()  # already there
        self.assertEqual(schema(), new)

        bad = [
            {"kind": "annat"},
            {"herd": None},
            {"genebank": None},
            {"title": "Hona"},
            {"kind": "sok"},  # still has its herd
        ]
        for values in bad:
            with self.subTest(values=repr(values)), self.assertRaises(peewee.IntegrityError):
                with db.DATABASE.atomic():
                    db.Ad.update(values).where(db.Ad.id == ad.id).execute()
        db.Ad.update(kind="sok", herd=None, genebank=None, title="Hona").where(db.Ad.id == ad.id).execute()


class TestUpgradeToLitters(IsolatedSchemaTest):
    def test_migration_to_litter_ads_keeps_the_ads_and_photos(self):
        new = schema()
        ad = make_ad(self)
        rabbit = db.Individual.create(origin_herd=self.herds[0], number="G1-2499")
        photo = db.RabbitPhoto.create(id=uuid.uuid4(), individual=rabbit, herd=self.herds[0], is_first=True)
        db.DATABASE.execute_sql("DROP TABLE ad_kit")  # the tables as they were at 84
        db.DATABASE.execute_sql(
            "ALTER TABLE rabbit_photo DROP CONSTRAINT rabbit_photo_owner_check, DROP COLUMN breeding_id, "
            "ALTER COLUMN individual_id SET NOT NULL"
        )
        db.DATABASE.execute_sql("ALTER TABLE ad DROP CONSTRAINT ad_kind_check, DROP COLUMN breeding_id")
        db.DATABASE.execute_sql(
            "ALTER TABLE ad ADD CONSTRAINT ad_kind_check CHECK ((kind = 'salj' AND herd_id IS NOT NULL AND "
            "genebank_id IS NOT NULL AND title IS NULL) OR (kind = 'sok' AND herd_id IS NULL))"
        )
        rewind_migrations(85)

        db.check_migrations()

        self.assertEqual(schema(), new)
        self.assertEqual(db.Ad.get_by_id(ad.id).breeding_id, None)
        kept = db.RabbitPhoto.get_by_id(photo.id)
        self.assertEqual((kept.individual_id, kept.breeding_id, kept.is_first), (rabbit.id, None, True))
        rewind_migrations(85)
        db.check_migrations()  # already there
        self.assertEqual(schema(), new)

        litter = db.Breeding.create(breeding_herd_id=self.herds[0])
        first = db.RabbitPhoto.create(id=uuid.uuid4(), breeding=litter, herd=self.herds[0], is_first=True)
        bad = [
            lambda: db.RabbitPhoto.create(id=uuid.uuid4(), herd=self.herds[0]),  # no owner
            lambda: db.RabbitPhoto.update(individual=rabbit).where(db.RabbitPhoto.id == first.id).execute(),
            lambda: db.RabbitPhoto.create(id=uuid.uuid4(), breeding=litter, herd=self.herds[0], is_first=True),
            lambda: db.Ad.update(kind="sok", herd=None, genebank=None, breeding=litter).execute(),
        ]
        for number, change in enumerate(bad):
            with self.subTest(number=number), self.assertRaises(peewee.IntegrityError):
                with db.DATABASE.atomic():
                    change()

        db.Ad.update(breeding=litter).execute()
        bunny = db.Bunny.create(breeding=litter, slot_order=1)
        db.AdKit.create(ad=ad, bunny=bunny)
        with self.assertRaises(peewee.IntegrityError), db.DATABASE.atomic():
            db.AdKit.create(ad=ad, bunny=bunny)
        bunny.delete_instance()
        self.assertEqual(db.AdKit.select().count(), 0)
        db.Breeding.delete_by_id(litter.id)
        self.assertEqual((db.Ad.select().count(), db.RabbitPhoto.select().count()), (0, 1))


class TestUpgradeToChosenPhotos(IsolatedSchemaTest):
    def test_the_ads_keep_their_photos(self):
        new = schema()
        published, draft = make_ad(self), make_ad(self)
        db.Ad.update(published_at=NOW, expires_at=NOW).where(db.Ad.id == published.id).execute()
        rabbit = db.Individual.create(origin_herd=self.herds[0], number="G1-2499")
        for ad in (published, draft):
            db.AdRabbit.create(ad=ad, individual=rabbit, position=0)
        own = db.RabbitPhoto.create(id=uuid.uuid4(), individual=rabbit, herd=self.herds[0])
        earlier = db.RabbitPhoto.create(id=uuid.uuid4(), individual=rabbit, herd=self.herds[1])
        ticked = db.RabbitPhoto.create(id=uuid.uuid4(), individual=rabbit, herd=self.herds[1], allowed_at=NOW)
        db.DATABASE.execute_sql("DROP TABLE ad_photo")
        rewind_migrations(88)

        db.check_migrations()

        self.assertEqual(schema(), new)

        def chosen(ad):
            return {row.photo_id for row in db.AdPhoto.select().where(db.AdPhoto.ad == ad.id)}

        self.assertEqual(chosen(published), {own.id, earlier.id, ticked.id})
        self.assertEqual(chosen(draft), {own.id, ticked.id})
        db.AdPhoto.delete().where(db.AdPhoto.photo == own.id).execute()  # the seller leaves it out
        rewind_migrations(88)
        db.check_migrations()
        self.assertEqual(chosen(published), {earlier.id, ticked.id})


class TestAdTables(DatabaseTest):
    def test_deleting_the_rabbit_removes_its_row_only(self):
        ad = make_ad(self)
        rabbit = db.Individual.create(origin_herd=self.herds[0], number="G1-2499")  # no herd_tracking holds it
        db.AdRabbit.create(ad=ad, individual=rabbit, position=0)
        with self.assertRaises(peewee.IntegrityError), db.DATABASE.atomic():
            db.AdRabbit.create(ad=ad, individual=rabbit, position=1)

        db.Individual.delete_by_id(rabbit.id)

        self.assertEqual(db.AdRabbit.select().count(), 0)
        self.assertEqual(db.Ad.select().count(), 1)

    def test_the_tables_have_no_audit_trigger(self):
        self.assertFalse(set(TABLES) & set(db.AUDITED_TABLES))
