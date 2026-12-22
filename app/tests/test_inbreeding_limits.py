"""The genebank's limits for the verdict in Provparning (#671): the API, the migration, the seed and the audit log."""

import os

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
from cli.seed import seed_cli  # noqa: E402
from herdbook import APP, limiter  # noqa: E402
from peewee import IntegrityError  # noqa: E402

from tests.concurrency import in_thread, join_started, lock_waiter, until  # noqa: E402
from tests.database_test import DatabaseTest, rewind_migrations  # noqa: E402

START = {"good_max": 4.0, "check_max": 6.0}


class TestInbreedingLimits(DatabaseTest):
    def setUp(self):
        APP.config["TESTING"] = True  # nosemgrep
        limiter.enabled = False
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        self.own, self.other = self.genebanks[0].id, self.genebanks[1].id

    def login(self, user):
        self.client.get("/api/logout")
        self.client.post("/api/login", json={"username": user.email, "password": "pass"})

    def url(self, genebank_id):
        return f"/api/v2/genetics/{genebank_id}/inbreeding-limits"

    def put(self, genebank_id, good_max, check_max, shown=None):
        body = {"good_max": good_max, "check_max": check_max, "shown": shown or START}
        return self.client.put(self.url(genebank_id), json=body)

    def stored(self, genebank_id):
        return db.Genebank.get_by_id(genebank_id).inbreeding_limits()

    def audit(self, genebank_id):
        return list(
            db.AuditLog.select().where(
                db.AuditLog.table_name == "genebank",
                db.AuditLog.record_id == str(genebank_id),
                db.AuditLog.operation == "UPDATE",
            )
        )

    def test_requires_login(self):
        self.assertEqual(self.client.get(self.url(self.own)).status_code, 401)
        self.assertEqual(self.put(self.own, 5, 7).status_code, 401)
        self.assertEqual(self.stored(self.own), START)

    def test_only_the_genebanks_manager_and_the_admin(self):
        helper = da.register_user("hjalpare", "pass")
        helper.add_role("helper", self.own)
        for user in (self.viewer, self.owner, helper):
            self.login(user)
            for response in (self.client.get(self.url(self.own)), self.put(self.own, 5, 7)):
                self.assertEqual((response.status_code, response.mimetype), (403, "application/problem+json"))
        self.login(self.manager)
        self.assertEqual(self.client.get(self.url(self.own)).get_json(), START)
        self.assertEqual(self.put(self.own, 5, 7).get_json(), {"good_max": 5.0, "check_max": 7.0})
        self.assertEqual(self.client.get(self.url(self.other)).status_code, 403)
        self.assertEqual(self.put(self.other, 5, 7).status_code, 403)
        self.assertEqual(self.stored(self.other), START)
        self.login(self.admin)
        self.assertEqual(self.put(self.other, 15, None).get_json(), {"good_max": 15.0, "check_max": None})
        self.assertEqual(self.client.get(self.url(self.other)).get_json(), {"good_max": 15.0, "check_max": None})
        self.assertEqual(self.client.get(self.url(999999)).status_code, 404)
        self.assertEqual(self.put(999999, 5, 7).status_code, 404)

    def test_unreasonable_limits_are_refused(self):
        self.login(self.manager)
        nan, inf = float("nan"), float("inf")
        for good_max, check_max in (
            *((-1, 6), (101, None), (4, 100.5), (6, 4), (4.001, 6), (None, 6), (True, 6), ("4", 6), (4, "6")),
            *((nan, 6), (4, nan), (4, inf), ([4], 6), (4, False)),
        ):
            response = self.put(self.own, good_max, check_max)
            self.assertEqual(response.status_code, 400, (good_max, check_max))
        for body in (None, [], {}, {"good_max": 5, "shown": START}, {"good_max": 5, "check_max": 7}):
            self.assertEqual(self.client.put(self.url(self.own), json=body).status_code, 400, body)
        self.assertEqual(self.stored(self.own), START)
        for limits in ((0, 0), (100, 100), (4.25, 6.5)):
            self.assertEqual(self.put(self.own, *limits, self.stored(self.own)).status_code, 200, limits)

    def test_an_old_page_does_not_overwrite_a_newer_change(self):
        self.login(self.admin)
        self.assertEqual(self.put(self.own, 5, 7).status_code, 200)
        self.login(self.manager)
        response = self.put(self.own, 3, None)  # opened before the admin's change
        self.assertEqual(response.status_code, 409)
        self.assertIn("Ladda om sidan", response.get_json()["detail"])
        self.assertEqual(self.stored(self.own), {"good_max": 5.0, "check_max": 7.0})

    def test_a_change_that_commits_first_is_not_overwritten(self):
        """Both pages show the same limits; the second write waits for the first and then sees its change."""
        results = {}

        def second():
            client = APP.test_client(use_cookies=True)
            client.post("/api/login", json={"username": self.manager.email, "password": "pass"})
            return client.put(self.url(self.own), json={"good_max": 3, "check_max": None, "shown": START}).status_code

        thread = in_thread(results, "second", second)
        try:
            with db.DB_PROXY.atomic():
                db.Genebank.update(inbreeding_good_max=5.0).where(db.Genebank.id == self.own).execute()
                thread.start()
                self.assertTrue(until(lock_waiter))
        finally:
            join_started(thread)
        self.assertEqual(results["second"], 409)
        self.assertEqual(self.stored(self.own), {"good_max": 5.0, "check_max": 6.0})

    def test_a_rename_with_an_old_row_keeps_the_limits(self):
        old = db.Genebank.get_by_id(self.own)
        self.login(self.manager)
        self.assertEqual(self.put(self.own, 5, None).status_code, 200)
        da.edit_genebank(old, {"name": "Nytt namn"}, self.admin)
        self.assertEqual(self.stored(self.own), {"good_max": 5.0, "check_max": None})

    def test_the_change_is_in_the_audit_log(self):
        self.login(self.manager)
        self.put(self.own, 5, None)
        (row,) = self.audit(self.own)
        self.assertEqual(row.changed_by, self.manager.email)
        self.assertEqual(sorted(row.changed_fields), ["inbreeding_check_max", "inbreeding_good_max"])
        self.assertEqual((row.old_data["inbreeding_good_max"], row.new_data["inbreeding_good_max"]), (4, 5))
        self.assertEqual((row.old_data["inbreeding_check_max"], row.new_data["inbreeding_check_max"]), (6, None))

    def test_an_undo_that_would_reverse_the_limits_is_refused(self):
        """An undo writes only its own entry's columns: 4/6 -> 4/15 -> 12/15, and the first one back gives 12/6."""
        self.login(self.admin)
        self.assertEqual(self.put(self.own, 4, 15).status_code, 200)
        self.assertEqual(self.put(self.own, 12, 15, self.stored(self.own)).status_code, 200)
        first, second = sorted(self.audit(self.own), key=lambda entry: entry.id)
        self.assertEqual(da.revert_audit_entry(first.id, is_admin=True)[1], 409)
        self.assertEqual(self.stored(self.own), {"good_max": 12.0, "check_max": 15.0})
        for entry in (second, first):  # newest first is fine
            self.assertEqual(da.revert_audit_entry(entry.id, is_admin=True)[1], 200)
        self.assertEqual(self.stored(self.own), START)

    def test_the_old_genebank_response_is_unchanged(self):
        """GET /api/genebank/<id> is shared with the old app (ADR-0006)."""
        self.login(self.manager)
        self.assertEqual(set(self.client.get(f"/api/genebank/{self.own}").get_json()), {"id", "name", "herds"})

    def test_the_seed_gives_mellerudskanin_its_own_limits(self):
        result = APP.test_cli_runner().invoke(seed_cli, ["create"])
        self.assertEqual(result.exit_code, 0, result.output)
        limits = {g.name: g.inbreeding_limits() for g in db.Genebank.select()}
        self.assertEqual(limits["Gotlandskanin"], START)
        self.assertEqual(limits["Mellerudskanin"], {"good_max": 15.0, "check_max": None})


class TestMigration79(DatabaseTest):
    def migrate(self):
        """As from version 78, without the columns."""
        rewind_migrations(79)
        db.DATABASE.execute_sql(
            "ALTER TABLE genebank DROP COLUMN inbreeding_good_max, DROP COLUMN inbreeding_check_max"
        )
        db.check_migrations()

    def test_a_renamed_genebank_is_known_by_its_herds(self):
        """All its herds are M: mellerudskanin whatever the name. One M among the G herds changes nothing."""
        self.addCleanup(db.check_migrations)
        gotland, mellerud = (g.id for g in self.genebanks)
        db.Genebank.update(name="Genbanken för mellerudskanin").where(db.Genebank.id == mellerud).execute()
        db.Herd.create(genebank=gotland, herd="M99")
        self.migrate()
        self.assertEqual(db.Genebank.get_by_id(mellerud).inbreeding_limits(), {"good_max": 15.0, "check_max": None})
        self.assertEqual(db.Genebank.get_by_id(gotland).inbreeding_limits(), START)

    def test_start_values_by_name_and_a_replay_keeps_later_changes(self):
        self.addCleanup(db.check_migrations)
        for name in ("Gotlandskanin", "Mellerudskanin", "Annan ras"):
            db.DATABASE.execute_sql("INSERT INTO genebank (name) VALUES (%s)", (name,))
        columns = {c.name: (c.data_type, c.null, c.default) for c in db.DATABASE.get_columns("genebank")}
        self.migrate()

        self.assertEqual(
            {c.name: (c.data_type, c.null, c.default) for c in db.DATABASE.get_columns("genebank")}, columns
        )
        with self.assertRaises(IntegrityError), db.DATABASE.atomic():
            db.Genebank.update(inbreeding_good_max=7.0).where(db.Genebank.name == "Gotlandskanin").execute()
        mellerud = {"good_max": 15.0, "check_max": None}
        self.assertEqual(
            {g.name: g.inbreeding_limits() for g in db.Genebank.select()},
            {
                "Gotland": START,
                "Mellerud": mellerud,
                "Gotlandskanin": START,
                "Mellerudskanin": mellerud,
                "Annan ras": START,
            },
        )

        db.Genebank.update(inbreeding_good_max=12.0).where(db.Genebank.name == "Mellerudskanin").execute()
        rewind_migrations(79)
        db.check_migrations()
        self.assertEqual(db.Genebank.get(db.Genebank.name == "Mellerudskanin").inbreeding_good_max, 12.0)
