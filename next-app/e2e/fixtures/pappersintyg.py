"""Fixture for mutation-rabbit-photos.spec.ts, run inside the Playwright API: puts a masked paper certificate on the
rabbit ({number}), or takes it off again ({item}). The way there through the intake queue is inlasningsko.spec.ts."""

import json
import os
import sys
import uuid


def main(arg):
    # not draktig_hona.py's guard: a dev stack, where this spec also runs, is neither "testing" nor herdbook_test
    if (
        os.getenv("FLASK_ENV") == "production"
        or os.getenv("MAIL_MODE", "log") != "log"
        or os.getenv("DEMO_INSTANCE", "false").lower() != "false"
    ):
        raise RuntimeError("Expected a test or dev API with log-only mail, not the demo")
    from PIL import Image
    from utils import inbox
    from utils.database import DB_PROXY, InboxDocument, InboxItem, Individual

    with DB_PROXY.connection_context():
        if "item" in arg:
            for document in InboxDocument.select().where(InboxDocument.item == arg["item"]):
                os.remove(inbox.private_path(document.public_path))
            InboxItem.delete().where(InboxItem.id == arg["item"]).execute()
            return {}
        relative = f"e2e-{uuid.uuid4().hex}.jpg"
        os.makedirs(os.path.dirname(inbox.private_path(relative)), exist_ok=True)
        Image.new("RGB", (600, 850), (240, 236, 220)).save(inbox.private_path(relative), "JPEG")
        item = InboxItem.create(kind="upload", state="klar")
        InboxDocument.create(
            item=item,
            individual=Individual.get(Individual.number == arg["number"]),
            public_path=relative,
            mime="image/jpeg",
            sha256=uuid.uuid4().hex * 2,
            doc_type="intyg",
            interpretation_status="av",
            done_at=item.received_at,
        )
        return {"item": item.id}


print(json.dumps(main(json.loads(sys.argv[1]))))
