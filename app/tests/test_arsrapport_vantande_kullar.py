"""Kullar efter köpta honor som väntar på att komma in i besättningen (#542)."""

from datetime import date

import utils.database as db
import utils.inbox as inbox

from tests.database_test import DatabaseTest, rewind_migrations
from tests.ht_helpers import ht_row
from tests.inbox_fixtures import QUALITY
from tests.test_arsrapport_kopbegaran import BASE, ReportRequestTest


class TestPendingLitters(ReportRequestTest):
    def setUp(self):
        super().setUp()
        self.open_link()
        request = self.ask()
        self.assertEqual(request.status_code, 201, request.get_json())
        self.request_id = request.get_json()["id"]

    def add(self, query="", **changes):
        fields = {"mother_id": self.a.id, "father_id": self.b.id, "birth_date": "2025-05-14", "litter_size": 5}
        return self.client.post(f"{BASE}/kull{query}", json=fields | changes)

    def pending(self):
        response = self.add()
        self.assertEqual(response.status_code, 201, response.get_json())
        return response.get_json()["pending_id"]

    def test_mothers_include_past_purchases_for_link_and_login_only(self):
        previous = date(2024, 12, 31)
        db.SaleRequest.update(sale_date=previous).where(db.SaleRequest.id == self.request_id).execute()
        other, future, returning = self.rabbits(self.seller, 3, sexes=("female",))
        # A doe sold earlier in the year can occur both in the ordinary picker and as a waiting purchase.
        ht_row(
            "TRANSFER", individual=returning, from_herd=self.seller, herd=self.h, herd_tracking_date=date(2025, 1, 1)
        )
        ht_row(
            "TRANSFER", individual=returning, from_herd=self.h, herd=self.seller, herd_tracking_date=date(2025, 2, 1)
        )
        for rabbit, day in (
            (other, previous),
            (future, date(2026, 1, 1)),
            (self.b, previous),
            (returning, date(2025, 5, 14)),
        ):
            db.InboxItem.create(
                kind="kontroll",
                state="ny",
                genebank=self.gotland,
                herd=self.h,
                ref_type="kopanmalan",
                ref_data={
                    "number": rabbit.number,
                    "from_herd": self.seller.herd,
                    "individual_id": rabbit.id,
                    "date": day.isoformat(),
                },
            )

        def mothers(query=""):
            result = self.client.get(f"{BASE}/honor{query}")
            self.assertEqual(result.status_code, 200, result.get_json())
            return result.get_json()["honor"]

        self.assertTrue(all(r["individual_id"] == returning.id for r in self.view()["vantande"]))
        for login in (False, True):
            if login:
                self.login("owner")
            rows = mothers()
            self.assertCountEqual([r["id"] for r in rows], [self.a.id, other.id, returning.id])
            self.assertTrue(all(r["vantande"] and r["fran"] == self.seller.herd for r in rows))
        notice_litter = self.add(mother_id=other.id)
        self.assertEqual(notice_litter.status_code, 201, notice_litter.get_json())
        self.assertEqual(notice_litter.get_json()["vantande_kullar"][0]["state"], "vantar")
        item, (page,) = inbox.create_upload(self.owner, self.h, None, [("inkorg/original/test.jpg", "a" * 64, QUALITY)])
        page.doc_type = "arsblankett"
        page.save()
        inbox.take(item, self.helper, over=False)
        self.login("hjalp")
        query = f"?post={item.id}"
        self.assertEqual(mothers(query), [])
        self.assertEqual(self.add(query).status_code, 409)
        pending = notice_litter.get_json()["pending_id"]
        self.assertEqual(self.client.delete(f"{BASE}/kull/vantande/{pending}{query}").status_code, 409)

    def test_pending_litter_is_saved_outside_register_and_report_can_be_submitted(self):
        count = db.Breeding.select().count()
        response = self.add()
        self.assertEqual(response.status_code, 201, response.get_json())
        data = response.get_json()
        pending = db.PendingLitter.get_by_id(data["pending_id"])
        self.assertEqual((pending.herd_id, pending.round_id, pending.created_by_id), (self.h.id, self.round_.id, None))
        self.assertEqual(db.Breeding.select().count(), count)
        self.assertEqual(data["litters"], [])
        self.assertEqual(
            data["vantande_kullar"],
            [
                {
                    "id": pending.id,
                    "mother": {"id": self.a.id, "number": self.a.number, "name": "Kanel"},
                    "father": {"number": self.b.number, "name": self.b.name},
                    "birth_date": "2025-05-14",
                    "litter_size": 5,
                    "litter_size6w": None,
                    "state": "vantar",
                }
            ],
        )
        # A retry from the link returns the same saved litter.
        self.assertEqual(self.add(litter_size6w=None).get_json(), data)
        sent = self.client.post(f"{BASE}/skicka", json=self.body())
        self.assertEqual(sent.status_code, 200, sent.get_json())
        self.assertEqual(self.view()["vantande_kullar"], data["vantande_kullar"])
        self.login("owner")
        another = self.add(birth_date="2025-08-01", litter_size6w=0)
        self.assertEqual(another.status_code, 201, another.get_json())
        row = db.PendingLitter.get_by_id(another.get_json()["pending_id"])
        self.assertEqual((row.created_by_id, row.litter_size6w), (self.owner.id, 0))

    def test_birth_before_sale_is_refused(self):
        response = self.add(birth_date="2025-05-13")
        self.assertEqual(
            (response.status_code, response.get_json()["detail"]),
            (422, "Kullen föddes före säljdatumet 14 maj 2025. Då är det säljarens kull."),
        )

    def test_waiting_mother_still_requires_valid_father_year_and_counts(self):
        for fields, detail in (
            ({"father_id": self.a.id}, "föräldr"),
            ({"father_id": self.individuals[2].id}, "samma genbank"),
            ({"birth_date": "2026-01-02"}, "född under 2025"),
            ({"litter_size": 0}, "minst 1"),
            ({"litter_size6w": 6}, "fler än"),
        ):
            with self.subTest(fields=fields):
                result = self.add(**fields)
                self.assertEqual(result.status_code, 422, result.get_json())
                self.assertIn(detail, result.get_json()["detail"].lower())
        self.assertEqual(self.view()["vantande_kullar"], [])

    def test_approved_purchase_makes_the_litter_ready(self):
        self.pending()
        self.assertEqual(self.view()["vantande_kullar"][0]["state"], "vantar")
        result = self.answer(self.request_id, "godkann", self.seller_user)
        self.assertEqual(result.status_code, 200, result.get_json())
        self.open_link()
        self.assertEqual(self.view()["vantande_kullar"][0]["state"], "klar")

    def test_rejected_purchase_makes_the_litter_inactive(self):
        self.pending()
        self.assertEqual(self.view()["vantande_kullar"][0]["state"], "vantar")
        for user in (self.seller_user, self.manager):
            result = self.answer(self.request_id, "avvisa", user, reason="Inte såld.")
            self.assertEqual(result.status_code, 200, result.get_json())
        self.open_link()
        self.assertEqual(self.view()["vantande_kullar"][0]["state"], "inaktuell")

    def test_delete_is_scoped_to_herd_and_round(self):
        pending = self.pending()
        tail = f"/kull/vantande/{pending}"
        self.login(self.seller_user.email)
        self.assertEqual(self.client.delete(BASE.replace(self.h.herd, self.seller.herd) + tail).status_code, 404)
        self.login("owner")
        self.round(2024)
        other_year = BASE.replace("2025", "2024")
        self.at(date(2025, 1, 10))
        self.assertEqual(self.client.get(other_year).get_json()["vantande_kullar"], [])
        self.assertEqual(self.client.delete(other_year + tail).status_code, 404)
        self.at(date(2026, 4, 1))
        self.login(self.manager.email)
        self.assertEqual(self.add().status_code, 409)
        self.assertEqual(self.client.delete(BASE + tail).status_code, 409)
        self.at(date(2026, 1, 10))
        self.open_link()
        self.assertEqual(self.view()["vantande_kullar"][0]["id"], pending)
        result = self.client.delete(BASE + tail)
        self.assertEqual(result.status_code, 200, result.get_json())
        self.assertEqual(result.get_json()["vantande_kullar"], [])
        self.assertEqual(self.view()["vantande_kullar"], [])


class TestPendingLitterMigration(DatabaseTest):
    def test_replay_71_to_72_creates_table_and_records_version(self):
        rewind_migrations(72)
        db.DATABASE.execute_sql("DROP TABLE IF EXISTS pending_litter")
        self.addCleanup(db.check_migrations)
        db.check_migrations()
        self.assertIn("pending_litter", db.DATABASE.get_tables())
        self.assertTrue(db.SchemaHistory.select().where(db.SchemaHistory.version == 72).exists())
        self.assertEqual(
            {c.name for c in db.DATABASE.get_columns("pending_litter")},
            {
                "id",
                "herd_id",
                "round_id",
                "mother_id",
                "father_id",
                "birth_date",
                "litter_size",
                "litter_size6w",
                "created_by_id",
                "created_at",
            },
        )
