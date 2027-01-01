"""Fixture for manager-inkorg-tolka.spec.ts, run inside the Playwright API: a queue item whose certificate photo has
been read (no model runs in CI), held by {user}; or takes it away again ({item}). With {seller} the photo has a red
block where the seller and the buyer stand and is saved on a rabbit, so that it waits for its masking ({rects} or
{frame}: has a copy made with them), tilted {tilt} degrees; {size} is the photo's, {red} its red block and {angle}
the angle it is straightened by, when they are not the usual, and {skip} saves it on another rabbit than the first.
With {boxes: {field: [left, top, right, bottom]}} the photo has those fields, each a coloured block, and the father could
not be read for certain.
{copy: item} says how much red is left in the copy, its size, its angle and the box round what is black in it."""

import json
import os
import sys
import uuid


def main(arg):
    # pappersintyg.py's guard
    if (
        os.getenv("FLASK_ENV") == "production"
        or os.getenv("MAIL_MODE", "log") != "log"
        or os.getenv("DEMO_INSTANCE", "false").lower() != "false"
    ):
        raise RuntimeError("Expected a test or dev API with log-only mail, not the demo")
    from datetime import datetime, timezone

    from PIL import Image, ImageDraw
    from utils import inbox
    from utils.database import DB_PROXY, Herd, InboxDocument, InboxItem, Individual, User, not_voided
    from utils.inbox_interpreter import READ_TURN

    with DB_PROXY.connection_context():
        if "item" in arg:
            for document in InboxDocument.select().where(InboxDocument.item == arg["item"]):
                inbox.remove_files(filter(None, (document.original_path, document.public_path)))
            InboxItem.delete().where(InboxItem.id == arg["item"]).execute()
            return {}
        if "copy" in arg:
            document = InboxDocument.get(InboxDocument.item == arg["copy"])
            with Image.open(inbox.private_path(document.public_path)) as copy:
                copy = copy.convert("RGB")
                red = sum(n for n, (r, g, b) in copy.getcolors(1 << 24) if r - g > 40)  # also a faint edge of it
                black = copy.convert("L").point(lambda v: 255 * (v < 60)).getbbox()
                return {"red": red, "size": copy.size, "angle": document.straighten, "black": black}
        relative = f"e2e-{uuid.uuid4().hex}.jpg"
        os.makedirs(os.path.dirname(inbox.private_path(relative)), exist_ok=True)
        image = Image.new("RGB", tuple(arg.get("size", (1200, 1600))), (235, 240, 225))
        draw = ImageDraw.Draw(image)
        for y in () if "size" in arg else range(100, 1500, 80):
            draw.rectangle([100, y, 1100 - (y % 400), y + 20], fill=(20, 20, 30))
        if arg.get("seller"):
            draw.rectangle(arg.get("red", [150, 1100, 1050, 1350]), fill=(220, 0, 0))
        boxes = arg.get("boxes", {})
        for (left, top, right, bottom), fill in zip(boxes.values(), ((220, 0, 0), (0, 0, 220)), strict=False):
            draw.rectangle([left, top, right, bottom], fill=fill)
        if arg.get("tilt"):
            image = image.rotate(-arg["tilt"], resample=Image.Resampling.BICUBIC, fillcolor=(235, 240, 225))
        image.save(inbox.private_path(relative), "JPEG")
        now = datetime.now(timezone.utc)
        herd = Herd.get(Herd.herd == "G1274")
        item = InboxItem.create(
            kind="upload",
            state="tagen",
            genebank=herd.genebank_id,
            herd=herd,
            assigned_to=User.get(User.username == arg["user"]),
            assigned_at=now,
        )
        document = InboxDocument.create(
            item=item,
            original_path=relative,
            mime="image/jpeg",
            sha256=uuid.uuid4().hex * 2,
            doc_type="intyg",
            interpretation_status="klar",
            interpretation={READ_TURN: [0, 0]},
            proposal={
                "fields": {"father": {"value": None, "source": "osäker", "read": "G1274 2X11"}} if boxes else {},
                "checks": [],
            },
            field_frames=boxes
            and {
                "form": "handskrivet",
                "size": image.size,
                "boxes": {f: [[x, y], [r, y], [r, b], [x, b]] for f, (x, y, r, b) in boxes.items()},
            }
            or None,
            interpreter="gemma",
            interpreted_at=now,
        )
        if arg.get("seller"):
            rabbits = Individual.select().where(Individual.origin_herd == herd, not_voided()).order_by(Individual.id)
            document.individual = rabbits.offset(arg.get("skip", 0))[0]
            document.straighten = arg.get("angle", 0)
            if arg.get("rects") or arg.get("frame"):
                document.mask_rects, document.copy_frame = arg.get("rects", []), arg.get("frame")
                document.done_at = now
                inbox.make_copy(document)
            document.save()
        return {"item": item.id, "number": document.individual.number if document.individual_id else None}


print(json.dumps(main(json.loads(sys.argv[1]))))
