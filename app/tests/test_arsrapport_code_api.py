#!/usr/bin/env python3
"""
Tests for the report endpoints with a code session (step 3, Task 5): which actor a request runs as, and what a
link can and cannot reach. Synthetic herds, rabbits and addresses only.

isort:skip_file
"""

import json
import os
import re
import uuid
from datetime import date, datetime, time, timedelta
from unittest import mock

import utils.arsrapport as arsrapport
import utils.database as db
import utils.inbox as inbox
import utils.mail as mail
import utils.report_code as report_code
import utils.settings as settings
from herdbook import APP

from tests.arsrapport_fixtures import ArsrapportTest

DAY0 = date(2026, 1, 10)
WRITTEN = (
    db.HerdTracking,
    db.IndividualCommand,
    db.Weight,
    db.YearlyHerdReport,
    db.YearlyReportSubmission,
    db.YearlyReportDraft,
    db.MailMessage,
)


class CodeApiCase(ArsrapportTest):
    def setUp(self):
        super().setUp()
        patcher = mock.patch.multiple(settings.mail, link_secret="test-link-secret", link_hosts=[])
        patcher.start()
        self.addCleanup(patcher.stop)
        self.at(DAY0)
        self.round_ = self.round(2025)
        self.h = db.Herd.create(genebank=self.gotland, herd="G9001", herd_name="Testbesättning", is_active=True)
        self.h2 = db.Herd.create(genebank=self.gotland, herd="G9002", is_active=True)
        db.Herd.create(genebank=self.gotland, herd="GX1", is_active=True)
        self.owner.add_role("owner", self.h.id)
        self.member = self.main_member(self.h, "g9001@example.invalid")
        self.member2 = self.main_member(self.h2, "g9002@example.invalid")
        self.code = report_code.issue_code(self.h, self.round_, self.member, now=arsrapport.now())
        self.code2 = report_code.issue_code(self.h2, self.round_, self.member2, now=arsrapport.now())
        self.rabbits_ = self.rabbits(self.h, 3)
        self.rabbits2 = self.rabbits(self.h2, 3)

    def open_link(self, code=None, client=None):
        code = code or self.code
        response = (client or self.client).post(
            "/api/v2/rapport/oppna", json={"token": mail.link_token("rapport", code.id)}
        )
        self.assertEqual(response.status_code, 200)

    def body_for(self, rabbits, **fields):
        return self.body(*[self.kvar(rabbit, vikt=2.8) for rabbit in rabbits], **fields)

    def skicka(self, herd, rabbits, **fields):
        return self.api("POST", f"/besattning/{herd}/2025/skicka", **self.body_for(rabbits, **fields))

    def counts(self):
        return [model.select().count() for model in WRITTEN]


class CodeApiTest(CodeApiCase):
    def test_code_session_reads_and_writes_its_herd(self):
        self.open_link()
        view = self.api("GET", "/besattning/G9001/2025")
        self.assertEqual(view.status_code, 200, view.get_data(as_text=True))
        data = view.get_json()
        self.assertEqual((data["access"], data["source"], data["can_sell"]), ("code", "link", False))
        self.assertEqual(len(data["rabbits"]), 3)
        draft = self.api("PUT", "/besattning/G9001/2025/utkast", data=self.body_for(self.rabbits_), revision=None)
        self.assertEqual(draft.status_code, 200, draft.get_data(as_text=True))
        self.assertEqual(db.YearlyReportDraft.get().updated_by_access_code_id, self.code.id)
        dry = self.api("POST", "/besattning/G9001/2025/torrkorning", **self.body_for(self.rabbits_))
        self.assertEqual((dry.status_code, dry.get_json()["ok"]), (200, True), dry.get_data(as_text=True))
        sent = self.skicka("G9001", self.rabbits_)
        self.assertEqual(sent.status_code, 200, sent.get_data(as_text=True))
        report = db.YearlyHerdReport.get()
        self.assertEqual((report.source, report.access_code_id), ("link", self.code.id))
        self.assertEqual(self.api("GET", "/besattning/G9001/2025").get_json()["report"]["status"], "submitted")
        out = self.api("POST", "/besattning/G9001/2025/dra-tillbaka", revision=report.revision, reason=None)
        self.assertEqual(out.status_code, 200, out.get_data(as_text=True))
        self.assertEqual(db.YearlyHerdReport.get_by_id(report.id).voided_by_access_code_id, self.code.id)

    def test_code_view_names_no_other_herd(self):
        """Codex T6: the page's RSC payload reaches the browser, so a link sees only its own herd's number."""
        self.open_link()
        data = self.api("GET", "/besattning/G9001/2025").get_json()
        self.assertEqual(data["herds"], [])
        for other in ("G9002", "GX1"):
            self.assertNotIn(other, str(data))
        self.login("owner")  # an account keeps the list for the sale dialog
        self.assertIn("G9002", self.api("GET", "/besattning/G9001/2025").get_json()["herds"])

    def test_extract_pdf_for_the_codes_own_herd_only(self):
        self.open_link()
        path = "/besattning/G9001/2025/registerutdrag.pdf"
        ok = self.api("GET", path)
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.mimetype, "application/pdf")
        self.assertTrue(ok.get_data().startswith(b"%PDF"))
        self.assertIn("attachment", ok.headers["Content-Disposition"])
        self.assertEqual(ok.headers["Cache-Control"], "no-store")
        other = self.api("GET", "/besattning/G9002/2025/registerutdrag.pdf")
        self.assertIn(other.status_code, (403, 404))
        self.assertNotIn(b"%PDF", other.get_data())

    def test_extract_pdf_needs_a_session(self):
        self.assertEqual(self.api("GET", "/besattning/G9001/2025/registerutdrag.pdf").status_code, 401)

    def test_code_session_gets_its_genebanks_buyer_herds(self):  # 4a: the link's sale dialog, the owner's list
        db.Herd.create(genebank=self.gotland, herd="G9009", is_active=False)
        db.Herd.create(genebank=self.mellerud, herd="M9001", is_active=True)
        path = "/besattning/G9001/2025/besattningar"
        self.assertEqual(self.api("GET", path).status_code, 401)
        self.open_link()
        response = self.api("GET", path)
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        herds = response.get_json()["herds"]
        active = db.Herd.select().where(db.Herd.genebank == self.gotland.id, db.Herd.is_active == True)  # noqa: E712
        self.assertEqual({h["herd"] for h in herds}, {h.herd for h in active})
        self.assertIn("G9002", {h["herd"] for h in herds})
        self.assertNotIn("M9001", str(herds))  # another genebank
        self.assertNotIn("G9009", str(herds))  # not active
        self.assertEqual({tuple(sorted(h)) for h in herds}, {("herd", "herd_name", "is_active")})
        self.assertIn(self.api("GET", "/besattning/G9002/2025/besattningar").status_code, (403, 404))

    def test_retry_gets_its_receipt_only_while_the_code_is_valid(self):
        """Codex 5: E4 holds for a receipt too; a revoked link answers lank_ogiltig, not the receipt and not 409."""
        self.open_link()
        body = self.body_for(self.rabbits_)
        first = self.api("POST", "/besattning/G9001/2025/skicka", **body)
        self.assertEqual(first.status_code, 200)
        again = self.api("POST", "/besattning/G9001/2025/skicka", **body)
        self.assertEqual((again.status_code, again.get_json()), (200, first.get_json()))
        report_code.revoke(self.code, now=arsrapport.now())
        gone = self.api("POST", "/besattning/G9001/2025/skicka", **body)
        self.assertEqual((gone.status_code, gone.get_json()["code"]), (403, "lank_ogiltig"))

    def test_retry_after_login_gets_the_links_receipt(self):
        """Opus L6: the response was lost, the member logged in, and the same request comes again."""
        self.open_link()
        body = self.body_for(self.rabbits_)
        first = self.api("POST", "/besattning/G9001/2025/skicka", **body)
        self.assertEqual(first.status_code, 200)
        self.login("owner")
        self.open_link()  # the member opens the link again after logging in
        again = self.api("POST", "/besattning/G9001/2025/skicka", **body)
        self.assertEqual((again.status_code, again.get_json()), (200, first.get_json()))

    def test_retry_after_a_reissue_is_refused_not_409(self):
        self.open_link()
        body = self.body_for(self.rabbits_)
        self.assertEqual(self.api("POST", "/besattning/G9001/2025/skicka", **body).status_code, 200)
        report_code.revoke(self.code, now=arsrapport.now())
        new = report_code.issue_code(self.h, self.round_, self.member, now=arsrapport.now())
        self.open_link(new)  # the session holds the old, revoked code and the new one
        again = self.api("POST", "/besattning/G9001/2025/skicka", **body)
        self.assertEqual((again.status_code, again.get_json()["code"]), (403, "lank_ogiltig"))

    def test_retry_with_a_reason_is_judged_by_its_own_submission(self):
        """Codex r2 5: the link dropped the reason, so a replay by a logged-in member hashes as the link did."""
        self.open_link()
        body = self.body_for(self.rabbits_, reason="En rättelse")
        first = self.api("POST", "/besattning/G9001/2025/skicka", **body)
        self.assertEqual(first.status_code, 200, first.get_data(as_text=True))
        self.login("owner")
        self.open_link()
        again = self.api("POST", "/besattning/G9001/2025/skicka", **body)  # scenario A
        self.assertEqual((again.status_code, again.get_json()), (200, first.get_json()))
        report_code.revoke(self.code, now=arsrapport.now())
        gone = self.api("POST", "/besattning/G9001/2025/skicka", **body)  # scenario B
        self.assertEqual((gone.status_code, gone.get_json()["code"]), (403, "lank_ogiltig"))

    def test_retry_with_a_reason_after_a_reissue_with_only_the_new_code(self):
        self.open_link()
        body = self.body_for(self.rabbits_, reason="En rättelse")
        self.assertEqual(self.api("POST", "/besattning/G9001/2025/skicka", **body).status_code, 200)
        report_code.revoke(self.code, now=arsrapport.now())
        new = report_code.issue_code(self.h, self.round_, self.member, now=arsrapport.now())
        self.client = APP.test_client(use_cookies=True)  # a browser that has only the new link
        self.open_link(new)
        again = self.api("POST", "/besattning/G9001/2025/skicka", **body)
        self.assertEqual((again.status_code, again.get_json()["code"]), (403, "lank_ogiltig"))

    def test_link_writes_are_named_in_the_audit_log(self):
        """Opus L4: changed_by is the link and the IP is set, also when a logged-in user without a right writes."""
        self.user("annan")
        self.login("annan")
        self.open_link()
        last = db.AuditLog.select(db.fn.MAX(db.AuditLog.id)).scalar() or 0
        self.assertEqual(self.skicka("G9001", self.rabbits_).status_code, 200)
        rows = db.AuditLog.select().where(db.AuditLog.id > last)
        self.assertTrue(rows.exists())
        self.assertEqual({row.changed_by for row in rows}, {"länk G9001/2025"})
        self.assertTrue(all(row.ip_address for row in rows))

    def test_code_session_cannot_reach_another_herd(self):
        self.open_link()
        before = self.counts()
        for method, suffix in (
            ("GET", ""),
            ("PUT", "/utkast"),
            ("POST", "/torrkorning"),
            ("POST", "/dra-tillbaka"),
            ("POST", "/forsaljning"),
        ):
            response = self.api(method, f"/besattning/G9002/2025{suffix}", revision=None, data={})
            self.assertEqual(response.status_code, 404, (method, suffix))
        self.assertEqual(self.skicka("G9002", self.rabbits2).status_code, 404)
        self.assertEqual(self.counts(), before)

    def test_two_codes_write_only_their_own_herd(self):
        self.open_link()
        self.open_link(self.code2)
        wrong = self.skicka("G9001", self.rabbits2)  # the other herd's rabbits, with the right code
        self.assertEqual(wrong.status_code, 422)
        self.assertEqual(db.YearlyHerdReport.select().count(), 0)
        for herd, rabbits, code in (("G9002", self.rabbits2, self.code2), ("G9001", self.rabbits_, self.code)):
            self.assertEqual(self.skicka(herd, rabbits).status_code, 200)
            report = db.YearlyHerdReport.get(db.YearlyHerdReport.herd == db.Herd.get(db.Herd.herd == herd).id)
            self.assertEqual((report.source, report.access_code_id), ("link", code.id))

    def test_logged_in_user_with_own_herd_uses_account(self):
        self.login("owner")
        self.open_link()
        view = self.api("GET", "/besattning/G9001/2025").get_json()
        self.assertEqual((view["access"], view["source"]), ("owner", "login"))
        self.assertEqual(self.skicka("G9001", self.rabbits_).status_code, 200)
        report = db.YearlyHerdReport.get()
        self.assertEqual((report.source, report.generated_by_id, report.access_code_id), ("login", self.owner.id, None))

    def test_forwarded_link_in_a_members_browser_reaches_only_its_herd(self):
        """Review Focus 1: the member's own herd still uses the account, the forwarded link's herd the link."""
        self.login("owner")
        self.open_link(self.code2)
        own = self.api("GET", "/besattning/G9001/2025").get_json()
        forwarded = self.api("GET", "/besattning/G9002/2025").get_json()
        self.assertEqual((own["access"], own["source"]), ("owner", "login"))
        self.assertEqual((forwarded["access"], forwarded["source"]), ("code", "link"))
        self.assertEqual(self.skicka("G9002", self.rabbits2).status_code, 200)
        self.assertEqual(db.YearlyHerdReport.get().access_code_id, self.code2.id)

    def test_logged_in_user_without_right_uses_code(self):
        self.user("annan")
        self.login("annan")
        self.assertEqual(self.api("GET", "/besattning/G9001/2025").status_code, 403)
        self.open_link()
        self.assertEqual(self.api("GET", "/besattning/G9001/2025").get_json()["source"], "link")
        self.assertEqual(self.skicka("G9001", self.rabbits_).status_code, 200)
        self.assertEqual(db.YearlyHerdReport.get().source, "link")

    def test_no_session_is_401_and_an_idle_one_session_ute(self):
        self.assertEqual(self.api("GET", "/besattning/G9001/2025").status_code, 401)
        self.open_link()
        with self.client.session_transaction() as session:
            session["rapport_seen"] = (arsrapport.now() - timedelta(minutes=121)).isoformat()
        response = self.api("GET", "/besattning/G9001/2025")
        self.assertEqual((response.status_code, response.get_json()["code"]), (401, "session_ute"))
        self.assertEqual(self.api("GET", "/besattning/G9001/2025").status_code, 401)

    def test_a_request_refreshes_the_two_hours(self):
        self.open_link()
        with self.client.session_transaction() as session:
            session["rapport_seen"] = (arsrapport.now() - timedelta(minutes=119)).isoformat()
        self.assertEqual(self.api("GET", "/besattning/G9001/2025").status_code, 200)
        with self.client.session_transaction() as session:
            self.assertIn("rapport_seen", session)
            self.assertLess(
                arsrapport.now() - arsrapport.datetime.fromisoformat(session["rapport_seen"]), timedelta(minutes=1)
            )

    def test_revoked_code_is_403_lank_ogiltig(self):
        self.open_link()
        report_code.revoke(self.code, now=arsrapport.now())
        before = self.counts()
        for call in (
            lambda: self.api("GET", "/besattning/G9001/2025"),
            lambda: self.skicka("G9001", self.rabbits_),
        ):
            response = call()
            self.assertEqual((response.status_code, response.get_json()["code"]), (403, "lank_ogiltig"))
        self.assertEqual(self.counts(), before)

    def test_the_link_fetches_the_blank_form_for_its_own_herd(self):
        url = "/api/v2/arsrapport/besattning/{}/2025/blankett.pdf"
        self.assertEqual(self.client.get(url.format("G9001")).status_code, 401)
        self.open_link()
        path = inbox.private_path(arsrapport.BLANK_FORM)
        missing = self.client.get(url.format("G9001"))
        self.assertEqual((missing.status_code, missing.headers["Cache-Control"]), (404, "no-store"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as out:
            out.write(b"%PDF-1.4 test")
        response = self.client.get(url.format("G9001"))
        self.assertIn("attachment", response.headers["Content-Disposition"])
        self.assertEqual((response.status_code, response.mimetype), (200, "application/pdf"))
        self.assertEqual((response.get_data(), response.headers["Cache-Control"]), (b"%PDF-1.4 test", "no-store"))
        self.assertEqual(self.client.get(url.format("G9002")).status_code, 404)
        report_code.revoke(self.code, now=arsrapport.now())
        self.assertEqual(self.client.get(url.format("G9001")).status_code, 403)

    def test_round_and_status_routes_still_need_login(self):
        self.open_link()
        calls = (
            ("GET", "/api/v2/arsrapport/rundor", None),
            ("PUT", "/api/v2/arsrapport/rundor/2025", {}),
            ("POST", f"/api/v2/arsrapport/rundor/2025/genbanker/{self.gotland.id}/aktivera", {}),
            ("GET", f"/api/v2/arsrapport/2025/status?genebank_id={self.gotland.id}", None),
            ("POST", "/api/v2/arsrapport/besattning/G9001/2025/i-tid", {"on_time": True}),
            ("GET", "/api/v2/arsrapport/besattning/G9001/2025/forslag", None),
            ("POST", "/api/v2/arsrapport/forslag/1/godkann", {}),
            ("POST", "/api/v2/arsrapport/forslag/1/avvisa", {"reason": "x", "then": "kvar"}),
            ("GET", "/api/v2/arsrapport/blankett.pdf", None),
            ("GET", "/api/v2/arsrapport/mina", None),
        )
        for method, path, body in calls:
            with self.subTest(path=path):
                self.assertEqual(self.client.open(path, method=method, json=body).status_code, 401)


HERD_RULES = "/api/v2/arsrapport/besattning/<herd>/<int:year>"
CLOSED_DAY = date(2026, 4, 1)  # the day after the round's end_date
# These ask for the genebank's own right and read no link; everything else goes through _report_target.
MANAGERS_ONLY = {"/i-tid", "/kontokoppling/<int:link_id>/hav", "/ny-lank", "/paminnelse", "/forslag"}
# A closed link reaches these routes after a login only, which it has not: a login without a right does.
LOGIN_FIRST = {"/konto", "/kontakt", "/epost/kod", "/epost/verifiera", "/publicering"}
SECRET = "Hemligt"
CHANGE_KEYS = ["expires_at", "falt", "state"]


def digest():
    """Every table's rows as one checksum each (hbuser's last_active moves with any request), and the private files."""
    rows = {}
    for table in set(db.DATABASE.get_tables()) - {"hbuser"}:
        query = f"SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) FROM \"{table}\" t"
        rows[table] = db.DATABASE.execute_sql(query).fetchone()[0]
    files = sorted(os.path.join(root, f) for root, _, names in os.walk(inbox.private_path("")) for f in names)
    return rows, files


class ClosedLinkTest(CodeApiCase):
    """The round has closed (#302): the link reads the submitted report until the next round begins, and only that."""

    def setUp(self):
        super().setUp()
        self.open_link()
        self.sent = self.body_for(self.rabbits_)
        self.assertEqual(self.api("POST", "/besattning/G9001/2025/skicka", **self.sent).status_code, 200)
        self.open_link(self.code2)  # G9002 has only a draft

    def close(self, *codes):
        """The day after the round's end, with the links opened again: the clock has passed the session's two hours."""
        self.at(CLOSED_DAY)
        for code in codes or (self.code,):
            self.open_link(code)

    def view(self, herd="G9001", client=None):
        response = (client or self.client).get(f"/api/v2/arsrapport/besattning/{herd}/2025")
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        return response

    def rules(self):
        """(method, suffix) of every route under the herd's report, from the app itself: a new one is tested at once."""
        for rule in APP.url_map.iter_rules():
            if rule.rule.startswith(HERD_RULES):
                for method in rule.methods - {"HEAD", "OPTIONS"}:
                    yield method, rule.rule.removeprefix(HERD_RULES)

    def call(self, method, suffix, client=None):
        """The route with a body that parses: Skicka's is the identical retry, which has an answer of its own."""
        path = re.sub(r"<int:\w+>", "1", suffix)
        body = {}
        if suffix == "/skicka":
            body = self.sent
        elif suffix.startswith("/komplettera"):
            key, rabbits = str(uuid.uuid4()), dict([self.kvar(self.rabbits_[0], vikt=2.8)])
            body = {"submission_key": key, "revision": 1, "rabbits": rabbits}
        url = f"/api/v2/arsrapport/besattning/G9001/2025{path}"
        return (client or self.client).open(url, method=method, json=body)

    def test_closed_code_cannot_write_any_report_resource(self):
        other = self.user("annan")
        db.User.update(v2_prod_access=True).where(db.User.id == other.id).execute()
        self.close()
        rules = sorted(self.rules())
        self.assertGreater(len(rules), 35)
        self.assertLessEqual(MANAGERS_ONLY | LOGIN_FIRST, {suffix for _, suffix in rules})
        for user in (None, "annan"):
            if user:
                self.login(user)
                self.open_link()
            self.assertTrue(self.view().get_json()["read_only"])
            before = digest()
            for method, suffix in rules:
                if (method, suffix) == ("GET", ""):
                    continue
                with self.subTest(user=user, method=method, suffix=suffix):
                    response = self.call(method, suffix)
                    answer = (response.status_code, response.get_json().get("code"))
                    if suffix in MANAGERS_ONLY:
                        self.assertIn(answer, ((403, None),) if user else ((401, None),))
                    elif suffix in LOGIN_FIRST and user is None:
                        self.assertEqual(answer, (401, None))
                    else:
                        self.assertEqual(answer, (409, "rundan_stangd"))
            after = digest()
            self.assertEqual({t for t in before[0] if before[0][t] != after[0][t]}, set())
            self.assertEqual(before[1], after[1])

    def test_a_revoked_link_is_still_lank_ogiltig_after_close(self):
        self.close()
        report_code.revoke(self.code, now=arsrapport.now())
        for method, suffix in (("GET", ""), ("PUT", "/utkast"), ("POST", "/skicka"), ("POST", "/hjalp")):
            response = self.call(method, suffix)
            self.assertEqual((response.status_code, response.get_json()["code"]), (403, "lank_ogiltig"), suffix)

    def test_the_link_dies_when_the_next_round_begins(self):
        later = self.round(2026)
        self.at(later.start_date - timedelta(days=1))
        self.open_link()
        self.assertEqual(self.view().status_code, 200)
        self.at(later.start_date)
        with self.client.session_transaction() as session:  # the day turns within the session's two hours
            session["rapport_seen"] = arsrapport.now().isoformat()
        for response in (self.view(), self.call("PUT", "/utkast")):
            self.assertEqual((response.status_code, response.get_json()["code"]), (403, "lank_ogiltig"))

    def test_an_inactive_herds_receipt_is_read(self):
        db.Herd.update(is_active=False).where(db.Herd.id == self.h.id).execute()
        refused = self.view()  # the round is open: as before
        self.assertEqual((refused.status_code, refused.get_json()["code"]), (403, "lank_ogiltig"))
        self.close()
        view = self.view().get_json()
        self.assertEqual((view["read_only"], view["report"]["status"]), (True, "submitted"))

    def test_a_closed_link_without_a_report_reads_an_empty_view(self):
        body = self.body_for(self.rabbits2, message=SECRET)
        draft = self.api("PUT", "/besattning/G9002/2025/utkast", data=body)
        self.assertEqual(draft.status_code, 200, draft.get_data(as_text=True))
        self.assertFalse(self.view("G9002").get_json()["read_only"])
        self.close(self.code2)
        response = self.view("G9002")
        view = response.get_json()
        self.assertEqual((view["read_only"], view["report"], view["draft"]), (True, None, None))
        self.assertNotIn(SECRET, response.get_data(as_text=True))

    def test_closed_report_response_has_no_draft_or_private_values(self):
        report = db.YearlyHerdReport.get()
        submission = db.YearlyReportSubmission.get()
        sold, unproved, kept = self.rabbits_
        herd = db.Herd.get(db.Herd.herd == "GX1")
        # The register and the submission as an account's Skicka leaves them: a buyer outside the genebank, a "Nej" on
        # the next sale, an ending membership and an editor's reason.
        buyer = db.BuyerContact.create(
            name=f"{SECRET} Köpare",
            town=f"{SECRET}by",
            created_by_user=self.admin,
            purge_at=arsrapport.now() + timedelta(days=900),
        )
        operation = str(uuid.uuid4())
        db.HerdTracking.create(
            individual=sold,
            herd=herd,
            from_herd=self.h,
            herd_tracking_date=date(2025, 11, 7),
            kind="TRANSFER",
            holder_contact=buyer,
            operation_id=operation,
            signature=self.admin,
        )
        sale = {"till": "utanfor", "ar": 2025, "manad": 11, "dag": 7}
        rabbits = dict([self.sald(sold, **sale), self.sald(unproved, **sale), self.kvar(kept, vikt=2.8)])
        for rabbit in (sold, unproved):
            del rabbits[str(rabbit.id)]["sald"]["kopare"]  # as submitted_body stores it
        submission.data = {
            **submission.data,
            "rabbits": rabbits,
            "reason": f"{SECRET} orsak",
            "ending_genbank": True,
            "membership_after_end": "avsluta_medlemskap",
            "utan_kopare": {str(unproved.id): {"not_recorded": True, "no_proof_reason": "minns_inte"}},
        }
        submission.operation_ids = [*submission.operation_ids, operation]
        submission.save()
        membership = self.h.membership_id
        account, phone = "9999-888 777 666", "0700-555444"
        db.Membership.update(address=f"{SECRET}gatan 1", bank_account_number=account).where(
            db.Membership.id == membership
        ).execute()
        db.Member.update(phone=phone).where(db.Member.id == self.member.id).execute()
        db.MemberChangeRequest.create(
            member=self.member,
            submission=submission,
            kind="kontakt",
            value={"field": "telefon", "new": f"{SECRET} 0700"},
            access_code=self.code,
            expires_at=arsrapport.now() + timedelta(days=200),
        )
        other = db.Herd.create(genebank=self.gotland, herd="G9003", is_active=True, membership=membership)
        db.SaleRequest.create(
            individual=self.rabbits2[0],
            from_herd=self.h2,
            to_herd=self.h,
            sale_date=date(2025, 6, 1),
            state="avvisad",
            reason=f"{SECRET} skäl",
        )
        data = self.body_for([kept], message=f"{SECRET} utkast")
        data["form"] = {**data, "message": f"{SECRET} formulär"}
        db.YearlyReportDraft.create(
            herd=self.h, round=self.round_, data=data, updated_at=arsrapport.now(), updated_by_access_code=self.code
        )
        db.SaleProposal.create(  # its buyer has been erased
            report=report, submission=submission, individual=kept, sale_date=date(2025, 10, 3)
        )
        opened = self.view()
        self.assertIn("removed_buyer_dates", opened.get_data(as_text=True))
        self.assertIn(SECRET, opened.get_data(as_text=True))  # the open link shows its draft, so the guard is real
        self.assertTrue(opened.get_json()["other_active_herd"], other.herd)
        self.assertIn("registered_buyer_date", str(opened.get_json()["rabbits"]))

        self.close()
        response = self.view()
        text, view = response.get_data(as_text=True), response.get_json()
        self.assertEqual((view["read_only"], view["draft"]), (True, None))
        flags = ("can_change", "can_withdraw", "can_complete_missing")
        self.assertEqual([view["report"][flag] for flag in flags], [False] * 3)
        for value in (SECRET, "avsluta_medlemskap", "777 666", "7666", "••", phone, "minns_inte", "g9001@example"):
            self.assertNotIn(value, json.dumps(view, ensure_ascii=False), value)
        for key in ("kopare", "not_recorded", "buyer", "membership_after_end", "account_end", "reason"):
            self.assertNotIn(key, text)
        self.assertFalse(view["other_active_herd"])
        (change,) = view["member_details"]["changes"]  # the state and the date, never the value
        self.assertEqual((change["falt"], change["state"], sorted(change)), ("telefon", "vantar", CHANGE_KEYS))
        self.assertEqual(view["report"]["id"], report.id)
        rows = view["report"]["submitted"]["rabbits"]
        self.assertEqual(rows[str(sold.id)]["sald"]["till"], "utanfor")  # the receipt's own answer stays
        self.assertTrue(view["report"]["submitted"]["ending_genbank"])

    def test_a_closed_link_shows_nothing_that_happened_after_the_closing(self):
        """A sale, a death and an attestation of next summer: an account sees them on the rows, the link does not."""
        sold, dead, attested = self.rabbits_
        self.close()
        buyer = db.Herd.create(genebank=self.gotland, herd="G9077", is_active=True)
        for rabbit, herd, day, kind in (
            (sold, buyer, date(2026, 6, 10), "TRANSFER"),
            (attested, self.h, date(2026, 6, 14), "ATTESTATION"),
        ):
            db.HerdTracking.create(
                individual=rabbit,
                herd=herd,
                from_herd=self.h if kind == "TRANSFER" else None,
                herd_tracking_date=day,
                kind=kind,
                operation_id=str(uuid.uuid4()),
                signature=self.admin,
            )
        db.Individual.update(death_date=date(2026, 6, 12)).where(db.Individual.id == dead.id).execute()
        self.at(date(2026, 7, 1))
        self.open_link()
        view = self.view()
        self.assertTrue(view.get_json()["read_only"])
        account = APP.test_client(use_cookies=True)
        account.post("/api/login", json={"username": "owner", "password": "pass"})
        login = self.view(client=account).get_data(as_text=True)
        for value in ("2026-06-10", "2026-06-12", "2026-06-14", "G9077", "via_flytt"):
            self.assertIn(value, login)  # so the guard is real
            self.assertNotIn(value, view.get_data(as_text=True))

    def past_midnight(self):
        """The last day, a minute before midnight: whoever waits for the report's lock gets it the day after."""
        lock, end = arsrapport.lock_report, self.round_.end_date
        self.at(datetime.combine(end, time(23, 59), arsrapport.STOCKHOLM))

        def wait(*args):
            lock(*args)
            self.at(datetime.combine(end + timedelta(days=1), time(0, 1), arsrapport.STOCKHOLM))

        return mock.patch.object(arsrapport, "lock_report", side_effect=wait)

    def test_a_write_that_waits_past_midnight_is_refused(self):
        change = {**self.body_for(self.rabbits_, revision=1, message="Ändrad"), "submission_key": str(uuid.uuid4())}
        for method, path, body in (
            ("PUT", "/utkast", {"data": self.body_for(self.rabbits_), "revision": 1}),
            ("POST", "/skicka", change),
            ("POST", "/dra-tillbaka", {"revision": 1}),
            ("POST", "/hjalp", {"text": "Hur gör jag?"}),
        ):
            with self.subTest(path=path), self.past_midnight() as lock:
                self.open_link()
                before = digest()
                response = self.api(method, f"/besattning/G9001/2025{path}", **body)
                self.assertTrue(lock.called)
                self.assertEqual((response.status_code, response.get_json().get("code")), (409, "rundan_stangd"))
                self.assertEqual(digest(), before)
        self.login("owner")  # the same rule without a link
        with self.past_midnight() as lock:
            before = digest()
            response = self.api("POST", "/besattning/G9001/2025/skicka", **change)
            self.assertTrue(lock.called)
            self.assertNotEqual(response.status_code, 200)
            self.assertIn("rundan_stangd", response.get_data(as_text=True))
            self.assertEqual(digest(), before)

    def test_reading_a_closed_report_settles_nothing(self):
        """The open view closes a registered purchase's notice; the closed one only reads."""
        doe, buck = self.rabbits2[:2]
        for rabbit in (doe, buck):
            body = {"number": rabbit.number, "from_herd": "G9002", "date": "2025-06-01"}
            notice = self.api("POST", "/besattning/G9001/2025/kop", **body)
            self.assertEqual(notice.status_code, 200, notice.get_data(as_text=True))
        opened = self.view().get_json()
        self.assertEqual([len(opened[key]) for key in ("vantande", "kopanmalningar")], [2, 2])
        db.HerdTracking.create(
            individual=doe,
            herd=self.h,
            from_herd=self.h2,
            herd_tracking_date=date(2025, 6, 1),
            kind="TRANSFER",
            operation_id=str(uuid.uuid4()),
            signature=self.admin,
        )
        self.close()
        before = digest()
        view = self.view().get_json()
        self.assertEqual(digest(), before)
        self.assertEqual([view[key] for key in ("vantande", "kopanmalningar", "kopbegaranden")], [[], [], []])
        states = {case["number"]: case["state"] for case in view["arenden"]}
        self.assertEqual(states, {doe.number: "registrerad", buck.number: "vantar"})

    def test_closed_link_keeps_session_and_log_protections(self):
        self.close()
        self.assertEqual(self.view("GX1").status_code, 404)
        db.Herd.create(genebank=self.gotland, herd="G9004", is_active=True)
        self.assertEqual(self.view("G9004").status_code, 404)  # a herd the session has no code for
        with mock.patch.object(settings.service, "demo_instance", True):  # FA2: the other environment's session
            self.assertEqual(self.view().status_code, 401)
        code_id, mac = mail.link_token("rapport", self.code.id).split(".")
        forged = self.client.post("/api/v2/rapport/oppna", json={"token": f"{code_id}.{'A' * 22}"})
        self.assertEqual((forged.status_code, forged.get_json()["code"]), (403, "lank_ogiltig"))
        self.assertEqual(forged.headers["Cache-Control"], "no-store")
        with self.assertLogs(level="DEBUG") as logs:
            APP.logger.info("the log is read")
            texts = [self.view().get_data(as_text=True), self.call("PUT", "/utkast").get_data(as_text=True)]
        self.assertNotIn(mac, "\n".join(texts + logs.output))
        with self.client.session_transaction() as session:
            session["rapport_seen"] = (arsrapport.now() - timedelta(minutes=121)).isoformat()
        idle = self.view()
        self.assertEqual((idle.status_code, idle.get_json()["code"]), (401, "session_ute"))
        self.assertEqual(self.view().status_code, 401)

    def test_mixed_session_uses_account_first(self):
        self.login("admin")
        self.close()
        view = self.view().get_json()
        self.assertEqual((view["source"], view["read_only"], view["report"]["can_change"]), ("login", False, True))
        saved = self.skicka("G9001", self.rabbits_, revision=1, reason="En rättelse", message="Rättad")
        self.assertEqual(saved.status_code, 200, saved.get_data(as_text=True))
        self.user("annan")
        self.client = APP.test_client(use_cookies=True)
        self.login("annan")
        self.open_link()
        view = self.view().get_json()
        self.assertEqual((view["source"], view["read_only"], view["draft"]), ("link", True, None))
        refused = self.api("PUT", "/besattning/G9001/2025/utkast", data=self.body_for(self.rabbits_), revision=1)
        self.assertEqual((refused.status_code, refused.get_json()["code"]), (409, "rundan_stangd"))
        owner = APP.test_client(use_cookies=True)
        owner.post("/api/login", json={"username": "owner", "password": "pass"})
        self.assertFalse(self.view(client=owner).get_json()["read_only"])  # no link: the field is the link's
