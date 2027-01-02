"""
The intake queue's Gmail reader (docs/inkorg-gmail.md). The scheduler's job inbox_gmail reads the association's
mailbox and turns each message in INBOX into an item of the queue.

Each Gmail message is handled once: its row in gmail_processed is written in the transaction of its effects
(and of the mails they queue). Only after the commit is the message labelled "Inläst" and moved to the trash,
so a message read again after a crash in between only gets the Gmail steps it lacks. An error of the database,
the filesystem or Gmail stops the run, which is read again; an error of a message's content is counted, and a
message that fails FAILED_AFTER runs in a row is labelled "Fel vid inläsning", recorded as failed and left in
the inbox. No message can stop the others.
"""

import base64
import binascii
import email
import hashlib
import hmac
import io
import logging
import math
import re
from datetime import datetime, timedelta, timezone
from email import policy
from email.parser import BytesHeaderParser, HeaderParser
from email.utils import parseaddr
from html.parser import HTMLParser

import requests
from google.auth.exceptions import GoogleAuthError
from peewee import DatabaseError, InterfaceError, OperationalError, fn
from PIL import Image
from psycopg2.errors import LockNotAvailable

import utils.inbox as inbox
import utils.inbox_interpreter as interpreter
import utils.mail as mail
import utils.report_code as report_code
import utils.settings as settings
import utils.sex_request as sex_request
from utils.database import (
    DB_PROXY,
    OUTSIDE_GENEBANK_HERDS,
    GmailProcessed,
    GmailSync,
    Herd,
    InboxDocument,
    InboxEvent,
    InboxItem,
    Individual,
    MailMessage,
    Member,
    User,
)
from utils.gmail import Gmail, HistoryTooOld
from utils.log_masking import mask_cut, mask_tokens
from utils.mail import Recipient, _hostname, _normalize, _scrub, enqueue_mail, mail_kind, recipient_kind

logger = logging.getLogger("herdbook.inbox_gmail")

READ, FAILED, DEMO = "Inläst", "Fel vid inläsning", "Demo"
MAX_TEXT = 10_000  # characters of a mail's text kept on the item; shortcut: cut, raise it if handlers miss text
MAX_BODY = 100_000  # characters of a mail's body read at all, before anything parses it: about 0.2 s of parsing
RELEASE_AFTER = timedelta(days=30)  # a closed item's sender address goes by then, whatever is still queued
CROP_SIDE = 2000  # pixels, the longest side of the photo's part a question carries
MIN_SIDE = 200  # pixels: an image with a shorter side is a signature logo or a tracking pixel, not a document
STALLED_AFTER = timedelta(minutes=20)  # four missed runs: the reader has stopped
FAILED_AFTER = 3  # runs in a row a message's content may fail before it is set aside for a human
RETRY = "retry"  # gmail_processed.kind of a message that failed fewer times: read again by every run
# One of our Message-IDs (utils.mail.message_id), of any environment: <mail-<row>.<16 hex>@<its hostname>>.
_OUR_ID = re.compile(r"<mail-([0-9]{1,18})\.[0-9a-f]{16}@([A-Za-z0-9.-]+)>")
_CASE = re.compile(r"\(ärende (\d{1,9})\)$")
_MSG_ID = re.compile(r"<[^<>\s]{1,995}>")  # any mail's Message-ID, as In-Reply-To and References carry it
# Gmail's header block above a mail forwarded inline: the marker, the original From, the date.
_FORWARDED = re.compile(r"^-{5,}[ \t]*(?:Forwarded message|Vidarebefordrat meddelande)[ \t]*-{5,}\s*?$", re.I | re.M)
_FORWARDED_FROM = re.compile(r"\*?(?:From|Från):(.*?)^\*?(?:Date|Datum):", re.I | re.M | re.S)
_DATE_LINE = re.compile(r"^\*?(?:Date|Datum):", re.I | re.M)
_FROM_LINE = re.compile(r"^[>* \t]*(?:From|Från|Avsändare):", re.I | re.M)
_BLANK_LINE = re.compile(r"\n[ \t\r]*\n")
_REPLY = re.compile(r"(?:re|sv|svar)\s*:", re.I)
NO_PHOTOS_HERE = "Foton sparas inte i ett ärende om kön. Be avsändaren beskriva med ord."
OWN_MAIL = "own_mail"  # _replied_item's "mailed" for a reply to the sender's own mail that made the item (#578)
# Authentication-Results (RFC 8601) as Gmail writes it: "spf=pass (comment) smtp.mailfrom=<envelope sender>",
# "dkim=pass header.i=@<signing domain> header.s=… header.b=…".
_QUOTED = re.compile(r'"(?:[^"\\]|\\.)*"')
_COMMENT = re.compile(r"\([^()]*\)")
_SPF = re.compile(r"spf=pass\s.*\bsmtp\.mailfrom=(\S+)", re.I | re.S)
_DKIM = re.compile(r"dkim=pass\s+header\.[id]=@?([a-z0-9.-]+)(?:\s|$)", re.I)


def _small_side(value):
    pixels = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?)(?:px)?", (value or "").strip(), re.I)
    return bool(pixels and float(pixels[1]) < MIN_SIDE)


class _HtmlText(HTMLParser):
    """
    An HTML-only mail as text, by the standard library's parser (linear, where regexes over tags were quadratic):
    what is never shown goes (script, style, head, comments), a line break per paragraph, every tag.
    """

    HIDDEN = {"script", "style", "head"}
    BREAKS = {"p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"}

    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.parts, self.hidden = [], 0
        self.image_urls = set()
        self.feed(html[:MAX_BODY])
        self.close()

    def handle_starttag(self, tag, attrs):
        if tag in self.HIDDEN:
            self.hidden += 1
        elif tag == "body":
            self.hidden = 0  # a head left open hides nothing of the body
        elif tag == "br":
            self.parts.append("\n")
        elif tag == "img" and not self.hidden:
            attrs = dict(attrs)
            src = (attrs.get("src") or "").strip()
            if src.lower().startswith(("https://", "http://")) and not any(
                _small_side(attrs.get(side)) for side in ("width", "height")
            ):
                self.image_urls.add(src)

    def handle_endtag(self, tag):
        if tag in self.HIDDEN:
            self.hidden = max(self.hidden - 1, 0)
        elif tag in self.BREAKS:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def run(gmail=None):
    """
    One run of the job: the messages added to INBOX since the stored historyId, or the whole inbox when Gmail
    no longer has that history (or on the first run), and the replies Gmail put in spam. The historyId moves on
    only when every message is labelled, so a run that fails half way is read again; the messages whose content
    failed in an earlier run are read again too. Closed items' sender addresses are swept first. last_error keeps
    the alarm on while any message is labelled "Fel vid inläsning" (a human handles those).
    """
    GmailSync.insert(id=1).on_conflict_ignore().execute()
    sync = GmailSync.get_by_id(1)
    try:
        release_senders()
        gmail = gmail or Gmail.from_settings()
        ids, newest = _new_messages(gmail, sync.history_id)
        ids += _replies_in_spam(gmail, sync.history_id, full=sync.history_id is None or sync.spam_unread is None)
        retries = GmailProcessed.select(GmailProcessed.gmail_message_id).where(GmailProcessed.kind == RETRY)
        ids = list(dict.fromkeys([message_id for (message_id,) in retries.tuples()] + ids))
        errors = [error for message_id in ids if (error := _handle(gmail, message_id))]
        if failed := len(gmail.labelled(gmail.label(FAILED))):
            errors.append(f"{failed} mejl har etiketten {FAILED} i brevlådan")
        spam = gmail.unread("SPAM")
    except Exception as exc:
        GmailSync.update(last_error=_scrub(f"{type(exc).__name__}: {exc}")).where(GmailSync.id == 1).execute()
        raise
    GmailSync.update(
        history_id=newest, last_run_at=inbox.now(), last_error="; ".join(errors) or None, spam_unread=spam
    ).where(GmailSync.id == 1).execute()


def status(at=None):
    """
    GET …/status: the reader's last run and error, the alarm (no run for 20 minutes while on, or an error), and the
    unread mail in spam at the last run, which a human looks through (spam is never read, but for replies to us).
    """
    sync = GmailSync.get_or_none(GmailSync.id == 1)
    enabled = settings.gmail.mode == "on"
    last_run_at, last_error = (sync.last_run_at, sync.last_error) if sync else (None, None)
    stalled = enabled and (last_run_at is None or last_run_at < (at or inbox.now()) - STALLED_AFTER)
    return {
        "enabled": enabled,
        "last_run_at": last_run_at.isoformat() if last_run_at else None,
        "last_error": last_error,
        "alarm": bool(stalled or last_error),
        "spam_unread": sync.spam_unread if sync else None,
    }


def _replies_in_spam(gmail, history_id, full):
    """
    The replies Gmail delivered to spam since the last run (Gmail has put a breeder's answer there), moved to the
    inbox to be read with it: only a reply to our mail about an item from a sender who may answer there, by
    read_message's checks. Our Message-ID alone is no pass, as everyone we mailed has one. Everything else stays in
    spam for a human (status: spam_unread), and so does a mail a human reported as spam. `full`: all of spam, on the
    first run and the first one after this came; that listing cannot tell a human's "Report spam" from Gmail's.
    """
    try:
        ids = gmail.labelled("SPAM") if full else gmail.added_since(history_id, "SPAM")[0]
    except HistoryTooOld:
        ids = gmail.labelled("SPAM")
    moved = []
    for message_id in ids:
        found = gmail.message(message_id)
        if found is None or "SPAM" not in (found.get("labelIds") or []):  # gone, or moved out by a human already
            continue
        try:
            if not _goes_on_its_item(found["raw"]):
                continue
        except Exception as exc:  # pylint: disable=broad-except  # spam is untrusted: a bad one stays there
            if _infrastructure(exc) or isinstance(exc, DatabaseError):  # the run stops and checks it again
                raise
            logger.exception("Gmail spam message %s could not be checked", message_id)
            continue
        gmail.modify(message_id, add=["INBOX"], remove=["SPAM"])
        moved.append(message_id)
    return moved


def _goes_on_its_item(raw):
    """Would read_message put the mail on an item as a reply? Our mail in its In-Reply-To, by headers only."""
    msg = BytesHeaderParser(policy=policy.default).parsebytes(raw)
    if next(_our_mails(_raw_header(msg, "In-Reply-To")), None) is None:  # nor a lock on the item a subject names
        return False
    sender = _from(msg)
    with DB_PROXY.atomic():
        item, _, mailed = _replied_item(msg, sender)
        return mailed is not None and _reply_sender(msg, sender, item, mailed) is not None


def _from(msg):
    return _normalize(_no_nul(parseaddr(str(msg.get("From", "")))[1]))


def _our_mails(header):
    """The ids of our mail_message rows whose Message-ID is in the header, its host and HMAC checked."""
    for match in _OUR_ID.finditer(str(header or "")):
        row_id = int(match.group(1))
        if hmac.compare_digest(mail.message_id(row_id), match.group(0)):
            yield row_id


def _new_messages(gmail, history_id):
    if history_id:
        try:
            return gmail.added_since(history_id)
        except HistoryTooOld:
            logger.warning("Gmail has no history since %s: reading the whole inbox", history_id)
    newest = gmail.history_id()  # before the listing, so that nothing arriving during it is missed
    return gmail.labelled("INBOX"), newest


def _infrastructure(exc):
    """An error of the database, the filesystem or Gmail, not of the message: the run stops and is read again."""
    if isinstance(exc, (OperationalError, InterfaceError, requests.RequestException, GoogleAuthError)):
        return True
    return isinstance(exc, OSError) and exc.errno is not None  # an image library's OSError has no errno


def _handle(gmail, message_id):
    """
    One message, all of it inside the try: read and labelled, or only the Gmail steps it lacks when it was handled
    before (also a message labelled "Inläst" whose row has gone). Returns the error when its content could not be
    read; raises an error of the infrastructure.
    """
    try:
        found = gmail.message(message_id)
        labels = (found or {}).get("labelIds") or []  # Gmail leaves the key out when a message has no labels
        done = GmailProcessed.get_or_none(GmailProcessed.gmail_message_id == message_id)
        if found is None or "INBOX" not in labels:  # gone, or not in the inbox (never SPAM): nothing to do
            if done is not None and done.kind == RETRY:
                done.delete_instance()
            return None
        kind = done.kind if done is not None else ("item" if gmail.label(READ) in labels else RETRY)
        if kind == RETRY:
            if _attempt(message_id) > FAILED_AFTER:  # the earlier runs died on it, as a PDF that kills the renderer
                raise RuntimeError("earlier runs died while reading it")
            received = datetime.fromtimestamp(int(found["internalDate"]) / 1000, timezone.utc)
            try:
                result = read_message(message_id, found["raw"], received)
            except (OperationalError, LockNotAvailable) as exc:
                if not isinstance(getattr(exc, "orig", exc), LockNotAvailable):
                    raise
                # Keep the retry row after the history moves on, undoing only this attempt.
                GmailProcessed.update(failures=GmailProcessed.failures - 1).where(
                    (GmailProcessed.gmail_message_id == message_id) & (GmailProcessed.kind == RETRY)
                ).execute()
                return None
            if result == DEMO:
                GmailProcessed.delete().where(GmailProcessed.gmail_message_id == message_id).execute()  # no row for it
                gmail.modify(message_id, add=[gmail.label(DEMO)])
                return None
            kind = GmailProcessed.get_by_id(message_id).kind
        if kind == "failed":
            if gmail.label(FAILED) not in labels:
                gmail.modify(message_id, add=[gmail.label(FAILED)])
            return None
        if gmail.label(READ) not in labels or gmail.label(FAILED) in labels:
            gmail.modify(message_id, add=[gmail.label(READ)], remove=[gmail.label(FAILED)])
        gmail.trash(message_id)
        return None
    except Exception as exc:  # pylint: disable=broad-except  # one bad message must not stop the others
        if _infrastructure(exc):
            raise
        logger.exception("Reading Gmail message %s failed", message_id)
        return _failed(gmail, message_id, exc)


def _attempt(message_id):
    """Counts a run on the message before it is read, so that a run that dies is counted too; returns the count."""
    with DB_PROXY.atomic():
        row = GmailProcessed.insert(gmail_message_id=message_id, kind=RETRY, failures=1).on_conflict(
            conflict_target=[GmailProcessed.gmail_message_id],
            update={GmailProcessed.failures: GmailProcessed.failures + 1, GmailProcessed.at: inbox.now()},
            where=GmailProcessed.kind == RETRY,
        )
        row.execute()
        return GmailProcessed.get_by_id(message_id).failures


def _failed(gmail, message_id, exc):
    """
    A message whose content failed: after FAILED_AFTER counted runs (_attempt) labelled and recorded as failed. A
    message handled before keeps its row (only a Gmail step failed, which the next run redoes): never read twice.
    """
    error = _scrub(f"{message_id}: {type(exc).__name__}: {exc}")
    with DB_PROXY.atomic():
        row = GmailProcessed.get_or_none(GmailProcessed.gmail_message_id == message_id)
        if row is not None and row.kind != RETRY:
            return error
        failures = row.failures if row is not None else 1
        kind = "failed" if failures >= FAILED_AFTER else RETRY
        GmailProcessed.insert(gmail_message_id=message_id, kind=kind, failures=failures).on_conflict(
            conflict_target=[GmailProcessed.gmail_message_id],
            update={GmailProcessed.kind: kind, GmailProcessed.failures: failures, GmailProcessed.at: inbox.now()},
        ).execute()
    if kind == "failed":
        gmail.modify(message_id, add=[gmail.label(FAILED)])
    return error


def read_message(gmail_id, raw, received_at=None):
    """
    Sorts one message and writes its effects with its gmail_processed row in one transaction: a delivery report
    marks our mail bounced, an automatic answer is ignored, a reply goes on the item it answers when its sender
    may answer there, and anything else becomes an item. Returns DEMO for another environment's mail, which
    nothing here touches (no row either: it has no effects to guard).
    """
    msg = email.message_from_bytes(raw, policy=policy.default)
    subject = " ".join(_no_nul(str(msg.get("Subject", ""))).split())
    subject = mask_cut(_CASE.sub("", subject).strip(), MAX_TEXT)
    sender = _from(msg)
    here = _hostname().lower()
    report = _delivery_report(msg)
    if report is not None:
        original, diagnostic, text, says = report
        if _hosts(original) - {here}:
            return DEMO
        if says == "transient":  # the mail is on its way: nothing for the queue or a human
            with DB_PROXY.atomic():
                _processed(gmail_id, "ignored")
            return None
        with DB_PROXY.atomic():
            if says == "bounce" and mail.record_bounce(original, diagnostic):
                _processed(gmail_id, "bounce")
            else:  # a report on no mail of ours: a human has a look
                item = _new_item(gmail_id, sender, subject, text, received_at, verified=authenticated(msg, sender))
                _processed(gmail_id, "item", item)
        return None
    if _auto_reply(msg):
        with DB_PROXY.atomic():
            _processed(gmail_id, "ignored")
        return None
    replied_to = _hosts(_raw_header(msg, "In-Reply-To"), _raw_header(msg, "References"))
    if replied_to and here not in replied_to:
        return DEMO
    _decode_attached_mails(msg)
    text, linked_image = _body(msg)
    forwarded_from = _forwarded_from(msg, subject, text)
    unread_mail = False
    for attached in _attached_mails(msg):  # its files are among _attachments
        if "From" not in attached:
            unread_mail = True
            continue
        inner, linked = _body(attached)
        text = mask_cut("\n\n".join(filter(None, (text, inner))), MAX_TEXT) or None
        linked_image |= linked
    stored, skipped = _store(_attachments(msg))
    try:
        if unread_mail:
            reason = "Mejlet gick inte att läsa. Be avsändaren skicka det igen."
            skipped.append({"name": "Bifogat mejl", "reason": reason})
        kind = "mail" if stored or skipped else "meddelande"
        if linked_image:
            skipped.append(
                {
                    "name": "Länkad bild",
                    "reason": "Bilden finns bara som en extern länk. Be avsändaren bifoga bildfilen.",
                }
            )
        with DB_PROXY.atomic():
            replied, answers, mailed = _replied_item(msg, sender)
            reply_sender = _reply_sender(msg, sender, replied, mailed)
            if reply_sender is not None:
                if replied.ref_type == inbox.SEX_CHANGE:  # no document: nothing there works or purges one
                    skipped += [{"name": "Foto", "reason": NO_PHOTOS_HERE} for _ in stored]
                    inbox.remove_files(path for path, _, _ in stored)
                    stored = []
                # #701: whose the reply's photos are, for the sale asked of a bought rabbit
                answers = {**answers, "colleague": _queue_worker(sender) is not None}
                _attach_reply(replied, reply_sender, subject, text, stored, skipped, answers=answers)
                _processed(gmail_id, "reply", replied)
            else:
                maybe = replied.id if replied is not None else None
                if maybe and inbox.answer_elsewhere(replied):  # #412: the case goes on where that mail was moved
                    maybe = replied.duplicate_of_id
                verified = authenticated(msg, sender)
                forwarder = None
                # #698: a colleague's mail passed on is the forwarder's own
                if (
                    verified
                    and forwarded_from != sender
                    and _known_member(forwarded_from)
                    and not _queue_worker(forwarded_from)
                ):
                    forwarder = _queue_worker(sender)
                item = _new_item(
                    gmail_id,
                    forwarded_from if forwarder else sender,
                    subject,
                    text,
                    received_at,
                    stored,
                    skipped,
                    kind=kind,
                    maybe_item=maybe,
                    maybe_moved=replied.id if maybe and maybe != replied.id else None,
                    maybe_question=answers.get("question") if maybe else None,
                    verified=verified,
                    message_id=_raw_header(msg, "Message-ID"),
                    forwarder=forwarder,
                )
                # never a receipt to an address the sender only typed, nor to one who did not write to us (#601)
                if stored and verified and not forwarder:
                    _receipt(item, len(stored))
                _processed(gmail_id, "item", item)
    except BaseException:
        inbox.remove_files(path for path, _, _ in stored)
        raise
    return None


def _processed(gmail_id, kind, item=None):
    """The message's row, with its effects: it replaces the count of failed runs, never a row of handled mail."""
    GmailProcessed.delete().where(
        (GmailProcessed.gmail_message_id == gmail_id) & (GmailProcessed.kind == RETRY)
    ).execute()
    GmailProcessed.create(gmail_message_id=gmail_id, kind=kind, item=item)


def _hosts(*headers):
    """The hostnames of our Message-IDs in the headers, of whichever environment sent them."""
    return {match.group(2).lower() for header in headers for match in _OUR_ID.finditer(str(header or ""))}


def _no_nul(text):
    """A NUL character is never stored: Postgres takes none in text, nor in jsonb."""
    return text.replace("\x00", "")


def _content(part):
    try:
        return part.get_content()
    except (LookupError, UnicodeError):  # an unknown or lying charset
        return part.get_payload(decode=True).decode("utf-8", "replace")


def _body(msg):
    """The preferred text and whether the HTML refers to an image available only by URL."""
    html = msg.get_body(preferencelist=("html",))
    source = _content(html) if html is not None else ""
    parser = _HtmlText(source)
    plain = msg.get_body(preferencelist=("plain",))
    if plain is not None:
        text = mask_tokens(_content(plain))[:MAX_BODY]
    else:
        # Mask quoted links before the text is cut, but compare the original image URLs with the MIME parts.
        masked = mask_tokens(source)
        parts = parser.parts if masked == source else _HtmlText(masked).parts
        text = "\n".join(" ".join(line.split()) for line in "".join(parts).splitlines() if line.strip())
    if parser.image_urls:
        parser.image_urls.difference_update(
            part.get("Content-Location") for part in msg.walk() if part.get_content_maintype() == "image"
        )
    # Last, on the finished text: decoding entities, dropping tags and NULs can rebuild a token masking saw in pieces.
    return mask_cut(_no_nul(text).strip(), MAX_TEXT) or None, bool(parser.image_urls)


def _decode_attached_mails(msg):
    """An attached mail sent as base64, against RFC 2046, which the parser leaves as the text of an empty mail."""
    for part in msg.iter_attachments():
        encoding = _raw_header(part, "Content-Transfer-Encoding").strip().lower()
        if part.get_content_type() == "message/rfc822" and part.is_multipart() and encoding == "base64":
            try:
                data = base64.b64decode(part.get_payload(0).get_payload())
            except (binascii.Error, TypeError, ValueError):
                continue
            part.set_payload([email.message_from_bytes(data, policy=policy.default)])


def _attached_mails(msg):
    """The mails attached to this one ("Vidarebefordra som bilaga"), not those inside them."""
    return [
        part.get_payload(0)
        for part in msg.iter_attachments()
        if part.get_content_type() == "message/rfc822" and part.is_multipart()
    ]


def _forwarded_from(msg, subject, text):
    """
    The one original sender's address of a forwarded mail, or None (#601): from Gmail's header block in the text, the
    outermost only, and the From of the attached mails. Only a claim, and whoever wrote the forwarded text can type
    one: a reply (it quotes older mails), another mail program's header above the block, and two senders give None.
    """
    text = text or ""
    mark = _FORWARDED.search(text)
    if _REPLY.match(subject) or _html_quote(msg) or _FROM_LINE.search(text[: mark.start()] if mark else text):
        return None
    # the raw header: parsing a broken From raises
    found = {_normalize(_no_nul(parseaddr(_raw_header(attached, "From"))[1])) for attached in _attached_mails(msg)}
    if mark:
        found.add(_block_sender(text[mark.end() :]))
    return found.pop() if len(found) == 1 else None


def _html_quote(msg):
    """Is the forwarded block of an HTML-only mail inside a quote? Its text has lost the quote marks."""
    body = msg.get_body(preferencelist=("plain", "html"))
    if body is None or body.get_content_subtype() != "html":
        return False
    before = re.split(
        r"Forwarded message|Vidarebefordrat meddelande", _content(body)[:MAX_BODY], maxsplit=1, flags=re.I
    )
    return len(before) == 2 and "<blockquote" in before[0].lower()


def _block_sender(text):
    """
    The address in the From field of the header block that starts `text`, or None. Its display name is the sender's
    own text, and wrapped it can look like the next field: so one date, and no other address in the name.
    """
    block = _BLANK_LINE.split(text.lstrip(), maxsplit=1)[0]
    header = _FORWARDED_FROM.match(block)
    if header is None or len(_DATE_LINE.findall(block)) != 1:
        return None
    field = " ".join(header[1].replace("*", " ").split())
    name, _, address = field[:-1].rpartition("<") if field.endswith(">") else ("", "", field)
    address = _normalize(address)
    return address if address and "@" not in name.lower().replace(address, "") else None


def _known_member(address):
    """
    Does an active member have the address? Locked, so the item made next gets the same member: an anonymization
    under way locks the person first, and the mail is retried after it.
    """
    if not address or not address.isascii():  # raw bytes in an attached mail's header: no text the database takes
        return False
    return bool(list(Member.select(Member.id).where(_active_sender(address)).for_update("FOR SHARE NOWAIT")))


def _queue_worker(address):
    """The active account that works in the queue and has the address, its own or its member's, or None."""
    workers = {user.id: user for user in inbox.queue_workers(None)}
    for user in workers.values():
        if address in (_normalize(user.email), _normalize(user.google_email)):
            return user
    member = Member.select().where(
        Member.user.in_(list(workers))
        & ((fn.LOWER(fn.TRIM(Member.email)) == address) | (fn.LOWER(fn.TRIM(Member.workspace_email)) == address))
    )
    found = member.order_by(Member.id).first()
    return workers[found.user_id] if found else None


def _attachments(msg):
    """(file name, bytes) of every part that is not the mail's text: phones often send their photos inline."""
    found = []
    for part in msg.walk():
        name = part.get_filename()
        if part.is_multipart() or (part.get_content_maintype() == "text" and not name):
            continue
        found.append((mask_cut(_no_nul(name or "namnlös"), 200), part.get_payload(decode=True) or b""))
    return found


def _store(attachments):
    """
    Each attachment through the upload's checks and conversion (at most MAX_FILES images in all, 25 MB a file,
    re-saved as JPEG without EXIF): (stored (path, sha256, quality), names and reasons for skipped files).
    """
    from blueprints.inbox import MAX_FILES, _each_image, _Refused  # the upload's; its refusals need an app context

    stored, skipped, small = [], [], []

    def keep(image):
        if min(image.size) < MIN_SIDE:
            small.append(image.size)
        else:
            stored.append((*inbox.store_jpeg(image, "original"), inbox.measure(image)))

    try:
        for name, data in attachments:
            small.clear()
            try:
                _each_image(io.BytesIO(data), MAX_FILES - len(stored), keep)
            except _Refused as refused:
                skipped.append({"name": name, "reason": refused.response[0].get_json()["detail"]})
                continue
            if small:
                skipped.append({"name": name, "reason": f"Bilden har en sida under {MIN_SIDE} pixlar."})
    except BaseException:
        inbox.remove_files(path for path, _, _ in stored)
        raise
    return stored, skipped


def _documents(item, stored):
    return [
        InboxDocument.create(
            item=item,
            original_path=path,
            mime="image/jpeg",
            sha256=sha256,
            quality=quality,
            # a reply to a purchase notice brings photos that are never read, as the notice's own are not
            interpretation_status="av" if inbox.unread(item) else interpreter.initial_status(quality),
        )
        for path, sha256, quality in stored
    ]


def _active_sender(address):
    return (fn.LOWER(fn.TRIM(Member.email)) == address) & Member.end_date.is_null(True)


def _match(address):
    """The member, herd and genebank the sender's address gives in the member register: a hint, never a gate."""
    member = (
        Member.select()
        .where(_active_sender(address))
        .order_by((Member.role == "huvudmedlem").desc(), Member.id)
        .first()
        if address
        else None
    )
    if member is None:
        return None, None, None
    herds = list(Herd.select(Herd.id, Herd.genebank).where(Herd.membership == member.membership_id))
    genebanks = {herd.genebank_id for herd in herds}
    return member, (herds[0] if len(herds) == 1 else None), (genebanks.pop() if len(genebanks) == 1 else None)


def _delivery_report(msg):
    """
    (the bounced mail's Message-ID, the diagnostic, the readable text, what it says) of a delivery report, else
    None. It says "bounce" only for a failed delivery (Action: failed, or a 5.x.x status without an Action),
    "transient" when the mail is delayed or went on, else "unclear", for a human: a bounce deletes a buyer told
    without a försäljningsbevis (#273).
    """
    if (
        msg.get_content_type() != "multipart/report"
        or (msg.get_param("report-type") or "").lower() != "delivery-status"
    ):
        return None
    original = diagnostic = text = None
    actions, statuses = set(), set()
    for part in msg.walk():
        kind = part.get_content_type()
        if kind == "text/plain" and text is None:
            text = mask_cut(_no_nul(mask_tokens(_content(part))[:MAX_BODY]).strip(), MAX_TEXT) or None
        elif kind == "message/delivery-status":
            for fields in part.get_payload():
                diagnostic = diagnostic or fields.get("Diagnostic-Code") or fields.get("Status")
                if fields.get("Action"):
                    actions.add(str(fields["Action"]).strip().lower())
                if fields.get("Status"):
                    statuses.add(str(fields["Status"]).strip()[:1])
        elif kind in ("message/rfc822", "text/rfc822-headers") and original is None:
            headers = (
                part.get_payload()[0]
                if kind == "message/rfc822"
                else HeaderParser(policy=policy.default).parsestr(_content(part))
            )
            original = headers.get("Message-ID")
    if "failed" in actions or (not actions and statuses == {"5"}):
        says = "bounce"
    elif actions or statuses == {"4"}:  # delayed, delivered, relayed or expanded (RFC 3464), or a 4.x.x status
        says = "transient"
    else:
        says = "unclear"
    return (str(original).strip() if original else None), (str(diagnostic) if diagnostic else None), text, says


def _auto_reply(msg):
    """An out-of-office or other automatic answer (RFC 3834 and the common variants)."""
    submitted = str(msg.get("Auto-Submitted", "no")).split(";")[0].strip().lower()
    precedence = str(msg.get("Precedence", "")).strip().lower()
    return submitted != "no" or msg.get("X-Autoreply") is not None or precedence == "auto_reply"


def _replied_item(msg, sender):
    """
    The item a reply is about, locked, and what it answers: by one of our mails about it in In-Reply-To (its
    Message-ID checked like a bounce's, host and HMAC), {"question": its `fraga` event, or None for a mail that
    asked nothing}; failing that by the sender's own mail that made the item, its Message-ID in In-Reply-To or
    References (#578), {}; failing that by our mail further up References, the nearest, {"question": …} if it asked
    one, else {}, as a reply to the sender's own answer to it; failing that by "(ärende <id>)" at the end of the
    subject, {}, which says no more.
    Last, who that mail of ours went to, (recipient kind, id), (OWN_MAIL, item id) for the sender's own mail, or None.
    This only says which item; whether the sender may answer there is _reply_sender's. The own mail is the one the
    reply answers (In-Reply-To), else the nearest in References that made an item; of several items whose mail had
    that Message-ID (the sender writes it), the sender's own authenticated open one counts first.
    """
    item_id, answers, mailed = None, {}, None
    # the mail it answers, then the thread from the nearest back: a reply to someone's reply is about theirs
    thread = _MSG_ID.findall(_raw_header(msg, "References")[-100_000:])[::-1]
    row = _our_mail_about_an_item(_raw_header(msg, "In-Reply-To"))
    if row is not None:
        item_id, mailed = row.ref_id, (row.recipient_kind, row.recipient_id)
        answers = {"question": row.params.get("event_id") if row.kind == "inlasning.fraga" else None}
    if item_id is None:
        hashes = list(dict.fromkeys(_digest(i) for i in (_MSG_ID.findall(_raw_header(msg, "In-Reply-To")) + thread)))
        own = InboxItem.select(InboxItem.id, InboxItem.message_id_hash).where(
            InboxItem.message_id_hash.in_(hashes[:100])
        )
        ranked = own.order_by(
            (InboxItem.sender_address == sender).desc(nulls="LAST"),
            InboxItem.sender_authenticated.desc(nulls="LAST"),  # never a forged copy before the real one
            InboxItem.state.not_in(inbox.CLOSED_STATES).desc(),
            InboxItem.id.desc(),
        )
        found = min(ranked, key=lambda row: hashes.index(row.message_id_hash), default=None)
        item_id, mailed = (found.id, (OWN_MAIL, found.id)) if found else (None, None)
    if item_id is None:  # a reply to the sender's own reply to our mail: ours further up the thread (#578)
        row = _our_mail_about_an_item(" ".join(thread))
        if row is not None:
            item_id, mailed = row.ref_id, (row.recipient_kind, row.recipient_id)
            if row.kind == "inlasning.fraga":
                answers = {"question": row.params.get("event_id")}
    if item_id is None:
        case = _CASE.search(" ".join(str(msg.get("Subject", "")).split()))
        item_id = int(case.group(1)) if case else None
    item = InboxItem.select().where(InboxItem.id == item_id).for_update().first() if item_id else None
    return item, answers, mailed


def _our_mail_about_an_item(header):
    """The first of our mail_message rows about an item whose Message-ID is in the header, or None."""
    for row_id in _our_mails(header):
        row = MailMessage.get_or_none(MailMessage.id == row_id)
        if row is not None and row.ref_type == "inbox_item":
            return row
    return None


def _raw_header(msg, name):
    """The header's values as the mail has them: parsing a Message-ID header raises on deep comments."""
    return " ".join(str(value) for key, value in msg.raw_items() if key.lower() == name.lower())


def _digest(message_id):
    return hashlib.sha256(message_id.encode("utf-8", "surrogateescape")).hexdigest()


def _reply_sender(msg, sender, item, mailed=None):
    """
    The sender to record for erasure, {} for an unmatched original sender, or None if the reply cannot attach.
    `uploader`: our mail to the item's sender (sender_recipient), answered by them from that address. An account's,
    a link member's or a mailed item's sender alike: only such an answer's documents are the sender's in Mina inskick,
    the "klar" notice and inlasning.klar (#463). An answer to a question to someone else is never one, even from a
    shared address. A reply to the sender's own mail (OWN_MAIL) attaches only from that mail's address, authenticated
    both times, and then as an answer to our mail to that sender (#578), or from the worker who forwarded it (#601).
    """
    if mailed is not None and mailed[0] == OWN_MAIL:
        if item is None or not item.sender_authenticated or not sender:
            return None
        if sender != _normalize(item.sender_address):
            return _forwarder_reply(msg, sender, item)
        mailed = inbox.sender_recipient(item)
    found = _reply_identity(msg, sender, item, mailed)
    if found is None or "uploader" in found or mailed is None:
        return found
    receipt = MailMessage.select().where(  # the report's receipt (#543) to a case that has no sender of its own
        (MailMessage.kind == "inlasning.kvitto")
        & (MailMessage.ref_type == "inbox_item")
        & (MailMessage.ref_id == item.id)
        & (MailMessage.recipient_kind == mailed[0])
        & (MailMessage.recipient_id == mailed[1])
    )
    if mailed != inbox.sender_recipient(item) and not receipt.exists():
        return found
    if mailed[0] == "user" and found.get("sender_user") == mailed[1]:
        return {**found, "uploader": True}
    if mailed[0] == "inbox_sender" and sender == _normalize(item.sender_address):
        return {**found, "uploader": True}
    if mailed[0] == "member" and found.get("sender_member") == item.member_id:
        return {**found, "uploader": True}
    return found


def _forwarder_reply(msg, sender, item):
    """
    _reply_sender's answer for a follow-up from the queue worker who forwarded the item's mail (#601), or None. It
    answers no question and ends no wait (`forwarder`, inbox.add_answer): the original sender's is still to come.
    """
    if item.state in inbox.CLOSED_STATES or not authenticated(msg, sender):
        return None
    worker = _queue_worker(sender)
    forwarded = worker and item.events.where(
        (InboxEvent.kind == "inkommen")
        & (InboxEvent.user == worker.id)
        & InboxEvent.detail.contains({"forwarded": True})
    )
    return {"sender_user": worker.id, "question": None, "forwarder": True} if forwarded and forwarded.exists() else None


def _reply_identity(msg, sender, item, mailed):
    """_reply_sender's who: the sender to record for erasure, {} for an unmatched original sender, or None."""
    if item is None or item.state in inbox.CLOSED_STATES or not authenticated(msg, sender):
        return None
    if item.ref_type == inbox.SALE_REQUEST_ITEM:  # its item shows no answer (#374)
        return None
    # Our mail to the uploader, answered from their address: theirs, whoever else has the address, and the one answer
    # Mina inskick shows them (`uploader`). An address alone can be shared, so nothing else is marked.
    if mailed == ("user", item.sender_user_id) and mail.writes_from(item.sender_user, sender):
        return {"sender_user": item.sender_user_id, "uploader": True}
    if mailed is not None and mailed[0] == "user":  # the account our mail went to, from an address of its own (#543)
        account = User.get_or_none(User.id == mailed[1])
        if account is not None and mail.writes_from(account, sender):
            return {"sender_user": account.id}
    asked = MailMessage.select(MailMessage.recipient_id).where(
        MailMessage.kind.in_(("inlasning.fraga", inbox.KITS_MAIL))
        & (MailMessage.ref_type == "inbox_item")
        & (MailMessage.ref_id == item.id)
    )
    related = Member.id.in_(asked.where(MailMessage.recipient_kind == "member"))
    holder = inbox.herd_holder(item.herd_id)
    if holder:
        related |= Member.id == holder.id
    original_sender = sender == _normalize(item.sender_address)
    if original_sender:
        related |= _active_sender(sender)
    if item.member_id and inbox.sender_recipient(item) == ("member", item.member_id):  # a link's upload: its member
        related |= Member.id == item.member_id
    # Anonymization locks the person first. If it is underway, retry the mail after it commits.
    members = (
        Member.select(Member.id, Member.email).where(related).order_by((Member.role == "huvudmedlem").desc(), Member.id)
    )
    for member in members.for_update("FOR SHARE NOWAIT"):
        if sender == _normalize(member.email):
            return {"sender_member": member.id}
        # the receipt of a link's case may have gone to an earlier address that still counts for login (#543)
        if sender in map(_normalize, report_code.mail_addresses(Member.get_by_id(member.id), inbox.now())):
            return {"sender_member": member.id}
    if item.sender_user_id and mail.writes_from(item.sender_user, sender):
        return {"sender_user": item.sender_user_id}
    told = MailMessage.select(MailMessage.recipient_id).where(
        MailMessage.kind.in_(("inlasning.fraga", "inlasning.kvitto"))
        & (MailMessage.ref_type == "inbox_item")
        & (MailMessage.ref_id == item.id)
        & (MailMessage.recipient_kind == "user")
    )
    users = User.select(User.id, User.email).where(User.id.in_(told))
    # the genebank's managers asked (…/fraga-genbanksansvarig), or the account the report's receipt went to (#543)
    for asked_user in users.order_by(User.id):
        if mail.writes_from(asked_user, sender):
            return {"sender_user": asked_user.id}
    if original_sender:
        return {"sender_member": item.member_id} if item.member_id else {}
    return None


def authenticated(msg, sender):
    """
    Did Gmail authenticate the sender's domain? Only the topmost Authentication-Results counts, the one the
    receiving Google server adds (anything below it may come from the sender), and only an SPF or DKIM pass for
    the From address's domain, a parent or a subdomain of it: a pass for another domain says nothing about
    From. Quoted strings and comments go first, as they can hold the envelope sender's own text; an encoded
    word (RFC 2047) anywhere in the header fails it.
    """
    headers = msg.get_all("Authentication-Results") or []
    if not headers or not sender:
        return False
    raw = next(value for name, value in msg.raw_items() if name.lower() == "authentication-results")
    if "=?" in raw:  # an encoded word in the envelope sender could decode into a result of its own
        return False
    top = _COMMENT.sub(" ", _QUOTED.sub(" ", " ".join(str(headers[0]).split())))
    server, _, results = top.partition(";")
    if server.strip().lower() != "mx.google.com":
        return False
    domain = sender.rpartition("@")[2]
    for result in results.split(";"):
        found = _SPF.fullmatch(result.strip()) or _DKIM.match(result.strip())
        passing = found.group(1).rpartition("@")[2].lower().rstrip(".") if found else ""
        if "." in passing and (passing == domain or domain.endswith(f".{passing}") or passing.endswith(f".{domain}")):
            return True
    return False


def _mail_detail(subject, skipped):
    detail = {"subject": subject} if subject else {}
    if skipped:
        detail.update(not_saved=[s["name"] for s in skipped], not_saved_reasons=skipped)
    return detail


def _attach_reply(item, reply_sender, subject, text, stored=(), skipped=(), *, answers=None):
    """
    An answer on the item: an event with its text and new documents (and `answers`, what _replied_item says it
    answers), a notice, and back to its handler if it waited for the answer or was incomplete (the mail about it
    asked the sender to reply with what is missing).
    """
    documents = _documents(item, stored)
    detail = {"text": text, "documents": [document.id for document in documents], **_mail_detail(subject, skipped)}
    detail |= answers or {}
    inbox.add_answer(item, {**detail, **reply_sender})


def _new_item(
    gmail_id,
    sender,
    subject,
    text,
    received_at,
    stored=(),
    skipped=(),
    *,
    kind="meddelande",
    maybe_item=None,
    maybe_moved=None,
    maybe_question=None,
    verified=False,
    message_id=None,
    forwarder=None,
):
    """
    An item of kind mail (with attachments) or meddelande, its herd guessed from the sender; with no match the
    genebank is unknown and every queue worker is told. The files not stored and the case a reply may be about are on
    its "inkommen" event, with the item whose mail was moved into that case (`maybe_moved`, #412) and the question the
    mail was a reply to (`maybe_question`). `verified`: Gmail authenticated the sender (authenticated), the only one
    any mail about the item goes back to. `message_id`: the mail's Message-ID header, raw, kept as a hash (_digest).
    `forwarder`: the queue worker who forwarded the mail and vouches for `sender` (#601), kept on the "inkommen" event
    and never as the item's sender_user, which mails and erasure follow.
    """
    member, herd, genebank = _match(sender)
    own = _MSG_ID.search(str(message_id or ""))
    item = InboxItem.create(
        kind=kind,
        genebank=genebank,
        herd=herd,
        member=member,
        sender_address=sender,
        sender_authenticated=verified,
        message=text,
        gmail_message_id=gmail_id,
        message_id_hash=_digest(own.group(0)) if own else None,
        received_at=received_at or inbox.now(),
    )
    documents = _documents(item, stored)
    detail = {"documents": len(documents), **_mail_detail(subject, skipped)}
    if maybe_item:
        detail["maybe_item"] = maybe_item
    if maybe_moved:
        detail["maybe_moved"] = maybe_moved
    if maybe_question:
        detail["maybe_question"] = maybe_question
    if forwarder:
        detail["forwarded"] = True
    detail["colleague"] = inbox.is_colleague(item)
    if member is not None and not inbox.own_address(member):
        detail["shared_address"] = True  # #404: the member is then a guess, also after the address is purged
    InboxEvent.create(item=item, user=forwarder, kind="inkommen", detail=detail)
    for worker in inbox.queue_workers(item.genebank_id):
        inbox.notify(worker, "ny_post", item)
    return item


def _receipt(item, images):
    """inlasning.kvitto, at most one a day to an address: the address never in the row, only its HMAC in the key."""
    day = f"{inbox.now():%Y-%m-%d}"
    enqueue_mail(
        "inlasning.kvitto",
        "inbox_sender",
        item.id,
        {"item_id": item.id, "images": images},
        ref=("inbox_item", item.id),
        herd=item.herd_id,
        genebank=item.genebank_id,
        dedupe_key=f"inlasning.kvitto:{mail.address_hash(item.sender_address)}:{day}",
    )


def release_senders(at=None):
    """The job's sweep: a closed item's sender address goes once no mail to it is on its way, by 30 days at most."""
    limit = (at or inbox.now()) - RELEASE_AFTER
    closed = InboxItem.select().where(
        InboxItem.state.in_(inbox.CLOSED_STATES) & InboxItem.sender_address.is_null(False)
    )
    for item in closed:
        with DB_PROXY.atomic():
            inbox.release_sender(item, force=item.closed_at < limit)


@recipient_kind("inbox_sender")
def _inbox_sender(item_id):
    """The address a mailed item came from, while the item keeps it; labelled by the case, never by the address."""
    item = InboxItem.get_or_none(InboxItem.id == item_id)
    return Recipient(item.sender_address, f"Avsändaren av ärende {item.id}") if item and item.sender_address else None


def _receipt_address(params):
    """A link's receipt goes to the member it went to, to an address that counts for login now, as the report's."""
    member = Member.get_or_none(Member.id == params.get("member_id"))
    return next(iter(report_code.mail_addresses(member, inbox.now())), None) if member is not None else None


@mail_kind("inlasning.kvitto", priority=1, category="T", login_address=_receipt_address)
def _receipt_mail(params):
    found = InboxItem.select().where(InboxItem.id == params["item_id"]).exists()
    if params.get("user_id"):  # an upload in the app: mail turned off since it was queued stops it
        account = User.get_or_none(User.id == params["user_id"])
        found = found and account is not None and inbox.mail_enabled(account)
    if not found:
        return None
    built = {"item_id": params["item_id"], "images": params["images"], "message": params.get("message"), "sex": None}
    item = InboxItem.get_by_id(params["item_id"])
    if item.ref_type == inbox.SEX_CHANGE:  # which rabbit and what was asked, never the reason (#682)
        if item.state in inbox.CLOSED_STATES:  # sent late: the decision's mail has said it
            return None
        change = inbox.sex_change(item)
        name = Individual.select(Individual.name).where(Individual.id == item.ref_id).scalar()
        words = {"female": "hona", "male": "hane"}
        built["sex"] = {
            "number": change["number"],
            "name": name,
            "before": words.get(change["before"]),
            "after": words[change["after"]],
        }
    return built


def _require_held(rabbit_id, herd, user, to_correct=False):
    """
    The letter is to whoever has the rabbit: refused when `herd` no longer does, with where it is now when `user`
    works in that genebank. The rabbit stays locked, so a sale waits for the letter. The letter that its certificate is
    to be corrected, or what is right (`to_correct`), goes to its breeder and nobody else, whoever has it now (#870);
    those to the one who has a sold rabbit are inbox.PAPER_LETTERS (#879).
    """
    if isinstance(rabbit_id, bool) or not isinstance(rabbit_id, int):
        raise inbox.InboxError(400, "Ange kaninen som mejlet gäller.")
    rabbit = Individual.select().where(Individual.id == rabbit_id).for_update().first()
    now = rabbit.current_herd if rabbit else None
    if rabbit and to_correct:
        if rabbit.origin_herd == herd:
            return rabbit
        where = f"Intyget rättas av uppfödaren, besättning {rabbit.origin_herd.herd}. Ladda om sidan."
        raise inbox.InboxError(409, f"Mejlet är inte skickat. {where}")
    if now is not None and now.id == herd.id:
        return rabbit
    if now is None or not inbox.can_handle(user, now.genebank_id):
        where = f"Kaninen står inte längre i besättning {herd.herd}."
    elif now.herd in OUTSIDE_GENEBANK_HERDS:
        where = "Kaninen är såld utanför genbanken."
    else:
        where = f"Kaninen står nu i besättning {now.herd}."
    raise inbox.InboxError(409, f"Mejlet är inte skickat. {where}")


def _turn_of_holder(item, document, herd):
    """
    With "ratta" it is the turn of the one who has the rabbit (#879): all that the item waits for is about its
    certificate, and nothing from that herd already (the same letter sent again).
    """
    about = [d.id for d in item.documents.where(InboxDocument.individual == document.individual_id)]
    waits = [question.detail or {} for question in inbox.waited_for([item.id]).get(item.id) or ()]
    again = any(q.get("paper_letter") == "ratta" and q.get("herd") == herd.herd for q in waits)
    return not again and all(q.get("new_paper_for") in about for q in waits)


def ask_breeder(
    item,
    user,
    text,
    document_id=None,
    crop=None,
    rotation=None,
    straighten=None,
    *,
    to="innehavaren",
    herd=None,
    held_rabbit=None,
    new_paper_for=None,
    paper_letter=None,
    seen_paper=None,
    by_hand=False,
):
    """
    "Fråga uppfödaren" (POST …/fraga-besattning), "Svara avsändaren" (POST …/svara) and "Fråga genbanksansvarig" (POST
    …/fraga-genbanksansvarig), by the item's handler: the question (and the frame of the photo it is about) is an
    event on the item, and inlasning.fraga goes to the holder of the `herd` the handler chose (the UI suggests the
    certificate's breeder, inbox.breeder_herd; the item's herd never stands in, as it is the sender's), to the
    item's sender (inbox.reply_recipient), or to each other manager of the item's genebank. The item waits for the
    answer. The answer comes back through read_message. The frame comes with the rotation
    and straighten it was drawn in, which must still be the document's: it is cut from the photo turned by them.
    `held_rabbit` is the id of the rabbit the letter is about, when it is to the herd that has it (#813).
    `new_paper_for` is the id of the wrong certificate the letter is about (#832): to its breeder, or with
    `paper_letter` (inbox.PAPER_LETTERS) to the one who has the sold rabbit (#879), and `seen_paper` is what it was
    written from (inbox.require_letter_current). With `by_hand` no mail goes: the
    handler has phoned or posted the letter to a herd without an address, and the item waits as after a mail (#850).
    """
    sex = item.ref_type == inbox.SEX_CHANGE
    if sex:  # never taken (not_a_sex_request): whoever decides it asks its sender, and it stays as it is (#682)
        if to != "avsandaren":
            inbox.not_a_sex_request(item)
        if not sex_request.decides(user, Individual.get_by_id(item.ref_id)):
            raise inbox.InboxError(403, "Bara genbanksansvarig eller admin frågar i ärendet.")
        if item.state in inbox.CLOSED_STATES:
            raise inbox.InboxError(409, sex_request.DECIDED)
    else:
        inbox.require_handler(item, user)
        inbox.not_a_sex_request(item)  # its answer would become a new item, leaving this one waiting
        # one more question may go while the item waits for an answer to one (#758), not while it waits for a sale
        if item.state != "tagen" and not inbox.waits_for_answer(item):
            raise inbox.InboxError(409, "Posten väntar. Arbeta vidare med den för att skicka en fråga.")
    if not isinstance(text, str) or not text.strip() or len(text) > inbox.MAX_NOTE:
        raise inbox.InboxError(400, f"Skriv frågan, högst {inbox.MAX_NOTE} tecken.")
    if paper_letter is not None and (new_paper_for is None or paper_letter not in inbox.PAPER_LETTERS):
        raise inbox.InboxError(400, "Ange vilket brev om intyget det är.")
    detail = {"text": mask_tokens(text.strip()), "to": to}
    if paper_letter is not None:
        detail["paper_letter"] = paper_letter
    if by_hand is True:
        detail["by_hand"] = True
    waits = inbox.asks_for_answer(detail)
    further = waits and not sex and item.state != "tagen" and inbox.someone_has_the_question(item)
    if further:
        detail["further"] = True  # the wait is still the first question's: its recipient, its days, its reminders
    if crop is not None:
        if isinstance(document_id, bool) or not isinstance(document_id, int):
            raise inbox.InboxError(400, "Ange dokumentet som utsnittet är ur.")
        document = inbox.document_of(item, document_id)
        crop = inbox._rects([crop])[0]  # pylint: disable=protected-access  # as a masking rectangle
        drawn = (inbox._rotation(rotation), inbox._straighten(straighten))  # pylint: disable=protected-access
        if drawn != (document.rotation, document.straighten):
            raise inbox.InboxError(409, "Fotot har vridits sedan utsnittet ritades. Rita utsnittet igen.")
        detail.update(document=document.id, rotation=document.rotation, straighten=document.straighten, crop=crop)
    herd_id = item.herd_id
    if to == "avsandaren":
        recipients = [inbox.reply_recipient(item)]
        if recipients[0] is None:
            raise inbox.InboxError(409, "Avsändaren kan inte få mejl: adressen saknas eller är inte bekräftad.")
    elif to == "genbanksansvarig":
        recipients = [("user", manager.id) for manager in inbox.other_managers(item, user)]
        if not recipients:
            raise inbox.InboxError(409, "Postens genbank har ingen annan genbanksansvarig med e-post att fråga.")
    else:
        if not isinstance(herd, str) or not herd.strip() or len(herd) > 20:
            raise inbox.InboxError(400, "Ange besättningen som ska få frågan.")
        # The code with its letter, as the form showed it: never a number the API completes.
        chosen = inbox.herd_named(herd, item.genebank_id) if re.match(r"\s*[A-Za-z]", herd) else None
        if chosen is None:
            raise inbox.InboxError(
                400,
                f"Besättningen {herd.strip()} finns inte i Stamboken, eller finns i flera genbanker. Skriv koden med "
                "bokstav, till exempel G1274.",
            )
        if not inbox.can_handle(user, chosen.genebank_id):  # ADR-0014: the herd asked is the resource
            raise inbox.InboxError(403, f"Du arbetar inte i genbanken som besättningen {chosen.herd} hör till.")
        to_correct = None
        if new_paper_for is not None:
            if type(new_paper_for) is not int:  # pylint: disable=unidiomatic-typecheck  # True is an int too
                raise inbox.InboxError(400, "Ange dokumentet som ska rättas.")
            to_correct = inbox.document_of(item, new_paper_for)
            held_rabbit = to_correct.individual_id or inbox.sent_from(item, to_correct) or held_rabbit
            found = ((to_correct.proposal or {}).get("fields") or {}).get("individual") or {}
            if held_rabbit is None and found.get("value"):  # a new rabbit has none before it is saved
                raise inbox.InboxError(400, "Ange kaninen som mejlet gäller.")
        if paper_letter is not None and (
            to_correct.individual_id is None or chosen == to_correct.individual.origin_herd
        ):
            raise inbox.InboxError(409, "Brevet är inte skickat. Det är till den som har köpt kaninen. Ladda om sidan.")
        rabbit = None
        if held_rabbit is not None:
            rabbit = _require_held(held_rabbit, chosen, user, to_correct=to_correct is not None and not paper_letter)
        if crop is not None and to_correct is not None and rabbit and rabbit.current_herd != rabbit.origin_herd:
            # the names and addresses of both may be on the photo (#879)
            raise inbox.InboxError(400, "Kaninen är såld, så en del av fotot kan inte skickas med i brevet.")
        if to_correct is not None and (paper_letter is not None or seen_paper is not None):
            inbox.require_letter_current(to_correct, paper_letter, seen_paper, user)
        if paper_letter == "ratta" and further and _turn_of_holder(item, to_correct, chosen):
            further = False
            del detail["further"]
        recipients, herd_id = [], chosen.id
        if not by_hand:
            holder = inbox.herd_holder(chosen.id)
            if holder is None or _normalize(holder.email) is None:
                raise inbox.InboxError(409, f"Besättningen {chosen.herd} har ingen innehavare med e-post i matrikeln.")
            recipients = [("member", holder.id)]
        if to_correct is not None:
            detail["new_paper_for"] = to_correct.id
            if seen_paper is not None:  # checked above; read again when the mail goes
                detail["seen_paper"] = seen_paper
        detail["herd"] = chosen.herd  # the history keeps whose holder was asked when the mail row is gone
    event = InboxEvent.create(item=item, user=user.id, kind="fraga", detail=detail)
    for recipient in recipients:
        # Who it was for, checked again when it goes: still a manager of the item's genebank, still the herd's holder.
        manager = {"manager": recipient[1]} if to == "genbanksansvarig" else {}
        holder = {"holder": recipient[1], "herd": herd_id} if to == "innehavaren" else {}
        enqueue_mail(
            "inlasning.fraga",
            *recipient,
            {"item_id": item.id, "event_id": event.id, **manager, **holder},
            ref=("inbox_item", item.id),
            herd=herd_id,
            genebank=item.genebank_id,
            created_by=user.id,
        )
    if waits and not sex:  # a waiting state is a handler's, and a sex request has none
        if not further:
            inbox._set_state(item, "vantar_uppfodare")  # pylint: disable=protected-access
        item.follow_up_on = None  # they have followed it up (#743), also with one more question
        item.save()


def _cropped(document, rect, rotation, straighten):
    """The framed part of the original, turned as the handler saw it, as a JPEG at most CROP_SIDE a side."""
    with Image.open(inbox.private_path(document.original_path)) as original:
        image = inbox.turned(original, rotation, straighten)
    width, height = image.size
    left, top = math.floor(rect["x"] * width), math.floor(rect["y"] * height)
    part = image.crop(
        (left, top, math.ceil((rect["x"] + rect["w"]) * width), math.ceil((rect["y"] + rect["h"]) * height))
    )
    part.thumbnail((CROP_SIDE, CROP_SIDE))
    buffer = io.BytesIO()
    part.save(buffer, "JPEG", quality=inbox.JPEG_QUALITY)
    return buffer.getvalue()


def _letter_stands(event, herd_id):
    """
    #879: when the letter goes, perhaps hours later, the herd still has the rabbit, no later letter has said something
    else, and the certificate is as it was when it was written.
    """
    document = InboxDocument.get_or_none(InboxDocument.id == event.detail["new_paper_for"])
    rabbit = document and document.individual
    herd = rabbit and rabbit.current_herd
    if not herd or herd.id != herd_id or inbox.holder_told(document, rabbit, since=event.id):
        return False
    try:
        inbox.require_letter_current(document, event.detail["paper_letter"], event.detail.get("seen_paper"), event.user)
    except inbox.InboxError:
        return False
    return True


@mail_kind("inlasning.fraga", priority=1, category="T")
def _question_mail(params):
    """The question as it stands when the mail goes, with its frame cut from the original; none once its text is
    purged, nor, for a question to the holder, once the item is closed (a reply to the sender may be what closes it,
    "Besvarat"), nor to one who is no longer a manager of the item's genebank or the holder of the herd asked. The frame
    is left out when the original is gone."""
    event = InboxEvent.get_or_none((InboxEvent.id == params["event_id"]) & (InboxEvent.item == params["item_id"]))
    if event is None or "text" not in (event.detail or {}):
        return None
    to_sender = event.detail.get("to") == "avsandaren"  # a question from before #377 has no "to": the holder's
    to_manager = event.detail.get("to") == "genbanksansvarig"
    letter = event.detail.get("paper_letter")
    # a closed sex request's answer would become a new item, so its question is not worth sending either
    if event.item.state in inbox.CLOSED_STATES and (not to_sender or event.item.ref_type == inbox.SEX_CHANGE):
        if letter != "klart":  # the last thing in the case: the one who waits still hears it (#879)
            return None
    if letter is not None and not _letter_stands(event, params["herd"]):
        return None
    if to_manager:
        genebank = event.item.genebank_id
        managers = inbox.queue_workers(genebank, managers_only=True) if genebank else []
        if params.get("manager") not in {manager.id for manager in managers}:
            return None
    if "holder" in params and getattr(inbox.herd_holder(params["herd"]), "id", None) != params["holder"]:
        return None
    detail, attachments = event.detail, []
    sex = event.item.ref_type == inbox.SEX_CHANGE
    # the form's question to the breeder before Spara greets too: never "Hej!" twice
    greets = not (to_sender or to_manager or sex) and detail["text"].lstrip().startswith("Hej!")
    # never a photo that an undone move has taken back to its own item (#412)
    asked_of = (InboxDocument.id == detail.get("document")) & (InboxDocument.item == event.item_id)
    document = InboxDocument.get_or_none(asked_of) if "crop" in detail else None
    if document is not None and document.original_path is not None:
        # A question asked before the photo could be straightened has no straighten: it was 0.
        cut = _cropped(document, detail["crop"], detail["rotation"], detail.get("straighten", 0))
        attachments.append(("utsnitt.jpg", "image/jpeg", cut))
    return {
        "item_id": event.item_id,
        "text": detail["text"],
        "crop": bool(attachments),
        "to_sender": to_sender,
        "to_manager": to_manager,
        "sex": sex,
        # a letter with its own greeting, that says itself what it is about (#879)
        "letter": "new_paper_for" in detail or greets,
        "wants_answer": inbox.asks_for_answer(detail),
        "attachments": attachments,
    }
