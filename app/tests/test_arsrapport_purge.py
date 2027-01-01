"""
Tests for the yearly report's retention (#304): its free text is cleared (redact_data, redact_report, purge_free_text)
and the drafts left when the round closed are deleted (purge_closed_drafts). Synthetic herds and rabbits only.

isort:skip_file
"""

import copy
import json
import re
import threading
import time
import uuid
from datetime import date, datetime, timedelta
from datetime import time as clock
from unittest import mock

import herdbook
import utils.arsrapport as arsrapport
import utils.arsrapport_pdf as arsrapport_pdf
import utils.arsrapport_purge as arsrapport_purge
import utils.database as db
import utils.mail as mail
import utils.sale_proposal as sale_proposal
from herdbook import APP
from utils.arsrapport_statistik import statistik

from tests.arsrapport_fixtures import ArsrapportTest

DAY0 = date(2026, 1, 10)
TEXT = "VAKTPOST"
PATH = "/besattning/G9001/2025"
# H6 in every shape: the body (a submission, a server-written draft), the report's data, and the draft's form copy
FULL = {
    "reason": TEXT,
    "message": TEXT,
    "ending_genbank": True,
    "membership_after_end": "kvar_utan_genbank",
    "health": "ja",
    "not_weighed": {"1": TEXT, "2": TEXT},
    "not_stated": [4],
    "rabbits": {
        "1": {"val": "kvar", "vikt": None, "ej_vagd": TEXT, "hull": "low", "dod": None, "sald": None},
        "2": {"val": "dod", "dod": {"ar": 2025, "manad": 5, "dag": None, "slaktad": True, "anteckning": TEXT}},
        "3": {"val": "sald", "sald": {"till": "G9002", "ar": 2025, "manad": 6, "dag": 1, "forslag": 7}},
    },
    "vantande": {"5": {"val": "kvar", "ej_vagd": TEXT}, "6": {"val": "dod", "dod": {"ar": 2025, "anteckning": TEXT}}},
    "utan_kopare": {"3": {"not_recorded": True, "no_proof_reason": "Köparen vill inte"}},
    "diseases": {"rvhd": {"antal": 2, "alder": TEXT}, "annat": {"namn": TEXT, "antal": 1, "alder": TEXT}},
    "defects": [{"individual_id": 1, "beskrivning": TEXT, "foto": None}],
    "inbox_item_id": 9,
    "received_on": "2026-01-10",
    "litters_added": [{"id": 1, "mother": "G9001-24001", "birth_date": "2025-05-02", "litter_size": 5}],
}


def noon(day):
    return datetime.combine(day, clock(12), arsrapport.STOCKHOLM)


def midnight(day):
    return datetime.combine(day, clock(0), arsrapport.STOCKHOLM)


def without_text(data):
    """`data` as JSON with the sentinel gone, Ej vägd still chosen, and nothing else changed."""
    text = json.dumps(data, ensure_ascii=False).replace(arsrapport.REJECTED_KVAR, TEXT)
    text = re.sub(f'("ej_vagd"|"[0-9]+"): "{TEXT}"', rf'\1: "{arsrapport_purge.NO_REASON}"', text)
    return json.loads(text.replace(TEXT, ""))


class PurgeTest(ArsrapportTest):
    def setUp(self):
        super().setUp()
        self.at(DAY0)
        self.round_ = self.round(2025)
        self.h = db.Herd.create(genebank=self.gotland, herd="G9001", herd_name="Testbesättning", is_active=True)
        self.g9002 = db.Herd.create(genebank=self.gotland, herd="G9002", is_active=True)
        db.Herd.create(genebank=self.gotland, herd="GX1", is_active=True)
        self.owner.add_role("owner", self.h.id)
        self.member = self.main_member(self.h, "g9001@example.invalid")
        self.login("owner")

    def ok(self, method, path, **body):
        response = self.api(method, f"{PATH}{path}", **body)
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return response.get_json()

    def save(self, data, updated_at=None, revision=None):
        return self.api(
            "PUT", f"{PATH}/utkast", data=data, updated_at=updated_at, submission_key=None, revision=revision
        )

    def saved(self, data, **versions):
        response = self.save(data, **versions)
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return response.get_json()["updated_at"]

    def view(self):
        return self.client.get(f"/api/v2/arsrapport{PATH}").get_json()

    def draft(self, updated_at, herd=None, round_=None, user=None, data=None):
        return db.YearlyReportDraft.create(
            herd=herd or self.h,
            round=round_ or self.round_,
            data=data or {"message": "x"},
            updated_at=updated_at,
            updated_by_user=user or self.owner,
        )

    def drafts(self):
        return [d.id for d in db.YearlyReportDraft.select().order_by(db.YearlyReportDraft.id)]

    @staticmethod
    def stored():
        """Every stored copy of the report, as text."""
        rows = [r.data + (r.void_reason or "") for r in db.YearlyHerdReport.select()]
        for model in (db.YearlyReportSubmission, db.YearlyReportDraft):
            rows += [json.dumps(row.data) for row in model.select()]
        return rows + [p.reason or "" for p in db.SaleProposal.select()]

    def full_body(self, a, b, revision=None, **fields):
        """A submission with text in every field a logged-in member can write."""
        dead = self.dod(b, 2025, 11, 20)
        dead[1]["dod"]["anteckning"] = TEXT
        return self.body(
            self.kvar(a, ej_vagd=TEXT, hull="normal"),
            dead,
            health="ja",
            diseases={"rvhd": {"antal": 2, "alder": TEXT}, "annat": {"namn": TEXT, "antal": 1, "alder": TEXT}},
            defects=[{"individual_id": a.id, "beskrivning": TEXT}],
            message=TEXT,
            revision=revision,
            **fields,
        )

    def redact(self):
        return arsrapport_purge.redact_report(self.round_, self.h)

    def reject(self, reason, then="kvar"):
        """The manager's rejection of the report's waiting sale."""
        proposal = db.SaleProposal.get(db.SaleProposal.state == "foreslagen")
        with APP.app_context():
            manager = db.User.get_by_id(self.manager.id)
            sale_proposal.reject(proposal, manager, reason=reason, then=then, now=arsrapport.now())

    def text_everywhere(self):
        """
        A withdrawn report with two submissions, a new one with a rejected sale, and a draft with a form copy, all
        with text. Returns the rabbits.
        """
        a, b, c = self.rabbits(self.h, 3)
        first = self.full_body(a, b)
        first["rabbits"] |= dict([self.kvar(c, vikt=3.0)])
        self.ok("POST", "/skicka", **first)
        self.login("man")
        second = self.full_body(a, b, revision=1, reason=TEXT)
        second["rabbits"] |= dict([self.kvar(c, vikt=2.9)])
        self.ok("POST", "/skicka", **second)
        self.ok("POST", "/dra-tillbaka", revision=2, reason=TEXT)
        third = self.full_body(a, b)
        third["rabbits"] |= dict([self.sald(c, "G9002", 2025, 12, 10)])
        self.link_submit(self.h, third)
        self.reject(TEXT)
        self.login("owner")
        form = {**FULL, "ending": True, "rabbits": self.full_body(a, b)["rabbits"]}
        del form["vantande"]
        self.saved({**self.full_body(a, b), "form": form}, revision=self.report().revision)
        return a, b, c

    def report(self):
        return db.YearlyHerdReport.get(db.YearlyHerdReport.herd == self.h.id, db.YearlyHerdReport.status == "submitted")


class TestRedaction(PurgeTest):
    def test_redact_data_clears_every_shape_and_leaves_the_original(self):
        data = {**copy.deepcopy(FULL), "form": copy.deepcopy(FULL)}
        before = copy.deepcopy(data)
        cleared = arsrapport_purge.redact_data(data)
        self.assertEqual(data, before)
        self.assertNotIn(TEXT, json.dumps(cleared))
        self.assertEqual(cleared, without_text(data))  # the not_weighed keys, choices, dates, ids and counts stay
        self.assertEqual(arsrapport_purge.redact_data(cleared), cleared)

    def test_redact_data_takes_drafts_of_any_shape(self):
        for data in ({}, {"rabbits": None, "form": {}}, {"message": None, "defects": ["x", None], "diseases": []}):
            self.assertEqual(arsrapport_purge.redact_data(data), data)

    def test_redact_removes_every_text_field(self):
        self.text_everywhere()
        stored = self.stored()
        self.assertEqual(sum(TEXT in row for row in stored), len(stored), stored)  # each row of the fixture has some
        self.assertEqual(self.redact(), len(stored))
        self.assertEqual([row for row in self.stored() if TEXT in row], [])
        self.assertEqual(self.redact(), 0)

    def test_redact_preserves_structured_report_and_provenance(self):
        a, _, c = self.text_everywhere()
        legacy = db.YearlyHerdReport.create(
            herd=self.h, round=self.round_, report_date=DAY0, data=json.dumps({"message": TEXT}), status="legacy"
        )
        other = self.draft(arsrapport.now(), herd=self.g9002, data={"message": TEXT})
        models = (db.HerdTracking, db.IndividualCommand, db.Weight, db.Bodyfat, db.MailMessage, db.MatrikelAudit)

        def rows():
            return [list(model.select().order_by(model.id).dicts()) for model in models]

        def shape(data):
            return {k: v for k, v in without_text(data).items() if k != "rensad"}

        def reports():
            kept = [
                {k: v for k, v in row.items() if k not in ("data", "void_reason", "revision")}
                | {"data": shape(json.loads(row["data"]))}
                for row in db.YearlyHerdReport.select().order_by(db.YearlyHerdReport.id).dicts()
            ]
            kept += [
                {**row, "data": shape(row["data"])}
                for row in db.YearlyReportSubmission.select().order_by(db.YearlyReportSubmission.id).dicts()
            ]
            return kept + [shape(row.data) for row in db.YearlyReportDraft.select().order_by(db.YearlyReportDraft.id)]

        before, register, audit = reports(), rows(), db.AuditLog.select().count()
        self.assertGreater(self.redact(), 0)
        self.assertEqual(reports(), before)  # submission_key, request_hash, operation_ids and added_measurements too
        self.assertEqual(rows(), register)  # nothing replayed, no new receipt
        self.assertEqual(db.AuditLog.select().count(), audit)
        self.assertEqual(json.loads(db.YearlyHerdReport.get_by_id(legacy.id).data), {"message": TEXT})
        self.assertEqual(db.YearlyReportDraft.get_by_id(other.id).data, {"message": TEXT})
        self.assertEqual(list(json.loads(self.report().data)["not_weighed"]), [str(a.id), str(c.id)])

    def test_redacted_receipt_pdf_and_status_still_render(self):
        self.text_everywhere()
        last = db.YearlyReportSubmission.select().order_by(db.YearlyReportSubmission.id.desc()).first()

        def shown():
            report = self.report()
            held = statistik(self.gotland.id, 2025).get(self.h.id)
            return arsrapport.herd_conditions(self.h, self.round_, report), held

        before = shown()
        summary = arsrapport.receipt(last)["summary"]
        self.redact()
        self.assertEqual(shown(), before)
        last = db.YearlyReportSubmission.get_by_id(last.id)
        self.assertEqual(arsrapport.receipt(last)["summary"], summary)
        with APP.app_context():
            context = arsrapport_pdf.receipt_context(self.report(), last)
            self.assertTrue(arsrapport_pdf.receipt_pdf(self.report(), last).startswith(b"%PDF"))
            with mock.patch.object(arsrapport_pdf, "render_pdf", side_effect=lambda c: c):
                self.assertNotIn("None", json.dumps(arsrapport_pdf.receipt_pdf(self.report(), last)["defects"]))
            for row in db.MailMessage.select().where(db.MailMessage.kind.startswith("arsrapport.")):
                build = {
                    "arsrapport.kvitto": arsrapport._kvitto,
                    "arsrapport.andrad": arsrapport._kvitto,
                    "arsrapport.angrad": arsrapport._angrad,
                    "arsrapport.forsaljning_avvisad": arsrapport._forsaljning_avvisad,
                }.get(row.kind)
                if build:  # a mail still in the queue is built after the clearing
                    self.assertNotIn("None", str(mail.render(row.kind, build(row.params))[:2]))
        self.assertEqual(context["diseases"][0], "rvhd: 2 st")
        self.assertEqual(self.view()["report"]["submitted"]["message"], "")
        self.login("man")
        status = self.client.get(f"/api/v2/arsrapport/2025/status?genebank_id={self.gotland.id}")
        self.assertEqual(status.status_code, 200)

    def test_redaction_blocks_stale_writes(self):
        a, b, _ = self.text_everywhere()
        old = self.view()
        revision, stamp = old["report"]["revision"], old["draft"]["updated_at"]
        self.redact()
        new = self.view()
        self.assertEqual(new["report"]["revision"], revision + 1)
        self.assertGreater(datetime.fromisoformat(new["draft"]["updated_at"]), datetime.fromisoformat(stamp))
        text = {"message": TEXT}
        for updated_at, at_revision in (
            (stamp, revision),
            (stamp, revision + 1),
            (new["draft"]["updated_at"], revision),
        ):
            response = self.save(text, updated_at=updated_at, revision=at_revision)
            self.assertEqual(response.status_code, 409)
            self.assertNotIn(TEXT, response.get_data(as_text=True))
        self.assertEqual(self.api("POST", f"{PATH}/skicka", **self.full_body(a, b, revision=revision)).status_code, 409)
        self.assertEqual([row for row in self.stored() if TEXT in row], [])

    def test_an_identical_retry_gets_its_receipt_after_the_clearing(self):
        a, b = self.rabbits(self.h, 2)
        body = self.full_body(a, b)
        first = self.ok("POST", "/skicka", **body)
        self.redact()
        self.assertEqual(self.ok("POST", "/skicka", **body), first)
        self.assertEqual([row for row in self.stored() if TEXT in row], [])

    def test_unchanged_answers_are_sent_again_after_the_clearing(self):
        a, b = self.rabbits(self.h, 2)
        body = self.full_body(a, b)
        self.ok("POST", "/skicka", **body)
        self.redact()
        weighed = list(json.loads(self.report().data)["not_weighed"])
        self.assertTrue(weighed)
        again = without_text(body) | {"submission_key": str(uuid.uuid4()), "revision": 2}
        again["rensad"] = self.view()["rensad"]
        self.ok("POST", "/skicka", **again)
        self.assertEqual(list(json.loads(self.report().data)["not_weighed"]), weighed)  # the choice is still there

    def test_a_first_skicka_from_before_the_clearing_is_refused(self):
        a, b = self.rabbits(self.h, 2)
        body = self.full_body(a, b)
        self.saved(body)
        self.redact()
        for claim in ({}, {"rensad": None}, {"rensad": "2020-01-01T00:00:00.000000+00:00"}, {"rensad": 1}):
            self.assertEqual(self.api("POST", f"{PATH}/skicka", **body, **claim).status_code, 409, claim)
        self.assertNotIn(TEXT, "".join(self.stored()))
        self.assertFalse(db.YearlyHerdReport.select().exists())
        self.ok("POST", "/skicka", **without_text(body), rensad=self.view()["rensad"])

    def test_a_view_read_during_the_clearing_never_pairs_old_text_with_the_new_mark(self):
        a, b = self.rabbits(self.h, 2)
        self.ok("POST", "/skicka", **self.full_body(a, b))
        self.ok("POST", "/dra-tillbaka", revision=1)
        real = arsrapport.report_list

        def during(*args):  # after the view has read the draft
            self.redact()
            return real(*args)

        with mock.patch.object(arsrapport, "report_list", side_effect=during):
            view = self.view()
        self.assertIn(TEXT, json.dumps(view["draft"]))
        self.assertNotEqual(view.get("rensad"), self.view()["rensad"])

    def test_a_first_save_from_before_the_clearing_is_refused(self):
        """No report and no draft stand, as when the old page was opened: only the mark tells them apart."""
        a, b = self.rabbits(self.h, 2)
        body = self.full_body(a, b)
        self.ok("POST", "/skicka", **body)
        self.redact()
        self.ok("POST", "/dra-tillbaka", revision=2)
        db.YearlyReportDraft.delete().execute()
        save = {"updated_at": None, "submission_key": None, "revision": None}
        res = self.api("PUT", f"{PATH}/utkast", data=body, **save)
        self.assertEqual((res.status_code, res.json["draft"]), (409, None), res.json)
        self.ok("PUT", "/utkast", data={**without_text(body), "rensad": self.view()["rensad"]}, **save)
        self.assertNotIn(TEXT, "".join(self.stored()))

    def test_withdraw_and_rejection_copy_only_cleared_data(self):
        a, b, c = self.rabbits(self.h, 3)
        body = self.full_body(a, b)
        body["rabbits"] |= dict([self.sald(c, "G9002", 2025, 12, 10)])
        self.link_submit(self.h, body)
        self.redact()
        self.reject("Fel")
        self.assertEqual(db.YearlyReportSubmission.select().count(), 2)
        self.assertEqual([row for row in self.stored() if TEXT in row], [])
        view = self.ok("POST", "/dra-tillbaka", revision=self.report().revision)
        self.assertNotIn(TEXT, json.dumps(view["draft"]))
        self.assertTrue(view["rensad"])

    def test_the_mark_is_the_servers_and_outlives_new_writes(self):
        a, b = self.rabbits(self.h, 2)
        self.assertNotIn("rensad", self.view())
        forged = "2099-01-01T00:00:00.000000+00:00"
        self.saved({**self.full_body(a, b), "rensad": forged})
        self.assertNotIn("rensad", self.view())
        self.assertNotIn("rensad", db.YearlyReportDraft.get().data)
        self.redact()
        view = self.view()
        mark = view["rensad"]
        stamp = view["draft"]["updated_at"]
        response = self.save({"message": "Nytt", "rensad": forged}, updated_at=stamp)
        self.assertEqual((response.status_code, response.get_json()["rensad"]), (409, mark))
        self.saved({"message": "Nytt", "rensad": mark}, updated_at=stamp)
        self.assertEqual(self.view()["rensad"], mark)
        first = self.body(self.kvar(a, vikt=2.8), self.kvar(b, vikt=2.8), message="Nytt")
        self.ok("POST", "/skicka", **first, rensad=mark)
        self.assertEqual(self.view()["rensad"], mark)  # the draft is gone, a tab from before the clearing is not
        change = self.body(self.kvar(a, vikt=2.9), self.kvar(b, vikt=2.8), revision=1)
        self.ok("POST", "/skicka", **change, rensad=mark)
        self.assertEqual(self.view()["rensad"], mark)
        self.at(DAY0 + timedelta(days=1))
        self.redact()  # "Nytt" is cleared too
        self.assertGreater(self.view()["rensad"], mark)

    def test_report_retention_uses_first_entry_and_is_idempotent(self):
        a, b = self.rabbits(self.h, 2)
        self.ok("POST", "/skicka", **self.full_body(a, b))
        self.at(DAY0 + timedelta(days=5))
        self.ok("POST", "/skicka", **self.full_body(a, b, revision=1) | {"message": TEXT * 2})
        self.ok("POST", "/dra-tillbaka", revision=2)
        self.ok("POST", "/skicka", **self.full_body(a, b))  # a new report row
        limit = noon(DAY0) + timedelta(days=396)  # from the first Skicka, whatever came after it
        self.assertEqual(arsrapport_purge.purge_free_text(limit), 0)
        self.assertTrue(all(TEXT in row for row in self.stored() if row))
        self.assertGreater(arsrapport_purge.purge_free_text(limit + timedelta(microseconds=1)), 0)
        self.assertEqual([row for row in self.stored() if TEXT in row], [])
        self.assertEqual(arsrapport_purge.purge_free_text(limit + timedelta(days=1)), 0)

    def test_a_draft_without_a_submission_counts_from_its_last_save(self):
        saved = noon(DAY0)
        self.draft(saved, data={"message": TEXT})
        self.assertEqual(arsrapport_purge.purge_free_text(saved + timedelta(days=396)), 0)
        self.assertEqual(arsrapport_purge.purge_free_text(saved + timedelta(days=396, microseconds=1)), 1)
        self.assertEqual(db.YearlyReportDraft.get().data["message"], "")

    def test_a_new_draft_of_an_old_report_goes_with_it(self):
        a, b = self.rabbits(self.h, 2)
        self.ok("POST", "/skicka", **self.body(self.kvar(a, vikt=2.8), self.kvar(b, vikt=2.8)))
        now = noon(DAY0) + timedelta(days=397)
        self.draft(now - timedelta(days=1), data={"message": TEXT})
        self.assertEqual(arsrapport_purge.purge_free_text(now), 1)

    def test_one_failing_report_stops_no_other_and_logs_no_text(self):
        self.draft(noon(DAY0), data={"message": TEXT})
        self.draft(noon(DAY0), herd=self.g9002, data={"message": TEXT})
        real, failing = arsrapport_purge.redact_data, [RuntimeError(TEXT)]

        def redact(data):
            if failing:
                raise failing.pop()
            return real(data)

        with (
            mock.patch.object(arsrapport_purge, "redact_data", side_effect=redact),
            self.assertLogs(arsrapport_purge.logger, "ERROR") as logs,
        ):
            self.assertEqual(arsrapport_purge.purge_free_text(noon(DAY0) + timedelta(days=397)), 1)
        self.assertIn("RuntimeError", logs.output[0])
        self.assertNotIn(TEXT, "".join(logs.output))


class TestClosedDrafts(PurgeTest):
    """The round of 2025 closes on 30 March 2026; the night to 1 April takes the drafts that were there."""

    def setUp(self):
        super().setUp()
        self.end = self.round_.end_date
        self.night = midnight(self.end + timedelta(days=2)) + timedelta(hours=3, minutes=30)

    def purge(self, now=None):
        return arsrapport_purge.purge_closed_drafts(now or self.night)

    def move_end(self, day):
        """The manager's own way to move the round's last day."""
        with APP.app_context():
            arsrapport.save_round(2025, db.User.get_by_id(self.admin.id), end_date=day)

    def test_closed_drafts_are_deleted_and_rerun_changes_nothing(self):
        a, b = self.rabbits(self.h, 2)
        self.ok("POST", "/skicka", **self.body(self.kvar(a, vikt=2.8), self.kvar(b, vikt=2.8)))
        report = db.YearlyHerdReport.get().data
        self.saved({"message": "Ändring"}, revision=1)
        self.draft(midnight(self.end + timedelta(days=1)) - timedelta(microseconds=1), herd=self.g9002)  # no report
        self.assertEqual(self.purge(), 2)
        self.assertEqual((self.drafts(), self.purge()), ([], 0))
        self.assertEqual((db.YearlyHerdReport.get().data, db.YearlyReportSubmission.select().count()), (report, 1))

    def test_no_draft_of_an_open_round_is_deleted(self):
        """The round of 2026 opens 31 December 2026 and closes 30 March 2027: its drafts stay every night of it."""
        round_ = self.round(2026)
        undated = db.YearlyReportRound.create(report_year=2024, created_by=self.admin)
        kept = [
            self.draft(noon(date(2026, 12, 31)), round_=round_).id,
            self.draft(noon(date(2026, 1, 1)), round_=round_, herd=self.g9002).id,  # however old it is
            self.draft(noon(date(2025, 1, 1)), round_=undated).id,  # a round without dates has not closed
        ]
        day = date(2026, 12, 30)
        while day <= date(2027, 3, 31):  # the night after the last day too, as a kept buyer (kept_until)
            self.assertEqual(self.purge(midnight(day) + timedelta(hours=3, minutes=30)), 0, day)
            day += timedelta(days=1)
        self.assertEqual(self.drafts(), kept)
        self.assertEqual(self.purge(midnight(date(2027, 4, 1)) + timedelta(hours=3, minutes=30)), 2)
        self.assertEqual(self.drafts(), kept[2:])

    def test_a_round_opened_again_keeps_its_drafts(self):
        draft = self.draft(noon(self.end)).id
        self.at(self.end + timedelta(days=1))
        self.move_end(self.end + timedelta(days=20))
        self.assertEqual(self.purge(), 0)
        self.assertEqual(self.drafts(), [draft])
        last = self.end + timedelta(days=20)
        self.assertEqual(self.purge(midnight(last) + timedelta(hours=23)), 0)
        self.assertEqual(self.purge(midnight(last + timedelta(days=2))), 1)  # it closes on its new day

    def test_a_draft_saved_after_a_shortened_rounds_last_day_stays(self):
        early, later = self.draft(noon(date(2026, 1, 20))).id, self.draft(noon(date(2026, 3, 1)), herd=self.g9002).id
        self.at(date(2026, 3, 2))
        self.move_end(date(2026, 2, 1))
        self.assertEqual(self.purge(noon(date(2026, 3, 3))), 1)
        self.assertEqual(self.drafts(), [later])
        self.assertNotIn(early, self.drafts())

    def test_closed_draft_purge_preserves_authorized_late_paper_entry(self):
        late = self.end + timedelta(days=1)
        self.at(late)
        self.assertEqual(self.save({"message": "Sent"}).status_code, 409)  # the owner
        self.login("man")
        self.saved({"message": "Per telefon"})
        kept = self.drafts()
        access = arsrapport.Access("helper", self.item())
        with mock.patch.object(arsrapport, "_recheck_access"):
            helper = db.User.get_by_id(self.helper.id)
            paper = {"message": "Papper"}
            kept.append(arsrapport.save_draft(self.g9002, self.round_, access, helper, paper, None, None, None).id)
        for days in (1, 30, 300):
            self.assertEqual(self.purge(self.night + timedelta(days=days)), 0)
        self.assertEqual(self.drafts(), kept)

    def test_a_late_save_makes_an_old_draft_late_work(self):
        self.saved({"message": "Medlemmens"})
        self.at(self.end + timedelta(days=1))
        self.login("man")
        self.saved({"message": "Rättat"}, updated_at=self.view()["draft"]["updated_at"])
        self.assertEqual(self.purge(), 0)

    def test_late_withdrawal_makes_no_member_draft(self):
        a, b = self.rabbits(self.h, 2)
        body = self.body(
            self.kvar(a, vikt=2.8),
            self.sald(
                b,
                "utanfor",
                2025,
                12,
                10,
                kopare={"name": "Test Köpare", "town": "Visby", "postal_address": "Testgatan 1"},
            ),
        )
        self.ok("POST", "/skicka", **body)
        self.at(self.end + timedelta(days=1))
        self.login("man")
        view = self.ok("POST", "/dra-tillbaka", revision=1, reason="Fel besättning")
        self.assertIsNone(view["draft"])
        self.assertEqual(self.drafts(), [])
        self.assertEqual(db.BuyerContact.select().count(), 0)  # no draft names it, so it is not kept

    def test_server_writes_after_closing_leave_an_old_draft_old(self):
        """Dra tillbaka, a rejected sale and the clearing move the draft's version, not when it was left."""
        a, b = self.rabbits(self.h, 2)
        for write in ("withdraw", "reject", "redact"):
            with self.subTest(write):
                self.at(DAY0)
                self.login("owner")
                self.link_submit(self.h, self.body(self.kvar(a, vikt=2.8), self.sald(b, "G9002", 2025, 12, 10)))
                revision = self.report().revision
                stamp = self.saved({"message": TEXT}, revision=revision)
                self.at(self.end + timedelta(days=1))
                self.login("man")
                if write == "withdraw":
                    self.ok("POST", "/dra-tillbaka", revision=revision, reason="Fel")
                elif write == "reject":
                    self.reject("Fel", "valj_igen")
                else:
                    self.redact()
                draft = db.YearlyReportDraft.get()
                self.assertGreater(draft.updated_at, datetime.fromisoformat(stamp))
                self.assertEqual(self.purge(), 1)
                if write != "withdraw":
                    self.ok("POST", "/dra-tillbaka", revision=self.report().revision, reason="Fel")
                self.assertEqual(self.drafts(), [])

    def test_a_server_write_in_the_open_round_does_not_save_a_draft_from_a_shortened_one(self):
        a, b = self.rabbits(self.h, 2)
        self.link_submit(self.h, self.body(self.kvar(a, vikt=2.8), self.sald(b, "G9002", 2025, 12, 10)))
        self.saved({"message": TEXT}, revision=1)
        self.at(DAY0 + timedelta(days=20))
        self.reject("Fel", "valj_igen")
        self.assertEqual(self.purge(arsrapport.now()), 0)
        db.YearlyReportRound.update(end_date=DAY0 + timedelta(days=5)).execute()
        self.assertEqual(self.purge(), 1)

    def race(self, first, second):
        """`first` runs until it holds the report's locks; `second` starts, waits for them, and both finish."""
        held, results, errors = threading.Event(), {}, []
        real = arsrapport.lock_report

        def waiting():
            sql = (
                "SELECT count(*) FROM pg_locks JOIN pg_stat_activity USING (pid) "
                "WHERE NOT granted AND datname = current_database()"
            )
            return db.DB_PROXY.execute_sql(sql).fetchone()[0]

        def lock_report(*args):
            real(*args)
            if threading.current_thread().name == "first":
                held.set()
                until = time.monotonic() + 10
                while not waiting() and time.monotonic() < until:
                    time.sleep(0.02)

        def run(name, call):
            try:
                if name == "second":
                    self.assertTrue(held.wait(10))
                results[name] = call()
            except Exception as exc:  # pylint: disable=broad-except
                errors.append(exc)
            finally:
                held.set()
                db.DB_PROXY.close()

        with mock.patch.object(arsrapport, "lock_report", lock_report):
            jobs = (("first", first), ("second", second))
            threads = [threading.Thread(target=run, args=job, name=job[0]) for job in jobs]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(timeout=30)
        self.assertFalse(any(thread.is_alive() for thread in threads), "hung threads")
        return results, errors

    def late_save(self):
        """The manager's save after closing of the draft the member left, as its own call."""
        stamp = db.YearlyReportDraft.get().updated_at
        manager, access = db.User.get_by_id(self.manager.id), arsrapport.Access("manager")

        def call():
            return arsrapport.save_draft(
                self.h, self.round_, access, manager, {"message": "Sent"}, stamp, None, None
            ).id

        return call

    def test_closed_draft_purge_races_writers(self):
        self.at(self.end + timedelta(days=3))
        draft = self.draft(noon(self.end)).id
        results, errors = self.race(self.late_save(), self.purge)  # the save first: the purge reads it again
        self.assertEqual((results, errors), ({"first": draft, "second": 0}, []))
        self.assertEqual(self.drafts(), [draft])

        db.YearlyReportDraft.update(updated_at=noon(self.end)).execute()
        results, errors = self.race(self.purge, self.late_save())  # the purge first: the save gets the 409
        self.assertEqual(results, {"first": 1})
        self.assertEqual([getattr(exc, "status", exc) for exc in errors], [409])
        self.assertEqual(self.drafts(), [])

    def test_closed_draft_purge_races_a_round_opened_again(self):
        self.at(self.end + timedelta(days=1))
        draft = self.draft(noon(self.end)).id
        moved, done = threading.Event(), []

        def purge():
            try:
                self.assertTrue(moved.wait(10))
                done.append(self.purge())
            finally:
                db.DB_PROXY.close()

        thread = threading.Thread(target=purge)
        thread.start()
        with db.DB_PROXY.atomic():
            self.move_end(self.end + timedelta(days=20))
            moved.set()  # not committed: the purge still finds the round closed, and waits for its row
            time.sleep(0.5)
            self.assertEqual(done, [])
        thread.join(timeout=30)
        self.assertEqual((done, self.drafts()), ([0], [draft]))

    def test_the_nightly_job_deletes_closed_drafts_but_clears_no_text(self):
        self.draft(noon(DAY0))
        with (
            mock.patch.object(arsrapport_purge, "purge_free_text") as by_age,
            mock.patch.object(herdbook.genetics.ps, "_close_db_connection"),
        ):
            herdbook._purge_command_free_text()  # on the real clock, long after 30 March 2026
        self.assertEqual(self.drafts(), [])
        by_age.assert_not_called()  # until step 8's question 3 is answered (#304)
