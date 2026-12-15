"""#542: answers about a purchase wait in the yearly report until the herd confirms them."""

import json
from datetime import date

import utils.database as db

from tests.ht_helpers import ht_row
from tests.test_arsrapport_kopbegaran import BASE, ReportRequestTest


class TestWaitingRabbits(ReportRequestTest):
    def setUp(self):
        super().setUp()
        self.open_link()
        request = self.ask()
        self.assertEqual(request.status_code, 201, request.get_json())
        self.request_id = request.get_json()["id"]
        self.key = str(self.a.id)
        self.entry = {"val": "kvar", "vikt": 2.8}

    def save(self, data, **version):
        return self.client.put(f"{BASE}/utkast", json={"data": data, **version})

    def send(self, **fields):
        return self.client.post(f"{BASE}/skicka", json=self.body(**fields))

    def test_link_shows_the_requested_rabbit_once_and_an_open_notice(self):
        for rabbit in (self.a, self.b):
            item = db.InboxItem.create(
                kind="kontroll",
                state="ny",
                genebank=self.gotland,
                herd=self.h,
                ref_type="kopanmalan",
                ref_data={
                    "number": rabbit.number,
                    "from_herd": "G9002",
                    "date": "2025-05-14",
                    "individual_id": rabbit.id,
                },
            )
        view = self.view()
        self.assertEqual(view["rabbits"], [])
        requested, notified = view["vantande"]
        self.assertEqual(
            requested,
            {
                "individual_id": self.a.id,
                "number": self.a.number,
                "name": "Kanel",
                "sex": self.a.sex,
                "from": "G9002",
                "source": "begaran",
                "svar": None,
            },
        )
        self.assertEqual(
            (notified["individual_id"], notified["from"], notified["source"]), (self.b.id, "G9002", "anmalan")
        )
        item.ref_data = {**item.ref_data, "date": "2024-12-31"}
        item.save()
        self.assertEqual([r["individual_id"] for r in self.view()["vantande"]], [self.a.id])
        item.ref_data = {**item.ref_data, "date": "2025-05-14"}
        item.save()
        # A later transfer can leave the notice open while the buyer already holds the rabbit.
        ht_row("TRANSFER", herd=self.h, individual=self.b, herd_tracking_date=date(2026, 1, 2))
        self.assertEqual([r["individual_id"] for r in self.view()["vantande"]], [self.a.id])

    def test_draft_and_submission_keep_the_answer_without_writing_the_register(self):
        data = {"vantande": {self.key: {"val": "dod", "dod": {"ar": 2025, "manad": 12}}}}
        saved = self.save(data)
        self.assertEqual(saved.status_code, 200, saved.get_json())
        view = self.view()
        self.assertEqual(view["vantande"][0]["svar"], view["draft"]["data"]["vantande"][self.key])
        self.assertEqual(view["vantande"][0]["svar"]["dod"]["manad"], 12)
        sent = self.send(**data)
        self.assertEqual(sent.status_code, 200, sent.get_json())
        view = self.view()
        answer = view["report"]["submitted"]["vantande"][self.key]
        self.assertEqual((answer["val"], answer["dod"]["ar"], answer["dod"]["dag"]), ("dod", 2025, None))
        self.assertEqual(view["vantande"][0]["svar"], answer)
        report = db.YearlyHerdReport.get_by_id(view["report"]["id"])
        self.assertEqual(json.loads(report.data)["vantande"][self.key], answer)
        self.assertIsNone(db.Individual.get_by_id(self.a.id).death_date)

    def test_submission_needs_no_answer_for_a_waiting_rabbit(self):
        sent = self.send()
        self.assertEqual(sent.status_code, 200, sent.get_json())
        view = self.view()
        self.assertIsNone(view["vantande"][0]["svar"])
        self.assertEqual(view["report"]["submitted"]["rabbits"], {})
        self.assertNotIn("vantande", view["report"]["submitted"])  # stored as before waiting rabbits

    def test_waiting_death_cannot_precede_the_sale(self):
        # Both have a notice. The request for a takes precedence over its earlier notice.
        for rabbit in (self.a, self.b):
            db.InboxItem.create(
                kind="kontroll",
                state="ny",
                genebank=self.gotland,
                herd=self.h,
                ref_type="kopanmalan",
                ref_data={
                    "number": rabbit.number,
                    "from_herd": "G9002",
                    "date": "2025-05-10",
                    "individual_id": rabbit.id,
                },
            )
        for rabbit, sale_day in ((self.a, 14), (self.b, 10)):
            for parts, valid in (
                ({"manad": 5, "dag": sale_day - 1}, False),
                ({"manad": 4}, False),
                ({"manad": 5, "dag": sale_day}, True),
                ({"manad": 5}, True),
                ({}, True),
            ):
                with self.subTest(rabbit=rabbit.number, parts=parts):
                    body = self.body(vantande={str(rabbit.id): {"val": "dod", "dod": {"ar": 2025, **parts}}})
                    result = self.client.post(f"{BASE}/torrkorning", json=body)
                    self.assertEqual(result.status_code, 200, result.get_json())
                    refusal = {
                        "individual_id": rabbit.id,
                        "code": "dodsdatum_ogiltigt",
                        "message": f"Kaninen köptes {sale_day} maj 2025. Den kan inte ha dött före köpet.",
                    }
                    self.assertEqual(result.get_json()["refusals"], [] if valid else [refusal])

    def test_only_waiting_ids_and_choices_are_accepted(self):
        for key, entry in (
            (str(self.b.id), self.entry),
            (self.key, {"val": "ej_angiven"}),
            (self.key, {"val": "sald"}),
        ):
            data = {"vantande": {key: entry}}
            for response in (self.save(data), self.send(**data)):
                self.assertEqual((response.status_code, response.get_json().get("field")), (400, "vantande"), data)
        for entry, code in (
            ({"val": "kvar"}, "vikt_saknas"),
            ({"val": "kvar", "vikt": 21}, "vikt_ogiltig"),
            ({"val": "dod", "dod": {"ar": 2027}}, "dodsdatum_ogiltigt"),
        ):
            refused = self.send(vantande={self.key: entry})
            self.assertEqual(refused.status_code, 422, refused.get_json())
            self.assertEqual(refused.get_json()["refusals"][0]["code"], code)

    def test_approval_prefills_the_list_and_the_member_confirms_the_answer(self):
        sent = self.send(vantande={self.key: self.entry})
        self.assertEqual(sent.status_code, 200, sent.get_json())
        approved = self.answer(self.request_id, "godkann", self.seller_user)
        self.assertEqual(approved.status_code, 200, approved.get_json())
        self.open_link()
        view = self.view()
        self.assertEqual(view["vantande"], [])
        [row] = view["rabbits"]
        self.assertEqual((row["id"], row["svar"]["vikt"]), (self.a.id, 2.8))
        weights = db.Weight.select().where(db.Weight.individual == self.a)
        self.assertFalse(weights.exists())
        self.assertEqual(view["report"]["submitted"]["rabbits"], {})
        revision = view["report"]["revision"]
        saved = self.save({"rabbits": {self.key: {"val": "kvar", "vikt": 3.1}}}, revision=revision)
        self.assertEqual(saved.status_code, 200, saved.get_json())
        self.assertFalse(weights.exists())
        sent = self.send(rabbits=self.view()["draft"]["data"]["rabbits"], revision=revision)
        self.assertEqual(sent.status_code, 200, sent.get_json())
        self.assertEqual(weights.get().weight, 3.1)
