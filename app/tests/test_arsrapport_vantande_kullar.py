"""Kullar efter köpta honor som väntar på att komma in i besättningen (#542)."""

import io
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

import utils.arsrapport as arsrapport
import utils.data_access as da
import utils.database as db
import utils.herd_tracking as ht
import utils.inbox as inbox
import utils.inbox_purge as inbox_purge
import utils.mail as mail
import utils.purchase_notice as purchase_notice
from herdbook import APP
from peewee import IntegrityError
from utils.individual_commands import record_sale

from tests.arsrapport_fixtures import TRANSCRIPTIONS, as_stored
from tests.concurrency import in_thread, lock_waiter, until
from tests.database_test import DatabaseTest, rewind_migrations
from tests.ht_helpers import _void, ht_row
from tests.inbox_fixtures import QUALITY, encoded, photo
from tests.test_arsrapport_kopbegaran import BASE, ReportRequestTest

KULL = "arsrapport.kull_kan_slutforas"
WRONG_HERD = "Modern stod inte i G9001 på födelsedagen {}. Registrera först köpet av modern, med rätt datum."
SALE_DATE_CASE = (
    "Modern stod inte i G9001 på födelsedagen 14 maj 2025. "
    "Säljdatumet behöver rättas, och genbanksansvarig har fått ett ärende om det."
)
HOLDING_CASE = (
    "Modern stod inte i G9001 på födelsedagen 14 maj 2025. "
    "Genbanksansvarig har fått ett ärende om att kontrollera innehavet."
)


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

    def paper_query(self):
        item, (page,) = inbox.create_upload(self.owner, self.h, None, [("inkorg/original/test.jpg", "a" * 64, QUALITY)])
        page.doc_type = "arsblankett"
        page.save()
        inbox.take(item, self.helper, over=False)
        self.login("hjalp")
        return f"?post={item.id}"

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
            self.assertEqual([r["id"] for r in rows if r.get("aterkop") is True], [returning.id])
        notice_litter = self.add(mother_id=other.id)
        self.assertEqual(notice_litter.status_code, 201, notice_litter.get_json())
        self.assertEqual(notice_litter.get_json()["vantande_kullar"][0]["state"], "vantar")
        query = self.paper_query()
        self.assertEqual([row["id"] for row in mothers(query)], [returning.id])
        self.assertEqual(self.add(query).status_code, 409)
        pending = notice_litter.get_json()["pending_id"]
        self.assertEqual(self.client.delete(f"{BASE}/kull/vantande/{pending}{query}").status_code, 409)

    def test_waiting_mothers_require_origin_and_holder_in_buyers_genebank(self):
        holder = db.Herd.create(genebank=self.gotland, herd="G9003", is_active=True)
        requested, reported = self.rabbits(self.seller, 2, sexes=("female",))
        for doe in (requested, reported):
            ht_row("TRANSFER", individual=doe, from_herd=self.seller, herd=holder, herd_tracking_date=date(2025, 1, 1))
        self.assertEqual(self.ask(number=requested.number, seller=holder.herd).status_code, 201)
        db.InboxItem.create(
            kind="kontroll",
            state="ny",
            genebank=self.gotland,
            herd=self.h,
            ref_type="kopanmalan",
            ref_data={
                "number": reported.number,
                "from_herd": holder.herd,
                "individual_id": reported.id,
                "date": "2025-05-14",
            },
        )
        db.YearlyReportRoundGenebank.create(
            round=self.round_,
            genebank=self.mellerud,
            activated_by=self.admin,
            activated_at=arsrapport.now(),
            send_at=self.round_.start_date,
        )
        other = db.Herd.create(genebank=self.mellerud, herd="M9003")
        (other_father,) = self.rabbits(other, 1, sexes=("male",))

        def mothers():
            return {r["id"] for r in self.client.get(f"{BASE}/honor").get_json()["honor"]}

        self.assertTrue({requested.id, reported.id} <= mothers())
        # First only the current holder is outside; then only the origin is outside.
        for herd, father in ((holder, self.b), (self.h, other_father)):
            db.Herd.update(genebank=self.mellerud).where(db.Herd.id == herd.id).execute()
            for doe in (requested, reported):
                with self.subTest(herd=herd.herd, number=doe.number):
                    self.assertNotIn(doe.id, mothers())
                    self.assertEqual(self.add(mother_id=doe.id, father_id=father.id).status_code, 422)
        self.assertFalse(db.PendingLitter.select().exists())

    def test_litter_held_at_birth_is_registered_before_a_pending_repurchase(self):
        ht_row("TRANSFER", individual=self.a, from_herd=self.seller, herd=self.h, herd_tracking_date=date(2025, 4, 1))
        ht_row("TRANSFER", individual=self.a, from_herd=self.h, herd=self.seller, herd_tracking_date=date(2025, 8, 1))
        db.SaleRequest.update(sale_date=date(2025, 11, 1)).where(db.SaleRequest.id == self.request_id).execute()
        saved = self.add()
        self.assertEqual(saved.status_code, 201, saved.get_json())
        self.assertEqual(db.Breeding.get_by_id(saved.get_json()["id"]).mother_id, self.a.id)
        self.assertFalse(db.PendingLitter.select().exists())
        paper = self.client.get(f"{BASE}/honor{self.paper_query()}").get_json()["honor"]
        self.assertEqual([row["id"] for row in paper], [self.a.id])

    def test_retry_updates_father_and_counts_on_the_saved_litter(self):
        pending = self.pending()
        (father,) = self.rabbits(self.seller, 1, sexes=("male",))
        result = self.add(father_id=father.id, litter_size=7, litter_size6w=4)
        self.assertEqual(result.status_code, 201, result.get_json())
        self.assertEqual(result.get_json()["pending_id"], pending)
        (row,) = db.PendingLitter.select()
        self.assertEqual((row.father_id, row.litter_size, row.litter_size6w), (father.id, 7, 4))

    def test_retry_after_approval_registers_the_submitted_litter(self):
        self.pending()
        self.approve()
        ht_row("TRANSFER", individual=self.a, from_herd=self.h, herd=self.seller, herd_tracking_date=date(2025, 6, 1))
        (father,) = self.rabbits(self.seller, 1, sexes=("male",))
        retry = self.add(father_id=father.id, litter_size=7, litter_size6w=4)
        self.assertEqual(retry.status_code, 201, retry.get_json())
        (litter,) = db.Breeding.select().where(db.Breeding.mother == self.a)
        self.assertEqual(
            (litter.id, litter.father_id, litter.litter_size, litter.litter_size6w),
            (retry.get_json()["id"], father.id, 7, 4),
        )
        self.assertEqual(retry.get_json()["vantande_kullar"], [])
        self.assertFalse(db.PendingLitter.select().exists())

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
                    "father": {"id": self.b.id, "number": self.b.number, "name": self.b.name},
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
            (422, WRONG_HERD.format("13 maj 2025")),
        )

    def test_the_sellers_open_mating_gets_the_litter_when_the_purchase_is_in(self):  # #355
        mating = db.Breeding.create(
            breeding_herd_id=self.seller,
            mother=self.a,
            father=self.b,
            breed_date=date(2025, 4, 13),
            breed_notes="Säljarens",
        )
        pending = self.pending()  # not refused for a mating the buyer cannot see
        self.assertEqual(db.Breeding.get_by_id(mating.id).breeding_herd_id_id, self.seller.id)
        self.approve()
        finished = self.add(pending_id=pending)
        self.assertEqual(finished.status_code, 201, finished.get_json())
        litter = db.Breeding.get_by_id(mating.id)
        self.assertEqual(
            (finished.get_json()["id"], litter.breeding_herd_id_id, litter.birth_date, litter.breed_date),
            (mating.id, self.h.id, date(2025, 5, 14), date(2025, 4, 13)),
        )
        self.assertNotIn("Säljarens", litter.breed_notes)

    def test_a_mating_the_purchase_cannot_take_over_is_refused_when_the_litter_is_saved(self):  # #355
        """Not after the approval, on Slutför: mated before the seller had her, after the sale, or with rabbits."""
        first = db.Herd.create(genebank=self.gotland, herd="G9005", is_active=True)
        db.HerdTracking.update(herd=first).where(db.HerdTracking.individual == self.a).execute()
        ht_row("TRANSFER", individual=self.a, from_herd=first, herd=self.seller, herd_tracking_date=date(2025, 4, 20))
        mating = db.Breeding.create(breeding_herd_id=first, mother=self.a, father=self.b, breed_date=date(2025, 4, 13))

        def refused(born="2025-05-14"):
            response = self.add(birth_date=born)
            self.assertEqual(response.status_code, 422, response.get_json())
            now = db.Breeding.get_by_id(mating.id)
            self.assertEqual(
                response.get_json()["detail"],
                f"Parningen {now.breed_date} är registrerad i besättning {now.breeding_herd_id.herd}. "
                "Kontakta genbanksansvarig.",
            )
            self.assertFalse(db.PendingLitter.select().exists())

        with self.subTest("two sales"):
            refused()
        with self.subTest("taken over by the seller, and open again"):
            db.Breeding.update(breeding_herd_id=self.seller).where(db.Breeding.id == mating.id).execute()
            refused()
        with self.subTest("mated after the sale"):
            db.Breeding.update(breeding_herd_id=self.seller, breed_date=date(2025, 5, 15)).where(
                db.Breeding.id == mating.id
            ).execute()
            refused("2025-06-15")
        with self.subTest("with rabbits"):
            db.Breeding.update(breed_date=date(2025, 4, 13)).where(db.Breeding.id == mating.id).execute()
            (kit,) = self.rabbits(self.seller, 1)
            db.Individual.update(breeding=mating.id).where(db.Individual.id == kit.id).execute()
            refused()
        with self.subTest("with a voided rabbit"):
            db.Individual.update(voided=True).where(db.Individual.id == kit.id).execute()
            refused()

    def test_conflicting_litter_names_the_sellers_herd(self):
        db.Breeding.create(
            breeding_herd_id=self.seller, mother=self.a, breed_date=date(2025, 5, 10), birth_date=date(2025, 6, 10)
        )
        db.Breeding.create(breeding_herd_id=self.h, mother=self.a, father=self.b, breed_date=date(2025, 6, 9))
        for born, text in (
            ("2025-05-14", f"Kullen som föddes 2025-06-10 i {self.seller.herd} har parningen 2025-05-10"),
            ("2025-06-30", f"Honan har en kull som föddes 2025-06-10 i {self.seller.herd}."),
            (
                "2025-07-08",
                f"Honan har en kull som föddes 2025-06-10 i {self.seller.herd}, efter parningen 2025-06-09.",
            ),
        ):
            with self.subTest(born=born):
                refused = self.add(birth_date=born)
                self.assertEqual(refused.status_code, 422, refused.get_json())
                self.assertIn(text, refused.get_json()["detail"])

    def test_conflicting_litter_in_another_genebank_leaves_its_herd_unnamed(self):
        other = db.Herd.create(genebank=self.gotland, herd="M9004")
        db.Breeding.create(breeding_herd_id=other, mother=self.a, birth_date=date(2025, 6, 10))
        with db.DATABASE.atomic():  # a litter from before the genebank guard (71→72), in a herd of the other genebank
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            db.Herd.update(genebank=self.mellerud).where(db.Herd.id == other.id).execute()
        refused = self.add(birth_date="2025-06-30")
        self.assertEqual(refused.status_code, 422, refused.get_json())
        self.assertIn("Honan har en kull som föddes 2025-06-10 i en annan besättning.", refused.get_json()["detail"])
        self.assertNotIn("M9004", refused.get_json()["detail"])

    def test_an_open_mating_in_another_genebank_leaves_its_herd_unnamed(self):  # #355
        other = db.Herd.create(genebank=self.gotland, herd="M9004")
        db.Breeding.create(breeding_herd_id=other, mother=self.a, father=self.b, breed_date=date(2025, 4, 13))
        with db.DATABASE.atomic():  # as above: from before the genebank guard
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            db.Herd.update(genebank=self.mellerud).where(db.Herd.id == other.id).execute()
        refused = self.add()
        self.assertEqual(
            (refused.status_code, refused.get_json()["detail"]),
            (422, "Parningen 2025-04-13 är registrerad i en annan besättning. Kontakta genbanksansvarig."),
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

    def approve(self, **fields):
        result = self.answer(self.request_id, "godkann", self.seller_user, **fields)
        self.assertEqual(result.status_code, 200, result.get_json())
        self.open_link()

    def test_finish_registers_changed_counts_once(self):
        pending = self.pending()
        self.approve()
        self.assertEqual(self.mails("arsrapport.kop_godkant"), [])
        count = db.Breeding.select().count()
        result = self.add(pending_id=pending, litter_size=6, litter_size6w=4)
        self.assertEqual(result.status_code, 201, result.get_json())
        litter = db.Breeding.get_by_id(result.get_json()["id"])
        self.assertEqual(
            (litter.mother_id, litter.father_id, litter.litter_size, litter.litter_size6w), (self.a.id, self.b.id, 6, 4)
        )
        self.assertEqual(result.get_json()["vantande_kullar"], [])
        self.assertEqual(self.view()["vantande_kullar"], [])
        retry = self.add(pending_id=pending)
        self.assertEqual((retry.status_code, retry.get_json()["detail"]), (409, "Kullen är redan slutförd."))
        self.assertEqual(db.Breeding.select().count(), count + 1)

    def test_finish_after_the_mother_was_sold_on(self):
        pending = self.pending()
        self.approve()
        ht_row("TRANSFER", individual=self.a, from_herd=self.h, herd=self.seller, herd_tracking_date=date(2025, 6, 1))
        self.assertEqual(self.view()["vantande_kullar"][0]["state"], "klar")
        result = self.add(pending_id=pending)
        self.assertEqual(result.status_code, 201, result.get_json())
        litter = db.Breeding.get_by_id(result.get_json()["id"])
        self.assertEqual((litter.breeding_herd_id_id, litter.birth_date), (self.h.id, date(2025, 5, 14)))
        self.assertFalse(db.PendingLitter.select().exists())

    def test_finish_requires_the_ready_litter_of_this_herd_and_round(self):
        pending = self.pending()
        self.assertEqual(self.add(pending_id=pending).status_code, 409)
        self.approve()
        self.assertEqual(self.add(pending_id=pending, birth_date="2025-08-01").status_code, 409)
        for changes in ({"herd": self.seller}, {"round": self.round(2024), "herd": self.h}):
            db.PendingLitter.update(**changes).where(db.PendingLitter.id == pending).execute()
            self.assertEqual(self.add(pending_id=pending).status_code, 409)
        self.assertFalse(self.view()["litters"])
        self.assertTrue(db.PendingLitter.get_by_id(pending))

    def test_unknown_birth_holder_is_not_the_origin_herd(self):
        pending = self.pending()
        db.Individual.update(origin_herd=self.h).where(db.Individual.id == self.a.id).execute()
        ht_row("TRANSFER", individual=self.a, herd=None, herd_tracking_date=date(2025, 5, 10))
        self.assertNotEqual(self.view()["vantande_kullar"][0]["state"], "klar")
        response = self.add(pending_id=pending)
        self.assertEqual(response.status_code, 422, response.get_json())
        self.assertEqual(
            response.get_json()["detail"],
            "Stamboken vet inte var modern stod på födelsedagen 14 maj 2025. Kontakta genbanksansvarig.",
        )

    def test_late_sale_leaves_one_case_and_keeps_the_litter(self):
        pending = self.pending()
        self.approve(sale_date="2025-05-20")
        for fields in ({}, {"pending_id": pending}):
            result = self.add(**fields)
            self.assertEqual(
                (result.status_code, result.get_json()["detail"]),
                (422, SALE_DATE_CASE),
            )
            (item,) = db.InboxItem.select().where(db.InboxItem.herd == self.h, db.InboxItem.kind == "meddelande")
            self.assertEqual(item.genebank_id, self.gotland.id)
            self.assertEqual(inbox.reply_recipient(item), ("member", self.code.member_id))
            self.assertEqual(
                item.ref_data,
                {
                    "vantande_kull": {
                        "year": 2025,
                        "pending_id": pending,
                        "mother": self.a.number,
                        "birth_date": "2025-05-14",
                        "sale_date": "2025-05-20",
                    }
                },
            )
        self.assertEqual(self.view()["vantande_kullar"][0]["id"], pending)
        self.assertEqual(self.view()["litters"], [])

    def test_transfer_undone_before_case_creates_no_case(self):
        pending = self.pending()
        self.approve(sale_date="2025-05-20")
        transfer = db.HerdTracking.get_by_id(db.SaleRequest.get_by_id(self.request_id).herd_tracking_id)
        create_case = arsrapport._pending_litter_case

        def undo_then_check(*args):
            _void(transfer, self.manager)
            return create_case(*args)

        with patch.object(arsrapport, "_pending_litter_case", side_effect=undo_then_check):
            result = self.add(pending_id=pending)
        self.assertEqual(result.status_code, 409, result.get_json())
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.kind == "meddelande").exists())

    def test_late_sale_case_names_the_first_purchase_after_birth(self):
        pending = self.pending()
        self.approve(sale_date="2025-05-20")
        ht_row("TRANSFER", individual=self.a, from_herd=self.h, herd=self.seller, herd_tracking_date=date(2025, 9, 1))
        ht_row("TRANSFER", individual=self.a, from_herd=self.seller, herd=self.h, herd_tracking_date=date(2025, 12, 1))
        self.assertEqual(self.add(pending_id=pending).status_code, 422)
        case = db.InboxItem.get(db.InboxItem.kind == "meddelande")
        self.assertEqual(case.ref_data["vantande_kull"]["sale_date"], "2025-05-20")
        self.assertIn("20 maj 2025", case.message)

    def test_case_without_transfer_after_birth_refers_to_holder_history(self):
        pending = self.pending()
        ht_row("TRANSFER", individual=self.a, from_herd=self.seller, herd=self.h, herd_tracking_date=date(2025, 2, 1))
        ht_row("TRANSFER", individual=self.a, from_herd=self.h, herd=self.seller, herd_tracking_date=date(2025, 3, 1))
        ht_row("ATTESTATION", individual=self.a, herd=self.h, herd_tracking_date=date(2025, 12, 31))
        result = self.add(pending_id=pending)
        self.assertEqual(result.status_code, 422, result.get_json())
        case = db.InboxItem.get(db.InboxItem.kind == "meddelande")
        self.assertIsNone(case.ref_data["vantande_kull"]["sale_date"])
        self.assertEqual(
            case.message,
            f"Kontrollera innehavet för {self.a.number} i årsrapporten för 2025. "
            "Kullen föddes den 14 maj 2025, och ingen överföring till besättningen finns efter det.",
        )
        self.assertEqual(
            result.get_json()["detail"],
            HOLDING_CASE,
        )

    def test_purchase_mail_reads_the_waiting_litter_when_built(self):
        pending = self.pending()
        report = self.reported(self.h)
        self.approve()

        def message():
            [(_, _, body)] = self.mails("arsrapport.kop_godkant")
            return body

        note = "Du har en kull efter Kanel som väntar. Tryck Slutför kullen i rapporten innan du skickar den igen."
        self.assertIn(note, message())
        self.assertEqual((self.mails(KULL), self.mails("forsaljning.svar")), ([], []))  # #584: one mail tells
        # Older queued messages identify the approved proposal. The buyer's report determines the waiting litters.
        seller_report = self.reported(self.seller)
        proposal = db.SaleProposal.create(
            report=seller_report,
            submission=db.YearlyReportSubmission.get(db.YearlyReportSubmission.report == seller_report),
            individual=self.a,
            to_herd=self.h,
            sale_date=date(2025, 5, 14),
            state="godkand",
            herd_tracking_id=db.SaleRequest.get_by_id(self.request_id).herd_tracking_id,
        )
        kind = "arsrapport.kop_godkant"
        legacy = {"proposal_id": proposal.id}
        self.assertIn(note, mail.render(kind, mail.MAIL_KINDS[kind].build(legacy))[1])
        self.assertEqual(self.client.delete(f"{BASE}/kull/vantande/{pending}").status_code, 200)
        self.assertNotIn(note, message())
        withdrawn = self.client.post(f"{BASE}/dra-tillbaka", json={"revision": report.revision})
        self.assertEqual(withdrawn.status_code, 200, withdrawn.get_json())
        self.assertEqual(self.mails(kind), [])
        self.assertIsNone(mail.MAIL_KINDS[kind].build(legacy))

    def buyer_account(self):
        """G9001's main member logs in as self.owner, so the account gets the notices."""
        db.Member.update(user=self.owner.id).where(db.Member.id == self.code.member_id).execute()

    def litter_notices(self):
        notices = inbox.notices_json(self.owner, unread_only=False, limit=10, offset=0)
        return [(n["kind"], n["text"]) for n in notices if n["kind"].startswith("kull_")]

    def check_ready_told(self):
        """#584: the main member's one mail is the litter's, and the account has its notice."""
        self.assertEqual(self.mails("forsaljning.svar"), [])
        [(_, subject, body)] = self.mails(KULL)
        self.assertEqual(subject, f"{self.a.number} är registrerad i din besättning")
        self.assertIn(f"Köpet av {self.a.number} är registrerat. Hon står i G9001 från 14 maj 2025.", body)
        self.assertIn(
            "Nu kan du slutföra kullen efter Kanel. Öppna årsrapporten för 2025 och tryck Slutför kullen.", body
        )
        text = f"Köpet av {self.a.number} är registrerat. Nu kan du slutföra kullen efter Kanel."
        self.assertEqual(self.litter_notices(), [("kull_kan_slutforas", text)])

    def test_seller_approval_tells_the_buyer_the_litter_can_be_finished(self):
        self.buyer_account()
        self.pending()
        self.approve()
        self.check_ready_told()
        inbox.notify(self.owner.id, "svar", None)  # a notice of another kind brings the daily digest
        inbox.queue_digests()
        [(_, _, digest)] = self.mails("notis.sammandrag")
        self.assertIn("Du har 1 oläst notis", digest)  # the litter's notice has its mail

    def test_manager_approval_tells_the_buyer_the_litter_can_be_finished(self):
        self.buyer_account()
        self.pending()
        self.assertEqual(self.answer(self.request_id, "avvisa", self.seller_user, reason="Inte såld.").status_code, 200)
        result = self.answer(self.request_id, "godkann", self.manager)
        self.assertEqual(result.status_code, 200, result.get_json())
        self.check_ready_told()

    def test_a_sale_by_the_manager_tells_the_buyer_too(self):
        """A purchase notice or a sale proposal ends in such a sale, with no answer to the request to tell of it."""
        self.buyer_account()
        self.pending()
        record_sale(self.manager, self.a.id, self.h.herd, "2025-05-14", notify=True)
        self.check_ready_told()

    def test_a_sale_dated_after_the_birth_tells_nothing_of_the_litter(self):
        self.buyer_account()
        self.pending()
        self.approve(sale_date="2025-05-20")
        self.assertEqual((self.mails(KULL), self.litter_notices()), ([], []))
        [(_, subject, _)] = self.mails("forsaljning.svar")
        self.assertEqual(subject, f"{self.a.number} är registrerad i din besättning")

    def test_a_corrected_sale_date_tells_once(self):
        self.buyer_account()
        self.pending()
        self.approve(sale_date="2025-05-20")
        late = db.SaleRequest.get_by_id(self.request_id).herd_tracking_id
        event = {"kind": "TRANSFER", "date": date(2025, 5, 14), "herd": self.h.herd}
        (row,) = ht.correct_herd_tracking(self.a, self.manager, None, [late], [event], reason="Fel datum", notify=True)
        self.check_ready_told()  # the answer's mail was of the move since corrected
        db.MailMessage.update(status="sent").where(db.MailMessage.kind == KULL).execute()
        event["date"] = date(2025, 5, 12)
        for day in (12, 10):  # a second correction repeats nothing either
            event["date"] = date(2025, 5, day)
            (row,) = ht.correct_herd_tracking(self.a, self.manager, None, [row.id], [event], reason="Fel", notify=True)
            self.assertEqual(len(self.litter_notices()), 1)
            repeat = db.MailMessage.get(db.MailMessage.kind == KULL, db.MailMessage.ref_id == row.id)
            self.assertIsNone(mail.MAIL_KINDS[KULL].build(repeat.params))

    def test_a_report_mail_that_no_longer_goes_leaves_the_litter_its_own(self):
        """#540's mail names the litter; when the round closes before it goes, the litter's own mail tells."""
        self.pending()
        self.reported(self.h)
        self.approve()
        self.assertEqual(self.mails(KULL), [])
        self.at(date(2026, 4, 1))
        self.assertEqual(self.mails("arsrapport.kop_godkant"), [])
        [(_, _, body)] = self.mails(KULL)
        self.assertIn("Rundan för årsrapporten 2025 är stängd.", body)

    def test_a_litter_the_report_mail_told_of_is_not_told_again(self):
        """Not after a correction once the round has closed, nor when the doe is bought back later."""
        self.buyer_account()
        self.pending()
        self.reported(self.h)
        self.approve()
        db.MailMessage.update(status="sent").where(db.MailMessage.kind == "arsrapport.kop_godkant").execute()
        self.at(date(2026, 4, 1))
        row = db.SaleRequest.get_by_id(self.request_id).herd_tracking_id
        event = {"kind": "TRANSFER", "date": date(2025, 5, 12), "herd": self.h.herd}
        ht.correct_herd_tracking(self.a, self.manager, None, [row], [event], reason="Fel", notify=True)
        record_sale(self.manager, self.a.id, self.seller.herd, "2026-03-01", notify=True)
        record_sale(self.manager, self.a.id, self.h.herd, "2026-03-15", notify=True)
        self.assertEqual((self.mails(KULL), len(self.litter_notices())), ([], 1))

    def test_a_mail_from_before_the_litter_was_saved_does_not_count(self):
        """The doe stood in the herd once before: that stay's mail told nothing of this litter."""
        stay = ht_row(
            "TRANSFER", individual=self.a, from_herd=self.seller, herd=self.h, herd_tracking_date=date(2025, 1, 1)
        )
        ht_row("TRANSFER", individual=self.a, from_herd=self.h, herd=self.seller, herd_tracking_date=date(2025, 2, 1))
        earlier = {"herd_tracking_id": stay.id, "individual_id": self.a.id, "report_id": 0}
        ref = ("herd_tracking", stay.id)
        mail.enqueue_mail("arsrapport.kop_godkant", "member", self.code.member_id, earlier, ref=ref, herd=self.h)
        db.MailMessage.update(status="sent").execute()
        self.pending()
        self.approve()
        self.assertEqual(len(self.mails(KULL)), 1)

    def test_a_report_mail_of_a_sale_dated_after_the_birth_does_not_count(self):
        """It named the litter, but Slutför could not finish it before the date was corrected."""
        self.pending()
        self.reported(self.h)
        self.approve(sale_date="2025-05-20")
        db.MailMessage.update(status="sent").where(db.MailMessage.kind == "arsrapport.kop_godkant").execute()
        late = db.SaleRequest.get_by_id(self.request_id).herd_tracking_id
        event = {"kind": "TRANSFER", "date": date(2025, 5, 14), "herd": self.h.herd}
        ht.correct_herd_tracking(self.a, self.manager, None, [late], [event], reason="Fel datum", notify=True)
        [(_, _, body)] = self.mails(KULL)
        self.assertIn("Nu kan du slutföra kullen efter Kanel.", body)

    def test_a_correction_tells_of_the_litter_as_it_ends(self):
        """A later event of the same correction that takes the doe out of the herd on the birthday tells nothing."""
        self.buyer_account()
        self.pending()
        events = [
            {"kind": "TRANSFER", "date": date(2025, 5, 14), "herd": self.h.herd},
            {"kind": "TRANSFER", "date": date(2025, 5, 14), "herd": self.seller.herd},
        ]
        ht.correct_herd_tracking(self.a, self.manager, None, [], events, notify=True)
        self.assertEqual(self.litter_notices(), [])

    def test_a_move_corrected_to_another_herd_tells_that_herd(self):
        other = db.Herd.create(genebank=self.gotland, herd="G9003", is_active=True)
        self.main_member(other, "g3@example.invalid")
        self.pending()
        db.PendingLitter.create(
            herd=other, round=self.round_, mother=self.a, father=self.b, birth_date=date(2025, 5, 14), litter_size=4
        )
        self.approve()
        db.MailMessage.update(status="sent").where(db.MailMessage.kind == KULL).execute()
        row = db.SaleRequest.get_by_id(self.request_id).herd_tracking_id
        event = {"kind": "TRANSFER", "date": date(2025, 5, 14), "herd": other.herd}
        (moved,) = ht.correct_herd_tracking(self.a, self.manager, None, [row], [event], reason="Fel", notify=True)
        told = db.MailMessage.get(db.MailMessage.kind == KULL, db.MailMessage.ref_id == moved.id)
        self.assertIsNotNone(mail.MAIL_KINDS[KULL].build(told.params))

    def test_every_account_that_saved_a_litter_and_still_has_the_herd_is_told(self):
        self.pending()
        family, former = self.user("familj", ("owner", self.h.id)), self.user("tidigare")
        db.PendingLitter.update(created_by=former).execute()  # a keeper whose access has ended since
        db.PendingLitter.create(
            herd=self.h,
            round=self.round_,
            mother=self.a,
            father=self.b,
            birth_date=date(2025, 7, 1),
            litter_size=4,
            created_by=family,
        )
        self.approve()

        def kinds(user):
            return [n["kind"] for n in inbox.notices_json(user, unread_only=False, limit=10, offset=0)]

        self.assertEqual((kinds(family), kinds(former)), (["kull_kan_slutforas"], []))

    def approve_after_the_round(self):
        self.pending()
        self.at(date(2026, 4, 1))
        self.assertEqual(self.answer(self.request_id, "godkann", self.seller_user).status_code, 200)

    def test_after_the_round_the_buyer_is_told_to_use_kullar_och_parningar(self):
        self.buyer_account()
        self.approve_after_the_round()
        [(_, _, body)] = self.mails(KULL)
        closed = (
            "Rundan för årsrapporten 2025 är stängd. Logga in och registrera kullen efter Kanel under "
            "Min besättning → Kullar och parningar. Kullen räknas inte i årsrapporten."
        )
        self.assertIn(closed, body)
        self.assertNotIn("Slutför", body)
        text = (
            f"Köpet av {self.a.number} är registrerat. Registrera kullen efter Kanel under Kullar och parningar. "
            "Kullen räknas inte i årsrapporten."
        )
        self.assertEqual(self.litter_notices(), [("kull_registreras", text)])

    def register_in_kullar(self, father, **birth):
        """Min besättning → Kullar och parningar, as the owner: the mating, then its birth."""
        self.login("owner")
        parents = {"mother": self.a.number, "father": father.number}
        mating = self.client.post("/api/v2/breeding", json=parents | {"date": "2025-04-13", "breeding_herd": "G9001"})
        self.assertEqual(mating.status_code, 201, mating.get_json())
        body = {"date": "2025-05-14", "litter_size": 5, "parents": parents} | birth
        result = self.client.post(f"/api/v2/breeding/{mating.get_json()['id']}/birth", json=body)
        self.assertEqual(result.status_code, 200, result.get_json())

    def test_after_the_round_kullar_och_parningar_registers_the_litter_and_settles_it(self):
        self.approve_after_the_round()
        self.register_in_kullar(self.b, litter_size6w=4)
        self.assertFalse(db.PendingLitter.select().exists())

    def test_kullar_och_parningar_leaves_a_waiting_litter_of_another_father(self):
        pending = self.pending()
        self.approve()
        (father,) = self.rabbits(self.seller, 1, sexes=("male",))
        self.register_in_kullar(father, litter_size6w=4)
        self.assertEqual(db.PendingLitter.get_by_id(pending).father_id, self.b.id)

    def test_kullar_och_parningar_leaves_a_waiting_litter_whose_count_it_lacks(self):
        saved = self.add(litter_size6w=4)
        self.assertEqual(saved.status_code, 201, saved.get_json())
        self.approve()
        self.register_in_kullar(self.b)
        self.assertEqual(db.PendingLitter.get_by_id(saved.get_json()["pending_id"]).litter_size6w, 4)

    def test_kullar_och_parningar_leaves_a_waiting_litter_of_another_size(self):
        pending = self.pending()
        self.approve()
        self.register_in_kullar(self.b, litter_size=6, litter_size6w=4)
        self.assertEqual(db.PendingLitter.get_by_id(pending).litter_size, 5)

    def test_the_old_birth_registration_leaves_a_litter_whose_doe_came_later(self):
        pending = self.pending()
        self.approve(sale_date="2025-05-20")
        mating = db.Breeding.create(breeding_herd_id=self.h, mother=self.a, father=self.b, breed_date=date(2025, 4, 13))
        result = da.register_birth({"id": mating.id, "date": "2025-05-14", "litter_size": 5}, self.manager.uuid)
        self.assertEqual(result["status"], "success", result)
        self.assertTrue(db.PendingLitter.get_by_id(pending))

    def test_paper_registration_removes_the_ready_litter(self):
        pending = self.pending()
        self.approve()
        query = self.paper_query()
        self.assertEqual(self.add(query, pending_id=pending).status_code, 409)
        self.assertTrue(db.PendingLitter.get_by_id(pending))
        result = self.add(query, litter_size=6)
        self.assertEqual(result.status_code, 201, result.get_json())
        self.assertEqual(db.Breeding.get_by_id(result.get_json()["id"]).litter_size, 6)
        self.assertEqual(result.get_json()["vantande_kullar"], [])
        self.assertFalse(db.PendingLitter.select().exists())

    def test_paper_registration_refuses_a_late_sale_without_a_case(self):
        pending = self.pending()
        self.approve(sale_date="2025-05-20")
        result = self.add(self.paper_query())
        self.assertEqual(
            (result.status_code, result.get_json()["detail"]),
            (422, WRONG_HERD.format("14 maj 2025")),
        )
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.kind == "meddelande").exists())
        self.assertTrue(db.PendingLitter.get_by_id(pending))

    def save_waiting_answer(self):
        self.pending()
        answers = {str(self.a.id): {"val": "kvar", "vikt": 2.8}}
        data = {"vantande": answers, "form": {"vantande": answers}}
        result = self.client.put(f"{BASE}/utkast", json={"data": data})
        self.assertEqual(result.status_code, 200, result.get_json())
        self.assertEqual(self.view()["vantande"][0]["svar"], answers[str(self.a.id)])

    def check_purchase_ended(self):
        self.open_link()
        view = self.view()
        self.assertEqual(view["vantande_kullar"][0]["state"], "inaktuell")
        self.assertEqual(view["vantande"], [])
        data = view["draft"]["data"]
        for copy in (data, data["form"]):
            self.assertNotIn(str(self.a.id), copy.get("vantande", {}))
        result = self.client.put(f"{BASE}/utkast", json={"data": data, "updated_at": view["draft"]["updated_at"]})
        self.assertEqual(result.status_code, 200, result.get_json())
        sent = self.client.post(f"{BASE}/skicka", json=self.body(vantande=data.get("vantande", {})))
        self.assertEqual(sent.status_code, 200, sent.get_json())

    def test_rejected_purchase_drops_the_draft_answer(self):
        self.save_waiting_answer()
        for user in (self.seller_user, self.manager):
            self.assertEqual(self.answer(self.request_id, "avvisa", user, reason="Inte såld.").status_code, 200)
        self.check_purchase_ended()

    def test_retracted_purchase_drops_the_draft_answer(self):
        self.save_waiting_answer()
        self.assertEqual(self.answer(self.request_id, "dra-tillbaka", self.owner).status_code, 200)
        self.check_purchase_ended()

    def test_sale_to_another_herd_drops_the_draft_answer(self):
        self.save_waiting_answer()
        other = db.Herd.create(genebank=self.gotland, herd="G9003", is_active=True)
        ht_row("TRANSFER", individual=self.a, from_herd=self.seller, herd=other, herd_tracking_date=date(2025, 6, 1))
        self.check_purchase_ended()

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


class TestPurchaseItemLitters(ReportRequestTest):
    def setUp(self):
        super().setUp()
        self.open_link()
        self.item, (self.photo,) = inbox.create_upload(
            self.owner, self.h, None, [("inkorg/original/test.jpg", "a" * 64, QUALITY)]
        )
        self.data = {"number": "G9002-2409", "from_herd": self.seller.herd, "date": "2025-06-10"}
        self.item.ref_data = self.data
        self.item.save()

    def mothers(self):
        response = self.client.get(f"{BASE}/honor")
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()["honor"]

    def add(self, **fields):
        if "mother_id" not in fields:
            fields.setdefault("mother_item_id", self.item.id)
        body = {"father_id": self.b.id, "birth_date": "2025-07-14", "litter_size": 5}
        return self.client.post(f"{BASE}/kull", json=body | fields)

    def pending(self):
        result = self.add()
        self.assertEqual(result.status_code, 201, result.get_json())
        return result.get_json()["pending_id"]

    def bind(self):
        sara = db.Individual.create(origin_herd=self.seller, number=self.data["number"], name="Sara", sex="female")
        with db.DB_PROXY.atomic():
            inbox.saved(inbox.lock_item(self.item.id), self.photo, self.manager, sara, "ny_kanin", sara.number)
        return sara

    def upload_certificate(self):
        result = self.client.post(
            f"{BASE}/foto?syfte=inskick", data={"file": (io.BytesIO(encoded(photo())), "unge.jpg")}
        )
        self.assertEqual(result.status_code, 201, result.get_json())
        return result.get_json()

    def send_kit(self, pending, number, answer="kvar", **extra):
        uploaded = self.upload_certificate()
        body = {"document_id": uploaded["document_id"], "number": number, "answer": answer, **extra}
        url = f"{BASE}/kull/vantande/{pending}/unge"
        result = self.client.post(url, json=body)
        self.assertEqual(result.status_code, 201, result.get_json())
        item = db.InboxItem.get_by_id(result.get_json()["id"])
        self.assertEqual(
            (item.kind, item.herd_id, item.documents.get().id), ("upload", self.h.id, uploaded["document_id"])
        )
        self.assertEqual(
            item.ref_data,
            {
                inbox.WAITING_KIT: {
                    "pending_id": pending,
                    "number": number,
                    "year": 2025,
                    "answer": answer,
                    "weight": extra.get("weight"),
                    "buyer_herd": extra.get("buyer_herd"),
                    **({"sold_on": extra["sold_on"]} if "sold_on" in extra else {}),
                }
            },
        )
        repeated = self.client.post(url, json=body)
        self.assertEqual(
            (repeated.status_code, repeated.get_json()["detail"]),
            (409, f"Du har redan lämnat intyget för {number} (ärende {item.id})."),
        )
        return item

    def assert_kit_transcriptions_kept(self):
        pending = self.pending()
        for index, (case, (sent, kept)) in enumerate(TRANSCRIPTIONS.items()):
            with self.subTest(case):
                extra = {} if sent is None else {"transcription": sent}
                item = self.send_kit(pending, f"{self.h.herd}-25{index + 1:02}", **extra)
                stored = item.documents.get()
                self.assertEqual(stored.transcription, as_stored(kept))
                fields = (stored.transcription_proposal or {}).get("fields", {})
                self.assertEqual(fields.get("eye_color", {}).get("value"), (kept or {}).get("ogonfarg"))

    def test_an_accounts_transcription_goes_with_a_kits_certificate(self):
        self.login("owner")
        self.assert_kit_transcriptions_kept()

    def test_a_waiting_kits_proposal_is_built_again_as_it_is_released(self):
        item = self.send_kit(self.pending(), f"{self.h.herd}-2501", transcription={"namn": "Lotta"})
        self.assertEqual(item.state, inbox.WAITING_FOR_LITTER)
        db.InboxDocument.update(transcription_proposal=None).execute()
        with db.DB_PROXY.atomic():
            inbox._wake_kit(item)  # pylint: disable=protected-access
        self.assertEqual(item.documents.get().transcription_proposal["fields"]["name"]["value"], "Lotta")

    def test_a_links_transcription_goes_with_a_kits_certificate(self):
        self.assert_kit_transcriptions_kept()

    def queue_ids(self):
        response = self.client.get("/api/v2/inkorg", query_string={"mode": "nya"})
        self.assertEqual(response.status_code, 200, response.get_json())
        return {row["id"] for row in response.get_json()["items"]}

    def register_from(self, item, **fields):
        self.assertEqual(self.post(f"/{item.id}/ta").status_code, 200)
        body = {
            "action": "ny_kanin",
            "color": "bleighe",
            "sex": "female",
            "father": self.b.number,
            "paper_certificate": f"6{item.id:04d}",
            **fields,
        }
        response = self.post(f"/{item.id}/dokument/{item.documents.get().id}/spara", **body)
        self.assertEqual(response.status_code, 201, response.get_json())
        return item.documents.get().individual

    def test_saras_kits_wait_for_transfer_and_keep_the_members_answers(self):
        self.item.ref_data = self.data | {"number": "G9002-2421"}
        self.item.save()
        pending = self.pending()
        kept = self.send_kit(pending, "G9001-2511", weight=2.8)
        self.assertEqual(kept.member_id, self.code.member_id)
        self.login("owner")
        sold = self.send_kit(pending, "G9001-2512", "sald", buyer_herd="G9002", sold_on="2025-10-12")
        third = self.send_kit(pending, "G9001-2513", "sald")
        self.assertEqual(sold.sender_user_id, self.owner.id)
        self.assertEqual(
            self.view()["vantande_kullar"][0]["ungar"],
            [
                {"number": "G9001-2511", "answer": "kvar"},
                {"number": "G9001-2512", "answer": "sald"},
                {"number": "G9001-2513", "answer": "sald"},
            ],
        )
        self.assertFalse(purchase_notice.sent(kept))
        self.assertEqual([i.id for i in purchase_notice.open_sent([self.h.id])], [self.item.id])
        self.assertEqual([r["item_id"] for r in self.mothers() if "item_id" in r], [self.item.id])
        self.login("man")
        self.assertNotIn(kept.id, self.queue_ids())
        self.assertEqual(self.post(f"/{kept.id}/ta").status_code, 409)
        db.YearlyReportRound.update(end_date=date.today()).execute()  # kept for a year after the round
        inbox_purge.purge_originals(inbox.now() + timedelta(days=400))
        self.assertTrue(kept.documents.get().original_path)
        sara = self.register_from(
            self.item,
            mother=self.a.number,
            birth_date="2024-12-01",
            paper_number=self.item.ref_data["number"],
            litter_size=3,
            litter_size6w=3,
        )
        self.assertEqual(db.PendingLitter.get_by_id(pending).mother_id, sara.id)
        self.assertNotIn(kept.id, self.queue_ids())
        moved = self.post(
            f"/{self.item.id}/dokument/{self.photo.id}/overlat",
            individual=sara.number,
            herd=self.h.herd,
            date="2025-06-10",
        )
        self.assertEqual(moved.status_code, 200, moved.get_json())
        self.assertTrue({kept.id, sold.id, third.id} <= self.queue_ids())
        for n, item in enumerate((kept, sold, third), 1):
            kit = self.register_from(
                item,
                mother=sara.number,
                birth_date="2025-07-14",
                paper_number=f"G9001-251{n}",
                litter_size=5,
                litter_size6w=3,
            )
            self.assertEqual(kit.current_herd, self.h)
            self.assertFalse(db.PendingLitter.select().exists())
        (litter,) = db.Breeding.select().where(db.Breeding.mother == sara)
        self.assertEqual((litter.breeding_herd_id, litter.litter_size, litter.litter_size6w), (self.h, 5, 3))
        self.assertEqual(db.Individual.select().where(db.Individual.breeding == litter).count(), 3)
        # A later reply with another rabbit's document must not give that rabbit the first kit's answer.
        first_id = kept.documents.get().individual_id
        sold_id = sold.documents.get().individual_id
        db.InboxDocument.create(item=kept, mime="image/jpeg", sha256="d" * 64, individual=sold_id)
        self.open_link()
        rows = {r["id"]: r for r in self.view()["rabbits"]}
        self.assertEqual(rows[first_id]["svar"], {"val": "kvar", "vikt": 2.8})
        self.assertEqual(
            rows[sold_id]["svar"], {"val": "sald", "sald": {"till": "G9002", "ar": 2025, "manad": 10, "dag": 12}}
        )
        self.assertIsNone(rows[third.documents.get().individual_id].get("svar"))
        self.assertFalse(
            db.HerdTracking.select()
            .where(db.HerdTracking.individual == sold_id, db.HerdTracking.kind == "TRANSFER")
            .exists()
        )

    def test_sold_date_requires_a_sale_and_a_day_from_birth_through_today(self):
        pending = self.pending()
        body = {"number": "G9001-2511", "document_id": self.upload_certificate()["document_id"]}
        for answer, day in (("kvar", "2025-09-10"), ("sald", "2025-07-13"), ("sald", "2099-01-01"), ("sald", "x")):
            response = self.client.post(
                f"{BASE}/kull/vantande/{pending}/unge", json=body | {"answer": answer, "sold_on": day}
            )
            self.assertEqual(response.get_json().get("field"), "sold_on", response.get_json())
            self.assertEqual(response.status_code, 400)

    def test_kit_form_must_match_pending_and_finished_litter(self):
        pending = self.pending()
        kit = self.send_kit(pending, "G9001-2511")
        sara, litter = self.registered_elsewhere()
        self.login("man")
        self.assertEqual(self.post(f"/{kit.id}/ta").status_code, 200)
        body = dict(
            action="ny_kanin",
            mother=sara.number,
            father=self.b.number,
            birth_date="2025-07-14",
            paper_number="G9001-2511",
            paper_certificate="60001",
            color="bleighe",
            sex="female",
            litter_size=5,
            litter_size6w=4,
        )
        for finished in (False, True):
            if finished:
                response = self.add(mother_id=sara.id, pending_id=pending)
                self.assertEqual(response.status_code, 201, response.get_json())
                self.assertEqual(self.reload(kit).ref_data[inbox.WAITING_KIT]["breeding_id"], litter.id)
            for change in ({"mother": self.a.number}, {"father": self.a.number}, {"birth_date": "2025-03-01"}):
                result = self.post(f"/{kit.id}/dokument/{kit.documents.get().id}/spara", **(body | change))
                self.assertEqual(result.status_code, 409, result.get_json())
                self.assertEqual(
                    result.get_json()["detail"],
                    f"Intyget hör till kullen efter {sara.number} född 14 juli 2025 i årsrapporten för 2025. "
                    "Kontrollera uppgifterna, eller rätta kullen först.",
                )
                self.assertIsNone(kit.documents.get().individual_id)

    def test_missing_pending_row_alone_does_not_wake_a_kit(self):
        pending = self.pending()
        kit = self.send_kit(pending, "G9001-2511")
        db.PendingLitter.delete_by_id(pending)
        self.assertEqual(inbox.wake_waiting(), 0)
        self.assertEqual(self.reload(kit).state, inbox.WAITING_FOR_LITTER)

    def test_member_finishes_first_and_kit_uses_that_litter(self):
        pending = self.pending()
        item = self.send_kit(pending, "G9001-2511")
        sara = self.bind()
        with patch.object(inbox, "wake_kits"):  # the transfer skipped a locked certificate
            ht_row(
                "TRANSFER", individual=sara, from_herd=self.seller, herd=self.h, herd_tracking_date=date(2025, 6, 10)
            )
        self.assertEqual(self.reload(item).state, inbox.WAITING_FOR_LITTER)
        result = self.add(mother_id=sara.id, pending_id=pending)
        self.assertEqual(result.status_code, 201, result.get_json())
        self.login("man")
        self.assertIn(item.id, self.queue_ids())
        kit = self.register_from(
            item, mother=sara.number, birth_date="2025-07-14", paper_number="G9001-2511", litter_size=5, litter_size6w=4
        )
        self.assertEqual(kit.breeding_id, result.get_json()["id"])

    def test_kit_save_waits_for_an_uncommitted_member_finish(self):
        pending = self.pending()
        kit = self.send_kit(pending, "G9001-2511")
        sara = self.bind()
        ht_row("TRANSFER", individual=sara, from_herd=self.seller, herd=self.h, herd_tracking_date=date(2025, 6, 10))
        worker = APP.test_client()
        self.assertEqual(worker.post("/api/login", json={"username": "man", "password": "pass"}).status_code, 200)
        self.assertEqual(worker.post(f"/api/v2/inkorg/{kit.id}/ta", json={}).status_code, 200)
        url = f"/api/v2/inkorg/{kit.id}/dokument/{kit.documents.get().id}/spara"
        body = {
            "action": "ny_kanin",
            "color": "bleighe",
            "sex": "female",
            "mother": sara.number,
            "father": self.b.number,
            "birth_date": "2025-07-14",
            "litter_size": 5,
            "litter_size6w": 3,
            "paper_number": "G9001-2511",
            "paper_certificate": "60561",
        }
        results = {}
        saving = in_thread(results, "kit", lambda: worker.post(url, json=body).status_code)
        register = arsrapport.register_litter

        def hold_member_transaction(*args, **kwargs):
            litter = register(*args, **kwargs)
            saving.start()
            self.assertTrue(until(lock_waiter), "the kit save did not wait for the pending row")
            return litter

        with patch.object(arsrapport, "register_litter", side_effect=hold_member_transaction):
            result = self.add(mother_id=sara.id, pending_id=pending)
        saving.join(15)
        self.assertEqual(result.status_code, 201, result.get_json())
        self.assertEqual(results, {"kit": 201})
        self.assertEqual(kit.documents.get().individual.breeding_id, result.get_json()["id"])
        self.assertEqual(db.Breeding.select().where(db.Breeding.mother == sara).count(), 1)

    def registered_elsewhere(self):
        """Sara is registered and transferred, and her litter is already in the register (Registrera födsel)."""
        sara = self.bind()
        ht_row("TRANSFER", individual=sara, from_herd=self.seller, herd=self.h, herd_tracking_date=date(2025, 6, 10))
        return sara, db.Breeding.create(
            breeding_herd_id=self.h,
            mother=sara,
            father=self.b,
            breed_date=date(2025, 6, 13),
            birth_date=date(2025, 7, 14),
            litter_size=5,
            litter_size6w=4,
        )

    def test_finishing_a_litter_already_registered_settles_the_pending_row(self):
        pending = self.pending()
        sara, litter = self.registered_elsewhere()
        result = self.add(mother_id=sara.id, pending_id=pending)
        self.assertEqual(result.status_code, 201, result.get_json())
        self.assertEqual((result.get_json()["id"], result.get_json()["vantande_kullar"]), (litter.id, []))
        self.assertEqual(db.Breeding.select().where(db.Breeding.mother == sara).count(), 1)

    def test_registering_a_kit_in_an_existing_litter_settles_the_pending_row(self):
        item = self.send_kit(self.pending(), "G9001-2511")
        sara, litter = self.registered_elsewhere()
        self.login("man")
        kit = self.register_from(
            item, mother=sara.number, birth_date="2025-07-14", paper_number="G9001-2511", litter_size=5, litter_size6w=4
        )
        self.assertEqual(kit.breeding_id, litter.id)
        self.assertFalse(db.PendingLitter.select().exists())

    def test_finishing_fills_the_existing_litters_missing_count(self):
        pending = self.add(litter_size6w=3).get_json()["pending_id"]
        sara, litter = self.registered_elsewhere()
        db.Breeding.update(litter_size6w=None).where(db.Breeding.id == litter.id).execute()
        result = self.add(mother_id=sara.id, pending_id=pending)
        self.assertEqual(result.status_code, 201, result.get_json())
        self.assertEqual(db.Breeding.get_by_id(litter.id).litter_size6w, 3)

    def test_certificate_cannot_replace_the_pending_count_in_an_existing_litter(self):
        pending = self.add(litter_size6w=3).get_json()["pending_id"]
        kit = self.send_kit(pending, "G9001-2511")
        sara, litter = self.registered_elsewhere()
        db.Breeding.update(litter_size6w=5, litter_size6w_preliminary=True).where(db.Breeding.id == litter.id).execute()
        self.login("man")
        self.assertEqual(self.post(f"/{kit.id}/ta").status_code, 200)
        result = self.post(
            f"/{kit.id}/dokument/{kit.documents.get().id}/spara",
            action="ny_kanin",
            mother=sara.number,
            father=self.b.number,
            birth_date="2025-07-14",
            paper_number="G9001-2511",
            paper_certificate="60001",
            color="bleighe",
            sex="female",
            litter_size=5,
            litter_size6w=4,
        )
        self.assertEqual(result.status_code, 400, result.get_json())
        self.assertIn("3 levande", result.get_json()["detail"])
        self.assertTrue(db.PendingLitter.get_by_id(pending))

    def test_member_still_sees_the_certificate_after_the_litter_is_finished(self):
        pending = self.pending()
        item = self.send_kit(pending, "G9001-2511")
        self.assertNotIn(item.id, [row["id"] for row in self.view()["arenden"]])  # shown under the litter
        sara = self.bind()
        ht_row("TRANSFER", individual=sara, from_herd=self.seller, herd=self.h, herd_tracking_date=date(2025, 6, 10))
        self.assertEqual(self.add(mother_id=sara.id, pending_id=pending).status_code, 201)
        rows = {row["id"]: row for row in self.view()["arenden"]}
        self.assertEqual((rows[item.id]["what"], rows[item.id]["number"]), ("foto", "G9001-2511"))

    def test_hourly_sweep_only_releases_a_kit_once_the_mother_was_held_at_birth(self):
        pending = self.pending()
        kit = self.send_kit(pending, "G9001-2511")
        sara = self.bind()
        self.assertEqual(inbox.wake_waiting(), 0)
        with patch.object(inbox, "wake_kits"):
            ht_row(
                "TRANSFER", individual=sara, from_herd=self.seller, herd=self.h, herd_tracking_date=date(2025, 6, 10)
            )
        self.assertEqual(self.reload(kit).state, inbox.WAITING_FOR_LITTER)
        self.assertEqual(inbox.wake_waiting(), 1)
        self.assertEqual(self.reload(kit).state, "ny")
        self.assertEqual(inbox.wake_waiting(), 0)

    def test_removing_litter_releases_unready_certificate(self):
        pending = self.pending()
        kit = self.send_kit(pending, "G9001-2511")
        result = self.client.delete(f"{BASE}/kull/vantande/{pending}")
        self.assertEqual(result.status_code, 200, result.get_json())
        self.assertNotIn("pending_id", self.reload(kit).ref_data[inbox.WAITING_KIT])
        self.assertEqual(self.reload(kit).state, "ny")
        self.assertIn(kit.id, [row["id"] for row in self.view()["arenden"]])

    def test_removing_duplicate_moves_certificate_to_the_same_registered_mother(self):
        pending = self.pending()
        kit = self.send_kit(pending, "G9001-2511")
        sara = db.Individual.create(origin_herd=self.seller, number=self.data["number"], sex="female")
        saved = db.PendingLitter.get_by_id(pending)
        duplicate = db.PendingLitter.create(
            herd=self.h, round=saved.round, mother=sara, father=self.b, birth_date=saved.birth_date, litter_size=5
        )
        db.InboxDocument.update(individual=sara).where(db.InboxDocument.id == self.photo.id).execute()
        self.assertIsNone(db.PendingLitter.get_by_id(pending).mother_id)
        result = self.client.delete(f"{BASE}/kull/vantande/{pending}")
        self.assertEqual(result.status_code, 200, result.get_json())
        self.assertEqual(self.reload(kit).ref_data[inbox.WAITING_KIT]["pending_id"], duplicate.id)
        self.assertEqual(self.reload(kit).state, inbox.WAITING_FOR_LITTER)

    def test_kit_needs_its_own_report_photo_and_an_open_round(self):
        pending = self.pending()
        url = f"{BASE}/kull/vantande/{pending}/unge"
        body = {"number": "G9001-2511", "answer": "kvar"}
        self.assertEqual(self.client.post(url, json=body).status_code, 400)
        staged = self.upload_certificate()
        body["document_id"] = staged["document_id"]
        self.login("owner")
        self.assertEqual(self.client.post(url, json=body).status_code, 403)
        body["document_id"] = self.upload_certificate()["document_id"]
        self.at(date(2026, 4, 1))
        self.assertEqual(self.client.post(url, json=body).status_code, 409)
        self.assertFalse(inbox.kit_items(self.h).exists())

    def test_refused_registration_points_to_the_pending_litter(self):
        self.pending()
        photo_id = self.upload_certificate()["item_id"]
        body = {
            "item_id": photo_id,
            "mother": self.data["number"],
            "father": self.b.number,
            "paper_number": "G9001-2511",
            "paper_certificate": "60001",
            "birth_date": "2025-07-14",
        }
        for mother, refusal in (
            (self.data["number"], "Välj mor och far bland registrerade kaniner."),
            (self.a.number, WRONG_HERD.format("14 juli 2025")),
        ):
            result = self.client.post(f"{BASE}/kanin", json=body | {"mother": mother})
            self.assertEqual(
                result.get_json()["detail"],
                refusal + " Lämna i stället ungens intyg på kullens rad under Kullar under 2025.",
            )

    def test_picker_lists_unbound_purchase_photos_through_year_end(self):
        row = {"item_id": self.item.id, "number": self.data["number"], "pending_registration": True}
        for day in ("2024-06-10", "2025-12-31", "2026-01-01"):
            self.item.ref_data = self.data | {"date": day}
            self.item.save()
            self.assertEqual(self.mothers(), [row] if day < "2026" else [])

    def test_pending_litter_is_visible_and_retry_updates_the_same_row(self):
        pending = self.pending()
        row = db.PendingLitter.get_by_id(pending)
        self.assertEqual((row.mother_id, row.mother_item_id), (None, self.item.id))
        (shown,) = self.view()["vantande_kullar"]
        self.assertEqual(
            (shown["id"], shown["mother"]["number"], shown["state"]), (row.id, self.data["number"], "vantar")
        )
        self.assertEqual(self.add(litter_size=6).get_json()["pending_id"], pending)
        (saved,) = db.PendingLitter.select()
        self.assertEqual(saved.litter_size, 6)

    def test_litter_before_purchase_is_the_sellers(self):
        result = self.add(birth_date="2025-06-09")
        self.assertEqual(
            (result.status_code, result.get_json()["detail"]),
            (422, "Kullen föddes före köpdatumet 10 juni 2025. Då är det säljarens kull."),
        )
        self.assertFalse(db.PendingLitter.select().exists())

    def test_matching_number_alone_does_not_identify_the_mother(self):
        pending = self.pending()
        other = db.Individual.create(origin_herd=self.seller, number=self.data["number"], sex="female")
        ht_row("TRANSFER", individual=other, from_herd=self.seller, herd=self.h, herd_tracking_date=date(2025, 6, 10))
        self.assertEqual(self.view()["vantande_kullar"][0]["state"], "vantar")
        self.assertEqual(self.add(mother_id=other.id, pending_id=pending).status_code, 409)
        self.assertIsNone(db.PendingLitter.get_by_id(pending).mother_id)

    def test_refuses_foreign_closed_unrelated_or_bound_items(self):
        for changes in ({"herd": self.seller}, {"genebank": self.mellerud}, {"state": "klar"}, {"ref_data": None}):
            with self.subTest(changes=sorted(changes)):  # xdist cannot send a model
                db.InboxItem.update(**changes).where(db.InboxItem.id == self.item.id).execute()
                self.assertEqual(self.mothers(), [])
                self.assertEqual(self.add().status_code, 422)
                self.item.save()
        sara = self.bind()
        (mother,) = self.mothers()
        self.assertEqual((mother["id"], mother["vantande"]), (sara.id, True))
        self.assertEqual(self.view()["vantande"], [])
        self.assertEqual(self.add(mother_id=sara.id, birth_date="2025-06-09").status_code, 422)
        self.assertEqual(self.add(mother_id=sara.id).status_code, 201)
        self.assertEqual(db.PendingLitter.get().mother_id, sara.id)
        self.assertEqual(self.add().status_code, 422)
        self.assertEqual(db.PendingLitter.select().count(), 1)

    def test_requires_one_mother_and_checks_father_year_and_counts(self):
        for fields, detail in (
            ({"mother_item_id": self.item.id, "mother_id": self.a.id}, "mor"),
            ({"father_id": self.a.id}, "föräldraroll"),
            ({"father_id": self.individuals[2].id}, "samma genbank"),
            ({"birth_date": "2026-01-01"}, "född under 2025"),
            ({"litter_size6w": 6}, "fler än"),
        ):
            with self.subTest(fields=fields):
                result = self.add(**fields)
                self.assertEqual(result.status_code, 422, result.get_json())
                self.assertIn(detail, result.get_json()["detail"].lower())
        self.assertFalse(db.PendingLitter.select().exists())

    def finish_as(self, login):
        pending = self.pending()
        sara = self.bind()
        saved = db.PendingLitter.get_by_id(pending)
        self.assertEqual((saved.mother_id, saved.mother_item_id), (sara.id, None))
        self.assertEqual(self.view()["vantande_kullar"][0]["state"], "vantar")
        ht_row("TRANSFER", individual=sara, from_herd=self.seller, herd=self.h, herd_tracking_date=date(2025, 6, 10))
        self.login(login)
        (row,) = self.view()["vantande_kullar"]
        self.assertEqual((row["state"], row["mother"]["id"]), ("klar", sara.id))
        result = self.add(mother_id=sara.id, pending_id=pending)
        self.assertEqual(result.status_code, 201, result.get_json())
        litter = db.Breeding.get_by_id(result.get_json()["id"])
        self.assertEqual((litter.mother_id, litter.breeding_herd_id_id), (sara.id, self.h.id))
        self.assertEqual(self.view()["vantande_kullar"], [])
        item = db.InboxItem.get_by_id(self.item.id)
        self.assertEqual((item.ref_data, item.ref_id), (self.data, None))

    def test_an_undone_registration_leaves_the_litter_waiting_for_the_same_purchase(self):  # #803
        pending = self.pending()
        sara = self.bind()
        row = db.PendingLitter.get_by_id(pending)
        self.assertEqual((row.mother_id, row.mother_item_id), (sara.id, None))
        original = Path(inbox.private_path(self.photo.original_path))
        original.parent.mkdir(parents=True, exist_ok=True)
        original.write_bytes(b"x")
        self.addCleanup(original.unlink, missing_ok=True)
        with db.DB_PROXY.atomic():
            inbox.release_undone_registration(sara.id, self.manager)
        row = db.PendingLitter.get_by_id(pending)
        self.assertEqual((row.mother_id, row.mother_item_id), (None, self.item.id))

    def test_member_finishes_after_registration_and_transfer(self):
        self.finish_as("owner")

    def test_manager_finishes_after_registration_and_transfer(self):
        self.finish_as(self.manager.email)

    def test_late_transfer_offers_finish_to_report_the_wrong_date(self):
        pending = self.pending()
        sara = self.bind()
        ht_row("TRANSFER", individual=sara, from_herd=self.seller, herd=self.h, herd_tracking_date=date(2025, 8, 1))
        self.assertEqual(self.view()["vantande_kullar"][0]["state"], "klar")
        result = self.add(mother_id=sara.id, pending_id=pending)
        self.assertEqual(
            (result.status_code, result.get_json()["detail"]), (422, SALE_DATE_CASE.replace("maj", "juli"))
        )
        saved = db.PendingLitter.get_by_id(pending)
        self.assertEqual((saved.mother_id, saved.mother_item_id), (sara.id, None))
        self.assertFalse(db.Breeding.select().where(db.Breeding.mother == sara).exists())

    def test_another_unbound_item_cannot_finish_the_litter(self):
        pending = self.pending()
        other = db.InboxItem.create(kind="upload", herd=self.h, genebank=self.gotland, ref_data=self.data)
        for item in (self.item, other):
            with self.subTest(item=item.id):
                result = self.add(pending_id=pending, mother_item_id=item.id)
                self.assertEqual(result.status_code, 409, result.get_json())
        self.assertEqual(self.view()["vantande_kullar"][0]["state"], "vantar")


class TestPendingLitterMigration(DatabaseTest):
    def test_replay_72_to_73_creates_table_and_records_version(self):
        rewind_migrations(73)
        db.DATABASE.execute_sql("DROP TABLE IF EXISTS pending_litter")
        self.addCleanup(db.check_migrations)
        db.check_migrations()
        self.assertIn("pending_litter", db.DATABASE.get_tables())
        self.assertIn(
            ["herd_id", "round_id", "mother_id", "birth_date"],
            [index.columns for index in db.DATABASE.get_indexes("pending_litter") if index.unique],
        )
        self.assertTrue(db.SchemaHistory.select().where(db.SchemaHistory.version == 73).exists())
        self.assertEqual(
            {c.name for c in db.DATABASE.get_columns("pending_litter")},
            {
                "id",
                "herd_id",
                "round_id",
                "mother_id",
                "mother_item_id",
                "father_id",
                "birth_date",
                "litter_size",
                "litter_size6w",
                "created_by_id",
                "created_at",
            },
        )

    def test_upgrade_73_to_74_keeps_known_mother_and_enforces_both_constraints(self):
        herd = self.herds[0]
        mother, father = self.individuals[:2]
        round_ = db.YearlyReportRound.create(report_year=2025, created_by=self.admin)
        item = db.InboxItem.create(kind="upload", herd=herd)
        rewind_migrations(74)
        self.addCleanup(db.check_migrations)
        db.DATABASE.execute_sql("DROP TRIGGER IF EXISTS bind_pending_litter_mother ON inbox_document")
        db.DATABASE.execute_sql("ALTER TABLE pending_litter DROP COLUMN IF EXISTS mother_item_id")
        db.DATABASE.execute_sql("ALTER TABLE pending_litter ALTER COLUMN mother_id SET NOT NULL")
        db.DATABASE.execute_sql(
            "INSERT INTO pending_litter (herd_id, round_id, mother_id, father_id, birth_date, litter_size, created_at) "
            "VALUES (%s, %s, %s, %s, '2025-07-14', 5, now())",
            (herd.id, round_.id, mother.id, father.id),
        )
        db.check_migrations()
        self.assertTrue(db.SchemaHistory.select().where(db.SchemaHistory.version == 74).exists())
        (existing,) = db.PendingLitter.select()
        self.assertEqual((existing.mother_id, existing.mother_item_id), (mother.id, None))
        fields = dict(herd=herd, round=round_, father=father, birth_date=date(2025, 7, 14), litter_size=5)
        duplicate = db.PendingLitter.create(**fields, mother_item=item)
        for changes in (
            {},
            {"mother": mother, "mother_item": item, "birth_date": date(2025, 8, 1)},
            {"mother_item": item},
        ):
            with self.subTest(changes=sorted(changes)), self.assertRaises(IntegrityError), db.DB_PROXY.atomic():
                db.PendingLitter.create(**(fields | changes))
        later = db.PendingLitter.create(**(fields | {"birth_date": date(2025, 9, 1)}), mother_item=item)
        photo = db.InboxDocument.create(item=item, mime="image/jpeg", sha256="a" * 64)
        db.InboxDocument.update(individual=mother).where(db.InboxDocument.id == photo.id).execute()
        self.assertEqual(db.PendingLitter.get_by_id(later.id).mother_id, mother.id)
        # A second receipt for the same litter must not block binding the document or replace the first report's counts.
        self.assertEqual(db.PendingLitter.get_by_id(duplicate.id).mother_item_id, item.id)
        with self.assertRaises(IntegrityError), db.DB_PROXY.atomic():
            item.delete_instance()
