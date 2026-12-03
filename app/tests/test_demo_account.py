"""#364: a production account the demo does not have is added on its first request there."""

import json
import uuid
from datetime import date, datetime, timezone
from unittest import mock

import utils.data_access as da
import utils.database as db
import utils.demo_account as demo_account
import utils.settings as settings
from herdbook import APP, limiter

from tests.database_test import _USE_POSTGRES, DatabaseTest

limiter.enabled = False


class TestDemoAccount(DatabaseTest):
    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        super().setUp()
        for name, value in (("demo_instance", True), ("demo_source_db", "source")):
            patcher = mock.patch.object(settings.service, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.membership = db.Membership.create(member_number=900, membership_status="active")
        self.person = db.Member.create(first_name="Test", last_name="Person", membership=self.membership)
        self.uuid = uuid.uuid4().hex
        self.rules = {
            "sha256": "a" * 64,
            "text": "Regler",
            "cms_version": "1",
            "first_accepted_at": datetime.now(timezone.utc),
        }
        privileges = [
            {"level": "viewer", "genebank": self.genebanks[0].id},
            {"level": "admin"},
            {"level": "manager", "genebank": self.genebanks[0].id},
            {"level": "owner", "herd": 1},
        ]
        self.row = {
            "uuid": self.uuid,
            "email": "ny@example.com",
            "validated": True,
            "is_active": True,
            "_privileges": json.dumps(privileges),
            "rules_snapshot": "a" * 64,
        }

    def member_row(self, **changed):
        row = {"id": self.person.id, "created_at": self.person.created_at, "role": "huvudmedlem", "end_date": None}
        return tuple({**row, **changed}.values())

    def source(self, member=True):
        found = (dict(self.row), dict(self.rules), self.member_row() if member else None)
        return mock.patch.object(demo_account, "read_source", return_value=found)

    def client(self, **stamps):
        """A client holding the session production made for the account."""
        client = APP.test_client(use_cookies=True)
        with client.session_transaction() as sess:
            sess.update(user_id=self.uuid, auth_method="kod", logout_epoch=da.logout_epoch())
            sess.update(generation=da.login_generation(self.uuid))
            sess.update(stamps)
        return client

    def account(self):
        return db.User.get_or_none(db.User.uuid == self.uuid)

    def test_new_account_gets_in_without_roles_and_linked(self):
        with self.source():
            client = self.client(auth_method="google", google_domain=True)
            self.assertEqual(client.get("/api/user").status_code, 200)
            self.assertEqual(client.get("/api/user").status_code, 200)
        account = self.account()
        self.assertEqual(account.privileges, [{"level": "viewer", "genebank": self.genebanks[0].id}])
        self.assertEqual(account.rules_snapshot.sha256, "a" * 64)
        self.assertEqual(db.Member.get_by_id(self.person.id).user_id, account.id)
        self.assertEqual(db.User.select().where(db.User.uuid == self.uuid).count(), 1)

    def test_member_row_newer_than_the_copy_adds_nothing(self):
        for change in ({"id": self.person.id + 1000}, {"created_at": datetime(2020, 1, 1)}):
            with self.subTest(change):
                found = (dict(self.row), dict(self.rules), self.member_row(**change))
                with mock.patch.object(demo_account, "read_source", return_value=found):
                    self.assertEqual(self.client().get("/api/user").status_code, 401)
                self.assertIsNone(self.account())
                self.assertIsNone(db.Member.get_by_id(self.person.id).user_id)

    def viewer_only(self):
        self.row["_privileges"] = json.dumps([{"level": "viewer", "genebank": self.genebanks[0].id}])

    def test_account_without_member_row_or_rules(self):
        self.viewer_only()
        self.row["rules_snapshot"] = None
        with mock.patch.object(demo_account, "read_source", return_value=(dict(self.row), None, None)):
            self.assertEqual(self.client().get("/api/user").status_code, 200)
        self.assertIsNone(db.Member.get_by_id(self.person.id).user_id)

    def test_session_production_refuses_for_its_role_adds_nothing(self):
        with self.source():
            self.assertEqual(self.client().get("/api/user").status_code, 401)
        self.assertIsNone(self.account())

    def test_member_row_changed_since_the_copy_is_not_linked(self):
        self.viewer_only()
        for change in ({"role": "familjemedlem"}, {"end_date": date(2020, 1, 1)}):
            with self.subTest(change):
                db.User.delete().where(db.User.uuid == self.uuid).execute()
                found = (dict(self.row), dict(self.rules), self.member_row(**change))
                with mock.patch.object(demo_account, "read_source", return_value=found):
                    self.assertEqual(self.client().get("/api/user").status_code, 200)
                self.assertIsNone(db.Member.get_by_id(self.person.id).user_id)

    def test_address_with_an_account_here_adds_nothing(self):
        self.viewer_only()
        db.User.update(email=" NY@example.com ").where(db.User.id == self.viewer.id).execute()
        with self.source():
            self.assertEqual(self.client().get("/api/user").status_code, 401)
        self.assertIsNone(self.account())

    def test_revoked_while_adding_rolls_back(self):
        self.viewer_only()
        with self.source(), mock.patch.object(da, "session_holds", side_effect=[True, False, False]):
            self.client().get("/api/user")
        self.assertIsNone(self.account())
        self.assertIsNone(db.Member.get_by_id(self.person.id).user_id)

    def test_taken_member_row_keeps_its_account(self):
        self.viewer_only()
        db.Member.update(user=self.viewer.id).where(db.Member.id == self.person.id).execute()
        with self.source():
            self.assertEqual(self.client().get("/api/user").status_code, 200)
        self.assertEqual(db.Member.get_by_id(self.person.id).user_id, self.viewer.id)

    def test_only_a_valid_production_session_reads_production(self):
        sessions = {"revoked": {"generation": "old"}, "demo": {"demo_login": True}}
        self.viewer_only()
        with self.source() as read:
            for name, stamps in sessions.items():
                with self.subTest(name):
                    self.assertEqual(self.client(**stamps).get("/api/user").status_code, 401)
            with mock.patch.object(settings.service, "demo_instance", False):
                self.assertEqual(self.client().get("/api/user").status_code, 401)
        read.assert_not_called()
        self.assertIsNone(self.account())

    def test_unreachable_production_is_not_an_error(self):
        with mock.patch.object(demo_account, "read_source", side_effect=OSError):
            self.assertEqual(self.client().get("/api/user").status_code, 401)

    def test_read_source(self):
        if not _USE_POSTGRES:
            self.skipTest("reads a PostgreSQL database")
        db.AccountRulesSnapshot.create(**self.rules)
        account = db.User.create(**self.row)
        db.Member.update(user=account.id).where(db.Member.id == self.person.id).execute()
        with mock.patch.object(settings.service, "demo_source_db", db.DATABASE.database):
            row, rules, member = demo_account.read_source(self.uuid)
            self.assertIsNone(demo_account.read_source(uuid.uuid4().hex))
        self.assertEqual((row["email"], row["rules_snapshot"], rules["text"]), ("ny@example.com", "a" * 64, "Regler"))
        self.assertEqual(row["_privileges"], self.row["_privileges"])
        self.assertNotIn("id", row)
        self.assertEqual(member, self.member_row())
