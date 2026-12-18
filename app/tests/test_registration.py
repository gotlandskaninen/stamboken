"""One function registers a rabbit: the checks every way in shares (utils/registration.py).

isort:skip_file
"""

import os
from datetime import date
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
from herdbook import APP, limiter  # noqa: E402
from utils.individual_commands import NOT_A_CERTIFICATE  # noqa: E402

from tests.database_test import DatabaseTest  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402
from tests.paper_photo import use_photo_client  # noqa: E402

limiter.enabled = False

URL = "/api/v2/individual"


class RegistrationTest(DatabaseTest):
    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        use_photo_client(self)
        self.client = APP.test_client(use_cookies=True)
        super().setUp()

    def _login(self, username="admin", password="pass"):  # nosemgrep: hardcoded-password-default-argument
        return self.client.post("/api/login", json={"username": username, "password": password})

    def _litter(self, litter_number=1, **fields):
        """A historic litter of G1 (exempt from the current year's order check), without parents."""
        fields = {
            "litter_size": 5, "litter_size6w": 5, "litter_size6w_preliminary": False,
            "breeding_herd_id": self.herds[0], **fields,
        }  # fmt: skip
        return db.Breeding.create(birth_date=date(2025, 3, 25), litter_number=litter_number, **fields)

    def _body(self, litter, position=1, **overrides):
        body = {
            "breeding_id": litter.id,
            "sex": "female",
            "color": "bleighe",
            "certificate_type": "paper",
            "paper_certificate": f"REG-{litter.id}-{position}",
            "paper_number": f"G1-25{litter.litter_number}{position}",
        }
        return {**body, **overrides}

    def _written(self):
        return db.Individual.select().count(), db.Breeding.select().count(), db.Bunny.select().count()

    def _refused(self, body, status, title, field=None):
        before = self._written()
        response = self.client.post(URL, json=body)
        data = response.get_json()
        self.assertEqual((response.status_code, data["title"]), (status, title), data)
        if field is not None:
            self.assertEqual(data.get("field"), field)
        self.assertEqual(self._written(), before)
        return data


class TestBirthHerd(RegistrationTest):
    def paper(self):
        mother, father = self.parents[:2]
        return {
            "mother": mother.number, "father": father.number, "birth_date": "2025-03-03",
            "litter_size": 5, "litter_size6w": 5, "sex": "female", "color": "bleighe",
            "certificate_type": "paper", "paper_number": "G1-2511", "paper_certificate": "TEST-561",
        }  # fmt: skip

    def test_pending_litter_owns_the_father_and_counts(self):
        mother, father = self.parents[:2]
        other = db.Individual.create(origin_herd=self.herds[0], number="G1-2019", sex="male")
        pending = db.PendingLitter.create(
            herd=self.herds[0],
            round=db.YearlyReportRound.create(report_year=2025, created_by=self.admin),
            mother=mother,
            father=father,
            birth_date=date(2025, 3, 3),
            litter_size=4,
            litter_size6w=3,
        )
        self._login()
        denied = self.client.post(URL, json=self.paper() | {"father": other.number})
        self.assertEqual(denied.status_code, 409, denied.get_json())
        self.assertIn("fadern", denied.get_json()["detail"].lower())
        failed = self.client.post(URL, json=self.paper() | {"sex": "unknown"})
        self.assertEqual(failed.status_code, 422, failed.get_json())
        self.assertTrue(db.PendingLitter.get_by_id(pending.id))
        response = self.client.post(URL, json=self.paper())
        self.assertEqual(response.status_code, 201, response.get_json())
        (litter,) = db.Breeding.select().where(
            db.Breeding.mother == mother, db.Breeding.birth_date == pending.birth_date
        )
        self.assertEqual((litter.litter_size, litter.litter_size6w), (4, 3))
        self.assertFalse(db.PendingLitter.select().exists())

    def test_first_herd_year_lock_includes_mothers_birth_litter(self):
        from utils.individual_number_v2 import lock_herd_year

        mother, father = self.parents[:2]
        db.PendingLitter.create(
            herd=self.herds[0],
            round=db.YearlyReportRound.create(report_year=2025, created_by=self.admin),
            mother=mother,
            father=father,
            birth_date=date(2025, 3, 3),
            litter_size=5,
        )
        locked = []

        def record(*args, **kwargs):
            rows = lock_herd_year(*args, **kwargs)
            locked.append([row.id for row in rows])
            return rows

        self._login()
        with mock.patch("utils.registration.lock_herd_year", side_effect=record):
            response = self.client.post(URL, json=self.paper())
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertIn(mother.breeding_id, locked[0])

    def test_unknown_holder_refuses_registration_and_number_previews(self):
        ht_row("TRANSFER", individual=self.parents[0], herd=None, herd_tracking_date=date(2025, 2, 1))
        self._login()
        body = self.paper()
        query = {key: body[key] for key in ("mother", "father", "birth_date")}
        for response in (
            self.client.get(f"{URL}/suggest-number", query_string=query),
            self.client.get("/api/v2/breeding/first-litter", query_string=query | {"herd": "G1"}),
            self.client.post(f"{URL}/number-check", json=body),
            self.client.post(URL, json=body),
        ):
            self.assertEqual(response.status_code, 422, response.get_json())
            self.assertEqual(
                response.get_json()["detail"],
                "Stamboken vet inte var modern stod på födelsedagen 3 mars 2025. Kontakta genbanksansvarig.",
            )

    def test_paper_herd_must_have_held_the_mother_at_birth(self):
        mother = self.parents[0]
        ht_row("TRANSFER", individual=mother, herd=self.herds[1], herd_tracking_date=date(2025, 2, 1))
        ht_row("TRANSFER", individual=mother, herd=self.herds[0], herd_tracking_date=date(2025, 4, 1))
        body = self.paper()
        message = "Modern stod inte i G1 på födelsedagen 3 mars 2025. Registrera först köpet av modern, med rätt datum."
        before = self._written()
        for user in ("owner", "admin", "man"):
            self.client.get("/api/logout")
            self._login(user)
            for url in (f"{URL}/number-check", URL):
                with self.subTest(user=user, url=url):
                    response = self.client.post(url, json=body)
                    self.assertEqual(response.status_code, 422, response.get_json())
                    self.assertEqual(response.get_json().get("detail"), message, response.get_json())
                    self.assertEqual(self._written(), before)
        query = {key: body[key] for key in ("mother", "father", "birth_date")}
        suggestion = self.client.get(f"{URL}/suggest-number", query_string=query)
        self.assertEqual(suggestion.get_json()["suggested"], "G2-2511")
        body["paper_number"] = "G2-2511"
        self.assertEqual(self.client.post(f"{URL}/number-check", json=body).get_json()["status"], "match")
        response = self.client.post(URL, json=body)
        self.assertEqual(response.status_code, 201, response.get_json())
        rabbit = db.Individual.get(db.Individual.number == "G2-2511")
        self.assertEqual(rabbit.origin_herd, self.herds[1])
        self.assertEqual(rabbit.breeding.breeding_herd_id, self.herds[1])

    def test_found_and_selected_litters_are_checked_against_their_stored_herd(self):
        mother, father = self.parents[:2]
        ht_row("TRANSFER", individual=mother, herd=self.herds[1], herd_tracking_date=date(2025, 2, 1))
        litter = self._litter(mother=mother, father=father)
        self._login()
        for key in (
            {"breeding_id": litter.id},
            {"mother": mother.number, "father": father.number, "birth_date": str(litter.birth_date)},
        ):
            body = self._body(litter)
            del body["breeding_id"]
            for response in (
                self.client.get(f"{URL}/suggest-number", query_string=key),
                self.client.post(f"{URL}/number-check", json=body | key),
                self.client.post(URL, json=body | key),
            ):
                self.assertEqual(response.status_code, 422, response.get_json())
                self.assertEqual(
                    response.get_json().get("detail"),
                    "Modern stod inte i G1 på födelsedagen 25 mars 2025. "
                    "Registrera först köpet av modern, med rätt datum.",
                    response.get_json(),
                )
        self.assertFalse(db.Individual.select().where(db.Individual.breeding == litter).exists())

    def test_registration_rechecks_a_backdated_transfer_under_the_parent_locks(self):
        mother = self.parents[0]
        self._login()

        def lock_after_transfer(ids):
            ht_row("TRANSFER", individual=mother, herd=self.herds[1], herd_tracking_date=date(2025, 3, 3))
            ht_row("TRANSFER", individual=mother, herd=self.herds[0], herd_tracking_date=date(2025, 4, 1))
            db.lock_individuals(ids)

        with mock.patch("utils.registration.lock_individuals", side_effect=lock_after_transfer):
            result = self._refused(self.paper(), 422, "Unprocessable Entity", "mother")
        self.assertIn("G1 på födelsedagen 3 mars 2025", result["detail"])


class TestChecks(RegistrationTest):
    def test_a_rabbit_is_a_doe_or_a_buck(self):
        litter = self._litter()
        self._login()
        for sex in (None, "unknown", ""):
            with self.subTest(sex=sex):
                self._refused(self._body(litter, sex=sex), 422, "sex_required", "sex")
        self.assertEqual(self.client.post(URL, json=self._body(litter, sex="male")).status_code, 201)

    def test_the_colour_is_required_and_in_the_genebanks_list(self):
        litter = self._litter()
        self._login()
        self._refused(self._body(litter, color=None), 422, "color_required", "color")
        self._refused(self._body(litter, color="nosuchcolour"), 422, "unknown_color", "color")
        self._refused(self._body(litter, color="bläåh"), 422, "unknown_color", "color")  # Mellerud's

    def test_the_count_born_is_filled_from_the_request_and_capped(self):
        litter = self._litter(litter_size=None, litter_size6w=None)
        for slot in (1, 2, 3):
            db.Bunny.create(breeding=litter, slot_order=slot)
        self._login()
        body = self._body(litter, litter_size6w=3)
        self._refused(body, 422, "litter_size_required", "litter_size")
        self._refused({**body, "litter_size": 2}, 422, "litter_size_too_small", "litter_size")  # three rows
        response = self.client.post(URL, json={**body, "litter_size": 4})
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(db.Breeding.get_by_id(litter.id).litter_size, 4)

    def test_a_count_born_already_stored_is_not_held_against_a_rabbit_without_a_row(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        for slot in (1, 2, 3):
            db.Bunny.create(breeding=litter, slot_order=slot, observed_sex="female")
        self._login()
        # three rows, three born: the three register against their rows; a fourth is the generator's cap
        for position in (1, 2, 3):
            self.assertEqual(self.client.post(URL, json=self._body(litter, position)).status_code, 201)
        fourth = self.client.post(URL, json=self._body(litter, 4))
        self.assertEqual(
            (fourth.status_code, fourth.get_json()["title"]), (422, "certificate_quota_exceeded"), fourth.get_json()
        )

    def test_the_litter_order_is_checked_in_the_herd_itself_not_in_the_other_genebanks_same_code(self):
        class Frozen(date):  # this year's litters must be past 42 days whenever the test runs
            @classmethod
            def today(cls):
                return date(2026, 11, 16)

        patcher = mock.patch("utils.registration.date", Frozen)
        patcher.start()
        self.addCleanup(patcher.stop)
        this_year = 2026
        yy = str(this_year)[2:]
        other_g1 = db.Herd.create(genebank=self.genebanks[1], herd="G1", is_active=True)

        def litter(herd, month, number):
            return db.Breeding.create(
                breeding_herd_id=herd, birth_date=date(this_year, 1, month), litter_number=number,
                litter_size=5, litter_size6w=5, litter_size6w_preliminary=False,
            )  # fmt: skip

        # G1 of Gotland has this year's litters out of order; Mellerud's G1 has one, in order
        late, early = litter(self.herds[0], 8, 1), litter(self.herds[0], 3, 2)
        target = litter(other_g1, 2, 1)
        body = {
            "breeding_id": target.id, "sex": "female", "color": "bläåh", "certificate_type": "paper",
            "paper_certificate": "OTHER-1", "paper_number": f"G1-{yy}11",
        }  # fmt: skip
        self._login()
        response = self.client.post(URL, json=body)
        self.assertEqual(response.status_code, 201, response.get_json())
        # The same herd out of order: its own litters are named, and only those
        litter(other_g1, 1, 2)
        response = self.client.post(URL, json={**body, "paper_certificate": "OTHER-2", "paper_number": f"G1-{yy}12"})
        data = response.get_json()
        self.assertEqual((response.status_code, data["title"]), (409, "litter_order_conflict"), data)
        named = {c["breeding_id"] for c in data["conflicts"]}
        self.assertTrue(named)
        self.assertFalse(named & {late.id, early.id}, named)

    def test_a_count_from_the_call_is_not_below_the_rabbits_known_alive(self):
        litter = self._litter(litter_size=5, litter_size6w=None)
        for number in (1, 2):  # alive, without roster rows, with certificates of their own
            db.Individual.create(
                number=f"G1-251{number}", origin_herd=self.herds[0], breeding=litter, certificate=f"SIB-{number}"
            )
        self._login()
        body = self._body(litter, position=3)
        # two alive and this one is the third: confirming 1 is refused, 3 is registered
        data = self._refused({**body, "litter_size6w": 1}, 422, "litter_size6w_below_alive", "litter_size6w")
        self.assertIn("2 levande", data["detail"])
        self.assertIsNone(db.Breeding.get_by_id(litter.id).litter_size6w)
        response = self.client.post(URL, json={**body, "litter_size6w": 3})
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(db.Breeding.get_by_id(litter.id).litter_size6w, 3)

    def test_a_paper_certificate_number_is_trimmed_and_not_only_spaces(self):
        litter = self._litter()
        self._login()
        self._refused(self._body(litter, paper_certificate="   "), 400, "Bad Request")
        response = self.client.post(URL, json=self._body(litter, paper_certificate="  SPC-1  "))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["individual"]["certificate"], "SPC-1")

    def test_a_date_is_no_paper_certificate_number(self):
        litter = self._litter()
        self._login()
        data = self._refused(
            self._body(litter, paper_certificate="2025-03-08"), 400, "Bad Request", "paper_certificate"
        )
        self.assertEqual(data["detail"], "Ser inte ut som ett intygsnummer.")

    def test_the_retry_of_a_registration_saved_with_a_date_gets_its_rabbit(self):
        """#607: saved before the rule, its answer lost: the retry with its key is answered as before."""
        litter = self._litter()
        self._login()
        key = "00000000-0000-4000-8000-000000000607"
        first = self.client.post(URL, json=self._body(litter, registration_key=key))
        self.assertEqual(first.status_code, 201, first.get_json())
        rabbit = db.Individual.get(db.Individual.registration_key == key)
        db.Individual.update(certificate="2025-03-08").where(db.Individual.id == rabbit.id).execute()
        retry = self.client.post(URL, json=self._body(litter, registration_key=key, paper_certificate="2025-03-08"))
        self.assertEqual((retry.status_code, retry.get_json()["individual"]["id"]), (200, rabbit.id), retry.get_json())
        other = self._body(litter, registration_key=key.replace("607", "608"), paper_certificate="2025-03-08")
        self.assertEqual(self._refused(other, 400, "Bad Request", "paper_certificate")["detail"], NOT_A_CERTIFICATE)

    def test_alive_at_six_weeks_cannot_exceed_the_born(self):
        litter = self._litter(litter_size=3, litter_size6w=4)  # stored: four alive of three born
        self._login()
        self._refused(self._body(litter), 422, "litter_size6w_above_born", "litter_size6w")
        sent = self._litter(2, litter_size=3, litter_size6w=None)
        self._refused(self._body(sent, litter_size6w=4), 422, "litter_size6w_above_born", "litter_size6w")

    def test_a_digital_certificate_needs_a_confirmed_count_before_anything_is_written(self):
        litter = self._litter(litter_size6w=5, litter_size6w_preliminary=True)
        db.User.update(fullname="Test Namn").where(db.User.id == self.owner.id).execute()
        self._login("owner")
        body = {"breeding_id": litter.id, "sex": "female", "color": "bleighe", "certificate_type": "digital"}
        self._refused(body, 422, "litter_size6w_preliminary", "litter_size6w")
        self.assertTrue(db.Breeding.get_by_id(litter.id).litter_size6w_preliminary)

    def test_a_viewer_of_another_genebanks_same_code_herd_may_not_register(self):
        """Herd codes are unique only within a genebank: the owner of Mellerud's G1 is not G1's owner."""
        other_g1 = db.Herd.create(genebank=self.genebanks[1], herd="G1", is_active=True)
        stranger = da.register_user("stranger", "pass")
        stranger.add_role("owner", other_g1.id)
        litter = self._litter()
        self._login("stranger")
        self._refused(self._body(litter), 403, "Forbidden")
        self.client = APP.test_client(use_cookies=True)
        self._login("owner")  # the real owner of G1
        response = self.client.post(URL, json=self._body(litter))
        self.assertEqual(response.status_code, 201, response.get_json())


LOGINS = {"manager": "man", "viewer": "spec"}


class TestOnePermissionRule(RegistrationTest):
    """Promote and POST /v2/individual share may_register: the same allow/deny for every role."""

    def _users(self):
        gx1 = db.Herd.create(genebank=self.genebanks[0], herd="GX1", is_active=True)
        other_g1 = db.Herd.create(genebank=self.genebanks[1], herd="G1", is_active=True)
        membership = db.Membership.create(member_number=61, membership_status="active")
        users = {"admin": self.admin, "manager": self.manager, "viewer": self.viewer, "owner": self.owner}
        other = da.register_user("other_manager", "pass")
        other.add_role("manager", self.genebanks[1].id)
        users["other_manager"] = other
        for name, herd in (("gx1_owner", gx1), ("other_g1_owner", other_g1)):
            users[name] = da.register_user(name, "pass")
            users[name].add_role("owner", herd.id)
        for name, role in (("family", "familjemedlem"), ("keeper", "skotare")):
            users[name] = da.register_user(name, "pass")
            member = db.Member.create(
                membership=membership, first_name=name, last_name="T", email=f"{name}@example.com",
                role=role, user=users[name],
            )  # fmt: skip
            db.HerdAccessGrant.create(member=member, herd=self.herds[0], granted_by=self.admin)
        return users

    def test_promote_and_post_agree_for_every_role(self):
        allowed = {"admin", "manager", "owner", "family", "keeper"}
        for number, name in enumerate(self._users(), 1):
            with self.subTest(role=name):
                self.client = APP.test_client(use_cookies=True)
                self.assertEqual(self._login(LOGINS.get(name, name)).status_code, 200)
                # GX1's owner registers into a GX1 litter: the special herds are no one's to register in
                herd = {"breeding_herd_id": db.Herd.get(db.Herd.herd == "GX1")} if name == "gx1_owner" else {}
                posted = self._litter(number * 2, **herd)
                row = db.Bunny.create(
                    breeding=self._litter(number * 2 + 1, **herd),
                    slot_order=1,
                    observed_sex="female",
                    observed_color="bleighe",
                )
                paper = {"certificate_type": "paper", "paper_certificate": f"P-{number}"}
                post = self.client.post(URL, json=self._body(posted)).status_code
                promote = self.client.post(
                    f"/api/v2/bunny/{row.id}/promote",
                    json={**paper, "paper_number": f"G1-25{number * 2 + 1}1"},
                ).status_code
                self.assertEqual((post, promote), (201, 201) if name in allowed else (403, 403))


class TestRosterRow(RegistrationTest):
    def _rows(self, litter, **per_row):
        return [
            db.Bunny.create(breeding=litter, slot_order=n, **fields) for n, fields in enumerate(per_row.values(), 1)
        ]

    def test_when_every_open_row_is_empty_the_first_is_linked(self):
        litter = self._litter(litter_size=3, litter_size6w=3)
        first, second, third = self._rows(litter, a={}, b={}, c={})
        self._login()
        response = self.client.post(URL, json=self._body(litter))
        self.assertEqual(response.status_code, 201, response.get_json())
        number = response.get_json()["individual"]["number"]
        first = db.Bunny.get_by_id(first.id)
        self.assertEqual((first.individual.number, first.fate), (number, "registered"))
        self.assertIsNone(db.Bunny.get_by_id(second.id).individual_id)
        self.assertEqual(db.Bunny.select().where(db.Bunny.breeding == litter).count(), 3)

    def test_the_row_holding_the_papers_number_is_linked_whatever_its_details(self):
        """The certificate's number decides the row (#454): no longer only when every open row is empty."""
        litter = self._litter(litter_size=3, litter_size6w=3)
        _, noted, _ = self._rows(litter, a={}, b={"notes": "svart nos"}, c={})
        self._login()
        response = self.client.post(URL, json=self._body(litter, position=2))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(db.Bunny.get_by_id(noted.id).individual.number, "G1-2512")

    def test_five_rows_with_sex_set_and_one_dead_link_the_row_of_the_number(self):
        litter = self._litter(litter_size=6, litter_size6w=5)
        rows = self._rows(litter, **{str(n): {"observed_sex": "female"} for n in range(5)}, dead={"fate": "died"})
        self._login()
        response = self.client.post(URL, json=self._body(litter))
        self.assertEqual(response.status_code, 201, response.get_json())
        linked = [row.id for row in db.Bunny.select().where(db.Bunny.breeding == litter) if row.individual_id]
        self.assertEqual((db.Bunny.select().where(db.Bunny.breeding == litter).count(), linked), (6, [rows[0].id]))

    def test_a_named_row_gets_its_own_number_and_its_details(self):
        """Any open row may be registered, not only the first (#454); sex and colour come from the row."""
        litter = self._litter(litter_size=3, litter_size6w=3)
        _, second, _ = self._rows(
            litter,
            a={"observed_sex": "female", "observed_color": "bleighe"},
            b={"observed_sex": "male", "observed_color": "bleighe"},
            c={},
        )
        self._login()
        paper = {"certificate_type": "paper", "paper_certificate": "ROW-1", "paper_number": "G1-2512"}
        response = self.client.post(f"/api/v2/bunny/{second.id}/promote", json=paper)
        self.assertEqual(response.status_code, 201, response.get_json())
        linked = db.Bunny.get_by_id(second.id)
        details = (linked.fate, linked.individual.sex, linked.individual.number)
        self.assertEqual(details, ("registered", "male", "G1-2512"))


class TestRollback(RegistrationTest):
    def test_a_refusal_leaves_nothing_written_inside_an_outer_transaction(self):
        from utils.individual_number_v2 import RosterActionError
        from utils.registration import register_rabbit

        before = self._written()
        with db.DATABASE.atomic():
            db.Color.create(name="outer-marker", genebank=self.genebanks[0])  # the caller's own write
            with self.assertRaises(RosterActionError) as refused:
                register_rabbit(
                    self.admin,
                    lambda herd: True,
                    litter={"mother": "G1-1911", "father": "G2-1711", "birth_date": "2025-05-10"},
                    litter_size=5,
                    litter_size6w=4,
                    sex="female",
                    color="nosuchcolour",  # refused after the new litter is written
                    certificate_type="paper",
                    paper_certificate="RB-1",
                    paper_number="G1-2511",
                )
            self.assertEqual(refused.exception.title, "unknown_color")
            self.assertEqual(self._written(), before)  # the litter it created is gone
            self.assertTrue(db.Color.select().where(db.Color.name == "outer-marker").exists())  # the caller's stays
