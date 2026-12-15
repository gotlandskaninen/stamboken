"""POST /api/v2/individual without breeding_id: "Lägg till kanin", the litter created on the way.

isort:skip_file
"""

import os
from datetime import date, datetime, timedelta, timezone

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.database as db  # noqa: E402
from herdbook import APP, limiter  # noqa: E402
from utils.individual_commands import purge_command_free_text  # noqa: E402

from tests.database_test import DatabaseTest  # noqa: E402
from tests.paper_photo import use_photo_client  # noqa: E402
from tests.test_certificates_v2_api import CertV2Mixin  # noqa: E402

limiter.enabled = False

URL = "/api/v2/individual"
BIRTH = "2025-05-10"


class ShortcutMixin:
    photo_client = True  # a member's paper registration brings the photo the dialog requires (#463)

    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        if self.photo_client:
            use_photo_client(self)
        self.client = APP.test_client(use_cookies=True)
        super().setUp()

    def _login(self, username="owner", password="pass"):  # nosemgrep: hardcoded-password-default-argument
        return self.client.post("/api/login", json={"username": username, "password": password})

    def _body(self, **overrides):
        # owner owns G1; G1-1911 is a G1 doe, G2-1711 a buck of the same genebank.
        body = {
            "mother": "G1-1911",
            "father": "G2-1711",
            "birth_date": BIRTH,
            "litter_size": 5,
            "litter_size6w": 4,
            "sex": "female",
            "color": "bleighe",
            "certificate_type": "paper",
            "paper_certificate": "SC-1",
            "paper_number": "G1-2511",  # the paper agrees: the year's first litter, position 1
        }
        return {**body, **overrides}

    def _litter(self, birth_date, litter_number, **fields):
        return db.Breeding.create(
            breeding_herd_id=self.herds[0],
            birth_date=birth_date,
            litter_number=litter_number,
            litter_size=5,
            litter_size6w=5,
            **fields,
        )

    def _mating(self, breed_date):
        """A registered mating of the body's parents without a birth yet."""
        return db.Breeding.create(
            breeding_herd_id=self.herds[0], mother=self.parents[0], father=self.parents[1], breed_date=breed_date
        )

    def _without_photo_rows(self):
        return db.IndividualCommand.select().where(db.IndividualCommand.command == "RegisterWithoutPhoto")

    def _written(self):
        """Litters and rabbits in the database: unchanged after a refusal."""
        return db.Breeding.select().count(), db.Individual.select().count()


class TestShortcutCreate(ShortcutMixin, DatabaseTest):
    def test_creates_the_litter_with_a_default_mating_date(self):
        self._login()
        response = self.client.post(URL, json=self._body())
        self.assertEqual(response.status_code, 201, response.get_json())
        data = response.get_json()
        litter = db.Breeding.get_by_id(data["breeding"]["id"])
        self.assertEqual(data["breeding"], {"id": litter.id, "litter_number": 1, "created": True})
        self.assertEqual(
            (
                litter.breeding_herd_id.herd,
                litter.mother.number,
                litter.father.number,
                litter.birth_date,
                litter.breed_date,
                litter.litter_size,
                litter.litter_size6w,
            ),
            ("G1", "G1-1911", "G2-1711", date(2025, 5, 10), date(2025, 4, 9), 5, 4),
        )
        self.assertFalse(litter.litter_size6w_preliminary)  # five born, four alive: both given
        self.assertEqual((data["individual"]["number"], data["individual"]["certificate"]), ("G1-2511", "SC-1"))

    def test_without_photo_keeps_the_reason_with_the_registration(self):  # Registrera utan foto, #334
        self._login("man")  # the genebank's manager, as on Registrera kanin
        response = self.client.post(URL, json=self._body(without_photo_reason="  Kaninen får digitalt intyg  "))
        self.assertEqual(response.status_code, 201, response.get_json())
        number = response.get_json()["individual"]["number"]
        row = db.IndividualCommand.get(db.IndividualCommand.command == "RegisterWithoutPhoto")
        self.assertEqual(
            (row.individual.number, row.actor_id, row.reason, row.after),
            (number, self.manager.id, "Kaninen får digitalt intyg", {"number": number}),
        )

    def test_the_change_history_shows_the_reason_until_it_is_purged(self):  # Jonas, #334
        self._login("man")
        response = self.client.post(URL, json=self._body(without_photo_reason="Pappret finns inte kvar"))
        self.assertEqual(response.status_code, 201, response.get_json())
        individual_id = response.get_json()["individual"]["id"]
        note = self.client.get(f"/api/audit-log/individual/{individual_id}").get_json()["without_photo"]
        self.assertEqual((note["reason"], note["changed_by"]), ("Pappret finns inte kvar", "man"))

        # The command log's free text goes after 13 months: the line stays, without its reason.
        purge_command_free_text(datetime.now(timezone.utc) + timedelta(days=397))
        note = self.client.get(f"/api/audit-log/individual/{individual_id}").get_json()["without_photo"]
        self.assertEqual((note["reason"], note["changed_by"]), (None, "man"))

        other = self.individuals[0].id  # registered with a photo, or before Registrera kanin
        self.assertIsNone(self.client.get(f"/api/audit-log/individual/{other}").get_json()["without_photo"])

    def test_without_photo_needs_a_reason_and_writes_nothing_without_one(self):
        self._login("man")
        before = self._written()
        for reason in (
            "   ",
            None,
            7,
            "x" * 501,
            " " + "x" * 501,
            "Köparen har det, ring 070-123 45 67",
            "Fråga köparen på kopare@example.com",
        ):
            with self.subTest(reason=reason):
                response = self.client.post(URL, json=self._body(without_photo_reason=reason))
                self.assertEqual(response.status_code, 400, response.get_json())
                self.assertEqual(response.get_json()["field"], "without_photo_reason")
        self.assertEqual(self._written(), before)
        self.assertFalse(self._without_photo_rows().exists())

    def test_without_photo_counts_the_reason_once_trimmed(self):
        self._login("man")
        response = self.client.post(URL, json=self._body(without_photo_reason="x" * 500 + "   "))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(self._without_photo_rows().get().reason, "x" * 500)

    def test_a_registration_without_the_field_records_no_reason(self):
        self._login()
        self.assertEqual(self.client.post(URL, json=self._body()).status_code, 201)
        self.assertFalse(self._without_photo_rows().exists())

    def test_an_explicit_mating_date_is_kept(self):
        self._login()
        response = self.client.post(URL, json=self._body(breed_date="2025-04-12"))
        self.assertEqual(response.status_code, 201, response.get_json())
        litter = db.Breeding.get_by_id(response.get_json()["breeding"]["id"])
        self.assertEqual(litter.breed_date, date(2025, 4, 12))

    def test_reuses_the_litter_of_the_same_parents_and_birth_date(self):
        litter = self._litter(date(2025, 5, 10), 1, mother=self.parents[0], father=self.parents[1])
        db.Individual.create(number="G1-2511", origin_herd=self.herds[0], breeding=litter, certificate="SC-0")
        before = db.Breeding.select().count()
        self._login()
        response = self.client.post(URL, json=self._body(paper_number="G1-2512"))
        self.assertEqual(response.status_code, 201, response.get_json())
        data = response.get_json()
        self.assertEqual(data["breeding"], {"id": litter.id, "litter_number": 1, "created": False})
        self.assertEqual(data["individual"]["number"], "G1-2512")
        self.assertEqual(db.Breeding.select().count(), before)

    def test_an_open_mating_gets_the_birth_and_the_rabbit(self):  # #352, as legacy's "En parning är funnen"
        # Mated 35 days before the birth: over 31, within the 26–38 days of a gestation.
        mating = self._mating(date(2025, 4, 5))
        before = db.Breeding.select().count()
        self._login()
        response = self.client.post(URL, json=self._body())
        self.assertEqual(response.status_code, 201, response.get_json())
        data = response.get_json()
        self.assertEqual(data["breeding"], {"id": mating.id, "litter_number": 1, "created": False})
        self.assertEqual(db.Breeding.select().count(), before)
        litter = db.Breeding.get_by_id(mating.id)
        self.assertEqual(
            (litter.breed_date, litter.birth_date, litter.litter_size, litter.litter_size6w, litter.litter_number),
            (date(2025, 4, 5), date(2025, 5, 10), 5, 4, 1),
        )
        self.assertEqual(db.Individual.get(db.Individual.number == "G1-2511").breeding_id, mating.id)

    def test_a_mating_28_days_before_gets_the_birth(self):  # the window that made a second litter before #352
        mating = self._mating(date(2025, 4, 12))
        before = db.Breeding.select().count()
        self._login()
        response = self.client.post(URL, json=self._body())
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["breeding"]["id"], mating.id)
        self.assertEqual(db.Breeding.select().count(), before)

    def test_a_given_mating_date_takes_only_that_mating(self):
        mating = self._mating(date(2025, 4, 5))
        self._login()
        before = self._written()
        # A certificate's other mating date in the same gestation: a second mating, refused
        response = self.client.post(URL, json=self._body(breed_date="2025-04-12"))
        self.assertEqual(
            (response.status_code, response.get_json()["detail"]),
            (
                400,
                "Honan har en parning 2025-04-05 utan registrerad födsel, som räknas som dräktighet till och med "
                "2025-05-13. Kontrollera datumen. Blev parningen ingen kull, ta bort den först.",
            ),
        )
        self.assertEqual(self._written(), before)
        response = self.client.post(URL, json=self._body(breed_date="2025-04-05"))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["breeding"]["id"], mating.id)

    def test_a_mating_with_birth_notes_is_not_open(self):
        # register_birth counts notes as a birth: such a mating is never offered and never written on
        self._mating(date(2025, 4, 5))
        db.Breeding.update(birth_notes="Ingen kull").execute()
        self._login()
        response = self.client.get(
            f"{URL}/suggest-number", query_string={"mother": "G1-1911", "father": "G2-1711", "birth_date": BIRTH}
        )
        self.assertNotIn("open_mating", response.get_json())

    def test_a_numbered_open_mating_does_not_count_against_itself(self):
        # A renumber numbered the mating 1: the birth keeps the year's order, no false conflict
        mating = self._mating(date(2025, 4, 12))
        db.Breeding.update(litter_number=1).where(db.Breeding.id == mating.id).execute()
        self._login()
        response = self.client.post(URL, json=self._body())
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["breeding"], {"id": mating.id, "litter_number": 1, "created": False})

    def test_the_mating_the_dialog_named_must_be_the_one_found(self):
        mating = self._mating(date(2025, 4, 5))
        self._login()
        before = self._written()
        # the dialog named a mating since deleted: a 409, not a new litter
        response = self.client.post(URL, json=self._body(open_mating_id=mating.id + 1000))
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "mating_changed"))
        self.assertEqual(self._written(), before)
        response = self.client.post(URL, json=self._body(open_mating_id=mating.id))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["breeding"]["id"], mating.id)

    def test_a_named_mating_replaced_by_a_litter_is_refused(self):
        mating = self._mating(date(2025, 4, 5))
        # a correction meanwhile: the parents' litter of that birth date is another row
        self._litter(date(2025, 5, 10), 1, mother=self.parents[0], father=self.parents[1])
        self._login()
        response = self.client.post(URL, json=self._body(open_mating_id=mating.id))
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "mating_changed"))

    def test_without_a_named_mating_the_open_one_is_still_used(self):
        # The dialog sends null when it named none (a number conflict hid the suggestion): no loop of 409s
        mating = self._mating(date(2025, 4, 5))
        self._login()
        response = self.client.post(URL, json=self._body(open_mating_id=None))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["breeding"]["id"], mating.id)

    def test_a_mating_keeps_its_number_before_a_litter_born_the_same_day(self):
        # The mating (the lower id) is 1, a litter of other parents born the same day 2: by birth date, then id,
        # as check_litter_order, the mating's 1 still fits
        mating = self._mating(date(2025, 4, 5))
        db.Breeding.update(litter_number=1).where(db.Breeding.id == mating.id).execute()
        self._litter(date(2025, 5, 10), 2)
        self._login()
        response = self.client.post(URL, json=self._body())
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["breeding"]["litter_number"], 1)

    def test_a_numbered_mating_keeps_a_number_that_still_fits(self):
        # Litters 1 and 7 of the year around it: the mating's 6 keeps the order, so it stays (not max + 1 = 8)
        self._litter(date(2025, 1, 5), 1)
        self._litter(date(2025, 8, 1), 7)
        mating = self._mating(date(2025, 4, 5))
        db.Breeding.update(litter_number=6).where(db.Breeding.id == mating.id).execute()
        self._login()
        response = self.client.post(URL, json=self._body(paper_number="G1-2561"))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(
            (response.get_json()["breeding"]["litter_number"], response.get_json()["individual"]["number"]),
            (6, "G1-2561"),
        )

    def test_a_mating_number_of_last_year_is_not_kept_after_new_year(self):
        # Mated 1 December 2024 and numbered 5 there (mating + 30 days counts in 2024); born 2 January 2025, the
        # year's first litter: 1, not last year's 5
        mating = self._mating(date(2024, 12, 1))
        db.Breeding.update(litter_number=5).where(db.Breeding.id == mating.id).execute()
        self._login()
        response = self.client.post(URL, json=self._body(birth_date="2025-01-02", paper_number="G1-2511"))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["breeding"], {"id": mating.id, "litter_number": 1, "created": False})

    def test_an_unnumbered_litter_is_ordered_by_id_among_same_day_litters(self):
        # A (the older row, unnumbered) and B (a later row, numbered 1) born the same day: check_litter_order puts
        # A first, so A's first certificate cannot take 2 after B; the renumber conflict instead
        self._litter(date(2025, 5, 10), None, mother=self.parents[0], father=self.parents[1])
        self._litter(date(2025, 5, 10), 1)
        db.User.update(fullname="Test Namn").where(db.User.id == self.owner.id).execute()
        before = self._written()
        self._login()
        response = self.client.post(URL, json=self._body(certificate_type="digital", paper_certificate=None))
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "litter_order_conflict"))
        self.assertIn("Numrera om kullarna under Kullar och parningar", response.get_json()["detail"])
        self.assertEqual(self._written(), before)
        response = self.client.post(URL, json=self._body(paper_number="G1-2521"))
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertEqual(self._written(), before)
        # and the suggestion says so before saving, not a 2 that the registration then refuses
        suggestion = self.client.get(
            f"{URL}/suggest-number", query_string={"mother": "G1-1911", "father": "G2-1711", "birth_date": BIRTH}
        )
        self.assertEqual((suggestion.status_code, suggestion.get_json()["title"]), (409, "litter_order_conflict"))
        # the litter exists: renumber it, not "+ Ny kull" again
        self.assertIn("Numrera om kullarna under Kullar och parningar", suggestion.get_json()["detail"])

    def test_a_numbered_mating_out_of_order_gets_the_next_number(self):
        # The mating's 1 no longer fits (litter 2 was born before this birth), and mated 28 days before, its
        # estimate (mating + 30 days) lies after the birth: counted against itself it would be a false order
        # conflict; left out, the birth takes the year's next, 3
        self._litter(date(2025, 3, 1), 2)
        mating = self._mating(date(2025, 4, 12))
        db.Breeding.update(litter_number=1).where(db.Breeding.id == mating.id).execute()
        self._login()
        response = self.client.post(URL, json=self._body(paper_number="G1-2531"))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["breeding"], {"id": mating.id, "litter_number": 3, "created": False})

    def test_a_mating_in_the_herd_the_doe_was_sold_from_is_named(self):
        # Mated in another herd, where the doe stood then: it does not follow her yet, and a second litter would
        # overlap it, so the refusal says where the mating is
        db.Breeding.create(
            breeding_herd_id=self.herds[1], mother=self.parents[0], father=self.parents[1], breed_date=date(2025, 4, 5)
        )
        before = self._written()
        self._login()
        response = self.client.post(URL, json=self._body())
        self.assertEqual(response.status_code, 409, response.get_json())
        self.assertEqual(response.get_json()["title"], "mating_in_other_herd")
        self.assertIn(f"besättning {self.herds[1].herd}", response.get_json()["detail"])
        self.assertEqual(self._written(), before)
        suggestion = self.client.get(
            f"{URL}/suggest-number", query_string={"mother": "G1-1911", "father": "G2-1711", "birth_date": BIRTH}
        )
        self.assertEqual((suggestion.status_code, suggestion.get_json()["title"]), (409, "mating_in_other_herd"))

    def test_a_mating_changed_before_the_lock_is_refused(self):
        from unittest import mock

        mating = self._mating(date(2025, 4, 5))
        seen = db.Breeding.get_by_id(mating.id)
        # another father written after the mating was chosen, before the registration's locks
        db.Breeding.update(father=self.individuals[1]).where(db.Breeding.id == mating.id).execute()
        before = self._written()
        self._login()
        with mock.patch("utils.registration.open_mating", return_value=seen):
            response = self.client.post(URL, json=self._body())
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "mating_changed"))
        self.assertEqual(self._written(), before)
        self.assertIsNone(db.Breeding.get_by_id(mating.id).birth_date)

    def test_a_refusal_after_the_birth_was_written_leaves_the_mating_open(self):
        from unittest import mock

        from utils.registration import DIGITAL_FORBIDDEN

        mating = self._mating(date(2025, 4, 5))
        db.User.update(fullname="Test Namn").where(db.User.id == self.owner.id).execute()
        self._login()
        calls = []

        def refusal(user, herd):
            calls.append(db.Breeding.get_by_id(mating.id).birth_date)
            return None if len(calls) == 1 else (403, "digital_certificate_forbidden", DIGITAL_FORBIDDEN)

        with mock.patch("utils.registration.digital_certificate_refusal", side_effect=refusal):
            response = self.client.post(URL, json=self._body(certificate_type="digital", paper_certificate=None))
        self.assertEqual(response.status_code, 403, response.get_data(as_text=True))
        self.assertEqual(calls[1], date(2025, 5, 10))  # the second check saw the birth written, and it was undone
        after = db.Breeding.get_by_id(mating.id)
        self.assertEqual((after.birth_date, after.litter_size, after.litter_number), (None, None, None))

    def test_an_open_mating_outside_a_gestation_still_refuses_a_second_mating(self):
        # Mated 41 days before the birth: not this litter's mating, and the default mating date
        # (9 April) falls in its gestation.
        self._mating(date(2025, 3, 30))
        before = self._written()
        self._login()
        response = self.client.post(URL, json=self._body())
        self.assertEqual(
            (response.status_code, response.get_json()["detail"]),
            (
                400,
                "Honan har en parning 2025-03-30 utan registrerad födsel, som räknas som dräktighet till och med "
                "2025-05-07. Kontrollera datumen. Blev parningen ingen kull, ta bort den först.",
            ),
        )
        self.assertEqual(self._written(), before)

    def test_a_mating_dated_before_an_open_mating_is_refused(self):
        # Mated 25 days before the birth, too short for this litter: the default mating date (9 April) lies
        # before it, and a second mating within a gestation is refused in both directions (#352).
        self._mating(date(2025, 4, 15))
        before = self._written()
        self._login()
        response = self.client.post(URL, json=self._body())
        self.assertEqual(
            (response.status_code, response.get_json()["detail"]),
            (400, "Honan har en parning 2025-04-15 inom dräktighetstiden"),
        )
        self.assertEqual(self._written(), before)

    def test_the_litter_number_follows_the_years_litters(self):
        # Litters 1 and 3 earlier in the year (2 was deleted): the new one is 4, not the colliding 3.
        self._litter(date(2025, 1, 5), 1)
        self._litter(date(2025, 2, 1), 3)
        self._login()
        response = self.client.post(URL, json=self._body(paper_number="G1-2541"))
        self.assertEqual(response.status_code, 201, response.get_json())
        data = response.get_json()
        self.assertEqual((data["breeding"]["litter_number"], data["individual"]["number"]), (4, "G1-2541"))

    def test_a_litter_born_before_a_numbered_litter_is_refused(self):
        # Digital: a paper certificate gets the number conflict litter_order instead (test_number_check).
        self._litter(date(2025, 8, 1), 1)
        before = self._written()
        db.User.update(fullname="Test Namn").where(db.User.id == self.owner.id).execute()  # the issuer needs a name
        self._login()
        response = self.client.post(URL, json=self._body(certificate_type="digital", paper_certificate=None))
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "litter_order_conflict"))
        self.assertEqual(self._written(), before)

    def _after_planning(self, change):
        """Runs `change` after the registration planned its litter and before it takes the locks."""
        from unittest import mock

        from utils import registration

        real = registration._plan_new_litter

        def planned(*args, **kwargs):
            result = real(*args, **kwargs)
            change()
            return result

        return mock.patch("utils.registration._plan_new_litter", side_effect=planned)

    def test_a_litter_registered_at_the_same_time_is_refused_not_joined(self):
        self._login()
        before = self._written()

        def appears():
            self._litter(date(2025, 5, 10), 1, mother=self.parents[0], father=self.parents[1])

        with self._after_planning(appears):
            response = self.client.post(URL, json=self._body())
        self.assertEqual(
            (response.status_code, response.get_json()["title"]),
            (409, "litter_registered_meanwhile"),
            response.get_json(),
        )
        # the other writer's litter is made on this connection, so the request's outer transaction takes it back too
        self.assertEqual(self._written(), before)

    def test_a_litter_changed_before_the_lock_is_refused(self):
        litter = self._litter(date(2025, 5, 10), 1, mother=self.parents[0], father=self.parents[1])
        self._login()
        before = self._written()
        with self._after_planning(
            lambda: db.Breeding.update(father=self.individuals[1]).where(db.Breeding.id == litter.id).execute()
        ):
            response = self.client.post(URL, json=self._body())
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "mating_changed"))
        self.assertEqual(self._written(), before)

    def test_a_litter_the_user_may_not_register_in_is_told_like_a_missing_one(self):
        mother, father = (db.Individual.get(db.Individual.number == n) for n in ("M3-1911", "M3-1811"))
        answers = []
        for existing in (False, True):
            if existing:
                db.Breeding.create(
                    breeding_herd_id=mother.current_herd, birth_date=date(2025, 5, 10), litter_number=1,
                    mother=mother, father=father, litter_size=5, litter_size6w=5,
                )  # fmt: skip
            for named in (None, 12345):
                self.client = APP.test_client(use_cookies=True)
                self._login()
                response = self.client.post(
                    URL, json=self._body(mother="M3-1911", father="M3-1811", open_mating_id=named)
                )
                data = response.get_json()
                answers.append((response.status_code, data["title"], data["detail"], data.get("field")))
        self.assertEqual(answers[0][0], 403, answers)
        self.assertEqual(len(set(answers)), 1, answers)

    def test_a_right_lost_while_waiting_for_the_locks_writes_no_litter(self):
        """The digital right is checked again once every lock is held; a refusal rolls back the new litter."""
        from unittest import mock

        from utils.registration import DIGITAL_FORBIDDEN

        before = self._written()
        db.User.update(fullname="Test Namn").where(db.User.id == self.owner.id).execute()
        self._login()
        litters_seen = []

        def refusal(user, herd):
            litters_seen.append(db.Breeding.select().count())
            if len(litters_seen) == 1:
                return None
            return 403, "digital_certificate_forbidden", DIGITAL_FORBIDDEN

        with mock.patch("utils.registration.digital_certificate_refusal", side_effect=refusal):
            response = self.client.post(URL, json=self._body(certificate_type="digital", paper_certificate=None))
        self.assertEqual(response.status_code, 403, response.get_data(as_text=True))
        # The second check ran with the new litter already created in the transaction, and the refusal undid it.
        self.assertEqual(litters_seen[1], litters_seen[0] + 1)
        self.assertEqual(self._written(), before)

    def test_a_doe_outside_the_users_herds_is_refused(self):
        before = self._written()
        self._login()
        response = self.client.post(URL, json=self._body(mother="M3-1911", father="M3-1811"))
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self._written(), before)

    def test_a_buck_of_another_genebank_is_refused(self):
        before = self._written()
        self._login()
        response = self.client.post(URL, json=self._body(father="M3-1811"))
        self.assertEqual(
            (response.status_code, response.get_json()["detail"]),
            (400, "Fadern måste vara registrerad i samma genbank som modern."),
        )
        self.assertEqual(self._written(), before)

    def test_unknown_parents_are_refused(self):
        self._login()
        for parents in ({"mother": "G1-9999"}, {"father": None}):
            with self.subTest(parents=parents):
                response = self.client.post(URL, json=self._body(**parents))
                self.assertEqual(
                    (response.status_code, response.get_json()["detail"]),
                    (400, "Välj mor och far bland registrerade kaniner."),
                )

    def test_litter_sizes_are_validated(self):
        before = self._written()
        self._login()
        for sizes, detail in (
            ({"litter_size": 5, "litter_size6w": 6}, "Antal levande vid 6 veckor kan inte vara fler än antal födda."),
            ({"litter_size": 0}, "Ange antal födda (minst 1)."),
            ({"litter_size6w": None}, "Ange antal levande vid 6 veckor (minst 1)."),
        ):
            with self.subTest(sizes=sizes):
                response = self.client.post(URL, json=self._body(**sizes))
                self.assertEqual((response.status_code, response.get_json()["detail"]), (400, detail))
        self.assertEqual(self._written(), before)

    def test_a_doe_with_another_litter_that_day_is_refused(self):
        # The same doe and day with another buck: two litters 0 days apart (the 26-day rule).
        self._litter(date(2025, 5, 10), 1, mother=self.parents[0], father=self.individuals[1])
        before = self._written()
        self._login()
        response = self.client.post(URL, json=self._body())
        self.assertEqual(
            (response.status_code, response.get_json()["detail"]),
            (
                400,
                "Honan har en kull som föddes 2025-05-10. Kullar av samma hona måste födas med minst "
                "26 dagars mellanrum.",
            ),
        )
        self.assertEqual(self._written(), before)

    def test_a_litter_from_a_mating_the_day_she_kindled_is_registered(self):
        # Her litter 28 days before: the mating is put on that day, not 31 days back inside its gestation
        self._litter(date(2025, 4, 12), 1, mother=self.parents[0], father=self.individuals[1])
        self._login()
        response = self.client.post(URL, json=self._body(paper_number="G1-2521"))  # the year's second litter
        self.assertEqual(response.status_code, 201, response.get_json())
        litter = db.Breeding.get_by_id(response.get_json()["breeding"]["id"])
        self.assertEqual((litter.breed_date, litter.birth_date), (date(2025, 4, 12), date(2025, 5, 10)))

    def test_a_litter_younger_than_six_weeks_is_refused(self):
        before = self._written()
        self._login()
        response = self.client.post(URL, json=self._body(birth_date=str(date.today() - timedelta(days=20))))
        self.assertEqual((response.status_code, response.get_json()["title"]), (422, "too_young"))
        self.assertEqual(self._written(), before)

    def test_paper_requires_its_number(self):
        before = self._written()
        self._login()
        response = self.client.post(URL, json=self._body(paper_certificate=None))
        self.assertEqual(
            (response.status_code, response.get_json()["detail"]), (400, "Intygsnummer krävs för pappersintyg.")
        )
        self.assertEqual(self._written(), before)

    def test_a_failure_after_the_litter_was_created_rolls_it_back(self):
        # Paper certificate "12" belongs to G1-2111: refused (number_conflict) with the litter not written.
        before = self._written()
        self._login()
        response = self.client.post(URL, json=self._body(paper_certificate="12"))
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self._written(), before)
        self.assertFalse(db.Breeding.select().where(db.Breeding.birth_date == date(2025, 5, 10)).exists())


class TestShortcutSuggestion(ShortcutMixin, DatabaseTest):
    def _suggest(self, **params):
        query = {"mother": "G1-1911", "father": "G2-1711", "birth_date": BIRTH, **params}
        return self.client.get(f"{URL}/suggest-number", query_string=query)

    def test_suggests_the_first_number_of_the_new_litter(self):
        self._litter(date(2025, 2, 1), 1)
        self._login()
        response = self._suggest()
        self.assertEqual(response.status_code, 200, response.get_json())
        data = response.get_json()
        self.assertEqual(
            (data["suggested"], data["litter_number"], data["breeding_id"], data["certificate_blocked_reason"]),
            ("G1-2521", 2, None, "litter_size6w_required"),
        )
        self.assertEqual(db.Breeding.select().where(db.Breeding.birth_date == date(2025, 5, 10)).count(), 0)

    def test_suggests_the_next_number_of_an_existing_litter(self):
        litter = self._litter(date(2025, 5, 10), 1, mother=self.parents[0], father=self.parents[1])
        self._login()
        data = self._suggest().get_json()
        self.assertEqual((data["suggested"], data["breeding_id"], data["litter_number"]), ("G1-2511", litter.id, 1))

    def test_names_the_open_mating_that_gets_the_birth(self):  # #352: the dialog says so before saving
        mating = self._mating(date(2025, 4, 5))
        self._login()
        data = self._suggest().get_json()
        self.assertEqual(
            (data["suggested"], data["breeding_id"], data["open_mating"]),
            ("G1-2511", None, {"id": mating.id, "breed_date": "2025-04-05"}),
        )

    def test_names_the_open_mating_on_a_number_conflict_too(self):
        # A numbered litter born later: the order conflict (the paper flow's), and the mating that gets the birth
        mating = self._mating(date(2025, 4, 5))
        self._litter(date(2025, 8, 1), 1)
        self._login()
        response = self._suggest()
        self.assertEqual(
            (response.status_code, response.get_json()["title"], response.get_json()["open_mating"]),
            (409, "litter_order_conflict", {"id": mating.id, "breed_date": "2025-04-05"}),
        )

    def test_a_mating_elsewhere_is_not_told_without_the_herds_right(self):
        # The doe of a herd the user may not register in, mated in another herd: a 403, never that herd's mating
        mother, father = (db.Individual.get(db.Individual.number == n) for n in ("M3-1911", "M3-1811"))
        elsewhere = db.Herd.create(
            genebank=self.genebanks[1], herd="M4", herd_name="Mellerudherd4"
        )  # one genebank (#484)
        db.Breeding.create(breeding_herd_id=elsewhere, mother=mother, father=father, breed_date=date(2025, 4, 5))
        self._login()
        response = self._suggest(mother="M3-1911", father="M3-1811")
        self.assertEqual(response.status_code, 403, response.get_json())
        self.assertNotIn("open_mating", response.get_json())

    def test_an_existing_litter_and_a_missing_one_are_refused_alike(self):
        mother, father = (db.Individual.get(db.Individual.number == n) for n in ("M3-1911", "M3-1811"))
        self._login()
        missing = self._suggest(mother="M3-1911", father="M3-1811")
        db.Breeding.create(
            breeding_herd_id=mother.origin_herd, mother=mother, father=father, birth_date=BIRTH, litter_number=1
        )
        existing = self._suggest(mother="M3-1911", father="M3-1811")
        self.assertEqual(missing.status_code, 403, missing.get_json())
        self.assertEqual(existing.get_json(), missing.get_json())
        self.assertEqual(existing.get_json()["detail"], "Du får inte registrera kaniner i den här kullen.")

    def test_refusals_match_the_registration(self):
        self._litter(date(2025, 8, 1), 1)
        self._login()
        self.assertEqual(self._suggest().status_code, 409)
        self.assertEqual(self._suggest(mother="M3-1911", father="M3-1811").status_code, 403)
        self.assertEqual(self._suggest(birth_date="maj").status_code, 400)


class TestShortcutDigital(ShortcutMixin, CertV2Mixin, DatabaseTest):
    def test_digital_is_issued_at_once(self):
        self._start_mock_aws()
        self._login()
        # Parents with a pedigree of their own, so the real certificate data can be built.
        response = self.client.post(
            URL,
            json=self._body(mother="G1-2111", father="G2-2011", certificate_type="digital", paper_certificate=None),
        )
        self.assertEqual(response.status_code, 201, response.get_json())
        data = response.get_json()
        created = db.Individual.get(db.Individual.number == data["individual"]["number"])
        self.assertIsNone(data["certificate_error"])
        self.assertIsNotNone(created.digital_certificate)
        self.assertEqual(data["certificate"], str(created.digital_certificate))
        self.assertEqual(data["individual"]["digital_certificate"], created.digital_certificate)
        self.assertTrue(db.DigitalCertificateV2.get(db.DigitalCertificateV2.individual == created).is_current)
