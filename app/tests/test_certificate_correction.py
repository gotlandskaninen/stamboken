"""
The certificate read back field by field against what the template prints (#593): utils/certificate_correction.py.

Renders pedigree.html with WeasyPrint, as the certificate is made, so a template change that the reader or `printed`
does not follow fails here.
"""

import unittest

import fitz
from utils.certificate_correction import (
    changes_between,
    fields_in,
    printed,
    read_printed,
    register_fingerprint,
    spans_of,
)
from utils.certificates_v2 import CertificateGeneratorV2

BASE = dict(
    genebank_number="G1234",
    genebank_aki="2511",
    breed="Gotlandskanin",
    digital_certificate=4711,
    doc_hash_stub="ABCD1234",
    name="Testkanin",
    birth_date="2025-04-01",
    sex="Hona",
    color="Viltfärgad",
    color_code="12",
    litter_size=6,
    litter_size6w=5,
    color_note="Vit bläs",
    eye_color="Bruna",
    claw_color="Mörka",
    belly_color="Ljus",
    rex=None,
    hair_notes="Normal",
    photos="Ja",
    foot_ring="AB12",
    microchip="",
    notes="En anteckning",
    F_genebank_number="G1000",
    F_genebank_aki="2401",
    F_name="Pappa",
    F_color="Svart",
    FF_genebank_number="G900",
    FF_genebank_aki="2301",
    FF_name="Farfar",
    FF_color="Grå",
    FM_genebank_number=None,
    FM_genebank_aki=None,
    FM_name=None,
    FM_color=None,
    M_genebank_number="G1001",
    M_genebank_aki="2402",
    M_name="Mamma",
    M_color="Viltfärgad",
    MF_genebank_number="G901",
    MF_genebank_aki="2302",
    MF_name="Morfar",
    MF_color="Vit",
    MM_genebank_number="G902",
    MM_genebank_aki="2303",
    MM_name="Mormor",
    MM_color="Brun",
    fullname="Test Namn",
    herd="G99",
    issue_date="2026-12-17",
    public_url="gotlandskaninen.se/G1234-2511",
    replaces_date="",
    corrected_by=None,
    replaces_v1=False,
    demo_watermark=False,
)
UNKNOWN_FATHER = {f"F{key}": None for key in ("_genebank_number", "_genebank_aki", "_name", "_color")}


def render(**changes):
    data = {**BASE, **changes}
    return data, CertificateGeneratorV2().generate_pedigree(data, qr_url="https://example.invalid/verifiera/x")


def triples(changes):
    return [(change["label"], change["from"], change["to"]) for change in changes]


class TestReadPrinted(unittest.TestCase):
    def test_every_certificate_reads_back_as_the_register_prints_it(self):
        cases = {
            "plain": {},
            "rex": {"rex": True},
            "normal fur": {"rex": False},
            "no colour number, no name, blanks": {"color_code": "", "name": None, "notes": "", "foot_ring": None},
            "missing values print None": {"birth_date": None, "litter_size": None, "litter_size6w": None},
            "unknown father and grandparents": {
                **UNKNOWN_FATHER,
                "FF_genebank_number": None,
                "MM_genebank_number": None,
            },
            "long text over several lines, and long labels wrap": {
                "notes": "Rad ett.\nRad två med "
                + "mycket lång text " * 12
                + "Ordutanmellanslagsomintefårplatspåenrad" * 3,
                "color_note": "x & <y> " * 20,
                "photos": "Ja " * 60,
            },
            "a correction": {
                "replaces_date": "2026-11-01",
                "corrected_by": "Gen Ansvarig, genbanksansvarig, 2026-12-17",
            },
            # Values that read like a section number or the reissue line (Codex round 1).
            "a benring 01, a note on a reissue": {"foot_ring": "01", "notes": "Återutfärdat i fjol", "name": "02"},
            # Values that are labels or headings (Opus round 1).
            "labels as values": {"name": "FAR", "F_name": "Benring", "notes": "Intygas av", "foot_ring": "03"},
            "a note that ends on a label": {"name": "Namn", "notes": "ord " * 40 + "Chipnummer"},
            "the signature line as a note": {"notes": "Intyget är digitalt signerat av någon", "name": "Utfärdat"},
            # The bold label as a value (Codex round 2), and characters PyMuPDF keeps or splits.
            "the number's label as a note": {"notes": "Kaninens individnummer"},
            "a superscript and a ligature": {"foot_ring": "A²", "notes": "ﬁn"},
        }
        for case, changes in cases.items():
            with self.subTest(case=case):
                data, pdf = render(**changes)
                read, reissued_v1 = read_printed(pdf)
                self.assertFalse(reissued_v1)
                self.assertEqual(changes_between(read, printed(data)), [])
                self.assertEqual(read.keys(), printed(data).keys())

    def test_the_differences_field_by_field_in_the_certificates_order(self):
        _, pdf = render()
        read, _ = read_printed(pdf)
        new = printed({**BASE, "F_name": "Annan far", "name": "Ny", "litter_size6w": 4, "rex": True})
        self.assertEqual(
            triples(changes_between(read, new)),
            [
                ("Namn", "Testkanin", "Ny"),
                ("Levande vid 6 veckor", "5", "4"),
                ("Päls", None, "Rex"),
                ("Hårlag", "Normal", None),
                ("Far", "G1000-2401 Pappa Svart", "G1000-2401 Annan far Svart"),
            ],
        )

    def test_a_space_within_a_line_counts_and_a_line_break_does_not(self):
        """Codex round 1: "Sol Vind" to "SolVind" is a change; where the PDF broke a long note is not."""
        long_word = {"notes": "mycket lång text " * 12}
        _, pdf = render(name="Sol Vind", **long_word)
        read, _ = read_printed(pdf)
        self.assertIn("\n", read["Övriga upplysningar"])  # the PDF broke the note over lines
        self.assertEqual(changes_between(read, printed({**BASE, "name": "Sol Vind", **long_word})), [])
        changes = changes_between(read, printed({**BASE, "name": "SolVind", **long_word}))
        self.assertEqual(triples(changes), [("Namn", "Sol Vind", "SolVind")])

    def test_a_space_at_a_line_break_is_not_seen_but_moves_the_fingerprint(self):
        """
        Codex round 3: where the PDF broke a line there may have been a space or none, so taking one away there is no
        change in the list. The register's fingerprint still moves, so the server refuses what the page did not show.
        """
        notes = "mycket lång text " * 12
        _, pdf = render(notes=notes)
        read, _ = read_printed(pdf)
        first_line = read["Övriga upplysningar"].split("\n")[0]
        joined = notes.replace(first_line + " ", first_line, 1)
        before, after = printed({**BASE, "notes": notes}), printed({**BASE, "notes": joined})
        self.assertEqual((changes_between(read, before), changes_between(read, after)), ([], []))
        self.assertNotEqual(register_fingerprint(before), register_fingerprint(after))

    def test_a_superscript_is_not_its_digit(self):
        """Codex round 2: "A2" on the certificate and "A²" in the register differ."""
        _, pdf = render(foot_ring="A2")
        read, _ = read_printed(pdf)
        changes = changes_between(read, printed({**BASE, "foot_ring": "A²"}))
        self.assertEqual(triples(changes), [("Benring", "A2", "A²")])

    def test_who_attests_and_the_dates_are_not_compared(self):
        _, pdf = render()
        read, _ = read_printed(pdf)
        new = printed({**BASE, "fullname": "Annan Person", "issue_date": "2027-01-01", "replaces_date": "2026-12-17"})
        self.assertEqual(changes_between(read, new), [])

    def test_a_reissued_v1_certificate_asks_no_correction_for_what_v1_never_printed(self):
        """Jonas 2026-12-17: benring, chip and fur are blank on a reissued v1 certificate (NOT_ON_V1)."""
        _, pdf = render(replaces_v1=True, foot_ring=None, microchip=None, rex=None)
        read, reissued_v1 = read_printed(pdf)
        self.assertTrue(reissued_v1)
        filled = {**BASE, "foot_ring": "AB12", "microchip": "752", "rex": True}
        changes = changes_between(read, printed(filled), reissued_v1)
        self.assertEqual(
            {(change["label"], change["counts"]) for change in changes},
            {("Päls", False), ("Hårlag", False), ("Benring", False), ("Chipnummer", False)},
        )
        changes = changes_between(read, printed({**filled, "name": "Ny"}), reissued_v1)
        self.assertEqual([change["label"] for change in changes if change["counts"]], ["Namn"])
        # What v1 did print still counts: the hair line while there is no rex value, and a benring it printed.
        _, pdf = render(replaces_v1=True, foot_ring="AB12", rex=None)
        read, reissued_v1 = read_printed(pdf)
        changes = changes_between(read, printed({**BASE, "foot_ring": "CD34", "hair_notes": "Lång"}), reissued_v1)
        self.assertEqual({(c["label"], c["counts"]) for c in changes}, {("Benring", True), ("Hårlag", True)})

    def test_the_labels_of_the_template_since_2026_11_17(self):
        _, pdf = render()
        older = {
            "Färg och kännetecken": "Färg / kännetecken",
            "Foto av kaninen finns": "Foto finns",
            "Uppfödarens besättningsnummer": "Besättningsnummer",
            "Intygas av": "Uppfödarens namn",
        }
        spans = [(older.get(text.strip(), text), starts, flags) for text, starts, flags in spans_of(pdf)]
        self.assertEqual(sum(text in older.values() for text, _, _ in spans), len(older))
        read, _ = fields_in(spans)
        self.assertEqual(changes_between(read, printed(BASE)), [])

    def test_what_cannot_be_read_is_none(self):
        self.assertIsNone(read_printed(b"no pdf"))
        with fitz.open() as doc:
            doc.new_page().insert_text((72, 72), "Namn\nKalle")
            self.assertIsNone(read_printed(doc.tobytes()))


if __name__ == "__main__":
    unittest.main()
