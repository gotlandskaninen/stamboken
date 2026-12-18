"""A buyer who is a member without a herd in the rabbit's genebank (#507): a sale into GX1/MX1 with
{"member": id} stores no contact, only herd_tracking.buyer_member. The lookup that finds the member, the history's
view of it, the matrikel reader's swap of a stored contact for the member (D) and the erasure of the member.

Synthetic data only.

isort:skip_file
"""

import json
import os
import threading
import uuid
from datetime import date, timedelta
from unittest import mock

import utils.database as db  # noqa: E402
import utils.herd_tracking as herd_tracking  # noqa: E402
import utils.inbox as inbox  # noqa: E402
import utils.inbox_purge as purge  # noqa: E402
import utils.matrikel as matrikel  # noqa: E402
from utils.herd_tracking import herd_tracking_history  # noqa: E402

from tests.database_test import _USE_POSTGRES  # noqa: E402
from tests.test_buyer_contact import SALE_DATE, BuyerBase  # noqa: E402
from tests.test_inbox_proof_two_rabbits import BUYER, TwoRabbits  # noqa: E402
from tests.test_inbox_purge import NOW  # noqa: E402
from tests.test_purchase_notice import in_thread, lock_waiter, run_all, until  # noqa: E402

LOOKUP = "/api/v2/kopare/medlem"


class MemberBuyer(TwoRabbits):
    def setUp(self):
        super().setUp()
        self.household = db.Membership.create(member_number=5001, membership_status="active")
        self.berit = self.person("Berit", "Exempel")
        self.cecil = self.person("Cecil", "Exempel", role="familjemedlem")

    def person(self, first, last, membership=None, **extra):
        extra = {"role": "huvudmedlem", **extra}
        return db.Member.create(first_name=first, last_name=last, membership=membership or self.household, **extra)

    def sell_to(self, member, herd="GX1", **body):
        return self.sell(herd, buyer={"member": member.id}, **body)

    def sold_row(self, rabbit=None):
        return self.moves(rabbit or self.first)[-1]


class TestMemberAsBuyer(MemberBuyer):
    def test_a_sale_to_gx1_keeps_the_member_and_no_contact_and_sends_no_mail(self):  # 9
        with mock.patch.object(herd_tracking, "queue_buyer_mails") as mails:
            resp = self.sell_to(self.berit)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        row = self.sold_row()
        self.assertEqual((row.buyer_member_id, row.holder_contact_id), (self.berit.id, None))
        self.assertIsNone(row.no_proof_reason)
        self.assertFalse(row.buyer_removed)
        self.assertEqual(db.BuyerContact.select().count(), 0)
        mails.assert_not_called()
        self.assertEqual(self.doc().buyer_member_id, self.berit.id)  # so an erasure of the member finds the photo

    def test_a_member_is_a_buyer_of_gx1_and_mx1_only(self):
        resp = self.sell_to(self.berit, "G2")
        self.assertEqual(resp.status_code, 400, resp.get_json())
        self.assertEqual(self.moves(self.first), [])

    def test_the_object_has_the_member_key_only(self):
        resp = self.sell("GX1", buyer={"member": self.berit.id, "name": "Berit"})
        self.assertEqual(resp.status_code, 400, resp.get_json())
        self.assertEqual(self.sell("GX1", buyer={"member": "x"}).status_code, 400)
        self.assertEqual(self.moves(self.first), [])

    def test_an_unknown_ended_or_inactive_member_is_refused(self):  # 10
        gone = self.person("Dora", "Exempel", end_date=date.today())
        other = db.Membership.create(member_number=5002, membership_status="inactive")
        inactive = self.person("Erik", "Exempel", membership=other)
        for member_id in (999999, gone.id, inactive.id):
            resp = self.sell("GX1", buyer={"member": member_id})
            self.assertEqual(resp.status_code, 400, resp.get_json())
        self.assertEqual(self.moves(self.first), [])

    def test_a_member_with_a_herd_in_the_rabbits_genebank_is_refused_without_its_code(self):  # 10
        db.Herd.update(membership=self.household, is_active=True).where(db.Herd.herd == "G2").execute()
        resp = self.sell_to(self.berit)
        self.assertEqual(resp.status_code, 400, resp.get_json())
        self.assertEqual(
            "Köparen har en besättning i genbanken. Välj den besättningen i stället.", resp.get_json()["detail"]
        )
        self.assertNotIn("G2", resp.get_json()["detail"])
        self.assertEqual(self.moves(self.first), [])

    def test_a_herd_in_the_other_genebank_or_an_inactive_herd_is_fine(self):  # 10
        db.Herd.update(membership=self.household, is_active=True).where(db.Herd.herd == "M3").execute()
        db.Herd.update(membership=self.household, is_active=False).where(db.Herd.herd == "G2").execute()
        resp = self.sell_to(self.berit)
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def test_a_second_rabbit_gets_the_first_ones_member(self):  # "en kanin till"
        self.assertEqual(self.sell_to(self.berit).status_code, 200)
        item = db.InboxItem.get_by_id(self.item.id)  # the item is closed: opened again first
        inbox.change_state(item, self.manager, "tagen")
        inbox.take(item, self.helper, over=True)
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.sold_row(self.second).buyer_member_id, self.berit.id)
        self.assertIsNone(self.sold_row(self.second).holder_contact_id)

    def test_both_rabbits_of_a_proof_go_to_the_member(self):
        resp = self.sell_to(self.berit, second_individual="G1-2112")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        for rabbit in (self.first, self.second):
            self.assertEqual(self.sold_row(rabbit).buyer_member_id, self.berit.id)

    def test_the_queue_says_the_buyer_is_a_member(self):
        self.sell_to(self.berit)
        self.assertEqual(inbox.active_sales(self.first.id)[-1]["buyer"], "member")


class TestSwapContactForMember(MemberBuyer):  # D
    def registered_with_contact(self):
        return self.registered(self.first, "GX1", buyer=BUYER)

    def test_a_genebank_helper_may_not(self):
        self.registered_with_contact()
        resp = self.sell_to(self.berit)  # logged in as the helper
        self.assertEqual(resp.status_code, 403, resp.get_json())
        self.assertEqual(db.BuyerContact.select().count(), 1)
        self.assertIsNone(self.sold_row().buyer_member_id)

    def test_the_manager_swaps_it_and_the_photo_stays(self):
        row = self.registered_with_contact()
        contact_id = row.holder_contact_id
        inbox.take(db.InboxItem.get_by_id(self.item.id), self.manager, over=True)
        self.login("man")
        resp = self.sell_to(self.berit)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        row = db.HerdTracking.get_by_id(row.id)
        self.assertEqual((row.buyer_member_id, row.holder_contact_id, row.buyer_removed), (self.berit.id, None, False))
        self.assertEqual(db.BuyerContact.select().count(), 0)
        doc = self.doc()
        self.assertEqual(doc.herd_tracking_id, row.id)
        self.assertEqual(doc.buyer_member_id, self.berit.id)
        self.assertTrue(os.path.exists(self.stored(doc)))
        log = db.AuditLog.select().where(
            (db.AuditLog.table_name == "buyer_contact") & (db.AuditLog.record_id == str(contact_id))
        )
        self.assertIn("bytt_mot_medlem", [entry.new_data and entry.new_data.get("action") for entry in log])

    def test_a_swap_to_the_member_who_had_the_rabbit_just_before_is_refused(self):  # I4 on the swapped row
        gx1 = db.Herd.get(db.Herd.herd == "GX1")
        self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        later = (date.today() + timedelta(days=1)).isoformat()
        resale = herd_tracking.record_herd_tracking(self.first, gx1, later, "TRANSFER", self.manager, buyer=BUYER)
        with self.assertRaises(herd_tracking.HerdTrackingConflict):
            herd_tracking.attach_buyer(resale, {"member": self.berit.id}, self.manager)
        row = db.HerdTracking.get_by_id(resale.id)
        self.assertEqual((row.buyer_member_id, row.holder_contact_id is None), (None, False))

    def test_the_case_of_507_both_registered_with_contacts_link_and_keep_their_buyer(self):
        first, second = (self.registered(r, "GX1", buyer=BUYER) for r in (self.first, self.second))
        resp = self.sell("GX1", second_individual="G1-2112")  # the one buyer the form sends is not stored again
        self.assertEqual(resp.status_code, 200, resp.get_json())
        doc = self.doc()
        self.assertEqual((doc.herd_tracking_id, doc.second_herd_tracking_id), (first.id, second.id))
        self.assertEqual(db.BuyerContact.select().count(), 2)

    def test_the_case_of_507_the_manager_swaps_both_contacts_for_the_member(self):
        rows = [self.registered(r, "GX1", buyer=BUYER) for r in (self.first, self.second)]
        inbox.take(db.InboxItem.get_by_id(self.item.id), self.manager, over=True)
        self.login("man")
        resp = self.sell_to(self.berit, second_individual="G1-2112")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        for row in rows:
            row = db.HerdTracking.get_by_id(row.id)
            self.assertEqual((row.buyer_member_id, row.holder_contact_id), (self.berit.id, None))
        self.assertEqual(db.BuyerContact.select().count(), 0)
        self.assertTrue(os.path.exists(self.stored(self.doc())))

    def test_a_sale_registered_without_a_buyer_gets_the_member_from_anyone_with_access(self):
        self.registered(self.first, "GX1", no_proof_reason="framgar_inte", buyer={"not_recorded": True})
        row = self.sold_row()
        db.HerdTracking.update(buyer_removed=False).where(db.HerdTracking.id == row.id).execute()
        resp = self.sell_to(self.berit)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.sold_row().buyer_member_id, self.berit.id)


class TestLookup(MemberBuyer):
    def hits(self, resp):
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return resp.get_json()["items"]

    def test_others_need_the_number_and_the_exact_surname_and_see_first_name_and_initial(self):  # 12
        items = self.hits(self.client.get(f"{LOOKUP}?nummer=5001&efternamn=%20exempel%20"))
        self.assertEqual(sorted(i["name"] for i in items), ["Berit E.", "Cecil E."])  # a household: pick one
        self.assertEqual({i["member_id"] for i in items}, {self.berit.id, self.cecil.id})
        for item in items:
            self.assertEqual(set(item), {"member_id", "name", "herds"})

    def test_others_get_no_search_and_a_wrong_surname_is_a_neutral_404(self):  # 12
        self.assertEqual(self.client.get(f"{LOOKUP}?search=berit").status_code, 403)
        miss = self.client.get(f"{LOOKUP}?nummer=5001&efternamn=exem")
        self.assertEqual(miss.status_code, 404)
        self.assertEqual(self.client.get(f"{LOOKUP}?nummer=1&efternamn=exempel").status_code, 404)

    def test_the_lookup_by_number_is_limited_per_hour_for_a_seller_but_not_for_the_queue(self):
        from herdbook import limiter  # pylint: disable=import-outside-toplevel

        limiter.reset()
        limiter.enabled = True
        self.addCleanup(limiter.reset)
        self.addCleanup(setattr, limiter, "enabled", False)
        url = f"{LOOKUP}?nummer=1&efternamn=exempel"
        self.login("owner")  # a seller: neither reads the matrikel nor works the queue
        self.assertEqual([self.client.get(url).status_code for _ in range(30)], [404] * 30)
        self.assertEqual(self.client.get(url).status_code, 429)
        for worker in ("hjalp", "man"):  # a genebank helper enters proofs in bulk; a manager reads the matrikel
            self.login(worker)
            self.assertEqual([self.client.get(url).status_code for _ in range(31)], [404] * 31)

    def test_an_ended_person_or_an_inactive_membership_is_not_found(self):
        db.Member.update(end_date=date.today()).where(db.Member.id == self.cecil.id).execute()
        items = self.hits(self.client.get(f"{LOOKUP}?nummer=5001&efternamn=exempel"))
        self.assertEqual([i["name"] for i in items], ["Berit E."])
        db.Membership.update(membership_status="inactive").where(db.Membership.id == self.household.id).execute()
        self.assertEqual(self.client.get(f"{LOOKUP}?nummer=5001&efternamn=exempel").status_code, 404)

    def test_the_answer_says_which_herd_is_in_the_rabbits_genebank(self):
        db.Herd.update(membership=self.household, is_active=True).where(db.Herd.herd == "G2").execute()
        gotland = self.genebanks[0].id
        (item, *_) = self.hits(self.client.get(f"{LOOKUP}?nummer=5001&efternamn=exempel&genebank={gotland}"))
        self.assertEqual(item["herds"], [{"genebank_id": gotland, "herd": "G2"}])

    def test_a_matrikel_reader_searches_freely_and_gets_full_names(self):  # 12
        self.login("man")
        items = self.hits(self.client.get(f"{LOOKUP}?search=berit"))
        self.assertEqual(len(items), 1)
        self.assertEqual(
            {k: items[0][k] for k in ("member_id", "first_name", "last_name", "member_number")},
            {"member_id": self.berit.id, "first_name": "Berit", "last_name": "Exempel", "member_number": 5001},
        )
        self.assertEqual(len(self.hits(self.client.get(f"{LOOKUP}?nummer=5001&efternamn=exempel"))), 2)

    def test_every_lookup_is_logged_with_the_hits_and_never_the_words(self):
        self.client.get(f"{LOOKUP}?nummer=5001&efternamn=exempel")
        self.login("man")
        self.client.get(f"{LOOKUP}?search=berit")
        logged = list(db.AuditLog.select().where(db.AuditLog.new_data["action"] == "kopare_medlem_uppslag"))
        self.assertEqual(len(logged), 2)
        for entry in logged:
            self.assertIn(self.berit.id, entry.new_data["member_ids"])
            text = json.dumps(entry.new_data).lower()
            self.assertNotIn("berit", text)
            self.assertNotIn("exempel", text)


class TestHistoryAndErasure(MemberBuyer):
    def setUp(self):
        super().setUp()
        self.sell_to(self.berit)
        self.rabbit = db.Individual.get_by_id(self.first.id)

    def buyer_for(self, user):
        rows = herd_tracking_history(self.rabbit, user)["rows"]
        return next(r for r in rows if r["kind"] == "TRANSFER")["buyer"]

    def test_the_matrikel_reader_and_the_members_own_account_see_the_name_others_a_member(self):  # 13
        account = self.user("berit")
        db.Member.update(user=account.id).where(db.Member.id == self.berit.id).execute()
        household = self.user("cecilkonto")
        db.Member.update(user=household.id).where(db.Member.id == self.cecil.id).execute()
        self.assertEqual(self.buyer_for(self.manager), {"member": True, "name": "Berit Exempel"})
        self.assertEqual(self.buyer_for(account), {"member": True, "name": "Berit Exempel"})
        self.assertEqual(self.buyer_for(household), {"member": True, "name": "Berit Exempel"})  # same membership
        self.assertEqual(self.buyer_for(self.helper), {"member": True, "name": None})
        self.assertEqual(self.buyer_for(self.owner), {"member": True, "name": None})

    def test_an_erased_member_leaves_the_sale_as_one_whose_buyer_was_removed(self):
        matrikel.anonymize_person(self.berit, self.admin)
        row = self.sold_row()
        self.assertIsNone(row.buyer_member_id)
        self.assertTrue(row.buyer_removed)
        self.assertIsNone(self.buyer_for(self.manager))


class TestErasureFindsEveryPhotoOfTheSale(MemberBuyer):  # an earlier photo of a sale shows its member too
    def named_later(self, row):
        # a later proof names the member: the sale gets it, the earlier photo keeps no buyer_member of its own
        herd_tracking.attach_buyer(db.HerdTracking.get_by_id(row.id), {"member": self.berit.id}, self.manager)
        self.assertIsNone(self.doc().buyer_member_id)
        self.assertIsNotNone(self.doc().original_path)

    def test_a_photo_linked_while_the_buyer_was_a_contact_goes_with_the_member(self):
        row = self.registered(self.first, "GX1", buyer=BUYER)
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)  # the proof keeps the contact
        self.named_later(row)
        matrikel.anonymize_person(self.berit, self.admin)
        self.assertIsNone(self.doc().original_path)

    def test_a_photo_of_a_sale_linked_without_a_buyer_goes_with_the_member(self):
        row = self.registered(self.first, "GX1", no_proof_reason="framgar_inte", buyer={"not_recorded": True})
        db.HerdTracking.update(buyer_removed=False).where(db.HerdTracking.id == row.id).execute()
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)
        self.named_later(row)
        matrikel.anonymize_person(self.berit, self.admin)
        self.assertIsNone(self.doc().original_path)

    def test_a_photo_of_a_sale_corrected_before_the_member_was_named_goes_with_the_member(self):
        row = self.registered(self.first, "GX1", buyer=BUYER)
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)
        event = {"kind": "TRANSFER", "date": (date.today() - timedelta(days=1)).isoformat(), "herd": "GX1"}
        (new,) = herd_tracking.correct_herd_tracking(self.first, self.manager, None, [row.id], [event], "Fel datum")
        self.named_later(new)  # the corrected sale, which carried the contact, gets the member
        matrikel.anonymize_person(self.berit, self.admin)
        self.assertIsNone(self.doc().original_path)

    def test_a_photo_of_a_sale_whose_date_correction_was_undone_goes_with_the_member(self):
        row = self.registered(self.first, "GX1", buyer=BUYER)
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)
        event = {"kind": "TRANSFER", "date": (date.today() - timedelta(days=1)).isoformat(), "herd": "GX1"}
        op = uuid.uuid4()
        (new,) = herd_tracking.correct_herd_tracking(self.first, self.manager, op, [row.id], [event], "Fel datum")
        self.named_later(new)
        herd_tracking.undo_herd_tracking_operation(op, self.manager, "Ångra rättelsen")
        matrikel.anonymize_person(self.berit, self.admin)
        self.assertIsNone(self.doc().original_path)

    def test_a_photo_of_an_undone_correction_goes_with_a_member_named_after_the_undo(self):
        row = self.registered(self.first, "GX1", buyer=BUYER)
        event = {"kind": "TRANSFER", "date": (date.today() - timedelta(days=1)).isoformat(), "herd": "GX1"}
        op = uuid.uuid4()
        (new,) = herd_tracking.correct_herd_tracking(self.first, self.manager, op, [row.id], [event], "Fel datum")
        db.InboxDocument.update(herd_tracking_id=new.id, individual=self.first).where(
            db.InboxDocument.id == self.doc_id
        ).execute()  # the photo of the corrected sale
        herd_tracking.undo_herd_tracking_operation(op, self.manager, "Ångra rättelsen")
        self.named_later(row)  # the restored sale gets the member
        matrikel.anonymize_person(self.berit, self.admin)
        self.assertIsNone(self.doc().original_path)

    def test_a_photo_of_another_members_sale_that_a_correction_replaced_stays(self):
        dora = self.person("Dora", "Exempel", db.Membership.create(member_number=5003, membership_status="active"))
        row = self.registered(self.first, "GX1", buyer={"member": dora.id})
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)  # the photo of the sale to dora
        event = {"kind": "TRANSFER", "date": (date.today() - timedelta(days=1)).isoformat(), "herd": "GX1"}
        event["buyer"] = {"member": self.berit.id}
        herd_tracking.correct_herd_tracking(self.first, self.manager, None, [row.id], [event], "Rättelse")
        matrikel.anonymize_person(self.berit, self.admin)
        self.assertIsNotNone(self.doc().original_path)

    def test_a_photo_of_another_buyers_sale_stays(self):
        self.registered(self.first, "GX1", buyer=BUYER)
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)
        matrikel.anonymize_person(self.berit, self.admin)
        self.assertIsNotNone(self.doc().original_path)


class TestSaleAndErasureAtOnce(MemberBuyer):  # the sale reads the member under a lock the erasure waits for
    def test_a_member_erased_while_the_sale_is_written_is_not_its_buyer_after_both(self):
        if not _USE_POSTGRES:
            self.skipTest("locks need PostgreSQL")
        checked, erased, results = threading.Event(), threading.Event(), {}
        check, gx1 = herd_tracking.check_member_buyer, db.Herd.get(db.Herd.herd == "GX1")

        def then_the_erasure(*args, **kwargs):
            member = check(*args, **kwargs)
            if threading.current_thread() is sale:
                checked.set()  # the erasure starts now: it waits for the sale, or (unlocked) ends first
                self.assertTrue(until(lambda: lock_waiter() or erased.is_set(), timeout=10))
            return member

        def sell():
            row = herd_tracking.record_herd_tracking(
                self.first.id, gx1, date.today().isoformat(), "TRANSFER", self.manager, buyer={"member": self.berit.id}
            )
            return row.id

        def erase():
            self.assertTrue(checked.wait(10))
            matrikel.anonymize_person(db.Member.get_by_id(self.berit.id), self.admin)
            erased.set()

        sale = in_thread(results, "sale", sell)
        with mock.patch.object(herd_tracking, "check_member_buyer", side_effect=then_the_erasure):
            done = run_all(sale, in_thread(results, "erase", erase))
        self.assertTrue(done, "the sale or the erasure hung")
        self.assertIsInstance(results["sale"], int, results)
        row = db.HerdTracking.get_by_id(results["sale"])
        self.assertEqual((row.buyer_member_id, row.buyer_removed), (None, True))


class TestCorrectionOrProofAndErasureAtOnce(MemberBuyer):  # a member read before an erasure is read again
    def setUp(self):
        super().setUp()
        if not _USE_POSTGRES:
            self.skipTest("locks need PostgreSQL")

    def erase(self):
        return matrikel.anonymize_person(db.Member.get_by_id(self.berit.id), self.admin)

    def test_a_correction_that_carries_a_member_erased_meanwhile_is_a_conflict(self):
        row = self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        read, erased, results = threading.Event(), threading.Event(), {}
        pairs = herd_tracking._outside_pairs  # pylint: disable=protected-access

        def then_the_erasure(*args, **kwargs):
            found = pairs(*args, **kwargs)
            if threading.current_thread() is correction:
                read.set()
                self.assertTrue(until(lambda: lock_waiter() or erased.is_set(), timeout=10))
            return found

        def correct():
            event = {"kind": "TRANSFER", "date": (date.today() - timedelta(days=1)).isoformat(), "herd": "GX1"}
            try:
                herd_tracking.correct_herd_tracking(self.first.id, self.manager, None, [row.id], [event], "Fel datum")
            except herd_tracking.HerdTrackingConflict as exc:
                return str(exc)
            return "skriven"

        def erase():
            self.assertTrue(read.wait(10))
            self.erase()
            erased.set()

        correction = in_thread(results, "correct", correct)
        with mock.patch.object(herd_tracking, "_outside_pairs", side_effect=then_the_erasure):
            done = run_all(correction, in_thread(results, "erase", erase))
        self.assertTrue(done, "the correction or the erasure hung")
        named = db.HerdTracking.select().where(
            (db.HerdTracking.buyer_member == self.berit.id) & db.HerdTracking.voided_at.is_null(True)
        )
        self.assertFalse(named.exists(), results)
        self.assertEqual(results["correct"], herd_tracking.BUYER_GONE)

    def test_a_proof_linked_while_its_member_is_erased_keeps_no_photo(self):
        self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        proven, results = inbox.proven_sale, {}

        def then_the_erasure(*args, **kwargs):
            found = proven(*args, **kwargs)
            if "erase" not in results:  # the erasure ends between the read and the link
                self.assertTrue(run_all(in_thread(results, "erase", self.erase)))
            return found

        with mock.patch.object(inbox, "proven_sale", side_effect=then_the_erasure):
            resp = self.sell("GX1", buyer=None)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertNotIsInstance(results["erase"], str, results)
        doc = self.doc()
        self.assertEqual((doc.buyer_member_id, doc.original_path), (None, None))


class TestTheNightAfterAnErasure(MemberBuyer):  # what was saved in the same moment as an erasure is cleared
    def erased_sale(self):
        row = self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        matrikel.anonymize_person(self.berit, self.admin)
        return db.HerdTracking.get_by_id(row.id)

    def linked(self, row, **document):
        db.InboxDocument.update(herd_tracking_id=row.id, individual=self.first, **document).where(
            db.InboxDocument.id == self.doc_id
        ).execute()

    def test_a_sale_and_a_photo_naming_the_erased_member_are_cleared(self):
        row = self.erased_sale()
        db.HerdTracking.update(buyer_member=self.berit.id, buyer_removed=False).where(
            db.HerdTracking.id == row.id
        ).execute()  # the sale written as the erasure ended names the member again
        self.linked(row, buyer_member=self.berit.id)
        purge.purge_erased_members(NOW)
        row = db.HerdTracking.get_by_id(row.id)
        self.assertEqual((row.buyer_member_id, row.buyer_removed), (None, True))
        self.assertIsNone(self.doc().original_path)

    def test_a_photo_linked_after_the_erasure_to_the_sale_it_removed_goes(self):
        self.linked(self.erased_sale())  # the document names no member: the sale's other rabbit had a contact
        purge.purge_erased_members(NOW)
        self.assertIsNone(self.doc().original_path)

    def test_a_buyer_a_correction_typed_after_the_erasure_goes(self):
        row = self.erased_sale()
        db.HerdTracking.update(buyer_removed=False).where(db.HerdTracking.id == row.id).execute()  # as it was read
        event = {"kind": "TRANSFER", "date": (date.today() - timedelta(days=1)).isoformat(), "herd": "GX1"}
        (new,) = herd_tracking.correct_herd_tracking(
            self.first, self.manager, None, [row.id], [{**event, "buyer": BUYER}], "Fel datum"
        )
        db.HerdTracking.update(buyer_removed=True).where(db.HerdTracking.id == row.id).execute()
        purge.purge_erased_members(NOW)
        new = db.HerdTracking.get_by_id(new.id)
        self.assertEqual((new.holder_contact_id, new.buyer_removed), (None, True))
        self.assertEqual(db.BuyerContact.select().count(), 0)

    def test_a_buyer_from_a_correction_before_the_erasure_stays(self):
        row = self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        event = {"kind": "TRANSFER", "date": (date.today() - timedelta(days=1)).isoformat(), "herd": "GX1"}
        (new,) = herd_tracking.correct_herd_tracking(
            self.first, self.manager, None, [row.id], [{**event, "buyer": BUYER}], "Fel datum"
        )
        matrikel.anonymize_person(self.berit, self.admin)
        purge.purge_erased_members(NOW)
        self.assertIsNotNone(db.HerdTracking.get_by_id(new.id).holder_contact_id)

    def test_a_buyer_from_before_the_erasure_stays_after_a_later_date_correction(self):
        row = self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        event = {"kind": "TRANSFER", "date": (date.today() - timedelta(days=1)).isoformat(), "herd": "GX1"}
        (new,) = herd_tracking.correct_herd_tracking(
            self.first, self.manager, None, [row.id], [{**event, "buyer": BUYER}], "Fel datum"
        )
        matrikel.anonymize_person(self.berit, self.admin)
        event = {**event, "date": (date.today() - timedelta(days=2)).isoformat()}  # the contact goes along
        (later,) = herd_tracking.correct_herd_tracking(self.first, self.manager, None, [new.id], [event], "Fel datum")
        purge.purge_erased_members(NOW)
        self.assertIsNotNone(db.HerdTracking.get_by_id(later.id).holder_contact_id)

    def test_a_photo_linked_to_a_date_correction_after_the_erasure_goes(self):
        row = self.erased_sale()
        event = {"kind": "TRANSFER", "date": (date.today() - timedelta(days=1)).isoformat(), "herd": "GX1"}
        (new,) = herd_tracking.correct_herd_tracking(self.first, self.manager, None, [row.id], [event], "Fel datum")
        other = self.registered(self.second, "GX1", buyer=BUYER)  # the other rabbit keeps its contact
        self.linked(new, second_individual=self.second, second_herd_tracking_id=other.id)
        purge.purge_erased_members(NOW)
        self.assertIsNone(self.doc().original_path)

    def test_nothing_to_clear_is_a_quiet_night(self):
        self.erased_sale()
        self.assertEqual(purge.purge_erased_members(NOW), 0)
        self.assertIsNotNone(self.doc().original_path)  # a photo of no sale of the member stays


class TestMemberFromTheSellDialogAndTheCorrection(BuyerBase):
    """The seller's own sell dialog (the case of #507: the seller registered the sale) and a manager's correction."""

    def setUp(self):
        super().setUp()
        household = db.Membership.create(member_number=5101, membership_status="active")
        self.buyer = db.Member.create(first_name="Berit", last_name="Exempel", membership=household)

    def test_the_seller_sells_to_a_member_and_no_contact_is_stored(self):
        response = self._sell(buyer={"member": self.buyer.id})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        row = self._latest()
        self.assertEqual((row.buyer_member_id, row.holder_contact_id), (self.buyer.id, None))
        self.assertEqual(db.BuyerContact.select().count(), 0)

    def test_a_correction_names_the_member(self):
        event = {"kind": "TRANSFER", "date": SALE_DATE, "herd": "GX1", "buyer": {"member": self.buyer.id}}
        (written,) = herd_tracking.correct_herd_tracking(self.rabbit, self.manager, None, [], [event])
        self.assertEqual((written.buyer_member_id, written.holder_contact_id), (self.buyer.id, None))


class TestSchema(BuyerBase):
    def test_a_fresh_database_has_the_buyer_member_foreign_key_that_nulls(self):
        rows = db.DATABASE.execute_sql(
            "SELECT confdeltype FROM pg_constraint WHERE conname = 'herd_tracking_buyer_member_id_fkey' "
            "AND conrelid = 'herd_tracking'::regclass"
        ).fetchall()
        self.assertEqual(rows, [("n",)])
