"""Fixture for manager-inkorg-liggande.spec.ts, run inside the Playwright API: a helper of Gotlandskanin of its own,
so that no other spec's cases move, with two cases that have waited fifteen days for an answer and one
they took today (#743)."""

import json
import os
import uuid
from datetime import timedelta


def main():
    # tolkat_intyg.py's guard
    if (
        os.getenv("FLASK_ENV") == "production"
        or os.getenv("MAIL_MODE", "log") != "log"
        or os.getenv("DEMO_INSTANCE", "false").lower() != "false"
    ):
        raise RuntimeError("Expected a test or dev API with log-only mail, not the demo")
    from utils import inbox
    from utils.database import DB_PROXY, Genebank, InboxEvent, InboxItem, User

    run = uuid.uuid4().hex[:8]
    with DB_PROXY.connection_context(), DB_PROXY.atomic():
        genebank = Genebank.get(Genebank.name == "Gotlandskanin")
        name = f"Borta {run}"
        user = User.create(
            uuid=uuid.uuid4(), username=f"borta-{run}", email=f"borta-{run}@example.com", fullname=name, validated=True
        )
        user.add_role("helper", genebank.id)
        since = inbox.now() - timedelta(days=15)
        items = []
        for number in (1, 2):
            item = InboxItem.create(
                kind="mail",
                genebank=genebank,
                sender_address=f"avsandare{number}-{run}@example.com",
                message="Hej!",
                received_at=since,
                state="vantar_uppfodare",
                state_changed_at=since,
                assigned_to=user,
                assigned_at=since,
            )
            InboxEvent.create(item=item, kind="inkommen", at=since, detail={"documents": 0, "subject": "Fråga"})
            InboxEvent.create(
                item=item, kind="fraga", at=since, user=user, detail={"text": "Vilken färg?", "to": "avsandaren"}
            )
            items.append(item.id)
        # taken today: not stuck, but it too needs someone while they are away
        fresh = InboxItem.create(
            kind="mail",
            genebank=genebank,
            sender_address=f"avsandare3-{run}@example.com",
            message="Hej!",
            received_at=inbox.now(),
            state="tagen",
            state_changed_at=inbox.now(),
            assigned_to=user,
            assigned_at=inbox.now(),
        )
        InboxEvent.create(
            item=fresh, kind="inkommen", at=inbox.now(), detail={"documents": 0, "subject": "Färsk fråga"}
        )
        colleague = User.create(
            uuid=uuid.uuid4(),
            username=f"kollega-{run}",
            email=f"kollega-{run}@example.com",
            fullname=f"Kollega {run}",
            validated=True,
        )
        colleague.add_role("helper", genebank.id)
        return {"id": user.id, "name": name, "items": items, "colleague": colleague.fullname}


print(json.dumps(main()))
