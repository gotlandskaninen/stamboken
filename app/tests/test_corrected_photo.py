"""
#878, #851: the photo of a corrected certificate goes into the case that waits for it: by itself from the rabbit's
page, by the handler's click when only the number on the photo says which rabbit it is.
"""

import io
from unittest.mock import patch

import utils.database as db
import utils.inbox as inbox
import utils.inbox_purge as inbox_purge
from peewee import OperationalError
from tests.inbox_fixtures import encoded, photo
from tests.test_wrong_certificate import Table


class TestCorrectedPhoto(Table):
    def setUp(self):
        super().setUp()
        self.buyer = self.user("kopare", ("owner", db.Herd.get(db.Herd.herd == "G1").id))
        self.stranger = self.user("annan", ("owner", self.h["G9004"].id))
        for user in (self.buyer, self.stranger):
            db.User.update(v2_prod_access=True).where(db.User.id == user.id).execute()

    def send(self, rabbit, who="uppf"):
        """Ladda upp intyg on the rabbit's page."""
        self.login(who)
        body = {"file": (io.BytesIO(encoded(photo())), "intyg.jpg"), "individual_id": rabbit.id, "attested": "true"}
        path = f"/api/v2/individual/{rabbit.number}/intygsfoto"
        resp = self.client.post(path, data=body, content_type="multipart/form-data")
        self.login("man")
        return resp

    def sent(self, rabbit, who="uppf"):
        resp = self.send(rabbit, who)
        self.assertEqual(resp.status_code, 201, resp.get_json())
        return (
            db.InboxItem.get_by_id(resp.get_json()["item_id"]),
            db.InboxDocument.get_by_id(resp.get_json()["document_id"]),
        )

    def page(self, rabbit, who):
        self.login(who)
        page = self.client.get(f"/api/v2/individual/{rabbit.number}").get_json()
        self.login("man")
        return page["paper_certificate_photo"]

    def case(self):
        return db.InboxItem.get_by_id(self.queue_item.id)

    def asks(self, herd="G9001", **extra):
        """The letter about the wrong certificate, and the case waits."""
        document = self.shown()
        body = {"herd": herd, "text": "Hej! Ett brev.", "new_paper_for": document["id"], **extra}
        self.ok(self.post(f"/{self.queue_item.id}/fraga-besattning", **body))
        self.assertEqual(self.case().state, "vantar_uppfodare")

    def reads(self, document, number):
        """The number the interpreter read off a photo."""
        proposal = {"fields": {"individual": {"value": number, "source": "läst"}}, "checks": []}
        db.InboxDocument.update(proposal=proposal).where(db.InboxDocument.id == document.id).execute()

    def offered(self, item):
        return self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["answer_to"]

    def moves(self, item):
        return self.post(f"/{item.id}/flytta-svar", to=self.queue_item.id)

    def undoes(self):
        event = self.case().events.where(db.InboxEvent.kind == "svar").order_by(db.InboxEvent.id.desc()).get()
        return self.post(f"/{self.queue_item.id}/angra-flytt", event=event.id)

    def test_it_lands_in_the_case_that_waits_which_is_worked_on_again(self):
        rabbit = self.arrange("vantar")
        self.holders(G9001="Uppfödare")
        self.asks()
        self.assertEqual(self.page(rabbit, "uppf"), "ladda_upp")
        item, document = self.sent(rabbit)
        self.assertEqual((item.state, item.duplicate_of_id), ("dubblett", self.queue_item.id))
        self.assertEqual((document.item_id, document.individual_id), (self.queue_item.id, None))
        self.assertEqual(self.case().state, "tagen")
        answer = self.case().events.where(db.InboxEvent.kind == "svar").get().detail
        self.assertEqual((answer["corrects"], answer["moved_from"]), (rabbit.id, item.id))
        notices = db.Notice.select().where(db.Notice.item.in_([item.id, self.queue_item.id]))
        self.assertEqual({n.kind for n in notices if n.kind in ("ny_post", "svar") and n.item_id == item.id}, set())
        self.assertIn("svar", {n.kind for n in notices})
        # one at a time: the page says that it waits
        self.assertEqual((self.page(rabbit, "uppf"), self.send(rabbit).status_code), ("vantar", 409))
        path = f"/{self.queue_item.id}/dokument/{document.id}"
        self.assertEqual(self.saves(path, rabbit), "sparas")
        self.assertEqual(self.warning(rabbit), "kontrolleras")

    def test_the_sender_sees_their_photo_go_on_and_nothing_of_the_case(self):
        rabbit = self.arrange("sald")
        item, _ = self.sent(rabbit, "kopare")
        (mine,) = inbox.my_uploads(self.buyer)
        self.assertEqual((mine["id"], mine["status"], mine["documents"]), (item.id, "under_arbete", 1))
        self.assertEqual((mine["exchange"], mine["individuals"]), ([], []))
        self.login("kopare")
        self.assertIn(self.client.get(f"/api/v2/inkorg/{self.queue_item.id}").status_code, (403, 404))
        db.InboxItem.update(state="klar").where(db.InboxItem.id == self.queue_item.id).execute()
        self.assertEqual(inbox.my_uploads(self.buyer)[0]["status"], "klart")
        self.assertEqual(self.send(rabbit, "annan").status_code, 403)

    def test_the_buyers_photo_ends_the_wait_for_the_breeder(self):
        rabbit = self.arrange("sald")
        self.holders(G9001="Uppfödare", G1="Köpare")
        self.asks()
        waits = self.shown()["paper_waits"]
        seen = {"event": waits["event"], "rows": {key: row["registry"] for key, row in waits["rows"].items()}}
        self.ok(
            self.post(
                f"/{self.queue_item.id}/fraga-besattning",
                herd="G1",
                text="Hej!",
                new_paper_for=self.document.id,
                paper_letter="vanta",
                held_rabbit=rabbit.id,
                seen_paper=seen,
            )
        )
        self.assertEqual(self.case().state, "vantar_uppfodare")
        self.sent(rabbit, "kopare")
        self.assertEqual(self.case().state, "tagen")

    def test_with_no_case_that_waits_or_with_two_it_is_a_case_of_its_own(self):
        rabbit = self.arrange("avfardat")
        item, document = self.sent(rabbit)
        self.assertEqual((item.state, document.item_id), ("ny", item.id))
        self.dismiss(False)
        inbox.take(item, self.manager, over=False)
        self.ok(self.client.patch(f"/api/v2/inkorg/{item.id}/dokument/{document.id}", json={"dismissed": True}))
        _, second, path = self.other_case()
        self.ok(self.post(f"{path}/spara", **self.paper_of(rabbit), **self.wrong()))
        self.assertTrue(inbox.waits_for_paper(db.InboxDocument.get_by_id(second.id)))
        item, document = self.sent(rabbit)
        self.assertEqual((item.state, document.item_id), ("ny", item.id))
        self.assertIsNone(self.offered(item))

    def test_a_move_that_fails_leaves_the_photo_as_a_case_of_its_own(self):
        rabbit = self.arrange("vantar")
        with patch("utils.inbox_move_answer.move", side_effect=OperationalError("deadlock detected")):
            item, document = self.sent(rabbit)
        self.assertEqual((item.state, document.item_id), ("ny", item.id))
        self.assertEqual(self.offered(item)["id"], self.queue_item.id)

    def test_by_mail_or_post_the_handler_moves_it(self):
        rabbit = self.arrange("vantar")
        item, document, _ = self.other_case()
        self.assertIsNone(self.offered(item))  # no number is read: nobody knows which rabbit it is
        self.assertEqual(self.moves(item).status_code, 409)
        self.reads(document, "G9001-2212")
        self.assertIsNone(self.offered(item))
        self.reads(document, rabbit.number)
        offered = self.offered(item)
        self.assertEqual((offered["id"], offered["corrects"]), (self.queue_item.id, rabbit.number))
        self.assertIsNone(offered["refusal"])
        self.assertEqual(db.InboxDocument.get_by_id(document.id).item_id, item.id)  # nothing moves by itself
        self.ok(self.moves(item))
        self.assertEqual(db.InboxDocument.get_by_id(document.id).item_id, self.queue_item.id)
        self.ok(self.undoes())
        self.assertEqual(db.InboxDocument.get_by_id(document.id).item_id, item.id)
        self.assertEqual(self.offered(item)["id"], self.queue_item.id)

    def test_a_photo_that_moved_by_itself_can_go_back(self):
        rabbit = self.arrange("vantar")
        item, document = self.sent(rabbit)
        self.ok(self.undoes())
        item = db.InboxItem.get_by_id(item.id)
        self.assertEqual((item.state, item.assigned_to_id), ("ny", None))
        self.assertEqual(db.InboxDocument.get_by_id(document.id).item_id, item.id)
        self.assertEqual(self.offered(item)["corrects"], rabbit.number)
        self.assertEqual(self.page(rabbit, "uppf"), "vantar")
        self.ok(self.moves(item))

    def test_the_sender_who_is_erased_is_found_there(self):
        rabbit = self.arrange("sald")
        people = self.holders(G1="Köpare")
        db.Member.update(user=self.buyer).where(db.Member.id == people["G1"].id).execute()
        item, document = self.sent(rabbit, "kopare")
        self.assertEqual(item.member_id, people["G1"].id)
        came_from = db.InboxEvent.detail.contains({"sender_member": people["G1"].id})
        _, documents = inbox_purge.moved_answers(came_from, [])
        self.assertEqual(documents, [document.id])
