"""
#787: a new rabbit whose certificate has the wrong number, or counts other than its litter's. It is saved with
Stamboken's, and the certificate waits for a corrected one, as for a wrong parent (#870; Jonas 2027-01-01).

isort:skip_file
"""

from datetime import date

import utils.database as db
import utils.inbox as inbox

from tests.test_inbox_reconcile import TYPED
from tests.test_inbox_skiljer import NewRabbitCase

OURS, PAPERS = "G9001-2511", "G9001-2521"
CHOSEN = {"resolution": {"expected_number": OURS, "choice": "use_stamboken_number"}}
RIGHT = {k: TYPED[k] for k in ("mother", "father", "birth_date", "morfar", "mormor", "farfar", "farmor")}


class TestWrongNumberOrCount(NewRabbitCase):
    def setUp(self):
        super().setUp()
        self.kull = self.litter(
            "G9001", TYPED["mother"], TYPED["father"], date.fromisoformat(TYPED["birth_date"]), [], size=5
        )[0]
        self.body["litter_size6w"] = 5

    def save(self, **extra):
        return self.post(f"{self.path}/spara", **{**self.body, "compared": self.compared_as(), **extra})

    def compared_as(self, **typed):
        return {**RIGHT, "litter_size": "5", "litter_size6w": "5", **typed}

    def count(self, key, paper, stamboken, **extra):
        """The save of a paper with another count, where Stamboken's was chosen."""
        said = {"compared": self.compared_as(**{key: str(paper)}), "registry_kept": {key: str(stamboken)}}
        return self.save(**{key: paper}, **said, **extra)

    def assert_waits(self, resp, says):
        """The rabbit is saved without the certificate, which the case waits for."""
        self.assertEqual(resp.status_code, 201, resp.get_json())
        rabbit = self.born()
        self.assertIsNone(rabbit.certificate)
        self.assertEqual(self.warning(rabbit), "vantar")
        waits = resp.get_json()["document"]["paper_waits"]
        self.assertEqual((waits["says"], waits["settled"]), (says, False))
        self.assertEqual(inbox.wrong_before(rabbit), set(says))
        self.assertEqual(waits["on_paper"]["paper_certificate"], self.body["paper_certificate"])
        return rabbit, waits

    def assert_unsaved(self, resp, status, detail):
        self.assertEqual((resp.status_code, resp.get_json()["detail"]), (status, detail))
        self.assertIsNone(self.born())
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual_id)

    def test_a_wrong_number_waits_for_a_corrected_certificate(self):
        rabbit, waits = self.assert_waits(self.save(paper_number=PAPERS, **CHOSEN), {"paper_number": PAPERS})
        self.assertEqual((rabbit.number, waits["rows"]["paper_number"]["registry"]), (OURS, OURS))
        # the corrected one has Stamboken's number, and ends the wait
        _, path = self.new_photo()
        paper = {**self.paper_of(rabbit), "compared": {}}
        still = self.post(f"{path}/spara", **{**paper, "paper_number": PAPERS})
        self.assertEqual(still.status_code, 409, still.get_json())
        resp = self.post(f"{path}/spara", **paper)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.born().certificate, self.body["paper_certificate"])
        self.assertIsNone(self.shown().get("paper_waits"))

    def test_the_number_is_right_when_the_rabbit_gets_the_papers(self):
        resp = self.save(**CHOSEN)  # asked about something else than the number, as a litter born near this one
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.assertEqual(self.born().certificate, self.body["paper_certificate"])
        self.assertEqual(self.warning_of(), None)

    def warning_of(self):
        return self.client.get(f"/api/v2/individual/{OURS}").get_json()["paper_certificate_warning"]

    def test_a_number_that_fits_by_now_is_not_saved_as_wrong(self):
        chosen = {"expected_number": "G9001-2512", "choice": "use_stamboken_number"}
        self.assert_unsaved(
            self.save(resolution=chosen), 409, "Stamboken har ändrats för Individnummer sedan du valde. Ladda om sidan."
        )

    def assert_count_waits(self, key, paper):
        rabbit, _ = self.assert_waits(self.count(key, paper, 5, paper_wrong=[key]), {key: str(paper)})
        litter = db.Breeding.get_by_id(self.kull.id)
        self.assertEqual((rabbit.breeding_id, litter.litter_size, litter.litter_size6w), (self.kull.id, 5, 5))

    def test_a_wrong_count_born_waits_for_a_corrected_certificate(self):
        self.assert_count_waits("litter_size", 6)

    def test_a_wrong_count_alive_waits_for_a_corrected_certificate(self):
        self.assert_count_waits("litter_size6w", 4)

    def test_a_misread_count_waits_for_nothing(self):
        resp = self.count("litter_size6w", 4, 5)
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.assertEqual(self.born().certificate, self.body["paper_certificate"])
        self.assertEqual(db.Breeding.get_by_id(self.kull.id).litter_size6w, 5)

    def test_a_count_nobody_answered_for_is_refused_as_before(self):
        resp = self.save(litter_size6w=4, compared=self.compared_as(litter_size6w="4"))
        self.assert_unsaved(resp, 400, "Kullen har 5 levande efter 6 veckor i Stamboken.")

    def test_a_count_changed_since_is_refused(self):
        db.Breeding.update(litter_size6w=3).where(db.Breeding.id == self.kull.id).execute()
        resp = self.count("litter_size6w", 4, 5, paper_wrong=["litter_size6w"])
        self.assert_unsaved(
            resp, 409, "Stamboken har ändrats för Levande efter 6 veckor sedan du valde. Ladda om sidan."
        )

    def test_a_preliminary_count_is_the_papers_to_confirm(self):
        db.Breeding.update(litter_size6w_preliminary=True).where(db.Breeding.id == self.kull.id).execute()
        resp = self.count("litter_size6w", 4, 5, paper_wrong=["litter_size6w"])
        self.assertEqual(resp.status_code, 409, resp.get_json())  # nothing in Stamboken to let stand
        self.assertEqual(self.save(litter_size6w=4).status_code, 201)
        self.assertEqual(db.Breeding.get_by_id(self.kull.id).litter_size6w, 4)

    def test_the_preview_says_that_the_certificate_waits(self):
        said = {"compared": self.compared_as(litter_size6w="4"), "registry_kept": {"litter_size6w": "5"}}
        body = {**self.body, **CHOSEN, **said, "paper_number": PAPERS, "litter_size6w": 4}
        plan = self.post(f"{self.path}/provspara", **body, paper_wrong=["litter_size6w"]).get_json()["plan"]
        self.assertEqual(plan[0], f"Kaninen registreras som {OURS}. Intyget läggs in när det är rättat.")
        for line in (
            f"Individnummer markeras som fel på intyget: där står {PAPERS}. Stamboken ändras inte.",
            "Levande efter 6 veckor markeras som fel på intyget: där står 4. Stamboken ändras inte.",
            "Kullen har sedan 5 födda och 5 levande efter 6 veckor.",
        ):
            self.assertIn(line, plan)
        self.assertIsNone(self.born())
