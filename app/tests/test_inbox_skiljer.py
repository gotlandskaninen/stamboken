"""
#617: a paper certificate saved on a rabbit in Stamboken says which differing rows the handler let the registry stand
for (`compared` + `registry_kept`); a differing row not kept is a 409, from …/spara and from the sale request.
"""

from datetime import date

import utils.database as db
import utils.inbox as inbox

from tests.test_inbox_reconcile import ReconcileTest

PAPER = {
    "action": "pappersintyg",
    "individual": "G9001-2411",
    "paper_number": "G9001-2411",
    "paper_certificate": "620801",
}
WRONG = {"farfar": "G9004-2011"}  # the registry has G9003-2011
RIGHT = {"farfar": "G9003-2011"}


class TestSave(ReconcileTest):
    def setUp(self):
        super().setUp()
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), [("G9001-2411", "female", "Elsa")])
        inbox.take(self.queue_item, self.manager, over=False)

    def save(self, **extra):
        return self.post(f"/{self.queue_item.id}/dokument/{self.document.id}/spara", **PAPER, **extra)

    def sparad(self):
        return db.InboxEvent.get(db.InboxEvent.kind == "sparad", db.InboxEvent.item == self.queue_item.id).detail

    def test_a_differing_row_not_kept_is_refused_and_nothing_is_saved(self):
        resp = self.save(compared=WRONG, registry_kept=[])
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertEqual(
            resp.get_json()["detail"],
            "Raden Farfar skiljer från Stamboken. Välj vad som gäller, eller fråga uppfödaren.",
        )
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual)

    def test_a_kept_row_saves_and_is_recorded(self):
        resp = self.save(compared=WRONG, registry_kept=["farfar"])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.sparad()["registry_kept"], ["farfar"])

    def test_a_body_without_compared_saves_as_before(self):
        resp = self.save()
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertNotIn("registry_kept", self.sparad())

    def test_an_unknown_kept_key_or_a_bad_compared_is_a_400(self):
        for extra in (
            {"compared": WRONG, "registry_kept": ["nope"]},
            {"compared": WRONG, "registry_kept": "farfar"},
            {"compared": {"nope": "x"}},
            {"compared": {"farfar": 5}},
            {"compared": {"paper_number": "x"}},
        ):
            with self.subTest(extra):
                self.assertEqual(self.save(**extra).status_code, 400)

    def test_compared_matching_the_registry_saves_without_the_field(self):
        resp = self.save(compared=RIGHT, registry_kept=["farfar"])  # kept but nothing differs: not recorded
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertNotIn("registry_kept", self.sparad())
