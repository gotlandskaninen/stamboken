"""Fixture for mutation-annonser.spec.ts, run inside the Playwright API: reads the queued mails of the public ads (#60)
as they would be sent, gives a rabbit a paper certificate or takes it away, and lets an ad come to its last days."""

import json
import os
import sys
from datetime import datetime, timedelta, timezone


def rendered(mail, queued):
    return mail.render(queued.kind, mail.MAIL_KINDS[queued.kind].build(queued.params))[1]


def main(arg):
    # as pappersintyg.py: a dev stack, where this spec also runs, is neither "testing" nor herdbook_test
    if (
        os.getenv("FLASK_ENV") == "production"
        or os.getenv("MAIL_MODE", "log") != "log"
        or os.getenv("DEMO_INSTANCE", "false").lower() != "false"
    ):
        raise RuntimeError("Expected a test or dev API with log-only mail, not the demo")
    from utils import annonser_kontakt, mail  # noqa: F401  annonser_kontakt registers the mails of the ads
    from utils.database import DB_PROXY, Ad, AdMessage, Individual, MailMessage

    with DB_PROXY.connection_context():
        if "certificate" in arg:
            Individual.update(certificate=arg["certificate"]).where(Individual.number == arg["number"]).execute()
            return {}
        if "remind" in arg:
            now = datetime.now(timezone.utc)
            Ad.update(expires_at=now + timedelta(days=5)).where(Ad.id == arg["remind"]).execute()
            annonser_kontakt.remind(now)
            queued = MailMessage.get(MailMessage.kind == "annons.paminnelse", MailMessage.ref_id == arg["remind"])
            return {"text": rendered(mail, queued)}
        if "removed" in arg:
            removed = MailMessage.kind == "annons.borttagen"
            queued = MailMessage.get_or_none(removed, MailMessage.ref_id == arg["removed"])
            return queued and {"text": rendered(mail, queued)}
        # the newest message from this address, and its mail of that kind: a code, or the reply to the seller
        message = AdMessage.select().where(AdMessage.sender_email == arg["from"]).order_by(AdMessage.id.desc()).first()
        queued = message and MailMessage.get_or_none(
            MailMessage.kind == arg["kind"], MailMessage.ref_type == "ad_message", MailMessage.ref_id == message.id
        )
        return queued and {"text": rendered(mail, queued)}


print(json.dumps(main(json.loads(sys.argv[1]))))
