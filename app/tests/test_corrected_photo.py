"""
#878, #851: the photo of a corrected certificate goes into the case that waits for it: by itself from the rabbit's
page, by the handler's click when only the number on the photo says which rabbit it is.
"""

import io
import threading
from datetime import timedelta
from unittest.mock import patch

import utils.database as db
import utils.inbox as inbox
import utils.inbox_move_answer as move_answer
import utils.inbox_purge as inbox_purge
import utils.sale_request as sale_request
from peewee import OperationalError
from tests.ht_helpers import ht_row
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
        self.assertEqual(answer["sender_user"], item.sender_user_id)
        self.assertNotIn("unknown_sender", answer)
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

    # The reviews of 2027-01-01

    def test_the_buyer_it_was_sent_for_is_found_also_when_the_rabbit_is_sold_on(self):
        rabbit = self.arrange("sald")
        people = self.holders(G9001="Uppfödare", G1="Köpare", G9004="Ny")
        _, document = self.sent(rabbit)  # by the breeder
        self.assertEqual(document.buyer_member_id, people["G1"].id)
        moved = {"herd": self.h["G9004"], "from_herd": rabbit.current_herd, "herd_tracking_date": inbox.now().date()}
        ht_row("TRANSFER", signature=self.manager, individual=rabbit, **moved)
        self.ok(self.post(f"/{self.queue_item.id}/dokument/{document.id}/spara", **self.right(rabbit)))
        saved = db.InboxDocument.get_by_id(document.id)
        self.assertEqual((saved.individual_id, saved.buyer_member_id), (rabbit.id, people["G1"].id))

    def test_only_certificates_that_all_say_the_same_rabbit_are_offered(self):
        rabbit = self.arrange("vantar")
        item, document, _ = self.other_case()
        self.reads(document, rabbit.number)
        second, _ = self.new_photo(item)
        self.assertIsNone(self.offered(item))  # all the photos would move, and this one is not read
        self.reads(second, "G9001-2212")
        self.assertIsNone(self.offered(item))
        self.assertEqual(self.moves(item).status_code, 409)
        self.reads(second, rabbit.number)
        self.assertEqual(self.offered(item)["corrects"], rabbit.number)
        db.InboxDocument.update(doc_type="bevis").where(db.InboxDocument.id == second.id).execute()
        self.assertIsNone(self.offered(item))
        db.InboxDocument.delete().where(db.InboxDocument.id == second.id).execute()
        theirs = {"fields": {"paper_number": {"value": "G9001-2212", "source": "läst"}}, "checks": []}
        db.InboxDocument.update(transcription_proposal=theirs).where(db.InboxDocument.id == document.id).execute()
        self.assertIsNone(self.offered(item))  # the sender says another

    def test_a_number_read_but_not_confirmed_is_enough_for_the_offer(self):
        rabbit = self.arrange("vantar")
        item, document, _ = self.other_case()
        read = {"value": None, "read": rabbit.number, "number": rabbit.number, "source": "osäker"}
        proposal = {"fields": {"individual": {"value": None}, "paper_number": read}, "checks": []}
        db.InboxDocument.update(proposal=proposal).where(db.InboxDocument.id == document.id).execute()
        self.assertEqual(self.offered(item)["corrects"], rabbit.number)

    def test_a_letter_about_another_rabbits_certificate_still_waits(self):
        rabbit = self.arrange("vantar")
        self.holders(G9001="Uppfödare")
        self.asks()
        (letter,) = inbox.waited_for([self.queue_item.id])[self.queue_item.id]
        other, _ = self.new_photo(self.case())
        db.InboxDocument.update(individual=self.other_rabbit()).where(db.InboxDocument.id == other.id).execute()
        letter.detail = {**letter.detail, "new_paper_for": other.id}
        letter.save()
        self.sent(rabbit)
        self.assertEqual(self.case().state, "vantar_uppfodare")
        answer = self.case().events.where(db.InboxEvent.kind == "svar").get().detail
        self.assertIsNone(answer["question"])

    def test_no_photo_is_offered_once_the_rabbit_has_a_certificate(self):
        rabbit = self.arrange("vantar")
        item, document, _ = self.other_case()
        self.reads(document, rabbit.number)
        self.assertIsNotNone(self.offered(item))
        # issued before #919, which ended the wait
        db.Individual.update(digital_certificate=100900).where(db.Individual.id == rabbit.id).execute()
        ended = {"ended_at": inbox.now(), "ended_how": "digitalt"}
        db.WrongCertificate.update(**ended).where(db.WrongCertificate.individual == rabbit.id).execute()
        self.assertIsNotNone(self.shown()["paper_waits"]["got"])
        self.assertIsNone(self.offered(item))

    def test_an_old_case_that_is_closed_does_not_hide_the_one_that_waits(self):
        rabbit = self.arrange("vantar")
        old, _, _ = self.other_case()
        db.InboxItem.update(state="skrap").where(db.InboxItem.id == old.id).execute()
        item, document, _ = self.other_case()
        self.reads(document, rabbit.number)
        arrival = item.events.where(db.InboxEvent.kind == "inkommen").first() or inbox.log_event(item, None, "inkommen")
        arrival.detail = {**(arrival.detail or {}), "maybe_item": old.id}
        arrival.save()
        self.assertEqual(self.offered(item)["id"], self.queue_item.id)

    def test_the_sender_is_told_when_the_photo_is_done_there(self):
        rabbit = self.arrange("sald")
        item, document = self.sent(rabbit, "kopare")
        told = db.Notice.select().where(db.Notice.user == self.buyer.id, db.Notice.kind == "klar")
        path = f"/api/v2/inkorg/{self.queue_item.id}/dokument/{document.id}"
        self.ok(self.client.patch(path, json={"dismissed": True}))
        self.assertEqual((inbox.my_uploads(self.buyer)[0]["status"], told.count()), ("under_arbete", 0))
        self.dismiss()  # the last one: the case closes
        self.assertEqual(self.case().state, "klar")
        (mine,) = inbox.my_uploads(self.buyer)
        self.assertEqual((mine["status"], len(mine["dismissed"])), ("avfardat", 1))
        self.assertEqual([notice.item_id for notice in told], [item.id])
        self.assertEqual(inbox.dismissed_lines([db.InboxItem.get_by_id(item.id)]), {item.id: ["Intyg 1: Avfärdat."]})

    def test_what_was_asked_in_the_emptied_case_is_purged(self):
        rabbit = self.arrange("vantar")
        item, document, _ = self.other_case()
        inbox.log_event(item, self.manager, "fraga", text="En fråga", to="avsandaren")
        self.reads(document, rabbit.number)
        self.ok(self.moves(item))
        closed = db.InboxItem.get_by_id(item.id).closed_at
        late = closed + inbox.months(inbox_purge.MESSAGE_MONTHS) + timedelta(days=1)
        inbox_purge.purge_messages(late)
        self.assertTrue(db.InboxItem.select().where(db.InboxItem.id == item.id).exists())  # its photo lies there
        db.InboxDocument.update(original_path=None).where(db.InboxDocument.item == self.queue_item.id).execute()
        inbox_purge.purge_messages(late)
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.id == item.id).exists())

    def test_the_corrected_certificate_of_a_colleagues_photo_is_as_the_one_it_replaces(self):
        rabbit = self.arrange("vantar")
        _, document = self.sent(rabbit)
        with patch("utils.sale_request.sender_works_queue", return_value=True):
            self.assertIn(document.id, sale_request.from_colleague(self.case()))

    def test_the_letter_about_the_photo_goes_to_the_breeder_there_too(self):
        rabbit = self.arrange("sald")
        self.holders(G9001="Säljare", G1="Köpare")
        _, document = self.sent(rabbit, "kopare")
        asked = {"herd": "G1", "text": "Rätta farfar.", "new_paper_for": document.id}
        self.assertEqual(self.post(f"/{self.queue_item.id}/fraga-besattning", **asked).status_code, 409)

    # The second round

    def last_letter(self):
        return inbox.waited_for([self.queue_item.id])[self.queue_item.id][-1]

    def test_the_mail_that_it_is_done_goes_to_who_sent_the_photo(self):
        rabbit = self.arrange("sald")
        item, document = self.sent(rabbit, "kopare")
        params = {"item_id": item.id}
        self.assertIsNone(inbox._item_done_mail(params))  # not before the case it lies in is done
        path = f"/{self.queue_item.id}/dokument/{document.id}"
        self.assertEqual(self.saves(path, rabbit), "sparas")
        self.ok(self.masks(path))
        self.state("klar")
        queued = db.MailMessage.select().where(db.MailMessage.kind == "inlasning.klar")
        self.assertIn(item.id, [mail.ref_id for mail in queued])
        done = inbox._item_done_mail(params)
        self.assertEqual((done["item_id"], done["numbers"], done["dismissed"]), (item.id, [rabbit.number], []))
        self.state("tagen")
        self.assertIsNone(inbox._item_done_mail(params))

    def test_a_second_photo_answers_the_letter_about_the_first_one(self):
        rabbit = self.arrange("vantar")
        self.holders(G9001="Uppfödare")
        _, first = self.sent(rabbit)
        letter = {"herd": "G9001", "text": "Hej! Fotot är suddigt.", "new_paper_for": first.id}
        self.ok(self.post(f"/{self.queue_item.id}/fraga-besattning", **letter))
        self.assertEqual(self.case().state, "vantar_uppfodare")
        self.ok(self.client.patch(f"/api/v2/inkorg/{self.queue_item.id}/dokument/{first.id}", json={"dismissed": True}))
        asked = self.last_letter().id
        self.sent(rabbit)
        self.assertEqual(self.case().state, "tagen")
        answers = self.case().events.where(db.InboxEvent.kind == "svar").order_by(db.InboxEvent.id)
        self.assertEqual(answers[-1].detail["question"], asked)

    def test_an_incomplete_case_goes_by_its_own_day_and_not_by_an_old_letter(self):
        rabbit = self.arrange("vantar")
        self.holders(G9001="Uppfödare")
        self.asks()
        other, _ = self.new_photo(self.case())
        db.InboxDocument.update(individual=self.other_rabbit()).where(db.InboxDocument.id == other.id).execute()
        letter = self.last_letter()
        letter.detail = {**letter.detail, "new_paper_for": other.id}
        letter.save()
        db.InboxItem.update(state="ofullstandig", state_changed_at=inbox.now()).where(
            db.InboxItem.id == self.queue_item.id
        ).execute()
        self.sent(rabbit)
        self.assertEqual(self.case().state, "tagen")

    def test_a_photo_from_before_the_letter_does_not_answer_it(self):
        rabbit = self.arrange("vantar")
        self.holders(G9001="Uppfödare")
        item, document, _ = self.other_case()
        self.reads(document, rabbit.number)
        before = inbox.now() - timedelta(days=2)
        db.InboxItem.update(received_at=before).where(db.InboxItem.id == item.id).execute()
        self.asks()
        self.ok(self.moves(item))
        self.assertEqual(self.case().state, "vantar_uppfodare")

    def test_the_photos_own_rabbit_goes_before_the_one_of_the_case(self):
        rabbit = self.arrange("vantar")
        other = self.other_rabbit()
        db.InboxItem.update(ref_data={inbox.RABBIT_PAGE: other.id}).where(
            db.InboxItem.id == self.queue_item.id
        ).execute()
        _, document = self.sent(rabbit)
        self.assertEqual(document.item_id, self.queue_item.id)
        self.assertEqual(inbox.sent_from(self.case(), document), rabbit.id)
        self.assertEqual((inbox.photo_waiting(rabbit.id), inbox.photo_waiting(other.id)), (True, False))

    def test_the_sender_is_told_also_when_an_answer_has_told_the_cases_own(self):
        rabbit = self.arrange("sald")
        item, _ = self.sent(rabbit, "kopare")
        case = self.case()
        with patch("utils.inbox.told_by_answers", side_effect=lambda one: one.id == case.id):
            inbox.tell_closed(case)
        told = db.Notice.select().where(db.Notice.kind == "klar")
        self.assertEqual([notice.item_id for notice in told], [item.id])

    def test_a_photo_taken_back_and_closed_by_hand_is_not_told_of(self):
        rabbit = self.arrange("sald")
        item, _ = self.sent(rabbit, "kopare")
        self.ok(self.undoes())
        inbox.take(db.InboxItem.get_by_id(item.id), self.manager, over=False)
        body = {"state": "dubblett", "duplicate_of": self.queue_item.id}
        self.ok(self.client.post(f"/api/v2/inkorg/{item.id}/lage", json=body))
        inbox.tell_closed(self.case())
        self.assertFalse(db.Notice.select().where(db.Notice.kind == "klar", db.Notice.item == item.id).exists())

    def test_a_move_waits_for_an_erasure_of_the_account_that_sent_the_photo(self):
        rabbit = self.arrange("vantar")
        with patch("blueprints.individual_v2_create.bring_to_waiting_case"):
            item, document = self.sent(rabbit)
        self.assertEqual(document.item_id, item.id)
        results, locked, release = {}, threading.Event(), threading.Event()

        def run(name, work):
            try:
                with db.DATABASE.atomic():
                    results[name] = work()
            except Exception as exc:  # pylint: disable=broad-except
                results[name] = exc
            finally:
                db.DATABASE.close()

        def erase():
            db.User.select().where(db.User.id == self.breeder.id).for_update().get()  # as erase_unlinked_account
            locked.set()
            assert release.wait(timeout=10)
            return inbox_purge.erase_user_from_inbox(self.breeder.id)

        erasure = threading.Thread(target=run, args=("erase", erase))
        erasure.start()
        self.assertTrue(locked.wait(timeout=10))
        move = threading.Thread(target=run, args=("move", lambda: move_answer.move(item.id, self.queue_item.id, None)))
        move.start()
        move.join(timeout=1.5)
        waited = move.is_alive()
        release.set()
        erasure.join(timeout=15)
        move.join(timeout=15)
        self.assertTrue(waited, "the move did not wait for the erasure")
        self.assertEqual((len(results["erase"]), results["move"].status), (1, 404))
