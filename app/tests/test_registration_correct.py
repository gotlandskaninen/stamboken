"""Correct a registration on the same rabbit, through the registration box (#429).

isort:skip_file
"""

import os
import tempfile
import threading
from datetime import date
from pathlib import Path
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.database as db  # noqa: E402
from blueprints.inbox import _as_on_paper  # noqa: E402
from utils import cert_service_v2, inbox, individual_number_v2, registration_undo  # noqa: E402
from utils.cert_acess import current_row as current_certificate  # noqa: E402
from utils.certificates_v2 import SigningUnavailableError  # noqa: E402
from utils.individual_commands import HAS_PAPER  # noqa: E402
from utils.individual_number_v2 import row_positions  # noqa: E402
from utils.registration_post import litter_values  # noqa: E402

from tests.concurrency import WAIT, in_thread, lock_waiter, run_all, until  # noqa: E402
from tests.database_test import _USE_POSTGRES  # noqa: E402
from tests.inbox_fixtures import QUALITY  # noqa: E402
from tests.test_certificates_v2_api import CertV2Mixin  # noqa: E402
from tests.test_inbox_grant import NEW_RABBIT, GrantTest  # noqa: E402
from tests.test_individual_v2_shortcut import URL  # noqa: E402
from tests.test_registration_undo_api import KEY, UndoTest  # noqa: E402
from tests.test_renumber_assets import FakeS3  # noqa: E402
from tests.test_uploads import _make_jpeg  # noqa: E402


class CorrectionTest(UndoTest):
    def _shown(self, rabbit, client=None):
        response = self._status(rabbit, client)
        self.assertEqual(response.status_code, 200, response.get_json())
        values = response.get_json()["values"]
        self.assertIsInstance(values, dict, response.get_json())
        return values

    def _correct(self, rabbit, *, shown=None, client=None, reason=None, **changes):
        if shown is None:
            shown = self._shown(rabbit, client)
        body = {"shown": shown, "values": {**shown, **changes}}
        if reason is not None:
            body["reason"] = reason
        return (client or self.client).post(f"{URL}/{rabbit.id}/correct-registration", json=body)

    def _saved(self, rabbit, **changes):
        response = self._correct(rabbit, **changes)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(response.get_json()["individual"]["id"], rabbit.id)
        return db.Individual.get_by_id(rabbit.id)

    def _paper(self, litter, **changes):
        return {
            "breeding_id": litter.id,
            "sex": "female",
            "color": "bleighe",
            "certificate_type": "paper",
            "paper_certificate": "SC-1",
            "paper_number": "G1-2511",
            **changes,
        }


class OldPhotoAtReusedNumber(AssertionError):
    """A new rabbit inherited a file served under its predecessor's number."""


class TestCorrection(CorrectionTest):
    def _reuse_after_failed_publication(self, failed_suffix):
        litter = self._litter(date(2025, 5, 10), 1)
        body = self._paper(litter)
        rabbit = self._register(**body)
        with tempfile.TemporaryDirectory() as folder, mock.patch.dict(os.environ, {"UPLOAD_FOLDER": folder}):
            upload = self.client.post(
                f"/api/v2/upload/photo/{rabbit.number}",
                data={"file": (_make_jpeg(), "kanin.jpg"), "individual_id": rabbit.id},
            )
            self.assertEqual(upload.status_code, 201)
            real_replace = os.replace

            def publish(source, destination):
                if Path(destination).name == registration_undo.tombstone(rabbit.id) + failed_suffix:
                    raise OSError("injected final publication failure")
                return real_replace(source, destination)

            with mock.patch("os.replace", side_effect=publish):
                undone = self._undo(rabbit)
            if undone.status_code in (409, 503) and not db.Individual.get_by_id(rabbit.id).voided:
                return
            self.assertEqual(undone.status_code, 200, undone.get_json())
            retry = self.client.post(URL, json=body)
            if retry.status_code == 409:
                return
            self.assertEqual(retry.status_code, 201, retry.get_json())
            self.assertEqual(retry.get_json()["individual"]["number"], rabbit.number)
            for suffix in (".jpg", "_thumb.jpg"):
                if Path(folder, "kaniner", rabbit.number + suffix).exists():
                    raise OldPhotoAtReusedNumber(suffix)
            self.assertEqual(os.listdir(Path(folder, "kaniner")), [])  # nor is a staged copy left public

    def test_photo_publication_failure_does_not_expose_the_photo_at_a_reused_number(self):
        self._reuse_after_failed_publication(".jpg")

    def test_thumbnail_publication_failure_does_not_expose_the_photo_at_a_reused_number(self):
        self._reuse_after_failed_publication("_thumb.jpg")

    def test_a_correction_keeps_the_photos(self):
        rabbit = self._register()
        with tempfile.TemporaryDirectory() as folder, mock.patch.dict(os.environ, {"UPLOAD_FOLDER": folder}):
            upload = self.client.post(
                f"/api/v2/upload/photo/{rabbit.number}",
                data={"file": (_make_jpeg(), "kanin.jpg"), "individual_id": rabbit.id},
            )
            self.assertEqual(upload.status_code, 201)
            saved = self._saved(rabbit, name="Ny")
            self.assertEqual(db.RabbitPhoto.select().where(db.RabbitPhoto.individual == rabbit.id).count(), 1)
            self.assertTrue(saved.has_photo)
            self.assertTrue(Path(folder, "kaniner", saved.number + ".jpg").exists())

    def test_asset_failure_keeps_the_503_and_logs_its_cause(self):
        rabbit = self._register()
        failure = registration_undo.number_assets.AssetMoveError("injected staging failure")
        with mock.patch.object(registration_undo.number_assets, "record", side_effect=failure):
            with self.assertLogs(registration_undo.logger, level="ERROR") as logged:
                response = self._correct(rabbit, name="Ny")
        self.assertEqual(response.status_code, 503)
        self.assertNotIn(str(failure), response.get_json()["detail"])
        self.assertIs(logged.records[-1].exc_info[1], failure)
        self.assertEqual(db.Individual.get_by_id(rabbit.id).number, rabbit.number)

    def test_correction_refuses_an_unlisted_position_even_when_the_litter_has_room(self):
        litter = self._litter(date(2025, 5, 10), 1)
        first = db.Bunny.create(breeding=litter, slot_order=1, observed_sex="female")
        rabbit = self._register(**self._paper(litter))
        refused = self._correct(rabbit, bunny_id=None, position=5, paper_number="G1-2515")
        self.assertEqual(refused.status_code, 400, refused.get_json())
        self.assertEqual(refused.get_json()["field"], "position")
        self.assertEqual(db.Individual.get_by_id(rabbit.id).number, rabbit.number)
        self.assertEqual(db.Bunny.get_by_id(first.id).individual_id, rabbit.id)

    def test_correction_suggestion_distinguishes_an_occupied_roster_from_no_roster(self):
        source = self._litter(date(2025, 5, 10), 1)
        rabbit = self._register(**self._paper(source))
        target = self._litter(date(2025, 6, 10), 2)
        query = {"individual_id": rabbit.id, "breeding_id": target.id}
        for has_roster in (False, True):
            if has_roster:
                db.Bunny.create(breeding=target, slot_order=1)
                self._register(**self._paper(target, paper_certificate="SC-2", paper_number="G1-2521"))
            response = self.client.get(f"{URL}/suggest-number", query_string=query)
            self.assertEqual(response.status_code, 200, response.get_json())
            preview = response.get_json()
            self.assertEqual((preview["rows"], preview["has_roster"]), ([], has_roster))

    def test_move_from_the_first_roster_row_to_the_second_with_the_uploaded_photo(self):
        litter = self._litter(date(2025, 5, 10), 1)
        first, second = [db.Bunny.create(breeding=litter, slot_order=i, observed_sex="female") for i in (1, 2)]
        promoted = self.client.post(f"/api/v2/bunny/{first.id}/promote", json=self._paper(litter))
        self.assertEqual(promoted.status_code, 201, promoted.get_json())
        rabbit = db.Individual.get_by_id(promoted.get_json()["individual"]["id"])
        shown = self._shown(rabbit)
        self.assertEqual((shown["number"], shown["bunny_id"]), ("G1-2511", first.id))
        with tempfile.TemporaryDirectory() as folder, mock.patch.dict(os.environ, {"UPLOAD_FOLDER": folder}):
            upload = self.client.post(
                f"/api/v2/upload/photo/{rabbit.number}",
                data={"file": (_make_jpeg(), "kanin.jpg"), "individual_id": rabbit.id},
            )
            self.assertEqual(upload.status_code, 201, upload.get_json())
            photos = Path(folder, "kaniner")
            originals = {suffix: (photos / (rabbit.number + suffix)).read_bytes() for suffix in (".jpg", "_thumb.jpg")}
            saved = self._saved(rabbit, shown=shown, bunny_id=second.id, paper_number="G1-2512")
            self.assertEqual((saved.number, saved.breeding_id, saved.has_photo), ("G1-2512", litter.id, True))
            for suffix, contents in originals.items():
                self.assertEqual((photos / (saved.number + suffix)).read_bytes(), contents)
                self.assertFalse((photos / (rabbit.number + suffix)).exists())
        self.assertEqual(db.Breeding.get_by_id(litter.id).litter_number, 1)
        self.assertEqual(
            (db.Bunny.get_by_id(first.id).individual_id, db.Bunny.get_by_id(first.id).fate), (None, "undecided")
        )
        self.assertEqual(row_positions(litter)[first.id], 1)
        self.assertEqual(db.Bunny.get_by_id(second.id).individual_id, rabbit.id)
        post = db.IndividualCommand.get(command="CorrectRegistration", individual=rabbit)
        self.assertEqual((post.after["number"], post.after["row"]["id"]), (saved.number, second.id))
        self.assertEqual(post.before["number"], rabbit.number)

    def test_name_only_keeps_the_only_rabbit_its_new_litter_and_the_paper_certificate_date(self):
        rabbit = self._register()
        original_date = date(2025, 7, 1)
        db.Individual.update(certificate_date=original_date).where(db.Individual.id == rabbit.id).execute()
        before = litter_values(rabbit.breeding)
        response = self._correct(rabbit, name="Ny")
        self.assertEqual(response.status_code, 200, response.get_json())
        data = response.get_json()
        self.assertEqual(data["breeding"], {"id": rabbit.breeding_id, "litter_number": 1, "created": False})
        self.assertEqual((data["certificate"], data["certificate_error"]), (rabbit.certificate, None))
        saved = db.Individual.get_by_id(data["individual"]["id"])
        self.assertEqual(
            (saved.id, saved.number, saved.name, saved.certificate_date),
            (rabbit.id, rabbit.number, "Ny", original_date),
        )
        self.assertEqual(litter_values(saved.breeding), before)

    def test_a_rabbits_own_date_shaped_certificate_does_not_block_its_correction(self):
        """#607: an old date stays as it is (the nightly check finds it); only a new one is refused."""
        rabbit = self._register()
        db.Individual.update(certificate="2025-03-08").where(db.Individual.id == rabbit.id).execute()
        self.assertEqual(self._saved(rabbit, name="Ny").certificate, "2025-03-08")
        refused = self._correct(rabbit, paper_certificate="2025-03-09")
        self.assertEqual(
            (refused.status_code, refused.get_json()["detail"]), (400, "Ser inte ut som ett intygsnummer.")
        )

    def test_name_only_keeps_the_chosen_position_when_the_position_on_the_paper_has_become_free(self):
        litter = self._litter(date(2025, 5, 10), 1)
        sibling = self._register(**self._paper(litter, paper_certificate="SC-2", paper_number="G1-2512"))
        rabbit = self._register(
            **self._paper(
                litter,
                paper_number="G1-2512",
                resolution={"choice": "use_stamboken_number", "expected_number": "G1-2511"},
            )
        )
        self.assertEqual(rabbit.number, "G1-2511")
        self.assertEqual(self._undo(sibling).status_code, 200)
        shown = self._shown(rabbit)
        self.assertEqual(shown["paper_number"], "G1-2512")
        self.assertEqual(self._saved(rabbit, shown=shown, name="Ny").number, rabbit.number)

    def test_a_paper_move_between_free_positions_compares_the_chosen_number_before_saving(self):
        rabbit = self._register()
        number = rabbit.number[:-1] + "2"
        preview = self.client.post(
            f"{URL}/number-check",
            json={
                "individual_id": rabbit.id,
                "breeding_id": rabbit.breeding_id,
                "paper_number": rabbit.number,
                "paper_certificate": rabbit.certificate,
                "position": 2,
            },
        )
        self.assertEqual(preview.get_json()["stamboken_number"], number)
        refused = self._correct(rabbit, position=2)
        self.assertEqual(refused.status_code, 409, refused.get_json())
        saved = self._saved(
            rabbit, position=2, resolution={"choice": "use_stamboken_number", "expected_number": number}
        )
        self.assertEqual(saved.number, number)

    def test_both_previews_and_the_save_accept_a_sex_correction_in_a_full_litter(self):
        rabbit = self._register(**self._body(litter_size=1, litter_size6w=1))
        query = {"individual_id": rabbit.id, "breeding_id": rabbit.breeding_id}
        suggest = self.client.get(f"{URL}/suggest-number", query_string=query)
        self.assertEqual(suggest.status_code, 200, suggest.get_json())
        preview = suggest.get_json()
        self.assertTrue(preview["can_register"], preview)
        self.assertTrue(preview["can_issue_certificate"], preview)
        self.assertEqual(preview["suggested"], rabbit.number)
        check = self.client.post(
            f"{URL}/number-check",
            json={**query, "paper_number": rabbit.number, "paper_certificate": rabbit.certificate},
        )
        self.assertEqual(check.status_code, 200, check.get_json())
        self.assertEqual(check.get_json()["status"], "match", check.get_json())
        saved = self._saved(rabbit, sex="male")
        self.assertEqual((saved.sex, saved.number), ("male", rabbit.number))

    def test_a_missing_litter_another_genebank_and_a_litter_born_after_death_are_refused(self):
        rabbit = self._register()
        later = self._litter(date(2025, 10, 4), 2)
        db.Individual.update(death_date=date(2025, 9, 1)).where(db.Individual.id == rabbit.id).execute()
        # Even the admin, who may register in both genebanks, cannot move the rabbit across them here.
        admin = self._client("admin")
        shown = self._shown(rabbit, admin)
        for target, number, status in (
            (999999, "G1-2521", 404),
            (self.breeding[1].id, "M3-2121", 404),
            (later.id, "G1-2521", 400),
        ):
            with self.subTest(target=target):
                response = self._correct(
                    rabbit, client=admin, reason="Fel kull", shown=shown, breeding_id=target, paper_number=number
                )
                self.assertEqual(response.status_code, status, response.get_json())
                self.assertEqual(response.mimetype, "application/problem+json")
                self.assertEqual(db.Individual.get_by_id(rabbit.id).breeding_id, rabbit.breeding_id)
        self.assertFalse(
            db.IndividualCommand.select().where(db.IndividualCommand.command == "CorrectRegistration").exists()
        )

    def test_a_sex_edit_since_the_form_opened_blocks_the_stale_form(self):
        rabbit = self._register()
        shown = self._shown(rabbit)
        db.Individual.update(sex="male").where(db.Individual.id == rabbit.id).execute()
        response = self._correct(rabbit, shown=shown, name="Ny")
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertEqual(response.get_json()["detail"], "Någon har ändrat kaninen. Ladda om sidan.")
        self.assertEqual(self._shown(rabbit)["sex"], "male")
        self.assertEqual(db.Individual.get_by_id(rabbit.id).name, rabbit.name)

    def test_an_old_tab_cannot_correct_the_replacement_rabbit_with_the_same_number(self):
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._register(**self._paper(litter))
        shown = self._shown(rabbit)
        self.assertEqual(self._undo(rabbit).status_code, 200)
        replacement = self._register(**self._paper(litter))
        self.assertEqual(replacement.number, rabbit.number)
        self.assertNotEqual(replacement.id, rabbit.id)
        self.assertEqual(self._undo(rabbit).status_code, 409)
        response = self._correct(rabbit, shown=shown, name="Fel kanin")
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertEqual(db.Individual.get_by_id(replacement.id).name, replacement.name)

    def test_a_registration_key_retry_after_a_correction(self):
        litter = self._litter(date(2025, 5, 10), 1)
        body = self._paper(litter, registration_key=KEY.format(1), name="Första")
        rabbit = self._register(**body)
        self._saved(rabbit, name="Andra")
        retry = self.client.post(URL, json=body)
        self.assertEqual((retry.status_code, retry.get_json()["title"]), (409, "registration_key_reused"))
        self._saved(rabbit, name="Första")
        replay = self.client.post(URL, json=body)
        self.assertEqual(replay.status_code, 200, replay.get_json())
        self.assertEqual(replay.get_json()["individual"]["id"], rabbit.id)
        self.assertEqual(db.Individual.select().where(db.Individual.breeding == litter).count(), 1)

    def test_a_retry_by_litter_id_after_the_correction_deleted_that_litter(self):
        creator = self._register()
        old_litter = creator.breeding
        body = self._paper(old_litter, registration_key=KEY.format(2), paper_certificate="SC-2", paper_number="G1-2512")
        rabbit = self._register(**body)
        self.assertEqual(self._undo(creator).status_code, 200)
        target = self._litter(date(2025, 8, 1), 2)
        saved = self._saved(rabbit, breeding_id=target.id, paper_number="G1-2522")
        self.assertEqual(saved.breeding_id, target.id)
        self.assertFalse(db.Breeding.select().where(db.Breeding.id == old_litter.id).exists())
        before = self._written()
        retry = self.client.post(URL, json=body)
        self.assertEqual((retry.status_code, retry.get_json()["title"]), (409, "registration_key_reused"))
        self.assertEqual(self._written(), before)
        self.assertEqual(db.Individual.get(registration_key=body["registration_key"]).id, rabbit.id)

    def test_correct_then_undo_restores_the_original_unnumbered_litter(self):
        litter = self._litter(date(2025, 5, 10), None)
        db.Breeding.update(litter_size6w=None, litter_size6w_preliminary=True).where(
            db.Breeding.id == litter.id
        ).execute()
        original = litter_values(db.Breeding.get_by_id(litter.id))
        rabbit = self._register(**self._paper(litter, litter_size6w=4))
        self.assertEqual(self._saved(rabbit, name="Ny").breeding.litter_number, 1)
        self.assertEqual(self._undo(rabbit).status_code, 200)
        self.assertEqual(litter_values(db.Breeding.get_by_id(litter.id)), original)

    def test_correct_then_undo_reopens_a_mating(self):
        mating = self._mating(date(2025, 4, 5))
        original = litter_values(mating)
        rabbit = self._register()
        self.assertEqual(self._saved(rabbit, name="Ny").breeding_id, mating.id)
        self.assertEqual(self._undo(rabbit).status_code, 200)
        self.assertEqual(litter_values(db.Breeding.get_by_id(mating.id)), original)

    def test_the_old_litter_goes_when_its_creator_moves_and_the_last_sibling_is_undone(self):
        rabbit = self._register()
        sibling = self._second_litter_rabbit(rabbit.breeding)
        target = self._litter(date(2025, 8, 1), 2)
        saved = self._saved(rabbit, breeding_id=target.id, paper_number="G1-2521")
        self.assertEqual((saved.breeding_id, saved.number), (target.id, "G1-2521"))
        self.assertTrue(db.Breeding.select().where(db.Breeding.id == rabbit.breeding_id).exists())
        self.assertEqual(self._undo(sibling).status_code, 200)
        self.assertFalse(db.Breeding.select().where(db.Breeding.id == rabbit.breeding_id).exists())

    def test_only_the_herd_and_its_manager_can_see_why_a_correction_is_blocked(self):
        rabbit = self._register()
        shown = self._shown(rabbit)
        db.SaleRequest.create(
            individual=rabbit, from_herd=self.herds[0], to_herd=self.herds[1], sale_date=date(2025, 7, 1)
        )
        viewer = self._correct(rabbit, shown=shown, client=self._client("spec"), name="Ny")
        self.assertEqual((viewer.status_code, viewer.get_json()["title"]), (403, "Forbidden"))
        manager = self._client("man")
        self.assertEqual(self._correct(rabbit, shown=shown, client=manager, name="Ny").status_code, 400)
        for client, reason in ((self.client, None), (manager, "Fel namn")):
            refused = self._correct(rabbit, shown=shown, client=client, reason=reason, name="Ny")
            self.assertEqual((refused.status_code, refused.get_json()["title"]), (409, "sale_request_open"))
        self.assertEqual(db.Individual.get_by_id(rabbit.id).name, rabbit.name)

    def test_correcting_does_not_start_a_new_seven_day_window(self):
        rabbit = self._register()
        self._age(6)
        self._saved(rabbit, name="Ny")
        shown = self._shown(rabbit)
        self._age(8)
        response = self._correct(rabbit, shown=shown, name="Sen")
        self.assertEqual((response.status_code, response.get_json()["title"]), (403, "window_closed"))
        self.assertEqual(db.Individual.get_by_id(rabbit.id).name, "Ny")


class TestCertificates(CertV2Mixin, CorrectionTest):
    def setUp(self):
        super().setUp()
        self._start_mock_aws()
        # A v2 certificate lives on disk. A rename also looks for an older v1 file in S3.
        storage = mock.patch("utils.s3.get_s3_client", return_value=FakeS3({}))
        storage.start()
        self.addCleanup(storage.stop)

    def _digital(self):
        return self._register(
            **self._body(
                mother="G1-2111",
                father="G2-2011",
                certificate_type="digital",
                paper_certificate=None,
                paper_number=None,
            )
        )

    def test_a_failed_signing_leaves_everything_as_it_was(self):
        rabbit = self._digital()
        cert = current_certificate(rabbit)
        target = self._litter(date(2025, 8, 1), 2, mother=self.individuals[0], father=self.individuals[1])

        def state():
            stored = db.Individual.get_by_id(rabbit.id)
            births = db.HerdTracking.select(db.HerdTracking.id, db.HerdTracking.voided_at).where(
                db.HerdTracking.individual == rabbit
            )
            commands = db.IndividualCommand.select(db.IndividualCommand.id).where(
                db.IndividualCommand.individual == rabbit
            )
            return (
                stored.number,
                stored.breeding_id,
                stored.name,
                stored.voided,
                stored.voided_at,
                stored.is_active,
                stored.has_photo,
                stored.digital_certificate,
                stored.certificate_date,
                list(births.order_by(db.HerdTracking.id).tuples()),
                list(commands.order_by(db.IndividualCommand.id).tuples()),
                litter_values(stored.breeding),
                litter_values(db.Breeding.get_by_id(target.id)),
            )

        with tempfile.TemporaryDirectory() as folder, mock.patch.dict(os.environ, {"UPLOAD_FOLDER": folder}):
            upload = self.client.post(
                f"/api/v2/upload/photo/{rabbit.number}", data={"file": (_make_jpeg(), "kanin.jpg")}
            )
            self.assertEqual(upload.status_code, 201, upload.get_json())
            photos = Path(folder, "kaniner")
            original_files = {file.name: file.read_bytes() for file in photos.iterdir()}
            self.assertEqual(set(original_files), {f"{rabbit.number}.jpg", f"{rabbit.number}_thumb.jpg"})
            before = state()
            for failing, error in (
                ("utils.registration_undo.generate_and_store", SigningUnavailableError),
                ("utils.cert_service_v2.write_durably", OSError),
            ):
                with self.subTest(failing=failing), mock.patch(failing, side_effect=error) as failed:
                    response = self._correct(rabbit, name="Ny", breeding_id=target.id)
                    self.assertEqual(response.status_code, 503, response.get_json())
                    failed.assert_called_once()
                    self.assertEqual(state(), before)
                    self.assertEqual({file.name: file.read_bytes() for file in photos.iterdir()}, original_files)
        self.assertEqual(current_certificate(rabbit).id, cert.id)
        self.assertTrue(db.DigitalCertificateV2.get_by_id(cert.id).is_current)

    def test_correcting_after_the_first_signing_failed_issues_the_first_pdf(self):
        with mock.patch.object(cert_service_v2, "sign_pdf", side_effect=SigningUnavailableError):
            rabbit = self._digital()
        self.assertIsNone(rabbit.digital_certificate)
        refused = self._correct(rabbit, certificate_type="paper", paper_certificate="SC-2", paper_number=rabbit.number)
        self.assertEqual(refused.status_code, 400, refused.get_json())
        self.assertIn("Ångra registreringen", refused.get_json()["detail"])
        self.assertIsNone(db.Individual.get_by_id(rabbit.id).certificate)
        saved = self._saved(rabbit, name="Ny")
        self.assertIsNotNone(saved.digital_certificate)
        self.assertEqual(current_certificate(saved).issued_by_id, self.owner.id)

    def test_a_digital_rabbit_can_change_position_without_a_roster_row(self):
        rabbit = self._digital()
        self.assertIsNone(self._shown(rabbit)["bunny_id"])
        saved = self._saved(rabbit, position=2)
        self.assertEqual(saved.number, rabbit.number[:-1] + "2")
        self.assertNotEqual(saved.number, rabbit.number)
        self.assertEqual(self._shown(saved)["position"], 2)

    def test_a_row_added_after_the_digital_correction_preview_stays_open(self):
        rabbit = self._digital()
        target = self._litter(date(2025, 8, 1), 2, mother=self.individuals[0], father=self.individuals[1])
        preview = self.client.get(
            f"{URL}/suggest-number", query_string={"individual_id": rabbit.id, "breeding_id": target.id}
        )
        self.assertEqual(preview.status_code, 200, preview.get_json())
        slot = preview.get_json()
        self.assertEqual(slot["rows"], [])
        row = db.Bunny.create(breeding=target, slot_order=1)
        refused = self._correct(
            rabbit,
            breeding_id=target.id,
            position=slot["suggested_position"],
            expected_number=slot["suggested"],
            expected_row=0,
        )
        self.assertEqual((refused.status_code, refused.get_json()["title"]), (409, "row_changed"))
        row = db.Bunny.get_by_id(row.id)
        self.assertEqual((row.individual_id, row.fate), (None, "undecided"))
        self.assertEqual(db.Individual.get_by_id(rabbit.id).number, rabbit.number)

    def test_a_retry_after_a_digital_rabbit_changed_position_in_its_original_litter(self):
        body = self._body(
            mother="G1-2111",
            father="G2-2011",
            certificate_type="digital",
            paper_certificate=None,
            paper_number=None,
            registration_key=KEY.format(3),
        )
        litter = self._litter(date(2025, 5, 10), 1, mother=self.individuals[0], father=self.individuals[1])
        body["breeding_id"] = litter.id
        db.Bunny.create(breeding=litter, slot_order=1)
        second = db.Bunny.create(breeding=litter, slot_order=2)
        rabbit = self._register(**body)  # No position, roster row or expected number in the original call.
        self.assertEqual(rabbit.number, "G1-2511")
        saved = self._saved(rabbit, bunny_id=second.id)
        self.assertEqual((saved.breeding_id, saved.number), (rabbit.breeding_id, "G1-2512"))
        before = self._written()
        retry = self.client.post(URL, json=body)
        self.assertEqual((retry.status_code, retry.get_json()["title"]), (409, "registration_key_reused"))
        self.assertEqual(self._written(), before)

    def test_nobody_changes_paper_to_digital(self):  # #919
        rabbit = self._register(**self._body(mother="G1-2111", father="G2-2011"))
        digital = {"certificate_type": "digital", "paper_certificate": None, "paper_number": None}
        for client in (self._client("man"), None):
            refused = self._correct(rabbit, client=client, reason="Fel intyg", **digital)
            self.assertEqual((refused.status_code, refused.get_json()["detail"]), (409, HAS_PAPER))
        kept = db.Individual.get_by_id(rabbit.id)
        self.assertEqual((kept.certificate, kept.digital_certificate), (rabbit.certificate, None))
        self.assertIsNotNone(kept.certificate)

    def test_digital_to_paper_requires_undo_and_a_new_registration(self):
        rabbit = self._digital()
        first = current_certificate(rabbit)
        response = self._correct(rabbit, certificate_type="paper", paper_certificate="SC-2", paper_number=rabbit.number)
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertEqual(
            response.get_json()["detail"], "Ångra registreringen och registrera kaninen igen med pappersintyget."
        )
        self.assertEqual(current_certificate(rabbit).id, first.id)
        self.assertEqual(db.Individual.get_by_id(rabbit.id).digital_certificate, rabbit.digital_certificate)

    def test_the_manager_corrects_the_certificate_but_the_breeder_stays_its_attester(self):
        rabbit = self._digital()
        first = current_certificate(rabbit)
        db.User.update(fullname="Testansvarig").where(db.User.id == self.manager.id).execute()
        generator = cert_service_v2._generator
        with mock.patch.object(generator, "generate_pedigree", wraps=generator.generate_pedigree) as render:
            saved = self._saved(rabbit, client=self._client("man"), reason="Fel namn", name="Ny")
        self.assertEqual(saved.digital_certificate, rabbit.digital_certificate)
        current = current_certificate(saved)
        self.assertFalse(db.DigitalCertificateV2.get_by_id(first.id).is_current)
        self.assertEqual((current.issued_by_id, current.issued_as), (self.owner.id, first.issued_as))
        rendered = render.call_args.args[0]
        self.assertEqual(
            rendered["corrected_by"], f"Testansvarig, genbanksansvarig för gotlandskanin, {date.today().isoformat()}"
        )
        audit = db.AuditLog.get(table_name="digitalcertificatev2", record_id=str(current.id))
        self.assertEqual(audit.new_data, {"action": "rattat", "individual": rabbit.id, "replaces": first.id})
        public = self.client.get(f"/api/v2/certificates/verify/{first.verification_token}")
        self.assertEqual(public.status_code, 200, public.get_json())
        old = public.get_json()
        self.assertFalse(old["is_current"])
        self.assertEqual(old["replaced_by_date"], current.issued_at.isoformat())
        self.assertTrue(
            self.client.get(f"/api/v2/certificates/verify/{current.verification_token}").get_json()["is_current"]
        )

    def test_a_manager_with_herd_access_reissues_as_breeder(self):
        rabbit = self._digital()
        self.manager.add_role("owner", self.herds[0].id)
        db.User.update(fullname="Testansvarig").where(db.User.id == self.manager.id).execute()
        saved = self._saved(rabbit, client=self._client("man"), name="Ny")
        current = current_certificate(saved)
        self.assertEqual((current.issued_by_id, current.issued_as), (self.manager.id, "breeder"))
        self.assertFalse(
            db.AuditLog.select()
            .where(db.AuditLog.table_name == "digitalcertificatev2", db.AuditLog.record_id == str(current.id))
            .exists()
        )


class TestConcurrentCorrection(CorrectionTest):
    def test_move_and_regular_registration_in_the_same_herd_year_both_finish(self):
        if not _USE_POSTGRES:
            self.skipTest("locks need PostgreSQL")
        rabbit = self._register()
        target = self._litter(date(2025, 8, 1), 2)
        shown = self._shown(rabbit)
        mover, registrar = self._client("owner"), self._client("owner")
        locked_year, results = threading.Event(), {}
        litters = individual_number_v2.herd_year

        def after_the_year_lock(*args, **kwargs):
            if threading.current_thread() is ordinary and not locked_year.is_set():
                locked_year.set()
                # The ordinary registration has the advisory lock, but has yet to lock either litter's row.
                self.assertTrue(until(lock_waiter), "correction never waited on the held herd-year")
            return litters(*args, **kwargs)

        def register():
            response = registrar.post(URL, json=self._paper(target, paper_certificate="SC-2", paper_number="G1-2522"))
            return response.status_code, response.get_json()

        def move():
            self.assertTrue(locked_year.wait(WAIT))
            response = self._correct(rabbit, shown=shown, client=mover, breeding_id=target.id, paper_number="G1-2521")
            return response.status_code, response.get_json()

        ordinary = in_thread(results, "register", register)
        with mock.patch.object(individual_number_v2, "herd_year", side_effect=after_the_year_lock):
            done = run_all(ordinary, in_thread(results, "move", move))
        self.assertTrue(done, "registrations hung")
        self.assertEqual((results["register"][0], results["move"][0]), (201, 200), results)
        self.assertEqual(db.Individual.get_by_id(rabbit.id).number, "G1-2521")
        self.assertEqual(
            sorted(row.number for row in db.Individual.select().where(db.Individual.breeding == target)),
            ["G1-2521", "G1-2522"],
        )
        self.assertFalse(db.Breeding.select().where(db.Breeding.id == rabbit.breeding_id).exists())


class TestInboxCorrection(CorrectionTest, GrantTest):
    def test_handler_corrects_in_a_full_litter_and_a_paper_count_mismatch_rolls_back_the_move(self):
        item, document = self.taken(self.helper)
        self.login("hjalp")
        registered = self.save(item, document, **{**NEW_RABBIT, "litter_size": 1, "litter_size6w": 1})
        self.assertEqual(registered.status_code, 201, registered.get_json())
        rabbit = db.Individual.get_by_id(registered.get_json()["individual"]["id"])
        self.assertFalse(self.helper.owns_herd_of(rabbit.origin_herd))
        grant = inbox.InboxGrant(item, self.helper, document)

        def correct(**changes):
            shown = registration_undo.registration_status(self.helper, db.Individual.get_by_id(rabbit.id), grant, item)[
                "values"
            ]
            self.assertIsInstance(shown, dict)
            values = {**shown, **changes}
            return registration_undo.correct_registration(
                self.helper,
                rabbit.id,
                values,
                shown=shown,
                grant=grant,
                item=item,
                check=lambda row: _as_on_paper(values, row),
            )

        saved = correct(sex="male").individual
        self.assertEqual((saved.id, saved.number, saved.sex), (rabbit.id, rabbit.number, "male"))
        posts = registration_undo.posts_of(saved.id)
        self.assertEqual(posts[-1].after["source"], {"kind": "inkorg", "item": item.id})
        target = self._litter(date(2025, 8, 1), 2)
        # The target has five alive, the paper says four. Normal registration accepts the confirmed count.
        with self.assertRaises(inbox.InboxError) as refused:
            correct(breeding_id=target.id, paper_number="G1-2521", litter_size=5, litter_size6w=4)
        self.assertEqual(
            (refused.exception.status, refused.exception.detail),
            (400, "Kullen har 5 levande efter 6 veckor i Stamboken."),
        )
        stored = db.Individual.get_by_id(rabbit.id)
        self.assertEqual((stored.number, stored.breeding_id, stored.voided), (rabbit.number, rabbit.breeding_id, False))
        self.assertEqual([p.id for p in registration_undo.posts_of(saved.id)], [p.id for p in posts])

    def test_a_paper_copy_needs_a_fresh_check_after_the_registered_sex_changes(self):
        rabbit = self._register()
        owner = self._client("owner")
        item = db.InboxItem.get(ref_type="individual", ref_id=rabbit.id)
        document = item.documents.get()
        document.quality = QUALITY  # the registration's test photo measures only its size; the inbox list reads all
        document.save(only=[db.InboxDocument.quality])
        # The registration's test client attached the document. Provide the original image the masking reads.
        original = Path(self.stored(document))
        original.parent.mkdir(parents=True, exist_ok=True)
        original.write_bytes(_make_jpeg().read())
        self.login("man")
        self.assertEqual(self.post(f"/{item.id}/ta").status_code, 200)
        path = f"/{item.id}/dokument/{document.id}"
        mask = {"rotation": 0, "mask_rects": [], "no_personal_data": True, "matches_registry": True}

        def shown():
            response = self.client.get(f"/api/v2/inkorg/{item.id}")
            self.assertEqual(response.status_code, 200, response.get_json())
            return response.get_json()["documents"][0]

        # Open and complete one check after a correction. That tab will become stale on the next correction.
        self._saved(rabbit, client=owner, sex="male")
        first = shown()["seen_correction"]
        self.assertIsInstance(first, int)
        for action, body in (("kontrollerad", {"outcome": "stammer"}), ("maskning", mask)):
            wrong_rabbit = self.post(
                f"{path}/{action}", **body, seen_correction=first, seen_individual_id=rabbit.id + 1
            )
            self.assertEqual(wrong_rabbit.status_code, 409, wrong_rabbit.get_json())
            response = self.post(f"{path}/{action}", **body, seen_correction=first, seen_individual_id=rabbit.id)
            self.assertEqual(response.status_code, 200, response.get_json())
        verified = db.InboxDocument.get_by_id(document.id)
        self.assertIsNotNone(verified.verified_at)
        copy = Path(self.folder, verified.public_path)
        contents = copy.read_bytes()

        self._saved(rabbit, client=owner, sex="female")
        cleared = db.InboxDocument.get_by_id(document.id)
        self.assertIsNone(cleared.verified_at)
        self.assertIsNone(cleared.verified_by_id)
        self.assertEqual(cleared.public_path, verified.public_path)
        self.assertEqual(copy.read_bytes(), contents)
        self.assertEqual(self.reload(item).state, "klar")
        self.assertEqual(self.post(f"/{item.id}/lage", state="tagen").status_code, 200)
        fresh = shown()["seen_correction"]
        latest = item.events.where(db.InboxEvent.kind == "kanin_rattad").order_by(db.InboxEvent.id.desc()).get()
        self.assertEqual(fresh, latest.id)
        self.assertGreater(fresh, first)
        for action, body in (("kontrollerad", {"outcome": "rattat"}), ("maskning", mask)):
            for stale in ({}, {"seen_correction": first}):
                refused = self.post(f"{path}/{action}", **body, **stale)
                self.assertEqual(refused.status_code, 409, refused.get_json())
            response = self.post(f"{path}/{action}", **body, seen_correction=fresh)
            self.assertEqual(response.status_code, 200, response.get_json())
        self.assertIsNotNone(db.InboxDocument.get_by_id(document.id).verified_at)
