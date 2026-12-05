"""POST /v2/certificates/issue refuses a first digital certificate for a rabbit that has been sold (stamboken #398)."""

from datetime import date

import utils.database as db
from utils.herd_tracking import SOLD_BEFORE_CERTIFICATE, sold_before_certificate

from tests.ht_helpers import _void, ht_row
from tests.test_certificates_v2_api import CertV2Mixin
from tests.test_endpoints import FlaskTest


class TestSoldBeforeCertificate(CertV2Mixin, FlaskTest):
    """POST /v2/certificates/issue refuses a first digital certificate for a rabbit that has been sold (#398)."""

    def setUp(self):
        super().setUp()
        self.kit = self.individuals[3]  # origin herd G1, no certificate
        self._start_mock_aws()

    def sell(self, to=None, kind="TRANSFER"):
        return ht_row(kind, from_herd=self.herds[0], herd=to or self.herds[1], signature=self.manager,
                      individual=self.kit, herd_tracking_date=date.today())  # fmt: skip

    def issue(self, number=None, body=None):
        with self.app as context:
            context.post("/api/login", json={"username": self.owner.email, "password": "pass"})
            return context.post(f"/api/v2/certificates/issue/{number or self.kit.number}", json=body or {})

    def test_a_sold_rabbit_is_refused_with_409_and_the_text(self):
        self.sell()
        response = self.issue()
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.get_json()["detail"], SOLD_BEFORE_CERTIFICATE)
        self.assertEqual(response.get_json().get("rows"), [])  # the same answer as the locked refusal
        self.assertIsNone(db.Individual.get_by_id(self.kit.id).digital_certificate)

    def test_a_voided_sale_does_not_count(self):
        _void(self.sell(), self.manager)
        self.assertEqual(self.issue().status_code, 201)

    def test_sold_and_bought_back_is_still_sold(self):
        self.sell()
        ht_row("TRANSFER", from_herd=self.herds[1], herd=self.herds[0], signature=self.manager, individual=self.kit,
               herd_tracking_date=date.today())  # fmt: skip
        self.assertEqual(self.issue().status_code, 409)

    def test_a_move_between_herds_of_one_membership_is_no_sale(self):
        same = db.Membership.create(member_number=398, membership_status="active")
        db.Herd.update(membership=same).where(db.Herd.id.in_([self.herds[0].id, self.herds[1].id])).execute()
        self.sell()
        self.assertEqual(self.issue().status_code, 201)

    def test_herds_without_membership_compare_by_herd_only(self):
        db.Herd.update(membership=None).where(db.Herd.id.in_([self.herds[0].id, self.herds[1].id])).execute()
        self.sell()
        self.assertEqual(self.issue().status_code, 409)

    def test_an_existing_certificate_is_reissued_and_updated_after_a_sale(self):
        paper = self.individuals[0]  # certificate "12"
        ht_row("TRANSFER", from_herd=self.herds[0], herd=self.herds[1], signature=self.manager, individual=paper,
               herd_tracking_date=date.today())  # fmt: skip
        self.assertTrue(sold_before_certificate(db.Individual.get_by_id(paper.id)))
        with self.app as context:
            context.post("/api/login", json={"username": self.owner.email, "password": "pass"})
            converted = context.patch(f"/api/v2/certificates/update/{paper.number}", json={})
            reissued = context.patch(f"/api/v2/certificates/update/{paper.number}", json={})
        self.assertEqual((converted.status_code, reissued.status_code), (200, 200))

    def test_a_sale_in_the_issue_call_itself_is_refused_and_rolled_back(self):
        a = db.Membership.create(member_number=3981, membership_status="active")
        b = db.Membership.create(member_number=3982, membership_status="active")
        db.Herd.update(membership=a).where(db.Herd.id == self.herds[0].id).execute()
        db.Herd.update(membership=b).where(db.Herd.id == self.herds[1].id).execute()
        transfers = db.HerdTracking.select().where(db.HerdTracking.kind == "TRANSFER").count()
        with self.app as context:
            context.post("/api/login", json={"username": self.owner.email, "password": "pass"})
            body = {"herd": self.herds[1].herd, "selling_date": date.today().isoformat(), "reason": "Fel"}
            response = context.post(f"/api/v2/certificates/issue/{self.kit.number}", json=body)
        self.assertEqual(response.status_code, 409, response.get_data(as_text=True))
        self.assertEqual(response.get_json()["detail"], SOLD_BEFORE_CERTIFICATE)
        stored = db.Individual.get_by_id(self.kit.id)
        self.assertEqual((stored.digital_certificate, stored.certificate_date), (None, None))
        self.assertEqual(db.DigitalCertificateV2.select().count(), 0)
        self.assertEqual(db.HerdTracking.select().where(db.HerdTracking.kind == "TRANSFER").count(), transfers)

    def test_a_breeder_who_cannot_edit_the_sold_rabbit_gets_the_sold_text_with_or_without_fields(self):
        self.sell()
        color = db.Color.select().first()
        for body in ({}, {"color_id": color.id if color else 1}):
            with self.subTest(body=body):
                response = self.issue(body=body)
                self.assertEqual(response.status_code, 409, response.get_data(as_text=True))
                self.assertEqual(response.get_json()["detail"], SOLD_BEFORE_CERTIFICATE)

    def test_a_correction_to_another_membership_counts_as_a_sale(self):
        self.sell(kind="CORRECTION")
        response = self.issue()
        self.assertEqual(response.status_code, 409, response.get_data(as_text=True))

    def test_the_rabbit_page_payload_names_the_block_before_the_click(self):
        def blocked():
            with self.app as context:
                context.post("/api/login", json={"username": self.owner.email, "password": "pass"})
                return context.get(f"/api/v2/individual/{self.kit.number}").get_json().get("certificate_blocked")

        self.assertIsNone(blocked())
        self.sell()
        self.assertEqual(blocked(), "sold")

    def test_a_sale_between_two_memberships_blocks(self):
        for number, herd in ((3983, self.herds[0]), (3984, self.herds[1])):
            member = db.Membership.create(member_number=number, membership_status="active")
            db.Herd.update(membership=member).where(db.Herd.id == herd.id).execute()
        self.sell()
        self.assertEqual(self.issue().status_code, 409)

    def test_a_sale_from_a_members_herd_to_a_herd_without_membership_blocks(self):
        member = db.Membership.create(member_number=3985, membership_status="active")
        db.Herd.update(membership=member).where(db.Herd.id == self.herds[0].id).execute()
        outside = db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför genbanken")
        self.sell(to=outside)
        self.assertEqual(self.issue().status_code, 409)
