#!/usr/bin/env python3
"""
Why a change was made (#484): audit_log.reason, set per transaction, shown in the history, purged after 13 months.

Only runs on PostgreSQL (triggers, rules, JSONB).
"""

import os
import unittest
from datetime import date, datetime, timedelta, timezone
from uuid import uuid4

import utils.data_access as da
import utils.database as db
import utils.individual_commands as ic
from herdbook import APP, limiter

from tests.database_test import DatabaseTest, rewind_migrations
from tests.ht_helpers import ht_row

limiter.enabled = False

_USE_POSTGRES = bool(os.getenv("POSTGRES_HOST")) and bool(os.getenv("POSTGRES_DB"))
NEEDS_ERROR = "Ange en anledning. Andra än ägaren och skötaren anger varför datum eller besättning ändras."
NOW = datetime(2026, 12, 16, 3, 47, tzinfo=timezone.utc)


def _reasons(table, record_id=None):
    where = "table_name = %s" + (" AND record_id = %s" if record_id is not None else "")
    params = (table,) if record_id is None else (table, str(record_id))
    return [r[0] for r in db.DATABASE.execute_sql(f"SELECT reason FROM audit_log WHERE {where} ORDER BY id", params)]


def _seed(changed_at, reason="Fel datum", changed_by="editor", ip=None):
    return db.DATABASE.execute_sql(
        """
        INSERT INTO audit_log (table_name, record_id, operation, changed_fields, changed_by, ip_address, reason,
                               changed_at)
        VALUES ('herd', '1', 'UPDATE', ARRAY['herd_name']::TEXT[], %s, %s, %s, %s) RETURNING id
        """,
        (changed_by, ip, reason, changed_at),
    ).fetchone()[0]


@unittest.skipUnless(_USE_POSTGRES, "audit triggers require PostgreSQL")
class TestAuditReason(DatabaseTest):
    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        self.g1 = self.herds[0]
        self.breeding = db.Breeding.create(
            breed_date=datetime(2026, 1, 1),
            birth_date=datetime(2026, 2, 1),
            mother=self.parents[0],
            father=self.parents[1],
            litter_size=1,
            litter_size6w=1,
            breeding_herd_id=self.g1,
        )
        self.kit = db.Individual.create(origin_herd=self.g1, breeding=self.breeding, number="G1-2601", sex="female")
        ht_row("BIRTH", individual=self.kit, herd=self.g1, herd_tracking_date=date(2026, 2, 1))
        db.DATABASE.execute_sql("TRUNCATE audit_log RESTART IDENTITY")  # the setup's own rows

    def _login(self, username):
        self.client.post("/api/login", json={"username": username, "password": "pass"})

    def _patch(self, body, breeding=None):
        return self.client.patch(f"/api/v2/breeding/{(breeding or self.breeding).id}", json=body)

    # --- the setting ---

    def test_reason_covers_one_transaction_only(self):
        with db.DATABASE.atomic():
            db.set_audit_reason("x")
            db.Herd.update(herd_name="A").where(db.Herd.id == self.g1.id).execute()
            db.Herd.update(herd_name="B").where(db.Herd.id == self.g1.id).execute()
        with db.DATABASE.atomic():
            db.set_audit_reason("x")
            db.Herd.update(herd_name="C").where(db.Herd.id == self.g1.id).execute()
        db.Herd.update(herd_name="D").where(db.Herd.id == self.g1.id).execute()
        self.assertEqual(_reasons("herd"), ["x", "x", "x", None])

    def test_a_command_lends_its_reason_to_no_later_write_in_the_transaction(self):
        class Rename(ic.Command):
            reason = "Stavfel"

            def apply(self, ctx):
                ctx.individual.name = "Nytt"

        class Plain(ic.Command):
            def apply(self, ctx):
                ctx.individual.name = "Annat"

        with db.DATABASE.atomic():  # a yearly report: many commands, one transaction
            ic.execute(self.admin, self.kit.id, lambda ctx: [Rename()])
            db.Herd.update(herd_name="A").where(db.Herd.id == self.g1.id).execute()
        self.assertEqual((_reasons("individual"), _reasons("herd")), (["Stavfel"], [None]))
        db.DATABASE.execute_sql("TRUNCATE audit_log RESTART IDENTITY")
        with db.DATABASE.atomic():  # a reason set around the command stays for it and after it
            db.set_audit_reason("Numrera om")
            ic.execute(self.admin, self.kit.id, lambda ctx: [Plain()])
            ic.execute(self.admin, self.kit.id, lambda ctx: [Rename()])
            db.Herd.update(herd_name="B").where(db.Herd.id == self.g1.id).execute()
        self.assertEqual((_reasons("individual"), _reasons("herd")), (["Numrera om", "Stavfel"], ["Numrera om"]))

    # --- the birth date rule ---

    def test_a_manager_who_is_not_owner_needs_a_reason_for_the_date(self):
        self._login("man")
        response = self._patch({"birth_date": "2026-02-03"})
        self.assertEqual(response.status_code, 400)
        body = response.get_json()
        self.assertEqual((body["field"], body["detail"]), ("reason", NEEDS_ERROR))
        self.assertEqual(db.Breeding.get_by_id(self.breeding.id).birth_date, date(2026, 2, 1))
        self.assertEqual(self._patch({"birth_date": "2026-02-03", "reason": "  "}).status_code, 400)

    def test_with_a_reason_the_breeding_and_birth_rows_carry_it(self):
        self._login("man")
        response = self._patch({"birth_date": "2026-02-03", "reason": " Skrev fel dag "})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        self.assertEqual(_reasons("breeding", self.breeding.id), ["Skrev fel dag"])
        herd_tracking = _reasons("herd_tracking")
        self.assertTrue(herd_tracking)
        self.assertEqual(set(herd_tracking), {"Skrev fel dag"})

    def test_the_owner_needs_none_and_a_notes_edit_needs_none(self):
        self._login("owner")
        self.assertEqual(self._patch({"birth_date": "2026-02-03"}).status_code, 200)
        self.assertEqual(_reasons("breeding", self.breeding.id), [None])
        self.client.get("/api/logout")
        self._login("man")
        self.assertEqual(self.client.get("/api/user").get_json()["id"], self.manager.id)
        self.assertEqual(self._patch({"birth_notes": "Anteckning"}).status_code, 200)

    def test_a_manager_who_is_not_owner_needs_a_reason_to_move_the_litter(self):
        self._login("man")
        response = self._patch({"breeding_herd": self.herds[1].herd})
        self.assertEqual((response.status_code, response.get_json().get("field")), (400, "reason"))
        self.assertEqual(db.Breeding.get_by_id(self.breeding.id).breeding_herd_id_id, self.g1.id)
        response = self._patch({"breeding_herd": self.herds[1].herd, "reason": "Fel besättning"})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        self.assertEqual(_reasons("breeding", self.breeding.id), ["Fel besättning"])

    def test_contact_details_in_the_reason_are_refused_at_the_field(self):
        self._login("man")
        body = self._patch({"birth_date": "2026-02-03", "reason": "Ring 070-123 45 67"}).get_json()
        self.assertEqual((body["status"], body["field"], body["detail"]), (400, "reason", da.REASON_PRIVACY))

    def test_a_long_reason_is_refused_at_the_field(self):
        self._login("man")
        response = self._patch({"birth_date": "2026-02-03", "reason": "x" * 501})
        self.assertEqual((response.status_code, response.get_json()["field"]), (400, "reason"))

    def test_the_old_app_needs_no_reason(self):
        """The owner changes the date in the old app without one; for anyone else it is closed there (#484 §6)."""
        self._login("owner")
        response = self.client.patch("/api/breeding", json={"id": self.breeding.id, "birth_date": "2026-02-03"})
        self.assertEqual(response.get_json()["status"], "success", response.get_data(as_text=True))
        self.assertEqual(_reasons("breeding", self.breeding.id), [None])

    # --- the other writers ---

    def test_a_command_with_a_reason_gives_its_audit_rows_the_reason(self):
        class Rename(ic.Command):
            reason = "Stavfel"

            def apply(self, ctx):
                ctx.individual.name = "Nytt"

        ic.execute(self.admin, self.kit.id, lambda ctx: [Rename()])
        self.assertEqual(_reasons("individual", self.kit.id), ["Stavfel"])

    def test_renumbering_and_a_changed_litter_number_say_so(self):
        later = db.Breeding.create(breeding_herd_id=self.g1, birth_date=date(2030, 5, 1), litter_number=1)
        earlier = db.Breeding.create(breeding_herd_id=self.g1, birth_date=date(2030, 3, 1), litter_number=2)
        db.DATABASE.execute_sql("TRUNCATE audit_log RESTART IDENTITY")
        from utils.individual_number_v2 import renumber_litters, set_litter_number

        renumber_litters(self.g1.herd, 2030, confirm=True)
        self.assertEqual(set(_reasons("breeding", earlier.id) + _reasons("breeding", later.id)), {"Numrera om"})
        db.DATABASE.execute_sql("TRUNCATE audit_log RESTART IDENTITY")
        set_litter_number(later.id, 7)
        self.assertEqual(_reasons("breeding", later.id), ["Ändrat kullnummer"])
        db.DATABASE.execute_sql("TRUNCATE audit_log RESTART IDENTITY")
        with db.DATABASE.atomic():  # inside a larger change: its own reason stays for what follows
            db.set_audit_reason("Yttre")
            set_litter_number(later.id, 7)  # unchanged
            renumber_litters(self.g1.herd, 2030, confirm=True)
            db.Herd.update(herd_name="Efter").where(db.Herd.id == self.g1.id).execute()
        self.assertEqual(_reasons("herd"), ["Yttre"])

    # --- the history ---

    def test_the_history_shows_reason_and_the_litters_changes_while_the_rabbit_was_in_it(self):
        self._login("admin")
        self._patch({"birth_date": "2026-02-03", "reason": "Fel dag"})
        self._patch({"birth_notes": "bara anteckning"})
        other = db.Breeding.create(
            breed_date=datetime(2026, 2, 1),
            birth_date=datetime(2026, 3, 5),
            mother=self.parents[0],
            father=self.parents[1],
            litter_size=1,
            breeding_herd_id=self.g1,
        )
        db.Breeding.update(father=None).where(db.Breeding.id == other.id).execute()  # before the move: not the rabbit's
        db.Individual.update(breeding=other.id).where(db.Individual.id == self.kit.id).execute()  # the move
        db.Breeding.update(father=self.parents[1]).where(db.Breeding.id == other.id).execute()  # after it
        db.Breeding.update(father=self.parents[0]).where(db.Breeding.id == self.breeding.id).execute()  # left behind
        data = self.client.get(f"/api/audit-log/individual/{self.kit.id}").get_json()["data"]
        litter = [e for e in data if e["table_name"] == "breeding"]
        self.assertEqual(
            sorted((e["old_data"]["breeding_id"], e["changed_fields"][0], e["reason"]) for e in litter),
            sorted(
                [
                    (self.breeding.id, "birth_date", "Fel dag"),
                    (other.id, "father_id", None),
                ]
            ),
        )
        moved_in = [e for e in litter if e["old_data"]["breeding_id"] == other.id]
        self.assertEqual([e["new_data"]["father_id"] for e in moved_in], [self.parents[1].number])  # a number, not id
        self.assertTrue(any(e["table_name"] == "individual" and "reason" in e for e in data))

    def _litter_rows(self, kit):
        self._login("admin")
        data = self.client.get(f"/api/audit-log/individual/{kit.id}").get_json()["data"]
        return [e for e in data if e["table_name"] == "breeding"]

    def _litter(self, birth_date):
        return db.Breeding.create(
            breed_date=datetime(2026, 1, 1),
            birth_date=birth_date,
            mother=self.parents[0],
            father=self.parents[1],
            litter_size=1,
            breeding_herd_id=self.g1,
        )

    def test_the_history_starts_at_the_rabbits_registration(self):
        litter = self._litter(datetime(2026, 3, 1))
        with db.DATABASE.atomic():
            db.set_audit_reason("Före")
            db.Breeding.update(birth_date=date(2026, 3, 2)).where(db.Breeding.id == litter.id).execute()
        with db.DATABASE.atomic():  # registered, then the litter corrected in the same transaction
            kit = db.Individual.create(origin_herd=self.g1, breeding=litter, number="G1-2602", sex="male")
            db.set_audit_reason("Efter")
            update = db.Breeding.update(birth_date=date(2026, 3, 3), birth_notes="Ny anteckning")
            update.where(db.Breeding.id == litter.id).execute()
        rows = self._litter_rows(kit)
        shown = [(e["operation"], e["changed_fields"], e["reason"]) for e in rows]
        self.assertEqual(shown, [("UPDATE", ["birth_date"], "Efter")])
        self.assertNotIn("birth_notes", {**rows[0]["old_data"], **rows[0]["new_data"]})  # free text, not shown here

    def test_the_litters_herd_shows_by_number_while_the_rabbit_is_in_it(self):
        db.Breeding.update(breeding_herd_id=self.herds[1]).where(db.Breeding.id == self.breeding.id).execute()
        other = self._litter(datetime(2026, 2, 10))
        db.Individual.update(breeding=other.id).where(db.Individual.id == self.kit.id).execute()
        db.Breeding.update(breeding_herd_id=self.g1).where(db.Breeding.id == self.breeding.id).execute()  # after: not
        rows = [
            (e["changed_fields"], e["old_data"]["breeding_herd_id"], e["new_data"]["breeding_herd_id"])
            for e in self._litter_rows(self.kit)
        ]
        self.assertEqual(rows, [(["breeding_herd_id"], self.g1.herd, self.herds[1].herd)])  # numbers, not ids

    def test_an_id_that_is_gone_shows_as_unknown(self):
        db.DATABASE.execute_sql(  # a snapshot naming a herd and a father no longer there
            "INSERT INTO audit_log (table_name, record_id, operation, changed_fields, old_data, new_data)"
            " VALUES ('breeding', %s, 'UPDATE', ARRAY['breeding_herd_id', 'father_id'], %s, %s)",
            (
                str(self.breeding.id),
                '{"breeding_herd_id": 999999, "father_id": 999999}',
                f'{{"breeding_herd_id": {self.g1.id}, "father_id": null}}',
            ),
        )
        [row] = self._litter_rows(self.kit)
        self.assertEqual((row["old_data"]["breeding_herd_id"], row["new_data"]["breeding_herd_id"]), ("okänd", "G1"))
        self.assertEqual((row["old_data"]["father_id"], row["new_data"]["father_id"]), ("okänd", None))

    def test_a_move_splits_the_litters_changes_in_one_transaction_by_write_order(self):
        old, new = self.breeding, self._litter(datetime(2026, 2, 10))
        with db.DATABASE.atomic():  # every row gets the same time
            db.Breeding.update(father=None).where(db.Breeding.id == new.id).execute()  # before the move: not shown
            db.Breeding.update(father=None).where(db.Breeding.id == old.id).execute()  # while in it: shown
            db.Individual.update(breeding=new.id).where(db.Individual.id == self.kit.id).execute()
            db.Breeding.update(father=self.parents[1]).where(db.Breeding.id == new.id).execute()  # after: shown
            db.Breeding.update(father=self.parents[1]).where(db.Breeding.id == old.id).execute()  # left: not shown
        rows = {(e["old_data"]["breeding_id"], e["new_data"]["father_id"]) for e in self._litter_rows(self.kit)}
        self.assertEqual(rows, {(old.id, None), (new.id, self.parents[1].number)})
        everything = self.client.get(f"/api/audit-log/individual/{self.kit.id}").get_json()
        url = f"/api/audit-log/individual/{self.kit.id}?per_page=1&page="
        pages = range(1, everything["total"] + 1)
        paged = [self.client.get(f"{url}{page}").get_json()["data"][0]["id"] for page in pages]
        self.assertEqual(paged, sorted({e["id"] for e in everything["data"]}, reverse=True))  # one time: by id


@unittest.skipUnless(_USE_POSTGRES, "audit_log rules require PostgreSQL")
class TestPurgeAuditReason(DatabaseTest):
    def setUp(self):
        super().setUp()
        db.DATABASE.execute_sql("TRUNCATE audit_log RESTART IDENTITY")

    def test_an_old_reason_is_nulled_and_the_rule_is_back(self):
        old = _seed(NOW - timedelta(days=397))
        young = _seed(NOW - timedelta(days=395))
        self.assertEqual(da.purge_audit_reason(NOW), 1)
        row = db.AuditLog.get_by_id(old)
        self.assertEqual((row.reason, row.changed_by), (None, "editor"))
        self.assertEqual(db.AuditLog.get_by_id(young).reason, "Fel datum")
        db.DATABASE.execute_sql("UPDATE audit_log SET changed_by = 'x' WHERE id = %s", (old,))  # a no-op again
        self.assertEqual(db.AuditLog.get_by_id(old).changed_by, "editor")
        self.assertEqual(da.purge_audit_reason(NOW), 0)

    def test_erasing_a_user_nulls_the_reasons_they_wrote_only(self):
        user = db.User.create(username="doomed", email="doomed@example.com", uuid=uuid4())
        mine = _seed(NOW, changed_by="doomed")
        other = _seed(NOW, changed_by="someone")
        da.purge_user_audit_pii(user.id, "doomed", "doomed@example.com")
        self.assertIsNone(db.AuditLog.get_by_id(mine).reason)
        self.assertEqual(db.AuditLog.get_by_id(other).reason, "Fel datum")


@unittest.skipUnless(_USE_POSTGRES, "audit_log rules require PostgreSQL")
class TestAuditReasonMigration(DatabaseTest):
    def test_replay_74_to_75_adds_the_column_and_a_trigger_that_fills_it(self):
        self.addCleanup(db.check_migrations)
        self.addCleanup(db._create_audit_table_and_triggers)  # first, should the test stop half-way
        db.DATABASE.execute_sql("ALTER TABLE audit_log DROP COLUMN reason")
        # A trigger function that knows no reason: the migration must replace it, not only add the column.
        db.DATABASE.execute_sql(
            "CREATE OR REPLACE FUNCTION audit_trigger_func() RETURNS trigger LANGUAGE plpgsql"
            " AS $$ BEGIN RETURN NULL; END $$"
        )
        rewind_migrations(75)
        db.check_migrations()
        self.assertIn("reason", {c.name for c in db.DATABASE.get_columns("audit_log")})
        db.DATABASE.execute_sql("TRUNCATE audit_log RESTART IDENTITY")
        with db.DATABASE.atomic():
            db.set_audit_reason("y")
            db.Herd.update(herd_name="Z").where(db.Herd.id == self.herds[0].id).execute()
        self.assertEqual(_reasons("herd"), ["y"])
