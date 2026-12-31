"""
How a buyer reaches the seller of a public rabbit ad (#60): the reply, its code, what Stamboken says about the sender
and the three mails. Anyone may call this, and it sends mail to private persons. Then what happens to an ad with time:
the reminder, its link and the nightly purge.

Lock order, as in utils.annonser: the ad's row, then its rabbits, then mail rows. A reader who is not signed in is None.
"""

import contextlib
import hmac
import logging
import re
import secrets
import textwrap
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from extensions import limiter
from flask import request
from limits import parse as parse_limit
from peewee import fn

from utils import login_code, mail, settings
from utils.annonser import (
    OTHER_ACCOUNT,
    TOO_MANY,
    AdError,
    _forget_mails,
    _herds_of,
    _locked,
    _published_with_right,
    _remove,
    _storable,
    active_member,
    advertiser_address,
    breed_of,
    delete_messages,
    extend,
    extension_refused,
    has_right,
    is_live,
    live_or_error,
    lock_account,
    may_contact,
    member_address,
    no_right,
    own_title_of,
    title_of,
)
from utils.buyer_mail import sv_date
from utils.report_code import mail_addresses

from utils.database import (  # isort: skip
    DB_PROXY,
    Ad,
    AdMessage,
    Genebank,
    Herd,
    MailMessage,
    Member,
    snapshot_read,
)

logger = logging.getLogger(__name__)

MAX_MESSAGE = 3000
PER_AD = 3  # messages an ad and sender
# the same text from the same sender within this is one message: a double click or a retry
SENT_AGAIN = timedelta(minutes=10)
GONE = "Annonsen går inte längre att svara på."
SELLER_CALLS = "Säljaren tar bara emot samtal."
ADVERTISER_CALLS = "Annonsören tar bara emot samtal."
MEMBERS_ONLY = "Bara medlemmar kan svara på den här annonsen."
# one plain address: no list, no name, no comment, no line break, nothing that reads differently than it is
_ADDRESS = re.compile(r"[a-z0-9.!#$%&*+/^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+")
_SOLD_TO = {
    "medlem": "Säljaren säljer bara till medlemmar.",
    "besattning": "Säljaren säljer bara till genbanksbesättningar.",
}
REMIND_BEFORE = timedelta(days=7)
# What purge deletes, by age. An ad that is over is kept KEPT, and its reminder's link works as long after the end date.
KEPT = timedelta(days=30)
REFUSED_KEPT = timedelta(days=90)  # an ad the association removed
UNCONFIRMED_KEPT = timedelta(hours=24)
CODE_MAIL_KEPT = timedelta(days=1)
LINK_GONE = "Länken gäller inte längre."
NO_MEMBERSHIP = "Ditt konto hör inte till ett aktivt medlemskap."
UNUSABLE_ADDRESS = "Din e-post i medlemsregistret går inte att använda här. Skriv en adress."


def _now():
    return datetime.now(timezone.utc)


def _limit(*limits):
    """
    Counts the call against each (limit, key) in turn and stops at the first one passed, so that a caller who is over
    her own does not use up the one for all. A counter that does not answer lets nothing through.
    """
    if not (limiter.enabled and limiter.initialized):
        return
    try:
        under = all(limiter.limiter.hit(parse_limit(limit), key, "marknad") for limit, key in limits)
    except Exception as exc:  # pylint: disable=broad-except
        logger.exception("A limit of the ads' contact could not be checked")
        raise AdError(503, "Det går inte att skicka just nu. Försök igen om en stund.") from exc
    if not under:
        raise AdError(429, TOO_MANY)


TOO_LONG = "Skriv ett meddelande på högst 3 000 tecken."


def _text(body, empty=TOO_LONG):
    body = body.replace("\r\n", "\n").strip() if _storable(body) else ""
    if not body:
        raise AdError(400, empty, "body")
    if len(body) > MAX_MESSAGE:
        raise AdError(400, TOO_LONG, "body")
    return body


def _typed_address(email, member):
    email = email.strip().lower() if isinstance(email, str) else ""
    if not email:
        unusable = member and (member.email or "").strip()
        raise AdError(400, UNUSABLE_ADDRESS if unusable else "Skriv din e-postadress.", "email")
    if len(email) > 254 or not _ADDRESS.fullmatch(email):
        raise AdError(400, "Skriv en giltig e-postadress.", "email")
    return email


def _require_browser(browser):
    """The browser's own secret, which the code is bound to."""
    if not (_storable(browser) and 16 <= len(browser) <= 200):
        raise AdError(400, "Ladda om sidan och försök igen.")


def _require_codes():
    try:
        login_code.refuse_unsafe()
    except login_code.CodeRefused as exc:
        raise AdError(503, "Det går inte att skicka någon kod just nu. Försök igen senare.") from exc


def _require_buyer(user, ad, status):
    if not may_contact(user, ad):
        raise AdError(status, MEMBERS_ONLY if ad.kind == "sok" else _SOLD_TO.get(ad.audience, GONE))


def _require_seller_address(ad):
    if member_address(ad.advertiser, _now()) is None:
        raise AdError(409, ADVERTISER_CALLS if ad.kind == "sok" else SELLER_CALLS)


def _require_room(ad, user, address):
    """
    At most PER_AD messages an ad and sender. Without an account only confirmed ones count: asked before the code, the
    answer would tell anyone that the address has written before.
    """
    sender = (
        AdMessage.sender_user == user.id
        if user
        else AdMessage.sender_user.is_null() & (AdMessage.sender_email == address)
    )
    sent = AdMessage.select().where(
        AdMessage.ad == ad.id, AdMessage.kind == "svar", AdMessage.confirmed_at.is_null(False), sender
    )
    if sent.count() >= PER_AD:
        raise AdError(429, "Du har redan skickat tre meddelanden om den här annonsen.")


def _sent_before(ad, user, body, address, browser):
    """The message this one repeats, or None. With a code it must be the same browser's, and not a dead one."""
    where = [
        AdMessage.ad == ad.id,
        AdMessage.kind == "svar",
        AdMessage.body == body,
        AdMessage.created_at > _now() - SENT_AGAIN,
        AdMessage.sender_user == user.id if user else AdMessage.sender_user.is_null(),
    ]
    if browser is None:
        where.append(AdMessage.nonce.is_null())
    else:
        where += [
            AdMessage.sender_email == address,
            AdMessage.browser_hash == login_code.browser_hash(browser),
            AdMessage.confirmed_at.is_null(False) | (AdMessage.failed < login_code.TRIES),
        ]
    return AdMessage.select().where(*where).order_by(AdMessage.id.desc()).first()


def _code_key(address):
    """One mailbox gets one allowance, whatever +tag is typed."""
    local, _, domain = address.partition("@")
    return mail.address_hash(f"{local.split('+')[0]}@{domain}")


def _code_limits(address):
    """Each code is a mail to an address that anyone may have typed."""
    return [
        ("10 per hour", f"code-ip:{request.remote_addr}"),
        ("3 per day", f"code-to:{_code_key(address)}"),
        ("60 per hour", "codes"),
    ]


def _new_code(message, address):
    """Another code for the same message: the old one stops working, and the ten minutes and the tries start over."""
    _limit(*_code_limits(address))
    message.nonce, message.failed, message.created_at = secrets.token_hex(16), 0, _now()
    message.save()
    _queue("annons.kod", "ad_message_code", message)


def reply(ad, user, body, email, browser, trap=False, again=False):
    """
    (the message, whether its code is needed). A code or the reply is queued here; `again` asks for a new code for a
    message that waits for one. With `trap` every check is made and the answer looks the same, but nothing is stored,
    sent or counted.
    """
    body = _text(body)
    with DB_PROXY.atomic():
        ad = _locked(ad.id, lambda locked: None)
        lock_account(user)
        member = active_member(user)
        address = member_address(member, _now()) if member else None
        code = address is None
        if again and not code:  # their address began to work while they waited: "a new code" must not send the message
            raise AdError(409, "Du behöver ingen kod längre. Skicka meddelandet igen.")
        if code:
            address = _typed_address(email, member)
            _require_browser(browser)
            _require_codes()
        address = address.strip().lower()
        if not is_live(ad):
            raise AdError(404, "Annonsen finns inte längre.")
        _require_buyer(user, ad, 403)
        _require_seller_address(ad)
        found = _sent_before(ad, user, body, address, browser if code else None)
        if found:
            waiting = code and not found.confirmed_at
            if waiting and again and not trap:
                _new_code(found, address)
            return found, waiting
        if not code:
            _require_room(ad, user, address)
        if trap:
            next_id = (AdMessage.select(fn.MAX(AdMessage.id)).scalar() or 0) + 1
            return AdMessage(id=next_id, sender_email=address), code
        limits = [("20 per day", f"reply:{user.id}")] if user else []
        if code:
            limits += _code_limits(address)
        _limit(*limits)
        message = AdMessage.create(
            ad=ad,
            kind="svar",
            sender_member=member,
            sender_user=user.id if user else None,
            sender_email=address,
            body=body,
            nonce=secrets.token_hex(16) if code else None,
            browser_hash=login_code.browser_hash(browser) if code else None,
            confirmed_at=None if code else _now(),
        )
        if code:
            _queue("annons.kod", "ad_message_code", message, "annons-kod")
        else:
            _queue("annons.svar", "ad_message_seller", message, "annons-svar")
    return message, code


def _queue(kind, recipient, message, key=None):
    """`key`: at most one such mail for the message."""
    mail.enqueue_mail(
        kind,
        recipient,
        message.id,
        {"message_id": message.id},
        ref=("ad_message", message.id),
        dedupe_key=key and f"{key}:{message.id}",
    )


def report(ad, user, body, email):
    """An ad is reported to those who look after the breed. An address is asked for, never required."""
    body = _text(body, "Skriv vad som är fel.")
    email = None if email in (None, "") else _typed_address(email, None)
    _limit(("3 per day", f"report-ip:{request.remote_addr}"), ("20 per hour", "reports"))
    with DB_PROXY.atomic():
        # the ad's row too: the message's foreign key takes it, and an erasure takes the ad before the account
        ad = _locked(ad.id, lambda locked: None)
        lock_account(user)
        message = AdMessage.create(
            ad=ad,
            kind="anmalan",
            sender_member=active_member(user),
            sender_user=user.id if user else None,
            sender_email=email,
            body=body,
            confirmed_at=_now(),
        )
        _queue("annons.anmalan", "ad_message_manager", message, "annons-anmalan")
        if ad.genebank_id is None:  # both breeds: the other breed's address too
            _queue("annons.anmalan", "ad_message_manager_2", message, "annons-anmalan2")
    return message


def contact_details(ad_id, user):
    """
    The advertiser's ticked phone and e-mail, for those the seller sells to. Read in one snapshot: a tick taken away
    never gives a number that was changed afterwards.
    """
    _limit(("20 per hour", f"contact:{user.id}") if user else ("5 per hour", f"contact-ip:{request.remote_addr}"))
    with snapshot_read():
        ad = live_or_error(ad_id)
        _require_buyer(user, ad, 403)
        seller = Member.get_by_id(ad.advertiser_id)
        phone = (seller.phone or "").strip() if ad.show_phone else ""
        email = member_address(seller, _now()) if ad.show_email else None
        return {"phone": phone or None, "email": email.strip().lower() if email else None}


def erase_sender(email):
    """
    Deletes every message and report written with the address, and the mails of them (`flask members
    radera-avsandare`), for someone outside the association who asks. Returns how many there were.
    """
    address = (email or "").strip().lower()
    if not address:
        return 0
    theirs = fn.LOWER(AdMessage.sender_email) == address
    with DB_PROXY.atomic():
        # the ads' rows first, as everywhere: no code is confirmed while its message is taken away
        ads = AdMessage.select(AdMessage.ad).where(theirs)
        list(Ad.select(Ad.id).where(Ad.id.in_(ads)).order_by(Ad.id).for_update())
        return delete_messages(theirs)


def _usable(message):
    """An unconfirmed code holds for ten minutes and three tries."""
    return (
        message.confirmed_at is None
        and message.failed < login_code.TRIES
        and message.created_at > _now() - login_code.VALID_FOR
    )


def _browsers_message(ad, message_id, browser):
    """
    The ad's message with a code that this browser wrote. One answer for every other case, given before anything else
    about the message: an id tells nothing, and a stranger can use up no tries.
    """
    message = None
    if type(message_id) is int and 0 < message_id < 2**31 and _storable(browser):
        message = AdMessage.get_or_none(
            AdMessage.id == message_id,
            AdMessage.ad == ad.id,
            AdMessage.kind == "svar",
            AdMessage.nonce.is_null(False),
            AdMessage.browser_hash == login_code.browser_hash(browser),
        )
    if message is None:
        raise AdError(400, "Koden gäller inte. Klicka på Skicka koden igen för att få en ny.", "code")
    return message


def _refused_code(message, code):
    """None when the code is right, else what to say. A wrong try is counted here: the caller commits, then raises."""
    if message.confirmed_at is None and not _usable(message):
        return "Koden gäller inte längre. Klicka på Skicka koden igen för att få en ny."
    digits = re.sub(r"[\s-]", "", code) if isinstance(code, str) and len(code) <= 20 else ""
    right = mail.one_time_code(message.id, message.nonce)
    if re.fullmatch("[0-9]{8}", digits) and hmac.compare_digest(right, digits):
        return None
    if message.confirmed_at is None:
        message.failed += 1
        message.save()
    return "Koden stämmer inte. Läs i mejlet och försök igen."


def confirm(ad_id, message_id, browser, code, user=None):
    """
    The code was right: the reply is queued, once. `user` is who is signed in now, who must be who wrote it. The ad's
    lock makes the count of tries exact. The writer has seen the ad, so one that is gone is 409.
    """
    _require_codes()
    with DB_PROXY.atomic():
        try:
            ad = _locked(ad_id, lambda locked: None)
        except AdError as exc:
            if exc.status != 404:
                raise
            raise AdError(409, GONE) from exc
        if not is_live(ad):
            raise AdError(409, GONE)
        message = _browsers_message(ad, message_id, browser)
        if message.sender_user_id != (user.id if user else None):
            raise AdError(409, OTHER_ACCOUNT)
        refused = _refused_code(message, code)
        if refused is None and message.confirmed_at is None:
            _require_buyer(user, ad, 409)
            _require_seller_address(ad)
            _require_room(ad, user, message.sender_email)
            message.confirmed_at = _now()
            message.save()
            _queue("annons.svar", "ad_message_seller", message, "annons-svar")
    if refused:
        raise AdError(400, refused, "code")
    return message


def _lines(user, member, by_code):
    """
    What Stamboken knows about the sender, as it is now: a role taken back shows. `by_code` says whether the address
    was proven with a code, which a member who has since left may never have done.
    """
    if member is None:
        roles = []
        if user is not None:
            roles = [f"Genbanksansvarig för {breed_of(Genebank.get_by_id(g))}." for g in sorted(user.is_manager or [])]
            roles += ["Administratör."] if user.is_admin else []
        if roles:
            return roles
        return ["Inte inloggad som medlem.", *(["E-postadressen är bekräftad med kod."] if by_code else [])]
    number = member.membership.member_number
    lines = [f"Medlem i föreningen, medlemsnummer {number}." if number else "Medlem i föreningen."]
    for herd in sorted(_herds_of(member, Herd.is_active), key=lambda h: h.herd):
        keeps = member.role == "skotare" or herd.membership_id != member.membership_id
        verb = "Sköter" if keeps else "Har"
        lines.append(f"{verb} genbanksbesättningen {herd.herd} ({breed_of(herd.genebank)}), som är aktiv.")
    return lines if len(lines) > 1 else [*lines, "Har ingen genbanksbesättning."]


def sender_lines(message):
    """
    _lines of the account that wrote, unless its member is another than then: the account has been unlinked or linked
    since, and the member's number and herds, or a role, would be put to someone else's text.
    """
    user = message.sender_user
    member = active_member(user)
    if (member.id if member else None) != message.sender_member_id:
        user = member = None
    return _lines(user, member, message.nonce is not None)


def sender_view(user, ad):
    """
    For the box "Det här ser säljaren om dig", before anything is sent. Without a membership or a role the lines say
    only what the code will have shown, so there are none yet. `refused`: no message more is taken.
    """
    member = active_member(user)
    address = member_address(member, _now()) if member else None
    view = {"lines": _lines(user, member, True), "reply_to": address.strip().lower() if address else None}
    if member and not address and (member.email or "").strip():
        view["note"] = UNUSABLE_ADDRESS
    if user and not member and not (user.is_manager or user.is_admin):
        view.update(lines=[], note=NO_MEMBERSHIP)
    if user:
        try:
            _require_room(ad, user, address)
        except AdError as exc:
            view["refused"] = exc.detail
    return view


# --- The mails ---


def _quoted_lines(text):
    """
    A stranger's text, in lines short enough that no mail program wraps one and lets the rest of it out of the quote.
    The template puts "> " before each.
    """
    return [part for line in text.splitlines() for part in (textwrap.wrap(line, 70) or [""])]


def _message(params):
    return AdMessage.get_or_none(AdMessage.id == params["message_id"])


@mail.recipient_kind("ad_message_code")
def _code_recipient(message_id):
    message = AdMessage.get_or_none(AdMessage.id == message_id)
    if not settings.annonser.enabled or message is None or not _usable(message):
        return None
    return mail.Recipient(message.sender_email, f"Avsändare av annonssvar {message.id}", recheck_before_send=True)


@mail.recipient_kind("ad_message_seller")
def _seller_recipient(message_id):
    """
    The advertiser's address as it is now; none once the ad is ended, has run out or lost its right, or with the feature
    off.
    """
    message = AdMessage.get_or_none(AdMessage.id == message_id)
    if not (settings.annonser.enabled and message and message.confirmed_at):
        return None
    if not _published_with_right(message.ad, _now()):
        return None
    seller = message.ad.advertiser
    address = member_address(seller, _now())
    return mail.Recipient(address, f"{seller.first_name} {seller.last_name}", recheck_before_send=True)


@mail.recipient_kind("ad_message_manager")
def _manager_recipient(message_id):
    message = AdMessage.get_or_none(AdMessage.id == message_id)
    contacts = settings.annonser.contacts
    address = contacts.get(message.ad.genebank_id or min(contacts)) if message else None
    return mail.Recipient(address, "Genbanksansvarig") if address else None


@mail.recipient_kind("ad_message_manager_2")
def _second_manager_recipient(message_id):
    message = AdMessage.get_or_none(AdMessage.id == message_id)
    if message is None or message.ad.genebank_id is not None:
        return None
    contacts = settings.annonser.contacts
    return mail.Recipient(contacts[max(contacts)], "Genbanksansvarig")


@mail.mail_kind("annons.kod", priority=1, category="T")
def _code_mail(params):
    """Only the code: neither the message nor the ad's text, or the form would send any text to any address."""
    message = _message(params)
    if message is None:
        return None
    return {"code": login_code.shown(mail.one_time_code(message.id, message.nonce))}


@mail.mail_kind("annons.svar", priority=1, category="T")
def _reply_mail(params):
    message = _message(params)
    if message is None:
        return None
    ad = message.ad
    return {
        "title": title_of(ad),
        "wanted": ad.kind == "sok",
        "litter": ad.breeding_id is not None,
        "message": _quoted_lines(message.body),
        "lines": sender_lines(message),
        "reply_to": message.sender_email,
    }


@mail.mail_kind("annons.anmalan", priority=1, category="T")
def _report_mail(params):
    message = _message(params)
    if message is None:
        return None
    return {
        "ad_id": message.ad_id,
        "message": _quoted_lines(message.body),
        "address": message.sender_email,
        "reply_to": message.sender_email,
    }


# --- The reminder and its link ---


def remind(now):
    """The daily reminder: once per end date, a live ad that ends within REMIND_BEFORE. Returns how many."""
    if not settings.annonser.enabled:
        return 0
    due = (
        Ad.published_at.is_null(False),
        Ad.ended_at.is_null(True),
        Ad.reminded_at.is_null(True),
        Ad.expires_at > now,
        Ad.expires_at <= now + REMIND_BEFORE,
    )
    queued = 0
    for ad_id in [ad.id for ad in Ad.select(Ad.id).where(*due).order_by(Ad.id)]:
        try:
            with DB_PROXY.atomic():
                ad = Ad.select().where(Ad.id == ad_id, *due).for_update().first()
                if ad is None or not is_live(ad, now):
                    continue
                # not _store: `updated_at` is what the seller's open form is checked against
                Ad.update(reminded_at=now).where(Ad.id == ad.id).execute()
                mail.enqueue_mail(
                    "annons.paminnelse",
                    "member",
                    ad.advertiser_id,
                    {"ad_id": ad.id},
                    ref=("ad", ad.id),
                    dedupe_key=f"annons-paminnelse:{ad.id}:{_minute(ad.expires_at)}",
                )
            queued += 1
        except Exception as exc:  # pylint: disable=broad-except  # the next ad still gets its reminder
            logger.error("The reminder of ad %s failed: %s", ad_id, type(exc).__name__)
    return queued


def _minute(moment):
    return f"{moment.astimezone(timezone.utc):%Y%m%d%H%M}"


def link_purpose(ad, address):
    """The reminder's link holds for this end date and this address: a new end date makes it work once."""
    return f"annons:{_minute(ad.expires_at)}:{mail.address_hash(address)[:16]}"


def link_ad(token, now):
    """
    The ad the link is for, its row locked, or None. Call inside the transaction that acts on it. An address counts
    only while mail may still go to the advertiser there.
    """
    ad_id = token.partition(".")[0] if isinstance(token, str) else ""
    if not (ad_id.isascii() and ad_id.isdigit() and len(ad_id) < 10):
        return None
    try:
        ad = _locked(int(ad_id), lambda locked: None)
    except AdError as exc:
        if exc.status != 404:
            raise
        return None
    if ad.ended_at or not ad.published_at or ad.expires_at + KEPT < now:
        return None
    addresses = mail_addresses(ad.advertiser, now)
    return ad if any(mail.verify_link(link_purpose(ad, a), token) == ad.id for a in addresses) else None


@contextlib.contextmanager
def _linked(token):
    with DB_PROXY.atomic():
        ad = link_ad(token, _now())
        if ad is None:
            raise AdError(404, LINK_GONE)
        yield ad


def link_view(token):
    """What the link's page shows. Changes nothing: mail filters open links."""
    with _linked(token) as ad:
        refused = extension_refused(ad)
        return {
            "id": ad.id,
            "title": own_title_of(ad),
            "expires_at": ad.expires_at.isoformat(),
            "may_extend": refused is None,
            "reason": refused,
        }


def link_extend(token):
    with _linked(token) as ad:
        if not has_right(ad):
            raise AdError(403, no_right(ad))
        return extend(ad).expires_at


def link_end(token):
    with _linked(token) as ad:
        _remove(ad, "borttagen", None)


@mail.mail_kind("annons.paminnelse", priority=2, category="T", login_address=advertiser_address)
def _reminder_mail(params):
    ad = Ad.get_or_none(Ad.id == params["ad_id"])
    # extended, ended, sold or switched off since it was queued
    if ad is None or not settings.annonser.enabled or not ad.reminded_at or not is_live(ad):
        return None
    address = member_address(ad.advertiser, _now())
    if address is None:
        return None
    return {
        "title": own_title_of(ad),
        "wanted": ad.kind == "sok",
        "litter": ad.breeding_id is not None,
        "date": sv_date(ad.expires_at.astimezone(ZoneInfo("Europe/Stockholm")).date()),
        "token": mail.link_token(link_purpose(ad, address), ad.id),
    }


# --- The nightly purge ---


def _due_ads(now):
    """Each way an ad is over, with its own age limit; an ad in any other state is left."""
    old = now - KEPT
    return (
        (Ad.published_at.is_null() & Ad.ended_at.is_null() & (Ad.updated_at < old))  # an untouched draft
        | (Ad.ended_at.is_null() & (Ad.expires_at < old))  # ran out; a draft has no end date
        | ((Ad.ended_reason == "borttagen") & (Ad.ended_at < old))
        | ((Ad.ended_reason == "nekad") & (Ad.ended_at < now - REFUSED_KEPT))
    )


def _due_messages(now):
    unconfirmed = AdMessage.confirmed_at.is_null() & (AdMessage.created_at < now - UNCONFIRMED_KEPT)
    return unconfirmed | (AdMessage.created_at < now - KEPT)


def _old_codes(now):
    """The messages whose code mail is old and not yet forgotten: forget_recipient clears the dedupe_key."""
    mails = MailMessage.select(MailMessage.recipient_id).where(
        MailMessage.recipient_kind == "ad_message_code", MailMessage.dedupe_key.is_null(False)
    )
    return (AdMessage.created_at < now - CODE_MAIL_KEPT) & AdMessage.id.in_(mails)


def _lock_ad(ad_id):
    return Ad.select(Ad.id).where(Ad.id == ad_id).for_update().first()


def _purge_ad(ad_id, now):
    """(ads, messages) deleted of this ad, everything decided again under its row lock."""
    with DB_PROXY.atomic():
        if _lock_ad(ad_id) is None:
            return 0, 0
        over = Ad.select().where(Ad.id == ad_id, _due_ads(now)).exists()
        codes = AdMessage.select(AdMessage.id).where(AdMessage.ad == ad_id, _old_codes(now))
        _forget_mails(("ad_message_code",), [m.id for m in codes.order_by(AdMessage.id)])
        where = AdMessage.ad == ad_id
        messages = delete_messages(where if over else where & _due_messages(now))
        if over:
            Ad.delete().where(Ad.id == ad_id).execute()  # its rabbits' rows follow
            # the copies of the advertiser's two mails too; forget_recipient would take all the member's mail
            MailMessage.update(trash_sent_copy=True).where(
                MailMessage.ref_type == "ad", MailMessage.ref_id == ad_id
            ).execute()
    return int(over), messages


def purge(now):
    """The nightly purge, one ad at a time. Returns how many ads and messages were deleted."""
    ids = {ad.id for ad in Ad.select(Ad.id).where(_due_ads(now))}
    ids |= {m.ad_id for m in AdMessage.select(AdMessage.ad).where(_due_messages(now) | _old_codes(now))}
    ads = messages = failed = 0
    for ad_id in sorted(ids):
        try:
            gone = _purge_ad(ad_id, now)
        except Exception as exc:  # pylint: disable=broad-except  # the next ad is still purged
            logger.error("The purge of ad %s failed: %s", ad_id, type(exc).__name__)
            failed += 1
            continue
        ads, messages = ads + gone[0], messages + gone[1]
    logger.info("Ad purge: %s ads and %s messages deleted, %s ads failed", ads, messages, failed)
    return ads + messages
