"""The copy on the rabbit: rotation and black rectangles from the original, and who is served which file.

isort:skip_file
"""

import datetime
import io
import math
import os
from unittest import mock

import numpy as np  # noqa: E402
import utils.database as db  # noqa: E402
import utils.inbox as inbox  # noqa: E402
import utils.inbox_gmail as inbox_gmail  # noqa: E402
import utils.inbox_interpreter as interpreter  # noqa: E402
import utils.inbox_reconcile as inbox_reconcile  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402
from utils.individual_commands import (
    ALIVE_BELOW_KITS,
    BORN_MISSING,
    CERTIFIED_LITTER,
    IndividualRefused,
    confirm_litter_size,
)  # noqa: E402

import tests.test_inbox_paper as paper_photos  # noqa: E402
from tests.database_test import rewind_migrations  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402
from tests.inbox_fixtures import InboxTest, encoded  # noqa: E402

RED, BLUE, GREEN = (220, 30, 30), (30, 30, 220), (30, 200, 30)


def red_over_blue():
    """Asymmetric on purpose: red above, blue below, so a wrong rotation shows."""
    image = Image.new("RGB", (1200, 1600), RED)
    image.paste(BLUE, (0, 800, 1200, 1600))
    return image


def close(pixel, colour, slack=40):
    return all(abs(a - b) <= slack for a, b in zip(pixel, colour, strict=True))


class CopyTest(InboxTest):
    def saved_document(self):
        """An uploaded certificate, taken by the helper and saved as G1-2112's paper certificate."""
        self.login("owner")
        resp = self.upload(("intyg.jpg", encoded(red_over_blue())), accept_warnings="1")  # flat colours look blurry
        item = db.InboxItem.get_by_id(resp.get_json()["item"]["id"])
        document = item.documents.get()
        self.login("hjalp")
        self.post(f"/{item.id}/ta")
        body = {
            "action": "pappersintyg",
            "individual": "G1-2112",
            "paper_certificate": "60001",
            "paper_number": "G1-2112",
        }
        resp = self.post(f"/{item.id}/dokument/{document.id}/spara", **body)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return item, document

    def mask(self, item, document, rotation=0, **body):
        return self.post(f"/{item.id}/dokument/{document.id}/maskning", rotation=rotation, **body)

    def copy(self, document):
        document = db.InboxDocument.get_by_id(document.id)
        with Image.open(os.path.join(self.folder, document.public_path)) as image:
            return image.convert("RGB")


class TestCopy(CopyTest):
    def test_the_masking_leaves_the_item_open_and_the_handler_closes_it_and_the_sender_is_told_599(self):
        item, document = self.saved_document()
        resp = self.mask(item, document, mask_rects=[{"x": 0, "y": 0, "w": 0.5, "h": 1}])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(resp.get_json()["document"]["status"], "klar")
        self.assertEqual((resp.get_json()["item"]["state"], self.reload(item).state), ("tagen", "tagen"))
        self.assertFalse(db.MailMessage.select().where(db.MailMessage.kind == "inlasning.klar").exists())
        self.assertEqual(self.post(f"/{item.id}/lage", state="klar").status_code, 200)
        self.assertEqual(self.reload(item).state, "klar")
        self.assertEqual(db.MailMessage.select().where(db.MailMessage.kind == "inlasning.klar").count(), 1)

    def test_after_the_masking_only_the_handler_closes_it_599(self):
        # Codex 2026-12-20: another change to a done document closes nothing; Klar with a document open is a 409
        item, document = self.saved_document()
        self.assertEqual(self.mask(item, document, mask_rects=[{"x": 0, "y": 0, "w": 0.5, "h": 1}]).status_code, 200)
        resp = self.client.patch(f"/api/v2/inkorg/{item.id}/dokument/{document.id}", json={"waiting_for": None})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.reload(item).state, "tagen")
        self.assertFalse(self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["sales_waiting"])
        db.InboxDocument.update(done_at=None).where(db.InboxDocument.id == document.id).execute()  # one came in
        resp = self.post(f"/{item.id}/lage", state="klar")
        self.assertEqual(
            (resp.status_code, resp.get_json()["detail"]), (409, "Gör klart eller avfärda dokumenten först.")
        )

    def test_a_message_a_reply_brought_a_certificate_to_tells_its_sender_when_closed_599(self):
        item, document = self.saved_document()
        self.assertEqual(self.mask(item, document, mask_rects=[{"x": 0, "y": 0, "w": 0.5, "h": 1}]).status_code, 200)
        db.InboxItem.update(kind="meddelande").where(db.InboxItem.id == item.id).execute()
        self.assertEqual(self.post(f"/{item.id}/lage", state="klar").status_code, 200)
        self.assertEqual(db.MailMessage.select().where(db.MailMessage.kind == "inlasning.klar").count(), 1)

    def test_dismissing_a_dismissed_document_again_closes_nothing_599(self):
        # Codex 2026-12-20: a stale tab dismissing again after the masking of another document
        item, document = self.saved_document()
        db.InboxDocument.update(done_at=datetime.datetime.now(datetime.timezone.utc)).where(
            db.InboxDocument.id == document.id
        ).execute()
        resp = self.client.patch(f"/api/v2/inkorg/{item.id}/dokument/{document.id}", json={"dismissed": True})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.reload(item).state, "tagen")

    def test_dismissing_the_last_document_still_closes_the_item_599(self):
        item, document = self.saved_document()
        resp = self.client.patch(
            f"/api/v2/inkorg/{item.id}/dokument/{document.id}", json={"cert_format": "digitalt_v2", "dismissed": True}
        )
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.reload(item).state, "klar")

    def test_the_copy_lacks_what_the_rectangles_cover_and_the_original_stays(self):
        item, document = self.saved_document()
        original = open(self.stored(document), "rb").read()
        resp = self.mask(item, document, rotation=90, mask_rects=[{"x": 0, "y": 0, "w": 0.5, "h": 1}])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(resp.get_json()["document"]["status"], "klar")
        self.assertEqual(resp.get_json()["item"]["state"], "tagen")  # #599: the handler closes it

        copy = self.copy(document)
        self.assertEqual(copy.size, (1600, 1200))  # turned clockwise: red, the top, is now on the right
        self.assertTrue(close(copy.getpixel((1200, 600)), RED))
        self.assertTrue(close(copy.getpixel((400, 600)), (0, 0, 0)))  # blue, the bottom, covered
        self.assertFalse(
            any(close(copy.getpixel((x, y)), BLUE) for x in range(0, 1600, 50) for y in range(0, 1200, 50))
        )
        self.assertTrue(db.InboxDocument.get_by_id(document.id).public_path.startswith("inkorg/kopia/"))
        self.assertEqual(open(self.stored(document), "rb").read(), original)
        with Image.open(os.path.join(self.folder, db.InboxDocument.get_by_id(document.id).public_path)) as image:
            self.assertEqual(len(image.getexif()), 0)

    def test_the_copy_is_made_again_when_the_rectangles_change(self):
        item, document = self.saved_document()
        self.mask(item, document, mask_rects=[{"x": 0, "y": 0.5, "w": 1, "h": 0.5}])
        self.assertTrue(close(self.copy(document).getpixel((600, 1200)), (0, 0, 0)))
        self.login("man")  # the item is closed: a manager makes it again, without reopening it
        resp = self.mask(item, document, mask_rects=[{"x": 0, "y": 0, "w": 1, "h": 0.5}])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        copy = self.copy(document)
        self.assertTrue(close(copy.getpixel((600, 400)), (0, 0, 0)))
        self.assertTrue(close(copy.getpixel((600, 1200)), BLUE))

    def test_a_frame_crops_the_copy_without_black_boxes_and_a_redo_without_it_keeps_the_whole_photo(self):
        item, document = self.saved_document()
        frame = {"x": 0, "y": 0, "w": 1, "h": 0.5}
        resp = self.mask(item, document, mask_rects=[], copy_frame=frame)  # no no_personal_data: the frame says it
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(resp.get_json()["document"]["copy_frame"], frame)
        copy = self.copy(document)
        self.assertEqual(copy.size, (1200, 800))  # the top half, red: the blue half is not in the copy
        self.assertFalse(any(close(copy.getpixel((x, y)), BLUE) for x in range(0, 1200, 50) for y in range(0, 800, 50)))
        self.login("man")
        resp = self.mask(item, document, mask_rects=[{"x": 0, "y": 0.5, "w": 1, "h": 0.5}])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).copy_frame)
        self.assertEqual(self.copy(document).size, (1200, 1600))
        events = self.reload(item).events.where(db.InboxEvent.kind == "kopia").order_by(db.InboxEvent.id)
        self.assertEqual([(e.detail["rects"], e.detail["frame"]) for e in events], [(0, True), (1, False)])
        # A frame over the whole photo leaves nothing out: it needs no_personal_data as no frame does.
        whole = {"x": 0, "y": 0, "w": 1, "h": 1}
        self.assertEqual(self.mask(item, document, mask_rects=[], copy_frame=whole).status_code, 400)
        resp = self.mask(item, document, mask_rects=[], copy_frame=whole, no_personal_data=True)
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def test_the_frame_crops_the_turned_photo_after_its_boxes_are_painted(self):
        item, document = self.saved_document()
        # Turned clockwise the photo is 1600 × 1200, blue on the left and red on the right. The frame keeps all but
        # its left quarter; the box covers the middle of its right quarter, in fractions of the turned photo.
        frame = {"x": 0.25, "y": 0, "w": 0.75, "h": 1}
        resp = self.mask(
            item, document, rotation=90, mask_rects=[{"x": 0.75, "y": 0.25, "w": 0.25, "h": 0.5}], copy_frame=frame
        )
        self.assertEqual(resp.status_code, 200, resp.get_json())
        copy = self.copy(document)
        self.assertEqual(copy.size, (1200, 1200))
        self.assertTrue(close(copy.getpixel((200, 600)), BLUE))  # x 400-800 of the turned photo
        self.assertTrue(close(copy.getpixel((600, 600)), RED))
        for x in (850, 1000, 1150):  # the box, x 1200-1600 of the turned photo
            self.assertTrue(close(copy.getpixel((x, 600)), (0, 0, 0)))
        self.assertTrue(close(copy.getpixel((1000, 100)), RED))  # above the box

    def test_the_frame_is_rounded_inwards_so_no_pixel_partly_outside_it_is_kept(self):
        item, document = self.saved_document()
        frame = {"x": 0.0004, "y": 0.0003, "w": 0.5, "h": 0.5}  # 0.48 px in from the left and top of 1200 x 1600
        resp = self.mask(item, document, mask_rects=[], copy_frame=frame)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.copy(document).size, (599, 799))  # columns 1-599, rows 1-799

    def test_a_frame_with_no_whole_pixel_inside_is_refused(self):
        item, document = self.saved_document()
        Image.new("RGB", (4, 4), (200, 0, 0)).save(self.stored(document), "JPEG")  # a photo of a few pixels
        resp = self.mask(item, document, mask_rects=[], copy_frame={"x": 0.1, "y": 0.1, "w": 0.1, "h": 0.1})
        self.assertEqual(resp.status_code, 400, resp.get_json())
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).public_path)

    def test_only_a_handwritten_certificate_without_a_frame_or_boxes_is_offered_its_frame(self):
        _, document = self.saved_document()
        document = db.InboxDocument.get_by_id(document.id)
        frame = {"x": 0, "y": 0, "w": 1, "h": 0.5}
        for changes, suggestion in (
            ({"cert_format": "handskrivet"}, inbox.HANDWRITTEN_FRAME),
            ({"cert_format": "handskrivet", "mask_rects": []}, None),  # confirmed with nothing to hide
            ({"cert_format": "handskrivet", "mask_rects": [frame]}, None),
            ({"cert_format": "handskrivet", "copy_frame": frame}, None),
            ({"cert_format": "datorskrivet"}, None),
            ({"cert_format": None}, None),
        ):
            with self.subTest(changes):
                document.cert_format, document.mask_rects, document.copy_frame = None, None, None
                for key, value in changes.items():
                    setattr(document, key, value)
                body = inbox.documents_json([document])[0]
                self.assertEqual(body["frame_suggestion"], suggestion)
                self.assertEqual(body["copy_frame"], changes.get("copy_frame"))
                self.assertNotIn("mask_suggestion", body)

    def test_migration_60_adds_the_frame_and_replays(self):
        self.addCleanup(db.check_migrations)
        db.DATABASE.execute_sql("ALTER TABLE inbox_document DROP COLUMN copy_frame")
        for _ in range(2):  # replay-safe
            rewind_migrations(60)
            db.check_migrations()
        self.assertIn("copy_frame", {c.name for c in db.DATABASE.get_columns("inbox_document")})

    def test_a_copy_checked_against_the_registry_gives_the_rabbit_a_badge_everyone_sees(self):
        item, document = self.saved_document()
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        for wrong in ("ja", 1):
            self.assertEqual(self.mask(item, document, mask_rects=rects, matches_registry=wrong).status_code, 400)
        resp = self.mask(item, document, mask_rects=rects, matches_registry=True)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        stored = db.InboxDocument.get_by_id(document.id)
        self.assertEqual(resp.get_json()["document"]["verified_at"], stored.verified_at.isoformat())
        self.assertEqual((stored.verified_by_id, stored.saved_certificate), (self.helper.id, "60001"))

        self.login("spec")  # a viewer: sees the badge, not the copy
        rabbit = self.client.get("/api/v2/individual/G1-2112").get_json()
        self.assertEqual(rabbit["paper_certificate_checked"], stored.verified_at.isoformat())
        self.assertEqual(self.client.get("/api/v2/individual/G1-2112/paper-certificate").status_code, 403)

        # Another certificate on the rabbit since: not the one checked.
        db.Individual.update(certificate="60002").where(db.Individual.number == "G1-2112").execute()
        self.assertIsNone(self.client.get("/api/v2/individual/G1-2112").get_json()["paper_certificate_checked"])
        db.Individual.update(certificate="60001").where(db.Individual.number == "G1-2112").execute()

        self.login("man")  # made again without the check: the badge goes with it, and the old file after the commit
        old = stored.public_path
        self.assertEqual(self.mask(item, document, mask_rects=rects).status_code, 200)
        again = db.InboxDocument.get_by_id(document.id)
        self.assertIsNone(again.verified_at)
        self.assertNotEqual(again.public_path, old)
        self.assertFalse(os.path.exists(os.path.join(self.folder, old)))
        self.assertIsNone(self.client.get("/api/v2/individual/G1-2112").get_json()["paper_certificate_checked"])

    def test_an_old_certificate_linked_masked_and_checked_shows_its_badge_to_a_member(self):
        # The case the feature is for: G1-2111 has had certificate "12" since the old registry.
        self.login("owner")
        resp = self.upload(("intyg.jpg", encoded(red_over_blue())), accept_warnings="1")
        item = db.InboxItem.get_by_id(resp.get_json()["item"]["id"])
        document = item.documents.get()
        self.login("hjalp")
        self.post(f"/{item.id}/ta")
        body = {"action": "pappersintyg", "individual": "G1-2111", "paper_certificate": "12", "paper_number": "G1-2111"}
        self.assertEqual(self.post(f"/{item.id}/dokument/{document.id}/spara", **body).status_code, 200)
        self.assertFalse(db.IndividualCommand.select().exists())  # nothing written to the registry
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        resp = self.mask(item, document, mask_rects=rects, matches_registry=True)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(resp.get_json()["item"]["state"], "tagen")  # #599: the handler closes it
        self.login("owner")  # a member without a genebank role
        rabbit = self.client.get("/api/v2/individual/G1-2111").get_json()
        self.assertEqual(
            rabbit["paper_certificate_checked"], db.InboxDocument.get_by_id(document.id).verified_at.isoformat()
        )

    def test_removing_the_copy_removes_its_check(self):
        item, document = self.saved_document()
        self.mask(item, document, mask_rects=[{"x": 0, "y": 0.5, "w": 1, "h": 0.5}], matches_registry=True)
        self.login("man")
        resp = self.client.delete(f"/api/v2/inkorg/{item.id}/dokument/{document.id}/kopia")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        stored = db.InboxDocument.get_by_id(document.id)
        self.assertEqual((stored.verified_at, stored.verified_by_id), (None, None))
        self.assertEqual(stored.saved_certificate, "60001")  # what the photo was saved as stays

    def test_the_check_is_of_the_certificate_the_photo_was_saved_as(self):
        item, document = self.saved_document()  # saved as 60001
        db.Individual.update(certificate="60002").where(db.Individual.number == "G1-2112").execute()
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        resp = self.mask(item, document, mask_rects=rects, matches_registry=True)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).verified_at)
        self.assertEqual(self.mask(item, document, mask_rects=rects).status_code, 200)  # unchecked, it goes on

    def test_a_rabbit_with_a_digital_certificate_beside_the_paper_number_gets_no_badge(self):
        item, document = self.saved_document()  # saved as 60001
        db.Individual.update(digital_certificate=500000).where(db.Individual.number == "G1-2112").execute()
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        self.assertEqual(self.mask(item, document, mask_rects=rects, matches_registry=True).status_code, 409)
        db.InboxDocument.update(verified_at=datetime.datetime.now(datetime.timezone.utc)).where(
            db.InboxDocument.id == document.id
        ).execute()
        self.assertEqual(self.mask(item, document, mask_rects=rects).status_code, 200)
        db.InboxDocument.update(verified_at=datetime.datetime.now(datetime.timezone.utc)).where(
            db.InboxDocument.id == document.id
        ).execute()
        self.login("spec")
        self.assertIsNone(self.client.get("/api/v2/individual/G1-2112").get_json()["paper_certificate_checked"])

    def test_a_rabbit_renumbered_since_the_save_is_not_checked(self):
        item, document = self.saved_document()  # G1-2112, 60001
        db.Individual.update(number="G1-2118").where(db.Individual.number == "G1-2112").execute()
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        self.assertEqual(self.mask(item, document, mask_rects=rects, matches_registry=True).status_code, 409)

    def test_a_rabbit_whose_latest_row_has_no_herd_still_has_its_copy_decided(self):
        item, document = self.saved_document()
        rabbit = db.Individual.get(db.Individual.number == "G1-2112")
        ht_row("TRANSFER", individual=rabbit, herd=None, herd_tracking_date=datetime.date.today())
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        resp = self.mask(item, document, mask_rects=rects, matches_registry=True)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(resp.get_json()["document"]["individual_genebank_id"], rabbit.origin_herd.genebank_id)

    def test_a_photo_saved_before_the_number_was_kept_is_never_checked(self):
        item, document = self.saved_document()
        db.InboxDocument.update(saved_certificate=None).where(db.InboxDocument.id == document.id).execute()
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        resp = self.mask(item, document, mask_rects=rects, matches_registry=True)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertNotIn("None", resp.get_json()["detail"])

    def test_a_manager_of_another_genebank_who_helps_here_cannot_redo_a_closed_copy(self):
        item, document = self.saved_document()
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        self.mask(item, document, mask_rects=rects, matches_registry=True)
        db.InboxItem.update(genebank=None).where(db.InboxItem.id == item.id).execute()  # any manager "manages" it
        both = self.user("bada", ("manager", self.genebanks[1].id), ("helper", self.genebanks[0].id))
        db.User.update(v2_prod_access=True).where(db.User.id == both.id).execute()
        self.login("bada")
        self.assertEqual(self.mask(item, document, mask_rects=rects).status_code, 409)  # not the handler, closed
        self.assertIsNotNone(db.InboxDocument.get_by_id(document.id).verified_at)

    def test_a_failed_cleanup_does_not_fail_a_committed_redo(self):
        item, document = self.saved_document()
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        self.mask(item, document, mask_rects=rects)
        self.login("man")
        with mock.patch("utils.inbox.remove_files", side_effect=PermissionError("read-only")):
            resp = self.mask(item, document, mask_rects=rects, matches_registry=True)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIsNotNone(db.InboxDocument.get_by_id(document.id).verified_at)

    def test_masking_needs_a_saved_certificate_and_a_confirmation(self):
        self.login("owner")
        item = db.InboxItem.get_by_id(self.upload().get_json()["item"]["id"])
        document = item.documents.get()
        self.login("hjalp")
        self.post(f"/{item.id}/ta")
        nothing = self.mask(item, document, mask_rects=[], no_personal_data=True)
        self.assertEqual(nothing.status_code, 409)  # nothing saved yet
        item, document = self.saved_document()
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        for body in (
            {},  # neither rotation nor rectangles
            {"mask_rects": None},
            {"rotation": None, "mask_rects": rects},
            {"rotation": 45, "mask_rects": rects},
            {"rotation": False, "mask_rects": rects},
            {"mask_rects": []},  # an empty list says nothing without the explicit confirmation or a frame
            {"mask_rects": [], "no_personal_data": "true"},
            {"rotation": 0, "mask_rects": [], "copy_frame": None},
            {"rotation": 0, "mask_rects": [], "copy_frame": {"x": 0.5, "y": 0, "w": 0.6, "h": 1}},  # past the edge
            {"rotation": 0, "mask_rects": [], "copy_frame": {"x": 0, "y": 0, "w": 0.09, "h": 1}},  # under a tenth
            {"rotation": 0, "mask_rects": rects, "copy_frame": {"x": 0, "y": 0.5, "w": 1, "h": 0.05}},
            {"rotation": 0, "mask_rects": rects, "copy_frame": {}},
            {"rotation": 0, "mask_rects": rects, "copy_frame": False},
            {"rotation": 0, "mask_rects": rects, "copy_frame": [{"x": 0, "y": 0, "w": 1, "h": 0.5}]},
            {"rotation": 0, "mask_rects": rects, "straighten": 15.1},
            {"rotation": 0, "mask_rects": rects, "straighten": True},
            {"rotation": 0, "mask_rects": rects, "straighten": "2"},
            {"rotation": 0, "mask_rects": [{"x": 1, "y": 0, "w": 0.0001, "h": 1}]},  # at the edge: no pixel
            {"rotation": 0, "mask_rects": [{"x": 0, "y": 1, "w": 1, "h": 0.0001}]},
        ):
            with self.subTest(body=body):
                resp = self.post(f"/{item.id}/dokument/{document.id}/maskning", **body)
                self.assertEqual(resp.status_code, 400, resp.get_json())
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).public_path)
        self.assertEqual(self.mask(item, document, mask_rects=[], no_personal_data=True).status_code, 200)

    def test_who_is_served_the_original_and_the_copy(self):
        item, document = self.saved_document()
        self.mask(item, document, mask_rects=[{"x": 0, "y": 0.5, "w": 1, "h": 0.5}])
        original = f"/api/v2/inkorg/{item.id}/dokument/{document.id}/original"
        copy = "/api/v2/individual/G1-2112/paper-certificate"
        expected = {
            # username: (original, copy)
            "owner": (403, 200),  # the rabbit's owner sees its certificate, never the original
            "spec": (403, 403),  # a viewer of the genebank
            "hjalp": (200, 403),  # works in the queue, but is not someone who sees the certificate
            "man": (200, 200),
            "admin": (200, 200),
        }
        for username, (original_status, copy_status) in expected.items():
            with self.subTest(username):
                self.login(username)
                for url, status in ((original, original_status), (copy, copy_status)):
                    resp = self.client.get(url)
                    self.assertEqual(resp.status_code, status, url)
                    if status == 200:
                        self.assertEqual(resp.headers["Cache-Control"], "no-store, private")
                        Image.open(io.BytesIO(resp.data)).verify()
        self.client.get("/api/logout")
        self.assertEqual(self.client.get(original).status_code, 401)
        self.assertEqual(self.client.get(copy).status_code, 401)
        views = db.InboxEvent.select().where(db.InboxEvent.kind == "original_visat")
        self.assertEqual(sorted(e.user_id for e in views), sorted([self.helper.id, self.manager.id, self.admin.id]))
        self.login("man")
        self.assertEqual(self.client.get("/api/v2/individual/G1-2111/paper-certificate").status_code, 404)

    def test_head_says_whether_there_is_a_copy_to_show_without_sending_it(self):
        item, document = self.saved_document()
        copy = "/api/v2/individual/G1-2112/paper-certificate"
        self.login("owner")
        self.assertEqual(self.client.head(copy).status_code, 404)  # no copy yet
        self.login("hjalp")
        self.mask(item, document, mask_rects=[], no_personal_data=True)
        for username, status in (("owner", 200), ("spec", 403), ("hjalp", 403)):
            with self.subTest(username):
                self.login(username)
                resp = self.client.head(copy)
                self.assertEqual((resp.status_code, resp.data), (status, b""))
        self.login("owner")
        self.assertEqual(self.client.head("/api/v2/individual/G1-2111/paper-certificate").status_code, 404)

    def test_files_are_never_under_the_public_upload_folder(self):
        item, document = self.saved_document()
        self.mask(item, document, mask_rects=[], no_personal_data=True)
        document = db.InboxDocument.get_by_id(document.id)
        for relative in (document.original_path, document.public_path):
            self.assertTrue(os.path.exists(os.path.join(self.folder, relative)))
            self.assertFalse(os.path.exists(os.path.join(os.getenv("UPLOAD_FOLDER", "/app/uppladdningar"), relative)))


class TestShownCopy(CopyTest):
    """#859: the rabbit's page shows one copy, and the other documents of the rabbit say which."""

    BOXES = [{"x": 0, "y": 0, "w": 0.5, "h": 1}]

    def two_cases(self):
        older, newer = self.saved_document(), self.saved_document()
        for item, document in (older, newer):
            self.assertEqual(self.mask(item, document, mask_rects=self.BOXES).status_code, 200)
        return older, newer

    def shown(self, item, document):
        body = self.client.get(f"/api/v2/inkorg/{item.id}").get_json()
        return next(d["shown_copy"] for d in body["documents"] if d["id"] == document.id)

    def test_the_older_case_names_the_copy_shown_before_and_after_it_is_redone_859(self):
        older, newer = self.two_cases()
        other = {"item_id": newer[0].id, "document_id": newer[1].id, "replaced_on_confirm": False}
        self.assertEqual(self.shown(*older), other)
        self.assertIsNone(self.shown(*newer))
        resp = self.mask(*older, mask_rects=[{"x": 0, "y": 0, "w": 0.25, "h": 1}])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(resp.get_json()["document"]["shown_copy"], other)

    def test_a_first_masking_is_the_copy_shown_859(self):
        item, document = self.saved_document()
        self.assertIsNone(self.shown(item, document))
        resp = self.mask(item, document, mask_rects=self.BOXES)
        self.assertIsNone(resp.get_json()["document"]["shown_copy"])

    def test_a_reopened_document_names_the_shown_copy_until_it_is_confirmed_859(self):
        older, newer = self.two_cases()
        db.InboxDocument.update(done_at=None).where(db.InboxDocument.id == older[1].id).execute()
        self.assertEqual(
            self.shown(*older), {"item_id": newer[0].id, "document_id": newer[1].id, "replaced_on_confirm": True}
        )
        resp = self.mask(*older, mask_rects=self.BOXES)
        self.assertIsNone(resp.get_json()["document"]["shown_copy"])

    def test_a_view_from_before_the_reopening_does_not_change_the_shown_copy_859(self):
        older, newer = self.two_cases()
        seen = inbox.mask_version(db.InboxDocument.get_by_id(older[1].id))
        db.InboxDocument.update(done_at=None).where(db.InboxDocument.id == older[1].id).execute()
        resp = self.mask(*older, mask_rects=self.BOXES, seen_mask_version=seen)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        rabbit = db.Individual.get(db.Individual.number == "G1-2112")
        self.assertEqual(inbox.paper_certificate(rabbit).id, newer[1].id)

    def test_the_newer_copy_taken_off_leaves_the_older_one_shown_859(self):
        older, newer = self.two_cases()
        self.login("man")
        resp = self.client.delete(f"/api/v2/inkorg/{newer[0].id}/dokument/{newer[1].id}/kopia", json={})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIsNone(self.shown(*older))
        self.assertEqual(resp.get_json()["now_shown"], {"item_id": older[0].id, "document_id": older[1].id})
        resp = self.client.delete(f"/api/v2/inkorg/{older[0].id}/dokument/{older[1].id}/kopia", json={})
        self.assertIsNone(resp.get_json()["now_shown"])

    def test_the_rabbit_page_serves_the_newer_copy_after_a_redo_of_the_older_859(self):
        older, newer = self.two_cases()
        self.assertEqual(self.mask(*older, mask_rects=self.BOXES).status_code, 200)
        rabbit = db.Individual.get(db.Individual.number == "G1-2112")
        self.assertEqual(inbox.paper_certificate(rabbit).id, newer[1].id)


class TestCopyIsFixed(CopyTest):
    """Once the copy is made, nothing but …/maskning changes what it shows, and it shows exactly the pair it got."""

    def patch(self, item, document, **body):
        return self.client.patch(f"/api/v2/inkorg/{item.id}/dokument/{document.id}", json=body)

    def test_patch_refuses_the_rotation_the_rectangles_and_the_type_once_the_copy_is_made(self):
        item, document = self.saved_document()
        self.login("man")
        self.post(f"/{item.id}/ta-over")
        resp = self.mask(item, document, mask_rects=[{"x": 0, "y": 0.5, "w": 1, "h": 0.5}])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.post(f"/{item.id}/lage", state="tagen")  # reopened: its handler again
        before = open(os.path.join(self.folder, db.InboxDocument.get_by_id(document.id).public_path), "rb").read()
        for body in (
            {"rotation": 90},
            {"straighten": 2},
            {"mask_rects": None},
            {"mask_rects": []},
            {"doc_type": "bevis"},
        ):
            with self.subTest(body=body):
                self.assertEqual(self.patch(item, document, **body).status_code, 409)
        stored = db.InboxDocument.get_by_id(document.id)
        self.assertEqual((stored.rotation, stored.mask_rects), (0, [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]))
        self.assertEqual(open(os.path.join(self.folder, stored.public_path), "rb").read(), before)
        self.assertTrue(close(self.copy(document).getpixel((600, 1200)), (0, 0, 0)))  # still masked

    def test_the_copy_is_made_from_the_pair_it_was_given(self):
        item, document = self.saved_document()
        self.patch(item, document, rotation=90)  # stored, but the masking names its own
        resp = self.mask(item, document, rotation=0, mask_rects=[{"x": 0, "y": 0.5, "w": 1, "h": 0.5}])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(resp.get_json()["document"]["rotation"], 0)
        copy = self.copy(document)
        self.assertEqual(copy.size, (1200, 1600))
        self.assertTrue(close(copy.getpixel((600, 1200)), (0, 0, 0)))
        self.assertTrue(close(copy.getpixel((600, 400)), RED))

    def test_a_finished_proof_cannot_become_a_certificate(self):
        db.Herd.create(genebank=self.genebanks[0], herd="GX1", herd_name="Utanför genbanken")
        self.login("owner")
        item = db.InboxItem.get_by_id(self.upload().get_json()["item"]["id"])
        document = item.documents.get()
        self.login("hjalp")
        self.post(f"/{item.id}/ta")
        self.patch(item, document, doc_type="bevis")
        today = datetime.date.today().isoformat()
        # A sale outside the association needs its buyer (ADR-0016), and from an owner the address.
        buyer = {"name": "Köpare Test", "town": "Visby", "postal_address": "Väg 1"}
        resp = self.post(
            f"/{item.id}/dokument/{document.id}/overlat", individual="G1-2111", herd="GX1", date=today, buyer=buyer
        )
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.login("man")
        self.post(f"/{item.id}/lage", state="tagen")
        self.assertEqual(self.patch(item, document, doc_type="intyg").status_code, 409)
        self.assertEqual(self.mask(item, document, mask_rects=[], no_personal_data=True).status_code, 409)
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).public_path)

    def test_who_may_make_the_copy_again(self):
        item, document = self.saved_document()
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        self.assertEqual(self.mask(item, document, mask_rects=rects).status_code, 200)  # the helper, its handler
        self.assertEqual(self.post(f"/{item.id}/lage", state="klar").status_code, 200)  # #599: not by the masking
        self.assertEqual(self.reload(item).state, "klar")
        self.assertEqual(self.mask(item, document, mask_rects=rects).status_code, 409)  # closed: no longer hers
        self.login("mhjalp")
        self.assertEqual(self.mask(item, document, mask_rects=rects).status_code, 403)  # not their genebank
        for username in ("man", "admin"):
            with self.subTest(username):
                self.login(username)
                resp = self.mask(item, document, rotation=180, mask_rects=[{"x": 0, "y": 0, "w": 1, "h": 0.5}])
                self.assertEqual(resp.status_code, 200, resp.get_json())
                copy = self.copy(document)
                self.assertTrue(close(copy.getpixel((600, 400)), (0, 0, 0)))  # turned: blue on top, covered
                self.assertTrue(close(copy.getpixel((600, 1200)), RED))
        events = self.reload(item).events.where(db.InboxEvent.kind == "kopia").order_by(db.InboxEvent.id)
        self.assertEqual(
            [(e.user_id, e.detail["rotation"]) for e in events],
            [(self.helper.id, 0), (self.manager.id, 180), (self.admin.id, 180)],
        )
        self.assertEqual(self.reload(item).state, "klar")


class TestNewAndOldFormats(CopyTest):
    """A new certificate's copy is the whole photo; an old one, or one without a format, is masked (#463)."""

    BOTTOM_HALF = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]

    def patch(self, item, document, **body):
        return self.client.patch(f"/api/v2/inkorg/{item.id}/dokument/{document.id}", json=body)

    def served(self):
        """The bottom of the copy the rabbit's page shows: BLUE when whole, black when masked."""
        self.login("man")
        resp = self.client.get("/api/v2/individual/G1-2112/paper-certificate")
        self.assertEqual(resp.status_code, 200)
        return Image.open(io.BytesIO(resp.data)).convert("RGB").getpixel((600, 1200))

    def test_only_a_new_certificate_is_copied_whole_without_a_mask(self):
        item, document = self.saved_document()
        for fmt in (None, "handskrivet", "datorskrivet"):
            with self.subTest(fmt):
                self.assertEqual(self.patch(item, document, cert_format=fmt).status_code, 200)
                self.assertEqual(self.mask(item, document, mask_rects=[]).status_code, 400)
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).public_path)
        self.assertEqual(self.patch(item, document, cert_format="intyg_b").status_code, 200)
        resp = self.mask(item, document, mask_rects=[])
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertTrue(close(self.served(), BLUE))
        event = self.reload(item).events.where(db.InboxEvent.kind == "kopia").get()
        self.assertEqual(event.detail["format"], "intyg_b")

    def test_the_format_the_masking_names_decides_and_is_stored_with_the_copy(self):
        item, document = self.saved_document()
        self.patch(item, document, cert_format="intyg_b")  # another tab sets it new; this one names it old
        self.assertEqual(self.mask(item, document, mask_rects=[], cert_format="handskrivet").status_code, 400)
        self.assertEqual(self.mask(item, document, mask_rects=[], cert_format="nytt").status_code, 400)
        resp = self.mask(item, document, mask_rects=self.BOTTOM_HALF, cert_format="handskrivet")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(db.InboxDocument.get_by_id(document.id).cert_format, "handskrivet")
        self.assertTrue(close(self.served(), (0, 0, 0)))

    def test_a_format_crossing_old_and_new_after_the_copy_is_refused_and_redone_by_the_masking(self):
        item, document = self.saved_document()
        self.login("man")
        self.post(f"/{item.id}/ta-over")
        self.patch(item, document, cert_format="intyg_b")
        self.assertEqual(self.mask(item, document, mask_rects=[]).status_code, 200)
        self.post(f"/{item.id}/lage", state="tagen")  # reopened: its handler again

        def refused(fmt):
            resp = self.patch(item, document, cert_format=fmt)
            self.assertEqual(resp.status_code, 409, resp.get_json())
            self.assertIn("Gör om maskningen", resp.get_json()["detail"])

        refused("handskrivet")
        refused(None)
        self.assertEqual(db.InboxDocument.get_by_id(document.id).cert_format, "intyg_b")
        self.assertTrue(close(self.served(), BLUE))
        resp = self.mask(item, document, mask_rects=self.BOTTOM_HALF, cert_format="handskrivet")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertTrue(close(self.served(), (0, 0, 0)))
        self.post(f"/{item.id}/lage", state="tagen")
        refused("intyg_b")
        resp = self.patch(item, document, cert_format="nytt")
        self.assertEqual(resp.status_code, 400, resp.get_json())
        resp = self.patch(item, document, cert_format="datorskrivet")  # both old; the done item closes again
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def test_a_view_showing_another_format_than_the_stored_one_masks_nothing(self):
        item, document = self.saved_document()
        self.patch(item, document, cert_format="intyg_b")
        resp = self.mask(item, document, mask_rects=self.BOTTOM_HALF, cert_format="handskrivet")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.login("man")  # a tab loaded while it was Intyg B, with a box over something else
        envelope = [{"x": 0, "y": 0, "w": 0.1, "h": 0.1}]
        resp = self.mask(item, document, mask_rects=envelope, seen_cert_format="intyg_b")
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertTrue(close(self.served(), (0, 0, 0)))  # the corrected copy stays
        resp = self.mask(item, document, mask_rects=self.BOTTOM_HALF, seen_cert_format="handskrivet")
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def test_a_manager_redoing_a_closed_copy_names_the_old_format_with_it(self):
        item, document = self.saved_document()
        self.patch(item, document, cert_format="intyg_b")
        self.assertEqual(self.mask(item, document, mask_rects=[]).status_code, 200)
        self.assertEqual(self.post(f"/{item.id}/lage", state="klar").status_code, 200)  # #599: not by the masking
        self.assertEqual(self.reload(item).state, "klar")
        self.login("man")
        self.assertEqual(self.mask(item, document, mask_rects=[], cert_format=None).status_code, 400)
        resp = self.mask(item, document, mask_rects=self.BOTTOM_HALF, cert_format=None)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).cert_format)
        self.assertTrue(close(self.served(), (0, 0, 0)))


class TestDigitalCertificatePhoto(CopyTest):
    """A digital certificate is in Stamboken already: a photo of one is never a copy, whole or masked (#463, #446)."""

    BOTTOM_HALF = TestNewAndOldFormats.BOTTOM_HALF
    patch, served = TestNewAndOldFormats.patch, TestNewAndOldFormats.served
    MASKINGS = (
        {"mask_rects": []},
        {"mask_rects": TestNewAndOldFormats.BOTTOM_HALF},
        {"mask_rects": [], "no_personal_data": True},
        {"mask_rects": [], "copy_frame": {"x": 0, "y": 0, "w": 1, "h": 0.5}},
    )

    def refused(self, resp):
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("digitalt intyg blir ingen kopia", resp.get_json()["detail"])

    def test_no_masking_makes_a_copy_and_the_handler_dismisses_the_photo(self):
        item, document = self.saved_document()
        for fmt in ("digitalt_v2", "v1_pdf"):
            for body in self.MASKINGS:
                with self.subTest(fmt=fmt, body=body):
                    self.refused(self.mask(item, document, cert_format=fmt, **body))  # named by the masking card
                    self.assertEqual(self.patch(item, document, cert_format=fmt).status_code, 200)
                    self.refused(self.mask(item, document, **body))  # stored
                    self.patch(item, document, cert_format=None)
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).public_path)
        self.assertFalse(self.reload(item).events.where(db.InboxEvent.kind == "kopia").exists())
        resp = self.patch(item, document, cert_format="digitalt_v2", dismissed=True)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(resp.get_json()["document"]["status"], "avfardad")
        self.assertEqual(self.reload(item).state, "klar")
        self.login("man")
        self.assertEqual(self.client.get("/api/v2/individual/G1-2112/paper-certificate").status_code, 404)

    def test_a_copy_made_is_neither_redone_nor_marked_as_a_digital_certificate(self):
        item, document = self.saved_document()
        self.assertEqual(self.mask(item, document, mask_rects=self.BOTTOM_HALF).status_code, 200)
        path = db.InboxDocument.get_by_id(document.id).public_path
        self.assertEqual(self.post(f"/{item.id}/lage", state="klar").status_code, 200)  # #599: not by the masking
        self.login("man")
        self.post(f"/{item.id}/lage", state="tagen")  # reopened: its handler again
        for fmt in ("digitalt_v2", "v1_pdf"):
            with self.subTest(fmt):
                self.refused(self.mask(item, document, mask_rects=self.BOTTOM_HALF, cert_format=fmt))
                resp = self.patch(item, document, cert_format=fmt)
                self.assertEqual(resp.status_code, 409, resp.get_json())
                self.assertIn("med Ta bort kopian", resp.get_json()["detail"])
        stored = db.InboxDocument.get_by_id(document.id)
        self.assertEqual((stored.public_path, stored.cert_format), (path, None))  # the copy before stays as it was
        self.assertTrue(close(self.served(), (0, 0, 0)))

    def test_a_tab_that_saw_another_format_dismisses_nothing(self):
        """Codex r5: Avfärda in a stale tab does not undo a format corrected meanwhile, nor close the item."""
        item, document = self.saved_document()
        self.patch(item, document, cert_format="handskrivet")  # corrected in another tab
        resp = self.patch(item, document, cert_format="digitalt_v2", dismissed=True, seen_cert_format=None)
        self.assertEqual(resp.status_code, 409, resp.get_json())
        stored = db.InboxDocument.get_by_id(document.id)
        self.assertEqual((stored.cert_format, stored.done_at), ("handskrivet", None))
        self.assertEqual(self.reload(item).state, "tagen")
        self.assertEqual(self.patch(item, document, seen_cert_format="handskrivet").status_code, 400)  # nothing to do
        resp = self.patch(item, document, cert_format="digitalt_v2", dismissed=True, seen_cert_format="handskrivet")
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(self.reload(item).state, "klar")

    def test_a_manager_takes_the_copy_off_and_the_sender_sees_which_photo_was_dismissed(self):
        """Jonas 2026-12-09: "Ta bort kopian", and in Mina inskick each dismissed certificate by its number."""
        self.login("owner")
        photos = ("1.jpg", encoded(red_over_blue())), ("2.jpg", encoded(paper_photos.paper()))
        resp = self.upload(*photos, accept_warnings="1")
        item = db.InboxItem.get_by_id(resp.get_json()["item"]["id"])
        first, second = item.documents.order_by(db.InboxDocument.id)
        self.login("hjalp")
        self.post(f"/{item.id}/ta")
        body = {"action": "pappersintyg", "individual": "G1-2112", "paper_certificate": "60001"}
        body["paper_number"] = "G1-2112"
        self.assertEqual(self.post(f"/{item.id}/dokument/{first.id}/spara", **body).status_code, 200)
        self.assertEqual(self.mask(item, first, mask_rects=self.BOTTOM_HALF).status_code, 200)
        self.assertEqual(self.patch(item, second, cert_format="v1_pdf", dismissed=True).status_code, 200)
        self.assertEqual(self.reload(item).state, "klar")

        def mine():
            self.login("owner")
            (shown,) = self.client.get("/api/v2/inkorg/mina-inskick").get_json()["items"]
            return shown["status"], shown["dismissed"], shown["individuals"]

        digital = "Intyget finns redan digitalt i Stamboken, så fotot behövs inte."
        dismissed = {"n": 2, "doc_type": "intyg", "digital": True, "text": f"Intyg 2: Avfärdat. {digital}"}
        self.assertEqual(mine(), ("delvis_avfardat", [dismissed], ["G1-2112"]))

        url = f"/api/v2/inkorg/{item.id}/dokument/{first.id}/kopia"
        self.login("hjalp")
        self.assertEqual(self.client.delete(url, json={"cert_format": "digitalt_v2"}).status_code, 403)
        self.login("man")
        self.assertEqual(self.client.delete(url, json={"cert_format": "handskrivet"}).status_code, 400)
        # Codex r6: a tab that saw another format (corrected and copied again since) removes nothing
        stale = {"cert_format": "digitalt_v2", "seen_cert_format": "handskrivet"}
        self.assertEqual(self.client.delete(url, json=stale).status_code, 409)
        self.assertIsNotNone(db.InboxDocument.get_by_id(first.id).public_path)
        resp = self.client.delete(url, json={"cert_format": "digitalt_v2"})
        self.assertEqual(resp.status_code, 200, resp.get_json())
        stored = db.InboxDocument.get_by_id(first.id)
        self.assertEqual((stored.public_path, stored.cert_format), (None, "digitalt_v2"))
        self.assertEqual(resp.get_json()["document"]["status"], "avfardad")
        event = self.reload(item).events.where(db.InboxEvent.kind == "kopia_borttagen").get()
        self.assertEqual(event.detail, {"document": first.id, "format": "digitalt_v2"})
        self.assertEqual(self.client.get("/api/v2/individual/G1-2112/paper-certificate").status_code, 404)
        first = {**dismissed, "n": 1, "text": f"Intyg 1: Avfärdat. {digital}"}
        self.assertEqual(mine(), ("avfardat", [first, dismissed], ["G1-2112"]))


def old_turn(image, rotation, straighten=0):
    """The quarter turn the copy, the reading and the cut-out were made with before the photo could be straightened."""
    return image.convert("RGB").rotate(-rotation, expand=True)


def tilted_paper():
    """
    White paper, 1200 x 1600, with a red row near its top and a green one near its bottom, photographed turned 5°
    counter-clockwise: straightened by 5° clockwise the rows lie level again.
    """
    paper = Image.new("RGB", (1200, 1600), "white")
    draw = ImageDraw.Draw(paper)
    draw.rectangle([100, 380, 1099, 419], fill=RED)
    draw.rectangle([100, 1180, 1099, 1219], fill=GREEN)
    return paper.rotate(5, expand=True, resample=Image.Resampling.BICUBIC, fillcolor="white")


class TestStaleMasking(CopyTest):
    """A masking starts from the one stored then, and replaces no newer one (#854)."""

    TOP, BOTTOM = {"x": 0, "y": 0, "w": 1, "h": 0.4}, {"x": 0, "y": 0.5, "w": 1, "h": 0.5}
    patch, served = TestNewAndOldFormats.patch, TestNewAndOldFormats.served

    def version(self, item):
        return self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["documents"][0]["mask_version"]

    def test_a_tab_that_started_from_another_masking_replaces_nothing(self):
        item, document = self.saved_document()
        never = self.version(item)
        resp = self.mask(item, document, mask_rects=[self.TOP], seen_mask_version=never)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        first = resp.get_json()["document"]["mask_version"]
        self.assertEqual(first, self.version(item))  # as the page has it when it is loaded again
        # Two tabs redo it from there; the one that is sent last does not know of the other's box over the bottom.
        both = [self.TOP, self.BOTTOM]
        self.assertEqual(self.mask(item, document, mask_rects=both, seen_mask_version=first).status_code, 200)
        self.assertTrue(close(self.served(), (0, 0, 0)))
        self.login("hjalp")
        for stale in (first, never):
            resp = self.mask(item, document, mask_rects=[self.TOP], seen_mask_version=stale)
            self.assertEqual(resp.status_code, 409, resp.get_json())
            self.assertIn("Ladda om sidan", resp.get_json()["detail"])
        self.assertTrue(close(self.served(), (0, 0, 0)))
        self.login("hjalp")
        resp = self.mask(item, document, mask_rects=[self.TOP], seen_mask_version=self.version(item))
        self.assertEqual(resp.status_code, 200, resp.get_json())

    def test_boxes_left_from_a_copy_taken_off_go_when_the_photo_is_turned(self):
        """They were drawn on the photo as it was turned: on it turned otherwise they would hide something else."""
        for change in ({"rotation": 90}, {"straighten": 8}):
            item, document = self.saved_document()
            self.assertEqual(self.mask(item, document, mask_rects=[self.BOTTOM], copy_frame=None).status_code, 200)
            self.login("man")
            url = f"/api/v2/inkorg/{item.id}/dokument/{document.id}/kopia"
            self.assertEqual(self.client.delete(url).status_code, 200)
            self.login("hjalp")
            self.assertEqual(self.patch(item, document, rotation=0, straighten=0).status_code, 200)  # as it was
            self.assertEqual(db.InboxDocument.get_by_id(document.id).mask_rects, [self.BOTTOM])
            before = self.version(item)
            resp = self.patch(item, document, **change)
            self.assertEqual(resp.status_code, 200, resp.get_json())
            stored = db.InboxDocument.get_by_id(document.id)
            self.assertEqual((stored.mask_rects, stored.copy_frame), (None, None))
            self.assertNotEqual(resp.get_json()["document"]["mask_version"], before)


class TestStraighten(CopyTest):
    """The photo straightened a few degrees after its quarter turns: F, the frame the copy, reading and cut-out use."""

    def patch(self, item, document, **body):
        return self.client.patch(f"/api/v2/inkorg/{item.id}/dokument/{document.id}", json=body)

    def test_no_straighten_is_the_old_quarter_turn_byte_for_byte_and_a_tenth_of_a_degree_is_not(self):
        _, document = self.saved_document()
        document = db.InboxDocument.get_by_id(document.id)
        source = self.stored(document)
        document.rotation, document.mask_rects = 90, [{"x": 0, "y": 0.5, "w": 1, "h": 0.25}]
        document.copy_frame = {"x": 0, "y": 0, "w": 1, "h": 0.6667}
        crop = {"x": 0.1, "y": 0.2, "w": 0.5, "h": 0.25}

        def made(straighten, turn=inbox.turned):
            """The copy, the reading and the cut-out with the photo turned by `turn`."""
            document.straighten = straighten
            with mock.patch.object(inbox, "turned", turn), mock.patch.object(interpreter, "turned", turn):
                inbox.make_copy(document)
                with open(os.path.join(self.folder, document.public_path), "rb") as copy:
                    return (
                        copy.read(),
                        interpreter.prepare_image(source, 90, straighten),
                        inbox_gmail._cropped(document, crop, 90, straighten),  # pylint: disable=protected-access
                    )

        before = made(0, old_turn)
        self.assertEqual(made(0), before)
        for now, then in zip(made(0.1), before, strict=True):
            self.assertNotEqual(now, then)

    def test_a_straightened_copy_masks_the_marked_row_and_is_cropped_in_the_straightened_photo(self):
        item, document = self.saved_document()
        tilted_paper().save(self.stored(document), "JPEG", quality=95)
        with Image.open(self.stored(document)) as photo:
            width, height = inbox.turned(photo, 0, 5).size
        # Straightened, the paper lies level in the middle of F: its red row at 380-420 of the paper's 1600.
        left, top = (width - 1200) / 2, (height - 1600) / 2
        row = {"x": (left + 80) / width, "y": (top + 370) / height, "w": 1040 / width, "h": 60 / height}
        frame = {"x": 0, "y": 0, "w": 1, "h": (top + 800) / height}  # the top half of the paper: no green row
        resp = self.mask(item, document, straighten=5, mask_rects=[row], copy_frame=frame)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual(resp.get_json()["document"]["straighten"], 5)
        self.assertEqual(db.InboxDocument.get_by_id(document.id).straighten, 5)

        copy = self.copy(document)
        self.assertEqual(copy.width, width)
        self.assertLessEqual(abs(copy.height - (top + 800)), 1)
        for x in range(int(left) + 120, int(left) + 1090, 30):  # the row, level from end to end, is covered
            self.assertTrue(close(copy.getpixel((x, round(top + 400))), (0, 0, 0)), x)
            self.assertTrue(close(copy.getpixel((x, round(top + 355))), (255, 255, 255)), x)  # and nothing above it
        colours = [copy.getpixel((x, y)) for x in range(0, copy.width, 10) for y in range(0, copy.height, 10)]
        self.assertFalse(any(close(c, RED, 60) or close(c, GREEN, 60) for c in colours))

    def test_patch_straightens_by_up_to_15_degrees_either_way_to_a_tenth(self):
        self.login("owner")
        item = db.InboxItem.get_by_id(self.upload().get_json()["item"]["id"])
        document = item.documents.get()
        self.login("hjalp")
        self.post(f"/{item.id}/ta")
        for value, kept in ((4.04, 4.0), (-15, -15.0), (15, 15.0), (3.7, 3.7), (-0.04, 0.0)):
            with self.subTest(value):
                resp = self.patch(item, document, straighten=value)
                self.assertEqual(resp.status_code, 200, resp.get_json())
                self.assertEqual(resp.get_json()["document"]["straighten"], kept)
                self.assertEqual(db.InboxDocument.get_by_id(document.id).straighten, kept)  # as the REAL column has it
        self.assertEqual(str(db.InboxDocument.get_by_id(document.id).straighten), "0.0")  # never -0.0
        for value in (15.1, -16, True, None, "3", [1], float("nan"), float("inf")):
            with self.subTest(value):
                self.assertEqual(self.patch(item, document, straighten=value).status_code, 400)
        self.assertEqual(db.InboxDocument.get_by_id(document.id).straighten, 0)

    def test_masking_keeps_the_straighten_it_is_given_and_needs_one_on_a_straightened_photo(self):
        item, document = self.saved_document()
        self.assertEqual(self.patch(item, document, straighten=3).status_code, 200)
        with Image.open(self.stored(document)) as photo:
            three, two = photo.rotate(-3, expand=True).size, photo.rotate(2, expand=True).size
        rects = [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]
        # Boxes without the angle they were drawn at, on a photo straightened by 3°: no copy is made.
        self.assertEqual(self.mask(item, document, mask_rects=rects).status_code, 400)
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).public_path)
        self.assertEqual(self.mask(item, document, mask_rects=rects, straighten=3).status_code, 200)
        self.assertEqual((db.InboxDocument.get_by_id(document.id).straighten, self.copy(document).size), (3, three))
        self.login("man")
        self.assertEqual(self.mask(item, document, mask_rects=rects, straighten=-2).status_code, 200)
        self.assertEqual((db.InboxDocument.get_by_id(document.id).straighten, self.copy(document).size), (-2, two))
        self.assertEqual(self.mask(item, document, mask_rects=rects, straighten=0).status_code, 200)
        self.assertEqual(self.mask(item, document, mask_rects=rects).status_code, 200)  # not straightened: none needed
        self.assertEqual(
            (db.InboxDocument.get_by_id(document.id).straighten, self.copy(document).size), (0, (1200, 1600))
        )
        events = self.reload(item).events.where(db.InboxEvent.kind == "kopia").order_by(db.InboxEvent.id)
        self.assertEqual([e.detail["straighten"] for e in events], [3, -2, 0, 0])

    def test_the_frame_round_the_paper_found_keeps_no_line_of_its_lower_third(self):
        item, document = self.saved_document()
        certificate = paper_photos.paper()
        # Just below the paper's two-thirds line (1066.7 of 1600), in the seller and buyer block.
        ImageDraw.Draw(certificate).rectangle([100, 1075, 1099, 1081], fill=GREEN)
        photo = Image.new("RGB", (1800, 2200), paper_photos.DARK)
        photo.paste(certificate, (300, 300))
        photo.save(self.stored(document), "JPEG", quality=95)
        url = f"/{item.id}/dokument/{document.id}/hitta-pappret"
        found = self.post(url, rotation=0, straighten=0).get_json()
        padded, tight = found["paper"], found["paper_tight"]
        # The frame the masking sets (image.ts paperFrame): the padded box, cut at the tight box's two thirds,
        # then rounded inwards as toApiFrame sends it.
        bottom = math.floor((tight["y"] + tight["h"] * 0.6667) * 1e4 + 1e-6) / 1e4
        frame = {"x": padded["x"], "y": padded["y"], "w": padded["w"], "h": round(bottom - padded["y"], 4)}
        # The padded box cut at its own two thirds would have reached the line.
        self.assertGreater((padded["y"] + padded["h"] * 0.6667) * 2200, 300 + 1075)
        resp = self.mask(item, document, straighten=0, mask_rects=[], copy_frame=frame)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        copy = np.asarray(self.copy(document), np.int16)
        self.assertGreater(copy.shape[0], 1000)  # the upper two thirds of the paper, about 1067 rows
        self.assertFalse((np.abs(copy - GREEN) < 60).all(axis=-1).any())

    def test_migration_61_adds_the_straighten_and_replays(self):
        self.addCleanup(db.check_migrations)
        db.DATABASE.execute_sql("ALTER TABLE inbox_document DROP COLUMN straighten")
        for _ in range(2):  # replay-safe
            rewind_migrations(61)
            db.check_migrations()
        column = db.DATABASE.execute_sql(
            "SELECT data_type, is_nullable, column_default FROM information_schema.columns "
            "WHERE table_name = 'inbox_document' AND column_name = 'straighten'"
        ).fetchone()
        self.assertEqual(column, ("real", "NO", "0"))


class TestCountsFromTheForm(CopyTest):
    """#516: the counts typed for a rabbit whose litter lacks them are saved on the litter with the certificate."""

    def save(self, preliminary=False, stored=None, **counts):
        litter = db.Breeding.get_by_id(db.Individual.get(db.Individual.number == "G1-2112").breeding_id)
        db.Breeding.update(
            litter_number=1, litter_size6w=2 if preliminary else stored, litter_size6w_preliminary=preliminary
        ).where(db.Breeding.id == litter.id).execute()
        self.login("owner")
        resp = self.upload(("intyg.jpg", encoded(red_over_blue())), accept_warnings="1")
        item = db.InboxItem.get_by_id(resp.get_json()["item"]["id"])
        document = item.documents.get()
        self.login("hjalp")
        self.post(f"/{item.id}/ta")
        body = {"action": "pappersintyg", "individual": "G1-2112", "paper_certificate": "60001", **counts}
        resp = self.post(f"/{item.id}/dokument/{document.id}/spara", paper_number="G1-2112", **body)
        return resp, db.Breeding.get_by_id(litter.id)

    def test_the_count_alive_is_saved_on_the_litter(self):
        resp, litter = self.save(preliminary=True, litter_size=2, litter_size6w=2)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual((litter.litter_size, litter.litter_size6w, litter.litter_size6w_preliminary), (2, 2, False))

    def certify_a_littermate(self, **litter_counts):
        rabbit = db.Individual.get(db.Individual.number == "G1-2112")
        db.Individual.update(certificate="60000").where(db.Individual.number == "G1-2111").execute()
        db.Individual.update(breeding=rabbit.breeding_id).where(db.Individual.number == "G1-2111").execute()
        if litter_counts:
            db.Breeding.update(**litter_counts).where(db.Breeding.id == rabbit.breeding_id).execute()

    def test_a_missing_count_is_filled_in_on_a_litter_with_a_certificate(self):
        self.certify_a_littermate()  # #828
        resp, litter = self.save(litter_size=2, litter_size6w=2)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertEqual((litter.litter_size, litter.litter_size6w, litter.litter_size6w_preliminary), (2, 2, False))

    def test_a_count_below_the_littermates_saves_neither_count_nor_certificate(self):
        self.certify_a_littermate()
        resp, litter = self.save(litter_size=2, litter_size6w=1)
        self.assertEqual((resp.status_code, resp.get_json()["detail"]), (400, ALIVE_BELOW_KITS.format(kits=2)))
        self.assertIsNone(litter.litter_size6w)
        self.assertIsNone(db.Individual.get(db.Individual.number == "G1-2112").certificate)

    def test_a_certified_litter_without_counts_says_that_the_born_count_is_missing(self):
        self.certify_a_littermate(litter_size=None)
        resp, litter = self.save(litter_size6w=2)
        self.assertEqual((resp.status_code, resp.get_json()["detail"]), (400, BORN_MISSING))
        self.assertIsNone(litter.litter_size6w)

    def test_a_kept_count_cleared_before_the_save_is_not_replaced_by_the_papers(self):
        litter = db.Breeding.get_by_id(db.Individual.get(db.Individual.number == "G1-2112").breeding_id)
        kept_rows = inbox_reconcile.kept_rows

        def cleared_after(*args, **kwargs):
            kept = kept_rows(*args, **kwargs)
            db.Breeding.update(litter_size6w=None).where(db.Breeding.id == litter.id).execute()
            return kept

        with mock.patch.object(inbox_reconcile, "kept_rows", cleared_after):
            resp, _ = self.save(
                stored=2,
                litter_size=2,
                litter_size6w=1,
                compared={"litter_size6w": "1"},
                registry_kept={"litter_size6w": "2"},
            )
        self.assertEqual(resp.status_code, 409, resp.get_json())
        self.assertIn("har ändrats", resp.get_json()["detail"])
        self.assertIsNone(db.Individual.get(db.Individual.number == "G1-2112").certificate)
        self.assertNotEqual(db.Breeding.get_by_id(litter.id).litter_size6w, 1)

    def test_a_certified_litter_without_a_born_count_says_what_is_missing(self):
        self.certify_a_littermate(litter_size=None)
        resp, litter = self.save(litter_size=2, litter_size6w=2)
        self.assertEqual(resp.status_code, 400, resp.get_json())
        self.assertEqual(
            resp.get_json()["detail"],
            "Kullen har intyg och saknar antal födda och antal vid 6 veckor. "
            "Genbanksansvarig fyller i det under Kullar och parningar i besättningen.",
        )
        self.assertIsNone(litter.litter_size6w)

    def test_a_born_count_is_not_changed_on_a_certified_litter(self):
        self.certify_a_littermate(litter_number=1, litter_size6w=None)
        litter = db.Individual.get(db.Individual.number == "G1-2112").breeding_id
        with self.assertRaises(IndividualRefused) as refused:
            confirm_litter_size(self.manager, litter, 2, litter_size=5)
        self.assertEqual(refused.exception.envelope["message"], CERTIFIED_LITTER)

    def test_a_count_above_the_born_is_refused_and_nothing_is_saved(self):
        resp, litter = self.save(litter_size=2, litter_size6w=3)
        self.assertEqual(resp.status_code, 400, resp.get_json())
        self.assertIsNone(litter.litter_size6w)
        self.assertIsNone(db.Individual.get(db.Individual.number == "G1-2112").certificate)

    def test_without_the_count_the_save_is_refused_as_before(self):
        resp, _ = self.save()
        self.assertEqual(resp.status_code, 400, resp.get_json())
        self.assertEqual(resp.get_json()["detail"], "litter_size6w_required")

    def test_a_count_confirmed_meanwhile_is_not_overwritten(self):
        # the form's litter was missing a count when it was read; under the litter's lock it is confirmed already
        litter = db.Breeding.get_by_id(db.Individual.get(db.Individual.number == "G1-2112").breeding_id)
        db.Breeding.update(litter_number=1, litter_size6w=1, litter_size6w_preliminary=False).where(
            db.Breeding.id == litter.id
        ).execute()
        with self.assertRaises(IndividualRefused):
            confirm_litter_size(self.manager, litter.id, 2, litter_size=2, only_if_missing=True)
        self.assertEqual(db.Breeding.get_by_id(litter.id).litter_size6w, 1)

    def test_the_preview_tells_the_count_that_becomes_final(self):
        db.Breeding.update(litter_number=1, litter_size6w=2, litter_size6w_preliminary=True).where(
            db.Breeding.id == db.Individual.get(db.Individual.number == "G1-2112").breeding_id
        ).execute()
        self.login("owner")
        resp = self.upload(("intyg.jpg", encoded(red_over_blue())), accept_warnings="1")
        item = db.InboxItem.get_by_id(resp.get_json()["item"]["id"])
        document = item.documents.get()
        self.login("hjalp")
        self.post(f"/{item.id}/ta")
        body = {"action": "pappersintyg", "individual": "G1-2112", "paper_certificate": "60001", "litter_size": 2}
        resp = self.post(
            f"/{item.id}/dokument/{document.id}/provspara", paper_number="G1-2112", litter_size6w=2, **body
        )
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertIn("Kullens antal vid 6 veckor blir 2", " ".join(resp.get_json()["plan"]))

    def test_a_rabbit_that_already_has_a_certificate_leaves_the_litter_counts_alone(self):
        rabbit = db.Individual.get(db.Individual.number == "G1-2112")
        db.Individual.update(certificate="60000").where(db.Individual.id == rabbit.id).execute()
        resp, litter = self.save(preliminary=True, litter_size=5, litter_size6w=2)
        self.assertNotEqual(resp.get_json().get("detail"), "Kullen har 2 födda i Stamboken.")
        self.assertTrue(litter.litter_size6w_preliminary)

    def test_a_preliminary_count_that_the_paper_contradicts_is_left_and_the_certificate_saved(self):
        # as before the form carried counts (#516): the paper's born differs from the register's, so it only compares
        resp, litter = self.save(preliminary=True, litter_size=9, litter_size6w=2)
        self.assertEqual(resp.status_code, 200, resp.get_json())
        self.assertTrue(litter.litter_size6w_preliminary)

    def test_a_born_count_set_meanwhile_to_another_is_not_overwritten(self):
        litter = db.Breeding.get_by_id(db.Individual.get(db.Individual.number == "G1-2112").breeding_id)
        db.Breeding.update(litter_number=1, litter_size=6, litter_size6w=None).where(
            db.Breeding.id == litter.id
        ).execute()
        with self.assertRaises(IndividualRefused):
            confirm_litter_size(self.manager, litter.id, 2, litter_size=5, only_if_missing=True)
        self.assertEqual(db.Breeding.get_by_id(litter.id).litter_size, 6)
