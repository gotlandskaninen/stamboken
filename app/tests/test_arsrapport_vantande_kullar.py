"""Kullar efter köpta honor som väntar på att komma in i besättningen (#542)."""

from datetime import date
from unittest.mock import patch

import utils.arsrapport as arsrapport
import utils.database as db
import utils.inbox as inbox
import utils.mail as mail

from tests.database_test import DatabaseTest, rewind_migrations
from tests.ht_helpers import _void, ht_row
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
            (422, "Kullen föddes före säljdatumet 14 maj 2025. Då är det säljarens kull."),
        )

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

    def test_late_sale_leaves_one_case_and_keeps_the_litter(self):
        pending = self.pending()
        self.approve(sale_date="2025-05-20")
        for fields in ({}, {"pending_id": pending}):
            result = self.add(**fields)
            self.assertEqual(
                (result.status_code, result.get_json()["detail"]),
                (
                    422,
                    "Kanel stod inte i din besättning den 14 maj 2025 enligt Stamboken. "
                    "Säljdatumet behöver rättas, och genbanksansvarig har fått ett ärende om det.",
                ),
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
            "Kanel stod inte i din besättning den 14 maj 2025 enligt Stamboken. "
            "Genbanksansvarig har fått ett ärende om att kontrollera innehavet.",
        )

    def test_purchase_mail_reads_the_waiting_litter_when_built(self):
        pending = self.pending()
        report = self.reported(self.h)
        self.approve()

        def message():
            [(_, _, body)] = self.mails("arsrapport.kop_godkant")
            return body

        note = "Du har en kull efter Kanel som väntar. Klicka Slutför kullen i rapporten innan du skickar den igen."
        self.assertIn(note, message())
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
            (422, "Modern fanns inte i besättningen vid födelsedatumet."),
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
                "father_id",
                "birth_date",
                "litter_size",
                "litter_size6w",
                "created_by_id",
                "created_at",
            },
        )
