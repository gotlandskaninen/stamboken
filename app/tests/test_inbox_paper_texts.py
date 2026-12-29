"""
#729: the certificate's eye colour, claw colour and belly colour. A new rabbit gets them; on a rabbit in Stamboken an
empty one is filled in by the save, another one is changed only on the handler's choice (`registry_changed`), and both
by the rabbit page's rule for who.
"""

from datetime import date
from unittest import mock

import utils.database as db
import utils.inbox as inbox

from tests.test_inbox_reconcile import TYPED, ReconcileTest

NUMBER = "G9001-2411"
TEXTS = {"color_note": "Vit bläs", "eye_color": "Brun", "claw_color": "Ljus", "belly_color": "Vit buk"}
PAPER = {"action": "pappersintyg", "individual": NUMBER, "paper_number": NUMBER, "paper_certificate": "620801"}


class PaperTextsTest(ReconcileTest):
    def setUp(self):
        super().setUp()
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), [(NUMBER, "female", "Elsa")])
        inbox.take(self.queue_item, self.manager, over=False)

    def call(self, verb, body):
        return self.post(f"/{self.queue_item.id}/dokument/{self.document.id}/{verb}", **body)

    def rabbit(self):
        return db.Individual.get(db.Individual.number == NUMBER)

    def stored(self, rabbit=None):
        rabbit = rabbit or self.rabbit()
        return {key: getattr(rabbit, key) for key in TEXTS}

    def has(self, **values):
        db.Individual.update(**values).where(db.Individual.number == NUMBER).execute()

    def rows(self, **typed):
        body = {"mode": "pappersintyg", "individual": NUMBER, **typed}
        return self.reconcile(body=body).get_json()["rows"]

    def save(self, compared, seen=None, verb="spara", **extra):
        body = {**PAPER, "compared": compared, "compared_rabbit": self.rabbit().id, **extra}
        if seen is not None:
            body["registry_changed"] = {"rabbit": self.rabbit().id, **seen}
        return self.call(verb, body)

    def ok(self, resp):
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return resp.get_json()

    def event(self):
        return db.InboxEvent.get(db.InboxEvent.kind == "sparad", db.InboxEvent.item == self.queue_item.id).detail

    def commands(self):
        query = db.IndividualCommand.select().where(db.IndividualCommand.command == "EditDescription")
        return [(command.before, command.after) for command in query]

    def untouched(self, **values):
        self.assertEqual(self.stored(), {**dict.fromkeys(TEXTS), **values})
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual)


class TestNewRabbit(PaperTextsTest):
    def register(self, **extra):
        keys = ("paper_number", "paper_certificate", "sex", "birth_date", "color", "mother", "father")
        body = {key: TYPED[key] for key in keys} | {"action": "ny_kanin", "litter_size": 5, "litter_size6w": 4}
        resp = self.call("spara", body | extra)
        self.assertEqual(resp.status_code, 201, resp.get_json())
        return db.Individual.get_by_id(resp.get_json()["individual"]["id"])

    def test_with_the_fields(self):
        self.assertEqual(self.stored(self.register(**TEXTS)), TEXTS)

    def test_without_them(self):
        self.assertEqual(self.stored(self.register()), dict.fromkeys(TEXTS))


class TestExistingRabbit(PaperTextsTest):
    def test_an_empty_value_is_filled_in_and_logged(self):
        self.has(claw_color="")
        row = self.rows(eye_color="Brun")["eye_color"]
        self.assertEqual((row["status"], row["note"]), ("ingen", "tomt i Stamboken"))
        answer = self.ok(self.save(TEXTS))
        self.assertEqual(self.stored(), TEXTS)
        self.assertEqual(answer["individual"]["eye_color"], "Brun")
        self.assertEqual(self.event()["texts_written"], list(TEXTS))
        [(before, after)] = self.commands()
        self.assertEqual(after, TEXTS)
        self.assertEqual({key: before[key] or "" for key in TEXTS}, dict.fromkeys(TEXTS, ""))

    def test_the_checks_say_what_is_added_and_only_that(self):
        self.has(eye_color="Blå")
        body = {"mode": "pappersintyg", "individual": "G9001-2411", **TEXTS}
        checks = self.reconcile(body=body).get_json()["checks"]
        added = [c["text"] for c in checks if c.get("adds")]
        self.assertEqual(
            added,
            [
                f"Färganteckningen läggs till: {TEXTS['color_note']}.",
                f"Klofärgen läggs till: {TEXTS['claw_color']}.",
                f"Färgen på buken läggs till: {TEXTS['belly_color']}.",
            ],
        )

    def test_nothing_is_promised_for_a_document_that_cannot_be_saved(self):
        db.InboxDocument.update(cert_format="digitalt_v2").where(db.InboxDocument.id == self.document.id).execute()
        body = {"mode": "pappersintyg", "individual": NUMBER, **TEXTS}
        checks = self.reconcile(body=body).get_json()["checks"]
        self.assertFalse([c for c in checks if c.get("adds")])

    def test_the_rabbit_that_has_the_certificate_already(self):
        self.has(certificate="620801")
        self.ok(self.save(TEXTS))
        self.assertEqual(self.stored(), TEXTS)

    def test_the_same_value_or_only_other_capitals_and_spaces_is_no_difference(self):
        self.has(eye_color="Brun", belly_color="Vit  Buk")
        rows = self.rows(eye_color="Brun", belly_color="vit buk ")
        self.assertEqual([rows[k]["status"] for k in ("eye_color", "belly_color")], ["stammer", "stammer"])
        self.ok(self.save({"eye_color": "Brun", "belly_color": "vit buk "}))
        self.assertEqual((self.rabbit().eye_color, self.rabbit().belly_color), ("Brun", "Vit  Buk"))
        self.assertEqual(self.commands(), [])
        self.assertNotIn("texts_written", self.event())

    def test_an_empty_field_takes_nothing_away(self):
        self.has(eye_color="Blå")
        self.assertNotEqual(self.rows(eye_color="")["eye_color"]["status"], "skiljer")
        self.ok(self.save({"eye_color": "", "claw_color": "  "}))
        self.assertEqual((self.rabbit().eye_color, self.rabbit().claw_color), ("Blå", None))

    def test_another_value_waits_for_the_handlers_word(self):
        self.has(eye_color="Blå")
        self.assertEqual(self.rows(eye_color="Brun")["eye_color"]["status"], "skiljer")
        resp = self.save({"eye_color": "Brun"})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("Ögonfärg", resp.get_json()["detail"])
        self.untouched(eye_color="Blå")

    def test_stamboken_stands(self):
        self.has(eye_color="Blå")
        self.ok(self.save({"eye_color": "Brun"}, registry_kept={"eye_color": "Blå"}))
        self.assertEqual(self.rabbit().eye_color, "Blå")
        self.assertEqual(self.event()["registry_kept"], ["eye_color"])

    def test_the_paper_is_right(self):
        self.has(eye_color="Blå")
        self.ok(self.save({"eye_color": "Brun", "claw_color": "Ljus"}, {"eye_color": "Blå"}))
        self.assertEqual((self.rabbit().eye_color, self.rabbit().claw_color), ("Brun", "Ljus"))
        [(before, after)] = self.commands()
        self.assertEqual((before["eye_color"], after["eye_color"]), ("Blå", "Brun"))

    def test_the_name_and_a_text_together(self):
        self.has(eye_color="Blå")
        self.ok(self.save({"name": "Elsie", "eye_color": "Brun"}, {"name": "Elsa", "eye_color": "Blå"}))
        self.assertEqual((self.rabbit().name, self.rabbit().eye_color), ("Elsie", "Brun"))
        self.assertEqual((self.event()["name_to"], self.event()["texts_written"]), ("Elsie", ["eye_color"]))

    def test_changed_in_stamboken_before_the_save(self):
        for name, seen in (("after the choice", {"eye_color": "Blå"}), ("an empty one filled in", None)):
            with self.subTest(name):
                self.has(eye_color="Grön")
                resp = self.save({"eye_color": "Brun"}, seen)
                self.assertEqual(resp.status_code, 409, resp.get_json())
                self.untouched(eye_color="Grön")

    def test_a_refused_certificate_writes_nothing(self):
        resp = self.save(TEXTS, paper_certificate="C-G9001-2211")  # the mother's
        self.assertGreaterEqual(resp.status_code, 400, resp.get_json())
        self.untouched()

    def test_another_shape_or_too_long_is_refused(self):
        for compared, seen in (
            ({"eye_color": "  "}, {"eye_color": ""}),
            ({}, {"eye_color": ""}),
            ({"eye_color": "Brun"}, {"color_note": ""}),
            ({"eye_color": "x" * 101}, None),
        ):
            with self.subTest(compared=compared, seen=seen):
                self.assertEqual(self.save(compared, seen).status_code, 400)
                self.untouched()

    def test_the_trial_says_what_is_written_and_writes_nothing(self):
        self.has(eye_color="Blå")
        plan = self.ok(self.save(TEXTS, {"eye_color": "Blå"}, verb="provspara"))["plan"]
        self.assertIn("Ögonfärgen ändras från Blå till Brun.", plan)
        self.assertIn("Klofärgen läggs till: Ljus.", plan)
        self.assertIn("Namn, kön, färg, kull och föräldrar jämförs bara. De ändras inte på kaninen.", plan)
        self.untouched(eye_color="Blå")

    def test_the_trial_of_a_certificate_already_there(self):
        self.has(certificate="620801")
        plan = self.ok(self.save(TEXTS, verb="provspara"))["plan"]
        self.assertEqual(plan[0], f"{NUMBER} har redan intyget 620801. Fotot kopplas till den.")

    def test_a_number_that_passed_to_another_rabbit_fills_in_nothing(self):
        resp = self.save(TEXTS, compared_rabbit=self.r["G9001-2211"].id)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.untouched()

    def test_a_kept_value_changed_before_the_lock_is_refused(self):
        self.has(eye_color="Grön")  # the table's check, made before the lock, saw Blå
        with mock.patch("utils.inbox_reconcile.kept_rows", return_value=["eye_color"]):
            resp = self.save({"eye_color": "Brun"}, registry_kept={"eye_color": "Blå"})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.untouched(eye_color="Grön")

    def test_a_kept_value_changed_to_the_papers_before_the_lock_is_refused(self):
        self.has(eye_color="Brun")
        with mock.patch("utils.inbox_reconcile.kept_rows", return_value=["eye_color"]):
            resp = self.save({"eye_color": "Brun"}, registry_kept={"eye_color": "Blå"})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.untouched(eye_color="Brun")

    def test_a_long_stored_text_can_be_kept_or_matched(self):
        long = "x" * 130
        self.has(belly_color=long)
        self.assertEqual(self.rows(belly_color=long)["belly_color"]["status"], "stammer")
        self.ok(self.save({"belly_color": "Vit"}, registry_kept={"belly_color": long}))
        self.assertEqual(self.rabbit().belly_color, long)

    def test_an_owner_of_the_same_herd_code_in_the_other_genebank_saves_without_the_texts(self):
        self.has(certificate=None)
        twin = db.Herd.create(genebank=self.genebanks[1], herd="G9001", herd_name="Tvilling")
        self.helper.add_role("owner", twin.id)
        inbox.take(self.queue_item, self.helper, over=True)
        self.login("hjalp")
        self.assertFalse(self.rows(eye_color="Brun")["eye_color"]["may_change"])
        self.ok(self.save(TEXTS))
        self.assertEqual(self.stored(), dict.fromkeys(TEXTS))

    def as_helper(self):
        self.has(certificate=None)  # hers to add
        inbox.take(self.queue_item, self.helper, over=True)
        self.login("hjalp")

    def test_a_helper_saves_the_certificate_but_fills_in_nothing(self):
        self.as_helper()
        row = self.rows(eye_color="Brun")["eye_color"]
        self.assertEqual((row["may_change"], row["note"]), (False, "tomt i Stamboken, och du får inte ändra"))
        body = {"mode": "pappersintyg", "individual": NUMBER, "eye_color": "Brun"}
        checks = self.reconcile(body=body).get_json()["checks"]
        self.assertFalse([c for c in checks if c.get("adds")])
        self.ok(self.save(TEXTS))
        self.assertEqual((self.rabbit().certificate, self.stored()), ("620801", dict.fromkeys(TEXTS)))
        self.assertEqual(self.commands(), [])

    def test_a_helper_is_told_before_saving_that_the_texts_are_left(self):
        self.as_helper()
        lines = self.ok(self.save({"eye_color": "Brun"}, verb="provspara"))["plan"]
        self.assertIn("Ögonfärgen sparas inte: du får inte ändra kaninen.", lines)
        self.untouched()

    def test_a_helper_may_not_change_a_value(self):
        self.as_helper()
        self.has(eye_color="Blå")
        resp = self.save({"eye_color": "Brun"}, {"eye_color": "Blå"})
        self.assertEqual(resp.status_code, 403, resp.get_json())
        self.assertEqual(resp.get_json()["detail"], f"Du får inte ändra ögonfärgen på {NUMBER}.")
        self.untouched(eye_color="Blå")

    def test_someone_who_does_not_work_the_queue(self):
        self.login("owner")
        self.assertEqual(self.save(TEXTS).status_code, 403)
        self.untouched()
