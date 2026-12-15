"""
The genebank rule (#484): a litter's herd, its known parents and its rabbits belong to one genebank, for every role,
on every path, and in the database. Synthetic herds and rabbits only.

isort:skip_file
"""

from contextlib import contextmanager
from datetime import date
from unittest import mock

import utils.data_access as da
import utils.database as db
import utils.registration as create
from herdbook import APP
from utils.individual_commands import ChangeOriginHerd, IndividualRefused, MoveToLitter, execute, register_litter
from utils.individual_number_v2 import RosterActionError

from tests.database_test import DatabaseTest
from tests.ht_helpers import ht_row, make_individual
from tests.test_legacy_api_contracts import FlaskTest

BORN = date(2025, 5, 10)
TEXT_MOTHER = "Modern är en mellerudskanin. Raserna får aldrig blandas."
TEXT_FATHER = "Fadern är en mellerudskanin. Raserna får aldrig blandas."


@contextmanager
def unguarded():
    """A transaction that writes past the triggers, to build the old rows the rule leaves alone."""
    with db.DATABASE.atomic():
        db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
        yield


class GenebankRuleTest(DatabaseTest):
    def setUp(self):
        super().setUp()
        self.g1, self.g2, self.m3 = self.herds
        self.doe = make_individual(self.g1, "G1-2011", date(2024, 5, 1), sex="female")
        self.buck = make_individual(self.g2, "G2-2012", date(2024, 5, 1), sex="male")
        self.m_doe = make_individual(self.m3, "M3-2013", date(2024, 5, 1), sex="female")
        self.m_buck = make_individual(self.m3, "M3-2014", date(2024, 5, 1), sex="male")
        ht_row("BIRTH", herd=self.g1, individual=self.doe, herd_tracking_date=date(2024, 5, 1))
        # bought into G1 (the origin still counts): she can be a mother there
        ht_row("BIRTH", herd=self.g1, individual=self.m_doe, herd_tracking_date=date(2024, 5, 1))

    def litter(self, mother=None, father=None, herd=None, **fields):
        fields = {"breed_date": date(2025, 4, 1), "birth_date": BORN, "litter_size": 3, "litter_size6w": 3, **fields}
        return db.Breeding.create(breeding_herd_id=herd or self.g1, mother=mother, father=father, **fields)

    def stored(self, litter):
        return db.Breeding.get_by_id(litter.id)

    def litters(self):
        return db.Breeding.select().count()

    # T1: the refusals of every path, for the admin too

    def test_report_litter_mother_of_the_other_genebank(self):
        before = self.litters()
        with self.assertRaises(IndividualRefused) as raised:
            register_litter(self.admin, self.m_doe.id, self.buck.id, BORN, 5, None, "G1", year=2025)
        self.assertEqual(raised.exception.envelope["message"], TEXT_MOTHER)
        self.assertEqual(raised.exception.envelope["code"], db.GENEBANK_MIXED_CODE)
        self.assertEqual(self.litters(), before)

    def test_report_litter_father_of_the_other_genebank_reads_as_a_missing_one(self):
        with self.assertRaises(IndividualRefused) as raised:
            register_litter(self.admin, self.doe.id, self.m_buck.id, BORN, 5, None, "G1", year=2025)
        self.assertEqual(
            raised.exception.envelope["message"], "Fadern måste vara registrerad i samma genbank som modern."
        )
        self.assertEqual(db.Breeding.select().where(db.Breeding.mother == self.doe.id).count(), 0)

    def test_a_new_litter_of_a_registration_refuses_the_mother_and_the_father(self):
        for mother, father, field in ((self.m_doe, self.buck, "mother"), (self.doe, self.m_buck, "father")):
            with self.subTest(field=field), self.assertRaises(RosterActionError) as raised:
                create.new_litter_refusal(self.g1, mother, father, BORN, lambda herd: True)
            self.assertEqual(raised.exception.status, 400 if field == "father" else 409)
            if field == "mother":
                answer = (raised.exception.detail, raised.exception.extra["code"])
                self.assertEqual(answer, (TEXT_MOTHER, "raser_blandas"))

    def test_a_litter_created_under_the_lock_refuses_a_mother_of_the_other_genebank(self):
        before = self.litters()
        with self.assertRaises(RosterActionError) as raised, db.DATABASE.atomic():
            create._create_litter(self.g1, self.m_doe, self.buck, BORN, None, 4, 4)
        self.assertEqual(raised.exception.detail, TEXT_MOTHER)
        self.assertEqual(self.litters(), before)

    def test_a_new_mating_refuses_each_parent_for_the_owner_and_the_admin(self):
        form = {"breeding_herd": "G1", "date": "2025-04-01"}
        cases = (
            (self.admin, self.m_doe, self.buck, TEXT_MOTHER),
            (self.admin, self.doe, self.m_buck, TEXT_FATHER),
            (self.owner, self.doe, self.m_buck, TEXT_FATHER),
        )
        for user, mother, father, text in cases:
            before = self.litters()
            with self.subTest(user=user.username, text=text):
                result = da.register_breeding({**form, "mother": mother.number, "father": father.number}, user.uuid)
                self.assertEqual(
                    (result["status"], result["message"], result["code"]), ("error", text, "raser_blandas")
                )
                self.assertEqual(self.litters(), before)

    def test_an_edited_litter_refuses_a_new_parent_and_a_new_herd(self):
        litter = self.litter(self.doe, self.buck)
        cases = (
            ({"father": self.m_buck.number}, TEXT_FATHER),
            ({"mother": self.m_doe.number}, TEXT_MOTHER),
            ({"breeding_herd": "M3"}, "Modern är en gotlandskanin. Raserna får aldrig blandas."),
        )
        for form, text in cases:
            with self.subTest(form=form):
                result = da.update_breeding({"id": litter.id, **form}, self.admin.uuid)
                self.assertEqual((result["status"], result["message"], result["problem_status"]), ("error", text, 409))
                self.assertEqual(result["code"], "raser_blandas")
        after = self.stored(litter)
        self.assertEqual(
            (after.mother_id, after.father_id, after.breeding_herd_id_id), (self.doe.id, self.buck.id, self.g1.id)
        )

    def test_moving_a_rabbit_into_a_litter_whose_mother_is_of_the_other_genebank(self):
        with unguarded():
            target = self.litter(self.m_doe, self.buck, birth_date=date(2025, 5, 11))
        kit = make_individual(self.g1, "G1-2521", date(2025, 5, 1), sex="female")
        with self.assertRaises(IndividualRefused) as raised:
            execute(self.admin, kit.id, lambda ctx: [MoveToLitter(target.id)], target_breeding=target.id)
        self.assertEqual(raised.exception.envelope["message"], TEXT_MOTHER)
        self.assertEqual(raised.exception.envelope["code"], "raser_blandas")
        self.assertNotEqual(db.Individual.get_by_id(kit.id).breeding_id, target.id)

    def test_moving_a_rabbit_into_a_litter_whose_father_is_of_the_other_genebank(self):
        with unguarded():
            target = self.litter(None, self.m_buck, birth_date=date(2025, 5, 11))
        kit = make_individual(self.g1, "G1-2521", date(2025, 5, 1), sex="female")
        with self.assertRaises(IndividualRefused) as raised:
            execute(self.admin, kit.id, lambda ctx: [MoveToLitter(target.id)], target_breeding=target.id)
        self.assertEqual(raised.exception.envelope["message"], TEXT_FATHER)

    def test_a_litter_moving_to_the_other_genebank_refuses_a_kit_that_is_a_parent_elsewhere(self):
        litter = self.litter(None, None)
        kit = db.Individual.create(origin_herd=self.g1, breeding=litter, number="G1-2531", sex="male")
        self.litter(self.doe, kit, birth_date=date(2025, 8, 1))
        result = da.update_breeding({"id": litter.id, "breeding_herd": "M3"}, self.admin.uuid)
        self.assertEqual(
            (result["status"], result["message"]), ("error", "Kaninen är en gotlandskanin. Raserna får aldrig blandas.")
        )
        self.assertEqual(self.stored(litter).breeding_herd_id_id, self.g1.id)

    def test_a_herd_with_litters_or_rabbits_keeps_its_genebank(self):
        mellerud = self.genebanks[1].id
        for herd in (self.g1, self.g2):
            result = da.update_herd({"id": herd.id, "genebank": mellerud}, self.admin.uuid)
            self.assertEqual(result["status"], "error")
            self.assertIn("kan inte byta genbank", result["message"])
            self.assertEqual(db.Herd.get_by_id(herd.id).genebank_id, self.genebanks[0].id)
        empty = db.Herd.create(genebank=self.genebanks[0], herd="G9", herd_name="Tom")
        self.assertEqual(da.update_herd({"id": empty.id, "genebank": mellerud}, self.admin.uuid)["status"], "updated")

    # T2: the database says no, for scripts and paths without a check

    def assertGuarded(self, write):
        with self.assertRaises(db.GenebankMixed) as raised:
            with db.DATABASE.atomic():
                write()
        return str(raised.exception)

    def test_the_guard_exists_deferred_with_its_own_sqlstate(self):
        rows = db.DATABASE.execute_sql(
            "SELECT tgrelid::regclass::text, tgdeferrable AND tginitdeferred FROM pg_trigger"
            " WHERE tgname LIKE 'genebank_guard_%%' AND tgconstraint <> 0"
        ).fetchall()
        self.assertEqual(sorted(rows), [("breeding", True)] * 2 + [("herd", True)] + [("individual", True)] * 2)
        self.assertFalse(db.GENEBANK_SQLSTATE.startswith("23"))

    def test_sql_changing_the_father_is_stopped_at_commit(self):
        litter = self.litter(self.doe, self.buck)
        text = self.assertGuarded(
            lambda: db.Breeding.update(father=self.m_buck.id).where(db.Breeding.id == litter.id).execute()
        )
        self.assertEqual(text, TEXT_FATHER)
        self.assertEqual(self.stored(litter).father_id, self.buck.id)

    def test_sql_a_new_rabbit_of_the_wrong_genebank_in_a_litter(self):
        litter = self.litter(self.doe, self.buck)
        text = self.assertGuarded(
            lambda: db.Individual.create(origin_herd=self.m3, breeding=litter, number="M3-2511", sex="male")
        )
        self.assertEqual(text, "Kaninen är en mellerudskanin. Raserna får aldrig blandas.")
        self.assertFalse(db.Individual.select().where(db.Individual.number == "M3-2511").exists())

    def test_sql_a_right_kit_in_a_litter_whose_mother_is_of_the_other_genebank(self):
        with unguarded():
            litter = self.litter(self.m_doe, None)
        text = self.assertGuarded(
            lambda: db.Individual.create(origin_herd=self.g1, breeding=litter, number="G1-2511", sex="male")
        )
        self.assertEqual(text, TEXT_MOTHER)

    def test_sql_a_rabbit_moved_into_a_litter_or_to_another_origin(self):
        litter = self.litter(self.doe, self.buck)
        self.assertGuarded(
            lambda: db.Individual.update(breeding=litter.id).where(db.Individual.id == self.m_buck.id).execute()
        )
        parent = make_individual(self.g1, "G1-2012", date(2024, 5, 1), sex="male")
        other = self.litter(self.doe, parent, birth_date=date(2025, 7, 1))
        self.assertGuarded(
            lambda: db.Individual.update(origin_herd=self.m3.id).where(db.Individual.id == parent.id).execute()
        )
        self.assertEqual(self.stored(other).father_id, parent.id)

    def test_sql_a_herd_changing_genebank(self):
        # each alone stops it: a litter without parents, and a rabbit without a litter (the numbers keep their letter)
        with_litter = db.Herd.create(genebank=self.genebanks[0], herd="G7", herd_name="Bara en kull")
        self.litter(None, None, herd=with_litter)
        with_rabbit = db.Herd.create(genebank=self.genebanks[0], herd="G6", herd_name="Bara en kanin")
        db.Individual.create(origin_herd=with_rabbit, number="G6-2511", sex="male")
        for herd in (with_litter, with_rabbit):
            with self.subTest(herd=herd.herd):
                move = db.Herd.update(genebank=self.genebanks[1].id).where(db.Herd.id == herd.id)
                text = self.assertGuarded(move.execute)
                self.assertEqual(text, "Besättningen har kullar eller kaniner födda i den och kan inte byta genbank.")
                self.assertEqual(db.Herd.get_by_id(herd.id).genebank_id, self.genebanks[0].id)

    def test_the_guard_error_is_a_409_with_the_text(self):
        with APP.test_request_context("/api/v2/individual"):
            body, status, _ = APP.handle_user_exception(db.GenebankMixed(TEXT_MOTHER))
        self.assertEqual(
            (status, body.get_json()["detail"], body.get_json()["code"]), (409, TEXT_MOTHER, "raser_blandas")
        )
        with APP.test_request_context("/api/breeding"):
            body, status = APP.handle_user_exception(db.GenebankMixed(TEXT_MOTHER))
        self.assertEqual((status, body.get_json()["message"]), (409, TEXT_MOTHER))

    # T3: what the guard lets through

    def test_unknown_parents_are_allowed(self):
        litter = self.litter(None, None)
        db.Individual.create(origin_herd=self.g1, breeding=litter, number="G1-2531", sex="male")
        result = da.update_breeding({"id": litter.id, "father": self.buck.number}, self.admin.uuid)
        self.assertEqual(result["status"], "success")

    def test_the_origin_decides_not_where_a_rabbit_was_sold(self):
        # sold to a herd of the other genebank (outside the association): the buck is still a gotlandskanin
        outside = db.Herd.create(genebank=self.genebanks[1], herd="MX1", herd_name="Utanför genbanken")
        ht_row("TRANSFER", herd=outside, individual=self.buck, herd_tracking_date=date(2025, 1, 1))
        result = da.register_breeding(
            {"breeding_herd": "G1", "date": "2025-04-01", "mother": self.doe.number, "father": self.buck.number},
            self.admin.uuid,
        )
        self.assertEqual(result["status"], "success", result)

    def test_a_note_on_an_old_wrong_row_saves_and_the_litter_is_corrected_step_by_step(self):
        with unguarded():
            litter = self.litter(self.m_doe, self.m_buck)  # old breach: a G1 litter of two Mellerud parents
        litter = self.stored(litter)
        litter.breed_notes = "rättad anteckning"
        litter.save()  # writes every column
        self.assertEqual(self.stored(litter).breed_notes, "rättad anteckning")
        for field, parent in (("father", self.buck), ("mother", self.doe)):
            setattr(litter, field, parent)
            litter.save()  # the new parent is right though the other is still wrong
        self.assertEqual((self.stored(litter).mother_id, self.stored(litter).father_id), (self.doe.id, self.buck.id))

    def test_rabbit_and_litter_changed_in_one_transaction(self):
        litter = self.litter(self.doe, self.buck)
        with db.DATABASE.atomic():
            # breaks the rule in between: a mellerudskanin in a G1 litter, given a G1 origin before the commit
            kit = db.Individual.create(origin_herd=self.m3, breeding=litter, number="G1-2511", sex="male")
            db.Individual.update(origin_herd=self.g1.id).where(db.Individual.id == kit.id).execute()
        self.assertEqual(db.Individual.get_by_id(kit.id).origin_herd_id, self.g1.id)

    def test_a_litter_without_parents_moves_to_the_other_genebank_with_its_kit(self):
        litter = self.litter(None, None)
        kit = db.Individual.create(origin_herd=self.g1, breeding=litter, number="G1-2531", sex="male")
        ht_row("BIRTH", herd=self.g1, individual=kit, herd_tracking_date=BORN)
        result = da.update_breeding({"id": litter.id, "breeding_herd": "M3"}, self.admin.uuid)
        self.assertEqual(result["status"], "success", result)
        self.assertEqual(
            (self.stored(litter).breeding_herd_id_id, db.Individual.get_by_id(kit.id).origin_herd_id), (self.m3.id,) * 2
        )

    def test_an_origin_change_refuses_a_litter_that_follows_with_parents_of_the_other_genebank(self):
        litter = self.litter(self.doe, self.buck)
        kit = db.Individual.create(origin_herd=self.g1, breeding=litter, number="G1-2531", sex="male")
        ht_row("BIRTH", herd=self.g1, individual=kit, herd_tracking_date=BORN)
        with self.assertRaises(IndividualRefused) as raised:
            execute(self.admin, kit.id, lambda ctx: [ChangeOriginHerd("M3", reason="fel genbank")])
        self.assertEqual(
            (raised.exception.envelope["message"], raised.exception.envelope["code"]),
            ("Modern är en gotlandskanin. Raserna får aldrig blandas.", "raser_blandas"),
        )
        self.assertEqual(db.Individual.get_by_id(kit.id).origin_herd_id, self.g1.id)

    # T4

    def test_a_parent_set_on_a_litter_without_one_is_a_200(self):
        litter = self.litter(None, None)
        for field, parent in (("mother", self.doe), ("father", self.buck)):
            result = da.update_breeding({"id": litter.id, field: parent.number}, self.admin.uuid)
            self.assertEqual(result["status"], "success", result)
        self.assertEqual((self.stored(litter).mother_id, self.stored(litter).father_id), (self.doe.id, self.buck.id))

    def test_a_parent_set_on_a_litter_whose_other_parent_is_echoed_as_unknown(self):
        litter = self.litter(None, None)
        result = da.update_breeding({"id": litter.id, "mother": None, "father": self.buck.number}, self.admin.uuid)
        self.assertEqual(result["status"], "success", result)
        self.assertEqual((self.stored(litter).mother_id, self.stored(litter).father_id), (None, self.buck.id))

    def test_a_kit_number_taken_where_a_litter_moves_is_a_409(self):
        litter = self.litter(None, None)  # no litter number: the kits' numbers change their herd only
        kit = db.Individual.create(origin_herd=self.g1, breeding=litter, number="G1-2511", sex="male")
        ht_row("BIRTH", herd=self.g1, individual=kit, herd_tracking_date=BORN)
        make_individual(self.g2, "G2-2511", date(2024, 5, 1))
        result = da.update_breeding({"id": litter.id, "breeding_herd": "G2"}, self.admin.uuid)
        self.assertEqual((result["status"], result.get("problem_status")), ("error", 409), result)
        self.assertEqual(
            (self.stored(litter).breeding_herd_id_id, db.Individual.get_by_id(kit.id).number), (self.g1.id, "G1-2511")
        )

    def test_a_change_that_collides_with_another_litter_is_a_409(self):
        other_buck = make_individual(self.g2, "G2-2022", date(2024, 5, 1), sex="male")
        self.litter(self.doe, self.buck)
        litter = self.litter(self.doe, other_buck)
        result = da.update_breeding({"id": litter.id, "father": self.buck.number}, self.admin.uuid)
        self.assertEqual((result["status"], result["problem_status"]), ("error", 409))
        self.assertEqual(self.stored(litter).father_id, other_buck.id)


class GenebankGuardHttpTest(FlaskTest):
    """The guard's error at a route's commit is the 409 of its handler, not the route's own 500 or error."""

    def test_the_individual_routes_let_the_guard_through(self):
        rabbit = make_individual(self.herds[0], "G1-2041", date(2024, 5, 1))
        guard = mock.patch.object(da, "update_individual", side_effect=db.GenebankMixed(TEXT_MOTHER))
        with self.app as ctx, guard:
            self.login(ctx, self.admin)
            for url, body in (
                ("/api/individual", {"id": rabbit.id, "number": rabbit.number}),
                (f"/api/individual/{rabbit.number}", {"notes": "ny anteckning"}),
            ):
                with self.subTest(url=url):
                    response = ctx.patch(url, json=body)
                    self.assertEqual(response.status_code, 409, response.get_json())
                    answer = response.get_json()
                    # the old app reads its envelope, the new app's page Problem Details
                    text = answer["message"] if url == "/api/individual" else answer["detail"]
                    self.assertEqual((answer["code"], text), ("raser_blandas", TEXT_MOTHER))
