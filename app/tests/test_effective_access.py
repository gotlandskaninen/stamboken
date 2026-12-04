"""Tests for User.effective_herd_ids() and its consumers (Member Model v2).

Effective herd access is the single derivation of herd-level rights:
(a) grandfathered legacy {"level": "owner", "herd": id} privilege entries,
(b) herds owned by the membership whose ACTIVE person row (end_date IS
    NULL) with role 'huvudmedlem' is linked to the user,
(c) herds of ACTIVE grants (revoked_at IS NULL AND (valid_until IS NULL
    OR valid_until >= today)) held by the user's active person rows.

Pure model tests (no HTTP) — no limiter import needed.
"""

from datetime import date, datetime, timedelta

import utils.data_access as da
import utils.database as db

from tests.database_test import DatabaseTest


class EffectiveAccessTest(DatabaseTest):
    def setUp(self):
        super().setUp()
        # self.membership owns seeded herd G1 (self.herds[0], genebank Gotland).
        self.membership = db.Membership.create(member_number=42)
        self.herds[0].membership = self.membership
        self.herds[0].save()

    def _user(self, email):
        return da.register_user(email, "pass", username=email)

    def _account(self, number="1234-5", name="Bank"):
        """The support account of self.membership, which owns G1 (migration 58)."""
        db.Membership.update(bank_account_number=number, bank_name=name).where(
            db.Membership.id == self.membership.id
        ).execute()

    def _person(self, user=None, role="huvudmedlem", end_date=None, membership=None):
        return db.Member.create(
            first_name="Test",
            last_name="Person",
            genebank=self.genebanks[0],
            membership=membership or self.membership,
            role=role,
            end_date=end_date,
            user=user,
        )


class TestEffectiveHerdIds(EffectiveAccessTest):
    def test_no_access_yields_empty_set_and_none_is_owner(self):
        user = self._user("nobody@example.com")
        self.assertEqual(user.effective_herd_ids(), set())
        self.assertIsNone(user.is_owner)

    def test_legacy_owner_privilege_grandfathered(self):
        user = self._user("legacy@example.com")
        user.add_role("owner", self.herds[1].id)
        self.assertEqual(user.effective_herd_ids(), {self.herds[1].id})
        self.assertEqual(user.is_owner, [self.herds[1].herd])

    def test_main_member_derives_membership_herds(self):
        user = self._user("main@example.com")
        self._person(user=user, role="huvudmedlem")
        self.assertEqual(user.effective_herd_ids(), {self.herds[0].id})
        self.assertEqual(user.is_owner, [self.herds[0].herd])

    def test_inactive_membership_conveys_no_rights(self):
        """An inactive membership must not confer herd access via either the
        main-member branch or the grant branch — and flipping it
        back to active restores both."""
        main_user = self._user("inact-main@example.com")
        self._person(user=main_user, role="huvudmedlem")
        caretaker_user = self._user("inact-skotare@example.com")
        caretaker = self._person(user=caretaker_user, role="skotare")
        db.HerdAccessGrant.create(member=caretaker, herd=self.herds[0], granted_by=self.admin)
        self.assertEqual(main_user.effective_herd_ids(), {self.herds[0].id})
        self.assertEqual(caretaker_user.effective_herd_ids(), {self.herds[0].id})

        self.membership.membership_status = "inactive"
        self.membership.save()
        self.assertEqual(main_user.effective_herd_ids(), set())
        self.assertIsNone(main_user.is_owner)
        self.assertEqual(caretaker_user.effective_herd_ids(), set())

        self.membership.membership_status = "active"
        self.membership.save()
        self.assertEqual(main_user.effective_herd_ids(), {self.herds[0].id})
        self.assertEqual(caretaker_user.effective_herd_ids(), {self.herds[0].id})

    def test_family_member_without_grant_has_no_herd_access(self):
        user = self._user("family@example.com")
        self._person(user=user, role="familjemedlem")
        self.assertEqual(user.effective_herd_ids(), set())
        self.assertIsNone(user.is_owner)

    def test_active_grant_valid_through_today(self):
        user = self._user("skotare@example.com")
        person = self._person(user=user, role="skotare")
        db.HerdAccessGrant.create(
            member=person,
            herd=self.herds[1],
            valid_until=date.today(),  # valid THROUGH the date
            granted_by=self.admin,
        )
        self.assertIn(self.herds[1].id, user.effective_herd_ids())

    def test_null_valid_until_grant_is_active_until_revoked(self):
        user = self._user("familjegrant@example.com")
        person = self._person(user=user, role="familjemedlem")
        db.HerdAccessGrant.create(member=person, herd=self.herds[1], granted_by=self.admin)
        self.assertIn(self.herds[1].id, user.effective_herd_ids())

    def test_expired_grant_stops_authorizing(self):
        user = self._user("expired@example.com")
        person = self._person(user=user, role="skotare")
        db.HerdAccessGrant.create(
            member=person,
            herd=self.herds[1],
            valid_until=date.today() - timedelta(days=1),
            granted_by=self.admin,
        )
        self.assertEqual(user.effective_herd_ids(), set())

    def test_revoked_grant_stops_authorizing(self):
        user = self._user("revoked@example.com")
        person = self._person(user=user, role="skotare")
        db.HerdAccessGrant.create(
            member=person,
            herd=self.herds[1],
            revoked_at=datetime.now(),
            granted_by=self.admin,
        )
        self.assertEqual(user.effective_herd_ids(), set())

    def test_soft_deleted_person_loses_all_derived_access(self):
        user = self._user("gone@example.com")
        person = self._person(user=user, role="huvudmedlem", end_date=date.today())
        db.HerdAccessGrant.create(member=person, herd=self.herds[1], granted_by=self.admin)
        self.assertEqual(user.effective_herd_ids(), set())

    def test_union_of_all_three_sources(self):
        user = self._user("union@example.com")
        user.add_role("owner", self.herds[2].id)  # (a) legacy JSON entry
        person = self._person(user=user, role="huvudmedlem")  # (b) owns herds[0]
        db.HerdAccessGrant.create(member=person, herd=self.herds[1], granted_by=self.admin)  # (c)
        self.assertEqual(
            user.effective_herd_ids(),
            {self.herds[0].id, self.herds[1].id, self.herds[2].id},
        )
        self.assertCountEqual(user.is_owner, [h.herd for h in self.herds])

    def test_is_owner_puts_own_active_herd_first_then_active_then_inactive(self):
        """The first herd is Min besättning's default (#398): not the lowest id."""
        user = self._user("order@example.com")
        for herd, active in zip(self.herds, (False, True, True), strict=False):  # the lowest id is inactive
            herd.is_active = active
            herd.save()
        user.add_role("owner", self.herds[0].id)
        person = self._person(user=user, role="familjemedlem")
        db.HerdAccessGrant.create(member=person, herd=self.herds[1], granted_by=self.admin)  # active, via a grant
        user.add_role("owner", self.herds[2].id)  # active, own
        self.assertEqual(user.is_owner, [self.herds[2].herd, self.herds[1].herd, self.herds[0].herd])
        self.assertEqual(user.inactive_herds, [self.herds[0].herd])


class TestEffectiveAccessConsumers(EffectiveAccessTest):
    def _caretaker_with_grant(self, email, herd):
        """User whose ONLY access is a grant — their membership owns no herds."""
        user = self._user(email)
        caretaker_membership = db.Membership.create(member_number=77)
        person = self._person(user=user, role="skotare", membership=caretaker_membership)
        db.HerdAccessGrant.create(member=person, herd=herd, granted_by=self.admin)
        return user

    def test_filtered_dict_grant_only_caretaker_sees_private_fields(self):
        user = self._caretaker_with_grant("caretaker@example.com", self.herds[0])
        data = self.herds[0].filtered_dict(user)
        self.assertEqual(data.get("name"), "owner1")  # name_privacy="private"

    def test_filtered_dict_other_herds_get_authenticated_level(self):
        user = self._caretaker_with_grant("caretaker2@example.com", self.herds[0])
        data = self.herds[1].filtered_dict(user)
        self.assertEqual(data.get("name"), "owner2")  # name_privacy="authenticated"
        self.assertNotIn("www", data)  # www_privacy="private"

    def test_filtered_dict_viewer_gets_authenticated_level(self):
        """A plain viewer (the default role of every new account) is not 'private'."""
        db.Membership.update(bank_account_number="1234-5").where(db.Membership.id == self.membership.id).execute()
        for herd in self.herds[:2]:  # both in the viewer's genebank
            data = herd.filtered_dict(self.viewer)
            self.assertNotIn("bank_account_number", data)
            self.assertFalse([k for k in data if k.endswith("_privacy")])
        self.assertNotIn("name", self.herds[0].filtered_dict(self.viewer))  # name_privacy="private"
        self.assertEqual(self.herds[0].filtered_dict(self.viewer).get("email"), "o@h1")  # "authenticated"
        self.assertEqual(self.herds[1].filtered_dict(self.viewer).get("name"), "owner2")  # "authenticated"

    def test_bank_fields_never_shown_to_other_members(self):
        """Issue #33: stored 'authenticated'/'public' must not expose the bank details."""
        herd = self.herds[0]
        self._account()
        for level in ("authenticated", "public"):
            herd.bank_account_number_privacy = herd.bank_name_privacy = level
            herd.save()
            for user in (self.viewer, None):
                data = db.Herd.get_by_id(herd.id).filtered_dict(user)
                self.assertNotIn("bank_account_number", data)
                self.assertNotIn("bank_name", data)
            data = db.Herd.get_by_id(herd.id).filtered_dict(self.admin)  # a row as the API reads it, every column
            self.assertEqual(data.get("bank_account_number"), "••45")  # the herd page shows no one the whole account
            self.assertEqual(data.get("bank_name"), "Bank")
            data = db.Herd.get_by_id(herd.id).filtered_dict(self.manager)
            self.assertEqual(data.get("bank_account_number"), "••45")
            self.assertEqual(data.get("bank_name"), "Bank")

    def test_bank_fields_never_shown_to_a_caretaker(self):
        """U2: a grant gives the herd, not the membership's support account."""
        user = self._caretaker_with_grant("bank-caretaker@example.com", self.herds[0])
        self._account()
        self.herds[0].bank_account_number_privacy = self.herds[0].bank_name_privacy = "public"
        self.herds[0].save()
        self.assertNotIn("bank_account_number", self.herds[0].filtered_dict(user))
        self.assertNotIn("bank_name", self.herds[0].filtered_dict(user))

    def test_update_herd_ignores_bank_privacy(self):
        herd = self.herds[0]
        result = da.update_herd(
            {
                "id": herd.id,
                "www": "w",
                "place_shown": {"www": {"value": herd.www, "privacy": herd.www_privacy}},
                "bank_account_number_privacy": "public",
                "bank_name_privacy": "authenticated",
            },
            self.admin.uuid,
        )
        self.assertEqual(result, {"status": "updated"})
        herd = db.Herd.get(herd.id)
        self.assertEqual(herd.bank_account_number_privacy, "private")
        self.assertEqual(herd.bank_name_privacy, "private")

    def test_update_herd_ignores_bank_privacy_as_manager_even_if_stored_value_is_bad(self):
        herd = self.herds[0]
        herd.bank_account_number_privacy = "Public "  # invalid legacy value echoed back by the SPA
        herd.save()
        result = da.update_herd(
            {
                "id": herd.id,
                "www": "w",
                "place_shown": {"www": {"value": herd.www, "privacy": herd.www_privacy}},
                "bank_account_number_privacy": "Public ",
            },
            self.manager.uuid,
        )
        self.assertEqual(result, {"status": "updated"})
        self.assertEqual(db.Herd.get(herd.id).www, "w")

    def test_manager_echoing_the_masked_account_does_not_overwrite_it(self):
        """The legacy SPA PATCHes back what it read: '••45' must not replace the stored account."""
        herd = self.herds[0]
        self._account()
        echoed = db.Herd.get_by_id(herd.id).filtered_dict(self.manager)
        self.assertEqual(echoed["bank_account_number"], "••45")
        echoed.update(id=herd.id, herd_name="Nytt namn")
        self.assertEqual(da.update_herd(echoed, self.manager.uuid, legacy=True), {"status": "updated"})
        herd = db.Herd.get_by_id(herd.id)
        account = db.Membership.get_by_id(self.membership.id).bank_account_number
        self.assertEqual((account, herd.herd_name), ("1234-5", "Nytt namn"))

    def test_partly_edited_mask_is_refused_and_the_account_kept(self):
        herd = self.herds[0]
        self._account()
        for value in ("•45", "••8327-9", "••4"):
            with self.subTest(value=value):
                form = {"id": herd.id, "herd_name": "w", "bank_account_number": value}
                result = da.update_herd(form, self.manager.uuid)
                self.assertEqual(result["status"], "error")
                self.assertEqual(db.Membership.get_by_id(self.membership.id).bank_account_number, "1234-5")
                self.assertNotEqual(db.Herd.get_by_id(herd.id).herd_name, "w")

    def test_manager_may_enter_a_new_account_but_not_blank_it(self):
        herd = self.herds[0]
        self._account()

        def stored():
            return db.Membership.get_by_id(self.membership.id).bank_account_number

        for value in ("", None, "45", "abc"):
            with self.subTest(value=value):
                result = da.update_herd({"id": herd.id, "bank_account_number": value}, self.manager.uuid)
                self.assertEqual(result["status"], "error")
                self.assertEqual(stored(), "1234-5")
        revision = da.get_herd(herd.herd, self.manager.uuid)["bank_account_revision"]
        form = {"id": herd.id, "bank_account_number": "9876-54", "bank_account_revision": revision}
        result = da.update_herd(form, self.manager.uuid)
        self.assertEqual(result, {"status": "updated"})
        self.assertEqual(stored(), "9876-54")
        # Not an admin either: on the herd page a blank may be a stale form's (migration 58).
        self.assertEqual(da.update_herd({"id": herd.id, "bank_account_number": ""}, self.admin.uuid)["status"], "error")
        self.assertEqual(stored(), "9876-54")

    def test_yearly_report_cuts_the_readers_own_herd_too(self):
        """U2: owning the herd is no right to the whole account; only full_account (admin, matrikel_admin) is."""
        a, b = self.herds[0], self.herds[1]
        self._account()
        db.Herd.update(membership=self.membership).where(db.Herd.id == b.id).execute()
        rnd = db.YearlyReportRound.create(
            report_year=2025, start_date=date(2025, 12, 31), end_date=date(2026, 3, 30), created_by=self.admin
        )
        for herd in (a, b):
            db.YearlyHerdReport.create(
                herd=herd, report_date=date(2026, 1, 1), generated_by=self.manager, name="2025", data="{}",
                publish=False, publish_tel=False, publish_email=False, publish_address=False, round=rnd,
            )  # fmt: skip
        reports = da.get_yearly_reports(rnd.id, a.genebank_id, False)
        accounts = {r["herd"]: r["bank_account"] for r in reports}
        self.assertEqual(accounts, {a.herd: "••45", b.herd: "••45"})

    def test_account_end(self):
        for value, expected in (
            ("8327-9, 123 456 789 12", "••12"),
            ("1234-5", "••45"),
            ("7", "••"),  # too few digits to hide the rest: only that there is one
            ("1234", "••"),
            ("ingen siffra", "••"),
            ("", ""),
            (None, None),
        ):
            with self.subTest(value=value):
                self.assertEqual(db.account_end(value), expected)

    def test_add_herd_ignores_bank_privacy(self):
        result = da.add_herd(
            {"herd": "ZZ99", "genebank": self.genebanks[0].id, "bank_name_privacy": "public"},
            self.admin.uuid,
        )
        self.assertEqual(result, {"status": "success"})
        herd = db.Herd.get(db.Herd.herd == "ZZ99")
        self.assertEqual(herd.bank_name_privacy, "private")

    def test_matrikel_admin_reads_the_account_end_without_a_genebank_role(self):
        self._account()
        user = self._user("matrikel@example.com")
        user.add_role("matrikel_admin", None)
        self.assertEqual(db.Herd.get_by_id(self.herds[0].id).filtered_dict(user).get("bank_account_number"), "••45")

    def test_yearly_report_cuts_the_account_unless_full_account(self):
        herd = self.herds[0]
        self._account()
        rnd = db.YearlyReportRound.create(
            report_year=2025, start_date=date(2025, 12, 31), end_date=date(2026, 3, 30), created_by=self.admin
        )
        db.YearlyHerdReport.create(
            herd=herd, report_date=date(2026, 1, 1), generated_by=self.manager, name="2025", data="{}",
            publish=False, publish_tel=False, publish_email=False, publish_address=False, round=rnd,
        )  # fmt: skip
        gb = herd.genebank_id
        self.assertEqual(da.get_yearly_reports(rnd.id, gb)[0]["bank_account"], "••45")
        self.assertEqual(da.get_yearly_reports(rnd.id, gb, True)[0]["bank_account"], "1234-5")
        self.assertIn("••45", da.export_yearly_reports_csv(rnd.id, gb))
        self.assertNotIn("1234-5", da.export_yearly_reports_csv(rnd.id, gb))

    def test_filtered_dict_manager_of_genebank_gets_private_level(self):
        self._account()
        db.Herd.update(membership=self.membership).where(db.Herd.id == self.herds[1].id).execute()
        data = db.Herd.get_by_id(self.herds[1].id).filtered_dict(self.manager)
        self.assertEqual(data.get("www"), "www2")  # www_privacy="private"
        self.assertEqual(data.get("bank_account_number"), "••45")

    def test_filtered_dict_manager_of_other_genebank_gets_public_level(self):
        user = self._user("othermanager@example.se")
        user.add_role("manager", self.genebanks[1].id)
        data = self.herds[0].filtered_dict(user)
        self.assertNotIn("name", data)  # name_privacy="private"
        self.assertEqual(data.get("www"), "www1")  # www_privacy="public"

    def test_filtered_dict_viewer_who_is_also_manager_gets_private_level(self):
        """The manager role wins whichever order the roles are stored in."""
        for roles in (("viewer", "manager"), ("manager", "viewer")):
            user = self._user(f"{roles[0]}-{roles[1]}@example.se")
            for level in roles:
                user.add_role(level, self.genebanks[0].id)
            self.assertEqual(self.herds[1].filtered_dict(user).get("www"), "www2", roles)

    def test_filtered_dict_viewer_who_owns_the_herd_gets_private_level(self):
        user = self._user("viewerowner@example.se")
        user.add_role("viewer", self.genebanks[0].id)
        user.add_role("owner", self.herds[0].id)
        self.assertEqual(self.herds[0].filtered_dict(user).get("name"), "owner1")  # name_privacy="private"
        self.assertNotIn("www", self.herds[1].filtered_dict(user))  # someone else's herd: authenticated

    def test_filtered_dict_viewer_of_other_genebank_stays_public(self):
        data = self.herds[2].filtered_dict(self.viewer)  # viewer of Gotland, herd is Mellerud's
        self.assertEqual(data.get("name"), "Owner3")  # name_privacy="public"
        self.assertNotIn("www", data)  # www_privacy="authenticated"

    def test_filtered_dict_unrelated_user_stays_public(self):
        user = self._user("stranger@example.com")
        data = self.herds[0].filtered_dict(user)
        self.assertNotIn("name", data)  # name_privacy="private"
        self.assertNotIn("email", data)  # email_privacy="authenticated"
        self.assertEqual(data.get("www"), "www1")  # www_privacy="public"

    def test_accessible_genebanks_includes_granted_herd_genebank(self):
        # herds[2] belongs to genebank Mellerud (self.genebanks[1]).
        user = self._caretaker_with_grant("cross@example.com", self.herds[2])
        self.assertIn(self.genebanks[1].id, user.accessible_genebanks)

    def test_accessible_genebanks_main_member(self):
        user = self._user("mainbank@example.com")
        self._person(user=user, role="huvudmedlem")
        self.assertEqual(user.accessible_genebanks, [self.genebanks[0].id])

    def test_frontend_data_is_owner_derives_from_effective_access(self):
        user = self._user("fe@example.com")
        self._person(user=user, role="huvudmedlem")
        data = user.frontend_data()
        self.assertEqual(data["is_owner"], [self.herds[0].herd])
