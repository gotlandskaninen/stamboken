"""POST /api/v2/inkorg/upload: validation, conversion to JPEG without metadata, the quality check, the item.

isort:skip_file
"""

import io
import json
import os
from datetime import datetime
from types import SimpleNamespace
from unittest import mock

import utils.database as db  # noqa: E402
import utils.inbox as inbox  # noqa: E402
import utils.inbox_transcription as transcription  # noqa: E402
from herdbook import limiter  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

from tests.ht_helpers import ht_row  # noqa: E402
from tests.inbox_fixtures import InboxTest, blurry, encoded, pdf, photo  # noqa: E402


class TestUpload(InboxTest):
    def documents(self, item_id):
        return list(db.InboxDocument.select().where(db.InboxDocument.item == item_id).order_by(db.InboxDocument.id))

    def test_owner_upload_makes_an_item_and_notifies_the_genebank(self):
        self.login("owner")
        files = [
            ("a.jpg", encoded(photo())),
            ("b.png", encoded(photo(seed=2), "PNG")),
            ("c.webp", encoded(photo(), "WEBP")),
        ]
        resp = self.upload(*files, message="Tre intyg från i våras")
        self.assertEqual(resp.status_code, 201, resp.get_json())
        body = resp.get_json()
        item = db.InboxItem.get_by_id(body["item"]["id"])
        self.assertEqual((item.kind, item.state, item.herd_id, item.genebank_id), ("upload", "ny", self.herds[0].id, 1))
        self.assertEqual((item.sender_user_id, item.message), (self.owner.id, "Tre intyg från i våras"))
        self.assertEqual(body["item"]["documents"], 3)
        documents = self.documents(item.id)
        self.assertEqual([d["id"] for d in body["documents"]], [d.id for d in documents])
        for document in documents:
            self.assertTrue(document.original_path.startswith("inkorg/original/"))
            with open(self.stored(document), "rb") as stored:
                self.assertEqual(stored.read(3), b"\xff\xd8\xff")
            self.assertIsNone(document.public_path)
        self.assertEqual([e.kind for e in db.InboxEvent.select().where(db.InboxEvent.item == item)], ["inkommen"])
        notified = sorted(n.user_id for n in db.Notice.select().where(db.Notice.kind == "ny_post"))
        self.assertEqual(notified, sorted([self.manager.id, self.helper.id]))  # not Mellerud's helper, not admin

    def test_take_makes_the_item_the_senders_and_tells_no_one(self):  # Registrera kanin, #334
        self.login("man")
        resp = self.upload(take="1")
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.assertEqual(resp.get_json()["item"]["state"], "tagen")
        item = db.InboxItem.get_by_id(resp.get_json()["item"]["id"])
        self.assertEqual((item.assigned_to_id, item.sender_user_id), (self.manager.id, self.manager.id))
        events = db.InboxEvent.select().where(db.InboxEvent.item == item).order_by(db.InboxEvent.id)
        self.assertEqual([e.kind for e in events], ["inkommen", "tagen"])
        self.assertFalse(db.Notice.select().where(db.Notice.kind == "ny_post").exists())

    def test_take_only_in_a_genebank_the_sender_works(self):
        self.login("mhjalp")  # Mellerud's helper may upload for G1, but not take it
        resp = self.upload(take="1")
        self.assertEqual(resp.status_code, 403, resp.get_json())
        self.assertFalse(db.InboxItem.select().exists())
        self.assertFalse(os.path.exists(os.path.join(self.folder, "inkorg", "original")))

    def test_exif_and_gps_are_gone_and_the_photo_is_upright(self):
        exif = Image.Exif()
        exif[0x0110] = "SecretCam"  # camera model
        exif[0x0112] = 6  # orientation: turn 90 degrees
        exif.get_ifd(0x8825)[2] = (57.0, 30.0, 0.0)  # GPS latitude
        self.login("owner")
        resp = self.upload(("p.jpg", encoded(photo((1600, 1200)), exif=exif)))
        self.assertEqual(resp.status_code, 201, resp.get_json())
        (document,) = self.documents(resp.get_json()["item"]["id"])
        with open(self.stored(document), "rb") as stored:
            data = stored.read()
        self.assertNotIn(b"Exif", data)
        self.assertNotIn(b"SecretCam", data)
        with Image.open(io.BytesIO(data)) as image:
            self.assertEqual(len(image.getexif()), 0)
            self.assertEqual(image.size, (1200, 1600))

    def test_black_text_on_transparent_png_is_legible_in_the_stored_jpeg(self):
        self.login("owner")
        for mode in ("RGBA", "P"):
            with self.subTest(mode=mode):
                image = Image.new(mode, (240, 200))
                ink = (0, 0, 0, 255)
                if mode == "P":
                    image.putpalette([0, 0, 0, 0, 0, 0])  # black in both entries, only index 0 is transparent
                    image.info["transparency"] = 0
                    ink = 1
                ImageDraw.Draw(image).text((40, 40), "Intyg", fill=ink, font_size=36)
                resp = self.upload(("intyg.png", encoded(image, "PNG")), accept_warnings="1")
                self.assertEqual(resp.status_code, 201, resp.get_json())
                (document,) = self.documents(resp.get_json()["item"]["id"])
                with Image.open(self.stored(document)) as stored:
                    self.assertGreater(min(stored.getpixel((10, 10))), 245)  # white background
                    self.assertLess(stored.crop((40, 40, 145, 96)).convert("L").getextrema()[0], 20)  # black text

    def test_heic_and_pdf_become_jpeg_page_by_page(self):
        self.login("owner")
        resp = self.upload(("iphone.heic", encoded(photo(), "HEIF")), ("skanning.pdf", pdf(photo(), photo(seed=3))))
        self.assertEqual(resp.status_code, 201, resp.get_json())
        body = resp.get_json()
        self.assertEqual([(d["file"], d["page"]) for d in body["documents"]], [(0, None), (1, 1), (1, 2)])
        for document in self.documents(body["item"]["id"]):
            with Image.open(self.stored(document)) as image:
                self.assertEqual(image.format, "JPEG")
                self.assertGreaterEqual(min(image.size), 1000)

    def test_a_blurry_or_small_photo_gets_a_warning(self):
        self.login("owner")
        files = [
            ("skarp.jpg", encoded(photo())),
            ("suddig.jpg", encoded(blurry())),
            ("liten.jpg", encoded(photo((600, 800)))),
        ]
        resp = self.upload(*files, accept_warnings="1")
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.assertEqual([d["warnings"] for d in resp.get_json()["documents"]], [[], ["suddig"], ["lag_upplosning"]])
        sharp, soft, _ = self.documents(resp.get_json()["item"]["id"])
        self.assertGreater(sharp.quality["sharpness"], inbox.MIN_SHARPNESS)
        self.assertLess(soft.quality["sharpness"], inbox.MIN_SHARPNESS)

    def test_a_flagged_upload_stores_nothing_until_the_warnings_are_accepted(self):
        self.login("owner")
        files = [("skarp.jpg", encoded(photo())), ("suddig.pdf", pdf(photo(), blurry()))]
        resp = self.upload(*files)
        self.assertEqual((resp.status_code, resp.mimetype), (409, "application/problem+json"))
        self.assertEqual(
            [(d["file"], d["page"], d["warnings"]) for d in resp.get_json()["warnings"]],
            [(0, None, []), (1, 1, []), (1, 2, ["suddig"])],
        )
        self.assertTrue(all("quality" in d and "id" not in d for d in resp.get_json()["warnings"]))
        self.assertFalse(db.InboxItem.select().exists())
        self.assertEqual(os.listdir(self.folder), [])
        resp = self.upload(*files, accept_warnings="1")
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.assertEqual([d["warnings"] for d in resp.get_json()["documents"]], [[], [], ["suddig"]])
        self.assertEqual(self.upload(dry_run="1").status_code, 201)  # dry_run is gone: an unflagged upload is stored

    def test_an_image_of_a_pixel_or_two_is_measured(self):
        for size in ((1, 1), (2, 900), (900, 2)):
            with self.subTest(size=size):
                quality = inbox.measure(Image.new("RGB", size, (200, 200, 200)))
                self.assertEqual(quality["short_side"], min(size))
        self.login("owner")
        resp = self.upload(("pixel.png", encoded(Image.new("RGB", (1, 1)), "PNG")), accept_warnings="1")
        self.assertNotEqual(resp.status_code, 500)
        self.assertIn("lag_upplosning", resp.get_json()["documents"][0]["warnings"])

    def test_one_decoded_image_at_a_time(self):
        """Ten large images in one request: each is closed before the next is decoded, a PDF page by page too."""
        live, peak = set(), []
        convert, close = Image.Image.convert, Image.Image.close

        def counting_convert(image, mode=None, *args, **kwargs):
            result = convert(image, mode, *args, **kwargs)
            if mode == "RGB":  # the decoded image the pipeline works on
                live.add(id(result))
                peak.append(len(live))
            return result

        def counting_close(image):
            live.discard(id(image))
            return close(image)

        large = [(f"{n}.jpg", encoded(photo((2000, 2600), seed=n), quality=20)) for n in range(10)]
        pages = [("tio.pdf", pdf(*[photo(seed=n) for n in range(10)]))]
        self.login("owner")
        for name, files in (("ten photos", large), ("ten pages", pages)):
            with (
                self.subTest(name),
                mock.patch.object(Image.Image, "convert", counting_convert),
                mock.patch.object(Image.Image, "close", counting_close),
            ):
                live.clear()
                peak.clear()
                resp = self.upload(*files)
                self.assertEqual(resp.status_code, 201, resp.get_json())
                self.assertEqual((len(peak), max(peak)), (10, 1))

    def test_refusals(self):
        self.login("owner")
        too_many_pixels = encoded(Image.new("1", (8000, 6000)), "PNG")
        cases = [
            ("no herd", self.upload(herd=""), 400),
            ("unknown herd", self.upload(herd="G999"), 400),
            ("gif", self.upload(("x.gif", encoded(photo((100, 100)), "GIF"))), 415),
            ("text named jpg", self.upload(("x.jpg", b"not an image at all")), 415),
            ("corrupt", self.upload(("x.jpg", b"\xff\xd8\xff" + bytes(range(256)) * 8)), 422),
            ("over 25 MB", self.upload(("x.jpg", b"\xff\xd8\xff" + bytes(25 * 1024 * 1024))), 413),
            ("40 megapixels", self.upload(("x.png", too_many_pixels)), 413),
            ("11 files", self.upload(*[("x.jpg", encoded(photo((200, 200))))] * 11), 400),
            ("11 pages", self.upload(("x.pdf", pdf(*[photo((200, 200))] * 11))), 400),
        ]
        for name, resp, status in cases:
            with self.subTest(name):
                self.assertEqual(resp.status_code, status, resp.get_json())
        self.assertFalse(db.InboxItem.select().exists())
        self.assertEqual(os.listdir(self.folder), [])

    def test_who_may_upload_for_a_herd(self):
        self.assertEqual(self.upload().status_code, 401)
        for username, herd, status in [
            ("owner", "G2", 403),  # not their herd
            ("spec", "G1", 403),  # a viewer
            ("mhjalp", "G1", 201),  # anyone working in the queue, for any herd
            ("man", "M3", 201),
            ("owner", "G1", 201),
        ]:
            with self.subTest(username=username, herd=herd):
                self.login(username)
                self.assertEqual(self.upload(herd=herd).status_code, status)

    def test_a_photo_over_the_apps_11_mb_is_stored(self):
        noise = Image.frombytes("RGB", (2000, 2000), os.urandom(2000 * 2000 * 3))
        big = encoded(noise, "PNG")
        self.assertGreater(len(big), 11 * 1024 * 1024)
        self.login("owner")
        self.assertEqual(self.upload(("a.png", big), accept_warnings="1").status_code, 201)

    def test_a_body_over_what_nginx_lets_through_is_refused_as_problem_json(self):
        # Refused by its length before any file is read, so the bytes need not be images.
        part = b"\xff\xd8\xff" + bytes(20 * 1024 * 1024)  # each file under 25 MB, together over 50
        self.login("owner")
        resp = self.upload(("a.jpg", part), ("b.jpg", part), ("c.jpg", part))
        self.assertEqual((resp.status_code, resp.mimetype), (413, "application/problem+json"))
        self.assertIn("50 MB", resp.get_json()["detail"])
        self.assertFalse(db.InboxItem.select().exists())
        noise = Image.frombytes("RGB", (1100, 1100), os.urandom(1100 * 1100 * 3))
        self.assertEqual(self.upload(("a.png", encoded(noise, "PNG")), accept_warnings="1").status_code, 201)

    def test_files_are_removed_when_the_item_cannot_be_written(self):
        self.login("owner")
        with mock.patch.object(inbox, "create_upload", side_effect=RuntimeError("database gone")):
            with self.assertRaises(RuntimeError):
                self.upload(("a.jpg", encoded(photo())), ("b.jpg", encoded(photo(seed=2))))
        self.assertEqual(os.listdir(os.path.join(self.folder, "inkorg", "original")), [])


class TestUploadRateLimit(InboxTest):
    def setUp(self):
        super().setUp()
        limiter.reset()  # memory:// counters from earlier tests in this worker
        limiter.enabled = True
        self.addCleanup(limiter.reset)
        self.addCleanup(setattr, limiter, "enabled", False)

    def test_twenty_stored_uploads_an_hour_per_user(self):
        small = ("x.jpg", encoded(photo((200, 200))))  # flagged: low resolution
        self.assertEqual(self.upload(small).status_code, 401)  # anonymous: no limit to count
        self.login("owner")
        self.assertEqual([self.upload(small).status_code for _ in range(25)], [409] * 25)  # refusals spend nothing
        codes = [self.upload(small, accept_warnings="1").status_code for _ in range(21)]
        self.assertEqual(codes, [201] * 20 + [429])
        resp = self.upload(small, accept_warnings="1")
        self.assertEqual((resp.status_code, resp.mimetype), (429, "application/problem+json"))
        self.assertEqual(resp.get_json()["type"], "rate-limit-exceeded")
        self.login("man")  # another user has an hour of their own
        self.assertEqual(self.upload(small, accept_warnings="1").status_code, 201)

    def test_a_queue_worker_has_no_limit_of_twenty(self):  # Registrera kanin, #334
        small = ("x.jpg", encoded(photo((200, 200))))
        self.login("hjalp")
        codes = [self.upload(small, accept_warnings="1").status_code for _ in range(21)]
        self.assertEqual(codes, [201] * 21)

    def test_sixty_requests_an_hour_per_user_whatever_their_answer(self):
        small = ("x.jpg", encoded(photo((200, 200))))
        self.login("owner")
        self.assertEqual([self.upload(small).status_code for _ in range(60)], [409] * 60)
        self.assertEqual(self.upload(small).status_code, 429)
        self.login("man")
        self.assertEqual(self.upload(small).status_code, 409)


class TestTranscription(InboxTest):
    """The sender's own reading of a certificate (#463) is kept per file, as a proposal beside the model's."""

    def read(self):
        return {"fodelsedatum": "2026-05-01", "kon": "Hona", "namn": "Lotta", "far": {"namn": "Olle"}}

    def test_a_transcription_is_kept_on_the_files_first_page_with_its_proposal(self):
        self.login("owner")
        resp = self.upload(
            ("a.jpg", encoded(photo())),
            ("b.jpg", encoded(photo(seed=2))),
            transcription=json.dumps({"1": self.read()}),
        )
        self.assertEqual(resp.status_code, 201, resp.get_json())
        first, second = db.InboxDocument.select().order_by(db.InboxDocument.id)
        self.assertIsNone(first.transcription)
        self.assertEqual(second.transcription["namn"], "Lotta")
        self.assertEqual(second.transcription["far"], {"namn": "Olle"})
        self.assertEqual(second.transcription_proposal["fields"]["birth_date"]["value"], "2026-05-01")
        self.assertEqual(second.proposal, None)  # the model's proposal is its own
        event = db.InboxEvent.get(db.InboxEvent.kind == "inkommen")
        self.assertEqual(event.detail["transcribed"], 1)

    def test_an_upload_without_one_is_as_before(self):
        self.login("owner")
        self.assertEqual(self.upload().status_code, 201)
        document = db.InboxDocument.get()
        self.assertEqual((document.transcription, document.transcription_proposal), (None, None))
        self.assertNotIn("transcribed", db.InboxEvent.get().detail)

    def test_an_empty_transcription_is_not_kept(self):
        self.login("owner")
        self.assertEqual(self.upload(transcription=json.dumps({"0": {"namn": "  ", "far": {}}})).status_code, 201)
        self.assertIsNone(db.InboxDocument.get().transcription)

    def test_what_is_not_text_or_too_long_or_unknown_is_refused(self):
        self.login("owner")
        for bad in (
            "inte json",
            json.dumps([1]),
            json.dumps({"3": {"namn": "x"}}),  # no such file
            json.dumps({"0": {"namn": "x" * 61}}),
            json.dumps({"0": {"namn": 5}}),
            json.dumps({"0": "Lotta"}),
            json.dumps({"²": {"namn": "x"}}),  # isdigit but not a number
            json.dumps({"0": {"namn": "x"}, "00": {"namn": "y"}}),  # the same file twice
            json.dumps({"0": {"anteckning": "x" * 501}}),
        ):
            self.assertEqual(self.upload(transcription=bad).status_code, 400, bad)
        self.assertEqual(db.InboxItem.select().count(), 0)

    def test_a_lone_surrogate_is_dropped_not_a_500(self):
        self.login("owner")
        resp = self.upload(transcription='{"0": {"namn": "Lo\\ud800tta"}}')
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.assertEqual(db.InboxDocument.get().transcription, {"namn": "Lotta"})

    def test_only_known_fields_are_kept(self):
        self.login("owner")
        self.upload(transcription=json.dumps({"0": {"namn": "Lotta", "hemlig": "x", "farfar": {"hemlig": "Y"}}}))
        self.assertEqual(db.InboxDocument.get().transcription, {"namn": "Lotta"})

    def test_the_lenient_cleaner_takes_a_blank_field_before_a_written_one(self):
        written = {"far": {"namn": "", "genbanksnr": "G9002-2401"}}
        self.assertEqual(transcription.lenient(written), {"far": {"genbanksnr": "G9002-2401"}})
        self.assertIsNone(transcription.lenient({"far": {"namn": ""}, "namn": ""}))

    def test_the_colours_and_grandparents_are_kept_and_the_colours_proposed(self):
        written = {"ogonfarg": "Brun", "klofarg": "Mörk", "bukfarg": "Vit", "farfar": {"namn": "Y"}}
        self.login("owner")
        self.upload(transcription=json.dumps({"0": written}))
        document = db.InboxDocument.get()
        self.assertEqual(document.transcription, written)
        fields = document.transcription_proposal["fields"]
        self.assertEqual(
            [fields[key]["value"] for key in ("eye_color", "claw_color", "belly_color")], ["Brun", "Mörk", "Vit"]
        )

    def test_the_papers_own_colour_leaves_the_colour_unchosen_and_shows_both(self):
        self.login("owner")
        self.upload(transcription=json.dumps({"0": {"farg": "Viltgrå", "farg_pa_intyget": "Blågrå"}}))
        document = db.InboxDocument.get()
        self.assertEqual(document.transcription, {"farg": "Viltgrå", "farg_pa_intyget": "Blågrå"})
        self.assertEqual(
            document.transcription_proposal["fields"]["color"],
            {"value": None, "source": "osäker", "read": "Viltgrå (på intyget står: Blågrå)", "paper": "Blågrå"},
        )

    def test_the_lists_label_typed_as_text_is_the_colour(self):
        item = SimpleNamespace(genebank_id=self.genebanks[0].id, herd_id=None)
        black = db.Color.create(name="Svart", genebank=self.genebanks[0])
        reading = {"farg": f" {black.id}  svart ", "farg_pa_intyget": "Svart"}
        colour = transcription.propose(reading, item)["fields"]["color"]
        self.assertEqual((colour["value"], colour["source"]), ("Svart", "läst"))
        self.assertEqual(reading["farg"], f" {black.id}  svart ")  # what she wrote is kept

    def test_the_papers_colour_alone_or_like_the_lists(self):
        item = SimpleNamespace(genebank_id=self.genebanks[0].id, herd_id=None)
        alone = transcription.propose({"farg_pa_intyget": "Blågrå"}, item)["fields"]["color"]
        self.assertEqual((alone["value"], alone["read"]), (None, "på intyget står: Blågrå"))
        grey = db.Color.create(name="Viltgrå", genebank=self.genebanks[0])
        same = transcription.propose({"farg": "Viltgrå", "farg_pa_intyget": "viltgrå"}, item)["fields"]["color"]
        self.assertEqual(same["value"], "Viltgrå")
        labelled = transcription.propose({"farg": "Viltgrå", "farg_pa_intyget": f"{grey.id} Viltgrå"}, item)
        self.assertEqual(labelled["fields"]["color"]["value"], "Viltgrå")
        lower = transcription.propose({"farg": "viltgrå", "farg_pa_intyget": f"{grey.id} Viltgrå"}, item)
        self.assertEqual(lower["fields"]["color"]["value"], "Viltgrå")
        wrong = transcription.propose({"farg": "Viltgrå", "farg_pa_intyget": f"{grey.id + 1} Viltgrå"}, item)
        self.assertIsNone(wrong["fields"]["color"]["value"])
        self.assertEqual(wrong["fields"]["color"]["paper"], f"{grey.id + 1} Viltgrå")

    def test_the_papers_colour_keeps_what_the_register_says_differs(self):
        item = SimpleNamespace(genebank_id=self.genebanks[0].id, herd_id=None)
        found = {"fields": {"color": {"value": None, "source": "avviker", "read": "Vit", "registry": "Svart"}}}
        with mock.patch.object(transcription, "build_proposal", return_value=found):
            colour = transcription.propose({"farg": "Vit", "farg_pa_intyget": "Gräddvit"}, item)["fields"]["color"]
        self.assertEqual((colour["source"], colour["registry"]), ("avviker", "Svart"))

    def test_an_old_tabs_free_text_is_read_as_before(self):
        old = {"kon": "hona.", "fodelsedatum": "26/9-26", "farg": "blå grå"}
        self.assertEqual(transcription.clean(old), old)
        item = SimpleNamespace(genebank_id=self.genebanks[0].id, herd_id=None)
        fields = transcription.propose(old, item)["fields"]
        self.assertEqual(fields["sex"]["value"], "female")
        self.assertEqual(fields["birth_date"]["value"], "2026-09-26")
        self.assertEqual(fields["color"]["read"], "blå grå")

    def test_an_unknown_sex_is_left_for_the_handler(self):
        item = SimpleNamespace(genebank_id=self.genebanks[0].id, herd_id=None)
        sex = transcription.propose({"kon": "Okänt"}, item)["fields"]["sex"]
        self.assertEqual((sex["value"], sex["read"]), (None, "Okänt"))

    def test_the_image_reading_is_heard_only_while_it_stands(self):
        self.login("owner")
        self.upload(transcription=json.dumps({"0": {"namn": "Lotta"}}))
        document = db.InboxDocument.get()
        document.proposal = {"fields": {}, "checks": []}
        for status, heard in (("vantar", None), ("klar", document.proposal)):
            with self.subTest(status):
                document.interpretation_status = status
                with mock.patch.object(inbox.transcription, "propose", return_value={"fields": {}}) as propose:
                    inbox._transcription_now(document)  # pylint: disable=protected-access
                self.assertEqual(propose.call_args.args[2], heard)

    def test_a_note_is_kept_beside_the_fields_and_alone_gives_no_proposal(self):
        note = "Farfar står fel på intyget, det ska vara G1274-2401.\nResten stämmer."
        self.login("owner")
        resp = self.upload(
            ("a.jpg", encoded(photo())),
            ("b.jpg", encoded(photo(seed=2))),
            transcription=json.dumps(
                {"0": {"anteckning": f"  {note} "}, "1": {**self.read(), "anteckning": "x" * 500}}
            ),
        )
        self.assertEqual(resp.status_code, 201, resp.get_json())
        alone, written = db.InboxDocument.select().order_by(db.InboxDocument.id)
        self.assertEqual(alone.transcription, {"anteckning": note})
        self.assertIsNone(alone.transcription_proposal)
        self.assertEqual(written.transcription["anteckning"], "x" * 500)
        self.assertEqual(written.transcription_proposal["fields"]["name"]["value"], "Lotta")

    def test_the_one_who_takes_the_item_does_not_transcribe(self):
        self.login("man")
        resp = self.upload(take="1", transcription=json.dumps({"0": self.read()}))
        self.assertEqual(resp.status_code, 400)

    def test_the_documents_show_it_and_a_purge_takes_it(self):
        self.login("owner")
        item_id = self.upload(transcription=json.dumps({"0": self.read()})).get_json()["item"]["id"]
        self.login("man")
        shown = self.client.get(f"/api/v2/inkorg/{item_id}").get_json()["documents"][0]
        self.assertEqual(shown["transcription"]["namn"], "Lotta")
        self.assertIn("fields", shown["transcription_proposal"])
        self.login("mhjalp")  # works in the queue, but not in Gotland's genebank: the register's part stays out
        viewed = self.client.get(f"/api/v2/inkorg/{item_id}").get_json()["documents"][0]
        self.assertEqual(viewed["transcription"]["namn"], "Lotta")
        self.assertIsNone(viewed["transcription_proposal"])
        inbox_purge = __import__("utils.inbox_purge", fromlist=["x"])
        with db.DB_PROXY.atomic():
            inbox_purge._null_originals(db.InboxDocument.item == item_id)  # pylint: disable=protected-access
        document = db.InboxDocument.get()
        self.assertEqual((document.transcription, document.transcription_proposal), (None, None))


class TestComment(InboxTest):
    """POST /inkorg/mina-inskick/<id>/kommentar: the sender's text on an open item of theirs (#528)."""

    def comment(self, item, text="Det tredje intyget är ändrat för hand."):
        return self.client.post(f"/api/v2/inkorg/mina-inskick/{item.id}/kommentar", json={"text": text})

    def test_the_sender_comments_and_the_handler_is_told(self):
        item = self.item()
        inbox.take(item, self.helper, over=False)
        self.login("owner")
        self.assertEqual(self.comment(item).status_code, 201)
        (event,) = db.InboxEvent.select().where((db.InboxEvent.item == item) & (db.InboxEvent.kind == "svar"))
        self.assertEqual(
            event.detail,
            {
                "text": "Det tredje intyget är ändrat för hand.",
                "documents": [],
                "sender_user": self.owner.id,
                "uploader": True,
            },
        )
        (notice,) = db.Notice.select().where(db.Notice.kind == "svar")
        self.assertEqual((notice.user_id, notice.item_id), (self.helper.id, item.id))
        self.assertTrue(inbox.my_uploads(self.owner)[0]["can_comment"])
        (shown,) = inbox.my_uploads(self.owner)[0]["exchange"]
        self.assertEqual((shown["kind"], shown["text"]), ("svar", "Det tredje intyget är ändrat för hand."))

    def test_not_on_someone_elses_item_nor_a_closed_one(self):
        item = self.item(sender=self.manager)
        self.login("owner")
        self.assertEqual(self.comment(item).status_code, 404)
        mine = self.item()
        inbox._set_state(mine, "klar")
        mine.save()
        self.assertEqual(self.comment(mine).status_code, 409)
        self.assertFalse(next(r for r in inbox.my_uploads(self.owner) if r["id"] == mine.id)["can_comment"])
        self.assertFalse(db.InboxEvent.select().where(db.InboxEvent.kind == "svar").exists())

    def test_empty_and_too_long_text_is_refused_and_tokens_are_masked(self):
        item = self.item()
        self.login("owner")
        self.assertEqual(self.comment(item, "  ").status_code, 400)
        self.assertEqual(self.comment(item, "x" * 2001).status_code, 400)
        self.assertEqual(self.comment(item, 5).status_code, 400)
        token = "12." + "a" * 22
        self.assertEqual(self.comment(item, f"Se {token}").status_code, 201)
        (event,) = db.InboxEvent.select().where(db.InboxEvent.kind == "svar")
        self.assertNotIn(token, event.detail["text"])

    def test_a_comment_does_not_end_a_wait_for_someone_else_but_does_one_for_the_sender(self):
        item = self.item()
        inbox.take(item, self.helper, over=False)
        inbox._set_state(item, "vantar_uppfodare")  # asked another herd's holder, not the sender
        item.save()
        self.login("owner")
        self.assertEqual(self.comment(item).status_code, 201)
        self.assertEqual(self.reload(item).state, "vantar_uppfodare")
        inbox._set_state(item, "ofullstandig")
        item.save()
        self.assertEqual(self.comment(item).status_code, 201)
        self.assertEqual(self.reload(item).state, "tagen")


class TestCertificateLookup(InboxTest):
    """#786: the parents written off a certificate, looked up before it is sent in."""

    def setUp(self):
        super().setUp()
        gotland, mellerud = self.genebanks
        herd = self.herds[0]
        other = db.Herd.create(genebank=mellerud, herd="M9", herd_name="Annan genbank", is_active=True)

        def rabbit(number, sex, where=herd, **more):
            return db.Individual.create(
                number=number, name="Hemlig", sex=sex, origin_herd=where, is_active=True, **more
            )

        def litter(father, mother):
            return db.Breeding.create(
                breeding_herd_id=herd.id, father=father, mother=mother, birth_date="2024-05-01", litter_size=3
            )

        farfar, farmor = rabbit("G1-2001", "male"), rabbit("G1-2002", "female")
        far = rabbit("G1-2101", "male", breeding=litter(farfar, farmor))
        mor = rabbit("G1-2102", "female")
        rabbit("G1-2301", "male", breeding=litter(far, mor))
        rabbit("M9-2001", "male", where=other)

    def look(self, herd="G1", **numbers):
        return self.client.get("/api/v2/inkorg/intygskontroll", query_string={"herd": herd, **numbers})

    def test_each_box_says_only_how_it_compares(self):
        self.login("owner")
        # nothing to compare with: the rabbit on the certificate is not in Stamboken
        found = self.look(far="g1 2101", mor="G1-2102", farfar="1-2001", farmor="G1-2999").get_json()
        self.assertEqual(
            found, {"rows": {"far": "finns", "mor": "finns", "farfar": "stammer", "farmor": "annan_foralder"}}
        )
        # the rabbit is, so its parents are compared too; no number or name of the register's in the answer
        found = self.look(individ="G1-2301", far="G1-2001", mor="G1-2102").get_data(as_text=True)
        self.assertEqual(json.loads(found), {"rows": {"far": "annan", "mor": "stammer"}})
        self.assertNotIn("Hemlig", found)
        self.assertNotIn("2101", found)

    def test_grandparents_follow_the_rabbits_own_parents_not_the_ones_written(self):
        self.login("owner")
        other_farfar = db.Individual.create(number="G1-2003", sex="male", origin_herd=self.herds[0], is_active=True)
        litter = db.Breeding.create(
            breeding_herd_id=self.herds[0].id, father=other_farfar, birth_date="2024-06-01", litter_size=1
        )
        db.Individual.create(number="G1-2103", sex="male", origin_herd=self.herds[0], is_active=True, breeding=litter)
        # the written far is another than the rabbit's: its father is not the rabbit's farfar
        rows = self.look(individ="G1-2301", far="G1-2103", farfar="G1-2003").get_json()["rows"]
        self.assertEqual(rows, {"far": "annan", "farfar": "annan"})
        rows = self.look(individ="G1-2301", far="G1-2103", farfar="G1-2001").get_json()["rows"]
        self.assertEqual(rows, {"far": "annan", "farfar": "stammer"})

    def test_a_parent_of_the_other_sex_is_not_compared_through(self):
        # a doe whose father is G1-2001, written as far: her father is not a farfar
        litter = db.Individual.get(db.Individual.number == "G1-2101").breeding_id
        db.Individual.create(number="G1-2104", sex="female", origin_herd=self.herds[0], is_active=True, breeding=litter)
        self.login("owner")
        rows = self.look(far="G1-2104", farfar="G1-2001").get_json()["rows"]
        self.assertEqual(rows, {"far": "hona", "farfar": "finns"})

    def test_a_registered_parent_that_is_not_seen_is_not_gone_round(self):
        # the rabbit's own far and mor are voided: what is written instead never confirms a grandparent
        rabbit = db.Individual.get(db.Individual.number == "G1-2301")
        litter = db.Breeding.get_by_id(rabbit.breeding_id)
        mothers = db.Breeding.create(
            breeding_herd_id=self.herds[0].id,
            mother=db.Individual.get(db.Individual.number == "G1-2002"),
            birth_date="2023-05-01",
            litter_size=1,
        )
        db.Individual.create(
            number="G1-2105", sex="female", origin_herd=self.herds[0], is_active=True, breeding=mothers
        )
        for parent in (litter.father_id, litter.mother_id):
            db.Individual.update(voided=datetime.now(), is_active=False).where(db.Individual.id == parent).execute()
        other_far = db.Individual.create(
            number="G1-2106",
            sex="male",
            origin_herd=self.herds[0],
            is_active=True,
            breeding=db.Individual.get(db.Individual.number == "G1-2101").breeding_id,
        )
        self.login("owner")
        rows = self.look(individ="G1-2301", far=other_far.number, farfar="G1-2001").get_json()["rows"]
        self.assertEqual(rows, {"far": "finns", "farfar": "finns"})
        rows = self.look(individ="G1-2301", mor="G1-2105", mormor="G1-2002", morfar="G1-2999").get_json()["rows"]
        self.assertEqual(rows, {"mor": "finns", "mormor": "finns", "morfar": "saknas"})

    def test_an_older_number_in_two_parts(self):
        self.login("owner")
        db.Individual.create(number="G1-211A", sex="male", origin_herd=self.herds[0], is_active=True)
        self.upload(
            transcription=json.dumps(
                {
                    "0": {
                        "far": {"genbanksnr": "G1", "ar_kull_individ": "211A"},
                        "mor": {"genbanksnr": "M9", "ar_kull_individ": "211A"},
                    }
                }
            )
        )
        self.assertNotIn("svar", db.InboxDocument.get().transcription)
        self.assertEqual(self.look(mor="M9-211A").get_json()["rows"], {"mor": "annan_genbank"})
        for text in ("M-9-2001", "M.9-2001"):
            self.assertEqual(self.look(mor=text).get_json()["rows"], {"mor": "annan_genbank"}, text)

    def test_the_kept_answer_is_the_one_the_account_was_given(self):
        db.Individual.create(number="G1-2401", sex="male", origin_herd=self.herds[0], is_active=True)
        ht_row(
            "ATTESTATION",
            individual=db.Individual.get(db.Individual.number == "G1-2401"),
            herd=db.Herd.get(db.Herd.herd == "M9"),
            herd_tracking_date="2025-01-01",
        )
        self.login("owner")
        self.upload(transcription=json.dumps({"0": {"far": {"genbanksnr": "G1-2401"}}}))
        self.assertEqual(db.InboxDocument.get().transcription["svar"], {"far": "saknas"})

    def test_the_answer_is_shown_only_to_who_works_the_genebank(self):
        self.login("owner")
        item_id = self.upload(transcription=json.dumps({"0": {"far": {"genbanksnr": "G1-2102"}}})).get_json()["item"]
        path = f"/api/v2/inkorg/{item_id['id']}"
        for username, expected in (("hjalp", {"far": "hona"}), ("mhjalp", None)):
            self.login(username)
            (document,) = self.client.get(path).get_json()["documents"]
            self.assertEqual(document["transcription"].get("svar"), expected, username)
            self.assertEqual(document["transcription"]["far"], {"genbanksnr": "G1-2102"})

    def test_a_number_in_two_parts_is_one_number(self):
        self.login("owner")
        reading = {"far": {"genbanksnr": "G1", "ar_kull_individ": "2101"}}
        self.upload(transcription=json.dumps({"0": reading}))
        self.assertNotIn("svar", db.InboxDocument.get().transcription)

    def test_a_number_that_is_not_there_or_is_of_the_other_sex(self):
        self.login("owner")
        rows = self.look(far="G1-2102", mor="G1-21", morfar="G1-2002").get_json()["rows"]
        self.assertEqual(rows, {"far": "hona", "mor": "saknas", "morfar": "hona"})
        self.assertEqual(self.look().get_json(), {"rows": {}})

    def test_nothing_outside_the_herds_genebank(self):
        self.login("owner")
        # the other genebank's letter alone says so: there or not, the answer is the same
        for number in ("M9-2001", "M9-9999"):
            rows = self.look(far=number, mor="G1-9999").get_json()["rows"]
            self.assertEqual(rows, {"far": "annan_genbank", "mor": "saknas"})
        # an old litter with a father of the other genebank says nothing about him
        other = db.Individual.get(db.Individual.number == "M9-2001")
        rabbit = db.Individual.get(db.Individual.number == "G1-2301")
        db.DB_PROXY.execute_sql("SET session_replication_role = replica")  # as data from before the trigger
        try:
            db.Breeding.update(father=other).where(db.Breeding.id == rabbit.breeding_id).execute()
        finally:
            db.DB_PROXY.execute_sql("SET session_replication_role = DEFAULT")
        rows = self.look(individ="G1-2301", far="G1-2101").get_json()["rows"]
        self.assertEqual(rows, {"far": "finns"})

    def test_a_number_that_cannot_be_read_is_not_called_another_rabbit(self):
        self.login("owner")
        rows = self.look(individ="G1-2301", far="G1/2101").get_json()["rows"]
        self.assertEqual(rows, {"far": "saknas"})

    def test_a_registered_number_of_another_shape_is_still_found(self):
        self.login("owner")
        db.Individual.create(number="G1-211A", sex="male", origin_herd=self.herds[0], is_active=True)
        self.assertEqual(self.look(far="G1-211A").get_json()["rows"], {"far": "finns"})
        # and it is another than the registered father, as said of any rabbit found
        self.assertEqual(self.look(individ="G1-2301", far="G1-211A").get_json()["rows"], {"far": "annan"})

    def test_the_answers_stay_behind_when_the_item_changes_genebank(self):
        self.login("owner")
        item_id = self.upload(transcription=json.dumps({"0": {"mor": {"genbanksnr": "G1-2101"}}})).get_json()["item"][
            "id"
        ]
        self.assertIn("svar", db.InboxDocument.get().transcription)
        with db.DB_PROXY.atomic():
            inbox._move(db.InboxItem.get_by_id(item_id), self.genebanks[1].id, None)  # pylint: disable=protected-access
        self.assertEqual(db.InboxDocument.get().transcription, {"mor": {"genbanksnr": "G1-2101"}})

    def test_only_who_may_send_in_for_the_herd(self):
        self.assertEqual(self.look(far="G1-2101").status_code, 401)
        self.login("spec")
        self.assertEqual(self.look(far="G1-2101").status_code, 403)
        self.login("owner")
        self.assertEqual(self.look(herd="M9", far="M9-2001").status_code, 403)
        self.assertEqual(self.look(herd="G9", far="G1-2101").status_code, 400)

    def test_a_rabbit_the_account_may_not_read_is_not_answered_about(self):
        # held in a genebank the owner has no part in, though born in her own
        db.Individual.create(number="G1-2401", sex="male", origin_herd=self.herds[0], is_active=True)
        ht_row(
            "ATTESTATION",
            individual=db.Individual.get(db.Individual.number == "G1-2401"),
            herd=db.Herd.get(db.Herd.herd == "M9"),
            herd_tracking_date="2025-01-01",
        )
        self.login("owner")
        self.assertEqual(self.look(far="G1-2401").get_json(), {"rows": {"far": "saknas"}})

    def test_the_handler_sees_what_did_not_match(self):
        self.login("owner")
        reading = {"far": {"genbanksnr": "G1-2102"}, "mor": {"genbanksnr": "G1-2102"}, "svar": {"mor": "annan"}}
        self.upload(transcription=json.dumps({"0": reading}))
        saved = db.InboxDocument.get().transcription
        self.assertEqual(saved["svar"], {"far": "hona"})  # the server's own answer, never the sender's claim

    def test_the_answers_stay_out_for_who_does_not_work_the_genebank(self):
        self.login("owner")
        reading = {"mor": {"genbanksnr": "G1-2101"}}
        item_id = self.upload(transcription=json.dumps({"0": reading})).get_json()["item"]["id"]

        def shown(user):
            self.login(user)
            return self.client.get(f"/api/v2/inkorg/{item_id}").get_json()["documents"][0]["transcription"]

        self.assertEqual(shown("man"), {**reading, "svar": {"mor": "hane"}})
        # works in the queue, but not in Gotland's genebank: the answers say which rabbits exist
        self.assertEqual(shown("mhjalp"), reading)
