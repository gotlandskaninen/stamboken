"""Fixture for manager-inkorg-flytta-svar.spec.ts, run inside the Playwright API: a mail whose sender {user} has asked a
question eight days ago, and a mail from an address nobody has, which came in as maybe the answer to it (#412)."""

import json
import os
import sys
import uuid
from datetime import timedelta


def main(arg):
    # tolkat_intyg.py's guard
    if (
        os.getenv("FLASK_ENV") == "production"
        or os.getenv("MAIL_MODE", "log") != "log"
        or os.getenv("DEMO_INSTANCE", "false").lower() != "false"
    ):
        raise RuntimeError("Expected a test or dev API with log-only mail, not the demo")
    from PIL import Image
    from utils import inbox
    from utils.database import DB_PROXY, Genebank, InboxDocument, InboxEvent, InboxItem, User

    run = uuid.uuid4().hex[:8]
    with DB_PROXY.connection_context(), DB_PROXY.atomic():
        genebank = Genebank.get(Genebank.name == "Gotlandskanin")
        asker = User.get(User.username == arg["user"])

        def mailed(name, text, at, **detail):
            item = InboxItem.create(
                kind="mail",
                genebank=genebank,
                sender_address=f"{name}-{run}@example.com",
                sender_authenticated=True,
                message=text,
                received_at=at,
            )
            InboxEvent.create(item=item, kind="inkommen", at=at, detail={"documents": 0, "subject": "Intyg", **detail})
            return item

        asked_at = inbox.now() - timedelta(days=8)
        waiting = mailed("greta", "Hej! Här är intyget.", asked_at - timedelta(days=1))
        inbox.take(inbox.lock_item(waiting.id), asker, over=False)
        question = inbox.log_event(waiting, asker, "fraga", text="Vilken färg har kaninen?", to="avsandaren")
        InboxEvent.update(at=asked_at).where(InboxEvent.id == question.id).execute()
        InboxItem.update(state="vantar_uppfodare", state_changed_at=asked_at).where(
            InboxItem.id == waiting.id
        ).execute()
        answer = mailed("okand", "Den är svart.", inbox.now(), maybe_item=waiting.id)
        photo = Image.new("RGB", (1200, 1600), (225, 238, 215))
        path, sha256 = inbox.store_jpeg(photo, "original")
        InboxDocument.create(
            item=answer, original_path=path, sha256=sha256, mime="image/jpeg", interpretation_status="av"
        )
        return {"waiting": waiting.id, "answer": answer.id}


print(json.dumps(main(json.loads(sys.argv[1]))))
