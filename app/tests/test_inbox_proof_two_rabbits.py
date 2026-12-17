"""A sales proof (bevis) shows up to two rabbits with one buyer and one date (#507): …/overlat with second_individual,
"En kanin till" on a done proof, and what reads the second place (purge, erasure).

Synthetic data only.

isort:skip_file
"""

from datetime import date, timedelta

import utils.database as db  # noqa: E402
import utils.herd_tracking as herd_tracking  # noqa: E402
import utils.inbox as inbox  # noqa: E402
import utils.inbox_purge as purge  # noqa: E402
from utils.herd_tracking import record_herd_tracking, void_herd_tracking  # noqa: E402

from tests.test_inbox_erasure import ErasureTest  # noqa: E402
from tests.test_inbox_purge import NOW  # noqa: E402

TODAY = date.today().isoformat()
BUYER = {"name": "Köpare Test", "town": "Visby", "postal_address": "Väg 1"}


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

    def test_a_first_sale_without_a_buyer_gives_the_second_the_rules_of_today(self):
        self.registered(self.first, "GX1")
        self.assertEqual(self.sell("GX1", buyer=None).status_code, 200)  # a proof of a sale without a buyer, none given
        self.reopened()
        resp = self.sell("GX1", individual="G1-2112", buyer=None)
        self.assertEqual(resp.status_code, 400, resp.get_json())
        self.assertEqual(self.moves(self.second), [])


class TestWhatReadsTheSecondPlace(TwoRabbits):
    def test_erasing_the_buyer_of_the_second_sale_takes_the_original(self):  # 7
        doc = self.two_done("GX1")
        self.assertIsNotNone(doc.original_path)
        contact = db.HerdTracking.get_by_id(doc.second_herd_tracking_id).holder_contact_id
        herd_tracking.delete_buyer_contacts([contact], "test", self.manager)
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
