"""The numbers a rabbit had (#484): the trigger on individual.number, its cleanup at commit and the backfill.

isort:skip_file
"""

import os
from datetime import date, datetime

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
from utils.individual_commands import MoveToLitter, RenameIndividual  # noqa: E402
from utils.individual_number_v2 import renumber_litters  # noqa: E402

from tests.database_test import rewind_migrations  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402
from tests.test_individual_commands import IndividualTest  # noqa: E402
from tests.test_registration_correct import CorrectionTest  # noqa: E402

F = db.IndividualFormerNumber


def history(rabbit):
    """The rabbit's former numbers as (number, litter id, position), oldest first."""
    rows = F.select().where(F.individual == rabbit.id).order_by(F.id)
    return [(row.number, row.breeding_id, row.position) for row in rows]


class FormerNumberTest(IndividualTest):
    def _kit(self, litter, number, herd=None):
        kit = db.Individual.create(origin_herd=herd or self.herds[0], breeding=litter, number=number)
        ht_row("BIRTH", herd=herd or self.herds[0], individual=kit, herd_tracking_date=litter.birth_date)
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
