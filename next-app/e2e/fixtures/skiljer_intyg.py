"""Fixture for manager-inkorg-svar-per-rad.spec.ts, run inside the Playwright API: a photo of a paper certificate, held
by {user}, of a rabbit in Stamboken. The reading has the paper's name right (Fårö Runa, Stamboken has Runa) and an
impossible birth date (2020-01-01, the number starts with 22). A new herd and rabbit each run, so a retry never meets
a saved one.

With {"new": true} the certificate is a new rabbit's: its father is in Stamboken, but has another farfar there than
the paper. With {"new": true, "sender": true} the sender has also written the number, with another herd ("sender_herd")
than the reading's, and the farfar was read with a space in its number. With {"new": true, "near": true} the
farfar was read as Stamboken's, but with one digit of its herd wrong and a space in the number ("read" in the answer).
With {"new": true, "copied": true} the farfar's box has the morfar's number. With {"new": true, "another": true} another
buck of the herd ("fits") has the farfar and farmor the paper says. With {"new": true, "second": true} the herd has a
later litter with number 2, and the paper says that the rabbit is of that one; nothing else differs. With {"new": true, "counts": true} the
rabbit's litter is in Stamboken, with 5 born and alive, and the farfar differs, so the number read is unsure.
With {"new": true, "fathers": true} the sender has written another father ("other_father") than the reading's, and
nothing else differs. With {"new": true, "misread": true} two digits of the father's number have changed places in the
reading ("misread"), and no rabbit has that number; with "paper" the certificate itself says so, and with "brothers" it
has no name of his either, and he has a brother ("brother").

With {"new": true, "kits": true} its litter is in Stamboken as on the paper, 5 born and 4 alive at 6 weeks, but all 5
kits are alive in the kullista ("breeding"): empty rows, or with "kits": "known" each with its sex and colour.

With {"new": true, "bought": true} the one who bought the rabbit ("buyer") sent the photo. With {"password": …} the
herds' holders ("logins": breeder, buyer) can log in. With {"new": true, "unreachable": true} the breeder has no
address in the member register.

With {"answer": <item>, "reading": <the certificate>} the breeder's answer to that item's question comes in, with a new
photo read as that certificate. With {"answer": <item>, "says": <text>} the breeder answers in words only, whoever
else has been written to since. The mail's own way in is tested in test_inbox_gmail.py.

With {"answer": <item>, "uploaded": true, "reading": <the certificate>} the newest photo in the item, sent from the
rabbit's page, is read as that certificate. With {"answer": <item>, "post": true, "reading": <the certificate>} the
corrected certificate came by post: {user} puts it in a case of its own ("item")."""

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
    from utils import inbox, inbox_gmail
    from utils.database import (
        DB_PROXY,
        Authenticators,
        Breeding,
        Bunny,
        Genebank,
        Herd,
        HerdTracking,
        InboxDocument,
        InboxEvent,
        InboxItem,
        Individual,
        Member,
        Membership,
        User,
    )
    from utils.inbox_proposal import build_proposal
    from werkzeug.security import generate_password_hash

    born = date(2022, 6, 1)
    run = uuid.uuid4().hex
    with DB_PROXY.connection_context(), DB_PROXY.atomic():
        genebank = Genebank.get(Genebank.name == "Gotlandskanin")
        if arg.get("answer"):
            item = inbox.lock_item(arg["answer"])
            if arg.get("says"):
                asked = item.events.where(InboxEvent.kind == "fraga", InboxEvent.detail.contains({"to": "innehavaren"}))
                first = next(e for e in asked.order_by(InboxEvent.id) if "paper_letter" not in e.detail)
                inbox.add_answer(item, {"text": arg["says"], "question": first.id})
                return {"state": InboxItem.get_by_id(item.id).state}
            photo = Image.new("RGB", (1200, 1600), (238, 225, 215))
            stored = [(*inbox.store_jpeg(photo, "original"), inbox.measure(photo))]
            breeder = {"sender_member": inbox.herd_holder(item.herd_id).id}
            if arg.get("post"):
                by = User.get(User.username == arg["user"])
                item, _ = inbox.create_upload(by, item.herd, "Kom med posten.", stored, notify_workers=False)
            elif not arg.get("uploaded"):
                asked = item.events.where(InboxEvent.kind == "fraga").order_by(InboxEvent.id.desc()).get()
                answers = {"question": asked.id, "colleague": False}
                inbox_gmail._attach_reply(
                    item, breeder, "Rättat intyg", "Här är ett rättat intyg.", stored, answers=answers
                )
            new = item.documents.order_by(InboxDocument.id.desc()).get()
            InboxDocument.update(
                doc_type="intyg",
                interpretation_status="klar",
                proposal=build_proposal(arg["reading"], genebank.id, item.herd_id),
            ).where(InboxDocument.id == new.id).execute()
            return {"item": item.id, "state": InboxItem.get_by_id(item.id).state}

        def new_herd(who):
            """A herd with a holder of its own: (code, herd, user)."""
            membership = Membership.create(membership_status="active")
            taken = {h for (h,) in Herd.select(Herd.herd).tuples()}
            code = next(c for c in iter(lambda: f"G{random.randint(20000, 99999)}", None) if c not in taken)
            herd = Herd.create(genebank=genebank, herd=code, is_active=True, membership=membership.id)
            name = f"{who}-{run}"
            owner = User.create(
                uuid=uuid.uuid4(),
                username=name,
                fullname="Test Uppfödare",  # who attests a digital certificate
                email=f"{name}@example.com",
                validated=True,
                v2_prod_access=True,
            )
            owner.add_role("owner", herd.id)
            if arg.get("password"):
                Authenticators.create(user=owner, auth="password", auth_data=generate_password_hash(arg["password"]))
            email = None if arg.get("unreachable") and who == "uppfodare" else owner.email
            Member.create(
                first_name="Test", last_name="Uppfödare", email=email, user=owner.id, membership=membership.id
            )
            return code, herd, owner

        code, herd, owner = new_herd("uppfodare")
        litter = Breeding.create(
            breeding_herd_id=herd, birth_date=born, litter_number=1, litter_size=9, litter_size6w=9
        )
        rabbit = Individual.create(origin_herd=herd, breeding=litter, number=f"{code}-2219", name="Runa", sex="female")
        HerdTracking.create(
            kind="BIRTH", individual=rabbit, herd=herd, herd_tracking_date=born, operation_id=uuid.uuid4()
        )
        names = {}

        def born(number, name, sex, parents=None):
            """A rabbit in a litter of its own, of `parents` (father, mother)."""
            pair = dict(zip(("father", "mother"), parents or (), strict=False))
            own = Breeding.create(
                breeding_herd_id=herd, birth_date=date(2000 + int(number[:2]), int(number[2:]), 1), **pair
            )
            names[number] = name
            return Individual.create(origin_herd=herd, breeding=own, number=f"{code}-{number}", name=name, sex=sex)

        def box(number):
            return {"genbanksnr": code, "ar_kull_individ": number, "namn": names[number]}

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
        shown, sender = rabbit.number, {}
        if arg.get("new"):
            old = [born(n, name, sex) for n, name, sex in (("2011", "Gustav", "male"), ("2012", "Greta", "female"))]
            stamfar = born("1911", "Stamfar", "male")
            father = born("2211", "Grundare", "male", old)
            if arg.get("another"):
                born("2109", "Nils", "male", [stamfar, old[1]])
            mother = born("2212", "Freja", "female", [stamfar, old[1]] if arg.get("copied") else old)
            if arg.get("second"):
                Breeding.create(breeding_herd_id=herd, birth_date=date(2025, 9, 1), litter_number=2)
            shown = f"{code}-2511"
            if arg.get("counts"):
                pair = {n: Individual.get(Individual.number == f"{code}-{n}") for n in ("2211", "2212")}
                Breeding.create(
                    breeding_herd_id=herd,
                    birth_date=date(2025, 5, 20),
                    litter_number=1,
                    litter_size=5,
                    litter_size6w=5,
                    father=pair["2211"],
                    mother=pair["2212"],
                )
            if arg.get("misread") == "brothers":
                born("2210", "Gråben", "male", old)
            reading |= {"ar_kull_individ": "2511", "fodelsedatum": "250520", "namn": "Avskrift"}
            if arg.get("second"):
                reading["ar_kull_individ"] = "2521"
            reading |= {"far": box("2211"), "farfar": box("1911"), "farmor": box("2012")}
            morfar = "1911" if arg.get("copied") else "2011"
            reading |= {"mor": box("2212"), "morfar": box(morfar), "mormor": box("2012")}
            if arg.get("kits"):
                reading |= {"fodda_i_kullen": "5", "levande_efter_6_veckor": "4", "farfar": box("2011")}
                litter = Breeding.create(
                    breeding_herd_id=herd,
                    mother=mother,
                    father=father,
                    breed_date=date(2025, 4, 19),
                    birth_date=date(2025, 5, 20),
                    litter_number=1,
                    litter_size=5,
                    litter_size6w=4,
                )
                colours = ("viltgrå", "gul", "viltgrå", "svart", "gul") if arg["kits"] == "known" else (None,) * 5
                for n, colour in enumerate(colours, start=1):
                    sex = colour and ("female" if n % 2 else "male")
                    Bunny.create(breeding=litter, slot_order=n, observed_sex=sex, observed_color=colour)
        near = f"{code[:-1]}{(int(code[-1]) + 1) % 10}"
        if arg.get("near"):
            reading["farfar"] = {"genbanksnr": near, "ar_kull_individ": "20 11", "namn": ""}
        if arg.get("sender"):
            sender = {"genbanksnr": new_herd("insandare")[0], "ar_kull_individ": "2511"}
            reading["farfar"] |= {"ar_kull_individ": "19 11"}
        if arg.get("fathers"):
            reading["farfar"] = box("2011")  # the registry's, so only the father is asked about
            sender = {"genbanksnr": code, "ar_kull_individ": "2511", "far": box("1911")}
        if arg.get("second") and not arg.get("counts"):
            reading["farfar"] = box("2011")
        if arg.get("misread"):
            reading["farfar"] = box("2011")
            reading["far"] |= {"ar_kull_individ": "2121"} | ({"namn": ""} if arg["misread"] == "brothers" else {})
        image = Image.new("RGB", (1200, 1600), (225, 238, 215))
        draw = ImageDraw.Draw(image)
        on_paper = f"{code}-{reading['ar_kull_individ']}"
        lines = [on_paper, certificate, reading["namn"], reading["fodelsedatum"], "Hona", "9 / 9"]
        for key in ("far", "farfar", "farmor", "mor", "morfar", "mormor"):
            if entry := reading.get(key):
                right = key == "far" and arg.get("misread") is True  # only the reading has it wrong
                number = "2211" if right else entry["ar_kull_individ"]
                lines.append(f"{key.capitalize()}: {entry['genbanksnr']}-{number} {entry['namn']}")
        for y, line in enumerate(lines):
            draw.text((100, 100 + y * 120), line, fill=(20, 20, 30), font_size=60)
        buyer, from_herd, by = new_herd("kopare") if arg.get("bought") else (None, herd, owner)
        item, (document,) = inbox.create_upload(
            by,
            from_herd,
            "Intyget för Runa.",
            [(*inbox.store_jpeg(image, "original"), inbox.measure(image))],
            notify_workers=False,
        )
        InboxDocument.update(
            doc_type="intyg",
            interpretation_status="klar",
            interpretation=reading,
            proposal=build_proposal(reading, genebank.id, from_herd.id),
            transcription=sender or None,
            transcription_proposal=build_proposal(sender, genebank.id, from_herd.id, typed=True) if sender else None,
        ).where(InboxDocument.id == document.id).execute()
        inbox.take(inbox.lock_item(item.id), User.get(User.username == arg["user"]), over=False)
        return {
            "item": item.id,
            "rabbit": shown,
            "certificate": certificate,
            "herd": code,
            "buyer": buyer,
            "logins": [owner.username, by.username],
            "sender_herd": sender.get("genbanksnr"),
            "father": f"{code}-2211",
            "fits": f"{code}-2109",
            "other_father": f"{code}-1911",
            "misread": f"{code}-2121",
            "brother": f"{code}-2210",
            "breeding": litter.id,
            "reading": reading,
            "read": f"{near}-2011",
        }


print(json.dumps(main(json.loads(sys.argv[1]))))
