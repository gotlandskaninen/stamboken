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


def _rabbits(n, intyg=True):
    return [
        {"number": f"G1-24{i:02d}", "name": "Ett långt kaninnamn", "sex": "Hona", "born": "2024-03-18", "intyg": intyg}
        for i in range(n)
    ]


INTYG = "Intyget följer kaninen, beviset visar ditt köp."
NOTHING = {"phone": "", "email": "", "address": ""}
SELLER = {
    "name": "Kim Exempel",
    "phone": "070-000 00 00",
    "email": "kim@example.com",
    "address": "Byvägen 1, 123 45 Ort",
}
BUYER = {"name": "Olle Provberg", "nr": "", "address": "Byvägen 5, 622 54 Roma"}
UNKNOWN = {"name": "", "nr": "", "address": ""}
ON_SCREEN = {**BUYER, "email": "olle@example.com", "phone": "070-000 11 22", "keep": True, "member": False}
# drift's four drawn variants (ur_stamboken.py c9720a2): on the spot, ahead, ahead with nothing known, an organisation
VARIANTS = {
    "pa-plats": dict(buyer=ON_SCREEN, pa_plats=True),
    "i-forvag": dict(buyer=BUYER, pa_plats=False),
    "i-forvag-okand": dict(buyer=UNKNOWN, pa_plats=False, date="", seller={**SELLER, **NOTHING}),
    "organisation": dict(buyer=BUYER, pa_plats=False, org=True, breed="Mellerudskanin"),
}


def sheet(**variant):
    return {"seller": SELLER, "herd": "G1", "date": "2027-03-17", "breed": "Gotlandskanin", **variant}


def _sec(page, number):
    """The part of the page from heading `number` (e.g. "03") to the next heading."""
    after = page.split(f'<span class="no">{number}</span>')[1]
    return after.split('<span class="no">')[0]


class LayoutTest(unittest.TestCase):
    def test_every_variant_fits_on_one_a4_page(self):
        for name, variant in VARIANTS.items():
            document = forsaljningsbevis.render(_rabbits(2), **sheet(**variant))
            self.assertEqual(len(document.pages), 1, name)
            size = tuple(round(v * MM) for v in (document.pages[0].width, document.pages[0].height))
            self.assertEqual(size, A4, name)

    def test_two_rabbits_to_a_sheet(self):
        """Jonas 2026-12-07 (#340, question 6): two rabbits on a sheet; a sale of more prints more sheets, each a bevis
        of its own on one page, signed on its own."""
        document = forsaljningsbevis.render(_rabbits(5), **sheet(**VARIANTS["i-forvag-okand"]))
        self.assertEqual(len(document.pages), 3)
        rabbits = []
        for page in document.pages:
            boxes = list(_boxes(page._page_box))  # pylint: disable=protected-access
            self.assertLessEqual({"rab", "signs", "info"}, {c for b in boxes for c in _classes(b)})
            rabbits.append(len([b for b in boxes if getattr(b, "text", "").startswith("G1-24")]))
        self.assertEqual(rabbits, [2, 2, 1])

    def test_a_wrapped_name_or_address_still_fits_a_sheet_of_two(self):
        address = "Lilla Exempelvägen 123 B lgh 1102, c/o Provberg Andersson, 622 54 Romakloster, Gotland, Sverige"
        for name in ("i-forvag", "i-forvag-okand", "organisation"):  # the address on two lines
            variant = {**VARIANTS[name], "buyer": {**VARIANTS[name]["buyer"], "address": address}}
            self.assertEqual(len(forsaljningsbevis.render(_rabbits(2), **sheet(**variant)).pages), 1, name)

    def test_what_does_not_fit_moves_the_buyers_information_whole_to_the_next_page(self):
        buyer = {**BUYER, "address": "Exempelvägen 1, " * 18}  # 288 characters, the most the dialog takes is 300
        document = forsaljningsbevis.render(_rabbits(2), **sheet(**{**VARIANTS["i-forvag"], "buyer": buyer}))
        self.assertEqual(len(document.pages), 2)
        on_page = [{c for b in _boxes(page._page_box) for c in _classes(b)} for page in document.pages]  # noqa: SLF001
        self.assertIn("signs", on_page[0])
        self.assertNotIn("info", on_page[0])  # no stray paragraph: the information to the buyer stays in one piece
        text = "".join(getattr(b, "text", "") for b in _boxes(document.pages[1]._page_box))  # noqa: SLF001
        for part in ("Säljer du en kanin vidare", "Så sparar föreningen", "Rätt att invända"):
            self.assertIn(part, text)

    def test_a_long_value_wraps_inside_the_page(self):
        long = {**SELLER, "name": "Exempelgårdens naturbruksskola " * 6, "address": "En lång gatuadress 1, " * 8}
        unbroken = "\u00a0".join(["Gatan", "1,", "123", "45", "Ort"] * 6)  # hard spaces, nowhere to break a line
        variant = {**VARIANTS["organisation"], "buyer": {**BUYER, "address": unbroken}}
        for seller in (long, {**SELLER, "address": unbroken}):
            document = forsaljningsbevis.render(_rabbits(2), **sheet(**variant, seller=seller))
            self._inside_the_margins(document)

    def _inside_the_margins(self, document):
        for page in document.pages:
            for box in _boxes(page._page_box):  # pylint: disable=protected-access
                if "v" in _classes(box):  # every printed value ends before the right margin (16 mm)
                    self.assertLessEqual((box.border_box_x() + box.border_width()) * MM, A4[0] - 16 + 0.01)

    def test_a_long_e_mail_on_the_spot_leaves_the_answers_on_the_sheet(self):
        on_the_spot = {**ON_SCREEN, "email": "a" * 69 + "@example.com"}  # 81 characters, nowhere to break
        document = forsaljningsbevis.render(_rabbits(2), **sheet(**{**VARIANTS["pa-plats"], "buyer": on_the_spot}))
        for page in document.pages:
            for box in _boxes(page._page_box):  # pylint: disable=protected-access
                if {"l", "v"} & set(_classes(box)):  # the phone and both answers too end before the right margin
                    self.assertLessEqual((box.border_box_x() + box.border_width()) * MM, A4[0] - 16 + 0.01)

    def test_a_long_name_in_a_box_grows_its_row(self):
        """A box to write in holds a known value too: the buyer's name, when the number is unknown."""
        buyer = {**BUYER, "name": "Olle Provberg " * 10}  # three lines in its box
        document = forsaljningsbevis.render(_rabbits(2), **sheet(**{**VARIANTS["i-forvag"], "buyer": buyer}))
        for page in document.pages:
            for box in _boxes(page._page_box):  # pylint: disable=protected-access
                if "w" in _classes(box):
                    bottom = box.border_box_y() + box.border_height()
                    for inner in _boxes(box):  # no line runs out of its box onto the row below
                        self.assertLessEqual(inner.position_y + getattr(inner, "height", 0), bottom + 0.01)

    def test_what_stamboken_does_not_know_is_a_box_with_its_label_inside(self):
        page = forsaljningsbevis.html(_rabbits(1), **sheet(**VARIANTS["i-forvag-okand"]))
        buyer, seller = _sec(page, "03"), _sec(page, "02")
        for label in ("Köparens namn", "Medl./bes.nr, om sådant finns", "Postadress (gata, postnummer och ort)"):
            self.assertIn(f">{label}</div>", buyer)
        self.assertNotIn('<td class="v"', buyer.split('class="hand"')[0])  # no text values in the buyer's rows
        for label in ("Postadress, frivilligt (gata, postnummer och ort)", "E-post, frivilligt", "Telefon, frivilligt"):
            self.assertIn(f">{label}</div>", seller)
        self.assertIn('<td class="v">Kim Exempel</td>', seller)  # the name and herd stay text
        self.assertIn('<div class="w sd">Säljdatum</div>', _sec(page, "04"))

    def test_a_row_with_one_unknown_value_is_all_boxes(self):
        """The label rule (2026-11-18): no row mixes text values and boxes; a known value goes in its box."""
        buyer = _sec(forsaljningsbevis.html(_rabbits(1), **sheet(**VARIANTS["i-forvag"])), "03")
        self.assertIn('<div class="w ">Köparens namn<b>Olle Provberg</b></div>', buyer)  # the number is unknown
        self.assertIn('<td class="v" colspan="3">Byvägen 5, 622 54 Roma</td>', buyer)  # a known row is text

    def test_the_buyers_answers_are_printed_only_on_the_spot(self):
        on_the_spot = forsaljningsbevis.html(_rabbits(1), **sheet(**VARIANTS["pa-plats"]))
        self.assertIn('<span class="yes">Ja</span>', on_the_spot)
        self.assertIn("olle@example.com", on_the_spot)
        self.assertNotIn("Köparen fyller i", on_the_spot)
        self.assertIn('<td class="v">—</td>', _sec(on_the_spot, "03"))  # no number, said on the screen
        ahead = forsaljningsbevis.html(
            _rabbits(1), **sheet(**{**VARIANTS["i-forvag"], "buyer": {**ON_SCREEN, "nr": "G2"}})
        )
        self.assertIn("Köparen fyller i", ahead)
        self.assertIn("E-post och telefon sparas bara om du kryssat en ruta: med den första", ahead)
        self.assertIn("E-post och telefon sparas bara om du svarat ja: med det första ja-svaret", on_the_spot)
        self.assertNotIn("kryssat", on_the_spot)  # nothing was ticked on the screen (Art. 12(1): accurate)
        self.assertNotIn("olle@example.com", ahead)  # what the buyer decides is never printed ahead
        self.assertNotIn('<span class="yes">', ahead)

    def test_an_organisation_signs_with_the_signers_name_printed(self):
        """The name by the signature is the signer's, as in the matrikel (Jonas 2026-12-07)."""
        named = sheet(**VARIANTS["organisation"], signer="Kim Skötare")
        signs = forsaljningsbevis.html(_rabbits(1), **named).split('class="signs"')[1]
        self.assertIn('Underskrift för säljaren<span class="nf">Kim Skötare</span>', signs)
        document = forsaljningsbevis.render(_rabbits(2), **named)
        page = document.pages[0]._page_box  # pylint: disable=protected-access
        box = next(b for b in _boxes(page) if "w" in _classes(b) and any("nf" in _classes(c) for c in _boxes(b)))
        name = next(c for c in _boxes(box) if "nf" in _classes(c))
        self.assertLessEqual(name.border_box_y() + name.border_height(), box.border_box_y() + box.border_height())
        signer = "Alexandra von Exempellund Alexandersdotter af Exempelgården"  # three lines beside an empty date
        long = sheet(**VARIANTS["organisation"], date="", signer=signer)
        page = forsaljningsbevis.render(_rabbits(2), **long).pages[0]._page_box  # pylint: disable=protected-access
        box = next(b for b in _boxes(page) if "w" in _classes(b) and any("nf" in _classes(c) for c in _boxes(b)))
        name = next(c for c in _boxes(box) if "nf" in _classes(c))
        label = next(c for c in _boxes(box) if type(c).__name__ == "LineBox")  # "Underskrift för säljaren"
        room = name.border_box_y() - (label.position_y + label.height)
        self.assertGreaterEqual(room * MM, 5, "room to sign between the label and the name")
        self.assertLessEqual(name.border_box_y() + name.border_height(), box.border_box_y() + box.border_height())
        unknown = forsaljningsbevis.html(_rabbits(1), **sheet(**VARIANTS["organisation"]))
        self.assertIn("Underskrift för säljaren och namnförtydligande", unknown)  # no name known: by hand
        self.assertIn('<p class="breed">Mellerudskanin</p>', unknown)

    def test_a_sheet_with_a_rabbit_without_intyg_does_not_promise_one(self):
        self.assertIn(INTYG, forsaljningsbevis.html(_rabbits(2), **sheet(**VARIANTS["i-forvag"])))
        mixed = _rabbits(1) + _rabbits(1, intyg=False)
        page = forsaljningsbevis.html(mixed, **sheet(**VARIANTS["i-forvag"]))
        self.assertNotIn(INTYG, page)
        for text in (
            "Säljer du en kanin vidare fyller du i ett nytt bevis. Dör den, mejla stamboken@gotlandskaninen.se med "
            "individnumret, dödsmånaden och om den slaktades.",
            "och kan lämnas till en myndighet om det behövs för att spåra smitta.",
            "Rätt att invända:",
        ):
            self.assertIn(text, page)  # the rest of the information to the buyer stays word for word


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

    def post(self, *numbers, herd="G1", kontakt=None, saljare=None, base_url=None, **body):
        """A print as the dialog posts it: `body` adds kopare, datum and pa_plats."""
        body = {"nummer": list(numbers), **body}
        body["besattning"] = herd if herd else body.pop("besattning", None)
        # the account the dialog showed: the one logged in here, unless a test names another
        body["saljare"] = getattr(self, "me", self.owner).id if saljare is None else saljare
        if kontakt:
            body["kontakt"] = kontakt
        return self.client.post(URL, json=body, **({"base_url": base_url} if base_url else {}))

    def seller(self):
        return self.pdf.call_args.kwargs["seller"]

    def test_anonymous(self):
        self.assertEqual(self.post("G1-2111").status_code, 401)

    def test_owner_prints_two_rabbits_and_the_download_is_logged(self):
        db.Individual.update(certificate="1234", digital_certificate=None).where(
            db.Individual.number == "G1-2111"
        ).execute()
        db.Individual.update(certificate=None, digital_certificate=None, sex="female").where(
            db.Individual.number == "G1-2112"
        ).execute()
        self.login("owner")
        response = self.post("G1-2112", "G1-2111", "G1-2112")
        self.assertEqual((response.status_code, response.data), (200, b"%PDF-1.7 test"))
        self.assertEqual(response.headers["Content-Type"], "application/pdf")
        self.assertIn("attachment; filename=forsaljningsbevis-G1.pdf", response.headers["Content-Disposition"])
        self.assertEqual(response.headers["Cache-Control"], "no-store, private")
        # each rabbit once, in the order asked
        rabbits = [
            {"number": i.number, "name": i.name or "", "intyg": intyg}
            for i, intyg in ((self.individuals[3], False), (self.individuals[0], True))
        ]
        printed = self.pdf.call_args
        self.assertEqual([{k: r[k] for k in ("number", "name", "intyg")} for r in printed.args[0]], rabbits)
        self.assertEqual({k: printed.args[0][0][k] for k in ("sex", "born")}, {"sex": "Hona", "born": "2021-02-01"})
        self.assertEqual(
            (printed.kwargs["herd"], printed.kwargs["breed"], printed.kwargs["org"], printed.kwargs["signer"]),
            ("G1", "Gotlandskanin", False, ""),
        )
        ids = [self.individuals[3].id, self.individuals[0].id]
        self.assertEqual(
            self.logged(), [("owner", {"action": "forsaljningsbevis", "individuals": ids, "actor_id": self.owner.id})]
        )

    def test_the_seller_is_whoever_prints_with_their_own_contact(self):
        """A keeper with access sells in their own name, not the main member's (Jonas 2026-12-07), as it stands in
        the matrikel, not the account's (Jonas 2026-12-09)."""
        main = db.Membership.create(address="Gården 1", postal_code="111 11", city="Huvudby")
        db.Herd.update(membership=main).where(db.Herd.id == self.herds[0].id).execute()
        db.Member.create(
            membership=main, user=self.owner, first_name="Huvud", last_name="Medlem", phone="070-111 11 11"
        )
        keeper = da.register_user("keeper", "pass")
        db.User.update(fullname="Kontots namn").where(db.User.id == keeper.id).execute()
        own = db.Membership.create(address="Skötarvägen 2", postal_code="222 22", city="Skötarby")
        person = db.Member.create(
            membership=own, user=keeper, first_name="Kim", last_name="Skötare", phone="070-222 22 22",
            email="kim@example.com",
        )  # fmt: skip
        db.HerdAccessGrant.create(member=person, herd=self.herds[0], granted_by=self.owner)
        self.login("keeper")
        self.assertEqual(self.post("G1-2111", kontakt="ja", saljare=keeper.id).status_code, 200)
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
        self.assertEqual(self.post("G1-2111", kontakt="ja", saljare=keeper.id).status_code, 200)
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
            self.assertEqual(self.post("G1-2111", kontakt=answer).status_code, 200)
            self.assertEqual(self.seller(), printed, (choice, answer))

    def test_the_account_must_be_named(self):
        self.login("owner")
        body = {"besattning": "G1", "nummer": ["G1-2111"], "kontakt": "ja"}
        self.assertEqual(self.client.post(URL, json=body).status_code, 400)
        self.pdf.assert_not_called()

    def test_a_change_of_login_since_the_dialog_opened_prints_nothing(self):
        """The dialog names the account it showed: neither another account's saved choice nor an answer given for
        the first is used for the account now logged in."""
        db.User.update(contact_on_bevis=True).where(db.User.id == self.owner.id).execute()
        self.login("owner")
        response = self.post("G1-2111", kontakt="ja", saljare=self.manager.id)
        self.assertEqual(response.status_code, 409)
        self.assertIn("Ladda om sidan", response.get_json()["detail"])
        self.pdf.assert_not_called()
        self.assertEqual(self.logged(), [])
        url = "/api/v2/forsaljningsbevis/kontakt"
        self.assertEqual(self.client.put(url, json={"show": False, "saljare": self.manager.id}).status_code, 409)
        self.assertIs(db.User.get_by_id(self.owner.id).contact_on_bevis, True)  # unchanged
        self.assertEqual(self.client.put(url, json={"show": False, "saljare": self.owner.id}).status_code, 200)

    def test_a_person_row_without_a_name_is_written_by_hand(self):
        """The matrikel decides once there is a person row: an empty name there is a box, never the account's name."""
        db.User.update(fullname="Exempel AB", contact_on_bevis=False).where(db.User.id == self.owner.id).execute()
        db.Member.create(membership=db.Membership.create(), user=self.owner, first_name=" ", last_name="")
        self.login("owner")
        self.assertEqual(self.post("G1-2111").status_code, 200)
        self.assertEqual(self.seller()["name"], "")

    def test_a_seller_without_a_person_row(self):
        db.User.update(fullname="Gun Ansvarig", contact_on_bevis=True).where(db.User.id == self.manager.id).execute()
        self.login("man")
        self.assertEqual(self.post("G1-2111").status_code, 200)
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
        db.User.update(fullname="Kontots namn").where(db.User.id == keeper.id).execute()
        self.login("keeper")
        self.assertEqual(self.post("G1-2111").status_code, 200)  # no answer needed
        self.assertEqual(self.seller(), {"name": "Exempel AB", **self.HOME})
        self.assertTrue(self.pdf.call_args.kwargs["org"])
        self.assertEqual(self.pdf.call_args.kwargs["signer"], "Kim skotare")  # the matrikel's name, not the account's
        db.Member.update(first_name="", last_name="").where(db.Member.user == keeper.id).execute()
        self.assertEqual(self.post("G1-2111").status_code, 200)
        self.assertEqual(self.pdf.call_args.kwargs["signer"], "")  # none in the matrikel: written by hand
        found = self.client.get("/api/v2/forsaljningsbevis/kontakt?besattning=G1").get_json()
        self.assertEqual((found["kalla"], found["show"], found["kontakt"]), ("organisation", True, self.HOME))
        self.assertEqual(found["saljare"], keeper.id)

    def test_a_family_member_prints_the_households_contact_only_by_the_main_members_yes(self):
        home = self.household()
        family = self.person(home, "familjemedlem", "familj")
        self.login("familj")
        url = "/api/v2/forsaljningsbevis/kontakt"
        # not chosen yet: by hand, and the family member's own yes does not count
        self.assertEqual(self.post("G1-2111", kontakt="ja").status_code, 200)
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
        self.assertEqual(self.post("G1-2111").status_code, 200)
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
        self.assertEqual(self.post("G1-2111").status_code, 200)
        self.assertEqual(self.seller(), {"name": "Kim familjemedlem", **NOTHING})

    def test_a_family_member_selling_outside_the_household_gives_no_household_address(self):
        """Selling by their own choice (a herd outside their household), a family member prints their own phone and
        e-mail, never the household's address: that is the main member's to give."""
        home = db.Membership.create(address="Gården 1", postal_code="111 11", city="Huvudby")
        family = self.person(home, "familjemedlem", "familj")  # G1 has no membership: their own choice decides
        self.login("familj")
        self.assertEqual(self.post("G1-2111", kontakt="ja", saljare=family.id).status_code, 200)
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
        self.assertEqual(self.post("G1-2111", "G2-2011").status_code, 403)
        self.client.get("/api/logout")
        self.login("spec")  # a viewer of the genebank sees the rabbit but does not sell it
        self.assertEqual(self.post("G1-2111").status_code, 403)
        self.assertEqual(self.logged(), [])
        self.pdf.assert_not_called()

    def test_one_herd_per_certificate(self):
        self.login("man")  # may sell both, from two herds: one was not in the herd it was chosen from
        self.assertEqual(self.post("G1-2111", "G2-2011").status_code, 409)
        self.assertEqual(self.post("G2-2011", herd="G2").status_code, 200)

    def test_a_rabbit_moved_since_the_list_was_read(self):
        ht_row("TRANSFER", from_herd=self.herds[0], herd=self.herds[1], individual=self.individuals[3],
               signature=self.manager, herd_tracking_date=datetime.now())  # fmt: skip
        self.login("man")  # may sell in both herds: the list said G1, the rabbit is now in G2
        self.assertEqual(self.post("G1-2112").status_code, 409)
        response = self.post("G1-2111", "G1-2112")  # one of several moved: that one is named
        self.assertEqual(response.status_code, 409)
        self.assertIn("G1-2112 står inte längre i G1", response.get_json()["detail"])
        self.assertEqual(self.post("G1-2112", herd=None).status_code, 400)  # no herd named: not a move
        self.assertEqual(self.logged(), [])
        self.pdf.assert_not_called()

    def test_a_dead_rabbit(self):
        db.Individual.update(death_date=date(2026, 1, 1)).where(db.Individual.number == "G1-2112").execute()
        self.login("owner")
        self.assertEqual(self.post("G1-2111", "G1-2112").status_code, 400)

    def test_a_rabbit_sold_outside_the_genebank_has_no_seller(self):
        outside = db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför genbanken")
        ht_row("TRANSFER", from_herd=self.herds[0], herd=outside, individual=self.individuals[3],
               signature=self.manager, herd_tracking_date=datetime.now())  # fmt: skip
        self.login("man")
        self.assertEqual(self.post("G1-2112", herd="GX1").status_code, 400)

    def test_a_voided_litter_slot_is_no_rabbit(self):
        db.Individual.update(voided=True).where(db.Individual.number == "G1-2112").execute()
        self.login("owner")
        self.assertEqual(self.post("G1-2112").status_code, 403)
        self.assertEqual(self.logged(), [])

    def test_unknown_none_and_too_many(self):
        self.login("owner")
        self.assertEqual(self.post("G1-9999").status_code, 403)  # as a rabbit of another herd: no probing
        self.assertEqual(self.post().status_code, 400)
        self.assertEqual(self.post(*[f"G1-{n}" for n in range(31)]).status_code, 400)
        self.assertEqual(self.logged(), [])

    def test_no_log_no_certificate(self):
        self.login("owner")
        with (
            mock.patch.dict(APP.config, {"PROPAGATE_EXCEPTIONS": False}),
            mock.patch("blueprints.blanketter.log_export", side_effect=RuntimeError("audit down")),
        ):
            response = self.post("G1-2111")
        self.assertEqual(response.status_code, 500)
        self.assertNotIn(b"%PDF", response.data)

    def test_a_get_prints_nothing(self):
        """The buyer's details travel in the body: an address in the URL would sit in the logs."""
        self.login("owner")
        self.assertIn(self.client.get(URL, query_string={"nummer": "G1-2111"}).status_code, (404, 405))
        self.assertEqual(self.logged(), [])

    def test_the_buyer_never_reaches_a_log_or_an_error(self):
        self.login("owner")
        buyer = {"namn": "Olle Hemligsson", "adress": "Hemliga vägen 1, 123 45 Ort", "nr": ""}
        self.assertEqual(self.post("G1-2111", kopare=buyer, datum="2027-03-17").status_code, 200)
        self.assertEqual(self.pdf.call_args.kwargs["buyer"]["name"], "Olle Hemligsson")
        self.assertNotIn("Hemlig", str(self.logged()))
        response = self.post("G1-2111", kopare={**buyer, "namn": "Hemlig" * 40})  # over 200 characters
        self.assertEqual(response.status_code, 400)
        self.assertNotIn("Hemlig", response.get_data(as_text=True))

    def test_the_print_never_takes_the_buyers_answers(self):
        """A consent counts only when the buyer gave it: the seller's print call cannot add the ticks, e-mail or phone,
        even when it says the buyer is there. The sheet is printed ahead, and the buyer fills them in by hand."""
        self.login("owner")
        buyer = {"namn": "Olle", "adress": "Byvägen 5", "epost": "olle@example.com", "telefon": "070", "spara": True,
                 "medlem": True}  # fmt: skip
        for body in ({}, {"pa_plats": True}):
            self.assertEqual(self.post("G1-2111", kopare=buyer, **body).status_code, 200)
            self.assertEqual(self.pdf.call_args.kwargs["buyer"], {"name": "Olle", "nr": "", "address": "Byvägen 5"})
            self.assertFalse(self.pdf.call_args.kwargs["pa_plats"])

    def test_the_day_of_the_sale(self):
        self.login("owner")
        self.assertEqual(self.post("G1-2111", datum="2099-01-01").status_code, 200)  # ahead: may lie in the future
        self.assertEqual(self.pdf.call_args.kwargs["date"], "2099-01-01")
        self.assertEqual(self.post("G1-2111").status_code, 200)
        self.assertEqual(self.pdf.call_args.kwargs["date"], "")  # unknown: a box to write in
        self.assertEqual(self.post("G1-2111", datum="17/3 2027").status_code, 400)

    def test_refused_in_the_demo_and_on_the_test_host(self):
        self.login("owner")
        with mock.patch.object(settings.service, "demo_instance", True):
            self.assertEqual(self.post("G1-2111").status_code, 403)
        base = "http://sb.gotlandskaninen.se"
        self.client.post("/api/login", json={"username": "owner", "password": "pass"}, base_url=base)
        self.assertEqual(self.post("G1-2111", base_url=base).status_code, 403)
        self.assertEqual(self.logged(), [])
