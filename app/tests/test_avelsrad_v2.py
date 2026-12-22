"""The breeding advice API: a text file under PRIVATE_UPLOAD_FOLDER, for logged-in users."""

import os
import shutil
import tempfile
from unittest import mock

import utils.settings as settings
from herdbook import APP, limiter

from tests.database_test import DatabaseTest

# Made up for the tests: nothing from the association's advice.
TEXT = "## Testråd\n\nPåhittad text om avel."


class AvelsradTest(DatabaseTest):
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

    def write(self, content):
        os.makedirs(os.path.join(self.folder, "avelsrad"), exist_ok=True)
        with open(os.path.join(self.folder, "avelsrad", "avelsrad.md"), "wb") as out:
            out.write(content)

    def login(self):
        response = self.client.post("/api/login", json={"username": "spec", "password": "pass"})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))

    def advice(self):
        response = self.client.get("/api/v2/avelsrad")
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return response.get_json()

    def test_anonym_401(self):
        self.write(TEXT.encode())
        self.assertEqual(self.client.get("/api/v2/avelsrad").status_code, 401)

    def test_inloggad_utan_besattning_far_texten(self):
        self.write(TEXT.encode("utf-8-sig"))  # a BOM from an editor is not part of the text
        self.login()
        self.assertFalse(self.client.get("/api/user").get_json()["is_owner"])  # no herd
        self.assertEqual(self.advice(), {"text": TEXT})

    def test_saknad_fil_ger_null(self):
        self.login()
        self.assertEqual(self.advice(), {"text": None})

    def test_olaslig_fil_ger_null_och_loggas(self):
        self.write(b"\xff\xfe inte utf-8")
        self.login()
        with self.assertLogs("utils.avelsrad", "ERROR"):
            self.assertEqual(self.advice(), {"text": None})
