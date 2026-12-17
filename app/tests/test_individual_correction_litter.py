"""#484 step 5: the wrong litter, the whole litter, and the new app's other ways closed to them (§6).

isort:skip_file
"""

import os
from datetime import date

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.database as db  # noqa: E402
from utils.data_access import NUMBER_BY_CORRECTION, PARENTS_BY_CORRECTION  # noqa: E402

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
