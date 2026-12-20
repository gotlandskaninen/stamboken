"""
Correcting a digital certificate as genebank manager or admin (#375), only when it differs from the register, and
undoing the correction (#593, Jonas 2026-12-17).

What the rabbit's current digital certificate says, against what a new one would print:

The certificate's own PDF is the record of what it printed, also for the certificates issued before this module: its
text is read field by field (`read_printed`), and the register's values go through `printed`, which writes them as
pedigree.html does. A test renders the template and reads it back, so the two cannot drift apart. Who attests and the
dates are not data in the register and are not compared.
"""

import hashlib
import json
import logging
import os
import re
import unicodedata
import uuid
from datetime import datetime, timezone

import fitz
from peewee import fn

import utils.data_access as da
import utils.database as db
from utils.cert_acess import current_row, download_certificate_v2
from utils.cert_service_v2 import build_cert_data
from utils.certificate_lifecycle import CertState, Event, check
from utils.certificates_v2 import compute_checksum
from utils.herd_tracking import require_reason
from utils.individual_commands import UNDO_WINDOW

logger = logging.getLogger("herdbook.certificate_correction")

CORRECTED = "CorrectCertificate"  # its row in individual_command: the replaced and the new certificate row, ids only

# Each ancestor's label and the prefix of its keys in build_cert_data.
PEDIGREE = {"Far": "F", "Farfar": "FF", "Farmor": "FM", "Mor": "M", "Morfar": "MF", "Mormor": "MM"}
FIELDS = (
    "Kaninens individnummer",
    "Namn",
    "Födelsedatum",
    "Kön",
    "Färg och kännetecken",
    "Födda i kullen",
    "Levande vid 6 veckor",
    "Färganteckning",
    "Ögonfärg",
    "Klofärg",
    "Päls",  # or Hårlag: a certificate prints one of the two
    "Hårlag",
    "Färg på buken",
    "Foto av kaninen finns",
    "Benring",
    "Chipnummer",
    "Övriga upplysningar",
    *PEDIGREE,
    "Uppfödarens besättningsnummer",
    "Intygsnummer",
)
# Labels of the template since 2026-11-17 that were renamed later.
ALIASES = {
    "Färg / kännetecken": "Färg och kännetecken",
    "Foto finns": "Foto av kaninen finns",
    "Besättningsnummer": "Uppfödarens besättningsnummer",
}
# Lines that end a value without being one of the compared fields. Section headings and the ancestors' roles are
# printed in capitals (text-transform), so a grandfather named "Farfar" is no label.
STOPS = ("01", "IDENTITET", "02", "HÄRSTAMNING", "03", "INTYGAS", "Intygas av", "Uppfödarens namn", "Utfärdat")
STOP_PREFIX = "Intyget är digitalt signerat"
# A v1 certificate reissued by `flask certificates reissue-v1` prints these blank: v1 never attested them (NOT_ON_V1).
NOT_ON_V1 = ("Benring", "Chipnummer", "Päls")


def _key(line):
    return re.sub(r"\s+", "", line)


_LABELS = {_key(label.upper() if label in PEDIGREE else label): label for label in FIELDS} | {
    _key(old): new for old, new in ALIASES.items()
}
_STOPS = {_key(line) for line in STOPS}


def _text(value):
    """A value as Jinja prints it: None as "None"."""
    return " ".join(str(value).split())


def _or_dash(value):
    return _text(value or "—")


def _ancestor(data, key):
    number = data.get(f"{key}_genebank_number")
    if len(key) == 2 and not number:  # a grandparent without a number prints "Okänd", a parent dashes
        return "Okänd"
    aki = data.get(f"{key}_genebank_aki")
    numbered = f"{number or '—'}{f'-{aki}' if aki else ''}"
    return _text(f"{numbered} {data.get(f'{key}_name') or '—'} {data.get(f'{key}_color') or '—'}")


def printed(data):
    """The compared fields as pedigree.html prints them from `data` (build_cert_data)."""
    rex = data.get("rex")
    color = f"{data['color_code']} {data.get('color')}" if data.get("color_code") else data.get("color")
    return {
        "Kaninens individnummer": f"{data.get('genebank_number')}-{data.get('genebank_aki')}",
        "Namn": _or_dash(data.get("name")),
        "Födelsedatum": _text(data.get("birth_date")),
        "Kön": _text(data.get("sex")),
        "Färg och kännetecken": _text(color),
        "Födda i kullen": _text(data.get("litter_size")),
        "Levande vid 6 veckor": _text(data.get("litter_size6w")),
        "Färganteckning": _or_dash(data.get("color_note")),
        "Ögonfärg": _or_dash(data.get("eye_color")),
        "Klofärg": _or_dash(data.get("claw_color")),
        **({"Päls": "Rex" if rex else "Normal"} if rex is not None else {"Hårlag": _or_dash(data.get("hair_notes"))}),
        "Färg på buken": _or_dash(data.get("belly_color")),
        "Foto av kaninen finns": _or_dash(data.get("photos")),
        "Benring": _or_dash(data.get("foot_ring")),
        "Chipnummer": _or_dash(data.get("microchip")),
        "Övriga upplysningar": _or_dash(data.get("notes")),
        **{label: _ancestor(data, key) for label, key in PEDIGREE.items()},
        "Uppfödarens besättningsnummer": _text(data.get("herd")),
        "Intygsnummer": _text(data.get("digital_certificate")),
    }


def spans_of(pdf):
    """
    The PDF's text runs in print order: (text, starts a line, PyMuPDF font flags). A label and its value are separate
    runs (other fonts), also on one line. Not clipped to the page: a long note runs past its edge, as the register's
    would.
    """
    with fitz.open(stream=pdf, filetype="pdf") as doc:
        return [
            (span["text"], n == 0, span["flags"])
            for page in doc
            for block in page.get_text("dict", flags=fitz.TEXT_PRESERVE_WHITESPACE, clip=fitz.INFINITE_RECT())["blocks"]
            for line in block.get("lines", ())
            for n, span in enumerate(line["spans"])
        ]


def read_printed(pdf):
    """
    The compared fields as the PDF `pdf` prints them, and whether it is a reissued v1 certificate; None when the file
    is no PDF or a field is missing, as on a certificate from before 2026-11-17.
    """
    try:
        spans = spans_of(pdf)
    except Exception:  # noqa: BLE001 - any unreadable file is only "cannot compare"
        logger.exception("a certificate PDF could not be read")
        return None
    return fields_in(spans)


_STOP = object()
# pedigree.html prints every value bold or italic, and the labels and headings in neither: a benring "01" is no
# section number. The rabbit's number has its label in bold.
_VALUE_FONT = fitz.TEXT_FONT_BOLD | fitz.TEXT_FONT_ITALIC
_BOLD_LABEL = "Kaninens individnummer"


def _heading_at(spans, i, seen):
    """
    The field label or heading that starts at spans[i], over one run or two when it wraps, and its width. `seen`: the
    labels read so far; the bold one comes first, so later it is a value.
    """
    for width in (1, 2):
        run = spans[i : i + width]
        key = _key("".join(text for text, _, _ in run))
        found = _LABELS.get(key) or (_STOP if key in _STOPS else None)
        bold_label = found == _BOLD_LABEL and not seen
        if found and (bold_label or not any(flags & _VALUE_FONT for _, _, flags in run)):
            return found, width
    text, _, flags = spans[i]
    return (_STOP if text.strip().startswith(STOP_PREFIX) and not flags & _VALUE_FONT else None), 1


def fields_in(spans):
    """
    `read_printed` on the PDF's runs: each field's value is the runs up to the next label or heading, with a newline
    where the PDF broke the line (see `_same`).
    """
    spans = [(unicodedata.normalize("NFC", text), starts, flags) for text, starts, flags in spans if text.strip()]
    fields, label, reissued_v1, i = {}, None, False, 0
    while i < len(spans):
        text, starts, _ = spans[i]
        found, width = _heading_at(spans, i, fields)
        if found is _STOP:
            label = None
        elif found:  # the first time only: what follows a repeated label is no value
            label = found if found not in fields else None
            if label:
                fields[label] = []
        elif label:
            fields[label].append(f"\n{text}" if starts else text)
        else:  # below the fields, never in a note: the line a reissued v1 certificate has
            reissued_v1 = reissued_v1 or text.strip().startswith("Återutfärdat")
        i += width
    values = {label: _lines("".join(parts)) for label, parts in fields.items()}
    required = [label for label in FIELDS if label not in ("Päls", "Hårlag")]
    if any(label not in values for label in required) or not {"Päls", "Hårlag"} & values.keys():
        return None
    return values, reissued_v1


def _lines(value):
    return "\n".join(" ".join(line.split()) for line in value.split("\n") if line.strip())


def shown(value):
    """A value read from the PDF as one line, for the page."""
    return value if value is None else value.replace("\n", " ")


# PyMuPDF reads a ligature glyph as its letters, but any other character as printed: "A²" is not "A2".
_LIGATURES = {code: unicodedata.normalize("NFKC", chr(code)) for code in range(0xFB00, 0xFB07)}


def _same(old, new):
    """
    Whether the PDF's `old` prints the register's `new`. Where the PDF broke a line there was a space, or a word too
    long for its cell: either matches. A space within a line counts, so "Sol Vind" to "SolVind" is a change.
    """
    if old is None or new is None:
        return False
    pattern = r" ?".join(re.escape(line) for line in unicodedata.normalize("NFC", old).split("\n"))
    return re.fullmatch(pattern, _text(unicodedata.normalize("NFC", new).translate(_LIGATURES))) is not None


def _counts(label, old, new, reissued_v1):
    """Whether a difference calls for a correction: not in a field a reissued v1 certificate never printed (12-17)."""
    if not reissued_v1:
        return True
    if label in NOT_ON_V1:
        return old not in (None, "—")
    return not (label == "Hårlag" and new is None)  # rex replaced the hair line the v1 certificate printed


def changes_between(old, new, reissued_v1=False):
    """Each field that differs, in the certificate's order: {"label", "from", "to", "counts"}; None is not printed."""
    changes = []
    for label in FIELDS:
        before, after = old.get(label), new.get(label)
        if (before, after) != (None, None) and not _same(before, after):
            counts = _counts(label, before, after, reissued_v1)
            changes.append({"label": label, "from": shown(before), "to": after, "counts": counts})
    return changes


def _current_pdf(cert):
    """The certificate's file as it was signed, or None: a lost or swapped file is "cannot compare"."""
    path = os.path.join("uppladdningar", cert.file_path)
    try:
        if os.path.exists(path):
            with open(path, "rb") as f:
                pdf = f.read()
        else:
            pdf = download_certificate_v2(cert.verification_token)  # the S3 copy, as the download falls back to
    except Exception:  # noqa: BLE001 - the download reports a lost file
        logger.exception("certificate %s: no file to compare", cert.id)
        return None
    if compute_checksum(pdf) != cert.checksum:
        logger.error("certificate %s: the file is not the one signed", cert.id)
        return None
    return pdf


def register_data(individual, user_id):
    """What a correction by `user_id` prints now (build_cert_data), or None when it cannot be built."""
    data = da.get_individual(individual.number, user_id)
    if data is None:
        return None
    try:
        return build_cert_data(individual, data, user_id)
    except Exception:  # noqa: BLE001 - the rabbit's page must not fail on the comparison
        logger.exception("individual %s: the register could not be compared", individual.id)
        return None


def correction_version(individual):
    """
    Changes with each correction and each undo of one, not with other undos on the rabbit: the page sends it back, so
    a tab from before an undo does not correct again what was undone.
    """
    command = db.IndividualCommand
    corrections = command.select(command.operation_id).where(
        command.individual == individual.id, command.command == CORRECTED
    )
    newest = (
        command.select(fn.MAX(command.id))
        .where(
            command.individual == individual.id,
            (command.command == CORRECTED)
            | ((command.command == "Undo") & command.undoes.in_(corrections))
            # the undo of a correction that is only in the audit log names none, but carries the certificates
            | ((command.command == "Undo") & command.undoes.is_null() & command.after.has_key("certificate")),
        )
        .scalar()
    )
    return newest or 0


def register_fingerprint(values):
    """
    What the register would print (`printed`), as one short value. The page sends it back with the changes, so that a
    change the comparison cannot see, such as a space removed where the certificate broke the line, is not signed
    unseen when it comes between the page and the save.
    """
    return hashlib.sha256(json.dumps(values, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]


def compare(individual, cert, data):
    """
    How the certificate `cert` differs from `data` (register_data): {"changes": [...] or None when it cannot be read,
    "correctable": bool, "version": correction_version, "register": register_fingerprint or None}.
    """
    version = correction_version(individual)
    pdf = _current_pdf(cert)
    old = read_printed(pdf) if pdf else None
    if old is None or data is None:
        return {"changes": None, "correctable": False, "version": version, "register": None}
    new = printed(data)
    changes = changes_between(old[0], new, old[1])
    correctable = any(change["counts"] for change in changes)
    return {"changes": changes, "correctable": correctable, "version": version, "register": register_fingerprint(new)}


def certificate_changes(individual, user_id):
    """`compare` for the rabbit's page; None when the rabbit has no current v2 certificate."""
    cert = current_row(individual)
    return None if cert is None else compare(individual, cert, register_data(individual, user_id))


def log_correction(individual, user, replaced, cert_row):
    """The correction in the command log (ADR-0017), so it can be undone: the two rows' ids, no values."""
    db.IndividualCommand.create(
        operation_id=uuid.uuid4(),
        request_id=uuid.uuid4(),
        command=CORRECTED,
        individual=individual,
        actor=user.id,
        before={"certificate": replaced.id},
        after={"certificate": cert_row.id},
    )


class CorrectionRefused(Exception):
    def __init__(self, status, detail):
        super().__init__(detail)
        self.status, self.detail = status, detail


CORRECTION_GONE = "Intyget har ändrats efter rättelsen, så rättelsen kan inte ångras. Ladda om sidan."
PREVIOUS_GONE = "Det tidigare intygets fil saknas, så rättelsen kan inte ångras. Kontakta administratören."
UNDONE_BY_CORRECTOR = "Ångrad av den som rättade intyget"


def _undone(entry):
    return db.IndividualCommand.select().where(db.IndividualCommand.undoes == entry.operation_id).exists()


def open_correction(individual, cert=None):
    """The logged correction that made the rabbit's current certificate, unless it has been undone; else None."""
    cert = cert or current_row(individual)
    if cert is None:
        return None
    entries = (
        db.IndividualCommand.select()
        .where(db.IndividualCommand.individual == individual.id, db.IndividualCommand.command == CORRECTED)
        .order_by(db.IndividualCommand.id.desc())
    )
    entry = next((entry for entry in entries if entry.after.get("certificate") == cert.id), None)
    if entry is None:
        return _audited_correction(individual, cert)
    return None if _undone(entry) else entry


def _audited_correction(individual, cert):
    """
    A correction from before #593 is only in the audit log ("rattat", #375): the same entry, unsaved, so that it can
    be undone. Its corrector is a name in the log, not an account, so it has no actor and its undo always needs a
    reason. None when there is none.
    """
    rows = db.AuditLog.select().where(
        db.AuditLog.table_name == db.DigitalCertificateV2._meta.table_name,
        db.AuditLog.record_id == str(cert.id),
        db.AuditLog.operation == "INSERT",
    )
    row = next((row for row in rows if (row.new_data or {}).get("action") == "rattat"), None)
    if row is None:
        return None
    return db.IndividualCommand(
        command=CORRECTED,
        individual=individual,
        created_at=cert.issued_at.astimezone(),  # naive local time, as the row was written
        before={"certificate": row.new_data["replaces"]},
        after={"certificate": cert.id},
    )


def own_recent(user, entry):
    """Her own correction within the undo window: undone without a reason, as any change of one's own (ADR-0017)."""
    return entry.actor_id == user.id and datetime.now(timezone.utc) - entry.created_at <= UNDO_WINDOW


def undo_correction(individual, user, shown, version, reason):
    """
    Under the caller's lock on the rabbit: the certificate the correction replaced is current again, and the undo is
    logged against the correction. `shown` and `version`: the token of the certificate the page showed, and its
    correction_version, which a correction and its undo in between change.
    """
    cert = current_row(individual)
    if individual.cert_state() != CertState.DIGITAL or cert is None or str(cert.verification_token) != shown:
        raise CorrectionRefused(409, CORRECTION_GONE)
    entry = open_correction(individual, cert)
    if entry is None or version != correction_version(individual):
        raise CorrectionRefused(409, CORRECTION_GONE)
    note = UNDONE_BY_CORRECTOR if own_recent(user, entry) else require_reason(reason)
    previous = db.DigitalCertificateV2.get_or_none(db.DigitalCertificateV2.id == entry.before["certificate"])
    if previous is None or previous.individual_id != individual.id or _current_pdf(previous) is None:
        raise CorrectionRefused(409, PREVIOUS_GONE)  # the working certificate stays current
    before = individual.cert_state()
    db.DigitalCertificateV2.reinstate(previous)
    check(before, Event.REINSTATE, individual.cert_state())
    db.IndividualCommand.create(
        operation_id=uuid.uuid4(),
        request_id=uuid.uuid4(),
        command="Undo",
        individual=individual,
        actor=user.id,
        before={"certificate": cert.id},
        after={"certificate": previous.id},
        undoes=entry.operation_id,
        reason=note,
    )
    db.AuditLog.create(
        table_name=db.DigitalCertificateV2._meta.table_name,
        record_id=str(previous.id),
        operation="UPDATE",
        new_data={"action": "rattelse_angrad", "individual": individual.id, "replaces": cert.id},
        changed_by=user.username or user.email,
    )
    return previous
