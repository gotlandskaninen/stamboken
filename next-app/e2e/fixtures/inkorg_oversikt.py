"""Fixture for manager-inkorg-oversikt.spec.ts, run inside the Playwright API: a case held by {user} with one made-up
photo of {photo} = [width, height] (none when null) and the sender's message of {lines} lines."""

import json
import os
import sys
import uuid


def main(arg):
    # tolkat_intyg.py's guard
    if (
        os.getenv("FLASK_ENV") == "production"
        or os.getenv("MAIL_MODE", "log") != "log"
        or os.getenv("DEMO_INSTANCE", "false").lower() != "false"
    ):
        raise RuntimeError("Expected a test or dev API with log-only mail, not the demo")
    from PIL import Image, ImageDraw
    from utils import inbox
    from utils.database import DB_PROXY, Herd, User

    def photo(width, height):
        image = Image.new("RGB", (width, height), (225, 238, 215))
        draw = ImageDraw.Draw(image)
        for y in range(80, height - 80, 70):
            draw.rectangle([60, y, width - 60 - (y % 300), y + 12], fill=(40, 40, 70))
        return (*inbox.store_jpeg(image, "original"), inbox.measure(image))

    with DB_PROXY.connection_context(), DB_PROXY.atomic():
        user = User.create(
            uuid=uuid.uuid4(), username=f"oversikt-{uuid.uuid4().hex}", email=f"{uuid.uuid4().hex}@example.com"
        )
        message = "\n".join(f"Rad {n + 1} om kaninen som jag skickar in." for n in range(arg["lines"]))
        item, _ = inbox.create_upload(
            user,
            Herd.get(Herd.herd == "G1274"),
            message,
            [photo(*arg["photo"])] if arg["photo"] else [],
            notify_workers=False,
        )
        inbox.take(inbox.lock_item(item.id), User.get(User.username == arg["user"]), over=False)
        return {"item": item.id}


print(json.dumps(main(json.loads(sys.argv[1]))))
