"""
#617: a paper certificate saved on a rabbit in Stamboken says which differing rows the handler let the registry stand
for (`compared` + `registry_kept`); a differing row not kept is a 409, from …/spara and from the sale request.
"""

from datetime import date
from unittest import mock

import utils.database as db
import utils.inbox as inbox
import utils.inbox_reconcile as inbox_reconcile
from utils.inbox_proposal import build_proposal

from tests.ht_helpers import ht_row
from tests.test_inbox_proposal import ancestor, reading
from tests.test_inbox_reconcile import TYPED, ReconcileTest

PAPER = {
    "action": "pappersintyg",
    "individual": "G9001-2411",
    "paper_number": "G9001-2411",
    "paper_certificate": "620801",
}
WRONG = {"farfar": "G9004-2011"}  # the registry has G9003-2011
RIGHT = {"farfar": "G9003-2011"}
KEPT = {"farfar": "G9003-2011"}  # the registry value the handler saw


class TestSave(ReconcileTest):
    def setUp(self):
        super().setUp()
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), [("G9001-2411", "female", "Elsa")])
        inbox.take(self.queue_item, self.manager, over=False)

    def rabbit_id(self):
        return db.Individual.get(db.Individual.number == "G9001-2411").id

    def save(self, **extra):
        extra = {"compared_rabbit": self.rabbit_id(), **extra}
        return self.post(f"/{self.queue_item.id}/dokument/{self.document.id}/spara", **PAPER, **extra)

    def sparad(self):
        return db.InboxEvent.get(db.InboxEvent.kind == "sparad", db.InboxEvent.item == self.queue_item.id).detail

    def test_a_differing_row_not_kept_is_refused_and_nothing_is_saved(self):
        resp = self.save(compared=WRONG, registry_kept={})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertEqual(
            resp.get_json()["detail"],
            "Raden Farfar skiljer från Stamboken. Välj vad som gäller, eller fråga uppfödaren.",
        )
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual)

    def test_a_kept_row_saves_and_is_recorded(self):
        resp = self.save(compared=WRONG, registry_kept=KEPT)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.sparad()["registry_kept"], ["farfar"])

    def test_a_voided_grandparent_with_the_papers_number_stops_nothing(self):
        # #829: the form has nothing to ask, so nothing is kept
        db.Individual.update(voided=True).where(db.Individual.number == "G9003-2011").execute()
        self.assertEqual(self.save(compared=WRONG, registry_kept={}).status_code, 409)
        resp = self.save(compared=RIGHT, registry_kept={})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertNotIn("registry_kept", self.sparad())

    def test_an_answer_for_another_rabbit_is_refused(self):
        # Codex 2026-12-29: the number has passed to a rabbit with the same farfar since the table was compared
        for seen in (self.father.id, None, str(self.rabbit_id())):
            with self.subTest(seen=seen):
                resp = self.save(compared=WRONG, registry_kept=KEPT, paper_wrong=["farfar"], compared_rabbit=seen)
                self.assertEqual(resp.status_code, 409, resp.get_json())
                self.assertIn("är en annan kanin än den du jämförde med", resp.get_json()["detail"])
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual)
        resp = self.save(registry_kept=KEPT, compared_rabbit=self.father.id)  # an older body, without `compared`
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def test_a_paper_said_to_be_wrong_is_recorded_with_what_it_says(self):
        resp = self.save(compared=WRONG, registry_kept=KEPT, paper_wrong=["farfar"])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.sparad()["paper_wrong"], {"farfar": WRONG["farfar"]})

    def test_a_paper_said_to_be_wrong_is_never_marked_as_checked(self):
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        for wrong, status in ((["farfar"], 409), ([], 200)):  # saved again without it, the latest save counts
            with self.subTest(wrong=wrong):
                fresh = db.InboxDocument.update(individual=None, done_at=None, herd_tracking_id=None)
                fresh.where(db.InboxDocument.id == self.document.id).execute()
                saved = self.save(compared=WRONG, registry_kept=KEPT, paper_wrong=wrong)
                self.assertEqual(saved.status_code, 200, saved.get_json())
                self.assertIs(saved.get_json()["document"]["paper_wrong"], bool(wrong))
                # the sale is registered before the masking, and says nothing of the paper
                document = db.InboxDocument.get_by_id(self.document.id)
                row = db.HerdTracking.select().order_by(db.HerdTracking.id.desc()).first()
                inbox.transferred(inbox.lock_item(self.queue_item.id), document, self.manager, document.individual, row)
                path = f"/{self.queue_item.id}/dokument/{self.document.id}/maskning"
                with mock.patch.object(inbox, "make_copy"):  # the photo has no file here
                    resp = self.post(path, rotation=0, mask_rects=rects, matches_registry=True)
                self.assertEqual(resp.status_code, status, resp.get_json())
                self.assertEqual(db.InboxDocument.get_by_id(self.document.id).verified_at is None, bool(wrong))
                if wrong:  # without the tick the masking goes on
                    with mock.patch.object(inbox, "make_copy"):
                        self.assertEqual(self.post(path, rotation=0, mask_rects=rects).status_code, 200)

    def test_a_kept_row_alone_says_nothing_of_the_paper(self):
        self.assertEqual(self.save(compared=WRONG, registry_kept=KEPT).status_code, 200)
        self.assertNotIn("paper_wrong", self.sparad())

    def test_paper_wrong_is_only_for_kept_rows(self):
        resp = self.save(registry_kept=5, paper_wrong=["farfar"])  # no `compared`: still a 400, never a 500
        self.assertNotEqual(resp.status_code, 500, resp.get_json())
        for wrong in ("farfar", ["name"], [5], {"farfar": "x"}):
            with self.subTest(wrong):
                resp = self.save(compared=WRONG, registry_kept=KEPT, paper_wrong=wrong)
                self.assertEqual(resp.status_code, 400, resp.get_json())

    def test_a_body_without_compared_saves_as_before(self):
        resp = self.save()
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertNotIn("registry_kept", self.sparad())

    def test_an_unknown_kept_key_or_a_bad_compared_is_a_400(self):
        for extra in (
            {"compared": WRONG, "registry_kept": {"nope": "x"}},
            {"compared": WRONG, "registry_kept": ["farfar"]},
            {"compared": {"nope": "x"}},
            {"compared": {"farfar": 5}},
            {"compared": {"paper_number": "x"}},
        ):
            with self.subTest(extra):
                self.assertEqual(self.save(**extra).status_code, 400)

    def test_compared_matching_the_registry_saves_without_the_field(self):
        resp = self.save(compared=RIGHT, registry_kept=KEPT)  # kept but nothing differs: not recorded
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertNotIn("registry_kept", self.sparad())

    def test_a_choice_made_on_an_old_registry_value_is_refused(self):
        resp = self.save(compared=WRONG, registry_kept={"farfar": "G9003-1999"})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertEqual(resp.get_json()["detail"], "Stamboken har ändrats för Farfar sedan du valde. Ladda om sidan.")
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual)

    def test_a_kept_row_whose_registry_value_changed_is_refused_also_when_it_no_longer_differs(self):
        # Codex 2026-12-19: a count made preliminary since compares with nothing, but the handler kept another value
        resp = self.save(compared=RIGHT, registry_kept={"farfar": "G9003-1999"})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual)

    def test_a_kept_born_count_does_not_stop_the_save(self):
        # a first certificate on a litter with a born count and no count at six weeks: the paper's 3 differs from 1
        db.Individual.update(certificate=None).where(db.Individual.number == "G9001-2411").execute()
        litter = db.Individual.get(db.Individual.number == "G9001-2411").breeding_id
        db.Breeding.update(litter_size6w=None).where(db.Breeding.id == litter).execute()
        body = {"litter_size": 3, "litter_size6w": 1}
        refused = self.save(**body, compared={"litter_size": "3"}, registry_kept={})
        self.assertEqual(refused.status_code, 409, refused.get_json())
        saved = self.save(**body, compared={"litter_size": "3"}, registry_kept={"litter_size": 1})
        self.assertEqual(saved.status_code, 200, saved.get_json())
        self.assertEqual(db.Breeding.get_by_id(litter).litter_size, 1)

    def test_each_row_has_its_own_answer(self):
        """#809: the paper is right about the name and wrong about the birth date, in the same save."""
        rabbit = db.Individual.get(db.Individual.number == "G9001-2411")
        body = {
            **PAPER,
            "compared": {"name": "Fårö Elsa", "birth_date": "2021-01-01", "sex": "male", "farfar": "G9004-2011"},
            "registry_changed": {"name": "Elsa", "rabbit": rabbit.id},
            "registry_kept": {"birth_date": "2024-04-20", "sex": "female", **KEPT},
            "paper_wrong": ["birth_date", "sex"],
            "compared_rabbit": rabbit.id,
        }
        path = f"/{self.queue_item.id}/dokument/{self.document.id}"
        trial = self.post(f"{path}/provspara", **body)
        self.assertEqual(trial.status_code, 200, trial.get_json())
        plan = trial.get_json()["plan"]
        for line in (
            "Namnet ändras från Elsa till Fårö Elsa.",
            "Födelsedatum markeras som fel på intyget: där står 2021-01-01. Stamboken ändras inte.",
            "Kön markeras som fel på intyget: där står hane. Stamboken ändras inte.",
        ):
            self.assertIn(line, plan)
        self.assertNotIn("Farfar", " ".join(plan))  # kept, and nothing said of the paper
        resp = self.post(f"{path}/spara", **body)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        rabbit = db.Individual.get_by_id(rabbit.id)
        self.assertEqual((rabbit.name, rabbit.sex, rabbit.certificate), ("Fårö Elsa", "female", "620801"))
        self.assertEqual(rabbit.breeding.birth_date, date(2024, 4, 20))
        saved = self.sparad()
        self.assertEqual(saved["name_to"], "Fårö Elsa")
        self.assertEqual(saved["registry_kept"], ["sex", "birth_date", "farfar"])
        self.assertEqual(saved["paper_wrong"], {"sex": "male", "birth_date": "2021-01-01"})


class TestNewRabbit(ReconcileTest):
    """#809: a new rabbit whose father is in Stamboken, but not with the farfar the certificate names."""

    def setUp(self):
        super().setUp()
        inbox.take(self.queue_item, self.manager, over=False)
        self.path = f"/{self.queue_item.id}/dokument/{self.document.id}"
        own = {k: v for k, v in TYPED.items() if k not in ("morfar", "mormor", "farfar", "farmor")}
        self.body = {**own, "action": "ny_kanin", "litter_size": 5, "litter_size6w": 4}
        rows = ("mother", "father", "birth_date", "morfar", "mormor", "farfar", "farmor")
        self.compared = {**{k: TYPED[k] for k in rows}, **WRONG}

    def born(self):
        return db.Individual.get_or_none(db.Individual.number == TYPED["paper_number"])

    def test_the_farfar_needs_an_answer(self):
        for verb in ("provspara", "spara"):
            resp = self.post(f"{self.path}/{verb}", **self.body, compared=self.compared, registry_kept={})
            self.assertIn("Raden Farfar skiljer från Stamboken.", str(resp.get_json()))
        self.assertEqual(resp.status_code, 409)
        self.assertIsNone(self.born())

    def test_an_answer_without_what_it_was_compared_with_is_refused(self):  # #832, Codex 2026-12-30
        answer = {"registry_kept": KEPT, "paper_wrong": ["farfar"]}
        for extra in ({}, {"compared": None}):
            with self.subTest(extra):
                trial = self.post(f"{self.path}/provspara", **self.body, **answer, **extra)
                self.assertIn("paper_wrong kräver compared.", str(trial.get_json()))
                resp = self.post(f"{self.path}/spara", **self.body, **answer, **extra)
                self.assertEqual(resp.status_code, 400, resp.get_json())
                self.assertIsNone(self.born())
        # an older page sends neither
        self.assertEqual(self.post(f"{self.path}/spara", **self.body).status_code, 201)

    def test_a_farfar_one_digit_off_and_emptied_still_needs_an_answer(self):  # #832, Codex 2026-12-30
        raw = reading(farfar=ancestor("G9013", "20 11"))
        proposal = build_proposal(raw, self.genebanks[0].id)
        self.assertEqual(proposal["fields"]["farfar"]["source"], "härlett")
        self.document.proposal = proposal
        self.document.save()
        emptied = {**self.compared, "farfar": ""}
        for compared in (emptied, {}):
            for answer, status, text in (
                ({"registry_kept": {}}, 409, "Raden Farfar skiljer från Stamboken."),
                ({"registry_kept": KEPT, "paper_wrong": ["farfar"]}, 400, "Skriv vad som står på intyget för Farfar"),
            ):
                with self.subTest(compared=compared, answer=answer):
                    resp = self.post(f"{self.path}/spara", **self.body, compared=compared, **answer)
                    self.assertEqual(resp.status_code, status, resp.get_json())
                    self.assertIn(text, resp.get_json()["detail"])
                    self.assertIsNone(self.born())
        # the photo was misread: as before
        resp = self.post(f"{self.path}/spara", **self.body, compared=emptied, registry_kept=KEPT)
        self.assertEqual(resp.status_code, 201, resp.get_json())

    def test_a_row_said_to_be_wrong_needs_what_the_paper_says(self):  # #832, Codex 2026-12-30
        # nothing was read that differs, so only the answer says that the paper is wrong
        for compared in ({}, {**self.compared, "farfar": " "}):
            with self.subTest(compared):
                answer = {"registry_kept": KEPT, "paper_wrong": ["farfar"]}
                resp = self.post(f"{self.path}/spara", **self.body, compared=compared, **answer)
                self.assertEqual(resp.status_code, 400, resp.get_json())
                self.assertIn("Skriv vad som står på intyget för Farfar", resp.get_json()["detail"])
                self.assertIsNone(self.born())

    def test_the_parents_are_those_the_rabbit_is_registered_with(self):
        # Codex 2026-12-29: `compared` may leave them out, but then the grandparents were held against no one
        part = {**WRONG}
        resp = self.post(f"{self.path}/spara", **self.body, compared=part, registry_kept={})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("Raden Farfar skiljer från Stamboken.", resp.get_json()["detail"])
        other = {**self.compared, "father": "G9001-2411"}
        resp = self.post(f"{self.path}/spara", **self.body, compared=other, registry_kept=KEPT)
        self.assertEqual(resp.status_code, 400, resp.get_json())
        self.assertIn("Far i compared är en annan", resp.get_json()["detail"])
        self.assertIsNone(self.born())
        # the same number written another way is the same father
        same = {**self.compared, "father": TYPED["father"].lower().replace("-", " ")}
        resp = self.post(f"{self.path}/spara", **self.body, compared=same, registry_kept=KEPT)
        self.assertEqual(resp.status_code, 201, resp.get_json())

    def test_the_parents_of_a_chosen_litter_are_compared_too(self):
        litter = db.Breeding.create(
            breeding_herd_id=self.h["G9001"],
            mother=db.Individual.get(db.Individual.number == TYPED["mother"]),
            father=self.father,
            birth_date=date(2024, 4, 20),
        )
        body = {k: v for k, v in self.body.items() if k not in ("mother", "father", "birth_date")}

        def save(**extra):
            compared = {**WRONG, **extra}
            resp = self.post(f"{self.path}/spara", **body, breeding_id=litter.id, compared=compared, registry_kept={})
            return resp.status_code, resp.get_json()["detail"]

        for extra, status, text in (({}, 409, "Raden Farfar"), ({"father": "G9001-2411"}, 400, "Far i compared")):
            with self.subTest(extra=extra):
                answer = save(**extra)
                self.assertEqual(answer[0], status, answer)
                self.assertIn(text, answer[1])
        # a father the handler may not read answers as none: the right guess says no more than a wrong one
        ht_row(
            "TRANSFER",
            from_herd=self.h["G9003"],
            herd=None,
            individual=self.father,
            herd_tracking_date=date(2025, 1, 10),
        )
        hidden = save(father=self.father.number)
        self.assertEqual(hidden[0], 400, hidden)
        self.assertEqual(save(father="G9001-2411"), hidden)
        db.Breeding.update(father=None).where(db.Breeding.id == litter.id).execute()
        self.assertEqual(save(father=self.father.number), hidden)

    def test_the_same_parent_is_the_same_however_it_is_written(self):
        same = inbox_reconcile.with_registered_parents
        for typed, number in (("gx1 1811", "GX1-1811"), ("9001 - 2211", "G9001-2211"), ("g9001–2211", "G9001-2211")):
            with self.subTest(typed):
                compared = same({"mother": typed}, {"mother": number}, self.queue_item.genebank_id, self.manager)
                self.assertEqual(compared["mother"], number)

    def test_a_wrong_paper_registers_no_rabbit(self):  # #832
        answers = {"compared": self.compared, "registry_kept": KEPT, "paper_wrong": ["farfar"]}
        why = "Intyget är fel för Farfar. En ny kanin sparas först när ett rättat intyg har kommit in."
        trial = self.post(f"{self.path}/provspara", **self.body, **answers).get_json()
        self.assertEqual((trial["plan"], trial["refused"]), ([], True))
        self.assertIn(why, trial["problem"]["detail"])
        resp = self.post(f"{self.path}/spara", **self.body, **answers)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn(why, resp.get_json()["detail"])
        self.assertIsNone(self.born())
        self.assertFalse(db.InboxEvent.select().where(db.InboxEvent.kind == "sparad").exists())

    def test_each_wrong_grandparent_stops_a_new_rabbit(self):  # #832
        for row in ("farfar", "farmor", "morfar", "mormor"):
            with self.subTest(row=row):
                compared = {**self.compared, "farfar": TYPED["farfar"], row: "G9002-2011"}
                answers = {"compared": compared, "registry_kept": {row: TYPED[row]}, "paper_wrong": [row]}
                resp = self.post(f"{self.path}/spara", **self.body, **answers)
                self.assertEqual(resp.status_code, 409, resp.get_json())
                self.assertIn("ett rättat intyg och ett nytt foto", resp.get_json()["detail"])
        self.assertIsNone(self.born())

    def test_a_misread_photo_registers_the_rabbit(self):
        resp = self.post(f"{self.path}/spara", **self.body, compared=self.compared, registry_kept=KEPT)
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.assertEqual(self.born().breeding.father.breeding.father.number, "G9003-2011")
        event = db.InboxEvent.get(db.InboxEvent.kind == "sparad", db.InboxEvent.item == self.queue_item.id).detail
        self.assertEqual(event["registry_kept"], ["farfar"])
        self.assertNotIn("paper_wrong", event)

    def test_an_answer_that_no_longer_differs_stops_nothing(self):  # #832: Stamboken was corrected since
        compared = {**self.compared, "farfar": TYPED["farfar"]}
        answers = {"compared": compared, "registry_kept": KEPT, "paper_wrong": ["farfar"]}
        resp = self.post(f"{self.path}/spara", **self.body, **answers)
        self.assertEqual(resp.status_code, 201, resp.get_json())

    def read_as(self, farfar, into="proposal"):
        """The document's proposal, from a photo with the certificate TYPED but for its farfar."""
        boxes = {"mor": "mother", "far": "father", "morfar": "morfar", "mormor": "mormor", "farmor": "farmor"}
        raw = {key: ancestor(*TYPED[row].split("-")) for key, row in boxes.items()}
        raw |= {"farfar": farfar, "genbanksnr": "G9001", "ar_kull_individ": "2411"}
        proposal = build_proposal(raw, self.queue_item.genebank_id, typed=into != "proposal")
        db.InboxDocument.update({into: proposal}).where(db.InboxDocument.id == self.document.id).execute()
        return proposal["fields"]

    def test_an_empty_box_does_not_pass_a_known_difference(self):
        # read with a space in it: one number, as the proposal parses it
        field = self.read_as(ancestor("G9004", "20 11"))["farfar"]
        self.assertEqual((field["source"], field["number"]), ("avviker", "G9004-2011"))
        empty = {**self.compared, "farfar": ""}
        for column in ("proposal", "transcription_proposal"):
            with self.subTest(column=column):
                other = {"proposal": "transcription_proposal"}.get(column, "proposal")
                db.InboxDocument.update({other: None}).where(db.InboxDocument.id == self.document.id).execute()
                self.read_as(ancestor("G9004", "20 11"), into=column)
                resp = self.post(f"{self.path}/spara", **self.body, compared=empty, registry_kept={})
                self.assertEqual(resp.status_code, 409, resp.get_json())
                self.assertIn("Raden Farfar skiljer från Stamboken.", resp.get_json()["detail"])
        self.assertIsNone(self.born())
        # what the paper says is not known: it cannot be marked as wrong, only as misread
        answers = {"compared": empty, "registry_kept": KEPT}
        resp = self.post(f"{self.path}/spara", **self.body, **answers, paper_wrong=["farfar"])
        self.assertEqual(resp.status_code, 400, resp.get_json())
        resp = self.post(f"{self.path}/spara", **self.body, **answers)
        self.assertEqual(resp.status_code, 201, resp.get_json())

    def test_the_senders_known_difference_is_the_one_the_page_shows(self):
        # stored before the page's `number`, and before farfar's own change: worked out anew, as the page has it (#790)
        self.read_as(ancestor("G9004", "20 11"), into="transcription_proposal")
        document = db.InboxDocument.get_by_id(self.document.id)
        stale = {"fields": {"farfar": {"value": "G9003-2011", "source": "läst", "read": "G9003-2011"}}, "checks": []}
        boxes = {"mor": "mother", "far": "father", "morfar": "morfar", "mormor": "mormor", "farmor": "farmor"}
        document.transcription = {key: ancestor(*TYPED[row].split("-")) for key, row in boxes.items()} | {
            "farfar": ancestor("G9004", "2011")
        }
        document.transcription_proposal = stale
        document.save()
        for row, status in (("farfar", 409), ("farmor", 409)):
            with self.subTest(row=row):  # farmor is as Stamboken has her: only farfar is asked about
                empty = {**self.compared, "farfar": "", row: ""}
                resp = self.post(f"{self.path}/spara", **self.body, compared=empty, registry_kept={})
                self.assertEqual(resp.status_code, status, resp.get_json())
                self.assertIn("Raden Farfar skiljer från Stamboken.", resp.get_json()["detail"])

    def test_a_number_read_with_a_guessed_letter_or_digit_has_no_number(self):
        for herd, rest in (("M9004", "2011"), ("G9OO4", "2011"), ("G9004", "2O11")):
            with self.subTest(herd=herd, rest=rest):
                self.assertNotIn("number", self.read_as(ancestor(herd, rest))["farfar"])

    def test_a_grandparent_with_no_page_to_link_to_is_asked_about_too(self):
        # the father is filled in, so the save would otherwise pass over what the photo is known to say
        db.Individual.update(voided=True).where(db.Individual.number == "G9003-2011").execute()
        rows = self.post(f"{self.path}/avstamning", mode="ny_kanin", **self.compared).get_json()["rows"]
        self.assertNotIn("link", rows["farfar"])
        self.assertTrue(rows["farfar"]["known"])
        resp = self.post(f"{self.path}/spara", **self.body, compared=self.compared, registry_kept={})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("Raden Farfar skiljer från Stamboken.", resp.get_json()["detail"])

    def test_kopt_kanin_does_not_ask_about_an_empty_box(self):
        self.read_as(ancestor("G9004", "20 11"))
        empty = {**self.compared, "farfar": ""}
        for buying, status in ((False, "skiljer"), (True, "osaker")):
            with self.subTest(buying=buying):
                rows = self.post(f"{self.path}/avstamning", mode="ny_kanin", buying=buying, **empty).get_json()["rows"]
                self.assertEqual(rows["farfar"]["status"], status)

    def test_a_branch_stored_as_unsure_is_asked_about_too(self):
        # #856: a proposal stored before the change has osäker where a new one has avviker
        fields = self.read_as(ancestor("G9004", "2011"))
        stored = {"fields": {**fields, "farfar": {**fields["farfar"], "source": "osäker"}}, "checks": []}
        db.InboxDocument.update(proposal=stored).where(db.InboxDocument.id == self.document.id).execute()
        empty = {**self.compared, "farfar": ""}
        rows = self.post(f"{self.path}/avstamning", mode="ny_kanin", **empty).get_json()["rows"]
        self.assertEqual(rows["farfar"]["status"], "skiljer")

    def test_an_empty_box_passes_what_is_not_known_to_differ(self):
        # farmor is marked with its branch, but was read as Stamboken has it; the farfar is another father's
        self.read_as(ancestor("G9004", "2011"))
        for empty in ({"farmor": "", "farfar": "G9003-2011"}, {"farfar": "", "father": "G9003-2011"}):
            with self.subTest(empty=empty):
                compared = {**self.compared, **empty}
                rows = self.post(f"{self.path}/avstamning", mode="ny_kanin", **compared).get_json()["rows"]
                self.assertNotEqual(rows[next(iter(empty))]["status"], "skiljer")

    def test_only_the_parents_of_a_parent_in_stamboken_are_asked_about(self):
        # a name, a colour and a count have nothing to differ from, and a body from before #809 has no `compared`
        rest = {"name": "Annan", "color": "Finns inte", "litter_size": "9", "farfar": "G9003-2011"}
        for extra in ({"compared": {**self.compared, **rest}, "registry_kept": {}}, {}):
            with self.subTest(extra=extra):
                resp = self.post(f"{self.path}/provspara", **self.body, **extra)
                self.assertEqual(resp.status_code, 200, resp.get_json())
                self.assertFalse(resp.get_json().get("refused"), resp.get_json())
