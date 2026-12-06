"""A retry of a registration with its registration_key finds the rabbit it made (#426, utils/registration.py).

isort:skip_file
"""

import json
import os
import uuid
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.database as db  # noqa: E402
from utils import registration  # noqa: E402

from tests.database_test import DatabaseTest  # noqa: E402
from tests.test_individual_v2_shortcut import URL, ShortcutMixin  # noqa: E402

KEY = str(uuid.UUID(int=1, version=4))  # built, so that the secret scanner sees no key
OTHER_KEY = str(uuid.UUID(int=2, version=4))
ISSUE = "utils.registration._issue_digital_certificate"


class TestRegistrationKey(ShortcutMixin, DatabaseTest):
    def setUp(self):
        super().setUp()
        db.User.update(fullname="Test Namn").where(db.User.id == self.owner.id).execute()  # may sign
        self._login()

    def _digital(self, **overrides):
        body = self._body(registration_key=KEY, certificate_type="digital", **overrides)
        return {k: v for k, v in body.items() if k not in ("paper_certificate", "paper_number")}

    def _post(self, body, status):
        response = self.client.post(URL, json=body)
        self.assertEqual(response.status_code, status, response.get_json())
        return response.get_json()

    def test_the_key_is_saved_and_never_in_a_response(self):
        data = self._post(self._body(registration_key=KEY.upper()), 201)
        self.assertEqual(db.Individual.get(db.Individual.number == data["individual"]["number"]).registration_key, KEY)
        self.assertNotIn("registration_key", json.dumps(data))
        number = data["individual"]["number"]
        for url in (f"/api/v2/individual/{number}", "/api/individuals"):
            read = self.client.get(url)
            self.assertEqual(read.status_code, 200, url)
            self.assertNotIn(KEY, json.dumps(read.get_json()), url)

    def test_a_key_that_is_not_a_uuid_is_refused_and_a_call_without_one_is_as_before(self):
        for bad in ("abc", 5, ""):
            data = self._post(self._body(registration_key=bad), 400)
            self.assertEqual(data["field"], "registration_key")
        self.assertEqual(db.Individual.select().where(db.Individual.registration_key.is_null(False)).count(), 0)
        self._post(self._body(), 201)

    def test_a_retry_with_the_same_key_returns_the_rabbit_and_writes_nothing(self):
        first = self._post(self._body(registration_key=KEY), 201)
        before = (db.Individual.select().count(), db.Breeding.select().count())
        again = self._post(self._body(registration_key=KEY), 200)
        self.assertEqual(again["individual"]["number"], first["individual"]["number"])
        self.assertEqual((again["certificate"], again["certificate_error"]), ("SC-1", None))
        self.assertEqual(again["breeding"]["id"], first["breeding"]["id"])
        self.assertEqual((db.Individual.select().count(), db.Breeding.select().count()), before)

    def test_a_retry_through_the_litters_id_and_through_the_promote_route(self):
        litter = self._litter(date_of(BIRTH_OLD), 1)
        body = {"breeding_id": litter.id, "sex": "female", "color": "bleighe", "certificate_type": "paper"}
        body |= {"paper_certificate": "BK-1", "paper_number": "G1-2511", "registration_key": KEY}
        first = self._post(body, 201)
        self.assertEqual(self._post(body, 200)["individual"]["number"], first["individual"]["number"])
        row = db.Bunny.create(breeding=litter, slot_order=1, observed_sex="male")
        promote = {"certificate_type": "paper", "paper_certificate": "BK-2", "paper_number": "G1-2512"}
        promote |= {"sex": "male", "color": "bleighe", "registration_key": OTHER_KEY}
        done = self.client.post(f"/api/v2/bunny/{row.id}/promote", json=promote)
        self.assertEqual(done.status_code, 201, done.get_json())
        retry = self.client.post(f"/api/v2/bunny/{row.id}/promote", json=promote)
        self.assertEqual(retry.status_code, 200, retry.get_json())
        self.assertEqual(retry.get_json()["individual"]["number"], done.get_json()["individual"]["number"])
        self.assertEqual(db.Individual.select().where(db.Individual.breeding == litter).count(), 2)

    def test_a_digital_registration_whose_certificate_failed_issues_it_on_the_retry(self):
        with mock.patch(ISSUE, side_effect=[RuntimeError("signeringen nere"), 100500]) as issue:
            first = self._post(self._digital(), 201)
            self.assertEqual(first["certificate_error"]["title"], "certificate_issuance_failed")
            again = self._post(self._digital(), 200)
            self.assertEqual((again["certificate"], again["certificate_error"]), ("100500", None))
            self.assertEqual(again["individual"]["number"], first["individual"]["number"])
            self.assertEqual(issue.call_count, 2)
            # once the rabbit has its certificate, a further retry returns it and signs nothing
            db.Individual.update(digital_certificate=100500).where(
                db.Individual.number == first["individual"]["number"]
            ).execute()
            third = self._post(self._digital(), 200)
            self.assertEqual((third["certificate"], third["certificate_error"]), ("100500", None))
            self.assertEqual(issue.call_count, 2)
        self.assertEqual(db.Individual.select().where(db.Individual.registration_key == KEY).count(), 1)

    def test_the_same_key_with_other_particulars_is_a_409_naming_the_number(self):
        first = self._post(self._body(registration_key=KEY), 201)
        number = first["individual"]["number"]
        data = self._post(self._body(registration_key=KEY, sex="male"), 409)
        self.assertEqual((data["title"], data["number"]), ("registration_key_reused", number))
        self.assertEqual(
            data["detail"], f"Kaninen registrerades redan som {number}. Ändra uppgifterna på kaninens sida."
        )
        for other in ({"paper_certificate": "SC-2"}, {"color": "blue"}):
            with self.subTest(other=other):
                self.assertEqual(self._post(self._body(registration_key=KEY, **other), 409)["number"], number)
        self.assertEqual(self._post(self._digital(), 409)["number"], number)  # paper registered, digital asked

    def test_a_key_of_another_litter_or_a_voided_rabbit_is_a_409_without_a_number(self):
        first = self._post(self._body(registration_key=KEY), 201)
        number = first["individual"]["number"]
        elsewhere = self._post(self._body(registration_key=KEY, birth_date="2025-09-20", paper_certificate="SC-9"), 409)
        self.assertEqual(elsewhere["title"], "registration_key_reused")
        self.assertNotIn("number", elsewhere)
        self.assertNotIn(number, elsewhere["detail"])
        db.Individual.update(voided=True).where(db.Individual.number == number).execute()
        voided = self._post(self._body(registration_key=KEY), 409)
        self.assertEqual(voided["title"], "registration_key_reused")
        self.assertNotIn("number", voided)

    def test_a_lost_answer_for_a_new_litter_finds_the_key_under_the_locks(self):
        plans = []
        planned = registration._plan_new_litter

        def spy(*args, **kwargs):
            plans.append(planned(*args, **kwargs))
            return plans[-1]

        with mock.patch.object(registration, "_plan_new_litter", spy):
            first = self._post(self._body(registration_key=KEY), 201)
        self.assertIsNone(plans[0][0])  # a litter to be created
        # the retry planned before the first call committed: without the key it is litter_registered_meanwhile
        with mock.patch.object(registration, "_plan_new_litter", return_value=plans[0]):
            retry = self._post(self._body(registration_key=KEY), 200)
        self.assertEqual(retry["individual"]["number"], first["individual"]["number"])
        self.assertEqual(db.Individual.select().where(db.Individual.registration_key == KEY).count(), 1)
        with mock.patch.object(registration, "_plan_new_litter", return_value=plans[0]):
            data = self._post(self._body(registration_key=OTHER_KEY, paper_certificate="SC-3"), 409)
        self.assertEqual(data["title"], "litter_registered_meanwhile")

    def test_two_calls_that_both_missed_the_lookup_are_stopped_by_the_unique_index(self):
        litter = self._litter(date_of(BIRTH_OLD), 1)
        body = {"breeding_id": litter.id, "sex": "female", "color": "bleighe", "certificate_type": "digital"}
        body |= {"litter_size6w": 5, "registration_key": KEY}
        with mock.patch(ISSUE, return_value=100501):
            self._post(body, 201)
            with mock.patch.object(registration, "_known_key", return_value=None):
                data = self._post(body, 409)
        self.assertEqual(data["title"], "registration_key_reused")
        self.assertNotIn("number", data)
        self.assertEqual(db.Individual.select().where(db.Individual.breeding == litter).count(), 1)

    def test_a_retry_after_the_right_to_the_herd_is_lost_is_a_403_not_the_rabbit(self):
        shortcut = self._body(registration_key=KEY)
        first = self._post(shortcut, 201)
        by_id = {k: v for k, v in shortcut.items() if k not in ("mother", "father", "birth_date")}
        by_id["breeding_id"] = first["breeding"]["id"]
        self.owner.remove_role("owner", self.herds[0].id)
        self._login()
        for retry in (shortcut, by_id):
            data = self._post(retry, 403)
            self.assertEqual(data["title"], "Forbidden")
            self.assertNotIn(first["individual"]["number"], json.dumps(data))


BIRTH_OLD = "2025-03-25"


def date_of(text):
    from datetime import date

    return date.fromisoformat(text)
