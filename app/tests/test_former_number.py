"""The numbers a rabbit had (#484): the trigger on individual.number, its cleanup at commit and the backfill.

isort:skip_file
"""

import os
from datetime import date, datetime
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
from utils.individual_commands import MoveToLitter, RenameIndividual, execute  # noqa: E402
from utils.individual_number_v2 import default_position, renumber_litters, row_numbers  # noqa: E402

from tests.database_test import rewind_migrations  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402
from tests.test_individual_commands import IndividualTest  # noqa: E402
from tests.test_registration_correct import CorrectionTest  # noqa: E402
from tests.test_roster_numbers import URL, RosterNumbersTest, number  # noqa: E402

F = db.IndividualFormerNumber


def history(rabbit):
    """The rabbit's former numbers as (number, litter id, position), oldest first."""
    rows = F.select().where(F.individual == rabbit.id).order_by(F.id)
    return [(row.number, row.breeding_id, row.position) for row in rows]


class FormerNumberTest(IndividualTest):
    def _kit(self, litter, number, herd=None):
        kit = db.Individual.create(origin_herd=herd or self.herds[0], breeding=litter, number=number)
        born = litter.birth_date if litter else datetime(2026, 2, 1)
        ht_row("BIRTH", herd=herd or self.herds[0], individual=kit, herd_tracking_date=born)
        return kit

    def _numbered(self, birth, litter_number, herd=None):
        litter = self._litter(birth, herd=herd)
        litter.litter_number = litter_number
        litter.save()
        return litter

    def _save(self, rabbit, number, **fields):
        rabbit.number = number
        for key, value in fields.items():
            setattr(rabbit, key, value)
        rabbit.save()


class TestTrigger(FormerNumberTest):
    def test_the_old_apps_rename_and_year_fix_in_one_call_keeps_only_the_first_number(self):
        newer, older = self._numbered(datetime(2026, 2, 1), 2), self._numbered(datetime(2025, 6, 1), 2)
        kit = self._kit(newer, "G1-2621")
        commands = (RenameIndividual("G1-2629"), MoveToLitter(older.id))
        self._run(self.manager, *commands, ind=kit, target_breeding=older.id)
        self.assertEqual(self._stored(kit).number, "G1-2529")
        self.assertEqual(history(kit), [("G1-2621", newer.id, 1)])

    def test_a_move_over_new_year_reads_the_litter_from_the_number_not_the_new_litter(self):
        newer, older = self._numbered(datetime(2026, 2, 1), 2), self._numbered(datetime(2025, 6, 1), 2)
        kit = self._kit(newer, "G1-2621")
        self._run(self.manager, MoveToLitter(older.id), ind=kit, target_breeding=older.id)
        self.assertEqual(self._stored(kit).number, "G1-2521")
        self.assertEqual(history(kit), [("G1-2621", newer.id, 1)])

    def test_a_renumbered_rabbit_keeps_its_place_and_names_no_other_litter(self):
        first = self._numbered(datetime(2026, 1, 5), 1)
        litter = self._numbered(datetime(2026, 3, 5), 2)
        between = self._numbered(datetime(2026, 2, 5), 3)  # born before `litter`: the renumber swaps the two
        kit, other = self._kit(litter, "G1-2621"), self._kit(between, "G1-2631")
        self._run(self.manager, RenameIndividual("G1-2624"), ind=kit)
        renumber_litters("G1", 2026, confirm=True)
        self.assertEqual((self._stored(kit).number, self._stored(other).number), ("G1-2634", "G1-2621"))
        self.assertEqual(history(kit), [("G1-2621", litter.id, 1), ("G1-2624", None, None)])
        self.assertEqual(history(other), [("G1-2631", None, None)])
        self.assertEqual(db.Breeding.get_by_id(first.id).litter_number, 1)

    def test_the_rabbits_own_litter_wins_and_an_ambiguous_number_gets_no_place(self):
        """A herd code is unique only within its genebank: Mellerud has a G1 too, with a litter 2 of 2026."""
        litter = self._numbered(datetime(2026, 2, 1), 2)
        twin = db.Herd.create(genebank=self.genebanks[1], herd="G1", is_active=True)
        self._numbered(datetime(2026, 3, 1), 2, herd=twin)
        kit, loose = self._kit(litter, "G1-2621"), self._kit(litter, "G1-2622")
        self._save(kit, "G1-2625")
        loose.breeding = None
        loose.save()
        self._save(loose, "G1-2629")
        self.assertEqual(history(kit), [("G1-2621", litter.id, 1)])
        self.assertEqual(history(loose), [("G1-2622", None, None)])

    def test_a_litter_that_follows_its_kit_to_another_herd_gives_no_place_in_a_twin_herds_litter(self):
        """ChangeOriginHerd saves the origin first; the kit's litter moves with its number (save_moved_litter)."""
        single = self._numbered(datetime(2021, 3, 1), 1)
        kit = self._kit(single, "G1-2113")
        kit.certificate = "99"
        kit.save()
        twin = db.Herd.create(genebank=self.genebanks[1], herd="G1", is_active=True)
        self._numbered(datetime(2021, 4, 1), 1, herd=twin)
        form = {"id": kit.id, "number": "G1-2113", "herd": None, "origin_herd": {"herd": "G2"}, "breeding": single.id}
        result = da.update_individual(form, self.manager.uuid)
        self.assertEqual(result["status"], "success", result)
        self.assertEqual(self._stored(kit).number, "G2-2113")
        self.assertEqual(history(kit), [("G1-2113", None, None)])

    def test_released_and_restored_in_one_transaction_leaves_no_row(self):
        kit = self._kit(self._numbered(datetime(2026, 2, 1), 2), "G1-2621")
        with db.DATABASE.atomic():
            self._save(kit, f"VOID-{kit.id}", voided=True)
            self.assertEqual([row[0] for row in history(kit)], ["G1-2621"])  # written at the first change
            self._save(kit, "G1-2621", voided=False)
        self.assertEqual(history(kit), [])

    def test_an_undone_registration_leaves_no_row_but_a_new_number_does(self):
        litter = self._numbered(datetime(2026, 2, 1), 2)
        undone, moved, paper = self._kit(litter, "G1-2621"), self._kit(litter, "G1-2622"), self._kit(litter, "G1-2623")
        with db.DATABASE.atomic():
            self._save(undone, f"VOID-{undone.id}", voided=True)
            self.assertEqual(len(history(undone)), 1)
        with db.DATABASE.atomic():
            self._save(moved, f"VOID-{moved.id}", voided=True)
            self._save(moved, "G1-2625", voided=False)
        self._save(paper, "VOID-PAPPER")  # the old app saves what it is given on a valid rabbit
        self.assertEqual(history(undone), [])
        self.assertEqual(history(moved), [("G1-2622", litter.id, 2)])
        self.assertEqual(history(paper), [("G1-2623", litter.id, 3)])

    def test_a_number_that_was_a_transient_or_a_release_is_no_former_number(self):
        litter = self._numbered(datetime(2026, 2, 1), 2)
        kit, released = self._kit(litter, "~G1-2629"), self._kit(litter, "G1-2622")
        self._save(kit, "G1-2629")
        db.Individual.update(number=f"VOID-{released.id}", voided=True).where(db.Individual.id == released.id).execute()
        db.IndividualFormerNumber.delete().execute()
        self._save(db.Individual.get_by_id(released.id), "G1-2628", voided=False)
        self.assertEqual(history(kit), [])
        self.assertEqual(history(released), [])

    def test_place_zero_is_no_place_and_each_transaction_gets_its_row(self):
        litter = self._numbered(datetime(2026, 2, 1), 1)
        kit = self._kit(litter, "G1-2610")
        self._save(kit, "G1-2611")
        self._save(kit, "G1-2612")
        self.assertEqual(history(kit), [("G1-2610", None, None), ("G1-2611", litter.id, 1)])


class TestBackfill(FormerNumberTest):
    def _replay(self):
        db.DATABASE.execute_sql("DROP TABLE individual_former_number")
        rewind_migrations(77)
        db.check_migrations()

    def setUp(self):
        super().setUp()
        # Restored first, should a test stop with the table dropped
        self.addCleanup(db._create_former_number_triggers)
        self.addCleanup(db.DATABASE.create_tables, [F], safe=True)

    def test_the_migration_fills_the_history_from_the_audit_log_once(self):
        self._numbered(datetime(2026, 1, 5), 1)
        litter = self._numbered(datetime(2026, 3, 5), 2)
        self._numbered(datetime(2026, 2, 5), 3)  # born before `litter`: the renumber swaps the two
        renamed, renumbered, voided, restored = (self._kit(litter, f"G1-262{n}") for n in (1, 2, 3, 4))
        self._save(renamed, "G1-2626")
        with db.DATABASE.atomic():
            self._save(voided, f"VOID-{voided.id}", voided=True)
            self._save(voided, "G1-2627", voided=False)
        with db.DATABASE.atomic():
            self._save(restored, f"VOID-{restored.id}", voided=True)
            self._save(restored, "G1-2624", voided=False)
        renumber_litters("G1", 2026, confirm=True)  # through ~: G1-2622 -> ~G1-2632 -> G1-2632
        self._replay()
        self.assertEqual(
            [(row.individual_id, row.number, row.breeding_id, row.position) for row in F.select().order_by(F.id)],
            [
                (renamed.id, "G1-2621", None, None),
                (voided.id, "G1-2623", None, None),
                (renamed.id, "G1-2626", None, None),
                (renumbered.id, "G1-2622", None, None),
                (voided.id, "G1-2627", None, None),
                (restored.id, "G1-2624", None, None),
            ],
        )
        self.assertTrue(all(row.tx.startswith("audit-") for row in F.select()))
        self._save(db.Individual.get_by_id(renamed.id), "G1-2638")  # the trigger is back
        self.assertEqual(history(renamed)[-1], ("G1-2636", litter.id, 6))
        rewind_migrations(77)
        db.check_migrations()  # the table is there: nothing is added again
        self.assertEqual(F.select().count(), 7)

    def test_the_old_litter_deleted_in_the_transaction_leaves_the_row(self):
        litter = self._numbered(datetime(2026, 2, 1), 2)
        kit = self._kit(litter, "G1-2621")
        with db.DATABASE.atomic():
            self._save(kit, "G1-2628", breeding=None)
            db.Breeding.delete().where(db.Breeding.id == litter.id).execute()
        self.assertEqual(history(kit), [("G1-2621", litter.id, 1)])


class TestCorrection(CorrectionTest):
    def test_a_correction_of_only_the_name_leaves_no_row(self):
        rabbit = self._register()
        self._saved(rabbit, name="Ny")
        self.assertEqual(history(rabbit), [])

    def test_a_correction_whose_old_litter_is_deleted_keeps_the_number(self):
        rabbit = self._register()  # creates its litter
        old = rabbit.breeding_id
        target = self._litter(date(2025, 8, 1), 2)
        saved = self._saved(rabbit, breeding_id=target.id, paper_number="G1-2521")
        self.assertEqual((saved.breeding_id, saved.number), (target.id, "G1-2521"))
        self.assertFalse(db.Breeding.select().where(db.Breeding.id == old).exists())
        self.assertEqual(history(rabbit), [("G1-2511", old, 1)])


class TestPlaces(RosterNumbersTest):
    """A place a rabbit had and left is given out last: the open rows keep their numbers (#475)."""

    def _rows_and_rabbit(self, litter):
        rows = self._rows(litter, ["undecided"] * 3)
        self._login()
        response = self._promote(rows[0], paper_number=number(1, litter.litter_number))
        self.assertEqual(response.status_code, 201, response.get_json())
        return rows, response.get_json()["individual"]["id"]

    def _rename(self, rabbit_id, new):
        execute(self.manager, rabbit_id, lambda ctx: [RenameIndividual(new)])

    def test_the_open_rows_keep_their_numbers_and_a_registration_takes_the_first_open_row(self):
        litter = self._litter(litter_size=6, litter_size6w=6)
        (first, second, third), rabbit = self._rows_and_rabbit(litter)
        self._rename(rabbit, number(4))
        self.assertEqual(self._shown(litter), {first.id: number(4), second.id: number(2), third.id: number(3)})
        with (
            mock.patch("utils.registration._apply_certificate", return_value=(None, None)),
            mock.patch("utils.registration.digital_certificate_refusal", return_value=None),
        ):
            body = {"breeding_id": litter.id, "sex": "female", "color": "bleighe", "certificate_type": "digital"}
            response = self.client.post(URL, json=body)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["individual"]["number"], number(2))  # not the lowest, the place left
        self.assertEqual(db.Bunny.get_by_id(second.id).individual_id, response.get_json()["individual"]["id"])

    def test_the_place_left_stays_last_through_a_renumber(self):
        litter = self._litter(litter_size=6, litter_size6w=6)
        db.Breeding.create(breeding_herd_id=self.herds[0], birth_date=date(2025, 2, 1), litter_number=2)
        (first, second, third), rabbit = self._rows_and_rabbit(litter)
        self._rename(rabbit, number(4))
        renumber_litters("G1", 2025, confirm=True)
        self.assertEqual(db.Individual.get_by_id(rabbit).number, number(4, 2))
        self.assertEqual(
            row_numbers(db.Breeding.get_by_id(litter.id)), {second.id: number(2, 2), third.id: number(3, 2)}
        )

    def test_without_free_places_the_first_open_row_in_the_list_wins_over_the_lowest_place(self):
        litter = self._litter(litter_size=9, litter_size6w=9)
        for position in range(3, 9):
            db.Individual.create(origin_herd=self.herds[0], breeding=litter, number=number(position))
        rabbit = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number=number(1))
        self._rename(rabbit.id, number(9))
        upper, lower = self._rows(litter, ["undecided"] * 2)
        self.assertEqual(row_numbers(db.Breeding.get_by_id(litter.id)), {upper.id: number(2), lower.id: number(1)})
        self.assertEqual(default_position(db.Breeding.get_by_id(litter.id)), 2)

    def test_the_old_apps_next_number_gives_the_place_left_last(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        rabbit = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number=number(1))
        self._rename(rabbit.id, number(2))
        self.assertEqual(db.next_individual_number("G1", litter.birth_date, litter.id)["number"], number(3))


class TestCorrectionPlaces(CorrectionTest):
    def _roster(self, litter, n):
        return [db.Bunny.create(breeding=litter, slot_order=k, observed_sex="female") for k in range(1, n + 1)]

    def _numbers(self, litter):
        return row_numbers(db.Breeding.get_by_id(litter.id))

    def test_a_correction_to_another_row_leaves_its_row_last_and_the_others_keep_their_numbers(self):
        litter = self._litter(date(2025, 5, 10), 1)
        first, second, third = self._roster(litter, 3)
        rabbit = self._register(**self._paper(litter, bunny_id=first.id))
        self.assertEqual(self._numbers(litter), {second.id: "G1-2512", third.id: "G1-2513"})
        saved = self._saved(rabbit, bunny_id=third.id, paper_number="G1-2513")
        self.assertEqual(saved.number, "G1-2513")
        self.assertEqual(self._numbers(litter), {second.id: "G1-2512", first.id: "G1-2514"})
        order = [row.id for row in db.Bunny.select().where(db.Bunny.breeding == litter).order_by(db.Bunny.slot_order)]
        self.assertEqual(order, [second.id, third.id, first.id])
        self.assertEqual(history(rabbit), [("G1-2511", litter.id, 1)])

    def test_a_correction_on_the_same_row_keeps_the_number_it_showed(self):
        litter = self._litter(date(2025, 5, 10), 1)
        first, second = self._roster(litter, 2)
        rabbit = self._register(**self._paper(litter, bunny_id=first.id))
        saved = self._saved(rabbit, bunny_id=first.id, paper_certificate="SC-9")
        self.assertEqual((saved.number, saved.certificate), ("G1-2511", "SC-9"))
        self.assertEqual(db.Bunny.get_by_id(first.id).individual_id, rabbit.id)
        self.assertEqual(self._numbers(litter), {second.id: "G1-2512"})
        self.assertEqual(history(rabbit), [])

    def test_an_undone_registration_leaves_its_row_in_place(self):
        litter = self._litter(date(2025, 5, 10), 1)
        first, _ = self._roster(litter, 2)
        rabbit = self._register(**self._paper(litter, bunny_id=first.id))
        self.assertEqual(self._undo(rabbit).status_code, 200)
        self.assertEqual(db.Bunny.get_by_id(first.id).slot_order, 1)
        self.assertEqual(self._numbers(litter)[first.id], "G1-2511")
        self.assertEqual(history(rabbit), [])

    def test_a_rabbit_without_a_row_leaves_the_open_rows_their_numbers_in_preview_and_save(self):
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._register(**self._paper(litter))  # no kullista yet: the rabbit has no row
        second, third = self._roster(litter, 2)
        self.assertEqual(self._numbers(litter), {second.id: "G1-2512", third.id: "G1-2513"})
        preview = self.client.get(
            f"{URL}/suggest-number", query_string={"individual_id": rabbit.id, "breeding_id": litter.id}
        )
        self.assertEqual(preview.status_code, 200, preview.get_json())
        self.assertEqual([row["position"] for row in preview.get_json()["rows"]], [2, 3])
        saved = self._saved(rabbit, bunny_id=third.id, paper_number="G1-2513")
        self.assertEqual(saved.number, "G1-2513")
        self.assertEqual(self._numbers(litter), {second.id: "G1-2512"})
