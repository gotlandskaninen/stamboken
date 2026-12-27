"""
The kullista's colour is picked from the genebank's list, with a note of its own (#735), and migration 83 over the
free text there was. Synthetic herds and rabbits only.

isort:skip_file
"""

import itertools
import uuid

import utils.data_access as da
import utils.database as db
from herdbook import APP

from tests.database_test import DatabaseTest
from tests.test_bunny_v2_api import _make_litter, _old_litter, limiter, paper_number_for
from tests.paper_photo import use_photo_client

limiter.enabled = False
_PAPER = itertools.count(7001)


class RosterColourTest(DatabaseTest):
    def setUp(self):
        APP.config["TESTING"] = True  # nosemgrep
        use_photo_client(self)
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        self.litter = _make_litter(self.herds[0])  # G1

    def login(self, username="owner"):
        return self.client.post("/api/login", json={"username": username, "password": "pass"})

    def add(self, litter=None, **fields):
        return self.client.post(f"/api/v2/breeding/{(litter or self.litter).id}/bunnies", json=fields)

    def patch(self, bunny, **fields):
        return self.client.patch(f"/api/v2/bunny/{bunny.id}", json=fields)

    def kit(self, **fields):
        return db.Bunny.create(breeding=self.litter, slot_order=1, observed_sex="female", **fields)

    def shown(self, response):
        row = response.get_json()
        row = row["bunnies"][0] if "bunnies" in row else row
        return row["observed_color"], row["color_note"]

    def test_both_fields_are_optional(self):
        self.login()
        for fields, expected in (
            ({}, (None, None)),
            ({"observed_color": "bleighe"}, ("bleighe", None)),
            ({"color_note": "lite ljus"}, (None, "lite ljus")),
            ({"observed_color": "bleighe", "color_note": "lite ljus"}, ("bleighe", "lite ljus")),
            ({"observed_color": "", "color_note": None}, (None, None)),
        ):
            with self.subTest(fields=fields):
                response = self.add(**fields)
                self.assertEqual(response.status_code, 201)
                self.assertEqual(self.shown(response), expected)

    def test_free_text_in_the_colour_field_is_refused_and_says_what_to_do(self):
        self.login()
        bunny = self.kit(observed_color="bleighe")
        for response in (self.add(observed_color="ljusbrun"), self.patch(bunny, observed_color="Bleighe ")):
            body = response.get_json()
            self.assertEqual((response.status_code, body["title"], body["field"]), (422, "unknown_color", "observed_color"))
            self.assertIn("Färganteckning", body["detail"])
        self.assertEqual(db.Bunny.get_by_id(bunny.id).observed_color, "bleighe")
        self.assertEqual(db.Bunny.select().count(), 1)

    def test_a_text_the_history_put_back_does_not_stop_the_other_fields(self):
        self.login()
        bunny = self.kit(observed_color="ljusbrun")
        response = self.patch(bunny, observed_color="ljusbrun", label="Prov")
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self.patch(bunny, observed_color="mörkbrun").status_code, 422)

    def test_each_genebank_has_its_own_list(self):
        self.login("admin")
        mellerud = _make_litter(self.herds[2])  # M3
        self.assertEqual(self.add(mellerud, observed_color="bläåh").status_code, 201)
        self.assertEqual(self.add(mellerud, observed_color="bleighe").status_code, 422)
        self.assertEqual(self.add(observed_color="bläåh").status_code, 422)

    def test_owner_family_member_and_manager_may_and_a_viewer_may_not(self):
        family = da.register_user("familj", "pass")
        membership = db.Membership.create(genebank=self.genebanks[0])
        self.herds[0].membership = membership
        self.herds[0].save()
        person = db.Member.create(
            first_name="Test", last_name="Familj", membership=membership, role="familjemedlem", user=family
        )
        db.HerdAccessGrant.create(member=person, herd=self.herds[0], granted_by=self.admin)
        bunny = self.kit()
        for username, status in (("owner", 200), ("familj", 200), ("man", 200), ("spec", 403)):
            with self.subTest(username=username):
                self.client = APP.test_client(use_cookies=True)
                self.login(username)
                response = self.patch(bunny, observed_color="stgröhn", color_note=username)
                self.assertEqual(response.status_code, status)

    def promote(self, bunny, **body):
        body.update(certificate_type="paper", paper_certificate=f"KULL-{next(_PAPER)}")
        body["paper_number"] = paper_number_for(bunny.id)
        response = self.client.post(f"/api/v2/bunny/{bunny.id}/promote", json=body)
        self.assertEqual(response.status_code, 201, response.get_json())
        return db.Individual.get(db.Individual.number == response.get_json()["individual"]["number"])

    def test_registering_the_row_takes_its_colour_and_note(self):
        self.login()
        self.litter = _old_litter(self.herds[0])
        rabbit = self.promote(self.kit(observed_color="bleighe", color_note="lite ljus"))
        self.assertEqual((rabbit.color.name, rabbit.color_note), ("bleighe", "lite ljus"))

    def test_a_retry_that_leaves_the_note_out_gets_its_rabbit_back(self):
        self.login()
        self.litter = _old_litter(self.herds[0])
        bunny = self.kit(observed_color="bleighe", color_note="lite ljus")
        body = {
            "certificate_type": "paper",
            "paper_certificate": "KULL-RETRY",
            "paper_number": paper_number_for(bunny.id),
            "registration_key": str(uuid.uuid4()),
        }
        first, second = (self.client.post(f"/api/v2/bunny/{bunny.id}/promote", json=body) for _ in range(2))
        self.assertEqual((first.status_code, second.status_code), (201, 200), second.get_json())

    def test_a_note_taken_away_in_the_dialog_stays_away(self):
        self.login()
        self.litter = _old_litter(self.herds[0])
        rabbit = self.promote(self.kit(observed_color="bleighe", color_note="lite ljus"), color_note="")
        self.assertIsNone(rabbit.color_note)

    def test_the_row_may_say_another_colour_than_the_rabbit(self):
        self.login()
        self.litter = _old_litter(self.herds[0])
        rabbit = self.promote(self.kit(observed_color="bleighe"), color="stgröhn", color_note="ny")
        self.assertEqual((rabbit.color.name, rabbit.color_note), ("stgröhn", "ny"))

    def test_swapped_rows_keep_their_own_colour_and_note(self):
        self.login()
        first = self.kit(observed_color="bleighe", color_note="a")
        second = db.Bunny.create(breeding=self.litter, slot_order=2, observed_color="stgröhn", color_note="b")
        response = self.client.post(
            f"/api/v2/breeding/{self.litter.id}/roster/reorder", json={"order": [second.id, first.id]}
        )
        self.assertEqual(
            [(r["observed_color"], r["color_note"]) for r in response.get_json()["roster"]],
            [("stgröhn", "b"), ("bleighe", "a")],
        )


class MigrationRosterColourTest(DatabaseTest):
    def test_names_stay_as_colours_and_other_text_becomes_the_note(self):
        db.Color.create(name="viltgrå", genebank=self.genebanks[0])
        g1, m3 = _make_litter(self.herds[0]), _make_litter(self.herds[2])
        rows = (
            (g1, "bleighe", ("bleighe", None)),
            (g1, "  VILTGRÅ ", ("viltgrå", None)),
            (g1, "brun med vit fläck", (None, "brun med vit fläck")),
            (g1, "bläåh", (None, "bläåh")),  # the other genebank's colour
            (m3, "Bläåh", ("bläåh", None)),
            (m3, "bleighe", (None, "bleighe")),
            (g1, "  ", (None, None)),
            (g1, None, (None, None)),
        )
        kits = [
            db.Bunny.create(breeding=litter, slot_order=slot, observed_color=text)
            for slot, (litter, text, _) in enumerate(rows)
        ]
        registered = db.Individual.create(
            number="G1-3011", origin_herd=self.herds[0], color=self.colors[0], breeding=g1
        )
        db.Bunny.update(individual=registered, fate="registered").where(db.Bunny.id == kits[2].id).execute()
        db.DATABASE.execute_sql("ALTER TABLE bunny DROP COLUMN color_note")
        db.SchemaHistory.delete().where(db.SchemaHistory.version >= 83).execute()

        db.migrate_82_to_83()
        db.SchemaHistory.delete().where(db.SchemaHistory.version == 83).execute()
        db.migrate_82_to_83()  # idempotent

        for kit, (_, text, expected) in zip(kits, rows):
            with self.subTest(text=text):
                now = db.Bunny.get_by_id(kit.id)
                self.assertEqual((now.observed_color, now.color_note), expected)
