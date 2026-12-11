import os
import unittest

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

from utils.cert_acess import content_disposition, download_filename, filename_part  # noqa: E402


class DownloadFilenameTest(unittest.TestCase):
    def test_the_name_rules_of_492(self):
        for name, part in [
            ("Gråsparv", "Gråsparv"),
            ("Guldstengården's LUCY", "Guldstengårdens-LUCY"),
            ("Majken (II)", "Majken-II"),
            ("  Stora   Bruna  ", "Stora-Bruna"),
            ("a - b", "a-b"),
            ("snö_vit", "snövit"),
            ("A/B:C", "ABC"),
            ("", ""),
            (None, ""),
            ("x" * 37, "x" * 37),
        ]:
            self.assertEqual(filename_part(name), part, name)

    def test_parts_joined_by_underscore_and_empty_ones_left_out(self):
        self.assertEqual(
            download_filename("G1150-1723", "genbanksintyg", "Gråsparv"), "G1150-1723_genbanksintyg_Gråsparv.pdf"
        )
        self.assertEqual(download_filename("G1274-2512", "genbanksintyg", ""), "G1274-2512_genbanksintyg.pdf")
        self.assertEqual(
            download_filename("G1274", "forsaljningsbevis", "2026-12-09"), "G1274_forsaljningsbevis_2026-12-09.pdf"
        )

    def test_header_has_ascii_fallback_and_utf8_name(self):
        self.assertEqual(
            content_disposition("G1-1_genbanksintyg_Gråsparv.pdf"),
            "inline; filename=G1-1_genbanksintyg_Grasparv.pdf; filename*=UTF-8''G1-1_genbanksintyg_Gr%C3%A5sparv.pdf",
        )
        self.assertTrue(content_disposition("a.pdf", "attachment").startswith("attachment; "))


if __name__ == "__main__":
    unittest.main()
