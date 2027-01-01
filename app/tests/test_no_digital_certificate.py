"""#919: no digital certificate is issued while the paper one is wrong, whichever way it is asked for."""

from unittest import mock

import utils.database as db
import utils.inbox as inbox
import utils.registration as registration
from utils.individual_number_v2 import RosterActionError
from utils.registration_undo import correct_registration, registration_status
from utils.wrong_certificate import NO_DIGITAL, NO_DIGITAL_YET

from tests.ht_helpers import ht_row
from tests.test_wrong_certificate import OWN, Table


class TestNoDigitalCertificate(Table):
    def asks_for(self, verb, rabbit, body=None):
        """The breeder's call, with the PDF left out: (status, the answer)."""
        self.login("uppf")
        call = self.client.post if verb == "issue" else self.client.patch
        with mock.patch("blueprints.certificates.generate_and_store", return_value=(None, None)):
            with mock.patch("blueprints.certificates._cert_entity", return_value={}):
                resp = call(f"/api/v2/certificates/{verb}/{rabbit.number}", json=body or {})
        self.login("man")
        return resp.status_code, resp.get_json().get("detail")

    def page(self, rabbit, who="uppf"):
        self.login(who)
        page = self.client.get(f"/api/v2/individual/{rabbit.number}").get_json()
        self.login("man")
        return page["certificate_blocked"]

    def unchanged(self, rabbit, certificate):
        now = self.born()
        self.assertEqual((now.certificate, now.digital_certificate), (certificate, None))

    def test_the_first_one_is_refused_and_the_page_says_why(self):
        rabbit = self.arrange("vantar")
        self.assertEqual(self.page(rabbit), "wrong_paper")
        self.assertEqual(self.asks_for("issue", rabbit), (409, NO_DIGITAL))
        self.unchanged(rabbit, None)
        self.assertEqual(self.warning(rabbit), "vantar")

    def test_a_paper_certificate_is_not_converted(self):
        rabbit = self.arrange("hade_vantar")
        self.assertEqual(self.asks_for("update", rabbit), (409, NO_DIGITAL))
        self.unchanged(rabbit, OWN)

    def test_nor_by_the_breeder_of_a_sold_rabbit(self):
        rabbit = self.arrange("hade_vantar")
        moved = {"herd": db.Herd.get(db.Herd.herd == "G1"), "herd_tracking_date": inbox.now()}
        ht_row("TRANSFER", signature=self.manager, individual=rabbit, **moved)
        self.assertEqual(self.asks_for("update", rabbit), (409, NO_DIGITAL))  # may not edit it: another writer
        self.unchanged(rabbit, OWN)

    def test_nor_until_the_corrected_one_is_checked(self):
        rabbit = self.arrange("vantar")
        _, _, path = self.other_case()
        self.assertEqual(self.saves(path, rabbit), "sparas")
        self.assertEqual(self.asks_for("update", rabbit), (409, NO_DIGITAL_YET))
        self.ok(self.masks(path))
        self.assertEqual(self.asks_for("update", rabbit)[0], 200)
        self.assertIsNotNone(self.born().digital_certificate)

    def test_a_registration_does_not_issue_its_own_then(self):
        rabbit = self.arrange("vantar")  # saved as wrong between the registration and its certificate
        filename, error = registration._apply_certificate(rabbit, "digital", self.breeder.uuid)
        self.assertEqual((filename, error["status"], error["detail"]), (None, 409, NO_DIGITAL))
        self.unchanged(rabbit, None)

    def test_a_corrected_registration_does_not_change_to_one(self):
        rabbit = self.arrange("hade_vantar")
        status = registration_status(self.breeder, rabbit)
        shown = status["values"] or registration_status(self.manager, rabbit)["values"]
        values = {**shown, "certificate_type": "digital", "paper_certificate": None}
        with mock.patch("utils.registration_undo.generate_and_store") as signed:
            with self.assertRaises(RosterActionError) as refused:
                correct_registration(self.breeder, rabbit.id, values, shown=shown, reason="Digitalt")
        self.assertEqual((refused.exception.status, refused.exception.detail), (409, NO_DIGITAL))
        signed.assert_not_called()
        self.unchanged(rabbit, OWN)

    def test_one_that_had_a_digital_certificate_keeps_it_and_may_renew_it(self):
        rabbit = self.arrange("hade_vantar")
        db.Individual.update(certificate=None, digital_certificate=100900).where(
            db.Individual.id == rabbit.id
        ).execute()
        self.assertIsNone(self.page(rabbit))
        with mock.patch("blueprints.certificates.keep_original"):
            self.assertEqual(self.asks_for("update", rabbit)[0], 200)
        self.assertEqual(self.born().digital_certificate, 100900)

    def test_a_rabbit_whose_paper_is_not_wrong_gets_one(self):
        rabbit = self.arrange("vantar")
        db.WrongCertificate.delete().where(db.WrongCertificate.individual == rabbit.id).execute()
        self.assertIsNone(self.page(rabbit))
        self.assertEqual(self.asks_for("issue", rabbit)[0], 201)

    def test_a_sold_one_is_told_of_the_sale(self):  # it would not get one with a right paper either
        self.assertEqual(self.page(self.arrange("sald")), "sold")
