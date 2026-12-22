"""Tests for /api/v2/members endpoints (Member Model v2 — membership rows)."""

import csv as _csv_lib
import io as _io
import json
import os
import tempfile
from datetime import date
from types import SimpleNamespace
from unittest.mock import patch

import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
import utils.matrikel as matrikel  # noqa: E402
from blueprints import members as members_routes  # noqa: E402

# The export is consumed by the importer — reuse its pure parsing helpers.
from cli.members import _group_rows, _read_rows  # noqa: E402
from herdbook import APP, limiter  # noqa: E402
from utils.members import CONSENT_TEXT_VERSION, consent_answered, effective_consent  # noqa: E402

from tests.database_test import DatabaseTest  # noqa: E402
from tests.ht_helpers import count_queries  # noqa: E402

limiter.enabled = False


def _mk_membership(number=None, status="active", **kwargs):
    return db.Membership.create(member_number=number, membership_status=status, **kwargs)


def _mk_person(membership, first, last, email=None, role="huvudmedlem", **kwargs):
    return db.Member.create(membership=membership, first_name=first, last_name=last, email=email, role=role, **kwargs)


def _answer(membership, value, text_version=CONSENT_TEXT_VERSION):
    """The membership's Koharen answer with its history row, as every writer leaves it (set_consent)."""
    db.Membership.update(publication_consent=value).where(db.Membership.id == membership.id).execute()
    db.PublicationConsentChange.create(membership=membership, value=value, text_version=text_version, source="profil")


def _consent(body):
    """A profile PATCH body: the answer and the version of the text the page showed."""
    return {"text_version": CONSENT_TEXT_VERSION, **body}


class MatrikelApiTest(DatabaseTest):
    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        self.matrikel_user = da.register_user("matrikel", "pass")
        self.matrikel_user.add_role("matrikel_admin", None)

    def login(self, username="admin", password="pass"):  # nosemgrep: hardcoded-password-default-argument
        self.client.post("/api/login", json={"username": username, "password": password})


class TestMembershipList(MatrikelApiTest):
    def setUp(self):
        super().setUp()
        self.ms1 = _mk_membership(number=6, address="Gata 1")
        _mk_person(self.ms1, "Anna", "Andersson", "anna@example.com")
        _mk_person(self.ms1, "Frida", "Andersson", role="familjemedlem")
        self.ms2 = _mk_membership(number=7)
        _mk_person(self.ms2, "Bo", "Bengtsson", "bo@example.com")
        self.ms3 = _mk_membership(status="friexemplar")
        _mk_person(self.ms3, "Biblioteket", "Visby", "bibl@example.com")

    def test_list_returns_flat_membership_rows(self):
        self.login("man")
        resp = self.client.get("/api/v2/members")
        self.assertEqual(resp.status_code, 200, resp.data)
        data = resp.get_json()
        self.assertEqual(data["total"], 3)
        row = next(r for r in data["items"] if r["member_number"] == 6)
        self.assertEqual(row["main_first_name"], "Anna")
        self.assertEqual(row["address"], "Gata 1")
        self.assertEqual(len(row["persons"]), 2)
        self.assertEqual({p["role"] for p in row["persons"]}, {"huvudmedlem", "familjemedlem"})

    def test_matrikel_admin_can_list(self):
        self.login("matrikel")
        resp = self.client.get("/api/v2/members")
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.get_json()["total"], 3)

    def test_owner_cannot_list(self):
        self.login("owner")
        self.assertEqual(self.client.get("/api/v2/members").status_code, 403)

    def test_list_unauthenticated_401(self):
        self.assertEqual(self.client.get("/api/v2/members").status_code, 401)

    def test_search_matches_person_name(self):
        self.login()
        data = self.client.get("/api/v2/members?search=bengts").get_json()
        self.assertEqual(data["total"], 1)
        self.assertEqual(data["items"][0]["member_number"], 7)

    def test_search_first_and_last_name_must_match_the_same_person(self):
        self.login()
        for search, numbers in (("Anna Andersson", [6]), ("  andersson   FRIDA ", [6]), ("Anna Bengtsson", [])):
            data = self.client.get("/api/v2/members", query_string={"search": search}).get_json()
            self.assertEqual([i["member_number"] for i in data["items"]], numbers, search)

    def test_search_words_match_an_organization_in_any_order(self):
        _mk_membership(number=30, organization_name="Kaninföreningen Norr")
        self.login()
        data = self.client.get("/api/v2/members", query_string={"search": "norr kaninföreningen"}).get_json()
        self.assertEqual([i["member_number"] for i in data["items"]], [30])

    def test_search_words_may_match_the_household_city(self):
        """#362: every word matches the person or the city, so "Anna Örebro" finds Anna in Örebro."""
        db.Membership.update(city="Örebro").where(db.Membership.id == self.ms1.id).execute()
        _mk_membership(number=30, organization_name="Kaninföreningen Norr", city="Åmål")
        self.login()
        for search, numbers in (
            ("örebro", [6]),
            ("Anna ÖREBRO", [6]),
            ("örebro frida andersson", [6]),
            ("6 örebro", [6]),
            ("Bo Örebro", []),
            ("Anna Bengtsson Örebro", []),
            ("norr åmål", [30]),
        ):
            data = self.client.get("/api/v2/members", query_string={"search": search}).get_json()
            self.assertEqual([i["member_number"] for i in data["items"]], numbers, search)

    def test_sort_newest_puts_the_highest_number_first_and_no_number_last(self):
        self.login("man")
        data = self.client.get("/api/v2/members?sort=newest").get_json()
        self.assertEqual([i["member_number"] for i in data["items"]], [7, 6, None])
        data = self.client.get("/api/v2/members?sort=newest&per_page=1&page=2").get_json()
        self.assertEqual([i["member_number"] for i in data["items"]], [6])
        self.assertEqual(self.client.get("/api/v2/members?sort=oldest").status_code, 400)

    def test_search_wildcards_match_themselves(self):
        """% and _ are characters to find, not LIKE wildcards that match every row."""
        self.login()
        for search in ("%", "_", "\\"):
            data = self.client.get("/api/v2/members", query_string={"search": search}).get_json()
            self.assertEqual(data["total"], 0, search)

    def test_search_number_and_name_together(self):
        """#467: a word that is a number may be the member number; the other words match the person."""
        self.login()
        for search, numbers in (("Anna 6", [6]), ("6 andersson", [6]), ("Anna 7", []), ("6 7", [])):
            data = self.client.get("/api/v2/members", query_string={"search": search}).get_json()
            self.assertEqual([i["member_number"] for i in data["items"]], numbers, search)

    def test_search_matches_member_number(self):
        self.login()
        data = self.client.get("/api/v2/members?search=7").get_json()
        self.assertEqual(data["total"], 1)
        self.assertEqual(data["items"][0]["member_number"], 7)

    def test_search_oversized_number_matches_nothing(self):
        self.login()
        data = self.client.get("/api/v2/members?search=99999999999").get_json()
        self.assertEqual(data["total"], 0)

    def test_search_non_ascii_digit_does_not_crash(self):
        self.login()
        resp = self.client.get("/api/v2/members?search=²")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()["total"], 0)

    def test_status_filter(self):
        self.login()
        data = self.client.get("/api/v2/members?status=friexemplar").get_json()
        self.assertEqual(data["total"], 1)
        self.assertIsNone(data["items"][0]["member_number"])

    def test_pagination(self):
        self.login()
        data = self.client.get("/api/v2/members?per_page=2&page=1").get_json()
        self.assertEqual(len(data["items"]), 2)
        self.assertEqual(data["total"], 3)

    def test_active_herds_and_filter(self):
        """#214: the G/M columns — the membership's active herds, split and filtered by genebank, not code letter."""
        db.Herd.create(herd="G9001", genebank=self.genebanks[0], membership=self.ms1, is_active=True)
        db.Herd.create(herd="m9002", genebank=self.genebanks[1], membership=self.ms2, is_active=True)
        db.Herd.create(herd="G9003", genebank=self.genebanks[0], membership=self.ms2, is_active=False)
        self.login("man")
        rows = {r["id"]: r for r in self.client.get("/api/v2/members").get_json()["items"]}
        self.assertEqual(rows[self.ms1.id]["active_herds"], [{"herd": "G9001", "letter": "G"}])
        self.assertEqual(rows[self.ms2.id]["active_herds"], [{"herd": "m9002", "letter": "M"}])
        self.assertEqual(rows[self.ms3.id]["active_herds"], [])
        for letter, membership in (("G", self.ms1), ("M", self.ms2)):
            with self.subTest(letter=letter):
                data = self.client.get(f"/api/v2/members?active_herd={letter}").get_json()
                self.assertEqual([r["id"] for r in data["items"]], [membership.id])
        for bad in ("X", "g", "GM"):
            with self.subTest(bad=bad):
                self.assertEqual(self.client.get(f"/api/v2/members?active_herd={bad}").status_code, 400)


class TestMembershipDetailAndPatch(MatrikelApiTest):
    def setUp(self):
        super().setUp()
        self.ms = _mk_membership(number=6)
        self.main = _mk_person(self.ms, "Anna", "Andersson", "anna@example.com")
        self.herds[0].membership = self.ms
        self.herds[0].save()

    def test_detail_includes_persons_herds_grants(self):
        self.login("man")
        resp = self.client.get(f"/api/v2/members/{self.ms.id}")
        self.assertEqual(resp.status_code, 200, resp.data)
        data = resp.get_json()
        self.assertEqual(data["member_number"], 6)
        self.assertEqual([p["first_name"] for p in data["persons"]], ["Anna"])
        self.assertEqual([h["herd"] for h in data["herds"]], ["G1"])
        self.assertNotIn("grants", data)
        self.assertEqual(data["persons"][0]["grants"], [])

    def test_detail_404(self):
        self.login()
        self.assertEqual(self.client.get("/api/v2/members/99999").status_code, 404)

    def test_patch_status_as_matrikel_admin_is_audited(self):
        self.login("matrikel")
        resp = self.client.patch(
            f"/api/v2/members/{self.ms.id}",
            data=json.dumps({"membership_status": "pending"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(db.Membership.get_by_id(self.ms.id).membership_status, "pending")
        audit = db.MatrikelAudit.get(db.MatrikelAudit.membership == self.ms)
        self.assertEqual(audit.action, "membership_status_changed")
        self.assertEqual(
            audit.payload,
            {"before": {"membership_status": "active"}, "after": {"membership_status": "pending"}},
        )

    def test_patch_invalid_status_400(self):
        self.login("matrikel")
        resp = self.client.patch(
            f"/api/v2/members/{self.ms.id}",
            data=json.dumps({"membership_status": "garbage"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400)

    def test_manager_cannot_patch(self):
        self.login("man")
        resp = self.client.patch(
            f"/api/v2/members/{self.ms.id}",
            data=json.dumps({"membership_status": "inactive"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 403)

    def test_patch_accepts_postal_address_alias_and_returns_split(self):
        self.login()
        resp = self.client.patch(
            f"/api/v2/memberships/{self.ms.id}",
            data=json.dumps({"postal_address": "62355 Visby"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        body = resp.get_json()
        self.assertEqual(
            (body["postal_code"], body["city"], body["postal_address"]), ("623 55", "Visby", "623 55 Visby")
        )
        audit = db.MatrikelAudit.get(db.MatrikelAudit.action == "membership_updated")
        self.assertEqual(audit.payload["after"], {"postal_code": "623 55", "city": "Visby"})

    def test_patch_rejects_both_address_layouts(self):
        self.login()
        resp = self.client.patch(
            f"/api/v2/memberships/{self.ms.id}",
            data=json.dumps({"postal_address": "62355 Visby", "city": "Visby"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertEqual(resp.get_json()["detail"], "Ange antingen postal_address eller postal_code/city")

    def test_patch_trims_address(self):
        self.login()
        resp = self.client.patch(
            f"/api/v2/memberships/{self.ms.id}",
            data=json.dumps({"address": "  Gatan 1  "}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.get_json()["address"], "Gatan 1")
        self.assertEqual(
            db.MatrikelAudit.get(db.MatrikelAudit.action == "membership_updated").payload["after"],
            {"address": "Gatan 1"},
        )

    def test_patch_structured_keys_validated(self):
        self.login()
        resp = self.client.patch(
            f"/api/v2/memberships/{self.ms.id}",
            data=json.dumps({"postal_code": "ABC"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400)
        resp = self.client.patch(
            f"/api/v2/memberships/{self.ms.id}",
            data=json.dumps({"city": "y" * 101}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400)
        # Non-parsing legacy alias lands whole in city — the cap still applies.
        resp = self.client.patch(
            f"/api/v2/memberships/{self.ms.id}",
            data=json.dumps({"postal_address": "Box " + "y" * 100}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertEqual(resp.get_json()["detail"], "Postort får vara högst 100 tecken")
        self.assertIsNone(db.Membership.get_by_id(self.ms.id).city)


class TestSelfService(MatrikelApiTest):
    def setUp(self):
        super().setUp()
        self.linked_user = da.register_user("linked@example.com", "pass", username="linked")
        self.ms = _mk_membership(number=8, address="Gata 2")
        self.person = _mk_person(self.ms, "Linked", "User", "linked@example.com", user=self.linked_user)

    def test_get_me(self):
        self.login("linked")
        resp = self.client.get("/api/v2/members/me")
        self.assertEqual(resp.status_code, 200, resp.data)
        data = resp.get_json()
        self.assertEqual(data["first_name"], "Linked")
        self.assertEqual(data["membership"]["member_number"], 8)

    def test_get_me_orphan_404(self):
        da.register_user("orphan@example.com", "pass", username="orphan")
        self.login("orphan")
        self.assertEqual(self.client.get("/api/v2/members/me").status_code, 404)

    def test_get_me_unauthenticated_401(self):
        self.assertEqual(self.client.get("/api/v2/members/me").status_code, 401)

    def test_patch_contact_updates_person_and_membership_address(self):
        self.login("linked")
        resp = self.client.patch(
            "/api/v2/members/me/contact",
            data=json.dumps({"phone": "+46701234567", "address": "Box 1"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(db.Member.get_by_id(self.person.id).phone, "+46701234567")
        self.assertEqual(db.Membership.get_by_id(self.ms.id).address, "Box 1")

    def test_patch_contact_invalid_email_400(self):
        self.login("linked")
        resp = self.client.patch(
            "/api/v2/members/me/contact",
            data=json.dumps({"email": "not-an-email"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400)

    def test_patch_consent_writes_membership(self):
        self.login("linked")
        resp = self.client.patch(
            "/api/v2/members/me/consent",
            data=json.dumps(_consent({"email": True})),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertTrue(db.Membership.get_by_id(self.ms.id).publication_consent.get("email"))
        self.assertEqual(
            resp.get_json()["publication_consent"],
            {"name": False, "phone": False, "email": True, "address": False},
        )

    def test_patch_consent_rejects_non_boolean(self):
        self.login("linked")
        resp = self.client.patch(
            "/api/v2/members/me/consent",
            data=json.dumps(_consent({"email": "false"})),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertFalse((db.Membership.get_by_id(self.ms.id).publication_consent or {}).get("email", False))

    def test_patch_consent_merges_onto_the_stored_answer(self):
        """The body is a PARTIAL update: keys the member did not
        submit keep their stored value, and no key is invented for them."""
        _answer(self.ms, {"email": True})
        self.login("linked")
        resp = self.client.patch(
            "/api/v2/members/me/consent",
            data=json.dumps(_consent({"phone": True})),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(db.Membership.get_by_id(self.ms.id).publication_consent, {"email": True, "phone": True})
        self.assertEqual(
            resp.get_json()["publication_consent"],
            {"name": False, "phone": True, "email": True, "address": False},
        )

    def test_withdrawn_consent_stays_withdrawn_in_the_koharen_export(self):
        """GDPR: a withdrawal must survive the next partial save of another
        switch — the export's e-post cell stays blank."""
        _answer(self.ms, {"name": True, "email": True})
        db.Herd.create(herd="G9008", genebank=self.genebanks[0], membership=self.ms, is_active=True)
        self.person.phone = "070-9"
        self.person.save()
        self.login("linked")
        for body in ({"phone": True}, {"email": False}):
            resp = self.client.patch(
                "/api/v2/members/me/consent",
                data=json.dumps(_consent(body)),
                content_type="application/json",
            )
            self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(
            db.Membership.get_by_id(self.ms.id).publication_consent, {"name": True, "email": False, "phone": True}
        )

        self.client.get("/api/logout")
        self.login("matrikel")
        resp = self.client.get("/api/v2/members/koharen-export")
        self.assertEqual(resp.status_code, 200, resp.data)
        rows = list(_csv_lib.reader(_io.StringIO(resp.get_data(as_text=True).lstrip("\ufeff"))))
        row = next(r for r in rows[1:] if r[0] == "G9008")
        self.assertEqual(row[2], "070-9")  # Telefon — the key that was granted
        self.assertEqual(row[3], "")  # E-post — the withdrawal held

    def test_malformed_stored_consent_is_not_consent(self):
        """Fail-closed: only a literal JSON true publishes. A stored
        "false" or 1 — a legacy or hand-edited blob the PATCH route would have
        refused — must not print in the Koharen export (bool("false") is True),
        GET /me must report it as off, and the next partial save must persist
        it as false instead of carrying the coercion forward."""
        _answer(self.ms, {"name": True, "email": "false", "phone": 1})
        db.Herd.create(herd="G9008", genebank=self.genebanks[0], membership=self.ms, is_active=True)
        self.person.phone = "070-9"
        self.person.save()

        self.login("matrikel")
        resp = self.client.get("/api/v2/members/koharen-export")
        self.assertEqual(resp.status_code, 200, resp.data)
        rows = list(_csv_lib.reader(_io.StringIO(resp.get_data(as_text=True).lstrip("\ufeff"))))
        row = next(r for r in rows[1:] if r[0] == "G9008")
        self.assertEqual(row[1], "Linked User")  # Namn — the one literal true
        self.assertEqual(row[2], "")  # Telefon — 1 is not consent
        self.assertEqual(row[3], "")  # E-post — "false" is not consent

        self.client.get("/api/logout")
        self.login("linked")
        me = self.client.get("/api/v2/members/me").get_json()
        self.assertEqual(me["publication_consent"], {"name": True, "phone": False, "email": False, "address": False})
        self.assertTrue(me["consent_answered"])
        resp = self.client.patch(
            "/api/v2/members/me/consent", data=json.dumps(_consent({"address": True})), content_type="application/json"
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(
            db.Membership.get_by_id(self.ms.id).publication_consent,
            {"name": True, "email": False, "phone": False, "address": True},
        )

    def test_an_answer_to_an_older_text_is_asked_again(self):
        """5.11: a new text that says more applies only after a new answer. The old profile asked about the member
        directory ("profil-2025"): nothing is chosen, and the same answer to this question is recorded."""
        _answer(self.ms, EVERYTHING, "profil-2025")
        self.login("linked")
        me = self.client.get("/api/v2/members/me").get_json()
        self.assertEqual((me["consent_answered"], me["publication_consent"]), (False, dict.fromkeys(EVERYTHING, False)))
        resp = self.client.patch("/api/v2/members/me/consent", json=_consent(EVERYTHING))
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertTrue(resp.get_json()["consent_answered"])
        last = db.PublicationConsentChange.select().order_by(db.PublicationConsentChange.id.desc()).first()
        self.assertEqual((last.value, last.text_version, last.source), (EVERYTHING, CONSENT_TEXT_VERSION, "profil"))

    def test_an_answer_to_another_text_version_is_refused(self):
        """An old tab (the previous profile, or a page opened before the question changed) sends no or another
        version: refused with a reload message, and nothing is written."""
        self.login("linked")
        for version in (None, "profil-2025", "2026-11-18"):
            body = {"name": True} if version is None else {"name": True, "text_version": version}
            with self.subTest(version=version):
                resp = self.client.patch("/api/v2/members/me/consent", json=body)
                self.assertEqual((resp.status_code, resp.get_json()["title"]), (409, "Ladda om sidan"), resp.data)
        self.assertFalse(db.PublicationConsentChange.select().exists())
        self.assertEqual(db.Membership.get_by_id(self.ms.id).publication_consent, {})

    def test_me_says_whether_the_koharen_question_applies(self):
        """The question is about a herd: only an active herd in a genebank makes the profile ask it."""
        self.login("linked")
        for herd, active, asked in (("G9008", False, False), ("GX1", True, False), ("M9208", True, True)):
            db.Herd.create(herd=herd, genebank=self.genebanks[0], membership=self.ms, is_active=active)
            with self.subTest(herd=herd):
                self.assertIs(self.client.get("/api/v2/members/me").get_json()["has_active_herd"], asked)

    def test_non_object_stored_consent_is_never_answered(self):
        """A JSONB array or scalar in publication_consent is neither consent nor
        an answer — the export falls back to "ej angivet"."""
        for blob in (["email"], "email", 1):
            row = SimpleNamespace(publication_consent=blob)
            self.assertEqual(effective_consent(row), {k: False for k in ("name", "phone", "email", "address")})
            self.assertFalse(consent_answered(row))

    def test_patch_consent_empty_body_400(self):
        """Never a silent no-op: {} would leave the row at "ej angivet"."""
        self.login("linked")
        resp = self.client.patch(
            "/api/v2/members/me/consent",
            data=json.dumps(_consent({})),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertEqual(resp.content_type, "application/problem+json")
        self.assertEqual(resp.get_json()["title"], "Inga publiceringsval angivna")

    def test_patch_consent_unknown_key_400(self):
        self.login("linked")
        resp = self.client.patch(
            "/api/v2/members/me/consent",
            data=json.dumps(_consent({"herd": True})),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertEqual(resp.get_json()["title"], "Ogiltigt fält")
        self.assertEqual(db.Membership.get_by_id(self.ms.id).publication_consent, {})

    def test_get_me_reports_consent_answered(self):
        """{} = never answered — the profil page sends all four keys
        on the first save so an all-off answer is still recorded."""
        self.login("linked")
        self.assertFalse(self.client.get("/api/v2/members/me").get_json()["consent_answered"])
        resp = self.client.patch(
            "/api/v2/members/me/consent",
            data=json.dumps(_consent({"name": False})),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertTrue(resp.get_json()["consent_answered"])
        self.assertTrue(self.client.get("/api/v2/members/me").get_json()["consent_answered"])

    def test_patch_contact_refuses_after_anonymization(self):
        """GDPR: the route reads the person at request start, so an
        anonymization committed in between would have the body's phone written
        straight back onto the scrubbed row. The re-read under the membership
        lock must answer 409 and leave the row scrubbed."""
        self.login("linked")
        stale = db.Member.get_by_id(self.person.id)  # what the route reads at request start
        # the request's session was loaded before the erasure closed the account (#190)
        with patch.object(matrikel, "erase_account"):
            matrikel.anonymize_person(db.Member.get_by_id(self.person.id), self.matrikel_user)
        with patch.object(members_routes, "_member_for_current_user", return_value=stale):
            resp = self.client.patch(
                "/api/v2/members/me/contact",
                data=json.dumps({"phone": "+46701234567", "address": "Box 1"}),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 409, resp.data)
        self.assertEqual(resp.content_type, "application/problem+json")
        self.assertEqual(resp.get_json()["title"], "Kontot är inte längre kopplat")
        person = db.Member.get_by_id(self.person.id)
        self.assertIsNone(person.phone)
        self.assertEqual(
            (person.first_name, person.last_name), (matrikel.ANONYMIZED_FIRST_NAME, matrikel.ANONYMIZED_LAST_NAME)
        )
        self.assertIsNone(person.user_id)
        # Erasing the household's only person cleared its address; the
        # refused PATCH must not have written "Box 1" back.
        self.assertIsNone(db.Membership.get_by_id(self.ms.id).address)

    OTHER_ROLES = ("familjemedlem", "skotare")

    def _login_other(self, role):
        """A person in the main member's membership with an account of their own, logged in."""
        user = da.register_user(f"{role}@example.com", "pass", username=role)
        person = _mk_person(self.ms, role.title(), "Person", f"{role}@example.com", role=role, user=user)
        self.client.get("/api/logout")  # a login while logged in keeps the earlier account
        self.login(role)
        return person

    def test_a_family_member_and_a_keeper_change_their_own_phone(self):
        """#139: every person changes their own phone; the main member's row stays as it was."""
        for role in self.OTHER_ROLES:
            with self.subTest(role=role):
                person = self._login_other(role)
                resp = self.client.patch("/api/v2/members/me/contact", json={"phone": " 070-0000001 "})
                self.assertEqual(resp.status_code, 200, resp.data)
                self.assertEqual((resp.get_json()["id"], resp.get_json()["phone"]), (person.id, "070-0000001"))
                self.assertEqual(db.Member.get_by_id(person.id).phone, "070-0000001")
                self.assertIsNone(db.Member.get_by_id(self.person.id).phone)
                audit = db.MatrikelAudit.select().order_by(db.MatrikelAudit.id.desc()).first()
                self.assertEqual((audit.action, audit.actor_id), ("kontakt_andrad", person.user_id))
                self.assertEqual(audit.payload, {"person_id": person.id, "fields": ["phone"], "source": "profil"})

    def test_only_the_main_member_changes_the_household(self):
        """The address and the Koharen answer belong to the household: 403, and nothing in the same body is saved,
        neither a phone nor a code for a new e-mail address."""
        for role in self.OTHER_ROLES:
            person = self._login_other(role)
            for path, body in (
                ("contact", {"address": "Box 1", "phone": "070-0000001"}),
                ("contact", {"postal_code": "62355", "email": "ny@example.org"}),
                ("contact", {"city": None}),
                ("consent", _consent({"email": True})),
            ):
                with self.subTest(role=role, body=body):
                    resp = self.client.patch(f"/api/v2/members/me/{path}", json=body)
                    self.assertEqual((resp.status_code, resp.get_json()["title"]), (403, "Endast huvudmedlem"))
                    ms = db.Membership.get_by_id(self.ms.id)
                    self.assertEqual(
                        (ms.address, ms.postal_code, ms.city, ms.publication_consent), ("Gata 2", None, None, {})
                    )
                    self.assertIsNone(db.Member.get_by_id(person.id).phone)
                    self.assertFalse(db.LoginCode.select().exists())

    def test_a_page_left_from_before_a_change_of_login_saves_nothing(self):
        """The form names the person it showed: neither a phone nor a code for a new address goes to another one."""
        shown = self.person.id
        for role in self.OTHER_ROLES:
            person = self._login_other(role)
            for body in ({"phone": "070-0000001"}, {"email": "ny@example.org"}):
                with self.subTest(role=role, body=body):
                    resp = self.client.patch("/api/v2/members/me/contact", json={"person_id": shown, **body})
                    self.assertEqual((resp.status_code, resp.get_json()["title"]), (409, "Annan inloggning"))
                    self.assertIsNone(db.Member.get_by_id(person.id).phone)
                    self.assertFalse(db.LoginCode.select().exists())
            resp = self.client.patch(
                "/api/v2/members/me/contact", json={"person_id": person.id, "phone": "070-0000001"}
            )
            self.assertEqual(resp.status_code, 200, resp.data)

    def test_an_address_changed_since_the_page_was_shown_is_not_mixed(self):
        """The three parts are one address: a correction made on an old one is refused, with the whole request."""
        self.login("linked")
        shown = {"address": "Gata 2", "postal_code": "", "city": ""}  # None is shown as an empty field
        new = {"address": "Gata 3", "postal_code": "", "city": ""}
        resp = self.client.patch("/api/v2/members/me/contact", json={**new, "shown_address": shown})
        self.assertEqual(resp.status_code, 200, resp.data)
        db.Membership.update(address="Nygatan 1", postal_code="623 55", city="Visby").where(
            db.Membership.id == self.ms.id
        ).execute()
        for stale in (new, "Gata 3"):
            with self.subTest(stale=stale):
                resp = self.client.patch(
                    "/api/v2/members/me/contact",
                    json={**new, "address": "Gata 4", "phone": "070-0000001", "shown_address": stale},
                )
                self.assertEqual((resp.status_code, resp.get_json()["title"]), (409, "Adressen har ändrats"))
                ms = db.Membership.get_by_id(self.ms.id)
                self.assertEqual((ms.address, ms.postal_code, ms.city), ("Nygatan 1", "623 55", "Visby"))
                self.assertIsNone(db.Member.get_by_id(self.person.id).phone)

    def test_get_me_carries_structured_address_and_main_member_name(self):
        self.ms.postal_code, self.ms.city = "623 55", "Visby"
        self.ms.save()
        self.login("linked")
        data = self.client.get("/api/v2/members/me").get_json()
        self.assertEqual(data["membership"]["postal_code"], "623 55")
        self.assertEqual(data["membership"]["city"], "Visby")
        self.assertEqual(data["membership"]["postal_address"], "623 55 Visby")
        self.assertEqual(data["main_member_name"], "Linked User")

    def test_main_member_name_for_family_and_skotare_callers(self):
        for role, username, email in (
            ("familjemedlem", "fam2", "fam2@example.com"),
            ("skotare", "sko2", "sko2@example.com"),
        ):
            user = da.register_user(email, "pass", username=username)
            _mk_person(self.ms, role.title(), "Person", email, role=role, user=user)
            self.login(username)
            self.assertEqual(self.client.get("/api/v2/members/me").get_json()["main_member_name"], "Linked User")

    def test_main_member_name_null_without_active_main(self):
        self.person.role = "familjemedlem"
        self.person.save()
        self.login("linked")
        self.assertIsNone(self.client.get("/api/v2/members/me").get_json()["main_member_name"])

    def test_main_member_name_for_organization_contact(self):
        self.ms.organization_name = "Exempelby museum"
        self.ms.save()
        self.login("linked")
        for first, last, expected in [("", "", "Exempelby museum"), (" Bo ", " Exempel ", "Bo Exempel")]:
            with self.subTest(first=first):
                db.Member.update(first_name=first, last_name=last).where(db.Member.id == self.person.id).execute()
                self.assertEqual(self.client.get("/api/v2/members/me").get_json()["main_member_name"], expected)

    def test_patch_contact_structured_address_round_trip(self):
        self.login("linked")
        resp = self.client.patch(
            "/api/v2/members/me/contact",
            data=json.dumps({"address": "Storgatan 2", "postal_code": "62355", "city": " Visby "}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        body = resp.get_json()["membership"]
        self.assertEqual(
            (body["postal_code"], body["city"], body["postal_address"]), ("623 55", "Visby", "623 55 Visby")
        )
        ms = db.Membership.get_by_id(self.ms.id)
        self.assertEqual((ms.address, ms.postal_code, ms.city), ("Storgatan 2", "623 55", "Visby"))

    def test_patch_contact_bad_postnummer_400(self):
        self.login("linked")
        resp = self.client.patch(
            "/api/v2/members/me/contact",
            data=json.dumps({"postal_code": "6235"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertEqual(resp.get_json()["title"], "Ogiltigt postnummer")
        self.assertEqual(resp.get_json()["detail"], "Postnummer ska vara fem siffror")

    def test_patch_contact_city_too_long_400(self):
        self.login("linked")
        resp = self.client.patch(
            "/api/v2/members/me/contact",
            data=json.dumps({"city": "x" * 101}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertEqual(resp.get_json()["detail"], "Postort får vara högst 100 tecken")

    def test_patch_contact_ignores_postal_address_alias(self):
        """Self-service never accepted the legacy alias — the helper must not smuggle it in."""
        self.ms.postal_code, self.ms.city = "623 55", "Visby"
        self.ms.save()
        self.login("linked")
        resp = self.client.patch(
            "/api/v2/members/me/contact",
            data=json.dumps({"postal_address": "999 99 Annanstans"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        ms = db.Membership.get_by_id(self.ms.id)
        self.assertEqual((ms.postal_code, ms.city), ("623 55", "Visby"))

    def test_patch_contact_writes_only_changed_columns(self):
        """The self-service PATCH saved the person
        and the membership it read at request start in full. That writes
        member.user_id back (undoing — or resurrecting — a link committed in
        between) and membership_status back (restoring herd access after a
        concurrent flip to inactive). Both UPDATEs must carry only what the body
        changed."""
        self.login("linked")
        with (
            patch.object(db.Member, "save", autospec=True, side_effect=db.Member.save) as person_spy,
            patch.object(db.Membership, "save", autospec=True, side_effect=db.Membership.save) as ms_spy,
        ):
            resp = self.client.patch(
                "/api/v2/members/me/contact",
                data=json.dumps({"phone": "+46701234567", "address": "Box 9"}),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200, resp.data)
        # Compare by field NAME: Field.__eq__ builds an Expression, so `in`/`not in`
        # over a list of Fields would be meaningless.
        person_only = {f.name for f in person_spy.call_args.kwargs["only"]}
        self.assertIn("phone", person_only)
        self.assertIn("updated_at", person_only)
        self.assertNotIn("user", person_only)
        ms_only = {f.name for f in ms_spy.call_args.kwargs["only"]}
        self.assertIn("address", ms_only)
        self.assertIn("updated_at", ms_only)
        self.assertNotIn("membership_status", ms_only)
        person = db.Member.get_by_id(self.person.id)
        self.assertEqual((person.phone, person.user_id), ("+46701234567", self.linked_user.id))
        self.assertEqual(db.Membership.get_by_id(self.ms.id).address, "Box 9")

    def test_patch_consent_writes_only_the_consent_column(self):
        """Same rule for the consent route: it must never carry membership_status
        (or the address) along from its stale read."""
        self.login("linked")
        with patch.object(db.Membership, "save", autospec=True, side_effect=db.Membership.save) as ms_spy:
            resp = self.client.patch(
                "/api/v2/members/me/consent",
                data=json.dumps(_consent({"email": True})),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual({f.name for f in ms_spy.call_args.kwargs["only"]}, {"publication_consent", "updated_at"})
        self.assertTrue(db.Membership.get_by_id(self.ms.id).publication_consent.get("email"))

    def test_patch_contact_clears_with_null(self):
        self.ms.postal_code, self.ms.city = "623 55", "Visby"
        self.ms.save()
        self.login("linked")
        resp = self.client.patch(
            "/api/v2/members/me/contact",
            data=json.dumps({"postal_code": None, "city": ""}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        ms = db.Membership.get_by_id(self.ms.id)
        self.assertEqual((ms.postal_code, ms.city), (None, None))

    # Both self-service writes authorize on a row read at request start. Each
    # test below drives ONE rejected condition by handing the route that stale
    # read — what a writer committing between the read and the membership lock
    # leaves behind — and asserts the route re-decides on the row it finds
    # under the lock instead of saving.

    SELF_SERVICE_WRITES = (
        ("/api/v2/members/me/contact", {"phone": "+46701234567", "address": "Box 1"}),
        ("/api/v2/members/me/consent", _consent({"email": True})),
    )

    def _assert_both_writes_refuse(self, stale, status, title, address="Gata 2"):
        for path, body in self.SELF_SERVICE_WRITES:
            # The post-state assertions live INSIDE the subTest so a regression
            # is attributed to the route that wrote — not to whichever ran last.
            with self.subTest(path=path):
                with patch.object(members_routes, "_member_for_current_user", return_value=stale):
                    resp = self.client.patch(path, data=json.dumps(body), content_type="application/json")
                self.assertEqual(resp.status_code, status, resp.data)
                self.assertEqual(resp.content_type, "application/problem+json")
                self.assertEqual(resp.get_json()["title"], title)
                person = db.Member.get_by_id(self.person.id)
                ms = db.Membership.get_by_id(self.ms.id)
                self.assertIsNone(person.phone)
                self.assertEqual(ms.address, address)
                self.assertEqual(ms.publication_consent, {})

    def test_self_service_writes_refuse_a_demotion_committed_under_the_lock(self):
        """The role read at request start is stale: a main-member swap that commits
        in between would leave an ex-huvudmedlem writing the household's address
        and publication consent."""
        self.login("linked")
        other = _mk_person(self.ms, "Ny", "Huvud", "ny@example.com", role="familjemedlem")
        stale = db.Member.get_by_id(self.person.id)  # still huvudmedlem
        matrikel.swap_main_member(self.ms, other, self.matrikel_user)
        self._assert_both_writes_refuse(stale, 403, "Endast huvudmedlem")

    def test_self_service_writes_refuse_after_the_account_is_unlinked(self):
        self.login("linked")
        stale = db.Member.get_by_id(self.person.id)
        matrikel.unlink_member_user(self.person.id, actor=self.matrikel_user)
        self._assert_both_writes_refuse(stale, 409, "Kontot är inte längre kopplat")

    def test_self_service_writes_refuse_an_ended_person(self):
        self.login("linked")
        stale = db.Member.get_by_id(self.person.id)
        # Raw update: the person is the active huvudmedlem, so soft_delete_person
        # refuses it — the ENDED STATE is what this test needs, not the operation.
        db.Member.update(end_date=date.today()).where(db.Member.id == self.person.id).execute()
        self._assert_both_writes_refuse(stale, 409, "Kontot är inte längre kopplat")

    def test_self_service_writes_refuse_after_anonymization(self):
        self.login("linked")
        stale = db.Member.get_by_id(self.person.id)
        with patch.object(matrikel, "erase_account"):  # sessions loaded before the erasure closed the account (#190)
            matrikel.anonymize_person(db.Member.get_by_id(self.person.id), self.matrikel_user)
        # The sole person's erasure cleared the household address (no stale "Box 1" either).
        self._assert_both_writes_refuse(stale, 409, "Kontot är inte längre kopplat", address=None)


MATR_HEADER = [
    "G",
    "M",
    "Nr",
    "Namn Efternamn",
    "Adress",
    "Postnummer",
    "Postort",
    "Telefonnr",
    "e-postadress",
    "Bet senast",
    "Noteringar",
    "Fakturamottagare",
    "Fakturaadress",
    "Fakturapostnummer",
    "Fakturapostort",
    "E-post för faktura",
    "Fakturareferens",
    "c/o",
]


class TestStatsAndExport(MatrikelApiTest):
    def setUp(self):
        super().setUp()
        today = date.today()
        self.ms_a = _mk_membership(
            number=1,
            joined_date=date(today.year, 1, 2),
            address="Adagatan 3",
            postal_code="123 45",
            city="Visby",
        )
        _mk_person(self.ms_a, "Ada", "A", "ada@example.com", phone="070-1111111")
        _mk_person(self.ms_a, "Alf", "A", "alf@example.com", role="familjemedlem", phone="070-2222222")
        # Herd G1 (from the DatabaseTest fixture) makes the G flag true.
        self.herds[0].membership = self.ms_a
        self.herds[0].save()
        ms_b = _mk_membership(number=2, status="inactive", joined_date=date(today.year - 2, 1, 1))
        _mk_person(ms_b, "Bi", "B", "bi@example.com")
        ms_free = _mk_membership(status="friexemplar", address="Biblioteksgatan 1")
        _mk_person(ms_free, "Biblioteket", "Visby")

    def _export_rows(self):
        resp = self.client.get("/api/v2/members/export")
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertTrue(resp.data.startswith("\ufeff".encode()))
        rows = list(_csv_lib.reader(_io.StringIO(resp.data.decode("utf-8-sig"))))
        return resp, rows[0], rows[1:]

    def _reimport_export(self, response):
        with tempfile.TemporaryDirectory() as tmpdir:
            path = os.path.join(tmpdir, "export.csv")
            with open(path, "wb") as f:
                f.write(response.data)
            result = APP.test_cli_runner().invoke(args=["members", "import", path])
        self.assertEqual(result.exit_code, 0, result.output)
        return result.output

    def test_stats_counts_memberships_and_persons_separately(self):
        self.login("man")
        resp = self.client.get("/api/v2/members/stats")
        self.assertEqual(resp.status_code, 200, resp.data)
        data = resp.get_json()
        self.assertEqual(data["memberships"]["total"], 2)  # friexemplar excluded
        self.assertEqual(data["memberships"]["active"], 1)
        self.assertEqual(data["memberships"]["inactive"], 1)
        self.assertEqual(data["memberships"]["new_this_year"], 1)
        self.assertEqual(data["persons"]["total"], 3)
        self.assertEqual(data["persons"]["active"], 3)
        self.assertEqual(data["friexemplar"], 1)

    def test_export_requires_matrikel_admin(self):
        self.login("man")
        self.assertEqual(self.client.get("/api/v2/members/export").status_code, 403)

    def test_export_uses_matr_header(self):
        self.login("matrikel")
        _, header, _ = self._export_rows()
        self.assertEqual(header, MATR_HEADER)

    def test_matr_reimport_preserves_memberships_and_people(self):
        _mk_person(self.ms_a, "Kim", "af Exempel", role="familjemedlem")
        named = _mk_membership(number=12, organization_name="=Testföreningen", organization_number="552222-0002")
        db.Herd.create(herd="G13", genebank=self.genebanks[0], membership=named)
        db.Herd.create(herd="G12", genebank=self.genebanks[0])
        _mk_person(named, "Tora", "Test", email="tora@example.invalid", phone="070-12")
        _mk_person(named, "Alex", "af Test", role="familjemedlem")
        unnamed = _mk_membership(status="friexemplar", organization_name="Testbiblioteket")
        _mk_person(unnamed, "", "", email="bibliotek@example.invalid")
        _mk_membership(status="friexemplar", organization_name="Museet")
        ended = _mk_membership(
            number=14,
            organization_name="Utan aktiv huvudmedlem",
            address="Box 14",
            postal_code="123 45",
            city="Exempelby",
        )
        _mk_person(ended, "Avslutad", "Kontakt", end_date=date.today(), email="gammal@example.invalid", phone="070-14")
        _mk_person(ended, "Annan", "Person", role="familjemedlem", email="annan@example.invalid", phone="070-15")
        with db.DB_PROXY.atomic():
            matrikel.raise_counter_to(14)

        self.login("matrikel")
        response, header, rows = self._export_rows()
        self.assertEqual(
            [(r[3], r[-1]) for r in rows],
            [
                ("Biblioteket Visby", ""),
                ("Testbiblioteket", ""),
                ("Museet", ""),
                ("Ada A", ""),
                ("Alf A", ""),
                ("Kim af Exempel", ""),
                (" =Testföreningen", "c/o Tora Test"),
                ("Alex af Test", ""),
                ("Utan aktiv huvudmedlem", ""),
                ("Annan Person", ""),
            ],
        )
        self.assertEqual(header[-1], "c/o")
        by_name = {r[3]: dict(zip(header, r, strict=True)) for r in rows}
        self.assertEqual(by_name[" =Testföreningen"]["Telefonnr"], "070-12")
        self.assertEqual(by_name[" =Testföreningen"]["e-postadress"], "tora@example.invalid")
        self.assertEqual(by_name["Testbiblioteket"]["e-postadress"], "bibliotek@example.invalid")
        headless = by_name["Utan aktiv huvudmedlem"]
        self.assertEqual(
            [headless[key] for key in ("Adress", "Postnummer", "Postort", "Telefonnr", "e-postadress")],
            ["Box 14", "123 45", "Exempelby", "", ""],
        )
        self.assertNotIn(named.organization_number, response.get_data(as_text=True))

        def snapshot():
            return [
                list(model.select().order_by(model._meta.primary_key).dicts())
                for model in (db.Membership, db.Member, db.MemberNumberCounter, db.Herd)
            ]

        before = snapshot()
        self._reimport_export(response)
        self.assertEqual(snapshot(), before)

    def test_reimport_reviews_retired_friexemplar_organization_without_person(self):
        org = _mk_membership(status="friexemplar", organization_name="Testmuseet")
        self.login("matrikel")
        response, header, rows = self._export_rows()
        self.assertIn(("0", "Testmuseet"), [(r[header.index("Nr")], r[header.index("Namn Efternamn")]) for r in rows])
        self.assertEqual(self.client.delete(f"/api/v2/memberships/{org.id}").status_code, 200)
        count = db.Membership.select().count()

        output = self._reimport_export(response)

        self.assertIn(f"friexemplar Testmuseet -> membership {org.id}: inaktivt medlemskap", output)
        self.assertEqual(db.Membership.select().count(), count)
        self.assertEqual(db.Membership.get_by_id(org.id).membership_status, "inactive")
        self.assertFalse(db.Member.select().where(db.Member.membership == org).exists())

    def test_export_friexemplar_first_with_nr_zero(self):
        """friexemplar rows lead the file (as in the paper matrikel), carry
        Nr 0 and enough for the magazine mailing list."""
        self.login("matrikel")
        _, header, data_rows = self._export_rows()
        first = data_rows[0]
        self.assertEqual(first[header.index("Nr")], "0")
        self.assertEqual(first[header.index("Namn Efternamn")], "Biblioteket Visby")
        self.assertEqual(first[header.index("Adress")], "Biblioteksgatan 1")

    def test_export_excludes_inactive(self):
        self.login("matrikel")
        _, header, data_rows = self._export_rows()
        self.assertNotIn("2", {r[header.index("Nr")] for r in data_rows})
        self.assertNotIn("Bi B", {r[header.index("Namn Efternamn")] for r in data_rows})

    def test_export_excludes_pending(self):
        """MATR has no status column — a pending membership would come back
        ACTIVE on re-import, so it must not export at all."""
        ms = _mk_membership(number=77, status="pending")
        _mk_person(ms, "Pella", "Pending", "pella@example.com")
        self.login("matrikel")
        _, header, data_rows = self._export_rows()
        self.assertNotIn("77", {r[header.index("Nr")] for r in data_rows})

    def test_export_numberless_active_has_empty_nr(self):
        """A numberless ACTIVE membership stays in the mailing list with an
        empty Nr cell; the importer deliberately errors on that row so the
        anomaly is surfaced instead of re-importing as friexemplar."""
        ms = _mk_membership(number=None, status="active")
        _mk_person(ms, "Numa", "Numberless", "numa@example.com")
        self.login("matrikel")
        _, header, data_rows = self._export_rows()
        row = next(r for r in data_rows if r[header.index("Namn Efternamn")] == "Numa Numberless")
        self.assertEqual(row[header.index("Nr")], "")

    def test_export_family_row_repeats_nr_without_membership_fields(self):
        """Two rows share the Nr; membership-level cells (G/M, address,
        postal address) sit on the main row only — the family row keeps its
        own person fields."""
        self.login("matrikel")
        _, header, data_rows = self._export_rows()
        rows = [r for r in data_rows if r[header.index("Nr")] == "1"]
        self.assertEqual([r[header.index("Namn Efternamn")] for r in rows], ["Ada A", "Alf A"])
        main, family = rows

        self.assertEqual(main[header.index("G")], "G")  # herd G1 is linked
        self.assertEqual(main[header.index("M")], "")
        self.assertEqual(main[header.index("Adress")], "Adagatan 3")
        # Structured columns straight from postal_code + city.
        self.assertEqual(main[header.index("Postnummer")], "123 45")
        self.assertEqual(main[header.index("Postort")], "Visby")
        self.assertEqual(main[header.index("Telefonnr")], "070-1111111")
        self.assertEqual(main[header.index("e-postadress")], "ada@example.com")

        self.assertEqual(family[header.index("G")], "")
        self.assertEqual(family[header.index("M")], "")
        self.assertEqual(family[header.index("Adress")], "")
        self.assertEqual(family[header.index("Postnummer")], "")
        self.assertEqual(family[header.index("Postort")], "")
        self.assertEqual(family[header.index("Telefonnr")], "070-2222222")
        self.assertEqual(family[header.index("e-postadress")], "alf@example.com")

    def test_export_writes_postnummer_and_postort_columns(self):
        self.login()
        text = self.client.get("/api/v2/members/export").get_data(as_text=True).lstrip("\ufeff")
        rows = list(_csv_lib.reader(_io.StringIO(text)))
        self.assertEqual(rows[0], MATR_HEADER)
        # self.ms_a (postal_code="123 45", city="Visby") is member number 1.
        main_row = next(r for r in rows[1:] if r[2] == "1")
        self.assertEqual(main_row[5:7], ["123 45", "Visby"])

    def test_export_round_trips_through_importer(self):
        """The exported file is a valid MATR2026 import file — the registrar can
        re-import what they downloaded."""
        self.login("matrikel")
        resp = self._export_rows()[0]
        with tempfile.TemporaryDirectory() as tmpdir:
            path = os.path.join(tmpdir, "matrikel_export.csv")
            with open(path, "wb") as f:
                f.write(resp.data)
            rows, errors, file_errors = _read_rows(path)
        self.assertEqual(file_errors, [])
        self.assertEqual(errors, [])
        groups, friexemplar_groups = _group_rows(rows)
        self.assertEqual(set(groups), {1})
        self.assertEqual(len(groups[1]), 2)  # huvudmedlem + familjemedlem
        self.assertEqual(len(friexemplar_groups), 1)

    def test_export_escapes_formula_injection(self):
        ms = _mk_membership(number=3)
        _mk_person(ms, "=SUM(A1)", "Evil", "evil@example.com")
        self.login("matrikel")
        content = self.client.get("/api/v2/members/export").data.decode("utf-8-sig")
        for row in list(_csv_lib.reader(_io.StringIO(content)))[1:]:
            for cell in row:
                if cell:
                    self.assertFalse(
                        cell[0] in ("=", "+", "-", "@", "\t", "\r"),
                        f"unescaped formula-injection cell: {cell!r}",
                    )


KOHAREN_HEADER = ["Nr", "Namn", "Telefon", "E-post", "Postnummer", "Postort"]
EVERYTHING = {"name": True, "phone": True, "email": True, "address": True}


class TestKoharenExport(MatrikelApiTest):
    """
    The list of active herds in Koharen (fråga 33, spec 5.11): one row per active herd whose holder said yes, with
    the herd number as Nr and only what the holder allowed. No street address, no family member, no Nej, no {}.
    """

    def setUp(self):
        super().setUp()
        gotland, mellerud = self.genebanks
        self.full = _mk_membership(number=6, address="Gatan 1", postal_code="623 55", city="Visby")
        _answer(self.full, EVERYTHING)
        _mk_person(self.full, "Anna", "Andersson", "anna@example.com", phone="070-1")
        _mk_person(self.full, "Frida", "Andersson", "frida@example.com", role="familjemedlem", phone="070-2")
        self.partial = _mk_membership(number=7, address="Gatan 2", postal_code="621 45", city="Visby")
        _answer(self.partial, {"name": True, "phone": False, "email": True, "address": False})
        _mk_person(self.partial, "Bo", "Bengtsson", "bo@example.com", phone="070-3")
        nej = _mk_membership(number=8)
        _answer(nej, dict.fromkeys(EVERYTHING, False))
        _mk_person(nej, "Cy", "Cyklop", "cy@example.com")
        unset = _mk_membership(number=9, address="Gatan 9", postal_code="621 99", city="Visby")
        _mk_person(unset, "Ulla", "Unset", "ulla@example.com")
        inactive = _mk_membership(number=10, status="inactive")
        _answer(inactive, EVERYTHING)
        _mk_person(inactive, "In", "Aktiv")
        for herd, genebank, membership, active in (
            ("M9201", mellerud, self.full, True),
            ("G9001", gotland, self.full, True),
            ("G9005", gotland, self.full, False),  # an inactive herd of a holder who said yes
            ("GX1", gotland, self.full, True),  # "sold outside the genebank" is no herd in the list
            ("G9002", gotland, self.partial, True),
            ("G9003", gotland, nej, True),
            ("G9004", gotland, unset, True),
            ("M9202", mellerud, inactive, True),
        ):
            db.Herd.create(herd=herd, genebank=genebank, membership=membership, is_active=active)

    def _response(self):
        self.login("matrikel")
        resp = self.client.get("/api/v2/members/koharen-export")
        self.assertEqual(resp.status_code, 200, resp.data)
        return resp

    def _rows(self):
        text = self._response().get_data(as_text=True)
        self.assertTrue(text.startswith("\ufeff"))
        return list(_csv_lib.reader(_io.StringIO(text.lstrip("\ufeff"))))

    def test_one_row_per_active_herd_whose_holder_said_yes(self):
        self.assertEqual(
            self._rows(),
            [
                KOHAREN_HEADER,
                ["G9001", "Anna Andersson", "070-1", "anna@example.com", "623 55", "Visby"],
                ["G9002", "Bo Bengtsson", "", "bo@example.com", "", ""],
                ["M9201", "Anna Andersson", "070-1", "anna@example.com", "623 55", "Visby"],
            ],
        )

    def test_never_the_street_address_or_a_family_member(self):
        text = self._response().get_data(as_text=True)
        for value in ("Gatan 1", "Frida", "070-2", "frida@example.com"):
            with self.subTest(value=value):
                self.assertNotIn(value, text)

    def test_only_an_answer_to_this_question_is_listed(self):
        """5.11: a new text that says more applies only after a new answer. The old profile's yes ("profil-2025")
        and a yes without history are left out; every text that named the list and the herd number counts."""
        for number, version in ((11, "profil-2025"), (12, None), (13, "2026-11"), (14, "2026-11-18")):
            ms = _mk_membership(number=number, postal_code="621 00", city="Visby")
            _mk_person(ms, "Ny", str(number))
            db.Herd.create(herd=f"G90{number}", genebank=self.genebanks[0], membership=ms, is_active=True)
            if version is None:
                db.Membership.update(publication_consent=EVERYTHING).where(db.Membership.id == ms.id).execute()
            else:
                _answer(ms, EVERYTHING, version)
        self.assertEqual([r[0] for r in self._rows()[1:]], ["G9001", "G9002", "G9013", "G9014", "M9201"])

    def test_a_new_holder_must_answer_again(self):
        """The answer is the holder's: a swap of huvudmedlem clears it, with history, before the next export."""
        self.login("matrikel")
        frida = db.Member.get(db.Member.email == "frida@example.com")
        resp = self.client.post(f"/api/v2/memberships/{self.full.id}/main-member", json={"person_id": frida.id})
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual([r[0] for r in self._rows()[1:]], ["G9002"])
        change = db.PublicationConsentChange.select().order_by(db.PublicationConsentChange.id.desc()).first()
        self.assertEqual(
            (change.membership_id, change.value, change.source, change.user_id),
            (self.full.id, {}, "admin", self.matrikel_user.id),
        )

    def test_a_reactivated_or_added_holder_must_answer_again(self):
        """Also a huvudmedlem reactivated or added to a membership without one (an organization's new contact)."""
        db.Member.update(end_date=date.today()).where(
            db.Member.email.in_(("anna@example.com", "bo@example.com"))
        ).execute()
        matrikel.reactivate_person(db.Member.get(db.Member.email == "bo@example.com"), self.matrikel_user)
        new = {"first_name": "Ny", "last_name": "Kontakt", "role": "huvudmedlem"}
        matrikel.add_person(self.full, new, self.matrikel_user)
        for membership in (self.full, self.partial):
            with self.subTest(membership=membership.member_number):
                self.assertEqual(db.Membership.get_by_id(membership.id).publication_consent, {})
        self.assertEqual(self._rows()[1:], [])

    def test_an_answer_from_before_the_holder_never_counts(self):
        """An answer belongs to the holder who gave it. A main member changed after the answer, also before this
        check existed (no reset row), or added to a membership without one: no row until the new holder answers."""
        for membership, action, payload in (
            (self.full, "main_member_changed", {"previous_person_id": None, "new_person_id": 1}),
            (self.partial, "person_added", {"person_id": 1, "role": "huvudmedlem"}),
        ):
            db.MatrikelAudit.create(membership=membership, action=action, payload=payload)
        self.assertEqual(self._rows()[1:], [])
        _answer(self.full, EVERYTHING)  # the new holder's own answer
        self.assertEqual([r[0] for r in self._rows()[1:]], ["G9001", "M9201"])

    def test_family_member_never_stands_in_for_the_holder(self):
        db.Member.update(end_date=date.today()).where(db.Member.email == "anna@example.com").execute()
        self.assertEqual([r[0] for r in self._rows()[1:]], ["G9002"])

    def test_organization_is_listed_by_its_name_with_its_contact(self):
        db.Membership.update(organization_name="Testföreningen", organization_number="552222-0002").where(
            db.Membership.id == self.partial.id
        ).execute()
        self.assertIn(["G9002", "Testföreningen", "", "bo@example.com", "", ""], self._rows())

    def test_file_name_and_audit_row(self):
        resp = self._response()
        name = f"koharen-besattningar-{date.today().isoformat()}.csv"
        self.assertIn(f'filename="{name}"', resp.headers["Content-Disposition"])
        logged = db.AuditLog.get(db.AuditLog.table_name == "membership", db.AuditLog.operation == "READ")
        self.assertEqual((logged.new_data, logged.changed_by), ({"action": "koharen", "rows": 3}, "matrikel"))

    def test_requires_matrikel_admin(self):
        self.login("man")
        self.assertEqual(self.client.get("/api/v2/members/koharen-export").status_code, 403)

    def test_formula_injection_guarded(self):
        db.Member.update(first_name="=HYPERLINK()").where(db.Member.email == "anna@example.com").execute()
        db.Herd.update(herd="=G9001").where(db.Herd.herd == "G9001").execute()  # the herd code is free text
        self.assertEqual(self._rows()[1][:2], [" =G9001", " =HYPERLINK() Andersson"])

    def test_queries_do_not_grow_with_the_answers(self):
        """The text version of every answer is read in one query, for the export and the matrikel list."""

        def queries(url):
            with count_queries() as counter:
                self.assertEqual(self.client.get(url).status_code, 200)
            return counter["n"]

        self.login("matrikel")
        before = {url: queries(url) for url in ("/api/v2/members/koharen-export", "/api/v2/members?per_page=100")}
        for number in range(20, 26):
            ms = _mk_membership(number=number)
            _mk_person(ms, "Ny", str(number))
            db.Herd.create(herd=f"G90{number}", genebank=self.genebanks[0], membership=ms, is_active=True)
            _answer(ms, EVERYTHING)
        self.assertEqual({url: queries(url) for url in before}, before)


EXPORTS = ("/api/v2/members/address-list", "/api/v2/members/export", "/api/v2/members/koharen-export")


class TestAddressListExport(MatrikelApiTest):
    """The printer's mailing list for Koharen (#186): one row per household, nothing else from the register."""

    def setUp(self):
        super().setUp()
        last_year = str(date.today().year - 1)[-2:]
        this_year = str(date.today().year)[-2:]
        self.paid = _mk_membership(
            number=1, address="Adagatan 3", postal_code="623 55", city="Visby", payment_note=this_year
        )
        _mk_person(self.paid, "Ada", "A", "ada@example.com", phone="070-1111111")
        _mk_person(self.paid, "Alf", "A", "alf@example.com", role="familjemedlem")
        self.unpaid = _mk_membership(
            number=2, address="Bogatan 1", postal_code="123 45", city="Stad", payment_note=last_year, notes="anteckning"
        )
        _mk_person(self.unpaid, "Bo", "B", "bo@example.com")
        self.free = _mk_membership(
            status="friexemplar", address="Biblioteksgatan 1", postal_code="621 24", city="Visby", payment_note="gratis"
        )
        _mk_person(self.free, "", "Biblioteket i Visby")
        self.abroad = _mk_membership(number=3, address="Storgata 1", city="0150 Oslo Norge", payment_note=last_year)
        _mk_person(self.abroad, "Olav", "O")
        ms = _mk_membership(number=4, status="inactive", address="Cegatan 1", postal_code="111 11", city="Stad")
        _mk_person(ms, "Ce", "C")
        ms = _mk_membership(number=5, status="pending", address="Degatan 1", postal_code="111 11", city="Stad")
        _mk_person(ms, "De", "D")
        ms = _mk_membership(number=6)  # no address: the printer cannot send it
        _mk_person(ms, "Eva", "E")

    def _rows(self, query=""):
        resp = self.client.get(f"/api/v2/members/address-list{query}")
        self.assertEqual(resp.status_code, 200, resp.data)
        return list(_csv_lib.reader(_io.StringIO(resp.data.decode("utf-8-sig"))))

    def test_requires_matrikel_admin(self):
        self.login("man")
        self.assertEqual(self.client.get("/api/v2/members/address-list").status_code, 403)

    def test_one_row_per_household_sorted_by_postal_code(self):
        self.login("matrikel")
        header, *rows = self._rows()
        self.assertEqual(header, ["Nr", "Namn Efternamn", "Adress", "Postadress", "Betala nu"])
        self.assertEqual(
            rows,
            [
                ["2", "Bo B", "Bogatan 1", "123 45 Stad", ""],
                ["0", "Biblioteket i Visby", "Biblioteksgatan 1", "621 24 Visby", ""],
                ["1", "Ada A", "Adagatan 3", "623 55 Visby", ""],
                ["3", "Olav O", "Storgata 1", "0150 Oslo Norge", ""],
            ],
        )

    def test_organization_with_care_of(self):
        """An organization is the recipient with "c/o" its active huvudmedlem, and is sent without one too."""
        org = _mk_membership(
            number=7,
            organization_name="Testföreningen",
            organization_number="552222-0002",
            address="Föreningsgatan 1",
            postal_code="222 22",
        )
        _mk_person(org, "Kim", "Kontakt")
        headless = _mk_membership(status="friexemplar", organization_name="Testbiblioteket", address="Bokgatan 1")
        _mk_person(headless, "Ex", "Kontakt", end_date=date.today())
        # An imported friexemplar: the organization's name sits in the contact's name.
        self.free.organization_name = "Biblioteket i Visby"
        self.free.save()
        self.login("matrikel")
        resp = self.client.get("/api/v2/members/address-list")
        self.assertNotIn("552222", resp.get_data(as_text=True))
        names = {r[2]: r[1] for r in self._rows()[1:]}
        self.assertEqual(names["Föreningsgatan 1"], "Testföreningen, c/o Kim Kontakt")
        self.assertEqual(names["Bokgatan 1"], "Testbiblioteket")
        self.assertEqual(names["Biblioteksgatan 1"], "Biblioteket i Visby")

    def test_huvudmedlem_named_even_with_a_higher_id(self):
        ms = _mk_membership(number=8, address="Fgatan 1", postal_code="333 33")
        _mk_person(ms, "Fia", "F", role="familjemedlem")
        _mk_person(ms, "Fred", "F")
        self.login("matrikel")
        self.assertIn(["8", "Fred F", "Fgatan 1", "333 33", ""], self._rows()[1:])

    def test_household_without_huvudmedlem_gets_the_first_active_person(self):
        db.Member.update(end_date=date.today()).where(db.Member.email == "ada@example.com").execute()
        self.login("matrikel")
        self.assertIn(["1", "Alf A", "Adagatan 3", "623 55 Visby", ""], self._rows()[1:])

    def test_fee_reminder_marks_last_years_payers(self):
        self.login("matrikel")
        _, *rows = self._rows("?fee_reminder=1")
        self.assertEqual({r[0]: r[4] for r in rows}, {"2": "Betala nu", "0": "", "1": "", "3": "Betala nu"})

    def test_fee_unpaid(self):
        year = 2026
        for note, expected in (
            ("25", True),
            ("2024", True),
            (" 25 ", True),
            ("Betalt 2025-11-16 Swish", True),
            ("26", False),
            ("27", False),
            ("2026", False),
            ("Betalt 2026-11-16 Swish", False),
            ("2025 och 2026", False),  # the latest year counts
            ("gratis", False),
            ("", False),
            (None, False),
            ("1", False),
            ("2\u00b2", False),  # str.isdigit() would accept it and int() would raise
            ("tel 070-1234567", False),
        ):
            with self.subTest(note=note):
                self.assertEqual(members_routes.fee_unpaid(note, year), expected)

    def test_not_cached(self):
        self.login("matrikel")
        for url in EXPORTS:
            with self.subTest(url=url):
                self.assertEqual(self.client.get(url).headers["Cache-Control"], "no-store")

    def test_refused_on_the_demo_without_an_audit_row(self):
        self.login("matrikel")
        with patch.object(members_routes.settings.service, "demo_instance", True):
            for url in EXPORTS:
                with self.subTest(url=url):
                    self.assertEqual(self.client.get(url).status_code, 403)
        self.assertFalse(db.AuditLog.select().where(db.AuditLog.operation == "READ").exists())

    def test_escapes_formula_injection(self):
        db.Member.update(first_name="=HYPERLINK()").where(db.Member.email == "bo@example.com").execute()
        self.login("matrikel")
        self.assertEqual(self._rows()[1][1], " =HYPERLINK() B")

    def test_each_export_is_audited_without_values(self):
        self.login("matrikel")
        self._rows("?fee_reminder=1")
        self.assertEqual(self.client.get("/api/v2/members/export").status_code, 200)
        logged = list(
            db.AuditLog.select()
            .where(db.AuditLog.table_name == "membership", db.AuditLog.operation == "READ")
            .order_by(db.AuditLog.id)
        )
        self.assertEqual(
            [(r.new_data, r.changed_by) for r in logged],
            [
                ({"action": "address-list", "rows": 4, "fee_reminder": True}, "matrikel"),
                ({"action": "matr"}, "matrikel"),
            ],
        )
