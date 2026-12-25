"""
How a buyer reaches the seller of a public rabbit ad (#60): the reply, its code, what Stamboken says about the sender
and the three mails. Anyone may call this, and it sends mail to private persons.

Lock order, as in utils.annonser: the ad's row, then its rabbits, then mail rows. A reader who is not signed in is None.
"""

import hmac
import logging
import re
import secrets
import textwrap
from datetime import datetime, timedelta, timezone

from extensions import limiter
from flask import request
from limits import parse as parse_limit
from peewee import fn

from utils import login_code, mail, settings
from utils.annonser import (
    AdError,
    _forget_mails,
    _herds_of,
    _listed,
    _locked,
    _published_with_right,
    _rabbits,
    _storable,
    _title,
    active_member,
    applying,
    is_live,
    live_or_error,
    may_contact,
    member_address,
)

from utils.database import DB_PROXY, Ad, AdMessage, Genebank, Herd, Member, snapshot_read  # isort: skip

logger = logging.getLogger(__name__)

MAX_MESSAGE = 3000
PER_AD = 3  # messages an ad and sender
# the same text from the same sender within this is one message: a double click or a retry
SENT_AGAIN = timedelta(minutes=10)
GONE = "Annonsen går inte längre att svara på."
OTHER_ACCOUNT = "Ett annat konto är inloggat nu."
SELLER_CALLS = "Säljaren tar bara emot samtal."
# one plain address: no list, no name, no comment, no line break, nothing that reads differently than it is
_ADDRESS = re.compile(r"[a-z0-9.!#$%&*+/^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+")
_SOLD_TO = {
    "medlem": "Säljaren säljer bara till medlemmar.",
    "besattning": "Säljaren säljer bara till genbanksbesättningar.",
}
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
        raise AdError(429, "Det har gjorts för många försök. Försök igen senare.")


def _text(body):
    body = body.replace("\r\n", "\n").strip() if _storable(body) else ""
    if not 1 <= len(body) <= MAX_MESSAGE:
        raise AdError(400, "Skriv ett meddelande på högst 3 000 tecken.", "body")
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


def open_for_code(ad_id):
    """live_or_error for the code step, where the writer has seen the ad: 409."""
    try:
        return live_or_error(ad_id)
    except AdError as exc:
        raise AdError(409, GONE) from exc


def _require_buyer(user, ad, status):
    if not may_contact(user, ad):
        raise AdError(status, _SOLD_TO.get(ad.audience, GONE))


def _require_seller_address(ad):
    if member_address(ad.advertiser, _now()) is None:
        raise AdError(409, SELLER_CALLS)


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


def reply(ad, user, body, email, browser, trap=False):
    """
    (the message, whether its code is needed). A code or the reply is queued here. With `trap` every check is made and
    the answer looks the same, but nothing is stored, sent or counted.
    """
    body = _text(body)
    member = active_member(user)
    address = member_address(member, _now()) if member else None
    code = address is None
    if code:
        address = _typed_address(email, member)
        _require_browser(browser)
        _require_codes()
    address = address.strip().lower()
    with DB_PROXY.atomic():
        ad = _locked(ad.id, lambda locked: None)
        if not is_live(ad):
            raise AdError(404, "Annonsen finns inte längre.")
        _require_buyer(user, ad, 403)
        _require_seller_address(ad)
        found = _sent_before(ad, user, body, address, browser if code else None)
        if found:
            return found, code and not found.confirmed_at
        if not code:
            _require_room(ad, user, address)
        if trap:
            next_id = (AdMessage.select(fn.MAX(AdMessage.id)).scalar() or 0) + 1
            return AdMessage(id=next_id, sender_email=address), code
        limits = [("20 per day", f"reply:{user.id}")] if user else []
        if code:  # each of these is a mail to an address that anyone may have typed
            limits += [
                ("10 per hour", f"code-ip:{request.remote_addr}"),
                ("3 per day", f"code-to:{_code_key(address)}"),
                ("60 per hour", "codes"),
            ]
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


def _queue(kind, recipient, message, key):
    mail.enqueue_mail(
        kind,
        recipient,
        message.id,
        {"message_id": message.id},
        ref=("ad_message", message.id),
        dedupe_key=f"{key}:{message.id}",
    )


def report(ad, user, body, email):
    """An ad is reported to those who look after the breed. An address is asked for, never required."""
    body = _text(body)
    email = None if email in (None, "") else _typed_address(email, None)
    _limit(("3 per day", f"report-ip:{request.remote_addr}"), ("20 per hour", "reports"))
    with DB_PROXY.atomic():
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
        ids = [m.id for m in AdMessage.select(AdMessage.id).where(theirs).order_by(AdMessage.id)]
        _forget_mails(("ad_message_code", "ad_message_seller", "ad_message_manager"), ids)
        AdMessage.delete().where(AdMessage.id.in_(ids)).execute()
    return len(ids)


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
        raise AdError(400, "Koden gäller inte. Skicka meddelandet igen för att få en ny kod.", "code")
    return message


def _refused_code(message, code):
    """None when the code is right, else what to say. A wrong try is counted here: the caller commits, then raises."""
    if message.confirmed_at is None and not _usable(message):
        return "Koden gäller inte längre. Skicka meddelandet igen för att få en ny kod."
    digits = re.sub(r"[\s-]", "", code) if isinstance(code, str) and len(code) <= 20 else ""
    right = mail.one_time_code(message.id, message.nonce)
    if re.fullmatch("[0-9]{8}", digits) and hmac.compare_digest(right, digits):
        return None
    if message.confirmed_at is None:
        message.failed += 1
        message.save()
    return "Koden stämmer inte. Läs i mejlet och försök igen."


def confirm(ad, message_id, browser, code, user=None):
    """
    The code was right: the reply is queued, once. `user` is who is signed in now, who must be who wrote it. The ad's
    lock makes the count of tries exact.
    """
    _require_codes()
    with DB_PROXY.atomic():
        ad = _locked(ad.id, lambda locked: None)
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


def _breed(genebank):
    """ "gotlandskanin": the genebank is named "Gotland" in some databases, "Gotlandskanin" in others."""
    name = genebank.name.lower()
    return name if name.endswith("kanin") else f"{name}skanin"


def _lines(user, by_code):
    """
    What Stamboken knows about the sender, as it is now: a role taken back shows. `by_code` says whether the address
    was proven with a code, which a member who has since left may never have done.
    """
    member = active_member(user)
    if member is None:
        roles = []
        if user is not None:
            roles = [f"Genbanksansvarig för {_breed(Genebank.get_by_id(g))}." for g in sorted(user.is_manager or [])]
            roles += ["Administratör."] if user.is_admin else []
        if roles:
            return roles
        return ["Inte inloggad som medlem.", *(["E-postadressen är bekräftad med kod."] if by_code else [])]
    number = member.membership.member_number
    lines = [f"Medlem i föreningen, medlemsnummer {number}." if number else "Medlem i föreningen."]
    for herd in sorted(_herds_of(member, Herd.is_active), key=lambda h: h.herd):
        keeps = member.role == "skotare" or herd.membership_id != member.membership_id
        verb = "Sköter" if keeps else "Har"
        lines.append(f"{verb} genbanksbesättningen {herd.herd} ({_breed(herd.genebank)}), som är aktiv.")
    return lines if len(lines) > 1 else [*lines, "Har ingen genbanksbesättning."]


def sender_lines(message):
    return _lines(message.sender_user, message.nonce is not None)


def sender_view(user):
    """For the box "Det här ser säljaren om dig", before anything is sent."""
    member = active_member(user)
    address = member_address(member, _now()) if member else None
    view = {"lines": _lines(user, True), "reply_to": address.strip().lower() if address else None}
    if member and not address and (member.email or "").strip():
        view["note"] = UNUSABLE_ADDRESS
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
    if message is None or not _usable(message):
        return None
    return mail.Recipient(message.sender_email, f"Avsändare av annonssvar {message.id}", recheck_before_send=True)


@mail.recipient_kind("ad_message_seller")
def _seller_recipient(message_id):
    """The advertiser's address as it is now; none once the ad is ended, has run out or lost its right."""
    message = AdMessage.get_or_none(AdMessage.id == message_id)
    if message is None or not message.confirmed_at or not _published_with_right(message.ad, _now()):
        return None
    seller = message.ad.advertiser
    address = member_address(seller, _now())
    return mail.Recipient(address, f"{seller.first_name} {seller.last_name}", recheck_before_send=True)


@mail.recipient_kind("ad_message_manager")
def _manager_recipient(message_id):
    message = AdMessage.get_or_none(AdMessage.id == message_id)
    address = settings.annonser.contacts.get(message.ad.genebank_id) if message else None
    return mail.Recipient(address, "Genbanksansvarig") if address else None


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
        "title": _title(applying(ad) or _rabbits(_listed(ad))),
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
