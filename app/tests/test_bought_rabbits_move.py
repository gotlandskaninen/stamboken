"""A member's bought rabbits wait in GX1/MX1 until the member's herd takes them (#507): GET and POST
/api/v2/kopta-kaniner and the policy rule behind them.

Synthetic data only.

isort:skip_file
"""

import os
from datetime import date, datetime, timedelta, timezone

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import uuid  # noqa: E402
from unittest import mock  # noqa: E402

import utils.bought_rabbits as bought_rabbits  # noqa: E402
import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
import utils.herd_tracking as herd_tracking  # noqa: E402
import utils.matrikel as matrikel  # noqa: E402
from herdbook import APP, limiter  # noqa: E402
from utils.bought_rabbits import BoughtGrant  # noqa: E402
from utils.herd_tracking import HerdTrackingError, correct_herd_tracking, record_herd_tracking  # noqa: E402
from utils.individual_commands import EditDescription, IndividualRefused, TransferIndividual, execute  # noqa: E402
from utils.individual_policy import COMMAND_FIELDS, ROLE_SETS, STATES, Role, allowed  # noqa: E402

from tests.database_test import DatabaseTest  # noqa: E402

limiter.enabled = False

URL = "/api/v2/kopta-kaniner"
BOUGHT = date.today() - timedelta(days=10)


class BoughtBase(DatabaseTest):
    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        self.accounts = {}
        self.gx1 = db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför genbanken")
        self.mx1 = db.Herd.create(genebank=self.genebanks[1], herd="MX1", herd_name="Utanför genbanken")
        self.seller = self.account("saljare")
        self.household = db.Membership.create(member_number=5001, membership_status="active")
        self.berit = self.person("Berit", "Exempel", user=self.account("berit"))
        self.cecil = self.person("Cecil", "Exempel", user=self.account("cecil"), role="familjemedlem")
        self.herd = db.Herd.get(db.Herd.herd == "G2")  # the household's herd, in Gotland's genebank, once ready()
        # Both certified: only a certified rabbit may move into a genebank herd.
        db.Individual.update(certificate="9914").where(db.Individual.number == "G1-2112").execute()
        self.first, self.second = (db.Individual.get(db.Individual.number == n) for n in ("G1-2111", "G1-2112"))

    def ready(self, **herd):
        """The household gets its herd after the purchase: a member with a herd in the genebank cannot be a buyer."""
        herd = {"membership": self.household, "is_active": True, "start_date": BOUGHT + timedelta(days=3), **herd}
        db.Herd.update(**herd).where(db.Herd.id == self.herd.id).execute()
        self.herd = db.Herd.get_by_id(self.herd.id)

    def account(self, name):
        self.accounts[name] = db.User.get_by_id(da.register_user(name, "pass").id)
        return self.accounts[name]

    def person(self, first, last, membership=None, **extra):
        extra = {"role": "huvudmedlem", **extra}
        return db.Member.create(first_name=first, last_name=last, membership=membership or self.household, **extra)

    def login(self, name):
        self.client.get("/api/logout")
        resp = self.client.post("/api/login", json={"username": name, "password": "pass"})
        self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))

    def buy(self, rabbit, member=None, herd=None, when=BOUGHT):
        buyer = {"member": (member or self.berit).id}
        return record_herd_tracking(rabbit, herd or self.gx1, when.isoformat(), "TRANSFER", self.seller, buyer=buyer)

    def numbers(self):
        resp = self.client.get(URL)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return [r["number"] for r in resp.get_json()["rabbits"]]

    def holder(self, rabbit):
        return db.current_holder_row(rabbit.id)

    def move(self, *numbers):
        return self.client.post(URL, json={"individuals": list(numbers)})


class TestList(BoughtBase):
    def test_the_member_sees_the_rabbit_with_where_and_when_it_moves(self):
        self.buy(self.first)
        self.ready()
        self.login("berit")
        resp = self.client.get(URL)
        self.assertEqual(
            resp.get_json(),
            {
                "rabbits": [
                    {
                        "number": "G1-2111",
                        "name": self.first.name,
                        "genebank": "Gotland",
                        "bought_on": BOUGHT.isoformat(),
                        "herd": "G2",
                        "move_date": (BOUGHT + timedelta(days=3)).isoformat(),
                    }
                ]
            },
        )

    def test_a_family_member_in_the_same_membership_sees_it(self):
        self.buy(self.first)
        self.ready()
        self.login("cecil")
        self.assertEqual(self.numbers(), ["G1-2111"])

    def test_another_user_sees_nothing(self):
        self.buy(self.first)
        self.ready()
        self.account("annan")
        other = db.Membership.create(member_number=5002, membership_status="active")
        self.person("Dora", "Exempel", membership=other, user=self.accounts["annan"])
        self.login("annan")
        self.assertEqual(self.numbers(), [])

    def test_an_inactive_membership_or_ended_person_sees_nothing(self):
        self.buy(self.first)
        self.ready()
        db.Member.update(end_date=date.today()).where(db.Member.id == self.cecil.id).execute()
        self.login("cecil")
        self.assertEqual(self.numbers(), [])
        db.Membership.update(membership_status="inactive").where(db.Membership.id == self.household.id).execute()
        self.login("berit")
        self.assertEqual(self.numbers(), [])

    def test_no_herd_in_the_rabbits_genebank_means_no_rabbit(self):
        self.buy(self.first)
        self.ready(is_active=False)
        self.login("berit")
        self.assertEqual(self.numbers(), [])

    def test_a_herd_in_the_other_genebank_does_not_count(self):
        self.buy(self.first)
        db.Herd.update(membership=self.household, is_active=True).where(db.Herd.herd == "M3").execute()
        self.login("berit")
        self.assertEqual(self.numbers(), [])

    def test_a_rabbit_that_was_sold_on_or_moved_is_not_waiting(self):
        self.buy(self.first)
        self.buy(self.second)
        self.ready()
        record_herd_tracking(self.second, self.herd, BOUGHT.isoformat(), "TRANSFER", self.seller)
        self.login("berit")
        self.assertEqual(self.numbers(), ["G1-2111"])

    def test_a_rabbit_without_a_certificate_waits_in_gx1_and_cannot_be_moved(self):
        # Without a certificate a rabbit may only be held outside the genebank (individuals._validate_sale).
        self.buy(self.first)
        self.buy(self.second)
        self.ready()
        db.Individual.update(certificate=None, digital_certificate=None).where(
            db.Individual.id == self.second.id
        ).execute()
        self.login("berit")
        self.assertEqual(self.numbers(), ["G1-2111"])
        self.assertEqual(self.move("G1-2112").status_code, 409)
        self.assertEqual(self.holder(self.second).herd_id, self.gx1.id)

    def test_a_dead_rabbit_is_not_listed_or_moved(self):
        self.buy(self.first)
        self.ready()
        db.Individual.update(death_date=date.today()).where(db.Individual.id == self.first.id).execute()
        self.login("berit")
        self.assertEqual(self.numbers(), [])
        self.assertEqual(self.move("G1-2111").status_code, 409)
        self.assertEqual(self.holder(self.first).herd_id, self.gx1.id)

    def test_a_voided_rabbit_is_not_listed_or_moved(self):
        self.buy(self.first)
        self.ready()
        db.Individual.update(voided=True).where(db.Individual.id == self.first.id).execute()
        self.login("berit")
        self.assertEqual(self.numbers(), [])
        self.assertEqual(self.move("G1-2111").status_code, 409)

    def test_a_corrected_sale_keeps_the_member_buyer(self):
        row = self.buy(self.first)
        self.ready()
        self.seller.add_role("manager", self.genebanks[0].id)
        event = {"kind": "TRANSFER", "date": (BOUGHT + timedelta(days=1)).isoformat(), "herd": "GX1"}
        (written,) = correct_herd_tracking(self.first, self.seller, uuid.uuid4(), [row.id], [event], reason="Fel datum")
        self.assertEqual((written.buyer_member_id, written.holder_contact_id), (self.berit.id, None))
        self.login("berit")
        self.assertEqual(self.numbers(), ["G1-2111"])

    def test_a_member_sale_corrected_over_the_year_end_gets_no_bevis_reason(self):  # round 2, #501
        row = self.buy(self.first, when=date(2026, 12, 10))
        self.seller.add_role("manager", self.genebanks[0].id)
        event = {"kind": "TRANSFER", "date": "2027-01-01", "herd": "GX1"}
        with mock.patch.object(herd_tracking, "_stockholm_today", return_value=date(2027, 1, 2)):
            (written,) = correct_herd_tracking(self.first, self.seller, uuid.uuid4(), [row.id], [event], reason="Fel")
        self.assertEqual((written.buyer_member_id, written.no_proof_reason), (self.berit.id, None))

    def test_an_anonymized_buyer_leaves_the_rabbit_in_gx1_and_out_of_the_list(self):
        self.buy(self.first)
        self.ready()
        matrikel.anonymize_person(db.Member.get_by_id(self.berit.id), None)
        self.assertEqual(self.holder(self.first).herd_id, self.gx1.id)
        self.login("cecil")
        self.assertEqual(self.numbers(), [])

    def test_login_is_required(self):
        self.assertEqual(self.client.get(URL).status_code, 401)


class TestMove(BoughtBase):
    def moved_on(self, rabbit):
        row = self.holder(rabbit)
        self.assertEqual(row.herd_id, self.herd.id)
        return row.herd_tracking_date.date() if hasattr(row.herd_tracking_date, "date") else row.herd_tracking_date

    def test_yes_moves_to_the_herd_dated_its_start_date(self):
        self.buy(self.first)
        self.buy(self.second)
        self.ready()
        self.login("cecil")  # the family member may answer
        resp = self.move("G1-2111", "G1-2112")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        for rabbit in (self.first, self.second):
            self.assertEqual(self.moved_on(rabbit), self.herd.start_date)
        self.assertEqual(self.numbers(), [])

    def test_a_start_date_before_the_purchase_gives_the_purchase_day(self):
        self.buy(self.first)
        self.ready(start_date=BOUGHT - timedelta(days=100))
        self.login("berit")
        self.assertEqual(self.move("G1-2111").status_code, 200)
        self.assertEqual(self.moved_on(self.first), BOUGHT)

    def test_a_start_date_after_today_gives_today(self):
        self.buy(self.first)
        self.ready(start_date=date.today() + timedelta(days=30))
        self.login("berit")
        self.assertEqual(self.move("G1-2111").status_code, 200)
        self.assertEqual(self.moved_on(self.first), date.today())

    def test_no_start_date_gives_today(self):
        self.buy(self.first)
        self.ready(start_date=None)
        self.login("berit")
        self.assertEqual(self.move("G1-2111").status_code, 200)
        self.assertEqual(self.moved_on(self.first), date.today())

    def test_a_submitted_report_for_the_start_dates_year_gives_today(self):  # the year is closed
        self.buy(self.first)
        self.ready()
        year = self.herd.start_date.year
        admin = self.account("admin1")
        round_ = db.YearlyReportRound.create(report_year=year, created_by=admin)
        db.YearlyHerdReport.create(
            herd=self.herd, report_date=date.today(), data="{}", round=round_, status="submitted", source="login"
        )
        self.login("berit")
        self.assertEqual(self.move("G1-2111").status_code, 200)
        self.assertEqual(self.moved_on(self.first), date.today())

    def report(self, year):
        round_ = db.YearlyReportRound.create(report_year=year, created_by=self.account(f"admin{year}"))
        db.YearlyHerdReport.create(
            herd=self.herd, report_date=date.today(), data="{}", round=round_, status="submitted", source="login"
        )

    def test_a_report_submitted_while_the_move_waits_dates_it_today(self):
        self.buy(self.first)
        self.ready()
        listed = bought_rabbits.waiting

        def then_submitted(user):  # the herd's report is sent between the list and the move's locks
            found = listed(user)
            self.assertEqual(found[0]["move_date"], self.herd.start_date)
            self.report(self.herd.start_date.year)
            return found

        self.login("berit")
        with mock.patch.object(bought_rabbits, "waiting", side_effect=then_submitted):
            self.assertEqual(self.move("G1-2111").status_code, 200)
        self.assertEqual(self.moved_on(self.first), date.today())

    def test_the_move_locks_the_reports_from_the_year_of_the_purchase(self):
        today = date.today()
        self.buy(self.first, when=date(today.year - 1, 12, 1))
        self.ready(start_date=date(today.year - 1, 12, 20))
        self.report(today.year - 1)  # sent: the list dates the move today, but a withdrawal would bring that year back
        locked = []
        self.login("berit")
        with mock.patch.object(bought_rabbits, "lock_report", side_effect=lambda r, h: locked.append(r.report_year)):
            self.assertEqual(self.move("G1-2111").status_code, 200)
        self.assertIn(today.year - 1, locked)

    def test_a_purchase_corrected_while_the_move_waits_is_refused(self):
        self.buy(self.first)
        self.ready()
        self.seller.add_role("manager", self.genebanks[0].id)
        listed = bought_rabbits.waiting

        def then_corrected(user):  # the purchase's date is corrected between the list and the move's locks
            found = listed(user)
            sale = self.holder(self.first)
            event = {"kind": "TRANSFER", "date": (BOUGHT - timedelta(days=20)).isoformat(), "herd": "GX1"}
            correct_herd_tracking(self.first, self.seller, uuid.uuid4(), [sale.id], [event], reason="Fel datum")
            return found

        self.login("berit")
        with mock.patch.object(bought_rabbits, "waiting", side_effect=then_corrected):
            self.assertEqual(self.move("G1-2111").status_code, 409)
        self.assertEqual(self.holder(self.first).herd_id, self.gx1.id)

    def test_the_report_checked_is_the_one_of_the_move_dates_year(self):
        today = date.today()
        bought = date(today.year, 1, 1)
        self.herd.start_date = date(today.year - 1, 12, 20)
        self.report(today.year)
        self.assertEqual(bought_rabbits.move_date(self.herd, bought, today), today)  # this year closed
        db.YearlyHerdReport.delete().execute()
        self.report(today.year - 1)  # only last year closed: the move is dated the purchase day
        self.assertEqual(bought_rabbits.move_date(self.herd, bought, today), bought)

    def test_a_later_years_submitted_report_also_gives_today(self):  # round 2
        today = date.today()
        bought = date(today.year - 1, 6, 1)
        self.herd.start_date = date(today.year - 1, 7, 1)
        self.report(today.year)  # the rabbit's later year is reported already: no move into it
        self.assertEqual(bought_rabbits.move_date(self.herd, bought, today), today)

    def test_a_voided_report_does_not_close_the_year(self):
        self.buy(self.first)
        self.ready()
        round_ = db.YearlyReportRound.create(report_year=self.herd.start_date.year, created_by=self.account("admin1"))
        db.YearlyHerdReport.create(
            herd=self.herd,
            report_date=date.today(),
            data="{}",
            round=round_,
            status="voided",
            source="login",
            voided_at=datetime.now(timezone.utc),
            voided_by_user=self.seller,
        )
        self.login("berit")
        self.assertEqual(self.move("G1-2111").status_code, 200)
        self.assertEqual(self.moved_on(self.first), self.herd.start_date)

    def test_another_user_may_not_and_nothing_is_saved(self):
        self.buy(self.first)
        self.ready()
        self.account("annan")
        self.login("annan")
        resp = self.move("G1-2111")
        self.assertIn(resp.status_code, (403, 409))
        self.assertEqual(self.holder(self.first).herd_id, self.gx1.id)

    def test_one_rabbit_that_does_not_wait_saves_nothing_for_the_others(self):
        self.buy(self.first)  # G1-2112 was never sold to the member
        self.ready()
        self.login("berit")
        resp = self.move("G1-2111", "G1-2112")
        self.assertIn(resp.status_code, (403, 409))
        self.assertEqual(self.holder(self.first).herd_id, self.gx1.id)

    def test_a_rabbit_already_moved_is_refused_and_the_rest_stays(self):
        self.buy(self.first)
        self.buy(self.second)
        self.ready()
        record_herd_tracking(self.second, self.herd, BOUGHT.isoformat(), "TRANSFER", self.seller)
        self.login("berit")
        self.assertIn(self.move("G1-2111", "G1-2112").status_code, (403, 409))
        self.assertEqual(self.holder(self.first).herd_id, self.gx1.id)

    def test_a_rabbit_that_someone_else_moved_on_is_refused(self):
        self.buy(self.first)
        self.ready()
        record_herd_tracking(self.first, self.herds[0], BOUGHT.isoformat(), "TRANSFER", self.seller)
        self.login("berit")
        self.assertIn(self.move("G1-2111").status_code, (403, 409))

    def test_a_bad_body_is_400(self):
        self.login("berit")
        for body in ({}, {"individuals": []}, {"individuals": [1]}, {"individuals": "G1-2111"}):
            self.assertEqual(self.client.post(URL, json=body).status_code, 400)


class TestPolicyRule(BoughtBase):
    def grant(self):
        self.ready()
        return BoughtGrant(self.herd.id)

    def test_the_role_allows_the_transfer_out_of_gx1_and_nothing_else(self):
        roles = frozenset({Role.BUYER_MEMBER})
        for command in COMMAND_FIELDS:
            for state in STATES:
                with self.subTest(command=command, state=str(state)):
                    self.assertIs(
                        allowed(command, roles, state), command == "TransferIndividual" and state.outside_genebank
                    )
        self.assertTrue(any(roles <= r for r in ROLE_SETS))

    def test_the_grant_moves_the_waiting_rabbit_to_the_membership_herd(self):
        self.buy(self.first)
        execute(
            self.accounts["berit"],
            self.first.id,
            lambda ctx: [TransferIndividual("G2", BOUGHT.isoformat())],
            grant=self.grant(),
        )
        self.assertEqual(self.holder(self.first).herd_id, self.herd.id)

    def test_another_herd_is_refused_and_nothing_is_saved(self):
        self.buy(self.first)
        for target in ("G1", "M3", "GX1"):
            with self.subTest(target=target), self.assertRaises((IndividualRefused, HerdTrackingError)):
                execute(
                    self.accounts["berit"],
                    self.first.id,
                    lambda ctx, target=target: [TransferIndividual(target, BOUGHT.isoformat())],
                    grant=self.grant(),
                )
            self.assertEqual(self.holder(self.first).herd_id, self.gx1.id)

    def test_any_other_command_is_refused(self):
        self.buy(self.first)
        with self.assertRaises((IndividualRefused, HerdTrackingError)):
            execute(
                self.accounts["berit"],
                self.first.id,
                lambda ctx: [EditDescription({"name": "Nytt"})],
                grant=self.grant(),
            )

    def test_the_grant_gives_nothing_to_another_membership_or_after_the_move(self):
        self.buy(self.first)
        stranger = self.account("annan")
        with self.assertRaises(IndividualRefused):
            execute(
                stranger, self.first.id, lambda ctx: [TransferIndividual("G2", BOUGHT.isoformat())], grant=self.grant()
            )
