"""A kit's number is its row's in the kullista and holds whatever order the kits are registered in (#454).

isort:skip_file
"""

import os
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.database as db  # noqa: E402

from tests.test_registration import URL, RegistrationTest  # noqa: E402

KIT = {"observed_sex": "female", "observed_color": "bleighe"}


def number(position, litter=1):
    """G1's litter of 2025 (RegistrationTest._litter) at `position`."""
    return f"G1-25{litter}{position}"


class RosterNumbersTest(RegistrationTest):
    def _rows(self, litter, fates):
        return [
            db.Bunny.create(breeding=litter, slot_order=n, fate=fate, **KIT) for n, fate in enumerate(fates, start=1)
        ]

    def _shown(self, litter):
        """Every row's number in the kullista: the registered rabbit's, else the one the row holds."""
        response = self.client.get(f"/api/v2/breeding/{litter.id}/roster")
        self.assertEqual(response.status_code, 200, response.get_json())
        return {
            row["id"]: (row.get("individual") or {}).get("number") or row.get("provisional_number")
            for row in response.get_json()["roster"]
        }

    def _promote(self, row, digital=False, **body):
        if digital:  # a digital registration whose certificate is never signed here: the number is Stamboken's
            with (
                mock.patch("utils.registration._apply_certificate", return_value=(None, None)),
                mock.patch("utils.registration.digital_certificate_refusal", return_value=None),
            ):
                return self.client.post(f"/api/v2/bunny/{row.id}/promote", json={"certificate_type": "digital", **body})
        paper = {"certificate_type": "paper", "paper_certificate": f"P454-{row.id}", **body}
        return self.client.post(f"/api/v2/bunny/{row.id}/promote", json=paper)


class TestEveryRowKeepsItsNumber(RosterNumbersTest):
    def test_rows_registered_in_any_order_get_their_own_numbers_and_a_dead_kit_leaves_a_hole(self):
        """The regression #454 reports: kit 4 registered first got the lowest free number, and a dead kit moved
        the numbers below it. Each row's number holds through every registration, digital or paper."""
        for n, (order, digital) in enumerate((((4, 1, 6), True), ((6, 3, 1, 5), False), ((5, 4, 3), True)), start=1):
            with self.subTest(order=order, digital=digital):
                litter = self._litter(litter_number=n, litter_size=6, litter_size6w=5)
                rows = self._rows(litter, ["undecided", "died", "undecided", "undecided", "undecided", "undecided"])
                self._login()
                expected = {row.id: number(k, n) for k, row in enumerate(rows, start=1)}
                self.assertEqual(self._shown(litter), expected)
                for kit in order:
                    row = rows[kit - 1]
                    paper = {} if digital else {"paper_number": number(kit, n)}
                    response = self._promote(row, digital=digital, **paper)
                    self.assertEqual(response.status_code, 201, response.get_json())
                    self.assertEqual(response.get_json()["individual"]["number"], number(kit, n))
                    self.assertEqual(self._shown(litter), expected)  # no other row's number moved

    def test_a_kit_registered_from_paper_with_another_rows_number_is_a_conflict(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        _, second, _ = self._rows(litter, ["undecided"] * 3)
        self._login()
        response = self._promote(second, paper_number=number(3))
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "number_conflict"))
        self.assertEqual(response.get_json()["stamboken_number"], number(2))
        self.assertFalse(db.Individual.select().where(db.Individual.breeding == litter).exists())

    def test_a_row_with_a_fate_cannot_be_registered_from_the_row(self):
        litter = self._litter(litter_size=3, litter_size6w=2)
        _, dead, _ = self._rows(litter, ["undecided", "died", "undecided"])
        self._login()
        response = self._promote(dead, paper_number=number(2))
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "not_open"))

    def test_the_dialog_number_must_still_be_the_rows(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        first, second, _ = self._rows(litter, ["undecided"] * 3)
        self._login()
        response = self._promote(second, paper_number=number(2), expected_number=number(3))
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "number_changed"))
        self.assertEqual(response.get_json()["number"], number(2))
        response = self._promote(second, paper_number=number(2), expected_number=number(2))
        self.assertEqual(response.status_code, 201, response.get_json())


class TestRegisteringWithoutARow(RosterNumbersTest):
    """Lägg till kanin, the inbox and the yearly report name no row: the number decides it (Jonas 2026-12-08)."""

    def test_a_chosen_number_takes_the_row_that_holds_it(self):
        litter = self._litter(litter_size=4, litter_size6w=4)
        rows = self._rows(litter, ["undecided"] * 4)
        self._login()
        response = self.client.post(URL, json=self._body(litter, position=3))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["individual"]["number"], number(3))
        self.assertEqual(db.Bunny.get_by_id(rows[2].id).fate, "registered")
        self.assertEqual([db.Bunny.get_by_id(row.id).individual_id for row in rows].count(None), 3)

    def test_a_number_held_by_a_row_with_a_fate_takes_that_row(self):
        litter = self._litter(litter_size=4, litter_size6w=4)
        rows = self._rows(litter, ["undecided", "kept_unregistered", "undecided", "undecided"])
        self._login()
        response = self.client.post(URL, json=self._body(litter, position=2))
        self.assertEqual(response.status_code, 201, response.get_json())
        kept = db.Bunny.get_by_id(rows[1].id)
        self.assertEqual((kept.fate, kept.individual.number), ("registered", number(2)))

    def test_without_a_number_it_takes_the_first_open_rows_not_a_dead_rows(self):
        litter = self._litter(litter_size=4, litter_size6w=3)
        rows = self._rows(litter, ["died", "undecided", "undecided", "undecided"])
        self._login()
        body = self._body(litter, certificate_type="digital")
        for key in ("paper_certificate", "paper_number"):
            body.pop(key)
        with (
            mock.patch("utils.registration._apply_certificate", return_value=(None, None)),
            mock.patch("utils.registration.digital_certificate_refusal", return_value=None),
        ):
            response = self.client.post(URL, json=body)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["individual"]["number"], number(2))
        self.assertEqual(db.Bunny.get_by_id(rows[1].id).fate, "registered")

    def test_a_registered_number_cannot_be_chosen(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        rows = self._rows(litter, ["undecided"] * 3)
        self._login()
        self.assertEqual(self._promote(rows[0], paper_number=number(1)).status_code, 201)
        with mock.patch("utils.registration.digital_certificate_refusal", return_value=None):
            body = {**self._body(litter, certificate_type="digital"), "position": 1}
            self._refused(body, 422, "litter_full")


class TestReorder(RosterNumbersTest):
    def test_a_registered_row_keeps_its_place_and_number(self):
        litter = self._litter(litter_size=4, litter_size6w=4)
        rows = self._rows(litter, ["undecided"] * 4)
        self._login()
        self.assertEqual(self._promote(rows[1], paper_number=number(2)).status_code, 201)
        order = [rows[3].id, rows[0].id, rows[1].id, rows[2].id]  # the last kit dragged to the top
        response = self.client.post(f"/api/v2/breeding/{litter.id}/roster/reorder", json={"order": order})
        self.assertEqual(response.status_code, 200, response.get_json())
        listed = [row["id"] for row in response.get_json()["roster"]]
        self.assertEqual(listed, [rows[3].id, rows[1].id, rows[0].id, rows[2].id])
        shown = self._shown(litter)
        self.assertEqual([shown[i] for i in listed], [number(n) for n in (1, 2, 3, 4)])


class TestSuggestion(RosterNumbersTest):
    def test_the_suggestion_lists_each_rows_number_and_details_and_suggests_the_first_open_row(self):
        """The dialog asks before a chosen number takes a row whose details differ (Jonas 2026-12-08)."""
        litter = self._litter(litter_size=3, litter_size6w=2)
        dead, second, _ = self._rows(litter, ["died", "undecided", "undecided"])
        db.Bunny.update(label="Cia").where(db.Bunny.id == second.id).execute()
        self._login()
        response = self.client.get(f"/api/v2/individual/suggest-number?breeding_id={litter.id}")
        self.assertEqual(response.status_code, 200, response.get_json())
        data = response.get_json()
        self.assertEqual(data["suggested"], number(2))
        self.assertEqual(
            [(row["position"], row["row"], row["label"], row["fate"]) for row in data["rows"]],
            [(1, 1, None, "died"), (2, 2, "Cia", "undecided"), (3, 3, None, "undecided")],
        )
