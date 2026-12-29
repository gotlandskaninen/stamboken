"""Fixture for manager-inkorg-svar-per-rad.spec.ts, run inside the Playwright API: a photo of a paper certificate, held
by {user}, of a rabbit in Stamboken. The reading has the paper's name right (Fårö Runa, Stamboken has Runa) and an
impossible birth date (2020-01-01, the number starts with 22). A new herd and rabbit each run, so a retry never meets
a saved one."""

import json
import os
import random
import sys
import uuid
from datetime import date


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
    from utils.database import (
        DB_PROXY,
        Breeding,
        Genebank,
        Herd,
        HerdTracking,
        InboxDocument,
        Individual,
        Member,
        Membership,
        User,
    )
    from utils.inbox_proposal import build_proposal

    born = date(2022, 6, 1)
    run = uuid.uuid4().hex
    with DB_PROXY.connection_context(), DB_PROXY.atomic():
        genebank = Genebank.get(Genebank.name == "Gotlandskanin")
        membership = Membership.create(membership_status="active")
        taken = {h for (h,) in Herd.select(Herd.herd).tuples()}
        code = next(c for c in iter(lambda: f"G{random.randint(20000, 99999)}", None) if c not in taken)
        herd = Herd.create(genebank=genebank, herd=code, is_active=True, membership=membership.id)
        owner = User.create(
            uuid=uuid.uuid4(), username=f"uppfodare-{run}", email=f"uppfodare-{run}@example.com", validated=True
        )
        owner.add_role("owner", herd.id)
        Member.create(
            first_name="Test", last_name="Uppfödare", email=owner.email, user=owner.id, membership=membership.id
        )
        litter = Breeding.create(
            breeding_herd_id=herd, birth_date=born, litter_number=1, litter_size=9, litter_size6w=9
        )
        rabbit = Individual.create(origin_herd=herd, breeding=litter, number=f"{code}-2219", name="Runa", sex="female")
        HerdTracking.create(
            kind="BIRTH", individual=rabbit, herd=herd, herd_tracking_date=born, operation_id=uuid.uuid4()
        )
        # 9xxxxxx is above the seed's digital numbers
        certificate = f"9{uuid.uuid4().int % 10**6:06d}"
        reading = {
            "genbanksnr": code,
            "ar_kull_individ": "2219",
            "intygsnummer": certificate,
            "fodelsedatum": "200101",
            "kon": "Hona",
            "namn": "Fårö Runa",
            "farg": "",
            "fodda_i_kullen": "9",
            "levande_efter_6_veckor": "9",
            "overstruket": [],
        }
        image = Image.new("RGB", (1200, 1600), (225, 238, 215))
        draw = ImageDraw.Draw(image)
        for y, line in enumerate((rabbit.number, certificate, "Fårö Runa", "200101", "Hona", "9 / 9")):
            draw.text((100, 100 + y * 120), line, fill=(20, 20, 30), font_size=60)
        item, (document,) = inbox.create_upload(
            owner,
            herd,
            "Intyget för Runa.",
            [(*inbox.store_jpeg(image, "original"), inbox.measure(image))],
            notify_workers=False,
        )
        InboxDocument.update(
            doc_type="intyg",
            interpretation_status="klar",
            proposal=build_proposal(reading, genebank.id, herd.id),
        ).where(InboxDocument.id == document.id).execute()
        inbox.take(inbox.lock_item(item.id), User.get(User.username == arg["user"]), over=False)
        return {"item": item.id, "rabbit": rabbit.number, "certificate": certificate, "herd": code}


print(json.dumps(main(json.loads(sys.argv[1]))))
