"""#484 step 5: the wrong litter, the whole litter, and the new app's other ways closed to them (§6).

isort:skip_file
"""

import json
import os
import tempfile
import threading
from datetime import date, datetime, timezone
from pathlib import Path
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import peewee  # noqa: E402
import utils.database as db  # noqa: E402
from peewee import OperationalError  # noqa: E402
from psycopg2.errors import DeadlockDetected  # noqa: E402
from utils import individual_correction, number_assets  # noqa: E402
from utils.data_access import NUMBER_BY_CORRECTION, PARENTS_BY_CORRECTION, PARENTS_BY_MANAGER  # noqa: E402
from utils.individual_commands import (  # noqa: E402
    ALIVE_BELOW_KITS,
    MOVE_AFTER_DEATH,
    MOVE_ALIVE_6W,
    MOVE_ROW_ELSEWHERE,
    MOVE_UNNUMBERED,
    IndividualRefused,
    MoveToLitter,
    execute,
    move_full,
)
from utils.individual_correction import ALIVE_WITH_RABBIT, FORBIDDEN, corrected_since  # noqa: E402
from utils.individual_number_v2 import check_litter_order, row_numbers  # noqa: E402

from tests.database_test import _USE_POSTGRES  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402
from tests.test_individual_correction import REASON, CorrectionTest  # noqa: E402
from tests.test_purchase_notice import in_thread, lock_waiter, run_all, until  # noqa: E402

BORN_AFTER = "En förälder kan inte vara född efter sin kull."


def _audit_of(table, record_id, field):
    """The latest audit row of `table`/`record_id` that changed `field`."""
    return (
        db.AuditLog.select()
        .where(
            db.AuditLog.table_name == table,
            db.AuditLog.record_id == str(record_id),
            db.AuditLog.changed_fields.contains(field),
        )
        .order_by(db.AuditLog.id.desc())
        .first()
    )


class TestClosedWays(CorrectionTest):
    """T17, the new app's rows: a changed value is refused and points to the correction, an echo passes."""

    def setUp(self):
        super().setUp()
        self.admin_client = self._client("admin")
        self.litter = self._litter(date(2025, 5, 10), 1, mother=self.parents[0], father=self.parents[1])
        self.rabbit = self._kit(self.litter, "G1-2511")
        self.other = self._litter(date(2025, 6, 20), 2)

    def test_the_rabbit_page_refuses_a_new_number_or_litter_and_takes_an_echo(self):
        url = f"/api/individual/{self.rabbit.number}"
        for body in ({"number": "G1-2515"}, {"breeding": self.other.id}, {"breeding": None}):
            refused = self.manager_client.patch(url, json=body)
            self.assertEqual((refused.status_code, refused.get_json()["detail"]), (409, NUMBER_BY_CORRECTION), body)
        rabbit = db.Individual.get_by_id(self.rabbit.id)
        self.assertEqual((rabbit.number, rabbit.breeding_id), ("G1-2511", self.litter.id))
        echo = {"number": "G1-2511", "breeding": self.litter.id, "notes": "ny"}
        self.assertEqual(self.manager_client.patch(url, json=echo).status_code, 200)
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).notes, "ny")

    def test_the_kullista_refuses_new_parents_on_a_litter_with_rabbits_but_not_on_a_mating(self):
        refused = self.manager_client.patch(f"/api/v2/breeding/{self.litter.id}", json={"father": "G1-2111"})
        self.assertEqual((refused.status_code, refused.get_json()["detail"]), (409, PARENTS_BY_CORRECTION))
        # the owner has no correction in the menu: the genebank manager does it
        owner = self._client("owner").patch(f"/api/v2/breeding/{self.litter.id}", json={"father": "G1-2111"})
        self.assertEqual((owner.status_code, owner.get_json()["detail"]), (409, PARENTS_BY_MANAGER))
        self.assertEqual(db.Breeding.get_by_id(self.litter.id).father_id, self.parents[1].id)
        echo = {"mother": "G1-1911", "father": "G2-1711", "birth_notes": "ny"}
        self.assertEqual(self.manager_client.patch(f"/api/v2/breeding/{self.litter.id}", json=echo).status_code, 200)
        mating = db.Breeding.create(
            breeding_herd_id=self.herds[0], mother=self.parents[0], father=self.parents[1], breed_date=date(2025, 8, 1)
        )
        moved = self.manager_client.patch(f"/api/v2/breeding/{mating.id}", json={"father": "G1-2111"})
        self.assertEqual(moved.status_code, 200, moved.get_json())
        self.assertEqual(db.Breeding.get_by_id(mating.id).father_id, self.individuals[0].id)

    def test_undo_and_restore_in_the_history_refuse_parents_on_a_litter_with_rabbits(self):
        mating = db.Breeding.create(
            breeding_herd_id=self.herds[0], mother=self.parents[0], father=self.parents[1], breed_date=date(2025, 8, 1)
        )
        for litter in (self.litter, mating):
            db.Breeding.update(father=self.individuals[0]).where(db.Breeding.id == litter.id).execute()
        for litter, status in ((self.litter, 409), (mating, 200)):
            entry = _audit_of("breeding", litter.id, "father_id")
            undo = self.admin_client.post(f"/api/audit-log/{entry.id}/revert", json={"fields": ["father_id"]})
            self.assertEqual(undo.status_code, status, undo.get_json())
            restore = self.admin_client.post(f"/api/audit-log/breeding/{litter.id}/restore/{entry.id}")
            self.assertEqual(restore.status_code, status, restore.get_json())
            if status == 409:
                self.assertEqual(undo.get_json()["message"], PARENTS_BY_CORRECTION)
                self.assertEqual(db.Breeding.get_by_id(litter.id).father_id, self.individuals[0].id)
            else:
                self.assertEqual(db.Breeding.get_by_id(litter.id).father_id, self.parents[1].id)


class TestMoveToLitter(CorrectionTest):
    """T12 for every way in: the rules MoveToLitter checks under the litter's lock (#484 §4)."""

    def setUp(self):
        super().setUp()
        self.source = self._litter(date(2025, 5, 10), 1, mother=self.parents[0], father=self.parents[1])
        self.rabbit = self._kit(self.source, "G1-2511")
        self.own_row = db.Bunny.create(breeding=self.source, slot_order=1, individual=self.rabbit, fate="registered")

    def _target(self, *, litter_number=2, litter_size=5, **fields):
        return self._litter(date(2025, 6, 20), litter_number, litter_size=litter_size, **fields)

    def _state(self):
        rabbit = db.Individual.get_by_id(self.rabbit.id)
        rows = sorted(db.Bunny.select(db.Bunny.id, db.Bunny.breeding, db.Bunny.individual).tuples())
        births = sorted(
            (r.herd_id, r.herd_tracking_date)
            for r in db.HerdTracking.select().where(db.HerdTracking.individual == self.rabbit.id)
            if r.voided_at is None
        )
        return rabbit.breeding_id, rabbit.number, rows, births

    def _move(self, target, row=None):
        command = MoveToLitter(target.id) if row is None else MoveToLitter(target.id, row.id)
        return execute(self.manager, self.rabbit.id, lambda ctx: [command], target_breeding=target.id)

    def _refused(self, target, text, row=None):
        before = self._state()
        with self.assertRaises(IndividualRefused) as refused:
            self._move(target, row)
        self.assertEqual(str(refused.exception), text)
        self.assertEqual(self._state(), before)

    def test_a_litter_full_of_rows_is_refused_and_nothing_changes(self):
        target = self._target(litter_size=2)
        for n in (1, 2):
            db.Bunny.create(breeding=target, slot_order=n)
        self._refused(target, move_full(2, 0, 2, 0))

    def test_kits_alive_at_six_weeks_are_counted_and_a_dead_one_is_not(self):
        target = self._target(litter_size=3)
        target.litter_size6w = 1
        target.save()
        self._kit(target, "G1-2521")
        self._kit(target, "G1-2522", death_date=date(2025, 7, 1))  # died before 6 weeks
        self._refused(target, MOVE_ALIVE_6W.format(alive=1))
        db.Breeding.update(litter_size6w=2).where(db.Breeding.id == target.id).execute()
        self._move(target)
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, target.id)

    def test_a_voided_rabbit_whose_row_is_open_again_is_counted_once_in_each_count(self):
        target = self._target(litter_size=3)
        self._kit(target, "G1-2521")
        self._kit(target, "G1-2522", voided=True)  # unpromoted: its place is retired, its row open again
        db.Bunny.create(breeding=target, slot_order=1)
        self._move(target)
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, target.id)

    def test_without_a_count_born_nine_is_the_limit(self):
        target = self._target(litter_size=None)
        for n in range(1, 9):
            db.Bunny.create(breeding=target, slot_order=n)
        self._move(target)
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, target.id)
        db.Bunny.create(breeding=self.source, slot_order=2)
        second = self._kit(self.source, "G1-2512")
        with self.assertRaises(IndividualRefused) as refused:
            execute(self.manager, second.id, lambda ctx: [MoveToLitter(target.id)], target_breeding=target.id)
        self.assertEqual(str(refused.exception), move_full(9, 1, 8, 0))

    def test_ten_born_with_ten_open_rows_takes_the_rabbit_on_a_row(self):
        """Granskning 6: tio födda och tio öppna rader; kaninen tar en rad, men en ny plats ryms inte."""
        target = self._target(litter_size=10)
        rows = [db.Bunny.create(breeding=target, slot_order=n) for n in range(1, 11)]
        self._refused(target, move_full(10, 0, 10, 0))
        self._move(target, rows[0])
        self.assertEqual(db.Bunny.get_by_id(rows[0].id).individual_id, self.rabbit.id)

    def test_a_litter_without_a_number_but_with_rabbits_is_refused(self):
        target = self._target(litter_number=None)
        self._kit(target, "G1-2591")
        self._refused(target, MOVE_UNNUMBERED)

    def test_a_litter_born_after_the_rabbit_died_is_refused(self):
        db.Individual.update(death_date=date(2025, 6, 1)).where(db.Individual.id == self.rabbit.id).execute()
        self._refused(self._target(), MOVE_AFTER_DEATH.format(born="20 juni 2025", death="1 juni 2025"))

    def test_the_rabbit_takes_an_open_row_but_not_a_dead_one_and_leaves_its_own_open(self):
        target = self._target()
        dead = db.Bunny.create(breeding=target, slot_order=1, fate="died")
        open_row = db.Bunny.create(breeding=target, slot_order=2)
        self._refused(target, "Kullen ändrades samtidigt. Försök igen.", row=dead)
        self._move(target, open_row)
        self.assertEqual(db.Bunny.get_by_id(open_row.id).individual_id, self.rabbit.id)
        self.assertEqual(db.Bunny.get_by_id(dead.id).individual_id, None)
        left = db.Bunny.get_by_id(self.own_row.id)
        self.assertEqual((left.breeding_id, left.individual_id, left.fate), (self.source.id, None, "undecided"))

    def test_a_row_sold_or_kept_without_a_certificate_is_not_taken(self):
        """Granskning 3.1: bara en rad med ödet Obestämd är öppen, som när kullistan registrerar en unge."""
        target = self._target()
        for fate in ("sold_unregistered", "kept_unregistered"):
            row = db.Bunny.create(breeding=target, slot_order=1, fate=fate)
            self._refused(target, "Kullen ändrades samtidigt. Försök igen.", row=row)
            self.assertEqual((db.Bunny.get_by_id(row.id).fate, db.Bunny.get_by_id(row.id).individual_id), (fate, None))
            row.delete_instance()

    def test_a_rabbit_without_a_litter_gets_the_litters_birth_row(self):
        target = self._target()
        for number, birth_row in (("G1-2513", False), ("G1-2514", True)):
            rabbit = db.Individual.create(origin_herd=self.herds[0], number=number)
            if birth_row:
                ht_row("BIRTH", herd=self.herds[0], individual=rabbit, herd_tracking_date=date(2025, 3, 1))
            execute(self.manager, rabbit.id, lambda ctx: [MoveToLitter(target.id)], target_breeding=target.id)
            births = [
                (r.herd_id, r.herd_tracking_date)
                for r in db.HerdTracking.select().where(
                    db.HerdTracking.individual == rabbit.id, db.HerdTracking.kind == "BIRTH"
                )
                if r.voided_at is None
            ]
            self.assertEqual(births, [(self.herds[0].id, date(2025, 6, 20))], birth_row)
            self.assertEqual(db.Individual.get_by_id(rabbit.id).breeding_id, target.id)

    def test_a_rabbit_without_a_litter_is_linked_to_the_open_row_it_takes(self):
        """Granskning F2: raden får kaninen, så att ingen annan registreras med samma nummer på den."""
        target = self._target()
        row = db.Bunny.create(breeding=target, slot_order=1)
        rabbit = db.Individual.create(origin_herd=self.herds[0], number="G1-2513")
        execute(self.manager, rabbit.id, lambda ctx: [MoveToLitter(target.id, row.id)], target_breeding=target.id)
        taken = db.Bunny.get_by_id(row.id)
        self.assertEqual((taken.individual_id, taken.fate), (rabbit.id, "registered"))

    def test_a_rabbit_in_a_mating_without_a_birth_gets_the_litters_birth_row(self):
        """Granskning F4: dit skickar Fel plats en kanin i en parning utan födelsedatum; inget 500-fel."""
        target = self._target()
        mating = db.Breeding.create(
            breeding_herd_id=self.herds[0], mother=self.parents[0], father=self.parents[1], breed_date=date(2025, 4, 1)
        )
        for number, birth_row in (("G1-2513", False), ("G1-2514", True)):
            rabbit = db.Individual.create(origin_herd=self.herds[0], number=number, breeding=mating)
            if birth_row:
                ht_row("BIRTH", herd=self.herds[0], individual=rabbit, herd_tracking_date=date(2025, 5, 1))
            execute(self.manager, rabbit.id, lambda ctx: [MoveToLitter(target.id)], target_breeding=target.id)
            births = db.HerdTracking.select().where(
                db.HerdTracking.individual == rabbit.id, db.HerdTracking.kind == "BIRTH", db.ht_not_voided()
            )
            born = [(b.herd_id, b.herd_tracking_date) for b in births]
            self.assertEqual(born, [(self.herds[0].id, target.birth_date)])
            self.assertEqual(db.Individual.get_by_id(rabbit.id).breeding_id, target.id)

    def test_a_rabbit_whose_row_is_in_a_third_litter_takes_no_row_and_that_row_stays(self):
        """Granskning F3: raden i en tredje kull öppnas aldrig (den kullen är inte låst); en ledig plats går."""
        third = self._litter(date(2025, 8, 1), 3)
        db.Bunny.update(breeding=third).where(db.Bunny.id == self.own_row.id).execute()
        target = self._target()
        open_row = db.Bunny.create(breeding=target, slot_order=1)
        self._refused(target, MOVE_ROW_ELSEWHERE, row=open_row)
        self._move(target)
        row = db.Bunny.get_by_id(self.own_row.id)
        self.assertEqual((row.breeding_id, row.individual_id), (third.id, self.rabbit.id))
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, target.id)

    def test_the_old_apps_move_gets_the_same_refusal(self):
        db.Individual.update(death_date=date(2025, 6, 1)).where(db.Individual.id == self.rabbit.id).execute()
        target = self._target()
        response = self.manager_client.patch(
            "/api/individual", json={"id": self.rabbit.id, "number": "G1-2511", "herd": "G1", "breeding": target.id}
        )
        text = MOVE_AFTER_DEATH.format(born="20 juni 2025", death="1 juni 2025")
        self.assertEqual(response.get_json(), {"status": "error", "message": text})
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, self.source.id)

    def test_the_old_apps_move_is_checked_against_the_death_date_it_saves(self):
        """Granskning 5: dödsdatumet i samma anrop avgör om kaninen levde vid 6 veckor (kullen född 20 juni 2025)."""
        target = self._target(litter_size=3)
        target.litter_size6w = 1
        target.save()
        self._kit(target, "G1-2521")  # the one alive at 6 weeks
        db.Individual.update(death_date=date(2025, 7, 1)).where(db.Individual.id == self.rabbit.id).execute()
        body = {"id": self.rabbit.id, "number": "G1-2511", "herd": "G1", "breeding": target.id}
        alive = self.manager_client.patch("/api/individual", json={**body, "death_date": "2025-09-01"})
        self.assertEqual(alive.get_json(), {"status": "error", "message": MOVE_ALIVE_6W.format(alive=1)})
        rabbit = db.Individual.get_by_id(self.rabbit.id)
        self.assertEqual((rabbit.breeding_id, rabbit.death_date), (self.source.id, date(2025, 7, 1)))
        # and the other way: stored alive, a death before 6 weeks in the same call lets it in
        db.Individual.update(death_date=None).where(db.Individual.id == self.rabbit.id).execute()
        dead = self.manager_client.patch("/api/individual", json={**body, "death_date": "2025-07-01"})
        self.assertEqual(dead.get_json().get("status"), "success", dead.get_json())
        rabbit = db.Individual.get_by_id(self.rabbit.id)
        self.assertEqual((rabbit.breeding_id, rabbit.death_date), (target.id, date(2025, 7, 1)))


class FamilyTest(CorrectionTest):
    """A doe and a buck of G1's genebank, and the rabbit G1-2511 in kull 1 2025 of them (mother parents[0])."""

    def setUp(self):
        super().setUp()
        db.Individual.update(sex="female").where(db.Individual.id == self.parents[0].id).execute()
        db.Individual.update(sex="male").where(db.Individual.id == self.parents[1].id).execute()
        self.doe = db.Individual.create(origin_herd=self.herds[0], number="G1-2011", sex="female")
        ht_row("BIRTH", herd=self.herds[0], individual=self.doe, herd_tracking_date=date(2020, 2, 1))
        self.buck = self.parents[1]
        self.first = self._litter(date(2025, 5, 10), 1, mother=self.parents[0], father=self.buck)
        self.rabbit = self._kit(self.first, "G1-2511")

    def _family(self, mother, father, born, **body):
        return {
            "kind": "litter",
            "mother": getattr(mother, "id", mother),
            "father": getattr(father, "id", father),
            "birth_date": born,
            **body,
        }

    def _counts(self):
        return (
            db.Breeding.select().count(),
            db.IndividualCommand.select().count(),
            db.IndividualFormerNumber.select().count(),
            sorted(db.Individual.select(db.Individual.id, db.Individual.number, db.Individual.breeding).tuples()),
        )

    def _paper_checked(self, rabbit):
        """A paper certificate of the rabbit in the inbox, marked as checked against the registration."""
        item = db.InboxItem.create(kind="upload")
        return db.InboxDocument.create(
            item=item, mime="image/jpeg", sha256="0" * 64, individual=rabbit, verified_at=datetime.now(timezone.utc)
        )

    def _still_checked(self, document):
        return db.InboxDocument.get_by_id(document.id).verified_at is not None

    def _refused(self, body, status, title, rabbit=None):
        before = self._counts()
        response = self._post(rabbit or self.rabbit, confirm=False, **body)
        self.assertEqual((response.status_code, response.get_json().get("title")), (status, title), response.get_json())
        self.assertEqual(self._counts(), before)
        return response.get_json()


class TestWrongLitter(FamilyTest):
    """Fel kull: Hitta kullen (§4, T11) and the move (T12, T14)."""

    def test_an_existing_litter_is_found_and_the_rabbit_moves_with_a_new_number(self):
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        body = self._family(self.doe, self.buck, "2025-06-20")
        answer = self._preview(self.rabbit, **body)
        self.assertEqual((answer["how"], answer["target"]["id"], answer["suggested"]), ("existing", target.id, 1))
        self.assertEqual(answer["places"][0]["number"], "G1-2521")
        plan = self._saved(self.rabbit, **body, position=1)["plan"]
        self.assertEqual(plan["rabbit"]["new_number"], "G1-2521")
        rabbit = db.Individual.get_by_id(self.rabbit.id)
        self.assertEqual((rabbit.number, rabbit.breeding_id), ("G1-2521", target.id))
        births = db.HerdTracking.select().where(
            db.HerdTracking.individual == rabbit.id, db.HerdTracking.kind == "BIRTH", db.ht_not_voided()
        )
        self.assertEqual([b.herd_tracking_date for b in births], [date(2025, 6, 20)])
        logged = db.IndividualCommand.select().where(db.IndividualCommand.individual == rabbit.id)
        self.assertEqual(
            sorted((c.command, c.after.get("correction")) for c in logged),
            [
                ("MoveToLitter", True),
                ("RenameIndividual", True),
            ],
        )
        self.assertTrue(corrected_since(rabbit.id, 0))
        # the litter it left is kept, and the receipt says it is empty
        self.assertTrue(db.Breeding.select().where(db.Breeding.id == self.first.id).exists())
        self.assertIn("har inga kaniner kvar", plan["todo"][-1])

    def test_a_mating_gets_the_birth_and_its_number(self):
        self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        mating = db.Breeding.create(
            breeding_herd_id=self.herds[0], mother=self.doe, father=self.buck, breed_date=date(2025, 7, 10)
        )
        body = self._family(self.doe, self.buck, "2025-08-10")
        missing = self._preview(self.rabbit, **body)
        self.assertEqual((missing["how"], missing["missing"]), ("mating", ["litter_size"]))
        self._saved(self.rabbit, **body, litter_size=4, position=1)
        litter = db.Breeding.get_by_id(mating.id)
        self.assertEqual((litter.birth_date, litter.litter_number, litter.litter_size), (date(2025, 8, 10), 3, 4))
        self.assertEqual(self._number(self.rabbit), "G1-2531")

    def test_an_open_mating_with_a_litter_number_keeps_it(self):
        mating = db.Breeding.create(
            breeding_herd_id=self.herds[0],
            mother=self.doe,
            father=self.buck,
            breed_date=date(2025, 7, 10),
            litter_number=4,
        )
        self._saved(self.rabbit, **self._family(self.doe, self.buck, "2025-08-10", litter_size=3), position=2)
        litter = db.Breeding.get_by_id(mating.id)
        self.assertEqual((litter.birth_date, litter.litter_number), (date(2025, 8, 10), 4))
        self.assertEqual(self._number(self.rabbit), "G1-2542")

    def test_a_new_litter_is_created_in_a_gap_and_as_the_first_of_a_year_without_renumbering(self):
        self._litter(date(2025, 8, 20), 3, mother=self.parents[0], father=self.buck)  # 1 and 3: 2 is free
        body = self._family(self.doe, self.buck, "2025-06-20", litter_size=3)
        self._saved(self.rabbit, **body, position=2)
        created = db.Breeding.get(db.Breeding.mother == self.doe.id, db.Breeding.birth_date == date(2025, 6, 20))
        self.assertEqual((created.litter_number, created.litter_size6w_preliminary), (2, True))
        self.assertEqual(self._number(self.rabbit), "G1-2522")
        # a year whose first litter is number 2: one born before it is litter 1
        later = self._kit(self._litter(date(2026, 5, 10), 2, mother=self.parents[0], father=self.buck), "G1-2621")
        self._saved(later, **self._family(self.doe, self.buck, "2026-03-01", litter_size=2), position=1)
        self.assertEqual(self._number(later), "G1-2611")

    def test_a_number_that_is_taken_gives_the_renumber_and_writes_nothing(self):
        """Punkt 5: förklaringen med samma lista som Numrera om, och inget sparat."""
        self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        self._kit(self.first, "G1-2512")
        body = self._family(self.doe, self.buck, "2025-05-20", litter_size=3)
        explanation = self._refused(body, 409, "renumber_needed")["explanation"]
        self.assertEqual(explanation["title"], "Kullen ska ha nummer 2, och kullarna efter den får nya nummer")
        self.assertEqual(
            [(c["current_litter_number"], c["suggested_litter_number"]) for c in explanation["litters"]], [(2, 3)]
        )
        self.assertEqual(explanation["link"]["mother"], self.doe.id)

    def test_a_new_litter_refused_for_its_dates_lists_each_reason(self):
        """Granskning F18: skälen när kullen inte kan skapas visas som en lista."""
        young = self._litter(date(2025, 6, 1), 3, mother=self.parents[0], father=self.buck)  # kull 2 is free
        buck = self._kit(young, "G1-2531", sex="male")
        refused = self._refused(self._family(self.doe, buck, "2025-05-20", litter_size=2), 409, "refused")
        self.assertEqual(
            refused["errors"],
            [
                "Födelsedatum kan inte vara före faderns födelsedatum.",
                "Parningsdatum kan inte vara före faderns födelsedatum.",
            ],
        )

    def test_a_mothers_other_litter_too_close_is_refused_and_day_26_is_not(self):
        near = self._litter(date(2025, 7, 1), 2, mother=self.doe, father=self.buck)
        same = self._refused(self._family(self.doe, self.buck, "2025-07-26", litter_size=2), 409, "near_litter")
        self.assertEqual(same["use_date"], "2025-07-01")
        other = self._refused(
            self._family(self.doe, self.individuals[0], "2025-06-06", litter_size=2), 409, "near_other_father"
        )
        self.assertEqual(other["litter"]["id"], near.id)
        self._saved(self.rabbit, **self._family(self.doe, self.buck, "2025-07-27", litter_size=2), position=1)
        self.assertEqual(self._number(self.rabbit), "G1-2531")

    def test_the_rabbits_own_litter_too_close_is_named_as_its_own(self):
        """Granskning F17: kullen för nära är kaninens egen, inte "en annan kull" hos modern."""
        for father in (self.individuals[0], self.buck):
            body = self._family(self.parents[0], father, "2025-05-20", litter_size=2)
            refused = self._refused(body, 409, "near_own_litter")
            self.assertTrue(refused["detail"].startswith("Kaninens kull, född 2025-05-10, har G2-1711 som far."))
            self.assertNotIn("use_date", refused)

    def test_a_neighbour_born_the_same_day_is_named_so(self):
        """Granskning F21: förklaringen säger "född samma dag", inte samma datum som om kullen låg mellan dem."""
        self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        self._kit(self.first, "G1-2512")
        body = self._family(self.doe, self.individuals[0], "2025-05-10", litter_size=3)
        why = self._refused(body, 409, "renumber_needed")["explanation"]["why"]
        self.assertTrue(
            why.startswith("Kullen föddes 2025-05-10, mellan kull 1 (född samma dag) och kull 2 (född 2025-06-20)."),
            why,
        )

    def test_a_sold_mother_is_found_where_she_stood_on_the_birth_date_and_one_bought_after_is_refused(self):
        ht_row("TRANSFER", herd=self.herds[1], individual=self.doe, herd_tracking_date=date(2025, 9, 1))
        self._saved(self.rabbit, **self._family(self.doe, self.buck, "2025-08-01", litter_size=2), position=1)
        self.assertEqual(self._number(self.rabbit), "G1-2521")
        bought = db.Individual.create(origin_herd=self.herds[1], number="G2-2019", sex="female")
        ht_row("BIRTH", herd=self.herds[1], individual=bought, herd_tracking_date=date(2020, 2, 1))
        ht_row("TRANSFER", herd=self.herds[0], individual=bought, herd_tracking_date=date(2025, 9, 1))
        refused = self._refused(self._family(bought, self.buck, "2025-08-01", litter_size=2), 409, "refused")
        self.assertIn("Modern stod inte i G1", refused["detail"])

    def test_an_unknown_mother_with_two_litters_asks_which(self):
        litters = [self._litter(date(2025, 7, 1), n, father=self.buck) for n in (2, 3)]
        body = self._family(None, self.buck, "2025-07-01")
        answer = self._preview(self.rabbit, **body)
        found = [litter["id"] for litter in answer["litters"]]
        self.assertEqual((answer["how"], found), ("choose", [litter.id for litter in litters]))
        self._saved(self.rabbit, **body, litter_id=litters[1].id, position=1)
        self.assertEqual(self._number(self.rabbit), "G1-2531")

    def test_a_rabbit_without_a_litter_moves_into_one_with_and_without_a_birth_row(self):
        """T12 through the correction: från ingen kull, med och utan födelserad."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        born = db.Individual.create(origin_herd=self.herds[0], number="G1-2591")
        ht_row("BIRTH", herd=self.herds[0], individual=born, herd_tracking_date=date(2025, 3, 1))
        unborn = db.Individual.create(origin_herd=self.herds[0], number="G1-2592")  # seen only at an attestation
        ht_row("ATTESTATION", herd=self.herds[0], individual=unborn, herd_tracking_date=date(2025, 9, 1))
        for position, rabbit in enumerate((born, unborn), start=1):
            plan = self._saved(rabbit, **self._family(self.doe, self.buck, "2025-06-20"), position=position)["plan"]
            self.assertNotIn("har inga kaniner kvar", " ".join(plan["todo"]))
            stored = db.Individual.get_by_id(rabbit.id)
            self.assertEqual((stored.breeding_id, stored.number), (target.id, f"G1-252{position}"))
            births = db.HerdTracking.select().where(
                db.HerdTracking.individual == rabbit.id, db.HerdTracking.kind == "BIRTH", db.ht_not_voided()
            )
            self.assertEqual([b.herd_tracking_date for b in births], [date(2025, 6, 20)])

    def test_a_rabbit_in_a_mating_without_a_birth_moves_through_the_correction(self):
        """Granskning F4 genom rättelsen: Fel plats skickar hit en kanin i en parning utan födelsedatum."""
        mating = db.Breeding.create(
            breeding_herd_id=self.herds[0], mother=self.parents[0], father=self.buck, breed_date=date(2025, 4, 1)
        )
        rabbit = db.Individual.create(origin_herd=self.herds[0], number="G1-2593", breeding=mating)
        ht_row("BIRTH", herd=self.herds[0], individual=rabbit, herd_tracking_date=date(2025, 5, 1))
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        self._saved(rabbit, **self._family(self.doe, self.buck, "2025-06-20"), position=1)
        self.assertEqual((self._number(rabbit), db.Individual.get_by_id(rabbit.id).breeding_id), ("G1-2521", target.id))

    def test_the_litter_in_another_herd_is_a_change_of_origin_and_refused(self):
        db.Breeding.create(
            breeding_herd_id=self.herds[1],
            birth_date=date(2025, 7, 1),
            litter_number=1,
            mother=self.doe,
            father=self.buck,
        )
        refused = self._refused(self._family(self.doe, self.buck, "2025-07-01"), 409, "other_herd")
        self.assertIn("besättning G2", refused["detail"])

    def test_the_litter_it_is_in_is_refused(self):
        self._refused(self._family(self.parents[0], self.buck, "2025-05-10"), 409, "same_litter")

    def test_a_reason_is_needed_for_a_rabbit_in_another_herd_and_is_on_every_row(self):
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        body = self._family(self.doe, self.buck, "2025-06-20", position=1)
        plan = self._preview(self.rabbit, **body)["plan"]
        self.assertTrue(plan["needs_reason"])
        missing = self._post(self.rabbit, confirm=True, expected=plan["expected"], **body)
        self.assertEqual((missing.status_code, missing.get_json()["field"]), (400, "reason"))
        start = db.DATABASE.execute_sql("SELECT coalesce(max(id), 0) FROM audit_log").fetchone()[0]
        self._saved(self.rabbit, **body)
        reasons = db.DATABASE.execute_sql("SELECT DISTINCT reason FROM audit_log WHERE id > %s", (start,)).fetchall()
        self.assertEqual(reasons, [(REASON,)])
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, target.id)
        logged = db.IndividualCommand.select().where(db.IndividualCommand.individual == self.rabbit.id)
        self.assertEqual({c.reason for c in logged}, {REASON})

    def test_the_preview_is_the_save_rolled_back_for_each_way_to_the_litter(self):
        """T14: provets expected går att spara, också när kullen skapas; provet lämnar inget och kopierar inget."""
        self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        db.Breeding.create(
            breeding_herd_id=self.herds[0], mother=self.doe, father=self.buck, breed_date=date(2025, 7, 10)
        )
        cases = [
            self._family(self.doe, self.buck, "2025-06-20", position=3),
            self._family(self.doe, self.buck, "2025-08-10", litter_size=4, position=2),
            self._family(self.parents[0], self.individuals[0], "2025-10-01", litter_size=2, position=1),
        ]
        with tempfile.TemporaryDirectory() as folder, mock.patch.dict(os.environ, {"UPLOAD_FOLDER": folder}):
            Path(folder, "kaniner").mkdir()
            for body in cases:
                Path(folder, "kaniner", f"{self._number(self.rabbit)}.jpg").write_bytes(b"photo")
                before = self._counts()
                with mock.patch.object(number_assets.shutil, "copyfile") as copyfile:
                    plan = self._preview(self.rabbit, **body)["plan"]
                    self.assertEqual(copyfile.call_count, 0, body)
                self.assertEqual(self._counts(), before, body)
                saved = self._post(self.rabbit, confirm=True, expected=plan["expected"], reason=REASON, **body)
                self.assertEqual(saved.status_code, 200, (body, saved.get_json()))
                self.assertEqual(self._number(self.rabbit), plan["rabbit"]["new_number"])

    def test_over_the_new_year_the_middle_number_may_be_taken(self):
        """T12: G1-2511 till 2026; G1-2611 bärs av en annan kanin."""
        self._kit(self._litter(date(2026, 3, 1), 1, mother=self.parents[0], father=self.buck), "G1-2611")
        target = self._litter(date(2026, 6, 1), 2, mother=self.doe, father=self.buck)
        self._saved(self.rabbit, **self._family(self.doe, self.buck, "2026-06-01"), position=1)
        rabbit = db.Individual.get_by_id(self.rabbit.id)
        self.assertEqual((rabbit.number, rabbit.breeding_id), ("G1-2621", target.id))

    def test_the_row_it_leaves_keeps_its_number_and_the_open_rows_too(self):
        """T12: kaninen tar en öppen rad; raden den lämnar är öppen och har kvar sitt nummer."""
        self.first.litter_size = 4
        self.first.save()
        db.Bunny.create(breeding=self.first, slot_order=1, individual=self.rabbit, fate="registered")
        db.Bunny.create(breeding=self.first, slot_order=2)
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        db.Bunny.create(breeding=target, slot_order=1, fate="died")
        taken = db.Bunny.create(breeding=target, slot_order=2)
        before = sorted(row_numbers(self.first).values())
        answer = self._preview(self.rabbit, **self._family(self.doe, self.buck, "2025-06-20"))
        kinds = {p["position"]: (p["kind"], p["choosable"]) for p in answer["places"]}
        self.assertEqual((kinds[1], kinds[2]), (("row", False), ("row", True)))
        self.assertEqual((answer["suggested"], answer["places"][1]["row"]), (2, taken.id))
        self._saved(self.rabbit, **self._family(self.doe, self.buck, "2025-06-20"), position=2, row=taken.id)
        self.assertEqual(db.Bunny.get_by_id(taken.id).individual_id, self.rabbit.id)
        self.assertEqual(self._number(self.rabbit), "G1-2522")
        self.assertEqual(sorted(row_numbers(db.Breeding.get_by_id(self.first.id)).values()), ["G1-2511", *before])

    def test_two_open_rows_swapped_before_the_save_answer_changed_and_neither_is_taken(self):
        """Granskning 1: raderna byter ordning i kullistan före Spara; platserna ser likadana ut."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        first, second = (db.Bunny.create(breeding=target, slot_order=slot) for slot in (1, 2))
        body = self._family(self.doe, self.buck, "2025-06-20", position=1, row=first.id)
        plan = self._preview(self.rabbit, **body)["plan"]
        db.Bunny.update(slot_order=3).where(db.Bunny.id == first.id).execute()
        db.Bunny.update(slot_order=1).where(db.Bunny.id == second.id).execute()
        saved = self._post(self.rabbit, confirm=True, expected=plan["expected"], reason=REASON, **body)
        self.assertEqual((saved.status_code, saved.get_json()["title"]), (409, "changed"), saved.get_json())
        self.assertEqual([db.Bunny.get_by_id(row.id).individual_id for row in (first, second)], [None, None])
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, self.first.id)

    def test_two_open_rows_swapped_between_hitta_kullen_and_fortsatt_ask_for_a_new_choice(self):
        """Granskning 2.2: Fortsätt skickar raden som platsen visade; en annan unge där ger 409 med platserna nu."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        first, second = (db.Bunny.create(breeding=target, slot_order=slot) for slot in (1, 2))
        family = self._family(self.doe, self.buck, "2025-06-20")
        shown = self._preview(self.rabbit, **family)["places"][0]
        self.assertEqual((shown["kind"], shown["row"]), ("row", first.id))
        db.Bunny.update(slot_order=3).where(db.Bunny.id == first.id).execute()
        db.Bunny.update(slot_order=1).where(db.Bunny.id == second.id).execute()
        refused = self._post(self.rabbit, confirm=False, position=1, row=shown["row"], **family)
        self.assertEqual((refused.status_code, refused.get_json()["title"]), (409, "changed"), refused.get_json())
        answer = refused.get_json()["answer"]
        self.assertEqual((answer["places"][0]["row"], "plan" in answer), (second.id, False))
        self.assertEqual([db.Bunny.get_by_id(row.id).individual_id for row in (first, second)], [None, None])
        self._saved(self.rabbit, **family, position=1, row=second.id)
        self.assertEqual(db.Bunny.get_by_id(second.id).individual_id, self.rabbit.id)

    def test_a_row_marked_sold_before_the_save_answers_changed_and_keeps_its_fate(self):
        """Granskning 3.1: raden får ödet Såld utan intyg efter Fortsätt; Spara ger 409 med platserna som de är nu."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        first, second = (db.Bunny.create(breeding=target, slot_order=slot) for slot in (1, 2))
        family = self._family(self.doe, self.buck, "2025-06-20")
        body = {**family, "position": 2, "row": second.id}
        plan = self._preview(self.rabbit, **body)["plan"]
        self.assertEqual((plan["place"]["row"], plan["place"]["fate"]), (second.id, "undecided"))
        db.Bunny.update(fate="sold_unregistered").where(db.Bunny.id == second.id).execute()
        saved = self._post(self.rabbit, confirm=True, expected=plan["expected"], reason=REASON, **body)
        self.assertEqual((saved.status_code, saved.get_json()["title"]), (409, "changed"), saved.get_json())
        fresh = saved.get_json()["answer"]["places"][1]
        self.assertEqual((fresh["fate"], fresh["choosable"]), ("sold_unregistered", False))
        self.assertEqual(
            (db.Bunny.get_by_id(second.id).fate, db.Bunny.get_by_id(second.id).individual_id),
            ("sold_unregistered", None),
        )
        again = self._post(self.rabbit, confirm=False, **body)  # Fortsätt with the row shown before: a new choice
        self.assertEqual((again.status_code, again.get_json()["title"]), (409, "changed"), again.get_json())
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, self.first.id)

    def test_the_last_open_row_sold_after_fortsatt_gives_the_places_as_they_are_now(self):
        """Granskning 4.1: 2 födda, en kanin och en öppen rad som blir såld; ingen plats kvar, men svaret är 409."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck, litter_size=2)
        self._kit(target, "G1-2521")
        row = db.Bunny.create(breeding=target, slot_order=1)
        body = {**self._family(self.doe, self.buck, "2025-06-20"), "position": 2, "row": row.id}
        plan = self._preview(self.rabbit, **body)["plan"]
        db.Bunny.update(fate="sold_unregistered").where(db.Bunny.id == row.id).execute()
        for extra in ({"confirm": False}, {"confirm": True, "expected": plan["expected"], "reason": REASON}):
            changed = self._post(self.rabbit, **body, **extra)
            self.assertEqual((changed.status_code, changed.get_json()["title"]), (409, "changed"), changed.get_json())
            places = changed.get_json()["answer"]["places"]
            self.assertEqual([p["position"] for p in places if p["choosable"]], [], extra)
        self.assertEqual(db.Bunny.get_by_id(row.id).fate, "sold_unregistered")
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, self.first.id)

    def test_a_full_litter_whose_open_row_is_blocked_by_the_6_week_count_says_so(self):
        """Granskning 4.2: 2 födda, 1 vid 6 veckor, en levande kanin; den öppna raden stoppas av antalet då."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck, litter_size=2)
        db.Breeding.update(litter_size6w=1).where(db.Breeding.id == target.id).execute()
        self._kit(target, "G1-2521")
        db.Bunny.create(breeding=target, slot_order=1)
        refused = self._refused(self._family(self.doe, self.buck, "2025-06-20"), 409, "refused")
        self.assertEqual(refused["detail"], MOVE_ALIVE_6W.format(alive=1))

    def test_a_sibling_the_reader_may_not_see_is_a_blocked_place_without_its_details(self):
        """Granskning 3: som Fel plats; syskonets id, namn och nummer syns inte för den som inte får se det."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        with db.DATABASE.atomic():  # a kit of the other genebank in an old mixed litter
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            hidden = db.Individual.create(origin_herd=self.herds[2], breeding=target, number="G1-2521", name="Hemlig")
        answer = self._preview(self.rabbit, **self._family(self.doe, self.buck, "2025-06-20"))
        place = answer["places"][0]
        self.assertEqual(place, {"position": 1, "number": "G1-2521", "kind": "blocked", "choosable": False})
        self.assertNotIn("Hemlig", json.dumps(answer))
        self.assertNotIn(f'"id": {hidden.id}', json.dumps(answer))

    def test_a_rabbit_that_is_a_parent_is_not_moved_to_a_date_after_its_own_litter(self):
        """Granskning 4: kaninen är mor i en kull född 20 juli; en kull född 1 augusti kan inte vara dess."""
        db.Individual.update(sex="female").where(db.Individual.id == self.rabbit.id).execute()
        self._litter(date(2025, 7, 20), 2, mother=self.rabbit, father=self.individuals[0])
        self._litter(date(2025, 8, 1), 3, mother=self.doe, father=self.buck)
        refused = self._refused(self._family(self.doe, self.buck, "2025-08-01"), 422, "Unprocessable Entity")
        self.assertEqual(refused["detail"], "G1-2511 är mor i en kull född 2025-07-20. " + BORN_AFTER)

    def test_a_former_place_of_a_rabbit_the_reader_may_not_see_does_not_name_it(self):
        """Granskning 2.3: platsen kan väljas, men vem som hade den syns inte när läsaren inte får se kaninen."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        with db.DATABASE.atomic():  # a kit of the other genebank in an old mixed litter, that had place 1
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            hidden = db.Individual.create(origin_herd=self.herds[2], breeding=target, number="G1-2528", name="Hemlig")
            db.IndividualFormerNumber.create(
                individual=hidden, number="G1-2521", breeding_id=target.id, position=1, tx="t", until=datetime.now()
            )
        answer = self._preview(self.rabbit, **self._family(self.doe, self.buck, "2025-06-20"))
        place = answer["places"][0]
        self.assertEqual((place["kind"], place["choosable"]), ("former", True))
        self.assertEqual(
            {**place["former"], "until": None}, {"own": False, "number": None, "name": None, "until": None}
        )
        self.assertNotIn("Hemlig", json.dumps(answer))
        self.assertNotIn(f'"id": {hidden.id}', json.dumps(answer))
        self._saved(self.rabbit, **self._family(self.doe, self.buck, "2025-06-20"), position=1)
        self.assertEqual(self._number(self.rabbit), "G1-2521")

    def test_the_history_names_the_litters_and_shows_no_temporary_number(self):
        """Klickgenomgång A: historiken visar kullen som kull och datum, och inget tillfälligt ~nummer."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        self._saved(self.rabbit, **self._family(self.doe, self.buck, "2025-06-20"), position=1)
        moved = [
            ("breeding_id", "kull 1 född 2025-05-10", "kull 2 född 2025-06-20"),
            ("number", "G1-2511", "G1-2521"),
        ]
        self.assertEqual(self._history(), moved)
        self.assertEqual(target.id, db.Individual.get_by_id(self.rabbit.id).breeding_id)
        # Granskning 3.2: the emptied litter deleted and the year renumbered; the move reads as it was made
        db.Bunny.delete().where(db.Bunny.breeding == self.first.id).execute()
        db.Breeding.delete().where(db.Breeding.id == self.first.id).execute()
        self.assertEqual(self._history(), moved)
        db.Breeding.update(litter_number=1).where(db.Breeding.id == target.id).execute()
        self.assertEqual(self._history(), moved)

    def test_the_history_takes_each_litter_field_from_the_row_that_holds_it(self):
        """Granskning 4.4: en importerad v1-rad före flytten har bara en anteckning; numret står i en senare rad."""
        db.AuditLog.delete().where(
            (db.AuditLog.table_name == "breeding") & (db.AuditLog.record_id == str(self.first.id))
        ).execute()
        db.AuditLog.create(
            schema_name="v1",
            table_name="breeding",
            record_id=str(self.first.id),
            operation="UPDATE",
            old_data={"notes": "a"},
            new_data={"notes": "b"},
            changed_fields=["notes"],
        )
        self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        self._saved(self.rabbit, **self._family(self.doe, self.buck, "2025-06-20"), position=1)
        db.Breeding.update(litter_number=3).where(db.Breeding.id == self.first.id).execute()  # renumbered since
        self.assertIn(("breeding_id", "kull 1 född 2025-05-10", "kull 2 född 2025-06-20"), self._history())

    def _history(self):
        """The rabbit's number and litter changes as its history shows them."""
        data = self.manager_client.get(f"/api/audit-log/individual/{self.rabbit.id}").get_json()["data"]
        return sorted(
            (field, e["old_data"].get(field), e["new_data"].get(field))
            for e in data
            if e["operation"] == "UPDATE" and e["table_name"] == "individual"
            for field in e["changed_fields"]
            if field in ("number", "breeding_id")
        )

    def test_a_litter_of_the_same_parents_born_another_day_unchecks_the_paper(self):
        """Granskning F14: pappret visar kullens födelsedatum och kaninens nummer, så markeringen tas bort."""
        self._litter(date(2025, 8, 1), 2, mother=self.parents[0], father=self.buck)
        document = self._paper_checked(self.rabbit)
        self._saved(self.rabbit, **self._family(self.parents[0], self.buck, "2025-08-01"), position=1)
        self.assertEqual(self._number(self.rabbit), "G1-2521")
        self.assertFalse(self._still_checked(document))

    def test_a_row_that_would_renumber_the_litter_it_leaves_is_not_choosable(self):
        """
        Granskning F1: registrerad från rad 1 som G1-2511 och flyttad till plats 7 med Fel plats. Tar den en öppen
        rad i nya kullen öppnas rad 1, och raderna 1–5 får 2512–2516. Raden går därför inte att välja.
        """
        db.Bunny.create(breeding=self.first, slot_order=1, individual=self.rabbit, fate="registered")
        for slot in (2, 3, 4, 5):
            db.Bunny.create(breeding=self.first, slot_order=slot)
        self._saved(self.rabbit, kind="place", position=7)
        before = row_numbers(db.Breeding.get_by_id(self.first.id))
        self.assertEqual(sorted(before.values()), ["G1-2512", "G1-2513", "G1-2514", "G1-2515"])
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        db.Bunny.create(breeding=target, slot_order=1)
        body = self._family(self.doe, self.buck, "2025-06-20")
        answer = self._preview(self.rabbit, **body)
        kinds = {p["position"]: (p["kind"], p["choosable"]) for p in answer["places"]}
        self.assertEqual((kinds[1], kinds[2]), (("row", False), ("free", True)))
        stale = self._post(self.rabbit, confirm=True, expected="stale", reason=REASON, position=1, **body)
        self.assertEqual((stale.status_code, stale.get_json()["title"]), (409, "changed"))
        self.assertEqual(row_numbers(db.Breeding.get_by_id(self.first.id)), before)
        self._saved(self.rabbit, **body, position=2)
        self.assertEqual(self._number(self.rabbit), "G1-2522")
        self.assertEqual(row_numbers(db.Breeding.get_by_id(self.first.id)), before)

    def test_a_full_litter_counts_its_rabbits_and_open_rows_as_the_heading_does(self):
        """Klickgenomgång B: rubriken säger 3 kaniner i Stamboken; texten räknar dem och de öppna raderna för sig."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck, litter_size=5)
        for n in (1, 2, 3):
            self._kit(target, f"G1-252{n}")
        for slot in (1, 2):
            db.Bunny.create(breeding=target, slot_order=slot)
        answer = self._preview(self.rabbit, **self._family(self.doe, self.buck, "2025-06-20"))
        self.assertEqual(answer["target"]["kits"], 3)
        self.assertEqual(
            answer["notes"],
            [
                "Kullen är full: 5 födda, och 5 finns redan i kullistan (3 registrerade kaniner och 2 öppna rader). "
                "Välj en öppen rad, så behöver antal födda inte ändras."
            ],
        )

    def test_a_full_litter_names_a_dead_kit_apart_and_points_to_the_open_row(self):
        """Granskning 3.4: 2 födda, en död unge och en öppen rad; texten skiljer dem åt och visar på den öppna raden."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck, litter_size=2)
        db.Bunny.create(breeding=target, slot_order=1, fate="died")
        open_row = db.Bunny.create(breeding=target, slot_order=2)
        answer = self._preview(self.rabbit, **self._family(self.doe, self.buck, "2025-06-20"))
        self.assertEqual([p["row"] for p in answer["places"] if p["choosable"]], [open_row.id])
        self.assertEqual(
            answer["notes"],
            [
                "Kullen är full: 2 födda, och 2 finns redan i kullistan (1 öppen rad och 1 unge som inte registreras). "
                "Välj en öppen rad, så behöver antal födda inte ändras."
            ],
        )

    def test_the_places_are_choosable_as_the_move_checks_them(self):
        """Granskning F13: i en full kull går bara de öppna raderna att välja; utan någon plats är svaret nej direkt."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck, litter_size=2)
        for slot in (1, 2):
            db.Bunny.create(breeding=target, slot_order=slot)
        body = self._family(self.doe, self.buck, "2025-06-20")
        answer = self._preview(self.rabbit, **body)
        self.assertEqual(sorted(p["position"] for p in answer["places"] if p["choosable"]), [1, 2])
        self.assertEqual(answer["notes"], [move_full(2, 0, 2, 0, row=True)])
        db.Bunny.delete().where(db.Bunny.breeding == target.id).execute()
        self._kit(target, "G1-2521")
        db.Breeding.update(litter_size6w=1).where(db.Breeding.id == target.id).execute()
        refused = self._refused(body, 409, "refused")
        self.assertEqual(refused["detail"], MOVE_ALIVE_6W.format(alive=1))

    def test_alive_at_six_weeks_is_never_below_the_kits_alive_then(self):
        """Granskning F9: en kanin död före 6 veckor räknas inte, men kullens levande ungar gör det."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        db.Breeding.update(litter_size6w=None).where(db.Breeding.id == target.id).execute()
        self._kit(target, "G1-2521")
        self._kit(target, "G1-2522")
        db.Individual.update(death_date=date(2025, 7, 1)).where(db.Individual.id == self.rabbit.id).execute()
        body = self._family(self.doe, self.buck, "2025-06-20", litter_size6w=1, position=3)
        refused = self._refused(body, 422, "Unprocessable Entity")
        self.assertEqual((refused["field"], refused["detail"]), ("litter_size6w", ALIVE_BELOW_KITS.format(kits=2)))
        self._saved(self.rabbit, **{**body, "litter_size6w": 2})
        self.assertEqual(db.Breeding.get_by_id(target.id).litter_size6w, 2)

    def test_alive_at_six_weeks_counts_the_rabbit_when_it_lived_then(self):
        """Granskning R5: två ungar levde vid 6 veckor och kaninen också, så 2 räcker inte; svaret är minst 3."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        db.Breeding.update(litter_size6w=None).where(db.Breeding.id == target.id).execute()
        self._kit(target, "G1-2521")
        self._kit(target, "G1-2522")
        body = self._family(self.doe, self.buck, "2025-06-20", litter_size6w=2, position=3)
        refused = self._refused(body, 422, "Unprocessable Entity")
        self.assertEqual((refused["field"], refused["detail"]), ("litter_size6w", ALIVE_WITH_RABBIT.format(least=3)))
        self._saved(self.rabbit, **{**body, "litter_size6w": 3})
        self.assertEqual(db.Breeding.get_by_id(target.id).litter_size6w, 3)

    def test_an_unnumbered_litter_with_only_voided_rabbits_and_no_number_that_fits_gives_the_renumber(self):
        """Granskning F10: inget 500 när kullen saknar nummer, bara har makulerade kaniner och inget nummer passar."""
        self._litter(date(2025, 7, 1), 2, mother=self.parents[0], father=self.buck)
        target = db.Breeding.create(
            breeding_herd_id=self.herds[0], birth_date=date(2025, 6, 1), mother=self.doe, father=self.buck
        )
        self._kit(target, "G1-2591", voided=True)
        body = self._family(self.doe, self.buck, "2025-06-01", litter_size6w=2)
        explanation = self._refused(body, 409, "renumber_needed")
        self.assertEqual(explanation["explanation"]["link"]["include"], target.id)
        # the way the link shows: Numrera om with the litter taken along, then the correction again
        renumber = {"herd_id": "G1", "year": 2025, "confirm": True, "include": target.id, "reason": REASON}
        renumbered = self.manager_client.post("/api/v2/breeding/renumber", json=renumber)
        self.assertEqual(renumbered.status_code, 200, renumbered.get_json())
        self.assertEqual(db.Breeding.get_by_id(target.id).litter_number, 2)
        self._saved(self.rabbit, **body, position=2)
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, target.id)

    def test_an_unnumbered_litter_whose_rabbit_has_no_place_answers_why_not_500(self):
        """Granskning R4: Numrera om kan inte flytta en kanin utan plats (VOID-): 409 med skälet, inte 500."""
        self._litter(date(2025, 7, 1), 2, mother=self.parents[0], father=self.buck)
        target = db.Breeding.create(
            breeding_herd_id=self.herds[0], birth_date=date(2025, 6, 1), mother=self.doe, father=self.buck
        )
        voided = self._kit(target, "G1-2591", voided=True)
        db.Individual.update(number=f"VOID-{voided.id}").where(db.Individual.id == voided.id).execute()
        refused = self._refused(self._family(self.doe, self.buck, "2025-06-01", litter_size6w=2), 409, "Conflict")
        self.assertIn(f"numret VOID-{voided.id} går inte att läsa som kull och plats", refused["detail"])

    def test_a_rabbit_without_a_litter_is_read_and_moved_into_one(self):
        """Granskning 9: kaninens sida läser en kanin utan kull, och Fel kull flyttar den in i kullen."""
        alone = db.Individual.create(origin_herd=self.herds[0], number="G1-2591", sex="female")
        ht_row("BIRTH", herd=self.herds[0], individual=alone, herd_tracking_date=date(2025, 6, 20))
        page = self.manager_client.get(f"/api/v2/individual/{alone.number}")
        self.assertEqual(page.status_code, 200, page.get_data(as_text=True))
        read = page.get_json()
        self.assertEqual((read["birth_date"], read["litter_size"], read["mother"]["id"]), (None, None, None))
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        self._saved(alone, **self._family(self.doe, self.buck, "2025-06-20"), position=1)
        moved = db.Individual.get_by_id(alone.id)
        self.assertEqual((moved.breeding_id, moved.number), (target.id, "G1-2521"))

    def test_a_count_born_out_of_range_is_a_bad_request(self):
        """Granskning F11: ett antal födda över 30 är 400, inte ett 500 från databasen."""
        for size in (31, 10**10):
            body = self._family(self.doe, self.buck, "2025-06-20", litter_size=size)
            refused = self._refused(body, 400, "Bad Request")
            self.assertEqual(refused["field"], "litter_size")

    def test_the_litter_is_read_again_under_the_locks(self):
        """
        Granskning F8 och 2.4: antal vid 6 veckor som sparas medan dialogen är öppen skrivs inte över med det gamla,
        och planen med det nya antalet visas innan något sparas.
        """
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        db.Breeding.update(litter_size6w=None).where(db.Breeding.id == target.id).execute()
        body = self._family(self.doe, self.buck, "2025-06-20", litter_size6w=4, position=1)
        plan = self._preview(self.rabbit, **body)["plan"]
        self.assertEqual(plan["counts"], {"litter_size": 5, "litter_size6w": 4, "written": True})
        years = individual_correction.lock_herd_years

        def confirmed_meanwhile(*args, **kwargs):  # ConfirmLitterSize, just before the correction's locks
            db.Breeding.update(litter_size6w=2).where(db.Breeding.id == target.id).execute()
            return years(*args, **kwargs)

        with mock.patch.object(individual_correction, "lock_herd_years", side_effect=confirmed_meanwhile):
            changed = self._post(self.rabbit, confirm=True, expected=plan["expected"], reason=REASON, **body)
        self.assertEqual((changed.status_code, changed.get_json()["title"]), (409, "changed"), changed.get_json())
        fresh = changed.get_json()["answer"]["plan"]
        self.assertEqual(fresh["counts"], {"litter_size": 5, "litter_size6w": 2, "written": False})
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, self.first.id)
        # the other save, here in the correction's own transaction, went with the 409: committed as it would be
        db.Breeding.update(litter_size6w=2).where(db.Breeding.id == target.id).execute()
        saved = self._post(self.rabbit, confirm=True, expected=fresh["expected"], reason=REASON, **body)
        self.assertEqual(saved.status_code, 200, saved.get_json())
        self.assertEqual(db.Breeding.get_by_id(target.id).litter_size6w, 2)

    def test_counts_saved_meanwhile_give_the_new_plan_not_a_bad_request(self):
        """Granskning 3.3: uppfödaren sparar 3 födda och 2 vid 6 veckor; användarens 4 prövas inte mot dem."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        db.Breeding.update(litter_size6w=None).where(db.Breeding.id == target.id).execute()
        body = self._family(self.doe, self.buck, "2025-06-20", litter_size6w=4, position=1)
        plan = self._preview(self.rabbit, **body)["plan"]
        db.Breeding.update(litter_size=3, litter_size6w=2).where(db.Breeding.id == target.id).execute()
        changed = self._post(self.rabbit, confirm=True, expected=plan["expected"], reason=REASON, **body)
        self.assertEqual((changed.status_code, changed.get_json()["title"]), (409, "changed"), changed.get_json())
        fresh = changed.get_json()["answer"]["plan"]
        self.assertEqual(fresh["counts"], {"litter_size": 3, "litter_size6w": 2, "written": False})
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, self.first.id)
        saved = self._post(self.rabbit, confirm=True, expected=fresh["expected"], reason=REASON, **body)
        self.assertEqual(saved.status_code, 200, saved.get_json())
        self.assertEqual(db.Breeding.get_by_id(target.id).litter_size6w, 2)

    def test_a_count_born_lowered_after_the_preview_asks_for_a_new_6_week_count(self):
        """Granskning 4.3: 4 vid 6 veckor passade 5 födda; uppfödaren sparar 3 födda, och Spara ber om nytt antal."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        db.Breeding.update(litter_size6w=None).where(db.Breeding.id == target.id).execute()
        body = self._family(self.doe, self.buck, "2025-06-20", litter_size6w=4, position=1)
        plan = self._preview(self.rabbit, **body)["plan"]
        db.Breeding.update(litter_size=3).where(db.Breeding.id == target.id).execute()
        changed = self._post(self.rabbit, confirm=True, expected=plan["expected"], reason=REASON, **body)
        self.assertEqual((changed.status_code, changed.get_json()["title"]), (409, "changed"), changed.get_json())
        problem = changed.get_json()
        self.assertEqual((problem["field"], problem["answer"]["missing"]), ("litter_size6w", ["litter_size6w"]))
        self.assertEqual(problem["answer"]["target"]["litter_size"], 3)
        self.assertIn("Antal levande vid 6 veckor kan inte vara fler än antal födda.", problem["detail"])
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, self.first.id)
        self._refused(body, 400, "Bad Request")  # a new preview with the old count is still checked
        self._saved(self.rabbit, **{**body, "litter_size6w": 2})
        self.assertEqual(db.Breeding.get_by_id(target.id).litter_size6w, 2)

    def test_a_rabbit_bearing_another_litters_number_leaves_its_open_rows_their_numbers(self):
        """T12: kaninen bär ett nummer i kull 2; när den flyttar behåller kull 2:s öppna rader sina nummer."""
        second = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        db.Bunny.create(breeding=second, slot_order=1)
        moved = self._kit(self.first, "G1-2523")  # in kull 1 with a number of kull 2's place 3
        before = row_numbers(second)
        third = self._litter(date(2025, 9, 1), 3, mother=self.parents[0], father=self.individuals[0])
        self._saved(moved, **self._family(self.parents[0], self.individuals[0], "2025-09-01"), position=1)
        self.assertEqual(db.Individual.get_by_id(moved.id).breeding_id, third.id)
        self.assertEqual(row_numbers(db.Breeding.get_by_id(second.id)), before)

    def _bearing_a_place_of_the_target(self, own_row):
        """Granskning R1: kanin i kull 1 med numret G1-2522, plats 2 i kull 2; där har A plats 1, två rader öppna."""
        target = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        db.Bunny.create(breeding=target, slot_order=1, individual=self._kit(target, "G1-2521"), fate="registered")
        rows = [db.Bunny.create(breeding=target, slot_order=slot) for slot in (2, 3)]
        moved = self._kit(self.first, "G1-2522")
        if own_row:  # after kull 1's open row, so the open row keeps its number when it is left
            db.Bunny.create(breeding=self.first, slot_order=1)
            db.Bunny.create(breeding=self.first, slot_order=2, individual=moved, fate="registered")
        before = row_numbers(target)
        self.assertEqual(before, {rows[0].id: "G1-2523", rows[1].id: "G1-2524"})
        return target, moved, rows, before

    def _keeps_its_place(self, own_row):
        target, moved, rows, before = self._bearing_a_place_of_the_target(own_row)
        first = row_numbers(db.Breeding.get_by_id(self.first.id))
        body = self._family(self.doe, self.buck, "2025-06-20")
        answer = self._preview(moved, **body)
        kinds = {p["position"]: (p["kind"], p["choosable"]) for p in answer["places"]}
        self.assertEqual((kinds[2], kinds[3], kinds[4]), (("free", True), ("row", True), ("row", True)))
        self.assertEqual(answer["suggested"], 2)
        self._saved(moved, **body, position=2)
        rabbit = db.Individual.get_by_id(moved.id)
        self.assertEqual((rabbit.number, rabbit.breeding_id), ("G1-2522", target.id))
        self.assertEqual(row_numbers(db.Breeding.get_by_id(target.id)), before)
        self.assertEqual(row_numbers(db.Breeding.get_by_id(self.first.id)), first)

    def test_a_rabbit_bearing_a_place_of_the_target_keeps_it_and_the_open_rows_keep_theirs(self):
        self._keeps_its_place(own_row=False)

    def test_with_its_own_row_it_keeps_its_place_too(self):
        self._keeps_its_place(own_row=True)

    def test_a_rabbit_bearing_a_place_of_the_target_takes_an_open_row_and_the_other_keeps_its_number(self):
        target, moved, rows, before = self._bearing_a_place_of_the_target(own_row=True)
        self._saved(moved, **self._family(self.doe, self.buck, "2025-06-20"), position=3, row=rows[0].id)
        self.assertEqual((self._number(moved), db.Bunny.get_by_id(rows[0].id).individual_id), ("G1-2523", moved.id))
        self.assertEqual(row_numbers(db.Breeding.get_by_id(target.id)), {rows[1].id: "G1-2524"})


class TestWholeLitter(FamilyTest):
    """Hela kullen: mor, far och datum för hela kullen (§4 Hela kullen, T22)."""

    def setUp(self):
        super().setUp()
        self.sibling = self._kit(self.first, "G1-2512")

    def _whole(self, **body):
        return {"kind": "parents", **body}

    def test_another_mother_for_the_whole_litter_keeps_the_numbers_and_marks_every_rabbit(self):
        self._saved(self.rabbit, **self._whole(mother=self.doe.id))
        litter = db.Breeding.get_by_id(self.first.id)
        self.assertEqual((litter.mother_id, litter.father_id), (self.doe.id, self.buck.id))
        self.assertEqual((self._number(self.rabbit), self._number(self.sibling)), ("G1-2511", "G1-2512"))
        for kit in (self.rabbit, self.sibling):
            self.assertTrue(corrected_since(kit.id, 0), kit.number)
            (row,) = db.IndividualCommand.select().where(db.IndividualCommand.individual == kit.id)
            self.assertEqual((row.command, row.reason, row.after["mother"]), ("CorrectLitter", REASON, self.doe.id))

    def test_the_dialog_names_the_parents_by_number_and_reads_the_litters_own(self):
        answer = self._preview(self.rabbit, kind="place")
        self.assertEqual(
            (answer["litter"]["mother"]["number"], answer["litter"]["father"]["number"]),
            (self.parents[0].number, self.buck.number),
        )
        self._saved(self.rabbit, **self._whole(mother=self.doe.number))
        self.assertEqual(db.Breeding.get_by_id(self.first.id).mother_id, self.doe.id)
        self._refused(self._whole(mother="G1-9999"), 422, "Unprocessable Entity")

    def test_null_makes_a_known_father_unknown_and_the_old_app_still_answers_unknown_father(self):
        """T22: null i den interna parametern gör fadern okänd; gamla appens PATCH /api/breeding svarar som förut."""
        client = self._client("admin")
        legacy = client.patch("/api/breeding", json={"id": self.first.id, "father": None})
        self.assertEqual(legacy.get_json(), {"status": "error", "message": "Unknown father"})
        self._saved(self.rabbit, **self._whole(father=None))
        self.assertIsNone(db.Breeding.get_by_id(self.first.id).father_id)

    def test_null_makes_a_known_mother_unknown(self):
        self._saved(self.rabbit, **self._whole(mother=None))
        self.assertIsNone(db.Breeding.get_by_id(self.first.id).mother_id)

    def test_a_new_year_copies_no_file_in_the_preview_and_leaves_none_when_the_plan_changed(self):
        """T14: provet flyttar inga filer; en sparning som vägras (409) lämnar foto och intyg där de var."""
        with tempfile.TemporaryDirectory() as folder, mock.patch.dict(os.environ, {"UPLOAD_FOLDER": folder}):
            photos = Path(folder, "kaniner")
            photos.mkdir()
            Path(photos, "G1-2511.jpg").write_bytes(b"photo")
            body = self._whole(birth_date="2026-05-10")
            with mock.patch.object(number_assets.shutil, "copyfile") as copyfile:
                plan = self._preview(self.rabbit, **body)["plan"]
                self.assertEqual(copyfile.call_count, 0)
            stale = self._post(self.rabbit, confirm=True, expected="stale", reason=REASON, **body)
            self.assertEqual((stale.status_code, stale.get_json()["title"]), (409, "changed"))
            self.assertEqual(sorted(p.name for p in photos.iterdir()), ["G1-2511.jpg"])
            self.assertEqual(self._number(self.rabbit), "G1-2511")
            saved = self._post(self.rabbit, confirm=True, expected=plan["expected"], reason=REASON, **body)
            self.assertEqual(saved.status_code, 200, saved.get_json())
            self.assertEqual(sorted(p.name for p in photos.iterdir()), ["G1-2611.jpg"])

    def test_a_new_date_in_another_year_gives_the_litter_its_next_number_there(self):
        """Nästa nummer det året bara när kullen är årets senaste; född före en annan ger förklaringen (F5)."""
        self._litter(date(2026, 3, 1), 1, mother=self.doe, father=self.individuals[0])
        self._refused(self._whole(birth_date="2026-02-01"), 409, "renumber_needed")
        plan = self._saved(self.rabbit, **self._whole(birth_date="2026-05-10"))["plan"]
        self.assertEqual(plan["litter_number"], 2)
        self.assertEqual([k["new_number"] for k in plan["kits"]], ["G1-2621", "G1-2622"])
        self.assertEqual((self._number(self.rabbit), self._number(self.sibling)), ("G1-2621", "G1-2622"))
        self.assertTrue(check_litter_order(self.herds[0], 2026, allow_gaps=True)["consistent"])

    def test_a_date_that_breaks_the_years_order_gives_the_renumber_and_the_way_there(self):
        """
        Granskning F5: kull 2 flyttad före kull 1 samma år. Rättelsen numrerar aldrig om: förklaringen, och vägen
        den visar (datumet i kullistan, Numrera om, sedan rättelsen igen) går hela vägen.
        """
        second = self._litter(date(2025, 7, 1), 2, mother=self.doe, father=self.buck)
        kit = self._kit(second, "G1-2521")
        body = self._whole(birth_date="2025-04-01", father=self.individuals[0].id)
        refused = self._refused(body, 409, "renumber_needed", rabbit=kit)
        link = refused["explanation"]["link"]
        dates = {"from_date": "2025-07-01", "birth_date": "2025-04-01"}
        self.assertEqual(link, {"herd": "G1", "year": 2025, "breeding": second.id, **dates})
        moved = [(c["current_litter_number"], c["suggested_litter_number"]) for c in refused["explanation"]["litters"]]
        self.assertEqual(sorted(moved), [(1, 2), (2, 1)])
        dated = self.manager_client.patch(
            f"/api/v2/breeding/{second.id}", json={"birth_date": "2025-04-01", "reason": REASON}
        )
        self.assertEqual(dated.status_code, 200, dated.get_json())
        renumbered = self.manager_client.post(
            "/api/v2/breeding/renumber", json={"herd_id": "G1", "year": 2025, "confirm": True, "reason": REASON}
        )
        self.assertEqual(renumbered.status_code, 200, renumbered.get_json())
        self.assertEqual(self._number(kit), "G1-2511")
        self._saved(kit, **body)
        self.assertEqual(db.Breeding.get_by_id(second.id).father_id, self.individuals[0].id)

    def test_parents_alone_are_corrected_in_a_year_already_out_of_order(self):
        """F5: utan nytt datum prövas inte ordningen; en ändrad far sparas också när året redan är i oordning."""
        self._litter(date(2025, 4, 1), 2, mother=self.doe, father=self.buck)  # born before kull 1
        self.assertFalse(check_litter_order(self.herds[0], 2025, allow_gaps=True)["consistent"])
        self._saved(self.rabbit, **self._whole(father=self.individuals[0].id))
        self.assertEqual(db.Breeding.get_by_id(self.first.id).father_id, self.individuals[0].id)

    def test_a_new_date_in_a_year_already_out_of_order_is_refused_only_when_it_adds_to_it(self):
        """Granskning R3: kull 2 är född före kull 1; ett nytt datum för kull 3 vägras bara om ordningen rubbas mer."""
        self._litter(date(2025, 4, 1), 2, mother=self.doe, father=self.buck)  # born before kull 1
        third = self._litter(date(2025, 8, 1), 3, mother=self.parents[0], father=self.buck)
        kit = self._kit(third, "G1-2531")
        refused = self._refused(self._whole(birth_date="2025-03-01"), 409, "renumber_needed", rabbit=kit)
        self.assertEqual(refused["explanation"]["link"]["breeding"], third.id)
        self._saved(kit, **self._whole(birth_date="2025-08-15"))
        self.assertEqual(db.Breeding.get_by_id(third.id).birth_date, date(2025, 8, 15))

    def test_a_date_that_inverts_another_pair_is_refused_though_the_same_litter_was_flagged(self):
        """Granskning 8: kullarna 1,3,2,4 i födelseordning blir 1,3,4,2; kull 4 och kull 2 står nu fel."""
        doe = db.Individual.create(origin_herd=self.herds[0], number="G1-2012", sex="female")
        ht_row("BIRTH", herd=self.herds[0], individual=doe, herd_tracking_date=date(2020, 3, 1))
        self._litter(date(2025, 6, 1), 3, mother=self.doe, father=self.individuals[0])
        self._litter(date(2025, 7, 1), 2, mother=self.parents[0], father=self.buck)
        fourth = self._litter(date(2025, 9, 1), 4, mother=doe, father=self.buck)
        kit = self._kit(fourth, "G1-2541")
        self._refused(self._whole(birth_date="2025-06-15"), 409, "renumber_needed", rabbit=kit)
        self._saved(kit, **self._whole(birth_date="2025-09-15"))
        self.assertEqual(db.Breeding.get_by_id(fourth.id).birth_date, date(2025, 9, 15))

    def test_a_kit_that_is_a_parent_keeps_the_litter_born_before_its_own_litter(self):
        """Granskning 4: ungen G1-2511 är mor i en kull parad 1 november; kullen kan inte flyttas till 15 november."""
        db.Individual.update(sex="female").where(db.Individual.id == self.rabbit.id).execute()
        db.Breeding.create(
            breeding_herd_id=self.herds[0],
            mother=self.rabbit,
            father=self.individuals[0],
            breed_date=date(2025, 11, 1),
            birth_date=date(2025, 12, 1),
            litter_number=2,
        )
        refused = self._refused(self._whole(birth_date="2025-11-15"), 422, "Unprocessable Entity")
        self.assertEqual(refused["detail"], "G1-2511 är mor i en kull parad 2025-11-01. " + BORN_AFTER)
        self._saved(self.rabbit, **self._whole(birth_date="2025-06-15"))

    def test_an_unnumbered_litter_with_rabbits_keeps_its_year_until_it_has_a_number(self):
        """Granskning F6: årssiffrorna skulle flytta kaninerna in i en annan kulls serie; först ett nummer."""
        db.Breeding.update(litter_number=None).where(db.Breeding.id == self.first.id).execute()
        refused = self._refused(self._whole(birth_date="2026-05-10"), 409, "no_litter_number")
        self.assertEqual(refused["litter"]["id"], self.first.id)
        self.assertEqual((self._number(self.rabbit), self._number(self.sibling)), ("G1-2511", "G1-2512"))

    def test_a_kit_of_the_other_genebank_in_an_old_mixed_litter_is_not_corrected(self):
        """Granskning F7: genbankerna blandas aldrig, så en kull med en kanin av den andra genbanken rättas inte här."""
        with db.DATABASE.atomic():  # as migration 71→72 left them: the guard is off for this one row
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            mellerud = db.Individual.create(origin_herd=self.herds[2], breeding=self.first, number="G1-2513")
            ht_row("BIRTH", herd=self.herds[2], individual=mellerud, herd_tracking_date=self.first.birth_date)
        for body in (self._whole(birth_date="2026-05-10"), self._whole(mother=self.doe.id)):
            refused = self._post(self.rabbit, confirm=False, **body)
            self.assertEqual((refused.status_code, refused.get_json()["detail"]), (403, FORBIDDEN), body)
            saved = self._post(self.rabbit, confirm=True, expected="x", reason=REASON, **body)
            self.assertEqual(saved.status_code, 403, body)
        numbers = [self._number(kit) for kit in (self.rabbit, self.sibling, mellerud)]
        self.assertEqual(numbers, ["G1-2511", "G1-2512", "G1-2513"])
        self.assertEqual(db.Breeding.get_by_id(self.first.id).mother_id, self.parents[0].id)

    def test_the_todo_names_the_old_number_only_when_numbers_change(self):
        """Granskning F16: ungarnas intyg visar det gamla numret bara när numret ändras; nya föräldrar, eller inget."""
        litter = db.Breeding.create(
            breeding_herd_id=self.herds[0], birth_date=date(2026, 5, 1), litter_number=1, mother=self.rabbit
        )
        db.Individual.create(origin_herd=self.herds[0], breeding=litter, number="G1-2611", certificate="12345")
        todo = " ".join(self._preview(self.rabbit, **self._whole(father=self.individuals[0].id))["plan"]["todo"])
        self.assertIn("G1-2511 har ungarna G1-2611. Deras intyg visar de gamla mor- eller farföräldrarna.", todo)
        self.assertNotIn("det gamla numret", todo)
        todo = " ".join(self._preview(self.rabbit, **self._whole(birth_date="2025-05-12"))["plan"]["todo"])
        self.assertNotIn("G1-2611", todo)

    def test_a_new_birth_date_alone_unchecks_every_paper_of_the_litter(self):
        """Granskning F14: bara datumet ändras, och pappren visar det gamla."""
        documents = [self._paper_checked(kit) for kit in (self.rabbit, self.sibling)]
        self._saved(self.rabbit, **self._whole(birth_date="2025-05-12"))
        self.assertEqual([self._still_checked(d) for d in documents], [False, False])

    def _young_buck(self):
        """A buck born 2025-06-01, after kull 1 2025 (born 2025-05-10, mated 2025-04-10) and its mating."""
        db.Breeding.update(breed_date=date(2025, 4, 10)).where(db.Breeding.id == self.first.id).execute()
        young = self._litter(date(2025, 6, 1), 2, mother=self.doe, father=self.buck)
        return self._kit(young, "G1-2521", sex="male")

    def test_a_parent_born_after_the_litter_is_refused_and_each_reason_is_listed(self):
        """Granskning F15 och F18: en kull kan inte födas före sin far; varje skäl för sig, inte i ett stycke."""
        refused = self._refused(self._whole(father=self._young_buck().id), 422, "Unprocessable Entity")
        self.assertEqual(
            refused["errors"],
            [
                "Födelsedatum kan inte vara före faderns födelsedatum.",
                "Parningsdatum kan inte vara före faderns födelsedatum.",
            ],
        )
        self.assertEqual(db.Breeding.get_by_id(self.first.id).father_id, self.buck.id)

    def test_an_old_impossible_date_the_correction_does_not_touch_stays_a_warning(self):
        """§4: gamla datum sparas med varningar. Parningen före moderns födsel fanns förut; bara fadern ändras."""
        young = db.Breeding.create(breeding_herd_id=self.herds[0], birth_date=date(2024, 4, 20))
        doe = self._kit(young, "G1-2499", sex="female")
        db.Breeding.update(mother=doe, breed_date=date(2024, 4, 10)).where(db.Breeding.id == self.first.id).execute()
        plan = self._saved(self.rabbit, **self._whole(father=self.individuals[0].id))["plan"]
        self.assertIn("Parningsdatum kan inte vara före moderns födelsedatum.", plan["warnings"])
        self.assertEqual(db.Breeding.get_by_id(self.first.id).father_id, self.individuals[0].id)

    def test_a_date_or_mother_that_puts_two_litters_of_a_doe_within_26_days_is_refused(self):
        """Granskning R2: update_breeding varnar bara en genbanksansvarig; Hela kullen vägrar, som Fel kull."""
        near = self._litter(date(2025, 6, 1), 2, mother=self.doe, father=self.individuals[0])
        refused = self._refused(self._whole(mother=self.doe.id), 409, "near_other_litter")  # 22 days before it
        self.assertEqual(refused["litter"]["id"], near.id)
        self.assertIn(f"{self.individuals[0].number} som far", refused["detail"])
        # the doe's own litter, 52 days before the other, moved to 21 days before it; the year stays in order
        db.Breeding.update(mother=self.doe).where(db.Breeding.id == self.first.id).execute()
        db.Breeding.update(birth_date=date(2025, 7, 1)).where(db.Breeding.id == near.id).execute()
        refused = self._refused(self._whole(birth_date="2025-06-10"), 409, "near_other_litter")
        self.assertEqual(refused["litter"]["id"], near.id)

    def test_an_old_near_litter_the_correction_does_not_cause_stays_a_warning(self):
        """R2: en ny far gör inte kullarna närmare; varningen om den gamla kullen står kvar."""
        db.Breeding.update(mother=self.doe).where(db.Breeding.id == self.first.id).execute()
        self._litter(date(2025, 5, 20), 2, mother=self.doe, father=self.individuals[0])
        self._saved(self.rabbit, **self._whole(father=self.individuals[0].id))
        self.assertEqual(db.Breeding.get_by_id(self.first.id).father_id, self.individuals[0].id)

    def test_a_twin_litter_nothing_changed_and_the_other_genebank_are_refused(self):
        self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        twin = self._refused(self._whole(mother=self.doe.id, birth_date="2025-06-20"), 409, "twin")
        self.assertIn("Kull 2 har redan de föräldrarna och det datumet", twin["detail"])
        self._refused(self._whole(), 409, "nothing_changed")
        other = db.Individual.create(origin_herd=self.herds[2], number="M3-2011", sex="female")
        self.assertEqual(self._refused(self._whole(mother=other.id), 409, "Conflict")["code"], db.GENEBANK_MIXED_CODE)

    def test_a_reason_is_needed_when_a_rabbit_stands_in_a_herd_the_corrector_does_not_hold(self):
        plan = self._preview(self.rabbit, **self._whole(mother=self.doe.id))["plan"]
        self.assertTrue(plan["needs_reason"])
        body = self._whole(mother=self.doe.id, confirm=True, expected=plan["expected"])
        missing = self._post(self.rabbit, **body)
        self.assertEqual((missing.status_code, missing.get_json()["field"]), (400, "reason"))
        self.assertEqual(db.Breeding.get_by_id(self.first.id).mother_id, self.parents[0].id)

    def test_a_mother_changed_before_the_locks_answers_changed(self):
        """Granskning F12: modern som update_breeding låser är den som låstes först, annars 409 changed."""
        years = individual_correction.lock_herd_years

        def kullista_meanwhile(*args, **kwargs):
            db.Breeding.update(mother=self.doe).where(db.Breeding.id == self.first.id).execute()
            return years(*args, **kwargs)

        with mock.patch.object(individual_correction, "lock_herd_years", side_effect=kullista_meanwhile):
            refused = self._post(self.rabbit, confirm=False, **self._whole(father=self.individuals[0].id))
        self.assertEqual((refused.status_code, refused.get_json()["title"]), (409, "changed"), refused.get_json())

    def test_a_deadlock_answers_busy(self):
        """Granskning F12: PostgreSQL:s deadlock-svar blir 409 busy, inte 500."""
        try:  # as peewee hands it on: its OperationalError, psycopg2's error as the context
            with peewee.__exception_wrapper__:
                raise DeadlockDetected("deadlock detected")
        except OperationalError as wrapped:
            deadlock = wrapped
        with mock.patch.object(individual_correction, "_whole", side_effect=deadlock):
            refused = self._post(self.rabbit, confirm=False, **self._whole(mother=self.doe.id))
        self.assertEqual((refused.status_code, refused.get_json()["title"]), (409, "busy"))

    def test_the_preview_writes_nothing(self):
        before = self._counts()
        self._preview(self.rabbit, **self._whole(mother=self.doe.id, birth_date="2026-05-10"))
        self.assertEqual(self._counts(), before)
        self.assertEqual(db.Breeding.get_by_id(self.first.id).mother_id, self.parents[0].id)


class TestConcurrentFamily(FamilyTest):
    """T13: the correction holds a mother's litters; the other writer waits and reads the result."""

    def setUp(self):
        super().setUp()
        if not _USE_POSTGRES:
            self.skipTest("locks need PostgreSQL")

    def _race(self, first, second):
        """`first` (a correction) is held after its mothers' locks until `second` waits on one of them."""
        holding, results = threading.Event(), {}
        years = individual_correction.lock_herd_years

        def hold(*args, **kwargs):
            if threading.current_thread() is ahead and not holding.is_set():
                holding.set()
                self.assertTrue(until(lock_waiter, timeout=10), "the second writer never waited")
            return years(*args, **kwargs)

        def after():
            self.assertTrue(holding.wait(10))
            return second()

        ahead = in_thread(results, "first", first)
        with mock.patch.object(individual_correction, "lock_herd_years", side_effect=hold):
            done = run_all(ahead, in_thread(results, "second", after))
        self.assertTrue(done, "the writers hung")
        return results["first"], results["second"]

    def _correction(self, rabbit, body):
        plan = self._preview(rabbit, **body)["plan"]

        def save():
            response = self._post(rabbit, confirm=True, expected=plan["expected"], reason=REASON, **body)
            return response.status_code, response.get_json()

        return save

    def test_a_litter_created_by_the_correction_and_the_kullista_on_the_same_mother(self):
        """The kullista gives a litter the doe as mother 4 days after the litter the correction creates: refused."""
        other = db.Breeding.create(breeding_herd_id=self.herds[0], birth_date=date(2025, 8, 5), father=self.buck)
        owner = self._client("owner")

        def kullista():
            response = owner.patch("/api/breeding", json={"id": other.id, "mother": self.doe.number})
            return response.get_json()

        body = self._family(self.doe, self.buck, "2025-08-01", litter_size=2, position=1)
        corrected, listed = self._race(self._correction(self.rabbit, body), kullista)
        self.assertEqual(corrected[0], 200, corrected)
        self.assertIn("Honan har en kull som föddes 2025-08-01", listed.get("message", ""), listed)
        self.assertIsNone(db.Breeding.get_by_id(other.id).mother_id)
        self.assertEqual(self._number(self.rabbit), "G1-2521")

    def test_two_litters_swap_mothers_without_a_deadlock(self):
        second = self._litter(date(2025, 6, 20), 2, mother=self.doe, father=self.buck)
        kit = self._kit(second, "G1-2521")
        to_doe = self._correction(self.rabbit, {"kind": "parents", "mother": self.doe.id})
        to_first = self._correction(kit, {"kind": "parents", "mother": self.parents[0].id})
        one, two = self._race(to_doe, to_first)
        self.assertEqual((one[0], two[0]), (200, 200), (one, two))
        mothers = (db.Breeding.get_by_id(self.first.id).mother_id, db.Breeding.get_by_id(second.id).mother_id)
        self.assertEqual(mothers, (self.doe.id, self.parents[0].id))

    def test_a_parent_correction_and_ratta_registreringen_on_the_same_inbox_item(self):
        """The correction takes the rabbit's inbox item first; Rätta registreringen waits and finds it corrected."""
        rabbit = self._register(**self._body(birth_date="2025-09-01", paper_number="G1-2521"))
        self.assertTrue(db.InboxItem.select().where(db.InboxItem.ref_id == rabbit.id).exists())
        owner = self._client("owner")
        shown = self._status(rabbit, owner).get_json()["values"]

        def ratta():
            body = {"shown": shown, "values": {**shown, "sex": "male"}}
            response = owner.post(f"/api/v2/individual/{rabbit.id}/correct-registration", json=body)
            return response.status_code, response.get_json()

        corrected, registration = self._race(
            self._correction(rabbit, {"kind": "parents", "mother": self.doe.id}), ratta
        )
        self.assertEqual(corrected[0], 200, corrected)
        self.assertEqual((registration[0], registration[1]["title"]), (409, "corrected"), registration)
        self.assertEqual(db.Individual.get_by_id(rabbit.id).breeding.mother_id, self.doe.id)
