"""A genebank manager corrects a registered rabbit's number (#484, step 4): POST /api/v2/individual/<id>/correction.

isort:skip_file
"""

import json
import os
import tempfile
import threading
from datetime import date, datetime, timezone
from pathlib import Path
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.database as db  # noqa: E402
from utils import individual_number_v2, number_assets  # noqa: E402
from utils.individual_commands import RenameIndividual, execute  # noqa: E402
from utils.individual_correction import CORRECTED, corrected_since  # noqa: E402
from utils.individual_number_v2 import default_position, row_numbers  # noqa: E402
from utils.individual_policy import STATES, Role, allowed  # noqa: E402

from tests.database_test import _USE_POSTGRES  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402
from tests.test_purchase_notice import in_thread, lock_waiter, run_all, until  # noqa: E402
from tests.test_registration_undo_api import UndoTest  # noqa: E402

REASON = "Fel plats på intyget"


def _audit_max():
    return db.DATABASE.execute_sql("SELECT coalesce(max(id), 0) FROM audit_log").fetchone()[0]


class CorrectionTest(UndoTest):
    def setUp(self):
        super().setUp()
        self.manager_client = self._client("man")

    def _litter(self, birth_date, litter_number, *, litter_size=5, **fields):
        litter = super()._litter(birth_date, litter_number, **fields)
        litter.litter_size = litter.litter_size6w = litter_size
        litter.save()
        return litter

    def _kit(self, litter, number, herd=None, **fields):
        kit = db.Individual.create(origin_herd=self.herds[0], breeding=litter, number=number, **fields)
        ht_row("BIRTH", herd=self.herds[0], individual=kit, herd_tracking_date=litter.birth_date)
        if herd is not None:
            ht_row("TRANSFER", herd=herd, individual=kit, herd_tracking_date=date(2025, 9, 1))
        return kit

    def _post(self, rabbit, client=None, **body):
        return (client or self.manager_client).post(f"/api/v2/individual/{rabbit.id}/correction", json=body)

    def _preview(self, rabbit, client=None, **body):
        response = self._post(rabbit, client, confirm=False, **body)
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def _save(self, rabbit, client=None, reason=REASON, **body):
        plan = self._preview(rabbit, client, **body)["plan"]
        return self._post(rabbit, client, confirm=True, expected=plan["expected"], reason=reason, **body)

    def _saved(self, rabbit, **body):
        response = self._save(rabbit, **body)
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def _number(self, rabbit):
        return db.Individual.get_by_id(rabbit.id).number


class TestPlaces(CorrectionTest):
    def test_without_a_place_the_answer_lists_what_holds_each_place(self):
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit, sibling = self._kit(litter, "G1-2511"), self._kit(litter, "G1-2512")
        db.Bunny.create(breeding=litter, slot_order=1)  # an open row: it holds the first free place, 3
        self._kit(self._litter(date(2025, 6, 10), 2), "G1-2514")  # a rabbit in another litter bears 4
        kinds = {p["position"]: p["kind"] for p in self._preview(rabbit, kind="place")["places"]}
        self.assertEqual([kinds[p] for p in (1, 2, 3, 4, 5)], ["own", "sibling", "row", "blocked", "free"])
        follow = self._post(rabbit, kind="follow", confirm=False)
        self.assertEqual((follow.status_code, follow.get_json()["title"]), (409, "number_follows"))
        self.assertEqual(self._number(sibling), "G1-2512")

    def test_a_litter_without_a_number_is_named_for_the_renumber_that_numbers_it(self):
        """§4 punkt 5: inget nummer ges om här; svaret bär kullen, så att dialogen förklarar omnumreringen."""
        litter = self._litter(date(2025, 5, 10), None)
        refused = self._post(self._kit(litter, "G1-2511"), kind="place", confirm=False)
        self.assertEqual((refused.status_code, refused.get_json()["title"]), (409, "no_litter_number"))
        self.assertEqual(
            refused.get_json()["litter"],
            {
                "id": litter.id,
                "herd": "G1",
                "litter_number": None,
                "birth_date": "2025-05-10",
                "year": 2025,
                "mother": None,
                "father": None,
            },
        )

    def test_a_free_place_keeps_the_rows_numbers_and_the_left_place_is_given_out_last(self):
        """T7: kanin 1 till en ledig plats, till en rads plats, och registreringen efteråt."""
        litter = self._litter(date(2025, 5, 10), 1, litter_size=9)
        rabbit = self._kit(litter, "G1-2511")
        rows = [db.Bunny.create(breeding=litter, slot_order=n) for n in (1, 2)]
        before = row_numbers(litter)
        self.assertEqual(sorted(before.values()), ["G1-2512", "G1-2513"])
        refused = self._post(rabbit, kind="place", position=2, confirm=False)
        self.assertEqual((refused.status_code, refused.get_json()["field"]), (422, "position"), refused.get_json())
        self.assertIn("registrerar du den först", refused.get_json()["detail"])
        self._saved(rabbit, kind="place", position=5)
        self.assertEqual(self._number(rabbit), "G1-2515")
        self.assertEqual(row_numbers(litter), before)  # the rows keep their numbers
        history = db.IndividualFormerNumber.get(db.IndividualFormerNumber.individual == rabbit.id)
        self.assertEqual((history.number, history.breeding_id, history.position), ("G1-2511", litter.id, 1))
        # the place it left is a former place: a registration without a place takes the first open row's
        self.assertEqual(default_position(db.Breeding.get_by_id(litter.id)), 2)
        db.Bunny.delete().where(db.Bunny.id.in_([row.id for row in rows])).execute()
        self.assertEqual(default_position(db.Breeding.get_by_id(litter.id)), 2)  # free ones before the left one

    def test_a_full_litter_still_takes_a_move_within_it(self):
        litter = self._litter(date(2025, 5, 10), 1, litter_size=2)
        rabbit = self._kit(litter, "G1-2511")
        self._kit(litter, "G1-2512")
        self._saved(rabbit, kind="place", position=7)
        self.assertEqual(self._number(rabbit), "G1-2517")


class TestSwap(CorrectionTest):
    def test_siblings_swap_numbers_and_photos_in_a_litter_of_nine(self):
        """T6: nummer och filer byter plats, och båda får en rad i kommandologgen."""
        litter = self._litter(date(2025, 5, 10), 1, litter_size=9)
        kits = [self._kit(litter, f"G1-251{n}") for n in range(1, 10)]
        with tempfile.TemporaryDirectory() as folder, mock.patch.dict(os.environ, {"UPLOAD_FOLDER": folder}):
            photos = Path(folder, "kaniner")
            photos.mkdir()
            Path(photos, "G1-2511.jpg").write_bytes(b"first")  # the second rabbit has no photo
            answer = self._saved(kits[0], kind="place", position=2)
            self.assertEqual(answer["plan"]["sibling"]["new_number"], "G1-2511")
            self.assertEqual((self._number(kits[0]), self._number(kits[1])), ("G1-2512", "G1-2511"))
            self.assertEqual(Path(photos, "G1-2512.jpg").read_bytes(), b"first")
            self.assertFalse(Path(photos, "G1-2511.jpg").exists())  # not inherited from the swap partner
        rows = db.IndividualCommand.select().where(db.IndividualCommand.command == "RenameIndividual")
        logged = [(r.individual_id, r.before["number"], r.after["number"], r.after["correction"]) for r in rows]
        self.assertEqual(
            sorted(logged),
            [(kits[0].id, "G1-2511", "G1-2512", True), (kits[1].id, "G1-2512", "G1-2511", True)],
        )
        self.assertTrue(all(row.reason is None for row in rows))  # the reason lives in audit_log (§2)

    def test_a_photo_that_cannot_be_moved_is_a_503_and_nothing_is_written(self):
        """Granskning: som Numrera om, 503 och ingenting ändrat."""
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._kit(litter, "G1-2511")
        with tempfile.TemporaryDirectory() as folder, mock.patch.dict(os.environ, {"UPLOAD_FOLDER": folder}):
            Path(folder, "kaniner").mkdir()
            Path(folder, "kaniner", "G1-2511.jpg").write_bytes(b"photo")
            plan = self._preview(rabbit, kind="place", position=3)["plan"]
            with mock.patch.object(number_assets.shutil, "copyfile", side_effect=OSError("disk full")):
                body = {"kind": "place", "position": 3, "expected": plan["expected"], "reason": REASON}
                failed = self._post(rabbit, confirm=True, **body)
        self.assertEqual(failed.status_code, 503, failed.get_json())
        self.assertEqual(failed.get_json()["title"], "Service Unavailable")
        self.assertEqual(self._number(rabbit), "G1-2511")
        self.assertEqual(db.IndividualFormerNumber.select().count(), 0)
        self.assertEqual(db.IndividualCommand.select().count(), 0)

    def test_a_new_number_unchecks_the_paper_of_both_rabbits(self):
        """Som #556: pappret visar ett nummer som inte längre är kaninens, så markeringen tas bort."""
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit, sibling = self._kit(litter, "G1-2511"), self._kit(litter, "G1-2512")
        checked = [
            db.InboxDocument.create(
                item=db.InboxItem.create(kind="upload"),
                mime="image/jpeg",
                sha256="0" * 64,
                individual=kit,
                verified_at=datetime.now(timezone.utc),
            )
            for kit in (rabbit, sibling)
        ]
        self._saved(rabbit, kind="place", position=2)
        self.assertEqual(self._number(rabbit), "G1-2512")
        self.assertEqual([db.InboxDocument.get_by_id(d.id).verified_at for d in checked], [None, None])

    def test_no_swap_for_a_number_of_another_litter_or_an_unreadable_one(self):
        """T6: nej, med hänvisning till Numret följer inte kullen."""
        litter = self._litter(date(2025, 5, 10), 1)
        self._kit(litter, "G1-2512")
        for number in ("G1-2521", "G1-25X"):
            rabbit = self._kit(litter, number)
            refused = self._post(rabbit, kind="place", position=2, confirm=False)
            self.assertEqual((refused.status_code, refused.get_json()["title"]), (409, "number_off_litter"))
            self.assertIn("Numret följer inte kullen", refused.get_json()["detail"])

    def test_a_number_after_the_litter_takes_its_own_place_else_the_next_one(self):
        litter = self._litter(date(2025, 5, 10), 1)
        self._kit(litter, "G1-2513")
        moved, unreadable = self._kit(litter, "G1-2523"), self._kit(litter, "G1-25X")
        self.assertEqual(self._preview(moved, kind="follow")["suggested"], 1)  # its own, 3, is a sibling's
        self.assertEqual(self._preview(unreadable, kind="follow")["suggested"], 1)
        swap = self._post(moved, kind="follow", position=3, confirm=False)
        self.assertEqual((swap.status_code, swap.get_json()["field"]), (422, "position"))
        self._saved(moved, kind="follow", position=1)
        self.assertEqual(self._number(moved), "G1-2511")


class TestReason(CorrectionTest):
    def _manager_who_keeps_the_herd(self):
        self._caretaker("skotare", "skotare")
        db.User.get(db.User.email == "skotare").add_role("manager", self.genebanks[0].id)
        return self._client("skotare")

    def test_a_reason_is_required_and_written_on_every_row_and_only_there(self):
        """T5, steg 4: nej utan skäl; med skäl har varje rad skälet; nästa anrop har inget."""
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._kit(litter, "G1-2511")
        plan = self._preview(rabbit, kind="place", position=4)["plan"]
        self.assertTrue(plan["needs_reason"])
        body = {"kind": "place", "position": 4, "confirm": True, "expected": plan["expected"]}
        for reason in (None, " ", "Ring 070-123 45 67"):
            refused = self._post(rabbit, **body, **({} if reason is None else {"reason": reason}))
            self.assertEqual((refused.status_code, refused.get_json()["field"]), (400, "reason"), reason)
        self.assertEqual(self._number(rabbit), "G1-2511")
        first = _audit_max()
        self.assertEqual(self._post(rabbit, **body, reason=REASON).status_code, 200)
        reasons = db.DATABASE.execute_sql("SELECT reason FROM audit_log WHERE id > %s", (first,)).fetchall()
        self.assertTrue(reasons)
        self.assertEqual({reason for (reason,) in reasons}, {REASON})
        self.assertEqual(self.manager_client.get(f"/api/v2/individual/{rabbit.id}/registration").status_code, 200)
        self.assertEqual(
            db.DATABASE.execute_sql("SELECT current_setting('audit.reason', true)").fetchone()[0] or "", ""
        )

    def test_a_swap_with_a_sibling_sold_to_another_herd_needs_a_reason_of_its_owner(self):
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit, sold = self._kit(litter, "G1-2511"), self._kit(litter, "G1-2512", herd=self.herds[1])
        self.owner.add_role("manager", self.genebanks[0].id)  # owns G1, but the sibling is in G2
        owner = self._client("owner")
        plan = self._preview(rabbit, owner, kind="place", position=2)["plan"]
        self.assertTrue(plan["needs_reason"])
        self.assertIn("finns i besättning G2", " ".join(plan["todo"]))
        self.assertEqual(self._save(rabbit, owner, reason=None, kind="place", position=2).status_code, 400)
        self.assertEqual(self._save(rabbit, owner, kind="place", position=2).status_code, 200)
        self.assertEqual(self._number(sold), "G1-2511")

    def test_a_manager_who_keeps_every_rabbit_saves_without_a_reason(self):
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._kit(litter, "G1-2511")
        self._kit(litter, "G1-2512")
        keeper = self._manager_who_keeps_the_herd()
        self.assertFalse(self._preview(rabbit, keeper, kind="place", position=2)["plan"]["needs_reason"])
        self.assertEqual(self._save(rabbit, keeper, reason=None, kind="place", position=2).status_code, 200)


class TestRights(CorrectionTest):
    def test_only_an_admin_or_the_origin_genebanks_manager_corrects(self):
        """T18: 403 för ägare, skötare och genbanksansvarig i den andra genbanken; såld till GX1 går."""
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._kit(litter, "G1-2511")  # no certificate, at its origin: the owner may rename it on the page
        self._caretaker("skotare", "skotare")
        other = self.viewer
        other.add_role("manager", self.genebanks[1].id)
        for username in ("owner", "skotare", "spec"):
            for body in ({"kind": "place", "position": 3}, {"kind": "tattoo", "ear": "G1-2519"}):
                refused = self._post(rabbit, self._client(username), confirm=True, **body)
                self.assertEqual(refused.status_code, 403, (username, body, refused.get_json()))
        self.assertEqual(self._number(rabbit), "G1-2511")
        self.assertIsNone(db.Individual.get_by_id(rabbit.id).notes)
        gx1 = db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför genbanken")
        sold = self._kit(litter, "G1-2512", herd=gx1)
        mellerud = self._post(sold, self._client("spec"), kind="place", position=4, confirm=False)
        self.assertEqual(mellerud.status_code, 403)
        self.assertEqual(self._saved(sold, kind="place", position=4)["plan"]["rabbit"]["new_number"], "G1-2514")
        admin = self._client("admin")
        self.assertEqual(self._save(rabbit, admin, kind="place", position=5).status_code, 200)

    def test_a_wrong_tattoo_is_written_in_the_note_and_the_number_stays(self):
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._kit(litter, "G1-2511", notes="Lugn hona")
        preview = self._preview(rabbit, kind="tattoo", ear="G1-2519")
        self.assertEqual(preview["note"], "Feltatuerad: i örat står G1-2519. Rätt nummer är G1-2511.")
        self.assertEqual(db.Individual.get_by_id(rabbit.id).notes, "Lugn hona")  # the preview wrote nothing
        body = {"kind": "tattoo", "ear": "G1-2519", "confirm": True, "expected": preview["expected"]}
        response = self._post(rabbit, **body)
        self.assertEqual(response.status_code, 200, response.get_json())
        saved = db.Individual.get_by_id(rabbit.id)
        self.assertEqual((saved.number, saved.notes), ("G1-2511", f"Lugn hona\n{preview['note']}"))
        self.assertEqual(self._post(rabbit, **body).status_code, 200)  # a retry of the same save
        self.assertEqual(db.Individual.get_by_id(rabbit.id).notes, saved.notes)  # the line is there once

    def test_a_tattoo_saved_on_another_number_than_previewed_gives_the_new_line(self):
        """Granskning: Spara skriver bara den rad som förhandsvisningen visade."""
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._kit(litter, "G1-2511")
        preview = self._preview(rabbit, kind="tattoo", ear="G1-2519")
        self._saved(rabbit, kind="place", position=3)  # the number changes meanwhile
        changed = self._post(rabbit, kind="tattoo", ear="G1-2519", confirm=True, expected=preview["expected"])
        self.assertEqual((changed.status_code, changed.get_json()["title"]), (409, "changed"), changed.get_json())
        fresh = changed.get_json()["answer"]
        self.assertEqual(fresh["note"], "Feltatuerad: i örat står G1-2519. Rätt nummer är G1-2513.")
        self.assertEqual(set(fresh), {"kind", "note", "expected"})  # never the rabbit's notes
        self.assertIsNone(db.Individual.get_by_id(rabbit.id).notes)
        resent = self._post(rabbit, kind="tattoo", ear="G1-2519", confirm=True, expected=fresh["expected"])
        self.assertEqual(resent.status_code, 200, resent.get_json())

    def test_a_tattoo_on_a_rabbit_whose_registration_was_undone_is_not_found(self):
        """Granskning: registreringen ångrades mellan förhandsvisning och Spara."""
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._kit(litter, "G1-2511", notes="Privat anteckning")
        preview = self._preview(rabbit, kind="tattoo", ear="G1-2519")
        db.Individual.update(voided=True).where(db.Individual.id == rabbit.id).execute()
        gone = self._post(rabbit, kind="tattoo", ear="G1-2519", confirm=True, expected="stale")
        self.assertEqual(gone.status_code, 404, gone.get_json())
        self.assertNotIn("Privat anteckning", gone.get_data(as_text=True))
        self.assertEqual(self._post(rabbit, kind="tattoo", ear="G1-2519", confirm=False).status_code, 404)
        self.assertIsNotNone(preview["expected"])

    def test_a_sibling_of_another_genebank_is_not_offered_for_a_swap(self):
        """Granskning: en gammal blandad kull; varje kanin vars nummer ändras kräver rätten."""
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._kit(litter, "G1-2511")
        with db.DATABASE.atomic():  # as migration 71→72 left them: the guard is off for this one row
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            db.Individual.create(origin_herd=self.herds[2], breeding=litter, number="G1-2512")  # a Mellerud kit
        self.manager.add_role("viewer", self.genebanks[1].id)  # sees the Mellerud kit, may not correct it
        tiles = {p["position"]: p for p in self._preview(rabbit, kind="place")["places"]}
        self.assertEqual((tiles[2]["kind"], tiles[2]["choosable"]), ("sibling", False))
        refused = self._post(rabbit, kind="place", position=2, confirm=False)
        self.assertEqual((refused.status_code, refused.get_json()["title"]), (422, "place_not_choosable"))
        self.assertEqual(self._number(rabbit), "G1-2511")

    def test_a_sibling_the_reader_may_not_see_is_a_taken_place_without_its_details(self):
        """Granskning: syskonets id, namn och nummer syns inte för den som inte får se det (_visible)."""
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._kit(litter, "G1-2511")
        with db.DATABASE.atomic():
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            hidden = db.Individual.create(origin_herd=self.herds[2], breeding=litter, number="G1-2512", name="Hemlig")
        preview = self._preview(rabbit, kind="place")
        tiles = {p["position"]: p for p in preview["places"]}
        self.assertEqual(tiles[2], {"position": 2, "number": "G1-2512", "kind": "blocked", "choosable": False})
        self.assertNotIn("Hemlig", json.dumps(preview))
        self.assertNotIn(f'"id": {hidden.id}', json.dumps(preview))
        for confirm in (False, True):
            refused = self._post(rabbit, kind="place", position=2, confirm=confirm, reason="Fel plats")
            self.assertEqual((refused.status_code, refused.get_json()["title"]), (422, "place_not_choosable"))
            self.assertNotIn("Hemlig", refused.get_data(as_text=True))

    def test_a_sibling_held_nowhere_known_leaves_the_other_places_choosable(self):
        """Granskning: en flytt utan besättning ger current_herd None; platslistan fungerar ändå."""
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._kit(litter, "G1-2511")
        lost = self._kit(litter, "G1-2512")
        ht_row("TRANSFER", herd=None, individual=lost, herd_tracking_date=date(2025, 9, 1))
        self.assertIsNone(db.Individual.get_by_id(lost.id).current_herd)
        tiles = {p["position"]: p for p in self._preview(rabbit, kind="place")["places"]}
        self.assertEqual((tiles[2]["kind"], tiles[2]["choosable"]), ("blocked", False))
        self.assertEqual((tiles[3]["kind"], tiles[3]["choosable"]), ("free", True))
        for confirm in (False, True):
            refused = self._post(rabbit, kind="place", position=2, confirm=confirm, reason="Fel plats")
            self.assertEqual((refused.status_code, refused.get_json()["title"]), (422, "place_not_choosable"))
        self.assertEqual(self.manager_client.get(f"/api/v2/individual/{lost.id}/nummer").status_code, 404)
        self.assertEqual(self._post(lost, kind="place", confirm=False).status_code, 404)
        self.assertEqual(self._post(lost, kind="tattoo", ear="G1-2519", confirm=False).status_code, 404)

    def test_a_refusal_takes_no_lock(self):
        """Granskning: 403 före inkorgens, årets och kaninernas lås."""
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._kit(litter, "G1-2511")
        with (
            mock.patch("utils.individual_correction.lock_herd_years") as years,
            mock.patch("utils.individual_correction.lock_individuals") as rabbits,
        ):
            refused = self._post(rabbit, self.client, kind="place", position=3, confirm=False)
        self.assertEqual(refused.status_code, 403)
        self.assertEqual((years.call_count, rabbits.call_count), (0, 0))

    def test_the_corrector_moves_a_rabbit_to_another_litter_in_step_5(self):
        """Fel kull (steg 5) ger rollen MoveToLitter igen, i varje läge."""
        self.assertTrue(all(allowed("MoveToLitter", frozenset({Role.CORRECTOR}), state) for state in STATES))


class TestPreview(CorrectionTest):
    def _counts(self):
        return (
            db.IndividualFormerNumber.select().count(),
            db.IndividualCommand.select().count(),
            _audit_max(),
            sorted(db.Individual.select(db.Individual.number).tuples()),
        )

    def _number_locks(self):
        return db.DATABASE.execute_sql(
            # this worker's database only: parallel workers share the server and its pg_locks
            "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND classid = %s"
            " AND database = (SELECT oid FROM pg_database WHERE datname = current_database())",
            (number_assets._LOCK_NS,),
        ).fetchone()[0]

    def test_the_preview_is_the_save_rolled_back_for_every_case(self):
        """T14: provets expected går att spara; provet lämnar inga rader, lås, cache eller filkopior."""
        if not _USE_POSTGRES:
            self.skipTest("locks need PostgreSQL")
        litter = self._litter(date(2025, 5, 10), 1)
        free = self._kit(litter, "G1-2511", digital_certificate=100001)
        swapped = self._kit(litter, "G1-2512")
        former = self._kit(litter, "G1-2513")
        execute(self.manager, former.id, lambda ctx: [RenameIndividual("G1-2518")])  # 3 is a former place now
        follow = self._kit(litter, "G1-2524")
        cases = [
            (free, {"kind": "place", "position": 5}, "G1-2515"),
            (swapped, {"kind": "place", "position": 5}, "G1-2515"),  # a swap: 5 is free's after the first save
            (free, {"kind": "place", "position": 3}, "G1-2513"),
            (follow, {"kind": "follow", "position": 4}, "G1-2514"),
        ]
        with tempfile.TemporaryDirectory() as folder, mock.patch.dict(os.environ, {"UPLOAD_FOLDER": folder}):
            Path(folder, "kaniner").mkdir()
            for rabbit, body, number in cases:
                Path(folder, "kaniner", f"{self._number(rabbit)}.jpg").write_bytes(b"photo")
                before = self._counts()
                with (
                    mock.patch.object(number_assets.shutil, "copyfile") as copyfile,
                    mock.patch.object(number_assets.s3, "get_s3_client") as s3,
                    mock.patch("blueprints.registration_undo_v2.invalidate_herd_cache") as cache,
                ):
                    plan = self._preview(rabbit, **body)["plan"]
                    self.assertEqual((copyfile.call_count, s3.call_count, cache.call_count), (0, 0, 0), body)
                self.assertEqual(self._counts(), before, body)
                self.assertEqual(self._number_locks(), 0, body)
                with mock.patch.object(number_assets.s3, "get_s3_client"):
                    saved = self._post(rabbit, confirm=True, expected=plan["expected"], reason=REASON, **body)
                self.assertEqual(saved.status_code, 200, (body, saved.get_json()))
                self.assertEqual(self._number(rabbit), number)

    def test_a_certificate_or_a_registration_between_preview_and_save_gives_the_new_plan(self):
        """T10: 409 med den nya planen, ingen kanin ändrad."""
        litter = self._litter(date(2025, 5, 10), 1)
        rabbit = self._kit(litter, "G1-2511")
        plan = self._preview(rabbit, kind="place", position=5)["plan"]
        self.assertEqual(plan["todo"], [])
        db.Individual.update(certificate="SC-7").where(db.Individual.id == rabbit.id).execute()
        stale = self._post(rabbit, kind="place", position=5, confirm=True, expected=plan["expected"], reason=REASON)
        self.assertEqual((stale.status_code, stale.get_json()["title"]), (409, "changed"))
        self.assertIn("Pappersintyg för G1-2511", stale.get_json()["answer"]["plan"]["todo"][0])
        plan = stale.get_json()["answer"]["plan"]
        self._kit(litter, "G1-2515")  # registered meanwhile at the chosen place
        taken = self._post(rabbit, kind="place", position=5, confirm=True, expected=plan["expected"], reason=REASON)
        self.assertEqual(taken.status_code, 409)
        self.assertEqual(taken.get_json()["answer"]["plan"]["sibling"]["number"], "G1-2515")  # now a swap
        self.assertEqual(self._number(rabbit), "G1-2511")


class TestConcurrent(CorrectionTest):
    def test_two_corrections_to_one_place_the_second_gets_409_and_the_new_plan(self):
        """T13: den andra hålls vid låset och får 409 med den nya planen."""
        if not _USE_POSTGRES:
            self.skipTest("locks need PostgreSQL")
        litter = self._litter(date(2025, 5, 10), 1)
        first, second = self._kit(litter, "G1-2511"), self._kit(litter, "G1-2512")
        plans = {kit.id: self._preview(kit, kind="place", position=5)["plan"]["expected"] for kit in (first, second)}
        clients = {first.id: self.manager_client, second.id: self._client("admin")}
        holding, results = threading.Event(), {}
        litters = individual_number_v2.herd_year

        def hold_the_year(*args, **kwargs):
            if threading.current_thread() is ahead and not holding.is_set():
                holding.set()
                self.assertTrue(until(lock_waiter, timeout=10), "the second correction never waited")
            return litters(*args, **kwargs)

        def save(kit):
            if kit is second:
                self.assertTrue(holding.wait(10))
            body = {"kind": "place", "position": 5, "confirm": True, "expected": plans[kit.id], "reason": REASON}
            response = self._post(kit, clients[kit.id], **body)
            return response.status_code, response.get_json()

        ahead = in_thread(results, "first", lambda: save(first))
        with mock.patch.object(individual_number_v2, "herd_year", side_effect=hold_the_year):
            done = run_all(ahead, in_thread(results, "second", lambda: save(second)))
        self.assertTrue(done, "corrections hung")
        self.assertEqual((results["first"][0], results["second"][0]), (200, 409), results)
        self.assertEqual(results["second"][1]["answer"]["plan"]["sibling"]["id"], first.id)
        self.assertEqual((self._number(first), self._number(second)), ("G1-2515", "G1-2512"))


class TestRegistrationAfterCorrection(CorrectionTest):
    def test_the_registration_box_says_the_genebank_corrected_it_within_and_after_the_window(self):
        """T20: "Kaninen är rättad av genbanksansvarig.", också för syskonet."""
        rabbit = self._register()
        sibling = self._second_litter_rabbit(rabbit.breeding)
        self.assertEqual(self._saved(rabbit, kind="place", position=2)["plan"]["sibling"]["id"], sibling.id)
        for age in (0, 8):
            self._age(age)
            for kit in (rabbit, sibling):
                blocked = self._status(kit).get_json()["blocked"]
                self.assertEqual((blocked["title"], blocked["detail"]), ("corrected", CORRECTED), (age, kit.number))
        self.assertTrue(corrected_since(rabbit.id, 0))

    def test_a_rename_without_the_mark_answers_as_today(self):
        rabbit = self._register()
        execute(self.manager, rabbit.id, lambda ctx: [RenameIndividual("G1-2515")])
        self.assertFalse(corrected_since(rabbit.id, 0))
        self.assertEqual(self._status(rabbit).get_json()["blocked"]["title"], "rabbit_changed")


class TestTodo(CorrectionTest):
    def test_the_plan_names_the_certificates_left_to_correct(self):
        """T19, första halvan: kvittot nämner ungarnas intyg."""
        parent_litter = self._litter(date(2024, 5, 10), 1)
        parent = self._kit(parent_litter, "G1-2411", certificate="SC-3", sex="female")
        litter = self._litter(date(2025, 5, 10), 1, mother=parent, father=self.parents[1])
        self._kit(litter, "G1-2511", certificate="SC-4")
        self._kit(litter, "G1-2512")  # no certificate: nothing to correct on it
        todo = self._saved(parent, kind="place", position=3)["plan"]["todo"]
        self.assertEqual(
            todo,
            [
                "Pappersintyg för G1-2411: stryk det som är fel och skriv det rätta bredvid.",
                "G1-2411 har ungarna G1-2511. Deras intyg visar det gamla numret.",
            ],
        )
