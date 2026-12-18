"""When a litter needs a number that is taken (#484 §4 punkt 5): the explanation, and Få hjälp at registration.

isort:skip_file
"""

import os
import threading
from datetime import date
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.data_access as da  # noqa: E402
import utils.database as db  # noqa: E402
from extensions import limiter  # noqa: E402
from utils import individual_number_v2  # noqa: E402
from utils.arsrapport import HELP_LIMIT  # noqa: E402
from utils.individual_number_v2 import (
    lock_herd_years,  # noqa: E402
    renumber_litters,  # noqa: E402
)

from tests.concurrency import WAIT, in_thread, lock_waiter, run_all, until  # noqa: E402
from tests.ht_helpers import ht_row  # noqa: E402
from tests.test_registration_undo_api import UndoTest  # noqa: E402

URL = "/api/v2/breeding/renumber-explanation"


class ExplanationTest(UndoTest):
    """G1's 2025: kull 1 born 3 March, kull 2 born 10 May with two registered rabbits."""

    def setUp(self):
        super().setUp()
        self.manager_client = self._client("man")
        self.first = self._litter(date(2025, 3, 3), 1)
        self.later = self._litter(date(2025, 5, 10), 2)
        self.kits = [self._kit(self.later, f"G1-252{n}") for n in (1, 2)]
        self.mother, self.father = self.parents[0], self.parents[1]

    def _kit(self, litter, number, **fields):
        kit = db.Individual.create(
            origin_herd=self.herds[0], breeding=litter, number=number, certificate=f"SC-{number}", **fields
        )
        ht_row("BIRTH", herd=self.herds[0], individual=kit, herd_tracking_date=litter.birth_date)
        return kit

    def _explain(self, client=None, **query):
        query = {"herd": "G1", "birth_date": "2025-04-12", **query}
        response = (client or self.manager_client).get(URL, query_string=query)
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def _new_litter(self, client=None):
        return self._explain(client, mother=self.mother.id, father=self.father.id, litter_size=4)

    def _order_after(self, saved_id):
        """What Numrera om shows once the litter is saved: check-order's list, without the litter itself."""
        response = self.manager_client.get("/api/v2/breeding/check-order", query_string={"herd": "G1", "year": 2025})
        self.assertEqual(response.status_code, 200, response.get_json())
        return [c for c in response.get_json()["conflicts"] if c["breeding_id"] != saved_id]


class TestExplanation(ExplanationTest):
    def test_a_taken_number_explains_the_renumber_with_the_list_check_order_gives_after_the_save(self):
        """T11: det tagna numret ger förklaringen, med samma lista som efter + Ny kull (max + 1)."""
        written = db.Breeding.select().count()
        answer = self._new_litter()
        self.assertEqual(db.Breeding.select().count(), written)  # the savepoint is rolled back
        self.assertTrue(answer["blocked"])
        self.assertEqual(answer["title"], "Kullen ska ha nummer 2, och kullarna efter den får nya nummer")
        self.assertEqual(
            answer["why"],
            "Kullen föddes 2025-04-12, mellan kull 1 (född 2025-03-03) och kull 2 (född 2025-05-10). Kullarna "
            "numreras i den ordning de föddes, så årets kullar måste numreras om.",
        )
        self.assertEqual(answer["summary"], "Numren ändras på 2 registrerade kaniner i 1 kull.")
        moved = [(r["number"], r["new_number"]) for r in answer["litters"][0]["rabbits"]]
        self.assertEqual(moved, [("G1-2521", "G1-2531"), ("G1-2522", "G1-2532")])
        self.assertEqual(
            answer["link"],
            {
                "herd": "G1",
                "year": 2025,
                "mother": self.mother.id,
                "father": self.father.id,
                "birth_date": "2025-04-12",
                "litter_size": 4,
                "mating": None,
            },
        )
        self.assertEqual((answer["manager"], answer["may_renumber"], answer["taken"]), (True, True, []))
        self.assertEqual(self._explain(mother="G1-1911", father="G2-1711", litter_size=4), answer)  # as the form names
        # The real + Ny kull: the mating, then its birth, which takes max + 1 when no number fits
        mating = da.register_breeding(
            {"breeding_herd": "G1", "mother": "G1-1911", "father": "G2-1711", "date": "2025-03-12"}, self.manager.uuid
        )
        self.assertEqual(mating["status"], "success", mating)
        birth = da.register_birth(
            {"id": mating["breeding_id"], "date": "2025-04-12", "litter_size": 4}, self.manager.uuid, new_litter=True
        )
        self.assertEqual((birth["status"], birth["litter_number"]), ("success", 3), birth)
        self.assertEqual(answer["litters"], self._order_after(mating["breeding_id"]))

    def test_a_gap_and_litter_1_take_their_number_without_a_renumber(self):
        self.later.litter_number = 3
        self.later.save()
        self.assertEqual(self._new_litter(), {"blocked": False})  # 2 is free between 1 and 3
        self.assertEqual(self._explain(birth_date="2025-02-01", mother=self.mother.id)["blocked"], True)
        db.Breeding.delete().where(db.Breeding.id == self.first.id).execute()  # the year begins on kull 3
        self.assertEqual(self._explain(birth_date="2025-02-01", mother=self.mother.id), {"blocked": False})

    def test_a_year_out_of_order_is_explained_also_when_a_free_number_fits(self):
        """T11: ett år i oordning där ett ledigt nummer passar ger förklaringen och visar oordningen."""
        self.first.birth_date = date(2025, 6, 1)  # kull 1 born after kull 2
        self.first.save()
        answer = self._explain(birth_date="2025-08-01", mother=self.mother.id, father=self.father.id)
        self.assertTrue(answer["blocked"])
        self.assertEqual(
            [(c["current_litter_number"], c["suggested_litter_number"]) for c in answer["litters"]], [(2, 1), (1, 2)]
        )

    def test_an_open_mating_gets_the_birth_and_its_id_goes_in_the_link(self):
        """T11: en öppen parning med kullnummer ger förklaringen; länken har parningens id."""
        mating = db.Breeding.create(
            breeding_herd_id=self.herds[0],
            mother=self.mother,
            father=self.father,
            breed_date=date(2025, 3, 11),
            litter_number=3,  # a renumber gave it one: counted from 10 April, before kull 2, so out of order
        )
        answer = self._explain(mother=self.mother.id, father=self.father.id)
        self.assertEqual(answer["link"]["mating"], mating.id)
        self.assertEqual(db.Breeding.get_by_id(mating.id).birth_date, None)  # rolled back
        birth = da.register_birth(
            {"id": mating.id, "date": "2025-04-12", "litter_size": 4}, self.manager.uuid, new_litter=True
        )
        self.assertEqual(birth["status"], "success", birth)
        self.assertEqual(answer["litters"], self._order_after(mating.id))

    def test_a_mating_deleted_before_the_years_lock_is_a_409(self):
        """Granskning: parningen valdes före årets lås och togs bort innan låset."""
        mating = db.Breeding.create(
            breeding_herd_id=self.herds[0], mother=self.mother, father=self.father, breed_date=date(2025, 3, 11)
        )
        mating.litter_number = 3  # numbered by a renumber: the year waits for one
        mating.save()
        real = individual_number_v2.lock_herd_years

        def deleted_first(*args, **kwargs):
            db.Breeding.delete().where(db.Breeding.id == mating.id).execute()
            return real(*args, **kwargs)

        with mock.patch.object(individual_number_v2, "lock_herd_years", side_effect=deleted_first):
            query = {"herd": "G1", "birth_date": "2025-04-12", "mother": self.mother.id, "father": self.father.id}
            response = self.manager_client.get(URL, query_string=query)
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "changed"), response.get_json())

    def test_a_litter_without_a_number_leads_straight_to_numrera_om(self):
        """T11: kullen utan nummer länkar direkt till Numrera om."""
        unnumbered = self._litter(date(2025, 4, 12), None, mother=self.mother, father=self.father)
        answer = self._explain(breeding_id=unnumbered.id, birth_date="2026-01-15")  # the litter's own date counts
        self.assertEqual(answer["link"], {"herd": "G1", "year": 2025, "renumber": True})
        self.assertEqual((answer["mother"], answer["father"]), (self.mother.number, self.father.number))
        self.assertEqual(answer["title"], "Kullen ska ha nummer 2, och kullarna efter den får nya nummer")
        self.assertEqual(answer["litters"], self._order_after(unnumbered.id))

    def test_a_new_number_a_rabbit_outside_the_list_has_is_named(self):
        """T11: ett nytt nummer som en kanin utanför listan bär nämns."""
        db.Individual.create(origin_herd=self.herds[0], number="G1-2531")  # in no litter
        self.assertEqual(self._new_litter()["taken"], ["G1-2531"])

    def test_who_renumbers(self):
        """T21: genbanksansvarig och ägaren utan registrerade kaniner numrerar om; annars hjälp."""
        owner = self._new_litter(self.client)
        self.assertEqual((owner["manager"], owner["may_renumber"]), (False, False))  # registered rabbits move
        db.Individual.update(voided=True).where(db.Individual.id.in_([kit.id for kit in self.kits])).execute()
        self.assertEqual(self._new_litter(self.client)["may_renumber"], True)
        helper = db.User.get(db.User.email == "spec")
        helper.add_role("helper", self.genebanks[0].id)
        answer = self._new_litter(self._client("spec"))
        self.assertEqual((answer["manager"], answer["may_renumber"]), (False, False))  # hands the item over
        self._caretaker("skotare", "skotare")  # a caretaker of G1, as the renumber route lets them
        self.assertEqual(self._new_litter(self._client("skotare"))["may_renumber"], True)
        db.Individual.update(voided=False).where(db.Individual.id.in_([kit.id for kit in self.kits])).execute()
        self.assertEqual(self._new_litter(self._client("skotare"))["may_renumber"], False)
        other = db.Breeding.create(breeding_herd_id=self.herds[1], birth_date=date(2025, 4, 12), litter_size=3)
        query = {"herd": "G1", "birth_date": "2025-04-12", "breeding_id": other.id}
        self.assertEqual(self.manager_client.get(URL, query_string=query).status_code, 404)  # G2's litter
        da.register_user("annan", "pass")
        refused = self._client("annan").get(URL, query_string={"herd": "G1", "birth_date": "2025-04-12"})
        self.assertEqual(refused.status_code, 403)

    def test_a_born_litter_named_by_its_parents_is_explained_as_itself(self):
        """Granskning: kullen finns redan (mor, far, datum); den skapas inte en gång till (500)."""
        born = self._litter(date(2025, 4, 12), None, mother=self.mother, father=self.father)
        by_id = self._explain(breeding_id=born.id)
        by_parents = self._explain(mother=self.mother.id, father=self.father.id, litter_size=4)
        self.assertEqual(by_parents, by_id)
        self.assertEqual(by_parents["link"], {"herd": "G1", "year": 2025, "renumber": True})
        born.breeding_herd_id = self.herds[1]  # the parents' litter in another herd: not this herd's to explain
        born.save()
        query = {"herd": "G1", "birth_date": "2025-04-12", "mother": self.mother.id, "father": self.father.id}
        self.assertEqual(self.manager_client.get(URL, query_string=query).status_code, 404)

    def test_a_litter_already_numbered_lists_its_own_registered_rabbits(self):
        """Granskning (Codex): två kullar i oordning, den enda registrerade kaninen i den valda kullen."""
        db.Individual.update(voided=True).where(db.Individual.id == self.kits[1].id).execute()
        self.first.birth_date = date(2025, 6, 1)  # kull 1 born after kull 2
        self.first.save()
        answer = self._explain(self.client, breeding_id=self.later.id, birth_date="2025-05-10")
        moved = [(r["number"], r["new_number"]) for c in answer["litters"] for r in c["rabbits"]]
        self.assertEqual(moved, [("G1-2521", "G1-2511")])
        self.assertEqual(answer["summary"], "Numren ändras på 1 registrerad kanin i 1 kull.")
        self.assertEqual(answer["may_renumber"], False)  # the owner: a registered rabbit moves

    def test_the_title_never_says_none(self):
        """Granskning: en kull utan nummer som Numrera om inte numrerar (den har kaniner) i ett år i oordning."""
        unnumbered = self._litter(date(2025, 4, 12), None, mother=self.mother, father=self.father)
        db.Individual.create(origin_herd=self.herds[0], breeding=unnumbered, number="G1-2541")
        self.first.birth_date = date(2025, 6, 1)
        self.first.save()
        answer = self._explain(breeding_id=unnumbered.id)
        self.assertNotIn("None", answer["title"])

    def test_a_birth_being_saved_makes_the_explanation_busy_not_a_500(self):
        """Granskning: förklaringens provskrivning tar årets lås som födseln, och väntar kort."""
        holding, release, results = threading.Event(), threading.Event(), {}

        def hold():
            with db.DATABASE.atomic():
                lock_herd_years({(self.herds[0].id, 2025)})
                holding.set()
                release.wait(2 * WAIT)
            return "held"

        holder = in_thread(results, "holder", hold)
        holder.start()
        try:
            self.assertTrue(until(holding.is_set))
            response = self.manager_client.get(
                URL, query_string={"herd": "G1", "birth_date": "2025-04-12", "mother": self.mother.id}
            )
        finally:
            release.set()
            holder.join(2 * WAIT)
        self.assertFalse(holder.is_alive(), "the holder never let go")
        self.assertEqual((response.status_code, response.get_json()["title"]), (409, "busy"), response.get_json())

    def test_a_birth_from_a_stale_link_is_refused_when_the_matings_parents_changed(self):
        """Granskning (Codex): parning=<id> i en gammal länk; parningens far rättades sedan."""
        mating = db.Breeding.create(
            breeding_herd_id=self.herds[0], mother=self.mother, father=self.father, breed_date=date(2025, 3, 12)
        )
        shown = {"mother": self.mother.number, "father": self.father.number}
        other = db.Individual.create(origin_herd=self.herds[0], number="G1-2212", sex="male")
        db.Breeding.update(father=other).where(db.Breeding.id == mating.id).execute()  # corrected meanwhile
        body = {"date": "2025-04-12", "litter_size": 4, "parents": shown}
        refused = self.manager_client.post(f"/api/v2/breeding/{mating.id}/birth", json=body)
        self.assertEqual((refused.status_code, refused.get_json()["title"]), (409, "mating_changed"))
        self.assertIsNone(db.Breeding.get_by_id(mating.id).birth_date)
        body["parents"] = {**shown, "father": other.number}
        saved = self.manager_client.post(f"/api/v2/breeding/{mating.id}/birth", json=body)
        self.assertEqual(saved.status_code, 200, saved.get_json())

    def test_a_birth_reads_the_parents_after_their_lock(self):
        """Granskning: modern dör medan födseln väntar på hennes lås; datumregeln ser det."""
        mating = db.Breeding.create(
            breeding_herd_id=self.herds[0], mother=self.mother, father=self.father, breed_date=date(2025, 3, 12)
        )
        body = {
            "date": "2025-04-12",
            "litter_size": 4,
            "parents": {"mother": self.mother.number, "father": self.father.number},
        }
        holding, results = threading.Event(), {}

        def hold():
            with db.DATABASE.atomic():
                db.lock_individuals([self.mother.id])
                holding.set()
                if not until(lock_waiter):  # the birth waits for the doe
                    return "no waiter"
                db.Individual.update(death_date=date(2025, 4, 1)).where(db.Individual.id == self.mother.id).execute()
            return "died"

        def birth():
            holding.wait(WAIT)
            response = self.manager_client.post(f"/api/v2/breeding/{mating.id}/birth", json=body)
            return response.status_code, response.get_json()

        self.assertTrue(run_all(in_thread(results, "hold", hold), in_thread(results, "birth", birth)))
        self.assertEqual(results["hold"], "died")
        status, answer = results["birth"]
        self.assertEqual(status, 400, answer)
        self.assertIn("Modern är registrerad som död", answer["detail"])
        self.assertIsNone(db.Breeding.get_by_id(mating.id).birth_date)

    def test_the_link_back_shows_the_number_the_rabbit_has_after_numrera_om(self):
        """T11: "Tillbaka till" visar kaninens nya nummer när Numrera om har ändrat det."""
        url = f"/api/v2/individual/{self.kits[0].id}/nummer"
        self.assertEqual(self.manager_client.get(url).get_json()["number"], "G1-2521")
        self.first.birth_date = date(2025, 6, 1)  # kull 1 born after kull 2: the renumber swaps them
        self.first.save()
        renumber_litters("G1", 2025, confirm=True)
        self.assertEqual(self.manager_client.get(url).get_json()["number"], "G1-2511")
        da.register_user("mellerud", "pass").add_role("manager", self.genebanks[1].id)
        self.assertEqual(self._client("mellerud").get(url).status_code, 404)

    def test_the_link_back_sees_the_rabbit_as_its_page_does(self):
        """Granskning: kaninen syns där den finns nu, som på kaninens sida (data_access._visible)."""
        url = f"/api/v2/individual/{self.kits[0].id}/nummer"
        with db.DATABASE.atomic():  # an admin's register fix moved it to the other genebank, past the guard
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            ht_row("TRANSFER", herd=self.herds[2], individual=self.kits[0], herd_tracking_date=date(2025, 9, 1))
        da.register_user("mellerud", "pass").add_role("manager", self.genebanks[1].id)
        self.assertEqual(self._client("mellerud").get(url).status_code, 200)
        self.assertEqual(self.manager_client.get(url).status_code, 404)


class TestHelp(ExplanationTest):
    def _ask(self, client=None, **body):
        body = {"herd": "G1", "birth_date": "2025-04-12", "mother": self.mother.id, "father": self.father.id, **body}
        return (client or self.client).post("/api/v2/individual/hjalp", json=body)

    def test_the_owner_asks_the_genebank_to_renumber_with_the_litter_named(self):
        """T21: Få hjälp, med kullen ifylld i ärendet och utan databas-id."""
        db.User.update(email="agare@example.com").where(db.User.id == self.owner.id).execute()  # the receipt's address
        response = self._ask(text="Kullen är född före kull 2.")
        self.assertEqual(response.status_code, 200, response.get_json())
        item = db.InboxItem.get_by_id(response.get_json()["id"])
        self.assertEqual(
            (item.kind, item.herd_id, item.sender_user_id), ("meddelande", self.herds[0].id, self.owner.id)
        )
        self.assertEqual(
            item.message,
            "Registrering i G1: kullen född 2025-04-12 (mor G1-1911, far G2-1711) ska ha ett kullnummer som är taget, "
            "och registrerade kaniner får nya nummer. Årets kullar behöver numreras om. Uppfödaren skriver: Kullen är "
            "född före kull 2.",
        )
        receipt = db.MailMessage.get(db.MailMessage.kind == "inlasning.kvitto")
        self.assertEqual(receipt.params["item_id"], item.id)
        shown = self.manager_client.get(f"/api/v2/inkorg/{item.id}")  # what the queue reads: no database id
        self.assertEqual(shown.status_code, 200, shown.get_json())
        self.assertEqual(
            shown.get_json()["ref_data"],
            {"registreringshjalp": {"mother": "G1-1911", "father": "G2-1711", "born": "2025-04-12"}},
        )

    def test_an_unknown_herd_answers_as_a_refused_one(self):
        """Granskning: behörigheten först, samma svar för okänd och nekad besättning."""
        for herd in ("G9", "G2"):
            refused = self._ask(herd=herd, mother=None, father=None)
            self.assertEqual(refused.status_code, 403, (herd, refused.get_json()))
        self.assertEqual(self._ask(mother=987654).status_code, 404)  # once the herd is the user's

    def test_the_help_is_limited_per_user(self):
        """Granskning: kullens tak nycklas på det klienten anger, så ett tak per användare också."""
        limiter.reset()
        enabled = limiter.enabled
        limiter.enabled = True
        self.addCleanup(setattr, limiter, "enabled", enabled)
        self.addCleanup(limiter.reset)
        answers = [self._ask(birth_date=f"2025-04-{day:02d}").status_code for day in range(1, 31)]
        self.assertEqual(set(answers), {200})
        self.assertEqual(self._ask(birth_date="2025-05-01").status_code, 429)

    def test_at_most_five_per_litter_and_only_who_may_register(self):
        for _ in range(HELP_LIMIT):
            self.assertEqual(self._ask().status_code, 200)
        self.assertEqual(self._ask().status_code, 409)
        self.assertEqual(self._ask(birth_date="2025-04-13").status_code, 200)  # another litter
        self.assertEqual(self._ask(mother="G1-1911", father="G2-1711").status_code, 409)  # the same, by number
        self.assertEqual(self._ask(self._client("spec")).status_code, 403)  # a viewer may not register
        self.assertEqual(self._ask(mother=self.parents[2].id).status_code, 404)  # a Mellerud doe


class TestRenumberTakesAnUnnumberedLitter(ExplanationTest):
    """#484 step 5: Numrera om numbers a litter without a number that has rabbits, when asked to by its id."""

    def setUp(self):
        super().setUp()
        self.unnumbered = db.Breeding.create(
            breeding_herd_id=self.herds[0],
            mother=self.mother,
            father=self.father,
            birth_date=date(2025, 4, 12),
            litter_size=3,
        )
        self.rabbit = self._kit(self.unnumbered, "G1-2581")  # a number of no litter of the year: its place is 1

    def _order(self, include=None, client=None):
        query = {"herd": "G1", "year": 2025, **({"include": include} if include else {})}
        response = (client or self.manager_client).get("/api/v2/breeding/check-order", query_string=query)
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def _renumber(self, client=None, **body):
        body = {"herd_id": "G1", "year": 2025, "confirm": True, **body}
        return (client or self.manager_client).post("/api/v2/breeding/renumber", json=body)

    def test_the_list_takes_the_litter_only_when_asked_and_shows_its_rabbits_new_numbers(self):
        self.assertTrue(self._order()["consistent"])
        order = self._order(include=self.unnumbered.id)
        moved = {c["breeding_id"]: [(r["number"], r["new_number"]) for r in c["rabbits"]] for c in order["conflicts"]}
        self.assertEqual(
            moved,
            {
                self.unnumbered.id: [("G1-2581", "G1-2521")],
                self.later.id: [("G1-2521", "G1-2531"), ("G1-2522", "G1-2532")],
            },
        )
        self.assertNotEqual(order["digest"], self._order()["digest"])

    def test_the_renumber_numbers_it_under_the_list_shown_and_only_that_list(self):
        stale = self._renumber(include=self.unnumbered.id, expected=self._order()["digest"])
        self.assertEqual((stale.status_code, stale.get_json()["title"]), (409, "renumber_changed"))
        owner = self._renumber(self.client, include=self.unnumbered.id)
        self.assertEqual(owner.status_code, 403, owner.get_json())  # registered rabbits get new numbers
        done = self._renumber(include=self.unnumbered.id, expected=self._order(include=self.unnumbered.id)["digest"])
        self.assertEqual(done.status_code, 200, done.get_json())
        numbers = {kit.id: db.Individual.get_by_id(kit.id).number for kit in (self.rabbit, *self.kits)}
        self.assertEqual(sorted(numbers.values()), ["G1-2521", "G1-2531", "G1-2532"])
        self.assertEqual(numbers[self.rabbit.id], "G1-2521")
        self.assertEqual(db.Breeding.get_by_id(self.unnumbered.id).litter_number, 2)
        self.assertTrue(self._order()["consistent"])

    def test_a_number_without_a_place_is_refused_and_nothing_changes(self):
        db.Individual.update(number="G1-X1").where(db.Individual.id == self.rabbit.id).execute()
        refused = self.manager_client.get(
            "/api/v2/breeding/check-order", query_string={"herd": "G1", "year": 2025, "include": self.unnumbered.id}
        )
        self.assertEqual(refused.status_code, 409, refused.get_json())
        self.assertIn("G1-X1", refused.get_json()["detail"])
        self.assertEqual(self._renumber(include=self.unnumbered.id).status_code, 409)
        self.assertIsNone(db.Breeding.get_by_id(self.unnumbered.id).litter_number)

    def test_the_explanation_for_the_litter_lists_its_rabbits_and_links_to_numrera_om_with_it(self):
        answer = self._explain(breeding_id=self.unnumbered.id)
        self.assertTrue(answer["blocked"])
        self.assertEqual(answer["link"], {"herd": "G1", "year": 2025, "renumber": True, "include": self.unnumbered.id})
        mine = next(c for c in answer["litters"] if c["breeding_id"] == self.unnumbered.id)
        self.assertEqual(
            (mine["current_litter_number"], mine["suggested_litter_number"], mine["rabbits"][0]["new_number"]),
            (None, 2, "G1-2521"),
        )
        info = self.manager_client.get(f"/api/v2/breeding/{self.unnumbered.id}/litter-number").get_json()
        self.assertEqual((info["herd"], info["birth_date"], info["low"], info["high"]), ("G1", "2025-04-12", 2, 1))

    def test_a_rabbit_of_a_genebank_the_manager_does_not_manage_is_not_renumbered(self):
        """Granskning 2: i en gammal blandad kull numrerar G:s ansvarige inte om kaninen av den andra genbanken."""
        with db.DATABASE.atomic():  # as migration 71→72 left them: the guard is off for this one row
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            other = db.Individual.create(origin_herd=self.herds[2], breeding=self.unnumbered, number="G1-2582")
            ht_row("BIRTH", herd=self.herds[2], individual=other, herd_tracking_date=self.unnumbered.birth_date)
        order = self._order(include=self.unnumbered.id)
        self.assertFalse(order["may_renumber"])
        self.assertIn("en genbank där du inte är genbanksansvarig", order["renumber_info"])
        self.assertNotIn("renumber_info", self._order())  # the year without the litter: nothing stops it
        explained = self._explain(breeding_id=self.unnumbered.id)  # the correction's explanation says the same
        self.assertEqual((explained["manager"], explained["may_renumber"]), (True, False))
        self.assertEqual(explained["renumber_info"], order["renumber_info"])
        preview = self._renumber(include=self.unnumbered.id, confirm=False)
        self.assertEqual(preview.status_code, 403, preview.get_json())
        refused = self._renumber(include=self.unnumbered.id, expected=order["digest"])
        self.assertEqual(refused.status_code, 403, refused.get_json())
        numbers = [db.Individual.get_by_id(kit.id).number for kit in (self.rabbit, other, *self.kits)]
        self.assertEqual(numbers, ["G1-2581", "G1-2582", "G1-2521", "G1-2522"])
        self.assertIsNone(db.Breeding.get_by_id(self.unnumbered.id).litter_number)
        admin = self._client("admin").post(
            "/api/v2/breeding/renumber",
            json={
                "herd_id": "G1",
                "year": 2025,
                "confirm": True,
                "include": self.unnumbered.id,
                "expected": order["digest"],
            },
        )
        self.assertEqual(admin.status_code, 200, admin.get_json())
        self.assertEqual(db.Individual.get_by_id(other.id).number, "G1-2522")


class TestLitterNumberChecksEveryRabbit(ExplanationTest):
    """Granskning 2.1: Lås upp kullnumret på en kull prövar rätten för varje kanin som följer kullen."""

    def test_a_rabbit_of_another_genebank_keeps_its_number_unless_the_admin_changes_it(self):
        with db.DATABASE.atomic():  # an old mixed litter, as migration 71→72 left them
            db.DATABASE.execute_sql("SET LOCAL session_replication_role = replica")
            other = db.Individual.create(origin_herd=self.herds[2], breeding=self.later, number="G1-2523")
            ht_row("BIRTH", herd=self.herds[2], individual=other, herd_tracking_date=self.later.birth_date)
        url = f"/api/v2/breeding/{self.later.id}/litter-number"
        info = self.manager_client.get(url).get_json()
        self.assertEqual((info["low"], info["high"], info["may_change"]), (2, None, False))  # 3 would be allowed
        self.assertIn("en genbank där du inte är genbanksansvarig", info["renumber_info"])
        refused = self.manager_client.patch(url, json={"litter_number": 3, "expected_renumbered": 3})
        self.assertEqual((refused.status_code, refused.get_json()["detail"]), (403, info["renumber_info"]))
        numbers = [db.Individual.get_by_id(kit.id).number for kit in (*self.kits, other)]
        self.assertEqual(
            (numbers, db.Breeding.get_by_id(self.later.id).litter_number), (["G1-2521", "G1-2522", "G1-2523"], 2)
        )
        admin = self._client("admin")
        self.assertTrue(admin.get(url).get_json()["may_change"])
        done = admin.patch(url, json={"litter_number": 3, "expected_renumbered": 3})
        self.assertEqual(done.status_code, 200, done.get_json())
        numbers = [db.Individual.get_by_id(kit.id).number for kit in (*self.kits, other)]
        self.assertEqual(numbers, ["G1-2531", "G1-2532", "G1-2533"])
