"""The pre-filled sales certificate (stamboken #340): its layout on A4, and who may print it."""

import unittest
from datetime import date, datetime
from unittest import mock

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


class LayoutTest(unittest.TestCase):
    def test_a_full_sheet_fits_on_one_a4_page(self):
        document = forsaljningsbevis.render([_rabbits(forsaljningsbevis.PER_SHEET)], "Kim Exempel", "G1")
        self.assertEqual(len(document.pages), 1)
        self.assertEqual(tuple(round(v * MM) for v in (document.pages[0].width, document.pages[0].height)), A4)
        self.assertGreater(_air(document.pages[0]), 2 * MM)  # drift's check: at least 2 px of air

    def test_one_more_rabbit_would_run_into_the_buyer_information(self):
        document = forsaljningsbevis.render([_rabbits(forsaljningsbevis.PER_SHEET + 1)], "Kim Exempel", "G1")
        self.assertLess(_air(document.pages[0]), 2 * MM)

    def test_a_long_name_stays_in_its_box(self):
        rabbits = [{"number": "G1-2401", "name": "W" * 50}]  # Individual.name holds 50 characters
        page = forsaljningsbevis.render([rabbits], "Kim Exempel", "G1").pages[0]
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
        sheets = forsaljningsbevis.html([[with_intyg], [with_intyg, without]], "Kim Exempel", "G1").split(
            'class="a4slip"'
        )
        self.assertEqual(len(sheets), 3)  # what comes before the first sheet, then the two sheets
        self.assertIn(INTYG, sheets[1])
        self.assertNotIn(INTYG, sheets[2])
        for sheet in sheets[1:]:  # the rest of the information to the buyer stays word for word
            self.assertIn("Säljs den vidare eller dör den, mejla stamboken@gotlandskaninen.se", sheet)
            self.assertIn("Så sparar föreningen köparens uppgifter.", sheet)
            self.assertIn("Rätt att invända:", sheet)

    def test_more_rabbits_go_on_more_sheets(self):
        rabbits = _rabbits(2 * forsaljningsbevis.PER_SHEET + 1)
        sheets = [rabbits[:5], rabbits[5:10], rabbits[10:]]
        with mock.patch.object(forsaljningsbevis, "render", wraps=forsaljningsbevis.render) as render:
            body = forsaljningsbevis.pdf(rabbits, "Kim Exempel", "G1")
        render.assert_called_once_with(sheets, "Kim Exempel", "G1")
        self.assertTrue(body.startswith(b"%PDF"))
        self.assertEqual(len(forsaljningsbevis.render(sheets, "Kim Exempel", "G1").pages), 3)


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

    def logged(self):
        return [(row.changed_by, row.new_data) for row in db.AuditLog.select().where(db.AuditLog.operation == "READ")]

    def get(self, *numbers, herd="G1", **kwargs):
        query = ([("besattning", herd)] if herd else []) + [("nummer", n) for n in numbers]
        return self.client.get(URL, query_string=query, **kwargs)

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
        # each rabbit once, in the order asked; the seller is the herd's contact, never the buyer
        rabbits = [
            {"number": i.number, "name": i.name or "", "intyg": intyg}
            for i, intyg in ((self.individuals[3], False), (self.individuals[0], True))
        ]
        self.pdf.assert_called_once_with(rabbits, "owner1", "G1")
        ids = [self.individuals[3].id, self.individuals[0].id]
        self.assertEqual(
            self.logged(), [("owner", {"action": "forsaljningsbevis", "individuals": ids, "actor_id": self.owner.id})]
        )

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
