"""An answer that came in as an item of its own moves into the item it answers, and back (#412)."""

import threading
from datetime import date, timedelta
from unittest import mock

import utils.database as db
import utils.inbox as inbox
import utils.inbox_gmail as inbox_gmail
import utils.inbox_interpreter as interpreter
import utils.inbox_move_answer as move_answer
import utils.inbox_purge as purge
import utils.sale_request as sale_request
import utils.settings as settings

from tests.inbox_fixtures import encoded, photo
from tests.test_inbox_gmail import GmailTest, message

OTHER = "annan@example.net"


class TestMoveAnswer(GmailTest):
    def setUp(self):
        super().setUp()
        self.fake.deliver(message(body="Hej, ett intyg."))
        self.read()
        (self.target,) = self.items()
        db.InboxItem.update(genebank=self.herds[0].genebank_id, herd=self.herds[0]).where(
            db.InboxItem.id == self.target.id
        ).execute()
        self.login("hjalp")

    def asked(self, **detail):
        """The target waits for the answer to a question since eight days."""
        event = inbox.log_event(self.target, self.helper, "fraga", text="Färg?", to="avsandaren", **detail)
        since = inbox.now() - timedelta(days=8)
        db.InboxEvent.update(at=since).where(db.InboxEvent.id == event.id).execute()
        db.InboxItem.update(state="vantar_uppfodare", assigned_to=self.manager, state_changed_at=since).where(
            db.InboxItem.id == self.target.id
        ).execute()
        return event

    def reply(self, *images, sender=OTHER, auth=None):
        """A mail from another address with the case number in its subject: an item of its own."""
        auth = f"spf=pass smtp.mailfrom={sender}" if auth is None else auth
        subject = f"Re: Fråga (ärende {self.target.id})"
        files = [(f"foto{n}.jpg", "image/jpeg", encoded(image)) for n, image in enumerate(images)]
        self.fake.deliver(message(files=files, sender=sender, auth=auth, subject=subject, body="Svart."))
        self.read()
        item = self.items()[-1]
        self.assertNotEqual(item.id, self.target.id)
        item.received_at = inbox.now()  # the fake Gmail's mails are older than any question here
        item.save(only=[db.InboxItem.received_at])
        return item

    def move(self, item, to=None):
        return self.client.post(f"/api/v2/inkorg/{item.id}/flytta-svar", json={"to": to or self.target.id})

    def undo(self, event):
        return self.client.post(f"/api/v2/inkorg/{self.target.id}/angra-flytt", json={"event": event.id})

    def moved(self):
        return self.target.events.where(db.InboxEvent.kind == "svar").order_by(db.InboxEvent.id.desc()).get()

    def state(self, item):
        return db.InboxItem.get_by_id(item.id).state

    def test_the_answer_ends_the_wait_with_its_photo_and_the_mails_item_closes(self):
        question = self.asked()
        item = self.reply(photo())
        offered = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["answer_to"]
        self.assertEqual((offered["id"], offered["refusal"]), (self.target.id, None))
        self.assertEqual(offered["waiting_on"]["to"], "avsandaren")
        question = self.target.events.where(db.InboxEvent.kind == "fraga").get()
        address = self.reload(self.target).sender_address
        self.assertTrue(address)
        self.assertEqual(offered["asked"], {"text": question.detail["text"], "address": address})
        response = self.move(item)
        self.assertEqual((response.status_code, response.get_json()["id"]), (200, self.target.id))
        answer = self.moved().detail
        self.assertEqual((answer["text"].strip(), answer["question"]), ("Svart.", question.id))
        self.assertEqual((answer["moved_from"], answer["unknown_sender"]), (item.id, True))
        self.assertNotIn(OTHER, str(answer))  # never the address
        self.assertEqual(self.state(self.target), "tagen")
        self.assertEqual([d.id for d in self.target.documents if d.id in answer["documents"]], answer["documents"])
        closed = db.InboxItem.get_by_id(item.id)
        self.assertEqual((closed.state, closed.duplicate_of_id, closed.message), ("dubblett", self.target.id, None))
        self.assertEqual(closed.documents.count(), 0)
        notices = db.Notice.select().where(db.Notice.kind == "svar", db.Notice.item == self.target.id)
        self.assertEqual([n.user_id for n in notices], [self.manager.id])  # as for any answer

    def test_it_is_not_the_other_senders_in_mina_inskick(self):
        db.InboxItem.update(sender_user=self.owner).where(db.InboxItem.id == self.target.id).execute()
        self.asked()
        item = self.reply(photo())
        self.move(item)
        (mine,) = inbox.my_uploads(self.owner)
        self.assertNotIn("Svart.", str(mine))
        self.assertEqual(inbox._others_documents([self.target]), set(self.moved().detail["documents"]))

    def test_an_undone_move_restores_both_items_and_the_wait(self):
        self.asked()
        item = self.reply(photo())
        before = {i.id: (i.state, i.state_changed_at) for i in self.items()}
        documents = [d.id for d in item.documents]
        self.move(item)
        response = self.undo(self.moved())
        self.assertEqual((response.status_code, response.get_json()["id"]), (200, item.id))
        self.assertEqual({i.id: (i.state, i.state_changed_at) for i in self.items()}, before)
        back = db.InboxItem.get_by_id(item.id)
        self.assertEqual((back.message.strip(), back.duplicate_of_id, back.sender_address), ("Svart.", None, OTHER))
        self.assertEqual([d.id for d in back.documents], documents)
        self.assertFalse(self.target.events.where(db.InboxEvent.kind == "svar").exists())
        self.assertEqual(self.move(back).status_code, 200)  # and may be moved again

    def test_an_undone_move_restores_the_days_the_handlers_had_chosen(self):
        self.asked()
        item = self.reply()
        days = [inbox.stockholm_day(inbox.now()) + timedelta(days=n) for n in (3, 5)]
        db.InboxItem.update(state="tagen", assigned_to=self.helper, assigned_at=inbox.now()).where(
            db.InboxItem.id == item.id
        ).execute()
        for each, day in zip((item, self.target), days, strict=True):
            db.InboxItem.update(follow_up_on=day).where(db.InboxItem.id == each.id).execute()
        self.assertEqual(self.move(item).status_code, 200)
        self.assertEqual([self.reload(i).follow_up_on for i in (item, self.target)], [None, None])
        db.InboxItem.update(follow_up_on=days[1] + timedelta(days=30)).where(
            db.InboxItem.id == self.target.id
        ).execute()
        inbox.log_event(self.target, self.manager, "paminnelse")  # does not keep the wait from coming back
        self.assertEqual(self.undo(self.moved()).status_code, 200)
        self.assertEqual([self.reload(i).follow_up_on for i in (item, self.target)], days)
        self.assertEqual(self.state(self.target), "vantar_uppfodare")

    def test_an_undone_move_leaves_a_state_changed_since(self):
        self.asked()
        self.move(self.reply())
        db.InboxItem.update(state="tagen").where(db.InboxItem.id == self.target.id).execute()
        inbox.log_event(self.target, self.manager, "lage", to="tagen")
        self.assertEqual(self.undo(self.moved()).status_code, 200)
        self.assertEqual(self.state(self.target), "tagen")

    def test_a_saved_photo_stops_the_move_and_its_undo(self):
        item = self.reply(photo())
        document = item.documents.get()
        individual = db.Individual.select().first()
        link = db.InboxDocument.update(individual=individual).where(db.InboxDocument.id == document.id)
        link.execute()
        self.assertEqual(self.move(item).status_code, 409)
        db.InboxDocument.update(individual=None).where(db.InboxDocument.id == document.id).execute()
        self.assertEqual(self.move(item).status_code, 200)
        link.execute()
        self.assertEqual(self.undo(self.moved()).status_code, 409)
        self.assertEqual(self.state(item), "dubblett")

    def test_only_into_the_open_item_it_may_be_about_and_by_one_who_works_there(self):
        item = self.reply()
        other = db.InboxItem.create(kind="mail", genebank=self.target.genebank_id)
        self.assertEqual(self.move(item, other.id).status_code, 409)
        self.assertEqual(self.move(item, "1").status_code, 400)
        db.InboxItem.update(assigned_to=self.manager, state="tagen").where(db.InboxItem.id == item.id).execute()
        self.assertEqual(self.move(item).status_code, 409)  # a colleague's
        db.InboxItem.update(assigned_to=None, state="ny").where(db.InboxItem.id == item.id).execute()
        db.InboxItem.update(state="klar").where(db.InboxItem.id == self.target.id).execute()
        self.assertEqual(self.move(item).status_code, 409)
        db.InboxItem.update(state="ny").where(db.InboxItem.id == self.target.id).execute()
        self.login("mhjalp")
        self.assertEqual(self.move(item).status_code, 409)
        self.assertIsNone(self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["answer_to"])
        self.assertEqual(self.state(item), "ny")

    def test_a_mail_gmail_did_not_confirm_says_so(self):
        self.move(self.reply(auth=""))
        self.assertTrue(self.moved().detail["unverified"])

    def test_erasing_the_sender_takes_the_text_and_the_photo_also_when_known_only_later(self):
        for known_later, herd in ((False, self.herds[1]), (True, self.herds[2])):
            with self.subTest(known_later=known_later):
                member = self.holder(herd)
                item = self.reply(photo())
                sender = db.InboxItem.update(member=None if known_later else member).where(db.InboxItem.id == item.id)
                sender.execute()
                self.move(item)
                event = self.moved()
                (document,) = event.detail["documents"]
                db.InboxItem.update(member=member).where(db.InboxItem.id == item.id).execute()
                path = db.InboxDocument.get_by_id(document).original_path
                self.assertIn(path, purge.erase_person_from_inbox(member))
                self.assertNotIn("text", db.InboxEvent.get_by_id(event.id).detail)
                self.assertIsNone(db.InboxDocument.get_by_id(document).original_path)
                self.assertTrue(db.InboxItem.select().where(db.InboxItem.id == self.target.id).exists())

    def test_it_is_purged_with_the_item_it_lies_in_not_with_the_one_it_came_in_as(self):
        item = self.reply()
        self.move(item)
        event = self.moved()
        later = inbox.now() + timedelta(days=31 * 14)
        purge.purge_messages(later)
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.id == item.id).exists())
        self.assertIn("text", db.InboxEvent.get_by_id(event.id).detail)
        self.assertEqual(self.undo(event).status_code, 409)

    def test_the_sender_of_a_kept_photo_is_found_by_an_erasure_after_the_purges(self):
        member = self.holder(self.herds[1])
        item = self.reply(photo())
        self.set(item, member=member)
        self.move(item)
        (document,) = self.moved().detail["documents"]
        db.InboxDocument.update(doc_type="annat").where(db.InboxDocument.id == document).execute()
        later = inbox.now() + timedelta(days=31 * 14)
        purge.purge_originals(later)
        purge.purge_messages(later)
        self.assertNotIn("sender_member", self.moved().detail)
        path = db.InboxDocument.get_by_id(document).original_path
        self.assertIsNotNone(path)
        self.assertIn(path, purge.erase_person_from_inbox(member))
        purge.purge_messages(later)  # with the photo gone it goes as any other
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.id == item.id).exists())

    def set(self, item, **values):
        db.InboxItem.update(**values).where(db.InboxItem.id == item.id).execute()

    def test_the_address_stays_for_an_undo_until_the_sweep_after_30_days(self):
        item = self.reply()
        self.move(item)
        inbox_gmail.release_senders()
        self.assertEqual(self.reload(item).sender_address, OTHER)
        self.assertEqual(self.undo(self.moved()).status_code, 200)
        self.assertEqual(self.reload(item).sender_address, OTHER)
        self.move(item)
        inbox_gmail.release_senders(inbox.now() + timedelta(days=31))
        self.assertIsNone(self.reload(item).sender_address)

    def test_no_undo_while_a_sale_request_from_the_photo_waits(self):
        self.move(self.reply(photo()))
        event = self.moved()
        (document,) = event.detail["documents"]
        request = db.SaleRequest.create(
            individual=db.Individual.select().first(),
            from_herd=self.herds[1],
            to_herd=self.herds[0],
            sale_date=date(2026, 6, 1),
            inbox_item_id=self.target.id,
        )
        inbox.log_event(self.target, self.helper, inbox.SALE_REQUEST_EVENT, request=request.id, document=document)
        self.assertEqual(self.undo(event).status_code, 409)
        self.assertEqual(db.InboxDocument.get_by_id(document).item_id, self.target.id)
        db.SaleRequest.update(state="atertagen").where(db.SaleRequest.id == request.id).execute()
        self.assertEqual(self.undo(event).status_code, 200)

    def test_a_photo_moved_while_it_is_read_is_read_again_in_its_new_item(self):
        item = self.reply(photo())
        document = item.documents.get()
        # the first try failed, so this is the last one
        db.InboxDocument.update(interpretation_status="vantar", doc_type="intyg", attempts=1).where(
            db.InboxDocument.item == item.id
        ).execute()
        read = []

        def model(_image, _schema):
            if not read:
                self.assertEqual(self.move(item).status_code, 200)
            read.append(1)
            return {"genbanksnr": "G1", "namn": "Kulla"}

        with (
            mock.patch.object(settings.interpretation, "interpreter", "gemma"),
            mock.patch.dict(interpreter.INTERPRETERS, {"gemma": model}),
        ):
            interpreter.interpret_next()
            self.assertEqual(db.InboxDocument.get_by_id(document.id).interpretation_status, "vantar")
            with mock.patch.object(interpreter, "build_proposal", wraps=interpreter.build_proposal) as built:
                interpreter.interpret_next()
        self.assertEqual(built.call_args.args[1:3], (self.herds[0].genebank_id, self.herds[0].id))
        self.assertEqual(db.InboxDocument.get_by_id(document.id).interpretation_status, "klar")

    def test_a_moved_photos_transcription_is_checked_against_the_herd_it_lies_in(self):
        own = db.InboxDocument.create(
            item=self.target, sha256="1" * 64, mime="image/jpeg", transcription={"namn": "Lotta"}
        )
        item = self.reply(photo())
        document = item.documents.get()
        db.InboxDocument.update(transcription={"namn": "Olle"}).where(db.InboxDocument.id == document.id).execute()

        def lies_in(reading, where, _photo):
            return {"built": [reading["namn"], where.id, where.herd_id]}

        with mock.patch.object(inbox.transcription, "propose", side_effect=lies_in) as propose:
            self.assertEqual(self.move(item).status_code, 200)
            moved = db.InboxDocument.get_by_id(document.id).transcription_proposal
            self.assertEqual(moved, {"built": ["Olle", self.target.id, self.herds[0].id]})
            self.assertEqual(self.undo(self.moved()).status_code, 200)
            back = db.InboxDocument.get_by_id(document.id).transcription_proposal
            self.assertEqual(back, {"built": ["Olle", item.id, item.herd_id]})
            self.assertEqual(propose.call_count, 2)
        self.assertIsNone(db.InboxDocument.get_by_id(own.id).transcription_proposal)  # the target's own stays

    def test_a_mail_from_before_the_question_does_not_end_its_wait(self):
        for state in ("vantar_uppfodare", "ofullstandig"):
            with self.subTest(state=state):
                item = self.reply()
                self.set(item, received_at=inbox.now() - timedelta(days=9))
                self.asked()
                self.set(self.target, state=state)
                before = self.reload(self.target)
                self.assertEqual(self.move(item).status_code, 200)
                after = self.reload(self.target)
                self.assertEqual((after.state, after.state_changed_at), (state, before.state_changed_at))
                self.assertIsNone(self.moved().detail["question"])
                self.set(self.target, state="tagen")

    def test_a_move_waits_for_an_erasure_of_the_sender(self):
        member = self.holder(self.herds[1])
        item = self.reply(photo())
        self.set(item, member=member)
        user, results = db.User.get_by_id(self.helper.id), []
        locked, release = threading.Event(), threading.Event()

        def run(work):
            try:
                with db.DATABASE.atomic():
                    results.append(work())
            except Exception as exc:  # pylint: disable=broad-except
                results.append(exc)
            finally:
                db.DATABASE.close()

        def erase():
            db.Member.select().where(db.Member.id == member.id).for_update().get()  # as matrikel.anonymize_person
            locked.set()
            assert release.wait(timeout=10)
            return purge.erase_person_from_inbox(member)

        erasure = threading.Thread(target=run, args=(erase,))
        erasure.start()
        self.assertTrue(locked.wait(timeout=10))
        move = threading.Thread(target=run, args=(lambda: move_answer.move(item.id, self.target.id, user),))
        move.start()
        move.join(timeout=1.5)
        self.assertTrue(move.is_alive(), "the move did not wait for the erasure")
        release.set()
        erasure.join(timeout=15)
        move.join(timeout=15)
        self.assertEqual((len(results[0]), results[1].status), (1, 404))
        self.assertFalse(self.target.events.where(db.InboxEvent.kind == "svar").exists())
        self.assertFalse(db.InboxDocument.select().where(db.InboxDocument.original_path.in_(results[0])).exists())

    def test_the_purge_leaves_an_answer_that_came_after_it_chose_the_old_items(self):
        item = self.reply(photo())
        db.InboxDocument.update(doc_type="intyg").where(db.InboxDocument.item == item.id).execute()
        self.set(self.target, received_at=inbox.now() - timedelta(days=31 * 60))
        lock, moved = purge._lock, []

        def late(items):
            if not moved:
                moved.append(move_answer.move(item.id, self.target.id, db.User.get_by_id(self.helper.id)).id)
            return lock(items)

        with mock.patch.object(purge, "_lock", side_effect=late):
            purge.purge_originals(inbox.now())
        self.assertEqual(moved, [self.target.id])
        answer = self.moved().detail
        self.assertIn("text", answer)
        self.assertIsNotNone(db.InboxDocument.get_by_id(answer["documents"][0]).original_path)

    def test_the_subject_and_file_names_move_with_the_text(self):
        item = self.reply()
        arrival = item.events.where(db.InboxEvent.kind == "inkommen").get()
        arrival.detail = {**arrival.detail, "not_saved": ["brev.docx"]}
        arrival.save()
        before = arrival.detail
        self.assertIn("subject", before)
        self.move(item)
        left = db.InboxEvent.get_by_id(arrival.id).detail
        self.assertFalse({"subject", "not_saved"} & left.keys())
        self.assertEqual(left["maybe_item"], self.target.id)
        answer = self.moved()
        self.assertEqual((answer.detail["subject"], answer.detail["not_saved"]), (before["subject"], ["brev.docx"]))
        self.undo(answer)
        self.assertEqual(db.InboxEvent.get_by_id(arrival.id).detail, before)

    def test_a_members_photo_is_not_the_colleagues_whose_item_it_moves_into(self):
        own = self.target.events.where(db.InboxEvent.kind == "inkommen").get()
        own.detail = {**own.detail, "colleague": True}
        own.save()
        item = self.reply(photo())
        document = item.documents.get().id
        self.move(item)
        self.assertNotIn(document, sale_request.from_colleague(self.reload(self.target)))

    def test_an_answer_from_a_shared_address_names_no_one(self):
        member = self.holder(self.herds[1], first_name="Vera")
        for shared, name in ((False, "Vera Innehavare"), (True, None)):
            with self.subTest(shared=shared):
                item = self.reply()
                self.set(item, member=member)
                arrival = item.events.where(db.InboxEvent.kind == "inkommen").get()
                arrival.detail = {**arrival.detail, **({"shared_address": True} if shared else {})}
                arrival.save()
                self.move(item)
                event = self.moved()
                self.assertEqual(inbox.reply_names([event])[event.id], name)
                self.assertEqual(event.detail["sender_member"], member.id)  # an erasure finds it all the same

    def test_mina_inskick_does_not_count_the_moved_photo(self):
        self.set(self.target, sender_user=self.owner)
        (before,) = inbox.my_uploads(self.owner)
        self.move(self.reply(photo()))
        (after,) = inbox.my_uploads(self.owner)
        self.assertEqual(after["documents"], before["documents"])

    def test_no_photo_moves_where_none_can_be_saved(self):
        self.set(self.target, ref_type="kopanmalan")
        self.assertEqual(self.move(self.reply(photo())).status_code, 409)
        self.assertEqual(self.move(self.reply()).status_code, 200)

    def test_an_item_that_waits_for_something_itself_does_not_move(self):
        item = self.reply()
        for state in ("vantar_uppfodare", "ofullstandig", "vantar_foralder", "hos_genbanksansvarig"):
            with self.subTest(state=state):
                self.set(item, state=state)
                self.assertEqual(self.move(item).status_code, 409)

    def test_a_later_mail_about_the_moved_one_is_about_the_item_it_lies_in(self):
        first, second = self.reply(), self.reply()
        arrival = second.events.where(db.InboxEvent.kind == "inkommen").get()
        arrival.detail = {**arrival.detail, "maybe_item": first.id}
        arrival.save()
        self.move(first)
        self.assertEqual(self.move(second).status_code, 200)
        self.fake.deliver(message(sender=OTHER, auth="", subject=f"Re: Fråga (ärende {first.id})", body="En sak till."))
        self.read()
        third = self.items()[-1].events.where(db.InboxEvent.kind == "inkommen").get()
        self.assertEqual(third.detail["maybe_item"], self.target.id)

    def test_a_duplicate_closed_by_hand_still_stands_as_maybe_an_answer(self):
        by_hand, moved = self.reply(), self.reply()
        self.set(by_hand, state="dubblett", closed_at=inbox.now(), duplicate_of=self.target)
        self.move(moved)
        self.assertEqual([r["id"] for r in inbox.maybe_replies(self.reload(self.target))], [by_hand.id])

    def test_the_emptied_item_opens_again_only_by_the_undo(self):
        item = self.reply()
        self.move(item)
        self.login("man")
        response = self.client.post(f"/api/v2/inkorg/{item.id}/lage", json={"state": "tagen"})
        self.assertEqual(response.status_code, 409)
        self.assertIn("Ångra flytten", response.get_json()["detail"])
        self.assertEqual(self.undo(self.moved()).status_code, 200)

    def test_an_undo_wakes_an_item_that_waited_for_the_moved_photos_parent(self):
        self.move(self.reply(photo()))
        event = self.moved()
        db.InboxDocument.update(waiting_for=["G9-2511"]).where(
            db.InboxDocument.id.in_(event.detail["documents"])
        ).execute()
        self.set(self.target, state="vantar_foralder")
        inbox.log_event(self.target, self.helper, "lage", to="vantar_foralder")
        self.assertEqual(self.undo(event).status_code, 200)
        self.assertEqual(self.state(self.target), "tagen")

    def test_an_undo_gives_the_item_back_only_to_a_handler_who_may_have_it(self):
        since = inbox.now() - timedelta(days=2)
        for leaves in (False, True):
            with self.subTest(leaves=leaves):
                item = self.reply()
                self.set(item, state="tagen", assigned_to=self.helper, assigned_at=since)
                self.move(item)
                self.login("man")
                may = mock.patch.object(inbox, "can_handle", side_effect=lambda user, _: user.id != self.helper.id)
                if leaves:
                    may.start()
                    self.addCleanup(may.stop)
                self.assertEqual(self.undo(self.moved()).status_code, 200)
                back = self.reload(item)
                expected = ("ny", None, None) if leaves else ("tagen", self.helper.id, since)
                self.assertEqual((back.state, back.assigned_to_id, back.assigned_at), expected)
                self.login("hjalp")

    def test_an_undo_queues_the_cancelled_request_for_what_is_missing_again(self):
        self.login("hjalp")
        self.post(f"/{self.target.id}/ta")
        response = self.post(f"/{self.target.id}/lage", state="ofullstandig", note="Bilden saknas.")
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        mails = db.MailMessage.select().where(db.MailMessage.kind == "inlasning.ofullstandig")
        self.move(self.reply())
        self.assertEqual(self.state(self.target), "tagen")
        db.MailMessage.update(status="cancelled", last_error=inbox.MAIL_NO_LONGER_RELEVANT).where(
            db.MailMessage.id == mails.get().id
        ).execute()
        self.assertEqual(self.undo(self.moved()).status_code, 200)
        self.assertEqual((self.state(self.target), mails.get().status), ("ofullstandig", "queued"))

    def test_a_late_reply_to_an_earlier_question_does_not_answer_the_new_one(self):
        first = self.asked()
        self.set(self.target, state="tagen")
        sent = db.MailMessage(
            kind="inlasning.fraga",
            recipient_kind="inbox_sender",
            recipient_id=self.target.id,
            params={"event_id": first.id, "item_id": self.target.id},
            ref_type="inbox_item",
            ref_id=self.target.id,
        )
        self.asked()
        with mock.patch.object(inbox_gmail, "_our_mail_about_an_item", return_value=sent):
            item = self.reply()
        self.assertEqual(self.move(item).status_code, 200)
        self.assertEqual(self.moved().detail["question"], first.id)
        self.assertEqual(self.state(self.target), "vantar_uppfodare")

    def test_two_moves_undone_in_either_order_restore_the_wait(self):
        for order in ((0, 1), (1, 0)):
            with self.subTest(order=order):
                self.asked()
                before = self.reload(self.target)
                events = []
                for _ in range(2):
                    self.assertEqual(self.move(self.reply()).status_code, 200)
                    events.append(self.moved())
                self.assertEqual(self.state(self.target), "tagen")
                for n in order:
                    self.assertEqual(self.undo(events[n]).status_code, 200)
                after = self.reload(self.target)
                self.assertEqual((after.state, after.state_changed_at), (before.state, before.state_changed_at))

    def test_a_day_chosen_between_two_moves_comes_back_in_either_order(self):
        for order in ((0, 1), (1, 0)):
            with self.subTest(order=order):
                earlier = self.asked()
                self.asked()
                state = self.reload(self.target).state_changed_at
                with mock.patch.object(move_answer, "_question", return_value=earlier.id):  # not the one waited for
                    self.assertEqual(self.move(self.reply()).status_code, 200)
                events = [self.moved()]
                self.assertEqual(self.state(self.target), "vantar_uppfodare")
                day = inbox.stockholm_day(inbox.now()) + timedelta(days=9)
                db.InboxItem.update(follow_up_on=day).where(db.InboxItem.id == self.target.id).execute()
                inbox.log_event(self.target, self.manager, "paminnelse", on=day.isoformat())
                self.assertEqual(self.move(self.reply()).status_code, 200)
                events.append(self.moved())
                self.assertIsNone(self.reload(self.target).follow_up_on)
                for n in order:
                    self.assertEqual(self.undo(events[n]).status_code, 200)
                after = self.reload(self.target)
                self.assertEqual((after.state_changed_at, after.follow_up_on), (state, day))

    def test_undoing_the_answer_alone_waits_again_when_the_other_mail_is_older_than_the_question(self):
        for order in ("answer first", "older first"):
            with self.subTest(order=order):
                self.asked()
                before = self.reload(self.target)
                day = inbox.stockholm_day(inbox.now()) + timedelta(days=9)
                db.InboxItem.update(follow_up_on=day).where(db.InboxItem.id == self.target.id).execute()
                answer, older = self.reply(), self.reply()
                self.set(older, received_at=before.state_changed_at - timedelta(days=1))
                events = {}
                for item in (answer, older) if order == "answer first" else (older, answer):
                    self.assertEqual(self.move(item).status_code, 200)
                    events[item.id] = self.moved()
                self.assertEqual(self.state(self.target), "tagen")
                for item in (answer, older):  # the older one's own undo leaves the wait
                    self.assertEqual(self.undo(events[item.id]).status_code, 200)
                    after = self.reload(self.target)
                    self.assertEqual(
                        (after.state, after.state_changed_at, after.follow_up_on),
                        ("vantar_uppfodare", before.state_changed_at, day),
                    )

    def test_an_undone_move_takes_back_a_mail_that_came_in_between(self):
        first = self.reply()
        self.move(first)
        self.fake.deliver(message(sender=OTHER, auth="", subject=f"Re: Fråga (ärende {first.id})", body="En sak till."))
        self.read()
        later = self.items()[-1]
        self.assertEqual(move_answer.maybe_about(later).id, self.target.id)
        self.undo(self.moved())
        self.assertEqual(move_answer.maybe_about(later).id, first.id)
        self.assertEqual([r["id"] for r in inbox.maybe_replies(self.reload(first))], [later.id])

    def test_a_question_sent_after_an_undone_move_goes_without_its_photo(self):
        self.move(self.reply(photo()))
        answer = self.moved()
        (document,) = answer.detail["documents"]
        crop = {"x": 0, "y": 0, "w": 0.5, "h": 0.5}
        question = self.asked(document=document, crop=crop, rotation=0)
        params = {"event_id": question.id, "item_id": self.target.id}
        self.assertTrue(inbox_gmail._question_mail(params)["crop"])
        self.assertEqual(self.undo(answer).status_code, 200)
        mail = inbox_gmail._question_mail(params)
        self.assertEqual((mail["crop"], mail["attachments"]), (False, []))

    def test_an_undone_move_takes_its_own_notice_back(self):
        self.asked()
        notices = db.Notice.select().where(db.Notice.kind == "svar", db.Notice.item == self.target.id)
        inbox.notify(self.manager, "svar", self.target)  # of an answer before it
        before = [notice.id for notice in notices]
        self.move(self.reply())
        event = self.moved()
        inbox.notify(self.manager, "svar", self.target)  # and one after it
        ids = sorted(notice.id for notice in notices.clone())
        self.undo(event)
        self.assertEqual(sorted(notice.id for notice in notices.clone()), [before[0], ids[-1]])

    def test_a_mail_read_before_the_marks_of_its_sender_gets_them_at_the_move(self):
        member = self.holder(self.herds[1], first_name="Vera")
        item = self.reply()
        self.set(item, member=member)
        arrival = item.events.where(db.InboxEvent.kind == "inkommen").get()
        arrival.detail = {k: v for k, v in arrival.detail.items() if k not in ("colleague", "shared_address")}
        arrival.save()
        with mock.patch.object(inbox, "own_address", return_value=False):
            self.move(item)
        detail = self.moved().detail
        self.assertEqual((detail["colleague"], detail["shared_address"]), (False, True))

    def test_a_forwarded_mail_still_says_so(self):
        item = self.reply()
        arrival = item.events.where(db.InboxEvent.kind == "inkommen").get()
        arrival.detail = {**arrival.detail, "forwarded": True}
        arrival.save()
        self.move(item)
        self.assertTrue(self.moved().detail["forwarded"])

    def test_an_erasure_locks_the_item_before_the_answer_in_it(self):
        member = self.holder(self.herds[1])
        item = self.reply(photo())
        self.set(item, member=member)
        self.move(item)
        answer, results = self.moved(), []

        def erase():
            try:
                with db.DATABASE.atomic():
                    results.append(purge.erase_person_from_inbox(member))
            except Exception as exc:  # pylint: disable=broad-except
                results.append(exc)
            finally:
                db.DATABASE.close()

        erasure = threading.Thread(target=erase)
        with db.DATABASE.atomic():  # as …/radera-original: the item, then its events
            inbox.lock_item(self.target.id)
            erasure.start()
            erasure.join(timeout=1.5)
            self.assertTrue(erasure.is_alive(), "the erasure did not wait for the item")
            db.InboxEvent.select().where(db.InboxEvent.id == answer.id).for_update("FOR UPDATE NOWAIT").get()
        erasure.join(timeout=15)
        self.assertEqual(len(results[0]), 1)
