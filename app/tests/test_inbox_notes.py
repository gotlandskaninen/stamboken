"""Internal notes (#403), "Varför?" (#402) and the reminders of a waiting item (#407).

Synthetic data only.

isort:skip_file
"""

from datetime import timedelta
from unittest import mock

import utils.database as db  # noqa: E402
import utils.inbox as inbox  # noqa: E402
import utils.inbox_purge as purge  # noqa: E402
import utils.mail as mail  # noqa: E402

from tests.test_inbox_purge import MINUTE, NOW, PurgeTest  # noqa: E402

SECRET = "lovade skicka baksidan"


class NoteTest(PurgeTest):
    def setUp(self):
        super().setUp()
        self.member = db.Member.create(
            first_name="Notis",
            last_name="Test",
            email="notis@example.com",
            role="huvudmedlem",
            membership=db.Membership.create(member_number=991),
        )
        db.Herd.update(membership=self.member.membership).where(db.Herd.id == self.herds[0].id).execute()

    def taken(self, state="tagen", **fields):
        item = self.item()
        db.InboxItem.update(state=state, assigned_to=self.helper, **fields).where(db.InboxItem.id == item.id).execute()
        return self.reload(item)

    def note(self, item, about="ingen", text=SECRET, at=None):
        event = inbox.add_note(item, self.helper, text, about)
        if at:
            db.InboxEvent.update(at=at).where(db.InboxEvent.id == event.id).execute()
        return event

    def notes(self, item):
        return list(item.events.where(db.InboxEvent.kind == "anteckning"))


class TestNotes(NoteTest):
    def test_a_helper_without_the_item_writes_and_it_changes_nothing_else(self):
        item = self.taken()
        db.InboxItem.update(assigned_to=self.manager).where(db.InboxItem.id == item.id).execute()
        self.login("hjalp")
        resp = self.post(f"/{item.id}/anteckning", text=f"  {SECRET} ", about="avsandaren")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        after = self.reload(item)
        self.assertEqual((after.state, after.assigned_to_id), ("tagen", self.manager.id))
        detail = self.notes(item)[0].detail
        self.assertEqual(detail["anteckning"], SECRET)
        self.assertEqual(detail["about_user"], self.owner.id)

    def test_the_holder_is_stored_by_id_from_the_item_not_the_request(self):
        item = self.taken()
        self.login("hjalp")
        resp = self.post(f"/{item.id}/anteckning", text=SECRET, about="innehavaren", about_member=999999)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.notes(item)[0].detail["about_member"], self.member.id)

    def test_refusals(self):
        item = self.taken()
        self.login("mhjalp")  # reads the whole queue, works the other genebank
        self.assertEqual(self.post(f"/{item.id}/anteckning", text=SECRET, about="ingen").status_code, 403)
        self.login("owner")
        self.assertEqual(self.post(f"/{item.id}/anteckning", text=SECRET, about="ingen").status_code, 403)
        self.login("hjalp")
        for body in ({"text": "  ", "about": "ingen"}, {"text": SECRET}, {"text": "x" * 2001, "about": "ingen"}):
            self.assertEqual(self.post(f"/{item.id}/anteckning", **body).status_code, 400, body)
        self.assertEqual(self.notes(item), [])

    def test_a_note_and_a_reason_stay_when_the_item_is_reopened(self):
        item = self.taken()
        self.note(item)
        inbox.change_state(item, self.helper, "skrap", note="samma som förra")
        self.login("man")  # only the manager and admin reopen
        resp = self.post(f"/{item.id}/lage", state="tagen")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.reload(item).state, "tagen")
        seen = str(self.client.get(f"/api/v2/inkorg/{item.id}").get_json())
        self.assertIn(SECRET, seen)
        self.assertIn("samma som förra", seen)

    def test_only_those_who_work_the_genebank_see_it_and_never_the_sender(self):
        item = self.taken()
        self.note(item, "avsandaren")
        inbox.change_state(item, self.helper, "hos_genbanksansvarig", note="vet inte vem uppfödaren är")
        self.login("hjalp")
        seen = str(self.client.get(f"/api/v2/inkorg/{item.id}").get_json())
        self.assertIn(SECRET, seen)
        self.assertIn("vet inte vem", seen)
        self.login("mhjalp")
        resp = self.client.get(f"/api/v2/inkorg/{item.id}")
        self.assertEqual(resp.status_code, 200)
        self.assertNotIn(SECRET, str(resp.get_json()))
        self.assertNotIn("vet inte vem", str(resp.get_json()))
        self.assertIsNone(resp.get_json()["note_choices"])
        self.login("owner")
        mine = str(self.client.get("/api/v2/inkorg/mina-inskick").get_json())
        self.assertNotIn(SECRET, mine)
        self.assertNotIn("vet inte vem", mine)

    def test_no_mail_quotes_it(self):
        item = self.taken()
        self.note(item, "avsandaren")

        def mails():
            return [str(mail.MAIL_KINDS[m.kind].build(m.params)) for m in db.MailMessage.select()]

        db.User.update(email="owner@example.com").where(db.User.id == self.owner.id).execute()
        inbox.change_state(item, self.helper, "ofullstandig", note="Baksidan saknas")
        built = mails()  # while the item still is incomplete
        self.login("hjalp")
        self.post(f"/{item.id}/ta")
        resp = self.post(f"/{item.id}/svara", text="Hej, kan du skicka den?")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        built += mails()
        self.assertIn("kan du skicka", " ".join(built))
        self.assertIn("Baksidan saknas", " ".join(built))
        self.assertNotIn(SECRET, " ".join(built))

    def test_a_note_keeps_a_colleagues_undo_and_the_stall(self):
        item = self.taken()
        self.login("hjalp")
        undo = self.post(f"/{item.id}/slapp").get_json()["undo"]
        self.note(self.reload(item))
        self.assertEqual(self.client.post("/api/v2/inkorg/angra", json={"undo": undo}).status_code, 200)
        db.InboxItem.update(state_changed_at=NOW - timedelta(days=15)).where(db.InboxItem.id == item.id).execute()
        db.InboxEvent.update(at=NOW - timedelta(days=15)).where(db.InboxEvent.kind != "anteckning").execute()
        db.InboxEvent.update(at=NOW - MINUTE).where(db.InboxEvent.kind == "anteckning").execute()
        self.assertEqual(purge.mark_stalled(NOW), 1)


class TestAsk(NoteTest):
    """#409: the handler asks a colleague to look at the item, which stays with the handler."""

    def ask(self, item, to=None, status=200, **body):
        self.login("hjalp")
        resp = self.post(f"/{item.id}/anteckning", text=SECRET, about="ingen", ask=(to or self.manager).id, **body)
        self.assertEqual(resp.status_code, status, resp.get_json())
        return self.notes(item)[-1] if status == 200 else None

    def answer(self, item, question, text="Det ser rätt ut.", status=200, username="man"):
        self.login(username)
        resp = self.post(f"/{item.id}/anteckning", text=text, answers=question.id)
        self.assertEqual(resp.status_code, status, resp.get_json())

    def mine(self, item, user=None):
        """The group of the item in the user's list, and whether the row says that they are asked."""
        user = user or self.manager
        items = [self.reload(item)]
        row = inbox.queue_items_json(items, user)[0]
        return inbox.queue_groups(items, user)[item.id], row["asked"]

    def test_it_stays_with_the_colleague_until_they_answer(self):
        item = self.taken()
        question = self.ask(item)
        self.assertEqual(self.mine(item), ("nytt", True))
        self.assertEqual(self.reload(item).assigned_to_id, self.helper.id)
        rows = [inbox.queue_items_json([self.reload(item)], u)[0] for u in (self.helper, self.manager)]
        names = inbox.person_names([self.manager.id])
        self.assertEqual([r["has_asked"] for r in rows], [[names[self.manager.id]], []])
        self.assertEqual([r["asked"] for r in rows], [False, True])
        told = [n["text"] for n in inbox.notices_json(self.manager, unread_only=True, limit=1, offset=0)]
        self.assertEqual(told, ["En kollega vill att du tittar på ett ärende"])
        for _ in range(2):  # read, twice within the hour: one line in the history, and still theirs to answer
            inbox.open_item(item, self.manager)
        self.assertEqual(item.events.where(db.InboxEvent.kind == "oppnad").count(), 1)
        self.assertEqual(self.mine(item), ("nytt", True))
        shown = inbox.item_detail(self.reload(item), self.manager)
        self.assertEqual([a["to"]["id"] for a in shown["asks"]], [self.manager.id])
        written = next(e for e in shown["events"] if e["kind"] == "anteckning")
        self.assertEqual(written["to"], shown["asks"][0]["to"]["name"])

        self.answer(item, question)
        self.assertEqual(self.mine(item), ("andra", False))
        self.assertEqual(inbox.item_detail(self.reload(item), self.helper)["asks"], [])
        self.assertEqual(self.mine(item, self.helper)[0], "nytt")
        self.assertEqual(inbox.news([self.reload(item)], self.helper)[item.id]["kind"], "kollega")
        inbox.open_item(item, self.helper)
        self.assertEqual(self.mine(item, self.helper)[0], "mina")

    def test_only_the_handler_asks_and_only_one_who_works_the_genebank(self):
        item = self.taken()
        for wrong in (self.helper, self.mellerud_helper, self.owner):  # oneself, another genebank's, a member
            self.ask(item, wrong, 409)
        self.assertEqual(self.notes(item), [])
        self.assertNotIn(self.mellerud_helper.id, [p["id"] for p in inbox.ask_choices(item, self.helper)])
        db.InboxItem.update(assigned_to=self.manager).where(db.InboxItem.id == item.id).execute()
        self.ask(item, status=409)
        self.assertEqual(inbox.ask_choices(self.reload(item), self.helper), [])

    def test_it_ends_with_the_handler_the_case_the_role_and_the_note(self):
        def handler(item):
            db.InboxItem.update(assigned_to=self.manager, assigned_at=inbox.now()).where(
                db.InboxItem.id == item.id
            ).execute()

        def back(item):  # the handler gave it away and has it again
            db.InboxItem.update(assigned_at=inbox.now()).where(db.InboxItem.id == item.id).execute()

        def closed(item):
            db.InboxItem.update(state="klar").where(db.InboxItem.id == item.id).execute()

        def role(_):
            db.User.update(_privileges={}).where(db.User.id == self.manager.id).execute()

        def erased(item):
            purge._erase_notes(db.InboxEvent.item == item.id)

        for end in (handler, back, closed, erased, role):  # the role last: it is gone for the others too
            with self.subTest(end.__name__):
                item = self.taken()
                self.ask(item)
                self.assertEqual(inbox.asked_to_look([self.reload(item)], self.manager), {item.id})
                end(item)
                self.assertEqual(inbox.open_asks([self.reload(item)]).get(item.id, {}), {})

    def test_an_ordinary_note_is_no_answer_and_concerns_whom_it_says(self):
        item = self.taken()
        self.ask(item)
        self.login("man")  # a form opened before the question came
        self.post(f"/{item.id}/anteckning", text="Ringde.", about="avsandaren")
        self.assertEqual(self.notes(item)[-1].detail["about_user"], self.owner.id)
        self.assertEqual(self.mine(item), ("nytt", True))

    def test_an_answer_goes_to_the_question_that_was_shown(self):
        item = self.taken()
        first = self.ask(item)
        self.ask(item, status=409)  # asked already, and not answered
        self.assertNotIn(self.manager.id, [p["id"] for p in inbox.ask_choices(self.reload(item), self.helper)])
        self.answer(item, first, status=409, username="hjalp")  # not asked
        self.answer(item, first)
        self.answer(item, first, status=409)
        second = self.ask(item)
        self.answer(item, first, status=409)
        self.assertEqual(inbox.open_asks([self.reload(item)])[item.id], {self.manager.id: second})

    def test_it_lasts_when_the_handler_goes_on_and_when_a_takeover_is_undone(self):
        item = self.taken("ofullstandig")
        question = self.ask(item)
        self.assertEqual(self.post(f"/{item.id}/ta").status_code, 200)
        self.assertEqual((self.reload(item).state, self.mine(item)), ("tagen", ("nytt", True)))
        colleague = self.user("kollega", ("helper", self.genebanks[0].id))
        before = self.reload(item)
        inbox.take(self.reload(item), colleague, over=True)
        self.assertEqual(self.mine(item)[1], False)
        self.answer(item, question, status=409)
        other = inbox.add_note(self.reload(item), colleague, "Och könet?", "ingen", ask=self.manager.id)
        self.answer(item, other)
        db.InboxItem.update(assigned_to=before.assigned_to_id, assigned_at=before.assigned_at).where(
            db.InboxItem.id == item.id
        ).execute()  # as Ångra
        self.assertEqual(self.mine(item), ("nytt", True))
        self.assertFalse(inbox.has_answered(self.reload(item), self.manager))  # the other colleague, not this one
        self.assertEqual(inbox.news([self.reload(item)], self.helper)[item.id]["kind"], "anteckning")

    def test_an_old_page_does_not_end_a_newer_wait(self):
        item = self.taken("ofullstandig")
        self.login("hjalp")
        shown = inbox.queue_items_json([self.reload(item)], self.helper)[0]
        page = {
            "assigned_to": self.helper.id,
            **{key: shown[key] for key in ("assigned_at", "state", "state_changed_at")},
        }
        for _ in range(2):  # again, as when the reply was lost: done already
            self.assertEqual(self.post(f"/{item.id}/ta", **page).status_code, 200)
        db.InboxItem.update(state="ofullstandig", state_changed_at=inbox.now() + MINUTE).where(
            db.InboxItem.id == item.id
        ).execute()  # incomplete again
        free = {"assigned_to": None, "assigned_at": None, "state": "ny", "state_changed_at": page["state_changed_at"]}
        for old in (page, free):  # "Arbeta vidare", and "Jag tar den" from before they had it
            self.assertEqual(self.post(f"/{item.id}/ta", **old).status_code, 409)
        self.login("man")
        self.assertEqual(self.client.put(f"/api/v2/inkorg/{item.id}/ta-over", json=page).status_code, 409)
        self.assertEqual(self.reload(item).state, "ofullstandig")

    def test_an_admin_who_is_asked_hears_of_it_after_a_move(self):
        item = self.taken()
        admin = self.admin
        both = self.user("bada", *(("helper", g.id) for g in self.genebanks[:2]))
        db.InboxItem.update(assigned_to=both).where(db.InboxItem.id == item.id).execute()
        inbox.add_note(self.reload(item), both, SECRET, "ingen", ask=admin.id)
        with db.DATABASE.atomic():
            inbox._move(self.reload(item), self.genebanks[1].id, both)
        told = db.Notice.select().where(db.Notice.user == admin, db.Notice.kind == "titta")
        self.assertEqual(told.count(), 1)

        item = self.taken()  # its handler works in Gotland only: the move takes the case and the question
        db.Notice.delete().execute()
        inbox.add_note(self.reload(item), self.helper, SECRET, "ingen", ask=admin.id)
        with db.DATABASE.atomic():
            inbox._move(self.reload(item), self.genebanks[1].id, admin)
        self.assertEqual(told.count(), 0)

    def test_the_digest_leaves_out_a_question_that_is_over(self):
        item = self.taken()
        db.Notice.delete().execute()
        question = self.ask(item)
        inbox.notify(self.manager, "titta", item)  # an earlier handler's, unread: one row for the one question
        texts = [n["text"] for n in inbox._digest_mail({"user_id": self.manager.id})["notices"]]
        self.assertEqual(texts, ["En kollega vill att du tittar på ett ärende"])
        inbox.add_note(self.reload(item), self.manager, "Ja.", None, answers=question.id)
        self.assertIsNone(inbox._digest_mail({"user_id": self.manager.id}))

    def test_the_answer_is_erased_with_the_person_the_question_was_about(self):
        item = self.taken()
        self.login("hjalp")
        self.post(f"/{item.id}/anteckning", text=SECRET, about="avsandaren", ask=self.manager.id)
        self.answer(item, self.notes(item)[0], "Ring igen.")
        self.assertEqual([n.detail["about_user"] for n in self.notes(item)], [self.owner.id] * 2)
        purge.erase_user_from_inbox(self.owner.id)
        self.assertEqual(self.notes(item), [])


class TestRetention(NoteTest):
    limit = NOW - inbox.months(12)

    def test_notes_and_reasons_go_12_months_after_they_were_written(self):
        item = self.taken()
        kept = self.note(item, at=self.limit + MINUTE)
        gone = self.note(item, at=self.limit - MINUTE)
        why = inbox.log_event(item, self.helper, "lage", **{"from": "tagen", "to": "skrap", "varfor": SECRET})
        missing = inbox.log_event(item, self.helper, "lage", **{"from": "tagen", "to": "ofullstandig", "note": "x"})
        seller = inbox.log_event(item, None, "saljaren_svarade", why="avvisad")  # #542's own `why`
        old = [why.id, missing.id, seller.id]
        db.InboxEvent.update(at=self.limit - MINUTE).where(db.InboxEvent.id.in_(old)).execute()

        purge.purge_notes(NOW)

        self.assertEqual(db.InboxEvent.get_by_id(seller.id).detail, {"why": "avvisad"})
        self.assertEqual([n.id for n in self.notes(item)], [kept.id])
        self.assertIsNone(db.InboxEvent.get_or_none(db.InboxEvent.id == gone.id))
        self.assertEqual(db.InboxEvent.get_by_id(why.id).detail, {"from": "tagen", "to": "skrap"})
        self.assertEqual(db.InboxEvent.get_by_id(missing.id).detail["note"], "x")  # its own rules
        self.assertIdempotent(purge.purge_notes)

    def test_a_fresh_note_on_an_old_item_survives_the_items_own_purge(self):
        item = self.make(NOW - inbox.months(20))
        self.note(item, at=NOW - MINUTE)
        purge.purge_originals(NOW)
        self.assertEqual(self.notes(item)[0].detail["anteckning"], SECRET)

    def test_anonymizing_the_person_it_concerns_removes_it(self):
        item = self.taken()
        other = self.note(item)
        self.note(item, "innehavaren")
        with db.DATABASE.atomic():
            purge.erase_person_from_inbox(self.member)
        self.assertEqual([n.id for n in self.notes(item)], [other.id])

    def test_the_night_takes_a_note_written_during_the_erasure(self):
        item = self.taken()
        self.note(item, "innehavaren")
        db.Member.update(first_name="Raderad", last_name="Person").where(db.Member.id == self.member.id).execute()
        with mock.patch("utils.matrikel.ANONYMIZED_FIRST_NAME", "Raderad"):
            with mock.patch("utils.matrikel.ANONYMIZED_LAST_NAME", "Person"):
                purge.purge_erased_members(NOW)
        self.assertEqual(self.notes(item), [])

    def test_removing_the_buyer_of_one_proof_removes_the_notes(self):
        item = self.taken()
        self.note(item)
        document = db.InboxDocument.get(db.InboxDocument.item == item.id)
        with db.DATABASE.atomic():
            purge.erase_buyer_from_document(document.id)
        self.assertEqual(self.notes(item), [])

    def test_erasing_the_account_that_sent_removes_notes_about_the_sender(self):
        item = self.taken()
        self.note(item, "avsandaren")
        with db.DATABASE.atomic():
            purge.erase_user_from_inbox(self.owner.id)
        self.assertEqual(list(db.InboxEvent.select().where(db.InboxEvent.kind == "anteckning")), [])


class TestWaiting(NoteTest):
    def waiting(self, days, state="ofullstandig", handler=True):
        item = self.taken(state, state_changed_at=NOW - timedelta(days=days))
        if not handler:
            db.InboxItem.update(assigned_to=None).where(db.InboxItem.id == item.id).execute()
        return self.reload(item)

    def told(self):
        query = db.Notice.select().where(db.Notice.kind.startswith("vantat")).order_by(db.Notice.id)
        return sorted((n.user_id, n.item_id, n.kind) for n in query)

    def test_the_handler_after_7_days_and_the_managers_after_14_once_each(self):
        self.waiting(6)
        item = self.waiting(7, "vantar_uppfodare")
        self.assertEqual(purge.remind_waiting(NOW), 1)
        self.assertEqual(self.told(), [(self.helper.id, item.id, "vantat_7")])
        self.assertIdempotent(purge.remind_waiting)
        db.Notice.delete().execute()
        purge.remind_waiting(NOW + timedelta(days=7))
        self.assertIn((self.manager.id, item.id, "vantat_14"), self.told())
        self.assertNotIn((self.helper.id, item.id, "vantat_14"), self.told())
        db.Notice.delete().execute()
        purge.remind_waiting(NOW + timedelta(days=30))
        self.assertEqual([t for t in self.told() if t[1] == item.id], [])

    def test_without_a_handler_the_managers_both_times(self):
        item = self.waiting(7, "hos_genbanksansvarig", handler=False)
        purge.remind_waiting(NOW)
        purge.remind_waiting(NOW + timedelta(days=7))
        self.assertEqual(self.told(), [(self.manager.id, item.id, "vantat_14"), (self.manager.id, item.id, "vantat_7")])

    def test_with_nobody_to_tell_it_is_tried_again(self):
        item = self.waiting(7, handler=False)
        with mock.patch.object(inbox, "queue_workers", return_value=[]):
            self.assertEqual(purge.remind_waiting(NOW), 0)
        self.assertEqual(purge.remind_waiting(NOW), 1)
        self.assertEqual(self.told(), [(self.manager.id, item.id, "vantat_7")])

    def test_a_missing_manager_after_14_days_is_tried_again(self):
        item = self.waiting(14)
        with mock.patch.object(inbox, "queue_workers", return_value=[]):
            purge.remind_waiting(NOW)
            purge.remind_waiting(NOW + timedelta(hours=1))
        self.assertEqual(self.told(), [(self.helper.id, item.id, "vantat_14")])  # the handler only once
        purge.remind_waiting(NOW + timedelta(days=1))
        self.assertIn((self.manager.id, item.id, "vantat_14"), self.told())

    def test_a_new_wait_starts_the_clock_again(self):
        item = self.waiting(7)
        purge.remind_waiting(NOW)
        db.InboxItem.update(state_changed_at=NOW + MINUTE).where(db.InboxItem.id == item.id).execute()
        self.assertEqual(purge.remind_waiting(NOW + timedelta(days=6)), 0)
        self.assertEqual(purge.remind_waiting(NOW + timedelta(days=8)), 1)

    def test_the_text_of_the_notice_and_the_nightly_job(self):
        self.waiting(8)
        purge.run(NOW)
        texts = [row["text"] for row in inbox.notices_json(self.helper, unread_only=True, limit=10, offset=0)]
        self.assertIn("Ett ärende har väntat i 7 dagar", texts)

    def test_the_migration_counts_old_waits_as_reminded(self):
        now = inbox.now()
        old = self.taken("ofullstandig", state_changed_at=now - timedelta(days=20))
        young = self.taken("ofullstandig", state_changed_at=now - timedelta(days=2))
        db.DATABASE.execute_sql("ALTER TABLE inbox_item DROP COLUMN reminded_at")
        db.SchemaHistory.delete().where(db.SchemaHistory.version == 80).execute()
        db.migrate_79_to_80()
        self.assertIsNotNone(self.reload(old).reminded_at)
        self.assertIsNone(self.reload(young).reminded_at)
        self.assertEqual(purge.remind_waiting(now), 0)


class TestFollowUp(NoteTest):
    """ "Påminn mig" (#743): the day the handler wants the item back."""

    def setUp(self):
        super().setUp()
        self.today = inbox.stockholm_day(NOW)
        clock = mock.patch.object(inbox, "now", lambda: NOW)
        clock.start()
        self.addCleanup(clock.stop)
        self.login("hjalp")

    def shown(self, item):
        item = self.reload(item)
        day = item.follow_up_on
        return {**inbox._assignment(item), "follow_up_on": day and day.isoformat()}  # pylint: disable=protected-access

    def choose(self, item, days, **shown):
        on = days if days is None or isinstance(days, str) else (self.today + timedelta(days=days)).isoformat()
        body = {**self.shown(item), "on": on, **shown}
        return self.client.put(f"/api/v2/inkorg/{item.id}/paminnelse", json=body)

    def planned(self, days, *, user=None, state="tagen", age=0):
        item = self.taken(state, state_changed_at=NOW - timedelta(days=age), assigned_at=NOW - timedelta(days=age))
        db.InboxItem.update(follow_up_on=self.today + timedelta(days=days), assigned_to=user or self.helper).where(
            db.InboxItem.id == item.id
        ).execute()
        return self.reload(item)

    def group(self, item, user):
        return inbox.queue_groups([item], user)[item.id]

    def told(self, kind="folj_upp"):
        return [(n.user_id, n.item_id) for n in db.Notice.select().where(db.Notice.kind == kind)]

    def test_the_handler_chooses_changes_and_removes_the_day(self):
        item = self.taken()
        for days in (1, 90, None):
            resp = self.choose(item, days)
            self.assertEqual(resp.status_code, 200, resp.get_json())
            self.assertEqual(resp.get_json()["follow_up_on"], days and (self.today + timedelta(days=days)).isoformat())
        self.choose(item, None)  # nothing to change, nothing in the history
        kinds = [e.detail for e in item.events.where(db.InboxEvent.kind == "paminnelse").order_by(db.InboxEvent.id)]
        self.assertEqual([bool(d) for d in kinds], [True, True, False])

    def test_a_day_out_of_range_or_that_is_none_is_refused(self):
        item = self.taken()
        for days in (0, -1, 91):
            self.assertEqual(self.choose(item, days).status_code, 400, days)
        self.assertEqual(self.choose(item, 7).status_code, 200)
        for on in ("i morgon", 5, "", ["2027-11-20"]):
            self.assertEqual(self.choose(item, None, on=on).status_code, 400, on)
        path, shown = f"/api/v2/inkorg/{item.id}/paminnelse", self.shown(item)
        self.assertEqual(self.client.put(path, json=shown).status_code, 400)  # no day named is not "no reminder"
        self.assertEqual(self.client.put(path, data="{", content_type="application/json").status_code, 400)
        self.assertEqual(self.reload(item).follow_up_on, self.today + timedelta(days=7))

    def test_an_old_page_changes_no_day(self):
        item = self.planned(5, state="ofullstandig")
        old = self.shown(item)
        self.assertEqual(self.choose(item, 9).status_code, 200)
        self.assertEqual(self.choose(item, None, **old).status_code, 409)  # another day since
        old = self.shown(item)
        db.InboxItem.update(state="tagen").where(db.InboxItem.id == item.id).execute()
        self.assertEqual(self.choose(item, 20, **old).status_code, 409)  # resumed since
        self.assertEqual(self.reload(item).follow_up_on, self.today + timedelta(days=9))

    def test_an_incomplete_item_is_not_planned_past_its_deletion(self):
        item = self.taken("ofullstandig")
        db.InboxItem.update(received_at=NOW - inbox.months(12) + timedelta(days=10)).where(
            db.InboxItem.id == item.id
        ).execute()
        refused = self.choose(item, 10)
        self.assertEqual(refused.status_code, 400)
        self.assertIn("Ärendet kan tas bort den 24 november 2027.", refused.get_json()["detail"])
        self.assertEqual(self.choose(item, 9).status_code, 200)
        with mock.patch.object(inbox, "saved_items", lambda: db.InboxDocument.select()):  # kept by inbox_purge
            db.InboxDocument.get_or_create(
                item=item.id, defaults={"sha256": "0" * 64, "mime": "image/jpeg", "doc_type": "intyg"}
            )
            self.assertEqual(self.choose(item, 30).status_code, 200)

    def test_an_incomplete_item_at_its_deletion_takes_no_day(self):
        for left in (timedelta(hours=5), timedelta(days=-2)):  # later today, and already the next night's to delete
            with self.subTest(left=str(left)):  # xdist sends the label between processes
                item = self.taken("ofullstandig")
                db.InboxItem.update(received_at=NOW - inbox.months(12) + left).where(
                    db.InboxItem.id == item.id
                ).execute()
                refused = self.choose(item, 7)
                self.assertEqual(refused.status_code, 400)
                self.assertIn("kan tas bort när som helst", refused.get_json()["detail"])
                self.assertIsNone(self.reload(item).follow_up_on)
                self.assertEqual(purge.purge_incomplete(NOW + timedelta(days=1)), 1)
        kept = self.taken("ofullstandig")  # a typed-in form's page
        db.InboxItem.update(received_at=NOW - inbox.months(13)).where(db.InboxItem.id == kept.id).execute()
        db.InboxDocument.create(
            item=kept,
            sha256="2" * 64,
            mime="image/jpeg",
            doc_type="arsblankett",
            purge_after=NOW,
            original_path="x.jpg",
        )
        self.assertEqual(self.choose(kept, 30).status_code, 200)

    def test_an_old_page_ends_no_wait_with_a_newer_day_or_question(self):
        def day(item):
            self.assertEqual(self.choose(item, 9).status_code, 200)

        def question(item):
            inbox.log_event(item, self.helper, "fraga", text="Färg?", to="avsandaren", further=True)

        for change in (day, question):
            with self.subTest(change=change.__name__):
                item = self.taken("vantar_uppfodare")
                inbox.log_event(item, self.helper, "fraga", text="Kön?", to="avsandaren")
                path = f"/api/v2/inkorg/{item.id}"

                def shown(path=path):
                    row = self.client.get(path).get_json()
                    fields = {key: row[key] for key in ("assigned_at", "state", "state_changed_at")}
                    asked = {key: row[key] for key in ("follow_up_on", "last_asked")}
                    return {"assigned_to": row["assigned_to"]["id"], **fields, **asked}

                old = shown()
                change(item)
                self.assertEqual(self.client.post(f"{path}/ta", json=old).status_code, 409)
                self.assertEqual(self.reload(item).state, "vantar_uppfodare")
                self.assertEqual(self.client.post(f"{path}/ta", json=shown()).status_code, 200)
                self.assertEqual(self.reload(item).state, "tagen")

    def test_a_new_day_takes_back_the_unread_notices_that_it_is_late(self):
        item = self.taken()
        db.Notice.delete().execute()
        for kind in ("vantat_14", "star_still", "folj_upp", "svar"):
            inbox.notify(self.manager, kind, item)
        self.choose(item, 7)
        self.assertEqual([n.kind for n in db.Notice.select()], ["svar"])

    def test_the_managers_are_told_again_of_an_item_still_late_a_week_after_the_new_day(self):
        item = self.planned(-7, state="ofullstandig", age=30)
        self.assertEqual(purge.remind_waiting(NOW), 1)
        self.assertIn((self.manager.id, item.id), self.told("vantat_14"))
        self.choose(item, None)  # still late: the notice stays
        self.assertIn((self.manager.id, item.id), self.told("vantat_14"))
        self.choose(item, 7)
        self.assertEqual(self.told("vantat_14"), [])
        self.assertEqual(purge.remind_waiting(NOW + timedelta(days=13)), 0)
        self.assertEqual(purge.remind_waiting(NOW + timedelta(days=14)), 1)
        self.assertIn((self.manager.id, item.id), self.told("vantat_14"))

    def test_only_the_handler_chooses(self):
        item = self.taken()
        db.InboxItem.update(assigned_to=self.manager).where(db.InboxItem.id == item.id).execute()
        self.assertEqual(self.choose(item, 7).status_code, 409)
        db.InboxItem.update(assigned_to=None, state="ny").where(db.InboxItem.id == item.id).execute()
        self.assertEqual(self.choose(item, 7).status_code, 409)

    def test_the_item_waits_until_the_day_and_then_comes_back(self):
        later, due = self.planned(1, age=30), self.planned(0)
        self.assertEqual([self.group(i, self.helper) for i in (later, due)], ["vantar", "folj"])

    def test_a_manager_sees_it_as_left_lying_a_week_after_the_day(self):
        for days, group in ((1, "andra"), (0, "andra"), (-6, "andra"), (-7, "liggande")):
            item = self.planned(days, state="ofullstandig", age=30)
            self.assertEqual(self.group(item, self.manager), group, days)

    def test_the_day_goes_when_the_handler_goes_on_puts_back_or_closes(self):
        for state, path, body in (
            ("ofullstandig", "ta", {}),
            ("ofullstandig", "lage", {"state": "tagen"}),
            ("tagen", "slapp", {}),
            ("tagen", "lage", {"state": "skrap"}),
        ):
            item = self.planned(5, state=state)
            resp = self.post(f"/{item.id}/{path}", **body)
            self.assertEqual(resp.status_code, 200, resp.get_json())
            self.assertIsNone(self.reload(item).follow_up_on, path)
            if undo := resp.get_json().get("undo"):
                self.assertEqual(self.post("/angra", undo=undo).status_code, 200)
                self.assertEqual(self.reload(item).follow_up_on, item.follow_up_on, path)

    def test_the_day_goes_when_the_wait_ends(self):
        item = self.planned(5, state="vantar_uppfodare")
        inbox.add_answer(item, {"text": "Ja.", "documents": []})
        after = self.reload(item)
        self.assertEqual((after.state, after.follow_up_on), ("tagen", None))

    def test_a_managers_own_day_goes_before_a_colleagues_question_to_them(self):
        item = self.planned(5, user=self.manager, state="vantar_uppfodare")
        inbox.log_event(item, self.helper, "fraga", text="Färg?", to="genbanksansvarig")
        self.assertEqual(self.group(item, self.manager), "vantar")
        db.InboxItem.update(follow_up_on=None).execute()
        self.assertEqual(self.group(self.reload(item), self.manager), "beslut")

    def test_undoing_a_bulk_assignment_restores_the_day(self):
        item = self.planned(5)
        self.login("man")
        path = f"/api/v2/inkorg/tilldela?from_user={self.helper.id}"
        revision = self.client.get(path).get_json()["revision"]
        given = self.post("/tilldela", from_user=self.helper.id, user_id=self.manager.id, revision=revision).get_json()
        self.assertEqual(self.reload(item).follow_up_on, item.follow_up_on)
        self.assertEqual(self.post("/angra", undo=given["undo"]).status_code, 200)
        after = self.reload(item)
        self.assertEqual((after.assigned_to_id, after.follow_up_on), (self.helper.id, item.follow_up_on))

    def test_a_takeover_keeps_the_day(self):
        item = self.planned(5, user=self.manager)
        resp = self.client.put(f"/api/v2/inkorg/{item.id}/ta-over", json=self.shown(item))
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.reload(item).follow_up_on, item.follow_up_on)

    def test_one_notice_on_the_day_and_none_before(self):
        self.planned(1)
        item = self.planned(0)
        self.assertEqual(purge.remind_follow_up(NOW), 1)
        self.assertEqual(self.told(), [(self.helper.id, item.id)])
        db.Notice.update(created_at=NOW).execute()
        self.assertIdempotent(purge.remind_follow_up)
        midnight = NOW.replace(hour=23, minute=30) - timedelta(days=1)  # 00:30 in Stockholm
        db.Notice.update(created_at=midnight).execute()
        self.assertEqual(purge.remind_follow_up(midnight), 0)

    def test_the_usual_reminders_wait_until_a_week_after_the_day(self):
        for days, told in ((5, 0), (0, 0), (-6, 0), (-7, 1)):
            db.InboxItem.delete().execute()
            waiting, still = self.planned(days, state="ofullstandig", age=30), self.planned(days, age=30)
            db.InboxEvent.update(at=NOW - timedelta(days=30)).execute()
            self.assertEqual(purge.remind_waiting(NOW), told, days)
            self.assertEqual(purge.mark_stalled(NOW), told, days)
            self.assertEqual(self.reload(still).stalled, bool(told))
            self.assertEqual(self.reload(waiting).reminded_at is not None, bool(told))

    def test_one_who_lost_the_role_has_no_plan(self):
        item = self.planned(5, state="ofullstandig", age=30)
        db.User.update(is_active=False).where(db.User.id == self.helper.id).execute()
        self.assertEqual(purge.remind_follow_up(NOW), 1)
        self.assertIn((self.manager.id, item.id), self.told())
        self.assertIsNone(self.reload(item).follow_up_on)
        self.assertEqual(purge.remind_waiting(NOW), 1)
