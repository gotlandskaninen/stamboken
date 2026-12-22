"""
A litter without a certificate (step 4b, Task 1): RegisterLitter and ConfirmLitterSize, and the certificate that
numbers such a litter later. Synthetic herds and rabbits only.

isort:skip_file
"""

import threading
from datetime import date, timedelta
from unittest import mock

import utils.arsrapport as arsrapport
import utils.data_access as da
import utils.database as db
import utils.individual_commands as ic
import utils.registration as create
import utils.report_code as report_code
import utils.settings as settings
from herdbook import APP
from moto import mock_aws
from utils.arsrapport import ReportGrant
from utils.herd_tracking import record_herd_tracking
from utils.individual_commands import IndividualRefused, SameLitter, confirm_litter_size, register_litter
from utils.individual_number_v2 import number_from_certificate
from utils.report_code import CodeActor

from tests.arsrapport_fixtures import ArsrapportTest
from tests.concurrency import WAIT, until
from tests.ht_helpers import ht_row, make_individual
from tests.paper_photo import use_photo_client

BORN = date(2025, 5, 10)
URL = "/api/v2/individual"


class LitterTest(ArsrapportTest):
    def setUp(self):
        use_photo_client(self)  # a member's paper registration binds a photo (#463)
        super().setUp()
        self.g1, self.g2, self.m3 = self.herds
        self.doe = self.adult(self.g1, "G1-2411", "female")
        self.buck = self.adult(self.g2, "G2-2412", "male")  # the same genebank, another herd
        self.other_owner = self.user("owner2", ("owner", self.g2.id))
        # main: a digital certificate names its issuer, so the issuing account needs a name
        self.owner.fullname = "Ägare Exempel"
        self.owner.save(only=[db.User.fullname])

    @staticmethod
    def adult(herd, number, sex):
        rabbit = make_individual(herd, number, date(2024, 5, 1), sex=sex)
        ht_row("BIRTH", herd=herd, individual=rabbit, herd_tracking_date=date(2024, 5, 1))
        return rabbit

    def add(self, user=None, *, born=BORN, size=5, size6w=None, mother=None, father=None, herd="G1", **options):
        return register_litter(
            user or self.owner,
            (mother or self.doe).id,
            (father or self.buck).id,
            born,
            size,
            size6w,
            herd,
            year=options.pop("year", born.year),
            **options,
        )

    def litters(self):
        return db.Breeding.select().where(db.Breeding.mother == self.doe.id).count()


class TestRegisterLitter(LitterTest):
    def test_birth_and_patch_refuse_the_wrong_herd_for_every_role(self):
        mother = self.adult(self.g2, "G2-2413", "female")
        mating = db.Breeding.create(
            breeding_herd_id=self.g1, mother=mother, father=self.buck, breed_date=BORN - timedelta(days=31)
        )
        ht_row(
            "TRANSFER", individual=mother, from_herd=self.g2, herd=self.g1, herd_tracking_date=BORN + timedelta(days=1)
        )
        url = f"/api/v2/breeding/{mating.id}"
        for user in (self.admin, self.manager, self.owner):
            self.login(user.email)
            for call, path, body in (
                (self.client.patch, url, {"birth_date": str(BORN)}),
                (self.client.post, url + "/birth", {"date": str(BORN), "litter_size": 4}),
            ):
                with self.subTest(user=user.email, path=path):
                    response = call(path, json=body)
                    self.assertEqual(
                        response.get_json().get("detail"),
                        "Modern stod inte i G1 på födelsedagen "
                        "10 maj 2025. Registrera först köpet av modern, med rätt datum.",
                        response.get_json(),
                    )
                    self.assertIsNone(db.Breeding.get_by_id(mating.id).birth_date)
        # The legacy owner can still register the birth after acquiring the doe.
        legacy = da.register_birth({"id": mating.id, "date": str(BORN), "litter_size": 4}, self.owner.uuid)
        self.assertEqual(legacy["status"], "success", legacy)

    def test_only_the_buyer_can_register_the_birth_after_a_sale(self):
        mating = db.Breeding.create(
            breeding_herd_id=self.g1, mother=self.doe, father=self.buck, breed_date=BORN - timedelta(days=31)
        )
        # Older transfers have no from_herd. A later life sign is the holder row on the birth date.
        ht_row("TRANSFER", individual=self.doe, herd=self.g2, herd_tracking_date=BORN - timedelta(days=2))
        ht_row("ATTESTATION", individual=self.doe, herd=self.g2, herd_tracking_date=BORN)
        url = f"/api/v2/breeding/{mating.id}/birth"
        body = {"date": str(BORN), "litter_size": 4}
        self.login(self.owner.email)
        response = self.client.post(url, json=body)
        self.assertEqual(response.status_code, 403, response.get_json())
        self.assertEqual(
            response.get_json()["detail"],
            "Modern stod inte i G1 på födelsedagen 10 maj 2025. "
            "Kullen hör till den besättning där hon stod när ungarna föddes.",
        )
        stored = db.Breeding.get_by_id(mating.id)
        self.assertEqual((stored.breeding_herd_id_id, stored.birth_date), (self.g1.id, None))
        self.login(self.other_owner.email)
        response = self.client.post(url, json=body)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(db.Breeding.get_by_id(mating.id).breeding_herd_id_id, self.g2.id)

    def test_admin_can_move_an_existing_litter_but_another_herds_owner_cannot(self):
        litter = self.add()
        url = f"/api/v2/breeding/{litter.id}"
        self.login(self.other_owner.email)
        self.assertEqual(self.client.patch(url, json={"breeding_herd": self.g2.herd}).status_code, 403)
        self.login(self.admin.email)
        replacement = self.adult(self.g1, "G1-2413", "female")
        response = self.client.patch(url, json={"breeding_herd": self.g2.herd, "mother": replacement.number})
        self.assertEqual(response.status_code, 200, response.get_json())
        stored = db.Breeding.get_by_id(litter.id)
        self.assertEqual((stored.breeding_herd_id_id, stored.mother_id), (self.g2.id, replacement.id))

    def test_owner_cannot_patch_date_or_mother_outside_birth_herd(self):
        litter = self.add()
        other = self.adult(self.g2, "G2-2413", "female")
        tomorrow = BORN + timedelta(days=1)
        ht_row("TRANSFER", individual=self.doe, from_herd=self.g1, herd=self.g2, herd_tracking_date=tomorrow)
        url = f"/api/v2/breeding/{litter.id}"
        self.login(self.owner.email)
        for changes in ({"mother": other.number}, {"birth_date": str(tomorrow)}):
            response = self.client.patch(url, json=changes)
            self.assertEqual(response.status_code, 400, response.get_json())
            self.assertIn("Modern stod inte i G1", response.get_json()["detail"])
        self.login(self.manager.email)
        self.assertEqual(self.client.patch(url, json={"birth_date": str(tomorrow)}).status_code, 200)

    def test_patch_checks_the_resulting_mother_and_herd_on_first_birth(self):
        mating = db.Breeding.create(
            breeding_herd_id=self.g1, mother=self.doe, father=self.buck, breed_date=BORN - timedelta(days=31)
        )
        mother = self.adult(self.g2, "G2-2413", "female")
        self.login(self.manager.email)
        url = f"/api/v2/breeding/{mating.id}"
        changes = {"mother": mother.number, "birth_date": str(BORN)}
        self.assertEqual(self.client.patch(url, json=changes).status_code, 400)
        response = self.client.patch(url, json=changes | {"breeding_herd": self.g2.herd})
        self.assertEqual(response.status_code, 200, response.get_json())
        litter = db.Breeding.get_by_id(mating.id)
        self.assertEqual(
            (litter.mother_id, litter.breeding_herd_id_id, litter.birth_date), (mother.id, self.g2.id, BORN)
        )

    def test_dead_mother_is_refused_only_before_birth(self):
        self.doe.death_date = date(2025, 5, 9)
        self.doe.save()
        with self.assertRaises(IndividualRefused) as refused:
            self.add()
        self.assertEqual(str(refused.exception), "Modern är registrerad som död den 9 maj 2025, före kullens födelse.")
        self.assertEqual(self.litters(), 0)
        self.doe.death_date = BORN + timedelta(days=1)
        self.doe.save()
        self.assertEqual(self.add().birth_date, BORN)

    def test_dead_father_is_refused_only_beyond_the_longest_gestation(self):
        died = date(2025, 3, 3)
        self.buck.death_date = died
        self.buck.save()
        with self.assertRaises(IndividualRefused) as refused:
            self.add(born=died + timedelta(days=da.MAX_GESTATION_DAYS + 1))
        self.assertEqual(
            str(refused.exception),
            f"Fadern är registrerad som död den 3 mars 2025, mer än {da.MAX_GESTATION_DAYS} dagar "
            "före kullens födelse.",
        )
        self.assertEqual(self.add(born=died + timedelta(days=10)).father_id, self.buck.id)

    def test_setting_an_open_matings_birth_date_refuses_a_mother_who_died_before_birth(self):
        mating = db.Breeding.create(
            breeding_herd_id=self.g1, mother=self.doe, father=self.buck, breed_date=BORN - timedelta(days=31)
        )
        self.doe.death_date = BORN - timedelta(days=1)
        self.doe.save()
        for user in (self.owner, self.manager):
            with self.subTest(user=user.id):
                result = da.update_breeding({"id": mating.id, "birth_date": str(BORN)}, user.uuid)
                self.assertEqual(
                    result,
                    {
                        "status": "error",
                        "message": "Modern är registrerad som död den 9 maj 2025, före kullens födelse.",
                    },
                )
                self.assertIsNone(db.Breeding.get_by_id(mating.id).birth_date)

    def test_existing_litter_can_be_edited_after_a_mothers_death_date_is_recorded(self):
        litter = self.add()
        self.doe.death_date = BORN - timedelta(days=2)
        self.doe.save()
        result = da.update_breeding({"id": litter.id, "birth_date": str(BORN - timedelta(days=1))}, self.owner.uuid)
        self.assertEqual(result["status"], "success", result)
        self.assertEqual(db.Breeding.get_by_id(litter.id).birth_date, BORN - timedelta(days=1))

    def test_parent_deaths_on_the_two_cutoff_dates_are_allowed(self):
        self.doe.death_date = BORN
        self.doe.save()
        self.buck.death_date = BORN - timedelta(days=da.MAX_GESTATION_DAYS)
        self.buck.save()
        self.assertEqual(self.add().birth_date, BORN)

    def test_new_birth_paths_check_death_dates_while_legacy_keeps_its_rules(self):
        self.doe.death_date = BORN - timedelta(days=1)
        self.doe.save()
        self.login("owner")
        mating = db.Breeding.create(
            breeding_herd_id=self.g1, mother=self.doe, father=self.buck, breed_date=BORN - timedelta(days=31)
        )
        birth = {"date": str(BORN), "litter_size": 5}
        for path, body in ((URL, self.shortcut_body(BORN)), (f"/api/v2/breeding/{mating.id}/birth", birth)):
            with self.subTest(path=path):
                response = self.client.post(path, json=body)
                self.assertEqual(response.status_code, 400, response.get_json())
                self.assertEqual(
                    response.get_json()["detail"], "Modern är registrerad som död den 9 maj 2025, före kullens födelse."
                )
        self.assertEqual(da.register_birth({**birth, "id": mating.id}, self.owner.uuid)["status"], "success")

    def test_register_litter_one_step(self):
        litter = self.add()
        self.assertEqual(
            (litter.breeding_herd_id.herd, litter.mother_id, litter.father_id, litter.birth_date, litter.breed_date),
            ("G1", self.doe.id, self.buck.id, BORN, BORN - timedelta(days=31)),
        )
        self.assertIsNone(litter.litter_number)
        self.assertEqual((litter.litter_size, litter.litter_size6w, litter.litter_size6w_preliminary), (5, 5, True))
        command = db.IndividualCommand.get(db.IndividualCommand.individual == self.doe.id)
        self.assertEqual((command.command, command.actor_id), ("RegisterLitter", self.owner.id))
        self.assertEqual(command.after["breeding"], litter.id)

    def test_a_given_count_is_not_preliminary_and_may_be_zero(self):
        litter = self.add(size6w=0)
        self.assertEqual((litter.litter_size6w, litter.litter_size6w_preliminary), (0, False))

    def test_same_mother_within_three_days_is_409(self):
        first = self.add()
        for born, father in ((BORN + timedelta(days=2), None), (BORN, None), (BORN - timedelta(days=3), self.buck)):
            with self.subTest(born=str(born)), self.assertRaises(SameLitter) as raised:
                self.add(born=born, father=father)
            self.assertEqual(raised.exception.status, 409)
            self.assertEqual(
                {key: raised.exception.envelope[key] for key in ("code", "breeding_id")},
                {"code": "samma_kull", "breeding_id": first.id},
            )
        self.assertEqual(self.litters(), 1)

    def test_a_litter_four_to_twenty_five_days_later_is_refused_naming_the_first(self):
        self.add()
        with self.assertRaises(IndividualRefused) as raised:
            self.add(born=BORN + timedelta(days=21))
        self.assertEqual(
            raised.exception.envelope["message"],
            "Honan har en kull som föddes 2025-05-10. Kullar av samma hona måste födas med minst 26 dagars mellanrum.",
        )
        self.assertEqual(self.add(born=BORN + timedelta(days=40)).breed_date, BORN + timedelta(days=9))

    def test_the_26_day_rule_at_its_edge(self):
        self.add()
        with self.assertRaises(IndividualRefused):
            self.add(born=BORN + timedelta(days=25))
        self.assertEqual(self.add(born=BORN + timedelta(days=26)).breed_date, BORN)

    def test_the_earlier_of_two_litters_26_to_30_days_apart_registered_second(self):
        """
        The later litter's mating, put 31 days before its birth, falls in the earlier one's gestation: refused,
        saying which mating to move, so no pair is stored that a later edit of either litter would refuse (Codex r2).
        """
        later = self.add(born=BORN + timedelta(days=28))
        with self.assertRaises(IndividualRefused) as raised:
            self.add()
        self.assertEqual(
            raised.exception.envelope["message"],
            "Kullen som föddes 2025-06-07 har parningen 2025-05-07, före den här kullens födsel 2025-05-10. "
            "Ändra den kullens parningsdatum till 2025-05-10 eller senare först.",
        )
        moved = da.update_breeding({"id": later.id, "breed_date": str(BORN)}, self.owner.uuid)
        self.assertEqual(moved, {"status": "success"})
        self.assertEqual(self.add().birth_date, BORN)
        recount = da.update_breeding({"id": later.id, "litter_size": 6}, self.owner.uuid)  # the later one still edits
        self.assertEqual(recount, {"status": "success"})

    def test_a_litter_from_a_mating_the_day_she_kindled_registers(self):
        """Mated the day she kindled (Jonas 2026-12-05): the mating is put on that day, not inside her gestation."""
        self.add()
        litter = self.add(born=BORN + timedelta(days=28))
        self.assertEqual((litter.breed_date, litter.birth_date), (BORN, BORN + timedelta(days=28)))

    def test_mother_outside_herd_refused(self):
        stranger = self.adult(self.g2, "G2-2413", "female")
        with self.assertRaises(IndividualRefused) as raised:
            self.add(mother=stranger)  # the owner of G1 names her own herd and another herd's doe
        self.assertEqual(
            raised.exception.envelope["message"],
            "Modern stod inte i G1 på födelsedagen 10 maj 2025. Registrera först köpet av modern, med rätt datum.",
        )
        with self.assertRaises(IndividualRefused) as forbidden:
            self.add(mother=stranger, herd="G2")  # the doe's herd is not the owner's
        self.assertEqual(forbidden.exception.envelope["message"], "Forbidden")
        self.assertFalse(db.Breeding.select().where(db.Breeding.mother == stranger.id).exists())

    def test_father_other_genebank_refused(self):
        foreign = self.adult(self.m3, "M3-2412", "male")
        with self.assertRaises(IndividualRefused) as raised:
            self.add(father=foreign)
        self.assertEqual(
            raised.exception.envelope["message"], "Fadern måste vara registrerad i samma genbank som modern."
        )
        self.assertEqual(self.litters(), 0)

    def test_a_missing_father_reads_as_one_of_another_genebank(self):
        """Opus L3: one text whether the father does not exist or is in another genebank."""
        absent = db.Individual.select(db.fn.MAX(db.Individual.id)).scalar() + 1000
        with self.assertRaises(IndividualRefused) as raised:
            self.add(father=mock.Mock(id=absent))
        self.assertEqual(
            raised.exception.envelope["message"], "Fadern måste vara registrerad i samma genbank som modern."
        )
        self.assertEqual(self.litters(), 0)

    def test_an_unknown_mother_is_not_found(self):
        """Opus L3: an unknown mother id is a refusal the callers answer with 404, not a 500."""
        absent = db.Individual.select(db.fn.MAX(db.Individual.id)).scalar() + 1000
        with self.assertRaises(IndividualRefused) as raised:
            self.add(mother=mock.Mock(id=absent))
        self.assertEqual(raised.exception.envelope["message"], "Individual not found")

    def test_a_viewer_and_the_wrong_herds_owner_are_refused(self):
        for user, herd in ((self.viewer, "G1"), (self.other_owner, "G1")):
            with self.subTest(user=user.username), self.assertRaises(IndividualRefused) as raised:
                self.add(user, herd=herd)
            self.assertEqual(raised.exception.envelope["message"], "Forbidden")
        self.assertEqual(self.litters(), 0)

    def test_manager_and_admin_may_register(self):
        self.assertEqual(self.add(self.manager).breeding_herd_id.herd, "G1")
        self.assertEqual(self.add(self.admin, born=BORN + timedelta(days=60)).breeding_herd_id.herd, "G1")

    def test_litter_date_outside_year_refused(self):
        cases = (
            (date(2024, 6, 1), 2025, "Kullen måste vara född under 2025."),
            (date.today() + timedelta(days=1), date.today().year, "Födelsedatum kan inte vara i framtiden."),
        )
        for born, year, message in cases:
            with self.subTest(born=str(born)), self.assertRaises(IndividualRefused) as raised:
                self.add(born=born, year=year)
            self.assertEqual(raised.exception.envelope["message"], message)
        self.assertEqual(self.litters(), 0)

    def test_litter_sizes_are_validated(self):
        cases = (
            ({"size": 0}, "Ange antal födda (minst 1)."),
            ({"size": 5, "size6w": 6}, "Antal levande vid 6 veckor kan inte vara fler än antal födda."),
            ({"size": 5, "size6w": -1}, "Ange antal levande vid 6 veckor (0 eller fler)."),
        )
        for fields, message in cases:
            with self.subTest(fields=fields), self.assertRaises(IndividualRefused) as raised:
                self.add(**fields)
            self.assertEqual(raised.exception.envelope["message"], message)
        self.assertEqual(self.litters(), 0)

    def test_litter_of_mother_sold_before_new_year(self):
        """L2: the litter is the herd the doe was in at the birth, not the report list or where she is now."""
        record_herd_tracking(self.doe, self.g2, date(2025, 12, 20), "TRANSFER", self.owner)
        litter = self.add()  # the seller registers a litter born in October
        self.assertEqual(litter.breeding_herd_id.herd, "G1")
        for user in (self.other_owner, self.owner):  # the buyer's herd is not the litter's, and no longer the seller's
            with self.subTest(user=user.username), self.assertRaises(IndividualRefused):
                self.add(user, born=date(2025, 10, 1), herd="G2")
        self.assertEqual(confirm_litter_size(self.owner, litter.id, 4).litter_size6w, 4)
        with self.assertRaises(IndividualRefused) as raised:
            confirm_litter_size(self.other_owner, litter.id, 3)
        self.assertEqual(raised.exception.envelope["message"], "Forbidden")

    @staticmethod
    def waits_for_a(pids):
        """B's own backend, by its pid, waits for the mother's litter lock, and A's backend is what blocks it."""
        if not {"a", "b", "mother"} <= pids.keys():
            return False
        cursor = db.DATABASE.execute_sql(
            "SELECT %s = ANY(pg_blocking_pids(pid)) FROM pg_locks WHERE pid = %s AND locktype = 'advisory'"
            " AND NOT granted AND classid = %s AND objid = %s AND objsubid = 2",
            (pids["a"], pids["b"], ic._LITTER_LOCK, pids["mother"]),
        )
        row = cursor.fetchone()
        return bool(row and row[0])

    def overlap(self, second, first=None):
        """
        Transaction A (`first()`, by default a litter registered) takes the mother's advisory lock and is held there;
        `second()` runs in B meanwhile.
        Returns (B's outcome, whether B was seen waiting for that lock, blocked by A, while A held it, A's outcome).
        """
        locked, release = threading.Event(), threading.Event()
        real, outcomes, held, threads, pids = ic.lock_mother_litters, {}, [], [], {}

        def hold_after_lock(mother_id):
            # the asking backend's pid, before it may wait: A is the first to ask, B the one after
            pid = db.DATABASE.execute_sql("SELECT pg_backend_pid()").fetchone()[0]
            pids.update({"b" if held else "a": pid, "mother": mother_id})
            real(mother_id)
            if not held:  # only A
                held.append(True)
                locked.set()
                release.wait()  # the test's finally sets it once it has looked

        def run(key, work):
            try:
                db.DATABASE.connect(reuse_if_open=True)
                db.DATABASE.execute_sql("SET lock_timeout = '25s'")  # a failure must not hang on a lock
                db.DATABASE.execute_sql("SET statement_timeout = '60s'")
                outcomes[key] = work()
            except Exception as exc:  # noqa: BLE001 — a deadlock or an IntegrityError lands here and fails below
                outcomes[key] = exc
            finally:
                db.DATABASE.close()

        blocked = False
        try:
            # the certificate route and legacy's writers imported the function by name: patched there too, so B is
            # seen on every path
            with (
                mock.patch.object(ic, "lock_mother_litters", side_effect=hold_after_lock),
                mock.patch.object(create, "lock_mother_litters", side_effect=hold_after_lock),
                mock.patch.object(da, "lock_mother_litters", side_effect=hold_after_lock),
            ):
                threads.append(threading.Thread(target=run, args=("a", first or self.add)))
                threads[0].start()
                self.assertTrue(locked.wait(WAIT), "A never took the lock")
                threads.append(threading.Thread(target=run, args=("b", second)))
                threads[1].start()
                # B must be in a lock wait, or done, before A goes: a B still on its way proves neither
                self.assertTrue(
                    until(lambda: self.waits_for_a(pids) or "b" in outcomes), "B neither waited for A nor finished"
                )
                blocked = self.waits_for_a(pids) and "b" not in outcomes
        finally:
            release.set()
            for thread in threads:
                thread.join(40)
        self.assertFalse(any(thread.is_alive() for thread in threads), "hung or deadlocked")
        return outcomes["b"], blocked, outcomes["a"]

    def test_concurrent_same_litter(self):
        """B waits for A's commit, then gets samma_kull and A's litter: one litter (L3)."""
        refused, blocked, first = self.overlap(lambda: self.add())
        self.assertTrue(blocked, "B was not waiting for the lock while A held it")
        self.assertIsInstance(refused, SameLitter, refused)
        self.assertIsInstance(first, db.Breeding)
        self.assertEqual(refused.envelope["breeding_id"], first.id)
        self.assertEqual(self.litters(), 1)

    def test_concurrent_registrations_across_herds_of_a_doe_that_moved(self):
        """The doe went G1 -> G2 the day after the birth: the lock is hers, not her herd's."""
        record_herd_tracking(self.doe, self.g2, BORN + timedelta(days=1), "TRANSFER", self.owner)

        def register():
            client = APP.test_client(use_cookies=True)
            client.post("/api/login", json={"username": "owner2", "password": "pass"})
            return client.post(URL, json=self.shortcut_body(BORN + timedelta(days=2)) | {"paper_number": "G2-2511"})

        response, blocked, first = self.overlap(register)
        self.assertTrue(blocked, "B was not waiting for the lock while A held it")
        self.assertEqual(first.breeding_herd_id.herd, "G1")
        self.assertEqual(response.status_code, 409, response.get_json())  # the number check sees A's litter
        self.assertIn("duplicate_litter", [c["kind"] for c in response.get_json()["conflicts"]])
        self.assertEqual(self.litters(), 1)

    def test_an_open_mating_gets_the_reports_litter(self):  # #352: Lägg till kull, as Lägg till kanin
        mating = db.Breeding.create(
            breeding_herd_id=self.g1, mother=self.doe, father=self.buck, breed_date=BORN - timedelta(days=28)
        )
        litter = self.add()
        self.assertEqual(litter.id, mating.id)
        self.assertEqual(db.Breeding.select().where(db.Breeding.mother == self.doe).count(), 1)
        self.assertEqual(
            (litter.breed_date, litter.birth_date, litter.litter_size, litter.litter_size6w_preliminary),
            (BORN - timedelta(days=28), BORN, 5, True),
        )

    def test_a_mating_whose_number_belongs_to_another_year_is_left_unnumbered(self):
        # Mated 3 December 2024: counted in 2025 (mating + 30 days) and numbered 1 there. Born 31 December 2024,
        # it is a 2024 litter: 2025's number is not 2024's, so the report's litter is left unnumbered, as a new one
        # is (2024 has no litter 1 here, so only the year decides).
        mating = db.Breeding.create(
            breeding_herd_id=self.g1,
            mother=self.doe,
            father=self.buck,
            breed_date=date(2024, 12, 3),
            litter_number=1,
        )
        litter = self.add(born=date(2024, 12, 31))
        self.assertEqual((litter.id, litter.litter_number), (mating.id, None))

    def test_a_mating_in_another_herd_is_named_not_overlapped(self):
        db.Breeding.create(
            breeding_herd_id=self.g2, mother=self.doe, father=self.buck, breed_date=BORN - timedelta(days=28)
        )
        with self.assertRaises(ic.IndividualRefused) as refused:
            self.add()
        self.assertIn("besättning G2", str(refused.exception))
        self.assertEqual(db.Breeding.select().where(db.Breeding.mother == self.doe).count(), 1)

    def test_legacy_birth_waits_for_the_mothers_litter_lock(self):
        """Opus L5: a birth on a pending mating takes the mother's lock first and decides its dates under it."""

        # A writes a litter without a mating date (as migrated litters are), born 7 days before B's: against litters
        # with a mating, the 26-day rule already holds at the unlocked read, so only such a litter can come between
        def litter_without_mating():
            with db.DATABASE.atomic():
                ic.lock_mother_litters(self.doe.id)
                return db.Breeding.create(
                    breeding_herd_id=self.g1,
                    mother=self.doe,
                    father=self.buck,
                    birth_date=BORN + timedelta(days=24),
                    litter_size=3,
                )

        mating = db.Breeding.create(breeding_herd_id=self.g1, mother=self.doe, father=self.buck, breed_date=BORN)
        form = {"id": mating.id, "date": str(BORN + timedelta(days=31)), "litter_size": 4}
        result, blocked, first = self.overlap(
            lambda: da.register_birth(form, self.owner.uuid), first=litter_without_mating
        )
        self.assertTrue(blocked, "B was not waiting for the lock while A held it")
        self.assertIsInstance(first, db.Breeding)
        self.assertEqual(result["status"], "error", result)
        self.assertIn("Honan har en kull som föddes 2025-06-03.", result["message"])
        self.assertIsNone(db.Breeding.get_by_id(mating.id).birth_date)

    def test_legacy_litter_edit_waits_for_the_mothers_litter_lock(self):
        """Opus L5: moving a litter of the mother's next to the new one takes her lock before the litter's."""
        old = db.Breeding.create(
            breeding_herd_id=self.g1,
            mother=self.doe,
            father=self.buck,
            breed_date=BORN - timedelta(days=131),
            birth_date=BORN - timedelta(days=100),
            litter_size=3,
        )
        form = {"id": old.id, "breed_date": str(BORN - timedelta(days=29)), "birth_date": str(BORN + timedelta(days=2))}
        result, blocked, first = self.overlap(lambda: da.update_breeding(form, self.owner.uuid))
        self.assertTrue(blocked, "B was not waiting for the lock while A held it")
        self.assertIsInstance(first, db.Breeding)
        self.assertEqual(result["status"], "error", result)
        self.assertIn("Honan har en kull som föddes 2025-05-10.", result["message"])
        self.assertEqual(db.Breeding.get_by_id(old.id).birth_date, BORN - timedelta(days=100))

    def test_a_certificate_setting_the_count_does_not_wait_for_the_mothers_litter_lock(self):
        """
        Codex P2: a date edit holds the mother's lock and then wants the litter, while a certificate holds the litter
        and sets its 6-week count. A count alone takes no mother lock, so the two do not deadlock.
        """
        litter = db.Breeding.create(
            breeding_herd_id=self.g1,
            mother=self.doe,
            father=self.buck,
            breed_date=BORN - timedelta(days=31),
            birth_date=BORN,
            litter_size=5,
            litter_size6w=5,
        )
        color = db.Color.get(db.Color.genebank == self.g1.genebank_id)
        kit = db.Individual.create(origin_herd=self.g1, breeding=litter, number="G1-2551", sex="female", color=color)
        ht_row("BIRTH", herd=self.g1, individual=kit, herd_tracking_date=BORN)
        for patcher in (mock_aws(), mock.patch.object(settings.s3, "endpoint", None)):  # as CertV2Mixin
            patcher.start()
            self.addCleanup(patcher.stop)
        form = {"id": litter.id, "breed_date": str(BORN - timedelta(days=30))}

        def issue():
            client = APP.test_client(use_cookies=True)
            client.post("/api/login", json={"username": "owner", "password": "pass"})
            return client.post(f"/api/v2/certificates/issue/{kit.number}", json={"litter_size6w": 4})

        response, blocked, edited = self.overlap(issue, first=lambda: da.update_breeding(form, self.owner.uuid))
        self.assertFalse(blocked, "the certificate waited for the mother's lock")
        self.assertNotIsInstance(response, Exception, response)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(edited, {"status": "success"})
        after = db.Breeding.get_by_id(litter.id)
        self.assertEqual((after.breed_date, after.litter_size6w), (BORN - timedelta(days=30), 4))

    @staticmethod
    def shortcut_body(born):
        return {
            "mother": "G1-2411",
            "father": "G2-2412",
            "birth_date": str(born),
            "litter_size": 5,
            "litter_size6w": 4,
            "sex": "female",
            "color": "bleighe",
            "certificate_type": "paper",
            "paper_certificate": "SC-2",
            "paper_number": "G1-2511",
        }

    def test_a_litter_registered_meanwhile_moves_the_shortcuts_estimated_mating(self):
        """Codex r1: Lägg till kanin estimates the mating again under the lock, after A's litter 28 days before."""

        def register():
            client = APP.test_client(use_cookies=True)
            client.post("/api/login", json={"username": "owner", "password": "pass"})
            return client.post(URL, json=self.shortcut_body(BORN + timedelta(days=28)))

        response, blocked, first = self.overlap(register)
        self.assertTrue(blocked, "B was not waiting for the lock while A held it")
        self.assertEqual(response.status_code, 201, response.get_json())
        litter = db.Breeding.get_by_id(response.get_json()["breeding"]["id"])
        self.assertEqual((litter.breed_date, litter.birth_date), (first.birth_date, BORN + timedelta(days=28)))

    def test_concurrent_certificate_registration_of_a_new_litter(self):
        """The certificate route creating a litter takes the same lock and decides again under it."""

        def register():
            client = APP.test_client(use_cookies=True)
            client.post("/api/login", json={"username": "owner", "password": "pass"})
            return client.post(URL, json=self.shortcut_body(BORN + timedelta(days=2)))

        response, blocked, first = self.overlap(register)
        self.assertTrue(blocked, "B was not waiting for the lock while A held it")
        self.assertIsInstance(first, db.Breeding)
        self.assertEqual(response.status_code, 409, response.get_json())  # the number check sees A's litter
        self.assertIn("duplicate_litter", [c["kind"] for c in response.get_json()["conflicts"]])
        self.assertEqual(self.litters(), 1)
        self.assertFalse(db.Individual.select().where(db.Individual.certificate == "SC-2").exists())


class TestLitterByLink(LitterTest):
    def setUp(self):
        super().setUp()
        patcher = mock.patch.multiple(settings.mail, link_secret="test-link-secret", link_hosts=[])
        patcher.start()
        self.addCleanup(patcher.stop)
        self.at(date(2026, 1, 15))
        self.round_ = self.round(2025)
        self.main_member(self.g1, "g1@example.invalid")
        self.code = report_code.issue_code(
            self.g1, self.round_, db.Member.get(db.Member.membership == self.g1.membership), now=arsrapport.now()
        )
        self.actor = CodeActor(self.code)

    def as_code(self, **options):
        return self.add(self.actor, grant=ReportGrant(code=self.code), **options)

    def test_code_actor_may_register_litter(self):
        litter = self.as_code()
        self.assertEqual(self.as_code(born=BORN + timedelta(days=60)).breeding_herd_id.herd, "G1")
        command = db.IndividualCommand.select().where(db.IndividualCommand.individual == self.doe.id).first()
        self.assertEqual(command.after["breeding"], litter.id)
        self.assertEqual((command.actor_id, command.access_code_id), (None, self.code.id))

    def test_code_may_confirm_its_herds_litter(self):
        litter = self.as_code()
        confirmed = confirm_litter_size(self.actor, litter.id, 3, grant=ReportGrant(code=self.code))
        self.assertEqual((confirmed.litter_size6w, confirmed.litter_size6w_preliminary), (3, False))

    def test_code_is_refused_another_herd_or_year(self):
        stranger = self.adult(self.g2, "G2-2413", "female")
        with self.assertRaises(IndividualRefused):
            self.add(self.actor, mother=stranger, herd="G2", grant=ReportGrant(code=self.code))
        with self.assertRaises(IndividualRefused):  # the link is for the round's year
            self.add(self.actor, born=date(2024, 8, 1), grant=ReportGrant(code=self.code))
        self.assertEqual(self.litters(), 0)
        with self.assertRaises(IndividualRefused):  # and no grant gives it nothing
            self.add(self.actor)


class TestConfirmLitterSize(LitterTest):
    def test_confirm_clears_preliminary(self):
        litter = self.add()
        self.assertTrue(litter.litter_size6w_preliminary)
        confirmed = confirm_litter_size(self.owner, litter.id, 3)
        self.assertEqual((confirmed.litter_size6w, confirmed.litter_size6w_preliminary), (3, False))
        command = db.IndividualCommand.get(
            db.IndividualCommand.individual == self.doe.id, db.IndividualCommand.command == "ConfirmLitterSize"
        )
        self.assertEqual((command.before["litter_size6w"], command.after["litter_size6w"]), (5, 3))

    def test_certified_litter_confirms_only_its_preliminary_count(self):
        """FC4: a certified litter is the manager's, whoever asks; confirming a preliminary count is no correction."""
        litter = self.add()
        db.Individual.create(origin_herd=self.g1, breeding=litter, number="G1-2551", certificate="SC-1")
        refused = "Kontakta genbanksansvarig för att ändra en kull med intyg."

        def refuse(user, *args, **kwargs):
            with self.assertRaises(IndividualRefused) as raised:
                confirm_litter_size(user, litter.id, *args, **kwargs)
            return raised.exception.envelope["message"]

        for user in (self.owner, self.manager, self.admin):
            with self.subTest(user=user.username):
                self.assertEqual(refuse(user, 3, litter_size=6), refused)  # the count born changed
                self.assertEqual(refuse(user, 3, litter_size=4), refused)  # a lower count born
                self.assertEqual(refuse(user, None), refused)  # re-marked as preliminary
        after = db.Breeding.get_by_id(litter.id)
        self.assertEqual((after.litter_size, after.litter_size6w, after.litter_size6w_preliminary), (5, 5, True))
        self.assertNotEqual(refuse(self.owner, 0), refused)  # the kit alive is the floor
        done = confirm_litter_size(self.owner, litter.id, 3, litter_size=5)  # the same count born: a confirmation
        self.assertEqual((done.litter_size6w, done.litter_size6w_preliminary), (3, False))
        self.assertEqual(refuse(self.owner, 2), refused)  # confirmed: changing it is a correction
        self.assertEqual(db.Breeding.get_by_id(litter.id).litter_size6w, 3)

    def test_refusals(self):
        litter = self.add()
        for user, count, message in (
            (self.viewer, 3, "Forbidden"),
            (self.other_owner, 3, "Forbidden"),
            (self.owner, 6, "Antal levande vid 6 veckor kan inte vara fler än antal födda."),
            (self.owner, -1, "Antal levande vid 6 veckor kan inte vara fler än antal födda."),
        ):
            with self.subTest(user=user.username, count=count), self.assertRaises(IndividualRefused) as raised:
                confirm_litter_size(user, litter.id, count)
            self.assertEqual(raised.exception.envelope["message"], message)
        self.assertTrue(db.Breeding.get_by_id(litter.id).litter_size6w_preliminary)
        with self.assertRaises(IndividualRefused):
            confirm_litter_size(self.owner, litter.id + 1000, 3)

    def test_the_count_cannot_go_below_the_registered_kits_alive_at_6_weeks(self):
        """Opus L6: of four registered kits one died before 6 weeks and one is voided, so 2 is the floor."""
        litter = self.add()
        kits = [db.Individual.create(origin_herd=self.g1, breeding=litter, number=f"G1-259{n}") for n in range(1, 5)]
        db.Individual.update(death_date=BORN + timedelta(days=60)).where(db.Individual.id == kits[1].id).execute()
        db.Individual.update(death_date=BORN + timedelta(days=10)).where(db.Individual.id == kits[2].id).execute()
        db.Individual.update(voided=True).where(db.Individual.id == kits[3].id).execute()
        with self.assertRaises(IndividualRefused) as raised:
            confirm_litter_size(self.owner, litter.id, 1)
        self.assertEqual(
            raised.exception.envelope["message"],
            "Kullen har 2 registrerade ungar som levde vid 6 veckor. Antal levande vid 6 veckor kan inte vara färre.",
        )
        self.assertTrue(db.Breeding.get_by_id(litter.id).litter_size6w_preliminary)
        self.assertEqual(confirm_litter_size(self.owner, litter.id, 2).litter_size6w, 2)

    def test_the_right_is_asked_before_anything_about_the_litter_is_told(self):
        """Opus L3: without a right to the litter, one without a birth or of another year reads as any other."""
        mating = db.Breeding.create(
            breeding_herd_id=self.g1, mother=self.doe, father=self.buck, breed_date=BORN - timedelta(days=200)
        )
        litter = self.add()
        for breeding_id, year in ((mating.id, None), (litter.id, 2024), (litter.id, None)):
            with self.subTest(breeding=breeding_id, year=year), self.assertRaises(IndividualRefused) as raised:
                confirm_litter_size(self.other_owner, breeding_id, 3, year=year)
            self.assertEqual(raised.exception.envelope["message"], "Forbidden")
        with self.assertRaises(IndividualRefused) as raised:
            confirm_litter_size(self.owner, mating.id, 3)
        self.assertEqual(raised.exception.envelope["message"], "Kullen har ingen födelse registrerad.")

    def test_a_mother_corrected_before_the_lock_is_a_conflict(self):
        """Opus L3: the litter's mother changed between the caller's read and the lock: 409, not an AssertionError."""
        litter = self.add()
        other = self.adult(self.g1, "G1-2414", "female")
        with self.assertRaises(IndividualRefused) as raised:
            ic.execute(
                self.owner, other.id, lambda ctx: [ic.ConfirmLitterSize(litter.id, 3)], target_breeding=litter.id
            )
        self.assertEqual(raised.exception.envelope["message"], ic.LITTER_CHANGED)
        self.assertTrue(db.Breeding.get_by_id(litter.id).litter_size6w_preliminary)

    def test_wrong_report_year_is_refused(self):
        litter = self.add()
        with self.assertRaises(IndividualRefused):
            confirm_litter_size(self.owner, litter.id, 3, year=2024)
        self.assertEqual(confirm_litter_size(self.owner, litter.id, 3, year=2025).litter_size6w, 3)


class TestLaterCertificate(LitterTest):
    """The litter added without a certificate gets its number with its first certificate (L4, L5)."""

    def setUp(self):
        super().setUp()
        self.litter = self.add()
        self.client.post("/api/login", json={"username": "owner", "password": "pass"})

    def numbered(self, number, born=date(2025, 1, 5)):
        return db.Breeding.create(
            breeding_herd_id=self.g1, birth_date=born, litter_number=number, litter_size=4, litter_size6w=4
        )

    def register(self, paper_number="G1-2551", **fields):
        body = {
            "breeding_id": self.litter.id,
            "sex": "female",
            "color": "bleighe",
            "certificate_type": "paper",
            "paper_certificate": "SC-9",
            "paper_number": paper_number,
            **fields,
        }
        return self.client.post(URL, json=body)

    def state(self):
        litter = db.Breeding.get_by_id(self.litter.id)
        kits = db.Individual.select().where(db.Individual.breeding == self.litter.id).count()
        return litter.litter_number, litter.litter_size6w, litter.litter_size6w_preliminary, kits

    def test_later_certificate_numbers_the_litter(self):
        self.numbered(1)  # the next free number is 2, but the paper says kull 5
        response = self.register()
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["individual"]["number"], "G1-2551")
        self.assertIs(response.get_json()["litter_full"], False)
        self.assertEqual(response.get_json()["breeding"], {"id": self.litter.id, "litter_number": 5, "created": False})
        self.assertEqual(self.state()[0], 5)

    def test_registration_fills_the_last_slot(self):
        self.litter.litter_size = self.litter.litter_size6w = 1
        self.litter.save()
        response = self.register(litter_size6w=1)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertIs(response.get_json()["litter_full"], True)

    def test_receipt_is_full_when_a_moved_rabbit_keeps_its_number(self):
        litter = self.numbered(1)
        litter.litter_size = litter.litter_size6w = 9
        litter.save()
        for pos in range(1, 9):
            db.Individual.create(
                number=f"G1-251{pos}", origin_herd=self.g1, breeding=self.litter if pos == 1 else litter
            )
        response = self.register("G1-2519", breeding_id=litter.id)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertIs(response.get_json()["litter_full"], True)

    def test_a_taken_paper_number_offers_the_lowest_that_fits(self):
        """#490: kull 5 is born before ours, so the paper's 5 is taken; Stamboken's is 6, against the paper."""
        self.numbered(5)
        response = self.register(litter_size6w=3)
        problem = response.get_json()
        self.assertEqual((response.status_code, problem["title"]), (409, "number_conflict"))
        self.assertEqual(
            ({c["kind"] for c in problem["conflicts"]}, problem["stamboken_number"]), ({"litter_missing"}, "G1-2561")
        )
        self.assertEqual(self.state(), (None, 5, True, 0))  # nothing written: not the number, not the count

    def test_a_paper_number_below_an_earlier_litter_offers_the_lowest_that_fits(self):
        """Birth order (M1): kull 6 is born before our May litter, whose paper says the lower kull 5."""
        self.numbered(6)
        response = self.register()
        problem = response.get_json()
        self.assertEqual((response.status_code, problem["title"]), (409, "number_conflict"))
        self.assertEqual(
            ([c["kind"] for c in problem["conflicts"]], problem["stamboken_number"]), (["litter_missing"], "G1-2571")
        )
        self.assertEqual(self.state(), (None, 5, True, 0))

    def test_number_check_handles_an_unnumbered_litter(self):
        self.numbered(1)
        free = self.client.post(f"{URL}/number-check", json={"breeding_id": self.litter.id, "paper_number": "G1-2551"})
        self.assertEqual(
            (free.status_code, free.get_json()["status"], free.get_json()["stamboken_number"]),
            (200, "match", "G1-2551"),
        )
        self.numbered(5, born=date(2025, 2, 1))
        taken = self.client.post(f"{URL}/number-check", json={"breeding_id": self.litter.id, "paper_number": "G1-2551"})
        self.assertEqual((taken.get_json()["status"], taken.get_json()["stamboken_number"]), ("conflict", "G1-2561"))
        self.assertEqual(self.state()[0], None)  # a dry run

    def test_number_from_certificate(self):
        self.numbered(1)
        self.assertEqual(number_from_certificate(self.litter, "G1-2551"), (5, None))
        self.numbered(5, born=date(2025, 2, 1))  # born before ours: the paper's 5 is taken, 6 is the lowest that fits
        self.assertEqual(number_from_certificate(self.litter, "G1-2551"), (6, None))
        blocker = self.numbered(6, born=date(2025, 8, 1))  # born after ours: 5 and 6 follow each other, none fits
        self.assertEqual(number_from_certificate(self.litter, "G1-2551"), (None, blocker))

    def test_digital_certificate_before_a_numbered_litter_is_refused(self):
        self.numbered(1, born=date(2025, 8, 1))  # born after ours: fitting ours in needs a renumber
        response = self.register(certificate_type="digital", paper_certificate=None, paper_number=None, litter_size6w=5)
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "litter_order_conflict"))
        self.assertEqual(self.state(), (None, 5, True, 0))

    def test_a_litter_born_before_a_numbered_one_takes_a_free_lower_number(self):
        """#490: kull 3 is born after ours; ours takes 1 without a paper, the paper's 2 when it fits."""
        self.numbered(3, born=date(2025, 8, 1))
        suggestion = self.client.get(f"{URL}/suggest-number", query_string={"breeding_id": self.litter.id})
        self.assertEqual((suggestion.status_code, suggestion.get_json()["suggested"]), (200, "G1-2511"))
        response = self.register(certificate_type="digital", paper_certificate=None, paper_number=None, litter_size6w=5)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual((response.get_json()["individual"]["number"], self.state()[0]), ("G1-2511", 1))

    def test_a_paper_number_that_fits_before_a_numbered_litter_is_taken(self):
        self.numbered(3, born=date(2025, 8, 1))
        response = self.register(paper_number="G1-2521", litter_size6w=5)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual((response.get_json()["individual"]["number"], self.state()[0]), ("G1-2521", 2))

    def test_suggest_number_for_an_unnumbered_litter(self):
        self.numbered(1)
        response = self.client.get(f"{URL}/suggest-number", query_string={"breeding_id": self.litter.id})
        data = response.get_json()
        self.assertEqual((response.status_code, data["suggested"], data["litter_number"]), (200, "G1-2521", 2))
        self.assertEqual((data["breeding_id"], data["can_issue_certificate"]), (self.litter.id, True))

    def test_certificate_count_replaces_preliminary(self):
        self.numbered(1)
        response = self.register(litter_size6w=3)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(self.state(), (5, 3, False, 1))

    def test_certificate_count_does_not_replace_a_confirmed_one(self):
        self.numbered(1)
        confirm_litter_size(self.owner, self.litter.id, 4)
        self.assertEqual(self.register(litter_size6w=3).status_code, 201)
        self.assertEqual(self.state()[1:3], (4, False))

    def test_taken_number_has_its_own_action_text(self):
        self.numbered(5)
        check = self.client.post(f"{URL}/number-check", json={"breeding_id": self.litter.id, "paper_number": "G1-2551"})
        action = check.get_json()["actions"][0]
        self.assertEqual(
            action["text"],
            "Pappret säger kull 5, men kullar som är födda före den här har redan nummer upp till 5 år 2025. "
            "Kontrollera födelsedatumen under Kullar och parningar.",
        )
        self.assertIsNone(action["manager_message"])  # the breeder checks the birth dates
        self.numbered(7, born=date(2025, 8, 1))  # born after ours: the paper's 7 is taken, 6 fits
        higher = self.client.post(
            f"{URL}/number-check", json={"breeding_id": self.litter.id, "paper_number": "G1-2571"}
        )
        text = higher.get_json()["actions"][0]["text"]
        self.assertIn("Pappret säger kull 7, men Stamboken ger kullen kull 6 år 2025", text)
        self.assertIn("Kull 7 finns redan", text)
        self.assertIn("kull 7 år 2025", higher.get_json()["actions"][0]["manager_message"])

    def test_a_paper_litter_number_of_zero_is_refused(self):
        """G1-2501 reads as litter 0: no match, nothing written (the litter numbers start at 1)."""
        check = self.client.post(f"{URL}/number-check", json={"breeding_id": self.litter.id, "paper_number": "G1-2501"})
        data = check.get_json()
        self.assertEqual((data["status"], data["stamboken_number"]), ("conflict", None))
        self.assertEqual([c["kind"] for c in data["conflicts"]], ["litter_number_invalid"])
        response = self.register(paper_number="G1-2501", litter_size6w=3)
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "number_conflict"))
        self.assertEqual(self.state(), (None, 5, True, 0))

    def test_a_paper_number_out_of_birth_order_goes_to_manager(self):
        """Opus M1: kull 1 in January and kull 2 in August; the paper of our May litter says kull 3, which would put it
        after a litter born later. The manager renumbers, and nothing is written."""
        self.numbered(1)
        later = self.numbered(2, born=date(2025, 8, 1))
        self.assertEqual(number_from_certificate(self.litter, "G1-2531"), (None, later))
        response = self.register(paper_number="G1-2531", litter_size6w=3)
        problem = response.get_json()
        self.assertEqual((response.status_code, problem["title"]), (409, "number_conflict"))
        self.assertEqual([c["kind"] for c in problem["conflicts"]], ["litter_number_taken"])
        self.assertEqual(
            problem["actions"][0]["text"],
            "Inget ledigt kullnummer passar: kullen är född före kull 2, och numren före den är upptagna år 2025. "
            "Årets kullar behöver numreras om under Kullar och parningar. Har kullarna registrerade kaniner gör "
            "genbanksansvarig det: skicka meddelandet.",
        )
        self.assertEqual(self.state(), (None, 5, True, 0))

    def test_an_old_unnumbered_litter_with_a_rabbit_keeps_the_400(self):
        """Opus L1: only a litter without rabbits numbers itself; an older one without a number keeps the refusal."""
        db.Individual.create(origin_herd=self.g1, breeding=self.litter, number="G1-2599")
        self.numbered(1)
        response = self.register()
        expected = (400, "Kullen saknar kullnummer. Kontakta genbanksansvarig.")
        self.assertEqual((response.status_code, response.get_json()["detail"]), expected)
        suggestion = self.client.get(f"{URL}/suggest-number", query_string={"breeding_id": self.litter.id})
        self.assertEqual((suggestion.status_code, suggestion.get_json()["detail"]), expected)
        check = self.client.post(f"{URL}/number-check", json={"breeding_id": self.litter.id, "paper_number": "G1-2551"})
        self.assertEqual((check.get_json()["status"], check.get_json()["stamboken_number"]), ("uncomputable", None))
        self.assertEqual(self.state(), (None, 5, True, 1))

    def test_suggest_number_knows_a_full_litter(self):
        db.Breeding.update(litter_size6w=0).where(db.Breeding.id == self.litter.id).execute()
        data = self.client.get(f"{URL}/suggest-number", query_string={"breeding_id": self.litter.id}).get_json()
        self.assertEqual(
            (data["can_issue_certificate"], data["certificate_blocked_reason"]), (False, "certificate_quota_exceeded")
        )

    def test_a_digital_registration_keeps_the_chosen_position(self):
        response = self.register(
            certificate_type="digital", paper_certificate=None, paper_number=None, position=3, litter_size6w=5
        )
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["individual"]["number"], "G1-2513")

    def test_an_out_of_range_position_is_refused_and_writes_nothing(self):
        for position in (0, 10):
            with self.subTest(position=position):
                response = self.register(
                    certificate_type="digital", paper_certificate=None, paper_number=None, position=position
                )
                self.assertEqual(response.status_code, 400, response.get_json())
                self.assertEqual(self.state(), (None, 5, True, 0))


class TestPromotionNumbersTheLitter(LitterTest):
    """The roster's promotion gives a litter added without a certificate its number, as a registration does."""

    BORN_2026 = date(2026, 5, 10)

    def setUp(self):
        super().setUp()

        class Frozen(date):  # the current-year gate of the promotion must bite whenever the tests run
            @classmethod
            def today(cls):
                return date(2026, 11, 16)

        patcher = mock.patch("utils.registration.date", Frozen)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.litter = self.add(born=self.BORN_2026)
        self.client.post("/api/login", json={"username": "owner", "password": "pass"})
        self.bunnies = [
            db.Bunny.create(breeding=self.litter, slot_order=n, observed_sex="female", observed_color="bleighe")
            for n in (1, 2)
        ]

    def promote(self, bunny, paper_number, **fields):
        body = {"certificate_type": "paper", "paper_certificate": f"SC-{paper_number}", "paper_number": paper_number}
        return self.client.post(f"/api/v2/bunny/{bunny.id}/promote", json={**body, **fields})

    def state(self):
        litter = db.Breeding.get_by_id(self.litter.id)
        return litter.litter_number, litter.litter_size6w, litter.litter_size6w_preliminary

    def test_the_certificates_count_replaces_a_preliminary_one(self):
        response = self.promote(self.bunnies[0], "G1-2661", litter_size6w=3)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(self.state(), (6, 3, False))

    def test_a_refusal_after_the_count_rolls_it_back(self):
        db.Breeding.create(breeding_herd_id=self.g1, birth_date=date(2026, 2, 1), litter_number=6, litter_size=4)
        response = self.promote(self.bunnies[0], "G1-2661", litter_size6w=3)
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "number_conflict"))
        self.assertEqual(self.state(), (None, 5, True))

    def test_a_preliminary_count_is_shown_as_such_and_the_certificate_confirms_it(self):
        """
        Round 2: the litter list tells the dialogs the count is preliminary, so they ask for it; the certificate's
        count replaces it, and the litter is then confirmed for good (ConfirmLitterSize refuses a certified litter).
        """

        def listed():
            breedings = self.client.get("/api/breeding/G1").get_json()["breedings"]
            return next(b for b in breedings if b["id"] == self.litter.id)

        self.assertEqual((listed()["litter_size6w"], listed()["litter_size6w_preliminary"]), (5, True))
        response = self.promote(self.bunnies[0], "G1-2661", litter_size6w=3)
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual((listed()["litter_size6w"], listed()["litter_size6w_preliminary"]), (3, False))
        with self.assertRaises(IndividualRefused) as refused:
            confirm_litter_size(self.owner, self.litter.id, 4)
        self.assertEqual(refused.exception.envelope["message"], ic.CERTIFIED_LITTER)

    def test_an_unnumbered_litter_with_a_rabbit_is_not_numbered_by_promotion(self):
        """Opus L1: the roster's promotion keeps the old 400 for a litter without a number that has a rabbit."""
        db.Individual.create(origin_herd=self.g1, breeding=self.litter, number="G1-2699")
        response = self.promote(self.bunnies[0], "G1-2661", litter_size6w=3)
        self.assertEqual(
            (response.status_code, response.get_json()["detail"]),
            (400, "Kullen saknar kullnummer. Kontakta genbanksansvarig."),
        )
        self.assertEqual(self.state(), (None, 5, True))

    def test_the_register_buttons_check_tolerates_the_paper_gap(self):
        """Round 2: after paper litter 6 (litter 1 exists), the button's check-order passes as promotion does."""
        db.Breeding.create(
            breeding_herd_id=self.g1, birth_date=date(2026, 1, 10), litter_number=1, litter_size=4, litter_size6w=4
        )
        self.assertEqual(self.promote(self.bunnies[0], "G1-2661").status_code, 201)
        check = "/api/v2/breeding/check-order?herd=G1&year=2026"
        self.assertTrue(self.client.get(f"{check}&allow_gaps=1").get_json()["consistent"])
        self.assertFalse(self.client.get(check).get_json()["consistent"])  # the renumber view keeps its own rule

    def test_two_promotions_in_the_current_year_after_a_paper_gap(self):
        """Litter 1 exists, the paper says 6: the next sibling is not stopped by the consecutive-number gate."""
        db.Breeding.create(
            breeding_herd_id=self.g1, birth_date=date(2026, 1, 10), litter_number=1, litter_size=4, litter_size6w=4
        )
        first = self.promote(self.bunnies[0], "G1-2661")
        second = self.promote(self.bunnies[1], "G1-2662")
        self.assertEqual((first.status_code, second.status_code), (201, 201), (first.get_json(), second.get_json()))
        self.assertEqual(self.state()[0], 6)
