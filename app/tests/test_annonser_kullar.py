"""
Litter ads (#60): a litter's kits for sale before they have certificates. Synthetic data only.

isort:skip_file
"""

import io
import uuid
import zipfile
from datetime import date, timedelta
from unittest import mock

import utils.annonser as annonser
import utils.annonser_kontakt as kontakt
import utils.data_access as da
import utils.database as db
import utils.rabbit_photo as rabbit_photo
from blueprints.bunny_v2 import promote_bunny
from herdbook import APP, limiter
from PIL import Image
from utils import mail, matrikel, registration_undo

from tests.annonser_fixtures import AdTest
from tests.concurrency import in_thread, run_all
from tests.ht_helpers import count_queries
from tests.test_bunny_v2_api import paper_number_for

BORN = date(2026, 2, 1)


class LitterTest(AdTest):
    """self.owner is G1's main member; `litter` is Alva's and Bertil's, with a kit of every fate."""

    def setUp(self):
        super().setUp()
        self.herd = self.herds[0]
        self.main = self.seller()
        self.main.phone = "070-000 00 00"
        self.main.save()
        self.mother, self.father = self.rabbits(self.herd, 2)
        for parent, name in ((self.mother, "Alva"), (self.father, "Bertil")):
            parent.name = name
            parent.save()
        self.litter = self.new_litter()
        self.first = self.kit(observed_sex="female", observed_color="bleighe", label="Lilla", color_note="hemlig")
        self.second = self.kit(observed_sex="male", notes="hemlig")
        self.kept = self.kit(fate="kept_unregistered")
        self.gone = [self.kit(fate=fate) for fate in ("sold_unregistered", "culled", "died")]

    def new_litter(self, born=BORN, **fields):
        fields = {"mother": self.mother, "father": self.father, "litter_size": 7, **fields}
        return db.Breeding.create(breeding_herd_id=self.herd, birth_date=born, **fields)

    def kit(self, litter=None, **fields):
        litter = litter or self.litter
        slot = db.Bunny.select().where(db.Bunny.breeding == litter).count() + 1
        return db.Bunny.create(breeding=litter, slot_order=slot, **fields)

    def draft(self, *kits, litter=None, user=None, **fields):
        kits = [k.id for k in kits or (self.first, self.second)]
        body = {"litter": (litter or self.litter).id, "kits": kits, "town": "Visby", "region": "Gotland"}
        return annonser.save_draft(user or self.owner, {**body, "audience": "alla", **fields})

    def publish(self, ad, user=None):
        return annonser.publish(user or self.owner, ad, self.fresh(ad).updated_at)

    def published(self, *kits, **fields):
        return self.publish(self.draft(*kits, **fields))

    def change(self, ad, **fields):
        return annonser.update(self.owner, ad, fields, self.fresh(ad).updated_at)

    def fresh(self, ad):
        return db.Ad.get_by_id(ad.id)

    def kits(self, ad):
        return [k.id for k in annonser.applying_kits(self.fresh(ad))]

    def buyer(self):
        """An account that is the main member of G2."""
        user = self.user("kopare")
        self.link(self.main_member(self.herds[1], email="g2@example.invalid"), user)
        return user

    def refused(self, status, call, *args, field=None, detail=None):
        with self.assertRaises(annonser.AdError) as caught:
            call(*args)
        self.assertEqual(caught.exception.status, status, caught.exception.detail)
        if field:
            self.assertEqual(caught.exception.field, field, caught.exception.detail)
        if detail:
            self.assertEqual(caught.exception.detail, detail)


class TestPublishing(LitterTest):
    def test_the_view(self):
        ad = self.published(self.first, self.second, price=400)
        self.assertEqual((ad.breeding_id, ad.herd_id, ad.genebank_id), (self.litter.id, self.herd.id, 1))
        view = annonser.public_view(ad)
        self.assertEqual((view["title"], view["rabbits"], view["kind"]), ("Kull efter Alva och Bertil", [], "salj"))
        parent = {"name": "Alva", "color": None, "photo": None}
        self.assertEqual(
            view["litter"],
            {
                "born": "2026-02-01",
                "size": 7,
                "kits": [
                    {"position": 1, "label": "Lilla", "sex": "female", "color": "bleighe"},
                    {"position": 2, "label": None, "sex": "male", "color": None},
                ],
                "mother": parent,
                "father": {**parent, "name": "Bertil"},
                "photos": [],
            },
        )
        self.assertEqual(annonser.member_view(ad)["litter"]["mother"]["number"], self.mother.number)
        self.refused(400, lambda: self.change(ad, show_number=True), field="show_number")  # the parents' numbers
        db.Breeding.update(litter_size=None).where(db.Breeding.id == self.litter.id).execute()
        self.assertNotIn("size", annonser.public_view(self.fresh(ad))["litter"])

    def test_a_parent_without_a_name(self):
        ad = self.published()
        db.Individual.update(name=None).where(db.Individual.id == self.father.id).execute()
        self.assertEqual(annonser.public_view(self.fresh(ad))["title"], "Kull född 1 februari 2026")
        self.assertEqual(annonser.member_view(self.fresh(ad))["title"], f"Kull efter Alva och {self.father.number}")
        self.assertEqual(
            annonser.own_title_of(self.fresh(ad)),
            f"Kull efter {self.mother.number} Alva och {self.father.number}, född 1 februari 2026",
        )

    def test_what_the_kits_show(self):
        """An old free text an undone change put back is no colour; a kit has the number it has in the roster."""
        db.Bunny.update(observed_color="Svart, reserverad för Ada").where(db.Bunny.id == self.first.id).execute()
        ad = self.published(self.first, self.second)
        first = {"label": "Lilla", "sex": "female", "color": None}
        second = {"label": None, "sex": "male", "color": None}
        kits = lambda: annonser.public_view(self.fresh(ad))["litter"]["kits"]  # noqa: E731
        self.assertEqual(kits(), [{"position": 1, **first}, {"position": 2, **second}])
        self.assertIn("unge 1, Lilla, hona; unge 2, hane.", annonser._printed_litter(self.fresh(ad)))
        for label in ("Ring 070-174 06 05", "ada@example.invalid", "1274-2612"):
            db.Bunny.update(label=label).where(db.Bunny.id == self.first.id).execute()
            self.assertIsNone(kits()[0]["label"], label)
        self.change(ad, kits=[self.second.id])
        self.assertEqual(kits(), [{"position": 2, **second}])  # the others keep theirs when one is sold
        form = annonser.edit_view(self.fresh(ad))["underlag"]["litter"]["kits"]
        self.assertEqual([k["position"] for k in form if k["id"] == self.second.id], [2])

    def test_which_kits(self):
        other = self.new_litter(born=date(2026, 3, 1))
        foreign = self.kit(other)
        for bad in (*self.gone, foreign):
            with self.subTest(fate=bad.fate, litter=bad.breeding_id):
                self.refused(400, self.draft, self.first, bad, field="kits")
        ad = self.published(self.first, self.kept)
        self.refused(400, lambda: self.change(ad, kits=[foreign.id]), field="kits")
        self.assertEqual(self.kits(ad), [self.first.id, self.kept.id])
        self.refused(409, lambda: self.change(ad, kits=[]), field="kits", detail="Välj minst en unge.")
        annonser.end(self.owner, ad)
        kit = self.kit()
        draft = self.draft(kit)
        db.Bunny.update(fate="died").where(db.Bunny.id == kit.id).execute()
        self.refused(409, self.publish, draft, field="kits", detail="Välj minst en unge.")

    def test_both_kinds_or_another_litter(self):
        both = {"litter": self.litter.id, "individuals": [self.mother.id]}
        self.refused(400, annonser.save_draft, self.owner, both)
        self.refused(400, annonser.save_draft, self.owner, {"kits": [self.first.id]}, field="litter")
        self.refused(400, annonser.save_draft, self.owner, {"kind": "sok", "litter": self.litter.id, "breed": "bada"})
        ad = self.draft()
        other = self.new_litter(born=date(2026, 3, 1))
        self.refused(400, lambda: self.change(ad, litter=other.id), field="litter")
        self.refused(400, lambda: self.change(ad, individuals=[self.mother.id]), field="individuals")
        self.change(ad, litter=self.litter.id, body="Ny")  # as the form sends it back
        rabbit = annonser.save_draft(self.owner, {"individuals": [self.mother.id]})
        self.refused(400, lambda: self.change(rabbit, litter=self.litter.id), field="litter")
        self.refused(400, lambda: self.change(rabbit, kits=[self.first.id]), field="kits")

    def test_what_publishing_needs(self):
        for values, detail in (
            ({"father": None}, "Far saknas. Genbanksansvarig hjälper dig att rätta kullen."),
            ({"mother": None}, "Mor saknas. Genbanksansvarig hjälper dig att rätta kullen."),
            ({"birth_date": None}, "Kullen saknar födelsedatum. Lägg till det på kullen först."),
            (
                {"birth_date": date.today() + timedelta(days=1)},
                "Kullens födelsedatum ligger framåt i tiden. Rätta det på kullen först.",
            ),
        ):
            with self.subTest(values=repr(values)):
                draft = self.draft()
                published = self.published()
                db.Breeding.update(**values).where(db.Breeding.id == self.litter.id).execute()
                self.refused(400, self.publish, draft, detail=detail)
                self.refused(400, lambda ad=published: self.change(ad, body="Ny"), detail=detail)
                self.refused(400, annonser.extend, published, detail=detail)
                self.assertFalse(annonser.is_live(self.fresh(published)))  # the parents are always in the ad
                reset = db.Breeding.update(mother=self.mother, father=self.father, birth_date=BORN)
                reset.where(db.Breeding.id == self.litter.id).execute()
                annonser.end(self.owner, published)
        self.refused(400, self.publish, self.draft(body="ring 070-174 06 05"), field="body")

    def test_one_ad_for_a_litter(self):
        first, second = self.draft(self.first), self.draft(self.second)
        self.publish(first)
        self.refused(409, self.publish, second, detail="Kullen finns redan i en annan annons.")
        db.Bunny.update(fate="died").where(db.Bunny.id == self.first.id).execute()
        self.assertFalse(annonser.is_live(self.fresh(first)))
        self.refused(409, self.publish, second)  # a resting ad comes back with its kits
        # said before the form is filled in
        self.refused(409, annonser.litter_basis, self.owner, self.litter.id, detail=annonser.LITTER_TAKEN)
        annonser.end(self.owner, first)
        # what was written is gone on with, not begun again
        self.assertEqual(annonser.litter_basis(self.owner, self.litter.id)["draft"], second.id)
        self.publish(second)
        self.refused(409, lambda: self.draft(self.second), field="litter", detail=annonser.LITTER_TAKEN)

    def test_two_publications_at_once(self):
        ads = [self.draft(self.first), self.draft(self.second)]
        results = {}
        threads = [in_thread(results, n, lambda ad=ad: self.publish(ad).id) for n, ad in enumerate(ads)]
        self.assertTrue(run_all(*threads))
        self.assertEqual(sum("finns redan" in str(r) for r in results.values()), 1, results)
        self.assertEqual(db.Ad.select().where(db.Ad.published_at.is_null(False)).count(), 1)

    def test_the_right_is_the_litters_herd(self):
        keeper = self.keeper_with_grant(self.herd)
        self.publish(self.draft(user=keeper), user=keeper)
        stranger = self.buyer()
        self.refused(404, lambda: self.draft(user=stranger), detail="Kullen finns inte.")
        self.refused(404, annonser.litter_basis, stranger, self.litter.id, detail="Kullen finns inte.")
        self.refused(404, annonser.litter_basis, self.owner, 999999, detail="Kullen finns inte.")
        db.HerdAccessGrant.delete().execute()
        self.refused(404, lambda: self.draft(user=keeper))

    def test_a_renewed_grant_does_not_stop_the_newer_ad(self):
        keeper = self.keeper_with_grant(self.herd)
        theirs = self.publish(self.draft(user=keeper), user=keeper)
        db.HerdAccessGrant.update(valid_until=date.today() - timedelta(days=1)).execute()
        mine = self.published()
        db.HerdAccessGrant.update(valid_until=date.today() + timedelta(days=30)).execute()
        self.assertEqual((self.kits(theirs), self.kits(mine)), ([], [self.first.id, self.second.id]))
        self.change(mine, body="Ny")
        annonser.extend(mine)
        self.refused(409, annonser.extend, theirs)
        rows = {row["id"]: row["extendable"] for row in annonser.own_ads(self.owner)}
        self.assertEqual(rows, {mine.id: True, theirs.id: False})

    def test_a_former_member_does_not_get_the_parents_numbers(self):
        ad = self.published()
        self.assertIn(self.mother.number, annonser.own_ads(self.owner)[0]["title"])
        db.Membership.update(membership_status="inactive").where(db.Membership.id == self.main.membership_id).execute()
        self.assertFalse(annonser.has_right(self.fresh(ad)))
        self.assertEqual(annonser.own_ads(self.owner)[0]["title"], "Kull efter Alva och Bertil")

    def test_a_litter_that_moved_herd(self):
        ad = self.published()
        db.Breeding.update(breeding_herd_id=self.herds[1]).where(db.Breeding.id == self.litter.id).execute()
        self.assertFalse(annonser.is_live(self.fresh(ad)))
        self.refused(403, lambda: self.change(ad, body="Ny"))

    def test_a_draft_of_the_litters_former_herd_is_not_gone_on_with(self):
        keeper = self.keeper_with_grant(self.herd)
        matrikel.create_grant(db.Member.get(db.Member.user == keeper), self.herds[1], None, self.admin)
        draft = self.draft(user=keeper)
        self.assertEqual(annonser.litter_basis(keeper, self.litter.id)["draft"], draft.id)
        self.assertIsNone(annonser.litter_basis(self.owner, self.litter.id)["draft"])  # another's
        db.Breeding.update(breeding_herd_id=self.herds[1]).where(db.Breeding.id == self.litter.id).execute()
        self.assertIsNone(annonser.litter_basis(keeper, self.litter.id)["draft"])

    def test_the_form(self):
        basis = annonser.litter_basis(self.owner, self.litter.id)
        self.assertEqual((basis["rabbits"], basis["phone"]), ([], "070-000 00 00"))
        self.assertIsNone(basis["draft"])
        litter = basis["litter"]
        self.assertEqual((litter["id"], litter["born"], litter["size"]), (self.litter.id, "2026-02-01", 7))
        self.assertEqual((litter["mother"], litter["father"]), ("Alva", "Bertil"))
        self.assertEqual(
            litter["kits"][0],
            {
                "id": self.first.id,
                "position": 1,
                "label": "Lilla",
                "sex": "female",
                "color": "bleighe",
                "fate": "undecided",
                "selectable": True,
                "preselected": True,
            },
        )
        self.assertEqual([k["position"] for k in litter["kits"]], [1, 2, 3, 4, 5, 6])
        flags = [(k["selectable"], k["preselected"]) for k in litter["kits"][1:]]
        self.assertEqual(flags, [(True, True), (True, False), (False, False), (False, False), (False, False)])
        ad = self.published()
        db.Bunny.update(fate="died").where(db.Bunny.id == self.second.id).execute()
        form = annonser.edit_view(self.fresh(ad))
        self.assertEqual((form["fields"]["litter"], form["fields"]["kits"]), (self.litter.id, [self.first.id]))
        self.assertNotIn("individuals", form["fields"])
        self.assertEqual(form["underlag"]["litter"]["id"], self.litter.id)
        self.change(ad, kits=[self.first.id])
        db.Bunny.update(fate="undecided").where(db.Bunny.id == self.second.id).execute()
        self.assertEqual(self.kits(ad), [self.first.id, self.second.id])  # a row the form never showed stays
        # a rabbit registered beside the roster is listed before it there
        (beside,) = self.rabbits(self.herd, 1)
        db.Individual.update(breeding=self.litter).where(db.Individual.id == beside.id).execute()
        self.assertEqual(annonser.edit_view(self.fresh(ad))["underlag"]["litter"]["kits"][0]["position"], 2)


class TestOverTime(LitterTest):
    def register(self, bunny):
        rabbit, _, _ = promote_bunny(
            bunny.id,
            user=self.owner,
            user_id=self.owner.uuid,
            certificate_type="paper",
            paper_certificate="PAP-1",
            paper_number=paper_number_for(bunny.id),
            sex="female",
            color="bleighe",
        )
        return rabbit

    def test_a_registered_kit_leaves_and_comes_back(self):
        db.Breeding.update(litter_number=1, litter_size6w=7).where(db.Breeding.id == self.litter.id).execute()
        ad = self.published(self.first, self.second)
        rabbit = self.register(self.first)
        self.assertEqual(self.kits(ad), [self.second.id])
        registration_undo.undo_registration(self.owner, rabbit.id, shown_number=rabbit.number)
        self.assertEqual(sorted(self.kits(ad)), [self.first.id, self.second.id])

    def test_all_sold(self):
        ad = self.published()
        db.Bunny.update(fate="sold_unregistered").execute()
        self.assertFalse(annonser.is_live(self.fresh(ad)))
        self.assertEqual(annonser.state(self.fresh(ad)), "vilar")
        row = annonser.own_ads(self.owner)[0]
        self.assertEqual((row["state"], row["reason"], row["extendable"]), ("vilar", "kull_slut", False))
        self.assertEqual(annonser.edit_view(self.fresh(ad))["reason"], "kull_slut")
        self.assertEqual(annonser.live_ads(), [])

    def test_a_renumbered_litter(self):
        ad = self.published()
        db.Breeding.update(litter_number=7).where(db.Breeding.id == self.litter.id).execute()
        db.Individual.update(number="G1-2699").where(db.Individual.id == self.mother.id).execute()
        self.assertEqual(self.kits(ad), [self.first.id, self.second.id])
        self.assertEqual(annonser.member_view(self.fresh(ad))["litter"]["mother"]["number"], "G1-2699")

    def test_a_removed_litter_takes_the_ad(self):
        litter = db.Breeding.create(breeding_herd_id=self.herd, birth_date=BORN)
        kit = self.kit(litter)
        ad = self.draft(kit, litter=litter)
        message = db.AdMessage.create(ad=ad, kind="svar", body="Hej")
        mail.enqueue_mail("annons.svar", "ad_message_seller", message.id, {"message_id": message.id})
        photo = db.RabbitPhoto.create(id=uuid.uuid4(), breeding=litter, herd=self.herd)
        result = da.delete_breeding(litter.id, self.owner.uuid)
        self.assertEqual(result["status"], "success", result)
        self.assertIsNone(db.Ad.get_or_none(db.Ad.id == ad.id))
        self.assertIsNone(db.RabbitPhoto.get_or_none(db.RabbitPhoto.id == photo.id))
        waiting = db.MailMessage.select().where(db.MailMessage.recipient_kind == "ad_message_seller")
        self.assertEqual([m.status for m in waiting], ["cancelled"])

    def test_a_removed_litter_locks_the_ad_before_the_kits(self):
        """An erasure takes the ad and then its kits' rows; the other way round the two would wait for each other."""
        litter = db.Breeding.create(breeding_herd_id=self.herd, birth_date=BORN)
        ad = self.draft(self.kit(litter), litter=litter)
        mail.enqueue_mail("annons.paminnelse", "member", self.main.id, {"ad_id": ad.id}, ref=("ad", ad.id))
        kits_left = []
        forget = annonser.forget_litter

        def watched(breeding_id):
            kits_left.append(db.AdKit.select().where(db.AdKit.ad == ad.id).count())
            forget(breeding_id)

        with mock.patch.object(annonser, "forget_litter", side_effect=watched):
            self.assertEqual(da.delete_breeding(litter.id, self.owner.uuid)["status"], "success")
        self.assertEqual(kits_left, [1])
        # the copy of the ad's own mail goes as in the nightly purge
        self.assertEqual([m.trash_sent_copy for m in db.MailMessage.select()], [True])

    def test_a_kit_removed_while_the_draft_is_saved(self):
        """The litter is locked before its kits are read, so a removal in another tab waits."""
        waited = []
        litter_of = annonser._litter_of

        def watched(user, breeding_id):
            found = {}
            other = in_thread(found, "lock", lambda: self._lock_now(breeding_id))
            self.assertTrue(run_all(other))
            waited.append("could not obtain lock" in str(found["lock"]))
            return litter_of(user, breeding_id)

        with mock.patch.object(annonser, "_litter_of", side_effect=watched):
            self.draft()
        self.assertEqual(waited, [True])

    @staticmethod
    def _lock_now(breeding_id):
        with db.DB_PROXY.atomic():
            row = db.Breeding.select(db.Breeding.id).where(db.Breeding.id == breeding_id)
            return row.for_update("FOR UPDATE NOWAIT").scalar()

    def test_an_expired_ad_says_that_a_parent_is_missing(self):
        ad = self.published()
        db.Breeding.update(father=None).where(db.Breeding.id == self.litter.id).execute()
        db.Ad.update(expires_at=ad.published_at - timedelta(days=1)).where(db.Ad.id == ad.id).execute()
        row = annonser.own_ads(self.owner)[0]
        self.assertEqual((row["state"], row["reason"], row["extendable"]), ("utgangen", "kull_ofullstandig", False))

    def test_a_reopened_mating_loses_the_ad_and_the_photos(self):
        litter = db.Breeding.create(breeding_herd_id=self.herd, birth_date=BORN, breed_date=date(2026, 1, 1))
        ad = self.draft(self.kit(litter), litter=litter)
        db.RabbitPhoto.create(id=uuid.uuid4(), breeding=litter, herd=self.herd)
        result = da.delete_breeding(litter.id, self.owner.uuid, mating="keep")
        self.assertEqual(result["status"], "success", result)
        self.assertIsNone(db.Breeding.get_by_id(litter.id).birth_date)
        self.assertIsNone(db.Ad.get_or_none(db.Ad.id == ad.id))
        self.assertEqual(db.RabbitPhoto.select().count(), 0)

    def test_the_page_shows_a_resting_ad(self):
        ad = self.published(self.first)
        db.Bunny.update(fate="died").where(db.Bunny.id == self.first.id).execute()
        entry = annonser.on_litters(self.owner, self.herd.id)[str(self.litter.id)]
        self.assertEqual((entry["state"], entry["id"]), ("vilar", ad.id))

    def test_on_the_litter_page(self):
        missing = self.new_litter(born=date(2026, 3, 1), father=None)
        unborn = db.Breeding.create(breeding_herd_id=self.herd, breed_date=date(2026, 6, 1))
        listed = annonser.on_litters(self.owner, self.herd.id)
        self.assertEqual(listed[str(self.litter.id)]["state"], "kan")
        self.assertNotIn("saknar", listed[str(self.litter.id)])
        self.assertEqual(
            (listed[str(missing.id)]["state"], listed[str(missing.id)]["saknar"]), ("saknar", ["father", "kits"])
        )
        self.assertEqual(listed[str(unborn.id)]["saknar"], ["mother", "father", "born", "kits"])
        ad = self.draft()
        entry = annonser.on_litters(self.owner, self.herd.id)[str(self.litter.id)]
        self.assertEqual((entry["state"], entry["id"], entry["mine"]), ("utkast", ad.id, True))
        self.publish(ad)
        entry = annonser.on_litters(self.owner, self.herd.id)[str(self.litter.id)]
        self.assertEqual((entry["state"], entry["expires_at"]), ("publik", self.fresh(ad).expires_at.isoformat()))
        self.assertEqual(annonser.on_litters(self.buyer(), self.herd.id), {})
        self.assertEqual(annonser.on_litters(self.owner, 999999), {})

    def test_the_old_role_is_asked_about_once_for_all_litters(self):
        user = self.user("gammal", ("owner", self.herd.id))

        def queries():
            with count_queries() as counter:
                listed = annonser.on_litters(user, self.herd.id)
            self.assertEqual({entry["state"] for entry in listed.values()}, {"ej_kopplad"})
            return counter["n"]

        before = queries()
        for day in (1, 2, 3):
            self.new_litter(born=date(2026, 3, day))
        self.assertEqual(queries(), before)


class TestPictures(LitterTest):
    def add(self, **owner):
        image = Image.new("RGB", (64, 48), "red")
        if "litter" in owner:
            return rabbit_photo.add_litter(owner["litter"].id, self.owner, image, uuid.uuid4(), False, None)
        return rabbit_photo.add(owner["rabbit"], self.owner, image, uuid.uuid4(), False, None)

    def test_whose_pictures(self):
        mine = self.add(litter=self.litter)
        other = self.new_litter(born=date(2026, 3, 1))
        theirs = self.add(litter=other)
        first, second = self.add(rabbit=self.mother), self.add(rabbit=self.mother)
        ad = self.published()  # the parents are in the seller's herd
        self.assertEqual(annonser.public_view(ad)["litter"]["photos"], [{"id": str(mine.id), "photographer": None}])
        self.assertEqual(annonser.public_view(ad)["litter"]["mother"]["photo"]["id"], str(first.id))
        stranger = None
        for photo, seen in ((mine, True), (first, True), (second, False), (theirs, False)):
            with self.subTest(photo=repr(photo.id)):
                self.assertIs(annonser.picture(stranger, ad.id, photo.id, "stor") is not None, seen)
        db.Bunny.update(fate="died").execute()  # resting
        self.assertIsNone(annonser.picture(stranger, ad.id, mine.id, "stor"))
        self.assertIsNotNone(annonser.picture(self.owner, ad.id, mine.id, "stor"))

    def test_a_photo_the_form_did_not_list_is_hidden_at_the_first_publication(self):
        listed = self.add(litter=self.litter)
        later = self.add(litter=self.litter)  # uploaded after the form listed the photos, before its first save
        ad = self.publish(self.draft(photos={str(listed.id): True}))
        self.assertEqual([p["id"] for p in annonser.public_view(ad)["litter"]["photos"]], [str(listed.id)])
        self.assertIsNone(annonser.picture(None, ad.id, later.id, "stor"))

    def test_a_litters_picture_is_not_a_rabbit_ads(self):
        # a rabbit without a litter has no mother or father: nothing may match the photo's missing rabbit
        lone = db.Individual.create(origin_herd=self.herd, number="G1-2698", certificate="C-1")
        photo = self.add(litter=self.litter)
        ad = self.ad(individuals=[lone, self.mother])
        for user in (None, self.owner):
            self.assertIsNone(annonser.picture(user, ad.id, photo.id, "stor"))


class TestRoutes(LitterTest):
    def setUp(self):
        APP.config["TESTING"] = True  # nosemgrep
        super().setUp()
        limiter.reset()
        patcher = mock.patch.object(annonser.settings.annonser, "enabled", True)
        patcher.start()
        self.addCleanup(patcher.stop)

    def login(self, user):
        client = APP.test_client(use_cookies=True)
        resp = client.post("/api/login", json={"username": user.email, "password": "pass"})
        self.assertEqual(resp.status_code, 200)
        return client

    def test_create_basis_and_page(self):
        client = self.login(self.owner)
        basis = client.get(f"/api/v2/marknad/underlag?kull={self.litter.id}")
        self.assertEqual((basis.status_code, basis.json["litter"]["id"]), (200, self.litter.id), basis.data)
        self.assertEqual(client.get("/api/v2/marknad/underlag?kull=x").status_code, 404)
        body = {"konto": f"konto-{self.owner.id}", "litter": self.litter.id, "kits": [self.first.id]}
        made = client.post("/api/v2/marknad", json=body)
        self.assertEqual((made.status_code, made.json["fields"]["kits"]), (201, [self.first.id]), made.data)
        page = client.get(f"/api/v2/marknad/kullar?besattning={self.herd.id}")
        self.assertEqual(page.json[str(self.litter.id)]["state"], "utkast", page.data)
        self.assertEqual(client.get("/api/v2/marknad/kullar").json, {})
        self.assertEqual(APP.test_client().get("/api/v2/marknad/kullar").status_code, 401)


class TestPrint(LitterTest):
    def test_the_file_and_the_mails(self):
        db.Bunny.update(observed_color="stgröhn").where(db.Bunny.id == self.second.id).execute()
        image = Image.new("RGB", (64, 48), "red")
        for ticked in (True, False):  # only the ticked one may be printed
            rabbit_photo.add_litter(self.litter.id, self.owner, image, uuid.uuid4(), ticked, None)
        ad = self.published(self.first, self.second, self.kept, price=400, show_phone=True, koharen=True)
        data, ids = annonser.koharen_file()
        self.assertEqual(ids, [ad.id])
        archive = zipfile.ZipFile(io.BytesIO(data))
        text = archive.read("annonser.txt").decode("utf-8-sig").replace("\r\n", "\n")
        self.assertIn(
            "Kull efter Alva och Bertil, född 2026-02-01. 7 ungar föddes, 3 är till salu: "
            "unge 1, Lilla, hona, bleighe; unge 2, hane, stgröhn; unge 3, oklart om hona eller hane.",
            text,
        )
        self.assertIn("Pris: 400 kr per unge.", text)
        self.assertIn("Ungarna får intyg innan de säljs.", text)
        self.assertEqual(len([n for n in archive.namelist() if n.endswith(".jpg")]), 1)

    def test_the_mails_ask_about_the_kits(self):
        ad = self.published()
        message = db.AdMessage.create(ad=ad, kind="svar", body="Hej", sender_email="k@example.invalid")
        db.Ad.update(reminded_at=ad.published_at).where(db.Ad.id == ad.id).execute()
        on = mock.patch.object(annonser.settings.annonser, "enabled", True)
        with on, mock.patch.object(annonser.settings.mail, "link_secret", "x" * 32):
            for kind, params in (("annons.svar", {"message_id": message.id}), ("annons.paminnelse", {"ad_id": ad.id})):
                with self.subTest(kind=kind):
                    body = str(mail.render(kind, {"base_url": "", **mail.MAIL_KINDS[kind].build(params)}))
                    self.assertIn("Är ungarna sålda? Ändra i kullistan i Stamboken.", body)
                    self.assertNotIn("Är kaninen såld?", body)


class TestAsForARabbit(LitterTest):
    def setUp(self):
        super().setUp()
        settings = annonser.settings
        for patcher in (
            mock.patch.object(settings.annonser, "enabled", True),
            mock.patch.multiple(settings.mail, mode="live", link_secret="x" * 32, allowlist=[]),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def token(self, ad):
        ad = self.fresh(ad)
        address = annonser.member_address(ad.advertiser, ad.published_at)
        return mail.link_token(kontakt.link_purpose(ad, address), ad.id)

    def test_preview_messages_and_the_link(self):
        ad = self.published()
        previews = annonser.preview(self.owner, ad, {})
        self.assertEqual({len(view["litter"]["kits"]) for view in previews.values()}, {2})
        buyer = self.buyer()
        with APP.test_request_context():  # the limits count by address
            kontakt.reply(ad, buyer, "Hej", None, None)
            kontakt.report(ad, buyer, "Stämmer inte", None)
        self.assertEqual(db.AdMessage.select().count(), 2)
        self.assertGreater(kontakt.link_extend(self.token(ad)), ad.expires_at)
        kontakt.link_end(self.token(ad))
        self.assertEqual(annonser.state(self.fresh(ad)), "borttagen")

    def test_removed_by_the_association_purged_and_erased(self):
        ad = self.published()
        annonser.end(self.manager, ad, "Skälet")
        self.assertEqual(annonser.state(self.fresh(ad)), "nekad")
        kontakt.purge(ad.published_at + timedelta(days=2000))
        self.assertEqual((db.Ad.select().count(), db.AdKit.select().count()), (0, 0))
        self.published()
        with db.DB_PROXY.atomic():
            annonser.erase_member(self.main.id, ())
        self.assertEqual((db.Ad.select().count(), db.AdKit.select().count()), (0, 0))
