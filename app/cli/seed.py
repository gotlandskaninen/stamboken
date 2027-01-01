"""
Flask CLI commands for seeding the database with minimal realistic test data.

Usage:
    docker exec <api-container> flask seed create
    docker exec <api-container> flask seed create --verbose

Creates data mirroring production patterns:
- 2 genebanks (Gotlandskanin: 35 colors, Mellerudskanin: 2 colors)
- ~10 herds including GX1/MX1 external herds and inactive herds
- ~30 individuals across 3 generations with correct numbering formats
- Corner cases: no sex, no color, no mother/father, transfers, deaths,
  pending pregnancies, litter_size > 12, old/new number formats
- litter_number on every seeded litter that has been born (seeded rows bypass
  both real assignment paths — see _assign_litter_numbers)

Idempotent — safe to run multiple times (skips existing data), except that a database whose colours
have other ids than the atlas numbers (seeded before they were fixed) makes the seed stop: recreate it.
"""

import json
import logging
import os
import re
import shutil
import uuid
from collections import Counter, defaultdict
from datetime import date, timedelta
from typing import NamedTuple

import click
from blueprints.blanketter import BLANKETTER
from flask.cli import AppGroup
from PIL import Image, ImageDraw
from utils import arsrapport, inbox, report_code, settings
from utils import data_access as da
from utils.avelsrad import FIL as AVELSRAD_FIL
from utils.database import (
    DATABASE,
    Bodyfat,
    Breeding,
    Genebank,
    Herd,
    HerdTracking,
    InboxDocument,
    Individual,
    Member,
    Membership,
    User,
    Weight,
    YearlyReportRound,
    ht_not_voided,
)
from utils.fargatlas import ATLAS_FARGER, FOTO_FIL, MANIFEST, seed_colors
from utils.mail import link_token

logger = logging.getLogger("herdbook.seed")

seed_cli = AppGroup("seed", help="Seed database with test data.")


def _get_or_create(model, defaults=None, **kwargs):
    """Get existing record or create new one. Returns (instance, created)."""
    defaults = defaults or {}
    try:
        return model.get(**kwargs), False
    except model.DoesNotExist:
        params = {**kwargs, **defaults}
        return model.create(**params), True


@seed_cli.command("create")
@click.option("--verbose", "-v", is_flag=True, help="Print detailed output")
def create_seed_data(verbose):
    """Create minimal realistic test data mirroring production patterns."""
    # Same production check as cli.create_test_users: the seed users have public passwords.
    if os.environ.get("FLASK_ENV") == "production":
        raise click.ClickException("refusing to seed test data with public passwords in production.")
    stats = {"created": 0, "existing": 0}

    def log(msg, created=True):
        stats["created" if created else "existing"] += 1
        if verbose:
            click.echo(f"  {'✓' if created else '='} {msg}")

    click.echo("Seeding database with production-like data...")

    with DATABASE.atomic():
        # ══════════════════════════════════════════════
        # GENEBANKS
        # ══════════════════════════════════════════════
        gk, c = _get_or_create(Genebank, name="Gotlandskanin")
        log("Genebank: Gotlandskanin", c)

        mk, c = _get_or_create(
            Genebank, {"inbreeding_good_max": 15.0, "inbreeding_check_max": None}, name="Mellerudskanin"
        )
        log("Genebank: Mellerudskanin", c)

        # ══════════════════════════════════════════════
        # COLORS (the atlas: 35 GK + 2 MK, each id is the atlas number)
        # ══════════════════════════════════════════════
        colors = seed_colors(gk, mk)
        log(f"Colors: {len(colors)} (atlas numbers as ids)", True)
        try:
            log("Colour atlas: made-up test package", _fargatlas_paket())
        except OSError as error:  # an unwritable private folder must not roll back the seed; the API starts anyway
            click.echo(f"  ! Colour atlas test package not written: {error}", err=True)
        try:
            log("Breeding advice: made-up test text", _avelsrad_text())
        except OSError as error:
            click.echo(f"  ! Breeding advice test text not written: {error}", err=True)

        # ══════════════════════════════════════════════
        # HERDS (mixed active/inactive + GX1/MX1 external)
        # ══════════════════════════════════════════════
        gk1 = _herd(gk, "G1274", "Visby Kaninuppfödning", True, "Anna Andersson", "anna@example.com", log)
        gk2 = _herd(gk, "G1398", "Fårö Gotlandskaniner", True, "Erik Eriksson", "erik@example.com", log)
        # Active empty herd for test-empty user
        _herd(gk, "G1500", "Tom Besättning", True, "Test Testsson", "test@example.com", log)
        gk3 = _herd(
            gk, "G95", "Gammal Besättning", False, "Karl Karlsson", None, log
        )  # Old format, short number, inactive
        gkx = _herd(gk, "GX1", "Externa djur (Gotland)", False, None, None, log)  # Special external herd

        mk1 = _herd(mk, "M1220", "Dalslands Mellerudskaniner", True, "Maria Johansson", "maria@example.com", log)
        mk2 = _herd(mk, "M940", "Bengtsfors Kaninfarm", True, "Bengt Bengtsson", "bengt@example.com", log)
        _herd(
            mk,
            "M1603",
            "Historisk Besättning",
            False,
            "Lisa Svensson",
            None,
            log,
        )  # Inactive
        mkx = _herd(mk, "MX1", "Externa djur (Mellerud)", False, None, None, log)  # Special external herd

        # ══════════════════════════════════════════════
        # USERS
        # ══════════════════════════════════════════════
        _user(
            "seed-admin@test.local",
            "seed-admin-pass",
            "seed-admin",
            "Seed Admin",
            [("admin", None)],
            log,
        )
        gk_mgr = _user(
            "seed-gk-mgr@test.local",
            "seed-gk-pass",
            "seed-gk-manager",
            "GK Genbanksansvarig",
            [("manager", gk.id)],
            log,
        )
        mk_mgr = _user(
            "seed-mk-mgr@test.local",
            "seed-mk-pass",
            "seed-mk-manager",
            "MK Genbanksansvarig",
            [("manager", mk.id)],
            log,
        )
        _user(
            "seed-gk-owner@test.local",
            "seed-gk-owner-pass",
            "seed-gk-owner",
            "Anna Andersson",
            [("owner", gk1.id)],
            log,
        )
        _user(
            "seed-mk-owner@test.local",
            "seed-mk-owner-pass",
            "seed-mk-owner",
            "Maria Johansson",
            [("owner", mk1.id)],
            log,
        )

        # ══════════════════════════════════════════════
        # GOTLANDSKANIN — 3 generations + corner cases
        # ══════════════════════════════════════════════

        # --- Founders (generation 0, no parents) ---
        # Old number format (short herd number, from the 90s)
        _individual(
            "G95-9811",
            "Gamle Stamfar",
            "male",
            gk3,
            date(1998, 4, 1),
            None,
            None,
            colors[("G", "Viltgrå")],
            "12345",
            gk_mgr,
            log,
        )
        _individual(
            "G95-9821",
            "Gamla Stammor",
            "female",
            gk3,
            date(1998, 5, 10),
            None,
            None,
            colors[("G", "Svart")],
            "12346",
            gk_mgr,
            log,
            death_date=date(2005, 3, 1),
            death_note="Ålder",
        )

        # Modern founders (G1274)
        gk_f0 = _individual(
            "G1274-1911",
            "Visby Stamfar",
            "male",
            gk1,
            date(2019, 3, 15),
            None,
            None,
            colors[("G", "Viltgrå")],
            "100042",
            gk_mgr,
            log,
        )
        gk_m0 = _individual(
            "G1274-1921",
            "Visby Stammor",
            "female",
            gk1,
            date(2019, 4, 10),
            None,
            None,
            colors[("G", "Chinchilla")],
            "100043",
            gk_mgr,
            log,
        )

        # External founder (GX1 herd — imported rabbit)
        _individual(
            "GX1-1811",
            "Extern Hane",
            "male",
            gkx,
            date(2018, 6, 1),
            None,
            None,
            None,
            None,
            gk_mgr,
            log,
        )  # No color, no certificate

        # Founder from G1398
        gk_f0b = _individual(
            "G1398-2011",
            "Fårö Grundare",
            "male",
            gk2,
            date(2020, 3, 20),
            None,
            None,
            colors[("G", "Blå")],
            "100050",
            gk_mgr,
            log,
        )

        # --- Generation 1 (offspring of founders, 2021) ---
        gk_g1 = _breeding(gk1, date(2021, 4, 1), date(2021, 3, 1), gk_f0, gk_m0, 5, 4, log)
        gk_g1_f = _individual(
            "G1274-2111",
            "Visby Viking",
            "male",
            gk1,
            date(2021, 4, 1),
            gk_f0,
            gk_m0,
            colors[("G", "Viltgrå")],
            "100060",
            gk_mgr,
            log,
            breeding=gk_g1,
        )
        gk_g1_m = _individual(
            "G1274-2112",
            "Visby Vilda",
            "female",
            gk1,
            date(2021, 4, 1),
            gk_f0,
            gk_m0,
            colors[("G", "Svart")],
            "100061",
            gk_mgr,
            log,
            breeding=gk_g1,
        )
        gk_g1_m2 = _individual(
            "G1274-2113",
            "Visby Vera",
            "female",
            gk1,
            date(2021, 4, 1),
            gk_f0,
            gk_m0,
            colors[("G", "Viltgrå")],
            None,
            gk_mgr,
            log,
            breeding=gk_g1,
        )  # No certificate

        # Corner case: individual without sex (prod has 286 of these)
        _individual(
            "G1274-2114",
            None,
            None,
            gk1,
            date(2021, 4, 1),
            gk_f0,
            gk_m0,
            None,
            None,
            gk_mgr,
            log,
            breeding=gk_g1,
        )  # No sex, no color, no name

        # --- Generation 2 (cross-herd mating, 2023) ---
        gk_g2 = _breeding(gk1, date(2023, 5, 15), date(2023, 4, 14), gk_f0b, gk_g1_m, 4, 3, log)
        gk_g2_1 = _individual(
            "G1274-2311",
            "Visby Junior",
            "male",
            gk1,
            date(2023, 5, 15),
            gk_f0b,
            gk_g1_m,
            colors[("G", "Blå")],
            "100070",
            gk_mgr,
            log,
            breeding=gk_g2,
        )
        gk_g2_2 = _individual(
            "G1274-2312",
            "Visby Junia",
            "female",
            gk1,
            date(2023, 5, 15),
            gk_f0b,
            gk_g1_m,
            colors[("G", "Viltgrå")],
            "100071",
            gk_mgr,
            log,
            breeding=gk_g2,
        )

        # Corner case: large litter (>12, prod has 17 of these)
        gk_big = _breeding(gk2, date(2022, 6, 1), date(2022, 5, 1), gk_f0b, gk_g1_m2, 14, 10, log)
        _individual(
            "G1398-2211",
            "Storkull",
            "female",
            gk2,
            date(2022, 6, 1),
            gk_f0b,
            gk_g1_m2,
            colors[("G", "Viltgrå")],
            "100080",
            gk_mgr,
            log,
            breeding=gk_big,
        )

        # Transfer: sell G1274-2312 to G1398
        _transfer(gk_g2_2, gk2, gk1, gk_mgr, date(2024, 1, 15), log)

        # Dead individual
        _individual(
            "G1274-2011",
            "Visby Gamlingen",
            "male",
            gk1,
            date(2020, 6, 1),
            None,
            None,
            colors[("G", "Brun")],
            "100044",
            gk_mgr,
            log,
            death_date=date(2024, 8, 1),
            death_note="Ålder",
        )

        # --- Unrelated pairs for e2e form tests ---
        # TWO separate lineages to avoid inbreeding warnings between test pairs.

        # Lineage A: Fårö line — for mating-registration test
        ind_faro_f1 = _individual(
            "G1398-2012",
            "Fårö Freja",
            "female",
            gk2,
            date(2020, 5, 10),
            None,
            None,
            colors[("G", "Svart")],
            None,
            gk_mgr,
            log,
        )
        ind_faro_m1 = _individual(
            "G1398-2013",
            "Fårö Fenris",
            "male",
            gk2,
            date(2020, 6, 15),
            None,
            None,
            colors[("G", "Viltgrå")],
            None,
            gk_mgr,
            log,
        )
        breeding_faro = _breeding(
            gk2,
            date(2021, 4, 20),
            date(2021, 3, 18),
            ind_faro_m1,
            ind_faro_f1,
            4,
            3,
            log,
        )
        # Mating test pair: mother from lineage A, father is an unrelated founder
        ind_form_mother = _individual(
            "G1274-2115",
            "Visby Saga",
            "female",
            gk1,
            date(2021, 4, 20),
            ind_faro_m1,
            ind_faro_f1,
            colors[("G", "Svart")],
            "CERT-2115",
            gk_mgr,
            log,
            breeding=breeding_faro,
        )
        # Father is a standalone founder — no relation to Fårö line
        ind_form_father = _individual(
            "G1274-2116",
            "Visby Storm",
            "male",
            gk1,
            date(2019, 8, 5),
            None,
            None,
            colors[("G", "Viltgrå")],
            "CERT-2116",
            gk_mgr,
            log,
        )

        # Lineage B: Gammelstad line — for litter-registration test
        ind_gammel_f1 = _individual(
            "G1398-2014",
            "Fårö Greta",
            "female",
            gk2,
            date(2019, 3, 12),
            None,
            None,
            colors[("G", "Blå")],
            None,
            gk_mgr,
            log,
        )
        ind_gammel_m1 = _individual(
            "G1398-2015",
            "Fårö Gustav",
            "male",
            gk2,
            date(2019, 7, 22),
            None,
            None,
            colors[("G", "Chinchilla")],
            None,
            gk_mgr,
            log,
        )
        breeding_gammel = _breeding(
            gk2,
            date(2020, 5, 15),
            date(2020, 4, 10),
            ind_gammel_m1,
            ind_gammel_f1,
            5,
            4,
            log,
        )
        # Litter test pair: mother from lineage B, father is another unrelated founder
        ind_form_mother2 = _individual(
            "G1274-2117",
            "Visby Dimma",
            "female",
            gk1,
            date(2020, 5, 15),
            ind_gammel_m1,
            ind_gammel_f1,
            colors[("G", "Blå")],
            "CERT-2117",
            gk_mgr,
            log,
            breeding=breeding_gammel,
        )
        ind_form_father2 = _individual(
            "G1274-2118",
            "Visby Blixt",
            "male",
            gk1,
            date(2018, 11, 3),
            None,
            None,
            colors[("G", "Svart")],
            "CERT-2118",
            gk_mgr,
            log,
        )

        # Add HerdTracking for form-test individuals so they appear as "active".
        # Use a recent date (relative to today) so status doesn't expire after 13 months.
        recent_tracking = date.today() - timedelta(days=30)
        for ind in [ind_form_mother, ind_form_father, ind_form_mother2, ind_form_father2]:
            _track(ind, gk1, None, gk_mgr, recent_tracking, "ATTESTATION", log)

        # --- Bulk individuals for pagination testing ---
        # "Active" in this app requires: cert + recent HerdTracking + no death.
        # Create a mix: ~15 active (with cert + tracking), ~5 inactive (no cert), ~5 dead.
        bulk_colors = [
            colors[("G", "Svart")],
            colors[("G", "Viltgrå")],
            colors[("G", "Blå")],
            colors[("G", "Chinchilla")],
            colors[("G", "Rödgul")],
        ]
        for i in range(25):
            year = 2020 + (i % 5)
            month = 1 + (i % 12)
            sex = "female" if i % 2 == 0 else "male"
            color = bulk_colors[i % len(bulk_colors)]
            # 4-digit suffix to match existing format (e.g., G1274-2350)
            num = f"G1274-{year % 100}{i + 50:02d}"
            name = f"Visby Test-{i + 1:02d}"

            # Determine status: first 15 active, next 5 inactive, last 5 dead
            if i < 15:
                cert = f"CERT-BULK-{i + 1:02d}"
                death_date, death_note = None, None
            elif i < 20:
                cert = None  # no cert → inactive
                death_date, death_note = None, None
            else:
                cert = f"CERT-BULK-{i + 1:02d}"
                death_date = date(2024, 6, 15)
                death_note = "Ålder"

            born = date(year, month, 15)
            # i == 15 gets its first certificate in manager-ratta-intyget.spec.ts, which needs the litter's counts
            litter = _breeding(gk1, born, None, None, None, 5, 5, log) if i == 15 else None
            ind = _individual(
                num,
                name,
                sex,
                gk1,
                born,
                None,
                None,  # no parents (founders)
                color,
                cert,
                gk_mgr,
                log,
                breeding=litter,
                death_date=death_date,
                death_note=death_note,
            )

            # Add HerdTracking for active individuals (cert + tracking = active)
            if i < 15:
                _track(ind, gk1, None, gk_mgr, recent_tracking, "ATTESTATION", log)

        # ══════════════════════════════════════════════
        # MELLERUDSKANIN — 2 generations + corner cases
        # ══════════════════════════════════════════════

        mk_f0 = _individual(
            "M1220-2011",
            "Dansen",
            "male",
            mk1,
            date(2020, 3, 20),
            None,
            None,
            colors[("M", "Albino")],
            "200010",
            mk_mgr,
            log,
        )
        mk_m0 = _individual(
            "M1220-2021",
            "Dansen Mor",
            "female",
            mk1,
            date(2020, 4, 5),
            None,
            None,
            colors[("M", "Holländarteckning")],
            "200011",
            mk_mgr,
            log,
        )

        # Old format MK
        mk_old = _individual(
            "M940-1612",
            "Gammal Mellerud",
            "female",
            mk2,
            date(2016, 5, 1),
            None,
            None,
            colors[("M", "Albino")],
            "200001",
            mk_mgr,
            log,
        )

        # External MK
        _individual(
            "MX1-1911",
            "Extern Mellerud",
            "male",
            mkx,
            date(2019, 3, 1),
            None,
            None,
            None,
            None,
            mk_mgr,
            log,
        )  # No color, no cert

        # Gen 1
        mk_g1 = _breeding(mk1, date(2022, 5, 10), date(2022, 4, 9), mk_f0, mk_m0, 6, 5, log)
        mk_g1_f = _individual(
            "M1220-2211",
            "Lansen",
            "male",
            mk1,
            date(2022, 5, 10),
            mk_f0,
            mk_m0,
            colors[("M", "Holländarteckning")],
            "200020",
            mk_mgr,
            log,
            breeding=mk_g1,
        )
        mk_g1_m = _individual(
            "M1220-2212",
            "Lansen Syster",
            "female",
            mk1,
            date(2022, 5, 10),
            mk_f0,
            mk_m0,
            colors[("M", "Albino")],
            "200021",
            mk_mgr,
            log,
            breeding=mk_g1,
        )

        # Corner case: breeding with breed_date but no birth_date (pending pregnancy)
        # Prod has 19 of these
        recent = date.today() - timedelta(days=20)
        _breeding(mk1, None, recent, mk_g1_f, mk_g1_m, None, None, log)

        # Corner case: breeding with litter_size = 0
        _breeding(mk1, date(2023, 8, 1), date(2023, 7, 1), mk_f0, mk_m0, 0, 0, log)

        # Transfer: MK rabbit between herds
        _transfer(mk_old, mk1, mk2, mk_mgr, date(2021, 3, 1), log)

        # ══════════════════════════════════════════════
        # WEIGHTS & BODYFAT
        # ══════════════════════════════════════════════
        for ind, w, bf in [
            (gk_g1_f, 3.2, "normal"),
            (gk_g1_m, 2.8, "low"),
            (gk_g2_1, 3.0, "normal"),
            (mk_g1_f, 2.5, "high"),
            (mk_g1_m, 2.3, "normal"),
        ]:
            _get_or_create(Weight, individual=ind, defaults={"weight": w, "weight_date": date(2024, 6, 1)})
            _get_or_create(Bodyfat, individual=ind, defaults={"bodyfat": bf, "bodyfat_date": date(2024, 6, 1)})
        log("Weights + bodyfat: 5 individuals", True)

        # ══════════════════════════════════════════════
        # LITTER NUMBERS (last — ranks each litter against its siblings)
        # ══════════════════════════════════════════════
        numbered = _assign_litter_numbers()
        log(f"Litter numbers: {numbered} litter(s) numbered", numbered > 0)

    # ══════════════════════════════════════════════
    # SUMMARY
    # ══════════════════════════════════════════════
    click.echo(f"\nSeed complete: {stats['created']} created, {stats['existing']} existing.")
    click.echo("\nData summary:")
    click.echo("  Genebanks: 2 (Gotlandskanin, Mellerudskanin)")
    click.echo("  Colors: 35 GK + 2 MK (all production colors)")
    click.echo("  Herds: 8 (4 active, 2 inactive, GX1+MX1 external)")
    click.echo("  Individuals: ~22 across 3 generations")
    click.echo("  Corner cases: no sex, no color, no cert, external, old format,")
    click.echo("    large litter (14), litter_size=0, pending pregnancy, transfers, deaths")
    click.echo("\nTest users:")
    click.echo("  seed-admin@test.local / seed-admin-pass (admin)")
    click.echo("  seed-gk-mgr@test.local / seed-gk-pass (GK manager)")
    click.echo("  seed-mk-mgr@test.local / seed-mk-pass (MK manager)")
    click.echo("  seed-gk-owner@test.local / seed-gk-owner-pass (G1274 owner)")
    click.echo("  seed-mk-owner@test.local / seed-mk-owner-pass (M1220 owner)")


# ══════════════════════════════════════════════════
# Litter numbers
# ══════════════════════════════════════════════════

# Minted individual numbers are {herd}-{YY}{litter}{slot} (individual_number_v2).
# The litter component is [1-9]\d* rather than \d+: generate_individual_number
# serialises the litter integer unpadded (f"{herd}-{YY}{litter_number}{slot}"),
# so a number with a leading zero there was never mintable.
_NUMBER_RE = re.compile(r"^(?P<herd>.+)-(?P<year>\d\d)(?P<litter>[1-9]\d*)(?P<slot>\d)$")


class _Litter(NamedTuple):
    """A Breeding row reduced to the fields the numbering decides from."""

    breeding_id: int
    herd: str
    birth_date: date | None
    breed_date: date | None
    litter_number: int | None
    offspring_numbers: tuple[str, ...] = ()


def _parse_litter_number(number, herd_identifier, year):
    """Litter number encoded in a minted individual number, or None.

    Same source as migrate_21_to_22's backfill (the number that was actually
    issued), but the grammar is checked against the litter the number belongs
    to. The seed also holds numbers that only look minted — bulk pagination
    fixtures ending in slot 0, zero-padded litter components, kits carrying
    another herd's prefix or another year's suffix — and those must fall through
    to the chronological rank instead of claiming a litter.
    """
    match = _NUMBER_RE.match(number or "")
    if not match or match["herd"] != herd_identifier or int(match["year"]) != year % 100:
        return None
    litter, slot = int(match["litter"]), int(match["slot"])
    return litter if slot >= 1 and litter <= 32767 else None


def _litter_number_from_offspring(offspring_numbers, herd_identifier, year):
    """Most common litter number among the litter's minted individuals (MODE).

    Ties break the way the migration's MODE() WITHIN GROUP (ORDER BY ... ::int)
    does: among the most frequent parses, the smallest number wins.
    """
    counts = Counter(
        litter
        for litter in (_parse_litter_number(number, herd_identifier, year) for number in offspring_numbers)
        if litter is not None
    )
    if not counts:
        return None
    return max(counts.items(), key=lambda entry: (entry[1], -entry[0]))[0]


def _litter_bucket(litter):
    """(herd, year) bucket of the unique index, or None when the row has no date."""
    birth = litter.birth_date or (litter.breed_date + timedelta(days=30) if litter.breed_date else None)
    return (litter.herd, birth.year) if birth is not None else None


def _plan_litter_numbers(litters):
    """Litter numbers to write, as {breeding_id: litter_number}.

    Pure decision logic — `litters` are _Litter records, not database rows.
    Mirrors the migration's backfill: a litter whose individuals were minted
    under the real grammar keeps the litter number that was issued, the rest are
    ranked chronologically per herd/year. Buckets match the unique index
    (breeding_herd_id, year of COALESCE(birth_date, breed_date + 30 days),
    litter_number).

    Three deliberate differences from the migration, all because the seed writes
    into a live dev database instead of backfilling a legacy dump:
      * only rows with litter_number IS NULL are planned — a litter numbered by
        birth registration is never renumbered, and its number stays reserved;
      * a number already taken in the herd/year falls through to the next free
        one instead of being cleared to NULL (the migration's dedupe pass).
        Several fixtures are founders that share a litter prefix without sharing
        a breeding, and NULL there is exactly the gap this function closes;
      * a mating still awaiting birth is left out — register_birth assigns (and
        overwrites) the number when the birth is registered, and the roster
        helpers need a birth_date anyway, so a number there would only occupy a
        slot in the herd/year space.
    """
    taken = defaultdict(set)
    pending = defaultdict(list)
    for litter in litters:
        bucket = _litter_bucket(litter)
        if bucket is None:
            continue  # no date at all — outside every index bucket
        if litter.litter_number is not None:
            taken[bucket].add(litter.litter_number)
        elif litter.birth_date is not None:
            pending[bucket].append(litter)

    plan = {}
    for bucket, bucket_litters in pending.items():
        herd_identifier, year = bucket
        used = taken[bucket]
        unnumbered = []
        for litter in sorted(bucket_litters, key=lambda entry: (entry.birth_date, entry.breeding_id)):
            minted = _litter_number_from_offspring(litter.offspring_numbers, herd_identifier, year)
            if minted is None or minted in used:
                unnumbered.append(litter)
                continue
            used.add(minted)
            plan[litter.breeding_id] = minted
        candidate = 1
        for litter in unnumbered:
            while candidate in used:
                candidate += 1
            used.add(candidate)
            plan[litter.breeding_id] = candidate
    return plan


def _assign_litter_numbers(only=None):
    """Assign litter numbers, optionally only to the given breeding IDs. Returns how many were numbered.

    Seeded Breeding rows are inserted straight into an already-migrated
    database, so they miss both real assignment paths (register_birth and
    migrate_21_to_22) and provisional_number() then returns None for every kit
    added to them. The decision logic lives in _plan_litter_numbers; this reads
    the rows, hands it plain data and saves the plan.
    """
    breedings = {breeding.id: breeding for breeding in Breeding.select(Breeding, Herd).join(Herd)}
    offspring = defaultdict(list)
    for individual in Individual.select(Individual.number, Individual.breeding).where(
        Individual.breeding.is_null(False)
    ):
        offspring[individual.breeding_id].append(individual.number)

    plan = _plan_litter_numbers(
        _Litter(
            breeding_id=breeding.id,
            herd=breeding.breeding_herd_id.herd,
            birth_date=breeding.birth_date,
            breed_date=breeding.breed_date,
            litter_number=breeding.litter_number,
            offspring_numbers=tuple(offspring[breeding.id]),
        )
        for breeding in breedings.values()
    )
    if only is not None:
        plan = {breeding_id: number for breeding_id, number in plan.items() if breeding_id in only}
    for breeding_id, litter_number in plan.items():
        breeding = breedings[breeding_id]
        breeding.litter_number = litter_number
        breeding.save()
    return len(plan)


# ══════════════════════════════════════════════════
# Helper functions
# ══════════════════════════════════════════════════


def _herd(genebank, herd_num, name, active, contact, email, log):
    herd, created = _get_or_create(
        Herd,
        herd=herd_num,
        genebank=genebank,
        defaults={
            "herd_name": name,
            "is_active": active,
            "name": contact or "",
            "name_privacy": "authenticated",
            "email": email or "",
            "email_privacy": "authenticated" if email else "private",
        },
    )
    log(f"Herd: {herd_num} ({name})", created)
    return herd


def _user(email, password, username, fullname, roles, log):
    existing = User.select().where(User.email == email).first()
    if existing:
        log(f"User: {username}", created=False)
        return existing
    user = da.register_user(email, password, username=username, fullname=fullname, validated=True)
    for level, target in roles:
        if level == "admin":
            user.add_role(level)
        elif target is not None:
            user.add_role(level, target)
    user.save()
    log(f"User: {username} ({', '.join(level for level, _ in roles)})")
    return user


def _breeding(herd, birth_date, breed_date, father, mother, litter_size, litter_size6w, log):
    if birth_date:
        existing = (
            Breeding.select()
            .where(
                Breeding.breeding_herd_id == herd,
                Breeding.birth_date == birth_date,
                Breeding.mother == mother,
                Breeding.father == father,
            )
            .first()
        )
        if existing:
            log(f"Breeding: {herd.herd} birth={birth_date}", created=False)
            return existing
    breeding = Breeding.create(
        breeding_herd_id=herd,
        birth_date=birth_date,
        breed_date=breed_date,
        father=father,
        mother=mother,
        litter_size=litter_size,
        litter_size6w=litter_size6w,
    )
    log(f"Breeding: {herd.herd} birth={birth_date or 'pending'}")
    return breeding


def _individual(
    number,
    name,
    sex,
    herd,
    birth_date,
    father,
    mother,
    color,
    cert,
    manager,
    log,
    breeding=None,
    death_date=None,
    death_note=None,
):
    existing = Individual.select().where(Individual.number == number).first()
    if existing:
        log(f"Individual: {number}", created=False)
        return existing

    if breeding is None:
        breeding = _breeding(herd, birth_date, None, father, mother, None, None, log)

    ind = Individual.create(
        origin_herd=herd,
        number=number,
        name=name,
        sex=sex,
        breeding=breeding,
        color=color,
        certificate=cert,
        death_date=death_date,
        death_note=death_note,
    )

    if birth_date:
        _track(ind, herd, None, manager, birth_date, "BIRTH", log)

    log(f"Individual: {number} {name or '(unnamed)'} ({sex or 'unknown'})")
    return ind


def _transfer(individual, to_herd, from_herd, manager, tracking_date, log):
    _track(individual, to_herd, from_herd, manager, tracking_date, "TRANSFER", log)
    log(f"Transfer: {individual.number} {from_herd.herd} → {to_herd.herd}")


def _track(individual, herd, from_herd, manager, tracking_date, kind, log):
    existing = (
        HerdTracking.select()
        .where(
            HerdTracking.individual == individual,
            HerdTracking.herd == herd,
            HerdTracking.herd_tracking_date == tracking_date,
            HerdTracking.kind == kind,
            ht_not_voided(),
        )
        .first()
    )
    if existing:
        return existing
    return HerdTracking.create(
        individual=individual,
        herd=herd,
        from_herd=from_herd,
        signature=manager,
        herd_tracking_date=tracking_date,
        kind=kind,
        operation_id=uuid.uuid4(),
    )


# ══════════════════════════════════════════════════
# Yearly report round (flask seed arsrapport)
# ══════════════════════════════════════════════════


def _blank_form():
    """A one-page placeholder under PRIVATE_UPLOAD_FOLDER, so "Skriv ut tom blankett" has something to open."""
    path = inbox.private_path(arsrapport.BLANK_FORM)
    if os.path.isfile(path):
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    page = Image.new("RGB", (1240, 1754), "white")
    ImageDraw.Draw(page).text((100, 100), "Tom årsblankett (testversion)", fill="black")
    page.save(path, format="PDF", title="Tom årsblankett (testversion)")


def _blanketter():
    """One-page placeholders for the downloads under Resurser (blueprints/blanketter.py)."""
    for filename in BLANKETTER.values():
        path = inbox.private_path(f"blanketter/{filename}")
        if os.path.isfile(path):
            continue
        os.makedirs(os.path.dirname(path), exist_ok=True)
        page = Image.new("RGB", (1240, 1754), "white")
        ImageDraw.Draw(page).text((100, 100), "Blankett (testversion)", fill="black")
        page.save(path, format="PDF", title="Blankett (testversion)")


# A made-up determination key in the real key's shape; the real key is in the package ops builds, never in the repo.
_TESTNYCKEL = {
    "version": "test",
    "start": "q1",
    "fragor": {
        "q1": {
            "text": "Testfråga: har kaninen en testteckning?",
            "hjalp": "Testhjälp till den första frågan.",
            "svar": [{"id": "q1-ja", "text": "Ja", "till": "q2"}, {"id": "q1-nej", "text": "Nej", "till": "q3"}],
        },
        "q2": {
            "text": "Testfråga: vilken testteckning?",
            "svar": [
                {"id": "q2-a", "text": "Testsvar A", "till": 12, "hjalp": "Testhjälp till ett svar."},
                {"id": "q2-b", "text": "Testsvar B", "till": 18},
                {"id": "q2-inget", "text": "Passar inget", "till": 99, "anteckning": "Testanteckning om färgen."},
            ],
        },
        "q3": {
            "text": "Testfråga: har kaninen viltfärg?",
            "svar": [
                {"id": "q3-ja", "text": "Ja, testviltfärg", "till": 22},
                {"id": "q3-nej", "text": "Nej, testsvart", "till": 11},
            ],
        },
    },
    "efter_numret": [{"id": "rex", "text": "Testfråga om pälsen?", "ja": "Testsvar: välj Rex vid Päls."}],
    "grupper": [
        {"id": "testljusa", "namn": "Testgrupp ljusa", "nummer": [12, 18]},
        {"id": "testvilt", "namn": "Testgrupp vilt", "nummer": [21, 22, 24, 25, 26, 27, 28]},
        {"id": "mellerud", "namn": "Testgrupp mellerud", "nummer": [100, 101], "i_guiden": False},
    ],
}

# Colours with a generated photo in the made-up atlas package; the others have none.
_TESTFOTON = {11: "#2b2b2b", 22: "#8a7a66", 31: "#e9e6df", 42: "#c79a3a", 100: "#3a3a3a"}


def _avelsrad_text():
    """A made-up breeding advice under PRIVATE_UPLOAD_FOLDER; False when a file is there already, which stays."""
    path = inbox.private_path(AVELSRAD_FIL)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    try:
        with open(path, "x", encoding="utf-8") as out:
            out.write(
                "## Påhittade testråd\n\nDet här är en testtext, inte föreningens avelsråd.\n\n"
                "- Första testrådet.\n- Andra testrådet.\n\n"
                "[Kontaktsidan](https://gotlandskaninen.se/kontakt)\n"
            )
    except FileExistsError:
        return False
    return True


def _fargatlas_paket():
    """
    A made-up colour atlas package under PRIVATE_UPLOAD_FOLDER (no atlas text, photo or photographer), so the colour
    page has something to show; False when a package folder is there already, which is left alone, complete or not.
    """
    target = os.path.dirname(inbox.private_path(MANIFEST))
    if os.path.exists(target):
        return False
    os.makedirs(os.path.dirname(target), exist_ok=True)
    # Built beside the target and renamed into place, so a seed that stops halfway leaves no package behind.
    # A folder of its own with the umask's mode (not mkdtemp's 0700, which would keep a real package from being
    # copied over it on a dev host).
    build = os.path.join(os.path.dirname(target), f".fargatlas-{uuid.uuid4().hex}")
    os.mkdir(build)
    farger = {}
    for id_, _, name, _ in ATLAS_FARGER:
        foton = []
        if id_ in _TESTFOTON:
            foto = f"{id_}-a"
            image = Image.new("RGB", (1600, 1200), _TESTFOTON[id_])
            ImageDraw.Draw(image).text((60, 60), f"Testbild {id_}", fill="#d03030", font_size=120)
            image.save(os.path.join(build, os.path.basename(FOTO_FIL["1600"].format(foto))), "JPEG")
            image.resize((480, 360)).save(os.path.join(build, os.path.basename(FOTO_FIL["480"].format(foto))), "JPEG")
            fotograf = "Test Fotograf" if id_ == 22 else None
            foton.append({"id": foto, "fotograf": fotograf, "bildtext": f"Testbild, {name.lower()}"})
        farger[str(id_)] = {
            "beskrivning": f"Påhittad testbeskrivning av {name.lower()}.",
            "skiljs_fran": f"Påhittad testtext om vad som skiljer {id_} från närliggande färger.",
            "foton": foton,
        }
    paket = {
        "version": "test",
        "grupper": {"testvilt": {"beskrivning": "Påhittad testtext om en hel grupp."}},
        "nyckel": _TESTNYCKEL,
    }
    with open(os.path.join(build, os.path.basename(MANIFEST)), "w", encoding="utf-8") as out:
        json.dump({**paket, "farger": farger}, out, ensure_ascii=False, indent=1)
    try:
        os.rename(build, target)
    except OSError:  # a package arrived meanwhile: it stays, and the build goes
        shutil.rmtree(build, ignore_errors=True)
        return False
    return True


@seed_cli.command("fargatlas")
def create_fargatlas_package():
    """
    The made-up colour atlas package alone, for the demo API (api-test) in a local stack, whose private folder is its
    own. Refused under FLASK_ENV=production, the deployed demo included: there the real package goes (ops).
    """
    if os.environ.get("FLASK_ENV") == "production":
        raise click.ClickException("refusing to put a made-up colour atlas in production.")
    click.echo("Colour atlas test package: " + ("created" if _fargatlas_paket() else "already there, left alone"))


def _member_herd(genebank, code, name, email, owner, bank, log):
    """
    The herd with a new membership (main member `email`, and `owner`'s account if given), or None when the herd
    already exists: an existing herd, and everything under it, is left alone.
    """
    if Herd.select().where(Herd.herd == code, Herd.genebank == genebank).exists():
        log(f"Herd: {code} (left alone)", created=False)
        return None
    herd = _herd(genebank, code, name, True, None, None, log)
    if Individual.select().where(Individual.number.startswith(f"{code}-")).exists():
        raise click.ClickException(f"rabbits numbered {code}- exist already; refusing to seed under them.")
    number, bank_name = bank
    membership = Membership.create(
        bank_account_type=number and "bankkonto", bank_account_number=number, bank_name=bank_name
    )
    Member.create(first_name="Test", last_name=f"Huvudmedlem {code}", email=email, membership=membership, user=owner)
    herd.membership = membership
    herd.save()
    return herd


def _rabbits(herd, manager, log, count, born, first, sexes, litter=None):
    """`count` certified rabbits of one litter (made here unless given), numbered {herd}-{YY}{first + k}."""
    litter = litter or _breeding(herd, born, None, None, None, count, count, log)
    return [
        _individual(
            f"{herd.herd}-{born:%y}{first + k}",
            f"Testkanin {first + k}",
            sexes[k % len(sexes)],
            herd,
            born,
            None,
            None,
            None,
            f"C-{herd.herd}-{first + k}",
            manager,
            log,
            breeding=litter,
        )
        for k in range(count)
    ]


@seed_cli.command("arsrapport")
@click.option("--verbose", "-v", is_flag=True, help="Print detailed output")
def create_arsrapport_seed(verbose):
    """Seed a yearly report round for the trial run (synthetic herds G9001-G9004). Run `seed create` first."""
    # The demo is a copy of real data, so it is refused as production is. (`seed create` has the same gap.)
    if os.environ.get("FLASK_ENV") == "production" or settings.service.demo_instance:
        raise click.ClickException("refusing to seed test data with public passwords in production or the demo.")
    gk = Genebank.get_or_none(Genebank.name == "Gotlandskanin")
    manager = User.get_or_none(User.email == "seed-gk-mgr@test.local")
    if gk is None or manager is None:
        raise click.ClickException("run `flask seed create` first.")
    stats = {"created": 0, "existing": 0}

    def log(msg, created=True):
        stats["created" if created else "existing"] += 1
        if verbose:
            click.echo(f"  {'✓' if created else '='} {msg}")

    with DATABASE.atomic():
        _user(
            "seed-gk-hjalp@test.local", "seed-gk-hjalp-pass", "seed-gk-hjalp", "GK Hjälpare", [("helper", gk.id)], log
        )
        owner = _user(
            "seed-gk-arsrapport@test.local", "seed-gk-arsrapport-pass", "seed-gk-arsrapport", "GK Uppfödare", [], log
        )

        # Only missing herds are created, with everything under them; an existing herd is never touched.
        # G9001: 14 rabbits in three litters. Report list for 2025: 12 att_valja, one dead (August 2025), one
        # moved to G9002 on 2026-01-10 (via_flytt).
        g1 = _member_herd(gk, "G9001", "Årsrapport Testbesättning", "g9001@example.invalid", owner, (None, None), log)
        g2 = _member_herd(
            gk, "G9002", "Pappersbesättning", "g9002@example.invalid", None, ("1234-123456712", "Testbanken"), log
        )
        _member_herd(gk, "G9003", "Utan e-post", None, None, (None, None), log)
        g4 = _member_herd(gk, "G9004", "Stora besättningen", "g9004@example.invalid", None, (None, None), log)

        if g1:
            a = _rabbits(g1, manager, log, 4, date(2023, 5, 1), 11, ("female", "male"))
            b = _rabbits(g1, manager, log, 5, date(2024, 5, 1), 15, ("female", "male"))
            litter = _breeding(g1, date(2025, 5, 2), date(2025, 4, 1), a[1], a[0], 6, 5, log)  # 6 born, 5 alive
            _rabbits(g1, manager, log, 5, date(2025, 5, 2), 20, ("female", "male"), litter)
            Individual.update(castration_date=date(2024, 6, 1)).where(Individual.id == a[3].id).execute()  # a male
            Individual.update(death_date=date(2025, 8, 15), death_note="Sjuk").where(Individual.id == b[3].id).execute()
            for rabbit in a + b:
                _track(rabbit, g1, None, manager, date(2024, 12, 31), "ATTESTATION", log)
            if g2:  # a row in G9002 only when G9002 is new too
                _transfer(b[2], g2, g1, manager, date(2026, 1, 10), log)

        if g2:  # 12 adults, one male, a 2025 litter, and a paper form waiting in the queue
            paper = _rabbits(g2, manager, log, 12, date(2024, 5, 1), 11, ("female",) * 11 + ("male",))
            _breeding(g2, date(2025, 5, 2), date(2025, 4, 1), paper[-1], paper[0], 5, 4, log)
            _paper_form(g2, manager, log)

        if g4:  # the largest herd's size, none needing a weight; the owner is a legacy role (one Member per user)
            owner.add_role("owner", g4.id)
            _rabbits(g4, manager, log, 183, date(2025, 4, 1), 100, ("female", "male"))

        _user_types(log)

        today = arsrapport.today()
        _get_or_create(
            YearlyReportRound,
            report_year=2025,
            defaults={
                "start_date": date(2025, 12, 31),
                "deadline": today + timedelta(days=30),
                "end_date": today + timedelta(days=60),
                "created_by": manager,
            },
        )
        _blank_form()
        _blanketter()
        # shortcut: the seed's herds by prefix, a list if another seed takes these prefixes
        seed_litters = (
            Breeding.select(Breeding.id)
            .join(Herd)
            .where(
                Herd.herd.startswith("G900") | Herd.herd.startswith("M9"),
                Breeding.id.in_(Individual.select(Individual.breeding)),
            )
        )
        _assign_litter_numbers(only={litter.id for litter in seed_litters})

    click.echo(f"\nSeed complete: {stats['created']} created, {stats['existing']} existing.")
    click.echo("\nTest users:")
    click.echo("  seed-gk-mgr@test.local / seed-gk-pass (activates the round)")
    click.echo("  seed-gk-arsrapport@test.local / seed-gk-arsrapport-pass (owns G9001 and G9004)")
    click.echo("  seed-gk-hjalp@test.local / seed-gk-hjalp-pass (genebank helper, enters G9002's paper form)")
    click.echo("  seed-mk-uppfodare@test.local / seed-mk-uppfodare-pass (owns M9001-M9004, M9006, M9007, M9101)")
    click.echo("  seed-mk-hjalp@test.local / seed-mk-hjalp-pass (genebank helper, M9005, M9006 and M9102 on paper)")


@seed_cli.command("arsrapport-lankar")
def create_arsrapport_links():
    """Print the personal report links of M9201, M9202 and M9203 as JSON {"herd": "/rapport#<token>"}."""
    if os.environ.get("FLASK_ENV") == "production" or settings.service.demo_instance:
        raise click.ClickException("refusing to seed test data with public passwords in production or the demo.")
    round_ = YearlyReportRound.get_or_none(YearlyReportRound.report_year == 2025)
    if round_ is None:
        raise click.ClickException("run `flask seed arsrapport` first.")
    links = {}
    for code in ("M9201", "M9202", "M9203"):
        herd = Herd.get_or_none(Herd.herd == code)
        member = report_code.invitation_recipient(herd) if herd else None
        if member is None:
            raise click.ClickException(f"{code} has no main member to issue a link to; run `flask seed arsrapport`.")
        access = report_code.issue_code(herd, round_, member, now=arsrapport.now())
        links[code] = f"/rapport#{link_token('rapport', access.id)}"
    click.echo(json.dumps(links))


def _paper_form(herd, manager, log):
    """A synthetic scanned yearly form for `herd`, waiting in the genebank's inbox."""
    image = Image.new("RGB", (1200, 1600), (235, 240, 225))
    ImageDraw.Draw(image).text((100, 100), f"Syntetisk årsblankett {herd.herd}", fill=(20, 20, 30))
    path, sha256 = inbox.store_jpeg(image, "original")
    _, documents = inbox.create_upload(manager, herd, None, [(path, sha256, inbox.measure(image))])
    InboxDocument.update(doc_type="arsblankett").where(InboxDocument.id == documents[0].id).execute()
    log(f"Inbox item: arsblankett for {herd.herd}")


def _user_types(log):
    """
    Mellerud herds for the user-type e2e tests (e2e/arsrapport-typer.spec.ts), apart from the G round so the two
    files can run in parallel. Sizes follow old prod's 2025 year-end (2026-11-15): median herd 6 rabbits, 5 of them
    adults; 90th percentile 30. M9101 and M9102 are identical, one reported in Stamboken and one on paper.
    """
    mk = Genebank.get(Genebank.name == "Mellerudskanin")
    manager = User.get(User.email == "seed-mk-mgr@test.local")
    _user("seed-mk-hjalp@test.local", "seed-mk-hjalp-pass", "seed-mk-hjalp", "MK Hjälpare", [("helper", mk.id)], log)
    owner = _user(
        "seed-mk-uppfodare@test.local", "seed-mk-uppfodare-pass", "seed-mk-uppfodare", "MK Uppfödare", [], log
    )

    def kits(herd, adults, count, first):  # a 2025 litter of the herd's own: mother a female, father a male
        litter = _breeding(herd, date(2025, 5, 2), date(2025, 4, 1), adults[1], adults[0], count, count, log)
        _rabbits(herd, manager, log, count, date(2025, 5, 2), first, ("female", "male"), litter)

    def median(herd):  # 5 adults born 2024 and one 2025 kit
        kits(herd, _rabbits(herd, manager, log, 5, date(2024, 5, 1), 11, ("female", "male")), 1, 20)

    def large(herd):  # 24 adults and 6 kits; the certificate number is unique per herd, hence 11, 31, 51
        _rabbits(herd, manager, log, 12, date(2023, 5, 1), 11, ("female", "male"))
        adults = _rabbits(herd, manager, log, 12, date(2024, 5, 1), 31, ("female", "male"))
        adults[1].name = "Exempelbackagårdens Lilla Midsommarstjärna"  # a long farm name, to be seen whole (#536)
        adults[1].save()
        kits(herd, adults, 6, 51)

    def ending(herd):
        _rabbits(herd, manager, log, 3, date(2023, 5, 1), 11, ("female", "male"))

    def pair(herd):  # the only male and the only female: a death or sale at the year-end decides the support
        _rabbits(herd, manager, log, 2, date(2024, 5, 1), 11, ("male", "female"))

    # code, name, phone, owned by seed-mk-uppfodare, paper forms in the inbox, rabbits. M9006 sent two forms.
    herds = [
        ("M9001", "Typ A median", None, True, 0, median),
        ("M9002", "Typ B ovan", "0700000002", True, 0, median),
        ("M9003", "Typ C stor", None, True, 0, large),
        ("M9004", "Typ D avslutar", None, True, 0, ending),
        ("M9005", "Typ E papper", "0700000005", False, 1, median),
        ("M9006", "Typ F dubbel", None, True, 2, median),
        ("M9007", "Typ G årsskiftet", None, True, 0, pair),
        ("M9101", "Paritet digital", None, True, 0, median),
        ("M9102", "Paritet papper", None, False, 1, median),
        # Only e2e/arsrapport-lank.spec.ts uses these (the personal links), so it never collides with the Typ tests.
        ("M9201", "Länk A", None, False, 0, median),
        ("M9202", "Länk B", None, False, 0, median),
        ("M9203", "Länk C", None, False, 0, median),
    ]
    for code, name, phone, owned, forms, rabbits in herds:
        account = owner if code == "M9001" else None  # one Member per user; the other herds get the owner role
        herd = _member_herd(mk, code, name, f"{code.lower()}@example.invalid", account, (None, None), log)
        if herd is None:
            continue
        if owned and account is None:
            owner.add_role("owner", herd.id)
        if phone:
            Member.update(phone=phone).where(Member.membership == herd.membership).execute()
        rabbits(herd)
        for _ in range(forms):
            _paper_form(herd, manager, log)
