"""Tests for litter number management API endpoints.

isort:skip_file
"""

import os
import shutil
import tempfile
import unittest
from datetime import date
from unittest.mock import patch

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
import utils.individual_commands as ic  # noqa: E402
import utils.settings as settings  # noqa: E402
from herdbook import APP, limiter  # noqa: E402
from moto import mock_aws  # noqa: E402
from utils import number_assets  # noqa: E402

from tests.database_test import DatabaseTest  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402

limiter.enabled = False

_USE_POSTGRES = bool(os.getenv("POSTGRES_HOST")) and bool(os.getenv("POSTGRES_DB"))


class TestCheckLitterOrder(DatabaseTest):
    """Tests for GET /api/v2/breeding/check-order."""

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()

    def _login(self, username="admin", password="pass"):  # nosemgrep: hardcoded-password-default-argument
        return self.client.post(
            "/api/login",
            json={"username": username, "password": password},
        )

    def test_returns_consistent_when_ordered(self):
        """GET /api/v2/breeding/check-order returns consistent=true when in order."""
        herd = self.herds[0]
        db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 2, 1),
            litter_number=1,
            litter_size=3,
        )
        db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 5, 1),
            litter_number=2,
            litter_size=4,
        )
        self._login()
        response = self.client.get(f"/api/v2/breeding/check-order?herd={herd.herd}&year=2030")
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertTrue(data["consistent"])

    def test_detects_inconsistent_order(self):
        """GET /api/v2/breeding/check-order detects conflicts."""
        herd = self.herds[0]
        db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 5, 1),
            litter_number=1,
            litter_size=3,
        )
        db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 2, 1),
            litter_number=2,
            litter_size=4,
        )
        self._login()
        response = self.client.get(f"/api/v2/breeding/check-order?herd={herd.herd}&year=2030")
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertFalse(data["consistent"])
        self.assertEqual(len(data["conflicts"]), 2)

    def test_requires_authentication(self):
        """Unauthenticated request returns 401."""
        response = self.client.get("/api/v2/breeding/check-order?herd=G1&year=2030")
        self.assertEqual(response.status_code, 401)

    def test_missing_params_returns_400(self):
        """Missing required params returns 400."""
        self._login()
        response = self.client.get("/api/v2/breeding/check-order")
        self.assertEqual(response.status_code, 400)


class TestCheckBeforeRegistering(DatabaseTest):
    """
    check-order with breeding_id: the server decides whether registering in that litter waits for a renumber, and
    then answers the renumber's own list (#397). An open mating counts from its mating date + 30 days, as there.
    """

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        self.client.post("/api/login", json={"username": "admin", "password": "pass"})
        herd = self.herds[0]
        self.unnumbered = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 3, 1), litter_size=3)
        # a mating with a number, due 2030-04-14: after the unnumbered litter's birth
        self.mating = db.Breeding.create(breeding_herd_id=herd, breed_date=date(2030, 3, 15), litter_number=1)

    def _check(self, litter):
        response = self.client.get(f"/api/v2/breeding/check-order?herd=G1&year=2030&breeding_id={litter.id}")
        data = response.get_json()
        pairs = [
            (c["breeding_id"], c["current_litter_number"], c["suggested_litter_number"]) for c in data["conflicts"]
        ]
        return response.status_code, data["consistent"], pairs

    def test_an_unnumbered_litter_born_before_a_numbered_mating_gets_the_renumber_list(self):
        expected = [(self.unnumbered.id, None, 1), (self.mating.id, 1, 2)]
        self.assertEqual(self._check(self.unnumbered), (200, False, expected))

    def test_the_litters_own_year_is_checked(self):
        """A birth date corrected to another year while the view was open: the litter's year, not the client's."""
        response = self.client.get(f"/api/v2/breeding/check-order?herd=G1&year=2029&breeding_id={self.unnumbered.id}")
        data = response.get_json()
        pairs = [(c["breeding_id"], c["suggested_litter_number"]) for c in data["conflicts"]]
        self.assertEqual((data["consistent"], data.get("year")), (False, 2030))
        self.assertEqual(pairs, [(self.unnumbered.id, 1), (self.mating.id, 2)])

    def test_a_numbered_litter_in_order_is_not_blocked(self):
        later = db.Breeding.create(
            breeding_herd_id=self.herds[0], birth_date=date(2030, 6, 1), litter_number=2, litter_size=3
        )
        self.assertEqual(self._check(later), (200, True, []))


class TestRenumberLitters(DatabaseTest):
    """Tests for POST /api/v2/breeding/renumber."""

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()

    def _login(self, username="admin", password="pass"):  # nosemgrep: hardcoded-password-default-argument
        return self.client.post(
            "/api/login",
            json={"username": username, "password": password},
        )

    def test_dry_run_returns_preview(self):
        """POST without confirm returns preview."""
        herd = self.herds[0]
        db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 5, 1),
            litter_number=1,
            litter_size=3,
        )
        db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 2, 1),
            litter_number=2,
            litter_size=4,
        )
        self._login()
        response = self.client.post(
            "/api/v2/breeding/renumber",
            json={"herd_id": herd.herd, "year": 2030},
        )
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertIn("changes", data)
        self.assertTrue(len(data["changes"]) > 0)
        # Verify data wasn't changed (dry run)
        b1 = (
            db.Breeding.select()
            .where(
                db.Breeding.breeding_herd_id == herd,
                db.Breeding.birth_date == date(2030, 5, 1),
            )
            .get()
        )
        self.assertEqual(b1.litter_number, 1)

    def test_confirm_applies_changes(self):
        """POST with confirm=true applies renumbering."""
        herd = self.herds[0]
        db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 5, 1),
            litter_number=1,
            litter_size=3,
        )
        db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 2, 1),
            litter_number=2,
            litter_size=4,
        )
        self._login()
        response = self.client.post(
            "/api/v2/breeding/renumber",
            json={"herd_id": herd.herd, "year": 2030, "confirm": True},
        )
        self.assertEqual(response.status_code, 200)
        # Verify data was changed
        b1 = (
            db.Breeding.select()
            .where(
                db.Breeding.breeding_herd_id == herd,
                db.Breeding.birth_date == date(2030, 5, 1),
            )
            .get()
        )
        self.assertEqual(b1.litter_number, 2)  # May is second

    def test_confirm_invalidates_genetics_caches(self):
        """Renumbering changes individual numbers via bulk updates, so the
        genetics caches for the genebank are invalidated; a dry run does not."""
        herd = self.herds[0]
        db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 5, 1), litter_number=1, litter_size=3)
        db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 2, 1), litter_number=2, litter_size=4)
        self._login()
        with patch("utils.cache_invalidation.trigger_invalidation") as invalidate:
            response = self.client.post("/api/v2/breeding/renumber", json={"herd_id": herd.herd, "year": 2030})
            self.assertEqual(response.status_code, 200)
            invalidate.assert_not_called()

            response = self.client.post(
                "/api/v2/breeding/renumber", json={"herd_id": herd.herd, "year": 2030, "confirm": True}
            )
            self.assertEqual(response.status_code, 200)
            invalidate.assert_called_once_with(herd.genebank_id)

    def test_requires_authentication(self):
        """Unauthenticated request returns 401."""
        response = self.client.post(
            "/api/v2/breeding/renumber",
            json={"herd_id": "G1", "year": 2030},
        )
        self.assertEqual(response.status_code, 401)

    def test_renumber_invalid_year_string_returns_400(self):
        """G6: non-numeric year string must return 400, not a broken comparison."""
        herd = self.herds[0]
        self._login()
        response = self.client.post(
            "/api/v2/breeding/renumber",
            json={"herd_id": herd.herd, "year": "notanumber"},
        )
        self.assertEqual(response.status_code, 400)

    def test_renumber_numeric_string_year_is_accepted(self):
        """G6: year supplied as a numeric string (e.g. "2030") is cast and accepted."""
        herd = self.herds[0]
        db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 5, 1),
            litter_number=1,
            litter_size=3,
        )
        self._login()
        response = self.client.post(
            "/api/v2/breeding/renumber",
            json={"herd_id": herd.herd, "year": "2030"},
        )
        self.assertEqual(response.status_code, 200)

    def test_renumber_non_string_herd_id_returns_400(self):
        """A non-string herd_id must return 400."""
        self._login()
        response = self.client.post(
            "/api/v2/breeding/renumber",
            json={"herd_id": 123, "year": 2030},
        )
        self.assertEqual(response.status_code, 400)

    def test_renumber_target_number_held_outside_change_set_returns_409(self):
        """A verbatim-imported Individual occupying a target number → 409, not 500."""
        herd = self.herds[0]
        b1 = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 5, 1), litter_number=1, litter_size=3)
        db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 2, 1), litter_number=2, litter_size=3)
        db.Individual.create(number=f"{herd.herd}-3011", origin_herd=herd, breeding=b1, sex="female")
        self._login()
        # A verbatim number in another year (as legacy imports left them) claims the number the renumber would
        # assign.
        other = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2029, 6, 1), litter_number=1)
        db.Individual.create(number=f"{herd.herd}-3021", origin_herd=herd, breeding=other)
        response = self.client.post(
            "/api/v2/breeding/renumber",
            json={"herd_id": herd.herd, "year": 2030, "confirm": True},
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.get_json()["title"], "Conflict")
        # Rolled back: nothing was renumbered.
        self.assertEqual(db.Breeding.get_by_id(b1.id).litter_number, 1)
        self.assertTrue(db.Individual.select().where(db.Individual.number == f"{herd.herd}-3011").exists())

    def test_owner_of_other_herd_denied(self):
        """Owner of a different herd cannot renumber."""
        herd = self.herds[0]  # G1 herd
        db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 5, 1),
            litter_number=1,
            litter_size=3,
        )
        # Login as viewer (not owner/manager of G1)
        self._login(username="spec", password="pass")
        response = self.client.post(
            "/api/v2/breeding/renumber",
            json={"herd_id": herd.herd, "year": 2030, "confirm": True},
        )
        self.assertEqual(response.status_code, 403)


class TestRenumberExpectedList(DatabaseTest):
    """The confirm carries the list the dialog showed; a different list under the lock renumbers nothing (#397)."""

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        self.client.post("/api/login", json={"username": "admin", "password": "pass"})
        herd = self.herds[0]
        self.unnumbered = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 3, 1), litter_size=3)
        self.numbered = db.Breeding.create(
            breeding_herd_id=herd, birth_date=date(2030, 5, 1), litter_number=1, litter_size=3
        )

    def _confirm(self, expected):
        body = {"herd_id": "G1", "year": 2030, "confirm": True, "expected": expected}
        return self.client.post("/api/v2/breeding/renumber", json=body)

    def _numbers(self):
        return [db.Breeding.get_by_id(b.id).litter_number for b in (self.unnumbered, self.numbered)]

    def _shown(self):
        view = self.client.get(f"/api/v2/breeding/check-order?herd=G1&year=2030&breeding_id={self.unnumbered.id}")
        return view.get_json()["digest"]

    def test_a_list_without_a_litter_the_renumber_would_number_changes_nothing(self):
        shown = self._shown()
        db.Breeding.update(litter_number=2).where(db.Breeding.id == self.numbered.id).execute()  # renumbered meanwhile
        response = self._confirm(shown)
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "renumber_changed"))
        self.assertEqual(self._numbers(), [None, 2])

    def test_the_list_shown_is_renumbered(self):
        response = self._confirm(self._shown())
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self._numbers(), [1, 2])

    def test_a_malformed_list_is_refused(self):
        self.assertEqual(self._confirm([[self.numbered.id]]).status_code, 400)

    def test_a_rabbit_added_since_the_view_is_renumber_changed(self):
        """The same litters and numbers, but a rabbit whose number would change too: not the list shown."""
        shown = self._shown()
        kit = db.Individual.create(number="G1-3011", origin_herd=self.herds[0], breeding=self.numbered)
        response = self._confirm(shown)
        self.assertEqual((response.status_code, response.get_json().get("title")), (409, "renumber_changed"))
        self.assertEqual(self._numbers(), [None, 1])
        self.assertEqual(db.Individual.get_by_id(kit.id).number, "G1-3011")


class TestUpdateLitterNumber(DatabaseTest):
    """Tests for PATCH /api/v2/breeding/<id>/litter-number."""

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()

    def _login(self, username="admin", password="pass"):  # nosemgrep: hardcoded-password-default-argument
        return self.client.post(
            "/api/login",
            json={"username": username, "password": password},
        )

    def test_updates_litter_number(self):
        """PATCH sets litter_number on breeding record."""
        herd = self.herds[0]
        b = db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 3, 1),
            litter_number=1,
            litter_size=3,
        )
        self._login()
        response = self.client.patch(
            f"/api/v2/breeding/{b.id}/litter-number",
            json={"litter_number": 5},
        )
        self.assertEqual(response.status_code, 200)
        b_refreshed = db.Breeding.get_by_id(b.id)
        self.assertEqual(b_refreshed.litter_number, 5)

    def test_update_invalidates_genetics_caches(self):
        """Moving a litter number renames its individuals, so genetics caches are invalidated."""
        herd = self.herds[0]
        b = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 3, 1), litter_number=1, litter_size=3)
        self._login()
        with patch("utils.cache_invalidation.trigger_invalidation") as invalidate:
            response = self.client.patch(f"/api/v2/breeding/{b.id}/litter-number", json={"litter_number": 5})
        self.assertEqual(response.status_code, 200)
        invalidate.assert_called_once_with(herd.genebank_id)

    def test_requires_authentication(self):
        """Unauthenticated request returns 401."""
        response = self.client.patch(
            "/api/v2/breeding/1/litter-number",
            json={"litter_number": 1},
        )
        self.assertEqual(response.status_code, 401)

    def test_litter_number_zero_returns_400(self):
        """G5: litter_number=0 must return 400 (must be >= 1)."""
        herd = self.herds[0]
        b = db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 3, 1),
            litter_number=1,
            litter_size=3,
        )
        self._login()
        response = self.client.patch(
            f"/api/v2/breeding/{b.id}/litter-number",
            json={"litter_number": 0},
        )
        self.assertEqual(response.status_code, 400)

    def test_litter_number_negative_returns_400(self):
        """G5: negative litter_number must return 400."""
        herd = self.herds[0]
        b = db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 3, 1),
            litter_number=1,
            litter_size=3,
        )
        self._login()
        response = self.client.patch(
            f"/api/v2/breeding/{b.id}/litter-number",
            json={"litter_number": -1},
        )
        self.assertEqual(response.status_code, 400)


class TestUpdateLitterNumberCascade(DatabaseTest):
    """Cascade — PATCH litter-number moves Individual numbers with the litter."""

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()

    def _login(self, username="admin", password="pass"):  # nosemgrep: hardcoded-password-default-argument
        return self.client.post(
            "/api/login",
            json={"username": username, "password": password},
        )

    def _make_breeding(self, litter_number=1):
        return db.Breeding.create(
            breeding_herd_id=self.herds[0],
            birth_date=date(2030, 3, 1),
            litter_number=litter_number,
            litter_size=3,
        )

    def test_owner_blocked_when_live_individual_exists(self):
        """Owner PATCH on a breeding with a live registered Individual → 403, rolled back."""
        herd = self.herds[0]
        b = self._make_breeding()
        db.Individual.create(number=f"{herd.herd}-3011", origin_herd=herd, breeding=b, sex="female")
        self._login(username="owner", password="pass")
        response = self.client.patch(f"/api/v2/breeding/{b.id}/litter-number", json={"litter_number": 4})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.get_json()["title"], "Forbidden")
        self.assertEqual(db.Breeding.get_by_id(b.id).litter_number, 1)
        self.assertTrue(db.Individual.select().where(db.Individual.number == f"{herd.herd}-3011").exists())

    def test_manager_patch_cascades_numbers_including_voided(self):
        """Manager PATCH moves every Individual number old-prefix→new-prefix, voided ones too."""
        herd = self.herds[0]
        b = self._make_breeding()
        db.Individual.create(number=f"{herd.herd}-3011", origin_herd=herd, breeding=b, sex="female")
        db.Individual.create(number=f"{herd.herd}-3012", origin_herd=herd, breeding=b, voided=True)
        self._login(username="man", password="pass")
        response = self.client.patch(f"/api/v2/breeding/{b.id}/litter-number", json={"litter_number": 4})
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertEqual(data["litter_number"], 4)
        new_numbers = sorted(ic["new_number"] for ic in data["individuals"])
        self.assertEqual(new_numbers, [f"{herd.herd}-3041", f"{herd.herd}-3042"])
        self.assertEqual(db.Breeding.get_by_id(b.id).litter_number, 4)
        self.assertFalse(db.Individual.get(db.Individual.number == f"{herd.herd}-3041").voided)
        self.assertTrue(db.Individual.get(db.Individual.number == f"{herd.herd}-3042").voided)
        self.assertFalse(db.Individual.select().where(db.Individual.number == f"{herd.herd}-3011").exists())

    @unittest.skipUnless(_USE_POSTGRES, "duplicate guard is the PostgreSQL partial unique index")
    def test_patch_to_occupied_litter_number_returns_409(self):
        """PATCH to a litter_number already used in the same herd/year → 409."""
        self._make_breeding(litter_number=2)
        b = self._make_breeding(litter_number=1)
        self._login()
        response = self.client.patch(f"/api/v2/breeding/{b.id}/litter-number", json={"litter_number": 2})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.get_json()["title"], "litter_order")  # a taken number is out of order too
        self.assertEqual(db.Breeding.get_by_id(b.id).litter_number, 1)

    def test_viewer_gets_403(self):
        b = self._make_breeding()
        self._login(username="spec", password="pass")
        response = self.client.patch(f"/api/v2/breeding/{b.id}/litter-number", json={"litter_number": 2})
        self.assertEqual(response.status_code, 403)

    def test_a_number_out_of_birth_order_is_refused(self):
        """#490: the litter may take a number between its neighbours in birth order, gaps allowed."""
        herd = self.herds[0]
        first = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 3, 1), litter_number=1, litter_size=3)
        middle = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 5, 1), litter_number=2, litter_size=3)
        db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 8, 1), litter_number=5, litter_size=3)
        self._login()
        url = f"/api/v2/breeding/{middle.id}/litter-number"
        self.assertEqual(
            self.client.get(url).get_json(),
            {
                "litter_number": 2,
                "herd": "G1",
                "birth_date": "2030-05-01",
                "low": 2,
                "high": 4,
                "registered": 0,
                "renumbered": 0,
                "may_change": True,
            },
        )
        for number, status in ((1, 409), (5, 409), (4, 200)):
            with self.subTest(number=number):
                response = self.client.patch(url, json={"litter_number": number})
                self.assertEqual(response.status_code, status, response.get_json())
        self.assertIn("från 2 till 4", self.client.patch(url, json={"litter_number": 5}).get_json()["detail"])
        self.assertEqual((db.Breeding.get_by_id(middle.id).litter_number, first.litter_number), (4, 1))

    def test_may_change_reads_the_patch_rule(self):
        """B (#490): with a registered rabbit only the genebank manager or admin may change the litter number."""
        herd = self.herds[0]
        b = self._make_breeding()
        url = f"/api/v2/breeding/{b.id}/litter-number"
        self._login(username="owner", password="pass")
        self.assertTrue(self.client.get(url).get_json()["may_change"])
        db.Individual.create(number=f"{herd.herd}-3011", origin_herd=herd, breeding=b, sex="female")
        data = self.client.get(url).get_json()
        self.assertEqual((data["may_change"], data["registered"], data["high"]), (False, 1, None))
        self.client = APP.test_client(use_cookies=True)
        self._login(username="man", password="pass")
        self.assertTrue(self.client.get(url).get_json()["may_change"])
        self.client = APP.test_client(use_cookies=True)
        self._login(username="spec", password="pass")
        self.assertEqual(self.client.get(url).status_code, 403)

    def test_a_rabbit_registered_after_the_warning_refuses_the_change(self):
        """Codex #490: the dialog warned about the rabbits it read; one registered since gives a 409, nothing changed.
        A rabbit moved in with another litter's number keeps it, so it is not counted."""
        herd = self.herds[0]
        b = self._make_breeding()
        db.Individual.create(number=f"{herd.herd}-2951", origin_herd=herd, breeding=b, sex="female")  # moved in
        url = f"/api/v2/breeding/{b.id}/litter-number"
        self._login(username="man", password="pass")
        data = self.client.get(url).get_json()
        self.assertEqual((data["registered"], data["renumbered"]), (1, 0))
        db.Individual.create(number=f"{herd.herd}-3011", origin_herd=herd, breeding=b, sex="female")
        response = self.client.patch(url, json={"litter_number": 4, "expected_renumbered": 0})
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "litter_changed"))
        self.assertEqual(db.Breeding.get_by_id(b.id).litter_number, 1)
        response = self.client.patch(url, json={"litter_number": 4, "expected_renumbered": 1})
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertTrue(db.Individual.select().where(db.Individual.number == f"{herd.herd}-3041").exists())

    def test_a_litter_number_beyond_the_column_is_a_400(self):
        """Opus #490: Breeding.litter_number is a SmallIntegerField; 40000 was a 500."""
        b = self._make_breeding()
        self._login(username="man", password="pass")
        response = self.client.patch(f"/api/v2/breeding/{b.id}/litter-number", json={"litter_number": 40000})
        self.assertEqual(response.status_code, 400)

    def test_owner_can_update_when_no_individuals(self):
        """Owner happy path: no Individuals in the litter → 200 and number changed."""
        b = self._make_breeding()
        self._login(username="owner", password="pass")
        response = self.client.patch(f"/api/v2/breeding/{b.id}/litter-number", json={"litter_number": 3})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(db.Breeding.get_by_id(b.id).litter_number, 3)


@unittest.skipUnless(_USE_POSTGRES, "idx_breeding_herd_year_litter is PostgreSQL-only")
class TestBreedingSchemaParity(DatabaseTest):
    """Fresh-DB bootstrap must create the litter-number unique index (migration parity)."""

    def test_unique_litter_number_index_exists(self):
        cursor = db.DB_PROXY.execute_sql(
            "SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_breeding_herd_year_litter'"
        )
        row = cursor.fetchone()
        self.assertIsNotNone(row)
        self.assertIn("CREATE UNIQUE INDEX", row[0])


class TestRenumberAuth(DatabaseTest):
    """Owner may renumber only when no Individuals are affected; else manager/admin."""

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()

    def _login(self, username="admin", password="pass"):  # nosemgrep: hardcoded-password-default-argument
        return self.client.post(
            "/api/login",
            json={"username": username, "password": password},
        )

    def _out_of_order_litters(self, herd):
        b1 = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 5, 1), litter_number=1, litter_size=3)
        db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 2, 1), litter_number=2, litter_size=3)
        return b1

    def test_owner_allowed_when_no_individuals_affected(self):
        """Owner can renumber a herd/year whose reorder touches no registered Individuals."""
        herd = self.herds[0]  # G1, owned by self.owner
        self._out_of_order_litters(herd)
        self._login(username="owner", password="pass")
        response = self.client.post(
            "/api/v2/breeding/renumber",
            json={"herd_id": herd.herd, "year": 2030, "confirm": True},
        )
        self.assertEqual(response.status_code, 200)

    def test_owner_blocked_when_individual_affected(self):
        """Owner is denied (403) when the reorder would renumber a registered Individual."""
        herd = self.herds[0]
        b1 = self._out_of_order_litters(herd)
        db.Individual.create(number=f"{herd.herd}-3011", origin_herd=herd, breeding=b1, sex="female")
        self._login(username="owner", password="pass")
        response = self.client.post(
            "/api/v2/breeding/renumber",
            json={"herd_id": herd.herd, "year": 2030, "confirm": True},
        )
        self.assertEqual(response.status_code, 403)

    def test_manager_allowed_when_individual_affected(self):
        """Manager of the genebank may renumber even when Individuals are affected."""
        herd = self.herds[0]
        b1 = self._out_of_order_litters(herd)
        db.Individual.create(number=f"{herd.herd}-3011", origin_herd=herd, breeding=b1, sex="female")
        self._login(username="man", password="pass")  # manager of genebank 0
        response = self.client.post(
            "/api/v2/breeding/renumber",
            json={"herd_id": herd.herd, "year": 2030, "confirm": True},
        )
        self.assertEqual(response.status_code, 200)

    def test_owner_blocked_under_lock_leaves_db_unchanged(self):
        """Fix 3: owner is 403 on the confirm path when a live Individual is affected,
        and the renumber is rolled back (Breeding + Individual numbers untouched)."""
        herd = self.herds[0]
        b1 = self._out_of_order_litters(herd)  # b1 = May = litter 1; Feb sibling = litter 2
        db.Individual.create(number=f"{herd.herd}-3011", origin_herd=herd, breeding=b1, sex="female")
        self._login(username="owner", password="pass")
        response = self.client.post(
            "/api/v2/breeding/renumber",
            json={"herd_id": herd.herd, "year": 2030, "confirm": True},
        )
        self.assertEqual(response.status_code, 403)
        # Rolled back: b1 still litter 1 and the Individual keeps its original number.
        self.assertEqual(db.Breeding.get_by_id(b1.id).litter_number, 1)
        self.assertTrue(db.Individual.select().where(db.Individual.number == f"{herd.herd}-3011").exists())


class TestCheckOrderConsequences(DatabaseTest):
    """check-order says what a renumber means before it is confirmed (#490): a gap left by a deleted litter, each
    registered rabbit's certificate and sale, the kullista's open kits, and whether this user may confirm."""

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        herd = self.herds[0]
        self.first = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 2, 1), litter_number=1)
        # Litter 2 was deleted: 1, 3, 4 is left
        self.third = db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 4, 1),
            litter_number=3,
            mother=self.individuals[0],
            father=self.individuals[0],
        )
        self.fourth = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 6, 1), litter_number=4)

    def _login(self, username):
        return self.client.post("/api/login", json={"username": username, "password": "pass"})

    def _check(self):
        response = self.client.get(f"/api/v2/breeding/check-order?herd={self.herds[0].herd}&year=2030")
        self.assertEqual(response.status_code, 200)
        return response.get_json()

    def test_a_gap_is_offered_with_parents_and_open_kits(self):
        db.Bunny.create(breeding=self.fourth, slot_order=1)
        db.Bunny.create(breeding=self.fourth, slot_order=2, fate="died")
        db.Bunny.create(breeding=self.fourth, slot_order=3, fate="kept_unregistered")
        db.Individual.update(name="Vilda").where(db.Individual.id == self.individuals[0].id).execute()
        self._login("owner")
        data = self._check()
        self.assertFalse(data["consistent"])
        moves = {
            c["breeding_id"]: (c["current_litter_number"], c["suggested_litter_number"]) for c in data["conflicts"]
        }
        self.assertEqual(moves, {self.third.id: (3, 2), self.fourth.id: (4, 3)})
        third = next(c for c in data["conflicts"] if c["breeding_id"] == self.third.id)
        self.assertEqual((third["mother"], third["father"]), (self.individuals[0].number,) * 2)
        self.assertEqual((third["mother_name"], third["father_name"]), ("Vilda", "Vilda"))  # names first in the dialog
        fourth = next(c for c in data["conflicts"] if c["breeding_id"] == self.fourth.id)
        self.assertEqual(fourth["open_kits"], 3)  # every row shows a number that follows the litter (#454)
        self.assertTrue(data["may_renumber"])

    def test_registered_rabbits_name_their_certificates_and_sale(self):
        herd = self.herds[0]
        db.Individual.create(number="G1-3031", origin_herd=herd, breeding=self.third, certificate="P-1")
        db.Individual.create(number="G1-3032", origin_herd=herd, breeding=self.third, digital_certificate=901)
        sold = db.Individual.create(number="G1-3033", origin_herd=herd, breeding=self.third)
        ht_row("TRANSFER", from_herd=herd, herd=self.herds[1], individual=sold, herd_tracking_date=date(2030, 7, 1))
        self._login("owner")
        data = self._check()
        third = next(c for c in data["conflicts"] if c["breeding_id"] == self.third.id)
        self.assertEqual(
            third["rabbits"],
            [
                {"number": "G1-3031", "new_number": "G1-3021", "digital": False, "paper": True, "sold": False},
                {"number": "G1-3032", "new_number": "G1-3022", "digital": True, "paper": False, "sold": False},
                {"number": "G1-3033", "new_number": "G1-3023", "digital": False, "paper": False, "sold": True},
            ],
        )
        self.assertFalse(data["may_renumber"])  # the renumber's own gate: registered rabbits need the manager
        self.client = APP.test_client(use_cookies=True)
        self._login("man")
        self.assertTrue(self._check()["may_renumber"])

    def test_certificates_are_read_as_the_certificate_rules_count_them(self):
        """An empty paper number is no certificate; a current PDF whose number was lost (37→38) is a digital one."""
        lost = db.Individual.create(number="G1-3031", origin_herd=self.herds[0], breeding=self.third, certificate="")
        db.DigitalCertificateV2.create(individual=lost, issued_by=self.manager, file_path="c.pdf", checksum="0" * 64)
        self._login("owner")
        third = next(c for c in self._check()["conflicts"] if c["breeding_id"] == self.third.id)
        self.assertEqual((third["rabbits"][0]["digital"], third["rabbits"][0]["paper"]), (True, False))

    def test_open_kits_are_those_the_kullista_numbers(self):
        """A kit the kullista shows no number for, as its litter is full, gets no new number either."""
        self.fourth.litter_size = 1
        self.fourth.save()
        # an undone registration retired slot 1, so the litter's one place is taken
        db.Individual.create(number="G1-3041", origin_herd=self.herds[0], breeding=self.fourth, voided=True)
        db.Bunny.create(breeding=self.fourth, slot_order=1)
        self._login("owner")
        fourth = next(c for c in self._check()["conflicts"] if c["breeding_id"] == self.fourth.id)
        self.assertEqual(fourth["open_kits"], 0)

    def test_may_renumber_reads_the_whole_list_when_gaps_are_allowed(self):
        """allow_gaps shows only the litters out of order, but the confirm renumbers the whole year: a registered
        rabbit in a litter the shorter list leaves out still needs the manager."""
        herd = self.herds[0]
        earlier = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2031, 1, 1), litter_number=2)
        db.Breeding.create(breeding_herd_id=herd, birth_date=date(2031, 3, 1), litter_number=1)
        db.Individual.create(number="G1-3121", origin_herd=herd, breeding=earlier)
        self._login("owner")
        response = self.client.get(f"/api/v2/breeding/check-order?herd={herd.herd}&year=2031&allow_gaps=1")
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertNotIn(earlier.id, [c["breeding_id"] for c in data["conflicts"]])
        self.assertFalse(data["may_renumber"])


class TestDeleteBreedingV2(DatabaseTest):
    """DELETE /api/v2/breeding/<id> guards (bunny check + null-mother auth)."""

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()

    def _login(self, username="admin", password="pass"):  # nosemgrep: hardcoded-password-default-argument
        return self.client.post(
            "/api/login",
            json={"username": username, "password": password},
        )

    def test_delete_breeding_with_bunnies_returns_409(self):
        """Without a confirmed count the roster still blocks deletion."""
        herd = self.herds[0]
        breeding = db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 4, 1),
            litter_size=2,
            litter_number=1,
            mother=self.parents[0],
        )
        db.Bunny.create(breeding=breeding, slot_order=1, fate="undecided")
        self._login()
        response = self.client.delete(f"/api/v2/breeding/{breeding.id}")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.get_json()["title"], "has_bunnies")
        # Breeding and roster must still exist
        self.assertTrue(db.Breeding.select().where(db.Breeding.id == breeding.id).exists())
        self.assertTrue(db.Bunny.select().where(db.Bunny.breeding == breeding.id).exists())

    def _born_litter(self, **fields):
        return db.Breeding.create(
            breeding_herd_id=self.herds[0],
            mother=self.parents[0],
            father=self.parents[1],
            birth_date=date(2030, 4, 1),
            birth_notes="Born",
            litter_size=3,
            litter_size6w=2,
            litter_number=1,
            litter_size6w_preliminary=True,
            **fields,
        )

    def test_delete_with_confirmed_roster_removes_litter_and_rows(self):
        breeding = self._born_litter(breed_date=date(2030, 3, 1))
        db.Bunny.create(breeding=breeding, slot_order=1)
        db.Bunny.create(breeding=breeding, slot_order=2, fate="kept_unregistered")
        self._login()
        response = self.client.delete(f"/api/v2/breeding/{breeding.id}?roster=2")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(db.Breeding.select().where(db.Breeding.id == breeding.id).exists())
        self.assertFalse(db.Bunny.select().where(db.Bunny.breeding == breeding).exists())

    @unittest.skipUnless(_USE_POSTGRES, "Audit triggers require PostgreSQL")
    def test_deleted_roster_rows_are_audited(self):
        breeding = self._born_litter()
        rows = [db.Bunny.create(breeding=breeding, slot_order=i) for i in (1, 2)]
        self._login()
        response = self.client.delete(f"/api/v2/breeding/{breeding.id}?roster=2")
        self.assertEqual(response.status_code, 204)
        entries = db.AuditLog.select().where(
            db.AuditLog.table_name == "bunny",
            db.AuditLog.operation == "DELETE",
            db.AuditLog.record_id.in_([str(row.id) for row in rows]),
        )
        self.assertCountEqual(
            [(entry.record_id, entry.old_data["slot_order"]) for entry in entries],
            [(str(row.id), row.slot_order) for row in rows],
        )

    def test_keep_mating_removes_only_the_birth_and_roster(self):
        breeding = self._born_litter(breed_date=date(2030, 3, 1), breed_notes="Mating")
        db.Bunny.create(breeding=breeding, slot_order=1)
        self._login()
        response = self.client.delete(f"/api/v2/breeding/{breeding.id}?roster=1&mating=keep")
        self.assertEqual(response.status_code, 204)
        mating = db.Breeding.get_by_id(breeding.id)
        self.assertEqual(
            (mating.mother, mating.father, mating.breed_date, mating.breed_notes),
            (breeding.mother, breeding.father, date(2030, 3, 1), "Mating"),
        )
        self.assertEqual(
            (
                mating.birth_date,
                mating.birth_notes,
                mating.litter_size,
                mating.litter_size6w,
                mating.litter_number,
                mating.litter_size6w_preliminary,
            ),
            (None, None, None, None, None, False),
        )
        self.assertFalse(db.Bunny.select().where(db.Bunny.breeding == breeding).exists())

    def test_keep_mating_without_a_mating_date_deletes_the_litter(self):
        breeding = self._born_litter()
        self._login()
        response = self.client.delete(f"/api/v2/breeding/{breeding.id}?roster=0&mating=keep")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(db.Breeding.select().where(db.Breeding.id == breeding.id).exists())

    def test_old_birth_confirmation_preserves_the_mating_and_a_later_birth(self):
        breeding = db.Breeding.create(
            breeding_herd_id=self.herds[0], breed_date=date(2025, 3, 1), birth_date=date(2025, 4, 1)
        )
        url = f"/api/v2/breeding/{breeding.id}"
        confirmed = f"{url}?roster=0&born=2025-04-01"
        self._login()
        self.assertEqual(self.client.delete(f"{confirmed}&mating=keep").status_code, 204)
        for birth in (None, date(2025, 4, 2)):
            with self.subTest(birth=str(birth)):
                if birth:
                    response = self.client.post(f"{url}/birth", json={"date": birth.isoformat(), "litter_size": 1})
                    self.assertEqual(response.status_code, 200, response.get_json())
                    # Remove the seeded row so both confirmations still match the roster count.
                    db.Bunny.delete().where(db.Bunny.breeding == breeding).execute()
                response = self.client.delete(confirmed)
                self.assertEqual(response.status_code, 409)
                self.assertEqual(response.get_json()["title"], "roster_changed")
                self.assertEqual(db.Breeding.get_by_id(breeding.id).birth_date, birth)

    def test_wrong_roster_count_preserves_the_litter_and_rows(self):
        breeding = self._born_litter(breed_date=date(2030, 3, 1))
        row = db.Bunny.create(breeding=breeding, slot_order=1)
        before = db.Breeding.get_by_id(breeding.id).as_dict()
        self._login()
        response = self.client.delete(f"/api/v2/breeding/{breeding.id}?roster=2&mating=keep")
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "roster_changed"))
        self.assertEqual(
            response.get_json()["detail"],
            "Kullen har ändrats sedan du fick frågan. Sidan laddas om, titta igen och försök på nytt.",
        )
        self.assertEqual(db.Breeding.get_by_id(breeding.id).as_dict(), before)
        self.assertEqual(db.Bunny.get_by_id(row.id).breeding, breeding)

    def test_registered_rabbits_block_delete_before_roster_check(self):
        breeding = self._born_litter()
        db.Bunny.create(breeding=breeding, slot_order=1)
        self._login()
        for count, message in enumerate(
            (
                "1 registrerad kanin. Ångra registreringen på kaninens sida först.",
                "2 registrerade kaniner. Ångra registreringarna på kaninernas sidor först.",
            ),
            start=1,
        ):
            rabbit = db.Individual.create(number=f"G1-301{count}", origin_herd=self.herds[0], breeding=breeding)
            if count == 2:
                db.Bunny.create(breeding=breeding, slot_order=2, individual=rabbit, fate="registered")
            response = self.client.delete(f"/api/v2/breeding/{breeding.id}?roster=0")
            self.assertEqual((response.status_code, response.get_json()["title"]), (409, "has_individuals"))
            self.assertEqual(
                response.get_json()["detail"],
                f"Kullen har {message} Har det gått mer än sju dagar, kontakta genbanksansvarig.",
            )
        self.assertTrue(db.Bunny.select().where(db.Bunny.breeding == breeding).exists())

    def test_registered_roster_row_blocks_delete_after_the_rabbit_moved(self):
        breeding = self._born_litter()
        moved = self.individuals[0]
        row = db.Bunny.create(breeding=breeding, slot_order=1, individual=moved, fate="registered")
        self._login()
        for query in ("roster=0", "mating=delete"):
            with self.subTest(query=query):
                response = self.client.delete(f"/api/v2/breeding/{breeding.id}?{query}")
                self.assertEqual((response.status_code, response.get_json()["title"]), (409, "has_individuals"))
                self.assertIn("1 registrerad kanin.", response.get_json()["detail"])
                self.assertEqual(db.Bunny.get_by_id(row.id).breeding, breeding)
                self.assertEqual(db.Individual.get_by_id(moved.id).breeding_id, moved.breeding_id)

    def test_invalid_delete_parameters_leave_the_litter_in_place(self):
        breeding = self._born_litter()
        self._login()
        for query in (
            "roster=",
            "roster=-1",
            "roster=two",
            "mating=other",
            "born=",
            "born=20300401",
            "born=2030-02-30",
        ):
            with self.subTest(query=query):
                response = self.client.delete(f"/api/v2/breeding/{breeding.id}?{query}")
                self.assertEqual(response.status_code, 400)
        self.assertTrue(db.Breeding.select().where(db.Breeding.id == breeding.id).exists())

    def test_delete_refuses_a_roster_row_added_before_the_lock(self):
        """The roster is read under the litter's lock: a row added after the route's first read still blocks (#397)."""

        def add_roster_row(breeding_id):
            db.Bunny.create(breeding=breeding_id, slot_order=1, fate="undecided")
            return set()

        self._login()
        for query, title in (("", "has_bunnies"), ("?roster=0", "roster_changed")):
            with self.subTest(query=query):
                breeding = db.Breeding.create(breeding_herd_id=self.herds[0], birth_date=date(2030, 4, 1))
                with patch("utils.cache_invalidation.get_genebank_ids_for_breeding", side_effect=add_roster_row):
                    response = self.client.delete(f"/api/v2/breeding/{breeding.id}{query}")
                self.assertEqual((response.status_code, response.get_json()["title"]), (409, title))
                self.assertTrue(db.Bunny.select().where(db.Bunny.breeding == breeding).exists())

    def test_owner_of_another_genebanks_same_code_herd_may_not_delete(self):
        other_g1 = db.Herd.create(genebank=self.genebanks[1], herd="G1", is_active=True)
        self.viewer.add_role("owner", other_g1.id)
        breeding = self._born_litter()
        self._login("spec")
        response = self.client.delete(f"/api/v2/breeding/{breeding.id}?roster=0")
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.get_json()["detail"], "Du har inte rätt behörighet")
        self.assertTrue(db.Breeding.select().where(db.Breeding.id == breeding.id).exists())

    def test_delete_checks_the_herd_again_under_the_lock(self):
        """A litter moved to another herd after the permission check is not deleted by the old herd's owner (#397)."""
        breeding = db.Breeding.create(breeding_herd_id=self.herds[0], breed_date=date(2030, 4, 1))
        other_g1 = db.Herd.create(genebank=self.genebanks[1], herd="G1", is_active=True)
        owns_herd_of = db.User.owns_herd_of

        def moved_after_the_check(user, herd):
            allowed = owns_herd_of(user, herd)
            db.Breeding.update(breeding_herd_id=other_g1).where(db.Breeding.id == breeding.id).execute()
            return allowed

        with patch.object(db.User, "owns_herd_of", moved_after_the_check):
            result = da.delete_breeding(breeding.id, self.owner.uuid)
        self.assertEqual(result["status"], "error", result)
        self.assertTrue(db.Breeding.select().where(db.Breeding.id == breeding.id).exists())

    def test_delete_only_open_keeps_a_born_litter(self):
        """+ Ny kull's undo (only_open): a birth saved after all, a lost answer's, is never deleted (#352)."""
        born = db.Breeding.create(
            breeding_herd_id=self.herds[0], birth_date=date(2030, 4, 1), litter_size=2, mother=self.parents[0]
        )
        mating = db.Breeding.create(breeding_herd_id=self.herds[0], breed_date=date(2030, 3, 1), mother=self.parents[0])
        self._login()
        response = self.client.delete(f"/api/v2/breeding/{born.id}?only_open=1")
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "has_birth"))
        self.assertTrue(db.Breeding.select().where(db.Breeding.id == born.id).exists())
        self.assertEqual(self.client.delete(f"/api/v2/breeding/{mating.id}?only_open=1").status_code, 204)
        self.assertFalse(db.Breeding.select().where(db.Breeding.id == mating.id).exists())

    def test_delete_null_mother_breeding_succeeds(self):
        """DELETE on a null-mother 'utan kull' litter does not raise AttributeError."""
        herd = self.herds[0]
        breeding = db.Breeding.create(
            breeding_herd_id=herd,
            birth_date=date(2030, 4, 1),
            litter_size=0,
            litter_number=1,
            # mother intentionally omitted (null)
        )
        self._login()
        response = self.client.delete(f"/api/v2/breeding/{breeding.id}")
        # Should succeed (204) not crash with 500
        self.assertEqual(response.status_code, 204)
        self.assertFalse(db.Breeding.select().where(db.Breeding.id == breeding.id).exists())


class TestAliveAt6WeeksWithinLitterSize(DatabaseTest):
    """litter_size6w (alive at 6 weeks) can never exceed litter_size (born) where it is written."""

    MESSAGE = "Antal levande vid 6 veckor kan inte vara fler än antal födda."

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        self.client.post("/api/login", json={"username": "admin", "password": "pass"})

    def test_birth_and_edit_refuse_more_alive_than_born(self):
        unborn = db.Breeding.create(
            breeding_herd_id=self.herds[0], breed_date=date(2025, 1, 1), mother=self.parents[0], father=self.parents[1]
        )
        birth = self.client.post(
            f"/api/v2/breeding/{unborn.id}/birth", json={"date": "2025-02-01", "litter_size": 3, "litter_size6w": 4}
        )
        self.assertEqual((birth.status_code, birth.get_json().get("detail")), (400, self.MESSAGE))
        self.assertIsNone(db.Breeding.get_by_id(unborn.id).birth_date)

        born = db.Breeding.create(
            breeding_herd_id=self.herds[0],
            birth_date=date(2025, 1, 10),
            litter_number=1,
            litter_size=3,
            litter_size6w=2,
            mother=self.parents[0],
            father=self.parents[1],
        )
        for body in ({"litter_size6w": 4}, {"litter_size": 1}):
            with self.subTest(body):
                edit = self.client.patch(f"/api/v2/breeding/{born.id}", json=body)
                self.assertEqual((edit.status_code, edit.get_json().get("detail")), (400, self.MESSAGE))
        stored = db.Breeding.get_by_id(born.id)
        self.assertEqual((stored.litter_size, stored.litter_size6w), (3, 2))
        # Clearing it stays allowed.
        self.assertEqual(
            self.client.patch(f"/api/v2/breeding/{born.id}", json={"litter_size6w": None}).status_code, 200
        )

    def test_registration_refuses_more_alive_than_born(self):
        litter = db.Breeding.create(
            breeding_herd_id=self.herds[0],
            birth_date=date(2025, 1, 10),
            litter_number=1,
            litter_size=3,
            mother=self.parents[0],
            father=self.parents[1],
        )
        response = self.client.post(
            "/api/v2/individual",
            json={
                "breeding_id": litter.id,
                "sex": "female",
                "color": "bleighe",
                "litter_size6w": 4,
                "certificate_type": "paper",
                "paper_certificate": "GK-TEST-001",
                "paper_number": "G1-2511",
            },
        )
        self.assertEqual((response.status_code, response.get_json().get("detail")), (422, self.MESSAGE))
        self.assertIsNone(db.Breeding.get_by_id(litter.id).litter_size6w)


class TestEditCountFloors(DatabaseTest):
    """ "Ändra kull" keeps the counts at or above the kits already in the litter, as ConfirmLitterSize does (#397)."""

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        self.client.post("/api/login", json={"username": "admin", "password": "pass"})
        herd = self.herds[0]
        self.litter = db.Breeding.create(
            breeding_herd_id=herd, birth_date=date(2025, 1, 10), litter_number=1, litter_size=4, litter_size6w=2
        )
        alive = db.Individual.create(number="G1-2511", origin_herd=herd, breeding=self.litter)
        died_young = db.Individual.create(
            number="G1-2512", origin_herd=herd, breeding=self.litter, death_date=date(2025, 1, 20)
        )
        for slot, kit in enumerate((alive, died_young), start=1):
            db.Bunny.create(breeding=self.litter, slot_order=slot, individual=kit, fate="registered")
            ht_row("BIRTH", individual=kit, herd=herd, herd_tracking_date=self.litter.birth_date)
        db.Bunny.create(breeding=self.litter, slot_order=3)  # a kit not registered

    def _patch(self, body):
        response = self.client.patch(f"/api/v2/breeding/{self.litter.id}", json={"reason": "Rättelse", **body})
        return response.status_code, response.get_json().get("detail")

    def _sizes(self):
        stored = db.Breeding.get_by_id(self.litter.id)
        return stored.litter_size, stored.litter_size6w

    def test_born_is_at_least_the_registered_kits_and_the_roster_rows_without_one(self):
        self.assertEqual(self._patch({"litter_size": 2}), (400, ic.BORN_BELOW_KITS.format(kits=3)))
        self.assertEqual(self._sizes(), (4, 2))
        self.assertEqual(self._patch({"litter_size": 3})[0], 200)

    def test_alive_at_6_weeks_is_at_least_the_registered_kits_alive_then(self):
        self.assertEqual(self._patch({"litter_size6w": 0}), (400, ic.ALIVE_BELOW_KITS.format(kits=1)))
        self.assertEqual(self._sizes(), (4, 2))
        self.assertEqual(self._patch({"litter_size6w": 1})[0], 200)

    def test_alive_at_6_weeks_is_never_negative(self):
        self.assertEqual(self._patch({"litter_size6w": -1}), (400, da.LITTER_SIZE6W_NEGATIVE))
        self.assertEqual(self._sizes(), (4, 2))
        unborn = db.Breeding.create(breeding_herd_id=self.herds[0], breed_date=date(2025, 1, 1))
        birth = self.client.post(
            f"/api/v2/breeding/{unborn.id}/birth", json={"date": "2025-02-01", "litter_size": 3, "litter_size6w": -1}
        )
        self.assertEqual((birth.status_code, birth.get_json().get("detail")), (400, da.LITTER_SIZE6W_NEGATIVE))
        self.assertIsNone(db.Breeding.get_by_id(unborn.id).birth_date)

    def test_a_count_and_a_birth_date_in_one_edit(self):
        self.assertEqual(self._patch({"litter_size": 3, "birth_date": "2025-01-11"})[0], 200)
        stored = db.Breeding.get_by_id(self.litter.id)
        self.assertEqual((stored.litter_size, stored.birth_date), (3, date(2025, 1, 11)))

    def test_an_old_row_below_the_floor_still_saves_its_other_edits(self):
        """Legacy echoes the whole row: an unchanged count is not checked."""
        db.Breeding.update(litter_size=2, litter_size6w=0).where(db.Breeding.id == self.litter.id).execute()
        self.assertEqual(self._patch({"litter_size": 2, "litter_size6w": 0, "birth_notes": "noterat"})[0], 200)
        self.assertEqual(db.Breeding.get_by_id(self.litter.id).birth_notes, "noterat")


class TestLitterMovedToAnotherYearOrHerd(DatabaseTest):
    """
    A litter moved to another year or herd takes the next free number there and its kits' numbers follow, as a birth
    registered there would (Jonas 2026-12-04, #397). Before, it kept its number: gaps one way, a 500 the other.
    """

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        g1 = self.herds[0]
        self.litter = self._litter(g1, date(2025, 12, 30), 9)
        self.kits = [self._kit("G1-2591", self.litter), self._kit("G1-2592", self.litter)]
        self._kit("G1-2511", self._litter(g1, date(2025, 3, 1), 1))
        for number, born in ((1, date(2026, 1, 10)), (2, date(2026, 2, 20))):
            self._kit(f"G1-26{number}1", self._litter(g1, born, number))

    def _litter(self, herd, born, number):
        return db.Breeding.create(breeding_herd_id=herd, birth_date=born, litter_number=number, litter_size=3)

    def _kit(self, number, litter, **fields):
        herd = litter.breeding_herd_id
        kit = db.Individual.create(number=number, origin_herd=herd, breeding=litter, **fields)
        ht_row("BIRTH", individual=kit, herd=herd, herd_tracking_date=litter.birth_date)
        return kit

    def _patch(self, user, litter, body):
        self.client.post("/api/login", json={"username": user, "password": "pass"})
        return self.client.patch(f"/api/v2/breeding/{litter.id}", json={"reason": "Rättelse", **body})

    def _numbers(self, kits):
        return [db.Individual.get_by_id(kit.id).number for kit in kits]

    def _birth_row(self, kit):
        return db.HerdTracking.get(
            db.HerdTracking.individual == kit, db.HerdTracking.kind == "BIRTH", db.HerdTracking.voided_at.is_null()
        )

    def test_into_the_next_year_it_takes_that_years_next_number(self):
        response = self._patch("man", self.litter, {"birth_date": "2026-01-03"})
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(db.Breeding.get_by_id(self.litter.id).litter_number, 3)
        self.assertEqual(self._numbers(self.kits), ["G1-2631", "G1-2632"])
        self.assertEqual(self._birth_row(self.kits[0]).herd_tracking_date, date(2026, 1, 3))

    def test_into_the_year_before_it_takes_that_years_next_number(self):
        first_of_2026 = db.Breeding.get(db.Breeding.litter_number == 1, db.Breeding.birth_date == date(2026, 1, 10))
        kit = db.Individual.get(db.Individual.number == "G1-2611")
        response = self._patch("man", first_of_2026, {"birth_date": "2025-12-31"})
        self.assertEqual(response.status_code, 200, response.get_json())  # was a 500: 2025 has a litter 1
        self.assertEqual(db.Breeding.get_by_id(first_of_2026.id).litter_number, 10)
        self.assertEqual(self._numbers([kit]), ["G1-25101"])

    def test_into_another_herd_it_takes_that_herds_next_number(self):
        g2 = self.herds[1]
        self._kit("G2-2511", self._litter(g2, date(2025, 5, 1), 1))
        response = self._patch("man", self.litter, {"breeding_herd": "G2"})
        self.assertEqual(response.status_code, 200, response.get_json())
        moved = db.Breeding.get_by_id(self.litter.id)
        self.assertEqual((moved.breeding_herd_id.herd, moved.litter_number), ("G2", 2))
        self.assertEqual(self._numbers(self.kits), ["G2-2521", "G2-2522"])
        self.assertEqual(self._birth_row(self.kits[0]).herd.herd, "G2")
        self.assertEqual(db.Individual.get_by_id(self.kits[0].id).origin_herd.herd, "G2")

    def test_a_rabbit_moved_into_the_litter_follows_it(self):
        """Every rabbit of the litter gets the new number at its own position, one moved in with another number too."""
        moved_in = self._kit("G1-2515", self.litter)
        response = self._patch("man", self.litter, {"birth_date": "2026-01-03"})
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self._numbers([*self.kits, moved_in]), ["G1-2631", "G1-2632", "G1-2635"])
        # the place its number named is left (#484): litter 1 of 2025, not the moved litter
        first = db.Breeding.get(db.Breeding.litter_number == 1, db.Breeding.birth_date == date(2025, 3, 1))
        F = db.IndividualFormerNumber
        left = F.select(F.number, F.breeding_id, F.position).where(F.individual == moved_in.id).tuples()
        self.assertEqual(list(left), [("G1-2515", first.id, 5)])

    def test_litter_tens_number_is_not_litter_ones(self):
        """Litter 1's prefix G1-251 starts litter 10's G1-25104: its position is 4, read with parse_number."""
        first = db.Breeding.get(db.Breeding.litter_number == 1, db.Breeding.birth_date == date(2025, 3, 1))
        kits = [db.Individual.get(db.Individual.number == "G1-2511"), self._kit("G1-25104", first)]
        response = self._patch("man", first, {"birth_date": "2026-03-01"})
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self._numbers(kits), ["G1-2631", "G1-2634"])

    def test_two_rabbits_at_one_position_change_nothing(self):
        moved_in = self._kit("G1-2541", self.litter)  # position 1, as the litter's own G1-2591
        response = self._patch("man", self.litter, {"birth_date": "2026-01-03"})
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertIn("samma plats i kullen: G1-2541 och G1-2591", response.get_json()["detail"])
        self.assertEqual(self._numbers([*self.kits, moved_in]), ["G1-2591", "G1-2592", "G1-2541"])
        self.assertEqual(db.Breeding.get_by_id(self.litter.id).litter_number, 9)

    def test_a_breeder_with_uncertified_kits_may_move_it(self):
        response = self._patch("owner", self.litter, {"birth_date": "2026-01-03"})
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self._numbers(self.kits), ["G1-2631", "G1-2632"])

    def test_a_breeder_is_refused_when_a_kit_has_a_certificate(self):
        db.Individual.update(certificate="C-397").where(db.Individual.id == self.kits[0].id).execute()
        response = self._patch("owner", self.litter, {"birth_date": "2026-01-03"})
        self.assertEqual(response.status_code, 403)
        self.assertIn("genbanksansvarig", response.get_json()["detail"])
        self.assertEqual(self._numbers(self.kits), ["G1-2591", "G1-2592"])

    def test_a_breeder_is_refused_when_a_kit_has_a_current_pdf_without_its_number(self):
        """A current v2 certificate whose number was lost (37→38) is a certificate, as state_for counts it."""
        db.DigitalCertificateV2.create(
            individual=self.kits[0], issued_by=self.manager, file_path="cert.pdf", checksum="0" * 64
        )
        response = self._patch("owner", self.litter, {"birth_date": "2026-01-03"})
        self.assertEqual(response.status_code, 403, response.get_json())
        self.assertEqual(self._numbers(self.kits), ["G1-2591", "G1-2592"])

    def test_an_empty_paper_certificate_is_no_certificate(self):
        db.Individual.update(certificate="").where(db.Individual.id == self.kits[0].id).execute()
        response = self._patch("owner", self.litter, {"birth_date": "2026-01-03"})
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self._numbers(self.kits), ["G1-2631", "G1-2632"])

    def test_a_new_number_held_by_another_rabbit_changes_nothing(self):
        moved_away = db.Breeding.get(db.Breeding.litter_number == 1, db.Breeding.birth_date == date(2026, 1, 10))
        self._kit("G1-2632", moved_away)  # a rabbit moved to litter 1 keeps the number litter 3's second kit would get
        response = self._patch("man", self.litter, {"birth_date": "2026-01-03"})
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertIn("G1-2632", response.get_json()["detail"])
        stored = db.Breeding.get_by_id(self.litter.id)
        self.assertEqual((stored.birth_date, stored.litter_number), (date(2025, 12, 30), 9))
        self.assertEqual(self._numbers(self.kits), ["G1-2591", "G1-2592"])
        self.assertEqual(self._birth_row(self.kits[0]).herd_tracking_date, date(2025, 12, 30))

    def test_a_number_without_a_position_changes_nothing(self):
        """Legacy allows G1-259A: its position cannot follow the litter, so nothing moves (was G2-259A, litter 9)."""
        odd = self._kit("G1-259A", self.litter)
        with patch.object(number_assets, "record") as staged:
            response = self._patch("man", self.litter, {"breeding_herd": "G2"})
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertIn("G1-259A", response.get_json()["detail"])
        stored = db.Breeding.get_by_id(self.litter.id)
        self.assertEqual((stored.breeding_herd_id.herd, stored.litter_number), ("G1", 9))
        self.assertEqual(self._numbers([*self.kits, odd]), ["G1-2591", "G1-2592", "G1-259A"])
        self.assertEqual(self._birth_row(self.kits[0]).herd.herd, "G1")
        self.assertFalse(staged.called, "no certificate or photo staged to move")

    def test_a_zero_padded_holder_of_a_new_position_changes_nothing(self):
        """G1-26032 is litter 3's position 2 in parse_number's form, as G1-2632 is: no two rabbits at one position."""
        moved_away = db.Breeding.get(db.Breeding.litter_number == 1, db.Breeding.birth_date == date(2026, 1, 10))
        holder = self._kit("G1-26032", moved_away)
        with patch.object(number_assets, "record") as staged:
            response = self._patch("man", self.litter, {"birth_date": "2026-01-03"})
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertIn("G1-26032", response.get_json()["detail"])
        stored = db.Breeding.get_by_id(self.litter.id)
        self.assertEqual((stored.birth_date, stored.litter_number), (date(2025, 12, 30), 9))
        self.assertEqual(self._numbers([*self.kits, holder]), ["G1-2591", "G1-2592", "G1-26032"])
        self.assertFalse(staged.called, "no certificate or photo staged to move")


class TestRenumberMovesCertificate(DatabaseTest):
    """The v1 certificate lives at S3 ``{number}/certificate.pdf``; renumbering must take it along.

    Every v1 lookup derives the key from the CURRENT number (v2 download fallback, legacy
    issue/update/verify). Before the fix a litter swap served each rabbit the other's certificate
    and a plain renumber made it unreachable.
    """

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        p = patch.object(settings.s3, "endpoint", None)
        p.start()
        self.addCleanup(p.stop)
        m = mock_aws()
        m.start()
        self.addCleanup(m.stop)
        from utils.cert_acess import upload_certificate

        herd = self.herds[0]
        self.herd = herd
        # Litter #1 born AFTER litter #2: renumber swaps them.
        self.b1 = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 3, 1), litter_number=1)
        self.b2 = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2030, 2, 1), litter_number=2)
        self.a = db.Individual.create(
            number=f"{herd.herd}-3011", origin_herd=herd, breeding=self.b1, sex="female", digital_certificate=100001
        )
        self.b = db.Individual.create(
            number=f"{herd.herd}-3021", origin_herd=herd, breeding=self.b2, sex="female", digital_certificate=100002
        )
        upload_certificate(pdf_bytes=b"%PDF-A", ind_number=self.a.number)
        upload_certificate(pdf_bytes=b"%PDF-B", ind_number=self.b.number)
        self.client.post("/api/login", json={"username": "admin", "password": "pass"})

    def test_litter_swap_keeps_each_rabbits_own_certificate(self):
        resp = self.client.post(
            "/api/v2/breeding/renumber", json={"herd_id": self.herd.herd, "year": 2030, "confirm": True}
        )
        self.assertEqual(resp.status_code, 200, resp.get_json())
        new_a = db.Individual.get_by_id(self.a.id).number
        new_b = db.Individual.get_by_id(self.b.id).number
        self.assertEqual((new_a, new_b), (f"{self.herd.herd}-3021", f"{self.herd.herd}-3011"))
        got_b = self.client.get(f"/api/v2/certificates/{new_b}")
        self.assertEqual(
            got_b.data[:6], b"%PDF-B", f"rabbit B ({new_b}) download -> {got_b.status_code} {got_b.data[:20]!r}"
        )
        got_a = self.client.get(f"/api/v2/certificates/{new_a}")
        self.assertEqual(got_a.data[:6], b"%PDF-A", f"rabbit A ({new_a}) download -> {got_a.status_code}")

    def test_single_litter_renumber_keeps_certificate_reachable(self):
        # the setUp's litters are out of birth order (for the swap); a single number keeps the order (#490)
        db.Breeding.update(birth_date=date(2030, 1, 1)).where(db.Breeding.id == self.b1.id).execute()
        resp = self.client.patch(f"/api/v2/breeding/{self.b2.id}/litter-number", json={"litter_number": 3})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        new_b = db.Individual.get_by_id(self.b.id).number
        self.assertEqual(new_b, f"{self.herd.herd}-3031")
        got = self.client.get(f"/api/v2/certificates/{new_b}")
        self.assertEqual(
            (got.status_code, got.data[:6]),
            (200, b"%PDF-B"),
            f"rabbit B ({new_b}) download -> {got.status_code} {got.data[:60]!r}",
        )
        from botocore.exceptions import ClientError
        from utils.cert_acess import check_certificate_s3

        with self.assertRaises(ClientError, msg="the old key is removed, so a future G1-3021 cannot inherit it"):
            check_certificate_s3(f"{self.herd.herd}-3021")


class TestRenumberMovesPhoto(DatabaseTest):
    """Photos are stored as kaniner/{number}.jpg (+ _thumb) and both frontends build the URL from the
    CURRENT number. Before the fix a litter swap showed each rabbit the other's photo and a plain renumber a
    broken image.
    """

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        self._upload_dir = tempfile.mkdtemp()
        self._old_env = os.environ.get("UPLOAD_FOLDER")
        os.environ["UPLOAD_FOLDER"] = self._upload_dir
        super().setUp()
        self.kaniner = os.path.join(self._upload_dir, "kaniner")
        os.makedirs(self.kaniner)
        herd = self.herds[0]
        self.herd = herd
        self.b1 = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2026, 3, 1), litter_number=1)
        self.b2 = db.Breeding.create(breeding_herd_id=herd, birth_date=date(2026, 2, 1), litter_number=2)
        self.a = db.Individual.create(
            number=f"{herd.herd}-2611", origin_herd=herd, breeding=self.b1, sex="female", has_photo=True
        )
        self.b = db.Individual.create(
            number=f"{herd.herd}-2621", origin_herd=herd, breeding=self.b2, sex="female", has_photo=True
        )
        for ind, tag in ((self.a, b"photo-of-A"), (self.b, b"photo-of-B")):
            for suffix in (".jpg", "_thumb.jpg"):
                with open(os.path.join(self.kaniner, f"{ind.number}{suffix}"), "wb") as f:
                    f.write(tag + suffix.encode())
        self.client.post("/api/login", json={"username": "admin", "password": "pass"})

    def tearDown(self):
        shutil.rmtree(self._upload_dir, ignore_errors=True)
        if self._old_env is None:
            os.environ.pop("UPLOAD_FOLDER", None)
        else:
            os.environ["UPLOAD_FOLDER"] = self._old_env
        super().tearDown()

    def _photo_at(self, name):
        path = os.path.join(self.kaniner, name)
        if not os.path.exists(path):
            return None
        with open(path, "rb") as f:
            return f.read()

    def test_litter_swap_keeps_each_rabbits_own_photo(self):
        resp = self.client.post(
            "/api/v2/breeding/renumber", json={"herd_id": self.herd.herd, "year": 2026, "confirm": True}
        )
        self.assertEqual(resp.status_code, 200, resp.get_json())
        new_b = db.Individual.get_by_id(self.b.id)
        self.assertEqual(new_b.number, f"{self.herd.herd}-2611")
        self.assertTrue(new_b.has_photo)
        got = self._photo_at(f"{new_b.number}.jpg")
        self.assertEqual(got, b"photo-of-B.jpg", f"photo served for rabbit B at {new_b.number}.jpg = {got!r}")
        self.assertEqual(self._photo_at(f"{new_b.number}_thumb.jpg"), b"photo-of-B_thumb.jpg")
        self.assertEqual(self._photo_at(f"{self.herd.herd}-2621.jpg"), b"photo-of-A.jpg")
        self.assertEqual([f for f in os.listdir(self.kaniner) if f.startswith("~")], [])

    def test_single_litter_renumber_keeps_photo_reachable(self):
        resp = self.client.patch(f"/api/v2/breeding/{self.b1.id}/litter-number", json={"litter_number": 5})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        new_a = db.Individual.get_by_id(self.a.id)
        self.assertEqual(new_a.number, f"{self.herd.herd}-2651")
        got = self._photo_at(f"{new_a.number}.jpg")
        self.assertEqual(
            got,
            b"photo-of-A.jpg",
            f"has_photo={new_a.has_photo} but {new_a.number}.jpg = {got!r}; files: {sorted(os.listdir(self.kaniner))}",
        )
        self.assertEqual(self._photo_at(f"{new_a.number}_thumb.jpg"), b"photo-of-A_thumb.jpg")
        self.assertEqual(
            sorted(os.listdir(self.kaniner)),
            sorted(f"{self.herd.herd}-{n}" for n in ("2621.jpg", "2621_thumb.jpg", "2651.jpg", "2651_thumb.jpg")),
        )


class TestUpdateBreedingCertifiedGuard(DatabaseTest):
    """Parents and birth date of a litter with a certified kit are manager-only, as MoveToLitter is."""

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        self.b = db.Breeding.create(
            breed_date=date(2023, 1, 15),
            birth_date=date(2023, 2, 15),
            mother=self.parents[0],
            father=self.parents[1],
            litter_size=3,
            litter_size6w=3,
            breeding_herd_id=self.herds[0],
        )

    def _login(self, username):
        self.client.post("/api/login", json={"username": username, "password": "pass"})

    def _kit(self, **kw):
        kit = db.Individual.create(origin_herd=self.herds[0], breeding=self.b, sex="female", **kw)
        ht_row("BIRTH", individual=kit, herd=self.herds[0], herd_tracking_date=self.b.birth_date)
        return kit

    def _patch(self, body):
        return self.client.patch(f"/api/v2/breeding/{self.b.id}", json=body)

    def test_owner_refused_for_birth_date_and_parents_with_certified_kit(self):
        self._kit(number="G1-2101", certificate="C-GUARD-1")
        self._login("owner")
        # a new father on a registered rabbit is the correction's for everyone (#484 §6)
        for body, status, title in (
            ({"birth_date": "2023-02-16"}, 403, "Forbidden"),
            ({"father": self.parents[3].number}, 409, "use_correction"),
        ):
            response = self._patch(body)
            self.assertEqual((response.status_code, response.get_json()["title"]), (status, title), body)
        stored = db.Breeding.get_by_id(self.b.id)
        self.assertEqual((stored.birth_date, stored.father_id), (date(2023, 2, 15), self.parents[1].id))

    def test_owner_refused_with_digital_certificate_via_legacy_envelope(self):
        self._kit(number="G1-2101", digital_certificate=987001)
        result = da.update_breeding({"id": self.b.id, "birth_date": "2023-02-16"}, self.owner.uuid)
        self.assertEqual(result["status"], "error")
        self.assertIn("genbanksansvarig", result["message"])

    def test_manager_may_change_birth_date_with_certified_kit(self):
        self._kit(number="G1-2101", certificate="C-GUARD-1")
        self._login("man")
        response = self._patch({"birth_date": "2023-02-16", "reason": "Rättelse"})
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(db.Breeding.get_by_id(self.b.id).birth_date, date(2023, 2, 16))

    def test_owner_may_change_litter_size_and_echoed_values_with_certified_kit(self):
        self._kit(number="G1-2101", certificate="C-GUARD-1")
        self._login("owner")
        response = self._patch({"litter_size": 4, "birth_date": "2023-02-15", "mother": self.parents[0].number})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(db.Breeding.get_by_id(self.b.id).litter_size, 4)

    def test_owner_may_change_birth_date_with_only_uncertified_kits(self):
        self._kit(number="G1-2101")
        self._login("owner")
        response = self._patch({"birth_date": "2023-02-16"})
        self.assertEqual(response.status_code, 200, response.get_json())
