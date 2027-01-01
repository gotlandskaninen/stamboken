"""
#542: Anmäl köpet in the report asks the seller, as a köpbegäran (#374), also by the link; the seller's no and a sale
dated before the seller's Finns kvar go to genbanksansvarig. Synthetic herds and rabbits only.
"""

from datetime import date, timedelta
from types import SimpleNamespace
from unittest import mock

import utils.arsrapport as arsrapport
import utils.database as db
import utils.herd_tracking as ht
import utils.mail as mail
import utils.report_code as report_code
import utils.sale_request as sale_request
import utils.settings as settings
from blueprints.arsrapport import SEND_LIMIT
from herdbook import APP, limiter
from utils.herd_tracking import HerdTrackingConflict
from utils.report_code import CodeActor

from tests.arsrapport_fixtures import ArsrapportTest
from tests.ht_helpers import ht_row, make_individual

DAY0 = date(2026, 1, 10)
BASE = "/api/v2/arsrapport/besattning/G9001/2025"


class ReportRequestTest(ArsrapportTest):
    """A buyer herd G9001 (self.owner, its link self.code) and a seller herd G9002 (self.seller_user)."""

    def setUp(self):
        super().setUp()
        context = APP.app_context()
        context.push()
        self.addCleanup(context.pop)
        patcher = mock.patch.multiple(settings.mail, link_secret="test-link-secret", link_hosts=[])
        patcher.start()
        self.addCleanup(patcher.stop)
        self.at(DAY0)
        self.round_ = self.round(2025)
        self.h = db.Herd.create(genebank=self.gotland, herd="G9001", herd_name="Köparen", is_active=True)
        self.seller = db.Herd.create(genebank=self.gotland, herd="G9002", is_active=True)
        self.owner.add_role("owner", self.h.id)
        self.seller_user = self.user("saljare", ("owner", self.seller.id))
        now = arsrapport.now()
        self.code = report_code.issue_code(self.h, self.round_, self.main_member(self.h, "g1@example.invalid"), now=now)
        member = self.main_member(self.seller, "g2@example.invalid")
        db.Member.update(user=self.seller_user.id).where(db.Member.id == member.id).execute()
        self.seller_code = report_code.issue_code(self.seller, self.round_, member, now=now)
        self.a, self.b = self.rabbits(self.seller, 2)
        db.Individual.update(name="Kanel").where(db.Individual.id == self.a.id).execute()

    def open_link(self, code=None):
        token = mail.link_token("rapport", (code or self.code).id)
        self.assertEqual(self.client.post("/api/v2/rapport/oppna", json={"token": token}).status_code, 200)

    def find(self, number):
        return self.client.get(f"{BASE}/kop/kanin", query_string={"number": number})

    def search(self, text, **filters):
        response = self.client.get(f"{BASE}/kop/sok", query_string={"q": text, **filters})
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()["items"]

    def ask(self, number=None, seller="G9002", when="2025-05-14"):
        body = {"number": number or self.a.number, "seller": seller, "date": when}
        return self.client.post(f"{BASE}/kop/begaran", json=body)

    def mails(self, kind):
        rows = db.MailMessage.select().where(db.MailMessage.kind == kind).order_by(db.MailMessage.id)
        built = [(row, mail.MAIL_KINDS[kind].build(row.params)) for row in rows]
        return [(row, *mail.render(kind, params)) for row, params in built if params is not None]

    def view(self):
        response = self.client.get(BASE)
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return response.get_json()

    def kop_anmalt(self):
        self.login("man")
        response = self.client.get(f"/api/v2/arsrapport/2025/status?genebank_id={self.gotland.id}")
        return {row["herd"]: row["flags"]["kop_anmalt"] for row in response.get_json()["rows"]}["G9001"]

    def escalation(self, request_id):
        return db.InboxItem.get(db.InboxItem.ref_type == sale_request.KIND, db.InboxItem.ref_id == request_id)

    def seller_reports_kvar(self):
        """G9002's link reports both rabbits Finns kvar: an attestation on 31/12/2025 (5.2)."""
        access = arsrapport.code_access(self.seller, self.round_, [self.seller_code.id])
        body = self.body(self.kvar(self.a, vikt=2.8), self.kvar(self.b, vikt=2.9))
        arsrapport.submit(
            self.seller,
            self.round_,
            access,
            CodeActor(self.seller_code),
            arsrapport.parse_submission(body, paper=False),
        )

    def answer(self, request_id, action, user, **body):
        self.login(user.email)
        return self.client.post(f"/api/v2/forsaljningsbegaran/{request_id}/{action}", json=body)


class TestReportRequest(ReportRequestTest):
    def test_search_filters_sex_before_limiting_results(self):
        rabbits = self.rabbits(self.seller, 12, sexes=("female",) * 11 + ("male",))
        db.Individual.update(name="Peppar").where(db.Individual.id.in_([r.id for r in rabbits])).execute()
        self.open_link()
        self.assertEqual([r["number"] for r in self.search("epp", sex="male")], [rabbits[-1].number])
        self.assertEqual([r["number"] for r in self.search("epp", sex="female")], [r.number for r in rabbits[:10]])

    def test_search_refuses_invalid_sex_even_for_short_text(self):
        self.open_link()
        for sex in ("unknown", ""):
            response = self.client.get(f"{BASE}/kop/sok", query_string={"q": "a", "sex": sex})
            self.assertEqual(response.status_code, 400, response.get_json())

    def test_search_only_shows_rabbits_born_in_the_reports_genebank(self):
        other = self.individuals[2]
        self.assertNotEqual(other.origin_herd.genebank_id, self.gotland.id)
        db.Individual.update(name="Kanel").where(db.Individual.id == other.id).execute()
        db.Individual.update(name="Kanel", voided=True).where(db.Individual.id == self.b.id).execute()
        self.open_link()
        expected = [
            {
                "number": self.a.number,
                "name": "Kanel",
                "sex": self.a.sex,
                "birth_date": "2024-05-01",
                "status": "",
                "herd": "",
            }
        ]
        self.assertEqual(self.search(" aNe "), expected)
        self.assertEqual(self.search(other.number), [])
        self.login("owner")
        self.assertEqual(self.search(" aNe "), expected)

    def test_link_cannot_search_or_look_up_a_rabbit_moved_to_another_genebank(self):
        other = db.Herd.create(genebank=self.mellerud, herd="M9002")
        ht_row("TRANSFER", individual=self.a, from_herd=self.seller, herd=other, herd_tracking_date=date(2025, 5, 14))
        untracked = make_individual(self.seller, "G9002-24999", date(2024, 5, 1))
        visible = [self.b, *self.rabbits(self.seller, 8), untracked]
        self.open_link()
        self.assertEqual([row["number"] for row in self.search(self.seller.herd)], [r.number for r in visible])
        refused = self.find(self.a.number)
        missing = self.find("G9002-9999")
        self.assertEqual((refused.status_code, refused.get_json()), (missing.status_code, missing.get_json()))
        self.assertEqual(self.find(untracked.number).get_json()["herd"], self.seller.herd)

    def test_search_requires_three_characters_and_returns_the_first_ten_numbers(self):
        rabbits = [self.a, self.b, *self.rabbits(self.seller, 10)]
        db.Individual.update(death_note="avlivad").where(db.Individual.id == self.b.id).execute()
        self.open_link()
        self.assertEqual(self.search(" g9 "), [])
        items = self.search(" g9002 ")
        self.assertEqual([row["number"] for row in items], sorted(r.number for r in rabbits)[:10])
        self.assertEqual(items[1]["status"], "avlivad")
        self.assertTrue(all(row["herd"] == "" for row in items))

    def test_the_link_sees_what_a_logged_in_buyer_sees(self):
        self.open_link()
        found = self.find(f" {self.a.number.lower()} ")
        self.assertEqual(found.status_code, 200, found.get_json())
        self.assertEqual(found.get_json(), {"number": self.a.number, "name": "Kanel", "herd": "G9002"})
        other = self.individuals[2]  # born in another genebank: no different from a number Stamboken lacks
        self.assertNotEqual(other.origin_herd.genebank_id, self.gotland.id)
        for number in (other.number, "G9002-9999"):
            with self.subTest(number):
                refused = self.find(number)
                self.assertEqual(
                    (refused.status_code, refused.get_json()["code"]), (422, "inte_i_stamboken"), refused.get_json()
                )
                self.assertNotIn("herd", refused.get_json())
        mine = self.rabbits(self.h, 1)[0]
        self.assertEqual(self.find(mine.number).status_code, 409)  # står redan i din besättning

    def test_the_link_asks_the_seller(self):
        self.open_link()
        response = self.ask()
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["escalated"], False)
        request = db.SaleRequest.get_by_id(response.get_json()["id"])
        self.assertEqual(
            (request.state, request.from_herd_id, request.to_herd_id, request.sale_date, request.requested_by_id),
            ("vantar", self.seller.id, self.h.id, date(2025, 5, 14), None),
        )
        audit = db.AuditLog.get(db.AuditLog.table_name == "sale_request", db.AuditLog.record_id == str(request.id))
        self.assertEqual((audit.changed_by, audit.new_data), ("länk G9001/2025", {"access_code_id": self.code.id}))
        [(row, subject, _)] = self.mails("forsaljning.begaran")
        self.assertEqual((row.recipient_kind, row.herd_id), ("member", self.seller.id))
        self.assertEqual(subject, f"Godkänn försäljningen av {self.a.number}")
        [(row, subject, text)] = self.mails("forsaljning.skickad")  # the buyer's receipt
        self.assertEqual((row.recipient_kind, row.herd_id), ("member", self.h.id))
        self.assertEqual(subject, f"Vi har bett G9002 godkänna försäljningen av {self.a.number}")
        self.assertIn("Tack för din köpanmälan i årsrapporten.", text)
        self.assertNotIn("intyget du skickade in", text)
        [row] = self.view()["kopbegaranden"]
        self.assertEqual(
            row,
            {
                "id": request.id,
                "number": self.a.number,
                "name": "Kanel",
                "seller": "G9002",
                "date": "2025-05-14",
                "state": "vantar",
                "escalated": False,
                "reason": None,
            },
        )
        self.assertEqual(self.kop_anmalt(), 1)
        self.assertEqual(self.ask().get_json()["detail"], sale_request.WAITING)  # one waiting request per rabbit

    def test_a_request_without_a_date_is_shown_but_counted_in_no_year(self):
        """#761: the queue's handler sent it without a date; the seller gives it, and then it is a year's."""
        request = db.SaleRequest.create(
            individual=self.a, from_herd=self.seller, to_herd=self.h, sale_date=None, requested_by=self.owner
        )
        self.open_link()
        view = self.view()
        [row] = view["kopbegaranden"]
        self.assertEqual((row["id"], row["date"], row["state"]), (request.id, None, "vantar"))
        self.assertEqual(view["vantande"], [])
        self.assertEqual(self.kop_anmalt(), 0)
        db.SaleRequest.update(state="avvisad").where(db.SaleRequest.id == request.id).execute()
        self.open_link()
        self.assertEqual(self.view()["kopbegaranden"], [])  # ended, it is of no year
        db.SaleRequest.update(state="vantar", sale_date=date(2025, 5, 14)).where(
            db.SaleRequest.id == request.id
        ).execute()
        self.open_link()
        self.assertEqual(len(self.view()["vantande"]), 1)
        self.assertEqual(self.kop_anmalt(), 1)

    def test_a_logged_in_member_asks_as_themselves(self):
        self.login("owner")
        response = self.ask()
        self.assertEqual(response.status_code, 201, response.get_json())
        request = db.SaleRequest.get_by_id(response.get_json()["id"])
        self.assertEqual(request.requested_by_id, self.owner.id)
        self.assertFalse(db.AuditLog.select().where(db.AuditLog.table_name == "sale_request").exists())

    def test_the_date_is_in_the_report_year(self):
        self.open_link()
        for when in ("2024-12-31", "2026-01-02"):
            with self.subTest(when):
                refused = self.ask(when=when)
                self.assertEqual((refused.status_code, refused.get_json()["field"]), (400, "sale_date"))
        self.assertFalse(db.SaleRequest.select().exists())

    def test_the_herd_the_buyer_was_shown(self):
        self.open_link()
        refused = self.ask(seller="G9003")
        self.assertEqual((refused.status_code, refused.get_json()["detail"]), (409, sale_request.OTHER_SELLER))

    def test_a_sale_the_seller_reported_needs_nothing_more(self):
        self.old_link_sales()
        access = arsrapport.code_access(self.seller, self.round_, [self.seller_code.id])
        body = self.body(self.sald(self.a, "G9001", 2025, 5, 10), self.kvar(self.b, vikt=2.8))
        submission = arsrapport.parse_submission(body, paper=False)
        arsrapport.submit(self.seller, self.round_, access, CodeActor(self.seller_code), submission)
        self.open_link()
        refused = self.ask()
        self.assertEqual((refused.status_code, refused.get_json()["code"]), (409, "foreslagen"))
        self.assertEqual(refused.get_json()["detail"], sale_request.PROPOSED)

    def test_a_sale_the_seller_reported_to_another_herd_is_for_genbanksansvarig(self):
        self.old_link_sales()
        db.Herd.create(genebank=self.gotland, herd="G9003", is_active=True)
        access = arsrapport.code_access(self.seller, self.round_, [self.seller_code.id])
        body = self.body(self.sald(self.a, "G9003", 2025, 5, 10), self.kvar(self.b, vikt=2.8))
        arsrapport.submit(
            self.seller,
            self.round_,
            access,
            CodeActor(self.seller_code),
            arsrapport.parse_submission(body, paper=False),
        )
        self.open_link()
        refused = self.ask()
        self.assertEqual((refused.status_code, refused.get_json()["code"]), (409, "foreslagen_annan"))
        self.assertEqual(refused.get_json()["detail"], sale_request.PROPOSED_OTHER)  # not which herd
        self.assertFalse(db.SaleRequest.select().exists())
        # the dialog's notice to genbanksansvarig instead
        notice = self.client.post(
            f"{BASE}/kop", json={"number": self.a.number, "from_herd": "G9002", "date": "2025-05-14"}
        )
        self.assertEqual(notice.status_code, 200, notice.get_json())

    def test_a_sale_the_seller_reported_on_another_date_is_for_genbanksansvarig(self):
        self.old_link_sales()
        access = arsrapport.code_access(self.seller, self.round_, [self.seller_code.id])
        body = self.body(self.sald(self.a, "G9001", 2025, 5, 10), self.kvar(self.b, vikt=2.8))
        arsrapport.submit(
            self.seller,
            self.round_,
            access,
            CodeActor(self.seller_code),
            arsrapport.parse_submission(body, paper=False),
        )
        self.open_link()
        refused = self.ask(when="2025-07-01")  # 52 days from the seller's date: not the same sale
        self.assertEqual((refused.status_code, refused.get_json()["code"]), (409, "foreslagen_annan"))
        self.assertEqual(refused.get_json()["detail"], sale_request.PROPOSED_OTHER_DATE)

    def test_a_paper_post_asks_no_seller(self):
        with self.assertRaises(sale_request.SaleRequestError) as refused:
            sale_request.create_for_report(
                self.h,
                self.round_,
                SimpleNamespace(source="paper", role="manager", code=None),
                self.manager,
                number=self.a.number,
                sale_date=date(2025, 5, 14),
                seller_code="G9002",
            )
        self.assertEqual(refused.exception.status, 403)
        self.assertFalse(db.SaleRequest.select().exists())

    def test_a_finns_kvar_leaves_the_age_rule(self):
        [young] = self.rabbits(self.seller, 1, born=date(2025, 5, 1))
        ht_row("ATTESTATION", herd=self.seller, individual=young, herd_tracking_date=date(2025, 12, 31))
        self.open_link()
        refused = self.ask(young.number, when="2025-05-14")  # 13 days old: no sale, whatever the later rows
        self.assertEqual((refused.status_code, refused.get_json()["field"]), (400, "sale_date"))
        self.assertFalse(db.SaleRequest.select().exists())
        asked = self.ask(young.number, when="2025-06-20")  # 50 days: to genbanksansvarig
        self.assertEqual((asked.status_code, asked.get_json()["escalated"]), (201, True))

    def test_a_dead_or_uncertified_rabbit_is_for_genbanksansvarig(self):
        db.Individual.update(certificate=None, digital_certificate=None).where(db.Individual.id == self.b.id).execute()
        self.open_link()
        refused = self.find(self.b.number)
        self.assertEqual((refused.status_code, refused.get_json()["code"]), (409, "utan_intyg"))
        db.Individual.update(death_date=date(2025, 6, 5)).where(db.Individual.id == self.a.id).execute()
        refused = self.find(self.a.number)
        self.assertEqual((refused.status_code, refused.get_json()["code"]), (409, "dod"))

    def test_a_seller_without_mail_goes_to_genbanksansvarig_at_once(self):
        db.Member.update(email=None).where(db.Member.user == self.seller_user.id).execute()
        self.open_link()
        response = self.ask()
        self.assertEqual((response.status_code, response.get_json()["escalated"]), (201, True))
        self.assertEqual(self.escalation(response.get_json()["id"]).ref_data, {"why": "saknar_epost"})
        self.assertEqual(self.mails("forsaljning.begaran"), [])
        [(_, subject, _)] = self.mails("forsaljning.skickad")
        self.assertEqual(subject, f"Genbanksansvarig tar hand om försäljningen av {self.a.number}")

    def test_the_send_limit_counts_requests(self):
        limiter.reset()
        limiter.enabled = True
        self.addCleanup(limiter.reset)
        self.addCleanup(setattr, limiter, "enabled", False)
        self.open_link()
        key = "/".join(map(str, report_code.actor_key(CodeActor(self.code))))
        for _ in range(SEND_LIMIT.amount):  # the photos sent this hour share the bucket
            limiter.limiter.hit(SEND_LIMIT, "arsrapport-inskick", key)
        refused = self.ask()
        self.assertEqual(refused.status_code, 429)
        self.assertFalse(db.SaleRequest.select().exists())


class TestConflicts(ReportRequestTest):
    def test_sale_date_boundary_is_the_last_litter_outside_the_buyers_herd(self):
        for herd, born in (
            (self.seller, date(2025, 3, 10)),
            (self.seller, date(2025, 5, 2)),
            (self.h, date(2025, 7, 1)),
        ):
            db.Breeding.create(breeding_herd_id=herd, mother=self.a, birth_date=born)
        self.open_link()
        refused = self.ask(when="2025-02-01")
        self.assertEqual(refused.status_code, 400, refused.get_json())
        self.assertEqual(refused.get_json()["field"], "sale_date")
        self.assertEqual(
            refused.get_json()["detail"],
            f"{self.a.number} fick en kull i {self.seller.herd} den 2 maj 2025. "
            "Säljdatumet kan tidigast vara 2 maj 2025.",
        )
        self.assertFalse(db.SaleRequest.select().exists())
        accepted = self.ask(when="2025-05-02")
        self.assertEqual(accepted.status_code, 201, accepted.get_json())

    def test_a_litter_in_another_genebank_leaves_its_herd_unnamed_for_the_link(self):
        other = db.Herd.create(genebank=self.gotland, herd="M9002", is_active=True)
        db.Breeding.create(breeding_herd_id=other, mother=self.a, birth_date=date(2025, 5, 2))
        with db.DATABASE.atomic():  # a litter from before the genebank guard (71→72), in a herd of the other genebank
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            db.Herd.update(genebank=self.mellerud).where(db.Herd.id == other.id).execute()
        self.open_link()
        refused = self.ask(when="2025-02-01")
        self.assertEqual(refused.status_code, 400, refused.get_json())
        self.assertEqual(
            refused.get_json()["detail"],
            f"{self.a.number} fick en kull i en annan besättning den 2 maj 2025. "
            "Säljdatumet kan tidigast vara 2 maj 2025.",
        )

    def test_approval_rechecks_the_stored_date_against_her_litters(self):
        db.Member.update(email=None).where(db.Member.user == self.seller_user.id).execute()
        self.open_link()
        request_id = self.ask(when="2025-05-01").get_json()["id"]
        db.Breeding.create(breeding_herd_id=self.seller, mother=self.a, birth_date=date(2025, 5, 2))
        for user in (self.seller_user, self.manager):
            refused = self.answer(request_id, "godkann", user)
            self.assertEqual(refused.status_code, 400, refused.get_json())
            self.assertEqual(refused.get_json()["field"], "sale_date")
            self.assertEqual(
                refused.get_json()["detail"],
                f"{self.a.number} fick en kull i {self.seller.herd} den 2 maj 2025. "
                "Säljdatumet kan tidigast vara 2 maj 2025.",
            )
        self.assertEqual(db.SaleRequest.get_by_id(request_id).state, "vantar")

    def test_a_buck_may_sire_a_litter_at_the_sellers_after_his_sale(self):
        db.Breeding.create(breeding_herd_id=self.seller, father=self.b, birth_date=date(2025, 5, 20))
        self.open_link()
        accepted = self.ask(self.b.number, when="2025-05-01")
        self.assertEqual(accepted.status_code, 201, accepted.get_json())

    def test_a_sale_before_the_sellers_finns_kvar_goes_to_genbanksansvarig(self):
        self.seller_reports_kvar()
        self.open_link()
        response = self.ask()
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertTrue(response.get_json()["escalated"])
        request_id = response.get_json()["id"]
        item = self.escalation(request_id)
        self.assertEqual((item.ref_data, item.herd_id, item.state), ({"why": "finns_kvar"}, self.h.id, "ny"))
        self.assertEqual(self.mails("forsaljning.begaran"), [])  # the seller is not asked
        [(_, _, text)] = self.mails("forsaljning.skickad")
        self.assertIn("G9002 har redan svarat att kaninen fanns kvar hos dem efter säljdatumet. Därför avgör", text)
        self.login("man")
        detail = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()
        self.assertEqual(detail["sale_request"]["why"], sale_request.WHY["finns_kvar"])

    def test_a_finns_kvar_after_the_request_hands_it_to_genbanksansvarig(self):
        self.open_link()
        request_id = self.ask().get_json()["id"]
        self.seller_reports_kvar()
        refused = self.answer(request_id, "godkann", self.seller_user, sale_date="2025-06-01")
        self.assertEqual((refused.status_code, refused.get_json()["detail"]), (409, sale_request.LATER_EVENT))
        item = self.escalation(request_id)  # written before the refusal, kept after it, with the seller's date
        self.assertEqual(item.ref_data, {"why": "finns_kvar", "seller_date": "2025-06-01"})
        for user, seller_date in ((self.manager, "2025-06-01"), (self.helper, None)):  # genbanksansvarig's to read
            self.login(user.email)
            shown = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["sale_request"]
            self.assertEqual((shown["sale_date"], shown["seller_date"]), ("2025-05-14", seller_date))
        self.assertEqual(db.SaleRequest.get_by_id(request_id).state, "vantar")
        self.assertEqual(db.Individual.get_by_id(self.a.id).current_herd.herd, "G9002")
        # genbanksansvarig is refused by the register until the history is corrected, as today
        refused = self.answer(request_id, "godkann", self.manager)
        self.assertEqual((refused.status_code, refused.get_json()["field"]), (400, "sale_date"))
        # the seller's own correction to a day after the Finns kvar is no conflict
        approved = self.answer(request_id, "godkann", self.seller_user, sale_date="2026-01-05")
        self.assertEqual(approved.status_code, 200, approved.get_json())
        self.assertEqual(db.SaleRequest.get_by_id(request_id).state, "godkand")
        self.assertEqual(item.__class__.get_by_id(item.id).state, "klar")

    def test_a_link_request_ends_an_older_escalated_one(self):
        self.open_link()
        request_id = self.ask().get_json()["id"]
        self.answer(request_id, "avvisa", self.seller_user, reason="Inte såld.")  # waiting, escalated
        g3 = db.Herd.create(genebank=self.gotland, herd="G9003", is_active=True)
        ht_row("TRANSFER", herd=g3, individual=self.a, herd_tracking_date=date(2025, 7, 1))
        self.open_link()
        response = self.ask(seller="G9003", when="2025-08-01")
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(db.SaleRequest.get_by_id(request_id).state, "atertagen")
        self.assertEqual(self.escalation(request_id).state, "klar")

    def test_a_genbanksansvarig_holding_the_seller_herd_decides_once_it_waits_for_them(self):
        self.manager.add_role("owner", self.seller.id)
        self.open_link()
        request_id = self.ask().get_json()["id"]
        for _ in range(2):  # Min besättning, also once more after a lost answer: the seller's no, for the queue
            again = self.answer(request_id, "avvisa", self.manager, reason="Inte såld.")
            self.assertEqual(again.get_json(), {"state": "vantar", "escalated": True})
        self.assertEqual(self.mails("forsaljning.svar"), [])
        decided = self.answer(request_id, "avvisa", self.manager, reason="Inte såld.", manager=True)
        self.assertEqual(decided.get_json()["state"], "avvisad")  # the queue: in the seller's place

    def test_the_sellers_no_goes_to_genbanksansvarig(self):
        self.open_link()
        request_id = self.ask().get_json()["id"]
        response = self.answer(request_id, "avvisa", self.seller_user, reason="Jag har inte sålt den.")
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(response.get_json(), {"state": "vantar", "escalated": True})
        request = db.SaleRequest.get_by_id(request_id)
        self.assertEqual((request.state, request.reason), ("vantar", "Jag har inte sålt den."))
        item = self.escalation(request_id)
        self.assertEqual(item.ref_data, {"why": "avvisad"})
        self.assertIn(self.manager.id, [n.user_id for n in db.Notice.select().where(db.Notice.item == item.id)])
        self.assertEqual(self.mails("forsaljning.svar"), [])  # the buyer hears the end
        self.login("owner")  # Min besättning shows the buyer where it is, not the seller's reason
        [sent] = self.client.get("/api/v2/forsaljningsbegaran", query_string={"herd": "G9001"}).get_json()["sent"]
        self.assertEqual((sent["state"], sent["escalated"], sent["reason"]), ("vantar", True, None))
        # the queue: genbanksansvarig reads the reason, a helper (who may be the buyer) does not
        for user, reason in ((self.manager, "Jag har inte sålt den."), (self.helper, None)):
            self.login(user.email)
            shown = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["sale_request"]
            self.assertEqual(shown["reason"], reason, user.username)
        self.open_link()
        [row] = self.view()["kopbegaranden"]
        self.assertEqual((row["state"], row["escalated"], row["reason"]), ("vantar", True, None))
        # genbanksansvarig's no ends it, and the buyer is told
        ended = self.answer(request_id, "avvisa", self.manager, reason="Säljaren har inte sålt den.")
        self.assertEqual((ended.status_code, ended.get_json()["state"]), (200, "avvisad"))
        [(row, _, text)] = self.mails("forsaljning.svar")
        self.assertEqual((row.recipient_kind, row.herd_id), ("member", self.h.id))
        self.assertIn("Genbanksansvarig har avvisat din begäran", text)
        self.assertIn("Skäl: Säljaren har inte sålt den.", text)
        [(_, _, text)] = self.mails("forsaljning.avgjord")
        self.assertIn("Du avvisade begäran, så den gick till genbanksansvarig.", text)
        self.open_link()
        self.assertEqual(self.view()["kopbegaranden"][0]["reason"], "Säljaren har inte sålt den.")

    def test_a_no_after_the_deadline_says_why_now(self):
        self.open_link()
        request_id = self.ask().get_json()["id"]
        sale_request._escalate(db.SaleRequest.get_by_id(request_id), "frist")  # pylint: disable=protected-access
        self.answer(request_id, "avvisa", self.seller_user, reason="Inte såld.")
        item = self.escalation(request_id)
        self.assertEqual(item.ref_data, {"why": "avvisad"})
        self.assertEqual(item.events.order_by(db.InboxEvent.id.desc()).get().kind, "saljaren_svarade")
        told = db.Notice.select().where(db.Notice.item == item.id, db.Notice.kind == "svar")
        self.assertIn(self.manager.id, [notice.user_id for notice in told])  # the queue hears the no

    def test_a_date_before_the_seller_had_the_rabbit_is_refused(self):
        g3 = db.Herd.create(genebank=self.gotland, herd="G9003", is_active=True)
        ht_row("TRANSFER", herd=g3, individual=self.a, herd_tracking_date=date(2025, 7, 1))
        self.open_link()
        refused = self.ask(seller="G9003", when="2025-05-14")  # G9003 got it on 1 July: no Finns kvar
        self.assertEqual((refused.status_code, refused.get_json()["field"]), (400, "sale_date"))
        self.assertFalse(db.SaleRequest.select().exists())

    def test_a_change_meanwhile_is_a_conflict(self):
        self.open_link()
        with mock.patch.object(sale_request, "lock_individual_for_edit", side_effect=HerdTrackingConflict("Ändrad.")):
            response = self.ask()
        self.assertEqual(response.status_code, 409, response.get_json())

    def test_one_mail_when_the_report_tells_of_the_transfer(self):
        """
        #540 queues arsrapport.kop_godkant with the transfer when the buyer's report is in: forsaljning.svar is queued
        too, but built only if that mail will not go, here once the round has closed.
        """
        self.open_link()
        request_id = self.ask().get_json()["id"]
        self.reported(self.h)
        approved = self.answer(request_id, "godkann", self.seller_user)
        self.assertEqual(approved.status_code, 200, approved.get_json())
        [kop] = db.MailMessage.select().where(db.MailMessage.kind == "arsrapport.kop_godkant")
        [svar] = db.MailMessage.select().where(db.MailMessage.kind == "forsaljning.svar")
        self.assertIsNotNone(mail.MAIL_KINDS[kop.kind].build(kop.params))
        self.assertIsNone(mail.MAIL_KINDS[svar.kind].build(svar.params))  # #540's mail tells them
        db.MailMessage.update(status="failed").where(db.MailMessage.id == kop.id).execute()
        self.assertTrue(mail.MAIL_KINDS[svar.kind].build(svar.params)["approved"])  # it never went
        db.MailMessage.update(status="queued").where(db.MailMessage.id == kop.id).execute()
        self.at(self.round_.end_date + timedelta(days=1))  # closed before the mails went: #540's is not built
        self.assertIsNone(mail.MAIL_KINDS[kop.kind].build(kop.params))
        self.assertTrue(mail.MAIL_KINDS[svar.kind].build(svar.params)["approved"])
        db.MailMessage.update(status="sent").where(db.MailMessage.id == kop.id).execute()
        self.assertIsNone(mail.MAIL_KINDS[svar.kind].build(svar.params))  # it went before the round closed
        db.MailMessage.update(status="cancelled").where(db.MailMessage.id == kop.id).execute()
        ht.void_herd_tracking(kop.params["herd_tracking_id"], self.manager, "Fel köpare")
        self.assertIsNone(mail.MAIL_KINDS[svar.kind].build(svar.params))  # the transfer was undone: no approval to tell
