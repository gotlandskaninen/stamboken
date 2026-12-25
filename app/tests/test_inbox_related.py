"""#404 "Fler ärenden" and #406 "Kanske ett svar" in GET /inkorg/<id>.

Made-up senders at example.com; no real member.
"""

from datetime import timedelta

import utils.database as db
import utils.inbox as inbox

from tests.inbox_fixtures import InboxTest


class RelatedTest(InboxTest):
    def setUp(self):
        super().setUp()
        self.login("man")
        self.member_no = 0

    def member(self, address, user=None):
        self.member_no += 1
        membership = db.Membership.create(member_number=9000 + self.member_no)
        return db.Member.create(
            membership=membership,
            role="huvudmedlem",
            first_name="Test",
            last_name=f"Person{self.member_no}",
            email=address,
            user=user,
        )

    def mail(self, address="a@example.com", member=None, herd=None, verified=True, state="ny", genebank=0, **fields):
        return db.InboxItem.create(
            kind="mail",
            genebank=self.genebanks[genebank],
            herd=herd,
            member=member,
            sender_address=address,
            sender_authenticated=verified,
            state=state,
            **fields,
        )

    def detail(self, item):
        resp = self.client.get(f"/api/v2/inkorg/{item.id}")
        self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))
        return resp.get_json()

    def others(self, item, group="open"):
        cases = self.detail(item)["other_cases"]
        return {row["id"]: row["same"] for row in cases[group]} if cases else {}


class TestOtherCases(RelatedTest):
    def test_same_person_in_another_herd_and_same_herd_by_another_person(self):
        first, second = self.item(0, sender=self.owner), self.item(1, sender=self.owner)
        other = self.item(0, sender=self.viewer)
        self.assertEqual(self.others(first), {second.id: "person", other.id: "herd"})

    def test_a_mail_and_an_upload_of_one_account_are_one_person(self):
        mail = self.mail(member=self.member("a@example.com", self.owner))
        upload = self.item(0, sender=self.owner)
        self.assertEqual(self.others(mail), {upload.id: "person"})
        self.assertEqual(self.others(upload), {mail.id: "person"})

    def test_a_shared_address_is_an_address_not_a_person(self):
        main = self.member("family@example.com")
        self.member("family@example.com")
        first, second = self.mail("family@example.com", main), self.mail("Family@example.com", main)
        self.assertEqual(self.others(first), {second.id: "address"})

    def test_a_mail_from_a_then_shared_address_stays_no_person(self):
        member = self.member("own@example.com", self.owner)
        mail = self.mail("family@example.com", member)
        db.InboxEvent.create(item=mail, kind="inkommen", detail={"shared_address": True})
        upload = self.item(0, sender=self.owner)
        self.assertEqual(self.others(upload), {})
        self.assertEqual(self.others(mail), {})

    def test_a_colleague_stays_one_after_the_address_is_purged(self):
        member = self.member("colleague@example.com")
        first, second = (self.mail(None, member) for _ in range(2))
        db.InboxEvent.create(item=first, kind="inkommen", detail={"colleague": True})
        db.InboxEvent.create(item=second, kind="inkommen", detail={"colleague": True})
        self.assertEqual(self.others(first), {})

    def test_two_mails_of_a_shared_address_stay_one_mailbox(self):
        member = self.member("family@example.com")
        first, second = (self.mail("family@example.com", member) for _ in range(2))
        for item in (first, second):
            db.InboxEvent.create(item=item, kind="inkommen", detail={"shared_address": True})
        self.assertEqual(self.others(first), {second.id: "address"})

    def test_a_member_without_an_address_is_still_the_person_of_an_upload(self):
        member = self.member(None)
        herds = db.Herd.select().where(db.Herd.genebank == self.genebanks[0]).order_by(db.Herd.herd)[:2]
        first, second = (
            db.InboxItem.create(kind="upload", genebank=self.genebanks[0], herd=herd, member=member, state="ny")
            for herd in herds
        )
        self.assertEqual(self.others(first), {second.id: "person"})

    def test_a_mail_without_attachments_from_a_shared_address_is_no_person(self):
        member = self.member("family@example.com", self.owner)
        self.member("family@example.com")
        mail = self.mail("family@example.com", member)
        db.InboxItem.update(kind="meddelande").where(db.InboxItem.id == mail.id).execute()
        upload = self.item(0, sender=self.owner)
        self.assertEqual(self.others(upload), {})

    def test_an_unconfirmed_mail_is_joined_to_nothing(self):
        member = self.member("a@example.com")
        confirmed = self.mail(member=member, herd=self.herds[0])
        forged = self.mail(member=member, herd=self.herds[0], verified=False)
        self.assertIsNone(self.detail(forged)["other_cases"])
        self.assertIsNone(self.detail(confirmed)["other_cases"])

    def test_a_colleagues_uploads_are_grouped_by_herd_only(self):
        first, elsewhere = self.item(0, sender=self.helper), self.item(1, sender=self.helper)
        same_herd = self.item(0, sender=self.viewer)
        self.assertEqual(self.others(first), {same_herd.id: "herd"})
        self.assertNotIn(elsewhere.id, self.others(first))

    def test_held_report_photos_and_waiting_litters_are_left_out(self):
        first, held, waiting = (self.item(0) for _ in range(3))
        db.InboxItem.update(ref_data={inbox.PURPOSE: "kop"}).where(db.InboxItem.id == held.id).execute()
        db.InboxItem.update(state=inbox.WAITING_FOR_LITTER).where(db.InboxItem.id == waiting.id).execute()
        self.assertIsNone(self.detail(first)["other_cases"])

    def test_closed_cases_the_latest_three_and_many_open_ones_capped(self):
        first = self.item(0)
        closed = [self.item(0, documents=0) for _ in range(4)]
        opened = [self.item(0, documents=0) for _ in range(12)]
        db.InboxItem.update(state="klar").where(db.InboxItem.id.in_([c.id for c in closed])).execute()
        cases = self.detail(first)["other_cases"]
        self.assertEqual([row["id"] for row in cases["closed"]], [c.id for c in closed[:0:-1]])
        self.assertEqual(len(cases["open"]), 10)
        self.assertEqual((cases["open_total"], cases["herd_open"]), (12, 12))
        self.assertNotIn(opened[-1].id, [row["id"] for row in cases["open"]])

    def test_the_latest_closed_come_first_and_all_are_counted(self):
        first = self.item(0)
        closed = [self.item(0, documents=0) for _ in range(4)]
        for days, item in zip((1, 4, 3, 2), closed, strict=True):
            db.InboxItem.update(state="klar", closed_at=inbox.now() - timedelta(days=days)).where(
                db.InboxItem.id == item.id
            ).execute()
        cases = self.detail(first)["other_cases"]
        self.assertEqual([row["id"] for row in cases["closed"]], [closed[i].id for i in (0, 3, 2)])
        self.assertEqual(cases["closed_total"], 4)

    def test_a_sex_request_is_not_counted_for_tilldela(self):
        first, other = self.item(0), self.item(0, documents=0)
        db.InboxItem.update(ref_type="kon", ref_id=1).where(db.InboxItem.id == other.id).execute()
        cases = self.detail(first)["other_cases"]
        self.assertEqual((cases["open_total"], cases["herd_open"]), (1, 0))

    def test_the_other_genebank_is_listed_with_its_handler_and_no_address(self):
        member = self.member("a@example.com")
        here = self.mail(member=member)
        there = self.mail(member=member, genebank=1, state="tagen", assigned_to=self.mellerud_helper.id)
        cases = self.detail(here)["other_cases"]
        self.assertEqual(
            cases["open"],
            [
                {
                    "id": there.id,
                    "state": "tagen",
                    "assigned_to": {"id": self.mellerud_helper.id, "name": f"Konto {self.mellerud_helper.id}"},
                    "same": "person",
                }
            ],
        )
        self.assertNotIn("@", str(cases))


class TestMaybeReplies(RelatedTest):
    def reply(self, about, **fields):
        item = self.mail("b@example.com", **fields)
        db.InboxEvent.create(item=item, kind="inkommen", detail={"maybe_item": about.id})
        return item

    def test_every_reply_is_shown_also_on_a_closed_case_and_from_the_other_genebank(self):
        about = self.mail(state="klar")
        first = self.reply(about, verified=False)
        moved = self.reply(about, genebank=1, state="klar")
        self.assertEqual(
            self.detail(about)["maybe_replies"],
            [
                {"id": first.id, "state": "ny", "unverified": True},
                {"id": moved.id, "state": "klar", "unverified": False},
            ],
        )
        self.assertEqual(self.detail(first)["maybe_replies"], [])

    def test_a_held_report_photo_is_not_a_reply(self):
        about = self.mail()
        self.reply(about, ref_data={inbox.PURPOSE: "kop"})
        self.assertEqual(self.detail(about)["maybe_replies"], [])
