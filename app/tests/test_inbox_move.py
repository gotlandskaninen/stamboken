"""
#506: an item moves to the genebank its rabbit belongs to, by hand (POST …/genbank) and, while no one has it, by
the letter of the herd number on its certificates (Jonas 2026-12-17).

isort:skip_file
"""

import json
import threading
from unittest import mock

import utils.database as db  # noqa: E402
import utils.inbox as inbox  # noqa: E402
import utils.inbox_interpreter as interpreter  # noqa: E402
from herdbook import APP  # noqa: E402
from utils.inbox_proposal import build_proposal  # noqa: E402

from tests.inbox_fixtures import InboxTest, pdf, photo  # noqa: E402
from tests.test_inbox_interpretation import InterpretationTest  # noqa: E402

SAVED = "Något är redan sparat genom ärendet, så det kan inte flyttas."
WAITING = "Ärendet väntar på svar. Arbeta vidare med det innan du flyttar det."
OTHER = "Ärendet kan inte flyttas."
READ_M = {"genbanksnr": "M3", "ar_kull_individ": "2111", "namn": "Testa"}


class MoveTest(InboxTest):
    def setUp(self):
        super().setUp()
        self.gotland, self.mellerud = self.genebanks
        self.mellerud_manager = self.user("mman", ("manager", self.mellerud.id))
        db.User.update(v2_prod_access=True).where(db.User.id.in_([self.admin.id, self.mellerud_manager.id])).execute()

    def move(self, item, genebank):
        return self.post(f"/{item.id}/genbank", genebank_id=genebank.id)

    def moved(self, item):
        return [e.detail | {"user": e.user_id} for e in item.events.where(db.InboxEvent.kind == "flyttad")]


class TestMoveByHand(MoveTest):
    def test_a_handler_moves_the_item_and_leaves_it_to_those_who_work_there(self):
        item = self.item()
        inbox.take(item, self.manager, over=False)
        self.login("man")
        resp = self.move(item, self.mellerud)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        item = self.reload(item)
        self.assertEqual((item.genebank_id, item.state, item.assigned_to_id), (self.mellerud.id, "ny", None))
        self.assertIsNone(item.herd_id)  # its holder has no herd in Mellerud: Gotland's litters are no help there
        self.assertEqual(
            self.moved(item),
            [{"from": "gotland", "to": "mellerud", "herd_id": self.herds[0].id, "user": self.manager.id}],
        )

    def test_one_who_works_both_keeps_it(self):
        item = self.item()
        inbox.take(item, self.admin, over=False)
        self.login("admin")
        self.assertEqual(self.move(item, self.mellerud).status_code, 200)
        item = self.reload(item)
        self.assertEqual(
            (item.genebank_id, item.state, item.assigned_to_id), (self.mellerud.id, "tagen", self.admin.id)
        )

    def test_a_worker_of_either_genebank_moves_a_new_item(self):
        for username, there in (("mhjalp", self.mellerud), ("hjalp", self.mellerud)):
            with self.subTest(username=username):
                item = self.item()
                self.login(username)
                self.assertEqual(self.move(item, there).status_code, 200)
                self.assertEqual(self.reload(item).genebank_id, there.id)

    def test_an_item_someone_else_has_is_moved_by_her(self):
        item = self.item()
        inbox.take(item, self.manager, over=False)
        self.login("mman")
        resp = self.move(item, self.mellerud)
        self.assertEqual(resp.status_code, 409)
        self.assertIn("har ärendet och kan flytta det", resp.get_json()["detail"])
        self.assertEqual(self.reload(item).genebank_id, self.gotland.id)

    def test_one_who_works_neither_may_not(self):
        item = self.item()
        third = db.Genebank.create(name="Tredje")
        self.login("mhjalp")  # works Mellerud, not Gotland nor the third
        resp = self.move(item, third)
        self.assertEqual(resp.status_code, 403, resp.get_json())
        self.assertEqual(self.reload(item).genebank_id, self.gotland.id)

    def test_what_stays_where_it_is(self):
        cases = {
            "väntar": (lambda item: db.InboxItem.update(state="vantar_uppfodare"), WAITING),
            "stängd": (lambda item: db.InboxItem.update(state="skrap", closed_at=inbox.now()), "Posten är stängd."),
            "förfrågan": (lambda item: db.InboxItem.update(ref_type="individual"), OTHER),
            "årsrapportens fråga": (lambda item: db.InboxItem.update(ref_data={inbox.HELP: {"year": 2026}}), OTHER),
        }
        self.login("admin")
        for case, (change, text) in cases.items():
            with self.subTest(case=case):
                item = self.item()
                change(item).where(db.InboxItem.id == item.id).execute()
                resp = self.move(item, self.mellerud)
                self.assertEqual((resp.status_code, resp.get_json()["detail"]), (409, text))
        item = self.item()  # a sale request from it waits for the seller's answer, its handler working on
        rabbit = db.Individual.select().first()
        db.SaleRequest.create(
            individual=rabbit,
            from_herd=self.herds[1],
            to_herd=self.herds[0],
            sale_date="2026-12-01",
            inbox_item_id=item.id,
        )
        inbox.take(self.reload(item), self.admin, over=False)
        resp = self.move(item, self.mellerud)
        self.assertEqual((resp.status_code, resp.get_json()["detail"]), (409, WAITING))
        item = self.item()
        db.InboxDocument.update(individual=rabbit).where(db.InboxDocument.item == item.id).execute()
        resp = self.move(item, self.mellerud)
        self.assertEqual((resp.status_code, resp.get_json()["detail"]), (409, SAVED))
        self.assertEqual(self.reload(item).genebank_id, self.gotland.id)

    def test_the_holders_one_herd_there_becomes_the_items(self):
        membership = db.Membership.create(member_number=950)
        db.Herd.update(membership=membership).where(db.Herd.id.in_([self.herds[0].id, self.herds[2].id])).execute()
        item = self.item()  # for G1, whose holder also holds M3
        self.login("admin")
        self.assertEqual(self.move(item, self.mellerud).status_code, 200)
        self.assertEqual(self.reload(item).herd_id, self.herds[2].id)

    def test_never_the_uploaders_own_herd_for_anothers(self):
        holder = db.Membership.create(member_number=950)
        db.Herd.update(membership=holder).where(db.Herd.id == self.herds[0].id).execute()
        own = db.Membership.create(member_number=951)
        member = db.Member.create(first_name="Skötare", last_name="Egen", membership=own)
        db.Herd.update(membership=own).where(db.Herd.id.in_([self.herds[1].id, self.herds[2].id])).execute()
        item = self.item()  # for G1, sent by a keeper whose own herds are G2 and M3
        db.InboxItem.update(member=member).where(db.InboxItem.id == item.id).execute()
        inbox.take(self.reload(item), self.admin, over=False)
        self.login("admin")
        self.assertEqual(self.move(item, self.mellerud).status_code, 200)
        self.assertIsNone(self.reload(item).herd_id)
        # Codex: not the keeper's M3 to choose (a bought rabbit's buyer), nor her G2 on the way back
        self.assertFalse(self.client.get(f"/api/v2/inkorg/{item.id}").get_json().get("herd_choices"))
        self.assertEqual(self.post(f"/{item.id}/besattning", herd="M3").status_code, 400)
        self.assertEqual(self.move(item, self.gotland).status_code, 200)
        self.assertEqual(self.reload(item).herd_id, self.herds[0].id)

    def test_after_a_move_only_a_herd_there_may_be_chosen(self):
        membership = db.Membership.create(member_number=952)
        member = db.Member.create(first_name="Tre", last_name="Besättningar", membership=membership)
        db.Herd.update(membership=membership).where(db.Herd.id.in_([h.id for h in self.herds])).execute()
        db.Herd.create(genebank=self.mellerud, herd="M4", herd_name="Mellerudherd4", membership=membership)
        item = self.item()
        db.InboxItem.update(member=member, herd=None).where(db.InboxItem.id == item.id).execute()
        inbox.take(self.reload(item), self.admin, over=False)
        self.login("admin")
        self.assertEqual(self.move(item, self.mellerud).status_code, 200)
        detail = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()
        self.assertEqual([c["herd"] for c in detail["herd_choices"]], ["M3", "M4"])  # two there: none is given
        back = self.post(f"/{item.id}/besattning", herd="G1")
        self.assertEqual(back.status_code, 400, back.get_json())
        self.assertEqual(self.reload(item).genebank_id, self.mellerud.id)

    def test_the_readings_are_compared_with_the_new_genebank(self):
        item = self.item()
        document = item.documents.get()
        document.interpretation, document.interpretation_status = READ_M, "klar"
        document.proposal = build_proposal(READ_M, self.gotland.id, item.herd_id)
        document.save()
        self.login("admin")
        self.assertEqual(self.move(item, self.mellerud).status_code, 200)
        expected = build_proposal(READ_M, self.mellerud.id, item.herd_id)
        self.assertEqual(db.InboxDocument.get_by_id(document.id).proposal, expected)

    def test_the_notices_and_unsent_mail_follow_it(self):
        item = self.item()  # ny_post to Gotland's workers: its manager and its helper
        mail = {"recipient_kind": "inbox_sender", "recipient_id": self.owner.id, "priority": 1, "category": "T"}
        mail |= {"ref_type": "inbox_item", "ref_id": item.id, "genebank": self.gotland.id}
        queued = db.MailMessage.create(kind="inlasning.kvitto", **mail)
        sent = db.MailMessage.create(kind="inlasning.kvitto", status="sent", **mail)
        question = db.MailMessage.create(kind="inlasning.fraga", herd=self.herds[1], **mail)  # to G2's holder
        inbox.notify(self.manager, "svar", item)  # to Gotland's managers while no one has it
        inbox.notify(self.owner, "klar", item)  # to a person: it stays
        db.Notice.update(read_at=inbox.now()).where(db.Notice.user == self.helper.id).execute()  # read: it stays
        self.login("mhjalp")
        self.assertEqual(self.move(item, self.mellerud).status_code, 200)
        notices = {n.user_id for n in db.Notice.select().where(db.Notice.item == item.id, db.Notice.kind == "ny_post")}
        # the manager of Gotland only loses hers; the helper's was read; the mover is told nothing
        self.assertEqual(notices, {self.helper.id, self.mellerud_manager.id})
        self.assertEqual(db.MailMessage.get_by_id(queued.id).genebank_id, self.mellerud.id)
        self.assertEqual(db.MailMessage.get_by_id(sent.id).genebank_id, self.gotland.id)
        question = db.MailMessage.get_by_id(question.id)
        self.assertEqual((question.genebank_id, question.herd_id), (self.mellerud.id, self.herds[1].id))
        others = {
            (n.user_id, n.kind)
            for n in db.Notice.select().where(db.Notice.item == item.id, db.Notice.kind != "ny_post")
        }
        self.assertEqual(others, {(self.owner.id, "klar")})

    def test_back_where_it_was_those_who_read_it_then_are_told_again(self):
        item = self.item()
        db.Notice.update(read_at=inbox.now()).where(db.Notice.item == item.id).execute()
        self.login("admin")
        self.assertEqual(self.move(item, self.mellerud).status_code, 200)
        self.assertEqual(self.move(item, self.gotland).status_code, 200)
        unread = db.Notice.select().where(
            db.Notice.item == item.id, db.Notice.kind == "ny_post", db.Notice.read_at.is_null()
        )
        self.assertEqual({n.user_id for n in unread}, {self.manager.id, self.helper.id})

    def test_a_move_waits_while_the_item_is_shown(self):
        """Codex: its genebank and its proposals are read as one, so Gotland's register never shows in Mellerud."""
        item = self.item()
        document = item.documents.get()
        built = build_proposal(READ_M, self.gotland.id, item.herd_id)
        document.interpretation, document.interpretation_status, document.proposal = READ_M, "klar", built
        document.save()
        masked = {"fields": {k: {f: v[f] for f in ("source", "read") if f in v} for k, v in built["fields"].items()}}
        masked["checks"] = []
        self.assertNotEqual(masked, built)
        reader = APP.test_client(use_cookies=True)
        reader.post("/api/login", json={"username": "mhjalp", "password": "pass"})
        entered, release, result = threading.Event(), threading.Event(), {}
        real = inbox.documents_json

        def pause(*args, **kwargs):
            entered.set()
            release.wait(20)
            return real(*args, **kwargs)

        def show():
            try:
                result["detail"] = reader.get(f"/api/v2/inkorg/{item.id}").get_json()
            finally:
                db.DB_PROXY.close()

        def move():
            try:
                with APP.app_context(), db.DB_PROXY.atomic():
                    inbox.move_item(inbox.lock_item(item.id), self.admin, self.mellerud.id)
            finally:
                db.DB_PROXY.close()

        with mock.patch.object(inbox, "documents_json", pause):
            first = threading.Thread(target=show)
            first.start()
            self.assertTrue(entered.wait(20), "the detail never read its documents")
            second = threading.Thread(target=move)
            second.start()
            second.join(1.5)
            waiting = second.is_alive()
            release.set()
            first.join(30)
            second.join(30)
        self.assertTrue(waiting, "the move did not wait for the detail")
        detail = result["detail"]
        self.assertEqual((detail["genebank"], detail["documents"][0]["proposal"]), ("gotland", masked))
        self.assertEqual(self.reload(item).genebank_id, self.mellerud.id)

    def test_the_work_view_offers_the_move_to_whom_may(self):
        item = self.item()
        inbox.take(item, self.manager, over=False)
        self.login("man")
        detail = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()
        self.assertEqual(detail["genebank"], "gotland")
        self.assertEqual(detail["move_to"], [{"id": self.mellerud.id, "name": "mellerud", "loses": True}])
        self.login("mhjalp")  # someone else has it
        self.assertEqual(self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["move_to"], [])


class TestFollowTheRabbit(InterpretationTest, MoveTest):
    def test_a_new_item_moves_when_its_certificate_is_read(self):
        self.answer = READ_M
        item, (document,) = self.uploaded()
        interpreter.interpret_next()
        item = self.reload(item)
        self.assertEqual(item.genebank_id, self.mellerud.id)
        moved = [{"from": "gotland", "to": "mellerud", "herd_id": self.herds[0].id, "letter": "M", "user": None}]
        self.assertEqual(self.moved(item), moved)
        self.assertEqual(self.doc(document).proposal, build_proposal(READ_M, self.mellerud.id, item.herd_id))

    def test_not_until_every_certificate_is_read_and_all_say_the_same(self):
        self.answer = READ_M
        item, _ = self.uploaded(files=2)
        interpreter.interpret_next()
        self.assertEqual(self.reload(item).genebank_id, self.gotland.id)  # the second is not read yet
        self.answer = {**READ_M, "genbanksnr": "G1"}
        interpreter.interpret_next()
        self.assertEqual(self.reload(item).genebank_id, self.gotland.id)  # one M and one G: it stays

    def test_a_certificate_without_a_herd_number_keeps_it_where_it_is(self):
        """Codex: one with no number is the sender's herd's (Jonas 2026-12-17), so the two are mixed."""
        for second in ("", "Mira"):
            with self.subTest(second=second):
                self.answer = READ_M
                item, _ = self.uploaded(files=2)
                interpreter.interpret_next()
                self.answer = {**READ_M, "genbanksnr": second}
                interpreter.interpret_next()
                self.assertEqual(self.reload(item).genebank_id, self.gotland.id)

    def test_a_pdf_of_several_pages_is_one_certificate_read_on_its_first(self):
        db.User.update(email="owner@example.com", username="owner").where(db.User.id == self.owner.id).execute()
        self.login("owner")
        two = ("intyg.pdf", pdf(photo(seed=1), photo(seed=2)))
        resp = self.upload(two, transcription=json.dumps({"0": READ_M}))
        self.assertEqual(resp.status_code, 201, resp.get_json())
        item = db.InboxItem.get_by_id(resp.get_json()["item"]["id"])
        self.assertEqual((item.documents.count(), item.genebank_id), (2, self.mellerud.id))

    def test_a_certificate_that_could_not_be_read_keeps_it_where_it_is(self):
        self.answer = READ_M
        item, (first, _) = self.uploaded(files=2)
        db.InboxDocument.update(interpretation_status="misslyckad").where(db.InboxDocument.id == first.id).execute()
        interpreter.interpret_next()  # the second reads M; the first was never read
        self.assertEqual(self.reload(item).genebank_id, self.gotland.id)

    def test_only_a_herd_number_names_the_genebank(self):
        for read in ("Mira", "M3 / G1", "M2x"):  # Codex: a number read whole, or none
            with self.subTest(read=read):
                self.answer = {**READ_M, "genbanksnr": read}
                item, _ = self.uploaded()
                interpreter.interpret_next()
                self.assertEqual(self.reload(item).genebank_id, self.gotland.id)

    def test_the_holder_is_found_by_its_herd_not_its_code(self):
        """Codex: a herd code is unique within its genebank only; the move keeps the herd's id."""
        holder = db.Membership.create(member_number=954)
        db.Herd.update(membership=holder).where(db.Herd.id == self.herds[2].id).execute()  # M3
        other = db.Membership.create(member_number=955)
        db.Herd.create(genebank=self.gotland, herd="M3", herd_name="Samma kod", membership=other)
        db.Herd.create(genebank=self.gotland, herd="G7", herd_name="Den andres", membership=other)
        item = self.item(herd=2)  # for M3 of Mellerud
        self.login("admin")
        self.assertEqual(self.move(item, self.gotland).status_code, 200)  # its holder has none there
        self.assertEqual(self.move(item, self.mellerud).status_code, 200)
        self.assertEqual(self.reload(item).herd_id, self.herds[2].id)

    def test_an_item_someone_has_or_moved_back_stays(self):
        self.answer = READ_M
        item, _ = self.uploaded()
        inbox.take(self.reload(item), self.manager, over=False)
        interpreter.interpret_next()
        self.assertEqual(self.reload(item).genebank_id, self.gotland.id)
        other, (document,) = self.uploaded()
        db.InboxEvent.create(
            item=other, user=self.manager, kind="flyttad", detail={"from": "mellerud", "to": "gotland"}
        )
        interpreter.interpret_next()
        self.assertEqual(self.reload(other).genebank_id, self.gotland.id)

    def test_the_senders_own_reading_moves_it_before_the_receipt(self):
        db.User.update(email="owner@example.com", username="owner").where(db.User.id == self.owner.id).execute()
        self.login("owner")
        resp = self.upload(transcription=json.dumps({"0": READ_M}))
        self.assertEqual(resp.status_code, 201, resp.get_json())
        item = db.InboxItem.get_by_id(resp.get_json()["item"]["id"])
        self.assertEqual(item.genebank_id, self.mellerud.id)
        receipts = db.MailMessage.select().where(
            db.MailMessage.ref_type == "inbox_item", db.MailMessage.ref_id == item.id
        )
        self.assertEqual({m.genebank_id for m in receipts}, {self.mellerud.id})
        notified = {n.user_id for n in db.Notice.select().where(db.Notice.item == item.id, db.Notice.kind == "ny_post")}
        self.assertEqual(notified, {self.mellerud_helper.id, self.mellerud_manager.id})
