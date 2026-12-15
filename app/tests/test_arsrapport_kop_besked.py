#!/usr/bin/env python3
"""
#540: a move into a herd whose report is in tells its main member (arsrapport.kop_godkant) and flags the status view,
whichever way the TRANSFER row is written. Synthetic herds and rabbits only.

isort:skip_file
"""

from datetime import date, timedelta
from unittest import mock

import utils.arsrapport as arsrapport
import utils.database as db
import utils.herd_tracking as ht
import utils.mail as mail
import utils.settings as settings
from herdbook import APP
from utils.individual_commands import record_sale

from tests.arsrapport_fixtures import ArsrapportTest

DAY0 = date(2026, 1, 10)
SOLD = date(2025, 10, 31)


def mails():
    return list(db.MailMessage.select().where(db.MailMessage.kind == "arsrapport.kop_godkant"))


class KopBeskedTest(ArsrapportTest):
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
        self.seller = db.Herd.create(genebank=self.gotland, herd="G9001", is_active=True)
        self.buyer = db.Herd.create(genebank=self.gotland, herd="G9002", is_active=True)
        self.main_member(self.seller, "g9001@example.invalid")
        self.member = self.main_member(self.buyer, "g9002@example.invalid")
        self.a, self.b, self.c = self.rabbits(self.seller, 3)
        self.manager_user = db.User.get_by_id(self.manager.id)

    def sell(self, rabbit, notify=True, when=SOLD, herd="G9002"):
        record_sale(self.manager_user, rabbit.id, herd, when.isoformat(), notify=notify)
        row = (
            db.HerdTracking.select()
            .where(db.HerdTracking.individual == rabbit.id)
            .order_by(db.HerdTracking.id.desc())
            .first()
        )
        db.HerdTracking.update(created_at=arsrapport.now()).where(db.HerdTracking.id == row.id).execute()
        return row

    def flag(self):
        self.login("man")
        response = self.client.get(f"/api/v2/arsrapport/2025/status?genebank_id={self.gotland.id}")
        self.assertEqual(response.status_code, 200)
        return {r["herd"]: r for r in response.get_json()["rows"]}["G9002"]["flags"]["kopt_efter_inskick"]

    def text(self, row):
        return mail.render(row.kind, mail.MAIL_KINDS[row.kind].build(row.params))[1]

    def test_a_sale_tells_a_buyer_whose_report_is_in(self):
        self.reported(self.buyer)
        row = self.sell(self.a)
        (queued,) = mails()
        self.assertEqual((queued.recipient_id, queued.ref_id), (self.member.id, row.id))
        self.assertIn(
            f"{self.a.number} är registrerad i din besättning från 31 oktober 2025. Öppna din årsrapport",
            self.text(queued),
        )
        self.assertEqual(self.flag(), 1)

    def test_no_mail_without_a_report_or_notify_or_in_a_closed_round(self):
        self.sell(self.a)  # no report yet
        self.reported(self.buyer)
        self.sell(self.b, notify=False)  # a script or a bulk fix
        self.at(self.round_.end_date + timedelta(days=1))
        self.sell(self.c)  # the round is closed
        self.assertEqual(mails(), [])

    def test_a_script_path_queues_nothing(self):
        self.reported(self.buyer)
        ht.record_herd_tracking(self.a, "G9002", SOLD, "TRANSFER", self.manager_user)
        ht.record_herd_tracking(self.b, "G9002", SOLD, "TRANSFER", self.manager_user, notify=False)
        self.assertEqual(mails(), [])

    def test_a_paper_report_is_flagged_but_not_mailed(self):
        self.reported(self.buyer, source="paper")
        self.sell(self.a)
        self.assertEqual(mails(), [])
        self.assertEqual(self.flag(), 1)

    def test_correction_mails_a_new_move_and_skips_a_corrected_one_whose_mail_went(self):
        self.reported(self.buyer)
        row = self.sell(self.a)
        db.MailMessage.update(status="sent").where(db.MailMessage.kind == "arsrapport.kop_godkant").execute()
        event = {"kind": "TRANSFER", "date": SOLD, "herd": self.buyer.herd}
        ht.correct_herd_tracking(self.b, self.manager_user, None, [], [event])  # the script path: notify is off
        self.assertEqual(len(mails()), 1)
        new = ht.correct_herd_tracking(
            self.a,
            self.manager_user,
            None,
            [row.id],
            [{**event, "date": date(2025, 10, 30)}],
            reason="Fel",
            notify=True,
        )
        self.assertEqual(len(mails()), 2)  # queued, but the first one went for a row since voided
        self.assertIsNone(mail.MAIL_KINDS["arsrapport.kop_godkant"].build(mails()[1].params))
        self.assertEqual(mails()[1].ref_id, new[0].id)
        ht.correct_herd_tracking(self.c, self.manager_user, None, [], [event], notify=True)  # a new move in
        self.assertEqual(len(mails()), 3)

    def test_a_correction_before_the_mail_goes_still_tells(self):
        self.reported(self.buyer)
        row = self.sell(self.a)
        event = {"kind": "TRANSFER", "date": date(2025, 10, 30), "herd": self.buyer.herd}
        ht.correct_herd_tracking(self.a, self.manager_user, None, [row.id], [event], reason="Fel", notify=True)
        first, second = mails()
        self.assertIsNone(mail.MAIL_KINDS[first.kind].build(first.params))
        self.assertIn("30 oktober 2025", self.text(second))

    def test_a_return_to_the_herd_tells_the_return_date(self):
        self.reported(self.buyer)
        self.sell(self.a)
        self.sell(self.a, when=date(2025, 11, 5), herd="G9001")
        self.sell(self.a, when=date(2025, 11, 20))
        first, second = mails()
        self.assertIsNone(mail.MAIL_KINDS[first.kind].build(first.params))
        self.assertIn("20 november 2025", self.text(second))

    def test_mail_queued_before_the_change_is_built_on_its_proposal(self):
        self.assertIsNone(mail.MAIL_KINDS["arsrapport.kop_godkant"].build({"proposal_id": 0}))

    def test_round_closed_or_report_withdrawn_before_sending(self):
        self.reported(self.buyer)
        self.sell(self.a)
        (queued,) = mails()
        self.at(self.round_.end_date + timedelta(days=1))
        self.assertIsNone(mail.MAIL_KINDS[queued.kind].build(queued.params))

    def test_voided_before_sending_and_moved_on_are_skipped(self):
        self.reported(self.buyer)
        row = self.sell(self.a)
        (queued,) = mails()
        ht.void_herd_tracking(row.id, self.manager_user, "Fel köpare")
        self.assertIsNone(mail.MAIL_KINDS[queued.kind].build(queued.params))
        self.assertEqual(self.flag(), 0)
        again = self.sell(self.a)  # written again for the same rabbit and report: its own mail
        self.assertEqual(len(mails()), 2)
        self.assertIsNotNone(mail.MAIL_KINDS[queued.kind].build(mails()[1].params))
        self.assertEqual(mails()[1].ref_id, again.id)

    def test_a_sale_undone_and_registered_again_tells_again(self):
        self.reported(self.buyer)
        row = self.sell(self.a)
        db.MailMessage.update(status="sent").where(db.MailMessage.kind == "arsrapport.kop_godkant").execute()
        ht.void_herd_tracking(row.id, self.manager_user, "Fel datum")
        self.sell(self.a, when=date(2025, 10, 30))
        _, second = mails()
        self.assertIn("30 oktober 2025", self.text(second))

    def test_unpromoted_rabbit_is_not_mailed_or_flagged(self):
        self.reported(self.buyer)
        self.sell(self.a)
        (queued,) = mails()
        db.Individual.update(voided=True).where(db.Individual.id == self.a.id).execute()
        self.assertIsNone(mail.MAIL_KINDS[queued.kind].build(queued.params))
        self.assertEqual(self.flag(), 0)

    def test_resold_in_the_same_year_is_not_flagged_or_mailed(self):
        self.reported(self.buyer)
        self.sell(self.a)
        (queued,) = mails()
        self.sell(self.a, when=date(2025, 11, 20), herd="G9001")
        self.assertEqual(self.flag(), 0)
        self.assertIsNone(mail.MAIL_KINDS[queued.kind].build(queued.params))

    def test_flag_goes_when_the_report_answers_the_rabbit(self):
        self.reported(self.buyer)
        self.sell(self.a)
        self.assertEqual(self.flag(), 1)
        self.at(DAY0 + timedelta(days=1))
        self.owner.add_role("owner", self.buyer.id)
        owner = db.User.get_by_id(self.owner.id)
        body = self.body(self.kvar(self.a, vikt=2.8), revision=1)
        arsrapport.submit(
            self.buyer,
            self.round_,
            arsrapport.report_access(owner, self.buyer),
            owner,
            arsrapport.parse_submission(body, paper=False),
        )
        self.assertEqual(self.flag(), 0)

    def test_a_rabbit_dead_before_the_year_ends_is_not_flagged(self):
        self.reported(self.buyer)
        self.sell(self.a)
        db.Individual.update(death_date=date(2025, 11, 20)).where(db.Individual.id == self.a.id).execute()
        self.assertEqual(self.flag(), 0)

    def test_a_corrected_move_keeps_the_answer_the_buyer_gave(self):
        self.reported(self.buyer)
        row = self.sell(self.a)
        self.at(DAY0 + timedelta(days=1))
        self.owner.add_role("owner", self.buyer.id)
        owner = db.User.get_by_id(self.owner.id)
        body = self.body(self.kvar(self.a, vikt=2.8), revision=1)
        access = arsrapport.report_access(owner, self.buyer)
        arsrapport.submit(self.buyer, self.round_, access, owner, arsrapport.parse_submission(body, paper=False))
        self.assertEqual(self.flag(), 0)
        self.at(DAY0 + timedelta(days=2))
        event = {"kind": "TRANSFER", "date": date(2025, 10, 30), "herd": self.buyer.herd}
        (new,) = ht.correct_herd_tracking(self.a, self.manager_user, None, [row.id], [event], reason="Fel datum")
        db.HerdTracking.update(created_at=arsrapport.now()).where(db.HerdTracking.id == new.id).execute()
        self.assertEqual(self.flag(), 0)

    def test_a_rabbit_attested_at_year_end_outside_the_report_is_not_flagged(self):
        self.reported(self.buyer)
        self.sell(self.a)
        self.assertEqual(self.flag(), 1)
        ht.record_herd_tracking(self.a, "G9002", date(2025, 12, 31), "ATTESTATION", self.manager_user)
        self.assertEqual(self.flag(), 0)

    def test_a_death_recorded_before_sending_cancels_the_mail(self):
        self.reported(self.buyer)
        self.sell(self.a)
        (queued,) = mails()
        db.Individual.update(death_date=date(2025, 11, 20)).where(db.Individual.id == self.a.id).execute()
        self.assertIsNone(mail.MAIL_KINDS[queued.kind].build(queued.params))

    def test_a_return_after_a_corrected_move_is_told(self):
        self.reported(self.buyer)
        row = self.sell(self.a)
        event = {"kind": "TRANSFER", "date": date(2025, 10, 30), "herd": self.buyer.herd}
        ht.correct_herd_tracking(self.a, self.manager_user, None, [row.id], [event], reason="Fel", notify=True)
        db.MailMessage.update(status="sent").where(db.MailMessage.id == mails()[0].id).execute()
        self.sell(self.a, when=date(2025, 11, 5), herd="G9001")
        self.sell(self.a, when=date(2025, 11, 20))
        last = max(mails(), key=lambda m: m.id)
        self.assertIn("20 november 2025", self.text(last))
