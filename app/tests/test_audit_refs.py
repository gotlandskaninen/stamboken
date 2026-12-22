"""The names of what the change logs' numbers point at (#663): utils/audit_refs.py in the three readers."""

import json
from datetime import date
from pathlib import Path

import utils.data_access as da
import utils.database as db
import utils.matrikel as matrikel

from tests.ht_helpers import count_queries
from tests.test_member_api import MatrikelApiTest, _mk_membership, _mk_person

COLUMNS = Path(__file__).parent / "data" / "audited_columns.json"


class TestAuditRefs(MatrikelApiTest):
    def setUp(self):
        super().setUp()
        self.ms = _mk_membership(number=41)
        self.account = da.register_user("tova", "pass", username="tova")
        self.account.fullname = "Tova Testsson"
        self.account.save()
        self.person = _mk_person(self.ms, "Tova", "Testsson", user=self.account)
        self.herd, self.kit = self.herds[0], self.parents[0]
        self.disease = db.Disease.create(name="Provsjuka")

    def seed(self, table, record_id, new, old=None):
        """A row in audit_log, as the trigger writes it."""
        return db.DATABASE.execute_sql(
            "INSERT INTO audit_log (table_name, record_id, operation, old_data, new_data, changed_fields, changed_by) "
            "VALUES (%s, %s, 'UPDATE', %s::jsonb, %s::jsonb, %s, 'seeder') RETURNING id",
            (table, str(record_id), json.dumps(old or {}), json.dumps(new), list(new)),
        ).fetchone()[0]

    def admin_log(self, query="changed_by=seeder"):
        self.login()
        resp = self.client.get(f"/api/v2/admin/audit-log?{query}")
        self.assertEqual(resp.status_code, 200, resp.data)
        return resp.get_json()

    def matrikel_log(self, username):
        self.client.get("/api/logout")
        self.login(username)
        resp = self.client.get(f"/api/v2/members/audit?membership_id={self.ms.id}")
        self.assertEqual(resp.status_code, 200, resp.data)
        return resp.get_json()

    def test_every_kind_is_named_with_its_number(self):
        litter = self.breeding[0]
        db.Breeding.update(litter_number=2).where(db.Breeding.id == litter.id).execute()
        color, genebank = self.colors[0], self.genebanks[0]
        ids = {
            "user_id": (self.account.id, f"Tova Testsson (konto {self.account.id})"),
            "signature_id": (self.account.id, f"Tova Testsson (konto {self.account.id})"),
            "voided_by_user_id": (self.account.id, f"Tova Testsson (konto {self.account.id})"),
            "contact_member_id": (self.person.id, f"Tova Testsson (person {self.person.id})"),
            "membership_id": (self.ms.id, f"nr 41 (medlemskap {self.ms.id})"),
            "origin_herd_id": (self.herd.id, f"G1 (besättning {self.herd.id})"),
            "mother_id": (self.kit.id, f"G1-1911 (kanin {self.kit.id})"),
            "genebank_id": (genebank.id, f"Gotland (genbank {genebank.id})"),
            "color_id": (color.id, f"bleighe (färg {color.id})"),
            "breeding_id": (litter.id, f"kull 2 född 2021-02-01, G1 (parning {litter.id})"),
            "disease_id": (self.disease.id, f"Provsjuka (sjukdom {self.disease.id})"),
        }
        self.seed("bunny", 1, {field: id_ for field, (id_, _text) in ids.items()})
        refs = self.admin_log()["refs"]
        self.assertEqual(refs, {field: {str(id_): text} for field, (id_, text) in ids.items()})

    def test_a_row_that_is_gone_or_already_text_has_no_name(self):
        self.seed("individual", 99999, {"color_id": 99999, "breeding_id": None, "origin_herd_id": "G1", "rex": True})
        self.assertEqual(self.admin_log()["refs"], {})

    def test_an_erased_account_is_only_a_number(self):
        self.seed("authenticators", 1, {"user_id": self.account.id})
        self.assertIn("user_id", self.admin_log()["refs"])
        da.erase_account(self.account)
        body = self.admin_log()
        self.assertEqual((body["refs"], body["titles"]), ({}, {}))

    def test_an_account_without_names_shows_its_email(self):
        user = da.register_user("bara@example.com", "pass")
        db.User.update(username=None, fullname=None).where(db.User.id == user.id).execute()
        self.seed("authenticators", 1, {"user_id": user.id})
        self.assertEqual(self.admin_log()["refs"]["user_id"], {str(user.id): f"bara@example.com (konto {user.id})"})

    def test_roles_name_their_herd_and_genebank(self):
        roles = [{"level": "owner", "herd": self.herd.id}, {"level": "manager", "genebank": self.genebanks[0].id}]
        self.seed("hbuser", self.account.id, {"privileges": json.dumps(roles)}, {"privileges": "inte json"})
        refs = self.admin_log()["refs"]
        self.assertEqual(refs["herd_id"], {str(self.herd.id): f"G1 (besättning {self.herd.id})"})
        self.assertIn(str(self.genebanks[0].id), refs["genebank_id"])

    def test_an_export_names_its_rabbits_and_its_account(self):
        self.seed("individual", "export-x", {"individuals": [self.kit.id], "actor_id": self.account.id})
        refs = self.admin_log()["refs"]
        self.assertEqual(refs["individuals"], {str(self.kit.id): f"G1-1911 (kanin {self.kit.id})"})
        self.assertEqual(refs["actor_id"], {str(self.account.id): f"Tova Testsson (konto {self.account.id})"})

    def test_titles_say_what_the_row_is_about(self):
        litter = self.breeding[0]
        cases = {
            self.seed("individual", self.kit.id, {"individual_id": self.kit.id}): "Kanin G1-1911",
            # imported from the old Stamboken: only what changed, so the row's own number
            self.seed("individual", self.kit.id, {"name": "Ny"}): "Kanin G1-1911",
            self.seed("herd", self.herd.id, {"herd_id": self.herd.id}): "Besättning G1",
            self.seed("hbuser", self.account.id, {"user_id": self.account.id}): "Konto Tova Testsson",
            self.seed("weight", 5, {"individual_id": self.kit.id}): "Viktmätning, kanin G1-1911",
            self.seed("breeding", litter.id, {"breeding_id": litter.id}): "Kull utan nummer född 2021-02-01, G1",
            self.seed("bunny", 7, {"breeding_id": litter.id}): "Unge i kull utan nummer född 2021-02-01, G1",
        }
        nameless = [
            self.seed("individual", 99999, {"individual_id": 99999}),
            self.seed("hbuser", "mass-logout-2026-12-01T10:00:00", {"sessions_cleared": 3}),
            self.seed("weight", 5, {"weight": 3.2}),
        ]
        titles = self.admin_log()["titles"]
        self.assertEqual(titles, {str(id_): title for id_, title in cases.items()})
        self.assertFalse(set(map(str, nameless)) & set(titles))

    def test_the_number_of_queries_does_not_follow_the_rows(self):
        def queries():
            with count_queries() as counter:
                da.query_audit_log(changed_by="seeder", per_page=200)
            return counter["n"]

        for kit, herd, color in zip(self.parents[:1], self.herds, self.colors, strict=False):
            self.seed("individual", kit.id, {"mother_id": kit.id, "origin_herd_id": herd.id, "color_id": color.id})
        one = queries()
        for _ in range(5):
            for kit, herd, color in zip(self.parents, self.herds, self.colors, strict=False):
                self.seed("individual", kit.id, {"mother_id": kit.id, "origin_herd_id": herd.id, "color_id": color.id})
        self.assertEqual(queries(), one)

    def test_the_rabbits_history_names_no_person_or_account(self):
        """A genebank manager reads it: herd and rabbit numbers and colours, as the page shows them."""
        db.Individual.update(color=self.colors[0]).where(db.Individual.id == self.kit.id).execute()
        db.Herd.update(contact_member=self.person, membership=self.ms).where(db.Herd.id == self.herd.id).execute()
        self.login("man")
        body = self.client.get(f"/api/audit-log/individual/{self.kit.id}").get_json()
        color = self.colors[0]
        self.assertEqual(body["refs"]["color_id"], {str(color.id): f"bleighe (färg {color.id})"})
        body = self.client.get(f"/api/audit-log/herd/{self.herd.id}").get_json()
        self.assertEqual(body["data"][0]["new_data"]["contact_member_id"], self.person.id)
        self.assertEqual(set(body["refs"]), {"herd_id", "genebank_id"})

    def test_the_matrikels_log_names_accounts_only_for_full_access(self):
        payload = {"person_id": self.person.id, "user_id": self.account.id, "conveys_herd_ids": [self.herd.id]}
        matrikel.write_matrikel_audit(self.admin, "person_user_linked", self.ms, payload)
        herds = {str(self.herd.id): f"G1 (besättning {self.herd.id})"}
        for username, account in (("admin", True), ("matrikel", True), ("man", False)):
            with self.subTest(username=username):
                refs = self.matrikel_log(username)["refs"]
                self.assertEqual(refs["conveys_herd_ids"], herds)
                self.assertIn("person_id", refs)
                # by the login, as the page's Konto column does: not the account's full name
                login = {str(self.account.id): f"{self.account.username} (konto {self.account.id})"}
                self.assertEqual(refs.get("user_id"), login if account else None)

    def test_the_matrikels_log_names_no_account_its_pages_do_not_show(self):
        """An account that is neither active (the account search) nor linked (the Konto column) stays a number."""
        db.Member.update(user=self.account).where(db.Member.id == self.person.id).execute()
        payload = {"person_id": self.person.id, "user_id": self.account.id}
        matrikel.write_matrikel_audit(self.admin, "person_user_linked", self.ms, payload)
        db.User.update(is_active=False).where(db.User.id == self.account.id).execute()
        self.assertIn("user_id", self.matrikel_log("matrikel")["refs"])
        db.Member.update(user=None).where(db.Member.id == self.person.id).execute()
        self.assertNotIn("user_id", self.matrikel_log("matrikel")["refs"])

    def test_an_anonymised_persons_name_is_gone_from_the_admin_log(self):
        self.seed("herd", self.herd.id, {"contact_member_id": self.person.id})
        self.assertIn("Testsson", self.admin_log()["refs"]["contact_member_id"][str(self.person.id)])
        matrikel.unlink_member_user(self.person.id, actor=self.admin)
        matrikel.anonymize_person(db.Member.get_by_id(self.person.id), actor=self.admin)
        name = self.admin_log()["refs"]["contact_member_id"][str(self.person.id)]
        self.assertEqual(name, f"Borttagen person (person {self.person.id})")

    def test_an_anonymised_persons_account_is_not_named(self):
        """Her account is redacted in the payload, so its number is never looked up, not even when the account lives."""
        payload = {"person_id": self.person.id, "user_id": self.account.id, "source": "admin"}
        matrikel.write_matrikel_audit(self.admin, "person_user_linked", self.ms, payload)
        matrikel.unlink_member_user(self.person.id, actor=self.admin)
        matrikel.anonymize_person(db.Member.get_by_id(self.person.id), actor=self.admin)
        self.assertEqual(db.User.get_by_id(self.account.id).fullname, "Tova Testsson")
        body = self.matrikel_log("admin")
        self.assertNotIn("user_id", body["refs"])
        self.assertNotIn("Tova", json.dumps(body))

    def test_the_list_of_audited_columns_is_current(self):
        """auditLabels.test.ts reads the list and demands a Swedish label for each: a new column fails here first."""
        columns = {t: sorted(c.name for c in db.DATABASE.get_columns(t)) for t in db.AUDITED_TABLES}
        self.assertEqual(
            json.loads(COLUMNS.read_text(encoding="utf-8")),
            columns,
            f"Uppdatera {COLUMNS.name} och ge kolumnen en svensk etikett i next-app auditLabels.ts",
        )

    def test_a_litter_without_a_birth_is_named_by_its_mating(self):
        mating = db.Breeding.create(breed_date=date(2026, 5, 1), breeding_herd_id=self.herd)
        self.seed("breeding", mating.id, {"breeding_id": mating.id})
        self.assertEqual(list(self.admin_log()["titles"].values()), ["Parning 2026-05-01, G1"])
