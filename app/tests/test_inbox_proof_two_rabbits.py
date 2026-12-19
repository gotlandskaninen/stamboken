"""A sales proof (bevis) shows up to two rabbits with one buyer and one date (#507): …/overlat with second_individual,
"En kanin till" on a done proof, and what reads the second place (purge, erasure).

Synthetic data only.

isort:skip_file
"""

from datetime import date, timedelta
from unittest import mock

import utils.database as db  # noqa: E402
import utils.herd_tracking as herd_tracking  # noqa: E402
import utils.inbox as inbox  # noqa: E402
import utils.inbox_purge as purge  # noqa: E402
from utils.herd_tracking import record_herd_tracking, void_herd_tracking  # noqa: E402

from tests.test_inbox_erasure import ErasureTest  # noqa: E402
from tests.test_inbox_purge import NOW  # noqa: E402

TODAY = date.today().isoformat()
BUYER = {"name": "Köpare Test", "town": "Visby", "postal_address": "Väg 1"}


NO_GUESS = "Den första kaninens köpare finns inte i Stamboken."


class TwoRabbits(ErasureTest):
    """The helper has a taken item whose one document is typed as a proof; G1-2111 and G1-2112 are the rabbits."""

    def setUp(self):
        super().setUp()
        self.gx1 = db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför genbanken")
        self.item, document = self.uploaded()
        self.client.patch(f"/api/v2/inkorg/{self.item.id}/dokument/{document.id}", json={"doc_type": "bevis"})
        self.doc_id = document.id
        db.Individual.update(certificate="14").where(db.Individual.number == "G1-2112").execute()  # sellable to a herd
        self.first, self.second = (db.Individual.get(db.Individual.number == n) for n in ("G1-2111", "G1-2112"))

    def sell(self, herd="G2", **body):
        body = {"individual": "G1-2111", "herd": herd, "date": TODAY, **body}
        if herd == "GX1":
            body.setdefault("buyer", BUYER)
        return self.post(f"/{self.item.id}/dokument/{self.doc_id}/overlat", **body)

    def doc(self):
        return db.InboxDocument.get_by_id(self.doc_id)

    def moves(self, rabbit):
        return list(
            db.HerdTracking.select().where(
                (db.HerdTracking.individual == rabbit.id) & (db.HerdTracking.kind == "TRANSFER")
            )
        )

    def state(self):
        return db.InboxItem.get_by_id(self.item.id).state

    def registered(self, rabbit, herd="G2", **extra):
        return record_herd_tracking(rabbit, db.Herd.get(db.Herd.herd == herd), TODAY, "TRANSFER", self.manager, **extra)

    def two_done(self, herd="G2"):
        resp = self.sell(herd, second_individual="G1-2112")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return self.doc()

    def klar_notices(self):
        return db.Notice.select().where((db.Notice.item == self.item.id) & (db.Notice.kind == "klar")).count()


class TestTwoRabbitsOnOneProof(TwoRabbits):
    def test_both_already_registered_are_linked_and_the_proof_is_done(self):  # 1
        one, two = self.registered(self.first), self.registered(self.second)
        resp = self.sell(second_individual="G1-2112")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        doc = self.doc()
        self.assertEqual((doc.herd_tracking_id, doc.second_herd_tracking_id), (one.id, two.id))
        self.assertEqual((doc.individual_id, doc.second_individual_id), (self.first.id, self.second.id))
        self.assertIsNotNone(doc.done_at)
        self.assertEqual((len(self.moves(self.first)), len(self.moves(self.second))), (1, 1))  # nothing written again
        self.assertEqual(self.state(), "klar")
        self.assertEqual(resp.get_json()["document"]["second_individual"], "G1-2112")
        self.assertEqual(resp.get_json()["document"]["second_herd_tracking_id"], two.id)

    def test_neither_registered_are_both_registered_in_one_go(self):  # 2
        doc = self.two_done()
        for rabbit, link in ((self.first, doc.herd_tracking_id), (self.second, doc.second_herd_tracking_id)):
            (move,) = self.moves(rabbit)
            self.assertEqual((move.id, move.herd.herd, str(move.herd_tracking_date)), (link, "G2", TODAY))
        self.assertEqual(self.state(), "klar")
        self.assertEqual(self.klar_notices(), 1)

    def test_one_of_each(self):  # 3
        two = self.registered(self.second)
        resp = self.sell(second_individual="G1-2112")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        doc = self.doc()
        self.assertEqual(doc.second_herd_tracking_id, two.id)
        self.assertEqual(len(self.moves(self.first)), 1)
        self.assertEqual(len(self.moves(self.second)), 1)

    def test_a_done_proof_tells_its_first_sale_so_that_one_more_rabbit_can_follow(self):
        self.assertIsNone(inbox.documents_json([self.doc()])[0]["first_sale"])
        resp = self.sell()
        self.assertEqual(resp.get_json()["document"]["first_sale"], {"herd": "G2", "date": TODAY})

    def test_a_proof_with_one_rabbit_is_done_as_before(self):  # 4
        resp = self.sell()
        self.assertEqual(resp.status_code, 200, resp.get_json())
        doc = self.doc()
        self.assertEqual((doc.second_individual_id, doc.second_herd_tracking_id), (None, None))
        self.assertIsNone(resp.get_json()["document"]["second_individual"])
        self.assertEqual(self.state(), "klar")

    def test_both_to_a_buyer_outside_get_their_own_contact_from_the_one_buyer(self):
        doc = self.two_done("GX1")
        contacts = {
            db.HerdTracking.get_by_id(i).holder_contact_id for i in (doc.herd_tracking_id, doc.second_herd_tracking_id)
        }
        self.assertEqual(len(contacts), 2)
        self.assertEqual({c.name for c in db.BuyerContact.select()}, {"Köpare Test"})

    def test_the_other_genebanks_rabbit_refuses_and_nothing_is_saved_for_the_first(self):  # 5
        resp = self.sell(second_individual="M3-2111")
        self.assertGreaterEqual(resp.status_code, 400)
        self.assertEqual(self.moves(self.first), [])
        doc = self.doc()
        self.assertEqual((doc.herd_tracking_id, doc.second_herd_tracking_id, doc.done_at), (None, None, None))

    def test_two_sales_the_same_day_for_the_second_refuse_everything(self):  # 5
        self.registered(self.second, "GX1", buyer=BUYER)
        self.registered(self.second, "GX1", buyer={**BUYER, "name": "Annan Köpare"})  # resold that day
        resp = self.sell("GX1", second_individual="G1-2112")
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertEqual(self.moves(self.first), [])
        self.assertIsNone(self.doc().herd_tracking_id)

    def test_the_same_rabbit_twice_and_a_second_on_another_type_are_400(self):
        self.assertEqual(self.sell(second_individual="G1-2111").status_code, 400)
        self.client.patch(f"/api/v2/inkorg/{self.item.id}/dokument/{self.doc_id}", json={"doc_type": "intyg"})
        self.assertEqual(self.sell(second_individual="G1-2112").status_code, 400)
        self.assertEqual(self.moves(self.first), [])

    def test_the_type_cannot_change_after_either_sale(self):
        self.two_done()
        resp = self.client.patch(f"/api/v2/inkorg/{self.item.id}/dokument/{self.doc_id}", json={"doc_type": "intyg"})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        db.InboxDocument.update(herd_tracking_id=None, individual=None).where(
            db.InboxDocument.id == self.doc_id
        ).execute()
        resp = self.client.patch(f"/api/v2/inkorg/{self.item.id}/dokument/{self.doc_id}", json={"doc_type": "intyg"})
        self.assertEqual(resp.status_code, 409, resp.get_json())  # the second place alone counts

    def test_a_dismissal_is_not_undone_once_the_second_sale_is_saved(self):
        self.two_done()
        db.InboxDocument.update(herd_tracking_id=None).where(db.InboxDocument.id == self.doc_id).execute()
        db.InboxItem.update(state="tagen", closed_at=None).where(db.InboxItem.id == self.item.id).execute()
        db.InboxDocument.update(public_path=None).where(db.InboxDocument.id == self.doc_id).execute()
        self.client.patch(f"/api/v2/inkorg/{self.item.id}/dokument/{self.doc_id}", json={"dismissed": False})
        self.assertIsNotNone(self.doc().done_at)

    def test_the_documents_saved_item_is_listed_by_the_second_place_alone(self):
        self.two_done()
        db.InboxDocument.update(herd_tracking_id=None, individual=None).where(
            db.InboxDocument.id == self.doc_id
        ).execute()
        self.assertIn(self.item.id, {d.item_id for d in inbox.saved_items()})

    def test_a_third_rabbit_is_refused(self):
        self.two_done()
        db.InboxItem.update(state="tagen", closed_at=None).where(db.InboxItem.id == self.item.id).execute()
        third = db.Individual.get(db.Individual.number == "G1-1911")
        with self.assertRaises(inbox.InboxError):
            inbox.require_same_rabbit(self.doc(), third)
        resp = self.sell(individual="G1-1911")
        self.assertEqual(resp.status_code, 409, resp.get_json())

    def test_a_voided_sale_leaves_the_proof_done_and_the_purge_quiet(self):
        doc = self.two_done()
        void_herd_tracking(doc.second_herd_tracking_id, self.manager, "Fel")
        self.assertIsNotNone(self.doc().done_at)
        self.assertEqual(purge.purge_sold_proofs(NOW), 0)
        self.assertEqual(self.doc().second_herd_tracking_id, doc.second_herd_tracking_id)


class TestAnotherRabbit(TwoRabbits):
    """ "En kanin till": the second rabbit on a proof whose first is sold."""

    def reopened(self):
        item = db.InboxItem.get_by_id(self.item.id)
        inbox.change_state(item, self.manager, "tagen")
        inbox.take(item, self.helper, over=True)

    def test_a_closed_item_must_be_opened_first_and_the_sender_hears_no_second_done(self):  # 6
        self.assertEqual(self.sell().status_code, 200)
        self.assertEqual((self.state(), self.klar_notices()), ("klar", 1))
        resp = self.sell(individual="G1-2112")
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIsNone(self.doc().second_herd_tracking_id)
        self.reopened()
        resp = self.sell(individual="G1-2112")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        doc = self.doc()
        self.assertEqual(doc.second_individual_id, self.second.id)
        (move,) = self.moves(self.second)
        self.assertEqual((doc.second_herd_tracking_id, move.herd.herd), (move.id, "G2"))
        self.assertEqual(doc.individual_id, self.first.id)  # the first place is untouched
        self.assertEqual((self.state(), self.klar_notices()), ("klar", 1))

    def test_another_date_or_herd_is_409(self):  # 6
        self.sell()
        self.reopened()
        before = date.today() - timedelta(days=1)
        for change in ({"date": before.isoformat()}, {"herd": "G1"}):
            resp = self.sell(individual="G1-2112", **change)
            self.assertEqual(resp.status_code, 409, resp.get_json())
            self.assertIn("Beviset gäller", resp.get_json()["detail"])
        self.assertEqual(self.moves(self.second), [])

    def test_the_first_rabbit_again_or_a_second_after_the_second_is_409(self):
        self.sell()
        self.reopened()
        self.assertEqual(self.sell().status_code, 409)
        self.assertEqual(self.sell(individual="G1-2112").status_code, 200)
        self.reopened()
        self.assertEqual(self.sell(individual="G1-2112").status_code, 409)
        self.assertEqual(self.sell(individual="G1-2111").status_code, 409)

    def test_a_second_registered_to_a_buyer_outside_gets_a_copy_of_the_first_ones_buyer(self):  # G
        self.sell("GX1")
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        doc = self.doc()
        one, two = (db.HerdTracking.get_by_id(i) for i in (doc.herd_tracking_id, doc.second_herd_tracking_id))
        self.assertNotEqual(one.holder_contact_id, two.holder_contact_id)
        contacts = [db.BuyerContact.get_by_id(i) for i in (one.holder_contact_id, two.holder_contact_id)]
        self.assertEqual({(c.name, c.town, c.postal_address) for c in contacts}, {("Köpare Test", "Visby", "Väg 1")})

    def test_a_first_sale_without_a_buyer_guesses_none_for_the_second_and_links_one_registered(self):
        self.registered(self.first, "GX1")
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)  # a proof of a sale without a buyer, none given
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 400, resp.get_json())
        self.assertIn(NO_GUESS, resp.get_json()["detail"])  # sold outside, or the buyer erased: the way on is said
        self.assertEqual(self.moves(self.second), [])
        two = self.registered(self.second, "GX1", buyer=BUYER)  # sold on the rabbit's page with its buyer
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.doc().second_herd_tracking_id, two.id)
        self.assertIsNotNone(db.HerdTracking.get_by_id(two.id).holder_contact_id)


class TestWhatReadsTheSecondPlace(TwoRabbits):
    def test_erasing_the_buyer_of_the_second_sale_takes_the_original(self):  # 7
        doc = self.two_done("GX1")
        self.assertIsNotNone(doc.original_path)
        contacts = [
            db.HerdTracking.get_by_id(i).holder_contact_id for i in (doc.herd_tracking_id, doc.second_herd_tracking_id)
        ]
        herd_tracking.delete_buyer_contacts(contacts, "test", self.manager)
        self.assertIsNone(self.doc().original_path)

    def test_the_original_stays_until_both_rabbits_are_sold_on(self):  # 8
        self.two_done()
        sold = lambda rabbit, where, days: record_herd_tracking(  # noqa: E731
            rabbit,
            db.Herd.get(db.Herd.herd == where),
            (date.today() + timedelta(days=days)).isoformat(),
            "TRANSFER",
            self.manager,
        )
        sold(self.first, "G1", 31)
        purge.purge_sold_proofs(NOW)
        self.assertIsNotNone(self.doc().original_path)
        sold(self.second, "G1", 31)
        purge.purge_sold_proofs(NOW)
        self.assertIsNone(self.doc().original_path)
        self.assertIsNotNone(self.doc().second_herd_tracking_id)  # the links stay


class Fixes(TwoRabbits):
    """The review's findings on the proof of two rabbits (#507)."""

    def setUp(self):
        super().setUp()
        self.berit = self.member("Berit", 5001)
        self.dora = self.member("Dora", 5003)

    def member(self, first, number):
        household = db.Membership.create(member_number=number, membership_status="active")
        return db.Member.create(first_name=first, last_name="Exempel", membership=household, role="huvudmedlem")

    def reopened(self):
        item = db.InboxItem.get_by_id(self.item.id)
        inbox.change_state(item, self.manager, "tagen")
        inbox.take(item, self.helper, over=True)

    def move(self, rabbit, herd, days=0):
        day = (date.today() - timedelta(days=days)).isoformat()
        return record_herd_tracking(rabbit, db.Herd.get(db.Herd.herd == herd), day, "TRANSFER", self.manager)


class TestNotRecordedAndMemberBuyer(Fixes):
    def test_not_recorded_never_replaces_a_member_buyer_and_the_photo_stays(self):  # 1
        row = self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        resp = self.sell("GX1", buyer={"not_recorded": True})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertEqual(db.HerdTracking.get_by_id(row.id).buyer_member_id, self.berit.id)
        self.assertIsNotNone(self.doc().original_path)
        self.assertFalse(db.HerdTracking.get_by_id(row.id).buyer_removed)

    def test_a_contact_never_goes_on_a_sale_that_has_a_member_buyer(self):  # 2
        row = self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        resp = self.sell("GX1", buyer=BUYER)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertEqual(db.BuyerContact.select().count(), 0)
        self.assertIsNone(db.HerdTracking.get_by_id(row.id).holder_contact_id)


class TestInheritedBuyer(Fixes):
    def test_a_notice_only_buyer_is_inherited_without_a_reason(self):  # 3
        notice = {**BUYER, "email": "kopare@example.org", "notice_only": True}
        self.assertEqual(self.sell("GX1", buyer=notice).status_code, 200)
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        (move,) = self.moves(self.second)
        self.assertIsNone(move.no_proof_reason)

    def test_a_first_sale_not_recorded_or_its_buyer_erased_gives_no_guess_for_the_second(self):  # 4, round 2
        self.assertEqual(self.sell("GX1", buyer={"not_recorded": True}).status_code, 200)
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 400, resp.get_json())
        self.assertIn(NO_GUESS, resp.get_json()["detail"])
        self.assertEqual(self.moves(self.second), [])

    def test_an_inherited_member_stays_the_buyer_after_getting_a_herd(self):  # round 2
        self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)
        db.Herd.update(membership=self.berit.membership_id, is_active=True).where(db.Herd.herd == "G2").execute()
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        (move,) = self.moves(self.second)
        self.assertEqual((move.herd.herd, move.buyer_member_id), ("GX1", self.berit.id))

    def test_a_helper_inherits_a_contact_without_a_postal_address(self):  # 5
        self.registered(self.first, "GX1", buyer={"name": "Köpare Test", "town": "Visby"})  # the manager's own sale
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)  # linked as the helper
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        (move,) = self.moves(self.second)
        self.assertEqual(move.holder_contact.name, "Köpare Test")


class TestCorrectedOrUndoneFirstSale(Fixes):
    def test_a_corrected_first_sale_is_read_as_the_row_it_became(self):  # 6
        self.assertEqual(self.sell().status_code, 200)
        before = date.today() - timedelta(days=1)
        first = self.moves(self.first)[0]
        event = {"kind": "TRANSFER", "date": before.isoformat(), "herd": "G2"}
        herd_tracking.correct_herd_tracking(self.first, self.manager, None, [first.id], [event], reason="Fel datum")
        self.reopened()
        self.assertEqual(
            inbox.documents_json([self.doc()])[0]["first_sale"], {"herd": "G2", "date": before.isoformat()}
        )
        resp = self.sell(individual="G1-2112", date=before.isoformat())
        self.assertEqual(resp.status_code, 200, resp.get_json())
        (move,) = self.moves(self.second)
        self.assertEqual(str(move.herd_tracking_date)[:10], before.isoformat())

    def test_an_undone_first_sale_stops_one_more_rabbit(self):  # 6
        self.assertEqual(self.sell().status_code, 200)
        void_herd_tracking(self.doc().herd_tracking_id, self.manager, "Fel")
        self.reopened()
        self.assertIsNone(inbox.documents_json([self.doc()])[0]["first_sale"])
        resp = self.sell(individual="G1-2112")
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("ångrad", resp.get_json()["detail"])
        self.assertEqual(self.moves(self.second), [])


class TestOneSellerAndOneBuyer(Fixes):
    OTHER_SELLER = "Kanin 2 såldes från en annan besättning än kanin 1."

    def test_two_at_once_from_two_sellers_is_409(self):  # 7
        self.move(self.second, "G2", days=1)
        resp = self.sell("GX1", second_individual="G1-2112")
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn(self.OTHER_SELLER, resp.get_json()["detail"])
        self.assertEqual(self.moves(self.first), [])
        self.assertIsNone(self.doc().seller_member_id)

    def test_one_more_rabbit_from_another_seller_is_409(self):  # 7
        self.assertEqual(self.sell("GX1").status_code, 200)
        seller = self.doc().seller_member_id
        self.move(self.second, "G2", days=1)
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn(self.OTHER_SELLER, resp.get_json()["detail"])
        self.assertEqual(self.doc().seller_member_id, seller)

    def test_two_at_once_to_two_members_is_409(self):  # 7
        self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        self.registered(self.second, "GX1", buyer={"member": self.dora.id})
        resp = self.sell("GX1", second_individual="G1-2112")
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("Kaninerna på beviset har olika köpare.", resp.get_json()["detail"])
        self.assertIsNone(self.doc().herd_tracking_id)

    def test_one_more_rabbit_sold_to_another_member_is_409_and_keeps_the_first(self):  # 7
        self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)
        self.registered(self.second, "GX1", buyer={"member": self.dora.id})
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("Kaninerna på beviset har olika köpare.", resp.get_json()["detail"])
        self.assertEqual(self.doc().buyer_member_id, self.berit.id)


class TestPhotoWithOneBuyerLeft(Fixes):
    def contacts(self, doc):
        return [
            db.HerdTracking.get_by_id(i).holder_contact_id for i in (doc.herd_tracking_id, doc.second_herd_tracking_id)
        ]

    def test_undoing_one_sale_keeps_the_photo_while_the_other_has_its_buyer(self):  # 8
        doc = self.two_done("GX1")
        void_herd_tracking(doc.second_herd_tracking_id, self.manager, "Fel")
        self.assertEqual(db.BuyerContact.select().count(), 1)  # the voided sale's buyer went
        self.assertIsNotNone(self.doc().original_path)

    def test_deleting_both_contacts_in_one_call_erases_the_photo(self):  # 8
        doc = self.two_done("GX1")
        herd_tracking.delete_buyer_contacts(self.contacts(doc), "test", self.manager)
        self.assertIsNone(self.doc().original_path)

    def test_an_erasure_on_request_takes_the_photo_whatever_the_other_has(self):  # 8
        doc = self.two_done("GX1")
        herd_tracking.delete_buyer_contacts(self.contacts(doc)[1:], "test", self.manager, whole_items=True)
        self.assertIsNone(self.doc().original_path)


class TestOneBuyerRemovedOnTwoRabbits(Fixes):  # round 2
    def removed(self, rabbit):
        row = self.registered(rabbit, "GX1", buyer=BUYER)
        herd_tracking.delete_buyer_contacts([row.holder_contact_id], "gallring_fem_ar")
        return row

    def test_linking_keeps_the_photo_while_the_other_sale_holds_its_buyer(self):
        self.removed(self.first)
        self.registered(self.second, "GX1", buyer=BUYER)
        resp = self.sell("GX1", second_individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIsNotNone(self.doc().original_path)

    def test_linking_takes_the_photo_when_no_sale_holds_a_buyer(self):
        self.removed(self.first)
        self.removed(self.second)
        resp = self.sell("GX1", second_individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIsNone(self.doc().original_path)

    def test_a_reader_choosing_a_member_keeps_a_removed_buyer_and_the_other_gets_the_member(self):
        first = self.removed(self.first)
        inbox.take(db.InboxItem.get_by_id(self.item.id), self.manager, over=True)
        self.login("man")
        resp = self.sell("GX1", second_individual="G1-2112", buyer={"member": self.berit.id})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        first = db.HerdTracking.get_by_id(first.id)
        self.assertEqual((first.buyer_removed, first.buyer_member_id), (True, None))
        (move,) = self.moves(self.second)
        self.assertEqual(move.buyer_member_id, self.berit.id)


class TestHelperPicksAMemberOnAProofWithAContact(Fixes):
    def test_a_contact_and_a_member_on_one_proof_is_409_and_saves_nothing(self):  # 9, round 2: one kind of buyer
        first = self.registered(self.first, "GX1", buyer=BUYER)
        resp = self.sell("GX1", second_individual="G1-2112", buyer={"member": self.berit.id})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("Den som läser matrikeln kan byta kontaktuppgifterna", resp.get_json()["detail"])
        first = db.HerdTracking.get_by_id(first.id)
        self.assertEqual((first.buyer_member_id, first.holder_contact_id is not None), (None, True))
        self.assertEqual(self.moves(self.second), [])
        self.assertIsNone(self.doc().herd_tracking_id)


class TestTwoContactBuyers(Fixes):  # a proof has one buyer: two contacts are compared by name and town
    def test_two_sales_to_different_contacts_are_409_and_link_nothing(self):
        self.registered(self.first, "GX1", buyer=BUYER)
        self.registered(self.second, "GX1", buyer={**BUYER, "name": "Annan Köpare"})
        resp = self.sell("GX1", second_individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("Kaninerna på beviset har olika köpare.", resp.get_json()["detail"])
        self.assertIsNone(self.doc().herd_tracking_id)

    def test_one_more_rabbit_sold_to_another_contact_is_409(self):
        self.registered(self.first, "GX1", buyer=BUYER)
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)
        self.registered(self.second, "GX1", buyer={**BUYER, "town": "Slite"})
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIsNone(self.doc().second_herd_tracking_id)

    def test_the_same_buyer_in_another_case_links_both(self):
        self.registered(self.first, "GX1", buyer=BUYER)
        self.registered(self.second, "GX1", buyer={**BUYER, "name": "KÖPARE TEST", "town": "visby"})
        resp = self.sell("GX1", second_individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIsNotNone(self.doc().second_herd_tracking_id)


class TestInheritedMemberWithAHerdSince(Fixes):  # the first sale's member stays the buyer on every way in
    def given_a_herd(self):
        db.Herd.update(membership=self.berit.membership_id, is_active=True).where(db.Herd.herd == "G2").execute()

    def test_a_buyerless_sale_of_rabbit_2_gets_the_inherited_member(self):
        self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)
        two = self.registered(self.second, "GX1")  # sold on the rabbit's page without a buyer
        self.given_a_herd()
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(db.HerdTracking.get_by_id(two.id).buyer_member_id, self.berit.id)

    def test_a_managers_correction_of_rabbit_2_gets_the_inherited_member(self):
        yesterday = (date.today() - timedelta(days=1)).isoformat()
        gx1 = db.Herd.get(db.Herd.herd == "GX1")
        record_herd_tracking(self.first, gx1, yesterday, "TRANSFER", self.manager, buyer={"member": self.berit.id})
        self.assertEqual(self.sell("GX1", buyer=None, date=yesterday).status_code, 200)
        db.Herd.create(genebank=self.genebanks[0], herd="G3", herd_name="Tre")
        self.move(self.second, "G3")  # today: the proof's sale goes before it, a correction
        self.given_a_herd()
        self.reopened()
        inbox.take(db.InboxItem.get_by_id(self.item.id), self.manager, over=True)
        self.login("man")
        resp = self.sell("GX1", individual="G1-2112", buyer=None, date=yesterday)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        (sale,) = [m for m in self.moves(self.second) if m.herd.herd == "GX1" and m.voided_at is None]
        self.assertEqual(sale.buyer_member_id, self.berit.id)


class TestTheSameMemberAgain(Fixes):  # within GX1/MX1 a resale needs another buyer, a member as a contact
    def sale(self, member, days=1):
        day = (date.today() + timedelta(days=days)).isoformat()
        gx1 = db.Herd.get(db.Herd.herd == "GX1")
        return record_herd_tracking(self.first, gx1, day, "TRANSFER", self.manager, buyer={"member": member.id})

    def test_a_sale_in_gx1_to_the_member_who_has_the_rabbit_is_refused(self):
        self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        with self.assertRaises(herd_tracking.HerdTrackingConflict):
            self.sale(self.berit)
        self.assertEqual(self.sale(self.dora).buyer_member_id, self.dora.id)  # another member is a resale

    def test_the_purge_keeps_the_proof_while_the_same_member_has_the_rabbit(self):
        self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)
        again = self.sale(self.dora)
        db.HerdTracking.update(buyer_member=self.berit.id).where(db.HerdTracking.id == again.id).execute()  # old data
        purge.purge_sold_proofs(NOW)
        self.assertIsNotNone(self.doc().original_path)
        db.HerdTracking.update(buyer_member=self.dora.id).where(db.HerdTracking.id == again.id).execute()
        purge.purge_sold_proofs(NOW)
        self.assertIsNone(self.doc().original_path)


class TestPurgeReadsTheProofUnderItsLock(TwoRabbits):
    def test_a_rabbit_2_linked_before_the_lock_keeps_the_original(self):
        self.assertEqual(self.sell().status_code, 200)
        later = (date.today() + timedelta(days=31)).isoformat()
        record_herd_tracking(self.first, db.Herd.get(db.Herd.herd == "G1"), later, "TRANSFER", self.manager)
        two = self.registered(self.second)  # not sold on
        lock, linked = purge._lock, []

        def linked_meanwhile(items):  # the handler's link commits while the purge waits for the item
            if not linked:
                linked.append(True)
                db.InboxDocument.update(second_individual=self.second, second_herd_tracking_id=two.id).where(
                    db.InboxDocument.id == self.doc_id
                ).execute()
            return lock(items)

        with mock.patch.object(purge, "_lock", side_effect=linked_meanwhile):
            purge.purge_sold_proofs(NOW)
        self.assertTrue(linked)
        self.assertIsNotNone(self.doc().original_path)


class TestTheBuyersAsSaved(Fixes):  # the two sales are compared as they stand once the buyer is added
    def test_one_more_rabbit_typed_with_another_contact_is_409(self):
        self.registered(self.first, "GX1", buyer=BUYER)
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)
        two = self.registered(self.second, "GX1")  # without a buyer
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer={**BUYER, "name": "Annan Köpare"})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIsNone(db.HerdTracking.get_by_id(two.id).holder_contact_id)

    def test_one_more_rabbit_to_another_member_than_the_one_named_later_is_409(self):
        row = self.registered(self.first, "GX1", buyer=BUYER)
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)
        herd_tracking.attach_buyer(db.HerdTracking.get_by_id(row.id), {"member": self.berit.id}, self.manager)
        self.registered(self.second, "GX1", buyer={"member": self.dora.id})
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIsNone(self.doc().second_herd_tracking_id)


class TestSaleMonthsBetweenMembers(Fixes):  # the certificate check lists a resale from one member to another
    def test_a_resale_to_another_member_is_a_change_of_holder(self):
        self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        later = date.today() + timedelta(days=40)
        gx1 = db.Herd.get(db.Herd.herd == "GX1")
        record_herd_tracking(
            self.first, gx1, later.isoformat(), "TRANSFER", self.manager, buyer={"member": self.dora.id}
        )
        months = herd_tracking.sale_months(db.Individual.get_by_id(self.first.id))
        self.assertEqual(months, [date.today().strftime("%Y-%m"), later.strftime("%Y-%m")])


class TestOneMoreRabbitAfterABuyerCorrection(Fixes):  # the proof's member was corrected to another
    def test_rabbit_2_takes_the_corrected_member(self):
        row = self.registered(self.first, "GX1", buyer={"member": self.berit.id})
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)  # the document names berit
        event = {"kind": "TRANSFER", "date": TODAY, "herd": "GX1", "buyer": {"member": self.dora.id}}
        herd_tracking.correct_herd_tracking(self.first, self.manager, None, [row.id], [event], "Fel köpare")
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        (move,) = self.moves(self.second)
        self.assertEqual(move.buyer_member_id, self.dora.id)
