#!/usr/bin/env python3
"""
Legacy API contract tests.

Verifies all legacy frontend API endpoints return correct response shapes
and status codes. These tests ensure API compatibility per ADR-0006.

isort:skip_file
"""

import os
import unittest
from datetime import date, datetime
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
from herdbook import (
    APP,  # noqa: E402
    limiter,  # noqa: E402
)
from moto import mock_aws  # noqa: E402
from utils.legacy_compat import is_legacy_host, legacy_classroom_url  # noqa: E402

from tests.database_test import DatabaseTest  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402


class FlaskTest(DatabaseTest):
    """Base class for HTTP endpoint contract tests."""

    def setUp(self):
        APP.config["TESTING"] = True  # nosemgrep
        APP.config["DEBUG"] = False  # nosemgrep
        # Restored afterwards: a test file that runs later reads the session cookie by its real name
        for key in ("SESSION_COOKIE_NAME", "SESSION_PERMANENT"):
            self.addCleanup(APP.config.__setitem__, key, APP.config[key])
        APP.config["SESSION_COOKIE_NAME"] = "test_session"
        APP.config["SESSION_PERMANENT"] = False
        limiter.enabled = False
        APP.static_folder = "../frontend/"
        self.app = APP.test_client(use_cookies=True)
        super().setUp()

    def tearDown(self):
        super().tearDown()

    def login(self, context, user):
        """Helper to login a user."""
        context.post("/api/login", json={"username": user.email, "password": "pass"})

    def client_as(self, user):
        """A client of its own for `user`: logging in again on self.app keeps the first user's session."""
        client = APP.test_client(use_cookies=True)
        self.login(client, user)
        return client


# ============================================================================
# Auth group
# ============================================================================


class TestAuthContracts(FlaskTest):
    def test_get_user_unauthenticated_returns_401_error(self):
        response = self.app.get("/api/user")
        self.assertEqual(response.status_code, 401)
        data = response.get_json()
        self.assertEqual(data["status"], "error")
        self.assertIn("message", data)

    def test_get_user_authenticated_returns_frontend_data(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get("/api/user")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            for key in (
                "id",
                "email",
                "username",
                "fullname",
                "validated",
                "is_admin",
                "is_manager",
                "is_owner",
                "profile_picture",
                "google_picture",
                "google_name",
                "google_email",
                "use_google_picture",
                "v2_prod_access",
            ):
                self.assertIn(key, data, f"Missing key: {key}")
            self.assertEqual(data["email"], self.admin.email)

    def test_login_success_returns_user_data(self):
        with self.app as ctx:
            response = ctx.post("/api/login", json={"username": self.admin.email, "password": "pass"})
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertEqual(data["email"], self.admin.email)
            self.assertIn("is_admin", data)
            self.assertIn("v2_prod_access", data)

    def test_login_invalid_credentials(self):
        response = self.app.post("/api/login", json={"username": "wrong", "password": "wrong"})
        data = response.get_json()
        self.assertTrue(data is None or data.get("status") == "error")

    def test_login_failure_old_behavior_200_null(self):
        """Inventory row: POST /api/login (user_context.tsx:91) — BROKEN, fixed
        ruling 7 (legacy hosts only).

        OLD: a failed login answered HTTP 200 with a null body. post() never
        special-cases status (user_context.tsx:70-80), so handleLogin() saw a
        truthy body on the NEW 401 error response and reported a successful
        login for a wrong password. FIXED: on a legacy host the old contract is
        restored; every other host keeps the 401, which next-app's
        (auth)/actions.ts relies on — see
        test_login_failure_keeps_401_on_v2_host.
        """
        response = self.app.post(
            "/api/login",
            json={"username": "wrong", "password": "wrong"},
            base_url="https://stamboken.gotlandskaninen.se",
        )
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.get_json())

    def test_login_failure_keeps_401_on_v2_host(self):
        """The v2 hosts keep the 401 error body — next-app/(auth)/actions.ts:112 depends
        on it to tell a failed login from a successful one."""
        response = self.app.post(
            "/api/login",
            json={"username": "wrong", "password": "wrong"},
            base_url="https://gotlandskaninen.se",
        )
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_logout_returns_success(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get("/api/logout")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertEqual(data["status"], "success")
            self.assertIn("message", data)

    def test_available_auth_methods_returns_list(self):
        response = self.app.post("/api/login/available")
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertIsInstance(data, list)

    def test_linked_unauthenticated_returns_null(self):
        response = self.app.get("/api/linked")
        self.assertIn(response.data.decode(), ["null", '"null"'])

    def test_linked_post_unauthenticated_returns_null(self):
        """Inventory row: POST /api/linked (settings.tsx:86) — the actual verb legacy sends."""
        response = self.app.post("/api/linked")
        self.assertIn(response.data.decode(), ["null", '"null"'])

    def test_linked_authenticated(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get("/api/linked")
            self.assertEqual(response.status_code, 200)

    def test_link_unauthenticated_returns_null(self):
        response = self.app.get("/api/link/google")
        self.assertIn(response.data.decode(), ["null", '"null"'])

    def test_link_post_unauthenticated_returns_null(self):
        """Inventory row: POST /api/link/{x} (settings.tsx:117) — the actual verb legacy sends."""
        response = self.app.post("/api/link/google")
        self.assertIn(response.data.decode(), ["null", '"null"'])

    def test_unlink_post_unauthenticated_returns_null(self):
        """Inventory row: POST /api/unlink/{x} (settings.tsx:151) — the actual verb legacy sends."""
        response = self.app.post("/api/unlink/google")
        self.assertIn(response.data.decode(), ["null", '"null"'])

    def test_login_google_unauthenticated_redirects(self):
        """Inventory rows: GET /api/login/google (navigation.tsx:111,276,423)."""
        response = self.app.get("/api/login/google")
        self.assertEqual(response.status_code, 302)
        self.assertIn("Location", response.headers)


# ============================================================================
# Genebanks group
# ============================================================================


class TestGenebankContracts(FlaskTest):
    def test_genebanks_unauthenticated_returns_401(self):
        response = self.app.get("/api/genebanks")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_genebanks_returns_list_with_ids(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get("/api/genebanks")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIn("genebanks", data)
            self.assertGreater(len(data["genebanks"]), 0)
            gb = data["genebanks"][0]
            self.assertIn("id", gb)
            self.assertIn("name", gb)

    def test_genebanks_item_has_herds_field(self):
        """response_fields_used includes genebanks[].herds (data_context.tsx:121)."""
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get("/api/genebanks")
            self.assertEqual(response.status_code, 200)
            genebanks = response.get_json()["genebanks"]
            self.assertGreater(len(genebanks), 0)
            gb = genebanks[0]
            self.assertIn("herds", gb)
            self.assertIsInstance(gb["herds"], list)

    def test_genebank_individuals_returns_list(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/genebank/{self.genebanks[0].id}/individuals")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIn("individuals", data)
            self.assertIsInstance(data["individuals"], list)

    def test_genebank_individuals_item_shape(self):
        """Field-level pin for GET /api/genebank/{x}/individuals (row: data_context.tsx:134)."""
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/genebank/{self.genebanks[0].id}/individuals")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertGreater(len(data["individuals"]), 0)
            ind = data["individuals"][0]
            for key in ("number", "sex", "name"):
                self.assertIn(key, ind, f"Missing key: {key}")
            self.assertIsInstance(ind["number"], str)

    def test_genebank_individuals_unauthenticated_returns_401(self):
        response = self.app.get(f"/api/genebank/{self.genebanks[0].id}/individuals")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_colors_returns_dict_by_genebank(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get("/api/colors")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIsInstance(data, dict)
            self.assertGreater(len(data), 0)
            # Each value is a list of {id, name, comment} objects
            first_gb = next(iter(data.values()))
            self.assertIsInstance(first_gb, list)
            self.assertGreater(len(first_gb), 0)
            color = first_gb[0]
            self.assertIn("id", color)
            self.assertIn("name", color)

    def test_colors_unauthenticated_returns_401(self):
        response = self.app.get("/api/colors")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")


# ============================================================================
# Herds group
# ============================================================================


class TestHerdContracts(FlaskTest):
    def test_get_herd_unauthenticated_returns_401(self):
        response = self.app.get(f"/api/herd/{self.herds[0].herd}")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_get_herd_returns_shape(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/herd/{self.herds[0].herd}")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertEqual(data["herd"], self.herds[0].herd)
            for key in ("herd_name", "individuals", "id"):
                self.assertIn(key, data, f"Missing key: {key}")

    def test_get_herd_individuals_item_shape(self):
        """Field-level pin for GET /api/herd/{x} — the union of response_fields_used across all
        8 call-site rows (BatchRabbitUpdateForm.tsx, BatchRabbitUpdateStep.tsx x2,
        HerdContactUpdateStep.tsx, YearlyReportForm.tsx, herdForm.tsx, herd_pedigree.tsx,
        herd_view.tsx). Two fields are read by call sites but genuinely absent from BOTH
        backends, so neither is asserted here or anywhere (pre-existing frontend bugs, not
        regressions — see inventory.csv notes on the respective rows):
        - `genebank_id` (HerdContactUpdateStep.tsx:82): old BaseModel.as_dict copies peewee
          field names, and the Herd FK field is `genebank`, not `genebank_id`
          (tmp/theherdbook/app/utils/database.py:125-134,200).
        - `breed` (YearlyReportForm.tsx:82): no `Herd.breed` field exists on either the old
          Herd model (tmp/theherdbook/app/utils/database.py:199-230) or the new one.
        `genebank` — the FK field itself, distinct from `genebank_id` — IS asserted below: it is
        read by YearlyReportForm.tsx:82 and herdForm.tsx:143, and get_herd() itself relies on it
        (app/utils/data_access.py:1307)."""
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/herd/{self.herds[0].herd}")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            for key in (
                "id",
                "name",
                "email",
                "mobile_phone",
                "wire_phone",
                "www",
                "physical_address",
                "herd",
                "herd_name",
                "genebank",
                "bank_account_number",
                "bank_name",
                "is_active",
                "start_date",
                "individuals",
            ):
                self.assertIn(key, data, f"Missing herd-level key: {key}")
            self.assertIsInstance(data["genebank"], int)

            self.assertGreater(len(data["individuals"]), 0)
            ind = next(i for i in data["individuals"] if i["number"] == self.individuals[0].number)
            for key in (
                "id",
                "number",
                "name",
                "birth_date",
                "herd",
                "sex",
                "death_date",
                "death_note",
                "castration_date",
                "certificate",
                "digital_certificate",
                "weights",
                "bodyfat",
                "herd_tracking",
            ):
                self.assertIn(key, ind, f"Missing individuals[] key: {key}")
            self.assertIsInstance(ind["id"], int)

            self.assertGreater(len(ind["weights"]), 0)
            self.assertIn("date", ind["weights"][0])
            self.assertIn("weight", ind["weights"][0])

            self.assertGreater(len(ind["bodyfat"]), 0)
            self.assertIn("date", ind["bodyfat"][0])
            self.assertIn("bodyfat", ind["bodyfat"][0])

            self.assertGreater(len(ind["herd_tracking"]), 0)
            self.assertIn("date", ind["herd_tracking"][0])
            self.assertIn("herd", ind["herd_tracking"][0])

    def test_manage_herd_post_unauthenticated_returns_401(self):
        response = self.app.post("/api/manage/herd", json={"herd": "X99"})
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_manage_herd_post_returns_status(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.post(
                "/api/manage/herd",
                json={
                    "herd": "G99",
                    "herd_name": "Testherd",
                    "genebank": self.genebanks[0].id,
                    "is_active": True,
                },
            )
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIn("status", data)

    def test_manage_herd_patch_returns_status(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.patch(
                "/api/manage/herd",
                json={
                    "id": self.herds[0].id,
                    "herd_name": "Updated name",
                },
            )
            self.assertEqual(response.status_code, 200)
            self.assertIn("status", response.get_json())


# ============================================================================
# Individuals group
# ============================================================================


class TestIndividualContracts(FlaskTest):
    def test_get_individual_unauthenticated_returns_401(self):
        response = self.app.get(f"/api/individual/{self.individuals[0].number}")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_get_individual_returns_shape(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/individual/{self.individuals[0].number}")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertEqual(data["number"], self.individuals[0].number)
            for key in ("name", "sex", "origin_herd", "breeding", "id", "herd_tracking", "inbreeding"):
                self.assertIn(key, data, f"Missing key: {key}")

    def test_post_is_gone(self):
        """#484 §6 (ADR-0020): creating a rabbit answers 410 for everyone and stores nothing. Rabbits are registered
        in the new Stamboken."""
        gone = {
            "status": "error",
            "message": "Kaniner registreras nu i nya Stamboken: Registrera i kullistan under Kullar och parningar.",
        }
        body = {"number": "G1-9901", "name": "Testkanin", "sex": "male", "herd": "G1", "birth_date": "2021-02-01"}
        count = db.Individual.select().count()
        for user in (self.admin, self.manager, self.owner, self.viewer):
            client = self.client_as(user)
            for form in (body, {**body, "breeding": self.breeding[0].id, "number": None}):
                with self.subTest(user=user.email, form=form):
                    response = client.post("/api/individual", json=form)
                    self.assertEqual((response.status_code, response.get_json()), (410, gone))
        self.assertEqual(db.Individual.select().count(), count)

    def test_patch_individual_success(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            ind = self.individuals[0]
            response = ctx.patch(
                "/api/individual",
                json={
                    "id": ind.id,
                    "number": ind.number,
                    "name": "Uppdaterad",
                    "herd": ind.origin_herd.herd,
                },
            )
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertEqual(data["status"], "success")

    def test_patch_individual_no_rate_limit_old_behavior(self):
        """Inventory row: PATCH /api/individual (BatchRabbitUpdateForm.tsx:288) — BROKEN,
        fixed.

        OLD: no per-route rate limit, so BatchRabbitUpdateForm's sequential
        per-rabbit PATCH loop (BatchRabbitUpdateForm.tsx:240-292) completed for
        herds with more than 50 rabbits. NEW (before the fix): @limiter.limit("50 per
        minute") 429'd the 51st request mid-batch; patch() parses the HTML 429 body and
        throws. FIXED: the route allows "300 per minute; 2000 per hour", and an app-level
        429 handler answers with JSON (see test_rate_limited_response_is_json).

        Every one of the 51 writes must actually succeed (status 200,
        {"status": "success"} — same shape as test_patch_individual_success),
        and the 51st write's value must be readable back from the database —
        not just a 200 on the final response, which a limiter-induced
        application error could also produce.
        """
        import utils.database as db

        limiter.reset()
        with self.app as ctx:
            self.login(ctx, self.admin)
            limiter.enabled = True
            try:
                ind = self.individuals[0]
                for i in range(51):
                    response = ctx.patch(
                        "/api/individual",
                        json={
                            "id": ind.id,
                            "number": ind.number,
                            "name": f"Batch{i}",
                            "herd": ind.origin_herd.herd,
                        },
                    )
                    # OLD: every sequential PATCH in one submit succeeds, not just the last.
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.get_json()["status"], "success")
            finally:
                limiter.enabled = False
            reloaded = db.Individual.get(db.Individual.id == ind.id)
            self.assertEqual(reloaded.name, "Batch50")

    def _patch_as(self, user, body):
        with self.app as ctx:
            self.login(ctx, user)
            return ctx.patch("/api/individual", json=body)

    def test_patch_whole_get_object_round_trips(self):
        """individual_edit.tsx PATCHes the whole GET object back: the field allowlist keeps that working."""
        with self.app as ctx:
            self.login(ctx, self.owner)
            data = ctx.get(f"/api/individual/{self.individuals[0].number}").get_json()
            data["name"] = "Ekot"
            response = ctx.patch("/api/individual", json=data)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["status"], "success", response.get_json())
        self.assertEqual(db.Individual.get_by_id(self.individuals[0].id).name, "Ekot")

    def test_patch_cannot_void_individual(self):
        """`voided` is not a form field; only manager-only unpromote soft-voids a rabbit.

        The flag is not copied, so the rest of the edit keeps the usual success envelope.
        """
        ind = self.individuals[0]  # G1-2111, paper certificate, owner's herd G1
        response = self._patch_as(
            self.owner,
            {"id": ind.id, "number": ind.number, "herd": "G1", "voided": True, "voided_at": "2021-06-01"},
        )
        self.assertEqual(response.status_code, 200)
        stored = db.Individual.get_by_id(ind.id)
        self.assertEqual((stored.voided, stored.voided_at), (False, None), response.get_json())
        self.assertIsNotNone(da.get_individual(ind.number, self.owner.uuid))

    def test_patch_new_individual_flag_keeps_manager_check(self):
        """A client `new_individual` flag must not skip the manager-only check on a certified rabbit.

        Refused with the error envelope the route already returns for the check without the flag.
        """
        ind = self.individuals[0]  # G1-2111, paper certificate "12"
        body = {"id": ind.id, "number": ind.number, "herd": "G1", "certificate": "999999"}
        plain = self._patch_as(self.owner, body)
        self.assertEqual(plain.get_json(), {"status": "error", "message": "Bara managers kan uppdatera certificate"})
        response = self._patch_as(self.owner, {**body, "new_individual": True})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), plain.get_json())
        self.assertEqual(db.Individual.get_by_id(ind.id).certificate, "12")

    NUMBER_GONE = (
        "Nummer och kull rättas nu i nya Stamboken: Rätta nummer, kull eller föräldrar i menyn ⋮ på kaninens sida."
    )
    NUMBER_ASK = "Nummer och kull rättas nu av genbanksansvarig i nya Stamboken. Be genbanksansvarig rätta kaninen."

    def _untouched(self):
        """What a closed write leaves alone: the rabbits' numbers and litters, the litters, and the audit, command and
        herd logs."""
        return (
            list(db.Individual.select(db.Individual.id, db.Individual.number, db.Individual.breeding).tuples()),
            list(db.Breeding.select().order_by(db.Breeding.id).tuples()),
            db.AuditLog.select().where(db.AuditLog.table_name.in_(("individual", "breeding", "herd_tracking"))).count(),
            db.IndividualCommand.select().count(),
            db.HerdTracking.select().count(),
        )

    def test_a_changed_number_or_litter_is_gone(self):
        """#484 T17: the old app's PATCH answers 410 for a changed number or litter, and writes nothing. The genebank
        manager and the admin are sent to the correction, the owner to the genebank manager. A user who may not edit
        the rabbit gets today's answer, so the 410 tells nothing about it. Echoed values pass."""
        ind = self.individuals[3]  # G1-2112, no certificate, litter breeding[0], the owner's herd
        body = {"id": ind.id, "number": ind.number, "herd": "G1", "breeding": ind.breeding_id}
        before = self._untouched()
        for user, text in (
            (self.owner, self.NUMBER_ASK),
            (self.manager, self.NUMBER_GONE),
            (self.admin, self.NUMBER_GONE),
        ):
            for change in (
                {"number": "G1-2119"},
                {"breeding": self.breeding[4].id},
                {"breeding": str(self.breeding[4].id)},
            ):
                with self.subTest(user=user.email, change=change):
                    response = self.client_as(user).patch("/api/individual", json={**body, **change})
                    self.assertEqual(
                        (response.status_code, response.get_json()), (410, {"status": "error", "message": text})
                    )
        viewer = self.client_as(self.viewer).patch("/api/individual", json={**body, "number": "G1-2119"})
        self.assertEqual((viewer.status_code, viewer.get_json()), (200, {"status": "error", "message": "Forbidden"}))
        self.assertEqual(self._untouched(), before)
        echo = self.client_as(self.owner).patch("/api/individual", json={**body, "name": "Ekot"})
        self.assertEqual(echo.get_json()["status"], "success", echo.get_json())
        self.assertEqual(db.Individual.get_by_id(ind.id).name, "Ekot")

    def test_the_origin_herd_change_keeps_its_number(self):
        """#484 §6: the origin herd stays open. individual_edit.tsx sends the stored number under the new herd with
        it, and that number is no correction."""
        litter = db.Breeding.create(
            breed_date=datetime(2025, 1, 30),
            birth_date=datetime(2025, 3, 1),
            mother=self.parents[0],
            father=self.parents[1],
            litter_size=1,
            litter_size6w=1,
            breeding_herd_id=self.herds[0],
        )
        kit = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number="G1-2511")
        ht_row("BIRTH", herd=self.herds[0], individual=kit, herd_tracking_date=datetime(2025, 3, 1))
        body = {"id": kit.id, "number": "G2-2511", "herd": "G1", "breeding": litter.id, "origin_herd": {"herd": "G2"}}
        response = self.client_as(self.manager).patch("/api/individual", json=body)
        self.assertEqual(response.get_json()["status"], "success", response.get_json())
        stored = db.Individual.get_by_id(kit.id)
        self.assertEqual((stored.number, stored.origin_herd_id), ("G2-2511", self.herds[1].id))

    def test_a_number_that_cuts_the_suffix_is_no_origin_number(self):
        """#484 §6: the origin herd's number is the new herd before the whole stored suffix. A number that drops part
        of it, or a stored number without one, is a rename, and the old app's PATCH answers 410 for it."""
        for day, (stored_number, sent) in enumerate((("G1-2511-X", "G2-2511"), ("G1", "G2-None")), start=1):
            with self.subTest(stored=stored_number):
                litter = db.Breeding.create(  # litters are one per parents and birth date
                    breed_date=datetime(2025, 1, day),
                    birth_date=datetime(2025, 2, day),
                    mother=self.parents[0],
                    father=self.parents[1],
                    litter_size=1,
                    litter_size6w=1,
                    breeding_herd_id=self.herds[0],
                )
                kit = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number=stored_number)
                ht_row("BIRTH", herd=self.herds[0], individual=kit, herd_tracking_date=datetime(2025, 2, day))
                body = {"id": kit.id, "number": sent, "herd": "G1", "breeding": litter.id}
                body["origin_herd"] = {"herd": "G2"}
                response = self.client_as(self.manager).patch("/api/individual", json=body)
                self.assertEqual(
                    (response.status_code, response.get_json()), (410, {"status": "error", "message": self.NUMBER_GONE})
                )
                stored = db.Individual.get_by_id(kit.id)
                self.assertEqual((stored.number, stored.origin_herd_id), (stored_number, self.herds[0].id))

    def test_an_origin_manager_who_owns_the_herd_changes_the_origin_with_its_number(self):
        """#484 §6: the genebank manager of the origin herd who owns the herd in the other genebank the rabbit is in
        now (manager_origin and owner, not manager_current) changes the origin herd in the old form. On a rabbit
        without a certificate the number the form sends with it is the origin change's, so it passes although such a
        user may not rename. On a certified one the number policy decides, as before: no."""
        both = da.register_user("both@example.com", "pass")
        both.add_role("manager", self.genebanks[0].id)
        both.add_role("owner", self.herds[2].id)
        for day, (certificate, number) in enumerate(((None, "G2-2511"), ("P1", "G1-2511")), start=1):
            with self.subTest(certificate=certificate):
                litter = db.Breeding.create(  # litters are one per parents and birth date
                    breed_date=datetime(2025, 1, day),
                    birth_date=datetime(2025, 2, day),
                    mother=self.parents[0],
                    father=self.parents[1],
                    litter_size=1,
                    litter_size6w=1,
                    breeding_herd_id=self.herds[0],
                )
                kit = db.Individual.create(
                    origin_herd=self.herds[0], breeding=litter, number="G1-2511", certificate=certificate
                )
                ht_row("BIRTH", herd=self.herds[0], individual=kit, herd_tracking_date=datetime(2025, 2, day))
                ht_row("TRANSFER", herd=self.herds[2], individual=kit, herd_tracking_date=datetime(2025, 6, 1))
                body = {"id": kit.id, "number": "G2-2511", "herd": "M3", "breeding": litter.id}
                body["origin_herd"] = {"herd": "G2"}
                # below the route, which answers 410 for it: any other number is still no right of theirs
                renamed = da.update_individual({**body, "number": "G2-2519"}, both.uuid, legacy=True)
                self.assertEqual(renamed, {"status": "error", "message": "Bara managers kan uppdatera number"})
                answer = self.client_as(both).patch("/api/individual", json=body).get_json()
                if certificate:
                    self.assertEqual(answer, {"status": "error", "message": "Bara managers kan uppdatera number"})
                else:
                    self.assertEqual(answer["status"], "success", answer)
                self.assertEqual(db.Individual.get_by_id(kit.id).number, number)
                db.Individual.update(number=f"X{kit.id}").where(db.Individual.id == kit.id).execute()  # for the next

    def test_the_number_spaces_are_read_once_before_the_locks(self):
        """#484 §6: the old PATCH reads the herd-years a litter could move between once, before it locks the litter,
        and update_individual takes them: a second read could lock other herd-years after the litter, against
        update_breeding's order."""
        ind = self.individuals[3]
        body = {"id": ind.id, "number": ind.number, "herd": "G1", "breeding": ind.breeding_id, "name": "Ett"}
        with mock.patch.object(da, "origin_move_herd_years", wraps=da.origin_move_herd_years) as read:
            response = self.client_as(self.owner).patch("/api/individual", json=body)
        self.assertEqual(response.get_json()["status"], "success", response.get_json())
        self.assertEqual(read.call_count, 1)

    def test_an_id_as_text_reads_the_herd_years_once(self):
        """#484 §6: an id sent as a numeric string is not found under the lock, as before, and nothing changes. The
        herd-years the first lock took are passed on all the same, so update_individual never locks others after the
        litter."""
        ind = self.individuals[3]
        body = {"id": str(ind.id), "number": "G1-2119", "herd": "G1", "breeding": ind.breeding_id}
        with mock.patch.object(da, "origin_move_herd_years", wraps=da.origin_move_herd_years) as read:
            response = self.client_as(self.admin).patch("/api/individual", json=body)
        self.assertEqual(response.get_json(), {"status": "error", "message": "Individual not found"})
        self.assertEqual(read.call_count, 1)
        self.assertEqual(db.Individual.get_by_id(ind.id).number, "G1-2112")

    def test_patch_cannot_move_individual_into_foreign_litter(self):
        """A litter is the correction's (#484 §6, 410); the alias keys are simply not written."""
        ind = self.individuals[3]  # G1-2112, litter breeding[0] (herd G1)
        base = {"id": ind.id, "number": ind.number, "herd": "G1"}
        refused = self._patch_as(self.owner, {**base, "breeding": self.breeding[1].id})
        self.assertEqual((refused.status_code, refused.get_json()["message"]), (410, self.NUMBER_ASK))
        for alias in ({"breeding_id": self.breeding[1].id}, {"origin_herd_id": self.herds[2].id}):
            self._patch_as(self.owner, {**base, **alias})
        stored = db.Individual.get_by_id(ind.id)
        self.assertEqual((stored.breeding_id, stored.origin_herd_id), (self.breeding[0].id, self.herds[0].id))

    def test_patch_cannot_certify_a_rabbit_unpromoted_while_it_waited(self):
        """The void check ran before the lock. An unpromote
        committing while the PATCH waited voided the rabbit and freed its bunny, and the paper certificate
        still landed on the voided row, outside the quota (voided rabbits are not counted)."""
        ind = self.individuals[3]  # G1-2112, uncertified, owner's herd G1
        real_lock = da.lock_individual_for_edit

        def lock_after_an_unpromote(*args, **kwargs):
            db.Individual.update(voided=True, is_active=False).where(db.Individual.id == ind.id).execute()
            return real_lock(*args, **kwargs)

        body = {"id": ind.id, "number": ind.number, "herd": "G1", "certificate": "PAPER-1"}
        with self.app as ctx:
            self.login(ctx, self.owner)
            with mock.patch("utils.individual_commands.lock_individual_for_edit", side_effect=lock_after_an_unpromote):
                response = ctx.patch("/api/individual", json=body)
        self.assertEqual(
            (response.status_code, response.get_json(), db.Individual.get_by_id(ind.id).certificate),
            (200, {"status": "error", "message": "Individual not found"}, None),
        )

    def test_non_text_paper_number_takes_the_first_certificate_rules(self):
        """JSON 0 passed the first-certificate checks as "no certificate"
        and was stored as "0", which every route then treats as a paper certificate. Here the
        roster litter has no litter_size6w, so a first certificate is refused on PATCH."""
        litter = db.Breeding.create(
            breeding_herd_id=self.herds[0],
            birth_date=datetime(2025, 3, 25),
            litter_number=1,
            litter_size=2,
            mother=self.parents[0],
            father=self.parents[1],
        )
        kit = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number="G1-2511")
        patched = self._patch_as(self.owner, {"id": kit.id, "number": kit.number, "herd": "G1", "certificate": 0})
        self.assertEqual(patched.get_json(), {"status": "error", "message": "litter_size6w_required"})
        self.assertIsNone(db.Individual.get_by_id(kit.id).certificate)

    def test_patch_cannot_set_digital_certificate(self):
        """A digital number comes only from issuance; a PATCH value is refused with the error envelope."""
        ind = self.individuals[3]  # G1-2112, uncertified, owner's herd G1
        body = {"id": ind.id, "number": ind.number, "herd": "G1", "digital_certificate": 2147483647}
        for user in (self.owner, self.manager):
            response = self._patch_as(user, body)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.get_json()["status"], "error", response.get_json())
            self.assertIsNone(db.Individual.get_by_id(ind.id).digital_certificate)

    def test_patch_issue_digital_flag_is_ignored(self):
        """`issue_digital` is not a request field; the paper certificate stays and no number is assigned."""
        ind = self.individuals[0]  # G1-2111, paper certificate "12"
        response = self._patch_as(self.owner, {"id": ind.id, "number": ind.number, "herd": "G1", "issue_digital": True})
        self.assertEqual(response.status_code, 200)
        stored = db.Individual.get_by_id(ind.id)
        self.assertEqual((stored.certificate, stored.digital_certificate), ("12", None), response.get_json())

    def _digitally_certified_get(self, user):
        ind = self.individuals[3]
        db.Individual.update(digital_certificate=100001).where(db.Individual.id == ind.id).execute()
        with self.app as ctx:
            self.login(ctx, user)
            return ctx.get(f"/api/individual/{ind.number}").get_json()

    def test_manager_cannot_change_digital_certificate(self):
        """Not even a manager rewrites a digital number by PATCH (legacy's cert field allowed it)."""
        data = self._digitally_certified_get(self.manager)
        response = self._patch_as(self.manager, {**data, "digital_certificate": 100002})
        self.assertEqual(response.get_json()["status"], "error", response.get_json())
        self.assertEqual(db.Individual.get_by_id(self.individuals[3].id).digital_certificate, 100001)

    def test_echo_of_stored_digital_certificate_is_not_a_change(self):
        """The stored digital number echoed back as int or string keeps the whole-object PATCH working."""
        data = self._digitally_certified_get(self.manager)
        for echoed in (100001, "100001"):
            response = self._patch_as(self.manager, {**data, "digital_certificate": echoed, "name": "Eko"})
            self.assertEqual(response.get_json()["status"], "success", (echoed, response.get_json()))
        self.assertEqual(db.Individual.get_by_id(self.individuals[3].id).digital_certificate, 100001)

    def test_owner_cannot_clear_digital_certificate_with_string_none(self):
        """The string "None" is not the stored null; as a paper number it would clear the digital certificate."""
        data = self._digitally_certified_get(self.owner)
        response = self._patch_as(self.owner, {**data, "certificate": "None"})
        self.assertEqual(response.get_json(), {"status": "error", "message": "Bara managers kan uppdatera certificate"})
        stored = db.Individual.get_by_id(self.individuals[3].id)
        self.assertEqual((stored.certificate, stored.digital_certificate), (None, 100001))

    def test_rate_limited_response_is_json(self):
        """globals.md G4/G8: a 429 must be parseable by legacy's fetch helpers.

        They call resp.json() unconditionally, so Flask-Limiter's default HTML body makes
        the whole call throw instead of showing a message. /api/login (5 per minute) is the
        cheapest limiter to trip; the handler is app-level, so it covers every app route.
        """
        limiter.reset()
        limiter.enabled = True
        try:
            for _ in range(5):
                self.app.post("/api/login", json={"username": "finns-inte", "password": "fel"})
            response = self.app.post("/api/login", json={"username": "finns-inte", "password": "fel"})
            self.assertEqual(response.status_code, 429)
            data = response.get_json()
            self.assertEqual(data["status"], "error")
            self.assertEqual(data["message"], "För många förfrågningar, försök igen om en stund")
        finally:
            limiter.enabled = False
            limiter.reset()

    def test_checkindnumber_existing_returns_error(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.post("/api/checkindnumber", json={"number": self.individuals[0].number})
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertEqual(data["status"], "error")

    def test_checkindnumber_unauthenticated_returns_401(self):
        response = self.app.post("/api/checkindnumber", json={"number": "X"})
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_checkintyg_authenticated(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.post("/api/checkintyg", json={"number": self.individuals[0].number})
            self.assertEqual(response.status_code, 200)

    def test_checkintyg_unauthenticated_returns_401(self):
        response = self.app.post("/api/checkintyg", json={"number": "X"})
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")


# ============================================================================
# Breeding group
# ============================================================================


class TestBreedingContracts(FlaskTest):
    def test_breeding_list_unauthenticated_returns_401(self):
        response = self.app.get(f"/api/breeding/{self.herds[0].herd}")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_breeding_list_returns_shape(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/breeding/{self.herds[0].herd}")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIn("breedings", data)
            self.assertIsInstance(data["breedings"], list)
            self.assertGreater(len(data["breedings"]), 0)

    def test_breeding_list_item_shape(self):
        """Field-level pin for GET /api/breeding/{x} (rows: SelectHerdStep.tsx,
        YearlyReportForm.tsx, breeding_form.tsx, breeding_list.tsx)."""
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/breeding/{self.herds[0].herd}")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertGreater(len(data["breedings"]), 0)
            b = data["breedings"][0]
            for key in (
                "id",
                "mother",
                "father",
                "mother_name",
                "father_name",
                "breed_date",
                "birth_date",
                "litter_size",
                "litter_size6w",
                "breed_notes",
                "birth_notes",
                "breeding_herd",
                "individuals",
            ):
                self.assertIn(key, b, f"Missing key: {key}")
            self.assertIsInstance(b["id"], int)
            # breed_date is always set in fixtures (birth_date is not, for every breeding)
            self.assertRegex(b["breed_date"], r"^\d{4}-\d{2}-\d{2}$")
            self.assertIsInstance(b["individuals"], list)

    def test_breeding_post_herd_search(self):
        """POST /api/breeding/<h_id> searches for matching breeding by birth date."""
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.post(
                f"/api/breeding/{self.herds[0].herd}",
                json={
                    "birth_date": "2021-02-01",
                    "father": self.parents[1].number,
                    "mother": self.parents[0].number,
                },
            )
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIn("breedings", data)

    def test_register_breeding_returns_success_with_id(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.post(
                "/api/breeding",
                json={
                    "father": self.individuals[0].number,
                    "mother": self.individuals[1].number,
                    "breeding_herd": self.herds[0].herd,
                    "date": datetime.today().strftime("%Y-%m-%d"),
                },
            )
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertEqual(data["status"], "success")
            self.assertIn("breeding_id", data)
            self.assertIsInstance(data["breeding_id"], int)

    def _doe_bought_pregnant(self):
        """A doe born elsewhere and bought into the owner's herd (herds[0]) in 2022."""
        import utils.database as db

        early_breeding = db.Breeding.create(
            breed_date=datetime(2018, 6, 1),
            birth_date=datetime(2018, 7, 15),
            litter_size=3,
            litter_size6w=3,
            breeding_herd_id=self.herds[1],
        )
        doe = db.Individual.create(origin_herd=self.herds[1], breeding=early_breeding, number="G2-1899")
        ht_row("BIRTH", herd=self.herds[1], individual=doe, herd_tracking_date=datetime(2018, 7, 15))
        ht_row(
            "TRANSFER",
            from_herd=self.herds[1],
            herd=self.herds[0],
            individual=doe,
            herd_tracking_date=datetime(2022, 1, 1),
        )
        return doe

    def test_register_breeding_doe_bought_pregnant(self):
        """Inventory row: POST /api/breeding (breeding_context.tsx:105) — BROKEN, fixed by
        (32/572 Gotland and 2/93 Mellerud breedings since 2024).

        OLD: no temporal ownership check at all. NEW (before the fix): the mother had to have
        been in the breeding herd AT the mating date, so the legacy form — which offers every
        doe currently in the herd — refused a doe bought pregnant. FIXED: in the herd now OR
        at the date is enough.
        """
        import utils.database as db

        doe = self._doe_bought_pregnant()
        with self.app as ctx:
            self.login(ctx, self.owner)
            response = ctx.post(
                "/api/breeding",
                json={
                    "father": self.parents[1].number,
                    "mother": doe.number,
                    "breeding_herd": self.herds[0].herd,
                    "date": "2021-06-01",
                },
            )
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertEqual(data["status"], "success")
            # The breeding must actually be in the database, with this doe.
            created = db.Breeding.get_by_id(data["breeding_id"])
            self.assertEqual(created.mother_id, doe.id)
            self.assertEqual(created.father_id, self.parents[1].id)
            self.assertEqual(str(created.breed_date)[:10], "2021-06-01")
            self.assertEqual(created.breeding_herd_id.herd, self.herds[0].herd)

    def test_register_birth_doe_bought_pregnant(self):
        """Inventory row: POST /api/birth (breeding_context.tsx:160) — BROKEN, fixed by
        Same predicate as POST /api/breeding, applied to birth_date."""
        import utils.database as db

        doe = self._doe_bought_pregnant()
        breeding = db.Breeding.create(
            breed_date=datetime(2021, 6, 1),
            mother=doe,
            father=self.parents[1],
            breeding_herd_id=self.herds[0],
        )
        with self.app as ctx:
            self.login(ctx, self.owner)
            response = ctx.post(
                "/api/birth",
                json={"id": breeding.id, "date": "2021-07-01", "litter_size": 3},
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.get_json()["status"], "success")
            # The birth must actually be recorded on the row.
            reloaded = db.Breeding.get_by_id(breeding.id)
            self.assertEqual(str(reloaded.birth_date)[:10], "2021-07-01")
            self.assertEqual(reloaded.litter_size, 3)

    def test_update_breeding_returns_success(self):
        """Legacy PATCHes the WHOLE Breeding object, not a field subset.

        `updateBreeding(breeding: Breeding)` sends the object it just read back
        unchanged apart from the edited field (breeding_context.tsx:138-144),
        so every PATCH carries the row's existing dates into
        validate_breeding_dates. Sending only {id, breed_notes} would test a
        payload the legacy frontend never produces.
        """
        with self.app as ctx:
            self.login(ctx, self.admin)
            read = ctx.get(f"/api/breeding/id/{self.breeding[0].id}")
            self.assertEqual(read.status_code, 200)
            breeding = read.get_json()["breeding"]
            if isinstance(breeding, list):
                breeding = breeding[0]
            payload = {k: v for k, v in breeding.items() if k != "individuals"}
            payload["breed_notes"] = "Contract test update"
            response = ctx.patch("/api/breeding", json=payload)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.get_json()["status"], "success")

    def test_update_breeding_echo_of_historically_invalid_row(self):
        """Inventory row: PATCH /api/breeding (breeding_context.tsx:138) — BROKEN, fixed by
        (53 real litters).

        OLD: update_breeding never re-validated the row's stored state, so legacy's
        whole-object PATCH of a litter that predates today's date rules saved fine. NEW
        (before the fix): validate_breeding_dates ran on every PATCH and refused the echo
        with a Swedish message legacy's translate map does not know. FIXED: validation only
        runs when the form actually changes breed_date, birth_date, mother, father or
        litter_size.
        """
        import utils.database as db

        invalid_row = db.Breeding.create(
            breed_date=datetime(2021, 1, 1),
            # 151 days gestation — far outside MIN/MAX, as 53 real litters are
            birth_date=datetime(2021, 6, 1),
            mother=self.parents[0],
            father=self.parents[1],
            litter_size=2,
            litter_size6w=2,
            breeding_herd_id=self.herds[0],
        )
        with self.app as ctx:
            self.login(ctx, self.owner)
            read = ctx.get(f"/api/breeding/id/{invalid_row.id}")
            self.assertEqual(read.status_code, 200)
            breeding = read.get_json()["breeding"]
            if isinstance(breeding, list):
                breeding = breeding[0]
            payload = {k: v for k, v in breeding.items() if k != "individuals"}
            payload["breed_notes"] = "Anteckning från legacy"
            response = ctx.patch("/api/breeding", json=payload)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.get_json()["status"], "success")
            # The edit must have been persisted, and the echoed fields left alone.
            reloaded = db.Breeding.get_by_id(invalid_row.id)
            self.assertEqual(reloaded.breed_notes, "Anteckning från legacy")
            self.assertEqual(str(reloaded.breed_date)[:10], "2021-01-01")
            self.assertEqual(str(reloaded.birth_date)[:10], "2021-06-01")
            self.assertEqual(reloaded.litter_size, 2)

    def test_alive_at_6_weeks_cannot_exceed_the_litter_size(self):
        """PATCH /api/breeding and POST /api/birth refuse litter_size6w > litter_size in their 200 envelope.

        A stored row that already breaks the rule still echoes (legacy PATCHes the whole object).
        """
        import utils.database as db

        message = "Antal levande vid 6 veckor kan inte vara fler än antal födda."
        born = db.Breeding.create(
            breed_date=datetime(2021, 6, 1),
            birth_date=datetime(2021, 7, 1),
            mother=self.parents[0],
            father=self.parents[1],
            litter_size=3,
            litter_size6w=5,  # historical data that breaks the rule
            breeding_herd_id=self.herds[0],
        )
        unborn = db.Breeding.create(
            breed_date=datetime(2021, 6, 1),
            mother=self.parents[0],
            father=self.parents[1],
            breeding_herd_id=self.herds[0],
        )
        with self.app as ctx:
            self.login(ctx, self.admin)
            stored = ctx.get(f"/api/breeding/id/{born.id}").get_json()["breeding"]
            stored = stored[0] if isinstance(stored, list) else stored
            echo = ctx.patch(
                "/api/breeding", json={**{k: v for k, v in stored.items() if k != "individuals"}, "breed_notes": "Echo"}
            )
            raised = ctx.patch("/api/breeding", json={"id": born.id, "litter_size": 3, "litter_size6w": 4})
            birth = ctx.post(
                "/api/birth", json={"id": unborn.id, "date": "2021-07-01", "litter_size": 3, "litter_size6w": 4}
            )
        self.assertEqual((echo.status_code, echo.get_json()["status"]), (200, "success"), echo.get_json())
        self.assertEqual((raised.status_code, raised.get_json()), (200, {"status": "error", "message": message}))
        self.assertEqual((birth.status_code, birth.get_json()), (200, {"status": "error", "message": message}))
        self.assertEqual(db.Breeding.get_by_id(born.id).litter_size6w, 5)
        self.assertIsNone(db.Breeding.get_by_id(unborn.id).birth_date)

    def _legacy_breeding_payload(self, ctx, breeding_id, **changes):
        """What breeding_context.updateBreeding sends: the whole object read back, nulls dropped."""
        read = ctx.get(f"/api/breeding/id/{breeding_id}")
        self.assertEqual(read.status_code, 200)
        breeding = read.get_json()["breeding"]
        if isinstance(breeding, list):
            breeding = breeding[0]
        payload = {k: v for k, v in breeding.items() if k != "individuals" and v is not None}
        payload.update(changes)
        return payload

    def test_update_breeding_parent_holder_refused_on_foreign_litter(self):
        """The G1 owner holds G1-1911, the mother of G2's litter breeding[2] (kit G2-2011).
        Holding a parent no longer authorizes moving that litter or changing its birth date or
        parents. The refusal is the route's existing {"status": "error", "message": "Forbidden"}."""
        import utils.database as db

        litter_id = self.breeding[2].id
        kit_id = self.individuals[1].id
        attempts = {
            "move": {"breeding_herd": "G1"},
            "birth_date": {"birth_date": "2020-02-05"},
            "parents": {"mother": self.parents[1].number, "father": self.parents[0].number},
        }
        with self.app as ctx:
            self.login(ctx, self.owner)
            for name, change in attempts.items():
                with self.subTest(name):
                    response = ctx.patch("/api/breeding", json=self._legacy_breeding_payload(ctx, litter_id, **change))
                    litter = db.Breeding.get_by_id(litter_id)
                    kit = db.Individual.get_by_id(kit_id)
                    kit_birth = (
                        db.HerdTracking.select()
                        .where(
                            db.HerdTracking.individual == kit_id, db.HerdTracking.kind == "BIRTH", db.ht_not_voided()
                        )
                        .get()
                    )
                    observed = (
                        response.status_code,
                        response.get_json(),
                        litter.breeding_herd_id.herd,
                        str(litter.birth_date),
                        (litter.mother_id, litter.father_id),
                        kit.number,
                        str(kit_birth.herd_tracking_date)[:10],
                    )
                    self.assertEqual(
                        observed,
                        (
                            200,
                            {"status": "error", "message": "Forbidden"},
                            "G2",
                            "2020-02-01",
                            (self.parents[0].id, self.parents[1].id),
                            "G2-2011",
                            "2021-02-01",
                        ),
                    )

    PARENTS_GONE = (
        "Kullen har registrerade kaniner, så mor och far rättas nu i nya Stamboken: "
        "Rätta nummer, kull eller föräldrar i menyn ⋮ på en av kaninernas sida."
    )
    PARENTS_ASK = (
        "Kullen har registrerade kaniner, så mor och far rättas nu av genbanksansvarig i nya Stamboken. "
        "Be genbanksansvarig rätta kullen."
    )
    DATE_GONE = (
        "Kullen har registrerade kaniner, så födelsedatum ändras nu i nya Stamboken: "
        "Kullar och parningar på besättningens sida, där du anger en anledning."
    )

    def _untouched(self):
        """What a closed write leaves alone: the litters, the rabbits' numbers, and the audit, command and herd logs."""
        return (
            list(db.Breeding.select().order_by(db.Breeding.id).tuples()),
            list(db.Individual.select(db.Individual.id, db.Individual.number).tuples()),
            db.AuditLog.select().where(db.AuditLog.table_name.in_(("individual", "breeding", "herd_tracking"))).count(),
            db.IndividualCommand.select().count(),
            db.HerdTracking.select().count(),
        )

    def _patch_litter(self, user, litter_id, **changes):
        client = self.client_as(user)
        return client.patch("/api/breeding", json=self._legacy_breeding_payload(client, litter_id, **changes))

    def _born_litter(self, number):
        """A litter of G1 born 2025-03-01, with one registered rabbit without a certificate."""
        litter = db.Breeding.create(
            breed_date=datetime(2025, 1, 30),
            birth_date=datetime(2025, 3, 1),
            mother=self.parents[0],
            father=self.parents[1],
            litter_size=2,
            litter_size6w=2,
            breeding_herd_id=self.herds[0],
        )
        kit = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number=number)
        ht_row("BIRTH", herd=self.herds[0], individual=kit, herd_tracking_date=datetime(2025, 3, 1))
        return litter

    def test_parents_of_a_litter_with_registered_rabbits_are_gone(self):
        """#484 T17: a changed mother or father on a litter with a registered rabbit answers 410 and writes nothing,
        for the owner, the genebank manager and the admin. The echo passes."""
        litter = self.breeding[0]  # G1: G1-2111 with a certificate, G1-2112 without
        before = self._untouched()
        for user, text in (
            (self.owner, self.PARENTS_ASK),
            (self.manager, self.PARENTS_GONE),
            (self.admin, self.PARENTS_GONE),
        ):
            for change in ({"mother": self.individuals[0].number}, {"father": self.individuals[1].number}):
                with self.subTest(user=user.email, change=change):
                    response = self._patch_litter(user, litter.id, **change)
                    self.assertEqual(
                        (response.status_code, response.get_json()), (410, {"status": "error", "message": text})
                    )
        self.assertEqual(self._untouched(), before)
        echo = self._patch_litter(self.owner, litter.id, breed_notes="Ekot")
        self.assertEqual(echo.get_json()["status"], "success", echo.get_json())

    def test_an_open_mating_changes_its_parents_as_before(self):
        """#484 T17: a mating without registered rabbits is corrected in the old app as before."""
        mating = db.Breeding.create(
            breed_date=datetime(2025, 1, 30),
            mother=self.parents[0],
            father=self.individuals[1],
            breeding_herd_id=self.herds[0],
        )
        response = self._patch_litter(self.owner, mating.id, father=self.parents[1].number)
        self.assertEqual(response.get_json()["status"], "success", response.get_json())
        self.assertEqual(db.Breeding.get_by_id(mating.id).father_id, self.parents[1].id)

    def test_birth_date_of_a_litter_with_registered_rabbits(self):
        """#484 T17: one who neither owns nor keeps the litter (the genebank manager, the admin) gets 410 for a changed
        birth date, and nothing is written; the old app cannot send the reason. The owner changes the date of rabbits
        without a certificate as before. The mating date and the herd stay open: the new app's litter form has no
        herd field (ADR-0020 rule 1)."""
        litter = self._born_litter("G1-2511")
        before = self._untouched()
        for user in (self.manager, self.admin):
            for change in (
                {"birth_date": "2025-03-02"},
                {"birth_date": "2025-03-02", "breeding_herd": "G2"},
                {"birth_date": "2025-03-02", "reason": "Fel dag"},
            ):
                with self.subTest(user=user.email, change=change):
                    response = self._patch_litter(user, litter.id, **change)
                    self.assertEqual(
                        (response.status_code, response.get_json()),
                        (410, {"status": "error", "message": self.DATE_GONE}),
                    )
        self.assertEqual(self._untouched(), before)
        # The form sends the date and the herd back with every save: unchanged, they pass for the manager too.
        for change in ({"breed_notes": "Ekot"}, {"breed_date": "2025-01-29"}):
            with self.subTest(change=change):
                response = self._patch_litter(self.manager, litter.id, **change)
                self.assertEqual(response.get_json()["status"], "success", response.get_json())
        owner = self._patch_litter(self.owner, litter.id, birth_date="2025-03-02")
        self.assertEqual(owner.get_json()["status"], "success", owner.get_json())
        herd = self._patch_litter(self.manager, litter.id, breeding_herd="G2")
        self.assertEqual(herd.get_json()["status"], "success", herd.get_json())
        stored = db.Breeding.get_by_id(litter.id)
        self.assertEqual(
            (str(stored.breed_date), str(stored.birth_date), stored.breeding_herd_id_id),
            ("2025-01-29", "2025-03-02", self.herds[1].id),
        )

    def test_a_kit_number_follows_the_herd_whole_or_the_litter_stays(self):
        """#484 §6: the old app's herd change, open again, gives every kit the new herd before its whole suffix. A
        kit number without one cannot follow: the old app gets an error, and neither the litter nor a kit changes."""
        whole = self._born_litter("G1-2511-X")
        response = self._patch_litter(self.manager, whole.id, breeding_herd="G2")
        self.assertEqual(response.get_json()["status"], "success", response.get_json())
        self.assertEqual(db.Individual.get(db.Individual.breeding == whole.id).number, "G2-2511-X")
        cut = db.Breeding.create(  # another date: litters are one per parents and birth date
            breed_date=datetime(2025, 1, 31),
            birth_date=datetime(2025, 3, 2),
            mother=self.parents[0],
            father=self.parents[1],
            litter_size=2,
            breeding_herd_id=self.herds[0],
        )
        for number in ("G1-2521", "G1"):
            kit = db.Individual.create(origin_herd=self.herds[0], breeding=cut, number=number)
            ht_row("BIRTH", herd=self.herds[0], individual=kit, herd_tracking_date=datetime(2025, 3, 2))
        before = self._untouched()
        response = self._patch_litter(self.manager, cut.id, breeding_herd="G2")
        self.assertEqual(
            (response.status_code, response.get_json()),
            (
                200,
                {
                    "status": "error",
                    "message": "Kullen kan inte flyttas: individnumret G1 har inget nummer efter besättningen. "
                    "Inget har ändrats.",
                },
            ),
        )
        self.assertEqual(self._untouched(), before)

    def test_a_litter_without_registered_rabbits_changes_as_before(self):
        """#484 §6: the genebank manager changes the birth date and the herd of a litter without registered rabbits
        in the old app as before."""
        litter = db.Breeding.create(
            breed_date=datetime(2025, 1, 30),
            birth_date=datetime(2025, 3, 1),
            mother=self.parents[0],
            father=self.parents[1],
            litter_size=2,
            breeding_herd_id=self.herds[0],
        )
        for change in ({"birth_date": "2025-03-02"}, {"breeding_herd": "G2"}):
            with self.subTest(change=change):
                response = self._patch_litter(self.manager, litter.id, **change)
                self.assertEqual(response.get_json()["status"], "success", response.get_json())
        stored = db.Breeding.get_by_id(litter.id)
        self.assertEqual((str(stored.birth_date), stored.breeding_herd_id_id), ("2025-03-02", self.herds[1].id))

    def test_delete_breeding_authenticated(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            # Register a breeding then delete it (legacy sends raw int)
            reg = ctx.post(
                "/api/breeding",
                json={
                    "father": self.individuals[0].number,
                    "mother": self.individuals[1].number,
                    "breeding_herd": self.herds[0].herd,
                    "date": "2025-06-01",
                },
            )
            new_id = reg.get_json()["breeding_id"]
            response = ctx.post("/api/breeding/delete", json=new_id)
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertEqual(data["status"], "success")

    def test_delete_breeding_unauthenticated_returns_401(self):
        response = self.app.post("/api/breeding/delete", json={"id": 1})
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_delete_breeding_with_bunnies_old_behavior_succeeded(self):
        """Inventory row: POST /api/breeding/delete (collapsible_sorted_table.tsx:226) —
        BROKEN, fixed.

        OLD: delete_breeding had no Bunny-roster guard, so the legacy "Ta bort"
        button — shown exactly when the litter has no registered individuals yet
        (collapsible_sorted_table.tsx:413-431) — deleted the breeding even after
        birth registration had seeded roster rows. NEW (before the fix): it refused
        with {status: error, code: has_bunnies} once Bunny rows existed. FIXED: the
        unpromoted roster rows are deleted with the breeding in one transaction;
        a litter with promoted individuals is still refused.
        """
        import utils.database as db

        with self.app as ctx:
            self.login(ctx, self.admin)
            reg = ctx.post(
                "/api/breeding",
                json={
                    "father": self.individuals[0].number,
                    "mother": self.individuals[1].number,
                    "breeding_herd": self.herds[0].herd,
                    "date": "2025-07-01",
                },
            )
            new_id = reg.get_json()["breeding_id"]
            # Registering the birth seeds Bunny roster rows for the litter.
            birth = ctx.post(
                "/api/birth",
                json={"id": new_id, "date": "2025-08-01", "litter_size": 3},
            )
            self.assertEqual(birth.get_json()["status"], "success")
            # The cascade is only exercised if the setup really created roster rows.
            self.assertEqual(db.Bunny.select().where(db.Bunny.breeding == new_id).count(), 3)

            response = ctx.post("/api/breeding/delete", json=new_id)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.get_json()["status"], "success")
            # Both the roster and the litter must be gone.
            self.assertFalse(db.Bunny.select().where(db.Bunny.breeding == new_id).exists())
            self.assertFalse(db.Breeding.select().where(db.Breeding.id == new_id).exists())

    def test_breeding_nextind_returns_number(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.post(
                "/api/breeding/nextind/",
                json={
                    "breeding_herd": self.herds[0].herd,
                    "birth_date": "2023-01-01",
                    "id": self.breeding[0].id,
                },
            )
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIn("status", data)

    def test_breeding_nextind_without_id_new_litter_old_behavior(self):
        """Inventory row: POST /api/breeding/nextind/ (individual_add.tsx:549, fed by the "new
        litter" branch at individual_add.tsx:350 — no matching existing breeding yet, so
        limitedBreedingInput carries no `id`) — BROKEN, fixed.

        OLD: the legacy backend answered 200 with a JSON {status, number} body even for a
        brand-new litter with no breeding id yet. NEW (before the fix): next_individual_number
        called `Breeding.get_by_id(None)`, which raises `Breeding.DoesNotExist`; the
        except-handler put the raw exception OBJECT into `message`, so `jsonify()` itself raised
        `TypeError: Object of type BreedingDoesNotExist is not JSON serializable` — with
        TESTING=True that propagated out of the view entirely (a real deploy would show it as an
        unhandled-exception 500 HTML page). individual_add.tsx could never get a next number for
        a brand-new litter. FIXED: a missing breeding event falls through to the
        chronological-rank fallback (utils/database.py:next_individual_number).
        """
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.post(
                "/api/breeding/nextind/",
                json={
                    "breeding_herd": self.herds[0].herd,
                    "birth_date": "2025-09-01",
                    "mother": self.individuals[0].number,
                    "father": self.individuals[1].number,
                    # no "id" — matches limitedBreedingInput's shape for a brand-new litter
                },
            )
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIn("status", data)
            self.assertIsInstance(data["number"], str)

    def test_breeding_by_date_returns_breedings(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get("/api/breeding/date/2021-01-01")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIn("breedings", data)
            self.assertIsInstance(data["breedings"], list)

    def test_breeding_by_id_returns_breeding(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/breeding/id/{self.breeding[0].id}")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIn("breeding", data)

    def test_register_birth_returns_success(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.post(
                "/api/birth",
                json={
                    "id": self.breeding[3].id,
                    "date": "2022-02-01",
                    "litter_size": 4,
                },
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.get_json()["status"], "success")

    def test_birth_unauthenticated_returns_401(self):
        response = self.app.post("/api/birth", json={"id": 1, "date": "2022-02-01", "litter_size": 4})
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")


# ============================================================================
# Testbreed (regression!)
# ============================================================================


class TestTestbreedContracts(FlaskTest):
    def test_testbreed_returns_offspring_coi(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.post(
                "/api/testbreed",
                json={
                    "genebankId": self.genebanks[0].id,
                    "male": self.individuals[0].number,
                    "female": self.individuals[3].number,
                },
            )
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIn("offspringCOI", data)
            self.assertIsInstance(data["offspringCOI"], (int, float))

    def test_testbreed_with_grandparent_params_returns_coi(self):
        """REGRESSION: testbreed with maleGF/maleGM/femaleGF/femaleGM must not crash."""
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.post(
                "/api/testbreed",
                json={
                    "genebankId": self.genebanks[0].id,
                    "male": self.parents[0].number,
                    "female": self.parents[1].number,
                    "maleGF": self.parents[0].number,
                    "maleGM": self.parents[1].number,
                    "femaleGF": self.parents[0].number,
                    "femaleGM": self.parents[1].number,
                },
            )
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIn("offspringCOI", data)
            self.assertIsInstance(data["offspringCOI"], (int, float))

    def test_testbreed_unauthenticated_returns_401(self):
        response = self.app.post(
            "/api/testbreed",
            json={
                "genebankId": 1,
                "male": "X",
                "female": "Y",
            },
        )
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")


# ============================================================================
# Certificates
# ============================================================================


class TestCertificateContracts(FlaskTest):
    def test_issue_unauthenticated_returns_401(self):
        response = self.app.post(f"/api/certificates/issue/{self.individuals[0].number}")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_issue_get_nonexistent_returns_error(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/certificates/issue/{self.individuals[3].number}")
            self.assertIn(response.status_code, (400, 404))

    def _store_certificate(self, ind, birth_date="2020-12-01"):
        """Sign a certificate for `ind` straight into S3 (legacy issue is gone), as the old route stored it.
        Call inside mock_aws() with the S3 endpoint patched to None. Returns the signed PDF bytes."""
        from utils.cert_acess import get_certificate, get_certificate_data, sign_data, upload_certificate

        db.Individual.update(digital_certificate=100000).where(db.Individual.id == ind.id).execute()
        data = dict(da.get_individual(ind.number, self.admin.uuid), birth_date=birth_date)
        pdf = sign_data(get_certificate(get_certificate_data(data, self.admin.uuid))).getvalue()
        upload_certificate(pdf_bytes=pdf, ind_number=ind.number)
        return pdf

    def test_issue_post_and_update_patch_are_gone(self):
        """Legacy certificate issue and update answer 410 and change nothing: no S3 object, no row change,
        and the same answer for a viewer and for an unknown number."""
        import utils.s3 as s3_module
        import utils.settings as settings

        ind = self.individuals[3]  # uncertified
        body = {"color_id": 1, "birth_date": "2020-12-01", "litter_size": 5, "litter_size6w": 4}
        with mock.patch.object(settings.s3, "endpoint", None), mock_aws():
            for user in (self.admin, self.viewer):
                client = self._client(user)
                for number in (ind.number, "G1-0000"):
                    for method, url in (("post", "issue"), ("patch", "update")):
                        with self.subTest(user=user.email, number=number, route=url):
                            response = getattr(client, method)(f"/api/certificates/{url}/{number}", json=body)
                            self.assertEqual(response.status_code, 410)
                            self.assertEqual(
                                response.get_json(), {"response": "Intyg utfärdas och ändras nu i nya Stamboken."}
                            )
            with self.assertRaises(Exception):  # noqa: B017 - any S3 miss
                s3_module.get_s3_client().get_object(f"{ind.number}/certificate.pdf")
        stored = db.Individual.get_by_id(ind.id)
        self.assertEqual((stored.digital_certificate, stored.color_id), (None, ind.color_id))

    def test_issue_get_still_downloads_a_stored_certificate(self):
        import utils.settings as settings

        ind = self.individuals[3]
        with mock.patch.object(settings.s3, "endpoint", None), mock_aws():
            pdf = self._store_certificate(ind)
            response = self._client(self.admin).get(f"/api/certificates/issue/{ind.number}")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Content-Type"], "application/pdf")
        self.assertEqual(response.get_data(), pdf)

    def test_issue_get_and_preview_follow_the_certificate_rule(self):
        """ADR-0016 on the legacy routes too, as on GET /api/v2/certificates/<number>: seeing the rabbit is not enough.
        individuals[3] is bred in herds[0] (self.owner). The owner of herds[1] gets 403 until the rabbit is sold to
        herds[1], then 200 like the breeder; a viewer on the genebank stays at 403."""
        import utils.settings as settings

        from tests.ht_helpers import ht_row

        ind = self.individuals[3]
        buyer = da.register_user("buyer", "pass")
        buyer.add_role("owner", self.herds[1].id)

        def check(expected):
            for user, allowed in expected:
                client = self._client(user)
                with self.subTest(user=user.email, allowed=allowed):
                    self.assertIsNotNone(da.get_individual(ind.number, user.uuid))  # sees the rabbit
                    download = client.get(f"/api/certificates/issue/{ind.number}")
                    previews = [
                        client.get(f"/api/certificates/preview/{ind.number}"),
                        client.post(f"/api/certificates/preview/{ind.number}", json={}),
                    ]
                    if allowed:
                        self.assertEqual(download.status_code, 200)
                        self.assertEqual(download.get_data(), pdf)
                        for preview in previews:
                            self.assertEqual(preview.status_code, 200)
                            self.assertEqual(preview.headers["Content-Type"], "application/pdf")
                    else:
                        for response in (download, *previews):
                            self.assertEqual(response.status_code, 403)
                            self.assertNotIn(b"%PDF", response.get_data())

        with mock.patch.object(settings.s3, "endpoint", None), mock_aws():
            pdf = self._store_certificate(ind)
            check(((self.owner, True), (self.manager, True), (self.admin, True), (self.viewer, False), (buyer, False)))
            ht_row(
                "TRANSFER",
                from_herd=self.herds[0],
                herd=self.herds[1],
                signature=self.manager,
                individual=ind,
                herd_tracking_date=datetime.now(),
            )
            check(((buyer, True), (self.owner, True), (self.viewer, False)))

    def test_preview_returns_pdf_or_503(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/certificates/preview/{self.individuals[0].number}")
            self.assertIn(response.status_code, (200, 503))
            if response.status_code == 200:
                self.assertEqual(response.headers["Content-Type"], "application/pdf")

    def test_preview_post_returns_pdf(self):
        """Inventory row: POST /api/certificates/preview/{x} (individual_certificate.tsx:245).

        Unlike issue/update, the preview path never calls sign_data(), so it
        does not depend on PDF_SIGNING_KEY — it always answers 200 + a PDF.
        """
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.post(
                f"/api/certificates/preview/{self.individuals[0].number}",
                json={
                    "color_id": self.colors[0].id,
                    "birth_date": "2021-02-01",
                    "litter_size": 2,
                    "litter_size6w": 2,
                },
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers["Content-Type"], "application/pdf")

    def test_verify_with_bad_data_returns_404_not_valid(self):
        """Inventory row: POST /api/certificates/verify/{x} with an unreadable file
        (certificate_verification.tsx:84-101) — OLD contract: 404 JSON "not valid",
        which the legacy page renders as "intyget är inte giltigt". Before the fix
        the new backend answered 400 (endesive 2.19 returns a list, the 3-tuple
        unpack raised ValueError into the broad except) and the page threw
        "Något gick fel.".
        """
        import unittest.mock

        import utils.settings as settings

        with unittest.mock.patch.object(settings.s3, "endpoint", None), mock_aws():
            with self.app as ctx:
                self.login(ctx, self.admin)
                ind = self.individuals[4]
                # A stored certificate must exist: with none in S3 the checksum lookup
                # raises NoSuchKey and BOTH backends answer 400 (identical code).
                self._store_certificate(ind)

                response = ctx.post(f"/api/certificates/verify/{ind.number}", data=b"not a real certificate")
                self.assertEqual(response.status_code, 404)
                self.assertEqual(response.get_json()["response"], "The uploaded certificate is not valid")

    def test_verify_roundtrip_own_certificate_is_valid(self):
        """Inventory row: POST /api/certificates/verify/{x} — success path, BROKEN before the fix.

        Issue a certificate through the legacy endpoint, upload the very same bytes
        to verify: OLD answered 200 "Certificate is valid". NEW (before the fix)
        answered 400 for EVERY certificate, including its own: endesive >= 2.19
        validates the signer with cryptography's strict RFC 5280 path builder,
        which rejects the association's self-signed CA:TRUE signing certificate
        as an end-entity cert (`certs/ca.pem` has that shape, as does the
        production signer — verified on a production PDF in the Phase 20 audit).
        pyHanko with the CA pinned as trust root accepts it.
        """
        import unittest.mock

        import utils.settings as settings

        with unittest.mock.patch.object(settings.s3, "endpoint", None), mock_aws():
            with self.app as ctx:
                self.login(ctx, self.admin)
                ind = self.individuals[3]
                pdf_bytes = self._store_certificate(ind)

                response = ctx.post(f"/api/certificates/verify/{ind.number}", data=pdf_bytes)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.get_json()["response"], "Certificate is valid")

                # A signed PDF that is not the stored one: signature ok, checksum not → 202 (old contract).
                self._store_certificate(ind, birth_date="2020-12-02")
                response = ctx.post(f"/api/certificates/verify/{ind.number}", data=pdf_bytes)
                self.assertEqual(response.status_code, 202)
                self.assertEqual(response.get_json()["response"], "Certificate valid but file not present")

    def test_verify_rejects_field_edited_after_signing(self):
        """An unsigned incremental revision that changes a certificate field is not valid.

        pyHanko's bottom_line tolerates form filling after signing, so without the
        modification-level check a certificate with a new name in a later
        revision verified as 202 "valid but file not present".
        """
        import io
        import unittest.mock

        import utils.settings as settings
        from pyhanko.pdf_utils import generic
        from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter

        with unittest.mock.patch.object(settings.s3, "endpoint", None), mock_aws():
            with self.app as ctx:
                self.login(ctx, self.admin)
                ind = self.individuals[3]
                pdf_bytes = self._store_certificate(ind)

                writer = IncrementalPdfFileWriter(io.BytesIO(pdf_bytes), strict=False)
                edited = 0
                for ref in writer.root["/AcroForm"]["/Fields"]:
                    field = ref.get_object()
                    if field.get("/T") == "IdNamn":
                        field["/V"] = generic.TextStringObject("Förfalskad")
                        writer.update_container(field)
                        edited += 1
                self.assertEqual(edited, 1)
                tampered = io.BytesIO()
                writer.write(tampered)

                response = ctx.post(f"/api/certificates/verify/{ind.number}", data=tampered.getvalue())
                self.assertEqual(response.status_code, 404)

    def test_update_unauthenticated_returns_401(self):
        response = self.app.patch(f"/api/certificates/update/{self.individuals[0].number}")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_verify_unauthenticated_returns_401(self):
        response = self.app.post(
            f"/api/certificates/verify/{self.individuals[0].number}",
            data=b"x",
        )
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def _client(self, user):
        client = self.app.application.test_client(use_cookies=True)
        self.login(client, user)
        return client

    def test_paper_certificate_via_individual_edit_respects_the_litter_quota(self):
        """An owner's PATCH that sets a first (paper) certificate goes through the same quota."""
        import utils.database as db

        litter = db.Breeding.create(
            breeding_herd_id=self.herds[0],
            birth_date=datetime(2025, 1, 10),
            litter_number=1,
            litter_size=3,
            litter_size6w=1,
            mother=self.parents[0],
            father=self.parents[1],
        )
        db.Individual.create(origin_herd=self.herds[0], breeding=litter, number="G1-2511", certificate="P1")
        legacy = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number="G1-2512")
        v2 = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number="G1-2513")
        owner = self._client(self.owner)
        legacy_resp = owner.patch(
            "/api/individual", json={"id": legacy.id, "number": legacy.number, "herd": "G1", "certificate": "P2"}
        )
        v2_resp = owner.patch(f"/api/individual/{v2.number}", json={"certificate": "P3", "paper_number": v2.number})
        certified = db.Individual.select().where(
            (db.Individual.breeding == litter) & db.Individual.certificate.is_null(False)
        )
        self.assertEqual(
            certified.count(),
            1,
            f"legacy {legacy_resp.status_code}, v2 {v2_resp.status_code}: litter_size6w=1 but more certified kits",
        )
        # The legacy route keeps its HTTP 200 error envelope (ADR-0006).
        self.assertEqual(
            (legacy_resp.status_code, legacy_resp.get_json()),
            (200, {"status": "error", "message": "certificate_quota_exceeded"}),
        )
        self.assertEqual((v2_resp.status_code, v2_resp.get_json()["detail"]), (400, "certificate_quota_exceeded"))

    def _roster_litter_without_litter_size6w(self):
        import utils.database as db

        return db.Breeding.create(
            breeding_herd_id=self.herds[0],
            breed_date=datetime(2024, 12, 10),
            birth_date=datetime(2025, 1, 10),
            litter_number=1,
            litter_size=3,
            mother=self.parents[0],
            father=self.parents[1],
        )

    def test_paper_certificate_via_individual_edit_requires_litter_size6w_and_a_roster_in_sync(self):
        """An owner's PATCH that sets a first (paper) certificate goes through the same two rules."""
        import utils.database as db

        litter = self._roster_litter_without_litter_size6w()
        legacy = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number="G1-2512")
        v2 = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number="G1-2513")
        owner = self._client(self.owner)

        def patch_both():
            return (
                owner.patch(
                    "/api/individual",
                    json={"id": legacy.id, "number": legacy.number, "herd": "G1", "certificate": "P2"},
                ),
                owner.patch(f"/api/individual/{v2.number}", json={"certificate": "P3", "paper_number": v2.number}),
            )

        missing = patch_both()
        db.Breeding.update(litter_size6w=1).where(db.Breeding.id == litter.id).execute()
        db.Bunny.create(breeding=litter, slot_order=1)
        db.Bunny.create(breeding=litter, slot_order=2)
        out_of_sync = patch_both()
        certified = db.Individual.select().where(
            (db.Individual.breeding == litter) & db.Individual.certificate.is_null(False)
        )
        self.assertEqual(
            certified.count(), 0, f"{[r.status_code for r in missing + out_of_sync]}: a certificate was set"
        )
        # The legacy route keeps its HTTP 200 error envelope (ADR-0006); the count is a new field.
        self.assertEqual(
            (missing[0].status_code, missing[0].get_json()),
            (200, {"status": "error", "message": "litter_size6w_required"}),
        )
        self.assertEqual(
            (out_of_sync[0].status_code, out_of_sync[0].get_json()),
            (200, {"status": "error", "message": "roster_alive_exceeds_6w", "must_mark_dead": 1}),
        )
        self.assertEqual((missing[1].status_code, missing[1].get_json().get("detail")), (400, "litter_size6w_required"))
        self.assertEqual(
            (
                out_of_sync[1].status_code,
                out_of_sync[1].get_json().get("detail"),
                out_of_sync[1].get_json().get("must_mark_dead"),
            ),
            (400, "roster_alive_exceeds_6w", 1),
        )


# ============================================================================
# Årsrapport owner
# ============================================================================


class TestYearlyReportOwnerContracts(FlaskTest):
    def test_get_unauthenticated_returns_401(self):
        response = self.app.get(f"/api/herd/{self.herds[0].herd}/yearlyreport?round_id=1")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_get_missing_round_id_returns_400(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/herd/{self.herds[0].herd}/yearlyreport")
            self.assertEqual(response.status_code, 400)
            data = response.get_json()
            self.assertEqual(data["status"], "error")

    def test_get_nonexistent_round_returns_404(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/herd/{self.herds[0].herd}/yearlyreport?round_id=999")
            self.assertEqual(response.status_code, 404)
            self.assertEqual(response.get_json()["status"], "error")

    def test_post_unauthenticated_returns_401(self):
        response = self.app.post(
            f"/api/herd/{self.herds[0].herd}/yearlyreport",
            json={},
        )
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_post_is_gone(self):
        """ADR-0020: sending a yearly report answers 410 and stores nothing, for admin, owner and viewer, for an
        active round and an unknown herd."""
        round_id = db.YearlyReportRound.create(
            report_year=2025,
            start_date=date(2025, 1, 1),
            end_date=date(2025, 12, 31),
            is_active=True,
            created_by=self.admin,
        ).id
        existing = db.YearlyHerdReport.create(
            herd=self.herds[0], report_date=date(2025, 12, 31), generated_by=self.admin, name="2025",
            data='{"kaniner": 1}', publish=False, publish_tel=False, publish_email=False, publish_address=False,
            round=round_id,
        )  # fmt: skip
        gone = {"status": "error", "message": "Årsrapporten skickas nu i nya Stamboken."}
        for user in (self.admin, self.owner, self.viewer):
            with self.app as ctx:
                ctx.get("/api/logout")  # the client keeps the previous user's session
                self.login(ctx, user)
                for herd in (self.herds[0].herd, self.herds[1].herd, "G9999"):  # with a report, without, unknown
                    with self.subTest(user=user.email, herd=herd):
                        # a report the old route stored: an active round, the matching year
                        body = {"report_round_id": round_id, "report_year": 2025, "data": {"kaniner": 3}}
                        response = ctx.post(f"/api/herd/{herd}/yearlyreport", json=body)
                        self.assertEqual((response.status_code, response.get_json()), (410, gone))
        self.assertEqual([(r.id, r.data) for r in db.YearlyHerdReport.select()], [(existing.id, '{"kaniner": 1}')])

    def test_get_returns_a_stored_report(self):
        round_ = db.YearlyReportRound.create(
            report_year=2024, start_date=date(2024, 1, 1), end_date=date(2024, 12, 31), created_by=self.admin
        )
        db.YearlyHerdReport.create(
            herd=self.herds[0], report_date=date(2024, 12, 31), generated_by=self.admin, name="2024",
            data='{"kaniner": 3}', publish=False, publish_tel=False, publish_email=False, publish_address=False,
            round=round_,
        )  # fmt: skip
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/herd/{self.herds[0].herd}/yearlyreport?round_id={round_.id}")
        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        self.assertEqual(body["status"], "success")
        self.assertEqual((body["report"]["data"], body["report"]["name"]), ({"kaniner": 3}, "2024"))


# ============================================================================
# Årsrapport admin
# ============================================================================


class TestYearlyReportAdminContracts(FlaskTest):
    def test_get_rounds_returns_shape(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get("/api/manage/yearly_report_rounds")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertEqual(data["status"], "success")
            self.assertIn("rounds", data)
            self.assertIsInstance(data["rounds"], list)

    def test_round_writes_are_gone(self):
        """ADR-0020: creating, changing and deleting a round answer 410 and change nothing. The answer is
        the same for admin, genbanksansvarig and owner, and for an unknown round."""
        rnd = db.YearlyReportRound.create(
            report_year=2022, start_date=date(2022, 1, 1), end_date=date(2022, 12, 31), created_by=self.admin
        )

        def rounds():
            return list(db.YearlyReportRound.select().order_by(db.YearlyReportRound.id).dicts())

        before = rounds()
        gone = {"status": "error", "message": "Årsrapportens rundor hanteras nu i nya Stamboken."}
        body = {"report_year": 2025, "start_date": "2025-01-01", "end_date": "2025-12-31", "is_active": True}
        for user in (self.admin, self.manager, self.owner):
            with self.app as ctx:
                ctx.get("/api/logout")  # the client keeps the previous user's session
                self.login(ctx, user)
                for round_id in (rnd.id, 999999):
                    for method, url in (
                        ("post", "/api/manage/yearly_report_round"),
                        ("patch", f"/api/manage/yearly_report_round/{round_id}"),
                        ("delete", f"/api/manage/yearly_report_round/{round_id}"),
                    ):
                        with self.subTest(user=user.email, method=method, round_id=round_id):
                            response = getattr(ctx, method)(url, json=body)
                            self.assertEqual((response.status_code, response.get_json()), (410, gone))
        self.assertEqual(rounds(), before)

    def test_get_yearly_reports_for_round_as_admin(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            round_id = db.YearlyReportRound.create(
                report_year=2021, start_date=date(2021, 1, 1), end_date=date(2021, 12, 31), created_by=self.admin
            ).id
            response = ctx.get(f"/api/manage/yearly-reports/{round_id}/{self.genebanks[0].id}")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertEqual(data["status"], "success")
            self.assertIn("reports", data)

    def test_yearly_reports_cut_the_account_for_a_manager_but_not_for_admin(self):
        """Issue #33 follow-up: the routes pass the reader's role, JSON and CSV alike."""
        herd = self.herds[0]
        herd.membership = db.Membership.create(bank_account_number="1234-5")  # the account is the membership's
        herd.save()
        rnd = db.YearlyReportRound.create(
            report_year=2019, start_date=date(2019, 1, 1), end_date=date(2019, 12, 31), created_by=self.admin
        )
        db.YearlyHerdReport.create(
            herd=herd, report_date=date(2019, 12, 31), generated_by=self.manager, name="2019", data="{}",
            publish=False, publish_tel=False, publish_email=False, publish_address=False, round=rnd,
        )  # fmt: skip
        url = f"/api/manage/yearly-reports/{rnd.id}/{herd.genebank_id}"
        for user, account in ((self.manager, "••45"), (self.admin, "1234-5")):
            with self.app as ctx:
                ctx.get("/api/logout")  # the client keeps the previous user's session
                self.login(ctx, user)
                json_account = ctx.get(url).get_json()["reports"][0]["bank_account"]
                csv_text = ctx.get(f"{url}/export").data.decode("utf-8")
            self.assertEqual(json_account, account)
            self.assertIn(account, csv_text)
            if account == "••45":
                self.assertNotIn("1234-5", csv_text)

    def test_yearly_reports_cut_a_managers_own_herd_too(self):
        """U2: owning the herd is no right to the whole account, which only admin and matrikel_admin read."""
        a, b = self.herds[0], self.herds[1]
        membership = db.Membership.create(bank_account_number="1234-5")
        for herd in (a, b):
            herd.membership = membership
            herd.save()
        self.manager.add_role("owner", a.id)
        rnd = db.YearlyReportRound.create(
            report_year=2018, start_date=date(2018, 1, 1), end_date=date(2018, 12, 31), created_by=self.admin
        )
        for herd in (a, b):
            db.YearlyHerdReport.create(
                herd=herd, report_date=date(2018, 12, 31), generated_by=self.manager, name="2018", data="{}",
                publish=False, publish_tel=False, publish_email=False, publish_address=False, round=rnd,
            )  # fmt: skip
        url = f"/api/manage/yearly-reports/{rnd.id}/{a.genebank_id}"
        with self.app as ctx:
            self.login(ctx, self.manager)
            accounts = {r["herd"]: r["bank_account"] for r in ctx.get(url).get_json()["reports"]}
            csv_text = ctx.get(f"{url}/export").data.decode("utf-8")
        self.assertEqual(accounts, {a.herd: "••45", b.herd: "••45"})
        self.assertNotIn("1234-5", csv_text)

    def test_export_yearly_reports_returns_csv(self):
        """Inventory row: GET /api/manage/yearly-reports/{x}/{x}/export (YearlyReportViewer.tsx:114)."""
        with self.app as ctx:
            self.login(ctx, self.admin)
            round_id = db.YearlyReportRound.create(
                report_year=2020, start_date=date(2020, 1, 1), end_date=date(2020, 12, 31), created_by=self.admin
            ).id
            response = ctx.get(f"/api/manage/yearly-reports/{round_id}/{self.genebanks[0].id}/export")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.mimetype, "text/csv")
            self.assertIn("attachment", response.headers["Content-Disposition"])
            self.assertGreater(len(response.data), 0)

    def test_patch_round_unauthenticated_returns_401(self):
        response = self.app.patch("/api/manage/yearly_report_round/1", json={})
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_delete_round_unauthenticated_returns_401(self):
        response = self.app.delete("/api/manage/yearly_report_round/1")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")


# ============================================================================
# Users admin
# ============================================================================


class TestUserAdminContracts(FlaskTest):
    def test_get_users_admin_returns_list(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get("/api/manage/users")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIn("users", data)
            self.assertIsInstance(data["users"], list)
            self.assertGreater(len(data["users"]), 0)
            user = data["users"][0]
            for key in ("id", "email", "name", "fullname"):
                self.assertIn(key, user, f"Missing key: {key}")

    def test_get_users_owner_returns_null(self):
        with self.app as ctx:
            self.login(ctx, self.owner)
            self.assertIsNone(ctx.get("/api/manage/users").get_json()["users"])

    def test_get_users_unauthenticated_returns_null(self):
        self.assertIsNone(self.app.get("/api/manage/users").get_json()["users"])

    def test_manage_user_get_self(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get("/api/manage/user/")
            self.assertEqual(response.status_code, 200)

    def test_account_role_and_password_writes_are_gone(self):
        """ADR-0020: creating an account, changing one by id, roles and passwords answer 410 and change
        nothing. The answer is the same for admin, genbanksansvarig and viewer, for another account, the
        caller's own id and an unknown id, and also without an id (the old own-account change)."""
        accounts = {"status": "error", "message": "Konton och roller hanteras nu i nya Stamboken."}
        password = {
            "status": "error",
            "message": "Lösenord byts inte längre i gamla Stamboken. Admin återställer lösenord i nya Stamboken.",
        }

        def snapshot():
            users = db.User.select(
                db.User.id, db.User.username, db.User.email, db.User.fullname, db.User.validated,
                db.User._privileges, db.User.is_active, db.User.v2_prod_access,
            ).order_by(db.User.id)  # fmt: skip
            return list(users.tuples()), list(db.Authenticators.select().order_by(db.Authenticators.id).tuples())

        before = snapshot()
        gb = self.genebanks[0].id
        for user in (self.admin, self.manager, self.viewer):
            with self.app as ctx:
                ctx.get("/api/logout")  # the client keeps the previous user's session
                self.login(ctx, user)
                for target in (self.viewer.id, user.id, 999999):
                    form = {
                        "id": target,
                        "email": "ny@example.org",
                        "username": "ny",
                        "password": "x",
                        "validated": True,
                    }
                    role = {"action": "add", "role": "manager", "user": target, "genebank": gb}
                    for method, url, body, expected in (
                        ("POST", "/api/manage/user/", form, accounts),
                        ("POST", "/api/manage/user/0", form, accounts),
                        ("POST", f"/api/manage/user/{target}", form, accounts),
                        ("PATCH", f"/api/manage/user/{target}", form, accounts),
                        ("UPDATE", f"/api/manage/user/{target}", form, accounts),
                        ("PATCH", "/api/manage/user/", form, accounts),
                        ("UPDATE", "/api/manage/user/", form, accounts),
                        ("POST", "/api/manage/role", role, accounts),
                        ("PATCH", "/api/manage/role", role, accounts),
                        ("UPDATE", "/api/manage/role", role, accounts),
                        ("POST", "/api/manage/setpassword/", {"oldpassword": "pass", "newpassword": "ny"}, password),
                        ("POST", f"/api/manage/setpassword/{target}", {"newpassword": "ny"}, password),
                    ):
                        with self.subTest(user=user.email, method=method, url=url):
                            response = ctx.open(url, method=method, json=body)
                            self.assertEqual((response.status_code, response.get_json()), (410, expected))
        anonymous = APP.test_client().post("/api/manage/setpassword/", json={"newpassword": "ny"})  # a fresh client
        self.assertEqual((anonymous.status_code, anonymous.get_json()), (410, password))
        self.assertEqual(snapshot(), before)

    def test_update_user_cannot_take_another_accounts_email(self):
        """update_user (behind the closed own-account route, ADR-0020) may not take an address another
        account holds (any casing). The CMS itself keys on google_email +
        validated (resolveFlaskUser.ts), never on this field."""
        import utils.database as db

        cms_admin = "cms-admin@gotlandskaninen.se"
        admin = db.User.get_by_id(self.admin.id)
        admin.email = cms_admin
        admin.validated = True
        admin.save()

        own = {"id": self.owner.id, "validated": False}
        patch = da.update_user({**own, "email": cms_admin}, self.owner.uuid)
        cased = da.update_user({**own, "email": "CMS-Admin@Gotlandskaninen.se"}, self.owner.uuid)

        self.assertEqual(db.User.get_by_id(self.owner.id).email, "owner", f"owner took the CMS admin's email: {patch}")
        self.assertEqual(patch, {"status": "error", "message": "email already in use"})
        self.assertEqual(cased, {"status": "error", "message": "email already in use"})

    def test_manage_user_get_by_id_returns_shape(self):
        """Inventory row: GET /api/manage/user/{x} (userForm.tsx:111) — admin looks up another user."""
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get(f"/api/manage/user/{self.viewer.id}")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertEqual(data["status"], "success")
            self.assertIn("data", data)
            for key in ("id", "email", "username", "fullname"):
                self.assertIn(key, data["data"])

    def test_manage_role_unauthenticated_returns_401(self):
        response = self.app.post("/api/manage/role", json={})
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")


# ============================================================================
# Admin: /api/active_users, /api/health
# ============================================================================


class TestAdminContracts(FlaskTest):
    def test_health_returns_shape(self):
        response = self.app.get("/api/health")
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertEqual(data["status"], "healthy")
        self.assertEqual(data["database"], "connected")
        self.assertIn("timestamp", data)

    def test_active_users_unauthenticated_returns_401(self):
        response = self.app.get("/api/active_users")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["status"], "error")

    def test_active_users_returns_user_list(self):
        with self.app as ctx:
            self.login(ctx, self.admin)
            response = ctx.get("/api/active_users")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertIsInstance(data, list)
            # Admin just logged in, so at least one active user
            self.assertGreater(len(data), 0)
            user = data[0]
            self.assertIn("username", user)
            self.assertIn("last_active", user)


# ============================================================================
# update_role's scope guards, tested on the function. The legacy route
# /api/manage/role is closed (ADR-0020) and POST /api/v2/admin/role is
# admin-only, so no route reaches the manager branches today. A denial is
# {"status": "error", "message": "forbidden"}.
# ============================================================================


class TestManageRoleLegacyCompat(FlaskTest):
    def _victim(self):
        import utils.data_access as da

        return da.register_user("legacy-victim@example.com", "pass", username="legacy-victim")

    def _person_in_herd(self, user, herd):
        """The owner role needs the account linked to a person in the herd's membership."""
        membership = db.Herd.get_by_id(herd.id).membership or db.Membership.create(membership_status="active")
        db.Herd.update(membership=membership).where(db.Herd.id == herd.id).execute()
        db.Member.create(membership=membership, role="familjemedlem", first_name="Test", last_name="Ägare", user=user)

    def test_manager_can_grant_manager_via_manage_role_in_own_gb(self):
        """A manager may grant roles in her own genebank."""
        victim = self._victim()
        body = self._manage_role(
            self.manager, action="add", role="manager", user=victim.id, genebank=self.genebanks[0].id
        )
        self.assertEqual(body["status"], "updated")

    def test_manager_can_grant_viewer_via_manage_role_in_own_gb(self):
        victim = self._victim()
        body = self._manage_role(
            self.manager, action="add", role="viewer", user=victim.id, genebank=self.genebanks[0].id
        )
        self.assertEqual(body["status"], "updated")

    def test_manager_cannot_grant_admin_via_manage_role(self):
        """update_role() has never permitted managers to grant admin."""
        victim = self._victim()
        body = self._manage_role(self.manager, action="add", role="admin", user=victim.id)
        self.assertEqual(body, {"status": "error", "message": "forbidden"})

    def _manage_role(self, actor, **body):
        """update_role as `actor`; returns its answer."""
        return da.update_role(body, actor.uuid)

    def test_manager_cannot_grant_global_role_with_own_genebank_id(self):
        """The genebank in the body must not authorize admin or
        matrikel_admin — neither role has a genebank scope."""
        for role in ("admin", "matrikel_admin"):
            with self.subTest(role=role):
                body = self._manage_role(
                    self.manager,
                    action="add",
                    role=role,
                    user=self.manager.id,
                    genebank=self.genebanks[0].id,
                )
                after = db.User.get_by_id(self.manager.id)
                self.assertEqual(body, {"status": "error", "message": "forbidden"})
                self.assertFalse(after.has_role(role), f"manager became {role}: {after.privileges}")

    def test_manager_cannot_revoke_global_role_with_own_genebank_id(self):
        """A manager must not strip another user's admin or
        matrikel_admin by naming their own genebank."""
        other_admin = self._victim()  # second admin, so the last-admin guard is not what refuses
        other_admin.add_role("admin")
        other_admin.add_role("matrikel_admin")
        for role in ("admin", "matrikel_admin"):
            with self.subTest(role=role):
                body = self._manage_role(
                    self.manager,
                    action="remove",
                    role=role,
                    user=other_admin.id,
                    genebank=self.genebanks[0].id,
                )
                self.assertEqual(body, {"status": "error", "message": "forbidden"})
                self.assertTrue(db.User.get_by_id(other_admin.id).has_role(role))

    def test_manager_cannot_grant_owner_on_foreign_herd_with_own_genebank_id(self):
        """For owner the scope is the herd's real genebank — a genebank
        named in the body must not stand in for it."""
        victim = self._victim()
        foreign_herd = self.herds[2]  # genebanks[1]; the manager only manages genebanks[0]
        self.assertEqual(foreign_herd.genebank_id, self.genebanks[1].id)
        refused = {"status": "error", "message": "forbidden"}
        for extra in ({}, {"genebank": self.genebanks[0].id}):
            with self.subTest(extra=extra):
                body = self._manage_role(
                    self.manager, action="add", role="owner", user=victim.id, herd=foreign_herd.id, **extra
                )
                self.assertEqual(body, refused)
                self.assertFalse(db.User.get_by_id(victim.id).has_role("owner", foreign_herd.id))

    def test_manager_cannot_grant_owner_with_non_integer_herd_id(self):
        """The herd that is authorized must be the herd that is stored.
        Peewee's Herd.get("<id>") reads a str as a SQL condition and returned
        the first herd, which the manager did manage, while the str itself was
        stored and later coerced to the foreign herd's id."""
        victim = self._victim()
        foreign_id = self.herds[2].id  # genebanks[1]; the manager only manages genebanks[0]
        for herd in (str(foreign_id), float(foreign_id), [foreign_id]):
            for extra in ({}, {"genebank": self.genebanks[0].id}):
                with self.subTest(herd=herd, extra=extra):
                    body = self._manage_role(
                        self.manager, action="add", role="owner", user=victim.id, herd=herd, **extra
                    )
                    self.assertEqual(body["status"], "error")
                    self.assertEqual(db.User.get_by_id(victim.id).privileges, [])

    def test_manager_cannot_grant_owner_via_str_herd_id_that_resolves_to_another_herd(self):
        """The exact exploit: Postgres reads WHERE '1' as true, so
        Herd.get("1") returned the first row, a herd the manager manages,
        while "1" was stored and later meant herd 1, now in another genebank.
        (The UPDATE moves herd 1 to the end of the heap so another herd is first.)"""
        moved = self.herds[0]
        self.assertEqual(moved.id, 1)
        moved.genebank = self.genebanks[1]
        with db.DATABASE.atomic():
            # herd 1 has litters, which the genebank rule (#484) keeps in their genebank; this test needs only the move
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            moved.save()
        victim = self._victim()
        body = self._manage_role(self.manager, action="add", role="owner", user=victim.id, herd="1")
        self.assertEqual(body["status"], "error")
        self.assertEqual(db.User.get_by_id(victim.id).privileges, [])

    def test_non_integer_ids_are_malformed_for_admins_too(self):
        """The ids that scope a role must be integers for every caller (the
        v2 endpoint already requires it)."""
        victim = self._victim()
        gb = self.genebanks[0].id
        for body in (
            {"role": "owner", "herd": str(self.herds[0].id)},
            {"role": "owner", "herd": True},
            {"role": "manager", "genebank": str(gb)},
            {"role": "viewer", "genebank": float(gb)},
        ):
            with self.subTest(body=body):
                resp = self._manage_role(self.admin, action="add", user=victim.id, **body)
                self.assertEqual(resp, {"status": "error", "message": "malformed request"})
        self.assertEqual(db.User.get_by_id(victim.id).privileges, [])

    def test_manager_cannot_grant_role_with_integral_float_genebank(self):
        """1.0 == 1, so a float genebank passed the manager's scope check and
        was then stored as 1.0."""
        victim = self._victim()
        body = self._manage_role(
            self.manager, action="add", role="viewer", user=victim.id, genebank=float(self.genebanks[0].id)
        )
        self.assertEqual(body["status"], "error")
        self.assertEqual(db.User.get_by_id(victim.id).privileges, [])

    def test_manager_cannot_revoke_owner_on_foreign_herd_with_own_genebank_id(self):
        """A manager cannot revoke an owner role on a foreign herd by passing their own genebank id."""
        victim = self._victim()
        foreign_herd = self.herds[2]
        victim.add_role("owner", foreign_herd.id)
        body = self._manage_role(
            self.manager,
            action="remove",
            role="owner",
            user=victim.id,
            herd=foreign_herd.id,
            genebank=self.genebanks[0].id,
        )
        self.assertEqual(body, {"status": "error", "message": "forbidden"})
        self.assertTrue(db.User.get_by_id(victim.id).has_role("owner", foreign_herd.id))

    def test_manager_cannot_grant_owner_on_unknown_herd_with_own_genebank_id(self):
        """The herd must exist — no dangling owner entry via a body genebank."""
        victim = self._victim()
        body = self._manage_role(
            self.manager, action="add", role="owner", user=victim.id, herd=999999, genebank=self.genebanks[0].id
        )
        self.assertEqual(body["status"], "error")
        self.assertEqual(db.User.get_by_id(victim.id).privileges, [])
        victim.add_role("owner", 999999)
        body = self._manage_role(self.manager, action="remove", role="owner", user=victim.id, herd=999999)
        self.assertEqual(body["status"], "error")
        self.assertTrue(db.User.get_by_id(victim.id).has_role("owner", 999999))

    def test_manager_with_null_scope_cannot_write_dangling_owner(self):
        """An unknown herd has no genebank (None); a stored manager entry
        with a null genebank must not match it."""
        self.manager.privileges = self.manager.privileges + [{"level": "manager", "genebank": None}]
        self.manager.save()
        victim = self._victim()
        for action in ("add", "remove"):
            with self.subTest(action=action):
                body = self._manage_role(self.manager, action=action, role="owner", user=victim.id, herd=999999)
                self.assertEqual(body["status"], "error")
                self.assertEqual(db.User.get_by_id(victim.id).privileges, [])

    def test_manager_can_grant_owner_on_own_gb_herd(self):
        """The legacy SPA sends herd only; a body genebank, matching or not,
        must not change that."""
        for i, extra in enumerate(({}, {"genebank": self.genebanks[0].id}, {"genebank": self.genebanks[1].id})):
            with self.subTest(extra=extra):
                victim = da.register_user(f"owner-target-{i}@ex.se", "pass", username=f"owner-target-{i}")
                self._person_in_herd(victim, self.herds[0])
                body = self._manage_role(
                    self.manager, action="add", role="owner", user=victim.id, herd=self.herds[0].id, **extra
                )
                self.assertEqual(body, {"status": "updated"})
                self.assertTrue(db.User.get_by_id(victim.id).has_role("owner", self.herds[0].id))

    def test_admin_who_is_also_manager_can_remove_dangling_owner_entry(self):
        """An unknown herd has no genebank to scope by; admin cleanup must
        work for an admin who also holds manager, as it does for a plain admin."""
        self.admin.add_role("manager", self.genebanks[0].id)
        for extra in ({}, {"genebank": self.genebanks[0].id}):
            with self.subTest(extra=extra):
                victim = da.register_user(f"dangling-{len(extra)}@ex.se", "pass", username=f"dangling-{len(extra)}")
                victim.add_role("owner", 999999)
                body = self._manage_role(
                    self.admin, action="remove", role="owner", user=victim.id, herd=999999, **extra
                )
                self.assertEqual(body, {"status": "updated"})
                self.assertEqual(db.User.get_by_id(victim.id).privileges, [])

    def test_admin_who_is_also_manager_can_grant_owner_on_any_herd(self):
        victim = self._victim()
        self._person_in_herd(victim, self.herds[2])
        self.admin.add_role("manager", self.genebanks[0].id)
        body = self._manage_role(
            self.admin,
            action="add",
            role="owner",
            user=victim.id,
            herd=self.herds[2].id,
            genebank=self.genebanks[0].id,
        )
        self.assertEqual(body, {"status": "updated"})
        self.assertTrue(db.User.get_by_id(victim.id).has_role("owner", self.herds[2].id))

    def test_admin_can_grant_global_role_with_genebank_in_body(self):
        """The legacy SPA sends genebank (-1 when none is picked) with every
        non-owner role, admin included — admins must keep working."""
        victim = self._victim()
        for role in ("admin", "matrikel_admin"):
            with self.subTest(role=role):
                body = self._manage_role(self.admin, action="add", role=role, user=victim.id, genebank=-1)
                self.assertEqual(body, {"status": "updated"})
                self.assertTrue(db.User.get_by_id(victim.id).has_role(role))

    def test_admin_who_is_also_manager_can_grant_global_role(self):
        victim = self._victim()
        self.admin.add_role("manager", self.genebanks[0].id)
        body = self._manage_role(
            self.admin, action="add", role="matrikel_admin", user=victim.id, genebank=self.genebanks[0].id
        )
        self.assertEqual(body, {"status": "updated"})
        self.assertTrue(db.User.get_by_id(victim.id).has_role("matrikel_admin"))

    def test_manager_cannot_grant_role_in_other_gb(self):
        victim = self._victim()
        body = self._manage_role(
            self.manager, action="add", role="manager", user=victim.id, genebank=self.genebanks[1].id
        )
        self.assertEqual(body, {"status": "error", "message": "forbidden"})


# ============================================================================
# Legacy-host compatibility (utils/legacy_compat.py)
# ============================================================================


class TestLegacyHostCompat(FlaskTest):
    """Behaviour that differs by request host.

    The legacy frontend and v2 share one Flask backend, so `is_legacy_host()`
    is what keeps a restored old contract away from the v2 hosts.
    """

    LEGACY_BASE = "https://stamboken.gotlandskaninen.se"
    V2_BASE = "https://gotlandskaninen.se"

    def test_is_legacy_host_true_for_legacy_vhost(self):
        with APP.test_request_context(base_url=self.LEGACY_BASE):
            self.assertTrue(is_legacy_host())

    def test_is_legacy_host_true_ignoring_port(self):
        with APP.test_request_context(base_url="https://test.gotlandskaninen.se:8443"):
            self.assertTrue(is_legacy_host())

    def test_is_legacy_host_false_for_v2_host(self):
        with APP.test_request_context(base_url=self.V2_BASE):
            self.assertFalse(is_legacy_host())

    def test_is_legacy_host_follows_x_forwarded_host(self):
        """Fix round 1, item 5 — documents WHY nginx must set X-Forwarded-Host itself.

        ProxyFix runs with x_host=1 (herdbook.py:97), so request.host is taken from
        X-Forwarded-Host when present. A client could therefore pick the legacy branch on
        a v2 host unless the proxy overwrites the header. Every `location /api/` and
        `/api-test/` block in nginx/production/herdbook-production.conf now sets
        `proxy_set_header X-Forwarded-Host $host;` (plus X-Forwarded-Port), which is the
        guard — this test pins the behaviour that makes it necessary.
        """
        response = self.app.post(
            "/api/login",
            json={"username": "wrong", "password": "wrong"},
            base_url=self.V2_BASE,
            headers={"X-Forwarded-Host": "stamboken.gotlandskaninen.se"},
        )
        # Legacy contract, chosen purely by the forwarded header.
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.get_json())

    def _deactivate(self, user):
        import utils.database as db

        row = db.User.get_by_id(user.id)
        row.is_active = False
        row.save()

    def test_inactive_account_login_returns_null_on_legacy_host(self):
        """Fix round 1, item 3: the InactiveAccountError branch returned a truthy 401 object,
        which legacy's handleLogin reads as a logged-in user — exactly the failure ruling 7
        addresses. On a legacy host it now answers the old 200 + null; the account is still
        refused, no session is created."""
        self._deactivate(self.viewer)
        response = self.app.post(
            "/api/login",
            json={"username": self.viewer.email, "password": "pass"},
            base_url=self.LEGACY_BASE,
        )
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.get_json())

    def test_inactive_account_login_keeps_401_on_v2_host(self):
        """v2 keeps the explicit 401 so its UI can say why the login failed."""
        self._deactivate(self.viewer)
        response = self.app.post(
            "/api/login",
            json={"username": self.viewer.email, "password": "pass"},
            base_url=self.V2_BASE,
        )
        self.assertEqual(response.status_code, 401)
        self.assertIn("inaktiverat", response.get_json()["message"])

    def _google_login_not_validated(self, base_url):
        """Drive /api/login/google to the "user exists but is not validated" branch."""
        user = da.register_user("okurs@example.com", "pass", username="okurs", validated=False)
        with (
            mock.patch("herdbook._should_auto_validate_users", return_value=False),
            mock.patch("utils.external_auth.authorized", return_value=True),
            mock.patch("utils.external_auth.get_persistent", return_value="persistent-id"),
            mock.patch("utils.data_access.authenticate_with_credentials", return_value=user),
        ):
            return APP.test_client().get("/api/login/google", base_url=base_url)

    def test_non_validated_google_login_redirects_to_classroom_on_legacy_host(self):
        """Inventory rows: GET /api/login/google (3 rows) — BROKEN, fixed.

        Old production answered a non-validated Google login with a redirect to the
        Classroom course; the new text response left the
        legacy frontend on a blank page.
        """
        response = self._google_login_not_validated(self.LEGACY_BASE)
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.headers["Location"], legacy_classroom_url())

    def test_non_validated_google_login_keeps_text_on_v2_host(self):
        """v2 onboards in-app, so its hosts keep the current text response."""
        response = self._google_login_not_validated(self.V2_BASE)
        self.assertEqual(response.status_code, 200)
        self.assertIn("validerad", response.data.decode())


if __name__ == "__main__":
    unittest.main()


class TestHerdContactFormat(FlaskTest):
    def test_herd_read_keys_unchanged_for_unlinked_herd(self):
        """An unlinked herd answers as before; `contact` is the only new key, and only with private access."""
        with self.app as ctx:
            self.login(ctx, self.owner)
            owner_data = ctx.get(f"/api/herd/{self.herds[0].herd}").get_json()
        with APP.test_client(use_cookies=True) as ctx:
            self.login(ctx, self.viewer)
            viewer_data = ctx.get(f"/api/herd/{self.herds[0].herd}").get_json()
        self.assertIn("contact", owner_data)
        self.assertNotIn("contact", viewer_data)
        self.assertEqual(owner_data["name"], "owner1")
        self.assertEqual(viewer_data["email"], "o@h1")
        for key in ("contact_member_id", "contact_member", "contact_pending"):
            self.assertNotIn(key, owner_data)

    def test_manage_herd_patch_on_linked_herd_keeps_envelope(self):
        """On a herd linked to a membership (#117) a contact change gets the legacy error envelope with the text
        that points to new Stamboken; any other save answers exactly as before."""
        db.Herd.update(membership=db.Membership.create(member_number=7)).where(db.Herd.id == self.herds[0].id).execute()
        with self.app as ctx:
            self.login(ctx, self.admin)
            refused = ctx.patch("/api/manage/herd", json={"id": self.herds[0].id, "email": "ny@example.invalid"})
            saved = ctx.patch("/api/manage/herd", json={"id": self.herds[0].id, "herd_name": "Nytt namn"})
        self.assertEqual(refused.status_code, 200)
        self.assertEqual(
            refused.get_json(),
            {
                "status": "error",
                "message": "Kontaktuppgifterna ändras i nya Stamboken. Har du inte tillgång där, kontakta "
                "genbanksansvarig.",
            },
        )
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.get_json(), {"status": "updated"})
        self.assertEqual(db.Herd.get_by_id(self.herds[0].id).email, "o@h1")
