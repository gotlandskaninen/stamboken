"""
#15 and #428: a death date is tried against the birth, today and the rabbit's latest life sign on every path, by the
yearly report's own rules, and a sale after the death date is refused.
"""

from datetime import date

import utils.arsrapport as arsrapport
import utils.database as db
import utils.sale_proposal as sale_proposal
from utils.individual_commands import RecordDeath, execute

from tests.arsrapport_fixtures import ArsrapportTest
from tests.ht_helpers import ht_row
from tests.test_sale_request import URL as REQUESTS

TODAY = date(2026, 1, 20)
BORN = date(2024, 5, 1)
BUYER = {"name": "Zelda Uniquebuyer", "town": "Visby", "postal_address": "Testgatan 1"}
WAY_ON = "Är uppgifterna i Stamboken fel, kontakta genbanksansvarig."
IMPOSSIBLE = f"Dödsdatumet kan inte vara före födelsen eller senare än i dag. {WAY_ON}"
SOLD = (
    "Kaninen är registrerad som död {}. Försäljningsdatumet kan inte vara senare. "
    "Är dödsdatumet fel måste det rättas först, på kaninens sida eller av genbanksansvarig."
)


class DeathDateCase(ArsrapportTest):
    def setUp(self):
        super().setUp()
        self.at(TODAY)
        self.round_ = self.round(2025)
        self.h, self.other_herd = self.herds[0], self.herds[1]  # G1 (self.owner's) and G2
        self.outside = db.Herd.create(genebank=self.gotland, herd="GX1", is_active=True)
        self.rabbit, self.second = self.rabbits(self.h, 2, born=BORN)
        self.login("owner")

    def patch(self, rabbit=None, **body):
        return self.client.patch(f"/api/individual/{(rabbit or self.rabbit).number}", json=body)

    def dead(self, day, rabbit=None):
        """A death already in the register, by the genebank's manager (RecordDeath logs it)."""
        rabbit = rabbit or self.rabbit
        execute(db.User.get_by_id(self.manager.id), rabbit.id, lambda ctx: [RecordDeath({"death_date": day})])

    def stored(self, rabbit=None):
        return db.Individual.get_by_id((rabbit or self.rabbit).id)

    def assert_refused(self, response, text, status=400):
        self.assertEqual((response.status_code, response.get_json()["detail"]), (status, text), response.get_json())


class TestDeathOnTheRabbitPage(DeathDateCase):
    def test_before_the_birth_and_in_the_future(self):
        for day in ("2024-04-30", "2026-01-21", "2062-01-10"):
            with self.subTest(day=day):
                self.assert_refused(self.patch(death_date=day, death_note="sjuk"), IMPOSSIBLE)
                self.assertEqual((self.stored().death_date, self.stored().death_note), (None, None))
        for rabbit, day in ((self.rabbit, "2024-05-01"), (self.second, "2026-01-20")):  # the birth's own day, today
            with self.subTest(day=day):
                self.assertEqual(self.patch(rabbit, death_date=day).status_code, 200)

    def test_before_the_report_that_says_it_lived(self):
        ht_row("ATTESTATION", herd=self.h, individual=self.rabbit, herd_tracking_date=date(2025, 12, 31))
        text = f"Kaninen levde 31 december 2025 enligt en årsrapport. Välj ett senare datum. {WAY_ON}"
        self.assert_refused(self.patch(death_date="2025-12-31"), text)
        self.assertEqual(self.patch(death_date="2026-01-01").status_code, 200)

    def test_before_its_purchase_and_its_litter(self):
        ht_row("TRANSFER", herd=self.h, individual=self.rabbit, herd_tracking_date=date(2025, 6, 30))
        text = f"Stamboken visar att kaninen levde i juni 2025. Dödsdatumet kan inte vara tidigare. {WAY_ON}"
        self.assert_refused(self.patch(death_date="2025-05-31"), text)
        # a sale given without its day is stored on the month's last, so the month itself is no refusal
        self.assertEqual(self.patch(death_date="2025-06-10").status_code, 200)

        db.Breeding.create(breeding_herd_id=self.h, mother=self.second, birth_date=date(2025, 8, 2), litter_size=3)
        text = f"Stamboken visar att kaninen levde 2 augusti 2025. Dödsdatumet kan inte vara tidigare. {WAY_ON}"
        self.assert_refused(self.patch(self.second, death_date="2025-08-01"), text)
        self.assertEqual(self.patch(self.second, death_date="2025-08-02").status_code, 200)

    def test_every_editor_meets_the_rule_and_others_the_same_no_as_before(self):
        membership = self.main_member(self.h).membership
        caretaker = db.Member.create(
            first_name="Test",
            last_name="Skötare",
            email="skotare@example.invalid",
            membership=membership,
            role="skotare",
            user=self.user("skotare"),
        )
        db.HerdAccessGrant.create(member=caretaker, herd=self.h, granted_by=self.admin)
        for name in ("skotare", "man", "admin"):
            with self.subTest(user=name):
                self.login(name)
                self.assert_refused(self.patch(death_date="2026-01-21"), IMPOSSIBLE)
        self.login("spec")  # may read the rabbit: told nothing of when it lived
        self.assert_refused(self.patch(death_date="2024-04-30"), "Forbidden", 403)

    def test_an_old_impossible_date_does_not_lock_the_rabbit(self):
        db.Individual.update(death_date=date(2020, 1, 1)).where(db.Individual.id == self.rabbit.id).execute()
        response = self.patch(death_date="2020-01-01", death_note="sjuk", butchered=True)  # sent back as stored
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self.patch(death_date="2025-10-01").status_code, 200)  # and it can be put right

    def test_undone_deaths_work_as_before(self):
        db.Individual.update(death_date=date(2020, 1, 1)).where(db.Individual.id == self.rabbit.id).execute()
        ht_row("ATTESTATION", herd=self.h, individual=self.rabbit, herd_tracking_date=date(2025, 12, 31))
        response = self.patch(death_date=None, death_note=None, butchered=False)  # the page's Ångra dödsrapportering
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertIsNone(self.stored().death_date)
        # a death without a date asks nothing
        self.assertEqual(self.patch(death_date=None, death_note="2025 Död, datum okänt").status_code, 200)

    def test_undoing_the_undo_does_not_bring_a_death_back_before_a_sale(self):
        def undo(command):
            op = db.IndividualCommand.get(individual=self.rabbit, command=command).operation_id
            return self.client.post(f"/api/v2/individual-commands/{op}/undo")

        self.assertEqual(self.patch(death_date="2025-10-01").status_code, 200)
        self.assertEqual(self.patch(death_date=None).status_code, 200)
        self.assertEqual(undo("ClearFields").status_code, 200)
        self.assertEqual(self.stored().death_date, date(2025, 10, 1))
        self.assertEqual(undo("RecordDeath").status_code, 200)
        self.assertIsNone(self.stored().death_date)

        self.assertEqual(self.patch(self.second, death_date="2025-10-01").status_code, 200)
        self.assertEqual(self.patch(self.second, death_date=None).status_code, 200)
        sale = {"herd": "GX1", "selling_date": "2025-11-05", "buyer": BUYER}
        self.assertEqual(self.patch(self.second, **sale).status_code, 200)
        self.login("man")
        op = db.IndividualCommand.get(individual=self.second, command="ClearFields").operation_id
        response = self.client.post(f"/api/v2/individual-commands/{op}/undo", json={"reason": "fel"})
        text = f"Stamboken visar att kaninen levde i november 2025. Dödsdatumet kan inte vara tidigare. {WAY_ON}"
        self.assert_refused(response, text)
        self.assertIsNone(self.stored(self.second).death_date)

    def test_the_old_app_gets_the_rule_in_its_own_form(self):
        form = {"id": self.rabbit.id, "number": self.rabbit.number, "herd": "G1"}
        response = self.client.patch("/api/individual", json={**form, "death_date": "2024-04-30"})
        answer = response.get_json()
        self.assertEqual((response.status_code, answer["status"], answer["message"]), (200, "error", IMPOSSIBLE))
        self.dead("2025-10-01")
        sale = {**form, "herd": "G2", "selling_date": "2025-10-02"}
        answer = self.client.patch("/api/individual", json=sale).get_json()
        self.assertEqual((answer["status"], answer["message"]), ("error", SOLD.format("1 oktober 2025")))
        self.assertEqual(self.stored().current_herd.herd, "G1")


class TestSaleAfterTheDeath(DeathDateCase):
    def dry(self, *entries, role="owner"):
        """The report's dry run on the round: the messages of its refusals for the entries' rabbits."""
        sub = arsrapport.parse_submission(self.body(*entries), paper=False)
        report = arsrapport.current_report(self.h, self.round_)
        access = arsrapport.Access(role, None)
        refusals, _ = arsrapport.check(self.h, self.round_, access, report, sub, on=TODAY)
        return [r.message for r in refusals if str(r.individual_id) in dict(entries)]

    def test_on_the_rabbit_page(self):
        self.dead("2025-10-10")
        for user in ("owner", "man", "admin"):
            with self.subTest(user=user):
                self.login(user)
                response = self.patch(herd="G2", selling_date="2025-10-11")
                self.assert_refused(response, SOLD.format("10 oktober 2025"))
        response = self.patch(herd="G2", selling_date="2025-10-11", month_only=True)  # not the page's to say
        self.assert_refused(response, SOLD.format("10 oktober 2025"))
        self.assertEqual(self.stored().current_herd.herd, "G1")
        self.assertEqual(self.patch(herd="G2", selling_date="2025-10-10").status_code, 200)  # sold, then dead

    def test_in_the_report(self):
        self.dead("2026-01-05")
        refused = SOLD.format("5 januari 2026").replace("Försäljningsdatumet", "Säljdatumet")
        self.assertEqual(self.dry(self.sald(self.rabbit, "G2", 2026, 1, 10)), [refused])
        self.assertEqual(self.dry(self.sald(self.rabbit, "G2", 2026, 1, 10), role="code"), [refused])  # by the link
        for month, day in ((1, 5), (1, None)):  # without its day the sale may have been before the death
            with self.subTest(month=month, day=day):
                self.assertEqual(self.dry(self.sald(self.rabbit, "G2", 2026, month, day)), [])

    def test_the_reports_own_death_can_become_a_sale(self):
        self.reported(self.h, self.dod(self.rabbit, 2025, 11, 12), self.kvar(self.second, vikt=2.8))
        self.assertEqual(self.dry(self.sald(self.rabbit, "G2", 2025, 11, 20)), [])

    def test_a_death_known_by_its_month_is_compared_by_the_month(self):
        self.at(date(2026, 1, 8))
        self.reported(self.h, self.dod(self.rabbit, 2026, 1), self.kvar(self.second, vikt=2.8))
        self.assertEqual(self.stored().death_date, date(2026, 1, 8))  # the month's last day, or the report's
        self.at(TODAY)
        self.login("man")
        response = self.patch(herd="G2", selling_date="2026-01-15")
        self.assertEqual(response.status_code, 200, response.get_json())

        self.dead("2025-10-31", rabbit := self.rabbits(self.h, 1, born=BORN)[0])
        self.assert_refused(self.patch(rabbit, herd="G2", selling_date="2025-11-01"), SOLD.format("31 oktober 2025"))

    def test_an_approved_proposal(self):
        report = self.reported(self.h, self.ej_angiven(self.rabbit), self.ej_angiven(self.second))
        submission = arsrapport._submissions(report)[-1]  # pylint: disable=protected-access
        proposals = [
            sale_proposal.propose(report, submission, r, to_herd=None, buyer=BUYER, sale_date=date(2025, 10, 3))
            for r in (self.rabbit, self.second)
        ]
        self.dead("2025-10-02")  # recorded while the proposals waited
        self.dead("2025-10-03", self.second)
        manager = db.User.get_by_id(self.manager.id)
        with self.assertRaises(arsrapport.ArsrapportError) as ctx:
            sale_proposal.approve(proposals[0], manager, now=arsrapport.now())
        self.assertEqual((ctx.exception.status, ctx.exception.detail), (409, SOLD.format("2 oktober 2025")))
        self.assertEqual(db.SaleProposal.get_by_id(proposals[0].id).state, "foreslagen")  # still to be answered
        sale_proposal.approve(proposals[1], manager, now=arsrapport.now())
        self.assertEqual(self.stored(self.second).current_herd.herd, "GX1")

    def test_from_the_inbox(self):
        item = self.item(0)
        document = item.documents.get()
        self.login("man")
        self.post(f"/{item.id}/ta")

        def sell(day, rabbit=self.rabbit):
            path = f"/{item.id}/dokument/{document.id}/overlat"
            return self.post(path, individual=rabbit.number, herd="GX1", date=day, buyer=BUYER)

        self.dead("2025-10-10")
        self.assert_refused(sell("2025-10-11"), SOLD.format("10 oktober 2025"))
        # a row after an old wrong death date: the correction before it is refused too
        ht_row("ATTESTATION", herd=self.h, individual=self.rabbit, herd_tracking_date=date(2025, 12, 31))
        self.assert_refused(sell("2025-10-11"), SOLD.format("10 oktober 2025"))
        self.dead("2025-10-10", self.second)
        response = sell("2025-10-10", self.second)
        self.assertEqual(response.status_code, 200, response.get_json())

    def test_a_rabbit_bought_by_a_request_did_not_die_before_the_purchase(self):
        seller = self.user("saljare", ("owner", self.other_herd.id))
        member = self.main_member(self.other_herd, email="g2@example.invalid")
        db.Member.update(user=seller.id).where(db.Member.id == member.id).execute()
        self.main_member(self.h)
        (rabbit,) = self.rabbits(self.other_herd, 1, born=BORN)
        asked = self.client.post(
            REQUESTS, json={"herd": "G1", "number": rabbit.number, "sale_date": "2025-09-15", "seller": "G2"}
        )
        self.assertEqual(asked.status_code, 201, asked.get_json())
        self.login("saljare")
        approved = self.client.post(f"{REQUESTS}/{asked.get_json()['id']}/godkann", json={})
        self.assertEqual(approved.status_code, 200, approved.get_json())
        self.login("owner")
        text = f"Stamboken visar att kaninen levde i september 2025. Dödsdatumet kan inte vara tidigare. {WAY_ON}"
        self.assert_refused(self.patch(rabbit, death_date="2025-08-31"), text)
        self.assertEqual(self.patch(rabbit, death_date="2025-09-20").status_code, 200)


class TestTheReportIsSent(DeathDateCase):
    """The report asks the rules itself, by the date's known parts and with its own rows set aside: Skicka saves."""

    def setUp(self):
        super().setUp()
        self.h = db.Herd.create(genebank=self.gotland, herd="G9001", is_active=True)  # with these two rabbits only
        self.owner.add_role("owner", self.h.id)
        self.main_member(self.h)
        self.rabbit, self.second = self.rabbits(self.h, 2, born=BORN)
        self.login("owner")

    def send(self, *entries, revision=None, **fields):
        body = self.body(*entries, revision=revision, **fields)
        return self.api("POST", "/besattning/G9001/2025/skicka", **body)

    def test_a_sale_without_its_day_in_the_month_of_the_death(self):
        self.dead("2026-01-05")
        response = self.send(self.sald(self.rabbit, "G2", 2026, 1), self.kvar(self.second, vikt=2.8))
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self.stored().current_herd.herd, "G2")

    def test_a_sale_after_the_death_is_told_at_the_rabbit_and_nothing_is_saved(self):
        self.dead("2026-01-05")
        response = self.send(self.sald(self.rabbit, "G2", 2026, 1, 10), self.kvar(self.second, vikt=2.8))
        self.assertEqual(response.status_code, 422, response.get_json())
        (refusal,) = response.get_json()["refusals"]
        self.assertEqual((refusal["individual_id"], refusal["code"]), (self.rabbit.id, "forsaljning"))
        self.assertIn("registrerad som död 5 januari 2026", refusal["message"])
        self.assertFalse(db.YearlyHerdReport.select().exists())
        # the way on: the death alone
        response = self.send(self.dod(self.rabbit, 2026, 1, 5), self.kvar(self.second, vikt=2.8))
        self.assertEqual(response.status_code, 200, response.get_json())

    def test_a_death_is_sent_changed_to_a_sale_and_back(self):
        kept = self.kvar(self.second, vikt=2.8)
        first = self.send(self.dod(self.rabbit, 2025, 11, 12), kept)
        self.assertEqual(first.status_code, 200, first.get_json())
        second = self.send(self.sald(self.rabbit, "utanfor", 2025, 11, 20, kopare=BUYER), kept, revision=1)
        self.assertEqual(second.status_code, 200, second.get_json())
        self.assertEqual((self.stored().death_date, self.stored().current_herd.herd), (None, "GX1"))
        third = self.send(self.dod(self.rabbit, 2025, 11, 12), kept, revision=2)
        self.assertEqual(third.status_code, 200, third.get_json())
        self.assertEqual((self.stored().death_date, self.stored().current_herd.herd), (date(2025, 11, 12), "G9001"))
