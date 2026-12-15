"""Every way in writes what the registration did, so that it can be undone (#429, utils/registration_post.py).

isort:skip_file
"""

import os
import uuid
from datetime import date, datetime, timedelta, timezone
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.database as db  # noqa: E402
from utils.individual_commands import FREE_TEXT_FIELDS, purge_command_free_text  # noqa: E402

from tests.database_test import DatabaseTest  # noqa: E402
from tests.test_arsrapport_add_rabbit import AddRabbitTest  # noqa: E402
from tests.test_inbox_grant import NEW_RABBIT, GrantTest  # noqa: E402
from tests.test_individual_v2_shortcut import URL, ShortcutMixin  # noqa: E402

KEY = str(uuid.UUID(int=1, version=4))  # built, so that the secret scanner sees no key


def posts():
    return list(
        db.IndividualCommand.select()
        .where(db.IndividualCommand.command == "RegisterRabbit")
        .order_by(db.IndividualCommand.id)
    )


def birth_row(rabbit):
    return db.HerdTracking.get(db.HerdTracking.individual == rabbit, db.HerdTracking.kind == "BIRTH").id


class TestTheDialog(ShortcutMixin, DatabaseTest):
    def setUp(self):
        super().setUp()
        self._login()

    def _register(self, url=URL, **body):
        response = self.client.post(url, json=body)
        self.assertEqual(response.status_code, 201, response.get_json())
        (post,) = posts()
        return post

    def _paper(self, litter, **overrides):
        body = {"breeding_id": litter.id, "sex": "female", "color": "bleighe", "certificate_type": "paper"}
        return {**body, "paper_certificate": "BK-1", "paper_number": "G1-2511", **overrides}

    def test_add_a_rabbit_creates_the_litter(self):
        post = self._register(**self._body())
        rabbit = db.Individual.get(db.Individual.number == "G1-2511")
        litter = rabbit.breeding
        self.assertEqual((post.individual_id, post.actor_id, post.access_code_id), (rabbit.id, self.owner.id, None))
        self.assertEqual(
            post.after,
            {
                "number": "G1-2511",
                "origin_herd": self.herds[0].id,
                "certificate_type": "paper",
                "certificate": "SC-1",
                "paper_number": "G1-2511",
                "birth_row": birth_row(rabbit),
                "row": None,
                "litter": {
                    "id": litter.id,
                    "created": True,
                    "birth_written": False,
                    "before": None,
                    "after": {
                        "litter_size": 5,
                        "litter_size6w": 4,
                        "litter_size6w_preliminary": False,
                        "litter_number": 1,
                        "birth_date": "2025-05-10",
                        "breed_date": litter.breed_date.isoformat(),
                        "mother": self.parents[0].id,
                        "father": self.parents[1].id,
                        "herd": self.herds[0].id,
                    },
                },
                "source": {"kind": "dialog"},
            },
        )

    def test_the_birth_written_on_an_open_mating(self):
        mating = self._mating(date(2025, 4, 5))
        litter = self._register(**self._body()).after["litter"]
        self.assertEqual((litter["id"], litter["created"], litter["birth_written"]), (mating.id, False, True))
        self.assertEqual(
            {key: litter["before"][key] for key in ("birth_date", "litter_size", "litter_number", "breed_date")},
            {"birth_date": None, "litter_size": None, "litter_number": None, "breed_date": "2025-04-05"},
        )
        self.assertEqual((litter["after"]["birth_date"], litter["after"]["litter_number"]), ("2025-05-10", 1))

    def test_the_first_certificate_numbers_the_litter(self):
        litter = self._litter(date(2025, 5, 10), None)
        row = db.Bunny.create(breeding=litter, slot_order=1)
        post = self._register(**self._paper(litter))
        wrote = post.after["litter"]
        self.assertEqual((wrote["created"], wrote["birth_written"]), (False, False))
        self.assertEqual((wrote["before"]["litter_number"], wrote["after"]["litter_number"]), (None, 1))
        self.assertEqual(post.after["row"], {"id": row.id, "fate": "undecided"})

    def test_a_row_of_the_kullista(self):
        litter = self._litter(date(2025, 5, 10), 1)
        row = db.Bunny.create(breeding=litter, slot_order=1)
        body = {key: value for key, value in self._paper(litter).items() if key != "breeding_id"}
        post = self._register(f"/api/v2/bunny/{row.id}/promote", **body)
        self.assertEqual(post.after["row"], {"id": row.id, "fate": "undecided"})
        self.assertEqual(post.after["litter"]["before"], post.after["litter"]["after"])
        self.assertEqual(post.after["source"], {"kind": "dialog"})

    def test_a_dead_row_the_number_belongs_to_keeps_its_fate_in_the_post(self):
        litter = self._litter(date(2025, 5, 10), 1)
        dead = db.Bunny.create(breeding=litter, slot_order=1, fate="died")
        db.Bunny.create(breeding=litter, slot_order=2)
        post = self._register(**self._paper(litter))
        self.assertEqual(db.Bunny.get_by_id(dead.id).fate, "registered")
        self.assertEqual(post.after["row"], {"id": dead.id, "fate": "died"})

    def test_the_counts_the_registration_wrote_on_an_existing_litter(self):
        litter = self._litter(date(2025, 5, 10), 1)
        db.Breeding.update(litter_size=None, litter_size6w=None, litter_size6w_preliminary=True).where(
            db.Breeding.id == litter.id
        ).execute()
        wrote = self._register(**self._paper(litter, litter_size=5, litter_size6w=4)).after["litter"]
        counts = ("litter_size", "litter_size6w", "litter_size6w_preliminary")
        self.assertEqual([wrote["before"][key] for key in counts], [None, None, True])
        self.assertEqual([wrote["after"][key] for key in counts], [5, 4, False])

    def test_the_papers_number_is_kept_when_the_rabbit_gets_another(self):
        litter = self._litter(date(2025, 5, 10), 1)
        db.Bunny.create(breeding=litter, slot_order=1)
        row = db.Bunny.create(breeding=litter, slot_order=2)
        body = self._paper(litter, resolution={"expected_number": "G1-2512", "choice": "use_stamboken_number"})
        body["paper_number"] = " g1-2511 "  # kept as number_check reads it
        body.pop("breeding_id")
        post = self._register(f"/api/v2/bunny/{row.id}/promote", **body)
        self.assertEqual((post.after["number"], post.after["paper_number"]), ("G1-2512", "G1-2511"))

    def test_a_retry_writes_no_second_post_and_a_refusal_none(self):
        self.assertEqual(self.client.post(URL, json=self._body(sex="unknown")).status_code, 422)
        # refused by the photo's rules, which run after the post is written
        refused = self.client.post(URL, json=self._body(photo_item_id=999999, attested=True))
        self.assertEqual((refused.status_code, refused.get_json()["field"]), (409, "photo"))
        self.assertEqual(posts(), [])
        body = self._body(registration_key=KEY)
        self._register(**body)
        self.assertEqual(self.client.post(URL, json=body).status_code, 200)
        self.assertEqual(len(posts()), 1)

    def test_the_post_and_the_rabbit_are_written_together(self):
        before = self._written()
        with mock.patch("utils.registration.write_post", side_effect=RuntimeError("posten")):
            with self.assertRaises(RuntimeError):
                self.client.post(URL, json=self._body())
        self.assertEqual((self._written(), posts()), (before, []))

    def test_no_text_about_the_rabbit_so_the_purges_leave_the_post(self):
        text = {field: "Fritext" for field in ("color_note", "eye_color", "claw_color", "belly_color", "hair_notes")}
        post = self._register(**self._body(name="Kaninnamn", **text))
        self.assertFalse({"name", *FREE_TEXT_FIELDS} & set(post.after))
        for word in ("Fritext", "Kaninnamn"):
            self.assertNotIn(word, str(post.after))
        now = datetime.now(timezone.utc)
        purge_command_free_text(now + timedelta(days=500))
        purge_command_free_text(now, actor_id=self.owner.id)
        (kept,) = posts()
        self.assertEqual((kept.after, kept.redacted_at), (post.after, None))


class TestTheInbox(GrantTest):
    def test_the_post_names_the_item_and_the_handler(self):
        item, document = self.taken(self.helper)
        self.login("hjalp")
        response = self.save(item, document, **NEW_RABBIT)
        self.assertEqual(response.status_code, 201, response.get_json())
        (post,) = posts()
        self.assertEqual(post.after["source"], {"kind": "inkorg", "item": item.id})
        self.assertEqual((post.actor_id, post.individual.number), (self.helper.id, "G1-2511"))


class TestTheYearlyReport(AddRabbitTest):
    def test_the_link_signs_with_its_access_code(self):
        self.open_link()
        response = self.kit(self.photo_item())
        self.assertEqual(response.status_code, 201, response.get_json())
        (post,) = posts()
        self.assertEqual((post.actor_id, post.access_code_id), (None, self.code.id))
        self.assertEqual(post.after["source"], {"kind": "arsrapport", "herd": self.h.id, "round": self.round_.id})
