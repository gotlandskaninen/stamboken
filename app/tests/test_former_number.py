"""The numbers a rabbit had (#484): the trigger on individual.number, its cleanup at commit and the backfill.

isort:skip_file
"""

import os
from contextlib import closing
from datetime import date, datetime
from unittest import mock

import psycopg2

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
from herdbook import APP  # noqa: E402
from utils.individual_commands import MoveToLitter, RenameIndividual, execute  # noqa: E402
from utils.individual_number_v2 import default_position, renumber_litters, row_numbers, row_positions  # noqa: E402

from tests.database_test import rewind_migrations  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402
from tests.test_individual_commands import IndividualTest  # noqa: E402
from tests.test_registration_correct import CorrectionTest  # noqa: E402
from tests.test_roster_numbers import URL, RosterNumbersTest, number  # noqa: E402

F = db.IndividualFormerNumber


def committed_elsewhere(sql, params=()):
    """Run `sql` in another connection and commit: a change that lands while a request reads."""
    with closing(psycopg2.connect(dbname=db.DATABASE.database, **db.DATABASE.connect_params)) as other:
        with other.cursor() as cursor:
            cursor.execute(sql, params)
        other.commit()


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

    def test_a_txid_repeated_after_a_restore_keeps_both_transactions(self):
        kit = self._kit(self._numbered(datetime(2026, 2, 1), 2), "G1-2621")
        self._save(kit, "G1-2625")
        self._save(kit, "G1-2627")
        with db.DATABASE.atomic():  # as after a restore into another cluster, where the txids start over
            db.DATABASE.execute_sql("DROP RULE audit_log_no_update ON audit_log")
            repeated = db.AuditLog.update(transaction_id=42).where(
                db.AuditLog.table_name == "individual", db.AuditLog.record_id == str(kit.id)
            )
            self.assertEqual(repeated.execute(), 3)  # the insert and both changes
            db.DATABASE.execute_sql(db.AUDIT_LOG_NO_UPDATE_RULE)
        self._replay()
        self.assertEqual([row[0] for row in history(kit)], ["G1-2621", "G1-2625"])
        self.assertEqual(len({row.tx for row in F.select().where(F.individual == kit.id)}), 2)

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

    def test_an_open_row_keeps_its_place_when_another_is_left_later(self):
        litter = self._litter(litter_size=9, litter_size6w=9)
        other = db.Breeding.create(breeding_herd_id=self.herds[0], birth_date=date(2025, 2, 1), litter_number=2)
        for position in range(3, 9):
            db.Individual.create(origin_herd=self.herds[0], breeding=litter, number=number(position))
        first = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number=number(1))
        second = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number=number(2))
        self._rename(second.id, number(9))
        (row,) = self._rows(litter, ["undecided"])
        self.assertEqual(row_numbers(db.Breeding.get_by_id(litter.id)), {row.id: number(2)})
        db.Individual.update(number=number(1, 2), breeding=other).where(db.Individual.id == first.id).execute()
        self.assertEqual(row_numbers(db.Breeding.get_by_id(litter.id)), {row.id: number(2)})  # 1 was left last
        self.assertEqual(db.next_individual_number("G1", litter.birth_date, litter.id)["number"], number(2))

    def test_the_old_apps_next_number_skips_a_place_left_whose_number_a_rabbit_carries_away(self):
        litter = self._litter(litter_size=9, litter_size6w=9)
        other = db.Breeding.create(breeding_herd_id=self.herds[0], birth_date=date(2025, 2, 1), litter_number=2)
        for position in range(3, 10):
            db.Individual.create(origin_herd=self.herds[0], breeding=litter, number=number(position))
        first = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number=number(1))
        second = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number=number(2))
        db.Individual.update(number=number(2, 2), breeding=other).where(db.Individual.id == second.id).execute()
        carried = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number=number(2))
        db.Individual.update(breeding=other).where(db.Individual.id == carried.id).execute()  # keeps its number
        db.Individual.update(number=number(1, 2), breeding=other).where(db.Individual.id == first.id).execute()
        self.assertEqual(db.next_individual_number("G1", litter.birth_date, litter.id)["number"], number(1))

    def test_a_row_deleted_while_the_number_is_suggested_is_skipped(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        first, _ = self._rows(litter, ["undecided"] * 2)

        def then_the_first_is_deleted(*args, **kwargs):
            held = row_positions(*args, **kwargs)
            db.Bunny.delete().where(db.Bunny.id == first.id).execute()  # suggest-number holds no litter lock
            return held

        with mock.patch("utils.individual_number_v2.row_positions", then_the_first_is_deleted):
            self.assertEqual(default_position(db.Breeding.get_by_id(litter.id)), 2)

    def test_the_suggestion_and_its_rows_come_from_one_state_when_a_row_is_deleted_meanwhile(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        first, _ = self._rows(litter, ["undecided"] * 2)
        self._login()

        def then_the_first_is_deleted(*args, **kwargs):
            held = row_positions(*args, **kwargs)
            committed_elsewhere("DELETE FROM bunny WHERE bunny_id = %s", (first.id,))
            return held

        with mock.patch("utils.individual_number_v2.row_positions", then_the_first_is_deleted):
            response = self.client.get(f"{URL}/suggest-number", query_string={"breeding_id": litter.id})
        self.assertEqual(response.status_code, 200, response.get_json())
        answer = response.get_json()
        self.assertEqual(answer["suggested_position"], answer["rows"][0]["position"])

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

    def test_a_correction_to_another_row_leaves_its_row_the_original_number(self):
        litter = self._litter(date(2025, 5, 10), 1)
        first, second, third = self._roster(litter, 3)
        rabbit = self._register(**self._paper(litter, bunny_id=first.id))
        self.assertEqual(self._numbers(litter), {second.id: "G1-2512", third.id: "G1-2513"})
        saved = self._saved(rabbit, bunny_id=third.id, paper_number="G1-2513")
        self.assertEqual(saved.number, "G1-2513")
        # the number belongs to the row, also when the rabbit leaves it (#556): not a former place, the list as it was
        self.assertEqual(self._numbers(litter), {first.id: "G1-2511", second.id: "G1-2512"})
        order = [row.id for row in db.Bunny.select().where(db.Bunny.breeding == litter).order_by(db.Bunny.slot_order)]
        self.assertEqual(order, [first.id, second.id, third.id])
        self.assertEqual(history(rabbit), [("G1-2511", None, None)])  # the old number still leads to the rabbit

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


class TestLookup(FormerNumberTest):
    """Where an old number leads (#484): the rabbit page, the search and the check page of a certificate."""

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        super().setUp()
        self.litter = self._numbered(datetime(2026, 2, 1), 2)
        self.kit = self._kit(self.litter, "G1-2621")

    def _client(self, username="spec"):
        client = APP.test_client(use_cookies=True)
        self.assertEqual(client.post("/api/login", json={"username": username, "password": "pass"}).status_code, 200)
        return client

    def _lookup(self, number, username="spec"):
        response = self._client(username).get(f"/api/v2/individual/{number}/lookup")
        return response.get_json()["number"] if response.status_code == 200 else response.status_code

    def test_an_old_number_leads_to_the_rabbit_or_to_whoever_has_it_today(self):
        self._save(self.kit, "G1-2625")
        self.assertEqual(self._lookup("G1-2621"), "G1-2625")
        self.assertEqual(self._lookup("G1-2625"), "G1-2625")
        self.assertEqual(self._client().get("/api/v2/individual/G1-2621").status_code, 404)  # as today
        self.assertEqual(self._client().patch("/api/individual/G1-2621", json={"name": "Ny"}).status_code, 404)
        newer = self._kit(self.litter, "G1-2621")
        self.assertEqual(self._lookup("G1-2621"), newer.number)

    def test_a_hidden_or_voided_holder_decides_alone_and_a_reader_who_may_not_see_gets_404(self):
        self._save(self.kit, "G1-2625")
        hidden = self._kit(None, "G1-2621", herd=self.herds[2])  # Mellerud's: the Gotland viewer may not see it
        self.assertEqual(self._lookup("G1-2621"), 404)
        self.assertEqual(self._lookup("G1-2621", "admin"), "G1-2621")
        db.Individual.update(voided=True).where(db.Individual.id == hidden.id).execute()
        self.assertEqual(self._lookup("G1-2621", "admin"), 404)  # not the rabbit that had it before
        mellerud = self._kit(None, "M3-2121", herd=self.herds[2])
        self._save(mellerud, "M3-2128")
        self.assertEqual(self._lookup("M3-2121"), 404)
        self.assertEqual(self._lookup("M3-2121", "admin"), "M3-2128")

    def test_a_number_two_rabbits_had_leads_to_the_last_one(self):
        other = self._kit(self.litter, "G1-2622")
        self._save(self.kit, "G1-2625")
        self._save(other, "G1-2621")
        self._save(other, "G1-2626")
        self.assertEqual(self._lookup("G1-2621"), "G1-2626")

    def test_the_search_finds_a_whole_former_number_once(self):
        self._save(self.kit, "G1-2625")
        self._save(self.kit, "G1-2621")
        self._save(self.kit, "G1-2627")
        response = self._client().get("/api/individuals", query_string={"search": " g1-2621 "})
        self.assertEqual([item["number"] for item in response.get_json()["items"]], ["G1-2627"])
        response = self._client().get("/api/individuals", query_string={"search": "g1-262"})
        self.assertNotIn("G1-2621", [item["number"] for item in response.get_json()["items"]])

    def test_the_rabbit_page_lists_former_numbers_but_not_todays(self):
        self._save(self.kit, "G1-2625")
        self._save(self.kit, "G1-2621")  # A -> B -> A
        self._kit(None, "G1-2625", herd=self.herds[2])  # B passes to a rabbit in Mellerud
        admin = self._client("admin").get("/api/v2/individual/G1-2621").get_json()
        self.assertEqual(
            admin["former_numbers"], [{"number": "G1-2625", "other_rabbit": True, "other_number": "G1-2625"}]
        )
        viewer = self._client().get("/api/v2/individual/G1-2621").get_json()  # may not see the Mellerud rabbit
        self.assertEqual(viewer["former_numbers"], [{"number": "G1-2625", "other_rabbit": True, "other_number": None}])

    def test_the_rabbit_page_reads_one_state_when_the_number_moves_meanwhile(self):
        hidden = self._kit(None, "M3-2121", herd=self.herds[2])
        self._save(hidden, "M3-2128")  # a former number the Gotland viewer must not see
        checked = da.get_individual

        def then_the_number_moves(number, user_uuid=None):
            found = checked(number, user_uuid)
            committed_elsewhere(
                "UPDATE individual SET number = 'G1-2625' WHERE individual_id = %s;"
                " UPDATE individual SET number = 'G1-2621' WHERE individual_id = %s",
                (self.kit.id, hidden.id),
            )
            return found

        with mock.patch.object(da, "get_individual", then_the_number_moves):
            page = self._client().get("/api/v2/individual/G1-2621").get_json()
        self.assertEqual((page["id"], page["number"]), (self.kit.id, "G1-2621"))
        self.assertEqual(page["former_numbers"], [])  # today's number is never a former one

    def test_the_check_page_shows_the_number_the_certificate_has(self):
        self._save(self.kit, "G1-2625")  # A -> B
        with db.DATABASE.atomic():  # the rename's transaction began before the certificate was issued
            db.DATABASE.execute_sql("SELECT pg_sleep(0.02)")
            cert = db.DigitalCertificateV2.create(
                individual=self.kit,
                issued_by=self.admin,
                issued_at=datetime.now(),
                file_path="x.pdf",
                checksum="0" * 64,
            )
            db.DATABASE.execute_sql("SELECT pg_sleep(0.02)")
            self._save(self.kit, "G1-2627")  # B -> C
        page = APP.test_client().get(f"/api/v2/certificates/verify/{cert.verification_token}").get_json()
        self.assertEqual((page["individual_number"], page["former_number"]), ("G1-2627", "G1-2625"))
        self._save(self.kit, "G1-2625")  # back to the certificate's number: nothing to add
        page = APP.test_client().get(f"/api/v2/certificates/verify/{cert.verification_token}").get_json()
        self.assertIsNone(page["former_number"])
        db.Individual.update(voided=True).where(db.Individual.id == self.kit.id).execute()
        self._save(db.Individual.get_by_id(self.kit.id), "G1-2628")
        page = APP.test_client().get(f"/api/v2/certificates/verify/{cert.verification_token}").get_json()
        self.assertEqual((page["individual_number"], page["former_number"]), (None, None))
