#!/usr/bin/env python3
"""
Tests for "nytt konto" in the status view (spec 5.1, 5.14): a main member's account made with a code to the matrikel's
e-mail is flagged for the round. It is undone in the matrikel (#922). Synthetic herds,
members and addresses only.

isort:skip_file
"""

import utils.arsrapport as arsrapport
import utils.database as db
from utils.matrikel import link_member_user, unlink_member_user

from tests.test_member_changes import DetailsTest


class TestNewAccount(DetailsTest):
    def make_link(self):
        user = self.user("sjalv")
        link_member_user(self.member.id, user.id, actor=user, mode="matrikel_epost")
        linked = db.MatrikelAudit.select().where(db.MatrikelAudit.action == "person_user_linked")
        return user, linked.order_by(db.MatrikelAudit.id.desc()).get()

    def flag(self):
        view = arsrapport.status_view(self.round_, self.gotland.id)
        return next(row["flags"]["nytt_konto"] for row in view["rows"] if row["herd"] == "G9001")

    def test_a_self_made_link_is_flagged_until_someone_else_links(self):  # 5.1
        self.assertIsNone(self.flag())
        user, audit = self.make_link()
        self.assertEqual(self.flag(), audit.id)
        unlink_member_user(self.member.id, actor=self.admin)  # in the matrikel
        self.assertIsNone(self.flag())
        link_member_user(self.member.id, user.id, actor=self.admin, mode="admin", confirmed_herd_ids=[self.h.id])
        self.assertIsNone(self.flag())  # an admin's link is no "nytt konto"

    def test_a_family_members_own_account_is_not_flagged(self):
        family = db.Member.create(
            first_name="Familj",
            last_name="Medlem",
            membership=self.membership(),
            role="familjemedlem",
            email="familj@example.invalid",
        )
        user = self.user("familj")
        link_member_user(family.id, user.id, actor=user, mode="matrikel_epost")
        self.assertIsNone(self.flag())

    def test_the_status_view_unlinks_no_more(self):  # #922: a call from before is refused
        _, audit = self.make_link()
        self.login("man")
        response = self.api("POST", f"/besattning/G9001/2025/kontokoppling/{audit.id}/hav")
        self.assertIn(response.status_code, (404, 405))
        self.assertIsNotNone(db.Member.get_by_id(self.member.id).user_id)
