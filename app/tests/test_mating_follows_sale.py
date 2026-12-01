"""
#355: a doe's open mating follows her when she is sold within the genebank, and goes back when the sale is undone.
Fewer than 26 days before the sale it moves by itself, 26–38 days the seller answers (dräktig, har fött, ingen kull),
more than 38 days nothing happens. Synthetic herds, rabbits and buyers only.

isort:skip_file
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from unittest import mock

import utils.arsrapport as arsrapport
import utils.data_access as da
import utils.database as db
import utils.inbox as inbox
import utils.sale_proposal as sale_proposal
from utils.herd_tracking import (
    CARRY_MATING,
    CLOSE_MATING,
    MOVED_MATING_NOTE,
    NO_ANSWER,
    NO_LITTER,
    UNDO_REASON,
    HerdTrackingConflict,
    HerdTrackingForbidden,
    correct_herd_tracking,
    mating_refusal,
    undo_herd_tracking_operation,
    void_herd_tracking,
)
from utils.individual_commands import (
    TransferIndividual,
    execute,
    own_recent_commands,
    purge_command_free_text,
)

from tests.arsrapport_fixtures import ArsrapportTest
from tests.ht_helpers import ht_row, make_individual
from tests.inbox_fixtures import InboxTest
from tests.test_herd_tracking_locks import _is_lock, capture_sql

SELLER_NOTES = "Parad med G1-2402, lugn hona"


class MatingTest(InboxTest):
    """The owner of G1 sells the doe G1-2401, mated with G1-2402 in G1, to G2."""

    def setUp(self):
        super().setUp()
        self.g1, self.g2 = self.herds[0], self.herds[1]
        self.today = date.today()
        self.doe = make_individual(self.g1, "G1-2401", date(2024, 1, 1))
        ht_row("BIRTH", individual=self.doe, herd=self.g1, herd_tracking_date=date(2024, 1, 1))
        self.buck = make_individual(self.g1, "G1-2402", date(2024, 1, 1), sex="male")

    def mating(self, days, doe=None, sold=None):
        """The doe's open mating `days` before the sale (today), in G1, with the seller's notes and litter number."""
        return db.Breeding.create(
            mother=doe or self.doe,
            father=self.buck,
            breeding_herd_id=self.g1,
            breed_date=(sold or self.today) - timedelta(days=days),
            breed_notes=SELLER_NOTES,
            litter_number=db.Breeding.select().where(db.Breeding.mother.is_null(False)).count() + 1,  # one a herd-year
        )

    def sell(self, doe=None, herd="G2", user=None, day=None, **fields):
        """A sale on the rabbit page's way (execute with the matings locked); returns the TRANSFER row."""
        doe = doe or self.doe
        transfer = TransferIndividual(herd, (day or self.today).isoformat(), **fields)
        execute(user or self.owner, doe.id, lambda ctx: [transfer], lock_matings=True)
        return self.sale(doe)

    def sale(self, doe=None):
        rows = db.HerdTracking.select().where(
            db.HerdTracking.individual == (doe or self.doe).id, db.HerdTracking.kind == "TRANSFER", db.ht_not_voided()
        )
        return rows.order_by(db.HerdTracking.id.desc()).first()

    def at(self, mating):
        """(herd, breed notes, whether it has a litter number, birth notes) of the mating as stored."""
        stored = db.Breeding.get_by_id(mating.id)
        return stored.breeding_herd_id.herd, stored.breed_notes, stored.litter_number is not None, stored.birth_notes

    def carries(self):
        return list(db.IndividualCommand.select().where(db.IndividualCommand.command == CARRY_MATING))


MOVED = ("G2", MOVED_MATING_NOTE.format(herd="G1"), False, None)
STAYED = ("G1", SELLER_NOTES, True, None)


class TestTheSaleMovesTheMating(MatingTest):
    def test_a_mating_under_26_days_moves_without_a_question(self):
        mating = self.mating(25)
        sale = self.sell()
        self.assertEqual(self.at(mating), MOVED)
        (carry,) = self.carries()
        self.assertEqual(
            carry.before,
            {
                "breeding": mating.id,
                "breeding_herd": self.g1.id,
                "breed_notes": SELLER_NOTES,
                "litter_number": mating.litter_number,
            },
        )
        moved = {"breeding": mating.id, "breeding_herd": self.g2.id, "sale_row": sale.id, "answer": None}
        self.assertEqual(carry.after, moved)  # moved without a question

    def test_26_to_38_days_the_seller_answers(self):
        cases = {None: STAYED, "draktig": MOVED, "ingen_kull": ("G1", SELLER_NOTES, True, NO_LITTER)}
        for number, (answer, expected) in enumerate(cases.items()):
            with self.subTest(answer=answer):
                doe = make_individual(self.g1, f"G1-250{number}", date(2024, 1, 1))
                mating = self.mating(26 + 6 * number, doe=doe)  # 26, 32 and 38 days
                self.assertEqual(self.sell(doe, mating=answer).herd.herd, "G2")
                self.assertEqual(self.at(mating), expected)

    def test_har_fott_stops_the_sale(self):
        mating = self.mating(30)
        with self.assertRaises(HerdTrackingConflict) as raised:
            self.sell(mating="har_fott")
        self.assertEqual(raised.exception.detail, mating_refusal(mating, "har_fott", self.today))
        self.assertIn("högst 4 dagar gamla", raised.exception.detail)  # born 26 days after the mating at the earliest
        self.assertIsNone(self.sale())
        self.assertEqual(self.at(mating), STAYED)

    def test_older_matings_and_sales_out_of_the_genebank_move_nothing(self):
        old, recent = self.mating(39), self.mating(10)
        self.sell(mating="draktig")
        self.assertEqual((self.at(old), self.at(recent)), (STAYED, MOVED))  # only the one within 38 days
        db.Herd.create(genebank=self.genebanks[0], herd="GX1")
        other = make_individual(self.g1, "G1-2403", date(2024, 1, 1))
        outside = self.mating(10, doe=other)
        self.sell(other, herd="GX1", legacy=True)
        self.assertEqual(self.at(outside), STAYED)
        third = make_individual(self.g1, "G1-2404", date(2024, 1, 1))
        corrected = self.mating(10, doe=third)
        self.sell(third, herd="M3", user=self.admin, reason="Fel genbank")  # an admin's correction
        self.assertEqual(self.at(corrected), STAYED)

    def test_sold_on_the_note_names_the_herd_she_was_mated_in(self):
        mating = self.mating(10)
        self.sell()
        db.Herd.create(genebank=self.genebanks[0], herd="G3")
        self.sell(herd="G3", user=self.manager)
        self.assertEqual(self.at(mating), ("G3", MOVED_MATING_NOTE.format(herd="G1"), False, None))

    def test_two_open_matings_the_one_nearest_31_days_moves(self):
        early, near = self.mating(36), self.mating(30)
        self.sell(mating="draktig")
        self.assertEqual((self.at(early), self.at(near)), (STAYED, MOVED))

    def test_a_month_without_its_day_is_asked_about(self):
        made_up = date(2026, 11, 20)  # the report's made-up day: the month's last, or the day it was sent
        mating = self.mating(5, sold=made_up)
        self.sell(whole_month=True, day=made_up)
        self.assertEqual(self.at(mating), STAYED)  # no answer: a question it was, not a move
        other = make_individual(self.g1, "G1-2405", date(2024, 1, 1))
        asked = self.mating(5, doe=other, sold=made_up)
        self.sell(other, whole_month=True, mating="draktig", day=made_up)
        self.assertEqual(self.at(asked), MOVED)

    def test_without_the_mating_lock_nothing_moves(self):
        """The certificate routes lock the rabbit before execute: no Breeding lock may follow it."""
        mating = self.mating(10)
        execute(self.owner, self.doe.id, lambda ctx: [TransferIndividual("G2", self.today.isoformat())])
        self.assertEqual(self.at(mating), STAYED)
        other = make_individual(self.g1, "G1-2406", date(2024, 1, 1))
        moved = self.mating(10, doe=other)
        self.sell(other)
        self.assertEqual(self.at(moved), MOVED)

    def test_the_command_log_keeps_the_notes_from_its_reader_and_purges_them(self):
        self.mating(10)
        self.sell()
        self.assertEqual([c["command"] for c in own_recent_commands(self.owner, self.doe.id)], ["TransferIndividual"])
        (carry,) = self.carries()
        purge_command_free_text(datetime.now(timezone.utc) + timedelta(days=400))
        carry = db.IndividualCommand.get_by_id(carry.id)
        self.assertNotIn("breed_notes", carry.before)
        self.assertIsNotNone(carry.redacted_at)


class TestTheApi(MatingTest):
    def patch(self, **body):
        return self.client.patch(
            f"/api/individual/{self.doe.number}", json={"herd": "G2", "selling_date": self.today.isoformat(), **body}
        )

    def test_the_rabbit_page_reads_the_matings_and_sends_the_answer(self):
        mating = self.mating(30)
        self.login("owner")
        page = self.client.get(f"/api/v2/individual/{self.doe.number}").get_json()
        self.assertEqual(page["oppna_parningar"], [mating.breed_date.isoformat()])
        self.assertEqual(self.patch(draktig="nej").status_code, 400)
        refused = self.patch(draktig="har_fott")
        self.assertEqual(refused.status_code, 409, refused.get_json())
        self.assertEqual(refused.get_json()["detail"], mating_refusal(mating, "har_fott", self.today))
        sold = self.patch(draktig="draktig")
        self.assertEqual(sold.status_code, 200, sold.get_json())
        self.assertEqual(self.at(mating), MOVED)

    def test_update_individual_moves_a_mating_only_when_its_caller_locks_the_matings(self):
        """Only the two PATCH routes ask for it: a certificate route holds the rabbit before update_individual."""
        mating = self.mating(10)
        form = {"id": self.doe.id, "number": self.doe.number, "herd": "G2", "selling_date": self.today.isoformat()}
        self.assertEqual(da.update_individual(dict(form), self.owner.uuid)["status"], "success")
        self.assertEqual(self.at(mating), STAYED)
        other = make_individual(self.g1, "G1-2408", date(2024, 1, 1))
        moved = self.mating(10, doe=other)
        form = {**form, "id": other.id, "number": other.number}
        self.assertEqual(da.update_individual(form, self.owner.uuid, lock_matings=True)["status"], "success")
        self.assertEqual(self.at(moved), MOVED)

    def test_the_old_apps_sale_moves_only_without_a_question(self):
        recent = self.mating(20)
        other = make_individual(self.g1, "G1-2407", date(2024, 1, 1))
        ht_row("BIRTH", individual=other, herd=self.g1, herd_tracking_date=date(2024, 1, 1))
        asked = self.mating(30, doe=other)
        self.login("owner")
        for doe in (self.doe, other):
            form = {"id": doe.id, "number": doe.number, "herd": "G2", "selling_date": self.today.isoformat()}
            response = self.client.patch("/api/individual", json=form)
            self.assertEqual(response.get_json()["status"], "success", response.get_json())
        self.assertEqual((self.at(recent), self.at(asked)), (MOVED, STAYED))


class TestTheUndoMovesItBack(MatingTest):
    def test_the_sellers_undo_moves_it_back_with_the_notes(self):
        mating = self.mating(10)
        sale = self.sell()
        void_herd_tracking(sale.id, self.owner, UNDO_REASON, typed=False)
        self.assertEqual(self.at(mating), ("G1", SELLER_NOTES, False, None))  # the birth gives a new litter number
        forward, back = sorted(self.carries(), key=lambda c: c.id)
        self.assertEqual((back.undoes, back.after["breeding_herd"]), (forward.operation_id, self.g1.id))

    def test_the_seller_gets_back_only_their_own_notes(self):
        mating = self.mating(10)
        sale = self.sell()
        db.Breeding.update(breed_notes="Köparens anteckning").where(db.Breeding.id == mating.id).execute()
        void_herd_tracking(sale.id, self.owner, UNDO_REASON, typed=False)
        self.assertEqual(self.at(mating)[:2], ("G1", SELLER_NOTES))  # the buyer's text stays in audit_log

    def test_a_birth_at_the_buyers_still_stops_the_undo(self):
        mating = self.mating(30)
        sale = self.sell(mating="draktig")
        db.Breeding.update(birth_date=self.today).where(db.Breeding.id == mating.id).execute()
        with self.assertRaisesRegex(HerdTrackingForbidden, "parning eller kull registrerad efter"):
            void_herd_tracking(sale.id, self.owner, UNDO_REASON, typed=False)
        self.assertEqual(self.at(mating)[0], "G2")

    def test_the_managers_undo_moves_it_back_and_the_redo_moves_it_again(self):
        mating = self.mating(10)
        sale = self.sell()
        undone = undo_herd_tracking_operation(sale.operation_id, self.manager, "Fel köpare")
        self.assertEqual(self.at(mating), ("G1", SELLER_NOTES, False, None))
        undo_herd_tracking_operation(undone["undo_operation_id"], self.manager, "Rätt köpare ändå")
        self.assertEqual(self.at(mating), MOVED)

    def test_a_correction_that_voids_the_sale_moves_it_back(self):
        mating = self.mating(10)
        sale = self.sell()
        correct_herd_tracking(self.doe, self.manager, uuid.uuid4(), [sale.id], [], reason="Såldes aldrig")
        self.assertEqual(self.at(mating)[:2], ("G1", SELLER_NOTES))

    def test_two_sales_corrected_away_together_leave_it_with_the_first_seller(self):
        mating = self.mating(10)
        first = self.sell()
        db.Herd.create(genebank=self.genebanks[0], herd="G3")
        second = self.sell(herd="G3", user=self.manager)
        op = uuid.uuid4()
        correct_herd_tracking(self.doe, self.manager, op, [first.id, second.id], [], reason="Såldes aldrig")
        self.assertEqual(self.at(mating), ("G1", SELLER_NOTES, False, None))
        undo_herd_tracking_operation(op, self.manager, "Såldes ändå")  # both sales back, oldest first
        self.assertEqual(self.at(mating), ("G3", MOVED_MATING_NOTE.format(herd="G1"), False, None))

    def test_a_correction_that_writes_the_sale_again_keeps_it_with_the_buyer(self):
        mating = self.mating(10)
        sale = self.sell()
        event = {"kind": "TRANSFER", "date": (self.today - timedelta(days=1)).isoformat(), "herd": "G2"}
        correct_herd_tracking(self.doe, self.manager, uuid.uuid4(), [sale.id], [event], reason="Fel datum")
        self.assertEqual(self.at(mating), MOVED)

    def test_ingen_kull_is_logged_and_opened_again_by_the_undo(self):
        mating = self.mating(30)
        sale = self.sell(mating="ingen_kull")
        (closed,) = db.IndividualCommand.select().where(db.IndividualCommand.command == CLOSE_MATING)
        self.assertEqual(closed.before, {"breeding": mating.id, "birth_notes": None})
        self.assertEqual((closed.after["sale_row"], closed.after["answer"]), (sale.id, "ingen_kull"))
        undone = undo_herd_tracking_operation(sale.operation_id, self.manager, "Fel köpare")
        self.assertEqual(self.at(mating), STAYED)  # open again at the seller's
        undo_herd_tracking_operation(undone["undo_operation_id"], self.manager, "Rätt köpare ändå")
        self.assertEqual(self.at(mating), ("G1", SELLER_NOTES, True, NO_LITTER))
        void_herd_tracking(sale.id, self.owner, UNDO_REASON, typed=False)  # the seller's own Ångra
        self.assertEqual(self.at(mating), STAYED)

    def test_a_correction_judges_the_sale_by_its_new_date(self):
        """A sale 9 days after the mating, corrected to 39: the mating goes back and stays, as for any sale then."""
        mated = self.today - timedelta(days=45)
        mating = self.mating(45)
        sale = self.sell(day=mated + timedelta(days=9))
        self.assertEqual(self.at(mating), MOVED)
        event = {"kind": "TRANSFER", "date": (mated + timedelta(days=39)).isoformat(), "herd": "G2"}
        correct_herd_tracking(self.doe, self.manager, uuid.uuid4(), [sale.id], [event], reason="Fel datum")
        self.assertEqual(self.at(mating), STAYED[:2] + (False, None))

    def test_a_correction_keeps_the_answer_for_the_same_mating_while_it_still_asks(self):
        mating = self.mating(32)
        sale = self.sell(mating="draktig")
        event = {"kind": "TRANSFER", "date": (self.today - timedelta(days=1)).isoformat(), "herd": "G2"}  # 31 days
        correct_herd_tracking(self.doe, self.manager, uuid.uuid4(), [sale.id], [event], reason="Fel datum")
        self.assertEqual(self.at(mating), MOVED)

    def test_two_sales_rewritten_together_take_it_along_in_order(self):
        mating = self.mating(10)
        first = self.sell(day=self.today - timedelta(days=5))
        db.Herd.create(genebank=self.genebanks[0], herd="G3")
        second = self.sell(herd="G3", user=self.manager, day=self.today - timedelta(days=2))
        events = [
            {"kind": "TRANSFER", "date": (self.today - timedelta(days=4)).isoformat(), "herd": "G2"},
            {"kind": "TRANSFER", "date": (self.today - timedelta(days=1)).isoformat(), "herd": "G3"},
        ]
        correct_herd_tracking(self.doe, self.manager, uuid.uuid4(), [first.id, second.id], events, reason="Datum")
        self.assertEqual(self.at(mating), ("G3", MOVED_MATING_NOTE.format(herd="G1"), False, None))

    def test_ingen_kull_holds_no_gestation(self):
        closed, open_ = self.mating(32), self.mating(32, doe=make_individual(self.g1, "G1-2409", date(2024, 1, 1)))
        db.Breeding.update(birth_notes=NO_LITTER).where(db.Breeding.id == closed.id).execute()
        for mating, errors in ((closed, []), (open_, ["Honan är redan dräktig under detta datum"])):
            with self.subTest(closed=mating == closed):
                found, _ = da.validate_breeding_dates(breed_date=self.today, mother=mating.mother, father=self.buck)
                self.assertEqual(found, errors)

    def test_the_undo_locks_the_mating_before_the_doe(self):
        mating = self.mating(10)
        sale = self.sell()
        with capture_sql() as statements:
            void_herd_tracking(sale.id, self.owner, UNDO_REASON, typed=False)
        self.assert_lock_order(statements, mating)

    def test_the_sale_locks_the_mating_before_the_doe(self):
        mating = self.mating(10)
        self.login("owner")
        with capture_sql() as statements:
            response = self.client.patch(
                f"/api/individual/{self.doe.number}", json={"herd": "G2", "selling_date": self.today.isoformat()}
            )
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assert_lock_order(statements, mating)

    def assert_lock_order(self, statements, mating):
        """
        The doe's litter lock, then her mating with the Breeding rows, then the rabbit; after the rabbit only Breeding
        rows already held are locked again (execute's own lock, free).
        """
        advisory = next(i for i, (sql, _) in enumerate(statements) if "pg_advisory_xact_lock" in sql)
        locks = [(i, sql, params) for i, (sql, params) in enumerate(statements) if _is_lock(sql)]
        first_rabbit = next(i for i, sql, _ in locks if 'FROM "individual"' in sql)
        breedings = [(i, set(params)) for i, sql, params in locks if 'FROM "breeding"' in sql]
        held = set().union(*(ids for i, ids in breedings if i < first_rabbit))
        self.assertIn(mating.id, held)
        self.assertLess(advisory, first_rabbit)
        self.assertFalse([ids for i, ids in breedings if i > first_rabbit and not ids <= held])


class TestTheInbox(MatingTest):
    def test_the_sale_panel_reads_the_matings_and_the_paper_answers(self):
        db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför genbanken")
        mating = self.mating(30)
        item = self.item()
        inbox.take(item, self.helper, over=False)
        document = item.documents.get()
        self.login("hjalp")
        read = self.client.get(f"/api/v2/inkorg/{item.id}/kanin/{self.doe.number}/forsaljningar").get_json()
        self.assertEqual(read["oppna_parningar"], [mating.breed_date.isoformat()])
        path = f"/{item.id}/dokument/{document.id}/overlat"
        body = {"individual": self.doe.number, "herd": "G2", "date": self.today.isoformat()}
        self.assertEqual(self.post(path, **body, draktig="kanske").status_code, 400)
        response = self.post(path, **body, draktig="draktig")
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self.at(mating), MOVED)


SOLD_ON = date(2025, 10, 10)


class TestTheReport(ArsrapportTest):
    def setUp(self):
        super().setUp()
        self.at(date(2026, 1, 10))
        self.round_ = self.round(2025)
        self.h = db.Herd.create(genebank=self.gotland, herd="G9001", is_active=True)
        db.Herd.create(genebank=self.gotland, herd="G9002", is_active=True)
        self.owner.add_role("owner", self.h.id)
        self.main_member(self.h, "g9001@example.invalid")
        self.doe, self.buck = self.rabbits(self.h, 2)
        self.login("owner")

    def mating(self, days, doe=None):
        return db.Breeding.create(
            mother=doe or self.doe,
            father=self.buck,
            breeding_herd_id=self.h,
            breed_date=SOLD_ON - timedelta(days=days),
            breed_notes=SELLER_NOTES,
        )

    def herd_of(self, mating):
        return db.Breeding.get_by_id(mating.id).breeding_herd_id.herd

    @staticmethod
    def dialog(dag=10, **answer):
        """The sale dialog's sale of October 2025 to G9002, with the seller's answer."""
        return {"till": "G9002", "ar": 2025, "manad": 10, "dag": dag, "kopare": None, **answer}

    def skicka(self, dag=10, revision=None, **answer):
        """Skicka with the doe sold as the dialog gives it, the buck still there."""
        entries = (
            (str(self.doe.id), {**self.sald(self.doe, "G9002", 2025, 10)[1], "sald": self.dialog(dag, **answer)}),
        )
        return self.body(*entries, self.kvar(self.buck, vikt=3), revision=revision)

    def test_the_sale_dialog_reads_the_matings_and_registers_the_answer(self):
        mating = self.mating(30)
        page = self.api("GET", "/besattning/G9001/2025").get_json()
        (row,) = [r for r in page["rabbits"] if r["id"] == self.doe.id]
        self.assertEqual(row["oppna_parningar"], [mating.breed_date.isoformat()])
        path = "/besattning/G9001/2025/forsaljning"
        refused = self.api("POST", path, individual_id=self.doe.id, sald=self.dialog(draktig="har_fott"))
        self.assertEqual(refused.status_code, 422, refused.get_json())
        self.assertEqual(refused.get_json()["refusals"][0]["message"], mating_refusal(mating, "har_fott", SOLD_ON))
        self.assertEqual(
            self.api("POST", path, individual_id=self.doe.id, sald=self.dialog(draktig="ja")).status_code, 400
        )
        sold = self.api("POST", path, individual_id=self.doe.id, sald=self.dialog(draktig="draktig"))
        self.assertEqual(sold.status_code, 200, sold.get_json())
        self.assertEqual(self.herd_of(mating), "G9002")
        sale = db.HerdTracking.get(db.HerdTracking.individual == self.doe.id, db.HerdTracking.kind == "TRANSFER")
        undone = self.api("POST", f"/besattning/G9001/2025/forsaljning/{sale.id}/angra", operation_id=str(uuid.uuid4()))
        self.assertEqual(undone.status_code, 200, undone.get_json())
        self.assertEqual(self.herd_of(mating), "G9001")

    def test_skicka_refuses_har_fott_and_moves_on_draktig(self):
        mating = self.mating(30)
        dry = self.api("POST", "/besattning/G9001/2025/torrkorning", **self.skicka(draktig="har_fott")).get_json()
        self.assertEqual(dry["refusals"][0]["message"], mating_refusal(mating, "har_fott", SOLD_ON))
        refused = self.api("POST", "/besattning/G9001/2025/skicka", **self.skicka(draktig="har_fott"))
        self.assertEqual(refused.status_code, 422, refused.get_json())
        self.assertEqual(refused.get_json()["refusals"][0]["message"], mating_refusal(mating, "har_fott", SOLD_ON))
        sent = self.api("POST", "/besattning/G9001/2025/skicka", **self.skicka(draktig="draktig"))
        self.assertEqual(sent.status_code, 200, sent.get_json())
        self.assertEqual(self.herd_of(mating), "G9002")
        withdrawn = self.api("POST", "/besattning/G9001/2025/dra-tillbaka", revision=1, reason=None)
        self.assertEqual(withdrawn.status_code, 200, withdrawn.get_json())
        self.assertEqual(self.herd_of(mating), "G9001")  # Dra tillbaka voids the sale, and the mating goes back

    def test_andra_with_a_new_buyer_keeps_the_mating_with_the_sale(self):
        mating = self.mating(30)
        db.Herd.create(genebank=self.gotland, herd="G9003", is_active=True)
        self.assertEqual(
            self.api("POST", "/besattning/G9001/2025/skicka", **self.skicka(draktig="draktig")).status_code, 200
        )
        page = self.api("GET", "/besattning/G9001/2025").get_json()
        (row,) = [r for r in page["rabbits"] if r["id"] == self.doe.id]
        self.assertEqual(row["oppna_parningar"], [mating.breed_date.isoformat()])  # the one Ändra hands back
        body = self.skicka(revision=1)  # a new buyer, the answer not sent again
        body["rabbits"][str(self.doe.id)]["sald"]["till"] = "G9003"
        changed = self.api("POST", "/besattning/G9001/2025/skicka", **body)
        self.assertEqual(changed.status_code, 200, changed.get_json())
        self.assertEqual(self.herd_of(mating), "G9003")

    def test_andra_of_the_answer_alone_takes_effect(self):
        mating = self.mating(30)
        self.assertEqual(
            self.api("POST", "/besattning/G9001/2025/skicka", **self.skicka(draktig="draktig")).status_code, 200
        )
        changed = self.api("POST", "/besattning/G9001/2025/skicka", **self.skicka(draktig="ingen_kull", revision=1))
        self.assertEqual(changed.status_code, 200, changed.get_json())
        stored = db.Breeding.get_by_id(mating.id)
        self.assertEqual((stored.breeding_herd_id.herd, stored.birth_notes), ("G9001", NO_LITTER))

    def test_andra_of_the_day_keeps_ingen_kull(self):
        mating = self.mating(30)
        self.assertEqual(
            self.api("POST", "/besattning/G9001/2025/skicka", **self.skicka(draktig="ingen_kull")).status_code, 200
        )
        page = self.api("GET", "/besattning/G9001/2025").get_json()
        (row,) = [r for r in page["rabbits"] if r["id"] == self.doe.id]
        self.assertEqual(row["oppna_parningar"], [mating.breed_date.isoformat()])  # the dialog asks again
        changed = self.api("POST", "/besattning/G9001/2025/skicka", **self.skicka(dag=11, revision=1))  # 31 days
        self.assertEqual(changed.status_code, 200, changed.get_json())
        stored = db.Breeding.get_by_id(mating.id)
        self.assertEqual((stored.breeding_herd_id.herd, stored.birth_notes), ("G9001", NO_LITTER))

    def test_inget_svar_takes_the_mating_back(self):
        mating = self.mating(30)
        db.Herd.create(genebank=self.gotland, herd="G9003", is_active=True)
        self.assertEqual(
            self.api("POST", "/besattning/G9001/2025/skicka", **self.skicka(draktig="draktig")).status_code, 200
        )
        changed = self.api("POST", "/besattning/G9001/2025/skicka", **self.skicka(draktig=NO_ANSWER, revision=1))
        self.assertEqual(changed.status_code, 200, changed.get_json())
        self.assertEqual(self.herd_of(mating), "G9001")  # the same buyer and day: the answer alone rewrites it
        body = self.skicka(draktig="draktig", revision=2)
        self.assertEqual(self.api("POST", "/besattning/G9001/2025/skicka", **body).status_code, 200)
        self.assertEqual(self.herd_of(mating), "G9002")
        body = self.skicka(draktig=NO_ANSWER, revision=3)
        body["rabbits"][str(self.doe.id)]["sald"]["till"] = "G9003"
        self.assertEqual(self.api("POST", "/besattning/G9001/2025/skicka", **body).status_code, 200)
        self.assertEqual(self.herd_of(mating), "G9001")  # a new buyer does not take the earlier yes

    def test_a_conflict_on_the_matings_is_a_409(self):
        self.mating(10)
        self.assertEqual(
            self.api(
                "POST", "/besattning/G9001/2025/forsaljning", individual_id=self.doe.id, sald=self.dialog()
            ).status_code,
            200,
        )
        sale = db.HerdTracking.get(db.HerdTracking.individual == self.doe.id, db.HerdTracking.kind == "TRANSFER")
        with mock.patch.object(
            arsrapport,
            "require_same_matings",
            side_effect=HerdTrackingConflict("Kaninen ändrades samtidigt. Försök igen."),
        ):
            undone = self.api(
                "POST", f"/besattning/G9001/2025/forsaljning/{sale.id}/angra", operation_id=str(uuid.uuid4())
            )
        self.assertEqual(undone.status_code, 409, undone.get_json())

    def test_a_conflict_on_the_matings_when_a_proposal_is_decided_is_a_409(self):
        self.link_submit(self.h, self.skicka(draktig="draktig"))
        proposal = db.SaleProposal.get(db.SaleProposal.individual == self.doe.id)
        manager = self.user("mgr", ("manager", self.gotland.id))
        conflict = HerdTrackingConflict("Kaninen ändrades samtidigt. Försök igen.")
        with mock.patch.object(sale_proposal, "lock_individual_for_edit", side_effect=conflict):
            with self.assertRaises(arsrapport.ArsrapportError) as raised:
                sale_proposal.approve(proposal, manager, now=datetime(2026, 1, 10, 12, tzinfo=timezone.utc))
        self.assertEqual(raised.exception.status, 409)

    def test_a_month_without_its_day_asks_and_a_proposal_takes_the_answer(self):
        mating = self.mating(-15)  # mated in the sale's month: its day is unknown, so the seller was asked
        self.link_submit(self.h, self.skicka(dag=None, draktig="draktig"))
        self.assertEqual(self.herd_of(mating), "G9001")  # a proposal writes nothing yet
        proposal = db.SaleProposal.get(db.SaleProposal.individual == self.doe.id)
        manager = self.user("mgr", ("manager", self.gotland.id))
        sale_proposal.approve(proposal, manager, now=datetime(2026, 1, 10, 12, tzinfo=timezone.utc))
        self.assertEqual(self.herd_of(mating), "G9002")
