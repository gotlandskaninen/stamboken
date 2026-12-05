"""individual.certificate_date: the day a rabbit first got a certificate; set once, backfilled by migration 62."""

import unittest
from datetime import date, datetime, timedelta
from unittest.mock import patch

import utils.database as db
from utils.individual_number_v2 import _create_individual_record

from tests.database_test import _USE_POSTGRES
from tests.ht_helpers import ht_row
from tests.test_certificates_v2_api import CertV2Mixin
from tests.test_endpoints import FlaskTest


class TestCertificateDate(CertV2Mixin, FlaskTest):
    def date_of(self, individual):
        return db.Individual.get_by_id(individual.id).certificate_date

    def login(self, context, user):
        context.get("/api/logout")
        self.assertEqual(context.post("/api/login", json={"username": user.email, "password": "pass"}).status_code, 200)

    def assign_paper(self, kit, number):
        with self.app as context:
            self.login(context, self.manager)
            body = {"id": kit.id, "number": kit.number, "herd": "G1", "certificate": number}
            response = context.patch("/api/individual", json=body)
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))

    def test_first_paper_certificate_sets_today_and_a_correction_keeps_it(self):
        kit = self.individuals[3]  # no certificate
        self.assertIsNone(self.date_of(kit))
        self.assign_paper(kit, "PAP-398-1")
        self.assertEqual(self.date_of(kit), date.today())
        db.Individual.update(certificate_date=date(2026, 1, 2)).where(db.Individual.id == kit.id).execute()
        self.assign_paper(kit, "PAP-398-2")  # a corrected number
        self.assertEqual(self.date_of(kit), date(2026, 1, 2))

    def test_registering_with_a_paper_number_sets_today(self):
        breeding = db.Breeding.create(
            breed_date=date.today() - timedelta(days=60),
            birth_date=date.today() - timedelta(days=29),
            litter_size=1,
            litter_size6w=1,
            litter_number=1,
            breeding_herd_id=self.herds[0],
        )
        kit = _create_individual_record(self.herds[0], breeding, paper_certificate="PAP-398-3", signature=self.owner)
        self.assertEqual(self.date_of(kit), date.today())

    def test_a_migrated_rabbit_without_a_date_gets_none_from_conversion_or_a_v1_reissue(self):
        self._start_mock_aws()
        paper, v1 = self.individuals[0], self.individuals[3]  # paper "12"; v1 has only a digital number
        db.Individual.update(digital_certificate=4711).where(db.Individual.id == v1.id).execute()
        with self.app as context, patch("blueprints.certificates.keep_original"):  # no v1 original in S3 here
            self.login(context, self.owner)
            self.assertEqual(context.patch(f"/api/v2/certificates/update/{paper.number}", json={}).status_code, 200)
            reissue = context.patch(f"/api/v2/certificates/update/{v1.number}", json={})
            self.assertEqual(reissue.status_code, 200, reissue.get_data(as_text=True))
        self.assertEqual((self.date_of(paper), self.date_of(v1)), (None, None))

    def test_legacy_create_with_a_paper_number_sets_today_and_the_rabbit_is_active(self):
        body = {"herd": "G1", "origin_herd": {"herd": "G1"}, "birth_date": "2020-03-25", "number": "G1-2098"}
        db.Herd.update(is_active=True).where(db.Herd.id == self.herds[0].id).execute()
        with self.app as context:
            self.login(context, self.owner)
            response = context.post("/api/individual", json={**body, "certificate": "PAP-398-5"})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        created = db.Individual.get(db.Individual.number == "G1-2098")
        self.assertEqual(created.certificate_date, date.today())
        self.assertTrue(created.active)

    def test_first_digital_certificate_sets_today_and_reissue_and_conversion_keep_it(self):
        self._start_mock_aws()
        kit, paper = self.individuals[3], self.individuals[0]  # no certificate; paper "12"
        old = date(2026, 1, 2)
        db.Individual.update(certificate_date=old).where(db.Individual.id == paper.id).execute()
        with self.app as context:
            self.login(context, self.owner)
            self.assertEqual(context.post(f"/api/v2/certificates/issue/{kit.number}", json={}).status_code, 201)
            self.assertEqual(self.date_of(kit), date.today())
            db.Individual.update(certificate_date=old).where(db.Individual.id == kit.id).execute()
            self.assertEqual(context.patch(f"/api/v2/certificates/update/{kit.number}", json={}).status_code, 200)
            self.assertEqual(self.date_of(kit), old)  # reissue
            self.assertEqual(context.patch(f"/api/v2/certificates/update/{paper.number}", json={}).status_code, 200)
            self.assertEqual(self.date_of(paper), old)  # paper -> digital conversion

    def test_first_digital_certificate_after_a_move_within_the_membership_via_the_breeder_route_sets_today(self):
        """Another herd holds it: the breeder issues through assign_certificate_number."""
        self._start_mock_aws()
        kit = self.individuals[3]
        same = db.Membership.create(member_number=398, membership_status="active")
        db.Herd.update(membership=same).where(db.Herd.id.in_([self.herds[0].id, self.herds[1].id])).execute()
        ht_row("TRANSFER", from_herd=self.herds[0], herd=self.herds[1], signature=self.manager, individual=kit,
               herd_tracking_date=datetime.now())  # fmt: skip
        with self.app as context:
            self.login(context, self.owner)
            self.assertEqual(context.post(f"/api/v2/certificates/issue/{kit.number}", json={}).status_code, 201)
        self.assertEqual(self.date_of(kit), date.today())


@unittest.skipUnless(_USE_POSTGRES, "raw-SQL migration needs PostgreSQL")
class TestMigration62(CertV2Mixin, FlaskTest):
    def date_of(self, individual):
        return db.Individual.get_by_id(individual.id).certificate_date

    def test_backfills_only_a_first_certificate_the_audit_log_shows(self):
        first, reissued, converted = self.individuals[3], self.individuals[1], self.individuals[0]
        db.DATABASE.execute_sql("TRUNCATE audit_log RESTART IDENTITY")

        def audit(individual, old, new, when):
            db.AuditLog.create(
                table_name="individual", record_id=str(individual.id), operation="UPDATE",
                old_data=old, new_data=new, changed_at=when,
            )  # fmt: skip

        none = {"certificate": None, "digital_certificate": None}
        audit(first, none, {"certificate": None, "digital_certificate": 100000}, datetime(2026, 3, 4, 23, 30))
        audit(first, {"digital_certificate": 100000}, {"digital_certificate": 100000}, datetime(2026, 9, 1, 8, 0))
        reissue = ({"certificate": None, "digital_certificate": 7}, {"digital_certificate": 8})
        audit(reissued, *reissue, datetime(2026, 5, 1))
        conversion = ({"certificate": "12", "digital_certificate": None}, {"digital_certificate": 9})
        audit(converted, *conversion, datetime(2026, 6, 1))
        restored = self.individuals[2]  # issued before the log; the number cleared, then restored
        audit(restored, {"certificate": "55"}, {"certificate": None}, datetime(2026, 4, 1))
        audit(restored, none, {"certificate": "55", "digital_certificate": None}, datetime(2026, 4, 2))
        for individual in (first, reissued, converted, restored):  # v2 rows for all, as MIN(issued_at) would see
            db.DigitalCertificateV2.create(
                individual=individual, issued_by=self.owner, file_path="x", checksum="0", issued_at=datetime(2026, 3, 4)
            )
        db.DATABASE.execute_sql("ALTER TABLE individual DROP COLUMN certificate_date")
        db.SchemaHistory.delete().where(db.SchemaHistory.version == 62).execute()
        db.migrate_61_to_62()
        self.assertEqual(self.date_of(first), date(2026, 3, 4))
        self.assertIsNone(self.date_of(reissued))
        self.assertIsNone(self.date_of(converted))
        self.assertIsNone(self.date_of(restored))
        db.Individual.update(certificate_date=None).where(db.Individual.id == first.id).execute()
        db.SchemaHistory.delete().where(db.SchemaHistory.version == 62).execute()
        db.migrate_61_to_62()  # a replay does not backfill
        self.assertIsNone(self.date_of(first))
