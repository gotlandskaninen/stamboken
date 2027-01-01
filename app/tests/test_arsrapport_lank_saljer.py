#!/usr/bin/env python3
"""
Tests for a sale reported through the yearly report's link, registered at Skicka without an approval (#897).
Synthetic herds, rabbits and buyers only.

isort:skip_file
"""

import json
import uuid
from datetime import date, timedelta
from unittest import mock

import utils.arsrapport as arsrapport
import utils.database as db
import utils.herd_tracking as herd_tracking
import utils.mail as mail
import utils.purchase_notice as purchase_notice
import utils.report_code as report_code
import utils.sale_proposal as sp
import utils.settings as settings
from herdbook import APP
from utils.arsrapport import ArsrapportError
from utils.report_code import CodeActor

from tests.arsrapport_fixtures import ArsrapportTest

DAY0 = date(2026, 1, 10)
SOLD_ON = date(2025, 10, 3)
BUYER = {
    "name": "Zelda Linkbuyer",
    "town": "Visby",
    "postal_address": "Testgatan 1",
    "contact_consent": True,
    "email": "zelda@example.com",
}
OTHER = {**BUYER, "name": "Ylva Annankopare", "email": "ylva@example.com"}


def sales(rabbit, active=True):
    query = db.HerdTracking.select().where(db.HerdTracking.individual == rabbit.id, db.HerdTracking.kind == "TRANSFER")
    return list((query.where(db.ht_not_voided()) if active else query).order_by(db.HerdTracking.id))


class LinkSellsTest(ArsrapportTest):
    def setUp(self):
        super().setUp()
        context = APP.app_context()  # request_hash reads the app's secret key
        context.push()
        self.addCleanup(context.pop)
        self.enterContext(mock.patch.multiple(settings.mail, link_secret="test-link-secret", link_hosts=[]))
        self.day(0)
        self.round_ = self.round(2025)
        self.h = db.Herd.create(genebank=self.gotland, herd="G9001", herd_name="Testbesättning", is_active=True)
        self.g9002 = db.Herd.create(genebank=self.gotland, herd="G9002", is_active=True)
        db.Herd.create(genebank=self.gotland, herd="GX1", is_active=True)
        self.owner.add_role("owner", self.h.id)
        self.main_member(self.h, "g9001@example.com")
        self.a, self.b = self.rabbits(self.h, 2)
        self.code = self.new_code()

    def day(self, n):
        self.at(DAY0 + timedelta(days=n))

    def new_code(self):
        member = db.Member.get(db.Member.membership == self.h.membership_id)
        return report_code.issue_code(self.h, self.round_, member, now=arsrapport.now())

    def actor(self, who):
        if who == "link":
            return arsrapport.code_access(self.h, self.round_, [self.code.id]), CodeActor(self.code)
        user = db.User.get_by_id(self.owner.id)
        return arsrapport.report_access(user, self.h), user

    def send(self, *entries, who="link", body=None, **fields):
        sub = arsrapport.parse_submission(body or self.body(*entries, **fields), paper=False)
        return arsrapport.submit(self.h, self.round_, *self.actor(who), sub)

    def withdraw(self, revision, who="link"):
        return arsrapport.withdraw(self.h, self.round_, *self.actor(who), revision=revision)

    def view(self, who="link"):
        return arsrapport.report_view(self.h, self.round_, *self.actor(who))

    def row(self, rabbit, who="link"):
        return next(row for row in self.view(who)["rabbits"] if row["id"] == rabbit.id)

    def refused(self, call, status=422):
        with self.assertRaises(ArsrapportError) as caught:
            call()
        self.assertEqual(caught.exception.status, status)
        return [(r["individual_id"], r["code"]) for r in caught.exception.extra.get("refusals", [])]

    def outside(self, buyer, day=3, rabbit=None):
        return self.sald(rabbit or self.a, "utanfor", 2025, 10, day, kopare=buyer)

    def kept(self, vikt=2.8):
        return self.kvar(self.b, vikt=vikt)

    def buyer_mails(self):
        rows = db.MailMessage.select().where(db.MailMessage.recipient_kind == "buyer_contact")
        return [(m.kind, m.status) for m in rows.order_by(db.MailMessage.id)]

    def no_proposals(self):
        self.assertFalse(db.SaleProposal.select().exists())
        self.assertFalse(db.InboxItem.select().exists())

    # The sale itself

    def test_a_sale_to_another_herd_is_registered_at_skicka_as_the_links(self):
        receipt = self.send(self.sald(self.a, "G9002", 2025, 10, 3), self.kept())
        (sale,) = sales(self.a)
        self.assertEqual(
            (sale.from_herd_id, sale.herd_id, sale.herd_tracking_date, sale.signature_id, sale.access_code_id),
            (self.h.id, self.g9002.id, SOLD_ON, None, self.code.id),
        )
        command = db.IndividualCommand.get(db.IndividualCommand.command == "TransferIndividual")
        self.assertEqual((command.actor_id, command.access_code_id), (None, self.code.id))
        self.assertEqual((receipt["summary"]["salda"], receipt["summary"]["vantar"]), (1, 0))
        row = db.MailMessage.get(db.MailMessage.kind == "arsrapport.kvitto")
        _, text = mail.render("arsrapport.kvitto", arsrapport._kvitto(row.params))  # pylint: disable=protected-access
        self.assertNotIn("väntar på genbanksansvarig", text)
        self.no_proposals()

    def test_a_sale_outside_with_its_buyer(self):
        self.send(self.outside(BUYER), self.kept())
        (sale,) = sales(self.a)
        self.assertEqual((sale.herd.herd, sale.access_code_id), ("GX1", self.code.id))
        contact = sale.holder_contact
        self.assertEqual((contact.name, contact.email), (BUYER["name"], BUYER["email"]))
        # the column must name an account: the one that activated the round
        self.assertEqual(contact.created_by_user_id, self.admin.id)
        self.assertEqual(self.buyer_mails(), [("kopare.information", "queued")])
        self.no_proposals()
        for who in ("link", "owner"):  # nobody reads the buyer back in the report
            self.assertNotIn("Zelda", json.dumps(self.view(who)))
            self.assertNotIn("zelda", json.dumps(self.view(who)))

    def test_a_sale_outside_without_its_buyer(self):
        self.assertEqual(
            self.refused(lambda: self.send(self.outside(None), self.kept())), [(self.a.id, "kopare_saknas")]
        )
        self.send(self.outside({"not_recorded": True}), self.kept())
        (sale,) = sales(self.a)
        self.assertEqual((sale.herd.herd, sale.holder_contact_id), ("GX1", None))
        self.assertEqual(self.buyer_mails(), [])
        self.no_proposals()

    def test_a_january_sale_attests_the_rabbit_and_registers_the_sale(self):
        self.send(self.sald(self.a, "G9002", 2026, 1, 5), self.kept())
        kinds = [
            row.kind
            for row in db.HerdTracking.select()
            .where(db.HerdTracking.individual == self.a.id, db.ht_not_voided())
            .order_by(db.HerdTracking.id)
        ]
        self.assertEqual(kinds, ["BIRTH", "ATTESTATION", "TRANSFER"])

    def test_a_round_no_longer_activated_is_refused_and_writes_nothing(self):  # no account to name: never a 500
        access = self.actor("link")
        sub = arsrapport.parse_submission(self.body(self.outside(BUYER), self.kept()), paper=False)
        db.YearlyReportRoundGenebank.delete().execute()
        refused = self.refused(lambda: arsrapport.submit(self.h, self.round_, *access, sub))
        self.assertEqual(refused, [(None, "rundan_stangd")])
        self.assertEqual(sales(self.a), [])
        self.assertFalse(db.BuyerContact.select().exists())

    def test_the_dialogs_save_waits_for_skicka(self):
        sald = {"till": "G9002", "ar": 2025, "manad": 10, "dag": 3, "kopare": None}
        with self.assertRaises(ArsrapportError) as caught:
            arsrapport.sell_now(self.h, self.round_, *self.actor("link"), self.a.id, sald)
        self.assertEqual(caught.exception.status, 403)
        self.assertEqual(caught.exception.detail, "Försäljningen registreras när du skickar rapporten.")

    def test_a_rabbit_that_moved_meanwhile_is_not_sold_from_its_new_herd(self):
        herd_tracking.record_herd_tracking(self.a, self.g9002, date(2025, 9, 1), "TRANSFER", self.admin)
        refused = self.refused(lambda: self.send(self.sald(self.a, "utanfor", 2025, 10, 3, kopare=BUYER), self.kept()))
        self.assertEqual([rabbit for rabbit, _ in refused], [self.a.id])
        self.assertEqual([sale.herd_id for sale in sales(self.a)], [self.g9002.id])

    # The buyer's herd

    def test_the_buyers_report_is_told_and_its_notice_closes(self):
        buyer = self.main_member(self.g9002, "g9002@example.com")
        (own,) = self.rabbits(self.g9002, 1)
        code = report_code.issue_code(self.g9002, self.round_, buyer, now=arsrapport.now())
        access = arsrapport.code_access(self.g9002, self.round_, [code.id])
        body = self.body(self.kvar(own, vikt=2.8))
        arsrapport.submit(
            self.g9002, self.round_, access, CodeActor(code), arsrapport.parse_submission(body, paper=False)
        )
        notice = purchase_notice.report_purchase(
            self.g9002,
            self.round_,
            access,
            CodeActor(code),
            number=self.a.number,
            from_herd="G9001",
            date=SOLD_ON,
        )
        self.send(self.sald(self.a, "G9002", 2025, 10, 3), self.kept())
        told = db.MailMessage.get(db.MailMessage.kind == "arsrapport.kop_godkant")
        self.assertEqual(told.recipient_id, buyer.id)
        arsrapport.report_view(self.g9002, self.round_, access, CodeActor(code))
        self.assertEqual(db.InboxItem.get_by_id(notice.id).state, "klar")

    # Ändra and Dra tillbaka

    def test_the_link_changes_its_own_sale(self):
        self.send(self.sald(self.a, "G9002", 2025, 10, 3), self.kept())
        self.assertNotIn("sale_locked", self.row(self.a))
        self.day(1)
        self.send(self.sald(self.a, "G9002", 2025, 11, 5), self.kept(), revision=1)
        self.assertEqual([s.herd_tracking_date for s in sales(self.a)], [date(2025, 11, 5)])
        self.code = self.reissued()  # a new link to the same herd is still the link
        self.send(self.outside(BUYER), self.kept(), revision=2)
        self.assertEqual([s.herd.herd for s in sales(self.a)], ["GX1"])
        self.send(self.kvar(self.a, vikt=2.8), self.kept(), revision=3)
        self.assertEqual(sales(self.a), [])
        self.assertFalse(db.BuyerContact.select().exists())
        self.no_proposals()

    def reissued(self):
        report_code.revoke(self.code, now=arsrapport.now())
        return self.new_code()

    def test_the_link_takes_back_its_own_sale(self):
        self.send(self.outside(BUYER), self.kept())
        self.day(1)
        view = self.withdraw(1)
        self.assertEqual(sales(self.a), [])
        self.assertNotIn("Zelda", json.dumps(view))
        self.assertNotIn("kept_buyer_date", next(r for r in view["rabbits"] if r["id"] == self.a.id))
        draft = {**db.YearlyReportDraft.get().data, "revision": None}
        refused = self.refused(lambda: self.send(body={**draft, "submission_key": str(uuid.uuid4())}))
        self.assertEqual(refused, [(self.a.id, "kopare_saknas")])  # the link types the buyer again
        self.send(self.outside(BUYER), self.kept())
        self.assertEqual([s.holder_contact.name for s in sales(self.a)], [BUYER["name"]])
        self.assertEqual(db.BuyerContact.select().count(), 1)  # the earlier one went with the draft

    def test_the_owners_sale_stays_while_the_links_goes(self):
        self.send(self.outside(BUYER), self.kept(), who="owner")
        self.assertTrue(self.row(self.a)["sale_locked"])
        self.assertNotIn("sale_locked", self.row(self.a, "owner"))
        self.day(1)
        for entry in (self.kvar(self.a, vikt=2.8), self.outside(OTHER), self.outside(OTHER, day=4)):
            refused = self.refused(lambda entry=entry: self.send(entry, self.kept(), revision=1))
            self.assertEqual(refused, [(self.a.id, "salj_via_lank")])
        stored = self.outside(None)  # as submitted: no buyer
        self.send(stored, self.sald(self.b, "G9002", 2025, 10, 3), revision=1)
        self.assertEqual(len(sales(self.b)), 1)
        self.withdraw(2)
        self.assertEqual([s.holder_contact.name for s in sales(self.a)], [BUYER["name"]])
        self.assertEqual(sales(self.b), [])

    def test_a_sale_the_owner_changed_is_the_owners(self):
        self.send(self.sald(self.a, "G9002", 2025, 10, 3), self.kept())
        self.day(1)
        self.send(self.sald(self.a, "G9002", 2025, 11, 5), self.kept(), who="owner", revision=1)
        refused = self.refused(lambda: self.send(self.kvar(self.a, vikt=2.8), self.kept(), revision=2))
        self.assertEqual(refused, [(self.a.id, "salj_via_lank")])

    def test_the_link_takes_no_buyer_the_owner_typed(self):
        self.send(self.outside(BUYER), self.kept(), who="owner")
        self.withdraw(1, who="owner")
        self.assertIn("kept_buyer_date", self.row(self.a, "owner"))
        self.assertNotIn("kept_buyer_date", self.row(self.a))
        draft = {**db.YearlyReportDraft.get().data, "revision": None}
        refused = self.refused(lambda: self.send(body={**draft, "submission_key": str(uuid.uuid4())}))
        self.assertEqual(refused, [(self.a.id, "kopare_saknas")])

    # A proposal that waited when the change went out

    def old_proposal(self, entry):
        """The link's first report as before #897, then the code of today."""
        write, follow = arsrapport._write, arsrapport._follow_proposals
        self.old_link_sales()
        self.send(entry, self.kept())
        self.enterContext(mock.patch.multiple(arsrapport, _write=write, _follow_proposals=follow))
        self.assertEqual(sales(self.a), [])
        return db.SaleProposal.get()

    def state(self, proposal):
        return db.SaleProposal.get_by_id(proposal.id).state

    def test_a_waiting_proposal_stands_through_another_change_and_is_approved_once(self):
        proposal = self.old_proposal(self.outside(BUYER))
        self.assertNotIn("sale_locked", self.row(self.a))
        receipt = self.send(self.outside(None), self.kept(vikt=3.0), revision=1)
        self.assertEqual((self.state(proposal), sales(self.a), receipt["summary"]["vantar"]), ("foreslagen", [], 1))
        sp.approve(proposal, db.User.get_by_id(self.manager.id), now=arsrapport.now())
        self.assertEqual(len(sales(self.a)), 1)
        self.assertTrue(self.row(self.a)["sale_locked"])  # the manager registered it
        changed = (self.sald(self.a, "G9002", 2025, 11, 5), self.kept(vikt=3.0))
        self.assertEqual(self.refused(lambda: self.send(*changed, revision=2)), [(self.a.id, "senare_handelse")])
        self.assertEqual(len(sales(self.a, active=False)), 1)

    def test_a_changed_sale_replaces_the_waiting_proposal_and_sells_once(self):
        proposal = self.old_proposal(self.sald(self.a, "G9002", 2025, 10, 3))
        self.send(self.sald(self.a, "G9002", 2025, 11, 5), self.kept(), revision=1)
        self.assertEqual(self.state(proposal), "atertagen")
        self.assertEqual([s.herd_tracking_date for s in sales(self.a)], [date(2025, 11, 5)])
        self.assertEqual(db.InboxItem.get().state, "skrap")
        self.refused(lambda: sp.approve(proposal, db.User.get_by_id(self.manager.id), now=arsrapport.now()), 409)
        self.assertEqual(len(sales(self.a, active=False)), 1)

    def test_a_rejected_proposal_is_sold_when_the_link_sends_it_again(self):
        proposal = self.old_proposal(self.sald(self.a, "G9002", 2025, 10, 3))
        manager = db.User.get_by_id(self.manager.id)
        sp.reject(proposal, manager, reason="Fel datum", then="valj_igen", now=arsrapport.now())
        self.send(self.sald(self.a, "G9002", 2025, 11, 5), self.kept(), revision=2)
        self.assertEqual((self.state(proposal), len(sales(self.a))), ("avvisad", 1))

    # Mails to addresses the link types

    def test_a_new_address_on_the_same_rabbit_replaces_the_buyer_and_is_mailed(self):
        self.send(self.outside(BUYER), self.kept())
        self.send(self.outside({**BUYER, "phone": "070-1234567"}), self.kept(), revision=1)
        self.send(self.outside(OTHER), self.kept(), revision=2)
        self.assertEqual([s.holder_contact.email for s in sales(self.a)], [OTHER["email"]])
        self.assertEqual(db.BuyerContact.select().count(), 1)
        # the first buyer's unsent mail goes with the buyer, and an address sent again is not mailed twice
        self.assertEqual([status for _, status in self.buyer_mails()][-1], "queued")
        self.assertEqual([status for _, status in self.buyer_mails()].count("queued"), 1)

    def change(self, n, revision, who="link"):
        """The n:th new buyer of a, with b's sale as the form sends one already reported."""
        new = self.outside({**BUYER, "email": f"ny{n}@example.com"})
        return self.send(new, self.outside(None, rabbit=self.b), who=who, revision=revision)

    def test_changed_buyers_stop_at_the_days_limit(self):
        with mock.patch.object(arsrapport, "LINK_RESALES", 2):
            self.send(self.outside(BUYER), self.outside(OTHER, rabbit=self.b))
            for n in (1, 2, 3):
                self.change(n, n)
            with self.assertRaises(ArsrapportError) as caught:
                self.change(4, 4)
            self.assertEqual((caught.exception.status, caught.exception.detail), (429, arsrapport.LINK_RESALES_DETAIL))
            (sale,) = sales(self.a)  # the report and the sale stand as they were
            self.assertEqual(sale.holder_contact.email, "ny3@example.com")
            self.assertEqual(self.view()["report"]["revision"], 4)
            self.code = self.reissued()  # a new link does not start the count again
            self.refused(lambda: self.change(4, 4), 429)
            to_herd = self.sald(self.a, "G9002", 2025, 10, 3)  # whose main member may be mailed
            self.refused(lambda: self.send(to_herd, self.outside(None, rabbit=self.b), revision=4), 429)
            self.send(self.kvar(self.a, vikt=2.8), self.outside(None, rabbit=self.b), revision=4)  # no sale: no limit
            self.change(4, 5, who="owner")

    def test_a_withdrawn_report_is_sent_again_whatever_the_limit(self):
        both = (self.outside(BUYER), self.outside(OTHER, rabbit=self.b))
        with mock.patch.object(arsrapport, "LINK_RESALES", 0):
            self.send(*both)
            self.withdraw(self.view()["report"]["revision"])
            self.send(*both)
            self.withdraw(self.view()["report"]["revision"])
            self.refused(lambda: self.send(*both), 429)
            db.HerdTracking.update(created_at=arsrapport.now() - timedelta(days=2)).execute()
            self.send(*both)

    # What the buyer or a manager has written since

    def later(self, rabbit, event):
        """The buyer's herd reports the rabbit sold to it."""
        if event == "dead":
            db.Individual.update(death_date=date(2025, 12, 1)).where(db.Individual.id == rabbit.id).execute()
        elif event == "undated":
            db.Individual.update(death_note="Datum okänt").where(db.Individual.id == rabbit.id).execute()
        else:
            herd_tracking.record_herd_tracking(rabbit, self.g9002, date(2025, 12, 31), "ATTESTATION", self.admin)

    def test_a_sale_with_a_later_event_at_the_buyers_is_not_taken_back(self):
        self.send(self.sald(self.a, "G9002", 2025, 10, 3), self.sald(self.b, "G9002", 2025, 10, 3))
        for rabbit, event in ((self.a, "dead"), (self.b, "attested")):
            self.later(rabbit, event)
        for call in (
            lambda: self.withdraw(1),
            lambda: self.send(self.outside(BUYER), self.outside(OTHER, rabbit=self.b), revision=1),
        ):
            self.assertEqual(self.refused(call), [(self.a.id, "senare_handelse"), (self.b.id, "senare_handelse")])
        self.assertEqual((len(sales(self.a)), len(sales(self.b))), (1, 1))

    def test_a_sale_with_an_undated_death_at_the_buyers_is_not_taken_back(self):
        self.send(self.sald(self.a, "G9002", 2025, 10, 3), self.kept())
        self.later(self.a, "undated")
        for call in (lambda: self.withdraw(1), lambda: self.send(self.outside(BUYER), self.kept(), revision=1)):
            self.assertEqual(self.refused(call), [(self.a.id, "senare_handelse")])
        self.assertEqual(len(sales(self.a)), 1)

    def test_a_sale_with_a_proof_since_is_the_managers(self):
        """The manager adds the buyer that the proof shows to the link's own row: neither may go through the link."""
        self.send(self.outside({"not_recorded": True}), self.kept())
        (sale,) = sales(self.a)
        item = db.InboxItem.create(kind="intyg", state="klar", genebank=self.gotland.id, herd=self.h.id)
        db.InboxDocument.create(
            item=item, mime="image/jpeg", sha256="a" * 64, doc_type="bevis", herd_tracking_id=sale.id
        )
        herd_tracking.attach_buyer(sale, BUYER, db.User.get_by_id(self.manager.id))
        self.assertIs(self.row(self.a)["sale_locked"], True)
        change = lambda: self.send(self.kvar(self.a, vikt=2.8), self.kept(), revision=1)  # noqa: E731
        self.assertEqual(self.refused(change), [(self.a.id, "salj_via_lank")])
        self.withdraw(1)
        (sale,) = sales(self.a)
        self.assertEqual(sale.holder_contact.name, BUYER["name"])

    def test_the_link_types_the_buyers_address_again(self):  # the stored one would tell whether the name is right
        self.send(self.outside(BUYER), self.kept())
        typed = {**BUYER, "postal_address": ""}
        wrong = {**typed, "name": "Ylva Annankopare"}
        texts = []
        for buyer in (typed, wrong):
            with self.assertRaises(ArsrapportError) as caught:
                self.send(self.outside(buyer), self.kept(), revision=1)
            texts.append(caught.exception.extra["refusals"])
        self.assertEqual(texts[0], texts[1])
        self.assertEqual(texts[0][0]["code"], "kopare")

    def test_a_sale_the_manager_undid_is_the_links_to_report_again(self):
        self.send(self.sald(self.a, "G9002", 2025, 10, 3), self.kept())
        (sale,) = sales(self.a)
        manager = db.User.get_by_id(self.manager.id)
        herd_tracking.void_herd_tracking(sale.id, manager, "Fel datum")
        self.assertNotIn("sale_locked", self.row(self.a))
        self.send(self.sald(self.a, "G9002", 2025, 11, 5), self.kept(), revision=1)
        self.assertEqual([s.herd_tracking_date for s in sales(self.a)], [date(2025, 11, 5)])

    def test_a_sale_without_its_day_is_logged_so(self):  # the mail to the buyer's herd then names the month
        self.send(self.sald(self.a, "G9002", 2025, 10), self.kept())
        (sale,) = sales(self.a)
        self.assertEqual(arsrapport.month_only([sale.operation_id]), {str(sale.operation_id)})
