"""#368: the sex on a certificate is the breeder's to change; a buyer asks the genebank's manager."""

import io
import uuid
from unittest import mock

import utils.data_access as da
import utils.database as db
import utils.inbox as inbox
import utils.inbox_gmail as inbox_gmail
import utils.inbox_purge as inbox_purge
import utils.mail as mail
import utils.settings as settings
import utils.sex_request as sex_request
from PIL import Image

from tests.test_endpoints import APP, FlaskTest
from tests.test_inbox_gmail import message


class TestSexRequest(FlaskTest):
    def setUp(self):
        super().setUp()
        self.rabbit = self.individuals[3]  # G1-2112 in the owner's herd, no litter of its own
        # Bought from G2: its owner is not its breeder, so the sex on its certificate changes by a request.
        db.Individual.update(certificate="T-368", sex="female", origin_herd=self.herds[1]).where(
            db.Individual.id == self.rabbit.id
        ).execute()
        db.User.update(email="owner@example.com").where(db.User.id == self.owner.id).execute()
        self.owner = db.User.get_by_id(self.owner.id)
        self.url = f"/api/v2/individual/{self.rabbit.number}/kon"
        patch = mock.patch.object(settings.mail, "link_secret", "test-secret-682")  # our mails' Message-ID
        patch.start()
        self.addCleanup(patch.stop)

    def login(self, user):
        self.app.get("/api/logout")
        response = self.app.post("/api/login", json={"username": user.email, "password": "pass"})
        self.assertEqual(response.status_code, 200)

    def ask(self, sex="male", user=None):
        self.login(user or self.owner)
        return self.app.post(self.url, json={"id": self.rabbit.id, "sex": sex})

    def decide(self, item_id, user=None, **body):
        self.login(user or self.manager)
        return self.app.post(f"{self.url}/{item_id}", json=body)

    def sex(self):
        return db.Individual.get_by_id(self.rabbit.id).sex

    def mailed(self, item_id):
        """The one decision mail to the owner: its subject, and its text for a rejection (else None)."""
        (row,) = db.MailMessage.select().where(
            (db.MailMessage.kind == "inlasning.kon") & (db.MailMessage.ref_id == item_id)
        )
        self.assertEqual((row.recipient_kind, row.recipient_id), ("user", self.owner.id))
        subject, text = mail.render(row.kind, mail.MAIL_KINDS[row.kind].build(row.params))
        return subject, None if "Skäl" not in text else text

    def test_the_owner_asks_and_the_manager_hears(self):
        response = self.ask()
        self.assertEqual(response.status_code, 201, response.get_json())
        item = db.InboxItem.get_by_id(response.get_json()["item_id"])
        self.assertEqual(
            (item.kind, item.state, item.ref_type, item.ref_id, item.ref_data, item.sender_user_id),
            ("kontroll", "ny", "kon", self.rabbit.id, {"before": "female", "after": "male"}, self.owner.id),
        )
        self.assertEqual(self.sex(), "female")  # nothing changes before the decision
        told = db.Notice.select().where(db.Notice.item == item.id, db.Notice.kind == "ny_post")
        self.assertEqual({n.user_id for n in told}, {self.manager.id})  # admins hear of items without a genebank

    def test_requests_refused(self):
        self.assertEqual(self.ask().status_code, 201)
        cases = [
            ("a second request", self.ask("male"), 409, sex_request.WAITING),
            ("a sex that is not hona or hane", self.ask("unknown"), 400, None),
            ("the manager, who changes it directly", self.ask(user=self.manager), 409, None),
            ("someone who may not edit the rabbit", self.ask(user=self.viewer), 403, None),
        ]
        for name, response, status, detail in cases:
            with self.subTest(name):
                self.assertEqual(response.status_code, status, response.get_json())
                if detail:
                    self.assertEqual(response.get_json()["detail"], detail)
        self.assertEqual(db.InboxItem.select().where(db.InboxItem.ref_type == "kon").count(), 1)

    def test_requests_refused_on_the_rabbit_itself(self):
        mother = self.individuals[0]  # G1-2111: paper certificate, mother of a litter, here bought from G2
        db.Individual.update(sex="female", origin_herd=self.herds[1]).where(db.Individual.id == mother.id).execute()
        self.login(self.owner)
        cases = [
            ("the same sex", self.app.post(self.url, json={"id": self.rabbit.id, "sex": "female"}), sex_request.SAME),
            (
                "a litter's mother",
                self.app.post(f"/api/v2/individual/{mother.number}/kon", json={"id": mother.id, "sex": "male"}),
                sex_request.PARENT_KEEPS_SEX,
            ),
            (
                "another rabbit's id",
                self.app.post(self.url, json={"id": mother.id, "sex": "male"}),
                "Numret hör nu till en annan kanin. Ingenting sparades.",
            ),
        ]
        db.Individual.update(certificate=None).where(db.Individual.id == self.individuals[3].id).execute()
        cases.append(("no certificate", self.app.post(self.url, json={"id": self.rabbit.id, "sex": "male"}), None))
        for name, response, detail in cases:
            with self.subTest(name):
                self.assertEqual(response.status_code, 409, response.get_json())
                if detail:
                    self.assertEqual(response.get_json()["detail"], detail)
        self.assertFalse(db.InboxItem.select().where(db.InboxItem.ref_type == "kon").exists())

    def test_the_rabbit_shows_the_open_request(self):
        item_id = self.ask().get_json()["item_id"]
        for user, editor, sender in ((self.owner, False, None), (self.manager, True, "man")):
            with self.subTest(user=user.email):
                self.login(user)
                shown = self.app.get(f"/api/v2/individual/{self.rabbit.number}").get_json()
                self.assertEqual((shown["sex_editor"], shown["sex_by_request"]), (editor, not editor))
                self.assertFalse(shown["can_issue_certificate"])  # the breeder in G2 updates the certificate (#141)
                request = shown["sex_request"]
                self.assertEqual((request["item_id"], request["before"], request["after"]), (item_id, "female", "male"))
                self.assertEqual(request["sender"] is None, sender is None)

    def test_approved(self):
        item_id = self.ask().get_json()["item_id"]
        self.assertEqual(self.decide(item_id, user=self.owner, approve=True).status_code, 403)
        response = self.decide(item_id, approve=True)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self.sex(), "male")
        item = db.InboxItem.get_by_id(item_id)
        self.assertEqual(item.state, "klar")
        logged = db.IndividualCommand.select().where(db.IndividualCommand.individual == self.rabbit.id).get()
        self.assertEqual(
            (logged.command, logged.actor_id, logged.before, logged.after),
            ("ChangeSex", self.manager.id, {"sex": "female"}, {"sex": "male"}),
        )
        told = db.Notice.select().where(db.Notice.item == item_id, db.Notice.kind == "klar").get()
        self.assertEqual(told.user_id, self.owner.id)
        self.assertEqual(
            self.mailed(item_id), (f"{self.rabbit.number} är nu hane i Stamboken (ärende {item_id})", None)
        )
        self.assertEqual(self.decide(item_id, approve=True).get_json()["detail"], sex_request.DECIDED)
        self.login(self.owner)
        [row] = self.app.get("/api/v2/inkorg/mina-inskick").get_json()["items"]
        self.assertEqual(row["individuals"], [self.rabbit.number])
        self.assertEqual(
            row["sex_change"],
            {"before": "female", "after": "male", "number": self.rabbit.number, "decision": "godkand", "reason": None},
        )

    def test_who_decides(self):
        """Only the rabbit's genebank's manager or an admin, and only on the rabbit's own page (Opus r2)."""
        helper = da.register_user("hjalpare", "pass")
        helper.add_role("helper", self.genebanks[0].id)
        elsewhere = da.register_user("annan", "pass")
        elsewhere.add_role("manager", self.genebanks[1].id)
        item_id = self.ask().get_json()["item_id"]
        for user in (helper, elsewhere, self.viewer, self.owner):
            with self.subTest(user=user.email):
                # 404 for one who may not read the rabbit, as the other individual routes answer
                self.assertIn(self.decide(item_id, user=user, approve=True).status_code, (403, 404))
        other = self.individuals[0].number
        self.login(self.admin)
        response = self.app.post(f"/api/v2/individual/{other}/kon/{item_id}", json={"approve": True})
        self.assertEqual(response.status_code, 404, response.get_json())
        self.assertEqual((db.InboxItem.get_by_id(item_id).state, self.sex()), ("ny", "female"))
        self.assertEqual(self.decide(item_id, user=self.admin, approve=True).status_code, 200)
        self.assertEqual(self.sex(), "male")

    def test_rejected_with_a_reason(self):
        item_id = self.ask().get_json()["item_id"]
        for reason in (None, "  ", "x" * (sex_request.REASON_MAX + 1)):
            with self.subTest(reason=reason):
                self.assertEqual(self.decide(item_id, approve=False, reason=reason).status_code, 400)
        response = self.decide(item_id, approve=False, reason="Kaninen är en hona.")
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self.sex(), "female")
        item = db.InboxItem.get_by_id(item_id)
        self.assertEqual(item.state, "klar")
        self.assertEqual(
            inbox.sex_change(item),
            {
                "before": "female",
                "after": "male",
                "number": self.rabbit.number,
                "decision": "avslagen",
                "reason": "Kaninen är en hona.",
            },
        )
        logged = db.IndividualCommand.select().where(db.IndividualCommand.individual == self.rabbit.id)
        self.assertFalse(logged.exists())
        subject, text = self.mailed(item_id)
        self.assertEqual(subject, f"Könet på {self.rabbit.number} ändras inte (ärende {item_id})")
        self.assertIn("Skäl: Kaninen är en hona.", text)

    def test_approval_after_a_direct_change(self):
        """The manager changed it directly meanwhile (Opus r1): an approval closes the request, writing nothing."""
        item_id = self.ask().get_json()["item_id"]
        self.login(self.manager)
        response = self.app.patch(f"/api/individual/{self.rabbit.number}", json={"sex": "male"})
        self.assertEqual(response.status_code, 200, response.get_json())
        logged = db.IndividualCommand.select().where(db.IndividualCommand.individual == self.rabbit.id)
        self.assertEqual(logged.count(), 1)
        response = self.decide(item_id, approve=True)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual((self.sex(), logged.count()), ("male", 1))
        self.assertEqual(inbox.sex_change(db.InboxItem.get_by_id(item_id))["decision"], "godkand")

    def test_approval_refused_once_a_litter_names_it_a_mother(self):
        """A litter registered after the request: the approval asks the parent rule again, under the lock."""
        item_id = self.ask().get_json()["item_id"]
        db.Breeding.create(breeding_herd_id=self.herds[0], mother=self.rabbit.id, litter_size=1)
        response = self.decide(item_id, approve=True)
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sex_request.PARENT_KEEPS_SEX))
        self.assertEqual((db.InboxItem.get_by_id(item_id).state, self.sex()), ("ny", "female"))

    def test_approval_refused_once_the_sex_is_another(self):
        item_id = self.ask().get_json()["item_id"]
        db.Individual.update(sex="eunuch").where(db.Individual.id == self.rabbit.id).execute()  # as the old app may
        response = self.decide(item_id, approve=True)
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, sex_request.CHANGED))
        self.assertEqual((db.InboxItem.get_by_id(item_id).state, self.sex()), ("ny", "eunuch"))

    def test_the_old_app_follows_the_rule(self):
        """ChangeSex's rows hold the rule (ADR-0015), so the old app's PATCH /api/individual cannot go round it."""
        body = {"id": self.rabbit.id, "number": self.rabbit.number, "herd": "G1", "sex": "male"}
        self.login(self.owner)
        response = self.app.patch("/api/individual", json=body)
        self.assertNotEqual((response.get_json() or {}).get("status"), "success", response.get_json())
        self.assertEqual(self.sex(), "female")
        self.login(self.manager)
        response = self.app.patch("/api/individual", json=body)
        self.assertEqual(response.get_json().get("status"), "success", response.get_json())
        self.assertEqual(self.sex(), "male")

    def test_only_the_manager_or_admin_changes_it_directly(self):
        url = f"/api/individual/{self.rabbit.number}"
        self.login(self.owner)
        self.assertEqual(self.app.patch(url, json={"sex": "male"}).status_code, 409)
        self.assertEqual(self.sex(), "female")
        for user, sex in ((self.manager, "male"), (self.admin, "female")):
            with self.subTest(user=user.email):
                self.login(user)
                response = self.app.patch(url, json={"sex": sex})
                self.assertEqual(response.status_code, 200, response.get_json())
                self.assertEqual(self.sex(), sex)

    def test_a_current_certificate_without_its_number_still_counts(self):
        """migrate_37_to_38 left current PDF rows whose number was lost: the buyer still asks, as with a number."""
        db.Individual.update(certificate=None).where(db.Individual.id == self.rabbit.id).execute()
        db.DigitalCertificateV2.create(individual=self.rabbit, issued_by=self.admin, file_path="x.pdf", checksum="0")
        self.login(self.owner)
        self.assertTrue(self.app.get(f"/api/v2/individual/{self.rabbit.number}").get_json()["sex_by_request"])
        self.assertEqual(self.app.patch(f"/api/individual/{self.rabbit.number}", json={"sex": "male"}).status_code, 409)
        self.assertEqual(self.sex(), "female")
        self.assertEqual(self.ask().status_code, 201)

    def test_the_breeder_changes_it_directly(self):
        """#368 (Jonas 2026-12-04): in its origin herd the sex is the breeder's to correct, certificate or not."""
        db.Individual.update(origin_herd=self.herds[0]).where(db.Individual.id == self.rabbit.id).execute()
        self.login(self.owner)
        shown = self.app.get(f"/api/v2/individual/{self.rabbit.number}").get_json()
        self.assertEqual(
            (shown["sex_editor"], shown["sex_by_request"], shown["can_issue_certificate"]), (False, False, True)
        )
        response = self.app.patch(f"/api/individual/{self.rabbit.number}", json={"sex": "male"})
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self.sex(), "male")
        body = {"id": self.rabbit.id, "number": self.rabbit.number, "herd": "G1", "sex": "female"}
        self.assertEqual(self.app.patch("/api/individual", json=body).get_json().get("status"), "success")
        self.assertEqual(self.sex(), "female")
        response = self.ask()
        self.assertEqual(
            (response.status_code, response.get_json()["detail"]),
            (409, "Ändra könet under Ändra uppgifter på kaninens sida."),
        )

    def test_the_queue_neither_closes_nor_reopens_it(self):
        """Only the decision closes a request (Codex r1): the queue's …/lage would hide it or a second one."""
        item_id = self.ask().get_json()["item_id"]
        for user, state in ((self.manager, "klar"), (self.manager, "skrap"), (self.admin, "dubblett")):
            with self.subTest(state=state), self.assertRaises(inbox.InboxError) as refused:
                inbox.change_state(db.InboxItem.get_by_id(item_id), user, state, duplicate_of=item_id)
            self.assertEqual(refused.exception.status, 409)
        for give in (
            lambda item: inbox.take(item, self.manager, over=False),
            lambda item: inbox.assign(item, self.manager, self.manager),
        ):
            with self.assertRaises(inbox.InboxError) as refused:
                give(db.InboxItem.get_by_id(item_id))
            self.assertEqual(refused.exception.status, 409)
        self.assertNotIn(item_id, [i.id for i in inbox.herd_items(self.rabbit.current_herd, self.manager)])
        # one given to a handler before this (Codex r3): nothing to ask either
        db.InboxItem.update(state="tagen", assigned_to=self.manager.id).where(db.InboxItem.id == item_id).execute()
        item = db.InboxItem.get_by_id(item_id)
        with self.assertRaises(inbox.InboxError) as refused:  # its answer would become another item (Codex r2)
            inbox_gmail.ask_breeder(item, self.manager, "Är det en hane?")
        self.assertEqual(refused.exception.detail, "Ärendet om kön avgörs med Godkänn eller Avslå.")
        self.assertEqual(db.InboxItem.get_by_id(item_id).state, "tagen")
        self.assertEqual(self.decide(item_id, approve=False, reason="Nej.").status_code, 200)
        with self.assertRaises(inbox.InboxError) as refused:
            inbox.change_state(db.InboxItem.get_by_id(item_id), self.manager, "tagen")
        self.assertEqual(refused.exception.status, 409)
        self.assertEqual(db.InboxItem.get_by_id(item_id).state, "klar")

    def test_a_decided_request_goes_13_months_after_it_closed(self):
        decided = self.ask().get_json()["item_id"]
        self.decide(decided, approve=False, reason="Kaninen är en hona.")
        now = db.InboxItem.get_by_id(decided).closed_at + inbox.months(inbox_purge.MESSAGE_MONTHS)
        self.assertEqual(inbox_purge.purge_messages(now), 0)  # not yet
        waiting = self.ask().get_json()["item_id"]
        self.assertEqual(inbox_purge.purge_messages(now + inbox.months(1)), 1)
        self.assertIsNone(db.InboxItem.get_or_none(db.InboxItem.id == decided))
        self.assertIsNotNone(db.InboxItem.get_or_none(db.InboxItem.id == waiting))

    def test_a_herd_code_of_the_other_genebank_gives_no_right(self):
        """A herd code is unique only within its genebank (Codex r3): the right is the herd's, by id."""
        twin = db.Herd.create(genebank=self.genebanks[1], herd=self.rabbit.current_herd.herd, herd_name="Tvilling")
        user = da.register_user("tvilling", "pass")
        user.add_role("owner", twin.id)
        user.add_role("viewer", self.genebanks[0].id)  # may read the rabbit
        self.assertEqual(self.ask().status_code, 201)
        self.login(user)
        self.assertIsNone(self.app.get(f"/api/v2/individual/{self.rabbit.number}").get_json()["sex_request"])
        response = self.ask(user=user)
        self.assertEqual(response.status_code, 403, response.get_json())

    def test_a_parent_keeps_a_known_sex_also_blank(self):
        """The old app can send "": a parent may not lose its sex, which would let a litter name it otherwise."""
        mother = self.individuals[0]  # G1-2111, mother of a litter
        db.Individual.update(sex="female").where(db.Individual.id == mother.id).execute()
        body = {"id": mother.id, "number": mother.number, "herd": "G1", "sex": ""}
        self.login(self.manager)
        response = self.app.patch("/api/individual", json=body)
        self.assertNotEqual(response.get_json().get("status"), "success", response.get_json())
        self.assertEqual(db.Individual.get_by_id(mother.id).sex, "female")
        db.Individual.update(sex=None).where(db.Individual.id == mother.id).execute()
        response = self.app.patch("/api/individual", json=body)  # "" for a null is no change
        self.assertEqual(response.get_json().get("status"), "success", response.get_json())

    def test_the_audit_log_leaves_the_sex_alone(self):
        """Its undo and restore write columns directly: the sex goes through EditDescription's rules (Codex r4)."""
        row = db.DATABASE.execute_sql(
            "SELECT row_to_json(t) FROM individual t WHERE individual_id = %s", (self.rabbit.id,)
        ).fetchone()[0]
        entry = db.AuditLog.create(
            table_name="individual",
            record_id=str(self.rabbit.id),
            operation="UPDATE",
            old_data={**row, "sex": "male"},
            new_data=row,
            changed_fields=["sex"],
        )
        for result, status in (
            (da.revert_audit_entry(entry.id, fields=["sex"], is_admin=True), 409),
            (da.restore_record("individual", self.rabbit.id, entry.id, is_admin=True), 200),
        ):
            self.assertEqual(result[1], status)
            self.assertIn("sex", result[0]["message"])
        self.assertEqual(self.sex(), "female")

    def test_a_blank_for_a_null_is_no_change_of_the_request(self):
        """The old app sends "" for a null (Codex r4): the request made against a null is still approved."""
        db.Individual.update(sex=None).where(db.Individual.id == self.rabbit.id).execute()
        item_id = self.ask("male").get_json()["item_id"]
        db.Individual.update(sex="").where(db.Individual.id == self.rabbit.id).execute()
        response = self.decide(item_id, approve=True)
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(self.sex(), "male")

    def test_a_number_or_false_is_a_change_of_sex(self):
        """The old API types nothing: only "" stands for a null, never 0 or false (Codex r5)."""
        db.Individual.update(sex=None).where(db.Individual.id == self.rabbit.id).execute()
        self.login(self.owner)
        for value in (0, False):
            with self.subTest(value=value):
                body = {"id": self.rabbit.id, "number": self.rabbit.number, "herd": "G1", "sex": value}
                response = self.app.patch("/api/individual", json=body)
                self.assertNotEqual(response.get_json().get("status"), "success", response.get_json())
                self.assertIsNone(self.sex())

    def test_the_audit_log_restores_no_parent_of_the_wrong_sex(self):
        """A litter's mother taken out, her sex approved to hane: undo and restore may not make her its mother."""
        litter = db.Breeding.create(breeding_herd_id=self.herds[0], litter_size=1)
        row = db.DATABASE.execute_sql(
            "SELECT row_to_json(t) FROM breeding t WHERE breeding_id = %s", (litter.id,)
        ).fetchone()[0]
        entry = db.AuditLog.create(
            table_name="breeding",
            record_id=str(litter.id),
            operation="UPDATE",
            old_data={**row, "mother_id": self.rabbit.id},
            new_data=row,
            changed_fields=["mother_id"],
        )
        db.Individual.update(sex="male").where(db.Individual.id == self.rabbit.id).execute()
        refused = ({"status": "error", "message": "Fel kön för föräldraroll"}, 409)
        self.assertEqual(da.revert_audit_entry(entry.id, fields=["mother_id"], is_admin=True), refused)
        self.assertEqual(da.restore_record("breeding", litter.id, entry.id, is_admin=True), refused)
        self.assertIsNone(db.Breeding.get_by_id(litter.id).mother_id)

    def test_the_audit_log_swaps_no_parents_into_the_wrong_roles(self):
        """A restore that swaps the stored parents, or names one twice, is checked too (Opus r6)."""
        father = db.Individual.create(origin_herd=self.herds[1], number="G2-1811", sex="male")
        litter = db.Breeding.create(
            breeding_herd_id=self.herds[0], litter_size=1, mother_id=self.rabbit.id, father_id=father.id
        )
        row = db.DATABASE.execute_sql(
            "SELECT row_to_json(t) FROM breeding t WHERE breeding_id = %s", (litter.id,)
        ).fetchone()[0]
        for old, refusal in (
            ({"mother_id": father.id, "father_id": self.rabbit.id}, "Fel kön för föräldraroll"),
            ({"mother_id": father.id}, "Samma individ kan inte vara både mor och far"),
        ):
            with self.subTest(old=old):
                entry = db.AuditLog.create(
                    table_name="breeding",
                    record_id=str(litter.id),
                    operation="UPDATE",
                    old_data={**row, **old},
                    new_data=row,
                    changed_fields=list(old),
                )
                refused = ({"status": "error", "message": refusal}, 409)
                self.assertEqual(da.revert_audit_entry(entry.id, fields=list(old), is_admin=True), refused)
                self.assertEqual(da.restore_record("breeding", litter.id, entry.id, is_admin=True), refused)
                stored = db.Breeding.get_by_id(litter.id)
                self.assertEqual((stored.mother_id, stored.father_id), (self.rabbit.id, father.id))

    # #682: the request is read, asked about and decided in its item

    def ask_why(self, reason, sex="male"):
        self.login(self.owner)
        return self.app.post(self.url, json={"id": self.rabbit.id, "sex": sex, "reason": reason})

    def shown(self, item_id, user=None):
        self.login(user or self.manager)
        response = self.app.get(f"/api/v2/inkorg/{item_id}")
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def mails(self, kind):
        return list(db.MailMessage.select().where(db.MailMessage.kind == kind).order_by(db.MailMessage.id))

    def question(self, item_id, user=None, route="svara"):
        self.login(user or self.manager)
        return self.app.post(f"/api/v2/inkorg/{item_id}/{route}", json={"text": "Hur vet du det?", "herd": "G1"})

    def test_the_reason_stays_in_the_item_only(self):
        for reason in ("x" * (sex_request.REASON_MAX + 1), 5):
            with self.subTest(reason=reason):
                self.assertEqual(self.ask_why(reason).status_code, 400)
        item_id = self.ask_why("  Hon har byggt bo.  ").get_json()["item_id"]
        item = db.InboxItem.get_by_id(item_id)
        self.assertEqual((item.message, item.ref_data), ("Hon har byggt bo.", {"before": "female", "after": "male"}))
        for row in db.MailMessage.select():
            self.assertNotIn("byggt bo", str(row.params))
        self.assertEqual(self.shown(item_id)["message"], "Hon har byggt bo.")

    def test_one_receipt_also_when_pressed_twice(self):
        item_id = self.ask_why("Hon har byggt bo.").get_json()["item_id"]
        self.assertEqual(self.ask_why("Hon har byggt bo.").status_code, 409)
        (row,) = self.mails("inlasning.kvitto")
        self.assertEqual((row.recipient_kind, row.recipient_id, row.ref_id), ("user", self.owner.id, item_id))
        subject, text = mail.render(row.kind, mail.MAIL_KINDS[row.kind].build(row.params))
        number = self.rabbit.number
        self.assertEqual(subject, f"Vi har fått din begäran om kön på {number} (ärende {item_id})")
        self.assertIn(f"{number} från hona till hane. Genbanksansvarig avgör den. Könet är inte ändrat än.", text)
        self.assertNotIn("byggt bo", text)

    def test_the_receipt_of_a_rabbit_without_a_name(self):
        db.Individual.update(name=None).where(db.Individual.id == self.rabbit.id).execute()
        self.assertEqual(self.ask().status_code, 201)
        (row,) = self.mails("inlasning.kvitto")
        _, text = mail.render(row.kind, mail.MAIL_KINDS[row.kind].build(row.params))
        self.assertIn(f"ändra kön på {self.rabbit.number} från hona", text)

    def test_no_receipt_without_an_address_or_with_mail_off(self):
        for name, off in (("no address", True), ("mail off", False)):
            with self.subTest(name):
                db.InboxItem.delete().where(db.InboxItem.ref_type == "kon").execute()
                if off:
                    db.User.update(email="inte-en-adress").where(db.User.id == self.owner.id).execute()
                    owner = db.User.get_by_id(self.owner.id)
                    self.assertEqual(sex_request.request_sex(owner, self.rabbit.id, "male").sender_user_id, owner.id)
                    db.User.update(email=self.owner.email).where(db.User.id == self.owner.id).execute()
                else:
                    inbox.set_mail_enabled(self.owner, False)
                    self.assertEqual(self.ask().status_code, 201)
                self.assertEqual(self.mails("inlasning.kvitto"), [])

    def test_the_list_and_the_item_say_what_was_asked(self):
        item_id = self.ask().get_json()["item_id"]
        asked = {"before": "female", "after": "male", "number": self.rabbit.number}
        self.login(self.manager)
        rows = self.app.get("/api/v2/inkorg").get_json()["items"]
        self.assertEqual([r["sex_change"] for r in rows if r["id"] == item_id], [asked])
        helper = da.register_user("hjalpare", "pass")
        helper.add_role("helper", self.genebanks[0].id)
        for user, may in ((self.manager, True), (self.admin, True), (helper, False)):
            with self.subTest(user=user.email):
                case = self.shown(item_id, user)["sex_change"]
                self.assertEqual((case["may_decide"], case["moved_to"], case["name"]), (may, None, self.rabbit.name))

    def test_a_rabbit_sold_meanwhile_says_where_it_is(self):
        item_id = self.ask().get_json()["item_id"]
        db.HerdTracking.create(
            herd=self.herds[1],
            individual=self.rabbit,
            herd_tracking_date="2030-01-01",
            kind="TRANSFER",
            operation_id=uuid.uuid4(),
        )
        case = self.shown(item_id)["sex_change"]
        self.assertEqual(case["moved_to"], self.herds[1].herd)
        self.assertTrue(case["may_decide"])

    def test_the_decider_asks_and_the_answer_comes_to_the_item(self):
        item_id = self.ask().get_json()["item_id"]
        for route in ("fraga-besattning", "fraga-genbanksansvarig"):
            with self.subTest(route):
                self.assertEqual(self.question(item_id, route=route).status_code, 409)
        self.assertIn(self.question(item_id, user=self.owner).status_code, (403, 404))
        response = self.question(item_id)
        self.assertEqual(response.status_code, 200, response.get_json())
        item = db.InboxItem.get_by_id(item_id)
        self.assertEqual((item.state, item.assigned_to_id), ("ny", None))  # still to decide, by anyone who may
        (asked,) = self.mails("inlasning.fraga")
        self.assertEqual((asked.recipient_kind, asked.recipient_id), ("user", self.owner.id))
        photo = io.BytesIO()
        Image.new("RGB", (1200, 1200), "white").save(photo, "JPEG")
        reply = message(
            sender=f"<{self.owner.email}>",
            auth=f"spf=pass smtp.mailfrom={self.owner.email}",
            body="Hon fick ungar.",
            files=[("foto.jpg", "image/jpeg", photo.getvalue())],
            In_Reply_To=mail.message_id(asked.id),
        )
        with APP.app_context():
            inbox_gmail.read_message("svar-682", reply.as_bytes())
        shown = self.shown(item_id)
        (answer,) = [e for e in shown["events"] if e["kind"] == "svar"]
        self.assertEqual(answer["detail"]["text"], "Hon fick ungar.")
        self.assertEqual((shown["documents"], shown["has_skipped"]), ([], True))  # no document: nothing purges it
        self.assertEqual(self.decide(item_id, approve=True).status_code, 200)
        self.assertEqual(self.question(item_id).get_json()["detail"], sex_request.DECIDED)

    def test_the_sender_may_comment_in_mina_inskick(self):
        item_id = self.ask().get_json()["item_id"]
        self.login(self.owner)
        response = self.app.post(f"/api/v2/inkorg/mina-inskick/{item_id}/kommentar", json={"text": "Hon fick ungar."})
        self.assertLess(response.status_code, 300, response.get_json())
        self.assertIn("svar", [e["kind"] for e in self.shown(item_id)["events"]])

    def test_the_free_text_goes_12_months_after_it_closed(self):
        item_id = self.ask_why("Hon har byggt bo.").get_json()["item_id"]
        self.question(item_id)
        item = db.InboxItem.get_by_id(item_id)
        self.assertEqual(inbox_purge.purge_sex_reasons(item.received_at + inbox.months(24)), 0)  # open: kept
        self.decide(item_id, approve=False, reason="Kaninen är en hona.")
        closed = db.InboxItem.get_by_id(item_id).closed_at
        self.assertEqual(inbox_purge.purge_sex_reasons(closed + inbox.months(11)), 0)
        self.assertGreater(inbox_purge.purge_sex_reasons(closed + inbox.months(12.1)), 0)
        self.assertIsNone(db.InboxItem.get_by_id(item_id).message)
        texts = [e.detail for e in db.InboxEvent.select().where(db.InboxEvent.item == item_id) if e.detail]
        self.assertFalse([d for d in texts if "text" in d or "reason" in d])
        quoting = [*self.mails("inlasning.kon"), *self.mails("inlasning.fraga")]
        self.assertEqual([row.trash_sent_copy for row in quoting], [True, True])
        db.MailMessage.update(trash_sent_copy=False).execute()
        self.assertEqual(inbox_purge.purge_sex_reasons(closed + inbox.months(13)), 0)  # once: nothing marked again
        self.assertFalse(db.MailMessage.select().where(db.MailMessage.trash_sent_copy).exists())

    def test_a_late_receipt_or_question_is_not_sent_after_the_decision(self):
        item_id = self.ask().get_json()["item_id"]
        self.question(item_id)
        self.decide(item_id, approve=True)
        for kind in ("inlasning.kvitto", "inlasning.fraga"):
            with self.subTest(kind):
                (row,) = self.mails(kind)
                self.assertIsNone(mail.MAIL_KINDS[kind].build(row.params))

    def test_the_other_genebanks_queue_does_not_follow_the_rabbit(self):
        item_id = self.ask().get_json()["item_id"]
        helper = da.register_user("mellerud", "pass")
        helper.add_role("helper", self.genebanks[1].id)
        case = inbox.item_detail(db.InboxItem.get_by_id(item_id), db.User.get_by_id(helper.id))["sex_change"]
        self.assertEqual((case["name"], case["moved_to"], case["may_decide"]), (None, None, False))

    def test_mina_inskick_says_that_an_answer_is_awaited(self):
        item_id = self.ask().get_json()["item_id"]

        def mine():
            self.login(self.owner)
            [row] = self.app.get("/api/v2/inkorg/mina-inskick").get_json()["items"]
            return row["status"], row["waiting_for_you"]

        self.assertEqual(mine(), ("mottaget", False))
        self.question(item_id)
        self.assertEqual(mine(), ("fragat", True))
        (asked,) = self.mails("inlasning.fraga")
        _, text = mail.render(asked.kind, mail.MAIL_KINDS[asked.kind].build(asked.params))
        self.assertIn("Foton sparas inte i det här ärendet: beskriv i stället med ord.", text)
        self.question(item_id)
        first, latest = db.InboxEvent.select().where(db.InboxEvent.kind == "fraga").order_by(db.InboxEvent.id)
        for answered in (first.id, None):  # the older question's mail, and the receipt
            inbox.add_answer(db.InboxItem.get_by_id(item_id), {"text": "Ja.", "question": answered, "uploader": True})
            self.assertEqual(mine(), ("fragat", True))
        self.app.post(f"/api/v2/inkorg/mina-inskick/{item_id}/kommentar", json={"text": "Hon fick ungar."})
        self.assertEqual(mine(), ("mottaget", False))

    def test_an_admin_who_asked_hears_the_answer(self):
        item_id = self.ask().get_json()["item_id"]
        self.question(item_id, user=self.admin)
        inbox.add_answer(db.InboxItem.get_by_id(item_id), {"text": "Ja.", "sender_user": self.owner.id})
        told = db.Notice.select().where(db.Notice.item == item_id, db.Notice.kind == "svar")
        self.assertEqual(sorted(n.user_id for n in told), sorted([self.manager.id, self.admin.id]))
