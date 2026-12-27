"""
A doe sold pregnant (#355): the litter the buyer registers goes on the seller's open mating, on every way in.
Synthetic herds and rabbits only.

isort:skip_file
"""

import json
import uuid
from datetime import date, timedelta
from unittest import mock

import utils.arsrapport as arsrapport
import utils.data_access as da
import utils.database as db
import utils.herd_tracking as ht
import utils.individual_commands as ic
import utils.settings as settings
from utils import report_code
from utils.data_access import mother_outside_herd_at_birth
from utils.individual_commands import IndividualRefused, register_litter
from utils.report_code import CodeActor

from tests.ht_helpers import _void, ht_row, make_individual
from tests.test_register_litter import BORN, URL, LitterTest

MATED = BORN - timedelta(days=30)
SOLD = BORN - timedelta(days=10)
SELLERS_NOTE = "Parad hos min granne"
NOTE = "Parad i besättning G1 före flytten. Kontakta den besättningen för eventuella detaljer."
SOLD_BEFORE_BIRTH = (
    "Modern stod inte i G1 på födelsedagen 10 maj 2025. Kullen hör till den besättning där hon stod när ungarna föddes."
)


class TestBuyerTakesOverMating(LitterTest):
    """The doe of G1 (self.owner), mated there, is sold to G2 (self.other_owner) and litters at G2."""

    def setUp(self):
        super().setUp()
        self.mating = self.mate()
        self.sale = self.sell(self.g1, self.g2)

    def mate(self, **fields):
        given = {"breeding_herd_id": self.g1, "mother": self.doe, "father": self.buck, "breed_date": MATED}
        return db.Breeding.create(**{**given, "breed_notes": SELLERS_NOTE, "litter_number": 3, **fields})

    def sell(self, seller, buyer, day=SOLD):
        return ht_row(
            "TRANSFER",
            individual=self.doe,
            from_herd=seller,
            herd=buyer,
            herd_tracking_date=day,
            signature=self.owner,
        )

    def buyer_adds(self, **options):
        return self.add(self.other_owner, herd="G2", **options)

    def body(self, **changes):
        return self.shortcut_body(BORN) | {"paper_number": "G2-2511"} | changes

    @staticmethod
    def shortcut_body(born):
        return {
            "mother": "G1-2411",
            "father": "G2-2412",
            "birth_date": str(born),
            "litter_size": 5,
            "litter_size6w": 4,
            "sex": "female",
            "color": "bleighe",
            "certificate_type": "paper",
            "paper_certificate": "SC-2",
            "paper_number": "G1-2511",
        }

    def matings(self):
        return db.Breeding.select().where(db.Breeding.mother == self.doe)

    def taken_over(self, number):
        """The one row of the doe's is the seller's mating, now the buyer's litter, without the seller's own data."""
        (litter,) = self.matings()
        self.assertEqual(
            (litter.id, litter.breeding_herd_id.herd, litter.breed_date, litter.birth_date, litter.breed_notes),
            (self.mating.id, "G2", MATED, BORN, NOTE),
        )
        self.assertEqual(litter.litter_number, number)
        return litter

    def untouched(self):
        (mating,) = self.matings()
        self.assertEqual(
            (mating.id, mating.breeding_herd_id.herd, mating.birth_date, mating.breed_notes, mating.litter_number),
            (self.mating.id, "G1", None, SELLERS_NOTE, 3),
        )

    # The ways in

    def test_the_reports_add_litter(self):
        db.RabbitPhoto.create(id=uuid.uuid4(), breeding=self.mating, herd=self.g1)
        self.assertEqual(self.buyer_adds().id, self.mating.id)
        self.assertEqual(db.RabbitPhoto.select().count(), 0)  # the seller's, as the notes
        self.taken_over(None)
        # The seller's note stays in the audit log only, not in the command log
        audit = db.AuditLog.select().where(
            db.AuditLog.table_name == "breeding", db.AuditLog.record_id == str(self.mating.id)
        )
        self.assertIn(SELLERS_NOTE, [(row.old_data or {}).get("breed_notes") for row in audit])
        logged = [json.dumps([row.before, row.after]) for row in db.IndividualCommand.select()]
        self.assertTrue(logged)
        self.assertFalse([row for row in logged if SELLERS_NOTE in row])

    def test_a_refused_birth_keeps_the_sellers_photos(self):
        """The chosen litter number was taken meanwhile: the mating is still the seller's, and so are its photos."""
        db.RabbitPhoto.create(id=uuid.uuid4(), breeding=self.mating, herd=self.g1)
        self.login(self.other_owner.email)
        body = {"date": str(BORN), "litter_size": 5, "parents": {"mother": "G1-2411", "father": "G2-2412"}}

        def birth():
            return self.client.post(f"/api/v2/breeding/{self.mating.id}/birth", json={**body, "litter_number": 1})

        with mock.patch.object(da, "chosen_number_fits", return_value=False):
            refused = birth()
        self.assertEqual((refused.status_code, refused.get_json()["detail"]), (409, da.CHOSEN_NUMBER_TAKEN))
        self.untouched()
        self.assertEqual(db.RabbitPhoto.select().count(), 1)
        self.assertEqual(birth().status_code, 200)
        self.assertEqual(db.RabbitPhoto.select().count(), 0)

    def test_the_reports_add_litter_by_link(self):
        patcher = mock.patch.multiple(settings.mail, link_secret="test-link-secret", link_hosts=[])
        patcher.start()
        self.addCleanup(patcher.stop)
        self.at(date(2026, 1, 15))
        self.main_member(self.g2, "g2@example.invalid")
        member = db.Member.get(db.Member.membership == self.g2.membership)
        code = report_code.issue_code(self.g2, self.round(2025), member, now=arsrapport.now())
        grant = arsrapport.ReportGrant(code=code)
        register_litter(CodeActor(code), self.doe.id, self.buck.id, BORN, 5, None, "G2", year=2025, grant=grant)
        self.taken_over(None)

    def test_add_rabbit(self):
        """+ Lägg till kanin: the dialog names the mating, and the numbers are the buyer's, never the seller's 3."""
        self.login(self.other_owner.email)
        key = {"mother": "G1-2411", "father": "G2-2412", "birth_date": str(BORN)}
        suggested = self.client.get(f"{URL}/suggest-number", query_string=key)
        self.assertEqual(suggested.status_code, 200, suggested.get_json())
        self.assertEqual(
            (suggested.get_json()["suggested"], suggested.get_json()["open_mating"]),
            ("G2-2511", {"id": self.mating.id, "breed_date": str(MATED)}),
        )
        response = self.client.post(URL, json=self.body(open_mating_id=self.mating.id))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(response.get_json()["breeding"], {"id": self.mating.id, "litter_number": 1, "created": False})
        self.taken_over(1)

    def test_the_sellers_number_is_not_the_buyers_even_when_it_fits(self):
        # Litters 1 and 7 of the buyer's year around the birth: the seller's 3 would keep the order
        for day, number in ((-90, 1), (90, 7)):
            db.Breeding.create(breeding_herd_id=self.g2, birth_date=BORN + timedelta(days=day), litter_number=number)
        self.login(self.other_owner.email)
        response = self.client.post(URL, json=self.body(paper_number="G2-2521"))
        self.assertEqual(response.status_code, 201, response.get_json())
        self.taken_over(2)

    def test_add_litter_in_min_besattning(self):
        """+ Ny kull: suggest-number names the mating (above), and Registrera födsel writes on it."""
        self.login(self.other_owner.email)
        response = self.client.post(
            f"/api/v2/breeding/{self.mating.id}/birth",
            json={"date": str(BORN), "litter_size": 5, "parents": {"mother": "G1-2411", "father": "G2-2412"}},
        )
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(response.get_json()["breed_notes"], NOTE)
        self.taken_over(1)

    def test_suggest_number_names_the_mating_of_a_litter_too_young_for_its_rabbits(self):
        """+ Ny kull registers a litter a few days old: the 42 days are the rabbits' rule, not the birth's."""
        self.login(self.other_owner.email)
        key = {"mother": "G1-2411", "father": "G2-2412", "birth_date": str(BORN)}
        with mock.patch("utils.registration.MIN_PROMOTE_AGE_DAYS", 100_000):
            refused = self.client.get(f"{URL}/suggest-number", query_string=key)
            self.assertEqual((refused.status_code, refused.get_json()["title"]), (422, "too_young"))
            self.assertEqual(refused.get_json()["open_mating"], {"id": self.mating.id, "breed_date": str(MATED)})
            _void(self.sale, self.owner)
            self.sell(self.g1, g5 := db.Herd.create(genebank=self.g1.genebank, herd="G5"), SOLD - timedelta(days=5))
            self.sell(g5, self.g2)
            refused = self.client.get(f"{URL}/suggest-number", query_string=key)
            self.assertEqual((refused.status_code, refused.get_json()["title"]), (409, "mating_in_other_herd"))
            self.login(self.owner.email)  # without the right to the doe's herd nothing is told of the mating
            refused = self.client.get(f"{URL}/suggest-number", query_string=key)
            self.assertEqual(refused.status_code, 403)
            self.assertNotIn("open_mating", refused.get_json())

    def test_the_first_litter_question_is_about_the_buyers_year(self):
        self.login(self.other_owner.email)
        for litter in ({"breeding_id": self.mating.id}, {"mother": "G1-2411", "father": "G2-2412"}):
            with self.subTest(litter=litter):
                response = self.client.get(
                    "/api/v2/breeding/first-litter", query_string={"herd": "G2", "birth_date": str(BORN), **litter}
                )
                self.assertEqual((response.status_code, response.get_json()["ask"]), (200, True))
        self.untouched()

    def test_the_renumber_explanation_counts_the_mating_in_the_buyers_herd(self):
        db.Breeding.create(breeding_herd_id=self.g2, birth_date=BORN + timedelta(days=90), litter_number=1)
        self.login(self.other_owner.email)
        response = self.client.get(
            "/api/v2/breeding/renumber-explanation",
            query_string={"herd": "G2", "birth_date": str(BORN), "mother": "G1-2411", "father": "G2-2412"},
        )
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertTrue(response.get_json()["blocked"])
        self.assertEqual(response.get_json()["link"]["mating"], self.mating.id)
        self.untouched()

    # Another father or date: never the seller's mating

    def test_another_father_or_date_is_refused_naming_the_herd_that_can_remove_the_mating(self):
        other_buck = self.adult(self.g2, "G2-2413", "male")
        ends = MATED + timedelta(days=38)
        remove = (
            f"Honan har en parning {MATED} i G1 utan registrerad födsel, som räknas som dräktighet till och med "
            f"{ends}. Kontrollera datumen. Blev parningen ingen kull, be den besättningen ta bort den först."
        )
        for changes, text in (
            ({"father": other_buck}, f"Honan har en parning {MATED} i G1 inom dräktighetstiden"),
            ({"born": MATED + timedelta(days=45)}, remove),
        ):
            with self.subTest(changes=list(changes)), self.assertRaises(IndividualRefused) as refused:
                self.buyer_adds(**changes)
            self.assertEqual(str(refused.exception), text)
        self.untouched()

    def test_the_buyers_new_mating_inside_the_gestation_says_whose_mating_is_in_the_way(self):
        self.login(self.other_owner.email)
        response = self.client.post(
            "/api/v2/breeding",
            json={"mother": "G1-2411", "father": "G2-2412", "date": str(SOLD), "breeding_herd": "G2"},
        )
        self.assertEqual(response.status_code, 400, response.get_json())
        self.assertIn(f"Honan har en parning {MATED} i G1 utan registrerad födsel", response.get_json()["detail"])
        self.assertIn("be den besättningen ta bort den först", response.get_json()["detail"])
        self.untouched()

    def test_the_sellers_mating_registered_again_by_the_buyer_says_where_it_is(self):
        """+ Ny kull born before the sale estimates the seller's own mating date: a mating the buyer cannot see."""
        self.login(self.other_owner.email)
        body = {"mother": "G1-2411", "father": "G2-2412", "date": str(MATED), "breeding_herd": "G2"}
        response = self.client.post("/api/v2/breeding", json=body)
        self.assertEqual(
            (response.status_code, response.get_json()["detail"]),
            (409, f"Parningen {MATED} är redan registrerad i besättning G1."),
        )
        self.untouched()

    # Who and when

    def test_the_seller_and_a_third_herd_are_refused(self):
        with self.assertRaises(IndividualRefused) as refused:
            self.add()
        self.assertEqual(str(refused.exception), SOLD_BEFORE_BIRTH)
        with self.assertRaises(IndividualRefused):
            self.add(self.user("owner3", ("owner", self.m3.id)), herd="G2")
        self.login(self.owner.email)
        response = self.client.post(
            f"/api/v2/breeding/{self.mating.id}/birth", json={"date": str(BORN), "litter_size": 5}
        )
        self.assertEqual((response.status_code, response.get_json()["detail"]), (403, SOLD_BEFORE_BIRTH))
        self.untouched()

    def test_a_seller_that_bought_the_doe_back_is_asked_for_the_purchase(self):
        self.sell(self.g2, self.g1, BORN + timedelta(days=1))
        with self.assertRaises(IndividualRefused) as refused:
            self.add()
        self.assertEqual(str(refused.exception), mother_outside_herd_at_birth("G1", BORN))
        self.untouched()

    def test_born_before_the_sale_is_the_sellers_litter(self):
        db.HerdTracking.update(herd_tracking_date=BORN + timedelta(days=1)).where(
            db.HerdTracking.id == self.sale.id
        ).execute()
        with self.assertRaises(IndividualRefused):
            self.buyer_adds()
        self.untouched()
        litter = self.add()
        self.assertEqual((litter.id, litter.breeding_herd_id.herd), (self.mating.id, "G1"))
        self.assertEqual(litter.breed_notes, SELLERS_NOTE)

    def refused_to_the_manager(self, user, herd, where, **options):
        """`user` registers the litter in `herd` and is told that the mating is in `where`, on every way in."""
        text = f"Parningen {MATED} är registrerad i besättning {where}. Kontakta genbanksansvarig."
        with self.assertRaises(IndividualRefused) as refused:
            self.add(user, herd=herd, **options)
        self.assertEqual(str(refused.exception), text)
        self.login(user.email)
        born = options.get("born", BORN)
        response = self.client.post(URL, json=self.body(birth_date=str(born), paper_number=f"{herd}-2511"))
        self.assertEqual((response.status_code, response.get_json()["detail"]), (409, text))
        response = self.client.post(
            f"/api/v2/breeding/{self.mating.id}/birth", json={"date": str(born), "litter_size": 5}
        )
        self.assertEqual(response.status_code, 400, response.get_json())

    def test_a_doe_sold_twice_goes_to_the_manager(self):
        g5 = db.Herd.create(genebank=self.g1.genebank, herd="G5")
        _void(self.sale, self.owner)
        self.sell(self.g1, g5, SOLD - timedelta(days=5))
        self.sell(g5, self.g2)
        self.refused_to_the_manager(self.other_owner, "G2", "G1")
        self.untouched()

    def test_a_sale_registered_afterwards_before_the_buyers_makes_it_no_sale_from_the_mating(self):
        """G1 to G2 is corrected to G1 to G5 to G2: the sale to G2 still says from G1, but she came from G5."""
        db.Herd.create(genebank=self.g1.genebank, herd="G5")
        event = {"kind": "TRANSFER", "date": str(SOLD - timedelta(days=5)), "herd": "G5"}
        ht.correct_herd_tracking(self.doe, self.manager, uuid.uuid4(), [], [event])
        self.assertEqual(db.HerdTracking.get_by_id(self.sale.id).from_herd_id, self.g1.id)
        self.refused_to_the_manager(self.other_owner, "G2", "G1")
        self.untouched()

    def test_a_buyer_that_sold_the_doe_and_bought_her_back_goes_to_the_manager(self):
        g5 = db.Herd.create(genebank=self.g1.genebank, herd="G5")
        self.sell(self.g2, g5, SOLD + timedelta(days=2))
        self.sell(g5, self.g2, SOLD + timedelta(days=4))
        self.refused_to_the_manager(self.other_owner, "G2", "G1")
        self.untouched()

    def test_a_voided_sale_in_between_makes_it_a_sale_from_the_mating(self):
        """The sale to G2 says from G5, but the one to G5 is voided: she came from G1."""
        g5 = db.Herd.create(genebank=self.g1.genebank, herd="G5")
        _void(self.sale, self.owner)
        wrong = self.sell(self.g1, g5, SOLD - timedelta(days=5))
        self.sell(g5, self.g2)
        _void(wrong, self.owner)
        self.buyer_adds()
        self.taken_over(None)

    def test_a_doe_sold_on_the_day_she_was_mated_or_back_from_another_herd_since(self):
        g5 = db.Herd.create(genebank=self.g1.genebank, herd="G5")
        day = timedelta(days=1)
        for name, moves in (
            ("same day", [(self.g1, self.g2, MATED)]),
            ("back", [(self.g1, g5, MATED + day), (g5, self.g1, MATED + 2 * day), (self.g1, self.g2, SOLD)]),
        ):
            with self.subTest(name), db.DATABASE.atomic() as tx:
                _void(self.sale, self.owner)
                for move in moves:
                    self.sell(*move)
                self.buyer_adds()
                self.taken_over(None)
                tx.rollback()

    def test_a_sale_the_manager_registers_afterwards_counts_but_a_moved_origin_does_not(self):
        """The inbox's back-dated paper sale is a TRANSFER written by correct_herd_tracking; a CORRECTION is no sale."""
        _void(self.sale, self.owner)
        for kind, taken in (("CORRECTION", False), ("TRANSFER", True)):
            event = {"kind": kind, "date": str(SOLD), "herd": "G2"}
            rows = ht.correct_herd_tracking(self.doe, self.manager, uuid.uuid4(), [], [event])
            with self.subTest(kind=kind):
                if taken:
                    self.buyer_adds()
                    self.taken_over(None)
                else:
                    with self.assertRaises(IndividualRefused) as refused:
                        self.buyer_adds()
                    self.assertIn("är registrerad i besättning G1. Kontakta genbanksansvarig.", str(refused.exception))
                    self.untouched()
                    _void(rows[0], self.manager)

    def test_only_the_manager_registers_the_litter_of_a_doe_sold_outside_the_association(self):
        """As Registrera födsel already does: the sale moves nothing, a litter the manager registers in GX1 does."""
        gx1 = db.Herd.get_or_none(db.Herd.herd == "GX1") or db.Herd.create(genebank=self.g1.genebank, herd="GX1")
        _void(self.sale, self.owner)
        self.sell(self.g1, gx1)
        with self.assertRaises(IndividualRefused):
            self.buyer_adds()
        with self.assertRaises(IndividualRefused):
            self.add(self.owner, herd="GX1")
        self.untouched()
        litter = self.add(self.manager, herd="GX1")
        self.assertEqual((litter.id, litter.breeding_herd_id.herd, litter.breed_notes), (self.mating.id, "GX1", NOTE))

    def test_a_mating_of_the_other_genebank_is_not_taken_over(self):
        self.assertEqual(ic.open_mating(self.g2, self.doe, self.buck, BORN), self.mating)
        with db.DATABASE.atomic() as tx:  # a herd of the other genebank: no trigger lets one through today
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            db.Herd.update(genebank=self.m3.genebank).where(db.Herd.id == self.g1.id).execute()
            self.assertIsNone(ic.open_mating(self.g2, self.doe, self.buck, BORN))
            tx.rollback()

    def test_a_mating_with_rabbits_in_it_is_not_taken_over(self):
        """
        An old row without a birth date: its rabbits carry the seller's number and origin, and stay with it. A voided
        one too (the old unpromote left the litter on it): the buyer's litter could then never get a number.
        """
        kit = make_individual(self.g1, "G1-2531", BORN)
        elsewhere = f"Parningen {MATED} är registrerad i besättning G1. Kontakta genbanksansvarig."
        for voided in (False, True):
            db.Individual.update(breeding=self.mating.id, voided=voided).where(db.Individual.id == kit.id).execute()
            with self.subTest(voided=voided):
                with self.assertRaises(IndividualRefused) as refused:
                    self.buyer_adds()
                self.assertEqual(str(refused.exception), elsewhere)
                self.login(self.other_owner.email)
                response = self.client.post(URL, json=self.body())
                self.assertEqual((response.status_code, response.get_json()["detail"]), (409, elsewhere))
                self.login(self.manager.email)
                born = self.client.post(
                    f"/api/v2/breeding/{self.mating.id}/birth", json={"date": str(BORN), "litter_size": 5}
                )
                self.assertEqual(born.status_code, 400, born.get_json())
                self.untouched()

    # Undoing

    def test_an_undone_sale_leaves_the_mating_with_the_seller(self):
        ht.void_herd_tracking(self.sale.id, self.owner, "Fel kanin")
        with self.assertRaises(IndividualRefused):
            self.buyer_adds()
        self.untouched()
        litter = self.add()
        self.assertEqual((litter.id, litter.breed_notes), (self.mating.id, SELLERS_NOTE))

    def test_the_seller_cannot_undo_the_sale_once_the_litter_is_registered(self):
        self.buyer_adds()
        with self.assertRaises(ht.HerdTrackingError) as refused:
            ht.void_herd_tracking(self.sale.id, self.owner, "Fel kanin")
        self.assertIn("Kaninen har en parning eller kull registrerad efter försäljningen", refused.exception.detail)
        self.taken_over(None)

    def test_an_undone_registration_opens_the_mating_in_the_buyers_herd_without_the_sellers_number(self):
        self.login(self.other_owner.email)
        rabbit = self.client.post(URL, json=self.body()).get_json()["individual"]
        undone = self.client.post(f"{URL}/{rabbit['id']}/undo-registration", json={"number": rabbit["number"]})
        self.assertEqual(undone.status_code, 200, undone.get_json())
        (mating,) = self.matings()
        self.assertEqual(
            (mating.id, mating.breeding_herd_id.herd, mating.birth_date, mating.litter_number, mating.breed_notes),
            (self.mating.id, "G2", None, None, NOTE),
        )
        litter = self.buyer_adds()
        self.assertEqual((litter.id, litter.breed_notes), (self.mating.id, NOTE))

    def test_a_mating_open_again_with_the_buyer_does_not_follow_the_doe_to_the_next_herd(self):
        """She was mated in G1, not in G2: G5's litter must not say that she was mated in G2."""
        _void(self.sale, self.owner)
        self.sell(self.g1, self.g2, MATED + timedelta(days=28))
        g5 = db.Herd.create(genebank=self.g1.genebank, herd="G5")
        next_owner = self.user("owner5", ("owner", g5.id))
        born = MATED + timedelta(days=36)

        def open_with_the_buyer():
            (mating,) = self.matings()
            self.assertEqual(
                (mating.id, mating.breeding_herd_id.herd, mating.birth_date, mating.breed_notes),
                (self.mating.id, "G2", None, NOTE),
            )

        self.login(self.other_owner.email)
        rabbit = self.client.post(URL, json=self.body()).get_json()["individual"]
        undone = self.client.post(f"{URL}/{rabbit['id']}/undo-registration", json={"number": rabbit["number"]})
        self.assertEqual(undone.status_code, 200, undone.get_json())
        open_with_the_buyer()
        resale = self.sell(self.g2, g5, MATED + timedelta(days=35))
        self.refused_to_the_manager(next_owner, "G5", "G2", born=born)
        open_with_the_buyer()

        _void(resale, self.owner)
        self.buyer_adds()  # the buyer registers it again, and deletes the litter but not the mating
        self.login(self.other_owner.email)
        deleted = self.client.delete(f"/api/v2/breeding/{self.mating.id}?roster=0&mating=keep")
        self.assertEqual(deleted.status_code, 204, deleted.get_json())
        self.sell(self.g2, g5, MATED + timedelta(days=35))
        self.refused_to_the_manager(next_owner, "G5", "G2", born=born)
        open_with_the_buyer()
        self.assertEqual(self.buyer_adds().id, self.mating.id)  # born in G2 after all

    # Meanwhile

    def test_a_refusal_after_the_birth_was_written_leaves_the_mating_with_the_seller(self):
        self.login(self.other_owner.email)
        with mock.patch("utils.registration.digital_holder", return_value=self.doe):
            response = self.client.post(URL, json=self.body())
        self.assertEqual(response.status_code, 409, response.get_json())
        self.untouched()
        with (
            mock.patch.object(ic.WriteContext, "record", side_effect=IndividualRefused("Nej")),
            self.assertRaises(IndividualRefused),
        ):
            self.buyer_adds()
        self.untouched()

    def test_a_mating_the_seller_changed_before_the_lock_is_refused(self):
        seen = db.Breeding.get_by_id(self.mating.id)
        db.Breeding.update(birth_notes="Ingen kull").where(db.Breeding.id == self.mating.id).execute()
        with mock.patch.object(ic, "open_mating", return_value=seen), self.assertRaises(IndividualRefused) as refused:
            self.buyer_adds()
        self.assertEqual(str(refused.exception), ic.LITTER_CHANGED)
        self.login(self.other_owner.email)
        with mock.patch("utils.registration.open_mating", return_value=seen):
            response = self.client.post(URL, json=self.body())
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "mating_changed"))
        self.untouched()

    def test_a_sale_corrected_before_the_lock_is_refused(self):
        """The doe still stands in G2 on the birth date, but no longer by a sale from G1."""
        _void(self.sale, self.owner)
        event = {"kind": "CORRECTION", "date": str(SOLD), "herd": "G2"}
        ht.correct_herd_tracking(self.doe, self.manager, uuid.uuid4(), [], [event])
        self.login(self.other_owner.email)
        with mock.patch("utils.registration.open_mating", return_value=self.mating):  # as read before the correction
            response = self.client.post(URL, json=self.body())
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "mating_changed"))
        self.untouched()

    # The reminder

    def mating_row(self, herd="G1", owner=None):
        rows = da.get_breeding_events_with_ind(herd, (owner or self.owner).uuid)
        return next(row for row in rows if row["id"] == self.mating.id)

    def test_the_sellers_mating_says_whether_the_doe_left_before_a_birth_there(self):
        """Mated 30 days before BORN: a sale from day 26 on may have come after a birth the seller registers."""
        for sold, moved in ((MATED + timedelta(days=26), True), (MATED + timedelta(days=27), False)):
            _void(self.sale, self.owner)
            self.sale = self.sell(self.g1, self.g2, sold)
            with self.subTest(sold=str(sold)):
                self.assertIs(self.mating_row()["mother_moved"], moved)
        _void(self.sale, self.owner)
        self.assertIs(self.mating_row()["mother_moved"], False)

    def test_the_buyers_reopened_mating_is_the_buyers_when_the_doe_is_sold_on(self):
        """She came on day 28 and left on day 35: the litter may have been born with the buyer."""
        _void(self.sale, self.owner)
        self.sell(self.g1, self.g2, MATED + timedelta(days=28))
        self.login(self.other_owner.email)
        rabbit = self.client.post(URL, json=self.body()).get_json()["individual"]
        undone = self.client.post(f"{URL}/{rabbit['id']}/undo-registration", json={"number": rabbit["number"]})
        self.assertEqual(undone.status_code, 200, undone.get_json())
        g5 = db.Herd.create(genebank=self.g1.genebank, herd="G5")
        self.sell(self.g2, g5, MATED + timedelta(days=35))
        row = self.mating_row("G2", self.other_owner)
        self.assertEqual((row["birth_date"], row["mother_moved"]), (None, False))


del LitterTest  # collected in its own module
