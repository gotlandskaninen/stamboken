"""A certificate on a litter with more kits alive in the kullista than at 6 weeks marks those too many as dead (#931).

isort:skip_file
"""

import os
from datetime import date, timedelta
from unittest import mock

os.environ.setdefault("AUTHCONFIGFILE", os.path.join(os.path.dirname(__file__), "auth.ini.test"))

import utils.database as db  # noqa: E402
import utils.inbox as inbox  # noqa: E402
import utils.mail as mail  # noqa: E402

from tests.test_annonser_migration import make_ad  # noqa: E402
from tests.test_arsrapport_add_rabbit import AddRabbitTest  # noqa: E402
from tests.test_certificates_v2_api import CertV2Mixin  # noqa: E402
from tests.test_inbox_provspara import TrialTest  # noqa: E402
from tests.test_registration import URL  # noqa: E402
from tests.test_roster_numbers import KIT, RosterNumbersTest, number  # noqa: E402

ONE = "1 unge i kullistan markeras som död, så att kullen har 4 levande efter 6 veckor."
ALIVE = ["undecided"] * 5


class RosterDeathsTest(RosterNumbersTest):
    def setUp(self):
        super().setUp()
        self.litter = self._litter(litter_size=5, litter_size6w=4)
        self._login()

    def _rows(self, litter=None, fates=ALIVE, **details):
        """Empty rows: nothing tells them apart."""
        return [
            db.Bunny.create(breeding=litter or self.litter, slot_order=n, fate=fate, **details)
            for n, fate in enumerate(fates, start=1)
        ]

    def told(self, count=1, alive=4, **chosen):
        return {"mark_dead": {"litter": self.litter.id, "count": count, "alive": alive, **chosen}}

    def _fates(self, rows):
        return [db.Bunny.get_by_id(row.id).fate for row in rows]

    def _register(self, status=201, **body):
        response = self.client.post(URL, json=self._body(self.litter, **body))
        self.assertEqual(response.status_code, status, response.get_json())
        return response.get_json()


class TestEmptyRows(RosterDeathsTest):
    def test_without_what_the_form_told_it_is_refused_as_before_with_what_would_be_marked(self):
        rows = self._rows()
        before = self._written()
        answer = self._register(422)
        self.assertEqual((answer["title"], answer["must_mark_dead"]), ("roster_alive_exceeds_6w", 1))
        self.assertIn("Markera 1 kanin som död innan", answer["detail"])
        self.assertEqual(answer["mark_dead"], {**self.told()["mark_dead"], "rows": None, "text": ONE})
        self.assertEqual((self._fates(rows), self._written()), (ALIVE, before))

    def test_the_last_are_marked_and_never_the_rabbits_own(self):
        rows = self._rows()
        self._register(position=5, **self.told())
        self.assertEqual(self._fates(rows), ["undecided"] * 3 + ["died", "registered"])

    def test_several_from_the_last(self):
        db.Breeding.update(litter_size6w=2).where(db.Breeding.id == self.litter.id).execute()
        rows = self._rows()
        self.assertIn("3 ungar i kullistan markeras som döda", self._register(422)["mark_dead"]["text"])
        self._register(**self.told(3, 2))
        self.assertEqual(self._fates(rows), ["registered", "undecided", "died", "died", "died"])

    def test_the_named_row_of_the_kullista_is_never_marked(self):
        rows = self._rows()
        response = self._promote(rows[4], paper_number=number(5), sex="female", color="bleighe", **self.told())
        self.assertEqual(response.status_code, 201, response.get_json())
        self.assertEqual(self._fates(rows), ["undecided"] * 3 + ["died", "registered"])

    def test_what_has_changed_since_it_was_told_is_told_again(self):
        rows = self._rows(fates=[*ALIVE, "undecided"])
        for stale in (self.told(1, 4), self.told(2, 3)):
            with self.subTest(stale):
                answer = self._register(409, **stale)
                self.assertEqual((answer["title"], answer["mark_dead"]["count"]), ("mark_dead_changed", 2))
        self.assertEqual(self._fates(rows), ["undecided"] * 6)

    def test_a_malformed_field_is_a_bad_request(self):
        rows = self._rows()
        for wrong in (True, 1, [], {}, {"count": True, "alive": 4}, {"count": 1, "alive": 4, "rows": 3}):
            with self.subTest(wrong):
                self.assertEqual(self._register(400, mark_dead=wrong)["field"], "mark_dead")
        self.assertEqual(self._fates(rows), ALIVE)

    def test_a_litter_that_agrees_marks_nothing(self):
        rows = self._rows(fates=[*ALIVE[:4], "died"])
        self._register(**self.told())
        self.assertEqual(self._fates(rows), ["registered", *ALIVE[:3], "died"])

    def test_the_certificate_of_a_marked_kit_moves_the_mark(self):
        """The empty rows could not be told apart: the next certificate shows that the marked one lives."""
        rows = self._rows()
        self._register(**self.told())
        answer = self._register(422, position=5)
        self._register(position=5, mark_dead={key: answer["mark_dead"][key] for key in ("litter", "count", "alive")})
        self.assertEqual(self._fates(rows), ["registered", "undecided", "undecided", "died", "registered"])

    def test_registered_rabbits_alone_too_many_is_refused(self):
        db.Breeding.update(litter_size6w=1).where(db.Breeding.id == self.litter.id).execute()
        rows = self._rows(fates=["undecided", "undecided"])
        db.Breeding.update(litter_size6w=2).where(db.Breeding.id == self.litter.id).execute()
        self._register()
        db.Breeding.update(litter_size6w=1).where(db.Breeding.id == self.litter.id).execute()
        self._register(422, position=2, **self.told(1, 1))
        self.assertEqual(self._fates(rows), ["registered", "undecided"])


class TestToldApart(RosterDeathsTest):
    def setUp(self):
        super().setUp()
        self.rows = self._rows(**KIT)
        db.Bunny.update(label="Cia", fate="kept_unregistered").where(db.Bunny.id == self.rows[1].id).execute()

    def test_the_kits_to_choose_from_are_described_and_the_rabbits_own_is_not_among_them(self):
        offer = self._register(422)["mark_dead"]
        self.assertEqual([row["id"] for row in offer["rows"]], [row.id for row in self.rows[1:]])
        self.assertEqual(offer["rows"][0]["name"], "Unge 2")
        self.assertEqual(offer["rows"][0]["text"], f"Unge 2 ({number(2)}): Cia, hona, bleighe, behålls oregistrerad")
        self.assertIn("Välj vilken unge som är död.", offer["text"])

    def test_the_chosen_kit_is_marked(self):
        self._register(**self.told(rows=[self.rows[2].id]))
        self.assertEqual(self._fates(self.rows), ["registered", "kept_unregistered", "died", "undecided", "undecided"])

    def test_a_wrong_choice_marks_nothing(self):
        own, other = self.rows[0].id, self._rows(self._litter(litter_number=2), ["undecided"])[0].id
        for chosen in ([], [own], [other], [self.rows[2].id] * 2, [self.rows[1].id, self.rows[2].id], ["x"], [{}]):
            with self.subTest(chosen):
                self._register(409, **self.told(rows=chosen))
        self.assertNotIn("died", self._fates(self.rows))

    def test_a_chosen_kit_is_never_exchanged_for_an_empty_row(self):
        chosen = self.told(rows=[self.rows[2].id])
        db.Bunny.update(observed_sex=None, observed_color=None).where(db.Bunny.id == self.rows[4].id).execute()
        offer = self._register(409, **chosen)["mark_dead"]
        self.assertEqual((offer["rows"], offer["text"]), (None, ONE))
        self.assertNotIn("died", self._fates(self.rows))

    def test_what_was_told_of_another_litter_marks_nothing_in_this(self):
        other = self._litter(litter_number=2).id
        self._register(409, **self.told(rows=[self.rows[2].id], litter=other))
        self.assertNotIn("died", self._fates(self.rows))

    def test_the_text_of_a_note_is_not_told(self):
        """A genebank helper in the inbox does not read the kullista's notes."""
        db.Bunny.update(notes="Lovad till Kim").where(db.Bunny.id == self.rows[2].id).execute()
        text = self._register(422)["mark_dead"]["rows"][1]["text"]
        self.assertEqual(text, f"Unge 3 ({number(3)}): hona, bleighe, har en anteckning")

    def test_empty_rows_are_taken_alone_when_they_suffice(self):
        db.Bunny.update(observed_sex=None, observed_color=None).where(db.Bunny.id == self.rows[2].id).execute()
        self.assertIsNone(self._register(422)["mark_dead"]["rows"])
        self._register(**self.told())
        self.assertEqual(self._fates(self.rows)[2:], ["died", "undecided", "undecided"])

    def test_a_kit_in_an_ad_is_not_empty(self):
        db.Bunny.update(observed_sex=None, observed_color=None).where(db.Bunny.id == self.rows[4].id).execute()
        db.Ad.update(breeding=self.litter).where(db.Ad.id == (ad := make_ad(self)).id).execute()
        db.AdKit.create(ad=ad, bunny=self.rows[4])
        self.assertIn("finns i en annons", self._register(422)["mark_dead"]["rows"][-1]["text"])


class TestTakenBack(RosterDeathsTest):
    def _undo(self, rabbit):
        response = self.client.post(
            f"{URL}/{rabbit['id']}/undo-registration", json={"number": rabbit["number"], "reason": "Fel kanin"}
        )
        self.assertEqual(response.status_code, 200, response.get_json())

    def test_undo_gives_the_kits_their_fate_back(self):
        rows = self._rows(**KIT)
        db.Bunny.update(fate="kept_unregistered").where(db.Bunny.id == rows[2].id).execute()
        rabbit = self._register(**self.told(rows=[rows[2].id]))["individual"]
        self.assertEqual(self._fates(rows)[2], "died")
        self.assertEqual(self.client.get(f"{URL}/{rabbit['id']}/registration").get_json()["kits_back"], 1)
        self._undo(rabbit)
        self.assertEqual(self._fates(rows), ["undecided", "undecided", "kept_unregistered", "undecided", "undecided"])

    def test_a_kit_changed_since_stays_as_it_is(self):
        rows = self._rows()
        rabbit = self._register(**self.told())["individual"]
        db.Bunny.update(fate="culled").where(db.Bunny.id == rows[4].id).execute()
        self._undo(rabbit)
        self.assertEqual(self._fates(rows), [*ALIVE[:4], "culled"])

    def test_a_death_recorded_by_hand_since_stays(self):
        rows = self._rows()
        rabbit = self._register(**self.told())["individual"]
        for fate in ("undecided", "died"):
            changed = self.client.patch(f"/api/v2/bunny/{rows[4].id}", json={"fate": fate})
            self.assertEqual(changed.status_code, 200, changed.get_json())
        self._undo(rabbit)
        self.assertEqual(self._fates(rows), [*ALIVE[:4], "died"])

    def test_both_undone_in_either_order_leaves_no_kit_dead(self):
        """The second rabbit is the kit the first one's certificate marked, and marks another."""
        for litter_number, order in ((1, (0, 1)), (2, (1, 0))):
            with self.subTest(order):
                if litter_number == 2:
                    self.litter = self._litter(litter_size=5, litter_size6w=4, litter_number=2)
                rows = self._rows(self.litter)
                rabbits = [self._register(**self.told())["individual"]]
                rabbits.append(self._register(position=5, **self.told())["individual"])
                self.assertEqual(self._fates(rows), ["registered", "undecided", "undecided", "died", "registered"])
                for n in order:
                    self._undo(rabbits[n])
                self.assertEqual(self._fates(rows), ALIVE)

    def test_a_correction_off_a_dead_row_gives_back_the_kit_marked_for_it(self):
        rows = self._rows(fates=[*ALIVE[:4], "died"])
        rabbit = self._register(position=5, **self.told())["individual"]
        self.assertEqual(self._fates(rows), ["undecided", "undecided", "undecided", "died", "registered"])
        shown = self.client.get(f"{URL}/{rabbit['id']}/registration").get_json()["values"]
        values = {**shown, "bunny_id": rows[1].id, "position": 2, "paper_number": number(2)}
        body = {"shown": shown, "values": values, "reason": "Fel rad"}
        corrected = self.client.post(f"{URL}/{rabbit['id']}/correct-registration", json=body)
        self.assertEqual(corrected.status_code, 200, corrected.get_json())
        self.assertEqual(self._fates(rows), ["undecided", "registered", "undecided", "undecided", "died"])
        self._undo(corrected.get_json()["individual"])
        self.assertEqual(self._fates(rows), [*ALIVE[:4], "died"])

    def test_undo_after_a_correction_still_takes_it_back(self):
        rows = self._rows()
        rabbit = self._register(**self.told())["individual"]
        shown = self.client.get(f"{URL}/{rabbit['id']}/registration").get_json()["values"]
        body = {"shown": shown, "values": {**shown, "sex": "male"}, "reason": "Fel kön"}
        corrected = self.client.post(f"{URL}/{rabbit['id']}/correct-registration", json=body)
        self.assertEqual(corrected.status_code, 200, corrected.get_json())
        self.assertEqual(self._fates(rows), ["registered", *ALIVE[:3], "died"])
        self._undo(rabbit)
        self.assertEqual(self._fates(rows), ALIVE)
        self._register(422)  # and the undone mark is not taken back twice


class TestTheReport(AddRabbitTest):
    def test_the_login_and_the_link_mark_what_the_form_told(self):
        for year, sign_in in ((1, self.open_link), (2, lambda: self.login("owner"))):
            with self.subTest(year):
                sign_in()
                born = date(2025, 4 + 3 * year, 10)
                litter = db.Breeding.create(
                    breeding_herd_id=self.h, mother=self.doe, father=self.buck, birth_date=born, litter_number=year,
                    breed_date=born - timedelta(days=31), litter_size=5, litter_size6w=4,
                )  # fmt: skip
                rows = [db.Bunny.create(breeding=litter, slot_order=n) for n in range(1, 6)]
                item = self.photo_item()
                kit = {
                    "birth_date": born.isoformat(),
                    "paper_number": f"G9001-25{year}1",
                    "paper_certificate": f"P-{year}",
                }
                refused = self.kit(item, **kit)
                self.assertEqual(
                    (refused.status_code, refused.get_json()["mark_dead"]["text"]), (422, ONE), refused.get_json()
                )
                done = self.kit(item, **kit, mark_dead=refused.get_json()["mark_dead"])
                self.assertEqual(done.status_code, 201, done.get_json())
                self.assertEqual(db.Bunny.get_by_id(rows[4].id).fate, "died")


class KitsInInbox(TrialTest):
    def setUp(self):
        super().setUp()
        self.kits = self.litter("G9001", "G9001-2211", "G9003-2311", date(2025, 5, 10), [], size=5)[0]
        db.Breeding.update(litter_size6w=4).where(db.Breeding.id == self.kits.id).execute()
        self.rows = [db.Bunny.create(breeding=self.kits, slot_order=n) for n in range(1, 6)]

    def fates(self):
        return [db.Bunny.get_by_id(row.id).fate for row in self.rows]

    def detail(self):
        return db.InboxEvent.select().where(db.InboxEvent.kind == "sparad").get().detail


class TestTheInbox(KitsInInbox):
    def test_a_new_rabbit_tells_it_first_and_saves_what_it_told(self):
        trial = self.trial(self.body())
        self.assertFalse(trial["refused"], trial)
        self.assertIn(ONE, trial["plan"])
        self.assertEqual(
            trial["mark_dead"], {"litter": self.kits.id, "count": 1, "alive": 4, "rows": None, "text": ONE}
        )
        self.assertEqual(self.fates(), ALIVE)
        untold = self.call("spara", self.body())
        self.assertEqual((untold.status_code, untold.get_json()["title"]), (422, "roster_alive_exceeds_6w"))
        saved = self.call("spara", self.body(mark_dead=trial["mark_dead"]))
        self.assertEqual(saved.status_code, 201, saved.get_json())
        self.assertEqual(self.fates(), ["registered", *ALIVE[:3], "died"])
        self.assertEqual(self.detail()["marked_dead"], 1)

    def test_kits_told_apart_are_chosen_in_the_form(self):
        db.Bunny.update(**KIT).where(db.Bunny.breeding == self.kits).execute()
        trial = self.trial(self.body())
        self.assertTrue(trial["refused"])
        self.assertEqual(len(trial["mark_dead"]["rows"]), 4)
        chosen = {**trial["mark_dead"], "rows": [self.rows[3].id]}
        again = self.trial(self.body(mark_dead=chosen))
        self.assertIn(ONE.replace("1 unge", "Unge 4"), again["plan"])
        self.assertEqual(again["mark_dead"]["rows"], trial["mark_dead"]["rows"])  # still there to choose among
        saved = self.call("spara", self.body(mark_dead=chosen))
        self.assertEqual(saved.status_code, 201, saved.get_json())
        self.assertEqual(self.fates(), ["registered", "undecided", "undecided", "died", "undecided"])

    def test_the_paper_certificate_of_a_rabbit_that_exists(self):
        rabbit = db.Individual.create(
            number="G9001-2511", sex="female", origin_herd=self.h["G9001"], breeding=self.kits
        )
        db.Bunny.update(individual=rabbit, fate="registered").where(db.Bunny.id == self.rows[0].id).execute()
        body = {"action": "pappersintyg", "individual": rabbit.number}
        body |= {"paper_number": rabbit.number, "paper_certificate": "620931"}
        trial = self.trial(body)
        self.assertIn(ONE, trial["plan"])
        untold = self.call("spara", body)  # as the certificate refused it before (#931)
        self.assertEqual((untold.status_code, untold.get_json()["detail"]), (400, "roster_alive_exceeds_6w"))
        saved = self.call("spara", {**body, "mark_dead": trial["mark_dead"]})
        self.assertEqual(saved.status_code, 200, saved.get_json())
        self.assertEqual(self.fates(), ["registered", *ALIVE[:3], "died"])
        self.assertEqual(self.detail()["marked_dead"], 1)


class TestTheBreederIsTold(KitsInInbox):
    """The mail to the breeder about the kits a handler's save marked."""

    def setUp(self):
        super().setUp()
        self.holder = inbox.herd_holder(self.h["G9001"].id) or self.member_of("G9001")
        db.Member.update(email="uppfodare@example.com", user=None).where(db.Member.id == self.holder.id).execute()

    def member_of(self, herd):
        membership = db.Membership.create(membership_id=f"M-{herd}", status="active")
        db.Herd.update(membership=membership).where(db.Herd.id == self.h[herd].id).execute()
        return db.Member.create(membership=membership, first_name="Una", last_name="Uppfödare", role="huvudmedlem")

    def sent_by(self, **sender):
        fields = {"sender_user": None, "member": None, "sender_address": None, "sender_authenticated": None}
        db.InboxItem.update({**fields, **sender}).where(db.InboxItem.id == self.queue_item.id).execute()

    def save_it(self, **chosen):
        trial = self.trial(self.body())
        saved = self.call("spara", self.body(mark_dead={**trial["mark_dead"], **chosen}))
        self.assertEqual(saved.status_code, 201, saved.get_json())
        return saved.get_json()["individual"]

    def mails(self, kind=inbox.KITS_MAIL):
        return list(db.MailMessage.select().where(db.MailMessage.kind == kind))

    def text(self, row):
        return mail.render(row.kind, mail.MAIL_KINDS[row.kind].build(row.params))

    def test_the_last_empty_row(self):
        self.save_it()
        (row,) = self.mails()
        self.assertEqual((row.recipient_kind, row.recipient_id), ("member", self.holder.id))
        subject, body = self.text(row)
        self.assertEqual(subject, f"En unge i din kull är markerad som död (ärende {self.queue_item.id})")
        self.assertIn("Vi har registrerat G9001-2511 i Stamboken, i kull 1 år 2025.", body)
        self.assertIn(
            "Kullen hade 4 levande efter 6 veckor, men i kullistan stod 5 ungar som levande. För att kunna registrera "
            "kaninen markerade vi en unge som död: unge 5, den sista i listan.",
            body,
        )
        self.assertIn(f"/stamboken/min-besattning?herd=G9001&tab=breeding&breeding={self.kits.id}\n", body)
        self.assertIn("Byt först till Obestämd på ungen som lever, och sedan till Död på den som dog.", body)
        self.assertNotIn("breeder_unreached", self.detail())

    def test_the_kit_the_handler_chose_is_described(self):
        db.Bunny.update(**KIT).where(db.Bunny.breeding == self.kits).execute()
        self.save_it(rows=[self.rows[3].id])
        _, body = self.text(self.mails()[0])
        self.assertIn("en unge som död: unge 4 (G9001-2514, hona, bleighe).", body)
        self.assertNotIn("i listan.", body)

    def test_an_empty_row_that_is_not_the_last_is_not_called_so(self):
        db.Bunny.update(**KIT).where(db.Bunny.id == self.rows[4].id).execute()
        self.save_it()
        self.assertIn("unge 4, den sista utan uppgifter i listan.", self.text(self.mails()[0])[1])

    def test_a_trial_and_a_litter_that_agrees_tell_nothing(self):
        self.trial(self.body())
        db.Bunny.update(fate="died").where(db.Bunny.id == self.rows[4].id).execute()
        self.assertEqual(self.call("spara", self.body()).status_code, 201)
        self.assertEqual(self.mails(), [])

    def nothing_to_tell(self, done):
        self.assertEqual(done.status_code, 200, done.get_json())
        (row,) = self.mails()
        self.assertIsNone(mail.MAIL_KINDS[row.kind].build(row.params))

    def test_nothing_to_tell_once_undone(self):
        rabbit = self.save_it()
        body = {"number": rabbit["number"], "reason": "Fel kanin"}
        self.nothing_to_tell(self.client.post(f"{URL}/{rabbit['id']}/undo-registration", json=body))

    def test_nothing_to_tell_once_the_breeder_has_changed_the_kit(self):
        self.save_it()
        self.nothing_to_tell(self.client.patch(f"/api/v2/bunny/{self.rows[4].id}", json={"fate": "undecided"}))

    def test_a_breeder_without_an_address_is_told_to_the_handler(self):
        db.Member.update(email=None).where(db.Member.id == self.holder.id).execute()
        self.save_it()
        self.assertEqual((self.mails(), self.detail()["breeder_unreached"]), ([], "G9001"))

    def test_the_handler_who_is_the_breeder_gets_no_mail(self):
        db.Member.update(user=self.manager).where(db.Member.id == self.holder.id).execute()
        self.save_it()
        self.assertEqual(self.mails(), [])
        self.assertNotIn("breeder_unreached", self.detail())

    def test_a_breeder_who_sent_it_in_hears_it_once_in_the_mail_that_it_is_done(self):
        self.sent_by(sender_address="Uppfodare@example.com", sender_authenticated=True, herd=self.h["G9001"])
        self.save_it()
        (row,) = self.mails()
        with self.assertRaises(mail.Later):
            mail.MAIL_KINDS[row.kind].build(row.params)
        item = db.InboxItem.get_by_id(self.queue_item.id)
        db.InboxDocument.update(done_at=inbox.now()).where(db.InboxDocument.item == item).execute()
        inbox.close_if_done(item, self.manager)
        (closing,) = self.mails("inlasning.klar")
        self.assertIsNone(mail.MAIL_KINDS[row.kind].build(row.params))
        # as the queue leaves it, also when its turn comes before the other's
        db.MailMessage.update(status="cancelled", last_error=mail.MAIL_NO_LONGER_RELEVANT).where(
            db.MailMessage.id == row.id
        ).execute()
        _, body = self.text(closing)
        self.assertIn("G9001-2511", body)
        self.assertIn("markerade vi en unge som död: unge 5, den sista i listan.", body)
        self.assertEqual([m["kind"] for m in inbox.item_mails(item)], ["inlasning.klar"])

    def test_a_breeder_who_sent_it_in_waits_a_day_at_most(self):
        self.sent_by(sender_address="uppfodare@example.com", sender_authenticated=True)
        self.save_it()
        (row,) = self.mails()
        later = inbox.now() + inbox.TELL_WITHIN
        with mock.patch.object(inbox, "now", return_value=later):
            self.assertIn("unge 5", self.text(row)[1])
        self.assertEqual(inbox.item_mails(self.queue_item)[0]["to"], "breeder")
        db.MailMessage.update(status="sent").where(db.MailMessage.id == row.id).execute()
        self.assertEqual(inbox._kits_for_sender(self.queue_item), [])  # told


class TestTheDigitalCertificate(CertV2Mixin, RosterDeathsTest):
    def test_the_rabbits_page_tells_it_and_issues(self):
        self._start_mock_aws()
        self.client.get("/api/logout")
        self._login("owner")
        rows = self._rows()
        rabbit = db.Individual.create(
            number=number(1), origin_herd=self.herds[0], breeding=self.litter, sex="female", color=db.Color.get()
        )
        db.Breeding.update(mother=self.parents[0], father=self.parents[1]).where(
            db.Breeding.id == self.litter.id
        ).execute()
        db.Bunny.update(individual=rabbit, fate="registered").where(db.Bunny.id == rows[0].id).execute()
        url = f"/api/v2/certificates/issue/{rabbit.number}"
        refused = self.client.post(url, json={"id": rabbit.id})
        answer = refused.get_json()
        self.assertEqual((refused.status_code, answer["detail"]), (400, "roster_alive_exceeds_6w"))
        self.assertEqual((answer["must_mark_dead"], answer["mark_dead"]["text"]), (1, ONE))
        stale = self.client.post(url, json={"id": rabbit.id, **self.told(2)})
        self.assertEqual((stale.status_code, stale.get_json()["mark_dead"]["count"]), (409, 1))
        issued = self.client.post(url, json={"id": rabbit.id, **self.told()})
        self.assertEqual(issued.status_code, 201, issued.get_json())
        self.assertEqual(self._fates(rows), ["registered", *ALIVE[:3], "died"])
        self.assertIsNotNone(db.Individual.get_by_id(rabbit.id).digital_certificate)
