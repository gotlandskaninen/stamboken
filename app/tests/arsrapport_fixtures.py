"""Shared setup for the yearly report's tests: a round, certified rabbits, a main member, the clock and bodies.

Synthetic herds, rabbits and addresses only.

isort:skip_file
"""

import json
import uuid
from datetime import date, datetime, time, timedelta
from unittest import mock

import utils.arsrapport as arsrapport
import utils.database as db
import utils.report_code as report_code
import utils.sale_proposal as sale_proposal
import utils.settings as settings
from herdbook import APP
from utils.individual_commands import RecordAttestation, RecordDeath, SetMeasurements, TransferIndividual, execute
from utils.report_code import CodeActor

from tests.ht_helpers import ht_row
from tests.inbox_fixtures import InboxTest

GENEBANKS = ("Gotlandskanin", "Mellerudskanin")  # the real names of DatabaseTest's "Gotland" and "Mellerud"


def _entry(ind, val, **fields):
    return str(ind.id), {"val": val, "vikt": None, "ej_vagd": None, "hull": None, "dod": None, "sald": None, **fields}


class ArsrapportTest(InboxTest):
    def setUp(self):
        super().setUp()
        self.gotland, self.mellerud = self.genebanks
        self._number = 0

    def round(self, year=2025, activate=("Gotlandskanin",)):
        """
        The year's round with the default dates, activated by the admin for the genebanks named. The rows are
        written as arsrapport.activate writes them, but without its #264 check, so a test can hold two rounds.
        """
        round_ = db.YearlyReportRound.create(report_year=year, created_by=self.admin, **arsrapport.default_dates(year))
        for name in activate:
            db.YearlyReportRoundGenebank.create(
                round=round_,
                genebank=self.genebanks[GENEBANKS.index(name)],
                activated_by=self.admin,
                activated_at=arsrapport.now(),
                send_at=round_.start_date,
            )
        return round_

    def rabbits(self, herd, n, born=date(2024, 5, 1), sexes=("female", "male"), registered=None):
        """
        `n` certified rabbits of one litter born in `herd`, `sexes` in turn; birth rows make `herd` their holder. The
        rows are written `registered` (a datetime), else now: a birth row written since the year before counts as a
        life sign (#371).
        """
        litter = db.Breeding.create(
            breeding_herd_id=herd, breed_date=born - timedelta(days=31), birth_date=born, litter_size=n, litter_size6w=n
        )
        rabbits = []
        for k in range(n):
            self._number += 1
            number = f"{herd.herd}-{born:%y}{self._number:03d}"
            rabbit = db.Individual.create(
                origin_herd=herd, breeding=litter, number=number, sex=sexes[k % len(sexes)], certificate=f"C-{number}"
            )
            written = {"created_at": registered} if registered else {}
            ht_row("BIRTH", herd=herd, individual=rabbit, herd_tracking_date=born, **written)
            rabbits.append(rabbit)
        return rabbits

    def ej_angiven_case(self, herd):
        """
        Case 8, from Task 9 and reused by the status view (U12): twelve adult rabbits in `herd`, the last the only
        male, and a 2025 litter of the first and the male. Returns (the rabbits, the three a form leaves out).
        """
        rabbits = self.rabbits(herd, 12, sexes=("female",) * 11 + ("male",))
        db.Breeding.create(
            breeding_herd_id=herd,
            mother=rabbits[0],
            father=rabbits[-1],
            breed_date=date(2025, 4, 1),
            birth_date=date(2025, 5, 2),
            litter_size=5,
            litter_size6w=4,
        )
        return rabbits, [rabbits[0], rabbits[1], rabbits[-1]]

    def main_member(self, herd, email="g1@example.invalid"):
        """A membership owning `herd`, and its main member; set the member's `user` to make that account the owner."""
        membership = db.Membership.create()
        db.Herd.update(membership=membership).where(db.Herd.id == herd.id).execute()
        herd.membership = membership
        return db.Member.create(
            first_name="Test", last_name="Huvudmedlem", email=email, membership=membership, role="huvudmedlem"
        )

    def link_submit(self, herd, body, year=2025):
        """The report link's Skicka for `herd`, by its main member's code."""
        member = db.Member.get(db.Member.membership == herd.membership_id, db.Member.role == "huvudmedlem")
        round_ = db.YearlyReportRound.get(db.YearlyReportRound.report_year == year)
        with APP.app_context(), mock.patch.multiple(settings.mail, link_secret="test-link-secret", link_hosts=[]):
            code = report_code.issue_code(herd, round_, member, now=arsrapport.now())
            access = arsrapport.code_access(herd, round_, [code.id])
            sub = arsrapport.parse_submission(body, paper=False)
            return arsrapport.submit(herd, round_, access, CodeActor(code), sub)

    def old_link_sales(self):
        """
        For the rest of the test the link's Skicka makes a proposal of each sale, as before #897: for the
        proposals that were waiting then, which are still approved, rejected and taken back.
        """
        write, follow, sold = arsrapport._write, arsrapport._follow_proposals, []

        def without_sale(user, rabbit, effects, herd, report, transfer, grant, last):
            if grant.code is not None and any(e.kind == "transfer" for e in effects):
                sold.append((rabbit, transfer))
                effects = [e for e in effects if e.kind != "transfer"]
            return write(user, rabbit, effects, herd, report, transfer, grant, last)

        def propose(report, submission):
            while sold:
                rabbit, transfer = sold.pop(0)
                outside = transfer.herd in db.OUTSIDE_GENEBANK_HERDS
                sale_proposal.propose(
                    report,
                    submission,
                    db.Individual(id=rabbit),
                    to_herd=None if outside else db.Herd.get(db.Herd.herd == transfer.herd),
                    buyer=transfer.buyer,
                    sale_date=date.fromisoformat(transfer.date),
                    buyer_removed=transfer.buyer_removed,
                    locks_held=True,
                )
            follow(report, submission)

        patcher = mock.patch.multiple(arsrapport, _write=without_sale, _follow_proposals=propose)
        self.enterContext(patcher)

    def at(self, when):
        """Sets utils.arsrapport.now to `when`; a date means noon that day in Stockholm."""
        if not isinstance(when, datetime):
            when = datetime.combine(when, time(12), arsrapport.STOCKHOLM)
        patcher = mock.patch.object(arsrapport, "now", return_value=when)
        patcher.start()
        self.addCleanup(patcher.stop)

    @staticmethod
    def kvar(ind, vikt=None, hull=None, ej_vagd=None):
        return _entry(ind, "kvar", vikt=vikt, hull=hull, ej_vagd=ej_vagd)

    @staticmethod
    def ej_angiven(ind):
        return _entry(ind, "ej_angiven")

    @staticmethod
    def dod(ind, ar, manad, dag=None, slaktad=False):
        return _entry(ind, "dod", dod={"ar": ar, "manad": manad, "dag": dag, "slaktad": slaktad, "anteckning": None})

    @staticmethod
    def sald(ind, till, ar, manad, dag=None, kopare=None):
        return _entry(ind, "sald", sald={"till": till, "ar": ar, "manad": manad, "dag": dag, "kopare": kopare})

    @staticmethod
    def body(*entries, **report_fields):
        """A logged-in submission body with the rabbits of `entries` (kvar, dod, sald); `report_fields` override."""
        return {
            "submission_key": str(uuid.uuid4()),
            "revision": None,
            "reason": None,
            "rabbits": dict(entries),
            "ending_genbank": False,
            "membership_after_end": None,
            "health": "inga",
            "diseases": {},
            "defects": [],
            "message": "",
            **report_fields,
        }

    def api(self, method, path, **json):
        """`method` on /api/v2/arsrapport`path`, with `json` as the body."""
        return self.client.open(f"/api/v2/arsrapport{path}", method=method, json=json)

    def reported(self, herd, *entries, source="login", year=2025, **report_fields):
        """
        A submitted report for `herd` whose one submission wrote the entries' effects through execute, as the admin,
        with Task 7's operation_ids and added_measurements; built by hand until submit exists.
        """
        admin = db.User.get_by_id(self.admin.id)
        body = self.body(*entries, **report_fields)
        sub = arsrapport.parse_submission(body, paper=False)
        rows = {row["id"]: row for row in arsrapport.report_list(herd, year)}
        report = db.YearlyHerdReport.create(
            herd=herd,
            round=arsrapport.get_round(year),
            report_date=arsrapport.today(),
            data=json.dumps(sub.report),
            status="submitted",
            source=source,
            revision=1,
            received_at=arsrapport.now(),
        )
        last, start = date(year, 12, 31), db.IndividualCommand.select(db.fn.MAX(db.IndividualCommand.id)).scalar()
        added = []
        for rabbit, entry in sub.rabbits.items():
            effects = arsrapport.wanted(entry, rows[rabbit], None, herd, year, arsrapport.today())
            for effect in sorted(effects, key=lambda e: arsrapport.order(e, last)):
                command = self._command(effect, rabbit, herd, report, entry)
                execute(admin, rabbit, lambda ctx, command=command: [command])
                if effect.kind in ("weight", "bodyfat"):
                    model = db.Weight if effect.kind == "weight" else db.Bodyfat
                    # the newest row: weight is a real column, so 2.8 does not match it exactly (D17)
                    row = model.filter(individual=rabbit).order_by(model.id.desc()).first()
                    added.append(
                        {
                            "individual_id": rabbit,
                            "kind": effect.kind,
                            "id": row.id,
                            "date": effect.date.isoformat(),
                            "value": effect.value[0],
                        }
                    )
        commands = db.IndividualCommand.select(db.IndividualCommand.operation_id).where(
            db.IndividualCommand.id > (start or 0)
        )
        db.YearlyReportSubmission.create(
            report=report,
            submission_key=sub.key or uuid.uuid4(),
            created_at=arsrapport.now(),
            source=source,
            user=admin,
            operation_ids=[str(op) for (op,) in commands.tuples()],
            added_measurements=added,
            data=arsrapport.stored_body(body),
            request_hash="test",
        )
        return report

    @staticmethod
    def _command(effect, rabbit, herd, report, entry):
        when = effect.date.isoformat()
        if effect.kind == "attest":
            return RecordAttestation(herd.herd, when, report=report.id)
        if effect.kind == "death":
            return RecordDeath({"death_date": when, "butchered": effect.value[1], "death_note": effect.value[2]})
        if effect.kind == "transfer":
            return TransferIndividual(effect.value[0], when, buyer=entry.sald["kopare"])
        if effect.kind == "weight":
            stored = [
                {"weight": w.weight, "date": w.weight_date.isoformat()} for w in db.Weight.filter(individual=rabbit)
            ]
            return SetMeasurements(weights=[*stored, {"weight": effect.value[0], "date": when}])
        stored = [
            {"bodyfat": b.bodyfat, "date": b.bodyfat_date.isoformat()} for b in db.Bodyfat.filter(individual=rabbit)
        ]
        return SetMeasurements(bodyfat=[*stored, {"bodyfat": effect.value[0], "date": when}])


# #756: what a sender may write off a certificate, per case: (sent, kept)
EVERYTHING = {
    **{key: "1" for key in ("genbanksnr", "intygsnummer", "fodelsedatum", "kon", "namn", "farg")},
    "ogonfarg": "Brun",
    "klofarg": "Mörk",
    "bukfarg": "Vit",
    "fodda_i_kullen": "5",
    "levande_efter_6_veckor": "4",
    **{who: {"genbanksnr": "G9002-2401"} for who in ("far", "mor", "farfar", "farmor", "morfar", "mormor")},
    "anteckning": "Farfar står fel.",
}
TRANSCRIPTIONS = {
    "none": (None, None),
    "part": ({"namn": "Lotta", "bukfarg": "Vit"}, {"namn": "Lotta", "bukfarg": "Vit"}),
    "all": (EVERYTHING, EVERYTHING),
    "one bad field": ({"namn": "x" * 61, "klofarg": 5, "ogonfarg": "Brun", "far": "Olle"}, {"ogonfarg": "Brun"}),
    "not an object": ("Lotta", None),
    "one bad field of an ancestor": (
        {"far": {"genbanksnr": "G9002-2401", "namn": 5}},
        {"far": {"genbanksnr": "G9002-2401"}},
    ),
}


def as_stored(kept):
    """`kept` as the document holds it: G9002-2401 is not in the register, which the sender was told (#786)."""
    said = {who: "saknas" for who in ("far", "mor", "farfar", "farmor", "morfar", "mormor") if who in (kept or {})}
    return {**kept, "svar": said} if said else kept
