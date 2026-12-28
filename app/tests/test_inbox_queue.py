"""The queue: who sees it, take / take over / assign, the state machine, documents, notices, "Mina inskick".

isort:skip_file
"""

import threading  # noqa: E402
from datetime import date, timedelta  # noqa: E402
from functools import partial  # noqa: E402
from unittest import mock  # noqa: E402

import utils.database as db  # noqa: E402
import utils.inbox as inbox  # noqa: E402
import utils.inbox_purge as inbox_purge  # noqa: E402
import utils.mail as mail  # noqa: E402
import utils.sale_request as sale_request  # noqa: E402

from tests.ht_helpers import ht_row  # noqa: E402
from tests.inbox_fixtures import APP, InboxTest  # noqa: E402


class TestVisibility(InboxTest):
    def test_mail_mentions_are_suggestions_filtered_for_each_reader(self):
        db.Individual.update(voided=True).where(db.Individual.number == "G1-1911").execute()
        # M3-2122's current holder is in Gotland and its recorded origin is in Mellerud.
        ht_row(
            "TRANSFER",
            from_herd=self.herds[2],
            herd=self.herds[0],
            individual=self.individuals[2],
            herd_tracking_date=date.today(),
        )
        item = db.InboxItem.create(kind="meddelande", message="(g1-2111), M3-2111 och G9-9999.")
        inbox.log_event(item, None, "inkommen", subject="Fråga om M3-2122 och G1-2111")
        inbox.log_event(item, None, "svar", subject="M3-1811", text="G2-1711, G1-1911. Feltryck G2-2011x.")
        for username, expected in (
            ("hjalp", ["G1-2111", "G2-1711", "M3-2122"]),
            ("mhjalp", ["M3-1811", "M3-2111"]),
        ):
            with self.subTest(username):
                self.login(username)
                resp = self.client.get(f"/api/v2/inkorg/{item.id}")
                self.assertEqual(resp.status_code, 200, resp.get_json())
                self.assertEqual(resp.get_json()["mentioned_individuals"], expected)
                self.assertEqual(resp.get_json()["documents"], [])
        self.assertFalse(db.InboxOperation.select().exists())

    def test_admin_manager_and_helpers_see_the_whole_queue(self):
        gotland, mellerud = self.item(0), self.item(2)
        for username in ("admin", "man", "hjalp", "mhjalp"):
            with self.subTest(username):
                self.login(username)
                resp = self.client.get("/api/v2/inkorg?scope=alla")
                self.assertEqual(resp.status_code, 200, resp.get_json())
                self.assertEqual([i["id"] for i in resp.get_json()["items"]], [gotland.id, mellerud.id])
                self.assertEqual(self.client.get(f"/api/v2/inkorg/{mellerud.id}").status_code, 200)

    def test_the_scope_is_ones_own_genebanks_and_the_unknown_by_default_for_managers_and_helpers(self):
        gotland, mellerud = self.item(0), self.item(2)
        unknown = db.InboxItem.create(kind="meddelande", sender_address="okand@example.org")
        inbox.take(gotland, self.helper, over=False)
        gotland_id, mellerud_id = self.genebanks[0].id, self.genebanks[1].id
        expected = {
            # username: (default scope, item ids by default, my_genebanks)
            "admin": ("alla", [gotland.id, mellerud.id, unknown.id], []),
            "man": ("mina", [gotland.id, unknown.id], [gotland_id]),
            "hjalp": ("mina", [gotland.id, unknown.id], [gotland_id]),
            "mhjalp": ("mina", [mellerud.id, unknown.id], [mellerud_id]),
        }
        for username, (scope, ids, genebanks) in expected.items():
            with self.subTest(username):
                self.login(username)
                body = self.client.get("/api/v2/inkorg").get_json()
                self.assertEqual((body["scope"], body["my_genebanks"]), (scope, genebanks))
                self.assertEqual([i["id"] for i in body["items"]], ids)
                self.assertEqual(sum(body["counts"].values()), len(ids))  # the counts follow the scope
                every = self.client.get("/api/v2/inkorg?scope=alla").get_json()
                self.assertEqual([i["id"] for i in every["items"]], [gotland.id, mellerud.id, unknown.id])
                self.assertEqual((every["scope"], every["counts"]), ("alla", {"ny": 2, "tagen": 1}))
                # a filter never hides my_genebanks: the item page reads it with limit=1
                one = self.client.get("/api/v2/inkorg?limit=1&state=klar").get_json()
                self.assertEqual((one["items"], one["my_genebanks"]), ([], genebanks))
        self.login("admin")
        admin_mine = self.client.get("/api/v2/inkorg?scope=mina").get_json()["items"]
        self.assertEqual([i["id"] for i in admin_mine], [unknown.id])  # no genebank of its own: the unknown only
        self.assertEqual(self.client.get("/api/v2/inkorg?scope=min").status_code, 400)
        self.login("mhjalp")  # reads the other genebank's item, but cannot work it
        self.assertEqual(self.client.get(f"/api/v2/inkorg/{gotland.id}").status_code, 200)
        document = gotland.documents.get()
        for path in ("ta", "ta-over"):
            self.assertEqual(self.post(f"/{gotland.id}/{path}").status_code, 403)
        saved = self.post(f"/{gotland.id}/dokument/{document.id}/spara", action="ny_kanin")
        self.assertEqual(saved.status_code, 403)
        self.assertEqual(self.reload(gotland).assigned_to_id, self.helper.id)  # nothing taken over
        self.assertFalse(db.InboxOperation.select().exists())

    def test_the_queue_is_worked_only_in_ones_own_genebanks_and_the_unknown(self):
        for username, (gotland, mellerud, unknown) in {
            "hjalp": (True, False, True),
            "mhjalp": (False, True, True),
            "admin": (True, True, True),
        }.items():
            self.login(username)
            for herd, allowed in ((0, gotland), (2, mellerud), (None, unknown)):
                with self.subTest(username, herd=herd):
                    item = self.item(herd) if herd is not None else db.InboxItem.create(kind="meddelande")
                    self.assertEqual(self.post(f"/{item.id}/ta-over").status_code, 200 if allowed else 403)
                    self.assertEqual(self.post(f"/{item.id}/ta").status_code, 200 if allowed else 403)
                    self.assertEqual(self.reload(item).assigned_to_id is not None, allowed)
                    if not allowed:
                        patch = self.client.patch(
                            f"/api/v2/inkorg/{item.id}/dokument/{item.documents.get().id}", json={"dismissed": True}
                        )
                        self.assertEqual(patch.status_code, 403)

    def test_an_owner_or_viewer_sees_none_of_it(self):
        item = self.item(0)
        self.assertEqual(self.client.get("/api/v2/inkorg").status_code, 401)
        for username in ("owner", "spec"):
            with self.subTest(username):
                self.login(username)
                self.assertEqual(self.client.get("/api/v2/inkorg").status_code, 403)
                self.assertEqual(self.client.get(f"/api/v2/inkorg/{item.id}").status_code, 403)
                self.assertEqual(self.post(f"/{item.id}/ta").status_code, 403)
                self.assertEqual(self.client.get("/api/v2/inkorg/notiser/antal").get_json()["works_in_queue"], False)

    def test_the_handlers_are_listed_by_name_for_the_queue_only(self):
        inactive = self.user("gammal", ("helper", self.genebanks[0].id))
        db.User.update(is_active=False).where(db.User.id == inactive.id).execute()
        self.assertEqual(self.client.get("/api/v2/inkorg/handlaggare").status_code, 401)
        self.login("owner")
        self.assertEqual(self.client.get("/api/v2/inkorg/handlaggare").status_code, 403)
        self.login("man")
        resp = self.client.get("/api/v2/inkorg/handlaggare")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        people = resp.get_json()["people"]
        ids = {p["id"] for p in people}
        self.assertTrue({self.helper.id, self.mellerud_helper.id, self.manager.id, self.admin.id} <= ids)
        self.assertNotIn(inactive.id, ids)
        self.assertNotIn(self.owner.id, ids)
        for person in people:
            self.assertEqual(set(person), {"id", "name"})

    def test_a_blurry_document_flags_the_item_in_the_list(self):
        sharp, blurred = self.item(0), self.item(1, documents=2)
        db.InboxDocument.update(quality={"short_side": 1200, "sharpness": 3.0, "brightness": 200.0}).where(
            db.InboxDocument.item == blurred.id
        ).execute()
        self.login("hjalp")
        flags = {i["id"]: i["maybe_blurry"] for i in self.client.get("/api/v2/inkorg").get_json()["items"]}
        self.assertEqual(flags, {sharp.id: False, blurred.id: True})

    def test_filters_and_counts(self):
        mine, untaken, mellerud = self.item(0), self.item(1), self.item(2)
        inbox.take(mine, self.helper, over=False)
        self.login("hjalp")

        def ids(query):
            resp = self.client.get(f"/api/v2/inkorg?scope=alla&{query}")
            self.assertEqual(resp.status_code, 200, resp.get_json())
            return [i["id"] for i in resp.get_json()["items"]]

        self.assertEqual(ids("mine=1"), [mine.id])
        self.assertEqual(ids("untaken=1"), [untaken.id, mellerud.id])
        self.assertEqual(ids(f"assigned_to={self.helper.id}"), [mine.id])
        self.assertEqual(ids(f"genebank_id={self.genebanks[1].id}"), [mellerud.id])
        self.assertEqual(ids("herd=G2"), [untaken.id])
        self.assertEqual(ids("state=tagen"), [mine.id])
        self.assertEqual(ids("kind=mail"), [])
        body = self.client.get("/api/v2/inkorg?scope=alla&state=tagen").get_json()
        self.assertEqual((body["counts"], body["total"]), ({"ny": 2, "tagen": 1}, 1))
        self.assertEqual(self.client.get("/api/v2/inkorg?state=okand").status_code, 400)

    def test_a_photo_check_and_a_purchase_notice_name_their_rabbit(self):
        rabbit = self.individuals[0]

        def case(ref_type, **fields):
            return db.InboxItem.create(kind="kontroll", ref_type=ref_type, genebank=self.genebanks[0], **fields)

        photo = case("individual", ref_id=rabbit.id)
        notice = case("kopanmalan", ref_data={"individual_id": rabbit.id, "number": rabbit.number})
        unbound, closed = case("individual"), case("individual", ref_id=rabbit.id, state="klar", closed_at=inbox.now())
        self.login("mhjalp")  # reads the other genebank's cases, and works none of them

        def listed(query="state=alla"):
            resp = self.client.get(f"/api/v2/inkorg?scope=alla&{query}")
            self.assertEqual(resp.status_code, 200, resp.get_json())
            return {i["id"]: i["rabbit_number"] for i in resp.get_json()["items"]}

        number = rabbit.number
        self.assertEqual(listed(), {photo.id: number, notice.id: number, unbound.id: None, closed.id: number})
        fields = {"number": "G1-9999", "from_herd": "G2", "date": "2026-05-14"}
        sent = db.InboxItem.create(kind="upload", genebank=self.genebanks[0], ref_data=fields)
        escalated = case("forsaljningsbegaran")
        bought = {notice.id: number, sent.id: None, escalated.id: None}
        self.assertEqual(listed("state=alla&bought=1"), bought)  # #258
        asked_from = db.InboxItem.create(kind="mail", genebank=self.genebanks[0])
        db.SaleRequest.create(
            individual=rabbit,
            from_herd=self.herds[1],
            to_herd=self.herds[0],
            sale_date=date.today(),
            inbox_item_id=asked_from.id,
        )
        self.assertEqual(listed("state=alla&bought=1"), {**bought, asked_from.id: None})
        db.SaleRequest.delete().execute()
        asked_from.delete_instance()
        sent.delete_instance()
        escalated.delete_instance()
        self.assertEqual(self.client.get(f"/api/v2/inkorg/{photo.id}").get_json()["rabbit_number"], number)
        db.Individual.update(voided=True).where(db.Individual.id == rabbit.id).execute()
        self.assertEqual(set(listed().values()), {None})

    def test_mail_summary_uses_original_subject_and_includes_skipped_replies_until_purged(self):
        item = db.InboxItem.create(kind="meddelande", sender_address="inkorg@example.org")
        start = inbox.log_event(item, None, "inkommen", subject="Intyg")
        reply = inbox.log_event(item, None, "svar", subject="Nytt ämne", not_saved=["bilaga.txt"])
        self.login("hjalp")

        def summary():
            row = self.client.get("/api/v2/inkorg").get_json()["items"][0]
            self.assertNotIn("sender_address", row)
            return row["subject"], row["has_skipped"], row["member_name"]

        self.assertEqual(summary(), ("Intyg", True, None))
        db.InboxEvent.update(detail={}).where(db.InboxEvent.id.in_([start.id, reply.id])).execute()
        member = db.Member.create(
            first_name="Medlem", last_name="A", membership=db.Membership.create(member_number=9001)
        )
        db.InboxItem.update(member=member).where(db.InboxItem.id == item.id).execute()
        self.assertEqual(summary(), (None, False, "Medlem A"))
        detail = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()
        self.assertEqual(detail["sender_address"], "inkorg@example.org")

    def test_modes_follow_scope_while_prefix_sort_and_pagination_only_change_the_list(self):
        mine, unassigned, done, other, unknown = self.item(0), self.item(1), self.item(0), self.item(2), self.item(0)
        db.InboxItem.update(assigned_to=self.helper, state="vantar_uppfodare").where(db.InboxItem.id == mine).execute()
        db.InboxItem.update(assigned_to=self.helper, state="skrap").where(db.InboxItem.id == done).execute()
        db.InboxItem.update(herd=None, genebank=None, state="hos_genbanksansvarig").where(
            db.InboxItem.id == unknown
        ).execute()
        self.login("hjalp")

        def items(query, expected, counts):
            resp = self.client.get(f"/api/v2/inkorg?{query}")
            self.assertEqual(resp.status_code, 200, resp.get_json())
            body = resp.get_json()
            self.assertEqual([row["id"] for row in body["items"]], expected)
            self.assertEqual(body["mode_counts"], counts)
            self.assertEqual(body["next_untaken"], [unassigned.id, other.id if "scope=alla" in query else unknown.id])

        scoped = {"nya": 2, "mina": 1, "oppna": 3, "klara": 1}
        items("mode=mina", [mine.id], scoped)
        items("mode=nya", [unassigned.id, unknown.id], scoped)
        items("mode=klara", [done.id], scoped)
        items("mode=oppna&herd_prefix=g&order=newest&limit=1", [unassigned.id], scoped)
        items("mode=nya&scope=alla", [unassigned.id, other.id, unknown.id], {**scoped, "nya": 3, "oppna": 4})
        for query in ("mode=okand", "order=okand"):
            self.assertEqual(self.client.get(f"/api/v2/inkorg?{query}").status_code, 400)

    def test_next_untaken_advances_past_each_selected_item_even_when_received_at_ties(self):
        a, b, c = self.item(), self.item(), self.item()
        db.InboxItem.update(received_at=a.received_at).where(db.InboxItem.id == b.id).execute()
        self.login("hjalp")
        for selected, expected in [(a, [b.id]), (b, [c.id]), (c, [a.id])]:  # the last one starts over (#742)
            response = self.client.get(f"/api/v2/inkorg?after={selected.id}&mode=mina&order=newest")
            self.assertEqual(response.get_json()["next_untaken"], expected)

    def test_paper_entry_lists_only_available_open_forms_in_queue_order(self):
        self.item()  # certificate only
        theirs, closed, archived, related, mine, free = [self.item() for _ in range(6)]
        db.InboxDocument.update(doc_type="arsblankett").where(
            db.InboxDocument.item.in_([theirs, closed, archived, related, mine, free])
        ).execute()
        inbox.take(theirs, self.manager, over=False)
        inbox.take(mine, self.helper, over=False)
        db.InboxItem.update(state="klar").where(db.InboxItem.id == closed).execute()
        db.InboxDocument.update(done_at=inbox.now()).where(db.InboxDocument.item == archived).execute()
        db.InboxItem.update(ref_type="individual").where(db.InboxItem.id == related).execute()
        db.InboxItem.update(received_at=mine.received_at - timedelta(days=1)).where(db.InboxItem.id == free).execute()
        self.login("hjalp")
        body = self.client.get("/api/v2/inkorg?paper_entry=1").get_json()
        self.assertEqual([item["id"] for item in body["items"]], [free.id, mine.id])
        self.assertEqual(body["total"], 2)

    def test_paper_claim_skips_mixed_item_until_certificate_ready(self):
        mixed, ready = self.item(documents=2), self.item()
        form, certificate = mixed.documents.order_by(db.InboxDocument.id)
        db.InboxDocument.update(doc_type="arsblankett").where(
            db.InboxDocument.id.in_([form.id, ready.documents.get().id])
        ).execute()
        self.login("hjalp")
        queue = "/api/v2/inkorg?paper_entry=1"
        (selected,) = self.client.get(queue).get_json()["items"]
        self.assertEqual(selected["id"], ready.id)
        self.assertEqual(self.post(f"/{selected['id']}/ta", paper_entry=True).status_code, 200)
        self.assertEqual(self.reload(ready).assigned_to_id, self.helper.id)
        self.assertIsNone(self.reload(mixed).assigned_to_id)

        certificate.done_at = inbox.now()
        certificate.save()
        self.assertEqual(self.client.get(queue).get_json()["items"][0]["id"], mixed.id)
        certificate.waiting_for = ["G1-9999"]  # changed after listing, before the claim
        certificate.save()
        self.assertEqual(self.post(f"/{mixed.id}/ta", paper_entry=True).status_code, 409)
        self.assertIsNone(self.reload(mixed).assigned_to_id)

    def test_paper_claim_skips_waiting_and_escalated_forms_after_listing(self):
        self.login("hjalp")
        waiting, escalated = self.item(), self.item()
        db.InboxDocument.update(doc_type="arsblankett").where(db.InboxDocument.item.in_([waiting, escalated])).execute()
        queue = "/api/v2/inkorg?paper_entry=1"
        self.assertEqual(self.client.get(queue).get_json()["total"], 2)
        for item, state in ((waiting, "ofullstandig"), (escalated, "hos_genbanksansvarig")):
            claim = f"/{item.id}/ta"
            self.assertEqual(self.post(claim, paper_entry=True).status_code, 200)
            self.assertIsNone(self.post(claim, paper_entry=True).get_json()["undo"])
            self.assertEqual(self.post(f"/{item.id}/lage", state=state, note="Datum saknas").status_code, 200)
            self.assertEqual(self.post(claim, paper_entry=True).status_code, 409)
            self.assertEqual(self.reload(item).state, state)
        self.assertEqual(self.client.get(queue).get_json()["items"], [])
        self.assertIsNone(self.reload(escalated).assigned_to_id)
        request = db.MailMessage.get(db.MailMessage.kind == "inlasning.ofullstandig")
        self.assertEqual(request.status, "queued")
        self.assertEqual(mail.MAIL_KINDS[request.kind].build(request.params)["note"], "Datum saknas")

    def test_opening_an_item_is_logged_and_reads_its_notices(self):
        item = self.item(0)
        self.login("hjalp")
        self.assertEqual(
            self.client.get("/api/v2/inkorg/notiser/antal").get_json(), {"unread": 1, "works_in_queue": True}
        )
        detail = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()
        self.assertEqual([e["kind"] for e in detail["events"]], ["inkommen", "oppnad"])
        self.assertEqual(detail["documents"][0]["proposal"], None)
        events = db.InboxEvent.select().where(db.InboxEvent.item == item.id).order_by(db.InboxEvent.id)
        self.assertEqual(
            [(e.kind, e.user_id) for e in events], [("inkommen", self.owner.id), ("oppnad", self.helper.id)]
        )
        self.assertEqual(self.client.get("/api/v2/inkorg/notiser/antal").get_json()["unread"], 0)

    def test_opening_is_logged_once_an_hour_per_user_and_item(self):
        item = self.item(0)
        self.login("hjalp")
        for _ in range(3):
            self.client.get(f"/api/v2/inkorg/{item.id}")
        self.login("man")
        self.client.get(f"/api/v2/inkorg/{item.id}")

        def opened():
            return list(
                db.InboxEvent.select().where((db.InboxEvent.item == item.id) & (db.InboxEvent.kind == "oppnad"))
            )

        self.assertEqual(sorted(e.user_id for e in opened()), sorted([self.helper.id, self.manager.id]))
        db.InboxEvent.update(at=inbox.now() - timedelta(minutes=61)).where(
            (db.InboxEvent.kind == "oppnad") & (db.InboxEvent.user == self.helper.id)
        ).execute()
        self.login("hjalp")
        self.client.get(f"/api/v2/inkorg/{item.id}")
        self.assertEqual(len(opened()), 3)


class TestTakeAndAssign(InboxTest):
    def test_takeover_requires_the_displayed_handler_and_assignment_time(self):
        item = self.item()
        inbox.take(item, self.helper, over=False)
        self.login("man")
        path = f"/api/v2/inkorg/{item.id}"
        shown = self.client.get(path).get_json()
        expected = {"assigned_to": shown["assigned_to"]["id"], "assigned_at": shown["assigned_at"]}

        def refused(stale):
            response = self.client.put(f"{path}/ta-over", json=stale)
            self.assertEqual(response.status_code, 409)
            self.assertIn("Tilldelningen har ändrats", response.get_json()["detail"])

        inbox.assign(item, self.manager, self.manager)
        refused({**expected, "assigned_at": self.client.get(path).get_json()["assigned_at"]})
        self.assertEqual(self.reload(item).assigned_to_id, self.manager.id)
        inbox.assign(item, self.manager, self.helper)
        refused(expected)  # back with the displayed handler, under a new assignment
        self.assertEqual(self.reload(item).assigned_to_id, self.helper.id)
        self.assertFalse(item.events.where(db.InboxEvent.kind == "overtagen").exists())
        current = self.client.get(path).get_json()
        response = self.client.put(f"{path}/ta-over", json={**expected, "assigned_at": current["assigned_at"]})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.reload(item).assigned_to_id, self.manager.id)

    def test_only_actor_undoes_a_take_and_a_view_does_not_invalidate_it(self):
        item = self.item()
        self.login("hjalp")
        token = self.post(f"/{item.id}/ta").get_json()["undo"]
        self.assertIsNone(self.post(f"/{item.id}/ta").get_json()["undo"])
        self.client.get(f"/api/v2/inkorg/{item.id}")
        self.login("man")
        self.assertEqual(self.post("/angra", undo=token).status_code, 403)
        self.login("hjalp")
        self.assertEqual(self.post("/angra", undo="ogiltig").status_code, 400)
        self.assertEqual(self.post("/angra", undo=token).get_json(), {"restored": [item.id]})
        self.assertEqual(self.reload(item).state_changed_at, item.state_changed_at)
        self.assertIsNone(self.reload(item).assigned_to_id)
        self.assertEqual(self.post("/angra", undo=token).status_code, 409)

    def test_undo_takeover_and_release_restore_prior_handler_and_waiting_state(self):
        item = self.item()
        inbox.take(item, self.helper, over=False)
        item.state = "vantar_uppfodare"
        item.save()
        self.login("man")
        self.assertEqual(self.post(f"/{item.id}/slapp").status_code, 409)
        takeover = self.post(f"/{item.id}/ta-over").get_json()
        self.assertEqual(self.post("/angra", undo=takeover["undo"]).status_code, 200)
        self.assertFalse(db.Notice.select().where(db.Notice.kind == "overtagen").exists())
        previous = self.reload(item)
        self.assertEqual((previous.state, previous.assigned_to_id), ("vantar_uppfodare", self.helper.id))
        self.login("hjalp")
        for state in ("vantar_uppfodare", "vantar_foralder", "ofullstandig"):
            db.InboxItem.update(state=state).where(db.InboxItem.id == item.id).execute()
            refused = self.post(f"/{item.id}/slapp")
            self.assertEqual(refused.status_code, 409)
            self.assertIn("väntar", refused.get_json()["detail"])
            self.assertEqual(self.reload(item).state, state)
        db.InboxItem.update(state="tagen").where(db.InboxItem.id == item.id).execute()
        previous = self.reload(item)
        released = self.post(f"/{item.id}/slapp").get_json()
        self.assertEqual((released["state"], released["assigned_to"]), ("ny", None))
        self.assertEqual(self.post("/angra", undo=released["undo"]).status_code, 200)
        restored = self.reload(item)
        self.assertEqual((restored.state, restored.assigned_at), (previous.state, previous.assigned_at))

    def test_preview_and_batch_undo_cover_the_whole_herd_or_nothing(self):
        first, second = self.item(), self.item()
        self.item(1)
        inbox.take(second, self.helper, over=False)
        self.login("hjalp")
        self.assertEqual(self.client.get("/api/v2/inkorg/tilldela?herd=G1").status_code, 403)
        self.login("man")

        def preview():
            return self.client.get("/api/v2/inkorg/tilldela?herd=G1").get_json()

        def assign(revision):
            return self.post("/tilldela", herd="G1", user_id=self.manager.id, revision=revision)

        before = preview()
        self.assertEqual(before["total"], 2)
        self.assertEqual([(p["id"], p["count"]) for p in before["assignees"]], [(self.helper.id, 1)])
        third = self.item()
        self.assertEqual(assign(before["revision"]).status_code, 409)
        self.assertIsNone(self.reload(first).assigned_to_id)
        batch = assign(preview()["revision"]).get_json()
        self.assertEqual(batch["assigned"], [first.id, second.id, third.id])
        self.assertEqual(self.post("/angra", undo=batch["undo"]).get_json(), {"restored": batch["assigned"]})
        self.assertEqual([self.reload(i).assigned_to_id for i in (first, second, third)], [None, self.helper.id, None])

        batch = assign(preview()["revision"]).get_json()
        self.login("hjalp")
        self.post(f"/{third.id}/ta-over")
        self.login("man")
        self.assertEqual(self.post("/angra", undo=batch["undo"]).status_code, 409)
        self.assertEqual([self.reload(i).assigned_to_id for i in (first, second)], [self.manager.id, self.manager.id])
        self.assertEqual(self.reload(third).assigned_to_id, self.helper.id)

    def test_a_manager_gives_away_what_someone_who_is_away_has_in_their_genebank(self):
        mine, other, free = self.item(), self.item(2), self.item()
        self.mellerud_helper.add_role("helper", self.genebanks[0].id)
        away = db.User.get_by_id(self.mellerud_helper.id)
        for item in (mine, other):
            inbox.take(item, away, over=False)
        path = f"/api/v2/inkorg/tilldela?from_user={away.id}"
        self.login("hjalp")
        self.assertEqual(self.client.get(path).status_code, 403)
        refused = self.post("/tilldela", from_user=away.id, user_id=self.helper.id, revision="x")
        self.assertEqual(refused.status_code, 403)
        self.login("man")  # manager of Gotland
        preview = self.client.get(path).get_json()
        self.assertEqual(preview["total"], 1)
        self.assertEqual(preview["items"], [mine.id])
        self.assertIn(self.helper.id, preview["can_take"])
        self.assertEqual(self.client.get(f"{path}&herd=G1").status_code, 400)
        for body in ({}, {"from_user": "1"}, {"from_user": True}, {"herd": "G1", "from_user": away.id}):
            sent = self.post("/tilldela", user_id=self.helper.id, revision=preview["revision"], **body)
            self.assertEqual(sent.status_code, 400, body)
        given = self.post("/tilldela", from_user=away.id, user_id=self.helper.id, revision=preview["revision"])
        self.assertEqual(given.get_json()["assigned"], [mine.id])
        holders = [self.reload(i).assigned_to_id for i in (mine, other, free)]
        self.assertEqual(holders, [self.helper.id, away.id, None])
        self.assertEqual(self.post("/angra", undo=given.get_json()["undo"]).status_code, 200)
        self.assertEqual(self.reload(mine).assigned_to_id, away.id)
        self.login("admin")
        both = self.client.get(path).get_json()
        self.assertEqual(both["total"], 2)
        self.assertNotIn(self.helper.id, both["can_take"])  # works in the one genebank only
        self.assertIn(away.id, both["can_take"])

    def test_take_and_take_over(self):
        item = self.item(0)
        self.login("hjalp")
        resp = self.post(f"/{item.id}/ta")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual((resp.get_json()["state"], resp.get_json()["assigned_to"]["id"]), ("tagen", self.helper.id))

        self.login("man")
        self.assertEqual(self.post(f"/{item.id}/ta").status_code, 409)
        resp = self.post(f"/{item.id}/ta-over")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.reload(item).assigned_to_id, self.manager.id)
        notice = db.Notice.get(db.Notice.kind == "overtagen")
        self.assertEqual((notice.user_id, notice.item_id), (self.helper.id, item.id))
        kinds = [e.kind for e in db.InboxEvent.select().where(db.InboxEvent.item == item.id).order_by(db.InboxEvent.id)]
        self.assertEqual(kinds, ["inkommen", "tagen", "overtagen"])

    def test_a_closed_item_cannot_be_taken(self):
        item = self.item(0)
        inbox.take(item, self.helper, over=False)
        inbox.change_state(item, self.helper, "skrap")
        self.login("man")
        self.assertEqual(self.post(f"/{item.id}/ta").status_code, 409)
        self.assertEqual(self.post(f"/{item.id}/ta-over").status_code, 409)

    def test_assign_is_for_managers_and_admins_in_scope(self):
        gotland, mellerud = self.item(0), self.item(2)
        self.login("hjalp")
        self.assertEqual(self.post(f"/{gotland.id}/tilldela", user_id=self.helper.id).status_code, 403)
        self.login("man")  # manager of Gotland
        self.assertEqual(self.post(f"/{mellerud.id}/tilldela", user_id=self.mellerud_helper.id).status_code, 403)
        self.assertEqual(self.post(f"/{gotland.id}/tilldela", user_id=self.mellerud_helper.id).status_code, 400)
        self.assertEqual(self.post(f"/{gotland.id}/tilldela", user_id=self.owner.id).status_code, 400)
        resp = self.post(f"/{gotland.id}/tilldela", user_id=self.helper.id)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual((resp.get_json()["state"], resp.get_json()["assigned_to"]["id"]), ("tagen", self.helper.id))
        notice = db.Notice.get(db.Notice.kind == "tilldelad")
        self.assertEqual((notice.user_id, notice.item_id), (self.helper.id, gotland.id))
        self.login("admin")
        self.assertEqual(self.post(f"/{mellerud.id}/tilldela", user_id=self.mellerud_helper.id).status_code, 200)

    def test_assign_all_open_items_of_a_herd(self):
        first, second, closed, other = self.item(0), self.item(0), self.item(0), self.item(1)
        held = self.item(0)
        held.ref_data = {inbox.PURPOSE: inbox.HELD_RABBIT}
        held.save()
        inbox.take(closed, self.helper, over=False)
        inbox.change_state(closed, self.helper, "skrap")
        self.login("man")
        refused = self.post("/tilldela", herd="G1", user_id=self.helper.id)
        self.assertEqual(refused.status_code, 400)
        self.assertIn("revision", refused.get_json()["detail"])
        self.assertIsNone(self.reload(first).assigned_to_id)
        preview = self.client.get("/api/v2/inkorg/tilldela?herd=G1").get_json()
        self.assertEqual(preview["total"], 2)
        resp = self.post("/tilldela", herd="G1", user_id=self.helper.id, revision=preview["revision"])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(resp.get_json()["assigned"], [first.id, second.id])
        self.assertIsNone(self.reload(held).assigned_to_id)
        self.assertIsNone(self.reload(other).assigned_to_id)
        self.assertEqual(self.reload(closed).state, "skrap")
        self.login("hjalp")
        self.assertEqual(self.post("/tilldela", herd="G2", user_id=self.helper.id).status_code, 403)

    def test_an_item_waiting_for_a_parent_keeps_waiting_when_assigned(self):
        item = self.item(0)
        inbox.take(item, self.helper, over=False)
        document = item.documents.get()
        inbox.update_document(item, document, self.helper, {"waiting_for": ["G1-2199"]})
        inbox.change_state(item, self.helper, "vantar_foralder")
        inbox.assign(item, self.manager, self.manager)
        self.assertEqual((item.state, item.assigned_to_id), ("vantar_foralder", self.manager.id))


class TestStates(InboxTest):
    STATES = inbox.OPEN_STATES + inbox.CLOSED_STATES

    def at(self, state):
        """An item in `state`, held by the helper when that state has a handler."""
        item = self.item(0)
        document = item.documents.get()
        document.waiting_for = ["G1-2199"]
        document.save()
        item.state = state
        item.assigned_to = self.helper if state in inbox.HELD_STATES or state in inbox.CLOSED_STATES else None
        item.save()
        return item

    def test_every_transition_follows_the_table(self):
        other = self.item(1)
        for start in self.STATES:
            for target in inbox.TRANSITIONS:
                with self.subTest(start=start, target=target):
                    item = self.at(start)
                    who = self.manager if start in inbox.CLOSED_STATES else self.helper
                    try:
                        inbox.change_state(item, who, target, note="Kullstorleken saknas", duplicate_of=other.id)
                        changed = True
                    except inbox.InboxError as exc:
                        self.assertEqual(exc.status, 409, exc.detail)
                        changed = False
                    self.assertEqual(changed, start in inbox.TRANSITIONS[target])
                    self.assertEqual(self.reload(item).state, target if changed else start)

    def test_only_the_handler_changes_the_state(self):
        item = self.at("tagen")
        self.login("man")
        self.assertEqual(self.post(f"/{item.id}/lage", state="skrap").status_code, 409)
        self.login("hjalp")
        self.assertEqual(self.post(f"/{item.id}/lage", state="skrap").status_code, 200)

    def test_a_state_that_is_not_text_is_a_bad_request(self):
        item = self.at("tagen")
        self.login("hjalp")
        for state in (["skrap"], {"a": 1}, 7, None):
            with self.subTest(state=state):
                self.assertEqual(self.post(f"/{item.id}/lage", state=state).status_code, 400)
        self.assertEqual(self.reload(item).state, "tagen")

    def test_the_rules_of_each_state(self):
        other = self.item(1)
        self.login("hjalp")
        item = self.at("tagen")
        db.InboxDocument.update(waiting_for=None).where(db.InboxDocument.item == item.id).execute()
        self.assertEqual(self.post(f"/{item.id}/lage", state="vantar_foralder").status_code, 400)
        self.assertEqual(self.post(f"/{item.id}/lage", state="ofullstandig").status_code, 400)
        self.assertEqual(self.post(f"/{item.id}/lage", state="dubblett").status_code, 400)
        self.assertEqual(self.post(f"/{item.id}/lage", state="dubblett", duplicate_of=item.id).status_code, 400)
        self.assertEqual(self.post(f"/{item.id}/lage", state="klar").status_code, 409)  # a document left (#599)
        self.assertEqual(self.post(f"/{item.id}/lage", state="tagen").status_code, 409)

        resp = self.post(f"/{item.id}/lage", state="ofullstandig", note="Pappersintyget saknas")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        event = db.InboxEvent.select().where(db.InboxEvent.kind == "lage").get()
        self.assertEqual(event.detail, {"from": "tagen", "to": "ofullstandig", "note": "Pappersintyget saknas"})
        self.assertEqual(self.post(f"/{item.id}/lage", state="tagen").status_code, 200)

        resp = self.post(f"/{item.id}/lage", state="dubblett", duplicate_of=other.id)
        self.assertEqual(resp.get_json()["duplicate_of"], other.id)
        self.assertIsNotNone(self.reload(item).closed_at)

    def test_a_message_is_closed_as_answered(self):
        item = self.at("tagen")
        db.InboxItem.update(kind="meddelande").where(db.InboxItem.id == item.id).execute()
        self.login("hjalp")
        resp = self.post(f"/{item.id}/lage", state="klar", note="Besvarat i telefon")
        self.assertEqual(resp.status_code, 409, resp.get_json())  # a photo that came with an answer is still open
        db.InboxDocument.delete().where(db.InboxDocument.item == item.id).execute()

        resp = self.post(f"/{item.id}/lage", state="klar", note="Besvarat i telefon")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(resp.get_json()["state"], "klar")
        self.assertIsNotNone(resp.get_json()["closed_at"])
        event = db.InboxEvent.select().where(db.InboxEvent.kind == "lage").get()
        self.assertEqual(event.detail, {"from": "tagen", "to": "klar", "note": "Besvarat i telefon"})
        self.assertFalse(db.MailMessage.select().where(db.MailMessage.kind == "inlasning.klar").exists())

    def test_an_item_without_documents_is_closed_as_answered_whatever_its_kind(self):
        self.login("hjalp")
        for state in inbox.HELD_STATES:
            with self.subTest(state):
                item = self.at(state)
                db.InboxItem.update(kind="mail").where(db.InboxItem.id == item.id).execute()
                db.InboxDocument.delete().where(db.InboxDocument.item == item.id).execute()  # all skipped
                resp = self.post(f"/{item.id}/lage", state="klar")
                self.assertEqual(resp.status_code, 200, resp.get_json())
                self.assertEqual(resp.get_json()["state"], "klar")
        with_document = self.at("tagen")
        resp = self.post(f"/{with_document.id}/lage", state="klar")  # #599: the view reloads on a 409
        self.assertEqual(
            (resp.status_code, resp.get_json()["detail"]), (409, "Gör klart eller avfärda dokumenten först.")
        )

    def test_handing_over_to_the_manager(self):
        item = self.at("tagen")
        self.login("hjalp")
        resp = self.post(f"/{item.id}/lage", state="hos_genbanksansvarig", note="Datum före senaste rad")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIsNone(resp.get_json()["assigned_to"])
        event = db.InboxEvent.select().where(db.InboxEvent.kind == "lage").get()
        self.assertEqual(event.detail["varfor"], "Datum före senaste rad")  # #402: not the note
        self.assertNotIn("note", event.detail)
        notices = db.Notice.select().where(db.Notice.kind == "lamnad")
        self.assertEqual([n.user_id for n in notices], [self.manager.id])
        self.login("man")
        self.assertEqual(self.post(f"/{item.id}/ta").get_json()["state"], "tagen")

    def test_only_a_manager_or_admin_reopens(self):
        item = self.at("tagen")
        inbox.change_state(item, self.helper, "skrap")
        self.login("hjalp")
        self.assertEqual(self.post(f"/{item.id}/lage", state="tagen").status_code, 403)
        self.login("man")
        resp = self.post(f"/{item.id}/lage", state="tagen")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual((resp.get_json()["assigned_to"]["id"], resp.get_json()["closed_at"]), (self.manager.id, None))


class TestDocuments(InboxTest):
    def patch(self, item, document, **body):
        return self.client.patch(f"/api/v2/inkorg/{item.id}/dokument/{document.id}", json=body)

    def test_the_handler_describes_the_document(self):
        item = self.item(0)
        document = item.documents.get()
        self.login("hjalp")
        self.assertEqual(self.patch(item, document, rotation=90).status_code, 409)  # not taken
        self.post(f"/{item.id}/ta")
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        resp = self.patch(item, document, rotation=90, doc_type="intyg", cert_format="handskrivet", mask_rects=rects)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        body = resp.get_json()["document"]
        self.assertEqual((body["rotation"], body["cert_format"], body["mask_rects"]), (90, "handskrivet", rects))
        self.assertEqual(
            self.patch(item, document, mask_rects=None).get_json()["document"]["frame_suggestion"],
            inbox.HANDWRITTEN_FRAME,
        )
        for bad in [
            {"rotation": 45},
            {"doc_type": "kvitto"},
            {"cert_format": "okand"},
            {"mask_rects": [{"x": 0.5, "y": 0, "w": 0.6, "h": 1}]},
            {"mask_rects": [{"x": 0, "y": 0, "w": 0, "h": 1}]},
            {"waiting_for": ["inget nummer"]},
            {"waiting_for": ["G1-2111"]},  # already in Stamboken
            {"dismissed": "ja"},
            {"individual_id": 1},
            {},
        ]:
            with self.subTest(bad):
                self.assertEqual(self.patch(item, document, **bad).status_code, 400)
        self.assertEqual(
            self.patch(item, document, waiting_for=["G1-2199"]).get_json()["document"]["status"], "vantar_foralder"
        )
        other = self.item(1).documents.get()
        self.assertEqual(self.patch(item, other, rotation=0).status_code, 404)

    def test_dismissing_the_last_document_closes_the_item_and_tells_the_uploader(self):
        item = self.item(0, documents=2)
        first, second = item.documents.order_by(db.InboxDocument.id)
        self.login("hjalp")
        self.post(f"/{item.id}/ta")
        self.assertEqual(self.patch(item, first, dismissed=True).get_json()["item"]["state"], "tagen")
        self.assertEqual(self.patch(item, first, dismissed=False).get_json()["document"]["status"], "ny")
        self.patch(item, first, dismissed=True)
        resp = self.patch(item, second, dismissed=True)
        self.assertEqual(resp.get_json()["item"]["state"], "klar")
        self.assertEqual(resp.get_json()["document"]["status"], "avfardad")
        notice = db.Notice.get(db.Notice.kind == "klar")
        self.assertEqual(notice.user_id, self.owner.id)
        self.assertIsNotNone(notice.mailed_at)  # it has a mail of its own, never in the digest

    def test_the_same_image_twice_is_flagged(self):
        first, second = self.item(0), self.item(0)
        self.login("hjalp")
        (document,) = self.client.get(f"/api/v2/inkorg/{second.id}").get_json()["documents"]
        self.assertEqual(document["duplicates"], [{"item_id": first.id, "document_id": first.documents.get().id}])


class TestUploaderAndNotices(InboxTest):
    def test_my_uploads_in_plain_words(self):
        mine, other = self.item(0), self.item(1, sender=self.manager)
        inbox.take(mine, self.helper, over=False)
        self.login("owner")
        resp = self.client.get("/api/v2/inkorg/mina-inskick")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(
            resp.get_json()["items"],
            [
                {
                    "id": mine.id,
                    "status": "under_arbete",
                    "received_at": mine.received_at.isoformat(),
                    "herd": "G1",
                    "documents": 1,
                    "individuals": [],
                    "sex_change": None,
                    "question": None,
                    "exchange": [],
                    "waiting_for_you": False,
                    "can_comment": True,
                    "dismissed": [],
                }
            ],
        )
        self.assertNotIn(other.id, [i["id"] for i in resp.get_json()["items"]])
        self.assertNotIn("assigned_to", resp.get_json()["items"][0])

    def test_my_uploads_name_only_my_own_dismissed_photos(self):
        """Codex r6: a photo in someone else's answer is not mine to see, and a form typed in is done, not dismissed."""
        item = self.item(0, documents=3)
        mine, theirs, form = item.documents.order_by(db.InboxDocument.id)
        inbox.log_event(item, None, "svar", text="Här är kullen.", documents=[theirs.id])  # the breeder's answer
        inbox.take(item, self.helper, over=False)
        self.login("hjalp")
        for document in (mine, theirs):
            url = f"/api/v2/inkorg/{item.id}/dokument/{document.id}"
            self.assertEqual(self.client.patch(url, json={"dismissed": True}).status_code, 200)
        event = self.reload(item).events.where(db.InboxEvent.kind == "dokument").first()
        self.assertEqual(event.detail["dismissed"], True)
        db.InboxDocument.update(done_at=inbox.now(), doc_type="arsblankett").where(
            db.InboxDocument.id == form.id
        ).execute()  # typed in, as …/spara does
        inbox.close_if_done(self.reload(item), self.helper)
        self.login("owner")
        (shown,) = self.client.get("/api/v2/inkorg/mina-inskick").get_json()["items"]
        self.assertEqual(shown["status"], "delvis_avfardat")
        self.assertEqual(
            shown["dismissed"], [{"n": 1, "doc_type": "intyg", "digital": False, "text": "Intyg 1: Avfärdat."}]
        )

    def test_my_uploads_show_the_questions_to_me_and_my_own_answers_and_nothing_else(self):
        mine = self.item(0)
        membership = db.Membership.create(member_number=990)
        person = dict(first_name="Test", last_name="Medlem", membership=membership, user=self.owner.id)
        linked = db.Member.create(**person).id

        def event(kind, **detail):
            user = self.helper.id if kind != "svar" else None
            return db.InboxEvent.create(item=mine, user=user, kind=kind, detail=detail).id

        asked = event("fraga", text="Vilket år?", to="avsandaren")
        to_breeder = event("fraga", text="Vilken färg?", to="innehavaren", herd="G2")
        event("fraga", text="Godkänns färgen?", to="genbanksansvarig")
        event("lage", **{"from": "tagen", "to": "ofullstandig", "note": "Baksidan saknas."})
        event("svar", text="2025.", question=asked, sender_user=self.owner.id, uploader=True)
        event("svar", text="Här är baksidan.", question=None, sender_user=self.owner.id, uploader=True)
        event("svar", text=None, documents=[], question=None, sender_user=self.owner.id, uploader=True)  # a photo
        # Not marked when it came in: matched by "(ärende N)" or by an address alone, which can be shared.
        event("svar", text="Bara ärendenumret.", sender_user=self.owner.id)
        event("svar", text="Från kontots medlems adress.", sender_member=linked)
        event("svar", text="Också viltgrå.", question=to_breeder, sender_user=self.owner.id, uploader=True)  # not shown
        event("svar", text="Ja.", sender_user=self.manager.id)
        event("svar", text="Okänd.", sender_member=None)
        self.login("owner")
        (shown,) = self.client.get("/api/v2/inkorg/mina-inskick").get_json()["items"]
        self.assertEqual(
            [(row["kind"], row["text"]) for row in shown["exchange"]],
            [
                ("fraga", "Vilket år?"),
                ("fraga", "Baksidan saknas."),
                ("svar", "2025."),
                ("svar", "Här är baksidan."),
                ("svar", None),
            ],
        )
        self.assertTrue(all(set(row) == {"kind", "at", "text"} for row in shown["exchange"]))  # no name, no address

        inbox_purge._clear_text([mine.id])  # the purge takes the text and who answered: nothing is left to show
        marked = mine.events.where(db.InboxEvent.kind == "svar").order_by(db.InboxEvent.id).first()
        self.assertEqual(set(marked.detail) & {"text", "sender_user", "uploader"}, set())
        event("svar", text="Sent svar.", question=asked, sender_user=self.owner.id, uploader=True)  # it may quote it
        (shown,) = self.client.get("/api/v2/inkorg/mina-inskick").get_json()["items"]
        self.assertEqual(shown["exchange"], [])

    def test_my_uploads_say_whether_we_wait_for_the_uploader(self):
        def item(state, *asked):
            it = self.item(0)
            it.state = state
            it.save()
            for to in asked:
                db.InboxEvent.create(item=it, user=self.helper.id, kind="fraga", detail={"text": "?", "to": to})
            return it.id

        waiting = {
            item("vantar_uppfodare", "avsandaren"): True,
            item("vantar_uppfodare", "avsandaren", "innehavaren"): False,  # the last question went to the breeder
            item("vantar_uppfodare", "innehavaren", "avsandaren"): True,
            item("vantar_uppfodare", "avsandaren", "genbanksansvarig"): False,
            item("ofullstandig"): True,
            item("tagen", "avsandaren"): False,  # answered
        }
        self.login("owner")
        items = self.client.get("/api/v2/inkorg/mina-inskick").get_json()["items"]
        self.assertEqual({row["id"]: row["waiting_for_you"] for row in items}, waiting)

    def test_my_uploads_leave_out_a_held_photo_of_every_purpose(self):
        sent = self.item(0)
        held = [self.item(0) for _ in (*inbox.PURPOSES, inbox.HELD_RABBIT)]
        for item, purpose in zip(held, (*inbox.PURPOSES, inbox.HELD_RABBIT), strict=True):
            item.ref_data = {inbox.PURPOSE: purpose}
            item.save()
        self.login("owner")
        ids = [i["id"] for i in self.client.get("/api/v2/inkorg/mina-inskick").get_json()["items"]]
        self.assertEqual(ids, [sent.id])

    def test_the_list_reads_no_notice_and_the_page_marks_them_seen(self):
        mine = self.item(0)
        inbox.notify(self.owner, "klar", mine)
        inbox.notify(self.owner, "svar", mine)
        inbox.notify(self.manager, "klar", mine)
        self.assertEqual(self.client.post("/api/v2/inkorg/mina-inskick/sedda").status_code, 401)
        self.login("owner")

        def unread():
            rows = db.Notice.select().where((db.Notice.user == self.owner.id) & db.Notice.read_at.is_null(True))
            return sorted(row.kind for row in rows)

        for method in (self.client.get, self.client.head):  # a link to the list changes nothing
            self.assertEqual(method("/api/v2/inkorg/mina-inskick").status_code, 200)
        self.assertEqual(unread(), ["klar", "svar"])
        resp = self.client.post("/api/v2/inkorg/mina-inskick/sedda")
        self.assertEqual((resp.status_code, resp.get_json()), (200, {"read": 1}))
        self.assertEqual(unread(), ["svar"])
        self.assertEqual(self.client.post("/api/v2/inkorg/mina-inskick/sedda").get_json(), {"read": 0})
        theirs = db.Notice.get((db.Notice.user == self.manager.id) & (db.Notice.kind == "klar"))
        self.assertIsNone(theirs.read_at)

    def test_notices_list_read_and_mail_setting(self):
        first, second = self.item(0), self.item(0)
        self.login("hjalp")
        body = self.client.get("/api/v2/inkorg/notiser").get_json()
        self.assertEqual(([n["item_id"] for n in body["notices"]], body["unread"]), ([second.id, first.id], 2))
        self.assertEqual(body["notices"][0]["text"], "Ny post i inläsningskön")
        resp = self.post("/notiser/las", ids=[body["notices"][0]["id"]])
        self.assertEqual(resp.get_json(), {"read": 1, "unread": 1})
        self.assertEqual(self.post("/notiser/las", all=True).get_json(), {"read": 1, "unread": 0})
        self.assertEqual(self.post("/notiser/las").status_code, 400)

        self.assertEqual(self.client.get("/api/v2/inkorg/notiser/installning").get_json(), {"mail_enabled": True})
        resp = self.client.put("/api/v2/inkorg/notiser/installning", json={"mail_enabled": False})
        self.assertEqual(resp.get_json(), {"mail_enabled": False})
        self.assertFalse(inbox.mail_enabled(self.helper))
        self.login("man")  # someone else's notices are not theirs to read
        self.assertEqual(self.post("/notiser/las", ids=[n["id"] for n in body["notices"]]).get_json()["read"], 0)


class TestStateContext(InboxTest):
    """#599: what the queue's state labels name: whom a question went to, and the genebank's managers."""

    def test_list_and_detail_name_who_was_asked_and_the_genebanks_managers(self):
        db.User.update(fullname="Per Provberg").where(db.User.id == self.manager.id).execute()
        asked, plain = self.item(0), self.item(0)
        inbox.log_event(asked, self.helper, "fraga", to="innehavaren", herd="G9002", text="Hur?")
        inbox.log_event(asked, self.helper, "fraga", to="genbanksansvarig", text="Och du?")
        db.InboxItem.update(state="vantar_uppfodare").where(db.InboxItem.id == asked.id).execute()
        self.login("hjalp")
        rows = {r["id"]: r for r in self.client.get("/api/v2/inkorg?scope=alla").get_json()["items"]}
        detail = self.client.get(f"/api/v2/inkorg/{asked.id}").get_json()
        for row in (rows[asked.id], detail):
            self.assertEqual(row["waiting_on"], {"to": "genbanksansvarig", "herd": None})  # the latest question
            self.assertEqual((row["genebank_name"], row["genebank_managers"]), ("gotlandskanin", ["Per Provberg"]))
        self.assertIsNone(rows[plain.id]["waiting_on"])
        self.assertNotIn("@", str(rows[asked.id]["waiting_on"]))
        inbox.log_event(asked, self.helper, "fraga", to="innehavaren", herd="G9002", text="Hur?")
        self.assertEqual(
            self.client.get(f"/api/v2/inkorg/{asked.id}").get_json()["waiting_on"],
            {"to": "innehavaren", "herd": "G9002"},
        )

    def test_a_sale_request_after_a_question_waits_for_its_seller_or_genbanksansvarig(self):
        # Codex 2026-12-20: the latest of the question and the request says whom the item waits for (waits_for_sales);
        # then the latest request still waiting, at genbanksansvarig while it is escalated
        item = self.item(0)
        rabbits = list(db.Individual.select().limit(2))
        inbox.log_event(item, self.helper, "fraga", to="avsandaren", text="Datumet?")
        older, newer = (
            db.SaleRequest.create(
                individual=rabbit,
                from_herd=seller,
                to_herd=self.herds[0],
                sale_date="2026-12-01",
                inbox_item_id=item.id,
            )
            for rabbit, seller in zip(rabbits, (self.herds[1], self.herds[2]), strict=True)
        )
        for request in (older, newer):
            inbox.log_event(item, self.helper, inbox.SALE_REQUEST_EVENT, request=request.id, seller="G0000")
        inbox.log_event(item, self.helper, inbox.SALE_REQUEST_EVENT, request=0, seller="G0000", direct=True)
        db.InboxItem.update(state="vantar_uppfodare").where(db.InboxItem.id == item.id).execute()

        def waiting_on():  # the context itself: opening the item would settle a request the fixture's rabbit fits
            return inbox.state_context([self.reload(item)])[item.id]["waiting_on"]

        self.assertEqual(waiting_on(), {"to": "saljaren", "herd": self.herds[2].herd})
        db.SaleRequest.update(state="atertagen").where(db.SaleRequest.id == newer.id).execute()
        self.assertEqual(waiting_on(), {"to": "saljaren", "herd": self.herds[1].herd})  # the one still waiting
        escalation = self.item(0)
        db.InboxItem.update(ref_type=inbox.SALE_REQUEST_ITEM, ref_id=older.id, state="hos_genbanksansvarig").where(
            db.InboxItem.id == escalation.id
        ).execute()
        self.assertEqual(waiting_on(), {"to": "genbanksansvarig", "herd": None})
        # still a sale and no mail (#773), as the case itself says
        self.assertIs(inbox.state_context([self.reload(item)])[item.id]["waits_for_sales"], True)
        self.assertIs(sale_request.waits_for_sales(self.reload(item)), True)
        db.SaleRequest.update(state="avvisad").where(db.SaleRequest.id == older.id).execute()
        self.assertIsNone(waiting_on())

    def test_a_link_members_name_is_in_the_detail_as_in_the_list(self):
        member = db.Member.create(
            first_name="Eva", last_name="Exempel", email="eva@example.invalid", membership=db.Membership.create()
        )
        item = self.item(0)
        db.InboxItem.update(sender_user=None, member=member.id).where(db.InboxItem.id == item.id).execute()
        self.login("hjalp")
        rows = {r["id"]: r for r in self.client.get("/api/v2/inkorg?scope=alla").get_json()["items"]}
        self.assertEqual(rows[item.id]["member_name"], "Eva Exempel")
        self.assertEqual(self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["member_name"], "Eva Exempel")


class TestNews(InboxTest):
    """#743: the list says what has come on the reader's own items since they last had them open."""

    def setUp(self):
        super().setUp()
        self.item_ = self.item()
        inbox.take(self.item_, self.helper, over=False)

    def shown(self, name="hjalp", item=None):
        self.login(name)
        rows = {r["id"]: r for r in self.client.get("/api/v2/inkorg?scope=alla&state=alla").get_json()["items"]}
        found = rows[(item or self.item_).id]["news"]
        return found and found["kind"]

    def open(self, name="hjalp"):
        self.login(name)
        self.assertEqual(self.client.get(f"/api/v2/inkorg/{self.item_.id}").status_code, 200)

    def note(self, name="man", text="Ringde."):
        self.login(name)
        self.assertEqual(self.post(f"/{self.item_.id}/anteckning", text=text, about="ingen").status_code, 200)

    def answer(self, **detail):
        inbox.add_answer(self.reload(self.item_), {"text": "Modern är G1.", "documents": [], **detail})

    def test_an_answer_is_news_until_the_handler_opens_the_item(self):
        self.assertIsNone(self.shown())
        self.answer()
        self.assertEqual(self.shown(), "svar")
        self.assertIsNone(self.shown("man"))  # someone else's item: no news of the reader's
        self.open("man")
        self.assertEqual(self.shown(), "svar")  # a colleague's opening reads nothing for the handler
        self.open()
        self.assertIsNone(self.shown())

    def test_news_within_the_hour_of_an_opening_is_read_by_the_next_one(self):
        # the opening is otherwise logged once an hour, and the second one would leave the answer unread
        self.open()
        self.note()
        self.assertEqual(self.shown(), "anteckning")
        self.open()
        self.assertIsNone(self.shown())
        opened = db.InboxEvent.select().where((db.InboxEvent.item == self.item_.id) & (db.InboxEvent.kind == "oppnad"))
        self.assertEqual(opened.count(), 2)
        self.open()
        self.assertEqual(opened.count(), 2)  # nothing new: a reload still logs nothing

    def test_ones_own_note_and_own_text_are_no_news(self):
        self.note("hjalp")
        self.assertIsNone(self.shown())
        self.answer(sender_user=self.helper.id)
        self.assertIsNone(self.shown())

    def test_only_an_opening_reads_news(self):
        self.open()
        self.answer()
        inbox.log_event(self.reload(self.item_), self.helper, "original_visat", document=1)  # a photo in an old tab
        self.assertEqual(self.shown(), "svar")

    def test_giving_the_item_away_and_undoing_it_reads_nothing(self):
        inbox.assign(self.reload(self.item_), self.manager, self.manager)
        self.answer()
        change = partial(inbox.assign, by=self.manager, to=self.helper)
        receipt = inbox.record_assignment(self.reload(self.item_), change)
        self.assertIsNone(self.shown("man"))
        inbox.undo_assignments([receipt], self.manager)
        self.assertEqual(self.shown("man"), "svar")

    def test_an_item_given_to_its_handler_again_keeps_its_news(self):
        self.answer()
        inbox.assign(self.reload(self.item_), self.manager, self.helper)
        self.assertEqual(self.shown(), "svar")

    def test_the_seller_s_answer_is_news_but_not_a_request_taken_back_or_never_sent(self):
        for detail, kind in (
            ({"state": "atertagen"}, None),
            ({"state": "godkand", "direct": True}, None),
            ({"state": "avvisad"}, "svar"),
        ):
            with self.subTest(detail):
                inbox.log_event(self.reload(self.item_), None, "forsaljning_slut", request=1, **detail)
                self.assertEqual(self.shown(), kind)

    def test_a_handler_who_no_longer_works_the_genebank_gets_none(self):
        self.note()
        inbox.assign(self.reload(self.item_), self.manager, self.helper)
        self.assertEqual(self.shown(), "anteckning")
        with mock.patch.object(inbox, "can_handle", return_value=False):
            self.assertIsNone(self.shown())

    def test_the_notice_page_reads_no_news(self):
        self.answer()
        self.login("hjalp")
        self.assertEqual(self.post("/notiser/las", all=True).status_code, 200)
        self.assertEqual(self.shown(), "svar")

    def test_an_answer_goes_before_a_later_note(self):
        self.answer()
        self.note()
        self.assertEqual(self.shown(), "svar")

    def test_what_was_there_when_the_item_was_assigned_is_no_news(self):
        self.note()
        inbox.assign(self.reload(self.item_), self.manager, self.admin)
        self.assertIsNone(self.shown("admin"))
        self.answer()
        self.assertEqual(self.shown("admin"), "svar")
        self.assertIsNone(self.shown())

    def test_a_mail_that_may_be_an_answer_is_news_while_it_is_open(self):
        mail_ = self.item()
        inbox.log_event(mail_, None, "inkommen", maybe_item=self.item_.id)
        self.assertEqual(self.shown(), "kanske_svar")
        db.InboxItem.update(state="skrap").where(db.InboxItem.id == mail_.id).execute()
        self.assertIsNone(self.shown())

    def test_a_closed_or_released_item_has_none(self):
        self.answer()
        db.InboxItem.update(state="klar").where(db.InboxItem.id == self.item_.id).execute()
        self.assertIsNone(self.shown())
        db.InboxItem.update(state="ny", assigned_to=None).where(db.InboxItem.id == self.item_.id).execute()
        self.assertIsNone(self.shown())


class TestJustOpened(InboxTest):
    """#410: two who read the same case that nobody has."""

    def shown(self, item, user):
        item = self.reload(item)
        opened = inbox.queue_items_json([item], user)[0]["opened"]
        self.assertEqual(inbox.item_detail(item, user)["opened"], opened)
        return opened

    def test_a_colleague_sees_who_opened_a_case_that_nobody_has(self):
        item = self.item()
        inbox.open_item(item, self.helper)
        event = item.events.where(db.InboxEvent.kind == "oppnad").get()
        name = inbox.person_names([self.helper.id])[self.helper.id]
        self.assertEqual(self.shown(item, self.manager), {"name": name, "at": inbox._iso(event.at)})
        self.assertIsNone(self.shown(item, self.helper))  # their own

        inbox.take(self.reload(item), self.helper, over=False)
        self.assertIsNone(self.shown(item, self.manager))  # the row says who has it
        inbox.release(self.reload(item), self.helper)
        self.assertIsNone(self.shown(item, self.manager))  # put back: done with it
        for _ in range(2):
            inbox.open_item(self.reload(item), self.helper)  # and reads it again, within the hour
        self.assertEqual(self.shown(item, self.manager)["name"], name)
        self.assertEqual(item.events.where(db.InboxEvent.kind == "oppnad").count(), 2)

    def test_only_the_last_hour(self):
        item = self.item()
        inbox.open_item(item, self.helper)
        long_ago = inbox.now() - timedelta(hours=1, minutes=1)
        db.InboxItem.update(state_changed_at=long_ago - timedelta(days=1)).where(db.InboxItem.id == item.id).execute()
        db.InboxEvent.update(at=long_ago).where(db.InboxEvent.kind == "oppnad").execute()
        self.assertIsNone(self.shown(item, self.manager))


class TestGroups(InboxTest):
    """#743 `grouped=1`: every open item in one group, by what it asks of the reader."""

    def put(self, handler=None, state="ny", days=0, herd=0, **fields):
        item = self.item(herd)
        since = inbox.now() - timedelta(days=days)
        db.InboxItem.update(
            assigned_to=handler, assigned_at=handler and since, state=state, state_changed_at=since, **fields
        ).where(db.InboxItem.id == item.id).execute()
        return self.reload(item)

    def listed(self, name="hjalp", **query):
        self.login(name)
        resp = self.client.get("/api/v2/inkorg", query_string={"grouped": 1, "scope": "alla", **query})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return resp.get_json()

    def groups(self, name="hjalp", **query):
        return {row["id"]: row["group"] for row in self.listed(name, show=",".join(inbox.GROUPS), **query)["items"]}

    def test_a_waiting_item_given_to_another_has_not_been_left_lying(self):
        item = self.put(self.helper, "ofullstandig", 15)
        self.assertEqual(self.groups("man")[item.id], "liggande")
        shown = {
            "assigned_to": self.helper.id,
            "assigned_at": inbox._iso(item.assigned_at),
            "state": item.state,
            "state_changed_at": inbox._iso(item.state_changed_at),
        }
        db.InboxItem.update(state="tagen", state_changed_at=inbox.now()).where(db.InboxItem.id == item.id).execute()
        refused = self.post(f"/{item.id}/tilldela", user_id=self.manager.id, **shown)  # an answer has come meanwhile
        self.assertEqual(refused.status_code, 409)
        self.assertIn("Titta på det igen", refused.get_json()["detail"])
        self.assertEqual(self.reload(item).assigned_to_id, self.helper.id)
        db.InboxItem.update(state=item.state, state_changed_at=item.state_changed_at).where(
            db.InboxItem.id == item.id
        ).execute()
        other = db.User.get_by_id(self.mellerud_helper.id)
        other.add_role("helper", self.genebanks[0].id)
        self.assertEqual(self.post(f"/{item.id}/tilldela", user_id=other.id, **shown).status_code, 200)
        self.assertEqual(self.reload(item).state_changed_at, item.state_changed_at)  # it waits as before (#740)
        self.assertEqual(self.groups("man")[item.id], "andra")

    def test_each_item_stands_where_it_asks_something_of_the_reader(self):
        helper, manager = self.helper, self.manager
        cases = [  # the item, the helper's group, the manager's of the same genebank
            (self.put(), "nya", "nya"),
            (self.put(helper, "tagen"), "mina", "andra"),
            (self.put(helper, "tagen", 20, stalled=True), "folj", "liggande"),
            (self.put(helper, "vantar_uppfodare", 6), "vantar", "andra"),
            (self.put(helper, "vantar_uppfodare", 7), "folj", "andra"),
            (self.put(helper, "ofullstandig", 14), "folj", "liggande"),
            (self.put(helper, "vantar_foralder", 8), "folj", "andra"),
            (self.put(manager, "vantar_uppfodare", 8), "andra", "folj"),
            (self.put(None, "hos_genbanksansvarig", 1), "andra", "beslut"),
            (self.put(kind="kontroll", ref_type="kon", ref_data={}), "andra", "beslut"),
            (self.put(kind="kontroll", ref_type="forsaljningsbegaran"), "andra", "beslut"),
            (self.put(kind="kontroll", ref_type="sale_proposal"), "andra", "beslut"),  # a helper has no step there
            (self.put(helper, "tagen", kind="kontroll", ref_type="kopanmalan"), "mina", "beslut"),
            (self.put(manager, "tagen", kind="kontroll", ref_type="kopanmalan"), "andra", "mina"),
            (self.put(None, "vantar_uppfodare", 6), "nya", "nya"),  # its handler's account is gone
            (self.put(None, "vantar_uppfodare", 9), "nya", "folj"),  # as the reminder after 7 days
            (self.put(self.mellerud_helper, "tagen"), "nya", "nya"),  # one who has no role here any more
            (self.put(self.mellerud_helper, "vantar_uppfodare", 9), "nya", "folj"),
            (self.put(self.mellerud_helper, "tagen", 20, stalled=True), "nya", "folj"),
            (self.put(helper, "vantar_uppfodare", 1, stalled=True), "vantar", "andra"),  # the flag goes at night
            (self.put(helper, "tagen", 2, stalled=True), "mina", "andra"),
            (self.put(herd=2), "andra", "andra"),  # the other genebank's
            (self.put(genebank=None), "nya", "nya"),
        ]
        for name, column in (("hjalp", 1), ("man", 2)):
            found = self.groups(name)
            for n, case in enumerate(cases):
                with self.subTest(name, n=n):
                    self.assertEqual(found[case[0].id], case[column])

    def test_a_question_to_genbanksansvarig_waits_for_them_but_an_escalated_sale_is_its_own_item(self):
        asked, answered, sale = [self.put(self.helper, "vantar_uppfodare", 1) for _ in range(3)]
        inbox.log_event(asked, self.helper, "fraga", to="genbanksansvarig")
        inbox.log_event(answered, self.helper, "fraga", to="genbanksansvarig")
        inbox.log_event(answered, self.helper, "fraga", to="avsandaren")
        inbox.log_event(sale, self.helper, "fraga", to="genbanksansvarig")
        inbox.log_event(sale, self.helper, "forsaljning", request=1)
        found = self.groups("man")
        self.assertEqual([found[i.id] for i in (asked, answered, sale)], ["beslut", "andra", "andra"])
        self.assertEqual({self.groups()[i.id] for i in (asked, answered, sale)}, {"vantar"})
        # taken over it still waits for the manager; the one who asked never answers it
        db.InboxItem.update(assigned_to=self.manager).where(db.InboxItem.id == asked.id).execute()
        self.assertEqual(self.groups("man")[asked.id], "beslut")
        inbox.log_event(asked, self.manager, "fraga", to="genbanksansvarig")
        self.assertEqual(self.groups("man")[asked.id], "vantar")
        db.InboxItem.update(assigned_to=self.helper).where(db.InboxItem.id == asked.id).execute()
        self.assertEqual(self.groups("man")[asked.id], "andra")

    def test_the_next_free_item_is_one_the_reader_can_take(self):
        first, theirs, last = self.put(), self.put(None, "hos_genbanksansvarig"), self.put()
        notice = self.put(kind="kontroll", ref_type="kopanmalan")
        for name in ("hjalp", "man"):
            self.assertEqual(self.listed(name)["next_untaken"], [first.id, last.id])
            for after, free in ((first, last), (theirs, last), (last, first), (notice, first)):
                self.assertEqual(self.listed(name, after=after.id, herd="G2")["next_untaken"], [free.id])
        self.assertEqual(self.listed("mhjalp", scope="mina")["next_untaken"], [])

    def test_what_one_manager_has_taken_is_no_longer_for_the_others_to_decide(self):
        notice = self.put(kind="kontroll", ref_type="kopanmalan")
        self.assertEqual([self.groups(n)[notice.id] for n in ("man", "admin")], ["beslut", "beslut"])
        self.login("man")
        self.assertEqual(self.client.post(f"/api/v2/inkorg/{notice.id}/ta").status_code, 200)
        self.assertEqual([self.groups(n)[notice.id] for n in ("man", "admin")], ["mina", "andra"])

    def test_a_sex_request_waits_while_the_member_has_a_question(self):
        item = self.put(kind="kontroll", ref_type="kon", ref_data={})
        question = inbox.log_event(item, self.manager, "fraga", to="avsandaren")
        self.assertEqual([self.groups(n)[item.id] for n in ("hjalp", "man")], ["andra", "vantar"])
        inbox.log_event(item, None, "svar", question=question.id)
        self.assertEqual(self.groups("man")[item.id], "beslut")

    def test_an_answer_ends_the_standstill_before_the_night(self):
        item = self.put(self.helper, "tagen", 20, stalled=True)
        self.assertEqual(self.groups()[item.id], "folj")
        db.InboxItem.update(state_changed_at=inbox.now()).where(db.InboxItem.id == item.id).execute()
        self.assertEqual([self.groups(n)[item.id] for n in ("hjalp", "man")], ["mina", "andra"])

    def test_a_handler_without_the_role_left_has_nothing_of_it_to_do(self):
        left = self.put(self.mellerud_helper, "vantar_uppfodare", 9)
        inbox.log_event(left, self.manager, "anteckning", anteckning="Ringde.")
        body = self.listed("mhjalp", after=left.id, group="nytt")
        self.assertEqual((body["items"][0]["group"], body["needs_you"]), ("andra", 0))

    def test_the_counts_add_up_for_every_role_whatever_the_state(self):
        for state in inbox.OPEN_STATES:
            for handler in (None, self.helper, self.manager, self.mellerud_helper):
                for herd in (0, 2):
                    self.put(handler, state, 8, herd)
        for name in ("hjalp", "mhjalp", "man", "admin"):
            for scope in ("mina", "alla"):
                with self.subTest(name, scope=scope):
                    body = self.listed(name, scope=scope, show=",".join(inbox.GROUPS))
                    self.assertEqual(sum(g["count"] for g in body["groups"]), body["mode_counts"]["oppna"])
                    self.assertEqual(len({r["id"] for r in body["items"]}), body["total"])
                    self.assertEqual(
                        [g["group"] for g in body["groups"]],
                        sorted((g["group"] for g in body["groups"]), key=inbox.GROUPS.index),
                    )

    def test_a_group_shows_five_and_what_waits_none_until_asked_for(self):
        new = [self.put() for _ in range(7)]
        waits = self.put(self.helper, "vantar_foralder", 1)
        late = self.put(self.helper, "vantar_uppfodare", 9)
        body = self.listed()
        self.assertEqual([r["id"] for r in body["items"]], [late.id, *(i.id for i in new[:5])])
        self.assertEqual(
            body["groups"],
            [
                {"group": "folj", "count": 1, "shown": 1},
                {"group": "nya", "count": 7, "shown": 5},
                {"group": "vantar", "count": 1, "shown": 0},
            ],
        )
        self.assertEqual((body["total"], body["needs_you"]), (9, 1))
        for query in ({"show": "nya,vantar"}, {"herd": "G1"}, {"herd_prefix": "g"}):
            self.assertEqual(len(self.listed(**query)["items"]), 9, query)
        for query in ({"bought": "0"}, {"herd_prefix": " "}):  # no search: nothing unfolds
            self.assertEqual(len(self.listed(**query)["items"]), 6, query)
        self.assertEqual(len(self.listed(after=new[6].id)["items"]), 8)  # the open case's row is never hidden
        self.assertIn(waits.id, [r["id"] for r in self.listed(after=waits.id)["items"]])
        found = self.listed(herd="G2")
        self.assertEqual((found["total"], found["needs_you"]), (0, 1))  # a search does not change what needs one

    def test_the_menu_counts_what_needs_the_user_as_the_list_does(self):
        read = self.put(self.helper, "tagen")
        inbox.log_event(read, self.manager, "anteckning", anteckning="Ringde.")
        self.put(self.helper, "vantar_uppfodare", 15)
        self.put()  # a new one to take needs no one in particular
        closed = self.put(self.helper, "vantar_uppfodare", 15)
        db.InboxItem.update(state="klar").where(db.InboxItem.id == closed.id).execute()

        def menu(name):
            self.login(name)
            return self.client.get("/api/v2/inkorg/behover-dig").get_json().get("needs_you")

        self.assertEqual((menu("hjalp"), self.listed()["needs_you"]), (2, 2))
        self.assertEqual((menu("man"), self.listed("man")["needs_you"]), (1, 1))  # what a helper has left lying
        self.login("owner")
        self.assertEqual(self.client.get("/api/v2/inkorg/behover-dig").status_code, 403)
        self.login("hjalp")
        self.client.get(f"/api/v2/inkorg/{read.id}")  # opened: read, also while it keeps its place in the list
        body = self.listed(after=read.id, group="nytt")
        self.assertEqual((menu("hjalp"), body["needs_you"], body["items"][0]["group"]), (1, 1, "nytt"))

    def test_the_open_item_keeps_its_place_and_the_next_one_follows_it(self):
        read, second, late = [self.put(self.helper, "tagen") for _ in range(3)]
        for item in (read, second):
            inbox.log_event(item, self.manager, "anteckning", anteckning="Ringde.")
        db.InboxItem.update(state="vantar_uppfodare", state_changed_at=inbox.now() - timedelta(days=9)).where(
            db.InboxItem.id == late.id
        ).execute()
        self.assertEqual(self.groups(), {read.id: "nytt", second.id: "nytt", late.id: "folj"})
        self.client.get(f"/api/v2/inkorg/{read.id}")  # opened: its news is read
        self.assertEqual(self.groups()[read.id], "mina")
        body = self.listed(after=read.id, group="nytt")
        self.assertEqual((body["items"][0]["id"], body["items"][0]["group"]), (read.id, "nytt"))
        self.assertEqual(body["next_in_list"], {"id": second.id, "group": "nytt"})
        db.InboxItem.update(state="klar").where(db.InboxItem.id == read.id).execute()  # done: the list goes on
        self.assertEqual(self.listed(after=read.id, group="nytt")["next_in_list"], {"id": second.id, "group": "nytt"})
        self.assertEqual(self.listed(after=second.id)["next_in_list"], {"id": late.id, "group": "folj"})
        self.assertIsNone(self.listed(after=late.id, group="folj")["next_in_list"])


class TestHandover(InboxTest):
    """#740: "Ta över" keeps a wait. #741: "Tilldela" never overwrites what the manager did not see."""

    WAITS = ("vantar_uppfodare", "vantar_foralder", "ofullstandig")

    def setUp(self):
        super().setUp()
        self.second = self.user("hjalp2", ("helper", self.genebanks[0].id))
        db.User.update(v2_prod_access=True).where(db.User.id == self.second.id).execute()

    def held(self, state="vantar_uppfodare", days=0):
        item = self.item()
        inbox.take(item, self.helper, over=False)
        db.InboxItem.update(state=state, state_changed_at=inbox.now() - timedelta(days=days)).where(
            db.InboxItem.id == item.id
        ).execute()
        return self.reload(item)

    def expected(self, item):
        shown = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()
        return {"assigned_to": (shown["assigned_to"] or {}).get("id"), "assigned_at": shown["assigned_at"]}

    def told(self, kind):
        return sorted(n.user_id for n in db.Notice.select().where(db.Notice.kind == kind))

    def test_take_over_keeps_the_wait_and_its_start(self):
        for state in self.WAITS:
            for name, user in (("hjalp2", self.second), ("man", self.manager), ("admin", self.admin)):
                with self.subTest(state=state, by=name):
                    item = self.held(state, days=6)
                    self.login(name)
                    self.assertEqual(self.post(f"/{item.id}/ta-over").status_code, 200)
                    after = self.reload(item)
                    self.assertEqual((after.state, after.assigned_to_id), (state, user.id))
                    self.assertEqual(after.state_changed_at, item.state_changed_at)
                    # the new handler's own "Arbeta vidare" ends the wait
                    self.assertEqual(self.post(f"/{item.id}/ta").get_json()["state"], "tagen")

    def test_taken_over_on_day_six_reminds_the_new_handler_on_day_seven_and_the_managers_on_day_14(self):
        item = self.held(days=6)
        self.login("hjalp2")
        self.post(f"/{item.id}/ta-over")
        inbox_purge.remind_waiting(inbox.now() + timedelta(days=1))
        self.assertEqual((self.told("vantat_7"), self.told("vantat_14")), ([self.second.id], []))
        inbox_purge.remind_waiting(inbox.now() + timedelta(days=8))
        managers = [u.id for u in inbox.queue_workers(item.genebank_id, managers_only=True)]
        self.assertEqual(self.told("vantat_14"), sorted(managers))

    def test_undo_of_a_take_over_of_a_wait(self):
        for state in self.WAITS:
            with self.subTest(state=state):
                item = self.held(state, days=3)
                self.login("hjalp2")
                token = self.post(f"/{item.id}/ta-over").get_json()["undo"]
                self.assertEqual(self.post("/angra", undo=token).status_code, 200)
                after = self.reload(item)
                self.assertEqual(
                    (after.state, after.assigned_to_id, after.state_changed_at),
                    (state, self.helper.id, item.state_changed_at),
                )

    def test_an_account_without_the_queue_moves_nothing(self):
        item = self.held()
        for name in ("owner", "spec"):  # a herd owner and a viewer: no inbox
            with self.subTest(name):
                self.login(name)
                self.assertEqual(self.post(f"/{item.id}/ta-over").status_code, 403)
                self.assertEqual(self.post(f"/{item.id}/tilldela", user_id=self.second.id).status_code, 403)
        self.assertEqual(self.reload(item).assigned_to_id, self.helper.id)

    def test_assign_requires_the_displayed_handler(self):
        item = self.item()
        path = f"/{item.id}/tilldela"
        self.login("man")
        nobody = self.expected(item)
        self.assertEqual(nobody, {"assigned_to": None, "assigned_at": None})
        self.assertEqual(self.post(path, user_id=self.helper.id, **nobody).status_code, 200)
        held = self.expected(item)

        stale = self.post(path, user_id=self.second.id, **nobody)
        self.assertEqual(stale.status_code, 409)
        self.assertIn(f"Konto {self.helper.id} har ärendet nu", stale.get_json()["detail"])
        inbox.release(self.reload(item), self.helper)
        gone = self.post(path, user_id=self.second.id, **held)
        self.assertEqual(gone.status_code, 409)
        self.assertIn("Ingen har ärendet nu", gone.get_json()["detail"])
        self.assertIsNone(self.reload(item).assigned_to_id)

        for half in ({"assigned_to": None}, {"assigned_at": None}, {"assigned_to": "1", "assigned_at": None}):
            with self.subTest(half):
                self.assertEqual(self.post(path, user_id=self.second.id, **half).status_code, 400)
        # an old tab sends neither, and assigns as before
        self.assertEqual(self.post(path, user_id=self.second.id).status_code, 200)

    def test_two_assignments_at_once_and_only_the_first_goes_through(self):
        item = self.item()
        admin = APP.test_client(use_cookies=True)
        admin.post("/api/login", json={"username": "admin", "password": "pass"})
        self.login("man")
        entered, release, answers = threading.Event(), threading.Event(), {}
        real = inbox.log_event

        def pause(*args, **kwargs):
            if not entered.is_set():  # the first holds the item's lock here
                entered.set()
                release.wait(20)
            return real(*args, **kwargs)

        def assign(name, client, to):
            try:
                body = {"user_id": to.id, "assigned_to": None, "assigned_at": None}
                answers[name] = client.post(f"/api/v2/inkorg/{item.id}/tilldela", json=body).status_code
            finally:
                db.DB_PROXY.close()

        with mock.patch.object(inbox, "log_event", pause):
            first = threading.Thread(target=assign, args=("first", self.client, self.helper))
            first.start()
            self.assertTrue(entered.wait(20))
            second = threading.Thread(target=assign, args=("second", admin, self.second))
            second.start()
            second.join(1.5)
            waited = second.is_alive()
            release.set()
            first.join(30)
            second.join(30)
        self.assertTrue(waited, "the second did not wait for the first")
        self.assertEqual(answers, {"first": 200, "second": 409})
        self.assertEqual(self.reload(item).assigned_to_id, self.helper.id)

    def test_who_loses_an_item_is_told_unless_they_move_it_themselves(self):
        item = self.held("tagen")
        self.login("man")
        token = self.post(f"/{item.id}/tilldela", user_id=self.second.id).get_json()["undo"]
        self.assertEqual((self.told("omfordelad"), self.told("tilldelad")), ([self.helper.id], [self.second.id]))
        self.assertEqual(self.post("/angra", undo=token).status_code, 200)
        self.assertEqual(db.Notice.select().where(db.Notice.kind.in_(("omfordelad", "tilldelad"))).count(), 0)

        self.post(f"/{item.id}/tilldela", user_id=self.helper.id)  # to the one who has it
        self.assertEqual(self.told("omfordelad"), [])
        inbox.assign(self.reload(item), self.manager, self.manager)  # the manager takes it from the helper
        self.assertEqual(self.told("omfordelad"), [self.helper.id])
        db.Notice.delete().execute()
        self.post(f"/{item.id}/tilldela", user_id=self.second.id)  # and moves their own on
        self.assertEqual(self.told("omfordelad"), [])

    def test_a_whole_herd_tells_each_who_loses_an_item(self):
        first, second = self.item(), self.item()
        inbox.take(first, self.helper, over=False)
        inbox.take(second, self.manager, over=False)
        self.login("man")
        revision = self.client.get("/api/v2/inkorg/tilldela?herd=G1").get_json()["revision"]
        token = self.post("/tilldela", herd="G1", user_id=self.second.id, revision=revision).get_json()["undo"]
        lost = db.Notice.select().where(db.Notice.kind == "omfordelad")
        self.assertEqual([(n.user_id, n.item_id) for n in lost], [(self.helper.id, first.id)])
        self.assertEqual(self.post("/angra", undo=token).status_code, 200)
        self.assertEqual(db.Notice.select().where(db.Notice.kind.in_(("omfordelad", "tilldelad"))).count(), 0)

    def test_an_old_page_does_not_end_an_escalation_nobody_saw(self):
        item = self.item()
        self.login("man")
        shown = {**self.expected(item), "state": "ny"}  # nobody has it, before and after
        inbox.take(self.reload(item), self.helper, over=False)
        inbox.change_state(self.reload(item), self.helper, "hos_genbanksansvarig")
        stale = self.post(f"/{item.id}/tilldela", user_id=self.second.id, **shown)
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(self.reload(item).state, "hos_genbanksansvarig")
        fresh = {**shown, "state": "hos_genbanksansvarig"}
        self.assertEqual(self.post(f"/{item.id}/tilldela", user_id=self.second.id, **fresh).status_code, 200)

    def test_a_second_take_over_by_the_same_one_leaves_the_wait(self):
        item = self.held("ofullstandig", days=3)
        self.login("hjalp2")
        self.post(f"/{item.id}/ta-over")
        again = self.post(f"/{item.id}/ta-over").get_json()
        self.assertEqual((again["state"], again["undo"]), ("ofullstandig", None))
        self.assertEqual(self.reload(item).state_changed_at, item.state_changed_at)

    def test_an_old_page_does_not_end_a_newer_escalation(self):
        item = self.item()
        inbox.take(item, self.helper, over=False)
        inbox.change_state(item, self.helper, "hos_genbanksansvarig")
        self.login("man")
        path = f"/{item.id}/tilldela"

        def shown():
            now = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()
            return {**self.expected(item), "state": now["state"], "state_changed_at": now["state_changed_at"]}

        old = shown()
        inbox.assign(self.reload(item), self.manager, self.helper)
        inbox.change_state(self.reload(item), self.helper, "hos_genbanksansvarig")
        self.assertEqual(self.post(path, user_id=self.second.id, **old).status_code, 409)
        self.assertEqual(self.reload(item).state, "hos_genbanksansvarig")
        self.assertEqual(self.post(path, user_id=self.second.id, **shown()).status_code, 200)

    def test_arbeta_vidare_from_an_old_page_leaves_a_newer_wait(self):
        item = self.held("ofullstandig")
        self.login("hjalp")
        old = self.expected(item)
        inbox.assign(self.reload(item), self.manager, self.manager)
        inbox.assign(self.reload(item), self.manager, self.helper)  # back with the same one, a newer assignment
        refused = self.post(f"/{item.id}/ta", **old)
        self.assertEqual(refused.status_code, 409)
        self.assertEqual(self.reload(item).state, "ofullstandig")
        self.assertEqual(self.post(f"/{item.id}/ta", **self.expected(item)).get_json()["state"], "tagen")


class TestNextInList(InboxTest):
    """#742: "Nästa ärende" is the next row of the list one stands in, with its tab, filter and order."""

    def next(self, after, **params):
        query = "&".join(f"{key}={value}" for key, value in {"after": after.id, **params}.items())
        response = self.client.get(f"/api/v2/inkorg?{query}")
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()["next_in_list"]

    def test_follows_the_tab_the_filter_and_the_order_across_pages(self):
        a, b, c, d = self.item(), self.item(), self.item(1), self.item()
        for name, user in (("hjalp", self.helper), ("man", self.manager), ("admin", self.admin)):
            with self.subTest(by=name):
                db.InboxItem.update(assigned_to=user, state="tagen").where(db.InboxItem.id.in_([a.id, d.id])).execute()
                self.login(name)
                self.assertEqual(self.next(a, mode="mina"), {"id": d.id, "offset": 0})
                self.assertEqual(self.next(a, mode="oppna", limit=2), {"id": b.id, "offset": 0})
                self.assertEqual(self.next(b, mode="oppna", limit=2), {"id": c.id, "offset": 2})
                self.assertEqual(self.next(b, mode="oppna", herd="G1"), {"id": d.id, "offset": 0})
                self.assertEqual(self.next(b, mode="oppna", herd_prefix="G1", limit=2), {"id": d.id, "offset": 2})
                self.assertEqual(self.next(d, mode="oppna", order="newest"), {"id": c.id, "offset": 0})
                self.assertIsNone(self.next(a, mode="oppna", order="newest"))
                self.assertIsNone(self.next(d, mode="oppna"))  # the last row of the last page
                self.assertIsNone(self.next(a, mode="klara"))  # an empty list

    def test_goes_on_from_an_item_that_just_left_the_list(self):
        a, b, c = self.item(), self.item(), self.item()
        self.login("hjalp")
        self.post(f"/{b.id}/ta")
        self.assertEqual(self.next(b, mode="nya", limit=1), {"id": c.id, "offset": 1})
        self.post(f"/{b.id}/lage", state="skrap")
        self.assertEqual(self.next(b, mode="oppna"), {"id": c.id, "offset": 0})
        self.assertEqual(self.next(a, mode="nya"), {"id": c.id, "offset": 0})

    def test_the_tie_on_received_at_goes_by_id(self):
        a, b = self.item(), self.item()
        db.InboxItem.update(received_at=a.received_at).where(db.InboxItem.id == b.id).execute()
        self.login("hjalp")
        self.assertEqual(self.next(a)["id"], b.id)
        self.assertEqual(self.next(b, order="newest")["id"], a.id)

    def test_nothing_without_a_known_item_and_nothing_to_an_account_without_the_queue(self):
        a = self.item()
        self.login("hjalp")
        self.assertIsNone(self.client.get("/api/v2/inkorg").get_json()["next_in_list"])
        self.assertIsNone(self.client.get(f"/api/v2/inkorg?after={a.id + 999}").get_json()["next_in_list"])
        for name in ("owner", "spec"):
            self.login(name)
            self.assertEqual(self.client.get(f"/api/v2/inkorg?after={a.id}").status_code, 403)
