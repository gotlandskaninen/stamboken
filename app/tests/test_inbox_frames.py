"""Where the fields lie on a photo of a certificate (#834): the fit, the turns, Tesseract on drawn forms, and the job.

No real certificates: the forms are drawn from their maps, with made-up rabbits.

isort:skip_file
"""

import io
import subprocess
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

import numpy as np
import pypdfium2
import utils.database as db  # noqa: E402
import utils.forsaljningsbevis as forsaljningsbevis  # noqa: E402
import utils.inbox_frames as inbox_frames  # noqa: E402
import utils.inbox_interpreter as interpreter  # noqa: E402
import utils.inbox_purge as inbox_purge  # noqa: E402
import utils.settings as settings  # noqa: E402
from PIL import Image, ImageDraw, ImageFont  # noqa: E402
from utils.certificates_v2 import CertificateGeneratorV2  # noqa: E402
from utils.inbox_paper import turned  # noqa: E402

from tests.database_test import rewind_migrations  # noqa: E402
from tests.inbox_fixtures import InboxTest, encoded, photo  # noqa: E402
from tests.test_certificates_v2 import _sample_data  # noqa: E402

GREEN, OLD, TYPED = "handskrivet", "handskrivet_aldre", "datormall"
SCALE = 2.4  # pixels a unit of the map
SIZE = (round(910 * SCALE), round(1287 * SCALE))
COLOURS = {"eye_color", "claw_color", "belly_color"}  # the older form has no such fields
PRINTED = {
    "GENBANKSNR": "Genbanksnr (öra.höger)",
    "AR": "År, Kull, Individ (öra.vänster)",
    "FARGKANNETECKEN": "Färg/kännetecken",
    "OGONFARG": "Ögonfärg",
    "KLOFARGER": "Klofärg(er)",
    "AVVIKANDE": "Avvikande hårlag (ex.rex)",
    "OVRIGA": "Övriga upplysningar",
    "TOTALT": "Totalt antal födda i kullen",
    "ANTAL": "Antal levande i kullen",
    "ANTALET": "Antalet levande i kullen",
    "EFTER": "efter 6 veckor",
    "HARSTAMNING": "HÄRSTAMNING",
    "FODELSEDATUM": "Födelsedatum",
    "KON": "Kön",
    "FOTO": "Foto finns",
    "EPOST": "E-post",
}
CAPITALS = ("IDENTITET", "JORDBRUKSVERKET")
WRITTEN = {"paper_number": "G9001 2512", "name": "Testa", "sex": "Hona", "birth_date": "250110", "color": "Svart"}


def font(size):
    return ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", round(size * SCALE))


def drawn(name):
    """The form of the map `name`, printed in green, with a made-up rabbit written in it."""
    form = inbox_frames.forms()[name]
    image = Image.new("RGB", SIZE, (244, 244, 238))
    draw = ImageDraw.Draw(image)
    for field, box in form["fields"].items():
        draw.rectangle([v * SCALE for v in box], outline=(60, 160, 90), width=3)
        text = WRITTEN.get(field, "4" if field.startswith("litter") else "Grå" if field in COLOURS else "G9002 1911")
        draw.text(((box[0] + 60) * SCALE, (box[3] - 2) * SCALE), text, (30, 30, 90), font(13), "ls")
    for word, x, y in form["labels"]:
        text = PRINTED.get(word) or (word if word in CAPITALS else word.capitalize())
        draw.text((x * SCALE, y * SCALE), text, (40, 120, 70), font(8.5), "lm")
    return image


def file(image):
    return io.BytesIO(encoded(image, quality=88))


def corners(name, field):
    left, top, right, bottom = np.array(inbox_frames.forms()[name]["fields"][field]) * SCALE
    return np.array([(left, top), (right, top), (right, bottom), (left, bottom)])


def printed(name, seed=1, spread=1.5):
    """The labels as Tesseract would give them on drawn(name), each up to about `spread` units off."""
    rnd = np.random.default_rng(seed)
    labels = inbox_frames.forms()[name]["labels"]
    return [(word, *(np.array([x, y]) + rnd.normal(0, spread / 2, 2)) * SCALE) for word, x, y in labels]


class FramesTest(unittest.TestCase):
    def assert_boxes(self, boxes, name, moved=lambda points: points):
        """Every box within a third of a row of where the field is; the older form never has the three colours."""
        self.assertTrue(boxes)
        for field, box in boxes.items():
            self.assertIn(field, inbox_frames.forms()[name]["fields"])
            off = np.abs(np.array(box) - moved(corners(name, field))).max() / SCALE
            self.assertLess(off, inbox_frames.ROW / 3, f"{name} {field}")


class TestPlace(FramesTest):
    def test_each_form_is_known_by_its_labels_and_every_field_placed(self):
        for name, form in inbox_frames.forms().items():
            with self.subTest(name):
                found, boxes = inbox_frames.place(printed(name))
                self.assertEqual((found, set(boxes)), (name, set(form["fields"])))
                self.assert_boxes(boxes, name)

    def test_the_older_form_lacks_three_fields(self):
        self.assertEqual(set(inbox_frames.forms()[GREEN]["fields"]) - set(inbox_frames.forms()[OLD]["fields"]), COLOURS)

    def test_labels_that_fit_badly_give_no_boxes(self):
        # Each label is still found next to its own place, so only the held-out error (MAX_ERROR) says no.
        labels = printed(GREEN, spread=11)
        self.assertIsNone(inbox_frames.place(labels))
        with mock.patch.object(inbox_frames, "MAX_ERROR", 1000):
            self.assertIsNotNone(inbox_frames.place(labels))

    def test_too_few_labels_give_no_boxes(self):
        labels = printed(GREEN)
        self.assertIsNone(inbox_frames.place([]))
        self.assertIsNone(inbox_frames.place(labels[:: len(labels) // 9]))

    def test_labels_in_one_column_give_no_box_in_the_wrong_place(self):
        # They fit, but say nothing of how wide the form is, and one label further right (BUKEN) decides it alone.
        def wrong():
            off = []
            for seed in range(12):
                labels = [
                    label for label in printed(GREEN, seed) if 480 < label[1] / SCALE < 495 or label[0] == "BUKEN"
                ]
                self.assertGreater(len(labels), inbox_frames.MIN_LABELS)
                _, boxes = inbox_frames.place(labels) or (None, {})
                off += [np.abs(box - corners(GREEN, field)).max() / SCALE for field, box in boxes.items()]
            return sum(o > inbox_frames.ROW / 3 for o in off)

        self.assertEqual(wrong(), 0)
        with mock.patch.object(inbox_frames, "MIN_SIDE", 0):
            self.assertEqual(wrong(), 0)  # STEADY says no too
            with mock.patch.object(inbox_frames, "STEADY", 1e9):
                self.assertGreater(wrong(), 0)

    def test_one_edge_of_the_form_gives_no_boxes(self):
        # One label read two units off, and every subset of these agrees on a form a quarter as wide.
        labels = [(word, 91 if x == 89 else x, y) for word, x, y in inbox_frames.forms()[GREEN]["labels"] if x < 100]
        self.assertGreater(len(labels), inbox_frames.MIN_LABELS)
        self.assertIsNone(inbox_frames.place(labels))
        with mock.patch.object(inbox_frames, "MIN_SIDE", 0):
            self.assertIsNotNone(inbox_frames.place(labels))

    def test_a_few_rows_of_the_form_give_no_boxes(self):
        labels = [label for label in inbox_frames.forms()[GREEN]["labels"] if 380 < label[2] < 690]
        self.assertGreater(len(labels), inbox_frames.MIN_LABELS)
        self.assertIsNone(inbox_frames.place(labels))
        with mock.patch.object(inbox_frames, "MIN_HEIGHT", 0):
            self.assertIsNotNone(inbox_frames.place(labels))

    def test_the_form_that_fits_best_but_shows_too_little_is_not_replaced_by_another(self):
        # The green form cut at y=490 spans too little, and the typed one, whose rows lie wider apart, enough.
        labels = [label for label in inbox_frames.forms()[GREEN]["labels"] if label[2] < 490]
        only_typed = {TYPED: inbox_frames.forms()[TYPED]}
        with mock.patch.object(inbox_frames, "forms", return_value=only_typed):
            self.assertIn("litter_size", inbox_frames.place(labels)[1])
        self.assertIsNone(inbox_frames.place(labels))

    def test_another_certificate_under_a_folded_one(self):
        # The one behind lies a generation lower: its farfar is where the front one's farmor would be.
        form = inbox_frames.forms()[GREEN]["labels"]
        front = [tuple(label) for label in form if label[2] < 644]
        behind = [(word, x, y + 147) for word, x, y in form if 644 < y + 147 < 880]
        self.assertIsNone(inbox_frames.place(front + behind))
        with mock.patch.object(inbox_frames, "_twice", return_value=False):
            self.assertIsNotNone(inbox_frames.place(front + behind))
        unread = [label for label in behind if label[0] not in ("FARFAR", "MORFAR")]  # nothing read in two places
        _, boxes = inbox_frames.place(front + unread)
        self.assertIn("farfar", boxes)
        self.assertFalse({"farmor", "mormor"} & set(boxes))

    def test_labels_most_of_which_lie_elsewhere_give_no_boxes(self):
        # As when the wrong form happens to fit a part of the photo.
        rnd = np.random.default_rng(3)
        strays = [("NAMN", *(rnd.random(2) * SIZE)) for _ in range(30)]  # a word the form has many times
        labels = printed(GREEN) + strays
        self.assertIsNone(inbox_frames.place(labels))
        with mock.patch.object(inbox_frames, "MIN_SHARE", 0):
            self.assertIsNotNone(inbox_frames.place(labels))

    def test_two_forms_that_both_fit_give_only_the_fields_they_agree_on(self):
        shifted = {**inbox_frames.forms()[GREEN], "fields": {**inbox_frames.forms()[GREEN]["fields"]}}
        shifted["fields"]["name"] = [482, 264, 866, 301]  # a row lower
        del shifted["fields"]["sex"]
        with mock.patch.object(inbox_frames, "forms", return_value={GREEN: inbox_frames.forms()[GREEN], "x": shifted}):
            _, boxes = inbox_frames.place(printed(GREEN))
        self.assertEqual(set(inbox_frames.forms()[GREEN]["fields"]) - set(boxes), {"name", "sex"})

    def test_a_row_where_nothing_was_read_is_left_out(self):
        labels = [label for label in printed(GREEN) if not 340 < label[2] / SCALE < 440]
        _, boxes = inbox_frames.place(labels)
        self.assertFalse({"litter_size", "litter_size6w"} & set(boxes))
        self.assertIn("father", boxes)
        self.assert_boxes(boxes, GREEN)


class TestTurn(unittest.TestCase):
    def test_a_point_on_the_photo_is_found_on_the_photo_as_it_is_shown(self):
        size, point = (900, 600), (700, 150)
        image = Image.new("RGB", size, "black")
        ImageDraw.Draw(image).rectangle([point[0] - 4, point[1] - 4, point[0] + 4, point[1] + 4], fill="white")
        for rotation in (0, 90, 180, 270):
            for straighten in (0, 7.5, -12):
                with self.subTest(rotation=rotation, straighten=straighten):
                    shown = np.asarray(turned(image, rotation, straighten).convert("L"), float)
                    if straighten:  # the corners the turn adds are white
                        inside = turned(Image.new("RGB", size, "white"), rotation)
                        inside = inside.rotate(-straighten, expand=True, fillcolor="black").convert("L")
                        shown = shown * (np.asarray(inside, float) > 250)
                        shown[[0, -1]] = shown[:, [0, -1]] = 0
                    ys, xs = np.nonzero(shown > 200)
                    near = np.hypot(xs - np.median(xs), ys - np.median(ys)) < 12
                    where = np.array([xs[near].mean() + 0.5, ys[near].mean() + 0.5])
                    turn = rotation + straighten
                    moved = inbox_frames._turn([(700.5, 150.5)], size, turn)  # pylint: disable=protected-access
                    self.assertLess(np.abs(moved[0] - where).max(), 1.5)
                    back = inbox_frames._turn(moved, size, turn, back=True)  # pylint: disable=protected-access
                    np.testing.assert_allclose(back, [(700.5, 150.5)])


class TestRead(FramesTest):
    """Tesseract itself, on drawn forms."""

    def find(self, image, *turn, **options):
        return inbox_frames.find_fields(file(image), *turn, **options)

    def test_each_form(self):
        for name in inbox_frames.forms():
            with self.subTest(name):
                found = self.find(drawn(name))
                self.assertEqual((found["form"], tuple(found["size"])), (name, SIZE))
                self.assertGreater(len(found["boxes"]), 10)
                self.assert_boxes(found["boxes"], name)

    def test_a_photo_that_lies_on_its_side_gives_the_boxes_where_they_are_on_it(self):
        side = drawn(GREEN).rotate(90, expand=True)  # comes in with rotation 0
        found = self.find(side)
        self.assertEqual(tuple(found["size"]), side.size)
        self.assert_boxes(
            found["boxes"], GREEN, lambda points: np.column_stack([points[:, 1], side.height - points[:, 0]])
        )

    def test_a_tilted_dark_photo_on_a_table(self):
        tilt = 5
        form = drawn(GREEN)
        table = Image.new("RGB", (SIZE[0] + 700, SIZE[1] + 500), (70, 60, 50))
        table.paste(form, (350, 250))
        shaded = np.asarray(table, np.float32) * np.linspace(0.2, 0.6, table.width)[None, :, None]
        image = Image.fromarray(shaded.astype(np.uint8)).rotate(-tilt, resample=Image.Resampling.BICUBIC)
        angle = np.radians(tilt)
        turn = np.array([[np.cos(angle), -np.sin(angle)], [np.sin(angle), np.cos(angle)]])
        middle = np.array(image.size) / 2
        self.assert_boxes(
            self.find(image)["boxes"], GREEN, lambda points: (points + (350, 250) - middle) @ turn.T + middle
        )

    def test_a_cropped_photo_has_only_the_fields_that_show(self):
        cut = 560 * SCALE
        found = self.find(drawn(GREEN).crop((0, 0, SIZE[0], round(cut))))
        self.assertIsNotNone(found)
        self.assert_boxes(found["boxes"], GREEN)
        self.assertFalse({"farfar", "farmor", "morfar", "mormor"} & set(found["boxes"]))

    def test_the_right_half_of_a_form_gives_no_box_in_the_wrong_place(self):
        for left, top, bottom, tilt in ((400, 270, 805, 0), (400, 250, 850, 2), (400, 290, 860, 2)):
            image = drawn(GREEN).rotate(tilt, resample=Image.Resampling.BICUBIC, fillcolor=(90, 80, 70))
            with self.subTest(top=top, tilt=tilt):
                crop = [round(v * SCALE) for v in (left, top, 905, bottom)]
                self.assertIsNone(self.find(image.crop(crop)))

    def test_the_upper_part_of_a_form_much_like_another_gives_no_box_in_the_wrong_place(self):
        # Without this word nothing read there tells the two forms apart, and the green one's litter row is lower.
        x, y = next(label[1:] for label in inbox_frames.forms()[TYPED]["labels"] if label[0] == "ANTALET")
        for bottom in (560, 640):
            image = drawn(TYPED)
            covered = [round(v * SCALE) for v in (x - 2, y - 7, x + 140, y + 7)]
            ImageDraw.Draw(image).rectangle(covered, fill=(244, 244, 238))
            with self.subTest(bottom):
                found = self.find(image.crop((0, 0, SIZE[0], round(bottom * SCALE))))
                self.assert_boxes(found["boxes"], TYPED)

    def test_the_top_of_the_form_gives_no_box_in_the_wrong_place(self):
        for bottom in (440, 490, 540):
            with self.subTest(bottom):
                found = self.find(drawn(GREEN).crop((0, 0, SIZE[0], round(bottom * SCALE))))
                if found:
                    self.assert_boxes(found["boxes"], GREEN)

    def test_two_certificates_one_under_the_other_give_no_boxes(self):
        form = drawn(GREEN)
        photo_of_two = Image.new("RGB", (SIZE[0], round(880 * SCALE)))
        photo_of_two.paste(form, (0, round(147 * SCALE)))
        photo_of_two.paste(form.crop((0, 0, SIZE[0], round(640 * SCALE))), (0, 0))
        self.assertIsNone(self.find(photo_of_two))

    def test_a_field_cut_off_the_photo_is_left_out_when_the_photo_is_straightened(self):
        # The white corners of the straightened photo have room for it, but it is not on the photo.
        tilt = 6
        cut = round(0.2 * SIZE[0])
        image = drawn(GREEN).rotate(tilt, resample=Image.Resampling.BICUBIC, fillcolor=(90, 80, 70))
        found = self.find(image.crop((cut, 0, *SIZE)), 0, tilt)
        angle, middle = np.radians(-tilt), np.array(SIZE) / 2
        turn = np.array([[np.cos(angle), -np.sin(angle)], [np.sin(angle), np.cos(angle)]])
        self.assert_boxes(found["boxes"], GREEN, lambda points: (points - middle) @ turn.T + middle - (cut, 0))
        self.assertIn("name", found["boxes"])
        self.assertFalse({"paper_number", "color", "father"} & set(found["boxes"]))
        for box in found["boxes"].values():
            self.assertTrue((np.array(box) >= 0).all() and (np.array(box) <= found["size"]).all())

    def test_another_paper_gives_no_boxes(self):
        # The new certificate and the proof of sale have many of the same words, in other places.
        person = {"name": "Testa Testsson", "address": "Testgatan 1", "email": "testa@example.com", "phone": ""}
        rabbit = {"number": "G9001-2512", "name": "Testa", "sex": "Hona", "born": "2025-01-10", "intyg": "1"}
        sale = {"seller": person, "herd": "G9001", "buyer": {**person, "nr": ""}, "date": "2026-01-10"}
        proof = forsaljningsbevis.pdf([rabbit], **sale, pa_plats=False, breed="gotlandskanin")
        pedigree = CertificateGeneratorV2().generate_pedigree(_sample_data(), qr_url="https://example.com/x")
        papers = {
            name: pypdfium2.PdfDocument(pdf)[0].render(scale=3).to_pil().convert("RGB")
            for name, pdf in (("pedigree", pedigree), ("proof", proof))
        }
        for name, image in {**papers, "empty": Image.new("RGB", SIZE, (240, 240, 235)), "marks": photo()}.items():
            with self.subTest(name):
                self.assertIsNone(self.find(image))

    def test_a_reading_that_takes_too_long_is_stopped(self):
        with self.assertRaises(subprocess.TimeoutExpired):
            self.find(drawn(GREEN), timeout=0.05)


class TestJob(InboxTest):
    """The job and the API, with Tesseract's words given."""

    def setUp(self):
        super().setUp()
        self.read = mock.patch.object(inbox_frames, "read_labels", side_effect=self.labels)
        self.reads = self.read.start()
        self.addCleanup(self.read.stop)
        self.words = printed(GREEN)

    def labels(self, image, _timeout):
        self.assertTrue(db.DB_PROXY.is_closed(), "a connection is open while Tesseract reads")
        if image.width > image.height:  # the photo lies on its side
            return []
        return [(word, x * image.width / SIZE[0], y * image.height / SIZE[1]) for word, x, y in self.words]

    def uploaded(self, image=None, files=1):
        self.login("owner")
        image = image or Image.new("RGB", SIZE, (240, 240, 235))
        resp = self.upload(*[(f"intyg{n}.jpg", encoded(image)) for n in range(files)], accept_warnings="1")
        self.assertEqual(resp.status_code, 201, resp.get_json())
        item = db.InboxItem.get_by_id(resp.get_json()["item"]["id"])
        return item, list(item.documents.order_by(db.InboxDocument.id))

    def stored(self, document):
        return db.InboxDocument.get_by_id(document.id).field_frames

    def shown(self, item, username="man"):
        self.login(username)
        resp = self.client.get(f"/api/v2/inkorg/{item.id}")
        self.assertEqual(resp.status_code, 200)
        return resp.get_json()["documents"][0]["field_frames"]

    def patch(self, item, document, **changes):
        self.login("man")
        self.client.post(f"/api/v2/inkorg/{item.id}/ta")
        resp = self.client.patch(f"/api/v2/inkorg/{item.id}/dokument/{document.id}", json=changes)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return resp.get_json()["document"]["field_frames"]

    def test_one_photo_a_run_with_the_image_reading_off(self):
        self.assertFalse(interpreter.enabled())
        item, (first, second) = self.uploaded(files=2)
        self.assertIsNone(self.shown(item))
        self.assertEqual(inbox_frames.frame_next(), first.id)
        self.assertIsNone(self.stored(second))
        self.assertEqual(self.stored(first)["form"], GREEN)
        self.assertEqual(inbox_frames.frame_next(), second.id)
        self.assertIsNone(inbox_frames.frame_next())
        self.assertEqual(db.InboxDocument.get_by_id(first.id).interpretation_status, "av")

    def test_the_api_gives_the_corners_as_fractions_of_the_photo_as_it_is_turned(self):
        item, (document,) = self.uploaded()
        inbox_frames.frame_next()
        upright = self.shown(item)
        self.assertEqual(set(upright), set(inbox_frames.forms()[GREEN]["fields"]))
        np.testing.assert_allclose(upright["name"], corners(GREEN, "name") / SIZE, atol=0.01)
        turned_photo = self.patch(item, document, rotation=90)
        x, y = np.array(upright["name"]).T
        np.testing.assert_allclose(turned_photo["name"], np.column_stack([1 - y, x]), atol=0.001)
        straightened = self.patch(item, document, rotation=0, straighten=10)
        self.assertGreater(straightened["name"][1][1], straightened["name"][0][1])  # clockwise: the right end is lower
        self.assertEqual(self.reads.call_count, 1)  # the boxes are the photo's: no turn reads it again

    def test_a_photo_where_none_was_found_is_read_again_when_it_is_turned_and_not_before(self):
        side = Image.new("RGB", SIZE[::-1], (240, 240, 235))
        item, (document,) = self.uploaded(side)
        words, self.words = self.words, []
        inbox_frames.frame_next()
        self.assertEqual(self.stored(document), {})
        self.assertIsNone(self.shown(item))
        self.assertIsNone(inbox_frames.frame_next())
        self.patch(item, document, cert_format="handskrivet")
        self.assertIsNone(inbox_frames.frame_next())
        self.words = words
        self.patch(item, document, rotation=90)
        self.assertEqual(inbox_frames.frame_next(), document.id)
        self.assertEqual(len(self.shown(item)), 16)

    def test_read_again_tries_once_more(self):
        with mock.patch.object(settings.interpretation, "interpreter", "gemma"):
            item, (document,) = self.uploaded()
            self.login("man")
            self.client.post(f"/api/v2/inkorg/{item.id}/ta")
            again = f"/api/v2/inkorg/{item.id}/dokument/{document.id}/tolka-igen"
            db.InboxDocument.update(field_frames={}).execute()
            self.assertEqual(self.client.post(again).status_code, 200)
            inbox_frames.frame_next()
            found = self.stored(document)
            self.assertTrue(found)
            self.assertEqual(self.client.post(again).status_code, 200)
            self.assertEqual(self.stored(document), found)  # what was found stands

    def test_a_reading_that_fails_leaves_the_item_as_it_was(self):
        item, (document,) = self.uploaded()
        before = db.InboxDocument.select().where(db.InboxDocument.id == document.id).dicts().get()
        for error in (subprocess.TimeoutExpired("tesseract", 60), FileNotFoundError("tesseract"), OSError("x")):
            db.InboxDocument.update(field_frames=None).execute()
            self.reads.side_effect = error
            with self.assertLogs(inbox_frames.logger, "WARNING"):
                self.assertEqual(inbox_frames.frame_next(), document.id)
            self.assertIsNone(inbox_frames.frame_next())  # tried: never again every minute
        after = db.InboxDocument.select().where(db.InboxDocument.id == document.id).dicts().get()
        self.assertEqual(after, {**before, "field_frames": {}})
        self.assertIsNone(self.shown(item))

    def test_the_boxes_go_with_the_original(self):
        item, (document,) = self.uploaded()
        inbox_frames.frame_next()
        self.assertTrue(self.stored(document))
        inbox_purge.purge_originals(datetime.now(timezone.utc) + timedelta(days=500))
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).original_path)
        self.assertIsNone(self.stored(document))
        self.assertIsNone(self.shown(item))
        self.assertIsNone(inbox_frames.frame_next())

    def test_an_original_erased_while_it_is_read_gets_no_boxes(self):
        item, (document,) = self.uploaded()

        def erased(*_args):
            inbox_purge.purge_originals(datetime.now(timezone.utc) + timedelta(days=500))
            return self.words

        self.reads.side_effect = erased
        inbox_frames.frame_next()
        self.assertIsNone(self.stored(document))
        self.assertIsNone(self.shown(item))

    def test_a_photo_moved_while_it_is_read_is_written_under_its_new_item(self):
        item, (document,) = self.uploaded()
        other, _ = self.uploaded(Image.new("RGB", SIZE, (200, 200, 200)))
        lock, locked = inbox_frames._lock_item, []  # pylint: disable=protected-access

        def moved(*_args):
            db.InboxDocument.update(item=other).where(db.InboxDocument.id == document.id).execute()
            db.DB_PROXY.close()
            return self.words

        self.reads.side_effect = moved
        with mock.patch.object(
            inbox_frames, "_lock_item", side_effect=lambda doc: locked.append(doc.item_id) or lock(doc)
        ):
            inbox_frames.frame_next()
        self.assertEqual(locked, [item.id, other.id])
        self.assertTrue(self.stored(document))

    def test_a_photo_moved_while_the_lock_is_awaited_is_written_under_its_new_item(self):
        item, (document,) = self.uploaded()
        other, _ = self.uploaded(Image.new("RGB", SIZE, (200, 200, 200)))
        lock, locked = inbox_frames._lock_item, []  # pylint: disable=protected-access

        def move_and_lock(doc):
            locked.append(doc.item_id)
            if len(locked) == 2:  # the lock before the boxes are written; the first is the claim's
                db.InboxDocument.update(item=other).where(db.InboxDocument.id == document.id).execute()
            lock(doc)

        with mock.patch.object(inbox_frames, "_lock_item", side_effect=move_and_lock):
            inbox_frames.frame_next()
        self.assertEqual(locked, [item.id, item.id, other.id])
        self.assertTrue(self.stored(document))

    def test_only_a_certificate_with_nothing_saved_in_an_open_item_is_read(self):
        item, (document,) = self.uploaded()
        for changes in ({"doc_type": "arsblankett"}, {"done_at": datetime.now(timezone.utc)}):
            db.InboxDocument.update(**changes).execute()
            self.assertIsNone(inbox_frames.frame_next())
            db.InboxDocument.update(doc_type="intyg", done_at=None).execute()
        db.InboxItem.update(ref_data={"syfte": "kop"}).where(db.InboxItem.id == item.id).execute()  # held
        self.assertIsNone(inbox_frames.frame_next())
        db.InboxItem.update(ref_data=None).where(db.InboxItem.id == item.id).execute()
        self.assertEqual(inbox_frames.frame_next(), document.id)

    def test_the_boxes_are_shown_to_whom_the_original_is(self):
        item, (document,) = self.uploaded()
        inbox_frames.frame_next()
        for username, status in (("hjalp", 200), ("owner", 403), ("spec", 403)):
            self.login(username)
            for path in ("", f"/dokument/{document.id}/original"):
                self.assertEqual(self.client.get(f"/api/v2/inkorg/{item.id}{path}").status_code, status, username)
        self.login("owner")
        self.assertNotIn("field_frames", self.client.get("/api/v2/inkorg/mina-inskick").get_data(as_text=True))

    def test_the_photo_the_model_reads_next_is_tried_first(self):
        # Once its rabbit is saved no photo is read, and the older one, too small for the model, can wait.
        _, (small, waiting) = self.uploaded(files=2)
        db.InboxDocument.update(interpretation_status="for_litet").where(db.InboxDocument.id == small.id).execute()
        db.InboxDocument.update(interpretation_status="vantar").where(db.InboxDocument.id == waiting.id).execute()
        self.assertEqual(inbox_frames.frame_next(), waiting.id)
        self.assertEqual(inbox_frames.frame_next(), small.id)

    def test_a_photo_turned_or_finished_before_the_lock_is_read_as_it_is_then_or_not_at_all(self):
        _, (document,) = self.uploaded()
        lock = inbox_frames._lock_item  # pylint: disable=protected-access

        def after(**changes):
            def change_and_lock(chosen):
                db.InboxDocument.update(**changes).where(db.InboxDocument.id == chosen.id).execute()
                lock(chosen)

            return mock.patch.object(inbox_frames, "_lock_item", side_effect=change_and_lock)

        with after(done_at=datetime.now(timezone.utc)):
            self.assertIsNone(inbox_frames.frame_next())
        self.assertIsNone(self.stored(document))
        db.InboxDocument.update(done_at=None).execute()
        with after(straighten=7), mock.patch.object(inbox_frames, "find_fields", return_value=None) as find:
            inbox_frames.frame_next()
        self.assertEqual(find.call_args.args[1:], (0, 7))

    def test_the_scheduler_reads_the_labels_before_the_model_and_both_when_one_fails(self):
        import herdbook  # pylint: disable=import-outside-toplevel

        order = []
        with (
            mock.patch.object(herdbook, "frame_next", side_effect=lambda: order.append("labels") or 1 / 0),
            mock.patch.object(herdbook, "interpret_next", side_effect=lambda: order.append("model")),
        ):
            herdbook._interpret_document()  # pylint: disable=protected-access
        self.assertEqual(order, ["labels", "model"])


class TestMigration(InboxTest):
    def test_88_to_89_adds_the_column_and_may_run_twice(self):
        self.addCleanup(db.check_migrations)
        for drop in (True, False):
            rewind_migrations(89)
            if drop:
                db.DATABASE.execute_sql("ALTER TABLE inbox_document DROP COLUMN field_frames")
            db.check_migrations()
            self.assertIn("field_frames", [column.name for column in db.DATABASE.get_columns("inbox_document")])
