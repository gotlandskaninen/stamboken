"""Fixture for mutation-kop-draktig-hona.spec.ts, run inside the isolated Playwright API: a seller and a buyer, each
with an account and a herd, and the seller's doe and buck. New herds each run, so a retry never meets a sold doe."""

import json
import os
import secrets
import uuid
from datetime import date


def main():
    if not (
        os.getenv("FLASK_ENV") == "testing"
        and os.getenv("POSTGRES_DB") == "herdbook_test"
        and os.getenv("MAIL_MODE", "log") == "log"
        and os.getenv("DEMO_INSTANCE", "false").lower() == "false"
    ):
        raise RuntimeError("Expected the isolated test-api with log-only mail")
    from utils import data_access as da
    from utils.database import DB_PROXY, Breeding, Genebank, Herd, HerdTracking, Individual

    genebank = Genebank.get(Genebank.name == "Gotlandskanin")
    born = date(date.today().year - 2, 5, 1)

    def owner(role):
        run = uuid.uuid4().hex
        herd = Herd.create(genebank=genebank, herd=f"G8{int(run[:6], 16):08d}", is_active=True)
        name, password = f"pw-{role}-{run}", secrets.token_urlsafe()
        user = da.register_user(
            f"{name}@example.org",
            password,
            username=name,
            fullname=f"Test {role}",
            validated=True,
            privileges=[{"level": "viewer", "genebank": genebank.id}],
        )
        user.add_role("owner", herd.id)
        user.save()
        return herd, {"herd": herd.herd, "username": name, "password": password}

    def rabbit(herd, place, sex):
        litter = Breeding.create(breeding_herd_id=herd, birth_date=born, litter_size=1, litter_size6w=1)
        number = f"{herd.herd}-{born:%y}1{place}"
        individual = Individual.create(
            origin_herd=herd, breeding=litter, number=number, sex=sex, certificate=f"E2E-{number}"
        )
        HerdTracking.create(
            kind="BIRTH", individual=individual, herd=herd, herd_tracking_date=born, operation_id=uuid.uuid4()
        )
        return number

    with DB_PROXY.atomic():
        seller_herd, seller = owner("saljare")
        _, buyer = owner("kopare")
        return {
            "seller": seller,
            "buyer": buyer,
            "doe": rabbit(seller_herd, 1, "female"),
            "buck": rabbit(seller_herd, 2, "male"),
        }


if __name__ == "__main__":
    print(json.dumps(main()))
