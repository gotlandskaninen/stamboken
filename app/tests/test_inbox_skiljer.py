"""
#617: a paper certificate saved on a rabbit in Stamboken says which differing rows the handler let the registry stand
for (`compared` + `registry_kept`); a differing row not kept is a 409, from …/spara and from the sale request.
"""

import json
from datetime import date, timedelta
from unittest import mock
from uuid import uuid4

import utils.database as db
import utils.inbox as inbox
import utils.inbox_gmail as inbox_gmail
import utils.inbox_interpreter as interpreter
import utils.inbox_reconcile as inbox_reconcile
import utils.sale_request as sale_request
import utils.settings as settings
import utils.wrong_certificate as wrong_certificate
from utils.inbox_proposal import build_proposal
from utils.individual_number_v2 import RosterActionError, number_check
from utils.registration_undo import correct_registration, registration_status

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
        for wrong, status in ((["farfar"], 409), ([], 200)):
            with self.subTest(wrong=wrong):
                db.WrongCertificate.delete().execute()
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
                if wrong:  # #870: nor without the tick, but a copy made before may be made again
                    with mock.patch.object(inbox, "make_copy"):
                        self.assertEqual(self.post(path, rotation=0, mask_rects=rects).status_code, 409)
                        db.InboxDocument.update(public_path="x.jpg").where(
                            db.InboxDocument.id == self.document.id
                        ).execute()
                        self.assertEqual(self.post(path, rotation=0, mask_rects=rects).status_code, 200)
                        db.InboxDocument.update(public_path=None).where(
                            db.InboxDocument.id == self.document.id
                        ).execute()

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
        old = rabbit.certificate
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
        self.assertEqual((rabbit.name, rabbit.sex, rabbit.certificate), ("Fårö Elsa", "female", old))  # #870
        self.assertIn("G9001-2411 får inte intyget och fotot nu. De läggs in när intyget är rättat.", plan)
        self.assertEqual(rabbit.breeding.birth_date, date(2024, 4, 20))
        document = resp.get_json()["document"]
        self.assertEqual((document["status"], document["has_copy"]), ("sparad", False))
        self.assertEqual(document["paper_waits"]["says"], {"birth_date": "2021-01-01", "sex": "male"})
        saved = self.sparad()
        self.assertEqual(saved["name_to"], "Fårö Elsa")
        self.assertEqual(saved["registry_kept"], ["sex", "birth_date", "farfar"])
        self.assertEqual(saved["paper_wrong"], {"sex": "male", "birth_date": "2021-01-01"})


class NewRabbitCase(ReconcileTest):
    """A new rabbit whose father is in Stamboken, but not with the farfar the certificate names."""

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

    def answers(self, row="farfar", says="G9004-2011"):
        compared = {**self.compared, "farfar": TYPED["farfar"], row: says}
        return {"compared": compared, "registry_kept": {row: TYPED[row]}, "paper_wrong": [row]}

    def register_without(self):
        """The new rabbit, saved from the paper with another farfar: (rabbit, the document as answered)."""
        resp = self.post(f"{self.path}/spara", **self.body, **self.answers())
        self.assertEqual(resp.status_code, 201, resp.get_json())
        return self.born(), resp.get_json()["document"]

    def new_photo(self, item=None):
        """The breeder's photo of the corrected certificate, in the same case or in `item`."""
        item = item or self.queue_item
        new = db.InboxDocument.create(
            item=item, original_path=f"{uuid4()}.jpg", mime="image/jpeg", sha256=uuid4().hex, doc_type="intyg"
        )
        return new, f"/{item.id}/dokument/{new.id}"

    def other_case(self):
        """A photo in a case of its own, as from the link on the rabbit's page: (item, document, path)."""
        item = self.item()
        db.InboxDocument.delete().where(db.InboxDocument.item == item.id).execute()
        inbox.take(item, self.manager, over=False)
        return item, *self.new_photo(item)

    def dismiss(self, dismissed=True):
        """The waiting photo is given up, or taken back."""
        waits = self.shown().get("paper_waits") or {}
        body = {"dismissed": dismissed, **({"seen_wrong": waits["event"]} if dismissed else {})}
        resp = self.client.patch(f"/api/v2/inkorg{self.path}", json=body)
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def shown(self):
        """The document as the case shows it now."""
        documents = self.client.get(f"/api/v2/inkorg/{self.queue_item.id}").get_json()["documents"]
        return next(d for d in documents if d["id"] == self.document.id)

    def paper_of(self, rabbit):
        """The corrected certificate saved on the rabbit that waits for it."""
        return {
            "action": "pappersintyg",
            "individual": rabbit.number,
            "paper_number": rabbit.number,
            "paper_certificate": self.body["paper_certificate"],
            "compared": {"farfar": TYPED["farfar"]},
            "compared_rabbit": rabbit.id,
            "seen_wrong_before": sorted(inbox.wrong_before(rabbit)),  # as …/avstamning has it now
        }

    SALE = {"sale": {"date": "2025-08-01", "buyer": "G1"}}

    def warning(self, rabbit):
        """What everyone who sees the rabbit is told, as one without a role in the genebank."""
        self.login("spec")
        try:
            resp = self.client.get(f"/api/v2/individual/{rabbit.number}").get_json()
            self.assertIsNone(resp["paper_certificate_checked"])
            return resp["paper_certificate_warning"]
        finally:
            self.login("man")

    def seen_correction(self, path):
        """What the view of the photo has now, sent with a comparison made there."""
        _, item, _, document = path.split("/")
        documents = self.client.get(f"/api/v2/inkorg/{item}").get_json()["documents"]
        return next(d.get("seen_correction") for d in documents if d["id"] == int(document))

    def masks(self, path):
        """The copy is made, and "Stämmer med Stamboken" ticked."""
        mask = {"rotation": 0, "mask_rects": [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}], "matches_registry": True}
        mask["seen_correction"] = self.seen_correction(path)
        with mock.patch.object(inbox, "make_copy", lambda d: setattr(d, "public_path", f"{d.id}.jpg")):
            return self.post(f"{path}/maskning", **mask)

    def sell(self, how, document, path):
        """The rabbit on the photo sold from the case, in each of the three ways: the rabbit."""
        if how == "ny_kanin":
            resp = self.post(f"{path}/spara", **self.body, **self.answers(), **self.SALE)
            self.assertEqual(resp.status_code, 201, resp.get_json())
            return self.born()
        rabbit, _ = self.register_without()
        if how == "overlat":
            resp = self.post(f"{path}/overlat", individual=rabbit.number, herd="G1", date="2025-08-01")
        else:
            asked = {"document": document.id, "number": rabbit.number, "seller": "G9001", "buyer": "G1"}
            resp = self.post(f"/{self.queue_item.id}/forsaljningsbegaran", **asked, sale_date="2025-08-01", decide=True)
        self.assertIn(resp.status_code, (200, 201), resp.get_json())
        return rabbit


class TestAParentReadAsAnother(NewRabbitCase):
    """
    #874: the rabbit is registered with another father or mother than the number read. Either the reading or the paper
    is wrong, and the save takes neither for granted: a wrong paper's number and photo are not put on the rabbit.
    """

    PARENT = {"father": ("far", "G9003-2331"), "mother": ("mor", "G9001-2221")}

    def read(self, photo=None, sender=None, role="father"):
        box = self.PARENT[role][0]
        db.InboxDocument.update(
            interpretation_status="klar",
            interpretation=photo and {box: ancestor(*photo.rsplit("-", 1)), "overstruket": []},
            transcription=sender and {box: ancestor(*sender.rsplit("-", 1))},
        ).where(db.InboxDocument.id == self.document.id).execute()

    def save(self, *said, verb="spara", role="father", **extra):
        """`said`: the answer and the number it is about."""
        compared = {key: TYPED[key] for key in self.compared}
        answers = {"parents_read": {role: dict(zip(("answer", "read"), said, strict=True))}} if said else {}
        body = {**self.body, "compared": compared, "registry_kept": {}, **answers, **extra}
        return self.post(f"{self.path}/{verb}", **body)

    def asks(self, role="father", **changes):
        rows = self.post(f"{self.path}/avstamning", **{**TYPED, **changes}).get_json()["rows"]
        self.assertEqual(rows[role]["status"], "stammer")  # the grandparents are compared through it
        return rows[role].get("asks")

    def refused(self, resp, *words):
        self.assertEqual(resp.status_code, 409, resp.get_json())
        for word in words:
            self.assertIn(word, resp.get_json()["detail"])
        self.assertIsNone(self.born())

    def test_another_number_than_the_one_read_needs_an_answer(self):
        """However it came there: typed, by "Menar du" or from a suggestion."""
        for role, (_, read) in self.PARENT.items():
            with self.subTest(role):
                self.read(photo=read, role=role)
                self.assertEqual(self.asks(role), [{"number": read, "from": "photo"}])
                label = {"father": "far", "mother": "mor"}[role]
                self.refused(self.save(), f"Bildtolkningen läste {label} som {read}")
                self.assertIn(read, str(self.save(verb="provspara").get_json()))

    def test_an_older_page_cannot_skip_it(self):
        self.read(photo="G9003-2331")
        self.refused(self.post(f"{self.path}/spara", **self.body), "G9003-2331")

    def test_nor_can_a_litter_chosen_for_the_rabbit(self):
        self.read(photo="G9003-2331")
        litter = db.Breeding.create(
            breeding_herd_id=self.h["G9001"],
            mother=self.mother,
            father=self.father,
            birth_date=TYPED["birth_date"],
            litter_number=1,
            litter_size=5,
            litter_size6w=4,
        )
        body = {k: v for k, v in self.body.items() if k not in ("mother", "father", "birth_date")}
        self.refused(self.post(f"{self.path}/spara", **body, breeding_id=litter.id), "G9003-2331")

    def test_the_photo_was_misread(self):
        self.read(photo="G9003-2331")
        resp = self.save("misread", "G9003-2331")
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.assertEqual(self.born().certificate, TYPED["paper_certificate"])
        self.assertNotIn("paper_waits", resp.get_json()["document"])

    def paper_wrong(self, role):
        read = self.PARENT[role][1]
        self.read(photo=read, role=role)
        trial = self.save("wrong", read, verb="provspara", role=role).get_json()
        self.assertIn("Intyget läggs in när det är rättat.", trial["plan"][0])
        resp = self.save("wrong", read, role=role)
        self.assertEqual(resp.status_code, 201, resp.get_json())
        rabbit = self.born()
        self.assertEqual((rabbit.certificate, rabbit.digital_certificate), (None, None))
        self.assertEqual(getattr(rabbit.breeding, role).number, TYPED[role])
        waits = resp.get_json()["document"]["paper_waits"]
        self.assertEqual(waits["says"], {role: read})
        self.assertEqual(waits["on_paper"][role], read)
        self.assertFalse(waits["settled"])
        self.assertTrue(waits["rows"][role]["registry"].startswith(TYPED[role]))
        # the photo neither
        self.assertEqual(self.masks(self.path).status_code, 409)
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).public_path)
        self.assertEqual(inbox.wrong_before(rabbit), {role})  # and the corrected one is compared there

    def test_the_paper_has_another_father(self):
        self.paper_wrong("father")

    def test_the_paper_has_another_mother(self):
        self.paper_wrong("mother")

    def test_a_grandparent_wrong_too(self):
        self.read(photo="G9003-2331")
        resp = self.save("wrong", "G9003-2331", **self.answers())
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.assertEqual(
            resp.get_json()["document"]["paper_waits"]["says"], {"father": "G9003-2331", "farfar": "G9004-2011"}
        )

    def test_no_question_where_nothing_says_another(self):
        number = TYPED["father"]
        for case, read in {
            "nothing read": {"photo": "-"},
            "read as registered": {"photo": number},
            "only the sender has another": {"photo": number, "sender": "G9003-2331"},
            "without the genebank's letter": {"photo": "9003-2311"},
            "a space for the hyphen": {"photo": "G 9003-23 11"},
            "a word before it": {"photo": "Nr 9003-2311"},
        }.items():
            with self.subTest(case):
                self.read(**read)
                self.assertIsNone(self.asks())
                trial = self.save(verb="provspara").get_json()
                self.assertFalse(trial["refused"], trial)

    def test_the_senders_number_where_the_photo_has_none(self):
        self.read(photo="-", sender="G9003-2331")
        self.assertEqual(self.asks(), [{"number": "G9003-2331", "from": "sender"}])
        self.refused(self.save(), "Insändaren skrev far som G9003-2331")

    def test_both_have_another(self):
        self.read(photo="G9003-2331", sender="G9003-2113")
        self.assertEqual([a["number"] for a in self.asks()], ["G9003-2331", "G9003-2113"])
        resp = self.save("wrong", "G9003-2113")
        self.assertEqual(resp.get_json()["document"]["paper_waits"]["says"], {"father": "G9003-2113"})

    def test_the_other_genebanks_number_is_another(self):
        self.read(photo="M9005-2311")
        self.refused(self.save(), "M9005-2311")

    def test_an_answer_about_another_reading_is_refused(self):
        """Read again since: the handler has not seen it."""
        for now, said in (
            ("G9003-2113", "misread"),
            ("G9003-2113", "wrong"),
            (TYPED["father"], "misread"),
            ("-", "misread"),
        ):
            with self.subTest(now=now, said=said):
                self.read(photo=now)
                self.refused(self.save(said, "G9003-2331"), "Ladda om sidan")

    def test_misread_is_about_the_photo(self):  # Codex 2027-01-01
        """Read again since to a third number, while the sender still has the one answered about."""
        self.read(photo="G9003-2113", sender="G9003-2331")
        self.refused(self.save("misread", "G9003-2331"), "Ladda om sidan")

    def test_a_wrong_paper_stays_wrong_when_the_photo_is_read_again(self):  # Codex 2027-01-01
        """The reading failed, or now says what is registered: the handler has seen what the paper says."""
        for now in ("-", TYPED["father"]):
            with self.subTest(now):
                self.read(photo=now)
                trial = self.save("wrong", "G9003-2331", verb="provspara").get_json()
                self.assertIn("Intyget läggs in när det är rättat.", trial["plan"][0])
                # not about the one registered, nor about what is no number
                for read in (TYPED["father"], "2331", "x" * 300, 5, None):
                    self.refused(self.save("wrong", read), "Ladda om sidan")
        db.InboxDocument.update(interpretation_status="vantar", interpretation=None).where(
            db.InboxDocument.id == self.document.id
        ).execute()
        resp = self.save("wrong", "G9003-2331")
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.assertIsNone(self.born().certificate)

    def test_a_number_without_its_letter_in_another_genebanks_item(self):  # Codex 2027-01-01
        """Compared and saved in the genebank of the rabbit's number, not the item's."""
        self.read(photo="9003-2331")
        self.login("admin")  # an admin works every genebank
        for genebank in (None, self.genebanks[1].id):
            with self.subTest(genebank):
                db.InboxItem.update(genebank=genebank, assigned_to=self.admin).where(
                    db.InboxItem.id == self.queue_item.id
                ).execute()
                (asked,) = self.asks()
                trial = self.save("wrong", asked["number"], verb="provspara").get_json()
                self.assertFalse(trial["refused"], trial)

    def test_a_number_outside_the_genebank_is_another(self):  # Codex 2027-01-01
        for by in ("photo", "sender"):
            with self.subTest(by):
                self.read(**{"photo": "-", by: "GX1-1811"})
                self.assertEqual(self.asks(), [{"number": "GX1-1811", "from": by}])
                self.refused(self.save(), "GX1-1811")
        self.read(photo="GX1-1811")
        self.refused(self.post(f"{self.path}/spara", **self.body), "GX1-1811")  # an older page

    def test_the_last_reading_counts_until_there_is_a_new_one(self):  # Codex 2027-01-01
        """Tolka igen: no save while the photo is read, and one that fails leaves the question."""
        self.read(photo="G9003-2331")
        asks = [{"number": "G9003-2331", "from": "photo"}]
        with mock.patch.object(settings.interpretation, "interpreter", "gemma"):
            self.assertEqual(self.post(f"{self.path}/tolka-igen").status_code, 200)
            self.assertEqual(self.asks(), asks)
            self.refused(self.save("misread", "G9003-2331"), "tolkas om")
            # the image reading does not answer: after a while the last reading counts
            asked = db.InboxEvent.update(at=inbox.now() - inbox.READ_AGAIN_WAIT - timedelta(seconds=1))
            asked.where(db.InboxEvent.kind == "tolka_igen").execute()
            self.refused(self.save(), "Bildtolkningen läste far som G9003-2331")
            trial = self.save("misread", "G9003-2331", verb="provspara").get_json()
            self.assertFalse(trial["refused"], trial)
            cut = mock.Mock(side_effect=interpreter.AnswerCut)
            with (
                mock.patch.object(interpreter, "prepare_image"),
                mock.patch.dict(interpreter.INTERPRETERS, {"gemma": cut}),
            ):
                self.assertEqual(interpreter.interpret_next(), self.document.id)
            cut.assert_called_once()
        self.assertEqual(db.InboxDocument.get_by_id(self.document.id).interpretation_status, "misslyckad")
        self.assertEqual(self.asks(), asks)
        self.refused(self.save(), "G9003-2331")
        self.assertEqual(self.save("misread", "G9003-2331").status_code, 201)

    def test_a_first_reading_is_not_waited_for(self):
        db.InboxDocument.update(interpretation_status="vantar").where(db.InboxDocument.id == self.document.id).execute()
        with mock.patch.object(settings.interpretation, "interpreter", "gemma"):
            self.assertEqual(self.save().status_code, 201)

    def test_an_answer_of_another_shape(self):
        self.read(photo="G9003-2331")
        for said in (5, [], {"father": "wrong"}, {"father": {"answer": "nja", "read": "G9003-2331"}}, {"farfar": {}}):
            with self.subTest(said):
                self.assertEqual(self.save(parents_read=said).status_code, 400)

    def test_a_suggestion_says_what_taking_it_answers(self):
        raw = {"far": ancestor("G9003", "2331", "Max"), "farfar": ancestor("G9003", "2011")}
        db.InboxDocument.update(
            interpretation_status="klar", interpretation={**raw, "farmor": ancestor("G9003", "2112")}
        ).where(db.InboxDocument.id == self.document.id).execute()
        rows = self.post(f"{self.path}/avstamning", **{**TYPED, "father": ""}).get_json()["rows"]
        (rabbit,) = rows["father"]["suggested"]["rabbits"]
        self.assertEqual(rabbit["asks"], [{"number": "G9003-2331", "from": "photo"}])


class TestNewRabbit(NewRabbitCase):
    """#809, #870: saved from a certificate that differs."""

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

    def test_a_wrong_paper_registers_the_rabbit_without_it(self):  # #870
        for row in ("farfar", "farmor", "morfar", "mormor"):
            with self.subTest(row=row):
                trial = self.post(f"{self.path}/provspara", **self.body, **self.answers(row, "G9002-2011")).get_json()
                self.assertFalse(trial["refused"], trial)
                self.assertEqual(
                    trial["plan"][0], "Kaninen registreras som G9001-2511. Intyget läggs in när det är rättat."
                )
                self.assertIn("skriver du till uppfödaren", trial["plan"][-1])
        rabbit, _ = self.register_without()
        self.assertEqual((rabbit.certificate, rabbit.digital_certificate), (None, None))
        self.assertIsNone(rabbit.certificate_date)
        self.assertEqual(rabbit.breeding.father_id, self.father.id)  # Stamboken's parents

    def farfar_as_far(self, **read):
        """The box the waiting case says farfar was copied from, of a paper with the father's number as farfar."""
        rabbit, _ = self.register_without()
        _, path = self.new_photo()
        wrong = {**self.paper_of(rabbit), **self.answers("farfar", TYPED["father"])}
        wrong["compared"] = {"farfar": TYPED["father"], "farmor": TYPED["farmor"], **read}
        resp = self.post(f"{path}/spara", **wrong)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        row = resp.get_json()["document"]["paper_waits"]["rows"]["farfar"]
        self.assertEqual(row["status"], "skiljer")
        return row.get("advice", {}).get("same_as")

    def test_a_box_read_on_the_paper_is_said_to_have_the_same_rabbit(self):  # #880
        self.assertEqual(self.farfar_as_far(father=TYPED["father"]), "far")

    def test_a_box_nobody_read_is_never_said_to_have_the_same_rabbit(self):  # #880, Codex 2027-01-01
        self.assertIsNone(self.farfar_as_far())

    def test_the_case_waits_and_the_photo_never_goes_on_the_rabbit(self):  # #870
        rabbit, shown = self.register_without()
        self.assertEqual((shown["status"], shown["done_at"]), ("sparad", None))
        self.assertEqual(shown["paper_waits"]["says"], {"farfar": "G9004-2011"})
        self.assertEqual(shown["paper_waits"]["rows"]["farfar"]["status"], "skiljer")
        self.assertEqual(shown["paper_waits"]["holder"], "G9001")
        mask = {"rotation": 0, "mask_rects": [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]}
        with mock.patch.object(inbox, "make_copy") as copied:
            resp = self.post(f"{self.path}/maskning", **mask)
        self.assertEqual((resp.status_code, resp.get_json()["detail"]), (409, inbox.PAPER_WAITS))
        copied.assert_not_called()
        item = inbox.lock_item(self.queue_item.id)
        with self.assertRaisesRegex(inbox.InboxError, "Gör klart eller avfärda dokumenten först"):
            inbox.change_state(item, self.manager, "klar")
        self.assertIsNone(db.Individual.get_by_id(rabbit.id).certificate)

    def test_the_corrected_paper_goes_on_the_same_rabbit(self):  # #870
        rabbit, _ = self.register_without()
        new, path = self.new_photo()
        # still wrong: neither is put in, and both wait
        wrong = {**self.paper_of(rabbit), **self.answers()}
        resp = self.post(f"{path}/spara", **wrong)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIsNone(self.born().certificate)
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).done_at)
        newer, path = self.new_photo()
        resp = self.post(f"{path}/spara", **self.paper_of(rabbit))
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.born().id, rabbit.id)
        self.assertEqual(self.born().certificate, self.body["paper_certificate"])
        self.assertNotIn("paper_waits", resp.get_json()["document"])
        for old in (self.document, new):  # nothing left to do with them
            self.assertIsNotNone(db.InboxDocument.get_by_id(old.id).done_at)
        self.assertTrue(self.shown()["replaced"])  # not dismissed by anyone
        self.assertIsNone(db.InboxDocument.get_by_id(newer.id).done_at)  # its copy is still to be made
        with mock.patch.object(inbox, "make_copy"):
            resp = self.post(f"{path}/maskning", rotation=0, mask_rects=[{"x": 0, "y": 0.5, "w": 1, "h": 0.5}])
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def test_the_same_paper_is_saved_once_stamboken_is_corrected(self):  # #870: the paper was right
        rabbit, shown = self.register_without()
        seen = {"seen_wrong": shown["paper_waits"]["event"]}
        again = {**self.paper_of(rabbit), "compared": {"farfar": "G9004-2011"}, **seen}
        self.assertEqual(self.post(f"{self.path}/spara", **again).status_code, 409)
        other = self.r["G9004-2011"]
        db.Breeding.update(father=other).where(db.Breeding.id == self.father.breeding_id).execute()
        waits = self.shown()["paper_waits"]
        self.assertEqual((waits["rows"], waits["settled"]), ({}, True))
        resp = self.post(f"{self.path}/spara", **again)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.born().certificate, self.body["paper_certificate"])
        self.assertFalse(resp.get_json()["document"]["paper_wrong"])
        # saved right: it is not saved a third time, nor as another rabbit
        self.assertEqual(self.post(f"{self.path}/spara", **again).status_code, 409)

    def test_a_waiting_paper_is_saved_again_only_with_its_wrong_rows_compared(self):  # #870, Codex 2026-12-31
        rabbit, shown = self.register_without()
        seen = shown["paper_waits"]["event"]
        self.assertEqual(shown["paper_waits"]["on_paper"]["farfar"], "G9004-2011")  # what the form is filled with
        self.assertEqual(shown["paper_waits"]["on_paper"]["farmor"], TYPED["farmor"])
        body = {k: v for k, v in self.paper_of(rabbit).items() if k != "compared"}
        misread = {"compared": {"farfar": "G9004-2011"}, "registry_kept": KEPT}
        for name, extra, status in (
            ("a page from before the wrong save", misread, 409),
            ("one that saw another save", {**misread, "seen_wrong": seen - 1}, 409),
            ("nothing compared", {"seen_wrong": seen}, 400),
            ("the wrong row left out", {"seen_wrong": seen, "compared": {"farmor": TYPED["farmor"]}}, 400),
            ("the wrong row emptied", {"seen_wrong": seen, "compared": {"farfar": " "}}, 400),
        ):
            with self.subTest(name):
                resp = self.post(f"{self.path}/spara", **body, **extra)
                self.assertEqual(resp.status_code, status, resp.get_json())
                self.assertIsNone(self.born().certificate)
        self.assertIn("paper_waits", self.shown())
        # the photo was misread after all: said of the row, by someone who saw it
        resp = self.post(f"{self.path}/spara", **body, **misread, seen_wrong=seen)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.born().certificate, self.body["paper_certificate"])

    def test_the_photo_is_dismissed_only_while_it_waits_as_shown(self):  # #870, Codex 2026-12-31
        rabbit, shown = self.register_without()
        path = f"/api/v2/inkorg{self.path}"
        dismiss = {"dismissed": True, "seen_wrong": shown["paper_waits"]["event"]}
        with mock.patch("os.path.isfile", return_value=True):
            resp = self.post(f"{self.path}/angra", individual_id=rabbit.id, number=rabbit.number, reason="Fel far")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.client.patch(path, json=dismiss).status_code, 409)
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).done_at)

    def test_the_number_held_back_is_no_other_rabbits_and_not_typed_by_hand(self):  # #870
        rabbit, _ = self.register_without()
        held = self.body["paper_certificate"]
        # the same paper read under a free number is the same rabbit
        check = number_check(self.manager, "G9001-2512", breeding=rabbit.breeding, paper_certificate=held)
        self.assertEqual([c["kind"] for c in check["conflicts"]], ["duplicate_rabbit"])
        rows = {"mode": "ny_kanin", "paper_number": "G9001-2512", "paper_certificate": held}
        row = self.post(f"{self.path}/avstamning", **rows).get_json()["rows"]["paper_certificate"]
        self.assertEqual((row["status"], row["registry"]), ("skiljer", rabbit.number))
        # neither it nor another on the rabbit's page
        own = f"/api/individual/{rabbit.number}"
        typed = {"paper_number": rabbit.number}
        resp = self.client.patch(own, json={"certificate": held, **typed})
        self.assertEqual(
            (resp.status_code, resp.get_json()["detail"]), (409, wrong_certificate.PAPER_IN_QUEUE), resp.data
        )
        self.assertIsNone(self.born().certificate)
        resp = self.client.patch(own, json={"certificate": "620999", **typed})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn(f"Det har nummer {held}", resp.get_json()["detail"])

    def test_only_who_works_the_case_and_reads_the_rabbit_is_told_more(self):  # #870, Codex and Opus 2026-12-31
        rabbit, _ = self.register_without()
        db.Individual.update(digital_certificate=4711).where(db.Individual.id == rabbit.id).execute()
        document = db.InboxDocument.get_by_id(self.document.id)
        told = lambda: inbox.documents_json([document], user=self.manager)[0]["paper_waits"]  # noqa: E731
        self.assertEqual(told()["got"], {"number": "4711", "digital": True})
        for gate in ("can_handle", "_sees"):
            with self.subTest(gate), mock.patch.object(inbox, gate, return_value=False):
                waits = told()
                self.assertEqual((waits["got"], waits["rows"], waits["says"], waits["on_paper"]), (None, {}, {}, {}))
                self.assertFalse(waits["settled"])  # not "the certificate agrees now"

    def test_a_number_stamboken_overrode_is_corrected_too(self):  # #870, Opus 2026-12-31
        born = date.fromisoformat(TYPED["birth_date"])
        self.litter("G9001", TYPED["mother"], TYPED["father"], born, [], size=5)
        choice = {"expected_number": "G9001-2511", "choice": "use_stamboken_number"}
        body = {**self.body, "paper_number": "G9001-2521", "litter_size6w": 5, "resolution": choice}
        resp = self.post(f"{self.path}/spara", **body, **self.answers())
        self.assertEqual(resp.status_code, 201, resp.get_json())
        waits = resp.get_json()["document"]["paper_waits"]
        self.assertEqual(waits["says"], {"farfar": "G9004-2011", "paper_number": "G9001-2521"})
        self.assertEqual(waits["rows"]["paper_number"]["registry"], "G9001-2511")
        # the same paper compared again starts with its own numbers, and waits for its number still (#787)
        printed = {"paper_number": "G9001-2521", "paper_certificate": self.body["paper_certificate"]}
        self.assertLessEqual(printed.items(), waits["on_paper"].items())
        rabbit = self.born()
        other = self.r["G9004-2011"]
        db.Breeding.update(father=other).where(db.Breeding.id == self.father.breeding_id).execute()
        self.assertFalse(self.shown()["paper_waits"]["settled"])
        again = {**self.paper_of(rabbit), "compared": {"farfar": "G9004-2011"}, **printed}
        resp = self.post(f"{self.path}/spara", **again, seen_wrong=waits["event"])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(resp.get_json()["document"]["paper_waits"]["says"], {"paper_number": "G9001-2521"})
        self.assertIsNone(self.born().certificate)

    def test_a_new_photo_is_held_to_what_was_wrong_on_the_last(self):  # #870, Codex 2026-12-31
        rabbit, _ = self.register_without()
        _, path = self.new_photo()
        asked = self.post(f"{path}/avstamning", mode="pappersintyg", individual=rabbit.number).get_json()
        self.assertEqual(asked["wrong_before"], ["farfar"])
        body = {k: v for k, v in self.paper_of(rabbit).items() if k != "compared"}
        for compared in ({}, {"compared": {}}, {"compared": {"farmor": TYPED["farmor"]}}):
            with self.subTest(compared):
                resp = self.post(f"{path}/spara", **body, **compared)
                self.assertEqual(resp.status_code, 400, resp.get_json())
                self.assertIn("Skriv vad som står på intyget för Farfar", resp.get_json()["detail"])
        # farfar can no longer be read in Stamboken: that is not to agree
        db.Breeding.update(father=None).where(db.Breeding.id == self.father.breeding_id).execute()
        with mock.patch.object(inbox_reconcile, "_known_to_differ", return_value=False):
            resp = self.post(f"{path}/spara", **self.paper_of(rabbit) | {"compared": {"farfar": "G9004-2099"}})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIsNone(self.born().certificate)

    def test_the_number_held_back_stays_held_also_with_another_certificate(self):  # #870, Codex and Opus 2026-12-31
        rabbit, _ = self.register_without()
        _, path = self.new_photo()
        second = {**self.paper_of(rabbit), **self.answers()}
        saved = self.post(f"{path}/spara", **second)
        self.assertEqual(saved.status_code, 200, saved.get_json())
        second["seen_wrong"] = saved.get_json()["document"]["paper_waits"]["event"]
        resp = self.post(f"{path}/spara", **second | {"paper_certificate": "620802"})  # it was misread
        self.assertEqual(resp.status_code, 200, resp.get_json())
        # the same paper, so it was misread on the first photo too: that number is nobody's
        self.assertIsNone(wrong_certificate.holder_of(self.body["paper_certificate"]))
        self.assertEqual(wrong_certificate.holder_of("620802"), rabbit)
        typed = {"paper_number": rabbit.number, "certificate": "620802"}
        for own in (None, "620999"):
            db.Individual.update(certificate=own).where(db.Individual.id == rabbit.id).execute()
            with self.subTest(own=own):
                resp = self.client.patch(f"/api/individual/{rabbit.number}", json=typed)
                self.assertEqual((resp.status_code, self.born().certificate), (409, own), resp.data)

    def test_a_wrong_paper_with_another_rabbits_number_is_not_saved(self):  # #870, Opus 2026-12-31
        rabbit, _ = self.register_without()
        _, path = self.new_photo()
        taken = db.Individual.select().where(db.Individual.certificate.is_null(False)).first().certificate
        for number, status in ((taken, 409), ("2024-05-01", 400)):
            with self.subTest(number):
                wrong = {**self.paper_of(rabbit), **self.answers(), "paper_certificate": number}
                self.assertEqual(self.post(f"{path}/spara", **wrong).status_code, status)

    def test_a_certificate_it_had_already_does_not_end_the_wait(self):  # #870, Opus 2026-12-31
        rabbit, _ = self.register_without()
        db.Individual.update(digital_certificate=4711).where(db.Individual.id == rabbit.id).execute()
        _, path = self.new_photo()
        wrong = {**self.paper_of(rabbit), **self.answers()}
        resp = self.post(f"{path}/spara", **wrong)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIsNone(resp.get_json()["document"]["paper_waits"]["got"])  # saved with it: still to be corrected
        self.assertEqual(self.shown()["paper_waits"]["got"], {"number": "4711", "digital": True})  # got it since

    def test_a_letter_sent_since_is_seen_before_the_paper_is_saved_again(self):  # #832, Opus 2026-12-31
        rabbit, shown = self.register_without()
        letter = inbox.log_event(
            inbox.lock_item(self.queue_item.id), self.manager, "fraga", new_paper_for=self.document.id
        )
        again = {
            **self.paper_of(rabbit),
            "compared": {"farfar": "G9004-2011"},
            "registry_kept": KEPT,
            "seen_wrong": shown["paper_waits"]["event"],
        }
        self.assertEqual(self.post(f"{self.path}/spara", **again).status_code, 409)
        resp = self.post(f"{self.path}/spara", **again, seen_new_paper_asked=letter.id)
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def test_a_closed_case_waits_no_more(self):  # #870, Opus 2026-12-31
        rabbit, _ = self.register_without()
        item = inbox.lock_item(self.queue_item.id)
        inbox.change_state(item, self.manager, "skrap")
        self.assertEqual(inbox.rabbits_waiting_for_paper([rabbit.id]), {})
        self.assertFalse(registration_status(self.manager, rabbit)["can_correct"])  # it still takes a corrected one

    def test_a_waiting_rabbit_is_not_registered_twice(self):  # #870
        rabbit, _ = self.register_without()
        _, path = self.new_photo()
        resp = self.post(f"{path}/spara", **self.body, compared={**self.compared, "farfar": TYPED["farfar"]})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        check = number_check(self.manager, rabbit.number, breeding=rabbit.breeding)
        self.assertIn("number_taken", {c["kind"] for c in check["conflicts"]})

    def test_the_advice_is_the_same_once_saved(self):  # what agrees is not in the event, and the advice needs it
        self.litter("G9003", "G9003-2112", "G9004-2011", date(2024, 5, 2), [("G9003-2425", "male", "Bo")])
        said = {k: v for k, v in self.body.items() if k in inbox_reconcile.ROWS}
        before = self.post(f"{self.path}/avstamning", mode="ny_kanin", **{**said, **self.answers()["compared"]})
        before = before.get_json()["rows"]["farfar"]["advice"]
        self.assertEqual(before["kind"], "foralder")
        _, shown = self.register_without()
        self.assertEqual(shown["paper_waits"]["rows"]["farfar"]["advice"], before)

    def test_a_sibling_is_not_asked_about_the_waiting_rabbit(self):  # #870
        rabbit, _ = self.register_without()
        asked = lambda: number_check(self.manager, "G9001-2512", breeding=rabbit.breeding)["conflicts"]  # noqa: E731
        self.assertEqual(asked(), [])
        db.InboxDocument.update(done_at=inbox.now()).where(db.InboxDocument.id == self.document.id).execute()
        self.assertEqual([c["kind"] for c in asked()], ["duplicate_rabbit"])  # dismissed: a rabbit without a paper

    def test_the_registration_is_undone_and_not_corrected_meanwhile(self):  # #870
        rabbit, _ = self.register_without()
        status = registration_status(self.manager, rabbit)
        self.assertEqual((status["can_undo"], status["can_correct"]), (True, False))
        values = {**status["values"], "paper_certificate": "620801"}
        with self.assertRaises(RosterActionError) as refused:
            correct_registration(self.manager, rabbit.id, values, shown=status["values"], reason="Fel far")
        self.assertIn("ska rättas i inkorgen", refused.exception.detail)
        with mock.patch("os.path.isfile", return_value=True):
            resp = self.post(f"{self.path}/angra", individual_id=rabbit.id, number=rabbit.number, reason="Fel far")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIsNone(self.born())
        document = db.InboxDocument.get_by_id(self.document.id)
        self.assertEqual((document.individual_id, document.done_at), (None, None))

    def test_a_certificate_got_meanwhile_is_told_and_the_case_closes(self):  # #870
        rabbit, shown = self.register_without()
        self.assertIsNone(shown["paper_waits"]["got"])
        # the breeder's own case: a bought rabbit's also waits for its sale (#602)
        db.InboxItem.update(herd=rabbit.origin_herd_id).where(db.InboxItem.id == self.queue_item.id).execute()
        path = f"/api/v2/inkorg/{self.queue_item.id}"
        db.Individual.update(certificate="620999", digital_certificate=4711).where(
            db.Individual.id == rabbit.id
        ).execute()
        got = self.client.get(path).get_json()["documents"][0]["paper_waits"]["got"]
        self.assertEqual(got, {"number": "4711", "digital": True})
        stale = self.client.patch(f"{path}/dokument/{self.document.id}", json={"dismissed": True})
        self.assertEqual(stale.status_code, 409, stale.get_json())  # a tab from before it was saved as wrong
        seen = {"seen_wrong": shown["paper_waits"]["event"]}
        resp = self.client.patch(f"{path}/dokument/{self.document.id}", json={"dismissed": True, **seen})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(db.InboxItem.get_by_id(self.queue_item.id).state, "klar")
        self.assertEqual((self.born().certificate, self.born().digital_certificate), ("620999", 4711))

    def test_the_rabbits_page_takes_the_corrected_certificate(self):  # #878; one at a time: test_corrected_photo
        rabbit, _ = self.register_without()
        self.assertIsNone(inbox.paper_photo_refusal(rabbit))
        rabbit.certificate = "620999"  # one that had a certificate all along
        self.assertIsNone(inbox.paper_photo_refusal(rabbit))
        rabbit.digital_certificate = 4711
        self.assertEqual(inbox.paper_photo_refusal(rabbit), inbox.NO_PAPER_CERTIFICATE)

    def test_a_bought_rabbit_is_sold_with_a_warning_until_the_paper_is_right(self):  # Jonas 2026-12-31
        body = {**self.body, **self.answers(), **self.SALE}
        plan = self.post(f"{self.path}/provspara", **body).get_json()["plan"]
        self.assertIn("Kaninens sida får en varning tills intyget är rättat.", plan)
        resp = self.post(f"{self.path}/spara", **body)
        self.assertEqual(resp.status_code, 201, resp.get_json())
        rabbit = self.born()
        self.assertEqual((rabbit.current_herd.herd, rabbit.certificate), ("G1", None))
        self.assertEqual(self.warning(rabbit), "vantar")
        # the letter goes to who wrote it, not to who has the rabbit now: also when the paper is saved as wrong again
        for again in (False, True):
            with self.subTest(again=again):
                waits = self.shown()["paper_waits"]
                if again:
                    wrong = {**self.paper_of(rabbit), **self.answers(), "seen_wrong": waits["event"]}
                    self.assertEqual(self.post(f"{self.path}/spara", **wrong).status_code, 200)
                    waits = self.shown()["paper_waits"]
                self.assertEqual(waits["holder"], "G9001")
                asked = {"mode": "pappersintyg", "individual": rabbit.number}
                for buying, holder in (({}, "G9001"), ({"buying": "true"}, "G1")):  # its next buyer asks the seller
                    answer = inbox_reconcile.reconcile(
                        self.queue_item, self.document, {**asked, **buying}, self.manager
                    )
                    self.assertEqual(answer["holder"], holder)
                held = (rabbit.id, self.h["G9001"], self.manager)
                with self.assertRaisesRegex(inbox.InboxError, "Kaninen står nu i besättning G1"):  # any other letter
                    inbox_gmail._require_held(*held)
                inbox_gmail._require_held(*held, self.queue_item)
        inbox.close_if_done(inbox.lock_item(self.queue_item.id), self.manager)
        self.assertNotIn(db.InboxItem.get_by_id(self.queue_item.id).state, inbox.CLOSED_STATES)
        _, path = self.new_photo()
        resp = self.post(f"{path}/spara", **self.paper_of(rabbit))
        self.assertEqual(resp.status_code, 200, resp.get_json())
        rabbit = self.born()
        self.assertEqual((rabbit.current_herd.herd, rabbit.certificate), ("G1", self.body["paper_certificate"]))
        self.assertEqual(self.warning(rabbit), "kontrolleras")

    def test_a_sale_from_the_queue_only_while_the_corrected_paper_is_awaited(self):
        rabbit, _ = self.register_without()
        self.assertEqual(self.warning(rabbit), "vantar")
        moved = {"selling_date": "2025-08-01", "herd": "G1"}
        page = lambda: self.client.patch(f"/api/individual/{rabbit.number}", json=moved)  # noqa: E731
        self.assertEqual(page().status_code, 400)  # its own page: certificate first
        # its buyer sends the same paper
        second, second_path = self.new_photo()
        asked = {"document": second.id, "number": rabbit.number, "seller": "G9001", "buyer": "G1"}
        asked |= {"sale_date": "2025-08-01", "decide": True}
        held = next(d for d in self.client.get(f"/api/v2/inkorg/{self.queue_item.id}").get_json()["documents"])
        dismiss = {"dismissed": True, "seen_wrong": held["paper_waits"]["event"]}
        path = f"/api/v2/inkorg{self.path}"
        self.assertEqual(self.client.patch(path, json=dismiss).status_code, 200)  # given up: no paper is on its way
        self.assertEqual(self.warning(rabbit), "fel")
        refused = self.post(f"/{self.queue_item.id}/forsaljningsbegaran", **asked)
        self.assertEqual(refused.status_code, 409, refused.get_json())
        self.assertEqual(self.client.patch(path, json={"dismissed": False}).status_code, 200)
        # its photo would be linked to the rabbit uncompared, and its number never saved (Codex, Opus 2026-12-31)
        for sale in (asked, {**asked, **self.answers()}):
            refused = self.post(f"/{self.queue_item.id}/forsaljningsbegaran", **sale)
            self.assertEqual(refused.status_code, 409, refused.get_json())
            self.assertIn("spara intyget först", refused.get_json()["detail"])
        moved = {"individual": rabbit.number, "herd": "G1", "date": "2025-08-01"}
        refused = self.post(f"/{self.queue_item.id}/dokument/{second.id}/overlat", **moved)
        self.assertEqual(refused.status_code, 409, refused.get_json())
        self.assertEqual(self.born().current_herd.herd, "G9001")
        saved = self.post(f"{second_path}/spara", **{**self.paper_of(rabbit), **self.answers()})
        self.assertEqual(saved.status_code, 200, saved.get_json())
        # saved since an older tab said that it is wrong
        stale = self.post(f"/{self.queue_item.id}/forsaljningsbegaran", **asked, **self.answers())
        self.assertEqual(stale.status_code, 409, stale.get_json())
        self.assertIn("redan sparat", stale.get_json()["detail"])
        sold = self.post(f"/{self.queue_item.id}/forsaljningsbegaran", **asked)
        self.assertEqual(sold.status_code, 201, sold.get_json())
        self.assertEqual(self.born().current_herd.herd, "G1")
        self.assertEqual(self.warning(rabbit), "vantar")

    def test_a_sale_asked_for_elsewhere_needs_the_certificate_until_approved(self):  # Codex 2026-12-31
        rabbit, _ = self.register_without()
        rabbit, buyer, day = self.born(), db.Herd.get(db.Herd.herd == "G1"), date(2025, 8, 1)
        for queued in (False, True):
            with self.subTest(queued=queued):
                refused = sale_request._sale_refused(rabbit, buyer, day, self.manager, waiting=queued)
                self.assertEqual(refused is None, queued, refused)
        request = db.SaleRequest.create(
            individual=rabbit.id, from_herd=rabbit.current_herd.id, to_herd=buyer.id, sale_date=day
        )
        asked = mock.patch.object(sale_request, "_locked", lambda number, *_: db.SaleRequest.get_by_id(number))
        with asked, mock.patch.object(sale_request, "_register") as register:
            with self.assertRaises(sale_request.SaleRequestError):
                sale_request.approve(self.manager, request.id)
            register.assert_not_called()
            db.SaleRequest.update(inbox_item_id=self.queue_item.id).where(db.SaleRequest.id == request.id).execute()
            sale_request.approve(self.manager, request.id)
            register.assert_called_once()

    def test_a_row_wrong_since_the_comparison_stops_the_save(self):  # Codex 2026-12-31
        rabbit, _ = self.register_without()
        _, _, path = self.other_case()
        asked = {"mode": "pappersintyg", "individual": rabbit.number}
        with mock.patch.object(inbox_reconcile, "wrong_before", return_value=set()):  # before that save
            self.assertNotIn("wrong_before", self.post(f"{path}/avstamning", **asked).get_json())
        body = {**self.paper_of(rabbit), "seen_wrong_before": []}
        for action in ("provspara", "spara"):
            resp = self.post(f"{path}/{action}", **body)
            said = resp.get_json()
            refused = resp.status_code == 409 if action == "spara" else said["refused"]
            self.assertTrue(refused, said)
        self.assertIsNone(self.born().certificate)
        self.assertEqual(self.post(f"{path}/avstamning", **asked).get_json()["wrong_before"], ["farfar"])
        resp = self.post(f"{path}/spara", **self.paper_of(rabbit))  # compared again
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def test_a_wrong_paper_saved_during_the_save_stops_it(self):  # Codex 2026-12-31
        rabbit, _ = self.register_without()
        _, path = self.new_photo()
        body = {**self.paper_of(rabbit), "compared": {}}
        # what this save read before it had the rabbit's lock, and what it reads after
        with mock.patch.object(inbox, "wrong_before", side_effect=[set(), {"farfar"}]):
            resp = self.post(f"{path}/spara", **body)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIsNone(self.born().certificate)

    def test_the_next_wrong_paper_of_a_sold_rabbit_is_its_breeders_too(self):  # Codex 2026-12-31
        resp = self.post(f"{self.path}/spara", **self.body, **self.answers(), **self.SALE)
        self.assertEqual(resp.status_code, 201, resp.get_json())
        rabbit = self.born()
        item, document, path = self.other_case()
        read = {"fields": {"individual": {"value": rabbit.number, "source": "läst", "read": rabbit.number}}}
        db.InboxDocument.update(interpretation_status="klar", proposal={**read, "checks": []}).where(
            db.InboxDocument.id == document.id
        ).execute()
        db.InboxItem.update(herd=self.h["G9001"]).where(db.InboxItem.id == item.id).execute()  # the breeder's
        shown = lambda: self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["documents"][0]  # noqa: E731
        self.assertIsNone(shown()["held_elsewhere"])  # a photo to compare, not a rabbit bought back
        for given_up in (False, True):  # the first case may be closed by then
            with self.subTest(given_up=given_up):
                if given_up:
                    self.dismiss()
                asked = {"mode": "pappersintyg", "individual": rabbit.number}
                self.assertEqual(self.post(f"{path}/avstamning", **asked).get_json()["holder"], "G9001")
                buying = self.post(f"{path}/avstamning", **asked, buying="true").get_json()
                self.assertEqual(buying["holder"], "G1")  # the seller
                inbox_gmail._require_held(rabbit.id, self.h["G9001"], self.manager, item)
        resp = self.post(f"{path}/spara", **self.paper_of(rabbit))
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def digital_photo(self):
        """A bought rabbit that waits for its paper, got a digital certificate, and a photo of that: (rabbit, …)."""
        rabbit, _ = self.register_without()
        db.Individual.update(digital_certificate=4711).where(db.Individual.id == rabbit.id).execute()
        item, document, path = self.other_case()
        db.InboxDocument.update(cert_format="digitalt_v2").where(db.InboxDocument.id == document.id).execute()
        self.assertEqual(self.post(f"{path}/spara", **self.paper_of(rabbit)).status_code, 409)  # never saved as paper
        return rabbit, item, document, path

    def test_a_sale_from_a_digital_certificates_photo_needs_no_saved_paper(self):  # Codex 2026-12-31
        rabbit, item, document, _ = self.digital_photo()
        found = self.client.get(f"/api/v2/inkorg/{item.id}/forsaljningsbegaran/kanin?q={rabbit.number}")
        self.assertEqual(found.status_code, 200, found.get_json())
        sold = {"document": document.id, "number": rabbit.number, "seller": "G9001", "buyer": "G1"}
        resp = self.post(f"/{item.id}/forsaljningsbegaran", **sold, sale_date="2025-08-01", decide=True)
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.assertEqual(self.born().current_herd.herd, "G1")

    def test_a_transfer_from_a_digital_certificates_photo_needs_no_saved_paper(self):  # Codex 2026-12-31
        rabbit, _, _, path = self.digital_photo()
        resp = self.post(f"{path}/overlat", individual=rabbit.number, herd="G1", date="2025-08-01")
        self.assertIn(resp.status_code, (200, 201), resp.get_json())
        self.assertEqual(self.born().current_herd.herd, "G1")

    def test_the_history_does_not_tell_the_registers_number(self):  # Codex 2026-12-31
        rabbit, _ = self.register_without()
        db.Individual.update(digital_certificate=4711).where(db.Individual.id == rabbit.id).execute()
        _, path = self.new_photo()
        self.assertEqual(self.post(f"{path}/spara", **{**self.paper_of(rabbit), **self.answers()}).status_code, 200)
        events = self.client.get(f"/api/v2/inkorg/{self.queue_item.id}").get_json()["events"]
        self.assertNotIn("4711", json.dumps([e["detail"] for e in events]))

    def test_an_undone_registration_waits_for_no_paper(self):  # Codex 2026-12-31
        rabbit, _ = self.register_without()
        db.Individual.update(voided=True).where(db.Individual.id == rabbit.id).execute()  # its original is erased
        self.assertNotIn("paper_waits", self.shown())
        resp = self.client.patch(f"/api/v2/inkorg{self.path}", json={"dismissed": True})
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def test_a_held_number_is_held_with_spaces_round_it(self):  # Codex 2026-12-31
        rabbit, _ = self.register_without()
        self.assertEqual(wrong_certificate.holder_of(f" {self.body['paper_certificate']} "), rabbit)

    def test_a_held_number_is_the_same_in_capitals(self):  # Codex 2026-12-31
        self.body["paper_certificate"] = "620801a"
        rabbit, _ = self.register_without()
        for number in ("620801A", "620801 a"):
            with self.subTest(number):
                self.assertEqual(wrong_certificate.holder_of(number), rabbit)
                typed = {"certificate": number, "paper_number": rabbit.number}
                resp = self.client.patch(f"/api/individual/{rabbit.number}", json=typed)
                self.assertEqual((resp.status_code, self.born().certificate), (409, None), resp.data)
        self.assertIsNone(wrong_certificate.holder_of("620801b"))
        _, path = self.new_photo()
        resp = self.post(f"{path}/spara", **self.paper_of(rabbit) | {"paper_certificate": "620801A"})
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def test_a_wrong_number_is_not_another_rabbits_in_capitals(self):
        for typed, stored in (("620801a", "620801A"), ("620801å", "620801å"), ("620801Å", "620801Å")):
            with self.subTest(typed):
                self.body["paper_certificate"] = typed
                db.Individual.update(certificate=stored).where(db.Individual.number == self.body["mother"]).execute()
                resp = self.post(f"{self.path}/spara", **self.body, **self.answers())
                self.assertEqual(resp.status_code, 409, resp.get_json())

    def test_the_warning_ends_when_the_corrected_paper_is_checked(self):  # Jonas 2026-12-31
        rabbit, _ = self.register_without()
        _, _, path = self.other_case()
        resp = self.post(f"{path}/spara", **self.paper_of(rabbit))
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIn("paper_waits", self.shown())  # the first case is still open
        self.assertEqual(self.warning(rabbit), "kontrolleras")
        self.assertEqual(self.masks(path).status_code, 200)
        rabbit = self.born()
        self.assertIsNone(wrong_certificate.warning(rabbit))
        rabbit.number = "G9001-2599"  # renumbered since: no longer the number checked, but still corrected
        self.assertIsNone(inbox.checked_at(rabbit))
        self.assertIsNone(wrong_certificate.warning(rabbit))

    def test_a_corrected_paper_given_up_is_none(self):
        rabbit, _ = self.register_without()
        document, path = self.new_photo()
        self.assertEqual(self.post(f"{path}/spara", **self.paper_of(rabbit)).status_code, 200)
        db.InboxDocument.update(done_at=inbox.now()).where(db.InboxDocument.id == document.id).execute()
        self.assertEqual(self.warning(rabbit), "fel")

    def test_the_corrected_paper_has_the_same_number(self):  # Jonas 2026-12-31
        rabbit, shown = self.register_without()
        first = self.body["paper_certificate"]
        for name, case in (("same", self.new_photo()), ("another", self.other_case()[1:])):
            for wrong in ({}, self.answers()):
                with self.subTest(case=name, wrong=bool(wrong)):
                    body = {**self.paper_of(rabbit), **wrong, "paper_certificate": "620802"}
                    text = f"det felaktiga intyget hade nummer {first}."
                    asked = {"mode": "pappersintyg", **{k: v for k, v in body.items() if k.startswith(("in", "pa"))}}
                    asked.pop("paper_wrong", None)
                    answer = self.post(f"{case[1]}/avstamning", **asked).get_json()
                    self.assertIn(text, " ".join(c["text"] for c in answer["checks"] if c["ok"] is False))
                    self.assertEqual(answer["rows"]["paper_certificate"]["status"], "skiljer")
                    resp = self.post(f"{case[1]}/spara", **body)
                    self.assertEqual(resp.status_code, 409, resp.get_json())
                    self.assertIn(text, resp.get_json()["detail"])
                    self.assertIsNone(self.born().certificate)
        # the first was misread: it is saved again with the number it has, and then that is the one
        again = {**self.paper_of(rabbit), **self.answers(), "paper_certificate": "620802"}
        resp = self.post(f"{self.path}/spara", **again, seen_wrong=shown["paper_waits"]["event"])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        _, path = self.new_photo()
        self.assertEqual(self.post(f"{path}/spara", **self.paper_of(rabbit)).status_code, 409)
        right = {**self.paper_of(rabbit), "paper_certificate": " 620802 "}
        resp = self.post(f"{path}/spara", **right)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.born().certificate, "620802")

    def test_a_corrected_photo_with_an_unread_number_is_compared(self):
        rabbit, _ = self.register_without()
        _, path = self.new_photo()
        for number in ("", None):
            asked = {"mode": "pappersintyg", "individual": rabbit.number, "paper_certificate": number}
            resp = self.post(f"{path}/avstamning", **asked)
            self.assertEqual(resp.status_code, 200, resp.get_json())
            self.assertNotIn("annat papper", resp.get_data(as_text=True))

    def test_another_paper_is_never_taken_also_once_the_wrong_photo_is_dismissed(self):  # Jonas 2026-12-31
        rabbit, _ = self.register_without()
        item, document, path = self.other_case()
        self.dismiss()
        self.assertEqual(self.warning(rabbit), "fel")
        another = self.paper_of(rabbit) | {"paper_certificate": "620802"}
        for closed in (False, True):
            with self.subTest(closed=closed):
                if closed:
                    inbox.change_state(inbox.lock_item(self.queue_item.id), self.manager, "skrap")
                resp = self.post(f"{path}/spara", **another)
                self.assertEqual(resp.status_code, 409, resp.get_json())
                self.assertIn("be om en kopia med samma nummer", resp.get_json()["detail"])
        # nor does a sale put it there uncompared
        db.Individual.update(certificate="620802").where(db.Individual.id == rabbit.id).execute()
        asked = {"document": document.id, "number": rabbit.number, "seller": "G9001", "buyer": "G1"}
        resp = self.post(f"/{item.id}/forsaljningsbegaran", **asked, sale_date="2025-08-01", decide=True)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("spara intyget först", resp.get_json()["detail"])
        resp = self.post(f"{path}/spara", **self.paper_of(rabbit))  # the copy with the same number
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.warning(rabbit), "kontrolleras")

    def test_a_misread_number_is_corrected_after_the_photo_is_dismissed_and_purged(self):  # no rabbit is locked
        rabbit, _ = self.register_without()
        _, _, path = self.other_case()
        self.dismiss()
        inbox.change_state(inbox.lock_item(self.queue_item.id), self.manager, "skrap")
        purged = {"original_path": None, "proposal": None, "interpretation": None}
        db.InboxDocument.update(**purged).where(db.InboxDocument.id == self.document.id).execute()
        right = self.paper_of(rabbit) | {"paper_certificate": "620802"}
        self.assertEqual(self.post(f"{path}/spara", **right).status_code, 409)
        reopened = self.client.post(f"/api/v2/inkorg/{self.queue_item.id}/lage", json={"state": "tagen"})
        self.assertEqual(reopened.status_code, 200, reopened.get_json())
        self.dismiss(False)
        again = {**self.paper_of(rabbit), **self.answers(), "paper_certificate": "620802"}
        resp = self.post(f"{self.path}/spara", **again, seen_wrong=self.shown()["paper_waits"]["event"])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        resp = self.post(f"{path}/spara", **{**right, **{k: self.paper_of(rabbit)[k] for k in ("seen_wrong_before",)}})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.born().certificate, "620802")

    def corrected_when_sold(self, how):
        """No rabbit is locked: its misread number is corrected also when it was sold before its photo was dismissed."""
        rabbit = self.sell(how, self.document, self.path)
        rows = lambda: list(db.HerdTracking.select().where(db.HerdTracking.individual == rabbit.id).dicts())  # noqa: E731
        sales, url = rows(), f"/api/v2/inkorg/{self.queue_item.id}"
        self.dismiss()  # closes the case
        self.assertEqual(self.client.post(f"{url}/lage", json={"state": "tagen"}).status_code, 200)
        for other in ("hjalp", "spec"):  # one who works the genebank, but not this case; one without the inbox
            self.login(other)
            refused = self.client.patch(f"/api/v2/inkorg{self.path}", json={"dismissed": False})
            self.assertIn(refused.status_code, (403, 404, 409), refused.get_json())
        self.login("man")
        self.assertIsNotNone(db.InboxDocument.get_by_id(self.document.id).done_at)
        self.dismiss(False)
        again = {**self.paper_of(rabbit), **self.answers(), "paper_certificate": "620802"}
        resp = self.post(f"{self.path}/spara", **again, seen_wrong=self.shown()["paper_waits"]["event"])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        _, path = self.new_photo()
        resp = self.post(f"{path}/spara", **self.paper_of(rabbit) | {"paper_certificate": "620802"})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual((self.born().certificate, self.born().current_herd.herd), ("620802", "G1"))
        self.assertEqual(rows(), sales)  # as it was

    def test_a_misread_number_is_corrected_when_registered_and_sold(self):
        self.corrected_when_sold("ny_kanin")

    def test_a_misread_number_is_corrected_when_transferred(self):
        self.corrected_when_sold("overlat")

    def test_a_misread_number_is_corrected_when_sold_by_a_request(self):
        self.corrected_when_sold("forsaljningsbegaran")

    def test_any_other_photo_stays_dismissed_after_its_sale(self):
        self.document.doc_type = "overlatelse"
        self.document.save()
        moved = {"individual": self.body["mother"], "herd": "G1", "date": "2025-08-01"}
        resp = self.post(f"{self.path}/overlat", **moved)
        self.assertIn(resp.status_code, (200, 201), resp.get_json())
        for dismissed in (True, False):
            path = f"/api/v2/inkorg{self.path}"
            self.client.post(f"/api/v2/inkorg/{self.queue_item.id}/lage", json={"state": "tagen"})
            self.assertEqual(self.client.patch(path, json={"dismissed": dismissed}).status_code, 200)
        self.assertIsNotNone(db.InboxDocument.get_by_id(self.document.id).done_at)

    def test_an_older_check_does_not_hide_a_certificate_found_wrong_since(self):  # Codex 2026-12-31
        rabbit, _ = self.register_without()
        _, right = self.new_photo()
        self.assertEqual(self.post(f"{right}/spara", **self.paper_of(rabbit)).status_code, 200)
        self.assertEqual(self.masks(right).status_code, 200)
        self.assertIsNotNone(inbox.checked_at(self.born()))
        _, _, path = self.other_case()
        wrong = self.post(f"{path}/spara", **{**self.paper_of(rabbit), **self.answers()})
        self.assertEqual(wrong.status_code, 200, wrong.get_json())
        self.assertEqual(self.warning(rabbit), "vantar")  # and no "Intyget kontrollerat" beside it
        self.assertIsNone(inbox.checked_at(self.born()))
        self.assertEqual(self.masks(right).status_code, 200)  # compared again since
        self.assertIsNotNone(inbox.checked_at(self.born()))
        self.assertIsNone(wrong_certificate.warning(self.born()))

    def test_a_rabbit_registered_anew_after_an_undo_is_compared_again(self):  # Codex 2026-12-31
        rabbit, _ = self.register_without()
        with mock.patch("os.path.isfile", return_value=True):
            undone = self.post(f"{self.path}/angra", individual_id=rabbit.id, number=rabbit.number, reason="Fel far")
            self.assertEqual(undone.status_code, 200, undone.get_json())
            seen = self.shown()["registration_undone"]["id"]
            resp = self.post(f"{self.path}/spara", **self.body, **self.answers(), seen_undo=seen)
        self.assertEqual(resp.status_code, 201, resp.get_json())
        shown = resp.get_json()["document"]
        stale = self.post(f"{self.path}/spara", **self.body, **self.answers())  # a tab from before the undo
        self.assertEqual(stale.status_code, 409, stale.get_json())
        again = self.paper_of(self.born()) | {"seen_wrong": shown["paper_waits"]["event"]}
        for step in ("provspara", "spara"):  # the form shows no undo now, so it sends none
            resp = self.post(f"{self.path}/{step}", **again)
            self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.born().certificate, self.body["paper_certificate"])

    def test_the_registration_of_a_sold_rabbit_is_undone_as_before(self):
        resp = self.post(f"{self.path}/spara", **self.body, **self.answers(), **self.SALE)
        self.assertEqual(resp.status_code, 201, resp.get_json())
        rabbit = self.born()
        undo = {"individual_id": rabbit.id, "number": rabbit.number, "reason": "Fel far"}
        with mock.patch("os.path.isfile", return_value=True):
            resp = self.post(f"{self.path}/angra", **undo)
        self.assertEqual(resp.status_code, 409, resp.get_json())  # the sale is undone first
        self.assertEqual(resp.get_json()["title"], "sold")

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
