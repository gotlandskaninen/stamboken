"""#484 step 5: the wrong litter, the whole litter, and the new app's other ways closed to them (§6).

isort:skip_file
"""

import os
from datetime import date

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.database as db  # noqa: E402
from utils.data_access import NUMBER_BY_CORRECTION, PARENTS_BY_CORRECTION  # noqa: E402
from utils.individual_commands import (  # noqa: E402
    MOVE_AFTER_DEATH,
    MOVE_ALIVE_6W,
    MOVE_FULL,
    MOVE_UNNUMBERED,
    IndividualRefused,
    MoveToLitter,
    execute,
)

from tests.ht_helpers import ht_row  # noqa: E402
from tests.test_individual_correction import CorrectionTest  # noqa: E402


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
        self._refused(target, MOVE_FULL.format(born=2, kits=2))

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
        self.assertEqual(str(refused.exception), MOVE_FULL.format(born=9, kits=9))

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

    def test_the_old_apps_move_gets_the_same_refusal(self):
        db.Individual.update(death_date=date(2025, 6, 1)).where(db.Individual.id == self.rabbit.id).execute()
        target = self._target()
        response = self.manager_client.patch(
            "/api/individual", json={"id": self.rabbit.id, "number": "G1-2511", "herd": "G1", "breeding": target.id}
        )
        text = MOVE_AFTER_DEATH.format(born="20 juni 2025", death="1 juni 2025")
        self.assertEqual(response.get_json(), {"status": "error", "message": text})
        self.assertEqual(db.Individual.get_by_id(self.rabbit.id).breeding_id, self.source.id)
