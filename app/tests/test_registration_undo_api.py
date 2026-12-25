"""Undoing a registration (#429): POST /api/v2/individual/<id>/undo-registration and the registration box.

isort:skip_file
"""

import os
import shutil
import tempfile
import threading
import uuid
from datetime import date, datetime, timedelta, timezone
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
import utils.rabbit_photo as rp  # noqa: E402
import utils.registration_undo as registration_undo  # noqa: E402
import utils.settings as settings  # noqa: E402
from herdbook import APP  # noqa: E402
from PIL import Image  # noqa: E402
from utils import number_assets  # noqa: E402
from utils.inbox import InboxGrant  # noqa: E402
from utils.individual_number_v2 import RosterActionError  # noqa: E402
from utils.registration import KEY_REUSED  # noqa: E402
from utils.registration_undo import tombstone, undo_registration  # noqa: E402
from utils.sex_request import KIND  # noqa: E402

from tests.concurrency import WAIT, in_thread, lock_waiter, run_all, until  # noqa: E402
from tests.database_test import _USE_POSTGRES, DatabaseTest  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402
from tests.test_certificates_v2_api import CertV2Mixin  # noqa: E402
from tests.test_individual_v2_shortcut import URL, ShortcutMixin  # noqa: E402

KEY = "00000000-0000-4000-8000-0000000000{:02d}"


class UndoTest(ShortcutMixin, DatabaseTest):
    def setUp(self):
        super().setUp()
        self._login()

    def _register(self, **body):
        response = self.client.post(URL, json=body or self._body())
        self.assertEqual(response.status_code, 201, response.get_json())
        return db.Individual.get_by_id(response.get_json()["individual"]["id"])

    def _client(self, username):
        client = APP.test_client(use_cookies=True)
        self.assertEqual(client.post("/api/login", json={"username": username, "password": "pass"}).status_code, 200)
        return client

    def _undo(self, rabbit, client=None, **body):
        number = body.pop("number", rabbit.number)
        return (client or self.client).post(
            f"/api/v2/individual/{rabbit.id}/undo-registration", json={"number": number, **body}
        )

    def _status(self, rabbit, client=None):
        return (client or self.client).get(f"/api/v2/individual/{rabbit.id}/registration")

    def _age(self, days):
        """The registrations were made `days` ago."""
        then = datetime.now(timezone.utc) - timedelta(days=days)
        db.IndividualCommand.update(created_at=then).where(db.IndividualCommand.command == "RegisterRabbit").execute()

    def _refused(self, rabbit, status, title, **body):
        response = self._undo(rabbit, **body)
        self.assertEqual((response.status_code, response.get_json().get("title")), (status, title), response.get_json())
        self.assertFalse(db.Individual.get_by_id(rabbit.id).voided)
        return response.get_json()

    def _second_litter_rabbit(self, litter):
        body = {"breeding_id": litter.id, "sex": "male", "color": "bleighe", "certificate_type": "paper"}
        return self._register(**{**body, "paper_certificate": "SC-2", "paper_number": "G1-2512"})

    def _caretaker(self, username, role):
        membership = db.Membership.create(member_number=6, membership_status="active")
        db.Herd.update(membership=membership).where(db.Herd.id == self.herds[0].id).execute()
        user = da.register_user(username, "pass")
        member = db.Member.create(
            membership=membership,
            first_name="A",
            last_name="B",
            email=f"{username}@example.invalid",
            role=role,
            user=user,
        )
        db.HerdAccessGrant.create(member=member, herd=self.herds[0], granted_by=self.admin)


class TestUndoPhotos(UndoTest):
    """The rabbit's photos go with its registration (#703, Jonas 2026-12-25)."""

    def setUp(self):
        self._dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self._dir, ignore_errors=True)
        env = mock.patch.dict(os.environ, {"UPLOAD_FOLDER": os.path.join(self._dir, "public")})
        private = mock.patch.object(settings.service, "private_upload_folder", os.path.join(self._dir, "private"))
        for patcher in (env, private):
            patcher.start()
            self.addCleanup(patcher.stop)
        super().setUp()
        self.rabbit = self._register()
        for allowed in (True, False):
            rp.add(self.rabbit, self.owner, Image.new("RGB", (2000, 1000)), uuid.uuid4(), allowed, None)
        self.assertEqual((len(self._public()), len(self._private())), (2, 5))

    def _public(self):
        return sorted(os.listdir(os.path.join(self._dir, "public", "kaniner")))

    def _private(self):
        return sorted(os.listdir(os.path.join(self._dir, "private", "foton")))

    def _rows(self):
        return db.RabbitPhoto.select().where(db.RabbitPhoto.individual == self.rabbit.id).count()

    def test_rows_and_files_go(self):
        self.assertEqual(self._undo(self.rabbit).status_code, 200)
        self.assertEqual((self._rows(), self._public(), self._private()), (0, [], []))
        self.assertFalse(db.Individual.get_by_id(self.rabbit.id).has_photo)

    def test_a_rolled_back_undo_removes_nothing(self):
        before = (self._public(), self._private())
        with self.assertRaises(RuntimeError), db.DB_PROXY.atomic():
            undo_registration(self.owner, self.rabbit.id, shown_number=self.rabbit.number)
            raise RuntimeError("the caller's transaction")
        number_assets.finish()  # as teardown_request does
        self.assertEqual((self._rows(), self._public(), self._private()), (2, *before))

    def test_a_rabbit_voided_after_a_rolled_back_undo_keeps_its_files(self):
        before = (self._public(), self._private())
        with self.assertRaises(RuntimeError), db.DB_PROXY.atomic():
            undo_registration(self.owner, self.rabbit.id, shown_number=self.rabbit.number)
            raise RuntimeError("the caller's transaction")
        db.Individual.update(voided=True).where(db.Individual.id == self.rabbit.id).execute()  # by something else
        number_assets.finish()
        self.assertEqual((self._public(), self._private()), before)

    def test_a_rolled_back_undo_leaves_an_old_file_without_rows_old(self):
        db.RabbitPhoto.delete().execute()
        for name in self._public():  # from before has_photo: only its age keeps the nightly job off it
            os.utime(os.path.join(self._dir, "public", "kaniner", name), (0, 0))
        db.Individual.update(has_photo=False).where(db.Individual.id == self.rabbit.id).execute()
        with self.assertRaises(RuntimeError), db.DB_PROXY.atomic():
            undo_registration(self.owner, self.rabbit.id, shown_number=self.rabbit.number)
            raise RuntimeError("the caller's transaction")
        number_assets.finish()
        rp.nightly(datetime.now(timezone.utc))
        self.assertEqual(len(self._public()), 2)

    def test_in_a_callers_transaction_the_files_go_after_its_commit(self):
        with db.DB_PROXY.atomic():
            undo_registration(self.owner, self.rabbit.id, shown_number=self.rabbit.number)
            self.assertEqual(len(self._private()), 5)
        number_assets.finish()
        self.assertEqual((self._public(), self._private()), ([], []))

    def test_the_demo_removes_the_rows_and_no_file(self):
        before = self._private()
        with mock.patch.object(settings.service, "demo_instance", True):
            self.assertEqual(self._undo(self.rabbit).status_code, 200)
        self.assertEqual((self._rows(), self._private()), (0, before))
        self.assertEqual(len(self._public()), 2)  # moved with the number, as before #703

    def test_the_nightly_job_takes_what_a_failed_removal_left(self):
        for name in self._public():  # as photos from before #703: nightly keeps old files of a rabbit without rows
            os.utime(os.path.join(self._dir, "public", "kaniner", name), (0, 0))
        with mock.patch.object(rp, "_remove", side_effect=OSError("disk")), self.assertLogs(rp.logger, "ERROR"):
            self.assertEqual(self._undo(self.rabbit).status_code, 200)
        self.assertEqual((self._rows(), len(self._public()), len(self._private())), (0, 2, 5))
        rp.nightly(datetime.now(timezone.utc) + timedelta(days=2))
        self.assertEqual((self._public(), self._private()), ([], []))


class TestUndo(UndoTest):
    def test_undo_releases_the_rabbit_and_its_litter(self):
        rabbit = self._register()
        litter_id = rabbit.breeding_id
        response = self._undo(rabbit)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(response.get_json(), {"number": rabbit.number, "litter_deleted": True, "kept": []})
        after = db.Individual.get_by_id(rabbit.id)
        self.assertEqual((after.number, after.voided, after.breeding_id), (tombstone(rabbit.id), True, None))
        self.assertIsNone(db.Breeding.get_or_none(db.Breeding.id == litter_id))
        row = db.IndividualCommand.get(db.IndividualCommand.command == "UndoRegistration")
        first = db.IndividualCommand.get(db.IndividualCommand.command == "RegisterRabbit")
        self.assertEqual(
            (row.undoes, row.before, row.after, row.reason, row.actor_id),
            (
                first.operation_id,
                first.after,
                {"number": tombstone(rabbit.id), "released_litter": litter_id},
                None,
                self.owner.id,
            ),
        )

    def test_the_litter_is_not_released_while_a_rabbit_is_left(self):
        first = self._register()
        self._second_litter_rabbit(first.breeding)
        self.assertFalse(self._undo(first).get_json()["litter_deleted"])
        row = db.IndividualCommand.get(db.IndividualCommand.command == "UndoRegistration")
        self.assertIsNone(row.after["released_litter"])

    def test_the_next_registration_takes_the_freed_place(self):
        litter = self._litter(date(2025, 5, 10), 1)
        body = {"breeding_id": litter.id, "sex": "female", "color": "bleighe", "certificate_type": "paper"}
        paper = {"paper_certificate": "SC-1", "paper_number": "G1-2511"}
        rabbit = self._register(**body, **paper, registration_key=KEY.format(1))
        self.assertEqual(self._undo(rabbit).status_code, 200)
        again = self._register(**body, **paper, registration_key=KEY.format(2))
        self.assertEqual((again.number, again.breeding_id), ("G1-2511", litter.id))

    def test_a_wrong_birth_date_is_undone_and_the_paper_registered_again(self):  # the typical case in the spec
        existing = self._litter(date(2025, 5, 10), 1)
        wrong = self._register(**self._body(birth_date="2025-06-20", paper_number="G1-2521"))
        self.assertNotEqual(wrong.breeding_id, existing.id)
        response = self._undo(wrong)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertTrue(response.get_json()["litter_deleted"])
        body = {"breeding_id": existing.id, "sex": "female", "color": "bleighe", "certificate_type": "paper"}
        right = self._register(**body, paper_certificate="SC-1", paper_number="G1-2511")
        self.assertEqual((right.number, right.breeding_id), ("G1-2511", existing.id))

    def test_the_herd_undoes_what_an_erased_account_registered(self):  # Review Focus 3
        manager = self._client("man")
        response = manager.post(URL, json=self._body())
        rabbit = db.Individual.get_by_id(response.get_json()["individual"]["id"])
        self.manager.privileges = []  # the role is gone
        self.manager.save(only=[db.User._privileges])
        self.assertEqual(self._undo(rabbit, manager).status_code, 404)  # reads nothing now
        self.assertEqual(self._undo(rabbit).status_code, 200)

    def test_a_late_retry_is_told_the_registration_is_undone(self):
        rabbit = self._register(**self._body(registration_key=KEY.format(3)))
        self.assertEqual(self._undo(rabbit).status_code, 200)
        retry = self.client.post(URL, json=self._body(registration_key=KEY.format(3)))
        self.assertEqual((retry.status_code, retry.get_json()["title"]), (409, "registration_key_reused"))
        self.assertEqual(retry.get_json()["detail"], "Registreringen är ångrad.")

    def test_an_undone_key_in_another_herd_gets_only_the_generic_conflict(self):
        key = KEY.format(3)
        rabbit = self._register(**self._body(registration_key=key))
        self.assertEqual(self._undo(rabbit).status_code, 200)
        other = self.herds[1]
        self.owner.remove_role("owner", self.herds[0].id)
        self.owner.add_role("owner", other.id)
        self._login()
        litter = db.Breeding.create(breeding_herd_id=other, birth_date=date(2025, 5, 10), litter_number=1)
        retry = self.client.post(
            URL, json=self._body(registration_key=key, breeding_id=litter.id, paper_number="G2-2511")
        )
        self.assertEqual((retry.status_code, retry.get_json()["detail"]), (409, KEY_REUSED))

    def test_reopening_a_mating_locks_both_years_and_refuses_a_reused_litter_number(self):
        mating = self._mating(date(2024, 12, 1))
        db.Breeding.update(litter_number=3).where(db.Breeding.id == mating.id).execute()
        rabbit = self._register(**self._body(birth_date="2025-01-02"))
        self.assertEqual(rabbit.breeding_id, mating.id)
        other = self._litter(date(2024, 12, 31), 3)
        with mock.patch.object(registration_undo, "lock_herd_years", wraps=registration_undo.lock_herd_years) as locked:
            response = self._refused(rabbit, 409, "litter_number_taken")
        locked.assert_called_once_with({(self.herds[0].id, year) for year in (2024, 2025)})
        self.assertIn("Kullnumret", response["detail"])
        self.assertEqual(db.Breeding.get_by_id(mating.id).birth_date, date(2025, 1, 2))
        self.assertEqual(db.Breeding.get_by_id(other.id).litter_number, 3)

    def test_the_status_for_the_owner(self):
        rabbit = self._register()
        status = self._status(rabbit).get_json()
        self.assertEqual((status["can_undo"], status["needs_reason"], status["blocked"]), (True, False, None), status)
        self.assertEqual(status["until"], (datetime.now(timezone.utc).date() + timedelta(days=7)).isoformat())


class TestCertificate(ShortcutMixin, CertV2Mixin, DatabaseTest):
    def test_the_certificate_is_revoked(self):
        self._start_mock_aws()
        self._login()
        response = self.client.post(
            URL,
            json=self._body(mother="G1-2111", father="G2-2011", certificate_type="digital", paper_certificate=None),
        )
        self.assertEqual(response.status_code, 201, response.get_json())
        rabbit = db.Individual.get_by_id(response.get_json()["individual"]["id"])
        self.assertTrue(db.DigitalCertificateV2.get(db.DigitalCertificateV2.individual == rabbit).is_current)
        with mock.patch("utils.s3.get_s3_client"):  # the certificate follows to the tombstone
            done = self.client.post(f"/api/v2/individual/{rabbit.id}/undo-registration", json={"number": rabbit.number})
        self.assertEqual(done.status_code, 200, done.get_json())
        self.assertFalse(db.DigitalCertificateV2.get(db.DigitalCertificateV2.individual == rabbit).is_current)
        self.assertEqual(db.Individual.get_by_id(rabbit.id).digital_certificate, rabbit.digital_certificate)


class TestBlocks(UndoTest):
    def setUp(self):
        super().setUp()
        self.rabbit = self._register()

    def test_no_registration_post(self):
        old = db.Individual.get(db.Individual.number == "G1-2112")  # in G1, registered before the posts
        body = self._refused(old, 409, "no_registration_post")
        self.assertIn("gamla appen", body["detail"])
        status = self._status(old).get_json()
        self.assertEqual((status["can_undo"], status["blocked"]["title"]), (False, "no_registration_post"))

    def test_already_undone(self):
        self.assertEqual(self._undo(self.rabbit).status_code, 200)
        response = self._undo(self.rabbit)
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "already_undone"))

    def test_the_number_the_user_saw_must_still_be_the_rabbits(self):
        self._refused(self.rabbit, 409, "rabbit_changed", number="G1-2599")

    def test_a_move_of_the_origin_herd_since(self):
        db.Individual.update(origin_herd=self.herds[1]).where(db.Individual.id == self.rabbit.id).execute()
        response = self._undo(self.rabbit, self._client("man"), reason="Fel")  # the owner has no rights to G2
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "rabbit_changed"))

    def test_sold(self):
        ht_row(
            "TRANSFER",
            from_herd=self.herds[0],
            herd=self.herds[1],
            individual=self.rabbit,
            herd_tracking_date=date(2025, 7, 1),
        )
        self.assertEqual(self._refused(self.rabbit, 409, "sold")["detail"], registration_undo.SOLD)

    def test_a_move_by_a_correction_is_not_called_a_sale(self):
        ht_row(
            "CORRECTION",
            from_herd=self.herds[0],
            herd=self.herds[1],
            individual=self.rabbit,
            herd_tracking_date=date(2025, 7, 1),
        )
        self.assertEqual(self._refused(self.rabbit, 409, "sold")["detail"], registration_undo.MOVED)

    def test_a_parent(self):
        db.Breeding.create(breeding_herd_id=self.herds[0], mother=self.rabbit, father=self.parents[1])
        self._refused(self.rabbit, 409, "has_offspring")

    def test_a_father_of_a_mating_without_a_birth(self):
        db.Individual.update(sex="male").where(db.Individual.id == self.rabbit.id).execute()
        db.Breeding.create(
            breeding_herd_id=self.herds[0], mother=self.parents[0], father=self.rabbit, breed_date=date(2025, 8, 1)
        )
        self._refused(self.rabbit, 409, "has_offspring")

    def test_an_open_sex_request(self):
        db.InboxItem.create(
            kind="kontroll", genebank=self.genebanks[0], herd=self.herds[0], ref_type=KIND, ref_id=self.rabbit.id
        )
        self._refused(self.rabbit, 409, "sex_request_open")

    def test_a_waiting_purchase_request(self):
        db.SaleRequest.create(
            individual=self.rabbit, from_herd=self.herds[0], to_herd=self.herds[1], sale_date=date(2025, 7, 1)
        )
        body = self._refused(self.rabbit, 409, "sale_request_open")
        self.assertIn("Avvisa den först", body["detail"])

    def _submitted(self, state="foreslagen"):
        report = db.YearlyHerdReport.create(
            herd=self.herds[0], report_date=date(2025, 12, 31), data="{}", status="submitted", source="login"
        )
        submission = db.YearlyReportSubmission.create(
            report=report,
            submission_key=KEY.format(9),
            source="login",
            user=self.owner,
            data={"rabbits": {str(self.rabbit.id): {}}},
            request_hash="x",
        )
        return report, submission

    def test_a_proposed_sale(self):
        report, submission = self._submitted()
        db.SaleProposal.create(
            report=report,
            submission=submission,
            individual=self.rabbit,
            to_herd=self.herds[1],
            sale_date=date(2025, 7, 1),
        )
        self._refused(self.rabbit, 409, "sale_proposal_open")

    def test_a_submitted_report(self):
        report, _ = self._submitted()
        self._refused(self.rabbit, 409, "in_submitted_report")
        withdrawn = {"status": "voided", "voided_at": datetime.now(timezone.utc), "voided_by_user": self.admin}
        db.YearlyHerdReport.update(**withdrawn).where(db.YearlyHerdReport.id == report.id).execute()
        self.assertEqual(self._undo(self.rabbit).status_code, 200)  # withdrawn: the rabbit may be undone

    def test_an_attestation(self):
        ht_row(
            "ATTESTATION",
            from_herd=self.herds[0],
            herd=self.herds[0],
            individual=self.rabbit,
            herd_tracking_date=date(2025, 12, 31),
        )
        self._refused(self.rabbit, 409, "in_submitted_report")

    def test_a_user_without_rights_is_not_told_that_it_was_sold(self):
        ht_row(
            "TRANSFER",
            from_herd=self.herds[0],
            herd=self.herds[1],
            individual=self.rabbit,
            herd_tracking_date=date(2025, 7, 1),
        )
        viewer = self._client("spec")  # reads the genebank, may not undo
        response = self._undo(self.rabbit, viewer)
        self.assertEqual((response.status_code, response.get_json()["title"]), (403, "Forbidden"))
        self.assertIsNone(self._status(self.rabbit, viewer).get_json()["blocked"])
        other = da.register_user("other", "pass")
        other.add_role("owner", self.herds[2].id)  # another genebank: reads nothing here
        self.assertEqual(self._undo(self.rabbit, self._client("other")).status_code, 404)
        self.assertEqual(self._status(self.rabbit, self._client("other")).status_code, 404)


class TestRoles(UndoTest):
    def setUp(self):
        super().setUp()
        self.rabbit = self._register()

    def test_the_main_member_within_and_after_seven_days(self):
        self._age(8)
        late = self._refused(self.rabbit, 403, "window_closed")
        self.assertIn("mer än 7 dagar", late["detail"])
        status = self._status(self.rabbit).get_json()
        self.assertEqual((status["can_undo"], status["blocked"]["title"]), (False, "window_closed"))
        self._age(6)
        self.assertEqual(self._undo(self.rabbit).status_code, 200)

    def _member(self, role):
        self._caretaker(role, role)
        client = self._client(role)
        self._age(8)
        self.assertEqual(self._undo(self.rabbit, client).status_code, 403)
        self._age(1)
        self.assertEqual(self._undo(self.rabbit, client).status_code, 200)

    def test_a_family_member(self):
        self._member("familjemedlem")

    def test_a_caretaker(self):
        self._member("skotare")

    def _editor(self, username):
        client = self._client(username)
        self._age(30)
        self.assertTrue(self._status(self.rabbit, client).get_json()["needs_reason"])
        for reason in (None, "  ", "Ring 070-123 45 67", "Skriv till a@example.com"):
            response = self._undo(self.rabbit, client, **({} if reason is None else {"reason": reason}))
            self.assertEqual(response.status_code, 400, (reason, response.get_json()))
            self.assertFalse(db.Individual.get_by_id(self.rabbit.id).voided)
        before = db.DATABASE.execute_sql("SELECT coalesce(max(id), 0) FROM audit_log").fetchone()[0]
        self.assertEqual(self._undo(self.rabbit, client, reason="Fel kull").status_code, 200)
        row = db.IndividualCommand.get(db.IndividualCommand.command == "UndoRegistration")
        self.assertEqual(row.reason, "Fel kull")
        reasons = db.DATABASE.execute_sql(
            "SELECT DISTINCT reason FROM audit_log WHERE table_name = 'individual' AND record_id = %s AND id > %s",
            (str(self.rabbit.id), before),
        ).fetchall()
        self.assertEqual(reasons, [("Fel kull",)])  # the change history shows it too (#484)

    def test_the_manager_needs_a_reason_and_has_no_limit(self):
        self._editor("man")

    def test_the_admin_needs_a_reason_and_has_no_limit(self):
        self._editor("admin")

    def test_a_manager_of_another_genebank_is_not_one(self):
        other = da.register_user("m3", "pass")
        other.add_role("manager", self.genebanks[1].id)
        self.assertEqual(self._undo(self.rabbit, self._client("m3")).status_code, 404)


class TestHandler(UndoTest):
    """The handler's way (function level): the routes are the inbox's own, in a later task."""

    def setUp(self):
        super().setUp()
        self.rabbit = self._register()
        self.helper = da.register_user("h1", "pass")
        self.helper.add_role("helper", self.genebanks[0].id)
        self.item = db.InboxItem.create(
            kind="upload", state="tagen", genebank=self.genebanks[0], herd=self.herds[0], assigned_to=self.helper
        )
        db.IndividualCommand.update(
            actor=self.helper.id,
            after=db.IndividualCommand.after.concat({"source": {"kind": "inkorg", "item": self.item.id}}),
        ).where(db.IndividualCommand.command == "RegisterRabbit").execute()

    def _undo_as(self, user, item=None):
        item = item or self.item
        return undo_registration(
            user, self.rabbit.id, shown_number=self.rabbit.number, grant=InboxGrant(item, user), item=item
        )

    def test_the_handler_undoes_her_own_registration_from_her_item(self):
        user = db.User.get_by_id(self.helper.id)
        self.assertEqual(self._undo_as(user)["number"], self.rabbit.number)
        self.assertTrue(db.Individual.get_by_id(self.rabbit.id).voided)

    def test_another_handler_is_refused_when_she_has_taken_the_item_over(self):
        other = da.register_user("h2", "pass")
        other.add_role("helper", self.genebanks[0].id)
        db.InboxItem.update(assigned_to=other.id).where(db.InboxItem.id == self.item.id).execute()
        with self.assertRaises(RosterActionError) as refused:
            self._undo_as(db.User.get_by_id(self.helper.id))
        self.assertEqual(refused.exception.status, 403)

    def test_not_a_registration_she_did_not_make(self):
        posts = db.IndividualCommand.command == "RegisterRabbit"
        db.IndividualCommand.update(actor=self.owner.id).where(posts).execute()
        with self.assertRaises(RosterActionError) as refused:
            self._undo_as(db.User.get_by_id(self.helper.id))
        self.assertEqual(refused.exception.status, 403)

    def test_not_after_seven_days(self):
        self._age(8)
        with self.assertRaises(RosterActionError) as refused:
            self._undo_as(db.User.get_by_id(self.helper.id))
        self.assertEqual((refused.exception.status, refused.exception.title), (403, "window_closed"))

    def test_not_a_registration_from_another_item(self):
        other = db.InboxItem.create(
            kind="upload", state="tagen", genebank=self.genebanks[0], herd=self.herds[0], assigned_to=self.helper
        )
        with self.assertRaises(RosterActionError) as refused:
            self._undo_as(db.User.get_by_id(self.helper.id), other)
        self.assertEqual(refused.exception.status, 403)

    def test_a_handler_without_an_item_may_not(self):
        self.assertEqual(self._undo(self.rabbit, self._client("h1")).status_code, 403)


class TestConcurrency(UndoTest):
    def test_two_undos_at_once(self):  # Review Focus 1
        if not _USE_POSTGRES:
            self.skipTest("locks need PostgreSQL")
        rabbit = self._register()
        original, first, results, waited = registration_undo.release_rabbit, threading.Event(), {}, []

        def held_until_the_other_waits(*args, **kwargs):
            original(*args, **kwargs)
            if not first.is_set():
                first.set()
                waited.append(until(lock_waiter))  # the other undo waits for the locks this one holds

        def undo():
            client = APP.test_client(use_cookies=True)
            client.post("/api/login", json={"username": "owner", "password": "pass"})
            response = client.post(f"/api/v2/individual/{rabbit.id}/undo-registration", json={"number": rabbit.number})
            return response.status_code, response.get_json().get("title")

        with mock.patch.object(registration_undo, "release_rabbit", side_effect=held_until_the_other_waits):
            starting = in_thread(results, "a", undo)
            starting.start()
            try:
                self.assertTrue(first.wait(WAIT))
                done = run_all(in_thread(results, "b", undo))
            finally:
                starting.join(timeout=2 * WAIT)
        self.assertTrue(done and not starting.is_alive(), "hung threads")
        self.assertEqual(waited, [True], "the second undo never waited for the first one's locks")
        outcomes = sorted(value[0] for value in results.values() if isinstance(value, tuple))
        self.assertEqual(outcomes, [200, 409], results)
        self.assertIn((409, "already_undone"), results.values())
        undone = db.IndividualCommand.command == "UndoRegistration"
        self.assertEqual(db.IndividualCommand.select().where(undone).count(), 1)
