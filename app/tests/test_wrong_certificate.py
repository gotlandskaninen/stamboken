"""
#870: what happens to a rabbit whose paper certificate is wrong, one test for each way (row) and state (column) of
styrning/870-inventering.md. Every cell goes the way a person does: the route, or the command behind it.

isort:skip_file
"""

import ast
import io
from datetime import timedelta
from pathlib import Path
from unittest import mock

import utils.database as db
import utils.inbox as inbox
import utils.inbox_gmail as inbox_gmail
import utils.inbox_purge as inbox_purge
import utils.matrikel as matrikel
import utils.sale_request as sale_request
import utils.wrong_certificate as wrong_certificate
from utils.individual_number_v2 import RosterActionError, number_check
from utils.registration_undo import correct_registration, registration_status

from tests.database_test import IsolatedSchemaTest, rewind_migrations
from tests.ht_helpers import ht_row
from tests.inbox_fixtures import encoded, photo
from tests.test_inbox_reconcile import TYPED
from tests.test_inbox_skiljer import KEPT, NewRabbitCase

PAPER = TYPED["paper_certificate"]  # the number on the wrong certificate
OWN = "620700"  # the certificate the rabbit had before
OTHER = "620802"
MASK = {"rotation": 0, "mask_rects": [{"x": 0, "y": 0.5, "w": 1, "h": 0.5}]}


class Table(NewRabbitCase):
    """
    The states: "vantar" (the wrong photo waits in its case), "avfardat" (dismissed), "stangt" (its case is closed),
    "gallrat" (dismissed, and the original purged), "sald" (the rabbit is sold as well), "overlaten" (sold through the
    saved photo), "angrad" (the registration is undone). With "hade_" the rabbit had a certificate already, "samma_"
    one with the number of the wrong paper.
    """

    def setUp(self):
        super().setUp()
        self.breeder = self.user("uppf", ("owner", self.h["G9001"].id))
        db.User.update(v2_prod_access=True, fullname="Upp Födare").where(db.User.id == self.breeder.id).execute()

    # The states

    def arrange(self, state, before=lambda rabbit: None):
        """`before(rabbit)` runs once a rabbit with a certificate is registered, and none is wrong."""
        first, _, when = state.rpartition("_")
        if first:
            own = {"hade": OWN, "samma": PAPER}[first]
            _, _, path = self.other_case()
            right = {**self.body, "paper_certificate": own, "compared": self.compared, "registry_kept": KEPT}
            self.ok(self.post(f"{path}/spara", **right))
            self.ok(self.masks(path))
            before(self.born())
            self.ok(self.post(f"{self.path}/spara", **self.paper_of(self.born()), **self.wrong()))
        elif when == "sald":
            self.ok(self.post(f"{self.path}/spara", **self.body, **self.answers(), **self.SALE))
        else:
            self.register_without()
        rabbit = self.born()
        if when in ("avfardat", "gallrat"):
            self.dismiss()
        if when in ("stangt", "gallrat"):
            self.state("skrap")
        if when == "gallrat":
            inbox_purge.purge_originals(inbox.now() + timedelta(days=2000))
            self.assertIsNone(db.InboxDocument.get_by_id(self.document.id).original_path)
        if when == "overlaten":
            moved = {"individual": rabbit.number, "herd": "G1", "date": "2025-08-01"}
            self.ok(self.post(f"{self.path}/overlat", **moved))
        if when == "angrad":
            undo = {"individual_id": rabbit.id, "number": rabbit.number, "reason": "Fel far"}
            with mock.patch("os.path.isfile", return_value=True):
                self.ok(self.post(f"{self.path}/angra", **undo))
        return self.born()

    def holders(self, **herds):
        people = {}
        for herd, name in herds.items():
            membership = db.Membership.create(member_number=900 + len(people))
            db.Herd.update(membership=membership).where(db.Herd.herd == herd).execute()
            person = {"email": f"{herd.lower()}@example.com", "role": "huvudmedlem", "membership": membership}
            people[herd] = db.Member.create(first_name=name, last_name="Test", **person)
        return people

    def ok(self, resp):
        self.assertIn(resp.status_code, (200, 201), resp.get_json())
        return resp.get_json()

    def wrong(self):
        """What the handler says of the wrong certificate, without what paper_of says too."""
        return {"registry_kept": KEPT, "paper_wrong": ["farfar"], "compared": self.answers()["compared"]}

    def paper_of(self, rabbit):
        return {k: v for k, v in super().paper_of(rabbit).items() if k != "compared"}

    def right(self, rabbit, **extra):
        return {**self.paper_of(rabbit), "compared": {"farfar": TYPED["farfar"]}, **extra}

    def state(self, to):
        self.ok(self.client.post(f"/api/v2/inkorg/{self.queue_item.id}/lage", json={"state": to}))

    def reopen(self):
        """The wrong photo waits in its case again, as its handler or genbanksansvarig makes it."""
        if db.InboxItem.get_by_id(self.queue_item.id).state in inbox.CLOSED_STATES:
            self.state("tagen")
        if db.InboxDocument.get_by_id(self.document.id).done_at:
            self.dismiss(False)

    def by_hand(self, rabbit, number):
        """The rabbit's page, and the old app: (status, the rabbit's certificate then)."""
        body = {"certificate": number, "paper_number": rabbit.number}
        resp = self.client.patch(f"/api/individual/{rabbit.number}", json=body)
        self.assertIn(resp.status_code, (200, 400, 409), resp.get_data(as_text=True))
        return "sparas" if resp.status_code == 200 else "nekas", db.Individual.get_by_id(rabbit.id).certificate

    def saves(self, path, rabbit, **extra):
        resp = self.post(f"{path}/spara", **self.right(rabbit, **extra))
        self.assertIn(resp.status_code, (200, 409), resp.get_json())
        return "sparas" if resp.status_code == 200 else "nekas"

    def other_rabbit(self):
        return self.r["G9001-2212"]

    # The ways: each answers with what the table says of it

    def rattat(self, rabbit):
        """1. The corrected certificate, with the same number, in a case of its own."""
        _, _, path = self.other_case()
        herd = rabbit.current_herd
        said = self.saves(path, rabbit), self.born().certificate, self.warning(self.born())
        self.assertEqual(self.born().current_herd, herd)
        return said

    def rattat_efter_annan(self, rabbit):
        """1, when someone has tried to put its number on another rabbit."""
        self.by_hand(self.other_rabbit(), PAPER)
        return self.rattat(rabbit)

    def annat_papper(self, rabbit):
        """2. A certificate with another number."""
        _, _, path = self.other_case()
        return self.saves(path, rabbit, paper_certificate=OTHER), self.born().certificate

    def eget_papper(self, rabbit):
        """2, but the certificate is the one the rabbit had before."""
        _, _, path = self.other_case()
        return self.saves(path, rabbit, paper_certificate=OWN), self.born().certificate, self.warning(rabbit)

    def omsparat(self, rabbit):
        """3. The number was misread: the first photo is saved again with the right one, which is then the one."""
        self.reopen()
        seen = {"seen_wrong": self.shown()["paper_waits"]["event"]}
        self.ok(
            self.post(
                f"{self.path}/spara", **self.paper_of(rabbit) | {"paper_certificate": OTHER}, **self.wrong(), **seen
            )
        )
        _, _, path = self.other_case()
        return [self.saves(path, rabbit, paper_certificate=number) for number in (PAPER, "620999", OTHER)]

    def omsparat_efter_annan(self, rabbit):
        """3, with the number as it was, when someone has tried to put it on another rabbit."""
        self.by_hand(self.other_rabbit(), PAPER)
        self.reopen()
        seen = {"seen_wrong": self.shown()["paper_waits"]["event"]}
        return self.post(f"{self.path}/spara", **self.paper_of(rabbit), **self.wrong(), **seen).status_code

    def annat_for_hand(self, rabbit):
        """4. Another number typed by hand."""
        return self.by_hand(rabbit, "620999")

    def pappersnumret_for_hand(self, rabbit):
        """4b. The number on the paper typed by hand, without a photo."""
        return self.by_hand(rabbit, PAPER)

    def tomt_for_hand(self, rabbit):
        """The number is taken away by hand, and the one it had is put back."""
        return self.by_hand(rabbit, ""), self.by_hand(rabbit, OWN)

    def annan_kanin(self, rabbit):
        """5. Another rabbit gets the number: by hand, from the queue, and as a new rabbit from the queue."""
        other = self.other_rabbit()
        said = [self.by_hand(other, f" {PAPER} ")[0]]
        db.Individual.update(certificate="C-1").where(db.Individual.id == other.id).execute()
        _, _, path = self.other_case()
        paper = {"individual": other.number, "paper_number": other.number, "compared_rabbit": other.id}
        paper = {"action": "pappersintyg", "paper_certificate": PAPER, **paper}
        resp = self.post(f"{path}/spara", **paper)
        said.append("sparas" if resp.status_code == 200 else "nekas")
        self.assertTrue(said[-1] == "sparas" or "ntyg" in resp.get_json()["detail"], resp.get_json())
        db.Individual.update(certificate="C-1").where(db.Individual.id == other.id).execute()
        _, _, path = self.other_case()
        number = "G9001-2512" if rabbit else TYPED["paper_number"]
        new = {**self.body, "paper_number": number, "compared": self.compared, "registry_kept": KEPT}
        resp = self.post(f"{path}/spara", **new)
        said.append("sparas" if resp.status_code == 201 else "nekas")
        held = [c for c in resp.get_json().get("conflicts", ()) if c["paper"] == PAPER and c.get("to_correct")]
        self.assertEqual(bool(held), rabbit is not None, resp.get_json())
        return said

    def ratta_registreringen(self, rabbit, number="620999"):
        """6. Rätta registreringen, with another number: from the rabbit's page."""
        status = registration_status(self.manager, rabbit)
        values = {**status["values"], "certificate_type": "paper", "paper_certificate": number}
        try:
            with db.DATABASE.atomic():
                correct_registration(self.manager, rabbit.id, values, shown=status["values"], reason="Fel nummer")
        except RosterActionError as refused:
            self.assertEqual(refused.status, 409, refused.detail)
            return "nekas", status["can_correct"]
        return "sparas", status["can_correct"]

    def ratta_med_eget(self, rabbit):
        """6, with the certificate the rabbit has."""
        return self.ratta_registreringen(rabbit, OWN)

    def kaninens_sida(self, rabbit):
        """7. Ladda upp intyg on the rabbit's page, by its breeder."""
        self.login("uppf")
        body = {"file": (io.BytesIO(encoded(photo())), "intyg.jpg"), "individual_id": rabbit.id, "attested": "true"}
        path = f"/api/v2/individual/{rabbit.number}/intygsfoto"
        resp = self.client.post(path, data=body, content_type="multipart/form-data")
        self.login("man")
        self.assertIn(resp.status_code, (201, 409), resp.get_json())
        return "sparas" if resp.status_code == 201 else "nekas"

    def kaninens_sida_till_markt(self, rabbit):
        """7 and then 10: the photo is compared as any other, and only then is the certificate corrected."""
        before = self.warning(rabbit)
        if self.kaninens_sida(rabbit) == "nekas":
            return "nekas"
        self.assertEqual(self.warning(rabbit), before)
        self.assertEqual(self.kaninens_sida(rabbit), "nekas")  # the first one waits
        document = db.InboxDocument.select().order_by(db.InboxDocument.id.desc()).get()
        path = f"/{document.item_id}/dokument/{document.id}"
        self.assertEqual((document.individual_id, document.item.kind, document.item.ref_type), (None, "upload", None))
        inbox.take(document.item, self.manager, over=False)
        self.assertEqual(self.post(f"{path}/kontrollerad", outcome="stammer").status_code, 409)
        self.assertEqual(self.masks(path).status_code, 409)
        unanswered = self.post(f"{path}/spara", **self.right(rabbit, compared={}))
        self.assertEqual(unanswered.status_code, 400, unanswered.get_json())  # farfar was wrong
        self.assertEqual((self.saves(path, rabbit), self.warning(rabbit)), ("sparas", "kontrolleras"))
        self.ok(self.masks(path))
        return self.badge()

    def eget_papper_sedan_for_hand(self, rabbit):
        """2 and then 4b: a photo of the certificate it had says nothing of the other paper."""
        self.assertEqual(self.eget_papper(rabbit)[0], "sparas")
        return self.by_hand(rabbit, PAPER)

    def avfardat_och_omsparat(self, rabbit):
        """3, by the buttons of the case: dismissed says so, sold or not, so that it can be taken back."""
        self.dismiss()
        if db.InboxItem.get_by_id(self.queue_item.id).state == "klar":  # sold: nothing more was left in the case
            self.state("tagen")
        self.assertEqual(self.shown()["status"], "avfardad")
        if rabbit.current_herd == rabbit.origin_herd:  # one sold has no registration to correct or undo
            self.assertIs(self.shown()["registration"]["can_correct"], False)
        return self.omsparat(rabbit)

    def omsparat_som_ratt(self, rabbit):
        """3, when Stamboken was wrong and the number misread too: the number read first is nobody's any more."""
        self.reopen()
        seen = {"seen_wrong": self.shown()["paper_waits"]["event"]}
        db.Breeding.update(father=self.r["G9004-2011"]).where(db.Breeding.id == self.father.breeding_id).execute()
        right = {**self.right(rabbit, **seen), "compared": {"farfar": "G9004-2011"}, "paper_certificate": OTHER}
        self.ok(self.post(f"{self.path}/spara", **right))
        _, _, path = self.other_case()
        again = {**self.right(rabbit), "compared": {"farfar": "G9004-2011"}, "paper_certificate": OTHER}
        self.ok(self.post(f"{path}/spara", **again))
        return self.by_hand(rabbit, PAPER), self.by_hand(self.other_rabbit(), PAPER)[0]

    def gallrat_som_ratt(self, rabbit):
        """15 and then 3: no one can see that a photo whose original is purged is right."""
        self.reopen()
        seen = {"seen_wrong": self.shown()["paper_waits"]["event"]}
        db.Breeding.update(father=self.r["G9004-2011"]).where(db.Breeding.id == self.father.breeding_id).execute()
        right = {**self.right(rabbit, **seen), "compared": {"farfar": "G9004-2011"}}
        resp = self.post(f"{self.path}/spara", **right)
        self.assertIn("Originalet är gallrat", resp.get_json().get("detail", ""))
        return resp.status_code, self.born().certificate

    def gallrat_nytt_foto(self, rabbit):
        """15 and then 1: the original of the next photo is erased before it is saved, in another tab."""
        _, document, path = self.other_case()
        db.InboxDocument.update(original_path=None).where(db.InboxDocument.id == document.id).execute()
        return self.saves(path, rabbit), self.born().certificate, self.warning(rabbit)

    def digitalt_och_gallrat_foto(self, rabbit):
        """14 and then 1: a digital certificate is issued, and the original erased, while the next photo is compared."""
        _, document, path = self.other_case()
        self.assertEqual(self.digitalt(rabbit), ("utfärdat", None))
        db.InboxDocument.update(original_path=None).where(db.InboxDocument.id == document.id).execute()
        return self.saves(path, rabbit), self.born().certificate, self.born().digital_certificate is not None

    def tva_fellasta(self, rabbit):
        """
        3, with the number misread on two photos, in a case each: the other is dismissed, and waits again once the first
        is saved as right. It then has the right number, and the one misread is nobody's.
        """
        item, document, path = self.other_case()
        saved = self.ok(self.post(f"{path}/spara", **self.paper_of(rabbit), **self.wrong()))
        latest = f"/api/v2/inkorg{path}"
        seen = {"seen_wrong": saved["document"]["paper_waits"]["event"]}
        self.ok(self.client.patch(latest, json={"dismissed": True, **seen}))
        self.omsparat_som_ratt(rabbit)
        self.ok(self.client.patch(latest, json={"dismissed": False}))
        [shown] = [
            d for d in self.client.get(f"/api/v2/inkorg/{item.id}").get_json()["documents"] if d["id"] == document.id
        ]
        return shown["paper_waits"]["on_paper"]["paper_certificate"], wrong_certificate.holder_of(PAPER)

    def omsparat_som_ratt_och_nytt_avfardat(self, rabbit):
        """3 and then 1 and 13: the first photo stays corrected, with its new number, when the next is dismissed."""
        self.reopen()
        seen = {"seen_wrong": self.shown()["paper_waits"]["event"]}
        self.omsparat_som_ratt(rabbit)
        document = db.InboxDocument.select().order_by(db.InboxDocument.id.desc()).get()
        latest = f"/api/v2/inkorg/{document.item_id}/dokument/{document.id}"
        self.ok(self.client.patch(latest, json={"dismissed": True}))
        self.assertNotIn("paper_waits", self.shown())
        self.assertFalse(self.shown()["paper_wrong"])
        again = self.post(f"{self.path}/spara", **self.right(rabbit, **seen, compared={"farfar": "G9004-2011"}))
        said = again.status_code, self.born().certificate, self.warning(rabbit)
        self.ok(self.masks(self.path))
        return said, self.badge()

    def brev_till_annan(self, rabbit):
        """
        11. To the buyer, from an older draft or because the handler typed that herd: refused, and no mail is queued.
        The saved photo says itself which rabbit it is.
        """
        item, document, _ = self.other_case()
        said = []
        for case, photo_id, held in (
            (self.queue_item.id, self.document.id, {"held_rabbit": rabbit.id}),
            (self.queue_item.id, self.document.id, {}),
            (item.id, document.id, {"held_rabbit": rabbit.id}),
        ):
            asked = {"herd": "G1", "text": "Rätta farfar.", "new_paper_for": photo_id, **held}
            with mock.patch.object(inbox_gmail, "enqueue_mail") as mailed:
                answer = self.post(f"/{case}/fraga-besattning", **asked).get_json()
            said.append(("rättas av uppfödaren, besättning G9001" in answer.get("detail", ""), mailed.called))
        return said

    def jamfort_fore_felet(self, rabbit):
        """10 and then R5: a comparison made before someone else found the certificate wrong ends no warning."""
        _, _, path = self.other_case()
        self.assertEqual(self.saves(path, rabbit), "sparas")
        seen = {"seen_correction": self.seen_correction(path), "matches_registry": True}
        _, _, other = self.other_case()
        self.ok(self.post(f"{other}/spara", **self.paper_of(rabbit), **self.wrong()))
        with mock.patch.object(inbox, "make_copy"):
            return self.post(f"{path}/maskning", **MASK, **seen).status_code, self.warning(rabbit)

    def asks(self, rabbit, **extra):
        """A sale asked for through the photo in a case of its own: its document."""
        item, document, _ = self.other_case()
        asked = {"document": document.id, "number": rabbit.number, "seller": "G9001", "buyer": "G1", **extra}
        if extra:
            db.InboxDocument.update(cert_format="digitalt_v2").where(db.InboxDocument.id == document.id).execute()
        self.ok(self.post(f"/{item.id}/forsaljningsbegaran", **asked, sale_date="2025-08-01"))
        self.asked = document
        return document

    def vantas_pa(self, rabbit):
        """
        Only while the case waits the rabbit is no duplicate of a sibling. The rows that were wrong are asked for on the
        next photo until a certificate is checked: one saved as right says that someone has read them.
        """
        return bool(inbox.rabbits_waiting_for_paper([rabbit.id])), sorted(inbox.wrong_before(rabbit))

    def begaran(self, rabbit):
        """8. A sale asked for before the certificate was found wrong is approved."""
        request = db.SaleRequest.get(db.SaleRequest.individual == rabbit.id)
        sale_request.approve(self.manager, request.id, as_manager=True)
        photo = db.InboxDocument.get_by_id(self.asked.id)
        if photo.individual_id is None:  # back with its handler, who compares it
            self.assertEqual((photo.done_at, photo.item.state), (None, "tagen"))
        return self.born().current_herd.herd, "kopplat" if photo.individual_id else "lämnat"

    def begaran_sager_fel(self, rabbit):
        """8b. The request itself said that the paper is wrong, and its photo is not of a digital one after all."""
        item = self.asked.item_id
        changed = self.client.patch(f"/api/v2/inkorg/{item}/dokument/{self.asked.id}", json={"cert_format": "intyg_b"})
        if changed.status_code != 200:  # it waits for the seller: as it was left before the request
            db.InboxDocument.update(cert_format="intyg_b").where(db.InboxDocument.id == self.asked.id).execute()
        return self.begaran(rabbit)

    def overlatelse(self, rabbit):
        """9. Sold directly from the saved photo."""
        moved = {"individual": rabbit.number, "herd": "G1", "date": "2025-08-01"}
        resp = self.post(f"{self.path}/overlat", **moved)
        self.assertIn(resp.status_code, (200, 201, 409), resp.get_json())
        return self.born().current_herd.herd, self.warning(self.born())

    def badge(self):
        self.login("spec")
        shown = self.client.get(f"/api/v2/individual/{TYPED['paper_number']}").get_json()
        self.login("man")
        return bool(shown["paper_certificate_checked"]), shown["paper_certificate_warning"]

    def markt(self, rabbit):
        """10. Never the wrong photo; the corrected one, and then the badge replaces the warning."""
        self.assertEqual(self.masks(self.path).status_code, 409)
        _, _, path = self.other_case()
        self.assertEqual(self.saves(path, rabbit), "sparas")
        self.assertEqual(self.badge()[0], False)
        self.ok(self.masks(path))
        return self.badge()

    def brev(self, rabbit):
        """11. Whom the case, and the form with the next photo, write to; and who may be sent it."""
        waits = (self.shown().get("paper_waits") or {}).get("holder")
        _, _, path = self.other_case()
        asked = {"mode": "pappersintyg", "individual": rabbit.number}
        holder = self.ok(self.post(f"{path}/avstamning", **asked)).get("holder")
        inbox_gmail._require_held(  # pylint: disable=protected-access
            rabbit.id, db.Herd.get(db.Herd.herd == holder), self.manager, to_correct=True
        )
        return waits, holder

    def varning(self, rabbit):
        """12."""
        return self.warning(rabbit)

    def varning_nasta(self, _):
        """12. Of the rabbit registered from the photo once the registration was undone: it was misread."""
        seen = self.shown()["registration_undone"]["id"]
        right = {"compared": self.compared, "registry_kept": KEPT, "seen_undo": seen}
        with mock.patch("os.path.isfile", return_value=True):
            self.ok(self.post(f"{self.path}/spara", **self.body, **right))
        return self.born().certificate, self.warning(self.born())

    def behovs_inte(self, rabbit):
        """13. "Fotot behövs inte" of the wrong photo: before, and once a corrected certificate is saved."""
        got = lambda: (self.shown().get("paper_waits") or {"got": "visas inte"})["got"]  # noqa: E731
        before = got()
        _, _, path = self.other_case()
        self.assertEqual(self.saves(path, rabbit), "sparas")
        return before, got()

    def digitalt(self, rabbit):
        """14. The breeder issues a digital certificate; for a rabbit with a paper one, instead of it."""
        self.login("uppf")
        issue = self.client.patch if rabbit.certificate else self.client.post
        verb = "update" if rabbit.certificate else "issue"
        with mock.patch("blueprints.certificates.generate_and_store", return_value=(None, None)):
            with mock.patch("blueprints.certificates._cert_entity", return_value={}):
                resp = issue(f"/api/v2/certificates/{verb}/{rabbit.number}", json={})
        self.login("man")
        self.assertIn(resp.status_code, (200, 201, 409), resp.get_json())
        return "utfärdat" if resp.status_code != 409 else "nekas", self.warning(self.born())


SAVED = ("sparas", PAPER, "kontrolleras")
THREE = ("vantar", "avfardat", "stangt", "gallrat")
NO = ("nekas", None)


def cells(states, answer):
    return {state: answer for state in states}


# {way: {state: what it answers}}
CELLS = {
    "rattat": cells((*THREE, "sald", "hade_vantar", "hade_avfardat", "samma_vantar"), SAVED),
    "rattat_efter_annan": cells(THREE, SAVED),
    "annat_papper": {**cells((*THREE, "sald"), NO), **cells(("hade_vantar", "hade_avfardat"), ("nekas", OWN))},
    "eget_papper": cells(("hade_vantar", "hade_avfardat"), ("sparas", OWN, "kontrolleras")),
    "omsparat": cells(("vantar", "avfardat", "stangt", "gallrat", "sald", "hade_vantar"), ["nekas", "nekas", "sparas"]),
    "omsparat_efter_annan": cells(THREE, 200),
    "annat_for_hand": {**cells((*THREE, "sald"), NO), **cells(("hade_vantar", "hade_avfardat"), ("nekas", OWN))},
    "pappersnumret_for_hand": {
        **cells((*THREE, "sald"), NO),
        **cells(("hade_vantar", "hade_avfardat"), ("nekas", OWN)),
    },
    "tomt_for_hand": cells(("hade_vantar", "hade_avfardat"), (("sparas", None), ("sparas", OWN))),
    "annan_kanin": {
        **cells((*THREE, "sald", "hade_vantar", "hade_avfardat"), ["nekas"] * 3),
        "angrad": ["sparas"] * 3,
    },
    "ratta_registreringen": {
        **cells(THREE, ("nekas", False)),
        **cells(("hade_vantar", "hade_avfardat"), ("nekas", True)),
    },
    "ratta_med_eget": cells(("hade_vantar", "hade_avfardat"), ("sparas", True)),
    "kaninens_sida": cells((*THREE, "hade_vantar", "hade_avfardat"), "sparas"),
    "kaninens_sida_till_markt": cells(("vantar", "hade_vantar", "hade_avfardat", "samma_avfardat"), (True, None)),
    "eget_papper_sedan_for_hand": cells(("hade_vantar", "hade_avfardat"), ("nekas", OWN)),
    "avfardat_och_omsparat": cells(("vantar", "sald", "overlaten"), ["nekas", "nekas", "sparas"]),
    "omsparat_som_ratt": cells(("vantar", "avfardat", "sald"), (("nekas", OTHER), "sparas")),
    "gallrat_som_ratt": {"gallrat": (409, None)},
    "gallrat_nytt_foto": {
        **cells(("vantar", "sald"), ("nekas", None, "vantar")),
        "hade_avfardat": ("nekas", OWN, "fel"),
    },
    "digitalt_och_gallrat_foto": cells(("vantar", "avfardat"), ("nekas", None, True)),
    "tva_fellasta": cells(("vantar", "avfardat"), (OTHER, None)),
    "omsparat_som_ratt_och_nytt_avfardat": cells(
        ("vantar", "avfardat", "sald"), ((409, OTHER, "kontrolleras"), (True, None))
    ),
    "brev_till_annan": cells(("sald", "overlaten"), [(True, False)] * 3),
    "jamfort_fore_felet": cells(("vantar", "avfardat", "sald"), (409, "vantar")),
    "begaran": cells(("hade_vantar", "hade_avfardat", "hade_stangt"), ("G1", "lämnat")),
    "overlatelse": {
        "vantar": ("G1", "vantar"),
        "avfardat": ("G9001", "fel"),
        "stangt": ("G9001", "fel"),
        "hade_vantar": ("G1", "vantar"),
    },
    "vantas_pa": {
        "vantar": (True, ["farfar"]),
        **cells(("avfardat", "stangt", "gallrat", "hade_avfardat"), (False, ["farfar"])),
        "hade_vantar": (False, ["farfar"]),
    },
    "markt": cells((*THREE, "sald", "hade_vantar", "samma_vantar"), (True, None)),
    "brev": {
        "vantar": ("G9001", "G9001"),
        "sald": ("G9001", "G9001"),
        "overlaten": ("G9001", "G9001"),
        "hade_overlaten": ("G9001", "G9001"),
        "avfardat": (None, "G9001"),
        "stangt": ("G9001", "G9001"),
    },
    "varning": {
        "vantar": "vantar",
        "avfardat": "fel",
        "stangt": "fel",
        "gallrat": "fel",
        "sald": "vantar",
        "hade_vantar": "vantar",
        "hade_avfardat": "fel",
        "samma_vantar": "vantar",
    },
    "varning_nasta": {"angrad": (PAPER, None)},
    "behovs_inte": {
        **cells(("vantar", "sald", "hade_vantar", "samma_vantar"), (None, {"number": PAPER, "digital": False})),
        "avfardat": ("visas inte", "visas inte"),
    },
    "digitalt": {
        **cells((*THREE, "hade_vantar"), ("utfärdat", None)),
        "sald": ("nekas", "vantar"),
    },
}


def _cell(way, state, answer):
    def test(self):
        rabbit = self.arrange(state, **({"before": self.asks} if way == "begaran" else {}))
        self.assertEqual(getattr(self, way)(rabbit), answer)

    test.__doc__ = f"{way} × {state}"
    return test


class TestTable(Table):
    def test_a_request_that_says_the_paper_is_wrong_leaves_its_photo(self):  # 8b: nothing else says it
        _, _, path = self.other_case()
        right = {**self.body, "paper_certificate": OWN, "compared": self.compared, "registry_kept": KEPT}
        self.ok(self.post(f"{path}/spara", **right))
        self.asks(self.born(), **self.wrong())
        self.assertEqual(self.begaran_sager_fel(self.born()), ("G1", "lämnat"))

    def test_the_paper_was_right_and_stamboken_wrong(self):
        """The same photo is saved as right once Stamboken is corrected; its copy, checked, ends the warning."""
        rabbit = self.arrange("vantar")
        db.Breeding.update(father=self.r["G9004-2011"]).where(db.Breeding.id == self.father.breeding_id).execute()
        seen = {"compared": {"farfar": "G9004-2011"}, "seen_wrong": self.shown()["paper_waits"]["event"]}
        self.ok(self.post(f"{self.path}/spara", **self.paper_of(rabbit), **seen))
        self.assertEqual((self.born().certificate, self.warning(rabbit)), (PAPER, "kontrolleras"))
        self.ok(self.masks(self.path))
        self.assertEqual(self.badge(), (True, None))

    def test_a_check_taken_back_brings_the_warning_back(self):
        rabbit = self.arrange("vantar")
        item, _, path = self.other_case()
        self.saves(path, rabbit)
        self.ok(self.masks(path))
        for step, body, warning in (
            ("a new masking without the tick", {"matches_registry": False}, "kontrolleras"),
            ("with it", {"matches_registry": True}, None),
            ("the copy taken off", None, "vantar"),
        ):
            with self.subTest(step), mock.patch.object(inbox, "make_copy"):
                if body is None:
                    self.ok(self.client.delete(f"/api/v2/inkorg{path}/kopia"))
                else:
                    seen = {"seen_correction": self.seen_correction(path)}
                    self.ok(self.post(f"{path}/maskning", **MASK, **body, **seen))
                self.assertEqual(self.badge(), (body == {"matches_registry": True}, warning))
        self.assertEqual(self.by_hand(self.born(), "620999")[0], "nekas")

    def test_a_corrected_certificate_dismissed_is_none_until_that_is_undone(self):
        rabbit = self.arrange("avfardat")
        _, _, path = self.other_case()
        self.saves(path, rabbit)
        for dismissed, warning in ((True, "fel"), (False, "kontrolleras")):
            with self.subTest(dismissed=dismissed):
                self.ok(self.client.patch(f"/api/v2/inkorg{path}", json={"dismissed": dismissed}))
                self.assertEqual(self.warning(rabbit), warning)

    def test_the_next_wrong_certificate_starts_the_wait_again(self):
        rabbit = self.arrange("hade_avfardat")
        _, _, path = self.other_case()
        self.saves(path, rabbit)
        _, _, path = self.other_case()
        self.ok(self.post(f"{path}/spara", **self.paper_of(rabbit), **self.wrong()))
        self.assertEqual(self.warning(rabbit), "vantar")
        # its number before the first fault is still its own
        self.assertEqual(self.by_hand(self.born(), OWN), ("sparas", OWN))

    def sold_to(self, rabbit, herd):
        moved = {"herd": db.Herd.get(db.Herd.herd == herd), "herd_tracking_date": inbox.now()}
        ht_row("TRANSFER", signature=self.manager, individual=rabbit, **moved)

    def from_the_page(self, rabbit):
        """A photo from the page of the rabbit, taken by the manager: its document and its path."""
        self.assertEqual(self.kaninens_sida(rabbit), "sparas")
        document = db.InboxDocument.select().order_by(db.InboxDocument.id.desc()).get()
        inbox.take(document.item, self.manager, over=False)
        return document, f"/{document.item_id}/dokument/{document.id}"

    def parties(self, document):
        document = db.InboxDocument.get_by_id(document.id)
        return document.seller_member_id, document.buyer_member_id

    def test_a_photo_from_the_rabbits_page_keeps_its_buyer_when_the_rabbit_is_sold_on(self):
        rabbit = self.arrange("hade_avfardat")
        people = self.holders(G9001="Säljare", G1="Köpare", G9004="Ny")
        self.sold_to(rabbit, "G1")
        document, path = self.from_the_page(rabbit)
        self.sold_to(rabbit, "G9004")
        self.assertEqual(self.saves(path, rabbit), "sparas")
        self.assertEqual(self.parties(document), (people["G9001"].id, people["G1"].id))

    def test_a_photo_from_the_page_of_another_rabbit_does_not_show_its_buyer(self):
        rabbit = self.arrange("hade_avfardat")
        people = self.holders(G9001="Säljare", G1="Köpare")
        self.sold_to(rabbit, "G1")
        document, path = self.from_the_page(rabbit)
        sibling = self.other_rabbit()
        db.Individual.update(certificate=None).where(db.Individual.id == sibling.id).execute()
        paper = {"individual": sibling.number, "paper_number": sibling.number, "compared_rabbit": sibling.id}
        self.ok(self.post(f"{path}/spara", action="pappersintyg", paper_certificate="620950", **paper))
        self.assertEqual(self.parties(document), (people["G9001"].id, None))

    def test_the_letter_about_a_photo_from_the_rabbits_page_goes_to_its_breeder(self):
        """Also when the call says nothing of which rabbit it is; and then it must, of another one in Stamboken."""
        rabbit = self.arrange("hade_avfardat")
        self.holders(G9001="Säljare", G1="Köpare")
        document, _ = self.from_the_page(rabbit)
        item, other, _ = self.other_case()
        db.InboxDocument.update(proposal={"fields": {"individual": {"value": rabbit.number}}}).where(
            db.InboxDocument.id == other.id
        ).execute()
        for case, photo_id, status in ((document.item_id, document.id, 409), (item.id, other.id, 400)):
            asked = {"herd": "G1", "text": "Rätta farfar.", "new_paper_for": photo_id}
            with self.subTest(status), mock.patch.object(inbox_gmail, "enqueue_mail") as mailed:
                self.assertEqual(self.post(f"/{case}/fraga-besattning", **asked).status_code, status)
                mailed.assert_not_called()

    def test_a_photo_from_the_rabbits_page_is_found_by_an_erasure_before_it_is_saved(self):
        """It shows its breeder and its buyer: the one who did not send it is found too."""
        rabbit = self.arrange("hade_avfardat")
        people = self.holders(G9001="Säljare", G1="Köpare")
        self.sold_to(rabbit, "G1")
        self.assertEqual(self.kaninens_sida(rabbit), "sparas")
        document = db.InboxDocument.select().order_by(db.InboxDocument.id.desc()).get()
        self.assertEqual(
            (document.individual_id, document.seller_member_id, document.buyer_member_id),
            (None, people["G9001"].id, people["G1"].id),
        )
        matrikel.anonymize_person(people["G1"], self.manager)
        self.assertIsNone(db.InboxDocument.get_by_id(document.id).original_path)

    def test_the_roster_does_not_undo_the_registration(self):
        """Its photo would stay on the voided rabbit: Ångra in the inbox releases it."""
        rabbit = self.arrange("avfardat")
        bunny = db.Bunny.create(breeding=rabbit.breeding_id, slot_order=9, fate="registered", individual=rabbit)
        resp = self.client.post(f"/api/v2/bunny/{bunny.id}/unpromote")
        self.assertEqual((resp.status_code, resp.get_json()["title"]), (409, "certificate_issued"))
        self.assertFalse(db.Individual.get_by_id(rabbit.id).voided)

    def test_whose_the_number_is_is_told_only_to_one_who_reads_the_rabbit(self):
        """The other genebank's genbanksansvarig, and everyone for a number in use, get the answer they always had."""
        rabbit = self.arrange("avfardat")
        other = db.Individual.get(db.Individual.number == "M9005-2399")
        used = db.Individual.select().where(db.Individual.certificate.startswith("C-")).first().certificate
        elsewhere = self.user("mman", ("manager", self.genebanks[1].id))
        db.User.update(v2_prod_access=True).where(db.User.id == elsewhere.id).execute()

        def said(user, target, number):
            self.login(user)
            body = {"certificate": number, "paper_number": target.number}
            resp = self.client.patch(f"/api/individual/{target.number}", json=body)
            return resp.status_code, resp.get_json()["detail"]

        self.assertEqual(said("mman", other, PAPER), said("mman", other, used))
        status, text = said("man", self.other_rabbit(), PAPER)
        self.assertEqual(status, 409)
        self.assertEqual(text, wrong_certificate.HELD.format(PAPER, rabbit.number))
        kinds = {
            name: [
                (c["kind"], c["holder"] and c["holder"]["number"], c.get("to_correct"))
                for c in number_check(user, target, paper_certificate=PAPER)["conflicts"]
                if c["paper"] == PAPER
            ]
            for name, user, target in (
                ("man", self.manager, "G9001-2599"),
                ("mman", elsewhere, "M9005-2599"),
            )
        }
        told = {"man": [("certificate_taken", rabbit.number, True)], "mman": [("certificate_taken", None, None)]}
        self.assertEqual(kinds, told)
        [action] = [
            a
            for a in number_check(self.manager, "G9001-2599", paper_certificate=PAPER)["actions"]
            if a["kind"] == "certificate_taken"
        ]
        self.assertIn(f"Intyget hör till kanin {rabbit.number}", action["text"])
        self.assertIn(f"intygsnummer {PAPER} hör till den här kaninen", action["manager_message"])

    def test_the_photo_and_its_number_outlive_every_purge(self):
        self.arrange("gallrat")
        gone, _ = inbox_purge._delete_rows(  # pylint: disable=protected-access
            db.InboxItem.id == self.queue_item.id, erasure=True
        )
        self.assertEqual(gone, [])
        self.assertEqual(wrong_certificate.holder_of(PAPER), self.born())

    def test_only_the_module_writes_a_certificate_number_unchecked(self):
        """Every place that writes Individual.certificate, and why it cannot give a rabbit a number that is held."""
        self.assertEqual(certificate_writers(), set(WRITERS))


# {where Individual.certificate is written: what stops a number that is held, or another on the rabbit}
WRITERS = {
    ("utils/individual_commands.py", "AssignPaperCertificate.apply"): "check_cert_unique",
    ("utils/individual_commands.py", "IssueDigitalCertificate.apply"): "cleared; the rows end",
    ("utils/individual_commands.py", "assign_certificate_number"): "cleared; the rows end",
    ("utils/individual_number_v2.py", "_create_individual_record"): "number_check, or register_rabbit for the report",
    ("utils/registration_undo.py", "release_rabbit"): "cleared; an undo forgets the rows, a correction is checked",
    ("utils/individual_commands.py", "execute"): "the descriptions a change of genebank clears",
    ("utils/individual_commands.py", "_FormFields.apply"): "the fields of its commands: none has a certificate",
    ("utils/individual_commands.py", "Undo.apply"): "UNDOABLE has no certificate",
    ("utils/data_access.py", "form_to_individual"): "the old app's new rabbit, closed (410)",
    ("cli/seed.py", "_individual"): "test data",
}


def certificate_writers():
    """
    {(file, function)}: assignments to `.certificate`, `certificate=` to a query or a new row, and rows made of a dict
    or by setattr, which may hold it: those only of an Individual, or of what is named as one.
    """
    app, found = Path(__file__).parents[1], set()

    def named(node):
        return (
            isinstance(node, ast.Name)
            and node.id in ("Individual", "IndividualModel")
            or (isinstance(node, ast.Attribute) and node.attr == "Individual")
        )

    def writes(node):
        if isinstance(node, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            flat = [t for target in targets for t in (target.elts if isinstance(target, ast.Tuple) else [target])]
            return any(isinstance(t, ast.Attribute) and t.attr == "certificate" for t in flat)
        if not isinstance(node, ast.Call):
            return False
        if isinstance(node.func, ast.Name) and node.func.id == "setattr" and not isinstance(node.args[1], ast.Constant):
            return ast.unparse(node.args[0]).split(".")[-1] in ("individual", "ind", "rabbit", "kit")
        made = named(node.func) or (
            isinstance(node.func, ast.Attribute)
            and node.func.attr in ("create", "insert", "update", "insert_many", "replace")
            and named(node.func.value)
        )
        return made and (any(k.arg in (None, "certificate") for k in node.keywords) or bool(node.args))

    def visit(node, path, where):
        if isinstance(node, (ast.FunctionDef, ast.ClassDef)):
            where = (*where, node.name)
        if writes(node):
            found.add((path, ".".join(where)))
        for child in ast.iter_child_nodes(node):
            visit(child, path, where)

    for file in sorted(app.rglob("*.py")):
        path = file.relative_to(app).as_posix()
        if not path.startswith("tests/"):
            visit(ast.parse(file.read_text()), path, ())
    return found


for _way, _row in CELLS.items():
    for _state, _answer in _row.items():
        setattr(TestTable, f"test_{_way}__{_state}", _cell(_way, _state, _answer))


class TestMigration(IsolatedSchemaTest):
    def test_the_table_comes_as_in_a_new_database(self):
        def schema():
            return [
                db.DATABASE.execute_sql(sql).fetchall()
                for sql in (
                    "SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns "
                    "WHERE table_name = 'inbox_wrong_certificate' ORDER BY 1",
                    "SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint "
                    "WHERE conrelid = to_regclass('inbox_wrong_certificate') ORDER BY 1",
                    "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'inbox_wrong_certificate' ORDER BY 1",
                )
            ]

        new = schema()
        self.assertTrue(all(new))
        db.DATABASE.execute_sql("DROP TABLE inbox_wrong_certificate")
        for _ in range(2):  # the second time it is there already
            rewind_migrations(90)
            db.check_migrations()
            self.assertEqual(schema(), new)
