"""What the sender read off a certificate herself (#463), in the form of the interpreter's reading."""

import json

from utils.inbox_interpreter import ANCESTORS, SCHEMA
from utils.inbox_proposal import build_proposal
from utils.log_masking import mask_cut

MAX_TEXT = 60  # characters of a field, the longest the reading's own fields allow (a name)
MAX_NOTE = 500  # characters of the sender's note, the upload form's maxLength
NOTE = "anteckning"  # what the sender says is wrong and what is right: kept with the reading, never proposed
PARENTS = ("far", "mor")  # the grandparents are not transcribed
_OWN = tuple(key for key in SCHEMA["properties"] if key not in ANCESTORS)
_PARENT_KEYS = tuple(SCHEMA["properties"]["far"]["properties"])


class TranscriptionError(ValueError):
    """The transcription is not an object of text fields, or too long."""


def _texts(value, keys, limit=MAX_TEXT):
    if not isinstance(value, dict):
        raise TranscriptionError("Avskriften ska vara fält med text.")
    texts = {}
    for key in keys:
        if (text := value.get(key)) in (None, ""):
            continue
        if not isinstance(text, str) or len(text) > limit:
            raise TranscriptionError(f"Fältet {key} är för långt eller inte text.")
        if text := mask_cut(text.replace("\x00", "").encode("utf-8", "ignore").decode().strip(), limit):
            texts[key] = text
    return texts


def clean(value):
    """The transcription of one certificate as the interpreter's reading has it, or None when nothing is written."""
    reading = _texts(value, _OWN)
    for parent in PARENTS:
        if parent in value and (texts := _texts(value[parent], _PARENT_KEYS)):
            reading[parent] = texts
    reading |= _texts(value, (NOTE,), MAX_NOTE)
    return reading or None


def by_file(raw, files):
    """The multipart field `transcription`, {"<file index>": reading}, as {index: clean reading}."""
    if not raw:
        return {}
    try:
        value = json.loads(raw)
    except ValueError as exc:
        raise TranscriptionError("Avskriften kunde inte läsas.") from exc
    if not isinstance(value, dict):
        raise TranscriptionError("Avskriften ska höra till en bild.")
    cleaned = {}
    for key, reading in value.items():
        if not (key.isascii() and key.isdecimal()) or int(key) >= files or int(key) in cleaned:
            raise TranscriptionError("Avskriften hör till en bild som inte skickades.")
        cleaned[int(key)] = clean(reading)
    cleaned = {index: reading for index, reading in cleaned.items() if reading is not None}
    return cleaned


def propose(reading, item):
    """
    The proposal from the sender's reading, built as the interpreter's is, for the item's genebank and herd; None
    when she wrote only a note.
    """
    fields = {key: text for key, text in reading.items() if key != NOTE}
    return build_proposal(fields, item.genebank_id, item.herd_id) if fields else None
