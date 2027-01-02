#!/usr/bin/env python3
"""
"Kullar under Y" in the report (step 4b, Task 2): a litter without a certificate is added, confirmed or changed
through the report's endpoints, by a login, by a link and by a helper on a paper form. Synthetic data only.

isort:skip_file
"""

import io
import threading
from datetime import date, datetime, timedelta, timezone
from datetime import time as clock
from unittest import mock

import utils.arsrapport as arsrapport
import utils.database as db
import utils.inbox as inbox
import utils.inbox_purge as inbox_purge
import utils.mail as mail
import utils.report_code as report_code
import utils.settings as settings
from utils.individual_commands import LITTER_CHANGED, IndividualRefused

from tests.arsrapport_fixtures import ArsrapportTest
from tests.concurrency import WAIT, in_thread, lock_waiter, run_all, until
from tests.database_test import _USE_POSTGRES
from tests.ht_helpers import ht_row
from tests.inbox_fixtures import QUALITY, encoded, photo

NOW = datetime.combine(date(2026, 1, 15), clock(12), arsrapport.STOCKHOLM)
BORN = "2025-05-10"
BORN_TEXT = "10 maj 2025"  # as the mails write it
REPORT = "/besattning/G9001/2025"
OLD = datetime(2005, 5, 2, 12, tzinfo=timezone.utc)  # registered at birth: no life sign since (#371)


class LitterApiTest(ArsrapportTest):
    def setUp(self):
        super().setUp()
        patcher = mock.patch.multiple(settings.mail, link_secret="test-link-secret", link_hosts=[])
        patcher.start()
        self.addCleanup(patcher.stop)
        self.at(NOW)
        self.round_ = self.round(2025)
        self.h = db.Herd.create(genebank=self.gotland, herd="G9001", herd_name="Testbesättning", is_active=True)
        self.h2 = db.Herd.create(genebank=self.gotland, herd="G9002", is_active=True)
        db.Herd.create(genebank=self.gotland, herd="GX1", is_active=True)
        self.owner.add_role("owner", self.h.id)
        self.member = self.main_member(self.h, "g9001@example.invalid")
        self.code = report_code.issue_code(self.h, self.round_, self.member, now=arsrapport.now())
        self.doe, self.buck, self.doe2 = self.rabbits(self.h, 3)  # female, male, female
        self.other_doe = self.rabbits(self.h2, 1)[0]

    def open_link(self):
        response = self.client.post("/api/v2/rapport/oppna", json={"token": mail.link_token("rapport", self.code.id)})
        self.assertEqual(response.status_code, 200)

    def litter(self, mother=None, father=None, born=BORN, size=5, size6w=None, path=REPORT):
        return self.api(
            "POST",
            f"{path}/kull",
            mother_id=(mother or self.doe).id,
            father_id=(father or self.buck).id,
            birth_date=born,
            litter_size=size,
            litter_size6w=size6w,
        )

    def litters(self):
        return (
            db.Breeding.select().where(db.Breeding.mother == self.doe.id, db.Breeding.litter_number.is_null()).count()
        )

    def body_for(self):
        """Every rabbit of the herd's list kept."""
        return self.body(*[self.kvar(rabbit, vikt=2.8) for rabbit in (self.doe, self.buck, self.doe2)])


class TestAddLitter(LitterApiTest):
    def test_dead_parent_refusal_points_to_the_reports_missing_parent_link(self):
        self.doe.death_date = date(2025, 3, 3)
        self.doe.save()
        self.login("owner")
        mothers = self.api("GET", f"{REPORT}/honor").get_json()["honor"]
        response = self.litter()
        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.get_json()["detail"],
            "Modern är registrerad som död den 3 mars 2025, före kullens födelse. Stämmer inte dödsdatumet? "
            "Tryck på ”Hittar du inte modern eller fadern?” och skriv det till genbanksansvarig.",
        )
        self.assertEqual(next(row["death_date"] for row in mothers if row["id"] == self.doe.id), "2025-03-03")

    def test_add_litter_from_report_counts_for_support(self):
        self.assertFalse(arsrapport.herd_conditions(self.h, self.round_, None)["kull"])
        self.login("owner")
        response = self.litter()
        self.assertEqual(response.status_code, 201, response.get_data(as_text=True))
        data = response.get_json()
        (row,) = data["litters"]
        self.assertEqual(row["id"], data["id"])
        self.assertEqual(
            (
                row["mother"],
                row["father"],
                row["birth_date"],
                row["litter_size"],
                row["litter_size6w"],
                row["preliminary"],
            ),
            (self.doe.number, self.buck.number, BORN, 5, 5, True),
        )
        self.assertTrue(arsrapport.herd_conditions(self.h, self.round_, None)["kull"])
        self.assertEqual(self.api("GET", REPORT).get_json()["litters"], data["litters"])

    def test_a_given_count_is_confirmed_from_the_start(self):
        self.login("owner")
        (row,) = self.litter(size6w=3).get_json()["litters"]
        self.assertEqual((row["litter_size6w"], row["preliminary"]), (3, False))

    def test_litter_survives_withdraw(self):
        """Review focus 1: through the link, the report is withdrawn, the litter stays and the receipt lists it."""
        self.open_link()
        self.assertEqual(self.litter().status_code, 201)
        sent = self.api("POST", f"{REPORT}/skicka", **self.body_for())
        self.assertEqual(sent.status_code, 200, sent.get_data(as_text=True))
        (mail_row,) = db.MailMessage.select().where(db.MailMessage.kind == "arsrapport.kvitto")
        kvitto = arsrapport._kvitto(mail_row.params)
        self.assertEqual(kvitto["kullar"], [f"efter {self.doe.number} född {BORN_TEXT}, 5 födda"])
        _, text = mail.render("arsrapport.kvitto", kvitto)
        self.assertIn("De finns kvar även om du drar tillbaka rapporten.", text)
        report = db.YearlyHerdReport.get()
        out = self.api("POST", f"{REPORT}/dra-tillbaka", revision=report.revision, reason=None)
        self.assertEqual(out.status_code, 200, out.get_data(as_text=True))
        self.assertEqual(self.litters(), 1)
        self.assertEqual(len(self.api("GET", REPORT).get_json()["litters"]), 1)
        command = db.IndividualCommand.get(db.IndividualCommand.command == "RegisterLitter")
        self.assertEqual(command.access_code_id, self.code.id)

    def test_a_litter_moves_no_received_at(self):
        """L7: no correction, so the report keeps its first-submission time and its revision."""
        self.login("owner")
        sent = self.api("POST", f"{REPORT}/skicka", **self.body_for())
        self.assertEqual(sent.status_code, 200, sent.get_data(as_text=True))
        before = db.YearlyHerdReport.get()
        self.at(NOW + timedelta(days=3))
        self.assertEqual(self.litter().status_code, 201)
        after = db.YearlyHerdReport.get()
        self.assertEqual(
            (after.received_at, after.revision, after.status), (before.received_at, before.revision, "submitted")
        )
        self.assertEqual(db.YearlyReportSubmission.select().count(), 1)
        self.assertTrue(arsrapport.herd_conditions(self.h, self.round_, after)["kull"])

    def test_paper_helper_adds_litter_through_item(self):
        stored = [(f"inkorg/original/{n}.jpg", f"{self.h.id}{n}".rjust(64, "0"), QUALITY) for n in range(1)]
        item, (document,) = inbox.create_upload(self.owner, self.h, None, stored)
        document.doc_type = "arsblankett"
        document.save()
        inbox.take(item, self.helper, over=False)
        db.User.update(google_name="Lo Test").where(db.User.id == self.helper.id).execute()
        self.login("hjalp")
        self.assertEqual(self.litter().status_code, 403)  # not through the item: the helper has no right of her own
        response = self.client.post(
            f"/api/v2/arsrapport{REPORT}/kull?post={item.id}",
            json={
                "mother_id": self.doe.id,
                "father_id": self.buck.id,
                "birth_date": BORN,
                "litter_size": 4,
                "litter_size6w": 4,
            },
        )
        self.assertEqual(response.status_code, 201, response.get_data(as_text=True))
        self.assertEqual(self.litters(), 1)
        command = db.IndividualCommand.get(db.IndividualCommand.command == "RegisterLitter")
        self.assertEqual(command.actor_id, self.helper.id)
        (row,) = db.MailMessage.select().where(db.MailMessage.kind == "arsrapport.ny_kull")
        self.assertEqual(mail.MAIL_KINDS[row.kind].build(row.params)["namn"], "Lo Test")
        db.User.update(google_name=None, fullname=None).where(db.User.id == self.helper.id).execute()
        self.assertEqual(mail.MAIL_KINDS[row.kind].build(row.params)["namn"], "En genbankshjälpare")
        self.assertTrue(
            db.InboxOperation.select().where(db.InboxOperation.operation_id == command.operation_id).exists()
        )

    def test_a_helper_without_the_item_is_refused(self):
        self.login("hjalp")
        other = self.client.post(f"/api/v2/arsrapport{REPORT}/kull?post=999", json={})
        self.assertEqual(other.status_code, 403)
        self.assertEqual(self.litters(), 0)


class TestSameLitter(LitterApiTest):
    def test_samma_kull_is_409_with_the_litter_and_patch_changes_its_counts(self):
        self.login("owner")
        first = self.litter().get_json()["id"]
        again = self.litter(born="2025-05-12", size=6, size6w=4)
        self.assertEqual(again.status_code, 409)
        problem = again.get_json()
        self.assertEqual((problem["code"], problem["breeding_id"]), ("samma_kull", first))
        self.assertTrue(problem["detail"].startswith("Modern har redan en kull"))
        self.assertEqual(self.litters(), 1)
        changed = self.api("PATCH", f"{REPORT}/kull/{first}", litter_size=6, litter_size6w=4)
        self.assertEqual(changed.status_code, 200, changed.get_data(as_text=True))
        (row,) = changed.get_json()["litters"]
        self.assertEqual((row["litter_size"], row["litter_size6w"], row["preliminary"]), (6, 4, False))

    def test_patch_with_an_empty_count_keeps_it_preliminary(self):
        self.login("owner")
        first = self.litter(size6w=2).get_json()["id"]
        (row,) = self.api("PATCH", f"{REPORT}/kull/{first}", litter_size=6, litter_size6w=None).get_json()["litters"]
        self.assertEqual((row["litter_size"], row["litter_size6w"], row["preliminary"]), (6, 6, True))

    def test_a_litter_without_a_count_is_completed_and_then_counts(self):  # #566
        self.login("owner")
        litter = db.Breeding.create(
            breeding_herd_id=self.h, mother=self.doe, father=self.buck, birth_date=date(2025, 5, 1)
        )

        def kull():
            return arsrapport.herd_conditions(self.h, self.round_, None)["kull"]

        self.assertFalse(kull())
        done = self.api("PATCH", f"{REPORT}/kull/{litter.id}", litter_size=4, litter_size6w=None)
        self.assertEqual(done.status_code, 200, done.get_data(as_text=True))
        self.assertTrue(kull())

    def test_a_missing_six_week_count_is_given_on_a_litter_with_a_certificate(self):  # #828
        self.login("owner")
        litter = db.Breeding.create(
            breeding_herd_id=self.h, mother=self.doe, father=self.buck, birth_date=date(2025, 5, 1), litter_size=4
        )
        db.Individual.create(origin_herd=self.h, breeding=litter, number="G9001-2591", certificate="SC-828")
        done = self.api("PATCH", f"{REPORT}/kull/{litter.id}", litter_size6w=3)
        self.assertEqual(done.status_code, 200, done.get_data(as_text=True))
        self.assertEqual(db.Breeding.get_by_id(litter.id).litter_size6w, 3)

    def test_a_stale_completion_never_overwrites_the_counts(self):  # #566, two tabs
        self.login("owner")
        litter = db.Breeding.create(
            breeding_herd_id=self.h, mother=self.doe, father=self.buck, birth_date=date(2025, 5, 1), litter_size6w=2
        )
        path = f"{REPORT}/kull/{litter.id}"

        def complete(size, size6w):
            return self.api("PATCH", path, litter_size=size, litter_size6w=size6w, only_if_missing=True)

        first = complete(5, 2)  # a known 6-week count without the count born is still completed
        self.assertEqual(first.status_code, 200, first.get_data(as_text=True))
        for stale in ((4, None), (5, None), (4, 2)):
            self.assertEqual(complete(*stale).status_code, 422, stale)
        row = db.Breeding.get_by_id(litter.id)
        self.assertEqual((row.litter_size, row.litter_size6w, row.litter_size6w_preliminary), (5, 2, False))

    def test_a_stale_dialog_never_replaces_a_confirmed_6_week_count(self):  # #566, two tabs
        self.login("owner")

        def confirm(litter, **counts):
            return self.api("PATCH", f"{REPORT}/kull/{litter.id}", only_if_missing=True, **counts)

        def stored(litter):
            row = db.Breeding.get_by_id(litter.id)
            return row.litter_size, row.litter_size6w, row.litter_size6w_preliminary

        # opened with both counts blank; the 6-week count was saved meanwhile
        blank = db.Breeding.create(
            breeding_herd_id=self.h, mother=self.doe, father=self.buck, birth_date=date(2025, 5, 1), litter_size6w=2
        )
        for stale in (None, 3):
            self.assertEqual(confirm(blank, litter_size=5, litter_size6w=stale).status_code, 422, stale)
        self.assertEqual(stored(blank), (None, 2, False))
        # a preliminary litter confirmed in one tab, then the prefilled count sent from another
        early = db.Breeding.create(
            breeding_herd_id=self.h,
            mother=self.doe2,
            father=self.buck,
            birth_date=date(2025, 6, 1),
            litter_size=5,
            litter_size6w=5,
            litter_size6w_preliminary=True,
        )
        self.assertEqual(confirm(early, litter_size6w=3).status_code, 200)
        self.assertEqual(confirm(early, litter_size6w=5).status_code, 422)
        self.assertEqual(stored(early), (5, 3, False))

    def test_confirm_clears_preliminary_through_the_link(self):
        self.open_link()
        first = self.litter().get_json()["id"]
        done = self.api("PATCH", f"{REPORT}/kull/{first}", litter_size6w=3)
        self.assertEqual(done.status_code, 200, done.get_data(as_text=True))
        (row,) = done.get_json()["litters"]
        self.assertEqual((row["litter_size"], row["litter_size6w"], row["preliminary"]), (5, 3, False))
        high = self.api("PATCH", f"{REPORT}/kull/{first}", litter_size6w=9)
        self.assertEqual(high.status_code, 422)

    def test_patch_of_certified_litter(self):
        """FC4: a certified litter is the manager's, except confirming its preliminary count (5.8)."""
        self.login("owner")
        first = self.litter().get_json()["id"]
        db.Individual.create(origin_herd=self.h, breeding=first, number="G9001-2551", certificate="SC-1")
        changed = self.api("PATCH", f"{REPORT}/kull/{first}", litter_size=6, litter_size6w=3)
        self.assertEqual(changed.status_code, 422)
        self.assertEqual(changed.get_json()["detail"], "Kontakta genbanksansvarig för att ändra en kull med intyg.")
        self.assertTrue(db.Breeding.get_by_id(first).litter_size6w_preliminary)
        below = self.api("PATCH", f"{REPORT}/kull/{first}", litter_size6w=0)
        self.assertEqual(below.status_code, 422)
        self.assertNotEqual(
            below.get_json()["detail"], "Kontakta genbanksansvarig för att ändra en kull med intyg."
        )  # the floor: the kit alive
        done = self.api("PATCH", f"{REPORT}/kull/{first}", litter_size6w=3)
        self.assertEqual(done.status_code, 200, done.get_data(as_text=True))
        self.assertFalse(db.Breeding.get_by_id(first).litter_size6w_preliminary)
        again = self.api("PATCH", f"{REPORT}/kull/{first}", litter_size6w=2)  # now confirmed: a correction
        self.assertEqual(again.status_code, 422)
        self.assertEqual(again.get_json()["detail"], "Kontakta genbanksansvarig för att ändra en kull med intyg.")
        self.assertEqual(db.Breeding.get_by_id(first).litter_size6w, 3)

    def test_patch_of_another_herds_litter_is_a_404(self):
        self.login("owner")
        other = db.Breeding.create(
            breeding_herd_id=self.h2, mother=self.other_doe, birth_date=date(2025, 5, 1), litter_size=4, litter_size6w=4
        )
        self.assertEqual(self.api("PATCH", f"{REPORT}/kull/{other.id}", litter_size6w=1).status_code, 404)
        self.assertEqual(db.Breeding.get_by_id(other.id).litter_size6w, 4)


class TestLitterRights(LitterApiTest):
    def test_a_link_writes_only_in_its_own_herd(self):
        self.open_link()
        other = self.litter(mother=self.other_doe, path="/besattning/G9002/2025")
        self.assertIn(other.status_code, (403, 404))
        stranger = self.litter(mother=self.other_doe)  # her herd is not the link's
        self.assertEqual(stranger.status_code, 422)
        self.assertEqual(db.Breeding.select().where(db.Breeding.mother == self.other_doe.id).count(), 0)

    def test_a_link_cannot_add_a_litter_of_another_year(self):
        self.open_link()
        self.assertEqual(self.litter(born="2024-05-10").status_code, 422)

    def test_a_revoked_link_is_refused(self):
        self.open_link()
        report_code.revoke(self.code, now=arsrapport.now())
        response = self.litter()
        self.assertEqual((response.status_code, response.get_json()["code"]), (403, "lank_ogiltig"))
        self.assertEqual(self.litters(), 0)

    def test_no_session_is_a_401(self):
        self.assertEqual(self.litter().status_code, 401)

    def test_a_login_without_a_right_is_refused(self):
        self.login("hjalp")
        self.assertEqual(self.litter().status_code, 403)

    def test_a_closed_round_is_refused(self):
        self.login("owner")
        self.at(NOW + timedelta(days=200))
        response = self.litter()
        self.assertEqual((response.status_code, response.get_json()["code"]), (409, "rundan_stangd"))
        self.assertEqual(self.litters(), 0)

    def test_a_bad_body_is_a_400(self):
        self.login("owner")
        for field, value in (("litter_size", "5"), ("mother_id", True), ("birth_date", "igår"), ("litter_size6w", 1.5)):
            body = {
                "mother_id": self.doe.id,
                "father_id": self.buck.id,
                "birth_date": BORN,
                "litter_size": 5,
                "litter_size6w": None,
                field: value,
            }
            with self.subTest(field=field):
                response = self.api("POST", f"{REPORT}/kull", **body)
                self.assertEqual(response.status_code, 400, response.get_data(as_text=True))
        extra = self.api("POST", f"{REPORT}/kull", mother_id=1, father_id=2, birth_date=BORN, litter_size=1, number=3)
        self.assertEqual(extra.status_code, 400)
        self.assertEqual(self.litters(), 0)


class TestMissingParent(LitterApiTest):
    def send(self, number=" g9002-1001 ", reason="kop_syns_inte", text="Far till majkullen.", year=2025):
        return self.api("POST", f"/besattning/G9001/{year}/kull/foralder", number=number, reason=reason, text=text)

    def sent_item(self):
        response = self.send()
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        item = db.InboxItem.get_by_id(response.get_json()["id"])
        self.assertEqual((item.kind, item.herd_id, item.genebank_id), ("meddelande", self.h.id, self.gotland.id))
        self.assertEqual(
            item.message,
            "Årsrapport 2025, kull: hittar inte föräldern G9002-1001 i Stamboken. "
            "Skäl: Jag har köpt föräldern, men den syns inte i listan. Far till majkullen.",
        )
        self.assertFalse(item.documents.exists())
        self.assertEqual(self.litters(), 0)
        return item

    def test_owner_reports_a_missing_parent(self):
        db.Member.update(user=self.owner).where(db.Member.id == self.member.id).execute()
        db.User.update(email="agare@example.org").where(db.User.id == self.owner.id).execute()
        self.login("agare@example.org")
        item = self.sent_item()
        self.assertEqual((item.sender_user_id, item.member_id), (self.owner.id, self.member.id))
        self.assertEqual(inbox.reply_recipient(item), ("user", self.owner.id))
        self.assertIsNone(item.ref_type)
        self.assertEqual(item.ref_data, {"foralder": {"number": "G9002-1001", "year": 2025, "reason": "kop_syns_inte"}})

    def test_link_reports_a_missing_parent_as_its_member(self):
        self.open_link()
        item = self.sent_item()
        self.assertEqual((item.sender_user_id, item.member_id), (None, self.member.id))
        self.assertEqual(inbox.reply_recipient(item), ("member", self.member.id))
        event = item.events.get()
        expected = {"documents": 0, "via": "länk G9001/2025", "access_code_id": self.code.id, "colleague": False}
        self.assertEqual(event.detail, expected)

    def test_an_unverified_email_message_cannot_be_answered_via_its_matched_member(self):
        item = db.InboxItem.create(
            kind="meddelande", sender_address=self.member.email, sender_authenticated=False, member=self.member
        )
        self.assertIsNone(inbox.sender_recipient(item))

    def test_the_handler_can_save_a_certificate_from_a_reply(self):
        self.open_link()
        item = self.sent_item()
        inbox.take(item, self.manager, over=False)
        document = db.InboxDocument.create(item=item, mime="image/jpeg", sha256="a" * 64)
        inbox.add_answer(item, {"documents": [document.id]})
        inbox.require_saving(item, document, self.manager)

    def test_access_revoked_after_the_route_check_creates_no_item(self):
        self.owner.remove_role("owner", self.h.id)
        db.Member.update(user=self.owner).where(db.Member.id == self.member.id).execute()
        self.login("owner")
        lock_report = arsrapport.lock_report

        def lock_after_revocation(round_, herd):
            db.Member.update(user=None).where(db.Member.id == self.member.id).execute()
            lock_report(round_, herd)

        with mock.patch.object(arsrapport, "lock_report", side_effect=lock_after_revocation) as locked:
            response = self.send()
        locked.assert_called_once()
        self.assertEqual(response.status_code, 403, response.get_json())
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.kind == "meddelande").exists())

    def test_a_paper_report_cannot_send_a_missing_parent(self):
        item, _ = inbox.create_upload(self.owner, self.h, None, [])
        db.InboxDocument.create(item=item, mime="image/jpeg", sha256="a" * 64, doc_type="arsblankett")
        inbox.take(item, self.helper, over=False)
        self.login("hjalp")
        response = self.api("POST", f"{REPORT}/kull/foralder?post={item.id}", number="G1-211A", reason="finns_inte")
        self.assertEqual(
            (response.status_code, response.get_json().get("detail")),
            (409, "Pappersrapporten skickar inga sådana ärenden."),
        )
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.kind == "meddelande").exists())

    def test_invalid_missing_parent_fields_are_refused(self):
        self.login("owner")
        for field, value in (("number", ""), ("number", " "), ("number", "G" * 33), ("text", "a" * 301)):
            with self.subTest(field=field, value=value):
                response = self.send(**{field: value})
                self.assertEqual((response.status_code, response.get_json()["field"]), (422, field))
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.kind == "meddelande").exists())

    def test_closed_round_refuses_a_missing_parent(self):
        self.login("owner")
        self.at(NOW + timedelta(days=200))
        response = self.send()
        self.assertEqual((response.status_code, response.get_json()["code"]), (409, "rundan_stangd"))
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.kind == "meddelande").exists())

    def test_reason_is_known_and_other_needs_text(self):
        self.login("owner")
        for reason, field, detail in (
            ("okant", "reason", "Välj varför."),
            (None, "reason", "Välj varför."),
            ("annat", "text", "Skriv ett meddelande när du väljer Annat."),
        ):
            with self.subTest(reason=reason):
                response = self.send(reason=reason, text="   ")
                problem = response.get_json()
                self.assertEqual(
                    (response.status_code, problem.get("field"), problem.get("detail")), (422, field, detail)
                )
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.kind == "meddelande").exists())

    def test_duplicate_parent_names_the_original_case_even_if_closed(self):
        self.login("owner")
        item = self.sent_item()
        self.assertIn(item.id, [row.id for row in inbox.herd_items(self.h, self.manager)])
        inbox.take(item, self.manager, over=False)
        inbox.change_state(item, self.manager, "klar")
        response = self.send(number="G9002-1001", reason="annat")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.get_json()["field"], "number")
        self.assertEqual(
            response.get_json()["detail"], f"Du har redan skickat det här till genbanksansvarig (ärende {item.id})."
        )
        self.assertEqual(inbox_purge.purge_messages(item.closed_at + inbox.months(13)), 0)
        self.assertEqual(inbox_purge.purge_messages(item.closed_at + inbox.months(13) + timedelta(days=1)), 1)

    def test_five_cases_per_report_and_a_fresh_limit_next_year(self):
        self.login("owner")
        for i in range(5):
            response = self.send(number=f"G9002-{i}", reason="finns_inte", text="")
            self.assertEqual(response.status_code, 200, response.get_json())
            item = db.InboxItem.get_by_id(response.get_json()["id"])
            self.assertTrue(item.message.endswith("Skäl: Föräldern finns inte i Stamboken och jag har inget intyg."))
        response = self.send()
        self.assertEqual(response.status_code, 409)
        self.assertEqual(
            response.get_json()["detail"],
            "Du har redan skickat fem sådana ärenden för den här rapporten. Skriv i rapportens meddelande i stället.",
        )
        self.at(NOW.replace(year=2027))
        self.round(2026)
        self.assertEqual(self.send(number="G9002-0", year=2026).status_code, 200)

    def test_a_links_missing_parent_gets_the_message_receipt(self):
        self.open_link()
        item = self.sent_item()
        (row,) = receipts()
        self.assertEqual((row.recipient_kind, row.recipient_id, row.ref_id), ("member", self.member.id, item.id))
        self.assertEqual(
            rendered(row), (f"Vi har fått ditt meddelande (ärende {item.id})", RECEIPT_BODY.format(item.id))
        )


RECEIPT_BODY = (
    "Hej!\n\nVi har fått ditt meddelande. Genbanksansvarig läser det och svarar dig.\n\n"
    "Svara på det här mejlet om du vill lägga till något. Ärendet har nummer {}.\n\n"
    "Stamboken, Föreningen Gotlandskaninen"
)


def receipts():
    return list(db.MailMessage.select().where(db.MailMessage.kind == "inlasning.kvitto").order_by(db.MailMessage.id))


def rendered(row):
    subject, body = mail.render(row.kind, mail.MAIL_KINDS[row.kind].build(row.params))[:2]
    return subject, body.strip()


class TestHelp(LitterApiTest):
    """#473, "Få hjälp": a question from the report to the genebank's queue, with its receipt."""

    def ask(self, text="  Hur räknar jag ungarna?  ", year=2025, path=None):
        return self.api("POST", path or f"/besattning/G9001/{year}/hjalp", text=text)

    def asked(self, page):
        response = self.ask()
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        item = db.InboxItem.get_by_id(response.get_json()["id"])
        self.assertEqual((item.kind, item.herd_id, item.genebank_id), ("meddelande", self.h.id, self.gotland.id))
        self.assertEqual(item.message, f"Årsrapport 2025, fråga från {page}: Hur räknar jag ungarna?")
        self.assertFalse(item.documents.exists())
        self.assertIsNone(item.ref_type)
        return item

    def test_a_certificate_by_post_is_titled_and_counted_apart(self):  # #939
        self.open_link()
        for n in range(5):
            self.assertEqual(self.ask(f"Fråga {n}").status_code, 200)
        response = self.api("POST", "/besattning/G9001/2025/hjalp", text="Intygsnummer: 23999", post=True)
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        item = db.InboxItem.get_by_id(response.get_json()["id"])
        self.assertEqual(item.events.get().detail["subject"], "Intyg kommer med post")
        self.assertEqual(item.message, "Årsrapport 2025, intyg med post från länksidan: Intygsnummer: 23999")

    def test_a_link_asks_as_its_member_and_gets_the_receipt(self):
        self.open_link()
        item = self.asked("länksidan")
        self.assertEqual((item.sender_user_id, item.member_id), (None, self.member.id))
        self.assertEqual(item.ref_data, {"hjalp": {"year": 2025, "page": "lanksida"}})
        self.assertEqual(inbox.reply_recipient(item), ("member", self.member.id))  # Svara avsändaren
        self.assertIn(item.id, [row.id for row in inbox.herd_items(self.h, self.manager)])
        (row,) = receipts()
        self.assertEqual((row.recipient_kind, row.recipient_id, row.ref_id), ("member", self.member.id, item.id))
        self.assertEqual(row.params, {"item_id": item.id, "images": 0, "member_id": self.member.id, "message": True})
        self.assertEqual(mail.MAIL_KINDS[row.kind].login_address(row.params), "g9001@example.invalid")
        self.assertEqual(
            rendered(row), (f"Vi har fått ditt meddelande (ärende {item.id})", RECEIPT_BODY.format(item.id))
        )

    def test_an_account_asks_from_the_report_page(self):
        db.Member.update(user=self.owner).where(db.Member.id == self.member.id).execute()
        db.User.update(email="agare@example.org").where(db.User.id == self.owner.id).execute()
        self.login("agare@example.org")
        item = self.asked("årsrapportsidan")
        self.assertEqual((item.sender_user_id, item.member_id), (self.owner.id, self.member.id))
        self.assertEqual(item.ref_data, {"hjalp": {"year": 2025, "page": "arsrapport"}})
        self.assertEqual(inbox.reply_recipient(item), ("user", self.owner.id))
        (row,) = receipts()
        self.assertEqual((row.recipient_kind, row.recipient_id), ("user", self.owner.id))
        self.assertEqual(rendered(row)[0], f"Vi har fått ditt meddelande (ärende {item.id})")

    def test_a_question_can_be_sent_after_the_round_has_closed(self):
        self.login("owner")
        self.at(NOW + timedelta(days=200))
        self.asked("årsrapportsidan")

    def test_a_revoked_link_cannot_ask(self):
        self.open_link()
        report_code.revoke(self.code, now=arsrapport.now())
        response = self.ask()
        self.assertEqual(response.status_code, 403, response.get_json())
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.kind == "meddelande").exists())

    def test_an_empty_or_too_long_question_is_refused(self):
        self.login("owner")
        for text, detail in (
            ("", "Skriv din fråga."),
            ("   ", "Skriv din fråga."),
            (None, "Skriv högst 2000 tecken."),
            (5, "Skriv högst 2000 tecken."),
            ("a" * 2001, "Skriv högst 2000 tecken."),
        ):
            with self.subTest(text=text):
                problem = self.ask(text=text).get_json()
                self.assertEqual((problem["status"], problem["field"], problem["detail"]), (422, "text", detail))
        self.assertEqual(self.ask(text="a" * 2000).status_code, 200)

    def test_a_paper_report_cannot_ask(self):
        item, _ = inbox.create_upload(self.owner, self.h, None, [])
        db.InboxDocument.create(item=item, mime="image/jpeg", sha256="a" * 64, doc_type="arsblankett")
        inbox.take(item, self.helper, over=False)
        self.login("hjalp")
        response = self.ask(path=f"{REPORT}/hjalp?post={item.id}")
        self.assertEqual(
            (response.status_code, response.get_json()["detail"]), (409, "Pappersrapporten skickar inga frågor.")
        )
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.kind == "meddelande").exists())

    def test_the_same_question_again_gives_its_open_case_and_no_second_receipt(self):
        self.open_link()
        first = self.asked("länksidan")
        self.assertEqual(self.ask(text="Hur räknar jag ungarna?").get_json(), {"id": first.id})  # a retry
        self.assertEqual(len(receipts()), 1)
        inbox.take(first, self.manager, over=False)
        inbox.change_state(first, self.manager, "klar")
        again = self.ask().get_json()["id"]  # asked again after the answer: a new case
        self.assertNotEqual(again, first.id)
        self.assertEqual(len(receipts()), 2)

    def test_the_same_text_from_another_sender_is_their_own_case(self):
        self.open_link()
        by_link = self.asked("länksidan")
        db.Member.update(user=self.owner).where(db.Member.id == self.member.id).execute()
        db.User.update(email="agare@example.org").where(db.User.id == self.owner.id).execute()
        self.login("agare@example.org")
        owners = self.asked("årsrapportsidan")
        caretaker = self.user("skotare", ("owner", self.h.id))  # another account of the herd: same page, same text
        db.User.update(email="skotare@example.org").where(db.User.id == caretaker.id).execute()
        self.login("skotare@example.org")
        caretakers = self.ask().get_json()["id"]
        self.assertEqual(len({by_link.id, owners.id, caretakers}), 3)
        self.assertEqual(db.InboxItem.get_by_id(caretakers).sender_user_id, caretaker.id)
        self.assertEqual(self.ask().get_json()["id"], caretakers)  # the caretaker's retry: their own case
        self.assertEqual([(r.recipient_kind, r.recipient_id) for r in receipts()][-1], ("user", caretaker.id))
        self.assertEqual(len(receipts()), 3)

    def test_five_questions_per_report_and_a_fresh_limit_next_year(self):
        self.login("owner")
        for i in range(5):
            self.assertEqual(self.ask(text=f"Fråga {i}").status_code, 200)
        response = self.ask()
        self.assertEqual(
            (response.status_code, response.get_json()["detail"]),
            (
                409,
                "Du har redan skickat fem frågor för den här rapporten. Svara på kvittot om du vill lägga till något.",
            ),
        )
        self.assertEqual(db.InboxItem.select().where(db.InboxItem.kind == "meddelande").count(), 5)
        self.at(NOW.replace(year=2027))
        self.round(2026)
        self.assertEqual(self.ask(year=2026).status_code, 200)


class TestFathers(LitterApiTest):
    def test_a_link_can_find_an_unlisted_older_father_by_exact_number(self):
        [old] = self.rabbits(self.h2, 1, born=date(2010, 5, 1), sexes=("male",), registered=OLD.replace(year=2010))
        self.open_link()
        url = f"{REPORT}/hanar"
        self.assertNotIn(old.id, [row["id"] for row in self.api("GET", url).get_json()["hanar"]])
        found = self.api("GET", f"{url}?nummer=%20{old.number.lower()}%20")
        self.assertEqual(
            found.get_json()["hanar"],
            [
                {"id": old.id, "number": old.number, "name": old.name, "birth_date": "2010-05-01", "death_date": None},
            ],
        )

    def test_exact_father_lookup_keeps_the_parent_rules_and_rejects_an_empty_number(self):
        [dead] = self.rabbits(self.h2, 1, sexes=("male",))
        dead.death_date = date(2024, 11, 1)
        dead.save()
        elsewhere = db.Herd.create(genebank=self.mellerud, herd="M9001", is_active=True)
        [other] = self.rabbits(elsewhere, 1, sexes=("male",))
        self.open_link()
        for number in (dead.number, other.number, self.doe.number, "", "G" * 33, self.buck.number[:-1]):
            with self.subTest(number=number):
                result = self.api("GET", f"{REPORT}/hanar?nummer={number}")
                self.assertEqual(result.get_json()["hanar"], [])

    def test_a_link_gets_the_genebanks_living_males_and_nothing_else(self):
        castrated = self.rabbits(self.h, 1, sexes=("male",))[0]
        castrated.castration_date = date(2025, 1, 1)
        castrated.save()
        dead_before = self.rabbits(self.h2, 1, sexes=("male",))[0]
        dead_before.death_date = date(2024, 11, 1)  # before any mating of a 2025 litter
        dead_before.save()
        elsewhere = db.Herd.create(genebank=self.mellerud, herd="M9001", is_active=True)
        self.rabbits(elsewhere, 1, sexes=("male",))
        in_other_herd = self.rabbits(self.h2, 1, sexes=("male",))[0]
        self.open_link()
        response = self.api("GET", f"{REPORT}/hanar")
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        males = response.get_json()["hanar"]
        # a castrated male is offered too: the register accepts him as a father
        self.assertEqual(
            [m["number"] for m in males], sorted([self.buck.number, in_other_herd.number, castrated.number])
        )
        self.assertEqual({tuple(sorted(m)) for m in males}, {("birth_date", "death_date", "id", "name", "number")})

    def test_a_father_who_died_in_december_can_sire_a_january_litter(self):
        """A litter born 10 January 2025 was mated around 10 December 2024: the father may have died after that."""
        december = self.rabbits(self.h2, 1, sexes=("male",))[0]
        december.death_date = date(2024, 12, 20)
        december.save()
        self.open_link()
        males = [m["number"] for m in self.api("GET", f"{REPORT}/hanar").get_json()["hanar"]]
        self.assertIn(december.number, males)
        response = self.litter(father=december, born="2025-01-10")
        self.assertEqual(response.status_code, 201, response.get_data(as_text=True))

    def test_a_castrated_father_is_offered_and_accepted(self):
        self.buck.castration_date = date(2025, 1, 1)
        self.buck.save()
        self.login("owner")
        self.assertIn(self.buck.number, [m["number"] for m in self.api("GET", f"{REPORT}/hanar").get_json()["hanar"]])
        self.assertEqual(self.litter().status_code, 201)

    def test_a_male_not_seen_since_the_year_before_is_not_offered(self):
        """#371: a male of 2005 last seen in 2023 is not offered; one seen in 2024, dead in December or the father of
        a 2024 litter is."""
        old, seen, died, father = self.rabbits(self.h2, 4, born=date(2005, 5, 1), sexes=("male",), registered=OLD)
        db.Breeding.create(breeding_herd_id=self.h2, birth_date=date(2024, 6, 1), father=father, litter_size=1)
        ht_row("ATTESTATION", herd=self.h2, individual=old, herd_tracking_date=date(2023, 12, 31))
        ht_row("ATTESTATION", herd=self.h2, individual=seen, herd_tracking_date=date(2024, 12, 31))
        died.death_date = date(2024, 12, 20)
        died.save()
        self.login("owner")
        males = [m["number"] for m in self.api("GET", f"{REPORT}/hanar").get_json()["hanar"]]
        self.assertNotIn(old.number, males)
        self.assertIn(seen.number, males)
        self.assertIn(died.number, males)
        self.assertIn(father.number, males)

    def test_a_male_born_after_the_year_or_dead_by_a_note_is_not_offered(self):
        """Codex on #371: a male born in 2026, or one whose note says he died in 2023, did not sire a 2025 litter. A
        note of 2024 may mean December, after mating a January litter, as a death date of December does."""
        [young] = self.rabbits(self.h2, 1, born=date(2026, 1, 10), sexes=("male",))
        noted, noted_later = self.rabbits(self.h2, 2, born=date(2023, 5, 1), sexes=("male",))
        for male in (noted, noted_later):  # seen at the 2024 report
            ht_row("ATTESTATION", herd=self.h2, individual=male, herd_tracking_date=date(2024, 1, 15))
        db.Individual.update(death_note="2023 slakt").where(db.Individual.id == noted.id).execute()
        db.Individual.update(death_note="2024 slakt").where(db.Individual.id == noted_later.id).execute()
        self.login("owner")
        males = [m["number"] for m in self.api("GET", f"{REPORT}/hanar").get_json()["hanar"]]
        self.assertNotIn(young.number, males)
        self.assertNotIn(noted.number, males)
        self.assertIn(noted_later.number, males)

    def test_the_father_list_needs_a_session_for_the_herd(self):
        self.assertEqual(self.api("GET", f"{REPORT}/hanar").status_code, 401)
        self.login("hjalp")
        self.assertEqual(self.api("GET", f"{REPORT}/hanar").status_code, 403)


class TestMothers(LitterApiTest):
    def test_a_doe_sold_after_her_litter_can_be_chosen_and_the_litter_saved(self):
        """Review 4: a litter of May is added in the autumn, when the doe is no longer on the report's list."""
        ht_row("TRANSFER", from_herd=self.h, herd=self.h2, individual=self.doe2, herd_tracking_date=date(2025, 8, 1))
        self.open_link()
        self.assertNotIn(self.doe2.id, [r["id"] for r in self.api("GET", REPORT).get_json()["rabbits"]])
        response = self.api("GET", f"{REPORT}/honor")
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        does = response.get_json()["honor"]
        self.assertIn(self.doe2.id, [d["id"] for d in does])
        self.assertEqual({tuple(sorted(d)) for d in does}, {("birth_date", "death_date", "id", "name", "number")})
        self.assertNotIn(self.other_doe.id, [d["id"] for d in does])
        self.assertNotIn(self.buck.id, [d["id"] for d in does])
        saved = self.litter(mother=self.doe2)
        self.assertEqual(saved.status_code, 201, saved.get_data(as_text=True))

    def test_a_doe_that_died_before_the_year_is_not_offered(self):
        self.doe2.death_date = date(2024, 12, 1)
        self.doe2.save()
        self.login("owner")
        self.assertNotIn(self.doe2.id, [d["id"] for d in self.api("GET", f"{REPORT}/honor").get_json()["honor"]])

    def test_only_does_held_in_the_year_are_offered(self):
        """Opus L8: a doe that left the herd before the year is not offered, born here or not; one held on 1 January,
        one that came during the year and one born here without any herd-tracking row are."""
        born_gone, sold_in_year = self.rabbits(self.h, 2, born=date(2023, 5, 1), sexes=("female",))
        gone = self.rabbits(self.h2, 1, born=date(2023, 3, 1), sexes=("female",))[0]
        ht_row("TRANSFER", from_herd=self.h2, herd=self.h, individual=gone, herd_tracking_date=date(2023, 8, 1))
        for doe in (gone, born_gone):
            ht_row("TRANSFER", from_herd=self.h, herd=self.h2, individual=doe, herd_tracking_date=date(2024, 6, 1))
        ht_row("TRANSFER", from_herd=self.h, herd=self.h2, individual=sold_in_year, herd_tracking_date=date(2025, 3, 1))
        came = self.rabbits(self.h2, 1, born=date(2024, 3, 1), sexes=("female",))[0]
        ht_row("TRANSFER", from_herd=self.h2, herd=self.h, individual=came, herd_tracking_date=date(2025, 6, 1))
        late = self.rabbits(self.h2, 1, born=date(2024, 3, 1), sexes=("female",))[0]
        ht_row("TRANSFER", from_herd=self.h2, herd=self.h, individual=late, herd_tracking_date=date(2026, 1, 2))
        untracked = db.Individual.create(
            origin_herd=self.h, breeding=self.doe.breeding, number="G9001-2499", sex="female"
        )
        self.login("owner")
        offered = {d["id"] for d in self.api("GET", f"{REPORT}/honor").get_json()["honor"]}
        self.assertEqual(offered, {self.doe.id, self.doe2.id, sold_in_year.id, came.id, untracked.id})

    def test_an_untracked_doe_sold_in_the_year_is_offered_and_her_litter_saved(self):
        """Codex P2: no birth row, so the origin herd holds her until her first row, a sale in June; a May litter."""
        doe = db.Individual.create(origin_herd=self.h, breeding=self.doe.breeding, number="G9001-2498", sex="female")
        ht_row("TRANSFER", from_herd=self.h, herd=self.h2, individual=doe, herd_tracking_date=date(2025, 6, 1))
        self.login("owner")
        self.assertIn(doe.id, [d["id"] for d in self.api("GET", f"{REPORT}/honor").get_json()["honor"]])
        saved = self.litter(mother=doe)
        self.assertEqual(saved.status_code, 201, saved.get_data(as_text=True))

    def test_a_doe_not_seen_since_the_year_before_is_not_offered(self):
        """#371: a doe of 2005 the herd still holds, last seen in 2023, is not offered."""
        old = self.rabbits(self.h, 1, born=date(2005, 5, 1), sexes=("female",), registered=OLD)[0]
        ht_row("ATTESTATION", herd=self.h, individual=old, herd_tracking_date=date(2023, 12, 31))
        self.login("owner")
        offered = {d["id"] for d in self.api("GET", f"{REPORT}/honor").get_json()["honor"]}
        self.assertNotIn(old.id, offered)
        self.assertIn(self.doe.id, offered)

    def test_older_parents_are_offered_with_their_birth_date(self):
        """#541: the pickers are not narrower than the list's optional part, a doe and a male of 2021 last seen in
        2022, and show the birth date; one of 2016 is not offered."""
        doe, old_doe = (
            self.rabbits(self.h, 1, born=born, sexes=("female",), registered=OLD)[0]
            for born in (date(2021, 5, 1), date(2016, 5, 1))
        )
        male = self.rabbits(self.h2, 1, born=date(2021, 5, 1), sexes=("male",), registered=OLD)[0]
        for rabbit, herd in ((doe, self.h), (old_doe, self.h), (male, self.h2)):
            ht_row("ATTESTATION", herd=herd, individual=rabbit, herd_tracking_date=date(2022, 12, 31))
        self.login("owner")
        does = {d["id"]: d for d in self.api("GET", f"{REPORT}/honor").get_json()["honor"]}
        males = {m["id"]: m for m in self.api("GET", f"{REPORT}/hanar").get_json()["hanar"]}
        self.assertEqual(does[doe.id]["birth_date"], "2021-05-01")
        self.assertNotIn(old_doe.id, does)
        self.assertEqual(males[male.id]["birth_date"], "2021-05-01")

    def test_a_doe_born_after_the_year_or_dead_by_a_note_is_not_offered(self):
        """Codex on #371: a doe born here in 2026 had no row by 1 January 2025 but is no mother in 2025; a note of
        2024 says she died before the year, one of 2025 leaves her a mother in it."""
        [young] = self.rabbits(self.h, 1, born=date(2026, 1, 10), sexes=("female",))
        db.Individual.update(death_note="2024 slakt").where(db.Individual.id == self.doe2.id).execute()
        noted_later = self.rabbits(self.h, 1, sexes=("female",))[0]
        db.Individual.update(death_note="2025 slakt").where(db.Individual.id == noted_later.id).execute()
        self.login("owner")
        offered = {d["id"] for d in self.api("GET", f"{REPORT}/honor").get_json()["honor"]}
        self.assertNotIn(young.id, offered)
        self.assertNotIn(self.doe2.id, offered)
        self.assertIn(noted_later.id, offered)

    def test_the_mother_list_needs_a_session_for_the_herd(self):
        self.assertEqual(self.api("GET", f"{REPORT}/honor").status_code, 401)
        self.login("hjalp")
        self.assertEqual(self.api("GET", f"{REPORT}/honor").status_code, 403)


class TestKitsAndMoves(LitterApiTest):
    def test_the_born_count_cannot_drop_below_the_kits(self):
        self.login("owner")
        first = self.litter(size=5, size6w=5).get_json()["id"]
        for k in range(4):
            db.Individual.create(origin_herd=self.h, breeding=first, number=f"G9001-25{k}1")
        kit = db.Individual.create(origin_herd=self.h, breeding=first, number="G9001-2591")
        db.Bunny.create(breeding=first, slot_order=1, fate="registered", individual=kit)  # linked: not counted twice
        low = self.api("PATCH", f"{REPORT}/kull/{first}", litter_size=2, litter_size6w=2)
        self.assertEqual(low.status_code, 422)
        self.assertEqual(
            low.get_json()["detail"], "Kullen har redan 5 ungar i registret. Antal födda kan inte vara färre."
        )
        self.assertEqual(db.Breeding.get_by_id(first).litter_size, 5)
        # five registered kits alive: five at 6 weeks too (ConfirmLitterSize's floor)
        self.assertEqual(self.api("PATCH", f"{REPORT}/kull/{first}", litter_size=5, litter_size6w=5).status_code, 200)

    def test_unlinked_roster_slots_count_as_kits(self):
        self.login("owner")
        first = self.litter(size=4, size6w=4).get_json()["id"]
        for slot in range(3):
            db.Bunny.create(breeding=first, slot_order=slot)
        self.assertEqual(self.api("PATCH", f"{REPORT}/kull/{first}", litter_size=2, litter_size6w=2).status_code, 422)
        self.assertEqual(self.api("PATCH", f"{REPORT}/kull/{first}", litter_size=3, litter_size6w=2).status_code, 200)

    def test_a_litter_moved_between_the_check_and_the_command_is_not_changed(self):
        """Review 2: a helper through a form; a manager moves the litter to G9002 before the command runs."""
        self.owner.add_role("owner", self.h.id)
        self.login("owner")
        first = self.litter(size=5, size6w=None).get_json()["id"]
        stored = [(f"inkorg/original/{n}.jpg", f"{self.h.id}{n}".rjust(64, "0"), QUALITY) for n in range(1)]
        item, (document,) = inbox.create_upload(self.owner, self.h, None, stored)
        document.doc_type = "arsblankett"
        document.save()
        inbox.take(item, self.helper, over=False)
        real = arsrapport._lock_form

        def locked_then_moved(*args):
            result = real(*args)
            db.Breeding.update(breeding_herd_id=self.h2.id).where(db.Breeding.id == first).execute()
            return result

        self.login("hjalp")
        with mock.patch.object(arsrapport, "_lock_form", side_effect=locked_then_moved):
            response = self.client.patch(
                f"/api/v2/arsrapport{REPORT}/kull/{first}?post={item.id}", json={"litter_size6w": 3}
            )
        self.assertEqual(response.status_code, 404, response.get_data(as_text=True))
        litter = db.Breeding.get_by_id(first)
        self.assertEqual((litter.litter_size6w, litter.litter_size6w_preliminary), (5, True))


class TestAddedReceipt(LitterApiTest):
    def test_shared_link_names_the_logged_in_account_only(self):
        db.Member.update(user=self.owner).where(db.Member.id == self.member.id).execute()
        self.open_link()
        self.assertEqual(self.litter().status_code, 201)
        messages = db.MailMessage.select().where(db.MailMessage.kind == "arsrapport.ny_kull")
        self.assertFalse(messages.exists())

        db.User.update(google_name="Lo Test").where(db.User.id == self.helper.id).execute()
        self.login("hjalp")
        self.open_link()
        self.assertEqual(self.api("GET", REPORT).get_json()["source"], "link")
        response = self.litter(mother=self.doe2)
        self.assertEqual(response.status_code, 201, response.get_data(as_text=True))
        (row,) = messages
        self.assertEqual((row.recipient_id, row.ref_id), (self.member.id, response.get_json()["id"]))
        subject, _ = mail.render(row.kind, mail.MAIL_KINDS[row.kind].build(row.params))
        self.assertEqual(subject, "Lo Test har lagt till en kull i G9001")

    def test_link_and_main_member_get_no_litter_receipt(self):
        self.open_link()
        self.assertEqual(self.litter().status_code, 201)
        # Even with a higher-priority manager role, this account is the recipient.
        db.Member.update(user=self.manager).where(db.Member.id == self.member.id).execute()
        self.login("man")
        self.assertEqual(self.litter(born="2025-08-20").status_code, 201)
        self.assertFalse(db.MailMessage.select().where(db.MailMessage.kind == "arsrapport.ny_kull").exists())

    def test_one_receipt_per_litter_added_by_another_account(self):
        db.User.update(google_name=None, fullname=None).where(db.User.id == self.manager.id).execute()
        self.login("man")
        first = self.litter().get_json()["id"]
        (row,) = db.MailMessage.select().where(db.MailMessage.kind == "arsrapport.ny_kull")
        self.assertEqual(
            (row.recipient_kind, row.recipient_id, row.params["breeding_id"], (row.ref_type, row.ref_id), row.priority),
            ("member", self.member.id, first, ("breeding", first), 0),
        )
        self.assertEqual(row.dedupe_key, f"arsrapport.ny_kull:{first}")
        subject, body = mail.render("arsrapport.ny_kull", mail.MAIL_KINDS["arsrapport.ny_kull"].build(row.params))
        self.assertEqual(subject, "Genbanksansvarig har lagt till en kull i G9001")
        self.assertIn(
            f"Genbanksansvarig har lagt till kullen efter {self.doe.number}, född {BORN_TEXT}, "
            "i besättning G9001 i årsrapporten. Den finns kvar även om du drar tillbaka rapporten.",
            body,
        )
        self.assertIn("Stämmer det inte? Kontakta genbanksansvarig genom att svara på det här mejlet.", body)
        self.assertEqual(self.api("PATCH", f"{REPORT}/kull/{first}", litter_size6w=3).status_code, 200)
        self.login("admin")
        second = self.litter(born="2025-08-20").get_json()["id"]
        rows = db.MailMessage.select().where(db.MailMessage.kind == "arsrapport.ny_kull").order_by(db.MailMessage.id)
        self.assertEqual([row.params["breeding_id"] for row in rows], [first, second])
        db.User.update(fullname=None, google_name=None).where(db.User.id == self.admin.id).execute()
        self.assertEqual(mail.MAIL_KINDS[rows[1].kind].build(rows[1].params)["namn"], "Stambokens administratör")

    def test_older_queued_receipts_use_the_recorded_actor(self):
        db.User.update(fullname="Lo Test").where(db.User.id == self.manager.id).execute()
        self.login("man")
        first = self.litter().get_json()["id"]
        (row,) = db.MailMessage.select().where(db.MailMessage.kind == "arsrapport.ny_kull")
        row.params = {"breeding_id": first}
        row.save(only=[db.MailMessage.params])
        build = mail.MAIL_KINDS[row.kind].build
        self.assertEqual(build(row.params)["namn"], "Lo Test")
        db.Member.update(user=self.manager).where(db.Member.id == self.member.id).execute()
        self.assertIsNone(build(row.params))
        db.MailMessage.update(created_by=None).where(db.MailMessage.id == row.id).execute()
        self.assertIsNone(build(row.params))

    def test_a_refused_litter_gets_no_receipt(self):
        self.login("owner")
        self.assertEqual(self.litter(size=0).status_code, 422)
        self.assertEqual(self.litter(born="2027-01-01").status_code, 422)
        self.assertFalse(db.MailMessage.select().where(db.MailMessage.kind == "arsrapport.ny_kull").exists())

    def test_a_deleted_litter_cancels_its_receipt(self):
        self.login("owner")
        first = self.litter().get_json()["id"]
        db.Breeding.delete().where(db.Breeding.id == first).execute()
        self.assertIsNone(mail.MAIL_KINDS["arsrapport.ny_kull"].build({"breeding_id": first}))


class TestReceiptSnapshot(LitterApiTest):
    def test_single_kit_in_receipt_emails(self):
        self.open_link()
        self.assertEqual(self.litter(size=1).status_code, 201)
        self.assertEqual(self.api("POST", f"{REPORT}/skicka", **self.body_for()).status_code, 200)
        (row,) = db.MailMessage.select().where(db.MailMessage.kind == "arsrapport.kvitto")
        for kind in ("arsrapport.kvitto", "arsrapport.andrad"):
            _, body = mail.render(kind, mail.MAIL_KINDS[kind].build(row.params))
            self.assertIn(f"efter {self.doe.number} född {BORN_TEXT}, 1 född.", body)

    def test_the_receipt_mail_kinds_build(self):
        """Review P1: the mail worker calls the registered builder with the row's params."""
        self.open_link()
        self.litter()
        self.assertEqual(self.api("POST", f"{REPORT}/skicka", **self.body_for()).status_code, 200)
        (row,) = db.MailMessage.select().where(db.MailMessage.kind == "arsrapport.kvitto")
        for kind in ("arsrapport.kvitto", "arsrapport.andrad"):
            variables = mail.MAIL_KINDS[kind].build(row.params)
            self.assertEqual(variables["kullar"], [f"efter {self.doe.number} född {BORN_TEXT}, 5 födda"])

    def test_a_corrected_mother_keeps_the_litter_on_the_receipt(self):
        """The litter is found by the id its command made, not by the mother it ran on."""
        self.login("owner")
        litter_id = self.litter().get_json()["id"]
        db.Breeding.update(mother=self.doe2).where(db.Breeding.id == litter_id).execute()  # corrected before Skicka
        self.assertEqual(self.api("POST", f"{REPORT}/skicka", **self.body_for()).status_code, 200)
        submission = db.YearlyReportSubmission.get()
        self.assertEqual([item["id"] for item in submission.data["litters_added"]], [litter_id])
        self.assertEqual(
            arsrapport._kvitto({"submission_id": submission.id})["kullar"],
            [f"efter {self.doe2.number} född {BORN_TEXT}, 5 födda"],
        )

    def test_a_litter_after_the_submission_is_the_next_ones_and_later_edits_leave_the_receipt(self):
        self.login("owner")
        first_litter = self.litter().get_json()["id"]
        self.assertEqual(self.api("POST", f"{REPORT}/skicka", **self.body_for()).status_code, 200)
        first = db.YearlyReportSubmission.get()
        self.assertEqual([item["id"] for item in first.data["litters_added"]], [first_litter])
        self.assertEqual(self.litter(self.doe2, born="2025-06-20").status_code, 201)
        self.api("PATCH", f"{REPORT}/kull/{first_litter}", litter_size=7, litter_size6w=6)
        self.assertEqual(len(arsrapport._kvitto({"submission_id": first.id})["kullar"]), 1)
        self.assertIn("5 födda", arsrapport._kvitto({"submission_id": first.id})["kullar"][0])
        body = {**self.body_for(), "revision": db.YearlyHerdReport.get().revision}
        self.assertEqual(self.api("POST", f"{REPORT}/skicka", **body).status_code, 200)
        second = db.YearlyReportSubmission.select().order_by(db.YearlyReportSubmission.id.desc()).first()
        self.assertEqual(
            arsrapport._kvitto({"submission_id": second.id})["kullar"],
            [f"efter {self.doe2.number} född 20 juni 2025, 5 födda"],
        )


class TestPreliminaryMark(LitterApiTest):
    def test_statistik_and_status_mark_a_preliminary_count(self):
        """L7: the support statistics, and the status row, say the 6-week count is a guess until it is confirmed."""
        self.login("owner")
        first = self.litter().get_json()["id"]
        stat = arsrapport.statistik(self.gotland.id, 2025)[self.h.id]
        self.assertEqual((stat.levande_6v, stat.preliminart), (5, True))
        row = self.status_row()
        self.assertTrue(row["statistik"]["preliminart"])
        self.api("PATCH", f"{REPORT}/kull/{first}", litter_size6w=4)
        stat = arsrapport.statistik(self.gotland.id, 2025)[self.h.id]
        self.assertEqual((stat.levande_6v, stat.preliminart), (4, False))
        self.assertFalse(self.status_row()["statistik"]["preliminart"])

    def status_row(self):
        view = arsrapport.status_view(self.round_, self.gotland.id)
        return next(row for row in view["rows"] if row["herd"] == "G9001")

    def test_a_herd_without_litters_is_not_preliminary(self):
        self.assertFalse(self.status_row()["statistik"]["preliminart"])


class TestMinBesattning(LitterApiTest):
    def test_confirm_the_count_from_my_herd(self):
        self.login("owner")
        first = self.litter().get_json()["id"]
        done = self.client.post(f"/api/v2/breeding/{first}/antal", json={"litter_size6w": 3})
        self.assertEqual(done.status_code, 200, done.get_data(as_text=True))
        litter = db.Breeding.get_by_id(first)
        self.assertEqual((litter.litter_size6w, litter.litter_size6w_preliminary), (3, False))
        self.assertEqual(
            self.client.post(f"/api/v2/breeding/{first}/antal", json={"litter_size6w": 99}).status_code, 422
        )
        self.assertEqual(
            self.client.post(f"/api/v2/breeding/{first}/antal", json={"litter_size6w": "3"}).status_code, 400
        )
        self.assertEqual(self.client.post("/api/v2/breeding/99999/antal", json={"litter_size6w": 1}).status_code, 404)
        self.login("hjalp")
        self.assertEqual(
            self.client.post(f"/api/v2/breeding/{first}/antal", json={"litter_size6w": 2}).status_code, 404
        )
        self.assertEqual(db.Breeding.get_by_id(first).litter_size6w, 3)

    def test_without_a_right_every_litter_reads_as_missing(self):
        """Opus L3: an absent litter, one without a birth and one of the herd's read the same to someone without a
        right to them, and its owner hears what is wrong."""
        mating = db.Breeding.create(
            breeding_herd_id=self.h, mother=self.doe, father=self.buck, breed_date=date(2025, 1, 2)
        )
        self.login("owner")
        first = self.litter().get_json()["id"]
        no_birth = self.client.post(f"/api/v2/breeding/{mating.id}/antal", json={"litter_size6w": 2})
        self.assertEqual(
            (no_birth.status_code, no_birth.get_json()["detail"]), (422, "Kullen har ingen födelse registrerad.")
        )
        self.login("hjalp")
        answers = [
            self.client.post(f"/api/v2/breeding/{breeding_id}/antal", json={"litter_size6w": 2})
            for breeding_id in (mating.id, first, mating.id + 100000)
        ]
        self.assertEqual(
            {(a.status_code, a.get_data(as_text=True)) for a in answers},
            {(answers[0].status_code, answers[0].get_data(as_text=True))},
        )
        self.assertEqual((answers[0].status_code, answers[0].get_json()["detail"]), (404, "Kullen finns inte."))

    def test_a_litter_changed_meanwhile_is_a_conflict(self):
        """Opus L3: the command's 409 reaches both callers as a 409."""
        refused = IndividualRefused(LITTER_CHANGED)
        self.assertEqual(arsrapport._litter_refused(refused).status, 409)
        self.login("owner")
        first = self.litter().get_json()["id"]
        with mock.patch("blueprints.breeding.confirm_litter_size", side_effect=refused):
            response = self.client.post(f"/api/v2/breeding/{first}/antal", json={"litter_size6w": 2})
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, LITTER_CHANGED))

    def test_an_unknown_mother_is_a_404(self):
        """Opus L3: a mother id that is no rabbit is not found, not a 500."""
        self.login("owner")
        response = self.litter(mother=mock.Mock(id=db.Individual.select(db.fn.MAX(db.Individual.id)).scalar() + 1000))
        self.assertEqual((response.status_code, response.get_json()["detail"]), (404, "Kaninen finns inte."))

    def test_a_typed_count_in_my_herd_clears_preliminary(self):
        self.login("owner")
        first = self.litter().get_json()["id"]
        done = self.client.patch(f"/api/v2/breeding/{first}", json={"litter_size6w": 2})
        self.assertEqual(done.status_code, 200, done.get_data(as_text=True))
        self.assertEqual(done.get_json()["litter_size6w_preliminary"], False)
        self.assertFalse(db.Breeding.get_by_id(first).litter_size6w_preliminary)


class TestRoundClosedMeanwhile(LitterApiTest):
    """
    Codex P2: every write from the report reads the round row under its lock, before the report's lock, so a round
    closed while the write waited refuses it (rundan_stangd) instead of writing with the round it read before.
    """

    CLOSED = date(2026, 1, 10)  # before NOW

    def closed_meanwhile(self, write):
        """
        Two real transactions: save_round moves end_date before today and holds the round row until `write`, started
        after that UPDATE, waits for the row. Returns what `write` returned.
        """
        if not _USE_POSTGRES:
            self.skipTest("row locks need PostgreSQL")
        original, results, moved = arsrapport.follow_end_date, {}, threading.Event()

        def held(round_):
            original(round_)
            moved.set()
            until(lock_waiter)  # the write waits for the round row

        def close():
            admin = db.User.get_by_id(self.admin.id)
            return arsrapport.save_round(2025, admin, deadline=self.CLOSED, end_date=self.CLOSED).end_date

        def later():
            moved.wait(WAIT)
            try:
                return write()
            except arsrapport.ArsrapportError as exc:
                return exc.status, exc.extra.get("code") or [r["code"] for r in exc.extra.get("refusals", [])]

        with mock.patch.object(arsrapport, "follow_end_date", side_effect=held):
            done = run_all(in_thread(results, "close", close), in_thread(results, "write", later))
        self.assertTrue(done, "hung threads")
        self.assertEqual(results["close"], self.CLOSED)
        return results["write"]

    @staticmethod
    def answer(response):
        return response.status_code, response.get_json().get("code")

    def test_a_litter(self):
        self.login("owner")
        self.assertEqual(self.closed_meanwhile(lambda: self.answer(self.litter())), (409, "rundan_stangd"))
        self.assertEqual(self.litters(), 0)

    def test_a_photo(self):
        self.login("owner")

        def upload():
            data = {"file": (io.BytesIO(encoded(photo((600, 800)))), "intyg.jpg")}
            path = f"/api/v2/arsrapport{REPORT}/foto"
            return self.answer(self.client.post(path, data=data, content_type="multipart/form-data"))

        self.assertEqual(self.closed_meanwhile(upload), (409, "rundan_stangd"))
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.ref_type == "individual").exists())

    def test_a_draft(self):
        owner = db.User.get_by_id(self.owner.id)
        data = {"rabbits": {}}

        def save():
            return arsrapport.save_draft(self.h, self.round_, arsrapport.Access("owner"), owner, data, None, None, None)

        self.assertEqual(self.closed_meanwhile(save), (409, "rundan_stangd"))
        self.assertFalse(db.YearlyReportDraft.select().exists())

    def test_skicka(self):
        owner = db.User.get_by_id(self.owner.id)
        sub = arsrapport.parse_submission(self.body_for(), paper=False)

        def send():
            return arsrapport.submit(self.h, self.round_, arsrapport.Access("owner"), owner, sub)

        self.assertEqual(self.closed_meanwhile(send), (422, ["rundan_stangd"]))
        self.assertFalse(db.YearlyHerdReport.select().exists())
