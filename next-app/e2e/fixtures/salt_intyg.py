"""Fixture for manager-inkorg-undertecknad.spec.ts, run inside the Playwright API: a member's photo of a paper
certificate, held by {user}, of a rabbit that stands with another herd whose main member can be asked. {format} is the
certificate's (cert_format), {outside} puts the rabbit in GX1, {saved} has the certificate saved on the rabbit with its
copy made, {documents} adds more certificates of the litter, {password} lets the seller and the buyer log in.
New herds and rabbits each run, so a retry never meets a sold one."""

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
        Authenticators,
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
    from werkzeug.security import generate_password_hash

    born = date(date.today().year - 1, 5, 1)

    def party(role):
        run = uuid.uuid4().hex
        membership = Membership.create(membership_status="active")
        taken = {h for (h,) in Herd.select(Herd.herd).tuples()}
        code = next(c for c in iter(lambda: f"G{random.randint(20000, 99999)}", None) if c not in taken)
        herd = Herd.create(genebank=genebank, herd=code, is_active=True, membership=membership.id)
        user = User.create(
            uuid=uuid.uuid4(), username=f"{role}-{run}", email=f"{role}-{run}@example.com", validated=True
        )
        user.add_role("owner", herd.id)
        if arg.get("password"):
            Authenticators.create(user=user, auth="password", auth_data=generate_password_hash(arg["password"]))
        Member.create(
            first_name="Test", last_name=role.capitalize(), email=user.email, user=user.id, membership=membership.id
        )
        return herd, user

    def tracked(individual, herd, kind, when):
        HerdTracking.create(
            kind=kind, individual=individual, herd=herd, herd_tracking_date=when, operation_id=uuid.uuid4()
        )

    def reading(rabbit, count):
        """What a reading of the rabbit's own paper gives."""
        return {
            "genbanksnr": seller.herd,
            "ar_kull_individ": rabbit.number.partition("-")[2],
            "intygsnummer": rabbit.certificate,
            "fodelsedatum": f"{born:%y%m%d}",
            "kon": "Hona",
            "namn": rabbit.name,
            "farg": "",
            "fodda_i_kullen": str(count),
            "levande_efter_6_veckor": str(count),
            "overstruket": [],
        }

    def photo(number):
        image = Image.new("RGB", (1200, 1600), (225, 238, 215))
        draw = ImageDraw.Draw(image)
        for y in range(100, 1500, 80):
            draw.rectangle([100, y, 1100 - (y % 400), y + 20], fill=(20, 20, 30))
        draw.text((100, 40), number, fill=(20, 20, 30))
        return (*inbox.store_jpeg(image, "original"), inbox.measure(image))

    with DB_PROXY.connection_context(), DB_PROXY.atomic():
        genebank = Genebank.get(Genebank.name == "Gotlandskanin")
        (seller, holder), (buyer, sender) = party("saljare"), party("kopare")
        count = arg.get("documents", 1)
        litter = Breeding.create(breeding_herd_id=seller, birth_date=born, litter_size=count, litter_size6w=count)
        rabbits = []
        for place in range(1, count + 1):
            number = f"{seller.herd}-{born:%y}1{place}"
            rabbit = Individual.create(
                origin_herd=seller,
                breeding=litter,
                number=number,
                name=f"Kanel {place}",
                sex="female",
                certificate=f"{uuid.uuid4().int % 10**9:09d}",
            )
            tracked(rabbit, seller, "BIRTH", born)
            if arg.get("outside"):
                tracked(rabbit, Herd.get(Herd.herd == "GX1"), "TRANSFER", date(born.year, 9, 1))
            rabbits.append(rabbit)
        numbers = [r.number for r in rabbits]
        item, documents = inbox.create_upload(
            sender, buyer, "Jag har köpt kaninen.", [photo(n) for n in numbers], notify_workers=False
        )
        for document, rabbit in zip(documents, rabbits, strict=True):
            InboxDocument.update(
                doc_type="intyg",
                cert_format=arg.get("format"),
                interpretation_status="klar",
                proposal=build_proposal(reading(rabbit, count), genebank.id, buyer.id),
                **(
                    {
                        "individual": rabbit.id,
                        "done_at": inbox.now(),
                        "public_path": inbox.store_jpeg(Image.new("RGB", (600, 800), "white"), "kopia")[0],
                    }
                    if arg.get("saved")
                    else {}
                ),
            ).where(InboxDocument.id == document.id).execute()
        if arg["user"]:
            inbox.take(inbox.lock_item(item.id), User.get(User.username == arg["user"]), over=False)
        return {
            "item": item.id,
            "documents": [d.id for d in documents],
            "rabbits": numbers,
            "certificates": [r.certificate for r in rabbits],
            "seller": seller.herd,
            "buyer": buyer.herd,
            "seller_user": holder.username,
            "buyer_user": sender.username,
        }


print(json.dumps(main(json.loads(sys.argv[1]))))
