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


class TestReviewFindings(RosterNumbersTest):
    """Round 1 of the review (Codex and Opus, 2026-12-08)."""

    def test_a_dead_row_taken_by_a_registration_counts_as_alive_at_six_weeks(self):
        """Born 2, alive at 6 weeks 1, rows open and dead: the dead row's number on paper would make two alive."""
        litter = self._litter(litter_size=2, litter_size6w=1)
        self._rows(litter, ["undecided", "died"])
        self._login()
        self._refused(self._body(litter, position=2), 422, "roster_alive_exceeds_6w")

    def test_every_open_row_shows_its_number_while_a_registration_remains(self):
        """Born 2, position 1 retired: one registration remains, and either open row may take it."""
        litter = self._litter(litter_size=2, litter_size6w=2)
        db.Individual.create(number=number(1), origin_herd=self.herds[0], breeding=litter, voided=True)
        rows = self._rows(litter, ["undecided", "undecided"])
        self._login()
        self.assertEqual(self._shown(litter), {rows[0].id: number(2), rows[1].id: number(3)})
        response = self._promote(rows[1], paper_number=number(3))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(self._shown(litter)[rows[0].id], None)  # the litter is full now

    def test_the_papers_dry_run_for_a_row_compares_with_the_rows_number(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        _, second, _ = self._rows(litter, ["undecided"] * 3)
        self._login()
        body = {"breeding_id": litter.id, "paper_number": number(3), "bunny_id": second.id}
        check = self.client.post("/api/v2/individual/number-check", json=body).get_json()
        self.assertEqual((check["status"], check["stamboken_number"]), ("conflict", number(2)))

    def test_an_unnumbered_litters_named_row_and_paper_are_checked_once(self):
        """A litter added without a certificate: the paper numbers it and is compared with the row's position."""
        litter = self._litter(litter_size=3, litter_size6w=3, litter_number=None)
        _, second, _ = self._rows(litter, ["died", "undecided", "undecided"])
        self._login()
        paper = {"paper_number": "G1-2513"}  # kull 1, position 3: the row holds 2
        response = self._promote(second, **paper)
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "number_conflict"))
        self.assertEqual(response.get_json()["stamboken_number"], "G1-2512")
        resolution = {"expected_number": "G1-2512", "choice": "use_stamboken_number"}
        response = self._promote(second, **paper, resolution=resolution)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["individual"]["number"], "G1-2512")

    def test_an_unnumbered_litters_suggestion_is_the_first_open_rows(self):
        litter = self._litter(litter_size=3, litter_size6w=2, litter_number=None)
        self._rows(litter, ["died", "undecided", "undecided"])
        self._login()
        data = self.client.get(f"/api/v2/individual/suggest-number?breeding_id={litter.id}").get_json()
        self.assertEqual((data["suggested_position"], [row["position"] for row in data["rows"]]), (2, [1, 2, 3]))

    def test_a_registration_without_a_row_is_refused_when_another_row_now_holds_the_number(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        first, second, _ = self._rows(litter, ["undecided"] * 3)
        self._login()
        self._refused({**self._body(litter, position=1), "expected_row": second.id}, 409, "row_changed")
        response = self.client.post(URL, json={**self._body(litter, position=1), "expected_row": first.id})
        self.assertEqual(response.status_code, 201, response.get_json())

    def test_a_reorder_is_refused_when_a_kit_was_registered_meanwhile(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        rows = self._rows(litter, ["undecided"] * 3)
        self._login()
        self.assertEqual(self._promote(rows[2], paper_number=number(3)).status_code, 201)
        swap = [rows[2].id, rows[1].id, rows[0].id]  # a swap of the first and third, seen before the registration
        url = f"/api/v2/breeding/{litter.id}/roster/reorder"
        response = self.client.post(url, json={"order": swap, "seen_registered": []})
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "roster_changed"))
        self.assertEqual(self._shown(litter)[rows[1].id], number(2))

    def test_an_unpromoted_row_goes_last_and_the_others_keep_their_numbers(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        rows = self._rows(litter, ["undecided"] * 3)
        self._login()
        with (
            mock.patch("utils.registration._apply_certificate", return_value=(None, None)),
            mock.patch("utils.registration.digital_certificate_refusal", return_value=None),
        ):
            self.assertEqual(self._promote(rows[0], digital=True).status_code, 201)
        self.assertEqual(self.client.post(f"/api/v2/bunny/{rows[0].id}/unpromote").status_code, 200)
        shown = self._shown(litter)
        self.assertEqual((shown[rows[1].id], shown[rows[2].id], shown[rows[0].id]), (number(2), number(3), number(4)))


class TestReviewRound2(RosterNumbersTest):
    """Round 2 of the review (Codex and Opus, 2026-12-08)."""

    def _digital(self, body):
        with (
            mock.patch("utils.registration._apply_certificate", return_value=(None, None)),
            mock.patch("utils.registration.digital_certificate_refusal", return_value=None),
        ):
            return self.client.post(URL, json=body)

    def _digital_body(self, litter, **fields):
        body = {**self._body(litter, certificate_type="digital"), **fields}
        for key in ("paper_certificate", "paper_number"):
            body.pop(key)
        return body

    def test_a_registration_without_a_row_checks_the_number_the_dialog_showed(self):
        """The same first open row, but the dead row above it moved last: the number is no longer the one shown."""
        litter = self._litter(litter_size=3, litter_size6w=2)
        dead, first, _ = self._rows(litter, ["died", "undecided", "undecided"])
        self._login()
        db.Bunny.update(slot_order=9).where(db.Bunny.id == dead.id).execute()  # moved last meanwhile
        response = self._digital(self._digital_body(litter, expected_row=first.id, expected_number=number(2)))
        self.assertEqual((response.status_code, response.get_json()["number"]), (409, number(1)))
        response = self._digital(self._digital_body(litter, expected_row=first.id, expected_number=number(1)))
        self.assertEqual(response.status_code, 201, response.get_json())

    def test_a_paper_registration_without_a_row_checks_the_number_the_user_confirmed(self):
        """#548: the dialog's question named another number than the one the paper's now gives on the same row."""
        litter = self._litter(litter_size=2, litter_size6w=2)
        first, _ = self._rows(litter, ["undecided"] * 2)
        self._login()
        body = {**self._body(litter, paper_number=number(1)), "expected_row": first.id}
        response = self.client.post(URL, json={**body, "expected_number": number(1, litter=2)})
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "number_changed"))
        self.assertEqual(response.get_json()["number"], number(1))
        self.assertFalse(db.Individual.select().where(db.Individual.breeding == litter).exists())
        response = self.client.post(URL, json={**body, "expected_number": number(1)})
        self.assertEqual(response.status_code, 201, response.get_json())

    def test_a_registration_without_a_row_is_refused_when_the_rows_details_changed_since(self):
        """#548: someone else changes the row after the dialog read it: the same row and number, other details."""
        self._login()
        changes = {"fate": "died"}, {"observed_sex": "male"}, {"observed_color": None}, {"label": "Bo"}
        cases = [(change, paper) for change in changes for paper in (True, False)]
        for n, (change, paper) in enumerate(cases, start=1):
            with self.subTest(change=change, paper=paper):
                litter = self._litter(litter_number=n, litter_size=3, litter_size6w=2)
                first, _ = self._rows(litter, ["undecided"] * 2)
                shown = self.client.get(f"/api/v2/individual/suggest-number?breeding_id={litter.id}").get_json()
                row = {key: shown["rows"][0][key] for key in ("fate", "label", "observed_sex", "observed_color")}
                self.assertEqual(self.client.patch(f"/api/v2/bunny/{first.id}", json=change).status_code, 200)
                body = self._body(litter) if paper else self._digital_body(litter, position=1)
                body |= {"expected_row": first.id, "expected_number": number(1, n), "expected_row_details": row}
                response = self._digital(body)
                self.assertEqual((response.status_code, response.get_json().get("title")), (409, "row_changed"))
                self.assertIsNone(db.Bunny.get_by_id(first.id).individual_id)

    def test_a_row_with_the_details_the_dialog_showed_takes_the_rabbit(self):
        litter = self._litter(litter_size=2, litter_size6w=2)
        first, _ = self._rows(litter, ["kept_unregistered", "undecided"])
        self._login()
        row = {"fate": "kept_unregistered", "label": first.label, **KIT}
        body = {**self._body(litter, paper_number=number(1)), "expected_row": first.id, "expected_row_details": row}
        self._refused({**body, "expected_row_details": "died"}, 400, "Bad Request", "expected_row_details")
        response = self.client.post(URL, json=body)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(db.Bunny.get_by_id(first.id).fate, "registered")

    def test_expected_number_must_be_text(self):
        litter = self._litter(litter_size=2, litter_size6w=2)
        rows = self._rows(litter, ["undecided"] * 2)
        self._login()
        response = self._promote(rows[0], paper_number=number(1), expected_number=1)
        self.assertEqual(response.status_code, 400)
        self._refused({**self._body(litter), "expected_number": 1}, 400, "Bad Request", "expected_number")

    def test_an_undone_delete_goes_back_in_front_of_a_registered_row(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        first, registered, last = self._rows(litter, ["undecided"] * 3)
        self._login()
        self.assertEqual(self._promote(registered, paper_number=number(2)).status_code, 201)
        url = f"/api/v2/breeding/{litter.id}/roster/reorder"
        order = [first.id, registered.id, last.id]
        response = self.client.post(url, json={"order": order, "restore": True, "seen_registered": [registered.id]})
        self.assertEqual([row["id"] for row in response.get_json()["roster"]], order)

    def test_the_roster_says_when_the_litter_is_full(self):
        litter = self._litter(litter_size=1, litter_size6w=1)
        rows = self._rows(litter, ["undecided", "died"])
        self._login()
        self.assertFalse(self.client.get(f"/api/v2/breeding/{litter.id}/roster").get_json()["full"])
        self.assertEqual(self._promote(rows[0], paper_number=number(1)).status_code, 201)
        self.assertTrue(self.client.get(f"/api/v2/breeding/{litter.id}/roster").get_json()["full"])

    def test_the_report_asks_for_genbanksansvarig_when_its_number_is_a_dead_kits(self):
        from utils.individual_number_v2 import RosterActionError
        from utils.registration import REVIVED_DEAD_ROW_REPORT, register_rabbit

        litter = self._litter(litter_size=2, litter_size6w=1)
        self._rows(litter, ["undecided", "died"])
        with self.assertRaises(RosterActionError) as refused:
            register_rabbit(
                self.admin,
                lambda herd: True,
                breeding_id=litter.id,
                sex="female",
                color="bleighe",
                certificate_type="paper",
                paper_certificate="REP-454",
                paper_number=number(2),
                genebank=litter.breeding_herd_id.genebank_id,
            )
        self.assertEqual((refused.exception.status, refused.exception.detail), (422, REVIVED_DEAD_ROW_REPORT))


class TestPaperConflictNamesTheRow(RosterNumbersTest):
    def test_a_position_no_rabbit_has_names_the_kullista_row_and_its_advice(self):
        """Found in the click-through 2026-12-08: the conflict said "en kanin i en genbank du inte har åtkomst till"
        for a position that only a kullista row holds."""
        from utils.individual_number_v2 import number_check

        litter = self._litter(litter_size=4, litter_size6w=4)
        rows = self._rows(litter, ["undecided"] * 4)
        db.Bunny.update(label="Bo").where(db.Bunny.id == rows[2].id).execute()
        check = number_check(self.admin, number(3), breeding=litter, position=2)
        self.assertEqual(
            [c["holder"] for c in check["conflicts"] if c["kind"] == "position"], [{"row": 3, "label": "Bo"}]
        )
        advice = [a["text"] for a in check["actions"] if a["kind"] == "position"]
        self.assertTrue(advice and advice[0].startswith("Plats 3 hör till Bo på rad 3 i kullistan."), advice)
        free = number_check(self.admin, number(7), breeding=litter, position=2)
        self.assertEqual([c["holder"] for c in free["conflicts"] if c["kind"] == "position"], [{"free": True}])
        # not Lägg till kanin, which would leave the kit's own row open and count it twice
        (advice,) = [a for a in free["actions"] if a["kind"] == "position"]
        self.assertIn("skicka meddelandet till genbanksansvarig", advice["text"])
        self.assertNotIn("Lägg till kanin", advice["text"])
        self.assertIsNotNone(advice["manager_message"])


class TestFinalReview(RosterNumbersTest):
    """The last review after #449 was merged in (Codex, 2026-12-09)."""

    def test_a_number_no_row_holds_cannot_add_a_kit_past_the_count_born(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        self._rows(litter, ["undecided"] * 3)
        self._login()
        data = self._refused(self._body(litter, position=4), 409, "no_row_for_number")
        self.assertIn("rätta antal födda", data["detail"])

    def test_a_dead_row_is_not_revived_past_alive_at_six_weeks_counting_rabbits_without_a_row(self):
        litter = self._litter(litter_size=3, litter_size6w=2)
        db.Individual.create(number=number(9), origin_herd=self.herds[0], breeding=litter, certificate="X-1")
        self._rows(litter, ["kept_unregistered", "died"])
        self._login()
        self._refused(self._body(litter, position=2), 422, "roster_alive_exceeds_6w")
