"""
The public rabbit ads (#60): who may advertise, how long an ad lives, publishing, changing and ending it.

Whether an ad applies (the right is left, its rabbits still live in its herd) is computed when it is read: a sale
writes nothing here. Lock order: a litter ad's litter row first (#60: a registration or an undo holds it before it
locks rabbits, and a removed litter holds it while its ads follow), then the ads' rows by id, then the rabbits in one
sorted ``lock_individuals`` call, then membership and user, then the mail rows by id.
"""

import io
import logging
import re
import zipfile
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from peewee import JOIN, Case, OperationalError, fn
from psycopg2.errors import DeadlockDetected, LockNotAvailable

import utils.settings as settings
from utils import genetics_service, mail, orter, rabbit_photo
from utils.buyer_mail import sv_date
from utils.certificate_lifecycle import CertState
from utils.genetics import MAX_RABBIT_AGE_DAYS
from utils.herd_tracking import HerdTrackingInvalid, reject_contact_details
from utils.inbox import RABBIT_RENUMBERED, checked_at
from utils.inbox_reconcile import placeholder
from utils.matrikel import grant_is_active
from utils.report_code import mail_addresses
from utils.work_list import SEX_LABEL

from utils.database import (  # isort: skip
    DB_PROXY,
    OUTSIDE_GENEBANK_HERDS,
    Ad,
    AdKit,
    AdMessage,
    AdPhoto,
    AdRabbit,
    AuditLog,
    Breeding,
    Bunny,
    Color,
    Genebank,
    Herd,
    HerdAccessGrant,
    Individual,
    MailMessage,
    Member,
    MemberPreviousAddress,
    Membership,
    RabbitPhoto,
    User,
    latest_ht_per_individual,
    lock_individuals,
    not_voided,
    snapshot_read,
)

logger = logging.getLogger(__name__)

LIFETIME = timedelta(days=90)
MAX_BODY = 2000
MAX_RABBITS = 20
MAX_PRICE = 100000
MAX_LISTED = 200
BUSY = "Annonsen ändras av någon annan just nu. Försök igen om en stund."
MAIL_WAIT = "10s"  # how long `end` waits for a mail that is being handed over
MAIL_BUSY = "Ett mejl om annonsen skickas just nu. Försök igen om en stund."
OTHER_ACCOUNT = "Ett annat konto är inloggat nu."
TOO_MANY = "Det har gjorts för många försök. Försök igen senare."
NO_RIGHT = "Du har inte längre rätt till besättningen. Du kan bara ta bort annonsen."
NO_RABBIT = "Annonsen har ingen kanin som kan säljas. Välj en kanin."
NO_MEMBERSHIP = "Ditt medlemskap är inte aktivt. Du kan bara ta bort annonsen."
MAX_TITLE = 80
KOHAREN_CONTACT = "Koharens läsare behöver ditt telefonnummer eller din e-post. Kryssa för något av dem."
_SOLD_IN_PRINT = {
    "besattning": "Säljs till genbanksbesättningar.",
    "medlem": "Säljs till medlemmar.",
    "alla": "Säljs till alla.",
}
BOTH_BREEDS = "bada"  # a wanted ad's genebank is then NULL
# a wanted ad has no rabbits, price or audience of its own; a sale ad's title and breed come from its rabbits
_NOT_FOR = {
    "sok": ("individuals", "litter", "kits", "price", "audience", "show_number", "photos"),
    "salj": ("title", "breed"),
}
FOR_SALE_FATES = ("undecided", "kept_unregistered")
NO_LITTER = "Kullen finns inte."
NO_KITS = "Välj minst en unge."
LITTER_TAKEN = "Kullen finns redan i en annan annons."
# the lists a caller sends: of rabbits, or of a litter's kits
_CHOICES = {
    "individuals": ("Välj kaniner i listan.", "Välj högst 20 kaniner i en annons.", "Samma kanin är vald två gånger."),
    "kits": ("Välj ungar i listan.", "Välj högst 20 ungar i en annons.", "Samma unge är vald två gånger."),
}
AUDIENCES = ("besattning", "medlem", "alla")
TICKS = ("show_phone", "show_email", "show_number")

# A herd or rabbit number: written together in either case (G1274, m902-2603; not "6 m2" or "3 m3"), spaced or
# hyphenated only with a capital and three digits (G 1274), as grams and metres are small letters.
# shortcut: "G 12" and "g 1274" pass; tighten if sellers write numbers that way.
_NUMBER = re.compile(r"(?<!\w)(?:(?!(?-i:m)[23](?![\w-]))[gm]\d+|(?-i:[GM])[ -]\d{3,})", re.IGNORECASE)
CONTACT_IN_TEXT = (
    "Skriv inte telefonnummer, e-post, individnummer eller besättningsnummer i texten. "
    "Vill du visa telefon eller e-post kryssar du i rutan längre ned."
)


class AdError(Exception):
    """A refused ad change: `status`, `detail` and `field` of the RFC 9457 problem."""

    def __init__(self, status, detail, field=None):
        super().__init__(detail)
        self.status, self.detail, self.field = status, detail, field


def active_member(user):
    """The account's person row (at most one, idx_member_user_unique), if it and its membership are active."""
    if user is None or user.id is None:
        return None
    return (
        Member.select()
        .join(Membership)
        .where(Member.user == user.id, Member.end_date.is_null(True), Membership.membership_status == "active")
        .first()
    )


def member_has_right(member, herd):
    """Main member of the herd's membership, or a valid grant to it. Never the old roles in `privileges`."""
    if herd.herd in OUTSIDE_GENEBANK_HERDS:
        return False
    person = (
        Member.select(Member, Membership)
        .join(Membership)
        .where(Member.id == member.id, Member.end_date.is_null(True), Membership.membership_status == "active")
        .first()
    )
    if person is None:
        return False
    if person.role == "huvudmedlem" and person.membership_id == herd.membership_id:
        return True
    grant = HerdAccessGrant.get_or_none(HerdAccessGrant.member == person.id, HerdAccessGrant.herd == herd.id)
    return grant is not None and grant_is_active(grant)


def has_right(ad):
    """Whether the advertiser may still have the ad. A wanted ad needs only the membership."""
    if ad.kind != "sok":
        if ad.breeding_id and ad.breeding.breeding_herd_id_id != ad.herd_id:  # the right is the litter's herd's
            return False
        return member_has_right(ad.advertiser, ad.herd)
    return (
        Member.select()
        .join(Membership)
        .where(Member.id == ad.advertiser_id, Member.end_date.is_null(True), Membership.membership_status == "active")
        .exists()
    )


def no_right(ad):
    return NO_MEMBERSHIP if ad.kind == "sok" else NO_RIGHT


def advertiser_for(user, herd):
    """The person row of `user` that gives the right to `herd`, or None."""
    member = active_member(user)
    return member if member and member_has_right(member, herd) else None


def _is_manager(user, genebank_id):
    return bool(user.is_admin or genebank_id in (user.is_manager or []))


def _is_member_or_staff(user):
    """Who sees numbers, and may answer an ad to "medlem": an active member, a genebank manager or an admin."""
    return user is not None and bool(user.is_admin or user.is_manager or active_member(user))


def _herds_of(member, *where):
    """The herds `member` has the right to, among those that match `where`."""
    own = [member.membership_id] if member.role == "huvudmedlem" else []  # `== None` would match unowned herds
    granted = HerdAccessGrant.select(HerdAccessGrant.herd).where(HerdAccessGrant.member == member.id)
    # only the herds that could give the right: this is asked for every ad in a list
    herds = Herd.select().where(Herd.membership.in_(own) | Herd.id.in_(granted), *where)
    return [herd for herd in herds if member_has_right(member, herd)]


def _buys_as_breeder(user, genebank_id):
    """Whether `user` may answer an ad to "besattning" of this genebank."""
    if _is_manager(user, genebank_id):
        return True
    member = active_member(user)
    return bool(member and _herds_of(member, Herd.genebank == genebank_id, Herd.is_active))


def _in_audience(audience, signed_in, member, breeder):
    """Whether the seller sells to a reader. `member` and `breeder` are asked only when the audience needs them."""
    if audience == "alla":
        return True
    if not signed_in or audience is None:
        return False
    return member() if audience == "medlem" else breeder()


def may_contact(user, ad):
    """Whether `user` (None: not signed in) is among those the seller sells to. A wanted ad is for members alone."""
    if ad.kind == "sok":
        return active_member(user) is not None
    return _in_audience(
        ad.audience,
        user is not None,
        lambda: _is_member_or_staff(user),
        lambda: _buys_as_breeder(user, ad.genebank_id),
    )


def member_address(member, now):
    """Where mail to a seller or buyer goes: the matrikel's address the queue can send to, never User.email."""
    return next((a for a in mail_addresses(member, now) if mail.is_address(a)), None)


def _printed_contact(member, show_phone, show_email, now):
    """(phone, e-mail) as Koharen prints them; None for one that is not ticked or not there."""
    phone = (member.phone or "").strip() if show_phone else None
    return phone or None, member_address(member, now) if show_email else None


def advertiser_address(params):
    """The login address of a mail to an ad's advertiser; its link is made for the same one."""
    ad = Ad.get_or_none(Ad.id == params["ad_id"])
    return member_address(ad.advertiser, _now()) if ad else None


def check_text(text):
    """What is wrong with a text that anyone can read, or None."""
    try:
        reject_contact_details(text)
    except HerdTrackingInvalid:
        return CONTACT_IN_TEXT
    return CONTACT_IN_TEXT if _NUMBER.search(text or "") else None


def _manages(user, ad):
    """An admin, or a manager of the ad's genebank; of any when the ad is for both breeds."""
    if ad.genebank_id is None:
        return bool(user.is_admin or user.is_manager)
    return _is_manager(user, ad.genebank_id)


def removes_as(user, ad):
    """ "egen" (the advertiser, also without the right, or another with it), "forening", or None."""
    if user is None or user.id is None:
        return None
    if ad.advertiser.user_id == user.id or (ad.kind != "sok" and advertiser_for(user, ad.herd)):
        return "egen"
    return "forening" if _manages(user, ad) else None


def _now():
    return datetime.now(timezone.utc)


def _published_with_right(ad, now):
    return bool(ad.published_at and not ad.ended_at and ad.expires_at > now and has_right(ad))


def _holds(rabbit, herd_id):
    """Lives, is not undone and is in the herd."""
    if rabbit.voided or not rabbit.alive:
        return False
    herd = rabbit.current_herd  # None: legacy rows without a herd
    return herd is not None and herd.id == herd_id


def _sellable(rabbit, herd_id):
    """_holds, and has the certificate every advertised rabbit must have."""
    return _holds(rabbit, herd_id) and _certificate(rabbit) is not None


def _listed(ad):
    """The ids of the ad's rows, also of rabbits that do not apply now."""
    query = AdRabbit.select(AdRabbit.individual).where(AdRabbit.ad == ad.id).order_by(AdRabbit.position)
    return [row.individual_id for row in query]


def _rabbits(ids):
    """The rabbits that exist among `ids`, in that order."""
    found = {i.id: i for i in Individual.select().where(Individual.id.in_(ids))}
    return [found[i] for i in ids if i in found]


def _others(ad, ids, now):
    """The other ads, published with the right left, of the same herd that list any of `ids`: (ad, rabbit id)."""
    query = (
        AdRabbit.select(AdRabbit, Ad)
        .join(Ad)
        .where(
            AdRabbit.individual.in_(ids),
            Ad.id != ad.id,
            Ad.herd == ad.herd_id,
            Ad.published_at.is_null(False),
            Ad.ended_at.is_null(True),
            Ad.expires_at > now,
        )
    )
    return [(row.ad, row.individual_id) for row in query if _published_with_right(row.ad, now)]


def applying(ad, now=None):
    """The ad's rabbits that apply now, in position order. One in a newer live ad applies there only."""
    ids = _listed(ad)
    newer = set()
    if ad.published_at:
        mine = (ad.published_at, ad.id)
        newer = {i for other, i in _others(ad, ids, now or _now()) if (other.published_at, other.id) > mine}
    return [r for r in _rabbits(ids) if r.id not in newer and _sellable(r, ad.herd_id)]


def _for_sale(bunny):
    return bunny.individual_id is None and bunny.fate in FOR_SALE_FATES


def _litter_kits(breeding_id, ad=None):
    """The litter's roster in its order; with `ad` only the kits listed in it."""
    kits = Bunny.select().where(Bunny.breeding == breeding_id).order_by(Bunny.slot_order, Bunny.id)
    return list(kits.where(Bunny.id.in_(AdKit.select(AdKit.bunny).where(AdKit.ad == ad.id))) if ad else kits)


def _listed_kits(ad):
    """The ids of the litter ad's rows, also of kits that do not apply now, in the litter's order."""
    return [b.id for b in _litter_kits(ad.breeding_id, ad)]


def _offered(ad):
    """The listed kits that are for sale."""
    return [b for b in _litter_kits(ad.breeding_id, ad) if _for_sale(b)]


def _other_litter_ads(ad, now):
    """The other ads of the litter, published with the right left. A resting one counts: its kits can come back."""
    query = Ad.select().where(
        Ad.breeding == ad.breeding_id,
        Ad.id != ad.id,
        Ad.published_at.is_null(False),
        Ad.ended_at.is_null(True),
        Ad.expires_at > now,
    )
    return [other for other in query if _published_with_right(other, now)]


def _litter_taken(ad):
    """The litter is another's: a newer ad's, or any published one's while `ad` is a draft."""
    others = _other_litter_ads(ad, _now())
    return any(not ad.published_at or (o.published_at, o.id) > (ad.published_at, ad.id) for o in others)


def applying_kits(ad):
    """The litter ad's kits that apply now: no kits when a newer ad has taken the litter."""
    return [] if ad.published_at and _litter_taken(ad) else _offered(ad)


def _born(litter):
    return bool(litter.birth_date and litter.birth_date <= date.today())


def _complete(litter):
    """Born, with mother and father: a litter ad always names both (Jonas 2026-12-27)."""
    return bool(_born(litter) and litter.mother and litter.father)


def is_live(ad, now=None):
    now = now or _now()
    if not _published_with_right(ad, now):
        return False
    if ad.kind == "sok":
        return True
    if ad.breeding_id:
        return _complete(ad.breeding) and bool(applying_kits(ad))
    return bool(applying(ad, now))


def live_or_error(ad_id):
    ad = Ad.get_or_none(Ad.id == ad_id)
    if ad is None or not is_live(ad):
        raise AdError(404, "Annonsen finns inte längre.")
    return ad


def live_ads(now=None):
    """The public ads, newest first."""
    now = now or _now()
    where = [Ad.published_at.is_null(False), Ad.ended_at.is_null(True), Ad.expires_at > now]
    listed = []
    # shortcut: a few queries per ad; select in SQL if the list gets slow
    for ad in Ad.select().where(*where).order_by(Ad.published_at.desc(), Ad.id.desc()):
        if is_live(ad, now):
            listed.append(ad)
            if len(listed) == MAX_LISTED:
                break
    return listed


def _bad(field, detail):
    return AdError(400, detail, field)


def _storable(text):
    """A string the database takes: not NUL, nor a lone surrogate (half an emoji)."""
    return isinstance(text, str) and not any(c == "\0" or "\ud800" <= c <= "\udfff" for c in text)


def _clean(fields):
    """The values of the columns named in `fields`, and the rabbit ids or None. Everything comes from JSON."""
    if not isinstance(fields, dict):
        raise _bad(None, "Formuläret kunde inte läsas. Ladda om sidan och försök igen.")
    values, ids = {}, None
    litter = fields.get("litter")
    if "individuals" in fields and (litter is not None or "kits" in fields):
        raise _bad("litter", "Välj antingen en kull eller kaniner, inte båda.")
    if litter is not None and not (type(litter) is int and 0 < litter < 2**31):
        raise _bad("litter", "Välj en kull.")
    for name, (not_a_list, too_many, twice) in _CHOICES.items():
        if name not in fields:
            continue
        ids = fields[name]
        if not isinstance(ids, list) or not all(type(i) is int and 0 < i < 2**31 for i in ids):
            raise _bad(name, not_a_list)
        if len(ids) > MAX_RABBITS:
            raise _bad(name, too_many)
        if len(set(ids)) != len(ids):
            raise _bad(name, twice)
    if "photos" in fields:  # {photo id: chosen}; an id that is not a photo of the ad's rabbits or litter says nothing
        photos = fields["photos"]
        if not isinstance(photos, dict) or not all(isinstance(v, bool) for v in photos.values()):
            raise _bad("photos", "Välj bilder i listan.")
    if "body" in fields:
        body = fields["body"]
        if not _storable(body):
            raise _bad("body", "Texten innehåller tecken som inte går att spara.")
        body = body.strip()
        if len(body) > MAX_BODY:
            raise _bad("body", "Texten får vara högst 2 000 tecken.")
        values["body"] = body
    if "price" in fields:
        price = fields["price"]
        if price is not None and not (type(price) is int and 0 <= price <= MAX_PRICE):
            raise _bad("price", "Skriv priset i hela kronor, högst 100 000.")
        values["price"] = price
    if "audience" in fields:
        audience = fields["audience"]
        if audience is not None and audience not in AUDIENCES:
            raise _bad("audience", "Välj vem du vill sälja till.")
        values["audience"] = audience
    for tick in TICKS:
        if tick in fields:
            if not isinstance(fields[tick], bool):
                raise _bad(tick, "Kryssa i rutan eller låt den vara tom.")
            values[tick] = fields[tick]
    return values, ids


def _town(name, region):
    """The town columns; the position is the list's, never the caller's."""
    if name in (None, "") and region in (None, ""):
        return {"town": None, "town_region": None, "town_lat": None, "town_lon": None}
    town = orter.find(name, region) if isinstance(name, str) and isinstance(region, str) else None
    if town is None:
        raise _bad("town", "Orten finns inte i listan. Välj en ort i listan.")
    return {"town": town.name, "town_region": town.region, "town_lat": town.lat, "town_lon": town.lon}


def _title_text(title):
    if title is None:
        return None
    if not _storable(title) or len(title.strip().splitlines()) > 1 or len(title.strip()) > MAX_TITLE:
        raise _bad("title", "Skriv en rubrik på en rad, högst 80 tecken.")
    return title.strip() or None


def _genebank_of(breed):
    """The genebank of a wanted ad's breed, None for both."""
    if breed == BOTH_BREEDS:
        return None
    genebank = next((g for g in Genebank.select() if breed_of(g) == breed), None)
    if genebank is None:
        raise _bad("breed", "Välj en ras.")
    return genebank


def _merge(ad, fields):
    """The column values and rabbit ids that `fields` would give `ad`. Writes nothing."""
    values, ids = _clean(fields)
    if fields.get("kind", ad.kind) != ad.kind:
        raise _bad("kind", "Det går inte att ändra vad för slags annons det är. Gör en ny annons.")
    # a litter has no number of its own, and its parents' may name another member's herd
    not_for = (*_NOT_FOR[ad.kind], *(("individuals", "show_number") if ad.breeding_id else ("kits",)))
    other = next((name for name in not_for if name in fields), None)
    if other:
        raise _bad(other, "Fältet hör inte till den här sortens annons.")
    if "litter" in fields and fields["litter"] != ad.breeding_id:
        raise _bad("litter", "Det går inte att byta kull. Gör en ny annons.")
    if "title" in fields:
        values["title"] = _title_text(fields["title"])
    if "breed" in fields:
        values["genebank"] = _genebank_of(fields["breed"])
    if "koharen" in fields:
        if not isinstance(fields["koharen"], bool):
            raise _bad("koharen", "Kryssa i rutan eller låt den vara tom.")
        values["koharen_at"] = (ad.koharen_at or _now()) if fields["koharen"] else None
    if "town" in fields or "region" in fields:
        values.update(_town(fields.get("town", ad.town), fields.get("region", ad.town_region)))
    listed = (_listed_kits(ad) if ad.breeding_id else _listed(ad)) if ad.id else []
    if ids is None:
        return values, listed
    if ad.breeding_id:
        return values, _merge_kits(ad, listed, ids)
    added = [i for i in ids if i not in listed]
    rabbits = _rabbits(added)
    # one text for every reason, so that no answer says which rabbits there are
    if len(rabbits) != len(added) or not all(_holds(r, ad.herd_id) for r in rabbits):
        raise _bad("individuals", "Du kan bara välja levande kaniner som finns i din besättning.")
    # A row the seller cannot see (sold, dead) stays, so that an undone sale gives the rabbit back.
    hidden = [r.id for r in _rabbits(listed) if r.id not in ids and not _holds(r, ad.herd_id)]
    return values, ids + hidden


def _merge_kits(ad, listed, ids):
    kits = {b.id: b for b in _litter_kits(ad.breeding_id)}
    if not all(i in kits and _for_sale(kits[i]) for i in ids if i not in listed):
        raise _bad("kits", "Du kan bara välja ungar i kullen som är till salu.")
    # as for rabbits: a row the seller cannot see (registered, gone) stays, so that an undo gives the kit back
    return ids + [i for i in listed if i not in ids and not _for_sale(kits[i])]


def _taken(ad, ids):
    """Those of `ids` that apply in another live ad than `ad`; one that `ad` has taken over does not count."""
    now = _now()
    others = {other.id: other for other, _ in _others(ad, ids, now)}
    return [r for other in others.values() for r in applying(other, now) if r.id in ids]


def _require_free(ad, ids):
    """409 if one of `ids` is taken."""
    taken = _taken(ad, ids)
    if taken:
        name = taken[0].name or taken[0].number
        raise AdError(409, f"{name} finns redan i en annan annons. Ta bort den ur en av annonserna.")


def validate(ad, fields):
    """What a published ad must hold, as `ad` would be with `fields`. Writes nothing."""
    values, ids = _merge(ad, fields)
    merged = {**ad.__data__, **values}
    if ad.kind == "sok":
        if not merged.get("title"):
            raise _bad("title", "Skriv vad du söker.")
        wrong = check_text(merged["title"])
        if wrong:
            raise _bad("title", wrong)
    elif ad.breeding_id:
        _validate_litter(ad, ids)
    else:
        _validate_rabbits(ad, ids)
    problem = check_text(merged["body"])
    if problem:
        raise _bad("body", problem)
    if not merged.get("town"):
        raise _bad("town", "Välj en ort.")
    if not merged.get("audience"):
        raise _bad("audience", "Välj vem du vill sälja till.")
    member = Member.get_by_id(ad.advertiser_id)
    if member_address(member, _now()) is None and not (merged["show_phone"] and (member.phone or "").strip()):
        raise _bad(
            "show_phone",
            "Vi har ingen e-postadress till dig. Kryssa i att telefonnumret ska visas. "
            "Numret måste finnas i dina medlemsuppgifter.",
        )
    if merged.get("koharen_at"):  # who reads it on paper cannot use the form
        if not any(_printed_contact(member, merged["show_phone"], merged["show_email"], _now())):
            raise _bad("koharen", KOHAREN_CONTACT)


def _validate_litter(ad, ids):
    litter = ad.breeding
    if not litter.birth_date:
        raise _bad("litter", "Kullen saknar födelsedatum. Lägg till det på kullen först.")
    if not _born(litter):
        raise _bad("litter", "Kullens födelsedatum ligger framåt i tiden. Rätta det på kullen först.")
    if not litter.mother:
        raise _bad("litter", "Mor saknas. Genbanksansvarig hjälper dig att rätta kullen.")
    if not litter.father:
        raise _bad("litter", "Far saknas. Genbanksansvarig hjälper dig att rätta kullen.")
    if not any(b.id in ids and _for_sale(b) for b in _litter_kits(litter.id)):
        raise AdError(409, NO_KITS, "kits")
    if _litter_taken(ad):
        raise AdError(409, LITTER_TAKEN, "litter")


def _validate_rabbits(ad, ids):
    rabbits = [r for r in _rabbits(ids) if _holds(r, ad.herd_id)]
    if not rabbits:
        raise AdError(409, NO_RABBIT, "individuals")
    lacking = next((r for r in rabbits if not _certificate(r)), None)
    if lacking:
        name = lacking.name or lacking.number
        raise _bad("individuals", f"{name} saknar intyg. Bara kaniner med intyg får annonseras.")
    _require_free(ad, [r.id for r in rabbits])


def chosen_from_start(photo, herd_id):
    """Chosen in an ad of the herd without the seller saying so: uploaded by the herd, or ticked for the association."""
    return photo.herd_id == herd_id or photo.allowed_at is not None


def _chosen(ad):
    return {row.photo_id for row in AdPhoto.select().where(AdPhoto.ad == ad.id)}


def _own_photos(ad):
    """The photos the seller chooses among: the litter's, or those of the listed rabbits."""
    if ad.breeding_id:
        return rabbit_photo.litter_photos(ad.breeding_id)
    return list(RabbitPhoto.select().where(RabbitPhoto.individual.in_(_listed(ad))))


def _choose(ad, had, picks, unasked):
    """
    Writes the chosen photos (#841). `had`: whose photos the ad already had a choice for (rabbit ids; None: the
    litter). Theirs keep it unless `picks`, what the seller says now, names them. Any other photo is chosen only by
    `picks`: a choice that was sent hides what it does not name. Without one (`picks` None), an ad that has never been
    out (`unasked`) starts as chosen_from_start.
    """
    kept = _chosen(ad)

    def before(photo):
        if photo.individual_id in had:
            return photo.id in kept
        return unasked and picks is None and chosen_from_start(photo, ad.herd_id)

    chosen = [photo.id for photo in _own_photos(ad) if (picks or {}).get(str(photo.id), before(photo))]
    AdPhoto.delete().where(AdPhoto.ad == ad.id).execute()
    for photo_id in chosen:
        AdPhoto.create(ad=ad, photo=photo_id)


def _store(ad, values, ids=None, picks=None):
    """The one place an ad is written, so that `updated_at` always moves: `seen_updated_at` depends on it."""
    had = ({None} if ad.breeding_id else set(_listed(ad))) if ad.id else set()
    unasked = ad.published_at is None  # before `values`: the preview of a draft sets it
    for name, value in values.items():
        setattr(ad, name, value)
    now = _now()
    if not (ad.show_phone or ad.show_email):
        ad.contact_consent_at = None
    elif ad.contact_consent_at is None:
        ad.contact_consent_at = now
    ad.updated_at = now
    ad.save()
    if ids is not None and ad.breeding_id:
        AdKit.delete().where(AdKit.ad == ad.id).execute()
        for bunny_id in ids:
            AdKit.create(ad=ad, bunny=bunny_id)
    elif ids is not None:
        AdRabbit.delete().where(AdRabbit.ad == ad.id).execute()
        for position, individual_id in enumerate(ids):
            AdRabbit.create(ad=ad, individual=individual_id, position=position)
    if ad.kind != "sok" and (ids is not None or picks):
        _choose(ad, had, picks, unasked)


def _log(ad, user, action, fields):
    """Which ad, what happened and who, never a value."""
    AuditLog.create(
        table_name=Ad._meta.table_name,
        record_id=str(ad.id),
        operation="UPDATE",
        new_data={"action": action},
        changed_fields=fields,
        changed_by=user.username or user.email,
    )


def _locked(ad_id, check, ids=()):
    """
    The one way to a write: a litter ad's litter locked, then the ad's row locked and read again, `check` on it, then
    its rabbits and `ids` locked. Call inside a transaction, and read the rabbits and kits only after.
    """
    DB_PROXY.execute_sql("SET LOCAL lock_timeout = '2s'")
    try:
        litter = Ad.select(Ad.breeding).where(Ad.id == ad_id).scalar()  # it never changes
        if litter:
            Breeding.select(Breeding.id).where(Breeding.id == litter).for_update().first()
        ad = Ad.select().where(Ad.id == ad_id).for_update().first()
        if ad is None:
            raise AdError(404, "Annonsen finns inte längre.")
        check(ad)
        if ad.breeding_id:
            return ad
        # of the caller's rabbits only the herd's: the others are refused anyway, and are not this caller's to lock
        own = [r.id for r in _in_herd(ad.herd_id).where(Individual.id.in_(list(ids)))] if ids and ad.herd_id else []
        lock_individuals([*_listed(ad), *own])
    except OperationalError as exc:
        if not isinstance(exc.__context__, (LockNotAvailable, DeadlockDetected)):
            raise
        raise AdError(409, BUSY) from exc
    return ad


def _require_not_ended(ad):
    if ad.ended_at:
        raise AdError(409, "Annonsen är borttagen. Gör en ny annons.")


def require_advertiser(user, ad):
    if user is None or ad.advertiser.user_id != user.id:
        raise AdError(403, "Bara den som gjorde annonsen kan ändra den.")
    if not has_right(ad):
        raise AdError(403, no_right(ad))


def _require_seen(ad, seen):
    """`seen` is the `updated_at` the caller read, at full precision."""
    try:
        seen = datetime.fromisoformat(seen) if isinstance(seen, str) else seen
    except ValueError:
        seen = None
    if seen != ad.updated_at:
        raise AdError(409, "Annonsen har ändrats sedan du öppnade den. Ladda om sidan och försök igen.")


def _own_change(user, seen):
    def check(ad):
        require_advertiser(user, ad)
        _require_not_ended(ad)
        _require_seen(ad, seen)

    return check


def lock_account(user):
    """
    The signed-in account's row, shared, for a write that stores what is the account's or its member's: an erasure
    waits for the write, or has come first (409). Read the member and address only after. Where there is an ad's row
    to lock, lock it before this, as an erasure does.
    """
    if user is None:
        return
    query = User.select(User.id).where(User.id == user.id, User.is_active == True)  # noqa: E712
    try:
        found = query.for_update("FOR KEY SHARE").first()
    except OperationalError as exc:
        if not isinstance(exc.__context__, (LockNotAvailable, DeadlockDetected)):
            raise
        raise AdError(409, BUSY) from exc
    if found is None:
        raise AdError(409, OTHER_ACCOUNT)


def save_draft(user, fields):
    """A new draft by `user`: a sale ad for the herd of the first rabbit, or a wanted ad."""
    _, ids = _clean(fields)
    kind = fields.get("kind", "salj")
    if kind == "sok":
        return _save_wanted(user, fields)
    if kind != "salj":
        raise _bad("kind", "Välj om du säljer eller söker.")
    if fields.get("litter") is not None:
        return _save_litter(user, fields)
    if "kits" in fields:
        raise _bad("litter", "Välj en kull.")
    if not ids:
        raise _bad("individuals", "Välj minst en kanin.")
    with DB_PROXY.atomic():
        lock_account(user)
        first = Individual.get_or_none(Individual.id == ids[0])
        herd = first.current_herd if first else None
        member = advertiser_for(user, herd) if herd else None
        if member is None:
            raise _bad("individuals", "Du kan bara välja levande kaniner som finns i din besättning.")
        ad = Ad(genebank=herd.genebank_id, herd=herd, advertiser=member, created_by=user.id)
        _store(ad, *_merge(ad, fields), picks=fields.get("photos"))
    return ad


def _litter_of(user, breeding_id):
    """(litter, the person row that gives `user` the right to it). One answer, so that none says which there are."""
    litter = Breeding.get_or_none(Breeding.id == breeding_id) if breeding_id else None
    member = advertiser_for(user, litter.breeding_herd_id) if litter else None
    if member is None:
        raise AdError(404, NO_LITTER)
    return litter, member


def _save_litter(user, fields):
    with DB_PROXY.atomic():
        # the litter first, as in _locked: neither it nor its kits are removed before the ad's rows point at them
        Breeding.select(Breeding.id).where(Breeding.id == fields["litter"]).for_update().first()
        lock_account(user)
        litter, member = _litter_of(user, fields["litter"])
        if _litter_taken(Ad(breeding=litter)):  # published in another tab: no draft that can never be
            raise AdError(409, LITTER_TAKEN, "litter")
        herd = litter.breeding_herd_id
        ad = Ad(genebank=herd.genebank_id, herd=herd, advertiser=member, created_by=user.id, breeding=litter)
        _store(ad, *_merge(ad, fields), picks=fields.get("photos"))
    return ad


def _require_member(user):
    member = active_member(user)
    if member is None:
        raise AdError(403, "Bara medlemmar kan skriva en annons.")
    return member


def _save_wanted(user, fields):
    if "breed" not in fields:  # no genebank means both breeds, so it has to be said
        raise _bad("breed", "Välj en ras.")
    with DB_PROXY.atomic():
        lock_account(user)
        ad = Ad(kind="sok", advertiser=_require_member(user), created_by=user.id, audience="medlem")
        _store(ad, *_merge(ad, fields))
    return ad


def update(user, ad, fields, seen_updated_at):
    _, new = _clean(fields)
    with DB_PROXY.atomic():
        ad = _locked(ad.id, _own_change(user, seen_updated_at), new or ())
        if ad.published_at:
            validate(ad, fields)
        values, ids = _merge(ad, fields)
        ticked = [t for t in TICKS if t in values and values[t] != getattr(ad, t)]
        _store(ad, values, ids if new is not None else None, fields.get("photos"))
        if ticked:
            _log(ad, user, "kryss", ticked)
    return ad


def publish(user, ad, seen_updated_at):
    def check(ad):
        _own_change(user, seen_updated_at)(ad)
        if ad.published_at:
            raise AdError(409, "Annonsen är redan publicerad.")

    with DB_PROXY.atomic():
        ad = _locked(ad.id, check)
        validate(ad, {})
        now = _now()
        _store(ad, {"published_at": now, "expires_at": now + LIFETIME})
        _log(ad, user, "publicerad", [t for t in TICKS if getattr(ad, t)])
    return ad


def extension_refused(ad):
    """Why the ad cannot be extended, for the link's page; None when it can."""
    if not has_right(ad):
        return no_right(ad)
    try:
        validate(ad, {})
    except AdError as exc:
        return exc.detail
    return None


def extend(ad, now=None):
    """Another LIFETIME from now. The caller has checked who asks."""

    def check(ad):
        _require_not_ended(ad)
        if not ad.published_at:
            raise AdError(409, "Annonsen är inte publicerad.")

    now = now or _now()
    with DB_PROXY.atomic():
        ad = _locked(ad.id, check)
        validate(ad, {})  # an extension may open an ad that has run out: the same rules as publishing it
        _store(ad, {"expires_at": now + LIFETIME, "reminded_at": None})
    return ad


def _forget_mails(recipients, ids):
    """forget_recipient for each of the messages `ids`, the mail rows locked first and in one order: by their id."""
    rows = MailMessage.select(MailMessage.id).where(
        MailMessage.recipient_kind.in_(recipients), MailMessage.recipient_id.in_(ids)
    )
    list(rows.order_by(MailMessage.id).for_update())
    for message_id in ids:
        for recipient in recipients:
            mail.forget_recipient(recipient, message_id)


def delete_messages(where):
    """
    The one way messages are deleted: their mails are forgotten in the same transaction. Call with their ads' rows
    locked. Returns how many there were.
    """
    ids = [m.id for m in AdMessage.select(AdMessage.id).where(where).order_by(AdMessage.id)]
    _forget_mails(("ad_message_code", "ad_message_seller", "ad_message_manager", "ad_message_manager_2"), ids)
    AdMessage.delete().where(AdMessage.id.in_(ids)).execute()
    return len(ids)


def forget_litter(breeding_id):
    """
    The litter or its birth is removed: its ads with their messages, and its photos' rows (the nightly job takes the
    files). Call with the litter's row locked.
    """
    ads = [a.id for a in Ad.select(Ad.id).where(Ad.breeding == breeding_id).order_by(Ad.id).for_update()]
    delete_messages(AdMessage.ad.in_(ads))
    Ad.delete().where(Ad.id.in_(ads)).execute()
    MailMessage.update(trash_sent_copy=True).where(MailMessage.ref_type == "ad", MailMessage.ref_id.in_(ads)).execute()
    RabbitPhoto.delete().where(RabbitPhoto.breeding == breeding_id).execute()


def _plain(column):
    return fn.LOWER(fn.TRIM(column))


def _personal_addresses(member_ids, user_ids):
    """
    The addresses that are these persons' and accounts' own: the contact address once it counts for login, the
    Workspace address, previous ones that were login addresses, and the Google address of their accounts. An address
    that never counted (a correction, a notice only) is not proof of who wrote.
    """
    ids, now = list(member_ids), _now()
    accounts = Member.select(Member.user).where(Member.id.in_(ids), Member.user.is_null(False))
    queries = (
        Member.select(_plain(Member.email)).where(
            Member.id.in_(ids), Member.email_login_from.is_null() | (Member.email_login_from <= now)
        ),
        Member.select(_plain(Member.workspace_email)).where(Member.id.in_(ids)),
        MemberPreviousAddress.select(_plain(MemberPreviousAddress.address)).where(
            MemberPreviousAddress.member.in_(ids), MemberPreviousAddress.login_until.is_null(False)
        ),
        User.select(_plain(User.google_email)).where(User.id.in_(list(user_ids)) | User.id.in_(accounts)),
    )
    return {address for query in queries for (address,) in query.tuples() if address}


def own_addresses(member_id=None, user_id=None):
    """
    The addresses the person, or the account without one, has signed-out messages from and nobody else has
    (drift#240). Old addresses count only while their rows are kept: days, not the 30 a message is. Read before the
    person or the account is emptied.
    """
    ids = [member_id] if member_id else []
    mine = _personal_addresses(ids, [user_id] if user_id else [])
    if not mine:
        return set()
    query = AdMessage.select(_plain(AdMessage.sender_email)).where(_signed_out_from(mine))
    found = {address for (address,) in query.tuples()}
    if not found:
        return set()
    addresses = list(found)
    own_account = (
        [user_id] if user_id else Member.select(Member.user).where(Member.id.in_(ids), Member.user.is_null(False))
    )
    # anyone else who has, or has had, one of them: it may be theirs
    others = (
        (Member.id, Member.email, Member.id.not_in(ids)),
        (Member.id, Member.workspace_email, Member.id.not_in(ids)),
        (MemberPreviousAddress.member, MemberPreviousAddress.address, MemberPreviousAddress.member.not_in(ids)),
        (User.id, User.email, User.id.not_in(own_account)),
        (User.id, User.google_email, User.id.not_in(own_account)),
    )
    for owner, column, other in others:
        query = owner.model.select(_plain(column)).where(other, _plain(column).in_(addresses))
        found -= {address for (address,) in query.tuples()}
    return found


def _signed_out_from(addresses):
    """Messages sent with no account and no member on them, from one of `addresses`."""
    return (
        AdMessage.sender_member.is_null()
        & AdMessage.sender_user.is_null()
        & _plain(AdMessage.sender_email).in_(list(addresses))
    )


def erase_signed_out(addresses):
    """
    The replies sent signed out from `addresses` go. A report stays for those who look after the breed, without the
    address, which was never proven; the copies of its mails that hold it go to the trash. Call after lock_ads.
    """
    if not addresses:
        return
    delete_messages(_signed_out_from(addresses) & (AdMessage.kind == "svar"))
    reports = [m.id for m in AdMessage.select(AdMessage.id).where(_signed_out_from(addresses))]
    MailMessage.update(trash_sent_copy=True).where(
        MailMessage.recipient_kind.in_(("ad_message_manager", "ad_message_manager_2")),
        MailMessage.recipient_id.in_(reports),
        MailMessage.status != "queued",  # a queued one is built without the address
    ).execute()
    AdMessage.update(sender_email=None).where(AdMessage.id.in_(reports)).execute()


def lock_ads(member_ids, user_ids=()):
    """
    Locks, by id, the rows of the ads that erasing these persons and accounts touches: their own and those they have
    written to. An erasure calls this before it locks a membership or a user, as `end` takes an ad and then the user.
    """
    accounts = Member.select(Member.user).where(Member.id.in_(list(member_ids)), Member.user.is_null(False))
    written = AdMessage.select(AdMessage.ad).where(
        AdMessage.sender_member.in_(list(member_ids))
        | AdMessage.sender_user.in_(list(user_ids))
        | AdMessage.sender_user.in_(accounts)
        # a shared address too: the ad is locked even if the message then stays
        | _signed_out_from(_personal_addresses(member_ids, user_ids))
    )
    own_or_written = Ad.advertiser.in_(list(member_ids)) | Ad.id.in_(written)
    list(Ad.select(Ad.id).where(own_or_written).order_by(Ad.id).for_update())


def erase_member(member_id, addresses):
    """
    The member is anonymised: their ads with all messages, and the messages they sent to others, also signed out from
    `addresses` (own_addresses, read before the person was emptied). The caller has called lock_ads.
    """
    own = Ad.select(Ad.id).where(Ad.advertiser == member_id)
    delete_messages((AdMessage.sender_member == member_id) | AdMessage.ad.in_(own))
    erase_signed_out(addresses)
    Ad.delete().where(Ad.advertiser == member_id).execute()


def _stop_mails(ad):
    """
    The code and reply mails about the ad that have not gone are cancelled (#60). Call with the ad's row locked: the
    mail rows are taken after it. A handover in progress is waited for only MAIL_WAIT, as the ad is locked.
    """
    query = AdMessage.select(AdMessage.id).where(AdMessage.ad == ad.id, AdMessage.kind == "svar")
    DB_PROXY.execute_sql("SELECT set_config('lock_timeout', %s, true)", (MAIL_WAIT,))
    try:
        _forget_mails(("ad_message_code", "ad_message_seller"), [m.id for m in query.order_by(AdMessage.id)])
    except OperationalError as exc:
        if not isinstance(exc.__context__, LockNotAvailable):
            raise
        raise AdError(409, MAIL_BUSY) from exc


def _remove(ad, reason, by, note=None):
    """The one way an ad is ended. Call with its row locked."""
    _store(ad, {"ended_at": _now(), "ended_reason": reason, "ended_by": by, "ended_note": note})
    _stop_mails(ad)


def end(user, ad, note=None):
    """Removed by the seller's side ("borttagen"), or refused by the association ("nekad", with a `note`)."""

    def check(ad):
        removes = removes_as(user, ad)
        if removes is None:
            raise AdError(403, "Du kan inte ta bort den här annonsen.")
        if removes == "forening" and not ad.published_at:  # a draft is not the association's to read
            raise AdError(404, "Annonsen finns inte längre.")
        _require_not_ended(ad)
        return removes

    with DB_PROXY.atomic():
        ad = _locked(ad.id, check)
        # again: the right can have gone while the rabbits' locks were waited for
        association = check(ad) == "forening"
        if not association:
            note = None
        elif not _storable(note) or not note.strip():
            raise _bad("note", "Skriv varför annonsen tas bort.")
        else:
            note = note.strip()
        _remove(ad, "nekad" if association else "borttagen", user.id, note)
        if association:
            _log(ad, user, "borttagen_av_foreningen", ["ended_reason", "ended_note"])
            mail.enqueue_mail(
                "annons.borttagen",
                "member",
                ad.advertiser_id,
                {"ad_id": ad.id},
                ref=("ad", ad.id),
                dedupe_key=f"annons-borttagen:{ad.id}",
            )
    return ad


@mail.mail_kind("annons.borttagen", priority=1, category="T", login_address=advertiser_address)
def _removed_mail(params):
    ad = Ad.get_or_none(Ad.id == params["ad_id"])
    if ad is None or ad.ended_reason != "nekad":
        return None
    contacts = settings.annonser.contacts
    contact = contacts.get(ad.genebank_id) if ad.genebank_id else ", ".join(contacts.values())
    return {"title": own_title_of(ad), "reason": ad.ended_note, "reply_to": contact}


def advises_breeding(genetics, individual):
    """The advice "worth breeding" from a rabbit's genetics (stamboken#645). Without a birth date: no."""
    birth = individual.breeding.birth_date if individual.breeding else None
    return bool(
        genetics["band"] in ("A", "B")
        and genetics["in_reference"]
        and not genetics["stale"]
        and not individual.castration_date
        and individual.sex != "eunuch"
        and birth
        and (date.today() - birth).days < MAX_RABBIT_AGE_DAYS
    )


def is_valuable(individual):
    """advises_breeding with the genetics read here; False when they cannot be computed."""
    genebank = individual.origin_herd.genebank_id  # the snapshots hold animals by origin genebank
    try:
        snap, stale = genetics_service.snapshot_status(genebank)
    except Exception:  # pylint: disable=broad-except
        logger.warning("No genetics snapshot for genebank %s", genebank, exc_info=True)
        return False
    if snap is None:
        return False
    genetics = genetics_service.individual_genetics(
        snap,
        individual.number,
        alive=individual.alive,
        outside=individual.current_herd.herd in OUTSIDE_GENEBANK_HERDS,
        stale=stale,
    )
    return genetics is not None and advises_breeding(genetics, individual)


_BADGES = {CertState.DIGITAL: "digital", CertState.DIGITAL_NUMBER: "digital_aldre", CertState.PAPER: "papper"}


def badge(individual):
    """The "Verifierad" mark: "digital", "digital_aldre", "papper" (only once its photo is checked) or None."""
    certified = individual.cert_state()
    if certified == CertState.PAPER and not checked_at(individual):
        return None
    return _BADGES.get(certified)


def _certificate(individual):
    """Which certificate the rabbit has. A digital one is shown also beside an old paper number."""
    if individual.digital_certificate is not None:
        return "digital"
    paper = (individual.certificate or "").strip()
    if paper and not placeholder(paper):
        return "papper"
    # without a digital number, cert_state is None only for a current certificate whose number was lost (37→38)
    return "digital" if individual.cert_state() is None else None


def _public_text(text):
    """A name as anyone may read it: None when it is empty or holds a number or a contact detail."""
    # stricter than check_text, as a body may say "2026-05": "1274-2512" or "GretaG1274-2512" is still the number
    return text if text and not check_text(text) and not re.search(r"\d-\d{3}", text) else None


def _color(individual):
    return individual.color.name if individual.color else None


def _birth_date(individual):
    return individual.breeding.birth_date if individual.breeding else None


def _iso(value):
    return value.isoformat() if value else None


def _photo(photo, member):
    """The photographer is often the seller, whom an ad never names: for members only."""
    return {"id": str(photo.id), "photographer": _public_text(photo.photographer) if member else None}


def breed_of(genebank):
    """ "gotlandskanin": the genebank is named "Gotland" in some databases, "Gotlandskanin" in others."""
    name = genebank.name.lower()
    return name if name.endswith("kanin") else f"{name}skanin"


# What an ad shows (#841), for its views, its image address and Koharen. Read every time, so that a sale of a
# parent or a lost tick tells at once.
def _chosen_of(ad, photos):
    chosen = _chosen(ad)
    return [photo for photo in photos if photo.id in chosen]


def _parent_photo(ad, parent):
    """
    A parent's profile photo: in the seller's own herd as it is, elsewhere only with the association's tick. A parent
    also listed in the ad shows it only when the seller chose it.
    """
    first = rabbit_photo.photos(parent)[:1]
    if not first:
        return None
    if parent.id in _listed(ad) and first[0].id not in _chosen(ad):
        return None
    herd = parent.current_herd
    return first[0] if (herd is not None and herd.id == ad.herd_id) or first[0].allowed_at else None


def _shown(ad, rabbits):
    """Every photo of an ad with `rabbits` (none: its litter's)."""
    if ad.breeding_id:
        own, litters = rabbit_photo.litter_photos(ad.breeding_id), [ad.breeding]
    else:
        own = [photo for rabbit in rabbits for photo in rabbit_photo.photos(rabbit)]
        litters = [rabbit.breeding for rabbit in rabbits if rabbit.breeding]
    parents = [_parent_photo(ad, p) for litter in litters for p in (litter.mother, litter.father) if p]
    return _chosen_of(ad, own) + [photo for photo in parents if photo]


# The views are built key by key, never by removing from a fuller object: a new column must not leak by default.
def _parent(ad, individual, member):
    if individual is None:
        return None
    photo = _parent_photo(ad, individual)
    shown = {
        "name": _public_text(individual.name),
        "color": _color(individual),
        "photo": _photo(photo, member) if photo else None,
    }
    if member:
        shown["number"] = individual.number
    return shown


def _rabbit(ad, individual, member):
    born, litter = _birth_date(individual), individual.breeding
    shown = {
        "name": _public_text(individual.name),
        "sex": individual.sex,
        "color": _color(individual),
        "rex": bool(individual.rex),
        "born_month": f"{born:%Y-%m}" if born else None,
        "certificate": _certificate(individual),
        "badge": badge(individual),
        "photos": [_photo(p, member) for p in _chosen_of(ad, rabbit_photo.photos(individual))],
        "mother": _parent(ad, litter.mother if litter else None, member),
        "father": _parent(ad, litter.father if litter else None, member),
    }
    if member or ad.show_number:
        shown["number"] = individual.number
    if member:
        digital = individual.digital_certificate
        shown["certificate_number"] = str(digital) if digital is not None else individual.certificate or None
        shown["birth_date"] = _iso(born)
    return shown


def _places(litter):
    """Each kit's number in the roster, by id. Rabbits without a row in it come first, as on the litter's card."""
    from utils.registration import unlisted_individuals  # pylint: disable=import-outside-toplevel,cyclic-import

    first = unlisted_individuals(litter).count() + 1
    return {b.id: place for place, b in enumerate(_litter_kits(litter.id), first)}


def _kits(ad):
    """
    What a reader sees of the kits: the place and the name in the roster ("Unge 2, Lilla"), so that buyer and seller
    mean the same one, and never a note. A colour is one on the genebank's list: an undone change can put an old free
    text in the row.
    """
    places = _places(ad.breeding)
    colours = {c.name for c in Color.select(Color.name).where(Color.genebank == ad.genebank_id)}
    return [
        {
            "position": places[b.id],
            "label": _public_text(b.label),
            "sex": b.observed_sex if b.observed_sex in SEX_LABEL else None,
            "color": b.observed_color if b.observed_color in colours else None,
        }
        for b in applying_kits(ad)
    ]


def _litter(ad, member):
    litter = ad.breeding
    shown = {
        "born": _iso(litter.birth_date),
        "kits": _kits(ad),
        "mother": _parent(ad, litter.mother, member),
        "father": _parent(ad, litter.father, member),
        "photos": [_photo(p, member) for p in _chosen_of(ad, rabbit_photo.litter_photos(litter.id))],
    }
    if litter.litter_size is not None:
        shown["size"] = litter.litter_size
    return shown


def _title_part(individual):
    name = _public_text(individual.name)
    color = (_color(individual) or "").lower()
    return name or ", ".join(filter(None, (SEX_LABEL.get(individual.sex, "Kanin"), color)))


def _title(rabbits):
    return _joined([_title_part(r) for r in rabbits])


def _joined(parts):
    return " och ".join(filter(None, (", ".join(parts[:-1]), *parts[-1:])))


def _named(ad):
    """The rabbits that apply, else those listed: a sold or dead one must still say which ad it is."""
    return applying(ad) or _rabbits(_listed(ad))


def litter_title(litter, member):
    """ "Kull efter Alva och Bertil"; a parent without a name that may be shown gives its number, to members only."""
    named = [p and (_public_text(p.name) or (p.number if member else None)) for p in (litter.mother, litter.father)]
    if all(named):
        return f"Kull efter {_joined(named)}"
    return f"Kull född {sv_date(litter.birth_date)}" if litter.birth_date else "Kull"


def title_of(ad):
    if ad.breeding_id:
        return litter_title(ad.breeding, False)
    return (ad.title or "") if ad.kind == "sok" else _title(_named(ad))


def own_title_of(ad):
    """For the seller's side only: with the numbers, as two rabbits without names are otherwise not told apart."""
    if ad.kind == "sok":
        return title_of(ad)
    if ad.breeding_id:
        litter = ad.breeding
        if not has_right(ad):  # the parents' numbers are for members
            return litter_title(litter, False)
        parents = [f"{p.number} {p.name}" if p.name else p.number for p in (litter.mother, litter.father) if p]
        born = f"född {sv_date(litter.birth_date)}" if litter.birth_date else ""
        return ", ".join(
            filter(None, (" ".join(filter(None, ("Kull", parents and f"efter {_joined(parents)}"))), born))
        )
    return _joined([f"{r.number} {r.name}" if r.name else r.number for r in _named(ad)])


def _breed(ad):
    return breed_of(ad.genebank) if ad.genebank_id else BOTH_BREEDS


def _view(ad, member):
    rabbits = [] if ad.breeding_id else applying(ad)
    if ad.kind == "sok":
        title = title_of(ad)
    else:
        title = litter_title(ad.breeding, member) if ad.breeding_id else _title(rabbits)
    return {
        "id": ad.id,
        "kind": ad.kind,
        "breed": _breed(ad),
        "title": title,
        "body": ad.body,
        "town": ad.town,
        "region": ad.town_region,
        "lat": ad.town_lat,
        "lon": ad.town_lon,
        "price": ad.price,
        "audience": ad.audience,
        "published_at": _iso(ad.published_at),
        "expires_at": _iso(ad.expires_at),
        "rabbits": [_rabbit(ad, r, member) for r in rabbits],
        **({"litter": _litter(ad, member)} if ad.breeding_id else {}),
    }


def public_view(ad):
    """What anyone may read."""
    return _view(ad, False)


def member_view(ad):
    """public_view, the numbers and the photographers, for _is_member_or_staff."""
    return _view(ad, True)


def _viewer(ad, *, signed_in, is_member, is_advertiser, may, removes):
    """What a reader may do with the ad. Of phone and e-mail only whether there is something to show."""
    seller = ad.advertiser
    address = may and member_address(seller, _now()) is not None
    return {
        "signed_in": signed_in,
        "is_member": is_member,
        "is_advertiser": is_advertiser,
        "may_contact": may,
        "can_message": bool(address),
        "has_phone": bool(may and ad.show_phone and (seller.phone or "").strip()),
        "has_email": bool(address and ad.show_email),
        "removes_as": removes,
    }


def views(ad, user):
    """The view `user` (None: not signed in) gets, with "viewer"; all of it from one snapshot."""
    with snapshot_read():
        ad = Ad.get_or_none(Ad.id == ad.id)
        if ad is None:  # deleted since the caller's check
            raise AdError(404, "Annonsen finns inte längre.")
        view = member_view(ad) if _is_member_or_staff(user) else public_view(ad)
        viewer = _viewer(
            ad,
            signed_in=user is not None,
            is_member=active_member(user) is not None,
            is_advertiser=user is not None and ad.advertiser.user_id == user.id,
            may=may_contact(user, ad),
            removes=removes_as(user, ad),
        )
        return {**view, "viewer": viewer}


def _is_sellers(user, ad):
    """The advertiser, with the right left."""
    return bool(user and ad.advertiser.user_id == user.id and has_right(ad))


def read(user, ad_id):
    """`views` of an ad that is live, or the advertiser's own that has not ended."""
    with snapshot_read():  # so that an ad ended after the check is never shown
        ad = Ad.get_or_none(Ad.id == ad_id)
        if ad is None or ad.ended_at or not (_is_sellers(user, ad) or is_live(ad)):
            raise AdError(404, "Annonsen finns inte längre.")
        return views(ad, user)


def listed_views(user):
    """The public list as `user` reads it."""
    with snapshot_read():
        view = member_view if _is_member_or_staff(user) else public_view
        return [view(ad) for ad in live_ads()]


def _concerns(rabbit_id, among):
    """Whether the rabbit is one of `among`, or mother or father of one; in one query."""
    return (
        Individual.select(Individual.id)
        .join(Breeding, JOIN.LEFT_OUTER, on=(Individual.breeding == Breeding.id))
        .where(
            Individual.id.in_(among),
            (Individual.id == rabbit_id) | (Breeding.mother == rabbit_id) | (Breeding.father == rabbit_id),
        )
        .exists()
    )


def _ad_photo(user, ad_id, photo_id):
    """The photo, if `user` may have it as one of the ad's pictures, else None."""
    ad = Ad.get_or_none(Ad.id == ad_id)
    photo = RabbitPhoto.get_or_none(RabbitPhoto.id == photo_id)
    if ad is None or ad.kind == "sok" or photo is None or (settings.service.demo_instance and not photo.stored):
        return None  # the demo's public photos are production's, found by numbers that may differ
    # the seller may fetch any photo of their own to choose it in the preview; everyone else only what the ad shows
    sellers = _is_sellers(user, ad)
    if ad.breeding_id:
        if sellers:
            return photo if photo.breeding_id == ad.breeding_id or photo in _shown(ad, []) else None
        return photo if is_live(ad) and photo in _shown(ad, []) else None
    if photo.individual_id is None:  # a litter's: `== None` below would match a rabbit without mother or father
        return None
    # out early: the checks below cost queries per rabbit, on a route anyone may call
    if not _concerns(photo.individual_id, _in_herd(ad.herd_id).select(Individual.id) if sellers else _listed(ad)):
        return None
    if sellers:  # also rabbits not saved in the ad yet, for the preview
        own = Individual.get_by_id(photo.individual_id)
        if _holds(own, ad.herd_id):
            return photo if photo in rabbit_photo.photos(own) else None
        rabbits = _herd_rabbits(ad.herd)
    else:
        rabbits = applying(ad) if _published_with_right(ad, _now()) else []
    return photo if photo in _shown(ad, rabbits) else None


def picture(user, ad_id, photo_id, size):
    """(rabbit_photo.source, stored) of one of the ad's pictures, or None."""
    with snapshot_read():  # an edit under way must not give half of each version
        photo = _ad_photo(user, ad_id, photo_id)
    return None if photo is None else _photo_source(photo, size)


def _photo_source(photo, size):
    """(rabbit_photo.source, stored), or None without a readable file."""
    try:
        if photo.stored:
            return rabbit_photo.source(photo, size), True
        # its file is found by the number, which can pass to another rabbit: read the row again and the file under the
        # rabbit's lock, and nothing more: the encoding is slow
        with DB_PROXY.atomic():
            lock_individuals([photo.individual_id])
            photo = RabbitPhoto.get_or_none(RabbitPhoto.id == photo.id)
            return (rabbit_photo.source(photo, size), photo.stored) if photo else None
    except OSError:  # no file, or one that cannot be read
        logger.warning("Photo %s cannot be read", photo.id)
        return None


# the preview's readers: (a member, with a herd of the ad's genebank). A member is signed in.
_PREVIEW_READERS = {"utan_konto": (False, False), "medlem": (True, False), "besattning": (True, True)}


def preview(user, ad, fields):
    """What each reader would get if `fields` were saved and published. Saves nothing."""
    _, new = _clean(fields)

    def check(ad):
        require_advertiser(user, ad)
        _require_not_ended(ad)

    with DB_PROXY.atomic() as transaction:
        ad = _locked(ad.id, check, new or ())
        validate(ad, fields)
        values, ids = _merge(ad, fields)
        if not ad.published_at:
            now = _now()
            values.update(published_at=now, expires_at=now + LIFETIME)
        _store(ad, values, ids if new is not None else None, fields.get("photos"))
        members, anyones = member_view(ad), public_view(ad)
        answers = {}
        for reader, (member, breeder) in _PREVIEW_READERS.items():
            view = members if member else anyones
            may = _in_audience(ad.audience, member, lambda m=member: m, lambda b=breeder: b)
            viewer = _viewer(ad, signed_in=member, is_member=member, is_advertiser=False, may=may, removes=None)
            answers[reader] = {**view, "viewer": viewer}
        transaction.rollback()
    return answers


def _in_herd(herd_id):
    """A query of the rabbits whose current herd is `herd_id`, the dead too."""
    latest = latest_ht_per_individual().alias("latest_ht")
    return (
        Individual.select()
        .join(latest, JOIN.LEFT_OUTER, on=((Individual.id == latest.c.i_id) & (latest.c.rank == 1)))
        # the origin herd only without a tracking row: a row without a herd is an unknown herd
        .where(Case(None, [(latest.c.i_id.is_null(), Individual.origin_herd)], latest.c.herd) == herd_id, not_voided())
    )


def _herd_rabbits(herd):
    """The rabbits an ad of `herd` may list, by number."""
    return [r for r in _in_herd(herd.id).order_by(Individual.number) if _holds(r, herd.id)]


def _parent_name(individual, which):
    """For the seller's own form: the name as the register has it, or None."""
    parent = getattr(individual.breeding, which) if individual.breeding else None
    return (parent.name or parent.number) if parent else None


def form_basis(user, herd, ad=None):
    """The form of `ad` (None: a new one) starts from the herd's rabbits and `user`'s own town, phone and e-mail."""
    member = advertiser_for(user, herd)
    if member is None:
        raise AdError(403, "Du har inte rätt till besättningen.")
    rabbits = _herd_rabbits(herd)
    taken = {r.id for r in _taken(ad or Ad(herd=herd), [r.id for r in rabbits])}
    return {
        "rabbits": [
            {
                "id": r.id,
                "number": r.number,
                "name": r.name,
                "sex": r.sex,
                "color": _color(r),
                "born": _iso(_birth_date(r)),
                "certificate": _certificate(r),
                "valuable": is_valuable(r),
                "badge": badge(r),
                "breed": breed_of(herd.genebank),
                "mother": _parent_name(r, "mother"),
                "father": _parent_name(r, "father"),
                "taken": r.id in taken,
            }
            for r in rabbits
        ],
        **_contact_basis(member),
    }


def _contact_basis(member):
    town = orter.by_postal_code(member.membership.postal_code)
    return {
        "town": town.name if town else None,
        "region": town.region if town else None,
        "phone": member.phone,
        "email": member_address(member, _now()),
    }


def wanted_basis(user):
    """The form of a new wanted ad: form_basis without rabbits."""
    return {"rabbits": [], **_contact_basis(_require_member(user))}


def _litter_form(litter):
    """The seller's own view. A kit has the place and the name it has in the roster, to be told from its siblings."""
    places = _places(litter)
    kits = [
        {
            "id": b.id,
            "position": places[b.id],
            "label": b.label,
            "sex": b.observed_sex,
            "color": b.observed_color,
            "fate": b.fate,
            "selectable": _for_sale(b),
            "preselected": _for_sale(b) and b.fate == "undecided",
        }
        for b in _litter_kits(litter.id)
    ]
    parents = [p and (p.name or p.number) for p in (litter.mother, litter.father)]
    return {
        "id": litter.id,
        "born": _iso(litter.birth_date),
        "size": litter.litter_size,
        "mother": parents[0],
        "father": parents[1],
        "kits": kits,
    }


def _own_draft(member, herd, of):
    """The id of the seller's draft of the rabbit or litter where it is now: one of a former herd cannot be opened."""
    drafts = Ad.select(Ad.id).where(
        of, Ad.herd == herd, Ad.advertiser == member.id, Ad.published_at.is_null(True), Ad.ended_at.is_null(True)
    )
    return drafts.order_by(Ad.updated_at.desc()).scalar()


def litter_basis(user, breeding_id):
    """The form of a litter's ad: form_basis with the litter in place of the herd's rabbits."""
    litter, member = _litter_of(user, breeding_id)
    if _litter_taken(Ad(breeding=litter)):  # before anything is written, not at the preview
        raise AdError(409, LITTER_TAKEN)
    draft = _own_draft(member, litter.breeding_herd_id, Ad.breeding == litter.id)
    return {"rabbits": [], "litter": _litter_form(litter), "draft": draft, **_contact_basis(member)}


def _lacking(litter, for_sale):
    """What the litter needs before it can be advertised."""
    missing = {"mother": litter.mother_id, "father": litter.father_id, "born": _born(litter), "kits": for_sale}
    return [name for name, there in missing.items() if not there]


def on_litters(user, herd_id):
    """The `ad` field of each litter of the herd, by litter id; empty for who has nothing to do with the herd.
    "vilar": a published ad that does not apply now, which still keeps the litter from another."""
    herd = Herd.get_or_none(Herd.id == herd_id) if herd_id else None
    if herd is None:
        return {}
    litters = list(Breeding.select().where(Breeding.breeding_herd_id == herd.id))
    if advertiser_for(user, herd) is None:
        if not user.owns_herd_of(herd):
            return {}
        refused = _rabbit_state(_without_right(user))
        return {str(b.id): refused for b in litters}
    now = _now()
    ads = {}
    where = [Ad.herd == herd.id, Ad.breeding.is_null(False), Ad.ended_at.is_null(True)]
    for ad in Ad.select().where(*where).order_by(Ad.updated_at.desc()):
        ads.setdefault(ad.breeding_id, []).append(ad)
    kits = Bunny.select(Bunny.breeding).where(
        Bunny.breeding.in_([b.id for b in litters]), Bunny.individual.is_null(True), Bunny.fate.in_(FOR_SALE_FATES)
    )
    for_sale = {b.breeding_id for b in kits}
    listed = {}
    for litter in litters:
        mine = ads.get(litter.id, [])
        lacking = _lacking(litter, litter.id in for_sale)
        entry = next((_rabbit_state("publik", user, a) for a in mine if is_live(a, now)), None)
        resting = next((a for a in mine if _published_with_right(a, now)), None) if entry is None else None
        if resting:
            entry = _rabbit_state("vilar", user, resting)
        elif entry is None:
            draft = next((a for a in mine if not a.published_at and a.advertiser.user_id == user.id), None)
            entry = _rabbit_state("utkast", user, draft) if draft else _rabbit_state("saknar" if lacking else "kan")
        if lacking and entry["state"] != "publik":
            entry["saknar"] = lacking
        listed[str(litter.id)] = entry
    return listed


def state(ad):
    """ "utkast", "publik", "vilar" (published, but does not apply now), "utgangen", "borttagen" or "nekad"."""
    if ad.ended_at:
        return ad.ended_reason
    if not ad.published_at:
        return "utkast"
    if ad.expires_at <= _now():
        return "utgangen"
    return "publik" if is_live(ad) else "vilar"


def draft_basis(user, number, individual_id):
    """form_basis for a new ad of the rabbit the page showed as `number`."""
    rabbit = Individual.get_or_none(Individual.id == individual_id)
    herd = rabbit.current_herd if rabbit else None
    # one answer for every rabbit the account may not advertise, so that none says which rabbits there are
    if herd is None or not _holds(rabbit, herd.id) or advertiser_for(user, herd) is None:
        raise AdError(404, "Du kan bara välja levande kaniner som finns i din besättning.")
    if rabbit.number != number:
        raise AdError(409, RABBIT_RENUMBERED)
    of = Ad.id.in_(AdRabbit.select(AdRabbit.ad).where(AdRabbit.individual == rabbit.id))
    return {**form_basis(user, herd), "draft": _own_draft(advertiser_for(user, herd), herd, of)}


def _rest_reason(ad):
    """Why a published ad does not apply: "ratt", "annan_annons", "utan_intyg", "sald" or "borta"."""
    if not has_right(ad):
        return "ratt"
    if ad.breeding_id:
        if not _offered(ad):
            return "kull_slut"
        return "annan_annons" if _complete(ad.breeding) else "kull_ofullstandig"
    rabbits = _rabbits(_listed(ad))
    if any(_sellable(r, ad.herd_id) for r in rabbits):
        return "annan_annons"
    if any(_holds(r, ad.herd_id) for r in rabbits):
        return "utan_intyg"
    return "sald" if any(r.alive and not r.voided for r in rabbits) else "borta"


def _has_for_sale(ad):
    if ad.breeding_id:
        return bool(_offered(ad)) and _complete(ad.breeding)
    return any(_sellable(r, ad.herd_id) for r in _rabbits(_listed(ad)))


def _allows_extension(ad):
    if ad.breeding_id:
        return bool(_offered(ad)) and _complete(ad.breeding) and not _litter_taken(ad)
    ids = [r.id for r in _rabbits(_listed(ad)) if _sellable(r, ad.herd_id)]
    return bool(ids) and not _taken(ad, ids)


def _summary(user, ad, closed):
    """A row of "mina"."""
    current, seller, wanted = state(ad), ad.advertiser, ad.kind == "sok"
    reason = None
    extendable = current in ("publik", "vilar", "utgangen") and (wanted or _allows_extension(ad))
    if ad.ended_at is None and closed:
        reason = "atkomst"
    elif current == "vilar":
        reason = _rest_reason(ad)
    elif current in ("utkast", "utgangen") and not has_right(ad):
        reason = "ratt"
    elif current == "utgangen" and not wanted and not _has_for_sale(ad):
        reason = _rest_reason(ad)
    return {
        "id": ad.id,
        "kind": ad.kind,
        "title": own_title_of(ad),
        "ended_note": ad.ended_note,  # only the association's removal has one
        "state": current,
        "reason": reason,
        "extendable": extendable,  # as far as the rabbits go: the right is `reason`'s, the rest `extend` says
        "expires_at": _iso(ad.expires_at),
        "advertiser_name": seller.display_name,
        "mine": seller.user_id == user.id,
    }


def own_ads(user, closed=False):
    """The ads of `user`, also without the right left, and the others of the herds `user` has the right to."""
    with snapshot_read():
        member = active_member(user)
        herds = [herd.id for herd in _herds_of(member)] if member else []
        persons = Member.select(Member.id).where(Member.user == user.id)
        query = Ad.select().where(Ad.advertiser.in_(persons) | Ad.herd.in_(herds))
        return [_summary(user, ad, closed) for ad in query.order_by(Ad.updated_at.desc(), Ad.id.desc())]


def _without_right(user):
    """Why `user`, who has a herd by the old role, may not advertise from it: the role gives no right."""
    return "ingen_ratt" if active_member(user) else "ej_kopplad"


def sale_state(user, closed=False):
    """
    Whether `user` may advertise a rabbit, in the words of `on_rabbit`; None for who has no herd. `closed`: the access
    rules refuse the account the form.
    """
    member = active_member(user)
    if member and _herds_of(member):
        return "atkomst" if closed else "kan"
    return _without_right(user) if user.is_owner else None


def _rabbit_state(state_, user=None, ad=None):
    return {
        "state": state_,
        "id": ad.id if ad else None,
        "expires_at": _iso(ad.expires_at) if ad else None,
        "mine": bool(ad and ad.advertiser.user_id == user.id),
        "advertiser_name": ad.advertiser.display_name if ad else None,
    }


def on_rabbit(user, rabbit):
    """The `ad` field of the rabbit's page; None with the feature off or nothing `user` could advertise."""
    herd = rabbit.current_herd
    if not settings.annonser.enabled or user is None or herd is None or not _holds(rabbit, herd.id):
        return None
    if advertiser_for(user, herd) is None:
        return _rabbit_state(_without_right(user)) if user.owns_herd_of(herd) else None
    ads = list(
        Ad.select()
        .join(AdRabbit)
        .where(AdRabbit.individual == rabbit.id, Ad.herd == herd.id, Ad.ended_at.is_null(True))
        .order_by(Ad.updated_at.desc())
    )
    now = _now()
    for ad in ads:
        if _published_with_right(ad, now) and rabbit.id in [r.id for r in applying(ad, now)]:
            return _rabbit_state("publik", user, ad)
    for ad in ads:
        if not ad.published_at and ad.advertiser.user_id == user.id:
            return _rabbit_state("utkast", user, ad)
    return _rabbit_state("kan" if _certificate(rabbit) else "utan_intyg")


def edit_view(ad):
    """The advertiser's form. The caller has checked that it is the advertiser who asks."""
    with snapshot_read():  # the text and the photo choice of one version
        return _edit_view(Ad.get_by_id(ad.id))


def _edit_view(ad):
    current = state(ad)
    place = {"body": ad.body, "town": ad.town, "region": ad.town_region}
    ticks = {"show_phone": ad.show_phone, "show_email": ad.show_email, "koharen": ad.koharen_at is not None}
    if ad.kind == "sok":
        fields = {"kind": ad.kind, "title": ad.title, "breed": _breed(ad), **place, **ticks}
        underlag = wanted_basis(ad.advertiser.user)
    elif ad.breeding_id:
        fields = {
            "litter": ad.breeding_id,
            "kits": [b.id for b in _offered(ad)],
            **place,
            "price": ad.price,
            "audience": ad.audience,
            **ticks,
        }
        underlag = {"rabbits": [], "litter": _litter_form(ad.breeding), **_contact_basis(ad.advertiser)}
    else:
        fields = {
            "individuals": [r.id for r in _rabbits(_listed(ad)) if _holds(r, ad.herd_id)],
            **place,
            "price": ad.price,
            "audience": ad.audience,
            **ticks,
            "show_number": ad.show_number,
        }
        underlag = form_basis(ad.advertiser.user, ad.herd, ad)
    if ad.kind != "sok":
        chosen = _chosen(ad)
        listed = set(fields.get("individuals", ()))  # not a sold rabbit's: they are the buyer's now
        fields["photos"] = {
            str(photo.id): photo.id in chosen
            for photo in _own_photos(ad)
            if ad.breeding_id or photo.individual_id in listed
        }
    return {
        "kind": ad.kind,
        "state": current,
        "reason": _rest_reason(ad) if current == "vilar" else None,
        "updated_at": ad.updated_at.isoformat(),  # Flask's own format drops the microseconds _require_seen compares
        "expires_at": _iso(ad.expires_at),
        "fields": fields,
        "underlag": underlag,
    }


# --- Koharen, the member magazine ---


def koharen_ads(now=None):
    """
    The public ads ticked for Koharen: sales, then wanted, the breeds apart, the newest first. An ad whose contact
    details are gone since the tick is left out: nobody could answer it.
    """
    now = now or _now()
    where = [Ad.published_at.is_null(False), Ad.ended_at.is_null(True), Ad.expires_at > now]
    newest = Ad.select().where(*where, Ad.koharen_at.is_null(False)).order_by(Ad.published_at.desc(), Ad.id.desc())
    breeds = ("gotlandskanin", "mellerudskanin", BOTH_BREEDS)
    live = [
        ad
        for ad in newest
        if is_live(ad, now) and any(_printed_contact(ad.advertiser, ad.show_phone, ad.show_email, now))
    ]
    return sorted(live, key=lambda ad: (ad.kind == "sok", breeds.index(_breed(ad))))


def _printed_rabbit(individual):
    born = _birth_date(individual)
    about = [SEX_LABEL.get(individual.sex), (_color(individual) or "").lower(), born and f"född {born.isoformat()}"]
    who = ", ".join(filter(None, (_public_text(individual.name), individual.number)))
    said = ", ".join(filter(None, about))
    lines = [f"{who}. {said}." if said else f"{who}."]
    litter = individual.breeding
    parents = [("Mor", litter.mother), ("Far", litter.father)] if litter else []
    # as a litter's parents (drift#247): the name, the number only for one without
    named = [f"{label}: {_public_text(p.name) or p.number}." for label, p in parents if p]
    return lines + ([" ".join(named)] if named else [])


def _printed_litter(ad):
    litter, kits = ad.breeding, _kits(ad)
    born = f"född {litter.birth_date.isoformat()}"
    size = litter.litter_size
    said = f"{size} {'unge föddes' if size == 1 else 'ungar föddes'}, " if size is not None else ""
    each = [
        ", ".join(
            filter(
                None,
                (
                    f"unge {k['position']}",
                    k["label"],
                    SEX_LABEL.get(k["sex"], "oklart om hona eller hane").lower(),
                    (k["color"] or "").lower(),
                ),
            )
        )
        for k in kits
    ]
    return f"{litter_title(litter, True)}, {born}. {said}{len(kits)} är till salu: {'; '.join(each)}."


def _printed(ad):
    """(id, the lines before the pictures, the photos, the last line) of an ad in the file."""
    wanted, seller = ad.kind == "sok", ad.advertiser
    breed = "gotlandskanin och mellerudskanin" if _breed(ad) == BOTH_BREEDS else _breed(ad)
    lines = [f"{'SÖKES' if wanted else 'SÄLJES'}: {breed}"]
    rabbits = [] if ad.breeding_id else applying(ad)
    if wanted:
        lines.append(ad.title)
    for rabbit in rabbits:
        lines += _printed_rabbit(rabbit)
    if ad.breeding_id:
        lines.append(_printed_litter(ad))
    if ad.body:
        lines.append(ad.body.replace("\r\n", "\n"))
    place = [f"Finns i {ad.town}, {ad.town_region}."]
    if ad.price is not None:
        place.append(f"Pris: {ad.price} kr{' per unge' if ad.breeding_id else ''}.")
    if not wanted:
        place.append(_SOLD_IN_PRINT[ad.audience])
    if ad.breeding_id:
        place.append("Ungarna får intyg innan de säljs.")
    lines.append(" ".join(place))
    contact = [f"Kontakt: {', '.join(filter(None, (seller.display_name, None if wanted else ad.herd.herd)))}."]
    phone, email = _printed_contact(seller, ad.show_phone, ad.show_email, _now())
    if phone:
        contact.append(f"Telefon: {phone}.")
    if email:
        contact.append(f"E-post: {email.strip().lower()}.")
    lines.append(" ".join(contact))
    if ad.breeding_id:
        photos = rabbit_photo.litter_photos(ad.breeding_id)
    else:
        photos = [photo for rabbit in rabbits for photo in rabbit_photo.photos(rabbit)]
    photos = _chosen_of(ad, photos)
    # the tick on the photo, "Föreningen får använda bilderna", is what allows it in Koharen
    photos = [photo for photo in photos if photo.allowed_at]
    ends = ad.expires_at.astimezone(ZoneInfo("Europe/Stockholm")).date()
    return ad.id, lines, photos, f"Annonsen gäller till {ends.isoformat()}."


def _print_picture(photo):
    """The largest JPEG that is kept, without metadata; None without a readable file."""
    found = _photo_source(photo, "original" if photo.large else "stor")
    if found is None:
        return None
    data, stored = found
    try:
        return data if stored else rabbit_photo.jpeg(data, "stor")  # a public file may carry metadata
    except OSError:  # not an image
        return None


def koharen_file():
    """
    (the zip, the ids of its ads). Ads and contacts are read in one snapshot, the picture files after it: an old photo
    is read under its rabbit's lock, which a read-only transaction cannot take.
    """
    with snapshot_read():
        entries = [_printed(ad) for ad in koharen_ads()]
    buffer, blocks = io.BytesIO(), []
    with zipfile.ZipFile(buffer, "w") as archive:
        for ad_id, lines, photos, last in entries:
            names = []
            for photo in photos:
                data = _print_picture(photo)
                if data is None:
                    continue
                name = f"annons-{ad_id}-{len(names) + 1}.jpg"
                archive.writestr(name, data)
                by = _public_text(photo.photographer)
                names.append(f"{name} (foto: {by})" if by else name)
            pictures = [f"Bilder: {', '.join(names)}"] if names else []
            blocks.append("".join(f"{line}\n" for line in [*lines, *pictures, last]))
        archive.writestr("annonser.txt", "\n".join(blocks).encode("utf-8-sig"))
    return buffer.getvalue(), [entry[0] for entry in entries]
