"""#939: "Jag skickar intyget med post" is a case of its own in the genebank's queue."""

import utils.database as db
from tests.test_renumber_explanation import ExplanationTest


class TestPostedCertificate(ExplanationTest):
    def _tell(self, **body):
        body = {"herd": "G1", "birth_date": "2025-04-12", "mother": self.mother.id, "father": self.father.id, **body}
        return self.client.post("/api/v2/individual/hjalp", json=body)

    def test_the_notice_is_titled_and_counted_apart_from_the_questions(self):
        db.User.update(email="agare@example.com").where(db.User.id == self.owner.id).execute()
        for _ in range(5):
            self.assertEqual(self._tell().status_code, 200)
        response = self._tell(post=True, text="Individnummer på pappret: G1-2511\nIntygsnummer: 23999")
        self.assertEqual(response.status_code, 200, response.get_json())
        item = db.InboxItem.get_by_id(response.get_json()["id"])
        self.assertEqual(item.kind, "meddelande")
        self.assertEqual(item.events.get().detail["subject"], "Intyg kommer med post")
        self.assertTrue(item.message.startswith("Registrering i G1, intyg med post: "), item.message)
        self.assertIn("23999", item.message)
        self.assertEqual(self._tell(post=True).status_code, 422)  # which certificate must be said
