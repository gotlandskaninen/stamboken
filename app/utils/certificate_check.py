"""
The parents and grandparents the sender writes off a certificate, looked up in Stamboken before it is sent in
(#786). Only whole numbers are looked up, and the answer is a word per box, never a number or a name of the
registry's: the sender goes back to her own paper, nothing is filled in for her.
"""

import re

from utils.database import Breeding, Individual
from utils.inbox_proposal import _Registry

# box: (whose parent it is, which parent, the sexes it may have)
ANCESTORS = {
    "far": ("individ", "father", ("male", "eunuch")),
    "mor": ("individ", "mother", ("female",)),
    "farfar": ("far", "father", ("male", "eunuch")),
    "farmor": ("far", "mother", ("female",)),
    "morfar": ("mor", "father", ("male", "eunuch")),
    "mormor": ("mor", "mother", ("female",)),
}
KEYS = ("individ", *ANCESTORS)
# The answers
MATCH = "stammer"  # compared with the parent Stamboken has, and the same
FOUND = "finns"  # in Stamboken, nothing to compare with
MISSING = "saknas"
OTHER = "annan"  # Stamboken has another parent
DOE, BUCK = "hona", "hane"  # the box's parent is of the other sex in Stamboken
SAID = "svar"  # the key the answers are kept under, beside what the sender wrote
MAX_NUMBER = 60  # as a field of the transcription


def _number(text, letter):
    """The number as the registry writes it: "g1 2311" is G1-2311, and one written without a letter gets it."""
    text = str(text or "").strip().upper()[:MAX_NUMBER]
    match = re.fullmatch(r"([A-Z]*)\s*(\d{1,5})\s*[-–\s]\s*(\d{4,5})", text)
    return f"{match[1] or letter}{match[2]}-{match[3]}" if match else text


def check(numbers, genebank_id, sees=lambda _rabbit: True):
    """
    {box: answer} for the boxes of ANCESTORS that `numbers` ({KEYS: text}) has a number in. Looked up only in the
    genebank, and only among the rabbits `sees` lets the sender read; a parent she may not read is not compared with.
    """
    registry = _Registry(genebank_id)

    def seen(rabbit):
        return rabbit if rabbit is not None and not rabbit.voided and sees(rabbit) else None

    typed = {key: _number(numbers.get(key), registry.letter) for key in KEYS}
    found = {key: seen(registry.rabbit(number)) if number else None for key, number in typed.items()}

    def registered(child, role):
        litter = Breeding.get_or_none(Breeding.id == child.breeding_id) if child and child.breeding_id else None
        parent = getattr(litter, f"{role}_id") if litter else None
        return seen(Individual.get_or_none(Individual.id == parent)) if parent else None

    answers = {}
    for box, (child, role, sexes) in ANCESTORS.items():
        if not typed[box]:
            continue
        rabbit, theirs = found[box], registered(found[child], role)
        if theirs is not None and theirs.number != typed[box]:
            answers[box] = OTHER
        elif rabbit is not None and rabbit.sex and rabbit.sex not in sexes:
            answers[box] = DOE if rabbit.sex == "female" else BUCK
        elif rabbit is None:
            answers[box] = MISSING
        else:
            answers[box] = MATCH if theirs is not None else FOUND
    return answers


def with_answers(reading, genebank_id):
    """
    The sender's reading with what she was told that did not match (SAID), for the one who handles the case. Asked
    within the genebank, as the sender who has a herd there, or the herd's link, is answered.
    """
    if not reading:
        return reading
    numbers = {"individ": reading.get("genbanksnr")}
    numbers |= {box: (reading.get(box) or {}).get("genbanksnr") for box in ANCESTORS}
    if not any(numbers[box] for box in ANCESTORS):
        return reading
    said = {box: answer for box, answer in check(numbers, genebank_id).items() if answer not in (MATCH, FOUND)}
    return {**reading, SAID: said} if said else reading
