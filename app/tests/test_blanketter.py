"""The forms under Resurser (stamboken #339): for users with a herd and every download logged; the blank
forsaljningsbevis alone is public and not logged."""

import os
import shutil
import tempfile
from unittest import mock

import utils.data_access as da
import utils.database as db
import utils.settings as settings
from herdbook import APP, limiter

from tests.database_test import DatabaseTest

URL = "/api/v2/blanketter/forsaljningsbevis.pdf"
PDF = b"%PDF-1.4 test"


class BlanketterTest(DatabaseTest):
    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        self.folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.folder, True)
        for patcher in (
            mock.patch.object(settings.service, "private_upload_folder", self.folder),
            mock.patch.object(limiter, "enabled", False),  # a login per test
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        os.mkdir(os.path.join(self.folder, "blanketter"))
        with open(os.path.join(self.folder, "blanketter", "forsaljningsbevis.pdf"), "wb") as handle:
            handle.write(PDF)

    def login(self, email, password):
        self.client.post("/api/login", json={"username": email, "password": password})

    def logged(self):
        return [(row.changed_by, row.new_data) for row in db.AuditLog.select().where(db.AuditLog.operation == "READ")]

    def test_anonymous(self):
        self.assertEqual(self.client.get(URL).status_code, 401)
        self.assertEqual(self.logged(), [])

    def test_public_blank_bevis_without_login_but_not_the_datormall(self):
        with open(os.path.join(self.folder, "blanketter", "genbanksintyg-datormall.pdf"), "wb") as handle:
            handle.write(b"%PDF-1.4 datormall")
        response = self.client.get("/api/v2/blanketter/publik/forsaljningsbevis.pdf")
        self.assertEqual((response.status_code, response.mimetype, response.data), (200, "application/pdf", PDF))
        self.assertEqual(self.client.get("/api/v2/blanketter/publik/datormall.pdf").status_code, 404)
        self.assertEqual(self.client.get("/api/v2/blanketter/datormall.pdf").status_code, 401)
        self.assertEqual(self.client.get(URL).status_code, 401)  # the logged-in route is unchanged
        self.assertEqual(self.logged(), [])

    def test_without_herd(self):
        self.login("spec", "pass")
        self.assertEqual(self.client.get(URL).status_code, 403)
        self.assertEqual(self.logged(), [])

    def test_owner_gets_the_file_and_each_download_is_logged(self):
        self.login("owner", "pass")
        for _ in range(2):
            response = self.client.get(URL)
            self.assertEqual((response.status_code, response.data), (200, PDF))
        self.assertIn("forsaljningsbevis.pdf", response.headers["Content-Disposition"])
        self.assertEqual(response.headers["Cache-Control"], "no-store, private")
        self.assertNotIn("Last-Modified", response.headers)
        self.assertEqual(
            self.logged(), [("owner", {"action": "blankett-forsaljningsbevis", "actor_id": self.owner.id})] * 2
        )

    def test_head_is_not_logged(self):
        self.login("owner", "pass")
        self.assertEqual(self.client.head(URL).status_code, 200)
        self.assertEqual(self.logged(), [])

    def test_unknown_and_missing(self):
        self.login("owner", "pass")
        for name in ("annat", "datormall"):
            self.assertEqual(self.client.get(f"/api/v2/blanketter/{name}.pdf").status_code, 404)
        self.assertEqual(self.logged(), [])

    def test_no_log_no_file(self):
        self.login("owner", "pass")
        with (
            mock.patch.dict(APP.config, {"PROPAGATE_EXCEPTIONS": False}),
            mock.patch("blueprints.blanketter.log_export", side_effect=RuntimeError("audit down")),
        ):
            response = self.client.get(URL)
        self.assertEqual(response.status_code, 500)
        self.assertNotIn(PDF, response.data)

    def test_refused_in_the_demo(self):
        self.login("owner", "pass")
        with mock.patch.object(settings.service, "demo_instance", True):
            self.assertEqual(self.client.get(URL).status_code, 403)

    def test_a_herd_without_production_access(self):
        self.login("owner", "pass")
        with mock.patch.object(settings.service, "access_rules", "enforce"):
            self.assertEqual(self.client.get(URL).status_code, 200)
            self.client.get("/api/logout")
            self.login("spec", "pass")
            self.assertEqual(self.client.get(URL).status_code, 403)
        self.assertEqual(len(self.logged()), 1)

    def test_never_a_304_or_a_part(self):
        self.login("owner", "pass")
        later = "Fri, 01 Jan 2100 00:00:00 GMT"
        for headers in ({"If-Modified-Since": later}, {"Range": "bytes=0-3"}):
            response = self.client.get(URL, headers=headers)
            self.assertEqual((response.status_code, response.data), (200, PDF))

    def test_refused_on_the_test_host(self):
        base = "http://sb.gotlandskaninen.se"
        self.client.post("/api/login", json={"username": "owner", "password": "pass"}, base_url=base)
        self.assertEqual(self.client.get(URL, base_url=base).status_code, 403)
        self.assertEqual(self.logged(), [])

    def test_erasure_reaches_a_download_under_a_shared_name(self):
        self.login("owner", "pass")
        self.client.get(URL)
        db.User.update(email="owner").where(db.User.id == self.viewer.id).execute()  # another account's name too
        da.purge_user_audit_pii(self.owner.id, "owner", None)
        self.assertEqual([by for by, _ in self.logged()], [f"raderad-{self.owner.id}"])
