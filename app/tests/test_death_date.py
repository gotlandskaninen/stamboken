"""
#15 and #428: a death date is tried against the birth, today and the rabbit's latest life sign on every path, by the
yearly report's own rules, and a sale after the death date is refused.
"""

import uuid
from datetime import date, datetime, timedelta

import utils.arsrapport as arsrapport
import utils.data_checks as data_checks
import utils.database as db
import utils.sale_proposal as sale_proposal
from utils.individual_commands import RecordAttestation, RecordDeath, execute, record_sale

from tests.arsrapport_fixtures import ArsrapportTest, _entry
from tests.ht_helpers import _void, ht_row, make_individual
from tests.test_sale_request import URL as REQUESTS

TODAY = date(2026, 1, 20)
BORN = date(2024, 5, 1)
BUYER = {"name": "Zelda Uniquebuyer", "town": "Visby", "postal_address": "Testgatan 1"}
WAY_ON = "Är uppgifterna i Stamboken fel, kontakta genbanksansvarig."
NOT_POSSIBLE = "Dödsdatumet kan inte vara före födelsen eller senare än i dag."
IMPOSSIBLE = f"{NOT_POSSIBLE} {WAY_ON}"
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

    def sold(self, day, rabbit=None, **sale):
        """A sale to G2 already in the register, by the genebank's manager."""
        rabbit = rabbit or self.rabbit
        record_sale(db.User.get_by_id(self.manager.id), rabbit.id, "G2", day, **sale)

    def stored(self, rabbit=None):
        return db.Individual.get_by_id((rabbit or self.rabbit).id)

    def correct(self, *events, void=(), rabbit=None, **fields):
        """The manager's correction of the history."""
        path = f"/api/v2/individual/{(rabbit or self.rabbit).number}/herd-tracking/corrections"
        return self.client.post(path, json={"events": list(events), "void_ids": list(void), **fields})

    def sale(self, rabbit=None):
        """The rabbit's active sale."""
        return db.HerdTracking.get(individual=rabbit or self.rabbit, voided_at=None, kind="TRANSFER")

    def undo_correction(self, operation, **fields):
        return self.client.post(f"/api/v2/herd-tracking/operations/{operation}/undo", json={"reason": "fel", **fields})

    def assert_no_event_after_death(self):
        self.assertEqual(data_checks.invariant_counts()["I7a"], 0)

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
        self.login("man")
        self.sold("2025-06-15")
        text = "Stamboken visar att kaninen levde 15 juni 2025. Dödsdatumet kan inte vara tidigare."
        self.assert_refused(self.patch(death_date="2025-06-14"), text)
        self.assertEqual(self.patch(death_date="2025-06-15").status_code, 200)

        db.Breeding.create(breeding_herd_id=self.h, mother=self.second, birth_date=date(2025, 8, 2), litter_size=3)
        text = "Stamboken visar att kaninen levde 2 augusti 2025. Dödsdatumet kan inte vara tidigare."
        self.assert_refused(self.patch(self.second, death_date="2025-08-01"), text)
        self.assertEqual(self.patch(self.second, death_date="2025-08-02").status_code, 200)

    def test_before_a_purchase_whose_day_is_not_known(self):
        self.login("man")
        self.sold("2025-06-30", month_only=True)
        text = "Stamboken visar att kaninen levde i juni 2025. Dödsdatumet kan inte vara tidigare."
        self.assert_refused(self.patch(death_date="2025-05-31"), text)
        # a sale given without its day is stored on the month's last, so the month itself is no refusal
        self.assertEqual(self.patch(death_date="2025-06-10").status_code, 200)

    def test_two_purchases_the_same_month_without_their_day(self):
        """Stored on the 20th and the 31st, bought on the 3rd and the 6th: only the month is known of either."""
        self.login("man")
        self.sold("2025-10-20", month_only=True)
        record_sale(db.User.get_by_id(self.manager.id), self.rabbit.id, "G1", "2025-10-31", month_only=True)
        self.login("owner")
        text = "Stamboken visar att kaninen levde i oktober 2025. Dödsdatumet kan inte vara tidigare."
        self.assert_refused(self.patch(death_date="2025-09-30"), f"{text} {WAY_ON}")
        self.assertEqual(self.patch(death_date="2025-10-10").status_code, 200)
        self.assert_no_event_after_death()

    def test_a_rabbit_without_a_birth_date(self):
        db.Breeding.update(birth_date=None).where(db.Breeding.id == self.rabbit.breeding_id).execute()
        self.assertEqual(self.patch(death_date="2025-06-10").status_code, 200)

    def test_a_fathers_litter_and_an_open_mating_do_not_refuse_the_death(self):
        """The litter may be another breeder's to put right; the nightly check counts each."""
        db.Breeding.create(breeding_herd_id=self.other_herd, father=self.rabbit, birth_date=date(2025, 8, 2))
        self.assertEqual(self.patch(death_date="2025-06-01").status_code, 200)
        self.assertEqual(data_checks.invariant_counts()["I7f"], 1)

        mated = {"breed_date": date(2025, 8, 2), "mother": self.second, "father": self.rabbit}
        db.Breeding.create(breeding_herd_id=self.other_herd, **mated)
        self.assertEqual(self.patch(self.second, death_date="2025-08-01").status_code, 200)
        counts = data_checks.invariant_counts()
        self.assertEqual((counts["I7d"], counts["I7f"]), (1, 2))

    def test_attested_and_dead_on_new_years_eve(self):
        """An attestation no report wrote ("Lever" for an old rabbit) has no report to change: that day is possible."""
        eve, morning = date(2026, 12, 31), datetime(2026, 12, 31, 9, tzinfo=arsrapport.STOCKHOLM)
        manager = db.User.get_by_id(self.manager.id)
        for on in (eve, date(2027, 1, 1)):
            with self.subTest(on=on.isoformat()):
                (rabbit,) = self.rabbits(self.h, 1, born=BORN)
                execute(manager, rabbit.id, lambda ctx: [RecordAttestation("G1", eve.isoformat())])
                db.IndividualCommand.update(created_at=morning).where(
                    db.IndividualCommand.individual == rabbit.id
                ).execute()
                self.at(on)
                text = "Stamboken visar att kaninen levde 31 december 2026. Dödsdatumet kan inte vara tidigare."
                self.assert_refused(self.patch(rabbit, death_date="2026-12-30"), f"{text} {WAY_ON}")
                self.assertEqual(self.patch(rabbit, death_date="2026-12-31").status_code, 200)

        # the old register's reports: no command, and a time of writing that the migration may have made of the date
        ht_row("ATTESTATION", herd=self.h, individual=self.rabbit, herd_tracking_date=eve, created_at=morning)
        text = f"Kaninen levde 31 december 2026 enligt en årsrapport. Välj ett senare datum. {WAY_ON}"
        self.assert_refused(self.patch(death_date="2026-12-31"), text)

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
        # who puts the register right is not told to contact themselves
        for name, text in (("skotare", IMPOSSIBLE), ("man", NOT_POSSIBLE), ("admin", NOT_POSSIBLE)):
            with self.subTest(user=name):
                self.login(name)
                self.assert_refused(self.patch(death_date="2026-01-21"), text)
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

    def test_undoing_the_undo_gives_the_old_date_back(self):
        """Undo gives back what was there, an impossible date too: the nightly check counts it (I7a)."""
        db.Individual.update(death_date=date(2025, 10, 1)).where(db.Individual.id == self.rabbit.id).execute()
        ht_row("ATTESTATION", herd=self.h, individual=self.rabbit, herd_tracking_date=date(2025, 12, 31))
        self.assertEqual(self.patch(death_date=None).status_code, 200)
        self.assertEqual(data_checks.invariant_counts()["I7a"], 0)
        op = db.IndividualCommand.get(individual=self.rabbit, command="ClearFields").operation_id
        response = self.client.post(f"/api/v2/individual-commands/{op}/undo")
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self.stored().death_date, date(2025, 10, 1))
        self.assertEqual(data_checks.invariant_counts()["I7a"], 1)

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

    def test_a_death_after_an_old_move_without_a_herd(self):
        """The old register has them, here as all it knows before a purchase whose day is not known."""
        rabbit = make_individual(self.other_herd, "G2-2499", BORN)  # no birth row
        manager = db.User.get_by_id(self.manager.id)
        record_sale(manager, rabbit.id, "G1", "2025-06-30", month_only=True)
        ht_row("TRANSFER", herd=None, individual=rabbit, herd_tracking_date=date(2025, 3, 1))
        self.assertEqual(self.dry(self.dod(rabbit, 2025, 6, 10)), [])
        self.dead("2025-06-10", rabbit)
        self.assert_no_event_after_death()

    def test_a_death_known_by_its_month_is_compared_by_the_month(self):
        self.at(date(2026, 1, 8))
        self.reported(self.h, self.dod(self.rabbit, 2026, 1), self.kvar(self.second, vikt=2.8))
        self.assertEqual(self.stored().death_date, date(2026, 1, 8))  # the month's last day, or the report's
        self.at(TODAY)
        self.login("man")
        response = self.patch(herd="G2", selling_date="2026-01-15")
        self.assertEqual(response.status_code, 200, response.get_json())

    def test_a_changed_note_does_not_make_a_death_known_by_its_day(self):
        self.at(date(2026, 1, 8))
        self.login("man")
        self.reported(self.h, self.dod(self.rabbit, 2026, 1), self.dod(self.second, 2026, None))
        self.at(TODAY)
        for rabbit in (self.rabbit, self.second):  # known by the month, and by the year
            self.assertEqual(self.patch(rabbit, death_note="sjuk").status_code, 200)
            self.assertEqual(self.patch(rabbit, butchered=True).status_code, 200)
            response = self.patch(rabbit, herd="G2", selling_date="2026-01-15")
            self.assertEqual(response.status_code, 200, response.get_json())
        self.assert_no_event_after_death()

    def test_a_death_the_register_knows_is_compared_by_the_day(self):
        self.login("man")
        self.dead("2025-10-31", rabbit := self.rabbits(self.h, 1, born=BORN)[0])
        self.assert_refused(self.patch(rabbit, herd="G2", selling_date="2025-11-01"), SOLD.format("31 oktober 2025"))

    def test_in_a_correction_of_the_history(self):
        self.login("man")
        self.dead("2025-10-10")
        late = {"kind": "TRANSFER", "date": "2025-11-05", "herd": "G2"}
        self.assert_refused(self.correct(late), SOLD.format("10 oktober 2025"))
        self.assertEqual(self.stored().current_herd.herd, "G1")
        self.assertEqual(self.correct({**late, "date": "2025-10-10"}).status_code, 201)
        # an old sale after the death can still be given its right herd, but no new day after it
        row = ht_row(
            "TRANSFER", from_herd=self.other_herd, herd=self.h, individual=self.rabbit, herd_tracking_date="2025-11-05"
        )
        third = db.Herd.create(genebank=self.gotland, herd="G3", is_active=True)
        moved = {**late, "date": "2025-11-06", "herd": third.herd}
        self.assert_refused(self.correct(moved, void=[row.id], reason="fel"), SOLD.format("10 oktober 2025"))
        response = self.correct({**moved, "date": "2025-11-05"}, void=[row.id], reason="fel")
        self.assertEqual(response.status_code, 201, response.get_json())

    def test_a_corrected_herd_keeps_that_the_day_of_the_sale_is_not_known(self):
        self.login("man")
        for herd in ("G3", "G4"):
            db.Herd.create(genebank=self.gotland, herd=herd, is_active=True)
        event = {"kind": "TRANSFER", "date": "2026-01-20", "herd": "G3"}
        for rabbit in (self.rabbit, self.second):
            self.sold("2026-01-20", rabbit, month_only=True)
        self.dead("2026-01-12")
        operation = str(uuid.uuid4())
        void = {"void": [self.sale().id], "reason": "fel"}
        self.assertEqual(self.correct(event, operation_id=operation, **void).status_code, 201)
        self.assert_no_event_after_death()
        self.assertEqual(self.undo_correction(operation).status_code, 200)
        self.assert_no_event_after_death()
        # corrected twice, and the death registered last
        for herd in ("G3", "G4"):
            void = {"void": [self.sale(self.second).id], "reason": "fel"}
            self.assertEqual(self.correct({**event, "herd": herd}, rabbit=self.second, **void).status_code, 201)
        self.assertEqual(self.patch(self.second, death_date="2026-01-12").status_code, 200)

    def test_a_correction_is_no_sale_and_no_life_sign(self):
        """It puts the history right on a day of its own: it refuses no death, and the nightly check counts it."""
        self.login("man")
        record_sale(db.User.get_by_id(self.manager.id), self.rabbit.id, "GX1", "2026-01-10", BUYER)
        event = {"kind": "CORRECTION", "date": "2026-01-14", "herd": "GX1"}
        self.assertEqual(self.correct(event, void=[self.sale().id], reason="fel").status_code, 201)
        self.assertEqual(self.patch(death_date="2026-01-12").status_code, 200)
        self.assertEqual(data_checks.invariant_counts()["I7a"], 1)

    def test_an_undone_correction_gives_an_old_sale_after_the_death_back(self):
        """The manager can take back a correction made by mistake; the nightly check counts the sale again."""
        self.login("man")
        self.sold("2025-11-05")
        db.Individual.update(death_date=date(2025, 10, 10)).where(db.Individual.id == self.rabbit.id).execute()
        operation = str(uuid.uuid4())
        event = {"kind": "TRANSFER", "date": "2025-10-01", "herd": "G2"}
        void = {"void": [self.sale().id], "reason": "fel", "operation_id": operation}
        self.assertEqual(self.correct(event, **void).status_code, 201)
        self.assert_no_event_after_death()
        response = self.undo_correction(operation)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(data_checks.invariant_counts()["I7a"], 1)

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
        text = f"Stamboken visar att kaninen levde 15 september 2025. Dödsdatumet kan inte vara tidigare. {WAY_ON}"
        self.assert_refused(self.patch(rabbit, death_date="2025-09-14"), text)
        self.assertEqual(self.patch(rabbit, death_date="2025-09-15").status_code, 200)


class TestTheReportIsSentBeforeNewYear(DeathDateCase):
    def test_a_death_the_same_year_is_led_to_the_report(self):
        """The report says 31 December, so the page has no later date to offer: the report is changed instead."""
        herd = db.Herd.create(genebank=self.gotland, herd="G9001", is_active=True)  # with this rabbit only
        self.owner.add_role("owner", herd.id)
        self.main_member(herd)
        (rabbit,) = self.rabbits(herd, 1, born=BORN)
        round_ = self.round(2026)
        db.YearlyReportRound.update(start_date=date(2026, 12, 1)).where(db.YearlyReportRound.id == round_.id).execute()
        self.at(date(2026, 12, 22))
        self.login("owner")
        url = "/besattning/G9001/2026/skicka"
        response = self.api("POST", url, **self.body(self.kvar(rabbit, vikt=2.8)))
        self.assertEqual(response.status_code, 200, response.get_json())

        text = "Årsrapporten säger att kaninen finns kvar 31 december 2026. Har den dött, ändra det i årsrapporten."
        self.assert_refused(self.patch(rabbit, death_date="2026-12-22"), f"{text} {WAY_ON}")
        self.at(date(2026, 12, 31))  # the day itself has no later date either
        self.assert_refused(self.patch(rabbit, death_date="2026-12-31"), f"{text} {WAY_ON}")
        self.at(date(2027, 1, 1))
        self.assert_refused(self.patch(rabbit, death_date="2026-12-31"), f"{text} {WAY_ON}")
        self.at(round_.end_date + timedelta(days=1))  # the round is closed: the member cannot change the report
        later = "Kaninen levde 31 december 2026 enligt en årsrapport. Välj ett senare datum."
        self.assert_refused(self.patch(rabbit, death_date="2026-12-31"), f"{later} {WAY_ON}")

        self.at(date(2026, 12, 22))  # the way on
        response = self.api("POST", url, **self.body(self.dod(rabbit, 2026, 12, 22), revision=1))
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self.stored(rabbit).death_date, date(2026, 12, 22))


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

    def test_a_death_a_manager_has_written_on_since_is_not_lost(self):
        """The manager's note, then Ändra: refused, as an undo of the report's death would take the date with it."""
        kept = self.kvar(self.second, vikt=2.8)
        (third,) = self.rabbits(self.h, 1, born=BORN)
        first = {self.rabbit: (2025, 11), third: (2025, 11, 12)}
        registered = {self.rabbit: date(2025, 11, 30), third: date(2025, 11, 12)}
        response = self.send(*(self.dod(rabbit, *when) for rabbit, when in first.items()), kept)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.login("man")
        for rabbit in first:
            self.assertEqual(self.patch(rabbit, death_note="sjuk").status_code, 200)
        self.login("owner")
        text = "Kaninen är redan registrerad som död {}. Genbanksansvarig kan rätta det."
        for rabbit, changed, when in (
            (self.rabbit, self.dod(self.rabbit, 2025, 11, 12), "i november 2025"),  # the day added
            (third, self.dod(third, 2025, 11, 12, slaktad=True), "12 november 2025"),
        ):
            with self.subTest(when):
                other = next(r for r in first if r != rabbit)
                response = self.send(changed, self.dod(other, *first[other]), kept, revision=1)
                stored = self.stored(rabbit)
                self.assertEqual((stored.death_date, stored.death_note), (registered[rabbit], "sjuk"))
                self.assertEqual(response.status_code, 422, response.get_json())
                self.assertEqual([r["message"] for r in response.get_json()["refusals"]], [text.format(when)])

        # the way on: the manager puts the day in, and the member's answer agrees with it
        self.login("man")
        self.assertEqual(self.patch(death_date="2025-11-12").status_code, 200)
        self.login("owner")
        response = self.send(self.dod(self.rabbit, 2025, 11, 12), self.dod(third, *first[third]), kept, revision=1)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual((self.stored().death_date, self.stored().death_note), (date(2025, 11, 12), "sjuk"))

    def assert_death_stays(self, *patches):
        """Dead 12 November by the report, then written on by the manager: another answer is refused, all is kept."""
        kept, text = self.kvar(self.second, vikt=2.8), "Kaninen är redan registrerad som död 12 november 2025."
        self.assertEqual(self.send(self.dod(self.rabbit, 2025, 11, 12), kept).status_code, 200)
        self.login("man")
        for fields in patches:
            self.assertEqual(self.patch(**fields).status_code, 200)
        self.login("owner")
        for changed in (
            self.sald(self.rabbit, "G2", 2025, 11, 20),
            self.sald(self.rabbit, "G2", 2025, 11, 5),
            self.kvar(self.rabbit, vikt=2.8),
            self.dod(self.rabbit, 2025, 11, 12, slaktad=True),
            self.dod(self.rabbit, 2025, 11),
        ):
            with self.subTest(str(changed[1])):
                response = self.send(changed, kept, revision=1)
                self.assertEqual((self.stored().death_date, self.stored().death_note), (date(2025, 11, 12), "sjuk"))
                self.assertEqual(response.status_code, 422, response.get_json())
                messages = [r["message"] for r in response.get_json()["refusals"]]
                self.assertEqual(messages, [f"{text} Genbanksansvarig kan rätta det."])

    def test_the_report_does_not_undo_a_death_with_a_managers_note(self):
        self.assert_death_stays({"death_note": "sjuk"})

    def test_the_report_does_not_undo_a_death_a_manager_changed_and_put_back(self):
        self.assert_death_stays({"death_date": "2025-11-14"}, {"death_date": "2025-11-12", "death_note": "sjuk"})

    def test_a_new_weight_leaves_a_death_another_has_written_on(self):
        """A rabbit dead in January has its weight on 31 December in the same answer."""

        def dead(vikt):
            dod = {"ar": 2026, "manad": 1, "dag": 8, "slaktad": False, "anteckning": None}
            return _entry(self.rabbit, "dod", vikt=vikt, dod=dod)

        kept = self.kvar(self.second, vikt=2.8)
        self.assertEqual(self.send(dead(2.8), kept).status_code, 200)
        self.login("man")
        self.assertEqual(self.patch(death_note="sjuk").status_code, 200)
        self.login("owner")
        response = self.send(dead(3.1), kept, revision=1)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual((self.stored().death_date, self.stored().death_note), (date(2026, 1, 8), "sjuk"))
        weights = db.Weight.select(db.Weight.weight).where(db.Weight.individual == self.rabbit.id)
        self.assertEqual([round(row.weight, 2) for row in weights], [3.1])

    def test_dra_tillbaka_leaves_a_death_another_has_written_on(self):
        dead, kept = self.dod(self.rabbit, 2025, 11, 12), self.kvar(self.second, vikt=2.8)
        self.assertEqual(self.send(dead, kept).status_code, 200)
        self.login("man")
        self.assertEqual(self.patch(death_note="sjuk").status_code, 200)
        self.login("owner")
        response = self.api("POST", "/besattning/G9001/2025/dra-tillbaka", revision=1)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual((self.stored().death_date, self.stored().death_note), (date(2025, 11, 12), "sjuk"))

    def test_a_death_after_a_sale_the_report_wrote(self):
        kept = self.kvar(self.second, vikt=2.8)
        self.assertEqual(self.send(self.sald(self.rabbit, "G2", 2026, 1, 10), kept).status_code, 200)
        self.login("man")
        text = "Stamboken visar att kaninen levde 10 januari 2026. Dödsdatumet kan inte vara tidigare."
        self.assert_refused(self.patch(death_date="2026-01-08"), text)
        self.assertEqual(self.patch(death_date="2026-01-12").status_code, 200)
        self.login("owner")
        response = self.send(self.sald(self.rabbit, "G2", 2026, 1, 10), self.kvar(self.second, vikt=2.9), revision=1)
        self.assertEqual(response.status_code, 200, response.get_json())

    def test_a_death_after_a_sale_the_report_wrote_without_its_day(self):
        """Skicka logs no month_only: the submission tells that the stored day, 20 January, is made up."""
        kept = self.kvar(self.second, vikt=2.8)
        self.assertEqual(self.send(self.sald(self.rabbit, "G2", 2026, 1), kept).status_code, 200)
        self.assertEqual(self.patch(death_date="2026-01-08").status_code, 403)  # the buyer's herd holds it now
        self.login("man")
        self.assertEqual(self.patch(death_date="2026-01-08").status_code, 200)

        # the day added later is the stored one: no row is written, so nothing is refused, but the nightly check counts
        self.assert_no_event_after_death()
        self.login("owner")
        response = self.send(self.sald(self.rabbit, "G2", 2026, 1, 20), kept, revision=1)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(data_checks.invariant_counts()["I7a"], 1)

    def test_a_day_added_to_the_sale_counts_for_a_later_death(self):
        kept = self.kvar(self.second, vikt=2.8)
        self.assertEqual(self.send(self.sald(self.rabbit, "G2", 2026, 1), kept).status_code, 200)
        self.assertEqual(self.send(self.sald(self.rabbit, "G2", 2026, 1, 20), kept, revision=1).status_code, 200)
        self.login("man")
        text = "Stamboken visar att kaninen levde 20 januari 2026. Dödsdatumet kan inte vara tidigare."
        self.assert_refused(self.patch(death_date="2026-01-08"), text)

    def test_an_old_sale_after_the_death_does_not_lock_the_report(self):
        sale = self.sald(self.rabbit, "G2", 2026, 1, 10)
        weighed = {**sale[1], "vikt": 2.7}
        self.assertEqual(self.send(sale, self.kvar(self.second, vikt=2.8)).status_code, 200)
        db.Individual.update(death_date=date(2026, 1, 8)).where(db.Individual.id == self.rabbit.id).execute()
        response = self.send((sale[0], weighed), self.kvar(self.second, vikt=2.8), revision=1)
        self.assertEqual(response.status_code, 200, response.get_json())
        # voided since, the same answer is a new sale
        _void(db.HerdTracking.get(individual=self.rabbit, kind="TRANSFER", voided_at=None), self.manager)
        response = self.send((sale[0], {**weighed, "vikt": 2.6}), self.kvar(self.second, vikt=2.8), revision=2)
        self.assertEqual(response.status_code, 422, response.get_json())

    def test_a_pending_proposal_does_not_lock_the_report_when_the_rabbit_dies(self):
        self.old_link_sales()
        sale = self.sald(self.rabbit, "utanfor", 2026, 1, 10, kopare=BUYER)
        kept = self.kvar(self.second, vikt=2.8)
        self.link_submit(self.h, self.body(sale, kept))
        self.dead("2026-01-08")
        again = self.sald(self.rabbit, "utanfor", 2026, 1, 10)
        self.link_submit(self.h, self.body((again[0], {**again[1], "vikt": 2.7}), kept, revision=1))
        proposal = db.SaleProposal.get(individual=self.rabbit)
        self.assertEqual(proposal.state, "foreslagen")
        with self.assertRaises(arsrapport.ArsrapportError) as ctx:  # the approval asks
            sale_proposal.approve(proposal, db.User.get_by_id(self.manager.id), now=arsrapport.now())
        self.assertEqual(ctx.exception.detail, SOLD.format("8 januari 2026"))

    def test_an_approved_proposal_without_its_day(self):
        self.old_link_sales()
        sale = self.sald(self.rabbit, "utanfor", 2025, 11, kopare=BUYER)
        self.link_submit(self.h, self.body(sale, self.kvar(self.second, vikt=2.8)))
        self.dead("2025-11-12")
        manager = db.User.get_by_id(self.manager.id)
        sale_proposal.approve(db.SaleProposal.get(individual=self.rabbit), manager, now=arsrapport.now())
        self.assertEqual(self.stored().current_herd.herd, "GX1")
        self.assert_no_event_after_death()
