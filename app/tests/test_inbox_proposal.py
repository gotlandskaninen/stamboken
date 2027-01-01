"""The checks behind the image reading's proposal (utils/inbox_proposal.py): each rule with a case it accepts and a
case it must not turn into a confident field.

A synthetic registry of three generations in made-up herds (G9001–G9004, and M9005 in the other genebank). The
interpreter's answers are canned dicts in the shape of inbox_interpreter.SCHEMA. No real certificate or number.
"""

from datetime import date
from types import SimpleNamespace
from unittest import TestCase, mock

import utils.database as db
import utils.inbox_proposal as inbox_proposal
from utils.herd_tracking import buyer_contact_fields
from utils.inbox_proposal import build_proposal, sale_part

from tests.database_test import DatabaseTest
from tests.ht_helpers import ht_row, make_individual


def ancestor(herd="", individual="", name=""):
    return {"genbanksnr": herd, "ar_kull_individ": individual, "namn": name}


def reading(**changes):
    """The certificate of a new rabbit, G9001-2511, read right: mother G9001-2211, father G9003-2311."""
    base = {
        "genbanksnr": "G9001",
        "ar_kull_individ": "2511",
        "intygsnummer": "SYN-501",
        "fodelsedatum": "250510",
        "kon": "Hona",
        "namn": "Testa",
        "farg": "bleighe",
        "fodda_i_kullen": "5 st",
        "levande_efter_6_veckor": "4",
        "mor": ancestor("G9001", "2211", "Mira"),
        "far": ancestor("G9003", "2311", "Max"),
        "morfar": ancestor("G9004", "2011"),
        "mormor": ancestor("G9004", "2112"),
        "farfar": ancestor("G9003", "2011"),
        "farmor": ancestor("G9003", "2112"),
        "overstruket": [],
    }
    return {**base, **changes}


class ProposalTest(DatabaseTest):
    def setUp(self):
        super().setUp()
        gotland, mellerud = self.genebanks
        self.h = {code: db.Herd.create(genebank=gotland, herd=code) for code in ("G9001", "G9002", "G9003", "G9004")}
        self.h["M9005"] = db.Herd.create(genebank=mellerud, herd="M9005")
        # Founders: the grandparents, and the parents of a buck that is not the father.
        founders = [
            ("G9003", "G9003-2011", "male"),
            ("G9003", "G9003-2112", "female"),
            ("G9004", "G9004-2011", "male"),
            ("G9004", "G9004-2112", "female"),
            ("G9002", "G9002-2011", "male"),
            ("G9002", "G9002-2112", "female"),
        ]
        self.r = {n: make_individual(self.h[h], n, date(2020, 5, 1), sex=s) for h, n, s in founders}
        sisters = [("G9001-2211", "female", "Mira"), ("G9001-2212", "female", "Sara")]
        self.mother = self.litter("G9001", "G9004-2112", "G9004-2011", date(2022, 3, 10), sisters)[0]
        ht_row("BIRTH", herd=self.h["G9001"], individual=self.mother, herd_tracking_date=date(2022, 3, 10))
        siblings = [("G9003-2311", "male", "Max"), ("G9003-2312", "male", "Mats"), ("G9003-2313", "female", "Maja")]
        self.father = self.litter("G9003", "G9003-2112", "G9003-2011", date(2023, 4, 1), siblings)[0]
        # Another buck with the father's individual digits, one herd digit away, and other parents.
        self.litter("G9002", "G9002-2112", "G9002-2011", date(2023, 4, 2), [("G9002-2311", "male", "Max")])
        # The other genebank: the only buck whose number ends in 2399.
        mellerud_buck = make_individual(self.h["M9005"], "M9005-2399", date(2023, 4, 1), sex="male")
        self.r[mellerud_buck.number] = mellerud_buck

    def litter(self, herd, mother, father, born, rabbits, size=None, number=1, **extra):
        breeding = db.Breeding.create(
            breeding_herd_id=self.h[herd],
            mother=self.r[mother],
            father=self.r[father],
            birth_date=born,
            breed_date=date.fromordinal(born.toordinal() - 31),
            litter_size=size or max(len(rabbits), 1),
            litter_size6w=size or max(len(rabbits), 1),
            litter_number=number,
        )
        made = []
        for number, sex, name, *rest in rabbits:
            extra = {"certificate": f"C-{number}", **(rest[0] if rest else {})}
            rabbit = db.Individual.create(
                origin_herd=self.h[herd], breeding=breeding, number=number, sex=sex, name=name, **extra
            )
            self.r[number] = rabbit
            made.append(rabbit)
        return made or [breeding]

    def propose(self, raw, genebank=0, herd="G9001"):
        proposal = build_proposal(raw, self.genebanks[genebank].id, self.h[herd].id if herd else None)
        for key, field in proposal["fields"].items():  # the guarantee: nothing unsure carries a value
            if field["source"] in ("avviker", "osäker"):
                self.assertIsNone(field["value"], key)
            else:
                self.assertIn(field["source"], ("läst", "härlett"), key)
                self.assertIsNotNone(field["value"], key)
        return proposal

    def source(self, proposal, key):
        field = proposal["fields"].get(key)
        return field and (field["source"], field["value"])

    def texts(self, proposal, ok=None):
        return [c["text"] for c in proposal["checks"] if ok is None or c["ok"] is ok]


class TestNormalise(ProposalTest):
    """Rule 1: numbers with or without spaces and letter, dates in both handwritten forms, "st" in counts."""

    def test_spaces_and_both_date_forms(self):
        for written in ("250510", "10/5-25", "10/5 2025", "2025-05-10"):
            with self.subTest(written):
                proposal = self.propose(
                    reading(
                        fodelsedatum=written,
                        genbanksnr="G 9001",
                        ar_kull_individ="25 11",
                        mor=ancestor("9001", "2211", "Mira"),
                    )
                )
                self.assertEqual(self.source(proposal, "birth_date"), ("läst", "2025-05-10"))
                self.assertEqual(self.source(proposal, "paper_number"), ("läst", "G9001-2511"))
                self.assertEqual(self.source(proposal, "mother"), ("läst", "G9001-2211"))
                self.assertEqual(self.source(proposal, "litter_size"), ("läst", 5))

    def test_what_does_not_parse_is_unsure(self):
        for written in ("10/5", "99/99-25", "251340", "10 maj", "1/1-35"):
            with self.subTest(written):
                proposal = self.propose(reading(fodelsedatum=written))
                self.assertEqual(self.source(proposal, "birth_date"), ("osäker", None))
                self.assertEqual(proposal["fields"]["birth_date"]["read"], written)
        proposal = self.propose(reading(fodda_i_kullen="fem"))
        self.assertEqual(self.source(proposal, "litter_size"), ("osäker", None))


class TestGenebank(ProposalTest):
    """Rule 2: only the item's genebank is searched."""

    def test_the_items_genebank_is_searched(self):
        self.assertEqual(self.source(self.propose(reading()), "father"), ("läst", "G9003-2311"))

    def test_the_other_genebanks_numbers_are_never_matched(self):
        # M9005-2399 is in Mellerud; on a Gotland certificate "G9005 2399" (or "M9005") must not find it.
        for herd in ("G9005", "M9005", "9005"):
            with self.subTest(herd):
                proposal = self.propose(reading(far=ancestor(herd, "2399")))
                self.assertEqual(self.source(proposal, "father"), ("osäker", None))
                why = "hör till en annan genbank" if herd == "M9005" else "finns inte i Stamboken"  # #786
                self.assertIn(f"Far: {herd} 2399 {why}.", self.texts(proposal, False))
        # And a Gotland reading on a Mellerud item finds nothing at all.
        proposal = self.propose(reading(), genebank=1, herd="M9005")
        for key in ("mother", "father", "paper_number"):
            self.assertEqual(self.source(proposal, key), ("osäker", None), key)

    def test_a_letter_that_is_not_the_genebanks_is_named(self):
        # Which is wrong, the reading or the item's genebank, the handler sees on the photo.
        proposal = self.propose(reading(), genebank=1, herd="M9005")
        named = "Individnumret börjar med G på intyget, men genbankens nummer börjar med M."
        self.assertEqual(proposal["checks"][0], {"ok": False, "text": named})
        proposal = self.propose(reading(genbanksnr="M9001"))
        self.assertIn(
            "Individnumret börjar med M på intyget, men genbankens nummer börjar med G.", self.texts(proposal)
        )
        self.assertEqual(self.source(proposal, "paper_number")[0], "härlett")  # a letter not the genebank's
        for herd in ("G9001", "9001", "g9001", "Nr 9001"):
            with self.subTest(herd):
                self.assertNotIn("börjar med", " ".join(self.texts(self.propose(reading(genbanksnr=herd)))))
        unreadable = self.propose(reading(genbanksnr="M9001", ar_kull_individ="??"))  # the letter still speaks
        self.assertIn(
            "Individnumret börjar med M på intyget, men genbankens nummer börjar med G.", self.texts(unreadable)
        )
        struck = self.propose(reading(genbanksnr="M9001", overstruket=["genbanksnr"]))
        self.assertNotIn("börjar med", " ".join(self.texts(struck)))

    def test_an_item_without_a_genebank_searches_the_one_its_letter_names(self):
        # A mail from an address not in the member register has no genebank: the letter read points to one.
        self.assertEqual(self.source(build_proposal(reading(), None), "father"), ("läst", "G9003-2311"))
        proposal = build_proposal(reading(genbanksnr="9001"), None)  # no letter read: no genebank to search
        self.assertEqual(self.source(proposal, "father"), ("osäker", None))


class TestPedigree(ProposalTest):
    """Rule 3: a parent is confirmed by its own parents in the registry; grandparents only under a confirmed one."""

    def test_confirmed_parents_and_their_parents(self):
        proposal = self.propose(reading(farmor=ancestor()))  # an empty grandparent comes from the registry
        self.assertEqual(self.source(proposal, "mother"), ("läst", "G9001-2211"))
        self.assertEqual(self.source(proposal, "father"), ("läst", "G9003-2311"))
        self.assertEqual(self.source(proposal, "farfar"), ("läst", "G9003-2011"))
        self.assertEqual(self.source(proposal, "farmor"), ("härlett", "G9003-2112"))
        self.assertIn("Mor och far finns i Stamboken med intyg.", self.texts(proposal, True))

    def test_a_misread_parent_whose_grandparents_disagree_flags_its_branch(self):
        # G9002-2311 exists, but its parents are not the farfar and farmor the certificate shows.
        proposal = self.propose(reading(far=ancestor("G9002", "2311", "Max")))
        for key in ("father", "farfar", "farmor"):
            self.assertEqual(self.source(proposal, key), ("avviker", None), key)
        self.assertEqual(proposal["fields"]["farfar"]["registry"], "G9002-2011")
        self.assertEqual(self.source(proposal, "mother"), ("läst", "G9001-2211"))  # the other branch stands
        self.assertNotIn("Mor och far finns i Stamboken med intyg.", self.texts(proposal))

    def test_no_grandparent_to_compare_leaves_the_parent_unsure(self):
        proposal = self.propose(reading(farfar=ancestor(), farmor=ancestor("G", "oläsligt")))
        self.assertEqual(self.source(proposal, "father"), ("osäker", None))
        self.assertNotIn("farfar", proposal["fields"])
        # A founder: the registry has no parents to compare with.
        proposal = self.propose(reading(far=ancestor("G9003", "2011"), farfar=ancestor(), farmor=ancestor()))
        self.assertEqual(self.source(proposal, "father"), ("osäker", None))

    def test_a_grandparent_read_as_its_own_parent_is_a_misread(self):
        # The model read the parents' boxes again for the mother's parents: no rabbit is its own parent, so the
        # registry is not against the certificate. Morfar as the father is a real mating, and named nowhere.
        proposal = self.propose(reading(morfar=ancestor("G9003", "2311"), mormor=ancestor("G9001", "2211")))
        for key in ("mother", "morfar", "mormor"):
            self.assertEqual(self.source(proposal, key), ("osäker", None), key)
            self.assertNotIn("registry", proposal["fields"][key], key)
        self.assertIn(
            "Mor: mormor är inläst med mors eget nummer, så tolkningen har troligen tagit fel ruta.",
            self.texts(proposal, False),
        )
        self.assertNotIn("far- och morföräldrarna på intyget", " ".join(self.texts(proposal)))
        self.assertEqual(self.source(proposal, "father"), ("läst", "G9003-2311"))  # the other branch stands
        # Her litter with the confirmed father, born the date read, is listed; she is not taken from it.
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)
        proposal = self.propose(reading(mormor=ancestor("G9001", "2211")))
        self.assertEqual(self.source(proposal, "mother"), ("osäker", None))
        self.assertIn(
            "Kull i Stamboken: född 2025-05-10, far G9003-2311, mor G9001-2211, 5 födda.", self.texts(proposal)
        )

    def test_a_misread_box_near_the_parent_is_caught_and_the_other_box_still_counts(self):
        # Mormor one character from the mother finds her too, and so do both boxes copying her.
        for morfar, named in (
            (ancestor("G9004", "2011"), "mormor är inläst"),
            (ancestor("G9001", "2211"), "morfar och mormor är inlästa"),
        ):
            proposal = self.propose(reading(morfar=morfar, mormor=ancestor("G9011", "2211")))
            self.assertIn(f"Mor: {named} med mors eget nummer", " ".join(self.texts(proposal, False)))
        proposal = self.propose(reading(mormor=ancestor("G9011", "2211")))
        self.assertEqual(self.source(proposal, "mother"), ("osäker", None))
        self.assertIn("Mor: mormor är inläst med mors eget nummer", " ".join(self.texts(proposal, False)))
        # Mormor repeats the mother and morfar the father, one herd digit off: the parents' row read again.
        proposal = self.propose(reading(morfar=ancestor("G9013", "2311"), mormor=ancestor("G9001", "2211")))
        self.assertEqual(self.source(proposal, "mother"), ("osäker", None))
        self.assertNotIn("far- och morföräldrarna på intyget", " ".join(self.texts(proposal)))
        # Farmor copies the father, but farfar, read on its own, is not G9002-2311's father: still a disagreement.
        named = ancestor("G9003", "2011", "Farfar på pappret")
        read = reading(far=ancestor("G9002", "2311", "Max"), farfar=named, farmor=ancestor("G9002", "2311"))
        proposal = self.propose(read)
        self.assertEqual(self.source(proposal, "father"), ("avviker", None))
        self.assertEqual(proposal["fields"]["farfar"]["name"], "Farfar på pappret")  # #809
        self.assertNotIn("name", proposal["fields"]["father"])
        self.assertEqual(proposal["fields"]["farfar"]["registry"], "G9002-2011")
        self.assertIn(
            "Farfar skiljer sig. På intyget står G9003-2011 Farfar på pappret."
            " I Stamboken har far G9002-2311 Max fadern G9002-2011.",
            self.texts(proposal, False),
        )

    def test_a_misread_box_does_not_lead_to_another_rabbits_litter(self):
        # The mother misread as Maja, whose mormor box repeats her, and morfar left empty: nothing else speaks
        # against Maja, but her one litter born that day must not fill in the parents.
        self.litter("G9003", "G9003-2313", "G9002-2311", date(2025, 5, 10), [], size=5)
        proposal = self.propose(
            reading(mor=ancestor("G9003", "2313"), morfar=ancestor(), mormor=ancestor("G9003", "2313"), far=ancestor())
        )
        self.assertEqual(self.source(proposal, "mother"), ("osäker", None))
        self.assertIsNone(self.source(proposal, "father"))
        self.assertNotIn("Mor och far är hämtade ur Stamboken, ur kullen född 2025-05-10.", self.texts(proposal))

    def test_a_parent_only_found_does_not_overrule_a_confirmed_one(self):
        # Maja's (or G9002-2311's) litter born that day is not the confirmed parent's: it may not make that one avviker.
        self.litter("G9003", "G9003-2313", "G9002-2311", date(2025, 5, 10), [], size=5)
        for role, changes in (
            ("father", {"mor": ancestor("G9003", "2313"), "morfar": ancestor(), "mormor": ancestor()}),
            ("mother", {"far": ancestor("G9002", "2311"), "farfar": ancestor(), "farmor": ancestor()}),
        ):
            with self.subTest(confirmed=role):
                proposal = self.propose(reading(**changes))
                confirmed = {"father": "G9003-2311", "mother": "G9001-2211"}[role]
                self.assertEqual(self.source(proposal, role), ("läst", confirmed))
                self.assertNotIn("avviker", [f["source"] for f in proposal["fields"].values()])

    def test_grandparents_are_never_proposed_without_their_parent(self):
        proposal = self.propose(reading(far=ancestor()))
        for key in ("farfar", "farmor"):
            self.assertNotIn(proposal["fields"].get(key, {}).get("source"), ("läst", "härlett"), key)

    def test_a_parent_with_a_littermate_of_its_sex_needs_its_name(self):
        # Max and Mats are brothers: the same parents, the same birth date, one digit apart.
        for name, source in (("", "osäker"), ("Mats", "osäker"), ("Max", "läst")):
            with self.subTest(name=name):
                proposal = self.propose(reading(far=ancestor("G9003", "2311", name)))
                self.assertEqual(self.source(proposal, "father")[0], source)
                if source == "osäker":
                    self.assertNotIn(self.source(proposal, "farfar"), [("läst", "G9003-2011")])
        proposal = self.propose(reading(far=ancestor("G9003", "2311")))
        self.assertIn("Far: G9003-2311 har ett kullsyskon, och namnet", " ".join(self.texts(proposal, False)))

    def test_a_kennel_name_shared_by_the_litter_does_not_doubt_the_parent(self):
        for number, name in (("G9003-2311", "Max von Ekudden"), ("G9003-2312", "Mats von Ekudden")):
            db.Individual.update(name=name).where(db.Individual.number == number).execute()
        for name, source in (("Max v. Ekudden", "läst"), ("Mats v. Ekudden", "osäker"), ("von Ekudden", "osäker")):
            with self.subTest(name=name):
                proposal = self.propose(reading(far=ancestor("G9003", "2311", name)))
                self.assertEqual(self.source(proposal, "father")[0], source)

    def test_a_littermate_of_the_other_sex_or_name_is_caught(self):
        for number, name in (("2312", "Max"), ("2313", "Max")):  # Mats is a brother, Maja a sister of Max
            with self.subTest(number):
                proposal = self.propose(reading(far=ancestor("G9003", number, name)))
                self.assertEqual(self.source(proposal, "father"), ("osäker", None))
                self.assertNotIn(self.source(proposal, "farfar"), [("läst", "G9003-2011")])

    def test_a_grandparent_near_several_numbers_confirms_nothing(self):
        # G9000 is one digit from G9002, G9003 and G9004, which all have a 2011.
        proposal = self.propose(reading(farfar=ancestor("G9000", "2011"), farmor=ancestor()))
        self.assertEqual(self.source(proposal, "father"), ("osäker", None))


# Two littermates of one sex, each a given name and a kennel name as the register has them. Both ways round, no
# reading made from the one's name may confirm the other. A reading a reviewer finds is a new row here or below.
LITTERMATES = [
    (("Lo", ""), ("Loke", "")),
    (("Lo", "av Berga"), ("Loke", "av Berga")),
    (("Lo", "av Berga"), ("Loke", "")),
    (("Bella", "av Berga"), ("Bellan", "av Berga")),
    (("Bella", "von Ekudden"), ("Stella", "")),
    (("Anna", ""), ("Annabella", "")),
    (("Anna Bella", "av Berga"), ("Annabella", "av Berga")),
    (("Bella", ""), ("Annabella", "von Ekudden")),
    (("Bo", "av Stora Boda"), ("Max", "av Stora Boda")),
    (("Bo", "av Stora Boda"), ("Max", "")),
    (("Boda", "av Boda"), ("Max", "")),
    (("Ida", "von Ekudden"), ("Annie", "v. Ekudden")),
    (("Max", "von Ekudden"), ("Mats", "v. Ekudden")),
    (("Max", "av Ekudden"), ("Mats", "v. Ekuden")),
    (("Max", ""), ("Mats", "von Ekudden")),
    (("Max", "von Ekudden"), ("Max", "")),
    (("Tim", ""), ("Tom", "")),
    (("Lisa", "av Berga"), ("Lina", "av Berga")),
    (("Kristina", ""), ("Christina", "")),
    (("Märta", ""), ("Mara", "")),
    (("Åsa", ""), ("Asa", "")),
    (("Gustav", "av Berga"), ("Greta", "av Berga")),
    (("Yvonne", "von Ekudden"), ("Max", "von Ekudden")),
    (("Anna-Lisa", "från Berga"), ("Anna-Karin", "från Berga")),
    (("Ekuddens Max", ""), ("Ekuddens Mats", "")),
    (("Ekuddens Max", ""), ("Mats", "")),
    (("Ekuddens Lo", ""), ("Lo", "")),
    (("Ekuddens Max", ""), ("Ekuddens Stella", "")),
    (("Ekuddens Vega", ""), ("Ekuddens Vera", "")),
    (("Ekuddens Lo", ""), ("Ekuddens Loke", "")),
    (("Ekuddens Lo", ""), ("Loke", "")),
    (("Ekuddens Bella", ""), ("Ekuddens Lilla Bella", "")),
    (("Ekuddens Lilla My", ""), ("Ekuddens Lilla Bo", "")),
    (("Ekuddens Max", ""), ("Ekudens Stella", "")),
    (("Ekuddens Max", ""), ("Ekuddens", "")),
    (("Ekuddens Max", ""), ("Ekuddens Max", "")),
    (("Max Ekudden", ""), ("Max", "")),
    (("Ekuddens Max", "av Berga"), ("Ekuddens Stella", "av Berga")),
    (("Lilla My", ""), ("My", "")),
    (("Max", ""), ("von Ekudden", "")),
    (("Boda", ""), ("Max", "av Boda")),
    (("Frans", ""), ("Fran", "")),  # a name that is also a particle
    (("Frans", "von Ekudden"), ("Fran", "von Ekudden")),
    (("Frank", ""), ("Från", "av Berga")),
    (("Vi", "av Berga"), ("V", "av Berga")),
    (("Aron", "av Berga"), ("Arno", "av Berga")),
    (("Ekuddens Aron", ""), ("Ekuddens Arno", "")),
    (("Liam", ""), ("Lima", "")),
    (("A", "v. Ekudden"), ("Annie", "v. Ekudden")),
    (("Stella A", ""), ("Stella Anna", "")),
    (("Frans", ""), ("Ekuddens Fran", "")),
    (("Frans", "av Berga"), ("Ekuddens Fran", "av Berga")),
    (("Vi", ""), ("Ekuddens V", "")),
    (("Ekuddens Fran", "av Berga"), ("Stella", "av Berga")),
    (("Ekuddens Fran", "av Berga"), ("Ekuddens", "av Berga")),
    (("Stora Bergas Tora", ""), ("Stora Bergas Saga", "")),
    (("Max Ekudden", ""), ("Max", "av Berga")),
    (("Annemarie", ""), ("Ann-Marie", "")),
    (("Ekuddens Annemarie", ""), ("Ekuddens Ann-Marie", "")),
]
# (read, the rabbit's name, its littermate's): the name read is the rabbit's own.
CONFIRMED = [
    ("Max", "Max", "Mats"),
    ("MAX", "Max", "Mats"),
    ("Max", "Max", None),
    ("Max", "Max von Ekudden", "Mats von Ekudden"),
    ("Max von Ekudden", "Max von Ekudden", "Mats von Ekudden"),
    ("Max v. Ekudden", "Max von Ekudden", "Mats von Ekudden"),
    ("Mats v. Ekudden", "Mats von Ekudden", "Max von Ekudden"),
    ("Max av Ekuden", "Max av Ekudden", "Mats v. Ekuden"),
    ("Max av Berga", "Max", "Mats"),
    ("Gustav av Berga", "Gustav av Berga", "Greta av Berga"),
    ("Greta av Berga", "Greta av Berga", "Gustav av Berga"),
    ("Yvonne von Ekudden", "Yvonne von Ekudden", "Max von Ekudden"),
    ("Bella", "Bella von Ekudden", "Stella"),
    ("Åke från Berga", "Åke från Berga", "Nils från Berga"),
    ("Ekuddens Max", "Ekuddens Max", "Ekuddens Stella"),
    ("Ekuddens Stella", "Ekuddens Stella", "Ekuddens Max"),
    ("Ekuddens Max", "Ekuddens Max", "Ekuddens Mats"),
    ("Ekuddens Max", "Ekuddens Max", "Ekuddens Lilla Stella"),
    ("Ekuddens Max", "Ekuddens Max", "Stella"),
    ("Ekuddens Lilla My", "Ekuddens Lilla My", "Ekuddens Lilla Bo"),
    ("Lill-Max", "Lill-Max", "Lill-Stina"),
    ("Anna-Lisa", "Anna-Lisa", "Anna-Karin"),
    ("Max fr. Berga", "Max från Berga", "Mats fr. Berga"),
    ("Max", "Max", "Stella A"),
    ("Max v. E.", "Max v. E.", "Stella v. E."),
    ("Stora Bergas Tora", "Stora Bergas Tora", "Stora Bergas Saga"),
    ("Fran von Ekudden", "Fran von Ekudden", "Stella von Ekudden"),
    ("Asta av Lilla Stallet", "Asta av Lilla Stallet", "Greta av Lilla Stallet"),  # "asta" is in no word of it
    ("Annabella", "Annabella", "Bella"),  # nothing is left out of or misread in "Bella" to give it
]
# The same, where the doubt stays. The first readings name both or neither; the rest are read right, and the doubt is
# the price of never confirming the littermate.
IN_DOUBT = [
    ("", "Max", "Mats"),
    ("2511", "Max", "Mats"),
    ("Max", None, "Mats"),
    ("", None, "Mats"),
    ("von Ekudden", "von Ekudden", "Mats"),  # the kennel name alone, also when the register has no more
    ("Max Mats", "Max", "Mats"),
    ("Max v. Ekudden, Mats v. Ekudden", "Max von Ekudden", "Mats von Ekudden"),
    ("Max v. Ekudden Mats", "Max von Ekudden", "Mats von Ekudden"),
    ("Maxx", "Max", "Stella"),
    ("Ekuddens", "Ekuddens Max", "Mats"),
    ("Ekuddens", "Ekuddens V", "Vi"),
    ("Ekuddens av Berga", "Ekuddens Fran av Berga", "Stella"),
    ("Bo av Stora Boda", "Bo av Stora Boda", "Max av Stora Boda"),  # a short name in the kennel name
    ("Bella av Berga", "Bella av Berga", "Bellan av Berga"),  # the littermate's, one letter short
    ("Vega", "Vega", "Vera"),  # the littermate's with one letter wrong
    ("Ekuddens Vega", "Ekuddens Vega", "Ekuddens Vera"),
    ("Jon von Ekudden", "Jon von Ekudden", "Max von Ekudden"),  # "von" with one letter wrong
    ("V. Max", "V. Max", "Stella"),  # as likely a kennel name alone
    ("Kristina", "Kristina", "Christina"),  # one name spelled two ways
    ("Annalisa", "Anna-Lisa", "Stella"),  # not word for word
    ("Soren", "Søren", "Stella"),
    ("Ekuddens", "Ekuddens Max", "Ekuddens Stella"),
    ("Max", "Ekuddens Max", "Ekuddens Stella"),
    ("Ekuddens Maxx", "Ekuddens Max", "Ekuddens Stella"),
    ("Ekudens Max", "Ekuddens Max", "Ekuddens Stella"),
    ("Ekuddens Max Stella", "Ekuddens Max", "Ekuddens Stella"),
    ("Max Ekudden", "Max Ekudden", "Stella Ekudden"),  # nothing says the last word is the kennel's
    ("Ekudden Max", "Max", "Stella"),  # the register without the kennel name
]
LETTERS = "abcdefghijklmnopqrstuvwxyzåäö"


def misreadings(given, kennels):
    """The name right, cut short, one letter wrong, two swapped or no given name; with and without a kennel name."""
    names = {given, *given.split()} | {given.replace("-", letter) for letter in ["", *LETTERS]}
    names |= {part for i in range(1, len(given)) for part in (given[:i], given[i:])}
    names |= {given[:i] + letter + given[i + 1 :] for i in range(len(given)) for letter in ["", *LETTERS]}
    names |= {given[:i] + letter + given[i:] for i in range(len(given) + 1) for letter in LETTERS}
    names |= {given[:i] + given[i + 1] + given[i] + given[i + 2 :] for i in range(len(given) - 1)}
    first, _, rest = given.partition(" ")  # a kennel name may come first: "Ekuddens Max"
    names |= {name for r in misreadings(rest, ()) for name in (r, f"{first} {r}")} if rest else set()
    alone = {part[:i] for k in kennels for part in (k, k.partition(" ")[2]) for i in range(1, len(part) + 1)}
    return names | {f"{name} {kennel}" for name in names for kennel in kennels} | alone


class TestLittermateNames(TestCase):
    """The doubt between two littermates of one sex, against every reading of the samples above (#453)."""

    def setUp(self):
        patched = mock.patch.object(inbox_proposal, "Individual")
        self.littermates = patched.start().select.return_value.where
        self.addCleanup(patched.stop)

    def confirms(self, read, own, other):
        rabbit = SimpleNamespace(id=1, breeding_id=1, number="G9003-2311", sex="male", name=own)
        self.littermates.return_value = [SimpleNamespace(sex="male", name=other)]
        return inbox_proposal._littermate_doubt(rabbit, read, "male") is None

    def test_no_reading_of_a_littermates_name_confirms_the_rabbit(self):
        for pair in LITTERMATES:
            kennels = {kennel for _, kennel in pair if kennel}
            for (own, own_kennel), (other, other_kennel) in (pair, pair[::-1]):
                names = [f"{own} {own_kennel}".strip(), f"{other} {other_kennel}".strip()]
                with self.subTest(rabbit=names[0], littermate=names[1]):
                    wrong = [r for r in sorted(misreadings(other, kennels)) if self.confirms(r, *names)]
                    self.assertEqual(wrong, [])

    def test_the_rabbits_own_name_confirms_it(self):
        for row in CONFIRMED:
            with self.subTest(row):
                self.assertTrue(self.confirms(*row))

    def test_a_name_that_may_be_either_is_in_doubt(self):
        for row in IN_DOUBT:
            with self.subTest(row):
                self.assertFalse(self.confirms(*row))


class TestNearestMatch(ProposalTest):
    """Rule 4: a number one character off gives the registry's number as härlett, never läst."""

    def test_one_character_off_is_derived(self):
        for herd, individual in (("G9013", "2311"), ("69003", "2311"), ("G9OO3", "23l1")):
            with self.subTest(f"{herd} {individual}"):
                proposal = self.propose(reading(far=ancestor(herd, individual, "Max")))
                self.assertEqual(self.source(proposal, "father"), ("härlett", "G9003-2311"))
                self.assertEqual(proposal["fields"]["father"]["read"], f"{herd} {individual}")

    def test_a_grandparent_one_character_off_says_which_number_was_read(self):  # #832, Codex 2026-12-30
        for herd, individual, number in (
            ("G9013", "2011", "G9013-2011"),
            ("G9013", "20 11", "G9013-2011"),
            ("9013", "20.11", "G9013-2011"),
            ("G9OO3", "2011", None),  # a letter read as a digit is a guess
        ):
            with self.subTest(f"{herd} {individual}"):
                proposal = self.propose(reading(farfar=ancestor(herd, individual, "Gustav")))
                self.assertEqual(self.source(proposal, "farfar"), ("härlett", "G9003-2011"))
                self.assertEqual(proposal["fields"]["farfar"].get("number"), number)
        for changes in ({}, {"farfar": ancestor("9003", "20 11")}, {"far": ancestor("G9013", "2311", "Max")}):
            with self.subTest(changes):  # the registry's own number, and a parent, which has a box of its own
                fields = self.propose(reading(**changes))["fields"]
                self.assertFalse([key for key in ("father", "farfar") if "number" in fields[key]])

    def test_the_parents_of_a_parent_one_character_off_differ_all_the_same(self):  # #856
        changes = {"far": ancestor("G9013", "2311", "Max"), "farfar": ancestor("G9002", "2011", "Gustav")}
        proposal = self.propose(reading(**changes))
        self.assertEqual(self.source(proposal, "father"), ("osäker", None))  # which rabbit it is, the handler says
        fields = proposal["fields"]
        self.assertEqual(fields["farfar"]["source"], "avviker")
        self.assertEqual([fields[key]["registry"] for key in ("farfar", "farmor")], ["G9003-2011", "G9003-2112"])

    def test_several_or_no_near_numbers_are_unsure(self):
        # G9000 is one digit from both G9002 and G9003; G7777 is a herd nobody has.
        for herd, why in (
            ("G9000", "finns inte i Stamboken, men flera kaniner har nästan samma nummer"),
            ("G7777", "finns inte i Stamboken"),
        ):
            with self.subTest(herd):
                proposal = self.propose(reading(far=ancestor(herd, "2311")))
                self.assertEqual(self.source(proposal, "father"), ("osäker", None))
                self.assertIn(f"Far: {herd} 2311 {why}.", self.texts(proposal, False))
        proposal = self.propose(reading(genbanksnr="G7777"))  # the rabbit's own herd
        self.assertEqual(self.source(proposal, "paper_number"), ("osäker", None))


class TestOwnNumber(ProposalTest):
    """Rule 5: the rabbit's number against its birth year and litter; the certificate number free."""

    def test_number_litter_and_certificate_agree(self):
        proposal = self.propose(reading())
        self.assertEqual(self.source(proposal, "paper_number"), ("läst", "G9001-2511"))
        self.assertEqual(self.source(proposal, "paper_certificate"), ("läst", "SYN-501"))
        passed = self.texts(proposal, True)
        for text in (
            "Mor och far finns i Stamboken med intyg.",
            "Numret stämmer med kullen.",
            "Intygsnumret är ledigt.",
        ):
            self.assertIn(text, passed)

    def test_the_number_of_the_open_mating_the_registration_writes_on(self):  # #352
        # The parents' mating 32 days before the birth, numbered 1: the registration writes the birth on it and
        # keeps its 1, so the paper's G9001-2511 is that litter's number, not a second litter's 2
        db.Breeding.create(
            breeding_herd_id=self.h["G9001"],
            mother=self.mother,
            father=self.father,
            breed_date=date(2025, 4, 8),
            litter_number=1,
        )
        proposal = self.propose(reading())
        self.assertEqual(self.source(proposal, "paper_number"), ("läst", "G9001-2511"))

    def test_a_free_litter_number_that_fits_is_read(self):  # #490: litters in any order
        proposal = self.propose(reading(ar_kull_individ="2521"))  # the year's first litter, numbered 2 on paper
        self.assertEqual(self.source(proposal, "paper_number"), ("läst", "G9001-2521"))

    def test_a_number_its_litter_does_not_give_deviates(self):
        self.litter("G9001", "G9004-2112", "G9004-2011", date(2025, 3, 1), [])  # kull 1, born before
        proposal = self.propose(reading())  # the paper says kull 1
        self.assertEqual(self.source(proposal, "paper_number"), ("avviker", None))
        self.assertEqual(proposal["fields"]["paper_number"]["registry"], "G9001-2521")

    def test_year_digits_against_the_birth_date(self):
        proposal = self.propose(reading(ar_kull_individ="2411"))
        self.assertEqual(self.source(proposal, "paper_number"), ("osäker", None))
        self.assertEqual(self.source(proposal, "birth_date"), ("osäker", None))
        self.assertIn("Årssiffrorna i individnumret stämmer inte med födelsedatumet.", self.texts(proposal, False))

    def test_a_certificate_number_in_use_deviates(self):
        proposal = self.propose(reading(intygsnummer="C-G9003-2312"))
        self.assertEqual(self.source(proposal, "paper_certificate"), ("avviker", None))
        self.assertNotIn("registry", proposal["fields"]["paper_certificate"])
        self.assertIn("Intygsnumret C-G9003-2312 finns redan på G9003-2312.", self.texts(proposal, False))


class TestDeviations(ProposalTest):
    """Rule 6: where the certificate and the registry disagree, both are shown and nothing chooses."""

    def test_a_litter_registered_two_days_off(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 12), [], size=3)
        proposal = self.propose(reading())
        field = proposal["fields"]["birth_date"]
        self.assertEqual((field["source"], field["value"], field["read"]), ("avviker", None, "250510"))
        self.assertEqual(field["registry"], "2025-05-12")
        self.assertEqual(self.source(proposal, "paper_number"), ("osäker", None))  # no litter to try it on

    def test_a_litter_size_that_differs(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=3)
        proposal = self.propose(reading())
        self.assertEqual(self.source(proposal, "litter_size"), ("avviker", None))
        self.assertEqual(proposal["fields"]["litter_size"]["registry"], 3)
        self.assertEqual(self.source(proposal, "paper_number"), ("läst", "G9001-2511"))
        proposal = self.propose(reading(fodda_i_kullen="", levande_efter_6_veckor="3"))
        self.assertEqual(self.source(proposal, "litter_size"), ("härlett", 3))
        self.assertEqual(self.source(proposal, "litter_size6w"), ("läst", 3))


class TestPreliminaryCount(ProposalTest):
    def test_a_preliminary_count_alive_is_never_proposed(self):
        # The litter's count alive is only a copy of its count born until someone confirms it: never härlett, and
        # what was read is not set against it.
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)
        db.Breeding.update(litter_size6w_preliminary=True).where(db.Breeding.birth_date == date(2025, 5, 10)).execute()
        proposal = self.propose(reading(levande_efter_6_veckor=""))
        self.assertEqual(self.source(proposal, "litter_size"), ("läst", 5))
        self.assertNotIn("litter_size6w", proposal["fields"])
        proposal = self.propose(reading())  # 4 read
        self.assertEqual(self.source(proposal, "litter_size6w"), ("läst", 4))
        self.assertNotIn("Födda i kullen: Stamboken har 5, intyget säger 4.", self.texts(proposal))


class TestTranscriptionReasons(ProposalTest):
    """#790: what the sender's own reading gets back, which the handler's note words are chosen from."""

    NO_GRANDPARENTS = {key: ancestor() for key in ("morfar", "mormor", "farfar", "farmor")}
    NOT_COMPARED = [
        "Far: far- och morföräldrarna går inte att jämföra med registrets för G9003-2311.",
        "Mor: far- och morföräldrarna går inte att jämföra med registrets för G9001-2211.",
    ]

    def test_right_but_without_grandparents(self):
        proposal = self.propose(reading(**self.NO_GRANDPARENTS))
        self.assertEqual(self.texts(proposal, False), self.NOT_COMPARED)
        self.assertEqual(self.source(proposal, "mother"), ("osäker", None))
        self.assertIn(
            "Individnumret går inte att pröva mot kullen: mor och far är inte bekräftade i Stamboken.",
            self.texts(proposal),
        )

    def test_the_reason_a_number_is_not_tried_names_only_what_is_missing(self):
        start = "Individnumret går inte att pröva mot kullen: "
        for changes, why in (
            ({"fodelsedatum": "20 maj -25"}, "födelsedatumet går inte att läsa."),
            ({"fodelsedatum": ""}, "födelsedatumet är inte skrivet."),
            ({"mor": ancestor(name="Stina")}, "mors individnummer är inte skrivet."),
            ({"mor": {}, "far": {}}, "mors och fars individnummer är inte skrivna."),
        ):
            with self.subTest(changes):
                self.assertIn(start + why, self.texts(self.propose(reading(**changes))))
        proposal = self.propose(reading(fodelsedatum="20 maj -25", **self.NO_GRANDPARENTS))
        self.assertIn(
            start + "mor och far är inte bekräftade i Stamboken, och födelsedatumet går inte att läsa.",
            self.texts(proposal),
        )

    def test_the_other_genebanks_number_is_not_called_missing(self):
        proposal = self.propose(reading(mor=ancestor("M9001", "2201")))
        self.assertIn("Mor: M9001 2201 hör till en annan genbank.", self.texts(proposal, False))
        proposal = self.propose(reading(mor=ancestor("G9001", "2999")))
        self.assertIn("Mor: G9001 2999 finns inte i Stamboken.", self.texts(proposal, False))

    def test_a_typed_letter_of_the_other_genebank_is_never_matched(self):
        def typed(raw):
            return build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, typed=True)

        def number(entry):
            return {**entry, "genbanksnr": entry["genbanksnr"].replace("G", "M")}

        right = reading()
        for role in ("mor", "far"):
            with self.subTest(role):
                key = {"mor": "mother", "far": "father"}[role]
                proposal = typed({**right, role: number(right[role])})
                field = proposal["fields"][key]
                self.assertEqual((field["source"], field["value"]), ("osäker", None))
                text = f"{number(right[role])['genbanksnr']} {right[role]['ar_kull_individ']}"
                said = f"Insändaren skrev {text} som {role}, men numret hör till en annan genbank."
                self.assertTrue(any(t.startswith(said) for t in self.texts(proposal, False)), self.texts(proposal))
                # what the model read is matched as before: the letter may be what was misread
                self.assertEqual(self.source(self.propose({**right, role: number(right[role])}), key)[0], "härlett")
        for gp in ("morfar", "mormor", "farfar", "farmor"):
            with self.subTest(gp):
                proposal = typed({**right, gp: number(right[gp])})
                field = proposal["fields"][gp]
                self.assertEqual((field["source"], field["value"]), ("osäker", None))
                text = f"{number(right[gp])['genbanksnr']} {right[gp]['ar_kull_individ']}"
                said = f"Insändaren skrev {text} som {gp}, men numret hör till en annan genbank."
                self.assertTrue(any(t.startswith(said) for t in self.texts(proposal, False)), self.texts(proposal))
        own = typed({**right, "genbanksnr": "M9001"})
        self.assertEqual(self.source(own, "paper_number"), ("osäker", None))
        said = "Insändaren skrev M9001 2511 som individnummer, men numret hör till en annan genbank."
        self.assertIn(said, self.texts(own, False))
        # without a letter, as before
        bare = {**right, "mor": {**right["mor"], "genbanksnr": right["mor"]["genbanksnr"][1:]}}
        self.assertEqual(self.source(typed(bare), "mother")[0], "läst")

    def test_a_written_number_that_cannot_be_looked_up_confirms_nothing(self):
        def typed(raw):
            return build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, typed=True)

        def unsure(proposal, key):
            field = proposal["fields"].get(key)
            self.assertEqual((field["source"], field["value"]), ("osäker", None), key)

        right = reading()
        with self.subTest("one grandparent of the other genebank: the parent is not confirmed"):
            proposal = typed({**right, "morfar": ancestor("M9001", "2101")})
            unsure(proposal, "mother")
            unsure(proposal, "morfar")
        for text in ("M-9001", "M.9001"):
            with self.subTest(text):
                unsure(typed({**right, "mor": {**right["mor"], "genbanksnr": text}}), "mother")
        with self.subTest("an older number is not taken for nothing written"):
            # the litter born on the date read has both parents: a father she wrote otherwise is not filled in
            proposal = typed({**right, "far": ancestor("G9003", "211A")})
            unsure(proposal, "father")

    def test_the_reasons_name_the_sender_and_what_the_model_read(self):
        def typed(raw, photo=None):
            read = None if photo is None else self.propose(photo)
            return build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, typed=True, photo=read)

        right = reading()
        wrong = {**right, "far": {**right["far"], "ar_kull_individ": "2399"}}
        number = f"{right['far']['genbanksnr']} 2399"
        missing = f"Insändaren skrev {number} som far, men numret finns inte i Stamboken."
        self.assertIn(missing, self.texts(typed(wrong), False))
        found = "Bildtolkningen läste G9003-2311, och det numret finns i Stamboken. Jämför med fotot."
        self.assertIn(f"{missing} {found}", self.texts(typed(wrong, right), False))
        # a number the model read that is not in Stamboken either is not mentioned
        self.assertIn(missing, self.texts(typed(wrong, wrong), False))
        # nor one the model's own proposal only got by reading a letter as a digit
        derived = {**right, "far": {**right["far"], "ar_kull_individ": "23l1"}}
        self.assertIn(missing, self.texts(typed(wrong, derived), False))
        # nor the same number written without the genebank's letter or otherwise
        for written in (("G9003.2311", ""), ("9003.2311", "")):
            raw = {**right, "far": {**right["far"], "genbanksnr": written[0], "ar_kull_individ": written[1]}}
            with self.subTest(written=written):
                self.assertNotIn("Bildtolkningen läste G9003-2311", " ".join(self.texts(typed(raw, right))))
        # the image reading's own reasons do not speak of a sender
        self.assertNotIn("Insändaren", " ".join(self.texts(self.propose(wrong))))

    def test_right_but_without_grandparents_and_the_litter_registered(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)
        proposal = self.propose(reading(levande_efter_6_veckor="5", **self.NO_GRANDPARENTS))
        # the doubts stay among the checks, though the litter fills the very numbers written
        self.assertEqual(self.texts(proposal, False), self.NOT_COMPARED)
        self.assertEqual(self.source(proposal, "mother"), ("härlett", "G9001-2211"))
        self.assertEqual(self.source(proposal, "father"), ("härlett", "G9003-2311"))

    def test_a_date_that_cannot_be_read_and_a_colour_outside_the_list_have_no_check(self):
        proposal = self.propose(reading(fodelsedatum="20 maj -25", farg="rosa"))
        self.assertEqual(self.source(proposal, "birth_date"), ("osäker", None))
        self.assertEqual(self.source(proposal, "color"), ("osäker", None))
        self.assertEqual(self.texts(proposal, False), [])

    def test_a_number_that_does_not_fit_the_litter(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)
        proposal = self.propose(reading(ar_kull_individ="2521", levande_efter_6_veckor="5"))
        self.assertEqual(self.source(proposal, "paper_number"), ("avviker", None))
        self.assertEqual(proposal["fields"]["paper_number"]["registry"], "G9001-2511")
        self.assertEqual(
            self.texts(proposal, False),
            [
                "Individnumret stämmer inte med kullen. Stamboken ger G9001-2511.",
                "Mor Mira (G9001-2211) och far Max (G9003-2311) har kull 1 år 2025 i G9001, född 2025-05-10."
                " Intyget säger G9001-2521, född 2025-05-10.",
            ],
        )

    def test_two_counts_alike_are_told_apart(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)
        proposal = self.propose(reading(fodda_i_kullen="6", levande_efter_6_veckor="6"))
        self.assertEqual(
            self.texts(proposal, False),
            [
                "Födda i kullen: Stamboken har 5, intyget säger 6.",
                "Levande efter 6 veckor: Stamboken har 5, intyget säger 6.",
            ],
        )


class TestStruckThrough(ProposalTest):
    def test_a_struck_through_value_is_always_unsure(self):
        for struck, key in (("ar_kull_individ", "paper_number"), ("far", "father"), ("fodelsedatum", "birth_date")):
            with self.subTest(struck):
                proposal = self.propose(reading(overstruket=[struck]))
                self.assertEqual(self.source(proposal, key), ("osäker", None))
        self.assertEqual(self.source(self.propose(reading(overstruket=["far"])), "farfar"), None)


class TestExistingRabbit(ProposalTest):
    def setUp(self):
        super().setUp()
        rabbits = [
            ("G9001-2411", "female", "Elsa", {"certificate": None}),
            ("G9001-2412", "male", "Ebbe", {"certificate": None, "digital_certificate": 9001}),
        ]
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2024, 4, 20), rabbits)

    def existing(self, number, **changes):
        return reading(**{"ar_kull_individ": number, "fodelsedatum": "240420", "intygsnummer": "SYN-777", **changes})

    def test_a_photo_of_the_certificate_the_rabbit_has_reads_it_as_its_own(self):
        db.Individual.update(certificate="SYN-777").where(db.Individual.number == "G9001-2411").execute()
        proposal = self.propose(self.existing("2411", namn="Elsa"))
        self.assertEqual(self.source(proposal, "individual"), ("läst", "G9001-2411"))
        self.assertEqual(self.source(proposal, "paper_certificate"), ("läst", "SYN-777"))
        self.assertIn("Intygsnumret är kaninens.", self.texts(proposal, True))
        self.assertEqual(self.texts(proposal, False), [])  # what "Förslag: stämmer" in the queue needs

    def test_a_digital_certificate_needs_nothing_more(self):
        proposal = self.propose(self.existing("2412", kon="Hane", namn="Ebbe"))
        self.assertEqual(
            proposal["fields"], {"individual": {"value": "G9001-2412", "source": "läst", "read": "G9001 2412"}}
        )
        self.assertEqual(self.texts(proposal), ["G9001-2412 finns redan med digitalt intyg."])

    def test_a_typed_parent_that_cannot_be_looked_up_does_not_confirm_the_rabbit(self):
        raw = self.existing("2411", namn="Elsa", far=ancestor("M9003", "2988"))
        proposal = build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, typed=True)
        for key in ("individual", "paper_number"):
            self.assertEqual(self.source(proposal, key), ("osäker", None), key)
        self.assertNotIn("Föräldrarna på intyget stämmer med registret.", self.texts(proposal))

    def test_another_birth_date_deviates_and_proposes_no_rabbit(self):
        proposal = self.propose(self.existing("2411", namn="Elsa", fodelsedatum="240421"))
        for key in ("individual", "paper_number"):
            self.assertEqual(self.source(proposal, key), ("avviker", None), key)
            self.assertEqual(proposal["fields"][key]["registry"], "G9001-2411")
        self.assertIn("Intyget säger född 2024-04-21, Stamboken 2024-04-20.", self.texts(proposal, False))
        proposal = self.propose(self.existing("2412", kon="Hane", namn="Ebbe", fodelsedatum="240421"))
        self.assertEqual(self.source(proposal, "individual"), ("avviker", None))  # a digital one too

    def test_a_rabbit_with_a_sister_is_read_only_by_its_name(self):
        sisters = [
            ("G9003-2421", "female", "Lova von Ekudden", {"certificate": None}),
            ("G9003-2422", "female", "Lisa von Ekudden", {"certificate": None}),
            ("G9003-2423", "female", "Vera von Ekudden", {"certificate": None, "digital_certificate": 9002}),
            ("G9003-2424", "female", "Saga von Ekudden", {"certificate": None, "digital_certificate": 9003}),
        ]
        self.litter("G9003", "G9001-2211", "G9003-2311", date(2024, 6, 1), sisters)  # G9003's first litter of 2024
        for number, name, source in (
            ("2422", "", "osäker"),  # the name not read: Lova as likely
            ("2422", "Lisa", "läst"),
            ("2422", "Lisa von Ekudden", "läst"),
            ("2422", "Lisa v. Ekudden", "läst"),
            ("2422", "Lova v. Ekudden", "osäker"),
            ("2422", "von Ekudden", "osäker"),
            ("2424", "", "osäker"),  # a digital certificate is no exception
            ("2424", "Saga", "läst"),
        ):
            with self.subTest(number=number, name=name):
                reading_ = self.existing(number, genbanksnr="G9003", kon="Hona", namn=name, fodelsedatum="240601")
                proposal = self.propose(reading_)
                self.assertEqual(self.source(proposal, "individual")[0], source)
        proposal = self.propose(self.existing("2424", genbanksnr="G9003", kon="Hona", namn="", fodelsedatum="240601"))
        self.assertNotIn("G9003-2424 finns redan med digitalt intyg.", self.texts(proposal))

    def test_a_sister_is_as_likely_when_the_sex_is_not_read(self):
        """Codex 2026-12-30: Milo and his sister Mila are only told apart by the sex, so it must be read."""
        kits = [("2421", "male", "Milo"), ("2422", "male", "Max"), ("2423", "female", "Mila")]
        self.litter("G9003", "G9001-2211", "G9003-2311", date(2024, 6, 1), [(f"G9003-{n}", *kit) for n, *kit in kits])
        for sex, name, source in (
            ("Hane", "Milo", "läst"),
            ("Hon", "Milo", "osäker"),
            ("Hane?", "Milo", "osäker"),
            ("", "Milo", "osäker"),
            ("Hona", "Milo", "osäker"),  # against the register's
            ("", "Max", "läst"),
        ):
            with self.subTest(sex=sex, name=name):
                number = {"Milo": "2421", "Max": "2422"}[name]
                raw = self.existing(number, genbanksnr="G9003", kon=sex, namn=name, fodelsedatum="240601")
                self.assertEqual(self.source(self.propose(raw), "individual")[0], source)

    def test_a_sisters_name_read_exactly_is_in_doubt_whatever_the_sex(self):
        kits = [("2421", "male", "Milo von Ekudden"), ("2423", "female", "Mila von Ekudden")]
        self.litter("G9003", "G9001-2211", "G9003-2311", date(2024, 6, 1), [(f"G9003-{n}", *kit) for n, *kit in kits])
        for sex, name, source in (
            ("Hane", "Milo von Ekudden", "läst"),
            ("Hane", "Mila von Ekudden", "osäker"),
            ("Hane?", "Mila von Ekudden", "osäker"),
        ):
            with self.subTest(sex=sex, name=name):
                raw = self.existing("2421", genbanksnr="G9003", kon=sex, namn=name, fodelsedatum="240601")
                self.assertEqual(self.source(self.propose(raw), "individual")[0], source)

    def test_a_sisters_name_is_hers_with_and_without_the_kennel_name(self):
        for brother, sister, name in (
            ("Ekuddens Stellan", "Ekuddens Stella", "Stella"),
            ("Ekuddens Stellan", "Stella", "Ekuddens Stella"),
            ("Stellan Ekudden", "Stella Ekudden", "Stella"),
        ):
            with self.subTest(brother=brother, sister=sister, name=name), db.DATABASE.atomic() as undo:
                kits = [("G9003-2421", "male", brother), ("G9003-2423", "female", sister)]
                self.litter("G9003", "G9001-2211", "G9003-2311", date(2024, 6, 1), kits)
                raw = self.existing("2421", genbanksnr="G9003", kon="Hane", namn=name, fodelsedatum="240601")
                self.assertEqual(self.source(self.propose(raw), "individual")[0], "osäker")
                undo.rollback()

    def test_a_preliminary_count_alive_is_not_set_against_the_reading(self):
        db.Breeding.update(litter_size6w_preliminary=True).where(db.Breeding.birth_date == date(2024, 4, 20)).execute()
        proposal = self.propose(self.existing("2411", namn="Elsa", levande_efter_6_veckor="1"))  # 2 preliminary
        self.assertEqual(self.source(proposal, "litter_size6w"), ("läst", 1))

    def test_a_paper_certificate_for_a_rabbit_in_stamboken(self):
        proposal = self.propose(self.existing("2411", namn="Elsa"))
        self.assertEqual(self.source(proposal, "individual"), ("läst", "G9001-2411"))
        self.assertEqual(self.source(proposal, "paper_certificate"), ("läst", "SYN-777"))
        self.assertIn("Föräldrarna på intyget stämmer med registret.", self.texts(proposal, True))

    def test_every_row_read_is_set_beside_the_rabbit(self):
        # What the handler compares in "Pappersintyg på en kanin som finns": each row read, against the rabbit.
        db.Individual.update(color=self.colors[1]).where(db.Individual.number == "G9001-2411").execute()
        reading_ = self.existing(
            "2411",
            namn="Elsa",
            levande_efter_6_veckor="3",
            farfar=ancestor("G9002", "2011"),
            farmor=ancestor("G", "??"),
        )
        proposal = self.propose(reading_)
        expected = {
            "individual": ("läst", "G9001-2411"),  # as before
            "paper_number": ("läst", "G9001-2411"),
            "paper_certificate": ("läst", "SYN-777"),
            "mother": ("läst", "G9001-2211"),
            "father": ("läst", "G9003-2311"),
            "birth_date": ("läst", "2024-04-20"),
            "litter_size": ("avviker", None),  # 5 read, 2 registered
            "litter_size6w": ("avviker", None),
            "name": ("läst", "Elsa"),
            "sex": ("läst", "female"),
            "color": ("avviker", None),  # bleighe read, stgröhn registered
            "morfar": ("läst", "G9004-2011"),
            "mormor": ("läst", "G9004-2112"),
            "farfar": ("avviker", None),  # G9002-2011 is not the father's father
            "farmor": ("osäker", None),
        }
        self.assertEqual({key: self.source(proposal, key) for key in proposal["fields"]}, expected)
        registry = {key: proposal["fields"][key].get("registry") for key in ("litter_size", "color", "farfar")}
        self.assertEqual(registry, {"litter_size": 2, "color": "stgröhn", "farfar": "G9003-2011"})
        self.assertEqual(proposal["fields"]["farmor"]["read"], "G ??")
        self.assertEqual(self.texts(proposal, False), [])  # the checks are as they were
        struck = self.propose({**reading_, "overstruket": ["namn", "mormor"]})
        self.assertEqual(self.source(struck, "name"), ("osäker", None))
        self.assertEqual(self.source(struck, "mormor"), ("osäker", None))

    def test_a_report_photo_sets_its_fields_once(self):
        # _registered sets every field itself: the checks it takes from _existing compare nothing more.
        with mock.patch.object(inbox_proposal, "_beside", wraps=inbox_proposal._beside) as beside:
            reading_ = self.existing("2411", namn="Elsa")
            build_proposal(reading_, self.genebanks[0].id, registered=self.r["G9001-2411"])
        self.assertEqual(beside.call_count, 1)

    def test_a_digital_rabbit_that_does_not_fit_gets_the_checks(self):
        proposal = self.propose(self.existing("2412", kon="Hona"))
        self.assertEqual(self.source(proposal, "individual"), ("osäker", None))
        proposal = self.propose(self.existing("2411", far=ancestor("G9002", "2311")))
        self.assertEqual(self.source(proposal, "individual"), ("avviker", None))

    def test_a_number_with_letters_read_as_digits_is_at_most_derived(self):
        proposal = self.propose(self.existing("24l1", namn="Elsa"))
        self.assertEqual(self.source(proposal, "individual"), ("härlett", "G9001-2411"))
        proposal = self.propose(self.existing("24l2", kon="Hane", namn="Ebbe"))
        self.assertNotIn("G9001-2412 finns redan med digitalt intyg.", self.texts(proposal))


class TestRegistryOnly(ProposalTest):
    """When the reading gives no confirmed parents, the registry's litters help, clearly as härlett."""

    def test_a_parent_found_gives_its_litter_born_on_the_date_read(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)
        proposal = self.propose(reading(far=ancestor("G", "???"), morfar=ancestor(), mormor=ancestor()))
        self.assertEqual(self.source(proposal, "mother"), ("härlett", "G9001-2211"))
        self.assertEqual(self.source(proposal, "father"), ("härlett", "G9003-2311"))
        self.assertIn("Mor och far är hämtade ur Stamboken, ur kullen född 2025-05-10.", self.texts(proposal))
        self.assertEqual(self.source(proposal, "paper_number"), ("läst", "G9001-2511"))

    def test_a_typed_older_number_is_not_filled_over_by_the_litter(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)
        for far in (ancestor("G9003", "211A"), ancestor("9003", "211A"), ancestor("G9003-211A")):
            with self.subTest(far):
                raw = reading(far=far, farfar=ancestor(), farmor=ancestor())
                proposal = build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, typed=True)
                field = proposal["fields"]["father"]
                self.assertEqual((field["source"], field["value"]), ("osäker", None))

    def test_what_the_sender_did_not_write_is_not_filled_from_a_litter(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)
        for changes in (
            {"mor": ancestor(), "far": ancestor()},
            {"mor": ancestor(name="Någon"), "morfar": ancestor("G9004", "2999")},
            {"far": ancestor(), "farfar": ancestor(), "farmor": ancestor()},
        ):
            with self.subTest(changes=sorted(changes)):
                raw = reading(**changes)
                proposal = build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, typed=True)
                for key, role in (("mor", "mother"), ("far", "father")):
                    if key in changes:
                        field = proposal["fields"].get(role)
                        self.assertIsNone(field and field["value"], role)
                self.assertNotIn("hämtade ur Stamboken", " ".join(self.texts(proposal)))
                self.assertIn("Kull i Stamboken: född 2025-05-10", " ".join(self.texts(proposal)))

    def test_a_typed_small_letter_is_the_same_letter(self):
        raw = reading(mor={**reading()["mor"], "genbanksnr": "Ms", "ar_kull_individ": "2211"})
        proposal = build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, typed=True)
        self.assertIn("numret hör till en annan genbank", " ".join(self.texts(proposal, False)))

    def test_a_number_written_twice_is_the_senders_doing(self):
        right = reading()
        raw = reading(mormor={**right["mor"]})
        proposal = build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, typed=True)
        texts = " ".join(self.texts(proposal, False))
        self.assertIn("Insändaren skrev samma nummer som mor och mormor.", texts)
        self.assertNotIn("tolkningen", texts)
        self.assertIn("troligen tagit fel ruta", " ".join(self.texts(self.propose(raw), False)))

    def test_a_number_one_character_off_is_not_called_the_same(self):
        raw = reading(mormor=ancestor("G9011", "2211"))
        proposal = build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, typed=True)
        texts = " ".join(self.texts(proposal, False))
        self.assertNotIn("samma nummer", texts)
        self.assertNotIn("tolkningen", texts)

    def test_empty_parent_boxes_are_not_called_written(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [("G9001-2501", "female", "Vera", {})])
        raw = reading(ar_kull_individ="2501", namn="Vera", mor=ancestor(), far=ancestor())
        proposal = build_proposal(raw, self.genebanks[0].id, self.h["G9001"].id, typed=True)
        texts = " ".join(self.texts(proposal, False))
        self.assertIn("Insändaren skrev inget individnummer för mor eller far", texts)
        self.assertNotIn("Föräldrarna som insändaren skrev", texts)

    def test_a_parent_read_against_the_litter_is_not_overridden(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)
        proposal = self.propose(reading(far=ancestor("G9002", "2011"), farfar=ancestor(), farmor=ancestor()))
        self.assertEqual(self.source(proposal, "father"), ("avviker", None))

    def test_nothing_usable_lists_the_herds_litters_of_the_year(self):
        this_year = date(date.today().year, 1, 1)
        self.litter("G9001", "G9001-2211", "G9003-2311", this_year, [], size=2)
        empty = {key: "" for key in reading() if isinstance(reading()[key], str)}
        proposal = self.propose(empty)
        self.assertEqual(proposal["fields"], {})
        self.assertEqual([c["ok"] for c in proposal["checks"]], [None])
        self.assertIn("mor G9001-2211", proposal["checks"][0]["text"])
        # With a birth date read, the herd's single litter that day fills the parents.
        proposal = self.propose({**empty, "fodelsedatum": this_year.isoformat()})
        self.assertEqual(self.source(proposal, "mother"), ("härlett", "G9001-2211"))
        self.assertEqual(self.source(proposal, "father"), ("härlett", "G9003-2311"))

    def test_a_parent_the_checks_ruled_out_is_not_taken_back(self):
        # The mother misread as her sister, whose litter with the father was born that day: still osäker.
        self.litter("G9001", "G9001-2212", "G9003-2311", date(2025, 5, 10), [], size=5)
        proposal = self.propose(reading(mor=ancestor("G9001", "2212", "Mira")))
        self.assertEqual(self.source(proposal, "mother"), ("osäker", None))
        self.assertEqual(self.source(proposal, "paper_number"), ("osäker", None))
        self.assertNotIn("Mor och far är hämtade ur Stamboken, ur kullen född 2025-05-10.", self.texts(proposal))

    def test_a_parent_struck_through_is_not_taken_from_the_litter(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)
        proposal = self.propose(reading(overstruket=["far"]))
        self.assertEqual(self.source(proposal, "father"), ("osäker", None))
        self.assertEqual(self.source(proposal, "paper_number"), ("osäker", None))

    def test_garbage_from_the_model_is_survived(self):
        for raw in (None, [], {"far": "G9003-2311", "overstruket": "far", "fodelsedatum": 250510}, {"overstruket": 3}):
            with self.subTest(raw):
                self.assertIsInstance(self.propose(raw)["fields"], dict)


class TestSale(ProposalTest):
    """Rule 5 b: the seller and buyer read at the bottom of the certificate, for the sale panel; nothing confident."""

    def sale(self, own=None, **read):
        """The sale part of a reading of the seller and buyer `read`, on the certificate `own` (default: reading())."""
        raw = {**(own or reading()), "forsaljning": read}
        return sale_part(raw, self.genebanks[0].id, self.propose(raw)["fields"])

    def test_the_buyers_herd_is_filled_only_when_it_is_the_genebanks_as_read(self):
        db.Herd.create(genebank=self.genebanks[0], herd="GX1")
        for written, found in (
            ("G9002", "G9002"),
            ("9002", "G9002"),
            ("g 9002", "G9002"),
            ("M9005", None),  # the other genebank's
            ("G9999", None),  # no such herd
            ("GX1", None),  # outside the association is no herd to fill in
            ("G9OO2", None),  # letters read as digits
        ):
            with self.subTest(written):
                sale = self.sale(kopare_besattning=written, kopare_namn="Köpa Testsson")
                if found:
                    self.assertEqual((sale["buyer_herd"], sale["checks"]), ({"herd": found, "found": True}, []))
                else:  # kept as read, and said
                    self.assertEqual(sale["buyer_herd"], {"herd": written, "found": False})
                    text = f"Köparens besättning {written} finns inte i genbanken."
                    self.assertEqual(sale["checks"], [{"ok": False, "text": text}])

    def test_a_buyer_outside_the_association_in_the_form_the_sale_takes(self):
        sale = self.sale(
            kopare_namn=" Köpa Testsson ",
            kopare_utdelningsadress="Väg 1",
            kopare_postnummer="623 55",
            kopare_ort="Visby",
            kopare_epost="kopa@example.com",
            datum="1/6-25",
        )
        buyer = {
            "name": "Köpa Testsson",
            "postal_address": "Väg 1, 623 55",
            "town": "Visby",
            "email": "kopa@example.com",
        }
        self.assertEqual((sale["buyer"], sale["buyer_herd"], sale["date"]), (buyer, None, "2025-06-01"))
        # 5 b: a sale until 2027 takes it as it is, with the e-mail for the notice only.
        fields = buyer_contact_fields({**buyer, "notice_only": True}, date(2025, 6, 1), address_required=True)
        self.assertEqual((fields["postal_address"], fields["email_notice_only"]), ("Väg 1, 623 55", True))

    def test_a_date_that_does_not_parse_is_none(self):
        for written in ("juni", "31/2-25", "2099-01-01", ""):
            with self.subTest(written):
                self.assertIsNone(self.sale(datum=written, kopare_namn="Köpa Testsson")["date"])

    def test_the_seller_against_the_rabbits_herd_of_origin(self):
        self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)  # the number is läst
        sale = self.sale(saljare_besattning="G9002")
        self.assertEqual(sale["seller_herd"], "G9002")
        text = "Säljarens besättning G9002 avviker från kaninens ursprungsbesättning G9001."
        self.assertEqual(sale["checks"], [{"ok": False, "text": text}])
        self.assertEqual(self.sale(saljare_besattning="9001")["checks"], [])

    def test_the_seller_against_the_number_as_read_when_the_registry_does_not_confirm_it(self):
        unread = reading(ar_kull_individ="")  # the rabbit's number cannot be looked up
        text = "Säljarens besättning G9002 avviker från kaninens ursprungsbesättning G9001."
        self.assertEqual(self.sale(unread, saljare_besattning="G9002")["checks"], [{"ok": False, "text": text}])
        text = "Säljarens besättning G9001 kan inte bekräftas mot registret."
        self.assertEqual(self.sale(unread, saljare_besattning="G9001")["checks"], [{"ok": None, "text": text}])

    def test_no_sale_part_without_a_reading_of_it(self):
        for read in (None, {}, {"kopare_namn": " "}, "Köpa Testsson"):
            with self.subTest(read):
                raw = reading() if read is None else reading(forsaljning=read)
                self.assertIsNone(sale_part(raw, self.genebanks[0].id, {}))
        self.assertNotIn("sale", self.propose(reading(forsaljning={"kopare_namn": "Köpa Testsson"})))
