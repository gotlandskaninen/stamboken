"""#374: a buyer asks the herd holding a rabbit to sell it to the buyer's herd, and the seller answers."""

import uuid
from datetime import date, datetime, timedelta, timezone
from unittest import mock

import utils.database as db
import utils.inbox as inbox
import utils.inbox_proposal as inbox_proposal
import utils.inbox_purge as inbox_purge
import utils.mail as mail
import utils.sale_request as sale_request
import utils.wrong_certificate as wrong_certificate

from tests.arsrapport_fixtures import ArsrapportTest
from tests.ht_helpers import ht_row

URL = "/api/v2/forsaljningsbegaran"
# An hour more: when summer time ends, 14 days in UTC may be only 13 Swedish ones (#452).
ESCALATED = timedelta(days=sale_request.ESCALATE_DAYS, hours=1)


class SaleRequestCase(ArsrapportTest):
    """A buyer herd G1 (self.owner), a seller herd G2 (self.seller) and its rabbit Kanel."""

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

    def ask(self, sale_date="2026-06-01", number=None, user=None, seller="G2", herd="G1"):
        self.as_(user or self.owner)
        body = {"herd": herd, "number": number or self.rabbit.number, "sale_date": sale_date, "seller": seller}
        return self.client.post(URL, json=body)

    def answer(self, request_id, action, user=None, **body):
        self.as_(user or self.seller)
        return self.client.post(f"{URL}/{request_id}/{action}", json=body)

    def holder(self):
        return db.Individual.get_by_id(self.rabbit.id).current_herd.herd

    def refuse(self, request_id, reason="Inte såld."):
        """The seller's no goes to genbanksansvarig (#542), whose no ends the request: their response."""
        self.assertEqual(self.answer(request_id, "avvisa", reason=reason).status_code, 200)
        return self.answer(request_id, "avvisa", user=self.manager, reason=reason)

    def mails(self, kind):
        """The kind's queued mails that would still go: (row, subject, text)."""
        rows = db.MailMessage.select().where(db.MailMessage.kind == kind).order_by(db.MailMessage.id)
        built = [(row, mail.MAIL_KINDS[kind].build(row.params)) for row in rows]
        return [(row, *mail.render(kind, params)) for row, params in built if params is not None]

    def void(self, *where):
        db.HerdTracking.update(
            voided_at=datetime.now(timezone.utc),
            voided_by_user=self.seller.id,
            voided_operation_id=uuid.uuid4(),
            voided_reason="Fel",
        ).where(*where).execute()

    def notices(self, kind):
        return [(n.user_id, n.individual_id) for n in db.Notice.select().where(db.Notice.kind == kind)]

    def withdrawn_told(self):
        """The seller mailed of the request hears, by mail and in Stamboken, that nothing is to be done."""
        [(row, subject, text)] = self.mails("forsaljning.atertagen")
        self.assertEqual((row.recipient_kind, row.herd_id), ("member", self.seller_herd.id))
        self.assertEqual(subject, f"Försäljningen av {self.rabbit.number} behöver inte godkännas")
        self.assertIn(
            f"Begäran om att registrera försäljningen av {self.rabbit.number} Kanel från G2 är tillbakadragen."
            " Du behöver inte göra något.",
            text,
        )
        self.assertEqual(self.notices("forsaljning_begard"), [])
        self.assertEqual(self.notices("forsaljning_atertagen"), [(self.seller.id, self.rabbit.id)])


class TestSaleRequest(SaleRequestCase):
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
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sale_request.NO_CERTIFICATE))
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
        response = self.refuse(request_id, "Kaninen är inte såld.")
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
        self.assertEqual(self.refuse(request_id).status_code, 200)
        unmailed = db.Notice.select().where(db.Notice.kind.startswith("forsaljning"), db.Notice.mailed_at.is_null())
        self.assertEqual(list(unmailed), [])  # each party's own mail tells: the daily digest leaves them out

    def test_only_the_parties_see_a_request(self):
        request_id = self.ask().get_json()["id"]
        for action in ("godkann", "avvisa", "dra-tillbaka"):
            with self.subTest(action):
                response = self.answer(request_id, action, user=self.viewer, reason="Nej.")
                self.assertEqual(response.status_code, 404, response.get_json())
        self.assertEqual(db.SaleRequest.get_by_id(request_id).state, "vantar")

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
        # the buyer is told, as by an answer, dated as the sale was (#542)
        [(row, subject, text)] = self.mails("forsaljning.svar")
        self.assertEqual(row.recipient_kind, "member")
        self.assertEqual(subject, f"{self.rabbit.number} är registrerad i din besättning")
        self.assertIn("från 2 juni 2026", text)

    def test_sold_to_another_herd_meanwhile(self):
        request_id = self.ask().get_json()["id"]
        other = db.Herd.create(genebank=self.gotland, herd="G3", herd_name="Tredje")
        ht_row("TRANSFER", herd=other, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        self.as_(self.owner)
        [shown] = self.client.get(URL, query_string={"herd": "G1"}).get_json()["sent"]
        self.assertEqual((shown["state"], shown["reason"]), ("avvisad", sale_request.SOLD_ELSEWHERE))
        [(_, subject, text)] = self.mails("forsaljning.svar")
        self.assertEqual(subject, f"Försäljningen av {self.rabbit.number} är inte godkänd")
        self.assertIn(f"Skäl: {sale_request.SOLD_ELSEWHERE}", text)
        self.assertNotIn("G3", text)  # never which herd
        self.assertEqual(db.SaleRequest.get_by_id(request_id).state, "avvisad")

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

    def test_the_seller_the_buyer_was_shown(self):
        response = self.ask(seller="G4")
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sale_request.OTHER_SELLER))
        self.assertFalse(db.SaleRequest.select().exists())

    def test_a_rabbit_without_certificate(self):
        db.Individual.update(certificate=None, digital_certificate=None).where(
            db.Individual.id == self.rabbit.id
        ).execute()
        self.as_(self.owner)
        found = self.client.get(f"{URL}/kanin", query_string={"herd": "G1", "number": self.rabbit.number})
        self.assertEqual((found.status_code, found.get_json()["detail"]), (409, sale_request.NO_CERTIFICATE))

    def test_the_handler_is_told_what_to_do_about_a_rabbit_without_certificate(self):
        self.assertIn("Spara intyget på kaninen först", sale_request.HANDLER_TEXTS[sale_request.NO_CERTIFICATE])

    def test_a_rabbit_dead_since_the_request(self):
        request_id = self.ask().get_json()["id"]
        db.Individual.update(death_date=date(2026, 6, 5)).where(db.Individual.id == self.rabbit.id).execute()
        response = self.answer(request_id, "godkann")
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertEqual((self.holder(), db.SaleRequest.get_by_id(request_id).state), ("G2", "vantar"))

    def test_retracting_after_the_ordinary_sale(self):
        request_id = self.ask().get_json()["id"]
        ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        self.as_(self.owner)
        response = self.client.post(f"{URL}/{request_id}/dra-tillbaka")
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertEqual(db.SaleRequest.get_by_id(request_id).state, "vantar")  # the list settles it as approved

    def test_the_next_holder_can_be_asked(self):
        self.ask()  # left waiting at G2, which sells the rabbit on to G4 (another buyer's case: the notice test)
        next_holder = db.Herd.create(genebank=self.gotland, herd="G4", herd_name="Fyra")
        ht_row("TRANSFER", herd=next_holder, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        self.main_member(next_holder, email="g4@example.invalid")
        response = self.ask(seller="G4", sale_date="2026-06-03")
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(db.SaleRequest.select().where(db.SaleRequest.state == "vantar").count(), 1)
        again = self.ask(seller="G4", sale_date="2026-06-03")
        self.assertEqual(again.get_json()["detail"], sale_request.WAITING)  # one waiting per rabbit and seller

    def test_the_digest_leaves_sale_notices_out(self):
        self.ask()
        inbox.notify(self.seller.id, "tilldelad", None)
        built = inbox._digest_mail({"user_id": self.seller.id})  # pylint: disable=protected-access
        self.assertEqual([n["text"] for n in built["notices"]], [inbox.NOTICE_TEXTS["tilldelad"]])

    def test_a_notice_links_to_its_herd(self):
        request_id = self.ask().get_json()["id"]
        self.refuse(request_id)
        for user, kind, herd in ((self.seller, "forsaljning_begard", "G2"), (self.owner, "forsaljning_avvisad", "G1")):
            with self.subTest(kind):
                self.as_(user)
                notices = self.client.get("/api/v2/inkorg/notiser").get_json()["notices"]
                self.assertEqual([(n["kind"], n["herd"]) for n in notices], [(kind, herd)])

    def test_a_notice_never_shows_another_buyers_herd(self):
        first = self.ask().get_json()["id"]  # G1 asks G2, which sells the rabbit on to G4
        next_holder = db.Herd.create(genebank=self.gotland, herd="G4", herd_name="Fyra")
        ht_row("TRANSFER", herd=next_holder, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        self.main_member(next_holder, email="g4@example.invalid")
        other_buyer = db.Herd.create(genebank=self.gotland, herd="G5", herd_name="Fem")
        other_user = self.user("kopare2", ("owner", other_buyer.id))
        member = self.main_member(other_buyer, email="g5@example.invalid")
        db.Member.update(user=other_user.id).where(db.Member.id == member.id).execute()
        later = self.ask(user=other_user, herd="G5", seller="G4", sale_date="2026-06-03")
        self.assertEqual(later.status_code, 201, later.get_json())
        self.assertEqual(self.refuse(first).status_code, 200)
        self.as_(self.owner)
        notices = self.client.get("/api/v2/inkorg/notiser").get_json()["notices"]
        self.assertEqual([(n["kind"], n["herd"]) for n in notices], [("forsaljning_avvisad", "G1")])

    def test_a_seller_mailed_hears_the_buyer_took_it_back(self):
        # Jonas 2026-12-09.
        request_id = self.ask().get_json()["id"]
        db.MailMessage.update(status="sent").where(db.MailMessage.kind == "forsaljning.begaran").execute()
        self.as_(self.owner)
        self.assertEqual(self.client.post(f"{URL}/{request_id}/dra-tillbaka").status_code, 200)
        self.withdrawn_told()

    def test_a_seller_never_mailed_gets_no_mail(self):
        # Jonas 2026-12-09: the request's mail had not gone, and now never will (Codex: stopped in the queue).
        request_id = self.ask().get_json()["id"]
        self.as_(self.owner)
        self.assertEqual(self.client.post(f"{URL}/{request_id}/dra-tillbaka").status_code, 200)
        self.assertEqual(self.mails("forsaljning.atertagen"), [])
        [queued] = db.MailMessage.select().where(db.MailMessage.kind == "forsaljning.begaran")
        self.assertEqual(queued.status, "cancelled")

    def test_the_main_member_mailed_is_told_though_another_holds_now(self):
        # Codex 2026-12-09: the herd's main member changed since the request's mail; the one it went to hears.
        request_id = self.ask().get_json()["id"]
        db.MailMessage.update(status="sent").where(db.MailMessage.kind == "forsaljning.begaran").execute()
        asked = db.Member.get(db.Member.membership == self.seller_herd.membership_id, db.Member.role == "huvudmedlem")
        db.Member.update(role="familjemedlem").where(db.Member.id == asked.id).execute()
        db.Member.create(
            first_name="Ny",
            last_name="Huvudmedlem",
            email="ny@example.invalid",
            membership=self.seller_herd.membership_id,
            role="huvudmedlem",
        )
        self.as_(self.owner)
        self.assertEqual(self.client.post(f"{URL}/{request_id}/dra-tillbaka").status_code, 200)
        [(row, _, _)] = self.mails("forsaljning.atertagen")
        self.assertEqual(row.recipient_id, asked.id)
        self.assertEqual(self.notices("forsaljning_atertagen"), [(self.seller.id, self.rabbit.id)])

    def test_taking_back_leaves_the_next_sellers_notice(self):
        # Codex 2026-12-08: G1's request to G2 is taken back while G5's to G4 waits; G4's seller is still asked.
        first = self.ask().get_json()["id"]
        next_holder = db.Herd.create(genebank=self.gotland, herd="G4", herd_name="Fyra")
        ht_row("TRANSFER", herd=next_holder, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        next_seller = self.user("saljare4", ("owner", next_holder.id))
        member = self.main_member(next_holder, email="g4@example.invalid")
        db.Member.update(user=next_seller.id).where(db.Member.id == member.id).execute()
        other_buyer = db.Herd.create(genebank=self.gotland, herd="G5", herd_name="Fem")
        other_user = self.user("kopare2", ("owner", other_buyer.id))
        self.main_member(other_buyer, email="g5@example.invalid")
        later = self.ask(user=other_user, herd="G5", seller="G4", sale_date="2026-06-03")
        self.assertEqual(later.status_code, 201, later.get_json())
        self.as_(self.owner)
        self.assertEqual(self.client.post(f"{URL}/{first}/dra-tillbaka").status_code, 200)
        self.assertEqual(self.notices("forsaljning_begard"), [(next_seller.id, self.rabbit.id)])

    def test_back_in_the_buyers_origin_herd(self):
        self.void(db.HerdTracking.individual == self.rabbit.id)
        db.Individual.update(origin_herd=self.buyer_herd.id).where(db.Individual.id == self.rabbit.id).execute()
        moved = ht_row("TRANSFER", herd=self.seller_herd, individual=self.rabbit, herd_tracking_date=date(2025, 8, 1))
        request_id = self.ask().get_json()["id"]
        self.void(db.HerdTracking.id == moved.id)  # the move undone: back in G1
        self.as_(self.owner)
        self.assertEqual(self.client.post(f"{URL}/{request_id}/dra-tillbaka").status_code, 409)
        [shown] = self.client.get(URL, query_string={"herd": "G1"}).get_json()["sent"]
        self.assertEqual(shown["state"], "godkand")
        self.assertIsNone(db.SaleRequest.get_by_id(request_id).herd_tracking_id)

    def test_asking_the_next_holder_retracts_the_first_request(self):
        first = self.ask().get_json()["id"]  # G1 asks G2, which sells the rabbit on to G4; G1 asks G4
        next_holder = db.Herd.create(genebank=self.gotland, herd="G4", herd_name="Fyra")
        ht_row("TRANSFER", herd=next_holder, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        self.main_member(next_holder, email="g4@example.invalid")
        second = self.ask(seller="G4", sale_date="2026-06-03").get_json()["id"]
        self.assertEqual(db.SaleRequest.get_by_id(first).state, "atertagen")
        ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2026, 6, 4))
        self.as_(self.owner)
        [shown] = self.client.get(URL, query_string={"herd": "G1"}).get_json()["sent"]
        self.assertEqual((shown["id"], shown["herd"], shown["state"]), (second, "G4", "godkand"))  # never G2's

    def test_a_family_member_who_asked_is_mailed_the_answer(self):
        family = self.user("familj", ("owner", self.buyer_herd.id))
        request_id = self.ask(user=family).get_json()["id"]
        self.refuse(request_id)
        recipients = [(row.recipient_kind, row.recipient_id) for row, *_ in self.mails("forsaljning.svar")]
        member = db.Member.get(db.Member.user == self.owner.id)
        self.assertEqual(recipients, [("member", member.id), ("user", family.id)])

    def test_the_seller_must_be_given(self):
        response = self.ask(seller=None)
        self.assertEqual((response.status_code, response.get_json()["field"]), (400, "seller"))


class TestSaleRequestFromItem(SaleRequestCase):
    """#374 step 2: the queue's handler asks the seller from an item whose certificate is of the rabbit."""

    def setUp(self):
        super().setUp()
        self.queue_item = self.item(herd=0)  # G1's upload, sent by its owner
        document = self.queue_item.documents.get()
        reading = {"fields": {"individual": {"value": self.rabbit.number, "source": "läst"}}, "checks": []}
        db.InboxDocument.update(proposal=reading).where(db.InboxDocument.id == document.id).execute()
        self.document_id = document.id

    def take(self):
        inbox.take(self.reload(self.queue_item), self.helper, over=False)

    def copied(self, document_id=None):
        """
        #602: an approval puts a paper certificate's photo on the rabbit, and the item closes once its copy is made,
        as …/maskning leaves it.
        """
        document_id = document_id or self.document_id
        self.assertIsNotNone(db.InboxDocument.get_by_id(document_id).individual_id)
        db.InboxDocument.update(done_at=datetime.now(timezone.utc), public_path="inkorg/kopia/test.jpg").where(
            db.InboxDocument.id == document_id
        ).execute()
        inbox.close_if_done(self.reload(self.queue_item), self.helper)

    def digital(self):
        """A digital certificate has no copy: the answer makes it done, as before #602."""
        db.InboxDocument.update(cert_format="digitalt_v2").where(db.InboxDocument.id == self.document_id).execute()

    def from_item(
        self, seller="G2", sale_date="2026-06-01", user=None, document=None, buyer="G1", number=None, **extra
    ):
        self.as_(user or self.helper)
        body = {
            "document": document or self.document_id,
            "number": number or self.rabbit.number,
            "sale_date": sale_date,
            "seller": seller,
            "buyer": buyer,
            **extra,
        }
        return self.client.post(f"/api/v2/inkorg/{self.queue_item.id}/forsaljningsbegaran", json=body)

    def detail(self, user=None):
        self.as_(user or self.helper)
        response = self.client.get(f"/api/v2/inkorg/{self.queue_item.id}")
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def state(self):
        return self.reload(self.queue_item).state

    def test_the_item_shows_the_rabbit_held_elsewhere(self):
        [document] = self.detail()["documents"]
        expected = {"id": self.rabbit.id, "number": self.rabbit.number, "name": "Kanel", "herd": "G2"}
        expected |= {"decides": False, "waiting": None}
        self.assertEqual(document["held_elsewhere"], expected)
        where = db.Individual.id == self.rabbit.id
        db.Individual.update(certificate=None, digital_certificate=None).where(where).execute()
        self.assertTrue(self.detail()["documents"][0]["held_elsewhere"]["uncertified"])
        ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2026, 6, 1))
        self.assertIsNone(self.detail()["documents"][0]["held_elsewhere"])  # the sender's own herd holds it

    def read(self, **fields):
        reading = {"fields": fields, "checks": []}
        db.InboxDocument.update(proposal=reading).where(db.InboxDocument.id == self.document_id).execute()

    def find(self, query):
        self.as_(self.helper)
        return self.client.get(
            f"/api/v2/inkorg/{self.queue_item.id}/forsaljningsbegaran/kanin", query_string={"q": query}
        )

    def test_an_unsure_reading_or_the_certificate_number_finds_the_rabbit(self):
        """Jonas 2026-12-06 (item 10): a number read with a space, or only a digital certificate's number."""
        db.Individual.update(digital_certificate=100533).where(db.Individual.id == self.rabbit.id).execute()
        for name, fields in (
            (
                "unsure",
                {"individual": {"value": None, "source": "osäker", "read": self.rabbit.number.replace("-", " ")}},
            ),
            ("certificate", {"paper_certificate": {"value": "100533", "source": "läst"}}),
            ("another rabbit's", {"paper_certificate": {"value": None, "source": "avviker", "read": "100 533"}}),
        ):
            with self.subTest(name):
                self.read(**fields)
                self.assertEqual(self.detail()["documents"][0]["held_elsewhere"]["number"], self.rabbit.number)

    def test_a_name_against_the_number_preselects_no_rabbit_842(self):
        number = {"value": None, "source": "osäker", "read": self.rabbit.number}
        for name, said, found in (
            ("another name", "Pepparkorn", False),
            ("its own name", "Kanel", True),
            ("no name read", None, True),
        ):
            with self.subTest(name):
                self.read(individual=number, **({"name": {"value": None, "read": said}} if said else {}))
                held = self.detail()["documents"][0]["held_elsewhere"]
                self.assertEqual(held is not None, found)
                missing = sale_request.sales_missing(self.reload(self.queue_item))
                self.assertEqual(len(missing), int(found))

    def test_a_refused_number_is_not_replaced_by_the_certificate_numbers_rabbit_842(self):
        db.Individual.update(digital_certificate=100533).where(db.Individual.id == self.rabbit.id).execute()
        first = db.Individual.get(db.Individual.number == "G1-2112")
        self.read(
            individual={"value": None, "read": first.number},
            paper_certificate={"value": "100533", "source": "läst"},
            name={"value": None, "read": "Pepparkorn"},
        )
        self.assertIsNone(self.detail()["documents"][0]["held_elsewhere"])

    def test_only_a_name_pointing_away_speaks_against_a_rabbit_with_a_littermate_842(self):
        litter = db.Breeding.create(
            breeding_herd_id=self.seller_herd.id, mother=self.rabbit.id, birth_date=date(2026, 4, 1)
        )
        where = db.Individual.id == self.rabbit.id
        mate = db.Individual.get(db.Individual.number == "G1-2112")
        for own, other, read, against in (
            ("Vega", "Vera", "Vega", False),
            ("Kristina", "Christina", "Christina", True),
            ("Ekuddens Max", "Ekuddens Stella", "Max", False),
            (None, "Mats", "Max", False),
            (None, "Max", "Max", True),
            ("Kanel", "Stella", "Kannel", False),
        ):
            with self.subTest(own=own, other=other, read=read):
                db.Individual.update(name=own, breeding=litter.id).where(where).execute()
                db.Individual.update(name=other, breeding=litter.id).where(db.Individual.id == mate.id).execute()
                self.assertEqual(inbox_proposal.name_against(db.Individual.get(where), read), against)

    def test_a_purchase_the_sender_wrote_is_checked_against_the_holder_911(self):
        """The sender names another seller than Stamboken's holder: the holder is told of, and is asked."""
        db.Individual.update(digital_certificate=100533).where(db.Individual.id == self.rabbit.id).execute()
        written = {"number": self.rabbit.number, "from_herd": "G3", "date": "2026-09-01"}
        db.InboxItem.update(ref_data=written).where(db.InboxItem.id == self.queue_item.id).execute()
        holder = self.detail()["purchase_holder"]
        self.assertEqual((holder["number"], holder["herd"]), (self.rabbit.number, "G2"))
        self.assertFalse(holder["certificate_number"])
        db.InboxItem.update(ref_data=written | {"number": "100533"}).where(
            db.InboxItem.id == self.queue_item.id
        ).execute()
        self.assertTrue(self.detail()["purchase_holder"]["certificate_number"])
        ht_row("TRANSFER", herd=self.seller_herd, individual=self.rabbit, herd_tracking_date=date(2025, 8, 22))
        ht_row("ATTESTATION", herd=self.seller_herd, individual=self.rabbit, herd_tracking_date=date(2025, 12, 31))
        self.assertLessEqual(self.detail()["purchase_holder"]["since"], "2025-08-22")  # not the attestation's
        db.Individual.update(certificate="g 100 533").where(db.Individual.id == self.rabbit.id).execute()
        db.InboxItem.update(ref_data=written | {"number": "G100533"}).where(
            db.InboxItem.id == self.queue_item.id
        ).execute()
        self.assertTrue(self.detail()["purchase_holder"]["certificate_number"])
        self.take()
        response = self.from_item(seller=self.detail()["documents"][0]["held_elsewhere"]["herd"])
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(db.SaleRequest.get().from_herd.herd, "G2")

    def test_a_refused_name_is_said_so_that_a_digital_photo_is_not_just_dismissed_911(self):
        self.read(individual={"value": self.rabbit.number, "source": "läst"}, name={"value": None, "read": "Peppar"})
        self.assertTrue(self.detail()["documents"][0]["name_refused"])
        self.read(individual={"value": self.rabbit.number, "source": "läst"}, name={"value": "Kanel"})
        self.assertFalse(self.detail()["documents"][0]["name_refused"])

    def test_the_handler_finds_a_rabbit_by_number_or_certificate(self):
        db.Individual.update(digital_certificate=100533).where(db.Individual.id == self.rabbit.id).execute()
        self.assertEqual(self.find(self.rabbit.number).status_code, 409)  # take the item first
        self.take()
        expected = {"id": self.rabbit.id, "number": self.rabbit.number, "name": "Kanel", "herd": "G2"}
        expected |= {"decides": False, "waiting": None}
        for query in (self.rabbit.number, self.rabbit.number.replace("-", " ").lower(), " 100533 "):
            with self.subTest(query):
                response = self.find(query)
                self.assertEqual((response.status_code, response.get_json()), (200, expected))
        missing = self.find("G9-9999")
        self.assertEqual((missing.status_code, missing.get_json()["detail"]), (404, sale_request.NOT_IN_GENEBANK))
        ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2026, 6, 1))
        held = self.find(self.rabbit.number)
        self.assertEqual((held.status_code, held.get_json()["detail"]), (409, f"{self.rabbit.number} står redan i G1."))

    def test_the_certificate_number_is_the_genebanks_paper_number_first(self):
        """Codex 2026-12-06: a paper number with a leading zero is not the digital 100533; other genebanks are out."""
        self.take()
        (other,) = self.rabbits(self.seller_herd, 1, born=date(2025, 5, 2))
        db.Individual.update(digital_certificate=100533).where(db.Individual.id == self.rabbit.id).execute()
        db.Individual.update(certificate="0100533").where(db.Individual.id == other.id).execute()
        self.assertEqual(self.find("0100533").get_json()["number"], other.number)
        self.assertEqual(self.find("100 533").get_json()["number"], self.rabbit.number)
        db.Individual.update(certificate="g 100 533").where(db.Individual.id == other.id).execute()  # as written
        for query in ("G100 533", "g100533"):
            with self.subTest(query):
                self.assertEqual(self.find(query).get_json()["number"], other.number)
        self.assertEqual(self.find("１００５３３").status_code, 404)  # not an ASCII number: no 500
        elsewhere = db.Herd.create(genebank=self.mellerud, herd="M5", herd_name="Fem")
        (mellerud,) = self.rabbits(elsewhere, 1, born=date(2025, 5, 3))
        db.Individual.update(certificate="M555").where(db.Individual.id == mellerud.id).execute()
        self.assertEqual(self.find("m555").status_code, 404)  # the item's genebank only, in any case
        for query in (mellerud.number, "M555"):
            with self.subTest(query):
                self.assertEqual(self.find(query).status_code, 404)

    def test_one_request_per_certificate(self):
        """Codex 2026-12-06: the item taken back while the request waits sends no second one from the document."""
        self.take()
        self.assertEqual(self.from_item().status_code, 201)
        db.InboxItem.update(state="tagen").where(db.InboxItem.id == self.queue_item.id).execute()
        (other,) = self.rabbits(self.seller_herd, 1, born=date(2025, 5, 2))
        response = self.from_item(number=other.number)
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sale_request.SENT_ALREADY))

    def test_a_sent_request_shows_the_rabbit_where_it_is_now(self):
        """Codex 2026-12-06: sold on meanwhile, the rabbit shows at its new herd, and a new request may go there."""
        self.take()
        self.assertEqual(self.from_item().status_code, 201)
        third = db.Herd.create(genebank=self.gotland, herd="G4", herd_name="Fyra")
        ht_row("TRANSFER", herd=third, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        expected = {"id": self.rabbit.id, "number": self.rabbit.number, "name": "Kanel", "herd": "G4"}
        expected |= {"decides": False, "waiting": None}
        self.assertEqual(self.detail()["documents"][0]["held_elsewhere"], expected)
        db.InboxItem.update(state="tagen").where(db.InboxItem.id == self.queue_item.id).execute()
        (other,) = self.rabbits(self.seller_herd, 1, born=date(2025, 5, 2))
        response = self.from_item(number=other.number)  # Codex 2026-12-06: not another rabbit meanwhile
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sale_request.SENT_ALREADY))
        response = self.from_item(seller="G4", sale_date="2026-06-03")
        self.assertEqual(response.status_code, 201, response.get_json())
        waiting = db.SaleRequest.select().where(db.SaleRequest.state == "vantar")
        self.assertEqual([(r.individual_id, r.from_herd.herd) for r in waiting], [(self.rabbit.id, "G4")])

    def test_a_saved_certificate_asks_for_its_own_rabbit(self):
        """Codex 2026-12-06: the certificate and its copy are the rabbit's it was saved on."""
        self.take()
        db.InboxDocument.update(individual=self.rabbit.id).where(db.InboxDocument.id == self.document_id).execute()
        (other,) = self.rabbits(self.seller_herd, 1, born=date(2025, 5, 2))
        response = self.from_item(number=other.number)
        expected = sale_request.SAVED_ON.format(number=self.rabbit.number)
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, expected))
        self.assertFalse(db.SaleRequest.select().exists())

    def test_the_handler_asks_for_a_rabbit_the_reading_did_not_find(self):
        self.read()
        self.assertIsNone(self.detail()["documents"][0]["held_elsewhere"])
        self.take()
        response = self.from_item(number=self.rabbit.number.replace("-", " "))
        self.assertEqual(response.status_code, 201, response.get_json())
        waiting = self.detail()["documents"][0]["held_elsewhere"]
        self.assertEqual((waiting["number"], waiting["waiting"]["id"]), (self.rabbit.number, response.get_json()["id"]))

    def test_the_handler_asks_the_seller(self):
        self.take()
        response = self.from_item()
        self.assertEqual(response.status_code, 201, response.get_json())
        request = db.SaleRequest.get_by_id(response.get_json()["id"])
        self.assertEqual(
            (request.from_herd_id, request.to_herd_id, request.requested_by_id, request.inbox_item_id),
            (self.seller_herd.id, self.buyer_herd.id, self.owner.id, self.queue_item.id),
        )
        self.assertEqual(self.state(), "vantar_uppfodare")
        self.assertEqual(self.notices("forsaljning_begard"), [(self.seller.id, self.rabbit.id)])
        self.assertEqual(self.notices("forsaljning_skickad"), [(self.owner.id, self.rabbit.id)])
        [(_, subject, text)] = self.mails("forsaljning.skickad")
        self.assertEqual(subject, f"Vi har bett G2 godkänna försäljningen av {self.rabbit.number}")
        self.assertIn("min-besattning?herd=G1", text)
        self.assertEqual(len(self.mails("forsaljning.begaran")), 1)
        waiting = self.detail()["documents"][0]["held_elsewhere"]["waiting"]
        expected = {
            "id": request.id,
            "herd": "G2",
            "escalated": False,
            "from_item": True,
            "undated": False,
            "request": None,
            "item": None,
        }
        self.assertEqual(waiting, expected)
        [sent] = [e for e in self.detail()["events"] if e["kind"] == sale_request.SENT]
        self.assertEqual(sent["detail"]["document"], self.document_id)

    def test_only_the_items_handler_asks(self):
        not_taken = self.from_item()
        self.assertEqual(not_taken.status_code, 409, not_taken.get_json())
        self.take()
        self.assertEqual(self.from_item(user=self.owner).status_code, 403)  # not in the queue
        moved = self.from_item(seller="G4")
        self.assertEqual(moved.get_json()["detail"], sale_request.HANDLER_TEXTS[sale_request.OTHER_SELLER])
        self.assertFalse(db.SaleRequest.select().exists())
        self.assertEqual(self.state(), "tagen")

    def test_an_answer_closes_the_item(self):
        for action, body in (("godkann", {}), ("avvisa", {"reason": "Inte såld."})):
            with self.subTest(action):
                db.SaleRequest.delete().execute()
                db.InboxEvent.delete().where(db.InboxEvent.kind == inbox.SALE_REQUEST_ENDED).execute()  # unsold
                db.InboxItem.update(state="tagen", assigned_to=None).where(
                    db.InboxItem.id == self.queue_item.id
                ).execute()
                db.InboxDocument.update(done_at=None, individual=None, public_path=None).execute()
                self.void(db.HerdTracking.individual == self.rabbit.id, db.HerdTracking.kind == "TRANSFER")
                self.take()
                request_id = self.from_item().get_json()["id"]
                response = self.answer(request_id, action, **body)
                if action == "avvisa":  # the seller's no waits for genbanksansvarig (#542)
                    response = self.answer(request_id, action, user=self.manager, **body)
                self.assertEqual(response.status_code, 200, response.get_json())
                if action == "godkann":  # the copy is left (#602)
                    self.assertEqual(self.state(), "tagen")
                    self.copied()
                self.assertEqual(self.state(), "klar")
                last = self.reload(self.queue_item).events.order_by(db.InboxEvent.id.desc()).get()
                self.assertEqual((last.kind, last.detail["to"]), ("lage", "klar"))
                self.assertIsNotNone(db.InboxDocument.get_by_id(self.document_id).done_at)
        self.assertEqual(self.mails("inlasning.klar"), [])  # the answer's own mail tells the sender

    def test_closing_by_hand_after_an_approval_mails_the_sender_nothing_more_599(self):
        # Opus 2026-12-20: the masking leaves the item open; Stäng ärendet tells no more than the answer did
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.assertEqual(self.answer(request_id, "godkann").status_code, 200)
        db.InboxDocument.update(done_at=datetime.now(timezone.utc), public_path="inkorg/kopia/test.jpg").where(
            db.InboxDocument.id == self.document_id
        ).execute()  # the masking, which closes nothing now
        self.assertEqual(self.state(), "tagen")
        inbox.change_state(self.reload(self.queue_item), self.helper, "klar")
        self.assertEqual(self.state(), "klar")
        self.assertEqual(self.mails("inlasning.klar"), [])

    def test_retracting_hands_the_item_back(self):
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.as_(self.owner)
        self.assertEqual(self.client.post(f"{URL}/{request_id}/dra-tillbaka").status_code, 200)
        self.assertEqual(self.state(), "tagen")
        self.assertEqual(self.notices("forsaljning_begard"), [])  # the seller is asked no longer (Jonas 2026-12-08)

    def test_an_ordinary_sale_answers_when_the_item_is_opened(self):
        self.take()
        request_id = self.from_item().get_json()["id"]
        ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        self.detail()
        self.assertEqual((db.SaleRequest.get_by_id(request_id).state, self.state()), ("godkand", "tagen"))
        self.assertIn((self.helper.id, None), self.notices("svar"))  # the copy is left: its handler hears (#602)
        self.assertEqual(inbox.news([self.reload(self.queue_item)], self.helper), {})  # and saw it: they opened it
        self.copied()
        self.assertEqual(self.state(), "klar")

    def test_an_item_taken_back_meanwhile_hears_the_answer(self):
        self.second_document()
        self.take()
        request_id = self.from_item().get_json()["id"]
        db.InboxItem.update(state="tagen").where(db.InboxItem.id == self.queue_item.id).execute()
        self.assertEqual(self.refuse(request_id).status_code, 200)
        self.assertEqual(self.state(), "tagen")  # the other document is left
        last = self.reload(self.queue_item).events.order_by(db.InboxEvent.id.desc()).get()
        self.assertEqual((last.kind, last.detail["state"]), (sale_request.ENDED_EVENT, "avvisad"))
        self.assertIn((self.helper.id, None), self.notices("svar"))  # the handler hears the answer

    def test_another_document_to_work_hands_the_item_back(self):
        db.InboxDocument.create(
            item=self.queue_item.id, original_path="inkorg/original/x.jpg", sha256="1".rjust(64, "0"), mime="image/jpeg"
        )
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.assertEqual(self.refuse(request_id).status_code, 200)
        self.assertEqual(self.state(), "tagen")
        self.assertIn((self.helper.id, None), self.notices("svar"))

    def test_no_request_on_another_features_item(self):
        db.InboxItem.update(ref_type="kop").where(db.InboxItem.id == self.queue_item.id).execute()
        self.assertIsNone(self.detail()["documents"][0]["held_elsewhere"])
        self.take()
        response = self.from_item()
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sale_request.NOT_HELD))

    def test_a_mailed_items_sender_is_told(self):
        db.InboxItem.update(
            sender_user=None, sender_address="avsandare@example.invalid", sender_authenticated=True, kind="mail"
        ).where(db.InboxItem.id == self.queue_item.id).execute()
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.assertIsNone(db.SaleRequest.get_by_id(request_id).requested_by_id)
        [(row, _, text)] = self.mails("forsaljning.skickad")
        self.assertEqual(row.recipient_kind, "inbox_sender")
        self.assertNotIn("min-besattning", text)  # no account to open it
        self.assertEqual(self.refuse(request_id).status_code, 200)
        kinds = sorted(r.recipient_kind for r, *_ in self.mails("forsaljning.svar"))
        self.assertEqual(kinds, ["inbox_sender", "member"])
        self.assertEqual(self.state(), "klar")

    def test_settled_by_an_ordinary_sale_the_sender_hears_the_item_is_done(self):
        self.take()
        self.from_item()
        ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        self.detail()
        self.assertEqual(self.mails("inlasning.klar"), [])  # the copy is left (#602)
        self.copied()
        self.assertEqual(self.state(), "klar")
        self.assertEqual(len(self.mails("inlasning.klar")), 1)

    def test_waiting_for_the_seller_is_not_waiting_for_the_sender(self):
        self.take()
        inbox.log_event(self.reload(self.queue_item), self.helper, "fraga", to="avsandaren", text="Vilket datum?")
        self.from_item()
        waiting = inbox._waiting_for_sender([self.reload(self.queue_item)])  # pylint: disable=protected-access
        self.assertEqual(waiting, set())

    def test_the_document_must_be_the_items(self):
        self.take()
        other = self.item(herd=0)
        response = self.from_item(document=other.documents.get().id)
        self.assertEqual(response.status_code, 404, response.get_json())

    def test_a_later_question_owns_the_wait(self):
        self.take()
        request_id = self.from_item().get_json()["id"]
        item = self.reload(self.queue_item)
        inbox.log_event(item, self.helper, "fraga", to="avsandaren", text="Vilket datum?")  # after Arbeta vidare
        self.assertEqual(self.refuse(request_id).status_code, 200)
        self.assertEqual(self.state(), "vantar_uppfodare")  # still waits for the sender
        self.assertIn((self.helper.id, None), self.notices("svar"))

    def test_undo_does_not_bring_back_an_answered_wait(self):
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.as_(self.manager)
        self.second_document()  # left: the answer does not close the item
        token = self.client.post(f"/api/v2/inkorg/{self.queue_item.id}/ta-over").get_json()["undo"]
        self.assertEqual(self.state(), "vantar_uppfodare")
        self.assertEqual(self.answer(request_id, "godkann").status_code, 200)
        self.as_(self.manager)
        self.assertEqual(self.client.post("/api/v2/inkorg/angra", json={"undo": token}).status_code, 409)
        self.assertEqual(self.state(), "tagen")

    def test_two_answered_documents_close_the_item(self):
        (other,) = self.rabbits(self.seller_herd, 1, born=date(2025, 5, 1))
        reading = {"fields": {"individual": {"value": other.number, "source": "läst"}}, "checks": []}
        second = db.InboxDocument.create(
            item=self.queue_item.id,
            original_path="inkorg/original/x.jpg",
            sha256="1".rjust(64, "0"),
            mime="image/jpeg",
            proposal=reading,
        )
        self.take()
        first = self.from_item().get_json()["id"]
        self.assertEqual(self.refuse(first).status_code, 200)
        self.assertEqual(self.state(), "tagen")
        response = self.from_item(document=second.id, number=other.number)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(self.refuse(response.get_json()["id"], "Inte heller.").status_code, 200)
        self.assertEqual(self.state(), "klar")

    def test_a_changed_buyer_is_refused(self):
        self.take()
        response = self.from_item(buyer="G2")
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sale_request.OTHER_BUYER))

    def test_a_request_to_a_former_holder_does_not_hide_the_button(self):
        self.ask()  # the buyer's own request to G2
        later = db.Herd.create(genebank=self.genebanks[0], herd="G4", herd_name="Gotlandsherd4")
        ht_row("TRANSFER", herd=later, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        held = self.detail()["documents"][0]["held_elsewhere"]
        self.assertEqual((held["herd"], held["waiting"]), ("G4", None))

    def test_a_dismissed_document_offers_nothing(self):
        db.InboxDocument.update(done_at=datetime.now(timezone.utc)).where(
            db.InboxDocument.id == self.document_id
        ).execute()
        self.assertIsNone(self.detail()["documents"][0]["held_elsewhere"])

    def test_the_buyers_main_member_gets_one_answer(self):
        main = db.Member.get(db.Member.user == self.owner.id)
        for sender, email, kinds in (
            ({"sender_user": None, "sender_address": "G1@example.invalid", "kind": "mail"}, main.email, ["member"]),
            ({"sender_user": self.owner.id, "sender_address": None, "kind": "upload"}, "", ["user"]),
        ):
            with self.subTest(kinds[0]):
                db.SaleRequest.delete().execute()
                db.MailMessage.delete().execute()
                db.InboxDocument.update(done_at=None).execute()
                db.Member.update(email=email).where(db.Member.id == main.id).execute()
                db.User.update(email="g1-konto@example.invalid").where(db.User.id == self.owner.id).execute()
                db.InboxItem.update(
                    state="tagen", assigned_to=self.helper.id, sender_authenticated=True, **sender
                ).where(db.InboxItem.id == self.queue_item.id).execute()
                request_id = self.from_item().get_json()["id"]
                self.assertEqual(self.refuse(request_id).status_code, 200)
                self.assertEqual([r.recipient_kind for r, *_ in self.mails("forsaljning.svar")], kinds)

    def test_min_besattning_settles_an_ordinary_sale(self):
        self.take()
        request_id = self.from_item().get_json()["id"]
        ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        self.as_(self.owner)
        self.assertEqual(self.client.get(URL, query_string={"herd": "G1"}).status_code, 200)
        self.assertEqual((db.SaleRequest.get_by_id(request_id).state, self.state()), ("godkand", "tagen"))
        self.copied()
        self.assertEqual(self.state(), "klar")

    def second_document(self):
        (other,) = self.rabbits(self.seller_herd, 1, born=date(2025, 5, 1))
        reading = {"fields": {"individual": {"value": other.number, "source": "läst"}}, "checks": []}
        second = db.InboxDocument.create(
            item=self.queue_item.id,
            original_path="inkorg/original/y.jpg",
            sha256="2".rjust(64, "0"),
            mime="image/jpeg",
            proposal=reading,
        )
        return other, second

    def test_answers_in_reverse_order_close_the_item(self):
        other, second = self.second_document()
        self.take()
        first = self.from_item().get_json()["id"]
        db.InboxItem.update(state="tagen").where(db.InboxItem.id == self.queue_item.id).execute()  # Arbeta vidare
        later = self.from_item(document=second.id, number=other.number).get_json()["id"]
        self.assertEqual(self.refuse(later).status_code, 200)
        self.assertEqual(self.state(), "vantar_uppfodare")  # the first still waits (#450)
        self.assertEqual(self.refuse(first, "Inte heller.").status_code, 200)
        self.assertEqual(self.state(), "klar")

    def test_a_saved_certificate_keeps_its_copy_to_make(self):
        db.InboxDocument.update(individual=self.rabbit.id).where(db.InboxDocument.id == self.document_id).execute()
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.assertEqual(self.refuse(request_id).status_code, 200)
        self.assertIsNone(db.InboxDocument.get_by_id(self.document_id).done_at)
        self.assertEqual(self.state(), "tagen")

    def test_a_saved_certificate_sold_keeps_its_copy_to_make(self):
        # 6cac16eb: the answer names every document it ends; a saved one keeps its step (advisor 2026-12-07).
        db.InboxDocument.update(individual=self.rabbit.id).where(db.InboxDocument.id == self.document_id).execute()
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.assertEqual(self.answer(request_id, "godkann").status_code, 200)
        self.assertIsNone(db.InboxDocument.get_by_id(self.document_id).done_at)
        self.assertEqual((self.state(), self.detail()["documents"][0]["status"]), ("tagen", "sparad"))

    def test_a_rabbit_not_in_the_genebank_is_refused(self):
        self.take()
        response = self.from_item(number="G2-9999")
        self.assertEqual((response.status_code, response.get_json()["detail"]), (404, sale_request.NOT_IN_GENEBANK))

    def test_the_answer_drops_the_sale_read_off_the_photo(self):
        document = db.InboxDocument.get_by_id(self.document_id)
        sale = {"buyer": {"name": "Köpare"}}
        db.InboxDocument.update(
            proposal={**document.proposal, "sale": sale}, interpretation={inbox.SALE_READING: sale}
        ).where(db.InboxDocument.id == self.document_id).execute()
        self.take()
        request_id = self.from_item().get_json()["id"]
        inbox.log_event(self.reload(self.queue_item), self.helper, "fraga", to="avsandaren", text="Vilket datum?")
        self.assertEqual(self.refuse(request_id).status_code, 200)
        self.assertEqual(self.state(), "vantar_uppfodare")  # open: closing would drop it anyway
        document = db.InboxDocument.get_by_id(self.document_id)
        self.assertNotIn("sale", document.proposal)
        self.assertNotIn(inbox.SALE_READING, document.interpretation)
        since = datetime.now(timezone.utc) - timedelta(minutes=1)
        self.assertTrue(inbox.sale_ended_since(self.queue_item.id, self.document_id, since))

    def test_without_a_handler_the_managers_hear_the_answer(self):
        self.take()
        request_id = self.from_item().get_json()["id"]
        db.InboxItem.update(state="hos_genbanksansvarig", assigned_to=None).where(
            db.InboxItem.id == self.queue_item.id
        ).execute()
        self.assertEqual(self.answer(request_id, "godkann").status_code, 200)  # the seller's answer
        self.assertEqual(self.state(), "hos_genbanksansvarig")
        self.assertIn((self.manager.id, None), self.notices("svar"))

    def test_a_rabbit_sold_outside_the_genebank_goes_to_genbanksansvarig(self):
        outside = db.Herd.create(genebank=self.gotland, herd="GX1", herd_name="Utanför")
        ht_row("TRANSFER", herd=outside, individual=self.rabbit, herd_tracking_date=date(2026, 1, 10))
        self.take()
        response = self.from_item(seller="GX1")
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertTrue(response.get_json()["escalated"])
        self.assertEqual(self.state(), "vantar_uppfodare")
        [(_, subject, text)] = self.mails("forsaljning.skickad")
        self.assertEqual(subject, f"Genbanksansvarig tar hand om försäljningen av {self.rabbit.number}")
        self.assertIn("registrerad i Stamboken som såld utanför genbanken", text)
        self.assertNotIn("GX1", text)  # the register's code, not the member's words
        escalation = db.InboxItem.get(db.InboxItem.ref_type == sale_request.KIND)
        response = self.answer(response.get_json()["id"], "godkann", user=self.manager)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual((self.state(), self.reload(escalation).state, self.holder()), ("tagen", "klar", "G1"))
        self.copied()
        self.assertEqual(self.state(), "klar")

    def test_the_sender_is_not_told_why_the_seller_cannot_be_asked(self):
        db.Member.update(email=None).where(db.Member.membership == self.seller_herd.membership_id).execute()
        self.take()
        self.assertTrue(self.from_item().get_json()["escalated"])
        [(_, _, text)] = self.mails("forsaljning.skickad")
        self.assertIn("G2 kan inte få frågan i Stamboken, så genbanksansvarig avgör försäljningen till G1.", text)
        for detail in ("e-post", "medlemskap"):  # the seller's membership is not the sender's business
            self.assertNotIn(detail, text)

    def test_the_handler_closes_an_item_whose_documents_an_answer_made_done(self):
        self.digital()
        self.take()
        request_id = self.from_item().get_json()["id"]
        db.InboxItem.update(state="vantar_foralder").where(db.InboxItem.id == self.queue_item.id).execute()
        self.answer(request_id, "godkann")  # the item waited for something else: its handler hears
        self.assertEqual(self.state(), "vantar_foralder")
        inbox.take(self.reload(self.queue_item), self.helper, over=False)  # Arbeta vidare
        db.InboxItem.update(ref_type="sale_proposal").where(db.InboxItem.id == self.queue_item.id).execute()
        with self.assertRaises(inbox.InboxError):  # another feature's item closes by its own decision
            inbox.change_state(self.reload(self.queue_item), self.helper, "klar")
        db.InboxItem.update(ref_type=None).where(db.InboxItem.id == self.queue_item.id).execute()
        inbox.change_state(self.reload(self.queue_item), self.helper, "klar")
        self.assertEqual(self.state(), "klar")
        # the answer's mail told the sender: closing by hand tells no more, as close_if_done (#599)
        self.assertEqual(self.mails("inlasning.klar"), [])

    def test_a_form_without_the_buyer_or_the_rabbit_is_refused(self):
        self.take()
        self.as_(self.helper)
        full = {"document": self.document_id, "number": self.rabbit.number, "sale_date": "2026-06-01", "seller": "G2"}
        for missing, field in (("buyer", "herd"), ("number", "document")):
            with self.subTest(missing):
                body = {**full, "buyer": "G1"}
                del body[missing]
                response = self.client.post(f"/api/v2/inkorg/{self.queue_item.id}/forsaljningsbegaran", json=body)
                self.assertEqual((response.status_code, response.get_json()["field"]), (400, field))

    def test_a_member_whose_account_is_closed_gets_no_link(self):
        member = db.Member.get(db.Member.user == self.owner.id)
        db.InboxItem.update(sender_user=None, member=member.id).where(db.InboxItem.id == self.queue_item.id).execute()
        db.User.update(is_active=False).where(db.User.id == self.owner.id).execute()
        self.take()
        self.assertEqual(self.from_item().status_code, 201)
        [(_, _, text)] = self.mails("forsaljning.skickad")
        self.assertNotIn("min-besattning", text)

    def outside(self):
        outside = db.Herd.create(genebank=self.gotland, herd="GX1", herd_name="Utanför")
        ht_row("TRANSFER", herd=outside, individual=self.rabbit, herd_tracking_date=date(2026, 1, 10))

    def test_genbanksansvarig_registers_a_sale_nobody_could_be_asked_about(self):
        # #450: the request would go to genbanksansvarig, who has the item: the sale is registered at once.
        self.digital()  # a paper one's copy is left (#602, test_inbox_kopare)
        self.outside()
        inbox.take(self.reload(self.queue_item), self.manager, over=False)
        self.assertTrue(self.detail(self.manager)["documents"][0]["held_elsewhere"]["decides"])
        response = self.from_item(seller="GX1", user=self.manager, decide=True)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["state"], "godkand")  # the form shows it registered, not waiting
        request = db.SaleRequest.get_by_id(response.get_json()["id"])
        self.assertEqual((request.state, request.decided_by_id, self.holder()), ("godkand", self.manager.id, "G1"))
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.ref_type == sale_request.KIND).exists())
        self.assertEqual(self.state(), "klar")  # its only certificate is done
        [(_, subject, text)] = self.mails("forsaljning.svar")  # the sender is G1's main member: one mail
        self.assertIn("är registrerad i din besättning", subject)
        self.assertIn("Genbanksansvarig har registrerat försäljningen.", text)
        self.assertNotIn("godkänt", text)  # #479: nothing was asked
        self.assertEqual(self.mails("forsaljning.skickad"), [])
        [document] = self.detail(self.manager)["documents"]
        self.assertEqual((document["status"], document["sale_ended"]), ("avfardad", "godkand"))
        ended = self.reload(self.queue_item).events.where(db.InboxEvent.kind == inbox.SALE_REQUEST_ENDED).get()
        self.assertEqual(ended.detail["note"], sale_request.DIRECT)  # what happened (Jonas 2026-12-08)
        self.assertTrue(ended.detail["direct"])
        traced = db.InboxOperation.get(db.InboxOperation.document == self.document_id)  # "inlagd från foto av"
        self.assertEqual(traced.user_id, self.manager.id)
        self.assertTrue(inbox.saved_items().where(db.InboxDocument.item == self.queue_item.id).exists())  # kept

    def test_a_direct_registration_tells_the_sender_the_same(self):
        # #479: a sender who is not the buyer's main member gets a mail of their own.
        self.digital()
        self.outside()
        db.InboxItem.update(
            sender_user=None, sender_address="avsandare@example.invalid", sender_authenticated=True, kind="mail"
        ).where(db.InboxItem.id == self.queue_item.id).execute()
        inbox.take(self.reload(self.queue_item), self.manager, over=False)
        self.assertEqual(self.from_item(seller="GX1", user=self.manager, decide=True).status_code, 201)
        mails = self.mails("forsaljning.svar")
        self.assertEqual(sorted(row.recipient_kind for row, *_ in mails), ["inbox_sender", "member"])
        for _, _, text in mails:
            self.assertIn("Genbanksansvarig har registrerat försäljningen.", text)
            self.assertNotIn("godkänt", text)
        self.void(db.HerdTracking.id == db.SaleRequest.get().herd_tracking_id)  # undone before the mails went
        self.assertEqual(self.mails("forsaljning.svar"), [])  # neither recipient is told of it

    def test_a_direct_registration_tells_the_seller_in_stamboken(self):
        # Jonas 2026-12-07 (2B): a seller with an account but no address hears it too.
        db.Member.update(email=None).where(db.Member.membership == self.seller_herd.membership_id).execute()
        inbox.take(self.reload(self.queue_item), self.manager, over=False)
        response = self.from_item(user=self.manager, decide=True)
        self.assertEqual((response.status_code, response.get_json()["state"]), (201, "godkand"), response.get_json())
        self.assertEqual(self.notices("forsaljning_registrerad"), [(self.seller.id, self.rabbit.id)])
        self.as_(self.seller)
        notices = self.client.get("/api/v2/inkorg/notiser").get_json()["notices"]
        [notice] = [n for n in notices if n["kind"] == "forsaljning_registrerad"]
        self.assertEqual(notice["individual_number"], self.rabbit.number)  # the seller sees which rabbit

    def test_the_handler_takes_back_a_request_from_the_item(self):
        # Jonas 2026-12-07 (1C): one sent by mistake goes, and the certificate may ask again.
        other, _ = self.second_document()
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.assertTrue(self.detail()["documents"][0]["held_elsewhere"]["waiting"]["from_item"])
        self.assertEqual(self.notices("forsaljning_begard"), [(self.seller.id, self.rabbit.id)])  # asked
        url = f"/api/v2/inkorg/{self.queue_item.id}/forsaljningsbegaran/{request_id}/dra-tillbaka"
        self.as_(self.manager)  # not its handler
        self.assertEqual(self.client.post(url).status_code, 409)
        self.as_(self.helper)
        response = self.client.post(url)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual((db.SaleRequest.get_by_id(request_id).state, self.state()), ("atertagen", "tagen"))
        self.assertEqual(self.notices("svar"), [])  # nobody is told, the handler least of all
        self.assertEqual(self.notices("forsaljning_begard"), [])  # nor asked any longer (Jonas 2026-12-08)
        self.assertIsNone(inbox.bound_rabbit(db.InboxDocument.get_by_id(self.document_id)))
        self.assertEqual(self.client.post(url).get_json()["detail"], sale_request.DECIDED)
        self.assertEqual(self.from_item(number=other.number).status_code, 201)  # the right rabbit now

    def test_taking_back_an_escalated_request_closes_its_escalation(self):
        # Opus 2026-12-07: the request at genbanksansvarig goes too, and its item closes.
        db.Member.update(email=None).where(db.Member.membership == self.seller_herd.membership_id).execute()
        self.take()
        request_id = self.from_item().get_json()["id"]
        escalation = db.InboxItem.get(db.InboxItem.ref_type == sale_request.KIND)
        url = f"/api/v2/inkorg/{self.queue_item.id}/forsaljningsbegaran/{request_id}/dra-tillbaka"
        self.as_(self.helper)
        self.assertEqual(self.client.post(url).status_code, 200)
        self.assertEqual(db.InboxItem.get_by_id(escalation.id).state, "klar")

    def test_an_inactive_seller_is_not_told(self):
        # Opus 2026-12-07: an inactive membership has no herd rights; the notice's link would not open.
        db.Membership.update(membership_status="inactive").where(
            db.Membership.id == self.seller_herd.membership_id
        ).execute()
        inbox.take(self.reload(self.queue_item), self.manager, over=False)
        self.assertEqual(self.from_item(user=self.manager, decide=True).status_code, 201)
        self.assertEqual(self.notices("forsaljning_registrerad"), [])

    def test_a_seller_mailed_hears_the_handler_took_it_back(self):
        # Jonas 2026-12-09: as when the buyer takes it back.
        self.take()
        request_id = self.from_item().get_json()["id"]
        db.MailMessage.update(status="logged").where(db.MailMessage.kind == "forsaljning.begaran").execute()
        url = f"/api/v2/inkorg/{self.queue_item.id}/forsaljningsbegaran/{request_id}/dra-tillbaka"
        self.as_(self.helper)
        self.assertEqual(self.client.post(url).status_code, 200)
        self.withdrawn_told()

    def test_a_request_of_another_genebank_is_not_taken_back(self):
        # Codex 2026-12-07: the item moved to Mellerud after its request; a Mellerud helper may not take it back.
        self.take()
        request_id = self.from_item().get_json()["id"]
        mellerud = self.user("mhjalp", ("helper", self.genebanks[1].id))
        db.InboxItem.update(genebank=self.genebanks[1].id, assigned_to=mellerud.id, state="tagen").where(
            db.InboxItem.id == self.queue_item.id
        ).execute()
        self.as_(mellerud)
        url = f"/api/v2/inkorg/{self.queue_item.id}/forsaljningsbegaran/{request_id}/dra-tillbaka"
        self.assertEqual(self.client.post(url).status_code, 403)
        self.assertEqual(db.SaleRequest.get_by_id(request_id).state, "vantar")

    def test_only_genbanksansvarig_registers_and_only_when_nobody_can_be_asked(self):
        inbox.take(self.reload(self.queue_item), self.manager, over=False)
        self.assertFalse(self.detail(self.manager)["documents"][0]["held_elsewhere"]["decides"])  # G2 can answer
        response = self.from_item(user=self.manager, decide=True)
        self.assertEqual(response.status_code, 409, response.get_json())
        self.outside()
        inbox.release(self.reload(self.queue_item), self.manager)
        self.take()  # a helper: the request goes to genbanksansvarig, as before
        self.assertFalse(self.detail()["documents"][0]["held_elsewhere"]["decides"])
        self.assertEqual(self.from_item(seller="GX1", decide=True).status_code, 403)
        self.assertFalse(db.SaleRequest.select().exists())
        response = self.from_item(seller="GX1")
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertTrue(response.get_json()["escalated"])

    def test_the_item_answers_its_escalated_request_for_genbanksansvarig(self):
        self.outside()
        self.take()
        request_id = self.from_item(seller="GX1").get_json()["id"]
        waiting = self.detail()["documents"][0]["held_elsewhere"]["waiting"]
        self.assertEqual((waiting["id"], waiting["escalated"], waiting["request"]), (request_id, True, None))
        waiting = self.detail(self.manager)["documents"][0]["held_elsewhere"]["waiting"]
        self.assertEqual((waiting["request"]["id"], waiting["request"]["seller"]), (request_id, "GX1"))
        self.assertIsNone(waiting["item"])

    def test_another_items_escalated_request_is_answered_on_its_own(self):
        # Codex 2026-12-06: the buyer's own request (Min besättning) ends no document here; its escalation answers it.
        self.outside()
        self.assertEqual(self.ask(seller="GX1").status_code, 201)
        escalation = db.InboxItem.get(db.InboxItem.ref_type == sale_request.KIND)
        inbox.take(self.reload(self.queue_item), self.manager, over=False)
        waiting = self.detail(self.manager)["documents"][0]["held_elsewhere"]["waiting"]
        self.assertEqual((waiting["escalated"], waiting["request"], waiting["item"]), (True, None, escalation.id))

    def test_a_request_left_waiting_keeps_the_item_open(self):
        # Codex 2026-12-06: a saved certificate's request waits; the last certificate registered directly leaves the
        # item with its handler until the answer.
        other, second = self.second_document()
        outside = db.Herd.create(genebank=self.gotland, herd="GX1", herd_name="Utanför")
        ht_row("TRANSFER", herd=outside, individual=other, herd_tracking_date=date(2026, 1, 10))
        inbox.take(self.reload(self.queue_item), self.manager, over=False)
        first = self.from_item(user=self.manager).get_json()["id"]
        db.InboxDocument.update(individual=self.rabbit.id, done_at=datetime.now(timezone.utc)).where(
            db.InboxDocument.id == self.document_id
        ).execute()  # saved, and its copy made
        db.InboxItem.update(state="tagen").where(db.InboxItem.id == self.queue_item.id).execute()  # Arbeta vidare
        response = self.from_item(document=second.id, number=other.number, seller="GX1", user=self.manager, decide=True)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(self.state(), "tagen")
        self.assertEqual(self.refuse(first).status_code, 200)
        self.assertEqual(self.state(), "tagen")  # the second's copy is left (#602)
        self.copied(second.id)
        self.assertEqual(self.state(), "klar")

    def test_the_handler_asks_for_the_next_certificate_while_the_item_waits(self):
        other, second = self.second_document()
        self.take()
        first = self.from_item().get_json()["id"]
        self.assertEqual(self.state(), "vantar_uppfodare")
        self.assertTrue(self.detail()["waits_for_sales"])
        response = self.from_item(document=second.id, number=other.number)
        self.assertEqual(response.status_code, 201, response.get_json())
        later = response.get_json()["id"]
        self.assertEqual(self.refuse(first).status_code, 200)
        self.assertEqual(self.state(), "vantar_uppfodare")  # it waits for the other
        self.assertEqual(self.answer(later, "godkann").status_code, 200)
        self.assertEqual(self.state(), "tagen")  # the second's copy is left (#602)
        self.copied(second.id)
        self.assertEqual(self.state(), "klar")

    def test_a_question_waited_for_stops_new_requests(self):
        other, second = self.second_document()
        self.take()
        self.from_item()
        inbox.log_event(self.reload(self.queue_item), self.helper, "fraga", to="avsandaren", text="Vilken kanin?")
        self.assertFalse(self.detail()["waits_for_sales"])
        self.assertEqual(self.from_item(document=second.id, number=other.number).status_code, 409)

    def test_the_item_lists_what_stamboken_mailed_about_it(self):
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.assertEqual(self.answer(request_id, "godkann").status_code, 200)
        mails = self.detail()["mails"]
        self.assertEqual(
            [(m["kind"], m["to"], m["sale"]) for m in mails],
            [("forsaljning.skickad", "sender", "godkand"), ("forsaljning.svar", "buyer", "godkand")],
        )  # not the seller's request
        self.assertEqual(set(mails[0]), {"kind", "at", "status", "to", "sale", "event"})  # never to whom
        [document] = self.detail()["documents"]
        self.assertEqual(document["status"], "sparad")  # the copy is left (#602)
        self.copied()
        self.assertEqual(self.mails("inlasning.klar"), [])  # forsaljning.svar told the sender: one mail

    def direct_with_another_left(self):
        """The first certificate's rabbit held in GX1 and registered directly; the second keeps the item open."""
        other, second = self.second_document()
        self.outside()
        inbox.take(self.reload(self.queue_item), self.manager, over=False)
        response = self.from_item(seller="GX1", user=self.manager, decide=True)
        self.assertEqual(response.status_code, 201, response.get_json())
        return other, second

    def test_an_approved_request_for_an_undone_registration_is_forgotten(self):  # #803
        self.digital()
        self.direct_with_another_left()
        document = db.InboxDocument.get_by_id(self.document_id)
        self.assertTrue(inbox.sold_through_request(document))
        db.Individual.update(voided=True).where(db.Individual.id == self.rabbit.id).execute()  # as the undo leaves it
        self.assertFalse(inbox.sold_through_request(document))

    def test_masking_the_last_copy_waits_for_the_seller(self):
        # Codex 2026-12-06, round 2: a document done some other way (a copy confirmed) closes nothing while a
        # request from the item waits.
        other, second = self.second_document()
        inbox.take(self.reload(self.queue_item), self.manager, over=False)
        db.InboxDocument.update(individual=other.id).where(db.InboxDocument.id == second.id).execute()  # saved
        first = self.from_item(document=second.id, number=other.number, user=self.manager).get_json()["id"]
        db.InboxItem.update(state="tagen").where(db.InboxItem.id == self.queue_item.id).execute()  # Arbeta vidare
        db.InboxDocument.update(done_at=datetime.now(timezone.utc)).execute()  # both done: one dismissed, one masked
        inbox.close_if_done(self.reload(self.queue_item), self.manager)
        self.assertEqual(self.state(), "tagen")
        self.assertEqual(self.mails("inlasning.klar"), [])
        self.as_(self.manager)  # nor by hand (Opus 2026-12-06, round 2), as Skräp or Dubblett either (Codex, round 3)
        for state in ("klar", "skrap", "dubblett"):
            body = {"state": state, "duplicate_of": self.queue_item.id + 1}
            response = self.client.post(f"/api/v2/inkorg/{self.queue_item.id}/lage", json=body)
            self.assertEqual((response.status_code, response.get_json()["detail"]), (409, inbox.SALES_WAITING), state)
        self.assertEqual(self.refuse(first).status_code, 200)
        self.assertEqual(self.state(), "klar")

    def test_a_document_whose_sale_was_approved_stays_done(self):
        # Codex 2026-12-06, round 2: reopened, it could have sold another rabbit on the same certificate.
        self.digital()  # a paper one is the rabbit's: test_inbox_kopare
        other, _ = self.direct_with_another_left()
        self.as_(self.manager)
        url = f"/api/v2/inkorg/{self.queue_item.id}/dokument/{self.document_id}"
        self.assertEqual(self.client.patch(url, json={"dismissed": False}).status_code, 200)
        self.assertIsNotNone(db.InboxDocument.get_by_id(self.document_id).done_at)
        self.assertEqual(self.detail(self.manager)["documents"][0]["sale_ended"], "godkand")  # still says so
        self.assertIsNone(self.detail(self.manager)["documents"][0]["held_elsewhere"])
        self.assertEqual(self.from_item(user=self.manager, number=other.number).status_code, 409)

    def test_a_certificate_dismissed_while_its_request_waits_keeps_the_sale(self):
        # Codex 2026-12-06, round 3: the approval named no document, so Ångra avfärda let it sell another rabbit.
        other, _ = self.second_document()  # left: the item stays open
        self.take()
        request_id = self.from_item().get_json()["id"]
        url = f"/api/v2/inkorg/{self.queue_item.id}/dokument/{self.document_id}"
        self.assertEqual(self.client.patch(url, json={"dismissed": True}).status_code, 200)
        self.assertEqual(self.answer(request_id, "godkann").status_code, 200)
        self.as_(self.helper)
        self.assertEqual(self.client.patch(url, json={"dismissed": False}).status_code, 200)
        document = db.InboxDocument.get_by_id(self.document_id)
        self.assertIsNotNone(document.done_at)
        self.assertIsNotNone(document.seller_member_id)
        self.assertEqual(self.detail()["documents"][0]["sale_ended"], "godkand")
        self.assertEqual(self.from_item(number=other.number).status_code, 409)

    def test_a_certificate_opened_again_before_the_guard_sells_nothing_more(self):
        # Codex 2026-12-06, round 3: v2.32.0's Ångra avfärda cleared done_at after an approval.
        other, _ = self.direct_with_another_left()
        db.InboxDocument.update(done_at=None).where(db.InboxDocument.id == self.document_id).execute()
        for event in db.InboxEvent.select().where(db.InboxEvent.kind == inbox.SALE_REQUEST_ENDED):
            event.detail = {k: v for k, v in event.detail.items() if k != "document"}  # as v2.32.0 wrote some
            event.save()
        self.assertEqual(self.from_item(user=self.manager, number=other.number).status_code, 409)

    def test_one_certificate_carries_one_sale(self):
        # Codex 2026-12-07, round 4: a saved certificate sold by its request, or by the sale panel, sells no more.
        db.InboxDocument.update(individual=self.rabbit.id).where(db.InboxDocument.id == self.document_id).execute()
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.assertEqual(self.answer(request_id, "godkann").status_code, 200)
        self.as_(self.helper)
        url = f"/api/v2/inkorg/{self.queue_item.id}/dokument/{self.document_id}/overlat"
        body = {"individual": self.rabbit.number, "herd": self.seller_herd.herd, "date": "2026-06-02"}
        response = self.client.post(url, json=body)
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, inbox.SOLD_THROUGH))
        sale = db.SaleRequest.get_by_id(request_id).herd_tracking_id  # and the other way round
        db.SaleRequest.update(state="avvisad").execute()
        db.InboxDocument.update(herd_tracking_id=sale).where(db.InboxDocument.id == self.document_id).execute()
        response = self.from_item()
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sale_request.NOT_HELD))

    def test_a_waiting_request_binds_its_certificate(self):
        # Codex 2026-12-07, round 5: while it waited, Överlåt sold another rabbit through the same certificate.
        other, _ = self.second_document()
        self.take()
        request_id = self.from_item().get_json()["id"]
        db.InboxItem.update(state="tagen").where(db.InboxItem.id == self.queue_item.id).execute()  # Arbeta vidare
        self.as_(self.helper)
        url = f"/api/v2/inkorg/{self.queue_item.id}/dokument/{self.document_id}/overlat"
        body = {"individual": other.number, "herd": self.buyer_herd.herd, "date": "2026-06-02"}
        response = self.client.post(url, json=body)
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertIn(self.rabbit.number, response.get_json()["detail"])
        db.Herd.create(genebank=self.gotland, herd="G3", herd_name="Tredje")  # nor another buyer (final round)
        response = self.client.post(url, json={**body, "individual": self.rabbit.number, "herd": "G3"})
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, inbox.WAITING_ELSEWHERE))
        self.assertEqual(self.refuse(request_id).status_code, 200)
        self.assertIsNone(inbox.bound_rabbit(db.InboxDocument.get_by_id(self.document_id)))  # the no lets it go

    def test_a_sale_to_the_requests_buyer_settles_it(self):
        # Opus 2026-12-07, final round: Överlåt to the request's own buyer still works, and the listing approves it.
        self.take()
        request_id = self.from_item().get_json()["id"]
        db.InboxItem.update(state="tagen").where(db.InboxItem.id == self.queue_item.id).execute()  # Arbeta vidare
        self.as_(self.helper)
        url = f"/api/v2/inkorg/{self.queue_item.id}/dokument/{self.document_id}/overlat"
        body = {"individual": self.rabbit.number, "herd": self.buyer_herd.herd, "date": "2026-06-02"}
        response = self.client.post(url, json=body)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.as_(self.owner)
        self.assertEqual(self.client.get(URL, query_string={"herd": "G1"}).status_code, 200)  # Min besättning
        self.assertEqual(db.SaleRequest.get_by_id(request_id).state, "godkand")

    def test_an_approved_certificate_saves_no_other_rabbit(self):
        # Codex 2026-12-07, round 5: opened again by v2.32.0, it could register a new rabbit.
        self.direct_with_another_left()
        db.InboxDocument.update(done_at=None).where(db.InboxDocument.id == self.document_id).execute()
        with self.assertRaises(inbox.InboxError) as raised:
            inbox.require_same_rabbit(db.InboxDocument.get_by_id(self.document_id))  # a new rabbit (ny_kanin)
        self.assertEqual(raised.exception.status, 409)

    def test_an_approved_certificate_names_the_seller_and_the_buyer(self):
        # Codex 2026-12-06, round 2: erasing either finds the photo (inbox_purge), as for a sale saved on it.
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.assertEqual(self.answer(request_id, "godkann").status_code, 200)
        document = db.InboxDocument.get_by_id(self.document_id)
        seller = db.Member.get(db.Member.membership == self.seller_herd.membership_id)
        buyer = db.Member.get(db.Member.user == self.owner.id)
        self.assertEqual((document.seller_member_id, document.buyer_member_id), (seller.id, buyer.id))
        with db.DB_PROXY.atomic():  # the seller, who sent nothing, is erased: the photo naming them goes
            paths = inbox_purge.erase_person_from_inbox(seller)
        self.assertIn(document.original_path, paths)
        self.assertIsNone(db.InboxDocument.get_by_id(self.document_id).original_path)

    def test_a_document_dismissed_by_hand_since_is_not_the_sales(self):
        # Opus 2026-12-06: reopened, then dismissed by hand, it shows "Avfärdat" again.
        self.second_document()  # left: the item goes back to its handler
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.assertEqual(self.refuse(request_id).status_code, 200)
        self.assertEqual((self.detail()["documents"][0]["sale_ended"], self.state()), ("avvisad", "tagen"))
        for dismissed in (False, True):
            url = f"/api/v2/inkorg/{self.queue_item.id}/dokument/{self.document_id}"
            response = self.client.patch(url, json={"dismissed": dismissed})
            self.assertEqual(response.status_code, 200, response.get_json())
        document = self.detail()["documents"][0]
        self.assertEqual((document["status"], document["sale_ended"]), ("avfardad", None))

    def test_a_differing_row_not_kept_sends_no_request(self):
        """#617: the name typed is not the rabbit's, and the handler has not said which stands."""
        self.take()
        resp = self.from_item(compared={"name": "Annat"}, registry_kept={})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("Raden Namn skiljer från Stamboken", resp.get_json()["detail"])
        self.assertEqual(db.SaleRequest.select().count(), 0)
        for bad in ({"compared": {"nope": "x"}}, {"compared": {"name": "A"}, "registry_kept": {"nope": "x"}}):
            self.assertEqual(self.from_item(**bad).status_code, 400)

    def test_the_rabbit_found_is_the_one_compared_whatever_text_names_it(self):
        """#617: a certificate number or another spelling of the number names the same rabbit as the server found."""
        self.take()
        db.Individual.update(digital_certificate=100533).where(db.Individual.id == self.rabbit.id).execute()
        for text in ("100533", self.rabbit.number.replace("-", " ").lower()):
            with self.subTest(text):
                resp = self.from_item(number=text, compared={"name": "Annat"}, registry_kept={})
                self.assertEqual(resp.status_code, 409, resp.get_json())
                self.assertIn("Raden Namn skiljer från Stamboken", resp.get_json()["detail"])
        self.assertEqual(db.SaleRequest.select().count(), 0)

    def test_a_kept_row_sends_it_and_is_recorded(self):
        self.take()
        resp = self.from_item(compared={"name": "Annat"}, registry_kept={"name": "Kanel"})
        self.assertEqual(resp.status_code, 201, resp.get_json())
        event = db.InboxEvent.get(db.InboxEvent.kind == sale_request.SENT, db.InboxEvent.item == self.queue_item.id)
        self.assertEqual(event.detail["registry_kept"], ["name"])

    def test_a_paper_said_to_be_wrong_is_recorded_on_the_sale(self):
        """#813: which row, and what the paper says there; nothing changes in Stamboken."""
        self.take()
        answer = {"compared": {"name": "Annat"}, "registry_kept": {"name": "Kanel"}}
        for bad in ("name", ["sex"], [5]):
            with self.subTest(bad):
                self.assertEqual(self.from_item(**answer, paper_wrong=bad).status_code, 400)
        empty = self.from_item(compared={"name": "Kanel"}, registry_kept={"name": "Kanel"}, paper_wrong=["name"])
        self.assertEqual(empty.status_code, 201, empty.get_json())  # it no longer differs: nothing to say of the paper
        event = db.InboxEvent.get(db.InboxEvent.kind == sale_request.SENT)
        self.assertNotIn("paper_wrong", event.detail)

    def test_a_wrong_paper_is_saved_before_its_sale(self):  # #870, Codex 2026-12-31
        """A sale never says that the certificate is wrong: saved as one, its number and what differs are kept."""
        self.take()
        answer = {"compared": {"name": "Annat"}, "registry_kept": {"name": "Kanel"}, "paper_wrong": ["name"]}
        for signed in (False, True):
            with self.subTest(signed=signed):
                refused = self.from_item(signed=signed, **answer)
                self.assertEqual(refused.status_code, 409, refused.get_json())
                self.assertIn("spara intyget först", refused.get_json()["detail"])
        self.assertEqual(db.SaleRequest.select().count(), 0)
        path = f"/api/v2/inkorg/{self.queue_item.id}/dokument/{self.document_id}"
        body = {"action": "pappersintyg", "individual": self.rabbit.number, "paper_number": self.rabbit.number}
        body |= {"paper_certificate": self.rabbit.certificate, "compared_rabbit": self.rabbit.id, **answer}
        saved = self.client.post(f"{path}/spara", json=body)
        self.assertEqual(saved.status_code, 200, saved.get_json())
        sold = self.from_item(signed=True)
        self.assertEqual(sold.status_code, 201, sold.get_json())
        rabbit = db.Individual.get_by_id(self.rabbit.id)
        self.assertEqual((rabbit.current_herd.id, rabbit.name), (self.queue_item.herd_id, "Kanel"))
        self.assertEqual(wrong_certificate.warning(rabbit), "vantar")
        [document] = self.detail()["documents"]
        self.assertEqual(document["paper_waits"]["says"], {"name": "Annat"})
        self.assertEqual(document["paper_waits"]["holder"], rabbit.origin_herd.herd)  # its breeder's to correct, sold
        self.assertEqual(db.InboxItem.get_by_id(self.queue_item.id).state, "tagen")
        other = db.InboxDocument(id=-1)
        # and the corrected one has the same number
        self.assertIsNotNone(wrong_certificate.other_paper(other, rabbit, "9999"))
        self.assertIsNone(wrong_certificate.other_paper(other, rabbit, self.rabbit.certificate))

    def test_an_older_tab_does_not_say_that_a_saved_paper_is_wrong(self):  # #870, Codex 2026-12-31
        """Masked and marked in another tab: its copy would stay on the rabbit."""
        self.take()
        db.InboxDocument.update(
            individual=self.rabbit.id,
            public_path="inkorg/kopia/test.jpg",
            done_at=inbox.now(),
            verified_at=inbox.now(),
            verified_by=self.helper.id,
            saved_certificate=self.rabbit.certificate,
            saved_number=self.rabbit.number,
        ).where(db.InboxDocument.id == self.document_id).execute()
        answer = {"compared": {"name": "Annat"}, "registry_kept": {"name": "Kanel"}}
        refused = self.from_item(**answer, paper_wrong=["name"])
        self.assertEqual(refused.status_code, 409, refused.get_json())
        self.assertIsNotNone(inbox.checked_at(db.Individual.get_by_id(self.rabbit.id)))
        self.assertEqual(self.from_item(**answer).status_code, 201)  # misread: it keeps its mark
        self.assertIsNotNone(inbox.checked_at(db.Individual.get_by_id(self.rabbit.id)))

    # #734: the seller signed the sale on the paper certificate, so any handler registers it and nobody is asked.

    def signed_by(self, user, **extra):
        inbox.take(self.reload(self.queue_item), user, over=False)
        return self.from_item(user=user, signed=True, **extra)

    def refused_signed(self, status, detail, **extra):
        response = self.from_item(signed=True, **extra)
        self.assertEqual((response.status_code, response.get_json()["detail"]), (status, detail))
        self.assertEqual(db.SaleRequest.select().where(db.SaleRequest.state == "godkand").count(), 0)

    def test_a_signed_sale_is_registered_without_asking_the_seller(self):
        for name in ("helper", "manager"):
            with self.subTest(name):
                user = getattr(self, name)
                response = self.signed_by(user)
                self.assertEqual(response.status_code, 201, response.get_json())
                self.assertEqual(response.get_json()["state"], "godkand")
                self.assertEqual(self.holder(), "G1")
                request = db.SaleRequest.get_by_id(response.get_json()["id"])
                self.assertEqual((request.decided_by_id, request.sale_date), (user.id, date(2026, 6, 1)))
                self.assertEqual((self.mails("forsaljning.begaran"), self.notices("forsaljning_begard")), ([], []))
                # what the handler said is in the history
                events = {e.kind: e.detail for e in self.reload(self.queue_item).events}
                self.assertEqual((events["forsaljning"]["direct"], events["forsaljning"]["signed"]), (True, True))
                self.assertEqual(events["forsaljning_slut"]["note"], sale_request.SIGNED)
                # the photo is the rabbit's and its copy is left; the paper is the proof, so none is missing
                item = self.reload(self.queue_item)
                document = db.InboxDocument.get_by_id(self.document_id)
                self.assertEqual((item.state, item.missing_proof), ("tagen", False))
                self.assertEqual((document.individual_id, document.done_at), (self.rabbit.id, None))
                self.copied()
                self.assertEqual(self.state(), "klar")
                self.assertEqual(self.mails("inlasning.klar"), [])  # the sale's own mail told the sender
                self.tearDown()
                self.setUp()

    def test_a_signed_sale_names_nobody_who_did_not_register_it(self):
        self.assertEqual(self.signed_by(self.helper).status_code, 201)
        [(_, subject, text)] = self.mails("forsaljning.svar")
        self.assertEqual(subject, f"{self.rabbit.number} är registrerad i din besättning")
        self.assertIn("Säljaren har undertecknat försäljningen på intyget, och nu är den registrerad.", text)
        [(row, subject, seller)] = self.mails("forsaljning.avgjord")
        self.assertEqual((row.recipient_kind, row.herd_id), ("member", self.seller_herd.id))
        self.assertEqual(subject, f"Försäljningen av {self.rabbit.number} är registrerad")
        self.assertIn("är registrerad som såld från G2 till G1. Säljdatum: 1 juni 2026.", seller)
        for mail_text in (text, seller):
            self.assertNotIn("enbanksansvarig", mail_text)
            self.assertNotIn("godkänt", mail_text)
        self.assertNotIn("kunde inte få frågan", seller)
        told = {self.seller: "En kanin från din besättning är registrerad som såld", self.owner: None}
        told[self.owner] = "Försäljningen är registrerad"
        for user, notice in told.items():
            self.as_(user)
            notices = self.client.get("/api/v2/inkorg/notiser").get_json()["notices"]
            self.assertEqual([n["text"] for n in notices], [notice])

    def test_a_reachable_seller_is_asked_unless_the_signature_is_given(self):
        for user in (self.helper, self.manager):
            with self.subTest(user.username):
                inbox.take(self.reload(self.queue_item), user, over=True)
                for signed in ({}, {"signed": False}, {"signed": "ja"}):
                    response = self.from_item(user=user, decide=True, **signed)
                    self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sale_request.ASKABLE))
        self.assertFalse(db.SaleRequest.select().exists())

    def test_a_signed_sale_from_a_seller_who_cannot_be_asked(self):
        db.Member.update(email=None).where(db.Member.membership == self.seller_herd.membership_id).execute()
        self.take()
        self.assertEqual(self.from_item(decide=True).status_code, 403)  # unsigned: genbanksansvarig's, as before
        response = self.from_item(signed=True)
        self.assertEqual((response.status_code, self.holder()), (201, "G1"), response.get_json())

    def test_a_rabbit_outside_the_genebank_follows_the_old_rules(self):
        self.outside()
        self.take()
        self.refused_signed(403, sale_request.ONLY_MANAGERS, seller="GX1")
        inbox.release(self.reload(self.queue_item), self.helper)
        inbox.take(self.reload(self.queue_item), self.manager, over=False)
        self.assertEqual(self.from_item(seller="GX1", user=self.manager, decide=True).status_code, 201)

    def saved_signed(self, **copy):
        """The certificate saved as "Pappersintyg på en kanin som finns", the rabbit still with the seller."""
        self.take()
        db.InboxDocument.update(individual=self.rabbit.id, **copy).where(
            db.InboxDocument.id == self.document_id
        ).execute()
        self.assertEqual(self.from_item(decide=True).status_code, 409)
        response = self.from_item(signed=True)
        self.assertEqual((response.status_code, self.holder()), (201, "G1"), response.get_json())
        document = db.InboxDocument.get_by_id(self.document_id)
        self.assertEqual((document.individual_id, document.public_path), (self.rabbit.id, copy.get("public_path")))

    def test_a_saved_certificate_whose_copy_is_made_registers_the_signed_sale(self):
        # Jonas 2026-12-27: with the masking confirmed only "Skicka försäljningsbegäran" was left
        self.saved_signed(done_at=inbox.now(), public_path="inkorg/kopia/test.jpg")
        self.assertEqual(self.state(), "klar")  # the sale was all that was left

    def test_a_saved_certificate_whose_copy_is_left_registers_the_signed_sale(self):
        self.saved_signed()
        self.assertEqual(self.state(), "tagen")
        self.copied()
        self.assertEqual(self.state(), "klar")

    def test_a_helper_does_not_pass_over_a_no_by_taking_the_request_back(self):
        # Codex and Opus 2026-12-27
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.assertEqual(self.answer(request_id, "avvisa", reason="Inte såld.").status_code, 200)
        self.as_(self.helper)
        url = f"/api/v2/inkorg/{self.queue_item.id}/forsaljningsbegaran/{request_id}/dra-tillbaka"
        self.assertEqual(self.client.post(url).status_code, 200)
        self.refused_signed(403, sale_request.REFUSED_BEFORE)
        # nor by "Visar intyget en försäljning?" on the certificate once saved
        db.InboxDocument.update(individual=self.rabbit.id).where(db.InboxDocument.id == self.document_id).execute()
        sold = self.client.post(
            f"/api/v2/inkorg/{self.queue_item.id}/dokument/{self.document_id}/overlat",
            json={"individual": self.rabbit.number, "herd": "G1", "date": "2026-06-01"},
        )
        self.assertEqual((sold.status_code, sold.get_json()["detail"]), (403, sale_request.REFUSED_BEFORE))
        self.assertEqual(self.holder(), "G2")
        inbox.take(self.reload(self.queue_item), self.manager, over=True)
        response = self.from_item(user=self.manager, signed=True)  # who decides after a no
        self.assertEqual((response.status_code, self.holder()), (201, "G1"), response.get_json())

    def test_a_photo_with_a_digital_certificates_number_takes_no_signature_before_its_format_is_set(self):
        db.Individual.update(digital_certificate=100533).where(db.Individual.id == self.rabbit.id).execute()
        self.take()
        self.refused_signed(409, sale_request.DIGITAL_PAPER)
        db.InboxDocument.update(cert_format="handskrivet").where(db.InboxDocument.id == self.document_id).execute()
        self.assertEqual(self.from_item(signed=True).status_code, 201)
        document = db.InboxDocument.get_by_id(self.document_id)  # the paper goes on the rabbit, its copy left to make
        self.assertEqual((document.individual_id, document.done_at, self.state()), (self.rabbit.id, None, "tagen"))

    def test_a_certificate_saved_on_a_rabbit_with_a_digital_one_is_a_paper(self):
        db.Individual.update(digital_certificate=100533).where(db.Individual.id == self.rabbit.id).execute()
        self.saved_signed()

    def test_a_request_ended_by_a_sale_elsewhere_is_nobodys_no(self):
        db.SaleRequest.create(
            individual=self.rabbit.id,
            from_herd=self.seller_herd.id,
            to_herd=self.buyer_herd.id,
            sale_date=date(2026, 6, 1),
            state="avvisad",
            reason=sale_request.SOLD_ELSEWHERE,
        )
        self.assertEqual(self.signed_by(self.helper).status_code, 201)

    def test_the_seller_is_told_of_a_signed_sale_corrected_before_the_mail_went(self):
        self.assertEqual(self.signed_by(self.helper).status_code, 201)
        row = db.HerdTracking.get_by_id(db.SaleRequest.get().herd_tracking_id)
        self.void(db.HerdTracking.id == row.id)
        voided = db.HerdTracking.get_by_id(row.id)
        ht_row(
            "CORRECTION",
            herd=self.buyer_herd,
            individual=self.rabbit,
            herd_tracking_date=date(2026, 5, 20),
            operation_id=voided.voided_operation_id,
        )
        [(_, _, text)] = self.mails("forsaljning.avgjord")
        self.assertIn("Säljdatum: 20 maj 2026.", text)

    def test_a_number_that_passed_to_another_rabbit_sells_neither(self):
        self.take()
        self.refused_signed(409, sale_request.OTHER_RABBIT, compared_rabbit=self.rabbit.id + 1000)
        self.assertEqual(self.from_item(signed=True, compared_rabbit=self.rabbit.id).status_code, 201)

    def test_an_answer_for_another_rabbit_is_not_the_requests(self):
        self.take()
        answer = {"compared": {"name": "Annat"}, "registry_kept": {"name": "Kanel"}}
        resp = self.from_item(**answer, compared_rabbit=self.rabbit.id + 1000)
        self.assertEqual((resp.status_code, resp.get_json()["detail"]), (409, sale_request.OTHER_RABBIT))
        self.assertEqual(self.from_item(**answer, compared_rabbit=self.rabbit.id).status_code, 201)

    def test_a_signed_sale_undone_before_the_mails_went_tells_nobody(self):
        self.assertEqual(self.signed_by(self.helper).status_code, 201)
        self.assertEqual((len(self.mails("forsaljning.svar")), len(self.mails("forsaljning.avgjord"))), (1, 1))
        self.void(db.HerdTracking.id == db.SaleRequest.get().herd_tracking_id)
        self.assertEqual((self.mails("forsaljning.svar"), self.mails("forsaljning.avgjord")), ([], []))

    def test_only_the_items_handler_registers_a_signed_sale(self):
        self.take()
        for user, status in ((self.owner, 403), (self.seller, 403), (self.manager, 409)):
            with self.subTest(user.username):
                self.assertEqual(self.from_item(user=user, signed=True).status_code, status)
        self.assertEqual(self.holder(), "G2")

    def test_a_certificate_without_the_sellers_box_takes_no_signature(self):
        self.take()
        for cert_format in ("digitalt_v2", "v1_pdf", "intyg_b"):
            with self.subTest(cert_format):
                db.InboxDocument.update(cert_format=cert_format).where(
                    db.InboxDocument.id == self.document_id
                ).execute()
                self.refused_signed(409, sale_request.NO_SELLER_BOX)
        self.assertEqual(self.from_item().status_code, 201)  # the seller is asked, as before

    def test_a_signed_date_the_register_cannot_take(self):
        self.take()
        for name, sale_date, text in (
            ("before the birth", "2025-04-01", "tidigast 43 dagar efter födseln"),
            ("in the future", "2099-01-01", "framtiden"),
        ):
            with self.subTest(name):
                response = self.from_item(signed=True, sale_date=sale_date)
                self.assertEqual((response.status_code, response.get_json()["field"]), (400, "sale_date"))
                self.assertIn(text, response.get_json()["detail"])
        # an old paper: the seller has since said the rabbit was still there
        ht_row("ATTESTATION", herd=self.seller_herd, individual=self.rabbit, herd_tracking_date=date(2025, 12, 31))
        self.refused_signed(400, sale_request.LATER_THAN_SALE, sale_date="2025-09-01")
        response = self.from_item(sale_date="2025-09-01")  # what the text says to do
        self.assertEqual((response.status_code, response.get_json()["escalated"]), (201, True))

    def test_a_request_already_waiting_stands_in_the_way(self):
        self.take()
        request_id = self.from_item().get_json()["id"]
        self.refused_signed(409, sale_request.WAITING)
        url = f"/api/v2/inkorg/{self.queue_item.id}/forsaljningsbegaran/{request_id}/dra-tillbaka"
        self.assertEqual(self.client.post(url).status_code, 200)
        asked = self.ask()  # the buyer's own, from Min besättning
        self.assertEqual(asked.status_code, 201)
        self.refused_signed(409, sale_request.WAITING)
        self.as_(self.owner)
        self.assertEqual(self.client.post(f"{URL}/{asked.get_json()['id']}/dra-tillbaka").status_code, 200)
        response = self.from_item(signed=True)
        self.assertEqual((response.status_code, self.holder()), (201, "G1"), response.get_json())

    def test_a_signed_sale_the_seller_has_reported_waits_for_genbanksansvarig(self):
        self.round()
        report = self.reported(self.seller_herd)
        db.SaleProposal.create(
            report=report,
            submission=db.YearlyReportSubmission.get(db.YearlyReportSubmission.report == report),
            individual=self.rabbit,
            to_herd=self.buyer_herd,
            sale_date=date(2025, 12, 10),
        )
        self.take()
        self.refused_signed(409, sale_request.HANDLER_TEXTS[sale_request.PROPOSED], sale_date="2025-12-10")
        self.assertEqual(self.holder(), "G2")

    def test_a_signed_sale_of_a_rabbit_that_moved_meanwhile(self):
        db.Herd.create(genebank=self.gotland, herd="G3", herd_name="Tredje")
        self.take()
        third = db.Herd.get(db.Herd.herd == "G3")
        ht_row("TRANSFER", herd=third, individual=self.rabbit, herd_tracking_date=date(2026, 5, 1))
        self.refused_signed(409, sale_request.HANDLER_TEXTS[sale_request.OTHER_SELLER])
        self.assertEqual(self.holder(), "G3")

    def test_a_differing_row_waits_for_the_handler_also_when_signed(self):
        self.take()
        self.assertEqual(self.from_item(signed=True, compared={"name": "Annat"}, registry_kept={}).status_code, 409)
        self.assertEqual(self.holder(), "G2")
        response = self.from_item(signed=True, compared={"name": "Annat"}, registry_kept={"name": "Kanel"})
        self.assertEqual(response.status_code, 201, response.get_json())
        event = db.InboxEvent.get(db.InboxEvent.kind == sale_request.SENT)
        self.assertEqual((event.detail["registry_kept"], event.detail["signed"]), (["name"], True))

    def test_a_helper_registers_a_signed_certificate_while_the_item_waits_for_another(self):
        other, second = self.second_document()
        self.take()
        first = self.from_item()
        self.assertEqual((first.status_code, self.state()), (201, "vantar_uppfodare"))
        response = self.from_item(document=second.id, number=other.number, signed=True)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(db.Individual.get_by_id(other.id).current_herd.herd, "G1")
        self.assertEqual((self.holder(), self.state()), ("G2", "vantar_uppfodare"))  # the first still waits
        self.assertEqual(self.answer(first.get_json()["id"], "godkann").status_code, 200)
        self.assertEqual((self.holder(), self.state()), ("G1", "tagen"))  # both copies are left to make

    def undated(self, **extra):
        """#761: the handler asks without a date; the request's id."""
        self.take()
        response = self.from_item(sale_date=None, date_unknown=True, **extra)
        self.assertEqual(response.status_code, 201, response.get_json())
        return response.get_json()["id"]

    def listed(self, side, herd, user):
        self.as_(user)
        [row] = self.client.get(URL, query_string={"herd": herd}).get_json()[side]
        return row

    def notice_text(self, user, kind="forsaljning_begard"):
        self.as_(user)
        notices = self.client.get("/api/v2/inkorg/notiser").get_json()["notices"]
        return next(n["text"] for n in notices if n["kind"] == kind)

    def test_an_undated_request_asks_the_seller_for_the_date(self):
        request_id = self.undated()
        self.assertIsNone(db.SaleRequest.get_by_id(request_id).sale_date)
        [(_, _, text)] = self.mails("forsaljning.begaran")
        self.assertIn("Säljdatumet är okänt, så du behöver skriva det när du godkänner.", text)
        self.assertNotIn("Köparen anger", text)
        self.assertNotIn("None", text)
        [(_, _, text)] = self.mails("forsaljning.skickad")
        self.assertIn("Säljdatumet är okänt.", text)
        self.assertEqual(
            self.notice_text(self.seller), "En köpare ber dig godkänna en försäljning. Säljdatumet är okänt"
        )
        self.assertTrue(self.detail()["documents"][0]["held_elsewhere"]["waiting"]["undated"])
        self.assertIsNone(self.listed("sent", "G1", self.owner)["sale_date"])
        self.assertIsNone(self.listed("to_answer", "G2", self.seller)["sale_date"])

        response = self.answer(request_id, "godkann")  # never without a date
        self.assertEqual((response.status_code, response.get_json()["field"]), (400, "sale_date"))
        self.assertEqual((self.holder(), db.SaleRequest.get_by_id(request_id).state), ("G2", "vantar"))

        response = self.answer(request_id, "godkann", sale_date="2026-05-20")
        self.assertEqual(response.status_code, 200, response.get_json())
        request = db.SaleRequest.get_by_id(request_id)
        self.assertEqual((self.holder(), request.state, request.sale_date), ("G1", "godkand", date(2026, 5, 20)))
        [(_, _, text)] = self.mails("forsaljning.svar")
        self.assertIn("står i G1 från 20 maj 2026.", text)
        self.assertEqual(self.notice_text(self.seller), "En köpare ber dig godkänna en försäljning")

    def test_the_dates_rules_are_tried_when_the_seller_gives_it_761(self):
        request_id = self.undated()
        for day, text in (
            ("2025-05-20", "tidigast 43 dagar efter födseln"),
            ((date.today() + timedelta(days=3)).isoformat(), "framtiden"),
            ("maj", "ÅÅÅÅ-MM-DD"),
        ):
            with self.subTest(day):
                response = self.answer(request_id, "godkann", sale_date=day)
                self.assertEqual((response.status_code, response.get_json()["field"]), (400, "sale_date"))
                self.assertIn(text, response.get_json()["detail"])
        litter = {"breeding_herd_id": self.seller_herd.id, "mother": self.rabbit.id, "birth_date": date(2026, 4, 1)}
        db.Breeding.create(**litter)
        response = self.answer(request_id, "godkann", sale_date="2026-03-01")
        self.assertIn("Säljdatumet kan tidigast vara 1 april 2026.", response.get_json()["detail"])
        self.assertEqual((self.holder(), db.SaleRequest.get_by_id(request_id).state), ("G2", "vantar"))

    def test_a_date_before_the_sellers_finns_kvar_goes_to_genbanksansvarig_761(self):
        ht_row("ATTESTATION", herd=self.seller_herd, individual=self.rabbit, herd_tracking_date=date(2025, 12, 31))
        request_id = self.undated()  # the seller is asked: a later date would do
        self.assertFalse(sale_request.escalated(db.SaleRequest.get_by_id(request_id)))
        response = self.answer(request_id, "godkann", sale_date="2025-10-01")
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sale_request.LATER_EVENT))
        item = db.InboxItem.get(db.InboxItem.ref_id == request_id, db.InboxItem.ref_type == sale_request.KIND)
        self.assertEqual(item.ref_data, {"why": "finns_kvar", "seller_date": "2025-10-01"})
        inbox.take(self.reload(self.queue_item), self.manager, over=True)
        waiting = self.detail(self.manager)["documents"][0]["held_elsewhere"]["waiting"]
        self.assertEqual((waiting["undated"], waiting["request"]["seller_date"]), (False, "2025-10-01"))
        self.assertEqual(waiting["request"]["why"], sale_request.WHY["finns_kvar"])

    def test_the_seller_cannot_leave_the_date_to_genbanksansvarig(self):
        request_id = self.undated()
        self.assertIn(self.answer(request_id, "datum-okant").status_code, (404, 405))  # no such answer
        self.assertFalse(sale_request.escalated(db.SaleRequest.get_by_id(request_id)))
        [(_, _, text)] = self.mails("forsaljning.begaran")
        self.assertNotIn("genbanksansvarig", text)

    def test_genbanksansvarig_rejects_an_undated_request(self):
        request_id = self.undated()
        sale_request.run_deadlines(db.SaleRequest.get_by_id(request_id).created_at + ESCALATED)
        response = self.answer(request_id, "avvisa", user=self.manager, reason="Ingen vet datumet.")
        self.assertEqual((response.status_code, response.get_json()["state"]), (200, "avvisad"))
        for kind in ("forsaljning.svar", "forsaljning.avgjord"):
            [(_, _, text)] = self.mails(kind)
            self.assertIn("har avvisat", text)
            self.assertNotIn("None", text)
        self.assertIsNone(self.listed("sent", "G1", self.owner)["sale_date"])

    def test_only_an_undated_request_lacks_a_date(self):
        self.assertEqual(self.ask(sale_date=None).status_code, 400)  # the buyer knows when the rabbit came
        self.as_(self.owner)
        body = {"herd": "G1", "number": self.rabbit.number, "sale_date": None, "seller": "G2", "date_unknown": True}
        self.assertEqual(self.client.post(URL, json=body).status_code, 400)
        self.take()
        self.assertEqual(self.from_item(sale_date=None).status_code, 400)  # not said to be unknown
        response = self.from_item(sale_date=None, date_unknown=True, signed=True)  # registered at once
        self.assertEqual((response.status_code, response.get_json()["field"]), (400, "sale_date"))
        self.assertEqual((self.holder(), db.SaleRequest.select().count()), ("G2", 0))

    def test_an_undated_request_to_a_seller_who_cannot_be_asked(self):
        db.Member.update(email=None).where(db.Member.membership == self.seller_herd.membership_id).execute()
        self.take()
        response = self.from_item(sale_date=None, date_unknown=True)
        self.assertEqual((response.status_code, response.get_json()["escalated"]), (201, True), response.get_json())
        response = self.answer(response.get_json()["id"], "godkann", user=self.manager, sale_date="2026-05-20")
        self.assertEqual((response.status_code, self.holder()), (200, "G1"), response.get_json())

    def test_an_undated_registration_by_genbanksansvarig_is_refused(self):
        self.outside()
        inbox.take(self.reload(self.queue_item), self.manager, over=False)
        response = self.from_item(seller="GX1", user=self.manager, sale_date=None, date_unknown=True, decide=True)
        self.assertEqual((response.status_code, response.get_json()["field"]), (400, "sale_date"))

    def test_no_request_for_a_rabbit_no_date_could_sell(self):
        (young,) = self.rabbits(self.seller_herd, 1, born=date.today() - timedelta(days=20))
        self.take()
        response = self.from_item(number=young.number, sale_date=None, date_unknown=True)
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertIn("43 dagar", response.get_json()["detail"])

    def test_an_undated_request_for_a_sale_the_seller_has_reported(self):
        self.round()
        report = self.reported(self.seller_herd)
        self.take()
        for buyer, detail in (
            (self.buyer_herd, sale_request.HANDLER_TEXTS[sale_request.PROPOSED]),
            (self.herds[2], sale_request.PROPOSED_OTHER),
        ):
            with self.subTest(buyer.herd):
                proposal = db.SaleProposal.create(
                    report=report,
                    submission=db.YearlyReportSubmission.get(db.YearlyReportSubmission.report == report),
                    individual=self.rabbit,
                    to_herd=buyer,
                    sale_date=date(2025, 12, 10),
                )
                response = self.from_item(sale_date=None, date_unknown=True)
                self.assertEqual((response.status_code, response.get_json()["detail"]), (409, detail))
                proposal.delete_instance()

    def test_an_ordinary_sale_settles_an_undated_request_with_its_date(self):
        request_id = self.undated()
        ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2025, 10, 1))
        ht_row("ATTESTATION", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2025, 12, 31))
        row = self.listed("sent", "G1", self.owner)
        self.assertEqual((row["id"], row["state"], row["sale_date"]), (request_id, "godkand", "2025-10-01"))

    def test_a_corrected_history_settles_an_undated_request_with_its_date(self):
        for herd, day in ((self.buyer_herd, date(2025, 8, 1)), (self.seller_herd, date(2025, 9, 1))):
            ht_row("TRANSFER", herd=herd, individual=self.rabbit, herd_tracking_date=day)  # an earlier purchase
        request_id = self.undated()
        ht_row("CORRECTION", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2025, 10, 1))
        row = self.listed("sent", "G1", self.owner)
        self.assertEqual((row["id"], row["state"], row["sale_date"]), (request_id, "godkand", "2025-10-01"))

    def test_a_new_holders_notice_is_not_of_the_former_holders_undated_request(self):
        self.undated()
        third = self.herds[2]
        ht_row("TRANSFER", herd=third, individual=self.rabbit, herd_tracking_date=date(2026, 5, 20))
        holder = self.user("ny_innehavare", ("owner", third.id))
        inbox.notify(holder, "forsaljning_begard", None, individual=self.rabbit)
        self.assertEqual(self.notice_text(holder), "En köpare ber dig godkänna en försäljning")
        self.assertEqual(
            self.notice_text(self.seller), "En köpare ber dig godkänna en försäljning. Säljdatumet är okänt"
        )
        holder.add_role("owner", self.seller_herd.id)  # both herds are theirs: the notice's own request counts
        db.SaleRequest.create(
            individual=self.rabbit, from_herd=third, to_herd=self.buyer_herd, sale_date=date(2026, 6, 1)
        )
        inbox.notify(holder, "forsaljning_begard", None, individual=self.rabbit)
        self.assertEqual(self.notice_text(holder), "En köpare ber dig godkänna en försäljning")

    def test_an_undated_request_is_taken_back_and_sent_with_a_date(self):
        request_id = self.undated()
        db.MailMessage.update(status="sent").where(db.MailMessage.kind == "forsaljning.begaran").execute()
        self.as_(self.helper)
        url = f"/api/v2/inkorg/{self.queue_item.id}/forsaljningsbegaran/{request_id}/dra-tillbaka"
        self.assertEqual(self.client.post(url).status_code, 200)
        self.withdrawn_told()
        response = self.from_item()
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(db.SaleRequest.get_by_id(response.get_json()["id"]).sale_date, date(2026, 6, 1))

    def test_the_deadlines_of_an_undated_request(self):
        request_id = self.undated()
        created = db.SaleRequest.get_by_id(request_id).created_at
        sale_request.run_deadlines(created + timedelta(days=sale_request.REMIND_DAYS, hours=1))
        [(_, _, text)] = self.mails("forsaljning.paminnelse")
        self.assertIn("Säljdatumet är okänt", text)
        self.assertNotIn("None", text)
        sale_request.run_deadlines(created + ESCALATED)
        self.assertTrue(sale_request.escalated(db.SaleRequest.get_by_id(request_id)))
        row = self.listed("to_answer", "G2", self.seller)
        self.assertTrue(row["escalated"])
        response = self.answer(request_id, "godkann", user=self.manager, manager=True)
        self.assertEqual((response.status_code, response.get_json()["field"]), (400, "sale_date"))
        response = self.answer(request_id, "godkann", user=self.manager, manager=True, sale_date="2026-05-20")
        self.assertEqual((response.status_code, self.holder()), (200, "G1"), response.get_json())
        [(_, _, text)] = self.mails("forsaljning.avgjord")
        self.assertIn("Försäljningsdatum: 20 maj 2026.", text)


class TestEscalation(SaleRequestCase):
    """#374 step 3: a request the seller cannot or does not answer goes to genbanksansvarig, who answers instead."""

    def escalation(self):
        return db.InboxItem.get(db.InboxItem.ref_type == sale_request.KIND)

    def unreachable(self):
        db.Member.update(email=None).where(db.Member.membership == self.seller_herd.membership_id).execute()

    def outside(self):
        outside = db.Herd.create(genebank=self.gotland, herd="GX1", herd_name="Utanför")
        ht_row("TRANSFER", herd=outside, individual=self.rabbit, herd_tracking_date=date(2026, 1, 10))

    def test_a_seller_who_cannot_be_asked_goes_to_genbanksansvarig(self):
        def inactive():
            db.Membership.update(membership_status="inactive").where(
                db.Membership.id == self.seller_herd.membership_id
            ).execute()

        for name, setup, seller, why, told in (
            ("no e-mail", self.unreachable, "G2", "saknar_epost", [(self.seller.id, self.rabbit.id)]),  # an account
            ("inactive", inactive, "G2", "saknar_epost", []),
            ("outside the genebank", self.outside, "GX1", "utanfor", []),
        ):
            with self.subTest(name):
                db.Member.update(email="g2@example.invalid").where(
                    db.Member.membership == self.seller_herd.membership_id
                ).execute()  # each case alone
                setup()
                response = self.ask(seller=seller)
                self.assertEqual(response.status_code, 201, response.get_json())
                self.assertTrue(response.get_json()["escalated"])
                item = self.escalation()
                self.assertEqual(inbox.items_json([item])[0]["rabbit_number"], self.rabbit.number)
                self.assertEqual(
                    (item.kind, item.state, item.genebank_id, item.herd_id, item.ref_id, item.ref_data),
                    ("kontroll", "ny", self.gotland.id, self.buyer_herd.id, response.get_json()["id"], {"why": why}),
                )
                self.assertIn((self.manager.id, None), self.notices("ny_post"))
                self.assertEqual((self.notices("forsaljning_begard"), self.mails("forsaljning.begaran")), (told, []))
                self.as_(self.owner)
                [row] = self.client.get(URL, query_string={"herd": "G1"}).get_json()["sent"]
                self.assertTrue(row["escalated"])
                db.InboxEvent.delete().execute()
                db.InboxItem.delete().execute()
                db.SaleRequest.delete().execute()
                db.Notice.delete().execute()

    def test_genbanksansvarig_answers_in_the_sellers_place(self):
        self.outside()
        for action, body, state in (
            ("godkann", {"sale_date": "2026-06-02"}, "godkand"),
            ("avvisa", {"reason": "Kaninen är inte såld."}, "avvisad"),
        ):
            with self.subTest(action):
                self.void(db.HerdTracking.individual == self.rabbit.id, db.HerdTracking.herd == self.buyer_herd.id)
                request_id = self.ask(seller="GX1").get_json()["id"]
                response = self.answer(request_id, action, user=self.manager, **body)
                self.assertEqual(response.status_code, 200, response.get_json())
                self.assertEqual(db.SaleRequest.get_by_id(request_id).state, state)
                self.assertEqual(self.holder(), "G1" if state == "godkand" else "GX1")
                item = db.InboxItem.get(db.InboxItem.ref_id == request_id)
                self.assertEqual(item.state, "klar")
                ended = item.events.where(db.InboxEvent.kind == sale_request.ENDED_EVENT).get()
                self.assertEqual(ended.detail["note"], sale_request.ENDED_BY_MANAGER[state])
                [(_, _, text)] = [m for m in self.mails("forsaljning.svar") if m[0].params["request_id"] == request_id]
                verb = "godkänt" if state == "godkand" else "avvisat"
                self.assertIn(f"Genbanksansvarig har {verb}", text)
                self.assertNotIn("Kontakta genbanksansvarig", text)
        self.assertEqual(self.mails("forsaljning.avgjord"), [])  # GX1 has no main member to tell

    def test_the_seller_hears_that_genbanksansvarig_answered(self):
        """Jonas 2026-12-05: the seller gets forsaljning.avgjord; nobody when the seller answers."""
        first = self.ask().get_json()["id"]
        self.answer(first, "avvisa", reason="Inte såld.")  # the seller's no waits for genbanksansvarig (#542)
        self.assertEqual(self.mails("forsaljning.avgjord"), [])
        self.answer(first, "avvisa", user=self.manager, reason="Inte såld.")
        [(_, _, text)] = self.mails("forsaljning.avgjord")
        self.assertIn("Du avvisade begäran, så den gick till genbanksansvarig.", text)
        for action, body, subject, line in (
            ("avvisa", {"reason": "Inte såld."}, "avvisat", "Genbanksansvarig har avvisat begäran."),
            ("godkann", {}, "registrerat", "från G2 till G1"),
        ):
            with self.subTest(action):
                request_id = self.ask().get_json()["id"]
                sale_request.run_deadlines(datetime.now(timezone.utc) + ESCALATED)
                self.assertEqual(self.answer(request_id, action, user=self.manager, **body).status_code, 200)
                [(row, sent, text)] = [
                    m for m in self.mails("forsaljning.avgjord") if m[0].params["request_id"] == request_id
                ]
                self.assertEqual((row.recipient_kind, row.herd_id), ("member", self.seller_herd.id))
                self.assertEqual(sent, f"Genbanksansvarig har {subject} försäljningen av {self.rabbit.number}")
                self.assertIn(line, text)
                self.assertIn("Du svarade inte inom 14 dagar", text)
                self.assertNotIn("står kvar", text)  # the rabbit may have moved on: the manager was told to reject

    def test_an_inactive_seller_is_told_too(self):
        """The seller herd's main member, whatever the membership's state: escalated at once, so never asked."""
        db.Membership.update(membership_status="inactive").where(
            db.Membership.id == self.seller_herd.membership_id
        ).execute()
        request_id = self.ask().get_json()["id"]
        self.assertEqual(self.answer(request_id, "godkann", user=self.manager).status_code, 200)
        [(_, _, text)] = self.mails("forsaljning.avgjord")
        self.assertIn("Du kunde inte få frågan i Stamboken", text)

    def test_genbanksansvarig_who_is_the_buyer_answers_and_is_named(self):
        """Jonas 2026-12-05: a genbanksansvarig may answer their own herd's request ("de är allsmäktiga"), logged."""
        self.manager.add_role("owner", self.buyer_herd.id)
        request_id = self.ask(user=self.manager).get_json()["id"]
        sale_request.run_deadlines(datetime.now(timezone.utc) + ESCALATED)
        self.assertEqual(self.answer(request_id, "godkann", user=self.manager).status_code, 200)
        request = db.SaleRequest.get_by_id(request_id)
        self.assertEqual((request.state, request.decided_by_id), ("godkand", self.manager.id))
        sale = db.IndividualCommand.get(
            db.IndividualCommand.individual == self.rabbit.id, db.IndividualCommand.command == "TransferIndividual"
        )
        self.assertEqual(sale.actor_id, self.manager.id)
        ended = self.escalation().events.where(db.InboxEvent.kind == sale_request.ENDED_EVENT).get()
        self.assertEqual(ended.user_id, self.manager.id)

    def test_only_the_buyers_genebank_managers_answer_and_only_escalated(self):
        request_id = self.ask().get_json()["id"]
        self.assertEqual(self.answer(request_id, "godkann", user=self.manager).status_code, 404)  # not escalated
        sale_request.run_deadlines(datetime.now(timezone.utc) + ESCALATED)
        other = self.user("mman", ("manager", self.genebanks[1].id))
        for user in (other, self.helper):
            with self.subTest(user.username):
                self.assertEqual(self.answer(request_id, "godkann", user=user).status_code, 404)
        self.as_(self.manager)
        retract = self.client.post(f"{URL}/{request_id}/dra-tillbaka")
        self.assertEqual(retract.status_code, 404)  # the buyer's side stays the buyer's
        self.assertEqual(self.answer(request_id, "godkann", user=self.manager).status_code, 200)

    def test_genbanksansvarig_reads_that_the_rabbit_left_the_seller(self):
        self.unreachable()
        request_id = self.ask().get_json()["id"]
        next_holder = db.Herd.create(genebank=self.gotland, herd="G4", herd_name="Fyra")
        ht_row("TRANSFER", herd=next_holder, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        response = self.answer(request_id, "godkann", user=self.manager)
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sale_request.MOVED_FROM_SELLER))

    def test_the_seller_may_still_answer_and_the_buyer_take_it_back(self):
        for name, answer in (
            ("seller", lambda request_id: self.answer(request_id, "godkann")),
            ("buyer", lambda request_id: self.answer(request_id, "dra-tillbaka", user=self.owner)),
        ):
            with self.subTest(name):
                self.void(db.HerdTracking.individual == self.rabbit.id, db.HerdTracking.herd == self.buyer_herd.id)
                request_id = self.ask().get_json()["id"]
                sale_request.run_deadlines(datetime.now(timezone.utc) + ESCALATED)
                self.assertEqual(answer(request_id).status_code, 200)
                item = db.InboxItem.get(db.InboxItem.ref_id == request_id)
                self.assertEqual(item.state, "klar")
                ended = item.events.where(db.InboxEvent.kind == sale_request.ENDED_EVENT).get()
                self.assertEqual(
                    ended.detail["note"], sale_request.ENDED["godkand" if name == "seller" else "atertagen"]
                )
                self.assertEqual(self.mails("forsaljning.avgjord"), [])  # only after genbanksansvarig

    def test_the_deadlines(self):
        request_id = self.ask().get_json()["id"]
        # 00:30 the next day in Sweden, whose days the deadlines count (#452)
        created = datetime(2026, 12, 1, 23, 30, tzinfo=timezone.utc)
        db.SaleRequest.update(created_at=created).where(db.SaleRequest.id == request_id).execute()
        sale_request.run_deadlines(created + timedelta(days=sale_request.REMIND_DAYS - 1))
        self.assertEqual(self.mails("forsaljning.paminnelse"), [])
        for _ in range(2):
            sale_request.run_deadlines(created + timedelta(days=sale_request.REMIND_DAYS))
        [(row, subject, text)] = self.mails("forsaljning.paminnelse")
        self.assertEqual((row.recipient_kind, row.herd_id), ("member", self.seller_herd.id))
        self.assertEqual(subject, f"Påminnelse: godkänn försäljningen av {self.rabbit.number}")
        day = sale_request.sv_date(date(2026, 12, 2) + timedelta(days=sale_request.ESCALATE_DAYS))
        self.assertIn(f"Svarar du inte före {day} går begäran till genbanksansvarig", text)
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.ref_type == sale_request.KIND).exists())
        for _ in range(2):
            sale_request.run_deadlines(created + timedelta(days=sale_request.ESCALATE_DAYS))
        item = self.escalation()  # once
        self.assertEqual((item.ref_id, item.ref_data), (request_id, {"why": "frist"}))
        self.assertEqual(self.mails("forsaljning.paminnelse"), [])  # an unsent reminder is not sent once escalated
        self.as_(self.seller)
        [row] = self.client.get(URL, query_string={"herd": "G2"}).get_json()["to_answer"]
        self.assertTrue(row["escalated"])

    def test_a_seller_who_can_no_longer_be_asked(self):
        request_id = self.ask().get_json()["id"]
        self.unreachable()  # the address went after the request was sent
        sale_request.run_deadlines(datetime.now(timezone.utc))
        self.assertEqual((self.escalation().ref_id, self.escalation().ref_data), (request_id, {"why": "saknar_epost"}))
        self.assertEqual(self.mails("forsaljning.paminnelse"), [])

    def test_one_failing_request_does_not_stop_the_job(self):
        (other,) = self.rabbits(self.seller_herd, 1, born=date(2025, 4, 1))
        first = self.ask().get_json()["id"]
        second = self.ask(number=other.number).get_json()["id"]
        later = datetime.now(timezone.utc) + ESCALATED
        with mock.patch.object(sale_request, "_unreachable", side_effect=[RuntimeError("fel"), None]):
            sale_request.run_deadlines(later)
        self.assertEqual(
            [item.ref_id for item in db.InboxItem.select().where(db.InboxItem.ref_type == sale_request.KIND)], [second]
        )
        self.assertEqual(db.SaleRequest.get_by_id(first).state, "vantar")

    def test_an_answer_while_the_job_escalates_asks_for_a_reload(self):
        request_id = self.ask().get_json()["id"]
        lock = sale_request.lock_individual_for_edit

        def escalated_meanwhile(individual_id):  # the job committed while the answer waited for the rabbit
            sale_request._escalate(db.SaleRequest.get_by_id(request_id), "frist")  # pylint: disable=protected-access
            return lock(individual_id)

        with mock.patch.object(sale_request, "lock_individual_for_edit", side_effect=escalated_meanwhile):
            response = self.answer(request_id, "godkann")
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sale_request.ESCALATED_MEANWHILE))

    def test_why_is_shown_to_the_genebanks_workers_only(self):
        self.unreachable()
        self.ask()
        item = self.escalation()
        for user, shown in ((self.manager, True), (self.mellerud_helper, False)):
            with self.subTest(user.username):
                self.as_(user)
                detail = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()
                self.assertIsNone(detail["ref_data"])
                self.assertEqual("sale_request" in detail, shown)

    def test_the_job_settles_an_ordinary_sale_after_escalating(self):
        self.unreachable()
        request_id = self.ask().get_json()["id"]
        ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        sale_request.run_deadlines(datetime.now(timezone.utc))
        self.assertEqual((db.SaleRequest.get_by_id(request_id).state, self.escalation().state), ("godkand", "klar"))

    def test_the_days_are_swedish(self):
        request_id = self.ask().get_json()["id"]
        just_after_midnight = datetime(2026, 12, 1, 23, 30, tzinfo=timezone.utc)  # 2 December 00.30 in Sweden
        db.SaleRequest.update(created_at=just_after_midnight).where(db.SaleRequest.id == request_id).execute()
        sale_request.run_deadlines(datetime(2026, 12, 15, 6, 0, tzinfo=timezone.utc))  # 13 Swedish days, 14 in UTC
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.ref_type == sale_request.KIND).exists())
        [(_, _, text)] = self.mails("forsaljning.paminnelse")
        self.assertIn("Svarar du inte före 16 december 2026", text)

    def test_a_new_request_while_the_job_escalates_the_old_one_asks_for_a_retry(self):
        old = self.ask().get_json()["id"]
        next_holder = db.Herd.create(genebank=self.gotland, herd="G4", herd_name="Fyra")
        ht_row("TRANSFER", herd=next_holder, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        self.main_member(next_holder, email="g4@example.invalid")
        lock = sale_request.lock_individual_for_edit

        def escalated_meanwhile(individual_id):
            sale_request._escalate(db.SaleRequest.get_by_id(old), "frist")  # pylint: disable=protected-access
            return lock(individual_id)

        with mock.patch.object(sale_request, "lock_individual_for_edit", side_effect=escalated_meanwhile):
            response = self.ask(seller="G4", sale_date="2026-06-03")
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sale_request.ESCALATED_MEANWHILE))
        self.assertEqual(db.SaleRequest.get_by_id(old).state, "vantar")

    def test_the_list_leaves_a_request_escalated_meanwhile_to_the_next_listing(self):
        request_id = self.ask().get_json()["id"]
        ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        lock = sale_request.lock_individual_for_edit

        def escalated_meanwhile(individual_id):
            sale_request._escalate(db.SaleRequest.get_by_id(request_id), "frist")  # pylint: disable=protected-access
            return lock(individual_id)

        with mock.patch.object(sale_request, "lock_individual_for_edit", side_effect=escalated_meanwhile):
            settled = sale_request._settle_sold([db.SaleRequest.get_by_id(request_id)])  # pylint: disable=protected-access
        self.assertEqual((settled, db.SaleRequest.get_by_id(request_id).state), ([], "vantar"))

    def test_the_job_settles_an_ordinary_sale(self):
        request_id = self.ask().get_json()["id"]
        ht_row("TRANSFER", herd=self.buyer_herd, individual=self.rabbit, herd_tracking_date=date(2026, 6, 2))
        sale_request.run_deadlines(datetime.now(timezone.utc) + ESCALATED)
        self.assertEqual(db.SaleRequest.get_by_id(request_id).state, "godkand")
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.ref_type == sale_request.KIND).exists())

    def test_the_queue_leaves_the_escalation_alone(self):
        self.unreachable()
        self.ask()
        item = self.escalation()
        refused = inbox.DECIDED_ELSEWHERE[sale_request.KIND]
        for name, call in (
            ("take", lambda: inbox.take(item, self.manager, over=False)),
            ("close", lambda: inbox.change_state(item, self.manager, "klar")),
        ):
            with self.subTest(name):
                with self.assertRaises(inbox.InboxError) as caught:
                    call()
                self.assertEqual(caught.exception.detail, refused)

    def test_the_item_shows_the_request(self):
        self.unreachable()
        request_id = self.ask().get_json()["id"]
        item = self.escalation()
        for user, decides in ((self.manager, True), (self.helper, False)):
            with self.subTest(user.username):
                self.as_(user)
                shown = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["sale_request"]
                self.assertEqual(
                    {
                        k: shown[k]
                        for k in ("id", "number", "seller", "herd", "sale_date", "why", "decides", "escalated")
                    },
                    {
                        "escalated": True,
                        "id": request_id,
                        "number": self.rabbit.number,
                        "seller": "G2",
                        "herd": "G1",
                        "sale_date": "2026-06-01",
                        "why": sale_request.WHY["saknar_epost"],
                        "decides": decides,
                    },
                )

    def test_a_closed_escalation_is_purged_as_a_message(self):
        self.unreachable()
        request_id = self.ask().get_json()["id"]
        self.answer(request_id, "avvisa", user=self.manager, reason="Inte såld.")
        closed = self.escalation().closed_at
        self.assertEqual(inbox_purge.purge_messages(closed + inbox.months(inbox_purge.MESSAGE_MONTHS + 1)), 1)
