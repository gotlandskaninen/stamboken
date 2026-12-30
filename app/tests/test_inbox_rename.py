"""
#701: the certificate's save also changes the rabbit's name to the paper's (`registry_changed`), by the rabbit page's
rule for who; and nothing bought is assumed of an item a colleague sent in.
"""

from datetime import date

import utils.database as db
import utils.inbox as inbox
from utils.sale_request import from_colleague, sender_works_queue

from tests.test_inbox_reconcile import ReconcileTest

NUMBER = "G9001-2411"
PAPER = {
    "action": "pappersintyg",
    "individual": NUMBER,
    "paper_number": NUMBER,
    "paper_certificate": "620801",
}
NEW = "Ängens Elsa"


class TestRename(ReconcileTest):
    def setUp(self):
        super().setUp()
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), [(NUMBER, "female", "Elsa")])
        inbox.take(self.queue_item, self.manager, over=False)

    def path(self, name):
        return f"/{self.queue_item.id}/dokument/{self.document.id}/{name}"

    def save(self, new=NEW, seen="Elsa", **extra):
        changed = {"name": seen, "rabbit": self.rabbit().id}
        body = {**PAPER, "compared": {"name": new}, "registry_changed": changed, **extra}
        return self.post(self.path("spara"), **body)

    def rabbit(self):
        return db.Individual.get(db.Individual.number == NUMBER)

    def untouched(self, name="Elsa", certificate=f"C-{NUMBER}"):
        self.assertEqual((self.rabbit().name, self.rabbit().certificate), (name, certificate))
        self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).individual)

    def assert_renamed(self, resp, before="Elsa"):
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual((self.rabbit().name, self.rabbit().certificate), (NEW, "620801"))
        sparad = db.InboxEvent.get(db.InboxEvent.kind == "sparad", db.InboxEvent.item == self.queue_item.id).detail
        self.assertEqual((sparad["name_to"], "name_from" in sparad), (NEW, False))
        self.assertNotIn("registry_kept", sparad)
        command = db.IndividualCommand.get(db.IndividualCommand.command == "EditDescription")
        self.assertEqual((command.before["name"] or "", command.after), (before, {"name": NEW}))

    def test_the_name_is_changed_with_the_certificate(self):
        self.assert_renamed(self.save())

    def test_a_rabbit_without_a_name_gets_it(self):
        db.Individual.update(name=None).where(db.Individual.number == NUMBER).execute()
        self.assert_renamed(self.save(seen=""), before="")

    def test_a_dead_rabbit_and_one_in_another_herd(self):
        db.Individual.update(death_date=date(2025, 1, 1)).where(db.Individual.number == NUMBER).execute()
        self.assert_renamed(self.save())

    def test_the_rabbit_that_has_the_certificate_already(self):
        db.Individual.update(certificate="620801").where(db.Individual.number == NUMBER).execute()
        self.assert_renamed(self.save())

    def test_the_name_and_another_row(self):
        compared = {"name": NEW, "farfar": "G9004-2011"}
        refused = self.save(compared=compared)  # the other row is not decided by the name's choice
        self.assertEqual(refused.status_code, 409, refused.get_json())
        self.untouched()
        kept = {"registry_kept": {"farfar": "G9003-2011"}, "compared_rabbit": self.rabbit().id}
        saved = self.save(compared=compared, **kept)
        self.assertEqual(saved.status_code, 200, saved.get_json())
        self.assertEqual(self.rabbit().name, NEW)

    def test_no_name_typed_or_another_shape_is_refused(self):
        for extra in (
            {"compared": {"name": "  "}},
            {"compared": {"name": "x" * 51}},
            {"compared": {}},
            {"registry_changed": {"sex": "Hona"}},
            {"registry_changed": "Elsa"},
            {"registry_changed": {"name": "Elsa"}},
            {"registry_kept": {"name": "Elsa"}},
        ):
            with self.subTest(extra):
                self.assertEqual(self.save(**extra).status_code, 400)
                self.untouched()

    def test_a_name_changed_meanwhile_is_refused(self):
        db.Individual.update(name="Elsie").where(db.Individual.number == NUMBER).execute()
        resp = self.save()
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("namn", resp.get_json()["detail"])
        self.untouched("Elsie")

    def test_a_refused_certificate_saves_no_name(self):
        resp = self.save(paper_certificate="C-G9001-2211")  # the mother's
        self.assertGreaterEqual(resp.status_code, 400, resp.get_json())
        self.untouched()

    def test_a_helper_may_not_change_the_name(self):
        db.Individual.update(certificate=None).where(db.Individual.number == NUMBER).execute()  # hers to add
        inbox.take(self.queue_item, self.helper, over=True)
        self.login("hjalp")
        answer = self.reconcile(body={"mode": "pappersintyg", "individual": NUMBER, "name": NEW}).get_json()
        self.assertFalse(answer["rows"]["name"]["may_change"])
        resp = self.save()
        self.assertEqual(resp.status_code, 403, resp.get_json())
        self.assertEqual(resp.get_json()["detail"], f"Du får inte ändra namnet på {NUMBER}.")
        self.untouched(certificate=None)  # nor the certificate she may save

    def test_the_manager_may(self):
        answer = self.reconcile(body={"mode": "pappersintyg", "individual": NUMBER, "name": NEW}).get_json()
        self.assertTrue(answer["rows"]["name"]["may_change"])

    def test_a_rabbit_of_the_other_genebank_is_not_renamed(self):
        other = db.Individual.create(origin_herd=self.h["M9005"], number="M9005-2411", sex="female", name="Elsa")
        resp = self.save(individual="M9005-2411", paper_number="M9005-2411")
        self.assertEqual(resp.status_code, 403, resp.get_json())
        self.assertEqual(db.Individual.get_by_id(other.id).name, "Elsa")

    def test_a_rabbit_that_got_the_number_meanwhile_is_not_renamed(self):
        resp = self.save(registry_changed={"name": "Elsa", "rabbit": self.r["G9001-2211"].id})
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.untouched()

    def test_an_owner_of_the_same_herd_code_in_the_other_genebank_may_not(self):
        db.Individual.update(certificate=None).where(db.Individual.number == NUMBER).execute()
        twin = db.Herd.create(genebank=self.genebanks[1], herd="G9001", herd_name="Tvilling")
        self.helper.add_role("owner", twin.id)
        inbox.take(self.queue_item, self.helper, over=True)
        self.login("hjalp")
        resp = self.save()
        self.assertEqual(resp.status_code, 403, resp.get_json())
        self.untouched(certificate=None)

    def test_the_plan_of_a_certificate_already_there_says_nothing_replaces_it(self):
        db.Individual.update(certificate="620801").where(db.Individual.number == NUMBER).execute()
        body = {**PAPER, "compared": {"name": NEW}, "registry_changed": {"name": "Elsa", "rabbit": self.rabbit().id}}
        plan = self.post(self.path("provspara"), **body).get_json()["plan"]
        self.assertEqual(plan[0], f"{NUMBER} har redan intyget 620801. Fotot kopplas till den.")

    def test_the_trial_says_the_name_before_and_after(self):
        body = {**PAPER, "compared": {"name": NEW}, "registry_changed": {"name": "Elsa", "rabbit": self.rabbit().id}}
        plan = self.post(self.path("provspara"), **body).get_json()["plan"]
        self.assertIn(f"Namnet ändras från Elsa till {NEW}.", plan)
        self.assertIn("Kön, färg, kull och föräldrar jämförs bara. De ändras inte på kaninen.", plan)
        self.untouched()


class TestAColleagueSends(ReconcileTest):
    """The item's sender works the queue: nothing bought is assumed of it."""

    def sends(self, **sender):
        db.InboxEvent.delete().where(db.InboxEvent.item == self.queue_item.id).execute()  # an item from before #701
        db.InboxItem.update(**sender).where(db.InboxItem.id == self.queue_item.id).execute()
        resp = self.client.get(f"/api/v2/inkorg/{self.queue_item.id}")
        [document] = resp.get_json()["documents"]
        return document["from_colleague"]

    def test_who_counts_as_a_colleague(self):
        db.User.update(email="kollega@example.com").where(db.User.id == self.helper.id).execute()
        mail = {"sender_user": None, "sender_address": "Kollega@example.com"}
        for name, sender, expected in (
            ("a member", {"sender_user": self.owner}, False),
            ("a colleague's upload for another's herd", {"sender_user": self.helper}, False),
            ("a colleague's mail", {**mail, "sender_authenticated": True}, True),
            ("an unconfirmed From", {**mail, "sender_authenticated": False}, False),
            ("another address", {**mail, "sender_address": "medlem@example.com"}, False),
        ):
            with self.subTest(name):
                self.assertIs(self.sends(**{"sender_authenticated": None, **sender}), expected)

    def test_a_photo_a_member_replies_with_is_the_members(self):
        db.InboxItem.update(sender_user=self.helper).where(db.InboxItem.id == self.queue_item.id).execute()
        db.InboxEvent.delete().where(db.InboxEvent.item == self.queue_item.id).execute()
        detail = {"documents": [self.document.id], "colleague": False}
        db.InboxEvent.create(item=self.queue_item, kind="svar", detail=detail)
        self.assertEqual(from_colleague(self.reload(self.queue_item)), set())

    def test_an_upload_counts_only_for_the_colleagues_own_herd(self):
        item = self.item(sender=self.helper)  # for a member's herd
        self.assertFalse(sender_works_queue(item))
        self.helper.add_role("owner", self.herds[0].id)  # hers, when it comes in
        item = self.item(sender=self.helper)
        self.assertTrue(sender_works_queue(item))
        for name, herd in (("moved to another herd", self.herds[1]), ("no herd", None)):
            with self.subTest(name):
                db.InboxItem.update(herd=herd).where(db.InboxItem.id == item.id).execute()
                self.assertFalse(sender_works_queue(self.reload(item)))
        db.InboxItem.update(herd=self.herds[0]).where(db.InboxItem.id == item.id).execute()  # chosen later
        self.assertTrue(sender_works_queue(self.reload(item)))

    def test_a_herd_of_the_same_code_in_the_other_genebank_is_not_the_colleagues(self):
        twin = db.Herd.create(genebank=self.genebanks[1], herd=self.herds[0].herd, herd_name="Tvilling")
        self.helper.add_role("owner", twin.id)
        self.assertFalse(sender_works_queue(self.item(sender=self.helper)))

    def test_it_is_judged_when_the_item_comes_in(self):
        self.helper.add_role("owner", self.herds[0].id)
        item = self.item(sender=self.helper)
        db.InboxItem.update(sender_user=None).where(db.InboxItem.id == item.id).execute()  # as a forgotten address
        self.assertTrue(sender_works_queue(self.reload(item)))

    def test_a_purchase_announced_in_the_report_is_one(self):
        self.helper.add_role("owner", self.herds[0].id)
        item = self.item(sender=self.helper)
        db.InboxItem.update(ref_data={"number": NUMBER, "from_herd": "G9001", "date": "2026-01-01"}).where(
            db.InboxItem.id == item.id
        ).execute()
        self.assertFalse(sender_works_queue(self.reload(item)))
