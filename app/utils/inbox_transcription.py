"""What the sender read off a certificate herself (#463), in the form of the interpreter's reading."""

import json

from utils.database import Color
from utils.inbox_interpreter import ANCESTORS, SCHEMA
from utils.inbox_proposal import DEVIATES, UNSURE, build_proposal
from utils.log_masking import mask_cut

MAX_TEXT = 60  # characters of a field, the longest the reading's own fields allow (a name)
MAX_NOTE = 500  # characters of the sender's note, the upload form's maxLength
NOTE = "anteckning"  # what the sender says is wrong and what is right: kept with the reading, never proposed
# The paper's free texts, which the interpreter does not read (#731), and the form's field for each
COLOURS = {"ogonfarg": "eye_color", "klofarg": "claw_color", "bukfarg": "belly_color"}
WORDING = "farg_pa_intyget"  # the paper's own words for the colour, when the list's does not say them (#786)
_OWN = (*(key for key in SCHEMA["properties"] if key not in ANCESTORS), *COLOURS, WORDING)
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
    for parent in ANCESTORS:
        if parent in value and (texts := _texts(value[parent], _PARENT_KEYS)):
            reading[parent] = texts
    reading |= _texts(value, (NOTE,), MAX_NOTE)
    return reading or None


def lenient(value):
    """As clean, but a field that cannot be kept is left out: an optional text never stops the photo (#756)."""
    if not isinstance(value, dict):
        return None
    kept = {}
    for key, text in value.items():
        # an ancestor's number and name each on their own: one bad field loses no other
        nested = key in ANCESTORS and isinstance(text, dict)
        for part in [{sub: one} for sub, one in text.items()] if nested else [text]:
            try:
                got = clean({key: part}) or {}
            except TranscriptionError:
                continue
            kept[key] = {**(kept.get(key) or {}), **got[key]} if nested and got else got.get(key, kept.get(key))
    kept = {key: text for key, text in kept.items() if text}
    return kept or None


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


def _labels(picked, genebank_id):
    """The ways the paper may say the picked colour: its name, and the list's own label "11 Svart"."""
    if not picked:
        return ()
    colour = Color.get_or_none((Color.name == picked) & (Color.genebank == genebank_id))
    return (picked.casefold(), *([f"{colour.id} {picked}".casefold()] if colour else []))


def _listed(text, genebank_id):
    """The colour's name for the list's own label "11 Svart", typed before the list was there; else as written."""
    words = " ".join(text.split()).casefold()
    colours = Color.select().where(Color.genebank == genebank_id)
    return next((c.name for c in colours if words == f"{c.id} {c.name}".casefold()), text)


def propose(reading, item, photo=None, viewer=None):
    """
    The proposal from the sender's reading, built as the interpreter's is, for the item's genebank and herd; None
    when she wrote only a note.
    """
    fields = {key: text for key, text in reading.items() if key != NOTE}
    if not fields:
        return None
    if picked := fields.get("farg"):
        fields["farg"] = _listed(picked, item.genebank_id)
    proposal = build_proposal(fields, item.genebank_id, item.herd_id, typed=True, photo=photo, viewer=viewer)
    for key, field in COLOURS.items():
        if text := fields.get(key):
            proposal["fields"][field] = {"value": text, "source": "läst", "read": text}
    # The paper says something else than the list: nothing is chosen for the handler, who sees both.
    picked, wording = fields.get("farg"), fields.get(WORDING)
    # the list's spelling of the colour, when the typed one was found in it
    listed = proposal["fields"].get("color", {}).get("value") or picked
    if wording and wording.casefold() not in _labels(listed, item.genebank_id):
        read = f"{picked} (på intyget står: {wording})" if picked else f"på intyget står: {wording}"
        # What the register has of an existing rabbit, and that it differs, stays beside it.
        old = proposal["fields"].get("color", {})
        source = DEVIATES if old.get("source") == DEVIATES else UNSURE
        registry = {"registry": old["registry"]} if "registry" in old else {}
        proposal["fields"]["color"] = {"value": None, "source": source, "read": read, "paper": wording, **registry}
    return proposal
