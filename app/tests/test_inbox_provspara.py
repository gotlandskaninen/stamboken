"""
POST …/provspara: what …/spara would write, from the save itself run and rolled back ("När du sparar", Jonas
2026-11-30). The synthetic registry of test_inbox_proposal (G9001–G9004, M9005); no real certificate or number.
"""

from datetime import date
from unittest import mock

import peewee
import utils.database as db
import utils.inbox as inbox
from blueprints.inbox import AFTER_SAVE
from psycopg2.errors import LockNotAvailable

from tests.test_inbox_reconcile import TYPED, ReconcileTest

PARENTS = "far G9003-2311, mor G9001-2211, född 2025-05-10"
SAME = "Namn, kön, färg, kull och föräldrar jämförs bara. De ändras inte på kaninen."
# No reading here: the number is the handler's (#602).
HAND_TYPED = "Numret G9001-2511 är inskrivet för hand. Kontrollera det mot intyget."
KEPT = (db.Individual, db.Breeding, db.HerdTracking, db.InboxOperation, db.InboxEvent, db.AuditLog)


ON_RABBIT = [
    f"Namnet läggs till: {TYPED['name']}.",
    "Könet läggs till: hona.",
    f"Färgen läggs till: {TYPED['color']}.",
    "Pälsen läggs till: normal.",
]


class TrialTest(ReconcileTest):
    def setUp(self):
        super().setUp()
        inbox.take(self.queue_item, self.manager, over=False)

    def body(self, **changes):
        keys = ("paper_number", "paper_certificate", "name", "sex", "birth_date", "color", "mother", "father")
        return (
            {key: TYPED[key] for key in keys} | {"action": "ny_kanin", "litter_size": 5, "litter_size6w": 4} | changes
        )

    def call(self, verb, body):
        return self.post(f"/{self.queue_item.id}/dokument/{self.document.id}/{verb}", **body)

    def trial(self, body):
        resp = self.call("provspara", body)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return resp.get_json()

    def state(self):
        document = db.InboxDocument.get_by_id(self.document.id)
        rabbits = {r.number: (r.certificate, r.digital_certificate) for r in db.Individual.select()}
        litters = {b.id: (b.litter_size, b.litter_size6w, b.litter_size6w_preliminary) for b in db.Breeding.select()}
        saved = (document.individual_id, document.saved_certificate, document.saved_number, document.buyer_member_id)
        return [m.select().count() for m in KEPT], rabbits, litters, saved


class TestNothingIsKept(TrialTest):
    def test_no_path_keeps_a_row_or_rebuilds_a_cache(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), [("G9001-2411", "female", "Elsa")])
        bodies = {
            "a new litter": self.body(),
            "a refusal": self.body(litter_size6w=6),
            "the number dialog": self.body(paper_number="G9001-2421"),  # another year: kull 2 would fit (#490)
            "a paper certificate": {
                "action": "pappersintyg",
                "individual": "G9001-2411",
                "paper_number": "G9001-2411",
                "paper_certificate": "620801",
            },
            "a link": {
                "action": "pappersintyg",
                "individual": "G9001-2411",
                "paper_number": "G9001-2411",
                "paper_certificate": "C-G9001-2411",
            },
        }
        refused = {"a new litter": False, "a refusal": True, "the number dialog": True}
        before = self.state()
        with mock.patch("utils.cache_invalidation.trigger_invalidation") as rebuild:
            for name, body in bodies.items():
                with self.subTest(name):
                    self.assertEqual(self.trial(body)["refused"], refused.get(name, False))  # the writes were made
                    self.assertEqual(self.state(), before)
        rebuild.assert_not_called()


class TestBusy(TrialTest):
    def test_a_lock_held_elsewhere_is_waited_on_two_seconds_then_busy(self):
        waited = []

        def blocked(*args, **kwargs):
            waited.append(db.DB_PROXY.execute_sql("SHOW lock_timeout").fetchone()[0])
            try:
                raise LockNotAvailable("canceling statement due to lock timeout")
            except LockNotAvailable as exc:
                raise peewee.OperationalError(exc) from exc  # as peewee wraps psycopg2's

        with mock.patch("blueprints.inbox._save", side_effect=blocked):
            self.assertEqual(self.trial(self.body()), {"plan": [], "refused": False, "busy": True})
        self.assertEqual(waited, ["2s"])
        self.assertNotEqual(db.DB_PROXY.execute_sql("SHOW lock_timeout").fetchone()[0], "2s")  # SET LOCAL only

    def test_another_database_error_is_not_called_busy(self):
        with mock.patch("blueprints.inbox._save", side_effect=peewee.OperationalError("server closed")):
            with self.assertRaises(peewee.OperationalError):
                self.call("provspara", self.body())


class TestTheTrialSaysWhatSparaWrites(TrialTest):
    def test_a_number_the_sender_wrote_or_the_reading_saw_is_not_typed_by_hand(self):
        where = db.InboxDocument.id == self.document.id
        for changes in (
            {"transcription": {"genbanksnr": "G9001 2511"}},
            {"transcription": {"genbanksnr": "g9001", "ar_kull_individ": "2511"}},
            {
                "transcription": None,
                "interpretation_status": "klar",
                "proposal": {"fields": {"paper_number": {"value": None, "source": "osäker", "read": "G9001 2511"}}},
            },
        ):
            with self.subTest(changes=changes):
                db.InboxDocument.update(**changes).where(where).execute()
                plan = self.trial(self.body())["plan"]
                self.assertNotIn("inskrivet för hand", " ".join(plan))

    def test_a_new_litter(self):
        trial = self.trial(self.body())
        self.assertEqual(
            trial,
            {
                "refused": False,
                "plan": [
                    "Kaninen registreras som G9001-2511 med pappersintyg 50501.",
                    *ON_RABBIT,
                    HAND_TYPED,
                    f"En ny kull skapas, kull 1 år 2025 i G9001: {PARENTS}. Parningsdatum blir 2025-04-09.",
                    "Kullen har sedan 5 födda och 4 levande efter 6 veckor.",
                    AFTER_SAVE,
                ],
            },
        )
        saved = self.call("spara", self.body())
        self.assertEqual(saved.status_code, 201, saved.get_json())
        rabbit = db.Individual.get(db.Individual.number == "G9001-2511")
        litter = db.Breeding.get_by_id(rabbit.breeding_id)
        self.assertEqual((rabbit.name, rabbit.color.name, rabbit.sex), (TYPED["name"], TYPED["color"], "female"))
        self.assertEqual(
            (litter.litter_number, litter.breeding_herd_id.herd, litter.breed_date, litter.litter_size),
            (1, "G9001", date(2025, 4, 9), 5),
        )

    def test_the_colours_off_the_paper_are_listed_as_saved(self):
        texts = {"eye_color": " brun ", "claw_color": "brun", "belly_color": "vit"}
        plan = self.trial(self.body(**texts))["plan"]
        for line in (
            "Ögonfärgen läggs till: brun.",
            "Klofärgen läggs till: brun.",
            "Färgen på buken läggs till: vit.",
        ):
            self.assertIn(line, plan)
        saved = self.call("spara", self.body(**texts))
        self.assertEqual(saved.status_code, 201, saved.get_json())
        rabbit = db.Individual.get(db.Individual.number == "G9001-2511")
        self.assertEqual((rabbit.eye_color, rabbit.claw_color, rabbit.belly_color), ("brun", "brun", "vit"))

    def test_an_existing_litter_and_its_unconfirmed_count(self):
        litter = self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)[0]
        db.Breeding.update(litter_size6w_preliminary=True).where(db.Breeding.id == litter.id).execute()
        trial = self.trial(self.body())
        self.assertEqual(
            trial["plan"][6:8],
            [
                f"Kaninen läggs i kull 1 år 2025 i G9001: {PARENTS}. Ingen ny kull skapas.",
                "Kullen har sedan 5 födda och 4 levande efter 6 veckor.",
            ],
        )
        self.assertEqual(self.call("spara", self.body()).status_code, 201)
        self.assertEqual(db.Breeding.get_by_id(litter.id).litter_size6w, 4)

    def test_a_refusal_is_the_saves_own(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=3)
        refusal = {"title": "Ogiltig begäran", "detail": "Kullen har 3 födda i Stamboken."}
        self.assertEqual(self.trial(self.body()), {"plan": [], "refused": True, "problem": refusal})
        saved = self.call("spara", self.body())
        self.assertEqual((saved.status_code, saved.get_json()["detail"]), (400, "Kullen har 3 födda i Stamboken."))

    def test_the_date_rules_of_a_new_litter(self):
        # The parents' litter born two days off: a second one within 26 days is refused, not created.
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 12), [], size=5)
        trial = self.trial(self.body())
        saved = self.call("spara", self.body())
        self.assertEqual(saved.status_code, 400)
        self.assertEqual(trial["problem"]["detail"], saved.get_json()["detail"])

    def test_a_rule_key_comes_as_the_problem_the_form_words(self):
        # A litter whose confirmed count alive at 6 weeks is used up by certified rabbits: a bare rule key.
        litter = self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)[0]
        db.Breeding.update(litter_size6w=1).where(db.Breeding.id == litter.id).execute()
        db.Individual.create(
            origin_herd=self.h["G9001"], breeding=litter, number="G9001-2512", sex="male", certificate="620900"
        )
        trial = self.trial(self.body(litter_size6w=1))
        self.assertEqual((trial["plan"], trial["refused"]), ([], True))
        saved = self.call("spara", self.body(litter_size6w=1))
        self.assertEqual(trial["problem"]["detail"], saved.get_json()["detail"])

    def test_a_litter_without_parents_in_stamboken_is_named_without_them(self):
        litter = db.Breeding.create(
            breeding_herd_id=self.h["G9001"],
            birth_date=date(2025, 5, 10),
            breed_date=date(2025, 4, 9),
            litter_size=5,
            litter_size6w=4,
            litter_number=1,
        )
        trial = self.trial(self.body(breeding_id=litter.id))  # never the 500 of a missing parent
        self.assertFalse(trial["refused"], trial)
        self.assertIn("far okänd, mor okänd", trial["plan"][6])

    def test_a_number_the_litter_does_not_give_opens_the_dialog(self):
        self.litter("G9001", "G9004-2112", "G9004-2011", date(2025, 3, 1), [])  # kull 1, born before (#490)
        trial = self.trial(self.body())  # the paper says kull 1
        self.assertEqual(
            trial,
            {
                "plan": [
                    "Individnumret på pappret är inte det Stamboken ger. Stamboken ger G9001-2521. "
                    "När du sparar öppnas rutan där du väljer."
                ],
                "refused": True,
            },
        )

    def test_a_conflict_of_the_same_number_does_not_say_the_numbers_differ(self):
        # The paper's number is the one Stamboken gives; a sibling in the litter has none: the dialog still opens.
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [("G9001-2512", "male", "Bror")], size=5)
        db.Individual.update(certificate=None).where(db.Individual.number == "G9001-2512").execute()
        trial = self.trial(self.body())
        saved = self.call("spara", self.body())
        self.assertEqual((saved.status_code, saved.get_json()["title"]), (409, "number_conflict"))
        self.assertEqual(saved.get_json()["stamboken_number"], "G9001-2511")
        self.assertEqual(
            trial,
            {
                "plan": ["Pappret och Stamboken stämmer inte överens. När du sparar öppnas rutan där du väljer."],
                "refused": True,
            },
        )


class TestAPaperCertificate(TrialTest):
    def setUp(self):
        super().setUp()
        rabbits = [
            ("G9001-2411", "female", "Elsa", {"certificate": "620777"}),
            ("G9001-2412", "male", "Ebbe", {"certificate": None}),
            ("G9001-2413", "male", "Edvin", {"certificate": None, "digital_certificate": 9001}),
        ]
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), rabbits)

    def plan(self, number, certificate, paper=None):
        body = {
            "action": "pappersintyg",
            "individual": number,
            "paper_number": paper or number,
            "paper_certificate": certificate,
        }
        return self.trial(body)

    def test_each_kind_of_certificate(self):
        cases = (
            ("G9001-2412", "620801", "G9001-2412 får pappersintyget 620801."),
            ("G9001-2413", "620802", "G9001-2413 får pappersintyget 620802, som ersätter det digitala intyget."),
            ("G9001-2411", "620803", "G9001-2411 har intyg 620777 i Stamboken. Det ersätts av 620803."),
            (
                "G9001-2411",
                "620777",
                "G9001-2411 har redan intyget 620777. Inget ändras på kaninen, men fotot kopplas till den.",
            ),
        )
        for number, certificate, line in cases:
            with self.subTest(number=number, certificate=certificate):
                self.assertEqual(self.plan(number, certificate), {"plan": [line, SAME, AFTER_SAVE], "refused": False})

    def test_what_the_save_refuses(self):
        # Another rabbit's number on the paper: the save refuses, and no dialog opens for a rabbit in Stamboken.
        trial = self.plan("G9001-2412", "620801", paper="G9001-2419")
        self.assertEqual((trial["refused"], trial["plan"]), (True, []))
        # A number another rabbit holds, and a helper replacing a certificate.
        self.assertTrue(self.plan("G9001-2412", "620777")["refused"])
        db.InboxItem.update(assigned_to=self.helper).where(db.InboxItem.id == self.queue_item.id).execute()
        self.login("hjalp")
        trial = self.plan("G9001-2411", "620803")
        self.assertTrue(trial["refused"], trial)
        self.assertTrue(trial["problem"]["detail"], trial)
