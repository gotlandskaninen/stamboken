"""Fixture for manager-inkorg-tolka.spec.ts, run inside the Playwright API: a queue item whose certificate photo has
been read (no model runs in CI), held by {user}; or takes it away again ({item})."""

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
    from utils.database import DB_PROXY, Herd, InboxDocument, InboxItem, User
    from utils.inbox_interpreter import READ_TURN

    with DB_PROXY.connection_context():
        if "item" in arg:
            for document in InboxDocument.select().where(InboxDocument.item == arg["item"]):
                os.remove(inbox.private_path(document.original_path))
            InboxItem.delete().where(InboxItem.id == arg["item"]).execute()
            return {}
        relative = f"e2e-{uuid.uuid4().hex}.jpg"
        os.makedirs(os.path.dirname(inbox.private_path(relative)), exist_ok=True)
        image = Image.new("RGB", (1200, 1600), (235, 240, 225))
        draw = ImageDraw.Draw(image)
        for y in range(100, 1500, 80):
            draw.rectangle([100, y, 1100 - (y % 400), y + 20], fill=(20, 20, 30))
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
        InboxDocument.create(
            item=item,
            original_path=relative,
            mime="image/jpeg",
            sha256=uuid.uuid4().hex * 2,
            doc_type="intyg",
            interpretation_status="klar",
            interpretation={READ_TURN: [0, 0]},
            proposal={"fields": {}, "checks": []},
            interpreter="gemma",
            interpreted_at=now,
        )
        return {"item": item.id}


print(json.dumps(main(json.loads(sys.argv[1]))))
