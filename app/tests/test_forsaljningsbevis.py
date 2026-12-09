"""The pre-filled sales certificate (stamboken #340): its layout on A4, and who may print it."""

import unittest
from datetime import date, datetime
from unittest import mock

import utils.data_access as da
import utils.database as db
import utils.forsaljningsbevis as forsaljningsbevis
import utils.settings as settings
from herdbook import APP, limiter

from tests.database_test import DatabaseTest
from tests.ht_helpers import ht_row

URL = "/api/v2/forsaljningsbevis.pdf"
MM = 25.4 / 96  # WeasyPrint lays out in CSS px
A4 = (210, 297)


def _boxes(box):
    yield box
    for child in getattr(box, "children", None) or []:
        yield from _boxes(child)


def _classes(box):
    return ((getattr(box, "element", None) is not None and box.element.get("class")) or "").split()


def _air(page):
    """Millimetres between the note's bottom and the buyer information's top: what the drift form check measures."""
    edges = {}
    for box in _boxes(page._page_box):  # pylint: disable=protected-access
        for name in ("note", "info"):
            if name in _classes(box) and box.element_tag == "div":
                edges[name] = (box.border_box_y(), box.border_box_y() + box.border_height())
    return (edges["info"][0] - edges["note"][1]) * MM


def _rabbits(n):
    return [{"number": f"G1-24{i:02d}", "name": "Ett långt kaninnamn", "intyg": True} for i in range(n)]


INTYG = "Intyget följer kaninen, beviset visar ditt köp."
NOTHING = {"phone": "", "email": "", "address": ""}
SELLER = {
    "name": "Kim Exempel",
    "phone": "070-000 00 00",
    "email": "kim@example.com",
    "address": "Byvägen 1, 123 45 Ort",
}


class LayoutTest(unittest.TestCase):
    def test_a_full_sheet_fits_on_one_a4_page(self):
        document = forsaljningsbevis.render([_rabbits(forsaljningsbevis.PER_SHEET)], SELLER, "G1")
        self.assertEqual(len(document.pages), 1)
        self.assertEqual(tuple(round(v * MM) for v in (document.pages[0].width, document.pages[0].height)), A4)
        self.assertGreater(_air(document.pages[0]), 2 * MM)  # drift's check: at least 2 px of air

    def test_one_more_rabbit_would_run_into_the_buyer_information(self):
        document = forsaljningsbevis.render([_rabbits(forsaljningsbevis.PER_SHEET + 1)], SELLER, "G1")
        self.assertLess(_air(document.pages[0]), 2 * MM)

    def test_a_long_name_stays_in_its_box(self):
        rabbits = [{"number": "G1-2401", "name": "W" * 50}]  # Individual.name holds 50 characters
        page = forsaljningsbevis.render([rabbits], SELLER, "G1").pages[0]
        names = {}  # the outermost box of each name element: the text inside it is clipped
        for box in _boxes(page._page_box):  # pylint: disable=protected-access
            if "kname" in _classes(box):
                names.setdefault(id(box.element), box)
        names = list(names.values())
        self.assertEqual(len(names), 2)  # the number's box and the name's
        for box in names:  # the page's text column ends 16 mm from the right edge
            self.assertLessEqual((box.border_box_x() + box.border_width()) * MM, A4[0] - 16 + 0.01)

    def test_a_sheet_with_a_rabbit_without_intyg_does_not_promise_one(self):
        with_intyg, without = _rabbits(2)[0], {**_rabbits(2)[1], "intyg": False}
        sheets = forsaljningsbevis.html([[with_intyg], [with_intyg, without]], SELLER, "G1").split('class="a4slip"')
        self.assertEqual(len(sheets), 3)  # what comes before the first sheet, then the two sheets
        self.assertIn(INTYG, sheets[1])
        self.assertNotIn(INTYG, sheets[2])
        for sheet in sheets[1:]:  # the rest of the information to the buyer stays word for word
            self.assertIn("Säljs den vidare eller dör den, mejla stamboken@gotlandskaninen.se", sheet)
            self.assertIn("Så sparar föreningen köparens uppgifter.", sheet)
            self.assertIn("Rätt att invända:", sheet)

    def test_the_sellers_row_has_its_labels_inside_and_the_contact_printed(self):
        page = forsaljningsbevis.html([_rabbits(1)], SELLER, "G1")
        row = page.split('data-a="saljare"')[1].split('data-a="kopare"')[0]  # the seller's two rows
        self.assertNotIn('class="lc', row)  # no boxes with the label above: one rule per row (2026-11-18)
        for value in SELLER.values():
            self.assertIn(f">{value}</span>", row)

    def test_a_long_contact_is_clipped_to_its_box(self):
        # The line's box is fixed in place, so only the text inside could run out of it: it keeps to one line and is
        # cut with an ellipsis at the box's edge.
        email = "ett.mycket.langt.namn.utan.mellanslag@en-lang-doman.example.com"
        page = forsaljningsbevis.render([_rabbits(1)], {**SELLER, "email": email}, "G1").pages[0]
        lines = {}  # the outermost box of each printed contact
        for box in _boxes(page._page_box):  # pylint: disable=protected-access
            element = getattr(box, "element", None)
            if element is not None and element.get("data-a") in ("s_mail", "s_addr", "s_tel"):
                lines.setdefault(id(element), box)
        self.assertEqual(len(lines), 3)
        for box in lines.values():
            self.assertEqual(
                (box.style["white_space"], box.style["overflow"], box.style["text_overflow"]),
                ("nowrap", "hidden", "ellipsis"),
            )
            # tall enough that the clip keeps Å's ring and g's tail: 1.3 of the font size at least
            self.assertGreaterEqual(box.border_height(), 1.3 * box.style["font_size"])

    def test_more_rabbits_go_on_more_sheets(self):
        rabbits = _rabbits(2 * forsaljningsbevis.PER_SHEET + 1)
        sheets = [rabbits[:5], rabbits[5:10], rabbits[10:]]
        with mock.patch.object(forsaljningsbevis, "render", wraps=forsaljningsbevis.render) as render:
            body = forsaljningsbevis.pdf(rabbits, SELLER, "G1")
        render.assert_called_once_with(sheets, SELLER, "G1")
        self.assertTrue(body.startswith(b"%PDF"))
        self.assertEqual(len(forsaljningsbevis.render(sheets, SELLER, "G1").pages), 3)


class ForsaljningsbevisTest(DatabaseTest):
    def setUp(self):
        # nosemgrep: python.flask.security.audit.hardcoded-config.avoid_hardcoded_config_TESTING
        APP.config["TESTING"] = True
        self.client = APP.test_client(use_cookies=True)
        super().setUp()
        patcher = mock.patch.object(limiter, "enabled", False)  # a login per test
        patcher.start()
        self.addCleanup(patcher.stop)
        self.pdf = mock.patch.object(forsaljningsbevis, "pdf", return_value=b"%PDF-1.7 test").start()
        self.addCleanup(mock.patch.stopall)

    def login(self, email):
        self.client.post("/api/login", json={"username": email, "password": "pass"})
        self.me = db.User.get((db.User.username == email) | (db.User.email == email))

    def logged(self):
        return [(row.changed_by, row.new_data) for row in db.AuditLog.select().where(db.AuditLog.operation == "READ")]

    def get(self, *numbers, herd="G1", kontakt=None, saljare=None, **kwargs):
        query = ([("besattning", herd)] if herd else []) + [("nummer", n) for n in numbers]
        # the account the dialog showed: the one logged in here, unless a test names another
        query += [("saljare", str(getattr(self, "me", self.owner).id if saljare is None else saljare))]
        query += [("kontakt", kontakt)] if kontakt else []
        return self.client.get(URL, query_string=query, **kwargs)

    def seller(self):
        return self.pdf.call_args.args[1]

    def test_anonymous(self):
        self.assertEqual(self.get("G1-2111").status_code, 401)

    def test_owner_prints_two_rabbits_and_the_download_is_logged(self):
        db.Individual.update(certificate="1234", digital_certificate=None).where(
            db.Individual.number == "G1-2111"
        ).execute()
        db.Individual.update(certificate=None, digital_certificate=None).where(
            db.Individual.number == "G1-2112"
        ).execute()
        self.login("owner")
        response = self.get("G1-2112", "G1-2111", "G1-2112")
        self.assertEqual((response.status_code, response.data), (200, b"%PDF-1.7 test"))
        self.assertEqual(response.headers["Content-Type"], "application/pdf")
        self.assertIn("attachment; filename=forsaljningsbevis-G1.pdf", response.headers["Content-Disposition"])
        self.assertEqual(response.headers["Cache-Control"], "no-store, private")
        # each rabbit once, in the order asked
        rabbits = [
            {"number": i.number, "name": i.name or "", "intyg": intyg}
            for i, intyg in ((self.individuals[3], False), (self.individuals[0], True))
        ]
        self.pdf.assert_called_once_with(rabbits, mock.ANY, "G1")
        ids = [self.individuals[3].id, self.individuals[0].id]
        self.assertEqual(
            self.logged(), [("owner", {"action": "forsaljningsbevis", "individuals": ids, "actor_id": self.owner.id})]
        )

    def test_the_seller_is_whoever_prints_with_their_own_contact(self):
        """A keeper with access sells in their own name, not the main member's (Jonas 2026-12-07)."""
        main = db.Membership.create(address="Gården 1", postal_code="111 11", city="Huvudby")
        db.Herd.update(membership=main).where(db.Herd.id == self.herds[0].id).execute()
        db.Member.create(
            membership=main, user=self.owner, first_name="Huvud", last_name="Medlem", phone="070-111 11 11"
        )
        keeper = da.register_user("keeper", "pass")
        db.User.update(fullname="Kim Skötare").where(db.User.id == keeper.id).execute()
        own = db.Membership.create(address="Skötarvägen 2", postal_code="222 22", city="Skötarby")
        person = db.Member.create(
            membership=own, user=keeper, first_name="Kim", last_name="Skötare", phone="070-222 22 22",
            email="kim@example.com",
        )  # fmt: skip
        db.HerdAccessGrant.create(member=person, herd=self.herds[0], granted_by=self.owner)
        self.login("keeper")
        self.assertEqual(self.get("G1-2111", kontakt="ja", saljare=keeper.id).status_code, 200)
        seller = {"name": "Kim Skötare", "phone": "070-222 22 22", "email": "kim@example.com",
                  "address": "Skötarvägen 2, 222 22 Skötarby"}  # fmt: skip
        self.assertEqual(self.seller(), seller)

    def test_a_keeper_in_the_owners_membership_prints_no_owners_address(self):
        """A keeper added under Min profil is a person row in the main member's membership: its address is the main
        member's home, so a keeper prints their own phone and e-mail and no address."""
        main = db.Membership.create(address="Gården 1", postal_code="111 11", city="Huvudby")
        db.Herd.update(membership=main).where(db.Herd.id == self.herds[0].id).execute()
        keeper = da.register_user("keeper", "pass")
        person = db.Member.create(membership=main, user=keeper, role="skotare", first_name="Kim", last_name="Skötare",
                                  phone="070-222 22 22", email="kim@example.com")  # fmt: skip
        db.HerdAccessGrant.create(member=person, herd=self.herds[0], granted_by=self.owner)
        self.login("keeper")
        self.assertEqual(self.get("G1-2111", kontakt="ja", saljare=keeper.id).status_code, 200)
        seller = {"name": "Kim Skötare", "phone": "070-222 22 22", "email": "kim@example.com", "address": ""}
        self.assertEqual(self.seller(), seller)

    def test_the_contact_follows_the_choice_in_the_profile_or_else_the_answer(self):
        db.Member.create(membership=db.Membership.create(address="Byvägen 1", postal_code="123 45", city="Ort"),
                         user=self.owner, first_name="Kim", last_name="Exempel", phone="070-000 00 00")  # fmt: skip
        self.login("owner")
        blank = {"name": "Kim Exempel", "phone": "", "email": "", "address": ""}
        full = {"name": "Kim Exempel", "phone": "070-000 00 00", "email": "owner", "address": "Byvägen 1, 123 45 Ort"}
        for choice, answer, printed in (
            (None, None, blank),  # not chosen, no answer: nothing
            (None, "nej", blank),
            (None, "ja", full),
            (False, "ja", blank),  # the profile's choice wins over a stale dialog
            (True, None, full),
        ):
            db.User.update(contact_on_bevis=choice).where(db.User.id == self.owner.id).execute()
            self.assertEqual(self.get("G1-2111", kontakt=answer).status_code, 200)
            self.assertEqual(self.seller(), printed, (choice, answer))

    def test_the_account_must_be_named(self):
        self.login("owner")
        query = [("besattning", "G1"), ("nummer", "G1-2111"), ("kontakt", "ja")]
        self.assertEqual(self.client.get(URL, query_string=query).status_code, 400)
        self.pdf.assert_not_called()

    def test_a_change_of_login_since_the_dialog_opened_prints_nothing(self):
        """The dialog names the account it showed: neither another account's saved choice nor an answer given for
        the first is used for the account now logged in."""
        db.User.update(contact_on_bevis=True).where(db.User.id == self.owner.id).execute()
        self.login("owner")
        response = self.get("G1-2111", kontakt="ja", saljare=self.manager.id)
        self.assertEqual(response.status_code, 409)
        self.assertIn("Ladda om sidan", response.get_json()["detail"])
        self.pdf.assert_not_called()
        self.assertEqual(self.logged(), [])
        url = "/api/v2/forsaljningsbevis/kontakt"
        self.assertEqual(self.client.put(url, json={"show": False, "saljare": self.manager.id}).status_code, 409)
        self.assertIs(db.User.get_by_id(self.owner.id).contact_on_bevis, True)  # unchanged
        self.assertEqual(self.client.put(url, json={"show": False, "saljare": self.owner.id}).status_code, 200)

    def test_a_seller_without_a_person_row(self):
        db.User.update(fullname="Gun Ansvarig", contact_on_bevis=True).where(db.User.id == self.manager.id).execute()
        self.login("man")
        self.assertEqual(self.get("G1-2111").status_code, 200)
        seller = {"name": "Gun Ansvarig", "phone": "", "email": "man", "address": ""}  # the login's e-mail
        self.assertEqual(self.seller(), seller)

    def test_the_choice_is_the_sellers_own(self):
        url = "/api/v2/forsaljningsbevis/kontakt"
        self.assertEqual(self.client.get(url).status_code, 401)
        self.login("owner")
        kontakt = {"phone": "", "email": "owner", "address": ""}
        profile = {"show": None, "kontakt": kontakt, "saljare": self.owner.id, "roll": None, "organisation": False,
                   "familj": False, "har_familj": False}  # fmt: skip
        self.assertEqual(self.client.get(url).get_json(), profile)
        self.assertEqual(self.client.put(url, json={"show": "ja"}).status_code, 400)
        self.assertEqual(self.client.put(url, json={"show": True}).get_json()["show"], True)
        self.assertIs(db.User.get_by_id(self.owner.id).contact_on_bevis, True)
        self.assertIsNone(db.User.get_by_id(self.manager.id).contact_on_bevis)  # nobody else's

    def household(self, organisation=None):
        """The herd G1 in a membership with a main member (an organisation's main row holds its own contact)."""
        home = db.Membership.create(organization_name=organisation, address="Gården 1", postal_code="111 11",
                                    city="Huvudby")  # fmt: skip
        db.Herd.update(membership=home).where(db.Herd.id == self.herds[0].id).execute()
        db.Member.create(membership=home, first_name="" if organisation else "Huvud", last_name="" if organisation
                         else "Medlem", phone="070-111 11 11", email="hem@example.com")  # fmt: skip
        return home

    def person(self, home, role, username):
        """A person of `role` in `home`, with an account and access to G1 by the main member's grant."""
        user = da.register_user(username, "pass")
        db.User.update(fullname=f"Kim {role}").where(db.User.id == user.id).execute()
        person = db.Member.create(membership=home, user=user, role=role, first_name="Kim", last_name=role,
                                  phone="070-222 22 22", email="kim@example.com")  # fmt: skip
        db.HerdAccessGrant.create(member=person, herd=self.herds[0], granted_by=self.owner)
        return user

    HOME = {"phone": "070-111 11 11", "email": "hem@example.com", "address": "Gården 1, 111 11 Huvudby"}

    def test_an_organisations_herd_is_sold_by_the_organisation_with_its_contact(self):
        """A legal person's contact is no personal data: it is printed always, whoever prints (Jonas 2026-12-07)."""
        home = self.household(organisation="Exempel AB")
        keeper = self.person(home, "skotare", "keeper")
        self.login("keeper")
        self.assertEqual(self.get("G1-2111").status_code, 200)  # no answer needed
        self.assertEqual(self.seller(), {"name": "Exempel AB", **self.HOME})
        found = self.client.get("/api/v2/forsaljningsbevis/kontakt?besattning=G1").get_json()
        self.assertEqual((found["kalla"], found["show"], found["kontakt"]), ("organisation", True, self.HOME))
        self.assertEqual(found["saljare"], keeper.id)

    def test_a_family_member_prints_the_households_contact_only_by_the_main_members_yes(self):
        home = self.household()
        family = self.person(home, "familjemedlem", "familj")
        self.login("familj")
        url = "/api/v2/forsaljningsbevis/kontakt"
        # not chosen yet: by hand, and the family member's own yes does not count
        self.assertEqual(self.get("G1-2111", kontakt="ja").status_code, 200)
        self.assertEqual(self.seller(), {"name": "Kim familjemedlem", "phone": "", "email": "", "address": ""})
        found = self.client.get(f"{url}?besattning=G1").get_json()
        self.assertEqual((found["kalla"], found["show"], found["kontakt"]), ("hushall", False, NOTHING))
        self.assertEqual(self.client.put(url, json={"familj": True, "saljare": family.id}).status_code, 403)
        # the main member allows it
        db.Member.update(user=self.owner).where(
            db.Member.membership == home.id, db.Member.role == "huvudmedlem"
        ).execute()
        self.client.get("/api/logout")
        self.login("owner")
        self.assertEqual(self.client.put(url, json={"familj": "ja"}).status_code, 400)
        self.assertEqual(self.client.put(url, json={"familj": True}).status_code, 200)
        main = db.Member.get(db.Member.membership == home.id, db.Member.role == "huvudmedlem")
        self.assertEqual(db.Membership.get_by_id(home.id).bevis_family_allowed_by, main.id)
        self.client.get("/api/logout")
        self.login("familj")
        self.assertEqual(self.get("G1-2111").status_code, 200)
        self.assertEqual(self.seller(), {"name": "Kim familjemedlem", **self.HOME})
        found = self.client.get(f"{url}?besattning=G1").get_json()
        self.assertEqual((found["kalla"], found["show"], found["kontakt"]), ("hushall", True, self.HOME))

    def test_a_new_main_member_is_not_bound_by_the_old_ones_yes(self):
        """The phone and e-mail printed are the main member's: a yes holds only while its giver is the main member."""
        home = self.household()
        self.person(home, "familjemedlem", "familj")
        old = db.Member.get(db.Member.membership == home.id, db.Member.role == "huvudmedlem")
        db.Membership.update(bevis_family_allowed_by=old.id).where(db.Membership.id == home.id).execute()
        db.Member.update(role="familjemedlem").where(db.Member.id == old.id).execute()
        db.Member.create(membership=home, first_name="Ny", last_name="Huvud", phone="070-333 33 33")  # the new one
        self.login("familj")
        self.assertEqual(self.get("G1-2111").status_code, 200)
        self.assertEqual(self.seller(), {"name": "Kim familjemedlem", **NOTHING})

    def test_a_family_member_selling_outside_the_household_gives_no_household_address(self):
        """Selling by their own choice (a herd outside their household), a family member prints their own phone and
        e-mail, never the household's address: that is the main member's to give."""
        home = db.Membership.create(address="Gården 1", postal_code="111 11", city="Huvudby")
        family = self.person(home, "familjemedlem", "familj")  # G1 has no membership: their own choice decides
        self.login("familj")
        self.assertEqual(self.get("G1-2111", kontakt="ja", saljare=family.id).status_code, 200)
        self.assertEqual(self.seller(), {"name": "Kim familjemedlem", "phone": "070-222 22 22",
                                         "email": "kim@example.com", "address": ""})  # fmt: skip

    def test_the_dialog_asks_only_for_herds_one_may_sell_in(self):
        self.login("owner")
        url = "/api/v2/forsaljningsbevis/kontakt?besattning="
        self.assertEqual(self.client.get(url + "G2").status_code, 403)
        self.assertEqual(self.client.get(url + "G99").status_code, 403)
        self.assertEqual(self.client.get(url + "G1").get_json()["kalla"], "egen")

    def test_a_rabbit_the_user_cannot_sell(self):
        self.login("owner")
        self.assertEqual(self.get("G1-2111", "G2-2011").status_code, 403)
        self.client.get("/api/logout")
        self.login("spec")  # a viewer of the genebank sees the rabbit but does not sell it
        self.assertEqual(self.get("G1-2111").status_code, 403)
        self.assertEqual(self.logged(), [])
        self.pdf.assert_not_called()

    def test_one_herd_per_certificate(self):
        self.login("man")  # may sell both, from two herds: one was not in the herd it was chosen from
        self.assertEqual(self.get("G1-2111", "G2-2011").status_code, 409)
        self.assertEqual(self.get("G2-2011", herd="G2").status_code, 200)

    def test_a_rabbit_moved_since_the_list_was_read(self):
        ht_row("TRANSFER", from_herd=self.herds[0], herd=self.herds[1], individual=self.individuals[3],
               signature=self.manager, herd_tracking_date=datetime.now())  # fmt: skip
        self.login("man")  # may sell in both herds: the list said G1, the rabbit is now in G2
        self.assertEqual(self.get("G1-2112").status_code, 409)
        response = self.get("G1-2111", "G1-2112")  # one of several moved: that one is named
        self.assertEqual(response.status_code, 409)
        self.assertIn("G1-2112 står inte längre i G1", response.get_json()["detail"])
        self.assertEqual(self.get("G1-2112", herd=None).status_code, 400)  # no herd named: not a move
        self.assertEqual(self.logged(), [])
        self.pdf.assert_not_called()

    def test_a_dead_rabbit(self):
        db.Individual.update(death_date=date(2026, 1, 1)).where(db.Individual.number == "G1-2112").execute()
        self.login("owner")
        self.assertEqual(self.get("G1-2111", "G1-2112").status_code, 400)

    def test_a_rabbit_sold_outside_the_genebank_has_no_seller(self):
        outside = db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför genbanken")
        ht_row("TRANSFER", from_herd=self.herds[0], herd=outside, individual=self.individuals[3],
               signature=self.manager, herd_tracking_date=datetime.now())  # fmt: skip
        self.login("man")
        self.assertEqual(self.get("G1-2112", herd="GX1").status_code, 400)

    def test_a_voided_litter_slot_is_no_rabbit(self):
        db.Individual.update(voided=True).where(db.Individual.number == "G1-2112").execute()
        self.login("owner")
        self.assertEqual(self.get("G1-2112").status_code, 403)
        self.assertEqual(self.logged(), [])

    def test_unknown_none_and_too_many(self):
        self.login("owner")
        self.assertEqual(self.get("G1-9999").status_code, 403)  # as a rabbit of another herd: no probing
        self.assertEqual(self.get().status_code, 400)
        self.assertEqual(self.get(*[f"G1-{n}" for n in range(31)]).status_code, 400)
        self.assertEqual(self.logged(), [])

    def test_no_log_no_certificate(self):
        self.login("owner")
        with (
            mock.patch.dict(APP.config, {"PROPAGATE_EXCEPTIONS": False}),
            mock.patch("blueprints.blanketter.log_export", side_effect=RuntimeError("audit down")),
        ):
            response = self.get("G1-2111")
        self.assertEqual(response.status_code, 500)
        self.assertNotIn(b"%PDF", response.data)

    def test_head_is_refused_and_not_logged(self):
        self.login("owner")
        self.assertEqual(self.client.head(URL, query_string={"nummer": "G1-2111"}).status_code, 405)
        self.assertEqual(self.logged(), [])

    def test_refused_in_the_demo_and_on_the_test_host(self):
        self.login("owner")
        with mock.patch.object(settings.service, "demo_instance", True):
            self.assertEqual(self.get("G1-2111").status_code, 403)
        base = "http://sb.gotlandskaninen.se"
        self.client.post("/api/login", json={"username": "owner", "password": "pass"}, base_url=base)
        self.assertEqual(self.get("G1-2111", base_url=base).status_code, 403)
        self.assertEqual(self.logged(), [])
