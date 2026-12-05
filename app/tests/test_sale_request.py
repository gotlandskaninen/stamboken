"""#374: a buyer asks the herd holding a rabbit to sell it to the buyer's herd, and the seller answers."""

from datetime import date

import utils.database as db
import utils.mail as mail
import utils.sale_request as sale_request

from tests.arsrapport_fixtures import ArsrapportTest
from tests.ht_helpers import ht_row

URL = "/api/v2/forsaljningsbegaran"


class TestSaleRequest(ArsrapportTest):
    def setUp(self):
        super().setUp()
        self.buyer_herd, self.seller_herd = self.herds[0], self.herds[1]  # G1 (self.owner) buys from G2
        self.seller = self.user("saljare", ("owner", self.seller_herd.id))
        for herd, user, email in (
            (self.buyer_herd, self.owner, "g1@example.invalid"),
            (self.seller_herd, self.seller, "g2@example.invalid"),
        ):
            member = self.main_member(herd, email=email)
            db.Member.update(user=user.id, first_name=f"Förnamn{herd.herd}", last_name="Efternamn").where(
                db.Member.id == member.id
            ).execute()
        (self.rabbit,) = self.rabbits(self.seller_herd, 1, born=date(2025, 5, 1))
        db.Individual.update(name="Kanel").where(db.Individual.id == self.rabbit.id).execute()

    def as_(self, user):
        self.login(user.email)

    def ask(self, sale_date="2026-06-01", number=None, user=None):
        self.as_(user or self.owner)
        body = {"herd": "G1", "number": number or self.rabbit.number, "sale_date": sale_date}
        return self.client.post(URL, json=body)

    def answer(self, request_id, action, user=None, **body):
        self.as_(user or self.seller)
        return self.client.post(f"{URL}/{request_id}/{action}", json=body)

    def holder(self):
        return db.Individual.get_by_id(self.rabbit.id).current_herd.herd

    def mails(self, kind):
        """The kind's queued mails that would still go: (row, subject, text)."""
        rows = db.MailMessage.select().where(db.MailMessage.kind == kind).order_by(db.MailMessage.id)
        built = [(row, mail.MAIL_KINDS[kind].build(row.params)) for row in rows]
        return [(row, *mail.render(kind, params)) for row, params in built if params is not None]

    def notices(self, kind):
        return [(n.user_id, n.individual_id) for n in db.Notice.select().where(db.Notice.kind == kind)]

    def test_the_buyer_sees_the_rabbit_before_asking(self):
        self.as_(self.owner)
        found = self.client.get(f"{URL}/kanin", query_string={"herd": "G1", "number": self.rabbit.number.lower()})
        self.assertEqual(found.status_code, 200, found.get_json())
        self.assertEqual(found.get_json(), {"number": self.rabbit.number, "name": "Kanel", "herd": "G2"})
        cases = [
            ("unknown number", {"herd": "G1", "number": "G2-9999"}, 404),
            ("a herd that is not the user's", {"herd": "G2", "number": self.rabbit.number}, 403),
            ("another genebank's rabbit", {"herd": "G1", "number": self.individuals[2].number}, 404),
        ]
        for name, query, status in cases:
            with self.subTest(name):
                self.assertEqual(self.client.get(f"{URL}/kanin", query_string=query).status_code, status)
        ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2026, 6, 1))
        mine = self.client.get(f"{URL}/kanin", query_string={"herd": "G1", "number": self.rabbit.number})
        self.assertEqual(
            (mine.status_code, mine.get_json()["detail"]), (409, f"{self.rabbit.number} står redan i din besättning.")
        )

    def test_the_seller_hears_of_the_request(self):
        response = self.ask()
        self.assertEqual(response.status_code, 201, response.get_json())
        request = db.SaleRequest.get_by_id(response.get_json()["id"])
        self.assertEqual(
            (request.state, request.from_herd_id, request.to_herd_id, request.sale_date, request.requested_by_id),
            ("vantar", self.seller_herd.id, self.buyer_herd.id, date(2026, 6, 1), self.owner.id),
        )
        self.assertEqual(self.holder(), "G2")  # nothing moves before the seller answers
        self.assertEqual(self.notices("forsaljning_begard"), [(self.seller.id, self.rabbit.id)])
        [(row, subject, text)] = self.mails("forsaljning.begaran")
        self.assertEqual(row.recipient_kind, "member")
        self.assertEqual(subject, f"Godkänn försäljningen av {self.rabbit.number}")
        self.assertIn("G1 (FörnamnG1 Efternamn) har köpt", text)
        self.assertIn("1 juni 2026", text)
        self.as_(self.seller)
        notices = self.client.get("/api/v2/inkorg/notiser").get_json()["notices"]
        self.assertEqual([n["individual_number"] for n in notices], [self.rabbit.number])  # a party, not a manager
        listed = self.client.get(URL, query_string={"herd": "G2"}).get_json()
        [row] = listed["to_answer"]
        self.assertEqual((row["herd"], row["holder_name"], row["name"]), ("G1", "FörnamnG1 Efternamn", "Kanel"))
        self.assertEqual(listed["sent"], [])

    def test_requests_refused(self):
        self.assertEqual(self.ask().status_code, 201)
        cases = [
            ("a second request", self.ask(), 409, sale_request.WAITING),
            ("a date in the future", self.ask(sale_date="2099-01-01"), 400, None),
            ("no date", self.ask(sale_date=None), 400, None),
            ("the seller's own herd", self.ask(user=self.seller), 403, None),
        ]
        for name, response, status, detail in cases:
            with self.subTest(name):
                self.assertEqual(response.status_code, status, response.get_json())
                if detail:
                    self.assertEqual(response.get_json()["detail"], detail)
        self.assertEqual(db.SaleRequest.select().count(), 1)

    def test_the_register_rules_apply_when_asking(self):
        db.Individual.update(certificate=None).where(db.Individual.id == self.rabbit.id).execute()
        response = self.ask()
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertIn("utan intyg", response.get_json()["detail"])
        db.Individual.update(certificate="C-1").where(db.Individual.id == self.rabbit.id).execute()
        too_young = self.ask(sale_date="2025-05-20")  # under 43 days old
        self.assertEqual((too_young.status_code, too_young.get_json()["field"]), (400, "sale_date"))
        self.assertFalse(db.SaleRequest.select().exists())

    def test_approved_with_the_sellers_date(self):
        request_id = self.ask().get_json()["id"]
        self.assertEqual(self.answer(request_id, "godkann", user=self.owner).status_code, 403)
        response = self.answer(request_id, "godkann", sale_date="2026-05-20")
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self.holder(), "G1")
        request = db.SaleRequest.get_by_id(request_id)
        row = db.HerdTracking.get_by_id(request.herd_tracking_id)
        self.assertEqual((row.kind, row.herd_id), ("TRANSFER", self.buyer_herd.id))
        self.assertEqual(
            (request.state, request.sale_date, request.decided_by_id), ("godkand", date(2026, 5, 20), self.seller.id)
        )
        self.assertEqual(self.notices("forsaljning_godkand"), [(self.owner.id, self.rabbit.id)])
        [(_, subject, text)] = self.mails("forsaljning.svar")
        self.assertEqual(subject, f"{self.rabbit.number} är registrerad i din besättning")
        self.assertIn("20 maj 2026", text)
        self.assertEqual(self.answer(request_id, "godkann").get_json()["detail"], sale_request.DECIDED)
        self.assertEqual(self.mails("forsaljning.begaran"), [])  # the waiting mail is not sent once answered

    def test_a_refused_sale_keeps_waiting(self):
        request_id = self.ask().get_json()["id"]
        response = self.answer(request_id, "godkann", sale_date="2025-05-20")
        self.assertEqual((response.status_code, response.get_json()["field"]), (400, "sale_date"))
        self.assertEqual((db.SaleRequest.get_by_id(request_id).state, self.holder()), ("vantar", "G2"))
        other = db.Herd.create(genebank=self.gotland, herd="G4", herd_name="Fyra")
        ht_row("TRANSFER", herd=other, individual=self.rabbit, herd_tracking_date=date(2026, 7, 1))  # sold meanwhile
        moved = self.answer(request_id, "godkann")
        self.assertEqual((moved.status_code, moved.get_json()["detail"]), (409, sale_request.MOVED))

    def test_rejected_with_a_reason(self):
        request_id = self.ask().get_json()["id"]
        self.assertEqual(self.answer(request_id, "avvisa", reason="  ").status_code, 400)
        response = self.answer(request_id, "avvisa", reason="Kaninen är inte såld.")
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual((db.SaleRequest.get_by_id(request_id).state, self.holder()), ("avvisad", "G2"))
        self.assertEqual(self.notices("forsaljning_avvisad"), [(self.owner.id, self.rabbit.id)])
        [(_, subject, text)] = self.mails("forsaljning.svar")
        self.assertEqual(subject, f"Försäljningen av {self.rabbit.number} är inte godkänd")
        self.assertIn("Skäl: Kaninen är inte såld.", text)
        self.as_(self.owner)
        [row] = self.client.get(URL, query_string={"herd": "G1"}).get_json()["sent"]
        self.assertEqual(
            (row["state"], row["reason"], row["herd"], row["holder_name"]),
            ("avvisad", "Kaninen är inte såld.", "G2", None),
        )
        self.assertEqual(self.ask().status_code, 201)  # a new request may follow

    def test_the_buyer_takes_it_back(self):
        request_id = self.ask().get_json()["id"]
        self.assertEqual(self.answer(request_id, "dra-tillbaka").status_code, 403)  # not the seller's
        response = self.answer(request_id, "dra-tillbaka", user=self.owner)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(db.SaleRequest.get_by_id(request_id).state, "atertagen")
        self.assertEqual(self.answer(request_id, "godkann").status_code, 409)
        self.assertEqual(self.mails("forsaljning.begaran"), [])
        self.assertEqual(self.mails("forsaljning.svar"), [])

    def test_the_notice_is_not_mailed_twice(self):
        request_id = self.ask().get_json()["id"]
        self.assertEqual(self.answer(request_id, "avvisa", reason="Inte såld.").status_code, 200)
        unmailed = db.Notice.select().where(db.Notice.kind.startswith("forsaljning"), db.Notice.mailed_at.is_null())
        self.assertEqual(list(unmailed), [])  # each party's own mail tells: the daily digest leaves them out

    def test_only_the_parties_see_a_request(self):
        request_id = self.ask().get_json()["id"]
        for action in ("godkann", "avvisa", "dra-tillbaka"):
            with self.subTest(action):
                response = self.answer(request_id, action, user=self.viewer, reason="Nej.")
                self.assertEqual(response.status_code, 404, response.get_json())
        self.assertEqual(db.SaleRequest.get_by_id(request_id).state, "vantar")

    def test_a_seller_nobody_can_mail_is_not_asked(self):
        db.Member.update(email=None).where(db.Member.membership == self.seller_herd.membership_id).execute()
        response = self.ask()
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sale_request.UNREACHABLE))
        self.assertFalse(db.SaleRequest.select().exists())

    def test_a_reason_without_contact_details(self):
        request_id = self.ask().get_json()["id"]
        response = self.answer(request_id, "avvisa", reason="Ring mig på 070-123 45 67.")
        self.assertEqual((response.status_code, response.get_json()["field"]), (400, "reason"))
        self.assertEqual(db.SaleRequest.get_by_id(request_id).state, "vantar")

    def test_sold_the_ordinary_way_meanwhile(self):
        request_id = self.ask().get_json()["id"]
        row = ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        reject = self.answer(request_id, "avvisa", reason="Redan såld.")
        self.assertEqual(reject.status_code, 409, reject.get_json())
        self.as_(self.owner)
        [shown] = self.client.get(URL, query_string={"herd": "G1"}).get_json()["sent"]
        self.assertEqual(shown["state"], "godkand")
        request = db.SaleRequest.get_by_id(request_id)
        self.assertEqual((request.herd_tracking_id, request.decided_by_id), (row.id, None))
        transfers = db.HerdTracking.select().where(
            db.HerdTracking.individual == self.rabbit.id, db.HerdTracking.kind == "TRANSFER"
        )
        self.assertEqual(transfers.count(), 1)  # no second sale
        self.assertEqual(self.mails("forsaljning.svar"), [])  # nobody is told

    def test_approving_after_the_ordinary_sale_settles_it(self):
        request_id = self.ask().get_json()["id"]
        ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        response = self.answer(request_id, "godkann")
        self.assertEqual(response.status_code, 200, response.get_json())
        request = db.SaleRequest.get_by_id(request_id)
        self.assertEqual((request.state, request.decided_by_id), ("godkand", self.seller.id))
        transfers = db.HerdTracking.select().where(
            db.HerdTracking.individual == self.rabbit.id, db.HerdTracking.kind == "TRANSFER"
        )
        self.assertEqual(transfers.count(), 1)
