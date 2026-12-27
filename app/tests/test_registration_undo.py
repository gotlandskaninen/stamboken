"""Steg A and B of undoing a registration (#429, utils/registration_undo.py): the rabbit is released, then the litter.

isort:skip_file
"""

import os
import tempfile
import uuid
from datetime import date
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
from utils import number_assets  # noqa: E402
from utils.individual_number_v2 import RosterActionError, parse_number, row_positions  # noqa: E402
from utils.registration_undo import (  # noqa: E402
    LitterReleased,
    litter_posts,
    posts_of,
    release_litter,
    release_rabbit,
    tombstone,
)

from tests.database_test import DatabaseTest  # noqa: E402
from tests.test_individual_v2_shortcut import URL, ShortcutMixin  # noqa: E402

COUNTS = ("litter_size", "litter_size6w", "litter_size6w_preliminary", "litter_number")


class ReleaseTest(ShortcutMixin, DatabaseTest):
    def setUp(self):
        super().setUp()
        self._login()

    def _register(self, **body):
        response = self.client.post(URL, json=body)
        self.assertEqual(response.status_code, 201, response.get_json())
        return db.Individual.get_by_id(response.get_json()["individual"]["id"])

    def _second(self, litter, **overrides):
        """The litter's second rabbit, on paper."""
        body = {"breeding_id": litter.id, "sex": "male", "color": "bleighe", "certificate_type": "paper"}
        return self._register(**{**body, "paper_certificate": "SC-2", "paper_number": "G1-2512", **overrides})

    def _unnumbered(self, **fields):
        """A born litter without a number, its 6 weeks not confirmed, with two open rows in its kullista."""
        litter = self._litter(date(2025, 5, 10), None, mother=self.parents[0], father=self.parents[1], **fields)
        db.Breeding.update(litter_size6w=None, litter_size6w_preliminary=True).where(
            db.Breeding.id == litter.id
        ).execute()
        rows = [db.Bunny.create(breeding=litter, slot_order=order) for order in (1, 2)]
        return db.Breeding.get_by_id(litter.id), rows

    def _first(self, litter, **overrides):
        body = {"breeding_id": litter.id, "sex": "female", "color": "bleighe", "certificate_type": "paper"}
        return self._register(**{**body, "paper_certificate": "SC-1", "paper_number": "G1-2511", **overrides})

    def _release_rabbit(self, rabbit):
        with db.DATABASE.atomic():
            release_rabbit(db.Individual.get_by_id(rabbit.id), posts_of(rabbit.id)[-1], self.owner)

    def _release(self, rabbit):
        """Steps A and B as the undo runs them: one transaction."""
        litter_id = posts_of(rabbit.id)[-1].after["litter"]["id"]
        with db.DATABASE.atomic():
            release_rabbit(db.Individual.get_by_id(rabbit.id), posts_of(rabbit.id)[-1], self.owner)
            return release_litter(litter_id, self.owner)

    def _values(self, litter):
        return {key: getattr(db.Breeding.get_by_id(litter.id), key) for key in (*COUNTS, "birth_date", "breed_date")}


class TestReleaseTheRabbit(ReleaseTest):
    def test_the_rabbit_is_void_and_the_row_keeps_its_place(self):
        litter = self._litter(date(2025, 5, 10), 1)
        dead = db.Bunny.create(breeding=litter, slot_order=1, fate="died")
        open_row = db.Bunny.create(breeding=litter, slot_order=2)
        positions = row_positions(litter)
        rabbit = self._first(litter, registration_key="00000000-0000-4000-8000-000000000001")
        stored = db.Individual.get_by_id(rabbit.id)
        self.assertEqual(db.Bunny.get_by_id(dead.id).individual_id, rabbit.id)

        self._release_rabbit(rabbit)

        after = db.Individual.get_by_id(rabbit.id)
        self.assertEqual(after.number, tombstone(rabbit.id))
        self.assertTrue(after.voided and after.voided_at is not None and not after.is_active)
        self.assertEqual((after.certificate, after.breeding_id), (None, None))
        self.assertEqual(
            (after.digital_certificate, after.certificate_date, after.registration_key),
            (stored.digital_certificate, stored.certificate_date, stored.registration_key),
        )
        birth = db.HerdTracking.get(db.HerdTracking.individual == rabbit.id, db.HerdTracking.kind == "BIRTH")
        self.assertIsNotNone(birth.voided_at)
        row = db.Bunny.get_by_id(dead.id)
        self.assertEqual((row.individual_id, row.fate, row.slot_order), (None, "died", 1))
        self.assertEqual(db.Bunny.get_by_id(open_row.id).slot_order, 2)
        self.assertEqual(row_positions(db.Breeding.get_by_id(litter.id)), positions)

    def test_a_digital_certificate_number_stays_so_it_is_never_given_out_again(self):
        db.User.update(fullname="Test Namn").where(db.User.id == self.owner.id).execute()
        response = self.client.post(URL, json=self._body(certificate_type="digital", paper_certificate=None))
        self.assertEqual(response.status_code, 201, response.get_json())
        rabbit = db.Individual.get_by_id(response.get_json()["individual"]["id"])
        self.assertIsNotNone(rabbit.digital_certificate)
        with mock.patch("utils.s3.get_s3_client"):  # the certificate follows to the tombstone
            self._release(rabbit)
            number_assets.finish()
        after = db.Individual.get_by_id(rabbit.id)
        self.assertEqual(
            (after.digital_certificate, after.certificate_date, after.registration_key),
            (rabbit.digital_certificate, rabbit.certificate_date, rabbit.registration_key),
        )
        self.assertEqual(after.number, tombstone(rabbit.id))

    def test_the_tombstone_is_no_individual_number(self):
        self.assertIsNone(parse_number(tombstone(123456789)))
        self.assertLessEqual(len(tombstone(123456789)), 20)

    def test_the_photo_follows_to_the_tombstone(self):
        rabbit = self._register(**self._body())
        with tempfile.TemporaryDirectory() as folder, mock.patch.dict(os.environ, {"UPLOAD_FOLDER": folder}):
            os.makedirs(os.path.join(folder, "kaniner"))
            for suffix in number_assets.PHOTO_SUFFIXES:
                with open(os.path.join(folder, "kaniner", rabbit.number + suffix), "wb") as handle:
                    handle.write(b"photo")
            self._release_rabbit(rabbit)
            number_assets.finish()
            for suffix in number_assets.PHOTO_SUFFIXES:
                self.assertTrue(os.path.exists(os.path.join(folder, "kaniner", tombstone(rabbit.id) + suffix)))
                self.assertFalse(os.path.exists(os.path.join(folder, "kaniner", rabbit.number + suffix)))


class TestReleaseTheLitter(ReleaseTest):
    def test_a_litter_with_a_valid_rabbit_is_left_alone(self):
        first = self._register(**self._body())
        litter = first.breeding
        self._second(litter)
        before = self._values(litter)
        self.assertEqual(self._release(first), LitterReleased(False, (), (), False, False))
        self.assertEqual(self._values(litter), before)

    def test_a_litter_an_unpromoted_rabbit_names_is_kept(self):  # Review Focus 2
        rabbit = self._register(**self._body())
        litter = rabbit.breeding
        # what the old unpromote_bunny leaves: a void rabbit that still names its litter
        db.Individual.update(voided=True, is_active=False).where(db.Individual.id == rabbit.id).execute()
        released = release_litter(litter.id, self.owner)
        self.assertFalse(released.deleted)
        self.assertIsNotNone(db.Breeding.get_or_none(db.Breeding.id == litter.id))

    def test_the_litter_a_registration_created_goes_with_its_last_rabbit(self):  # A creates, B registers
        first = self._register(**self._body())
        litter = first.breeding
        second = self._second(litter)
        self.assertEqual(self._release(first).deleted, False)
        self.assertIsNotNone(db.Breeding.get_or_none(db.Breeding.id == litter.id))
        self.assertEqual(self._release(second), LitterReleased(True, (), (), False, True))
        self.assertIsNone(db.Breeding.get_or_none(db.Breeding.id == litter.id))

    def test_the_litter_is_unnumbered_again_when_the_last_registration_goes(self):
        litter, _ = self._unnumbered()
        first = self._first(litter, litter_size6w=4)
        second = self._second(litter)
        self.assertEqual(self._values(litter)["litter_number"], 1)
        # A goes first: the number and the confirmed count stay, B holds the litter
        self.assertEqual(self._release(first), LitterReleased(False, (), (), False, False))
        self.assertEqual((self._values(litter)["litter_number"], self._values(litter)["litter_size6w"]), (1, 4))
        released = self._release(second)
        self.assertEqual(
            (released.deleted, released.restored, released.kept, released.released),
            (False, ("litter_size6w", "litter_number"), (), True),
        )
        values = self._values(litter)
        self.assertEqual((values["litter_number"], values["litter_size6w"]), (None, None))
        self.assertTrue(values["litter_size6w_preliminary"])

    def test_a_count_someone_changed_since_stays_and_the_rest_is_restored(self):
        litter, _ = self._unnumbered()
        rabbit = self._first(litter, litter_size6w=4)
        db.Breeding.update(litter_size6w=3).where(db.Breeding.id == litter.id).execute()  # the genebank's manager
        released = self._release(rabbit)
        self.assertEqual((released.restored, released.kept), (("litter_number",), ("litter_size6w",)))
        values = self._values(litter)
        self.assertEqual((values["litter_number"], values["litter_size6w"]), (None, 3))

    def _kept_after(self, add):
        rabbit = self._register(**self._body())
        litter = rabbit.breeding
        add(litter)
        self.assertFalse(self._release(rabbit).deleted)
        self.assertIsNotNone(db.Breeding.get_or_none(db.Breeding.id == litter.id))

    def test_a_birth_note_added_since_keeps_the_litter(self):
        self._kept_after(
            lambda litter: db.Breeding.update(birth_notes="Anteckning").where(db.Breeding.id == litter.id).execute()
        )

    def test_a_row_of_the_kullista_added_since_keeps_the_litter(self):
        self._kept_after(lambda litter: db.Bunny.create(breeding=litter, slot_order=1))

    def test_a_photo_added_since_keeps_the_litter_and_the_photo(self):
        self._kept_after(
            lambda litter: db.RabbitPhoto.create(id=uuid.uuid4(), breeding=litter, herd=litter.breeding_herd_id)
        )
        self.assertEqual(db.RabbitPhoto.select().count(), 1)

    def test_a_note_written_between_two_registrations_keeps_the_litter_and_the_note(self):
        first = self._register(**self._body())
        litter = first.breeding
        db.Breeding.update(birth_notes="Anteckning").where(db.Breeding.id == litter.id).execute()
        second = self._second(litter)
        self._release(first)
        self.assertFalse(self._release(second).deleted)
        self.assertEqual(db.Breeding.get_by_id(litter.id).birth_notes, "Anteckning")

    def test_a_mating_is_open_again(self):
        mating = self._mating(date(2025, 4, 5))
        before = self._values(mating)
        rabbit = self._register(**self._body())
        membership = db.Membership.create(membership_status="active")
        advertiser = db.Member.create(membership=membership, first_name="Ada", last_name="Test")
        herd = db.Herd.get_by_id(mating.breeding_herd_id_id)
        db.Ad.create(breeding=mating, herd=herd, genebank=herd.genebank_id, advertiser=advertiser)
        self.assertEqual(rabbit.breeding_id, mating.id)
        self.assertEqual(self._values(mating)["litter_number"], 1)
        released = self._release(rabbit)
        self.assertFalse(released.deleted)
        self.assertEqual(self._values(mating), before)
        self.assertFalse(released.birth_kept)
        self.assertFalse(db.Ad.select().exists())  # a draft is about the litter that was

    def test_a_birth_note_written_since_keeps_the_birth_of_a_mating(self):
        mating = self._mating(date(2025, 4, 5))
        rabbit = self._register(**self._body())
        db.Breeding.update(birth_notes="Anteckning").where(db.Breeding.id == mating.id).execute()
        released = self._release(rabbit)
        self.assertTrue(released.birth_kept)
        values = self._values(mating)
        self.assertEqual((values["birth_date"], values["litter_number"]), (date(2025, 5, 10), 1))

    def test_a_row_of_the_kullista_added_since_keeps_the_birth_of_a_mating(self):
        mating = self._mating(date(2025, 4, 5))
        rabbit = self._register(**self._body())
        db.Bunny.create(breeding=mating, slot_order=1)
        self.assertTrue(self._release(rabbit).birth_kept)
        self.assertEqual(self._values(mating)["birth_date"], date(2025, 5, 10))

    def test_a_birth_registered_by_hand_after_an_undo_is_not_taken_back_by_the_next(self):
        mating = self._mating(date(2025, 4, 5))
        rabbit = self._register(**self._body())
        born = self._values(mating)
        self._release(rabbit)
        db.IndividualCommand.create(  # what the undo logs
            operation_id=uuid.uuid4(),
            request_id=uuid.uuid4(),
            command="UndoRegistration",
            individual=rabbit,
            actor=self.owner,
            after={"released_litter": mating.id},
        )
        db.Breeding.update(**born).where(db.Breeding.id == mating.id).execute()  # the same birth, by hand
        again = self._first(mating)
        released = self._release(again)
        self.assertEqual(released, LitterReleased(False, (), (), False, True))
        self.assertEqual(self._values(mating), born)

    def test_the_first_certificate_can_be_given_again_after_the_undo(self):
        litter, _ = self._unnumbered()
        rabbit = self._first(litter, litter_size6w=4)
        self._release(rabbit)
        again = self._first(litter, litter_size6w=4, registration_key="00000000-0000-4000-8000-000000000002")
        self.assertEqual((again.number, db.Breeding.get_by_id(litter.id).litter_number), ("G1-2511", 1))

    def test_a_delete_that_fails_rolls_the_undo_back(self):
        rabbit = self._register(**self._body())
        litter = rabbit.breeding
        error = {"status": "error", "message": "nej"}
        with mock.patch.object(da, "delete_empty_litter", return_value=error):
            with self.assertRaises(RosterActionError):
                with db.DATABASE.atomic():
                    release_rabbit(db.Individual.get_by_id(rabbit.id), posts_of(rabbit.id)[-1], self.owner)
                    release_litter(litter.id, self.owner)
        self.assertEqual(db.Individual.get_by_id(rabbit.id).number, rabbit.number)
        self.assertIsNotNone(db.Breeding.get_or_none(db.Breeding.id == litter.id))

    def test_the_posts_are_read_oldest_first(self):
        first = self._register(**self._body())
        second = self._second(first.breeding)
        self.assertEqual([post.individual_id for post in litter_posts(first.breeding_id)], [first.id, second.id])
        self.assertEqual([post.individual_id for post in posts_of(second.id)], [second.id])
