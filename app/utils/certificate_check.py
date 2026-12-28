"""
The parents and grandparents the sender writes off a certificate, looked up in Stamboken before it is sent in
(#786). Only whole numbers are looked up, and the answer is a word per box, never a number or a name of the
registry's: the sender goes back to her own paper, nothing is filled in for her.
"""

import re

from utils.database import Breeding, Herd, Individual
from utils.inbox_proposal import _number_text, _Registry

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
OTHER = "annan"  # Stamboken has another one to the rabbit itself
OTHER_PARENT = "annan_foralder"  # Stamboken has another parent of the mother or father written
DOE, BUCK = "hona", "hane"  # the box's parent is of the other sex in Stamboken
ELSEWHERE = "annan_genbank"  # the other genebank's letter: never looked for, so never said to be missing
NOTHING_WRONG = (MATCH, FOUND, ELSEWHERE)
SAID = "svar"  # the key the answers are kept under, beside what the sender wrote
MAX_NUMBER = 60  # as a field of the transcription


# four or five digits, or an older number's three or four and a letter (G1-211A)
NUMBER = re.compile(r"([A-Z]*)\s*(\d{1,5})\s*[-–\s]\s*(\d{4,5}|\d{3,4}[A-Z])")


def _number(text, letter):
    """The number as the registry writes it: "g1 2311" is G1-2311, and one written without a letter gets it."""
    text = str(text or "").strip().upper()[:MAX_NUMBER]
    match = NUMBER.fullmatch(text)
    return f"{match[1] or letter}{match[2]}-{match[3]}" if match else text


def _letters():
    """The genebanks' letters, as their herds' codes begin."""
    return {code[0] for (code,) in Herd.select(Herd.herd).where(Herd.genebank.is_null(False)).tuples()}


def check(numbers, genebank_id, sees):
    """
    {box: answer} for the boxes of ANCESTORS that `numbers` ({KEYS: text}) has a number in. Looked up only in the
    genebank, and only among the rabbits `sees` lets the sender read; a parent she may not read is not compared with.
    """
    registry = _Registry(genebank_id)

    def seen(rabbit):
        # an old litter may have a parent of the other genebank, which is not answered about
        own = rabbit is not None and not rabbit.voided and rabbit.origin_herd.genebank_id == genebank_id
        return rabbit if own and sees(rabbit) else None

    typed = {key: _number(numbers.get(key), registry.letter) for key in KEYS}
    found = {key: seen(registry.rabbit(number)) if number else None for key, number in typed.items()}

    def parent_id(child, role):
        litter = Breeding.get_or_none(Breeding.id == child.breeding_id) if child and child.breeding_id else None
        return getattr(litter, f"{role}_id") if litter else None

    def registered(child, role):
        parent = parent_id(child, role)
        return seen(Individual.get_or_none(Individual.id == parent)) if parent else None

    def compared(box):
        """(the parent Stamboken has for the box or None, the word when it is another)"""
        child, role, _sexes = ANCESTORS[box]
        if child == "individ":
            return registered(found["individ"], role), OTHER
        # A grandparent goes through the rabbit's own parent; only without one through the parent written.
        _, side, sexes = ANCESTORS[child]
        # A registered parent that is not seen (voided, not hers to read) is still not the one written: no way round.
        if parent_id(found["individ"], side):
            return registered(registered(found["individ"], side), role), OTHER
        written = found[child]
        if written is None or (written.sex and written.sex not in sexes):
            return None, OTHER_PARENT
        return registered(written, role), OTHER_PARENT

    answers = {}
    for box, (_child, _role, sexes) in ANCESTORS.items():
        if not typed[box]:
            continue
        written = NUMBER.fullmatch(typed[box])
        if written and written[1] != registry.letter and written[1] in _letters():
            answers[box] = ELSEWHERE
            continue
        rabbit, (theirs, other) = found[box], compared(box)
        # not found and not a number's shape (G1-211A is one, and found): never said to be another rabbit
        if not written and rabbit is None:
            answers[box] = MISSING
        elif theirs is not None and theirs.number != typed[box]:
            answers[box] = other
        elif rabbit is not None and rabbit.sex and rabbit.sex not in sexes:
            answers[box] = DOE if rabbit.sex == "female" else BUCK
        elif rabbit is None:
            answers[box] = MISSING
        else:
            answers[box] = MATCH if theirs is not None else FOUND
    return answers


def with_answers(reading, genebank_id, sees):
    """
    The sender's reading with what did not match when it was sent in (SAID), for the one who handles the case. `sees`
    as the sender was answered while writing (`check`).
    """
    if not reading:
        return reading
    numbers = {"individ": _number_text(reading)}
    numbers |= {box: _number_text(reading.get(box) or {}) for box in ANCESTORS}
    if not any(numbers[box] for box in ANCESTORS):
        return reading
    said = {box: answer for box, answer in check(numbers, genebank_id, sees).items() if answer not in NOTHING_WRONG}
    return {**reading, SAID: said} if said else reading
