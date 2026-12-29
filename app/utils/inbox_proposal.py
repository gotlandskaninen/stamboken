"""
The proposal from an interpreted certificate (docs/inkorg.md, "Tolkning"): what the model read, checked against
the registry and the pedigree, as fields for the registration form and a list of checks in words.

The model would rather guess than leave a field empty, so how sure a field is comes from the checks, never from
the model. Every field has a source:

- läst: read and confirmed by the registry (a parent by its own parents, the rabbit's number by its litter), or,
  where the registry has nothing to say, read and valid (a name, a colour from the genebank's list);
- härlett: taken from the registry (a number one character off, a grandparent of a confirmed parent, a litter);
- avviker: the certificate as read and the registry disagree; both are shown and nothing here chooses;
- osäker: anything else, and always a value struck through or corrected on the paper.

Only läst and härlett fields carry a value into the form. avviker and osäker show what was read (and the registry's
value) beside an empty field, for the handler to read off the photo. Everything is searched within the item's
genebank, since rabbits never change genebank.
"""

import difflib
import operator
import re
import unicodedata
from datetime import date, timedelta
from types import SimpleNamespace

from utils.database import Breeding, Color, Herd, Individual, not_voided
from utils.individual_commands import open_mating
from utils.individual_number_v2 import DUPLICATE_LITTER_DAYS, herd_year, number_check, parse_number

READ, DERIVED, DEVIATES, UNSURE = "läst", "härlett", "avviker", "osäker"
# Each parent: its key on the certificate, its father's and its mother's, the sexes it may have, its label.
_PARENTS = {
    "mother": ("mor", "morfar", "mormor", ("female",), "Mor"),
    "father": ("far", "farfar", "farmor", ("male", "eunuch"), "Far"),
}
# The kinds of number_check conflict that say the paper's number is not the one its litter gives.
_NUMBER_CONFLICTS = {
    "prefix",
    "year",
    "litter",
    "litter_missing",
    "litter_order",
    "litter_number_taken",
    "litter_number_invalid",
    "position",
    "number_taken",
}
# A litter of the same parents this close is the certificate's, registered on another date (closer than 26 days)
SAME_LITTER_DAYS = DUPLICATE_LITTER_DAYS
MAX_LISTED = 5  # litters listed for the handler when nothing read picks one
_DIGIT_FOR = str.maketrans({"S": "5", "s": "5", "O": "0", "o": "0", "l": "1", "I": "1", "|": "1"})
# Why a number read was not found.
_SEVERAL = "finns inte i Stamboken, men flera kaniner har nästan samma nummer"
_NONE = "finns inte i Stamboken"
_HIDDEN = "går inte att visa här"
_SEXES = {"HONA": "female", "HANE": "male"}
SALE_READING = "forsaljning"  # the seller and buyer's key in a document's interpretation (inbox_interpreter)
HERD_NUMBER = re.compile(r"\s*([A-Za-z]?)\s*(\d{1,5})\s*")  # as read: G1274, 1274 or G 1274


def _text(value):
    return value.strip() if isinstance(value, str) else ""


def _entry(raw, key):
    value = raw.get(key)
    return value if isinstance(value, dict) else {}


def _field(source, value=None, read=None, registry=None):
    """A proposed field. Only läst and härlett carry a value into the form."""
    field = {"value": value if source in (READ, DERIVED) else None, "source": source}
    if read:
        field["read"] = read
    if registry is not None:
        field["registry"] = registry
    return field


# What parse gives for a number the sender wrote that cannot be looked up, and compare for it: never the same as
# nothing written. It confirms nothing and keeps the rest from confirming (#786).
UNREADABLE = ()
BLOCKED = "går inte att jämföra"


def _check(ok, text, field=None):
    """A line under the form: ok True passed, False failed, None for information. `field`: the box it is about."""
    return {"ok": ok, "text": text, **({"field": field} if field else {})}


def _one_off(a, b):
    """a and b differ in at most one character: one changed, added or left out."""
    if a == b:
        return True
    if len(a) == len(b):
        return sum(x != y for x, y in zip(a, b, strict=True)) == 1
    short, long = sorted((a, b), key=len)
    return len(long) - len(short) == 1 and any(long[:i] + long[i + 1 :] == short for i in range(len(long)))


def _digits(text):
    """(digits, swapped) without spaces, dots and dashes; letters read as digits (S, O, l) only as swapped."""
    clean = re.sub(r"[\s.,\-–]", "", text)
    if re.fullmatch(r"[0-9]+", clean):
        return clean, False
    swapped = clean.translate(_DIGIT_FOR)
    return (swapped, True) if re.fullmatch(r"[0-9]+", swapped) else (None, False)


def _number_text(entry):
    return " ".join(part for part in (_text(entry.get("genbanksnr")), _text(entry.get("ar_kull_individ"))) if part)


def _parse_number(entry, letter):
    """
    (herd digits, individual digits, swapped) of a number on the certificate, or None when it has no such shape.
    Written in one field ("G1274-2512") it is split. Letters read as digits, or a letter that is not the
    genebank's, make it swapped: such a number is never läst.
    """
    herd, ind = _text(entry.get("genbanksnr")), _text(entry.get("ar_kull_individ"))
    if not ind and (both := re.fullmatch(r"(.+?)[\s\-–]+(\S{4,5})", herd)):
        herd, ind = both[1], both[2]
    prefix = re.fullmatch(r"([A-Za-z]?)\s*(.+)", herd)
    if prefix is None or not ind:
        return None
    herd_digits, herd_swapped = _digits(prefix[2])
    ind_digits, ind_swapped = _digits(ind)
    if not herd_digits or len(herd_digits) > 5 or not ind_digits or len(ind_digits) not in (4, 5):
        return None
    return herd_digits, ind_digits, herd_swapped or ind_swapped or prefix[1].upper() not in ("", letter)


def _date(text):
    """A date written ÅÅÅÅ-MM-DD (dashes optional), ÅÅMMDD or D/M-ÅÅ (or -ÅÅÅÅ); None otherwise or in the future."""
    text = re.sub(r"\s+", " ", text.strip().rstrip("."))
    for pattern, order in (
        (r"(\d{4})-?(\d{2})-?(\d{2})", "ymd"),
        (r"(\d{2})(\d{2})(\d{2})", "ymd"),
        (r"(\d{1,2})/(\d{1,2})[-/ ]?(\d{4}|\d{2})", "dmy"),
    ):
        if match := re.fullmatch(pattern, text):
            parts = {key: int(value) for key, value in zip(order, match.groups(), strict=True)}
            try:
                found = date(parts["y"] + (2000 if parts["y"] < 100 else 0), parts["m"], parts["d"])
            except ValueError:
                return None
            return found if found <= date.today() else None
    return None


def _count(text):
    match = re.fullmatch(r"(\d{1,2})\s*(st\.?)?", text, re.IGNORECASE)
    return int(match[1]) if match else None


def _same_name(a, b):
    a, b = (
        re.sub(r"[^A-Z]", "", unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().upper())
        for s in (a, b)
    )
    return bool(a and b) and (a in b or b in a or difflib.SequenceMatcher(None, a, b).ratio() >= 0.8)


def _has_certificate(rabbit):
    return bool(rabbit.certificate) or rabbit.digital_certificate is not None


def _sex(value):
    return {"eunuch": "male"}.get(value, value)


def _littermate_doubt(rabbit, name):
    """
    Littermates share their parents and their birth date, so nothing in the pedigree tells them apart, and a
    misread individual digit lands exactly on one. A rabbit with a littermate of its sex (or of an unknown sex)
    is therefore only told apart by its name: the doubt, unless the name read is its own and no such littermate's.
    """
    if rabbit.breeding_id is None:
        return None
    mates = Individual.select().where(
        (Individual.breeding == rabbit.breeding_id) & (Individual.id != rabbit.id) & not_voided()
    )
    alike = [m for m in mates if not (rabbit.sex and m.sex) or _sex(m.sex) == _sex(rabbit.sex)]
    if not alike:
        return None
    if (
        name
        and rabbit.name
        and _same_name(name, rabbit.name)
        and not any(_same_name(name, m.name or "") for m in alike)
    ):
        return None
    return f"{rabbit.number} har ett kullsyskon av samma kön, och namnet på intyget skiljer dem inte åt"


def _genebank_of_letter(raw):
    """
    The genebank whose herds begin with the letter read before the rabbit's herd number, or None. To search for an
    item without a genebank (a mail whose sender's genebank is not known from the member register), and to move an
    item to its rabbit's genebank once every certificate in it names the same (inbox.follow_rabbit, #506).
    """
    letter = _text(raw.get("genbanksnr"))[:1].upper()
    if not letter.isalpha():
        return None
    found = {g for (g,) in Herd.select(Herd.genebank).where(Herd.herd.startswith(letter)).distinct().tuples()}
    return found.pop() if len(found) == 1 else None


class _Registry:
    """The genebank's registry, as the checks ask it."""

    def __init__(self, genebank_id, typed=False, photo=None, scoped=False):
        self.genebank_id = genebank_id
        # The proposal shows only what a handler of the genebank may read; the table asks its own reader instead.
        self.viewer = _viewer(genebank_id) if scoped else None
        self.typed = typed  # the sender typed the numbers herself (#786): a letter in one is meant
        fields = photo.get("fields") if isinstance(photo, dict) else None
        self.photo = fields if isinstance(fields, dict) else {}  # the model's proposal, beside hers (#799)
        self.herds = {code for (code,) in Herd.select(Herd.herd).where(Herd.genebank == genebank_id).tuples()}
        self.letter = min(self.herds)[0] if self.herds else ""
        self.colors = [name for (name,) in Color.select(Color.name).where(Color.genebank == genebank_id).tuples()]

    def _rabbits(self, where):
        query = Individual.select().join(Herd, on=Individual.origin_herd == Herd.id)
        return query.where(where & (Herd.genebank == self.genebank_id) & not_voided())

    def say(self, ours, hers):
        """A check's text: `ours` for what the model read, `hers` naming the sender for what she typed (#799)."""
        return hers if self.typed else ours

    def also_read(self, key, typed_text):
        """
        " Bildtolkningen läste …" when the model's own proposal for the same box (`key`, "" the rabbit's own) holds
        another number as läst, which the handler sees already: only that it exists, never that it is the right one.
        Nothing for a grandparent's box, and no lookup of its own.
        """
        field = self.photo.get(_BOX.get(key))
        number = field.get("value") if isinstance(field, dict) and field.get("source") == READ else None
        if not number:
            return ""
        mine, theirs = (re.sub(r"[^0-9A-Z]", "", text.upper()) for text in (typed_text, number))
        if mine in (theirs, theirs[1:]):  # the same number, written another way or without the genebank's letter
            return ""
        return f" Bildtolkningen läste {number}, och det numret finns i Stamboken. Jämför med fotot."

    def hers(self, key, label, text, why):
        """The check for a number she typed that does not hold: who wrote it, why not, and what the photo reads."""
        said = f"Insändaren skrev {text} som {label.lower()}, men {why}."
        return _check(False, said + self.also_read(key, text), key and _ROLE.get(key, key))

    def not_ours(self, entry):
        """
        Whether a number she typed has the other genebank's letter: never matched, unlike one the model read, where
        the letter may as well be misread.
        """
        return bool(self.typed and self.letter and _elsewhere(_number_text(entry), self.letter, typed=True))

    def parse(self, entry):
        """_parse_number for this genebank; for a number she typed that it cannot look up, UNREADABLE, not None."""
        if not (self.typed and _number_text(entry)):
            return _parse_number(entry, self.letter)
        return (not self.not_ours(entry) and _parse_number(entry, self.letter)) or UNREADABLE

    def readable(self, rabbit):
        if rabbit is None or self.viewer is None or _seen(self.viewer, rabbit.current_herd):
            return rabbit
        return None

    def litter(self, breeding):
        """The litter, if its herd and the parents it has may all be read."""
        if breeding is None or self.viewer is None:
            return breeding
        parents = [p for p in (breeding.mother, breeding.father) if p is not None]
        ok = _seen(self.viewer, breeding.breeding_herd_id) and all(self.readable(p) for p in parents)
        return breeding if ok else None

    def rabbit(self, number):
        """The live rabbit with the number in this genebank, or None."""
        return self.readable(self._rabbits(Individual.number == number).first())

    def hidden(self, number):
        """Whether the number is a rabbit's of this genebank that the proposal may not show."""
        holder = self._rabbits(Individual.number == number).first()
        return holder is not None and self.readable(holder) is None

    def find(self, parsed):
        """
        (rabbit, how) for a number read: READ when it is in the registry as read; DERIVED when letters were read
        as digits, or its herd is one character off and only one rabbit fits (rule 4); else (None, a reason).
        """
        herd, ind, swapped = parsed
        rabbit = self.rabbit(f"{self.letter}{herd}-{ind}")
        if rabbit is not None:
            return rabbit, DERIVED if swapped else READ
        if self.hidden(f"{self.letter}{herd}-{ind}"):
            return None, _HIDDEN  # never a rabbit with a number near it
        near = self.near(herd, ind)
        if len(near) == 1:
            return near[0], DERIVED
        return None, _SEVERAL if near else _NONE

    def near(self, herd, ind):
        """The rabbits numbered `ind` in a herd at most one character from `herd`, by number."""
        rabbits = self._rabbits(Individual.number.endswith(f"-{ind}")).order_by(Individual.number)
        return [r for r in rabbits if self._near(r.number, herd, ind) and self.readable(r)]

    @staticmethod
    def _near(number, herd, ind):
        match = re.fullmatch(r"[A-Z](\d+)-(\d+)", number)
        return match is not None and match[2] == ind and _one_off(match[1], herd)

    def compare(self, parsed, expected):
        """
        How a number read fits the registry's rabbit `expected`: READ or DERIVED when it finds that rabbit (as
        find does: one character off only when no other rabbit fits), "differs" when it finds another or none,
        None (unknown) when it cannot be read or fits several; BLOCKED for an UNREADABLE one.
        """
        if parsed == UNREADABLE:
            return BLOCKED
        if parsed is None or expected is None:
            return None
        rabbit, how = self.find(parsed)
        if rabbit is not None:
            return how if rabbit.id == expected.id else "differs"
        return None if how == _SEVERAL else "differs"


_ROLE = {"mor": "mother", "far": "father"}  # the transcription's key: the form's
_BOX = {"": "individual", **_ROLE}  # the same, for a number in Stamboken: the rabbit's own too


def _elsewhere(text, letter, typed=False):
    """
    A number written with the other genebank's letter, as its herds' codes begin. Typed, capitals are no difference.
    """
    if typed:
        text = text.upper()
    digit = "[0-9OSIL|]" if typed else "[0-9OSIl]"  # what _digits reads as a digit, typed
    written = re.match(rf"\s*([A-Za-z])[\s.,\-–]*{digit}", text)
    if not written or written[1].upper() == letter:
        return False
    return Herd.select().where(Herd.herd.startswith(written[1].upper()) & Herd.genebank.is_null(False)).exists()


def _untried(raw, struck, parents, birth, explained=()):
    """
    Why a new rabbit's number is not tried against its litter: written and not confirmed is not missing. None when
    the only reasons are parents in `explained`, whose doubt is said already.
    """
    missing = {True: [], False: []}  # keyed by whether the sender wrote the parent's number
    for role, (key, *_, label) in _PARENTS.items():
        if not parents[role] and role not in explained:
            missing[bool(_number_text(_entry(raw, key)))].append(label.lower())
    why = []
    if roles := missing[True]:
        state = "bekräftade" if len(roles) > 1 else "bekräftad"
        why.append(f"{' och '.join(roles)} är inte {state} i Stamboken")
    if roles := missing[False]:  # a name may well be written: only the number is what is looked up
        state = "skrivna" if len(roles) > 1 else "skrivet"
        why.append(f"{' och '.join(f'{role}s' for role in roles)} individnummer är inte {state}")
    if not birth:
        if "fodelsedatum" in struck:
            why.append("födelsedatumet är överstruket eller rättat på intyget")
        elif _text(raw.get("fodelsedatum")):
            why.append("födelsedatumet går inte att läsa")
        else:
            why.append("födelsedatumet är inte skrivet")
    if not why:
        return None
    return f"Individnumret går inte att pröva mot kullen: {', och '.join(why)}."


def _grandparent_texts(registry, raw, struck, role, parent, grandparents):
    """
    A sentence per grandparent that is not the registry's (#808): who the certificate says, who Stamboken has, and
    why only where the certificate itself shows it. None when one of the rabbits may not be named.
    """
    viewer = _viewer(registry.genebank_id)
    texts = []
    for gp_key, gp_text, theirs, result in grandparents:
        if result != "differs":
            continue
        if not (_seen(viewer, parent.current_herd) and theirs is not None and _seen(viewer, theirs.current_herd)):
            return None
        parts = registry.parse(_entry(raw, gp_key))
        number = f"{registry.letter}{parts[0]}-{parts[1]}"
        mine, normal = (re.sub(r"[^0-9A-Z]", "", t.upper()) for t in (gp_text, number))
        written = number if mine in (normal, normal[1:]) else gp_text
        name = _text(_entry(raw, gp_key).get("namn"))
        said = " ".join(filter(None, (registry.say("På intyget står", "Insändaren skrev"), written, name)))
        of = "fadern" if gp_key.endswith("far") else "modern"
        has = " ".join(filter(None, (_PARENTS[role][4].lower(), parent.number, parent.name)))
        ours = " ".join(filter(None, (theirs.number, theirs.name)))
        text = f"{gp_key.capitalize()} skiljer sig. {said}. I Stamboken har {has} {of} {ours}."
        elsewhere = next(
            (
                other
                for _, father_key, mother_key, _, _ in _PARENTS.values()
                for other in (father_key, mother_key)
                if other != gp_key
                and other not in struck
                and (p := registry.parse(_entry(raw, other)))
                and p[:2] == parts[:2]
            ),
            None,
        )
        # A clue says which number is wrong only where the parent's other parent agrees: else the parent may be.
        sure = any(r in (READ, DERIVED) for key, _, _, r in grandparents if key != gp_key)
        if not sure:
            pass
        elif elsewhere:
            text += f" {number} står också som {elsewhere} på intyget, så det är förmodligen skrivet i fel ruta."
        elif _one_off(number, theirs.number):
            text += " Numren skiljer sig i en siffra, så det är förmodligen felskrivet."
        texts.append(text)
    return texts


def _branch(registry, raw, struck, role, fields, checks, explained):
    """
    A parent and its parents (rule 3). The parent is confirmed when its number is in the registry and the
    registry's parents of it agree with the certificate's: one of them at least, and neither against; a parent
    with a littermate of its sex, whom its parents cannot tell apart, also by its name. Its parents
    are then proposed from the registry (rule 3: only under a confirmed parent). A disagreement marks the whole
    branch, since the parent may as well be the one misread. Returns (the confirmed parent, the rabbit found if
    nothing ruled it out but a lack of grandparents to compare), each None otherwise.
    """
    key, father_key, mother_key, sexes, label = _PARENTS[role]
    entry = _entry(raw, key)
    text = _number_text(entry)
    if not text:
        return None, None
    if key in struck:
        fields[role] = _field(UNSURE, read=text)
        checks.append(_check(False, f"{label}: numret är överstruket eller rättat på intyget."))
        return None, None
    if registry.not_ours(entry):  # build_proposal says why
        fields[role] = _field(UNSURE, read=text)
        return None, None
    parsed = registry.parse(entry)
    rabbit, how = registry.find(parsed) if parsed else (None, "numret går inte att läsa")
    if rabbit is None:
        fields[role] = _field(UNSURE, read=text)
        if parsed and _elsewhere(text, registry.letter):  # never looked for there, so never "finns inte"
            how = "hör till en annan genbank"
        ours = f"{label}: {text} {how}." if parsed else f"{label}: {how}."
        why = {
            _NONE: "numret finns inte i Stamboken",
            _HIDDEN: "numret går inte att visa här",
            _SEVERAL: "numret finns inte i Stamboken, och flera kaniner har nästan samma nummer",
        }.get(how, how)
        checks.append(
            registry.say(_check(False, ours), registry.hers(key, label, text, why) if registry.typed else None)
        )
        return None, None
    litter = Breeding.get_or_none(Breeding.id == rabbit.breeding_id)
    boxes = [
        (gp_key, _entry(raw, gp_key), theirs)
        for gp_key, theirs in (
            (father_key, registry.readable(litter and litter.father)),
            (mother_key, registry.readable(litter and litter.mother)),
        )
    ]
    on_paper = {gp_key: None if gp_key in struck else registry.parse(entry) for gp_key, entry, _ in boxes}
    # No rabbit is its own parent: a box that finds the parent itself was read from the wrong place. When the model
    # read the parents' row again, the other box holds the other parent's number: no comparison either.
    copies = [gp_key for gp_key, p in on_paper.items() if registry.compare(p, rabbit) in (READ, DERIVED)]
    if registry.typed:  # a number one character off is another number she wrote, not the parent's again
        copies = [gp_key for gp_key in copies if on_paper[gp_key][:2] == parsed[:2]]
    itself = copies[0] if copies else None
    if itself:
        other = registry.parse(_entry(raw, _PARENTS["father" if role == "mother" else "mother"][0]))
        other_rabbit = registry.find(other)[0] if other else None
        for gp_key, p in on_paper.items():
            again = p and other and (p[:2] == other[:2] or registry.compare(p, other_rabbit) in (READ, DERIVED))
            if gp_key in copies or again:
                on_paper[gp_key] = None
    grandparents = [
        (gp_key, _number_text(entry), theirs, registry.compare(on_paper[gp_key], theirs))
        for gp_key, entry, theirs in boxes
    ]

    if any(result == "differs" for *_, result in grandparents):
        # A number read as it stands is a known disagreement; one this code derived is merely unsure.
        source = DEVIATES if how == READ else UNSURE
        fields[role] = _field(source, read=text)
        for gp_key, gp_text, theirs, _ in grandparents:
            fields[gp_key] = _field(source, read=gp_text or None, registry=theirs.number if theirs else None)
        if texts := _grandparent_texts(registry, raw, struck, role, rabbit, grandparents):
            checks.extend({**_check(False, text), "explains": True} for text in texts)
            explained.add(role)  # the number is then not said to be untried for this parent too
            return None, None
        ours = f"{label}: far- och morföräldrarna på intyget är inte registrets för {rabbit.number}."
        hers = f"far- och morföräldrarna som insändaren skrev är inte registrets för {rabbit.number}"
        checks.append(registry.say(_check(False, ours), _check(False, f"{label}: {hers}.", role)))
        return None, None

    doubts = []  # its sex and its name rule the rabbit out, also as the anchor of the registry's litters
    if rabbit.sex and rabbit.sex not in sexes:
        doubts.append(f"{rabbit.number} är {'en hona' if rabbit.sex == 'female' else 'en hane'} i Stamboken")
    name = _text(entry.get("namn"))
    if name and rabbit.name and not _same_name(name, rabbit.name):
        doubts.append(
            f"{registry.say('namnet på intyget', 'namnet insändaren skrev')} är inte registrets ({rabbit.name})"
        )
    elif sibling := _littermate_doubt(rabbit, name):
        doubts.append(sibling)
    compared = any(result in (READ, DERIVED) for *_, result in grandparents)
    if itself:
        boxes_named = f"{' och '.join(copies)} är {'inlästa' if len(copies) > 1 else 'inläst'}"
        wrong_box = f"{boxes_named} med {label.lower()}s eget nummer, så tolkningen har troligen tagit fel ruta"
        doubts.append(wrong_box)
    elif any(result == BLOCKED for *_, result in grandparents):
        which = "ett nummer bland far- och morföräldrarna"
        doubts.append(f"{which} går inte att jämföra med registrets för {rabbit.number}")
    elif not compared:
        doubts.append(f"far- och morföräldrarna går inte att jämföra med registrets för {rabbit.number}")
    if doubts:
        fields[role] = _field(UNSURE, read=text)
        for gp_key, gp_text, _, _ in grandparents:
            if gp_text:
                fields[gp_key] = _field(UNSURE, read=gp_text)
        joined = "; ".join(doubts).replace(
            "namnet på intyget", registry.say("namnet på intyget", "namnet insändaren skrev")
        )
        hers = f"Insändaren skrev {text} som {label.lower()}. {joined[:1].upper()}{joined[1:]}."
        if registry.typed and itself:  # nothing was read from a wrong box: she wrote the number again
            names = [label.lower(), *copies]
            rest = "; ".join(d for d in doubts if d != wrong_box)
            hers = f"Insändaren skrev samma nummer som {', '.join(names[:-1])} och {names[-1]}."
            hers += f" {rest[:1].upper()}{rest[1:]}." if rest else ""
        checks.append(registry.say(_check(False, f"{label}: {joined}."), _check(False, hers, role)))
        # A branch whose boxes were misread confirms nothing, and its parent is not the registry's way in either.
        blocked = any(result == BLOCKED for *_, result in grandparents)
        return None, rabbit if len(doubts) == 1 and not (compared or itself or blocked) else None

    fields[role] = _field(how, rabbit.number, read=text)
    for gp_key, gp_text, theirs, result in grandparents:
        if gp_key in struck or (theirs is None and gp_text):
            fields[gp_key] = _field(UNSURE, read=gp_text)
        elif theirs is not None:
            fields[gp_key] = _field(result or DERIVED, theirs.number, read=gp_text or None)
    return rabbit, rabbit


def _litter_line(litter):
    parts = [f"född {litter.birth_date}", f"far {litter.father.number if litter.father else 'okänd'}"]
    parts.append(f"mor {litter.mother.number if litter.mother else 'okänd'}")
    if litter.litter_size is not None:
        parts.append(f"{litter.litter_size} födda")
    return _check(None, f"Kull i Stamboken: {', '.join(parts)}.")


def _registry_litter(registry, raw, struck, found, birth, herd_id, year, fields, checks):
    """
    The registry's help when the parents are not both confirmed: a parent found (one the checks did not rule
    out) gives its litters, or with no parent read at all, the uploader's herd gives its litters of the year.
    Only a single litter born on the date read fills the form (härlett), and only where every parent on the
    certificate fits it: one read otherwise is a disagreement, and one struck through or ruled out by the checks
    is not taken back here. Otherwise the litters are listed for the handler. Returns the litter that filled it.
    """
    # A parent the checks confirmed before one only found: the litter of an unconfirmed one may not overrule it.
    roles = sorted(("mother", "father"), key=lambda role: fields.get(role, {}).get("source") not in (READ, DERIVED))
    anchor = next(((role, found[role]) for role in roles if found[role] is not None), None)
    if anchor is not None:
        query = Breeding.select().where(getattr(Breeding, anchor[0]) == anchor[1].id)
    elif not any(role in fields for role in found) and herd_id is not None:
        query = Breeding.select().where(
            (Breeding.breeding_herd_id == herd_id) & Breeding.birth_date.between(date(year, 1, 1), date(year, 12, 31))
        )
    else:
        return None
    query = query.where(Breeding.mother.is_null(False) & Breeding.father.is_null(False))
    picked = [b for b in query.where(Breeding.birth_date == birth) if registry.litter(b)] if birth else []
    if registry.typed or len(picked) != 1:  # what she did not write stays empty: the litters are only listed
        newest = query.order_by(Breeding.birth_date.desc())
        shown = picked if len(picked) == 1 else [b for b in newest if registry.litter(b)][:MAX_LISTED]
        checks.extend(_litter_line(litter) for litter in shown)
        return None
    litter = picked[0]
    verdict = {}
    for role in ("mother", "father"):
        theirs, key = getattr(litter, role), _PARENTS[role][0]
        if found[role] is not None:
            verdict[role] = "fits" if found[role].id == theirs.id else "clash"
        elif key in struck:
            verdict[role] = "hold"
        else:
            parsed = registry.parse(_entry(raw, key))
            rabbit, how = registry.find(parsed) if parsed else (None, None)
            if rabbit is not None:
                verdict[role] = "hold" if rabbit.id == theirs.id else "clash"
            else:
                verdict[role] = "clash" if how == _NONE else "hold" if how == _HIDDEN else "fits"
    if "clash" in verdict.values():
        for role in (role for role, v in verdict.items() if v == "clash"):
            fields[role] = _field(DEVIATES, read=fields[role].get("read"), registry=getattr(litter, role).number)
        checks.append(_general(False, f"Kullen född {birth} i Stamboken har en annan mor eller far än intyget."))
        return None
    if "hold" in verdict.values():
        checks.append(_litter_line(litter))
        return None
    for role in ("mother", "father"):
        current = fields.get(role)
        if current is None or current["source"] == UNSURE:
            fields[role] = _field(DERIVED, getattr(litter, role).number, read=current and current.get("read"))
    checks.append(_check(None, f"Mor och far är hämtade ur Stamboken, ur kullen född {birth}."))
    return litter


def _viewer(genebank_id):
    """number_check names the rabbits and litters it finds to someone who may see them: here, the genebank's."""
    return SimpleNamespace(accessible_genebanks=[genebank_id], is_manager=None, is_admin=False)


# What the handler may read off a litter: only rabbits and litters of a genebank they may see are ever named (#808).
def _seen(viewer, herd):
    return herd is not None and herd.genebank_id in viewer.accessible_genebanks


def _parent_name(role, rabbit):
    word = _PARENTS[role][4].lower()
    return f"{word} {rabbit.name} ({rabbit.number})" if rabbit.name else f"{word} {rabbit.number}"


def _sentence(text):
    return text[:1].upper() + text[1:]


def _litter_name(litter):
    number = f"kull {litter.litter_number} år {litter.birth_date.year}" if litter.litter_number else "en kull"
    return f"{number} i {litter.breeding_herd_id.herd}"


def _visible(viewer, litter):
    """The litter, its herd and both its parents may be named to `viewer`."""
    if litter is None or litter.birth_date is None or not _seen(viewer, litter.breeding_herd_id):
        return False
    return all(p is not None and _seen(viewer, p.current_herd) for p in (litter.mother, litter.father))


def year_sure(digits):
    """Two year digits surely mean 20xx: not after this year (the rule of _year_tip)."""
    return int(digits) <= date.today().year % 100


def _numbers_listed(numbers):
    if len(numbers) > MAX_LISTED:
        numbers = [*numbers[:MAX_LISTED], f"{len(numbers) - MAX_LISTED} till"]
    return " och ".join(filter(None, (", ".join(numbers[:-1]), numbers[-1])))


def _number_litter(registry, paper):
    """
    (parts, litter) for a number: the litter of the rabbit that holds it, else its herd's of that year and litter
    number. parts None when the number says nothing for certain.
    """
    parts = parse_number(paper) if paper else None
    if parts is None:
        return None, None
    herd, year, number, position = parts
    holder = registry._rabbits(  # pylint: disable=protected-access
        Individual.number.in_([paper, f"{herd}-{year}{number}{position}"])
    ).first()
    if holder is not None:
        return parts, Breeding.get_or_none(Breeding.id == holder.breeding_id)
    if not year_sure(year):
        return None, None
    herd = Herd.get_or_none(Herd.herd == herd)
    if herd is None:
        return parts, None
    return parts, herd_year(herd, 2000 + int(year)).where(Breeding.litter_number == number).first()


# Differences that leave open which litter it is, so which number it would give.
_DISPUTED = {"date", "mother", "father"}


def explain_litter(registry, viewer, *, number, paper, birth, date_written, parents, written, unusable=False):
    """
    Which litter the certificate means and what in it differs (#808): the one answer the proposal, the table and
    its number row are built on. Four facts may be written: the number (`number` as written, `paper` as looked
    up, None when it cannot be), the birth date (`birth` None when it cannot be read) and the parents (`written`
    by role; `parents` the confirmed rabbits). A litter is a candidate when the number, or the parents, point at
    it, and only litters `viewer` may see are candidates. "Förmodligen felskrivet" is said only when exactly one
    fact of one candidate differs, no other candidate comes as close, and every written fact could be used.

    `unusable`: something written on the certificate could not be taken into account.

    None when there is nothing to add to the general checks; else {text, litter, differ, named}.
    """
    if number and _elsewhere(number, registry.letter, typed=True):
        paper, unusable = None, True  # the other genebank's: never looked up as ours
    parts, numbered = _number_litter(registry, paper)
    hidden = numbered is not None and not _visible(viewer, numbered)
    numbered = None if hidden else numbered
    facts = {role for role in ("mother", "father") if written.get(role)}
    facts |= {"number"} if number else set()
    facts |= {"date"} if date_written else set()
    confirmed = {role: parents.get(role) for role in ("mother", "father")}

    candidates = {numbered.id: numbered} if numbered is not None else {}
    mother, father = confirmed["mother"], confirmed["father"]
    if mother and father:
        same = Breeding.select().where((Breeding.mother == mother.id) & (Breeding.father == father.id))
        if birth:
            window = timedelta(days=DUPLICATE_LITTER_DAYS)
            same = same.where(Breeding.birth_date.between(birth - window, birth + window))
            candidates.update({b.id: b for b in same if _visible(viewer, b)})
    if birth:
        for role, parent in confirmed.items():
            if parent:
                born = Breeding.select().where((getattr(Breeding, role) == parent.id) & (Breeding.birth_date == birth))
                candidates.update({b.id: b for b in born if _visible(viewer, b)})

    def compare(litter):
        """(the facts that differ, whether a written parent is the litter's but not confirmed)."""
        differ, doubt = set(), False
        if "number" in facts and (numbered is None or litter.id != numbered.id):
            differ.add("number")
        if "date" in facts and litter.birth_date != birth:
            differ.add("date")
        for role in facts & {"mother", "father"}:
            theirs = getattr(litter, role)
            if confirmed[role]:
                if confirmed[role].id != theirs.id:
                    differ.add(role)
            elif registry.compare(registry.parse({"genbanksnr": written[role]}), theirs) in (READ, DERIVED):
                doubt = True
            else:
                differ.add(role)
        return differ, doubt

    compared = [(litter, *compare(litter)) for litter in candidates.values()]

    def agrees(litter, differ, role):
        return confirmed[role] is not None and getattr(litter, f"{role}_id") == confirmed[role].id

    def describable(litter, differ, doubt):
        both = all(agrees(litter, differ, role) for role in confirmed)
        if "date" in differ:
            return birth is not None and both
        if differ & {"mother", "father"}:
            return numbered is not None and litter.id == numbered.id and "number" not in differ
        return birth is not None and any(agrees(litter, differ, role) for role in confirmed)

    options = [c for c in compared if describable(*c)]
    if not options:
        return None
    litter, differ, doubt = min(
        options,
        key=lambda c: (
            len(c[1]),
            "date" in c[1],
            bool(c[1] & {"mother", "father"}),
            numbered is None or c[0].id != numbered.id,
            abs((c[0].birth_date - birth).days) if birth else 0,
            c[0].id,
        ),
    )
    full = _full_litter(viewer, litter) if not differ & {"date", "mother", "father"} else False
    if not (differ or doubt or full) or (not differ and not full):
        return None
    close = [c for c in compared if len(c[1]) <= 1]
    usable = not (unusable or hidden)
    usable = usable and not ("number" in facts and parts is None) and not ("date" in facts and birth is None)
    sure = (
        usable
        and not doubt
        and len(differ) == 1
        and [c[0].id for c in close] == [litter.id]
        and any(agrees(litter, differ, role) for role in confirmed)
    )
    named = {litter.id: litter}

    def also(other, lead):
        named[other.id] = other
        return f" {lead} {_litter_name(other)}, född {other.birth_date}."

    who_number = registry.say("numret på intyget", "numret insändaren skrev")
    elsewhere = numbered if numbered is not None and numbered.id != litter.id else None
    both = f"{_sentence(_parent_name('mother', litter.mother))} och {_parent_name('father', litter.father)}"
    if full and not differ:
        numbers = _litter_numbers(viewer, litter)
        there = f": där finns {_numbers_listed(numbers)}" if numbers else ""
        text = f"{both} har {_litter_name(litter)}, född {litter.birth_date}. Kullen är full{there}."
    elif "date" in differ:
        date_said = registry.say(f"{birth}", f"{birth}, som insändaren skrev")
        text = f"{both} har ingen kull född {date_said}. De har {_litter_name(litter)}, född {litter.birth_date}"
        if numbered is not None and numbered.id == litter.id:
            text += f", och {who_number} hör dit."
        else:
            text += "."
            if elsewhere is not None:
                text += also(elsewhere, f"{_sentence(who_number)} hör till")
        for other, *_ in compared:
            if other.id not in named and (other.mother_id, other.father_id) == (litter.mother_id, litter.father_id):
                text += also(other, "De har också")
        if sure:
            text += " Datumet är förmodligen felskrivet på intyget."
    elif differ & {"mother", "father"}:
        wrong = []
        for role in sorted(differ, reverse=True):  # mother first
            parsed = registry.parse({"genbanksnr": written[role]})
            if parsed and parsed != UNREADABLE and not _elsewhere(written[role], registry.letter, typed=True):
                said = f"{registry.letter}{parsed[0]}-{parsed[1]}"
                wrong.append((_parent_name(role, getattr(litter, role)), said))
        if not wrong:
            return None
        theirs = " och ".join(name for name, _ in wrong)
        said = " och ".join(text for _, text in wrong)
        who = registry.say("På intyget står", "Insändaren skrev")
        text = f"{_sentence(_litter_name(litter))}, född {litter.birth_date}, har {theirs} i Stamboken. {who} {said}."
    else:
        if parts is None or not litter.litter_number:
            return None
        herd, year, litter_number, position = parts
        where = f" i {herd}" if herd != litter.breeding_herd_id.herd else ""
        # quoted as written where that is another number than the one looked up (a herd or a letter read as another)
        mine = re.sub(r"[^0-9A-Z]", "", number.upper())
        looked_up = re.sub(r"[^0-9A-Z]", "", paper)
        quoted = registry.say("", ", som insändaren skrev,")
        if mine not in (looked_up, looked_up[1:]):
            quoted = f" ({registry.say('på intyget står', 'insändaren skrev')} {number})"
        said_year = f"år 20{year}" if year_sure(year) else f"med årssiffrorna {year}"
        check = number_check(viewer, paper, breeding=litter)
        numbers = _litter_numbers(viewer, litter)
        given = None if full else check.get("stamboken_number")
        there = f"Där finns {_numbers_listed(numbers)}" if numbers else ""
        listed = ", och ".join(filter(None, (there, f"Stamboken ger {given}" if given else "")))
        text = (
            f"{paper}{quoted} stämmer inte med kullen. Numret säger kull {litter_number}, unge {position} "
            f"{said_year}{where}. {both} har {_litter_name(litter)}, född {litter.birth_date}."
        )
        if listed:
            text += f" {listed}."
        if elsewhere is not None:
            text += also(elsewhere, "Numret hör till")
        # A position alone says nothing of another litter: the number may well be this very rabbit's.
        if sure and {c["kind"] for c in check["conflicts"]} & {"prefix", "year", "litter"}:
            text += " Numret är förmodligen felskrivet på intyget."
        if full:
            text += " Kullen är full."
    return {"text": text, "litter": litter, "differ": differ, "named": list(named.values())}


def _litter_numbers(viewer, litter):
    rabbits = Individual.select().where((Individual.breeding == litter.id) & not_voided()).order_by(Individual.number)
    return [r.number for r in rabbits if _seen(viewer, r.current_herd)]


# The reasons generate_individual_number gives for a litter with no place left.
_FULL = {"litter_size", "max_reached", "certificate_quota_exceeded"}


def _full_litter(viewer, litter):
    if not litter.litter_number:
        return False
    # any number of another litter: only whether there is a place left is asked
    probe = f"{litter.breeding_herd_id.herd}-{litter.birth_date:%y}{litter.litter_number}9"
    return number_check(viewer, probe, breeding=litter).get("reason") in _FULL


def say_unfitting(checks, found):
    """The litter's text in place of the general ones it says more than (marked "general")."""
    general = [i for i, check in enumerate(checks) if check.pop("general", None)]
    if found is None:
        return
    at = general[0] if general else len(checks)
    for i in reversed(general):
        del checks[i]
    checks.insert(at, {**_check(False, found["text"]), "explains": True})
    # those litters are named in the text
    twice = {f"Modern har en annan kull, född {litter.birth_date}." for litter in found["named"]}
    twice |= {_litter_line(litter)["text"] for litter in found["named"]}
    checks[:] = [check for check in checks if check["text"] not in twice]


def _general(ok, text):
    return {**_check(ok, text), "general": True}


def _number_against_litter(registry, paper, swapped, own_text, litter, parents, birth, fields, checks, viewer=None):
    """
    The rabbit's number against its litter: the paper-number conflict rule of registration (rule 5). The rabbits
    and litters it names are those `viewer` may see (the genebank's by default).
    """
    mother, father = parents["mother"], parents["father"]
    viewer = viewer or _viewer(registry.genebank_id)
    if litter is not None:
        check = number_check(viewer, paper, breeding=litter)
    elif (herd := mother.current_herd) is not None:
        # the open mating the registration will write the birth on (#352), so the number shown is the one it gets
        mating = open_mating(herd, mother, father, birth)
        litter_facts = {"herd": herd, "birth_date": birth, "mother": mother, "father": father, "mating": mating}
        check = number_check(viewer, paper, **litter_facts)
    else:
        check = {"status": "uncomputable", "conflicts": []}
    kinds = {conflict["kind"] for conflict in check["conflicts"]}
    if kinds & _NUMBER_CONFLICTS:
        theirs = check.get("stamboken_number")
        fields["paper_number"] = _field(DEVIATES, read=own_text, registry=theirs)
        given = f" Stamboken ger {theirs}." if theirs else ""
        which = registry.say("", " som insändaren skrev")
        checks.append(_general(False, f"Individnumret{which} stämmer inte med kullen.{given}"))
    elif check["status"] == "uncomputable":
        fields["paper_number"] = _field(UNSURE, read=own_text)
        which = registry.say("", " som insändaren skrev")
        checks.append(_general(None, f"Individnumret{which} gick inte att pröva mot kullen."))
    else:
        fields["paper_number"] = _field(DERIVED if swapped else READ, paper, read=own_text)
        ok = "Numret stämmer med kullen."
        checks.append(_general(True, ok) if litter is None else _check(True, ok))
    for conflict in check["conflicts"]:
        held = (conflict.get("holder") or {}).get("number")
        if conflict["kind"] == "duplicate_rabbit" and conflict["paper"] is None:
            checks.append(_check(None, f"{held or 'En kanin'} i kullen saknar intyg. Är det samma kanin?"))
        elif conflict["kind"] == "duplicate_litter":
            checks.append(_check(None, f"Modern har en annan kull, född {conflict['stamboken']}."))


def _litter_counts(registry, raw, struck, litter, fields, checks):
    """Born and alive at six weeks: read, against the registry's litter when there is one."""
    counts = {}
    for key, raw_key, label in (
        ("litter_size", "fodda_i_kullen", "Födda i kullen"),
        ("litter_size6w", "levande_efter_6_veckor", "Levande efter 6 veckor"),
    ):
        text = _text(raw.get(raw_key))
        count = None if raw_key in struck else _count(text)
        counts[key] = (text, count if count else None)  # a litter has at least one, as registration requires
        theirs = getattr(litter, key) if litter is not None else None
        if key == "litter_size6w" and litter is not None and litter.litter_size6w_preliminary:
            theirs = None  # a copy of the count born, not confirmed: never proposed, nor compared
        if theirs is not None and not text:
            fields[key] = _field(DERIVED, theirs)
        elif theirs is not None and counts[key][1] is not None:
            if counts[key][1] == theirs:
                fields[key] = _field(READ, theirs, read=text)
            else:
                fields[key] = _field(DEVIATES, read=text, registry=theirs)
                said = registry.say(f"intyget säger {text}", f"insändaren skrev {text}")
                checks.append(_check(False, f"{label}: Stamboken har {theirs}, {said}."))
        elif text:
            fields[key] = _field(READ, counts[key][1], read=text) if counts[key][1] else _field(UNSURE, read=text)
    born, alive = counts["litter_size"][1], counts["litter_size6w"][1]
    if born is not None and alive is not None and alive > born and litter is None:
        fields["litter_size"] = _field(UNSURE, read=counts["litter_size"][0])
        fields["litter_size6w"] = _field(UNSURE, read=counts["litter_size6w"][0])
        by = registry.say("", ", enligt insändaren")
        checks.append(_check(False, f"Fler levande efter 6 veckor än födda i kullen{by}."))


def _certificate(registry, raw, struck, rabbit, fields, checks):
    """The certificate number: free, or already the rabbit's (rule 5). A holder in another genebank is not named."""
    text = _text(raw.get("intygsnummer"))
    number = re.sub(r"\s", "", text)
    if not number:
        return
    if "intygsnummer" in struck or len(number) > Individual.certificate.max_length:
        fields["paper_certificate"] = _field(UNSURE, read=text)
        return
    holder = Individual.get_or_none(Individual.certificate == number)
    if holder is None or (rabbit is not None and holder.id == rabbit.id):
        fields["paper_certificate"] = _field(READ, number, read=text)
        checks.append(_check(True, "Intygsnumret är ledigt." if holder is None else "Intygsnumret är kaninens."))
    else:
        # No `registry`: the other rabbit's number is not the registry's value of this field; the check names it.
        fields["paper_certificate"] = _field(DEVIATES, read=text)
        named = registry._rabbits(Individual.id == holder.id).exists()  # pylint: disable=protected-access
        # who keeps it now decides who may read it (a rabbit moved to the other genebank is not named)
        herd = holder.current_herd  # None for some migrated rows: no one's to read
        named = named and herd is not None and herd.genebank_id == registry.genebank_id
        wrote = f"Insändaren skrev intygsnummer {number}, men det"
        found = registry.say(f"Intygsnumret {number} finns redan på", f"{wrote} finns redan på")
        taken = registry.say(f"Intygsnumret {number} används redan.", f"{wrote} används redan.")
        checks.append(
            {**_check(False, f"{found} {holder.number}."), "rabbit": holder.number} if named else _check(False, taken)
        )


def _plain_fields(registry, raw, struck, fields):
    """Name, sex and colour: nothing in the registry confirms them for a new rabbit, so read and valid is läst."""
    name = _text(raw.get("namn"))
    if name:
        fields["name"] = _field(UNSURE if "namn" in struck or len(name) > 50 else READ, name, read=name)
    sex_text = _text(raw.get("kon"))
    if sex_text:
        word = re.sub(r"[^A-ZÅÄÖ]", "", sex_text.upper())
        near = [sex for spelled, sex in _SEXES.items() if _one_off(spelled, word)]
        if "kon" in struck or len(near) != 1:
            fields["sex"] = _field(UNSURE, read=sex_text)
        else:
            fields["sex"] = _field(READ if word in _SEXES else DERIVED, near[0], read=sex_text)
    color_text = _text(raw.get("farg"))
    if color_text:
        listed = next((c for c in registry.colors if c.casefold() == color_text.casefold()), None)
        ok = listed and "farg" not in struck
        fields["color"] = _field(READ, listed, read=color_text) if ok else _field(UNSURE, read=color_text)


def _existing(registry, raw, struck, rabbit, own_text, swapped, rows=True):
    """
    A certificate of a rabbit already in Stamboken: the paper certificate to put on it, or for a digital one
    nothing more. Either way its parents and birth date must agree with the registry, and its sex and name must
    not disagree. That does not tell a rabbit from a littermate of its sex, which has the same parents and birth
    date and is one misread digit away: such a rabbit is läst only when the name read is its own. With `rows`, every
    other field read is set beside the rabbit too.
    """
    doubts = []
    sex = _SEXES.get(re.sub(r"[^A-ZÅÄÖ]", "", _text(raw.get("kon")).upper()))
    if sex and rabbit.sex and sex != _sex(rabbit.sex):
        said = registry.say("Könet på intyget", "Könet som insändaren skrev")
        doubts.append(f"{said} är inte registrets för {rabbit.number}.")
    name = _text(raw.get("namn"))
    if name and rabbit.name and not _same_name(name, rabbit.name):
        said = registry.say("Namnet på intyget", "Namnet som insändaren skrev")
        doubts.append(f"{said} är inte registrets för {rabbit.number} ({rabbit.name}).")
    elif sibling := _littermate_doubt(rabbit, name):
        said = registry.say("namnet på intyget", "namnet insändaren skrev")
        doubts.append(f"{sibling}.".replace("namnet på intyget", said))

    fields, checks = {}, [_check(None, f"{rabbit.number} finns redan i Stamboken.")]
    checks.extend(_check(False, doubt) for doubt in doubts)
    litter = registry.litter(Breeding.get_or_none(Breeding.id == rabbit.breeding_id))
    results = []
    for role in ("mother", "father"):
        key = _PARENTS[role][0]
        parsed = None if key in struck else registry.parse(_entry(raw, key))
        results.append(registry.compare(parsed, litter and getattr(litter, role)))
    birth = None if "fodelsedatum" in struck else _date(_text(raw.get("fodelsedatum")))
    born_else = birth and litter is not None and litter.birth_date and birth != litter.birth_date
    if "differs" in results or born_else:  # another rabbit's certificate as likely as a misread one
        source = DEVIATES
        if "differs" in results:
            said = registry.say("Mor eller far på intyget", "Mor eller far som insändaren skrev")
            checks.append(_check(False, f"{said} är inte registrets för {rabbit.number}."))
        if born_else:
            said = registry.say(
                f"Intyget säger född {birth}, Stamboken {litter.birth_date}.",
                f"Insändaren skrev att kaninen är född {birth}, men Stamboken har {litter.birth_date}.",
            )
            checks.append(_check(False, said))
    elif doubts or BLOCKED in results or not any(result in (READ, DERIVED) for result in results):
        source = UNSURE
        written = any(_number_text(_entry(raw, _PARENTS[role][0])) for role in ("mother", "father"))
        if not doubts and registry.typed and not written:
            none = "Insändaren skrev inget individnummer för mor eller far"
            checks.append(_check(False, f"{none}, så föräldrarna går inte att jämföra."))
        elif not doubts:
            said = registry.say("Föräldrarna på intyget", "Föräldrarna som insändaren skrev")
            checks.append(_check(False, f"{said} går inte att jämföra med registrets."))
    else:
        source = DERIVED if swapped else READ
        checks.append(_check(True, "Föräldrarna på intyget stämmer med registret."))
    if rabbit.digital_certificate is not None and source == READ:
        fields = {"individual": _field(READ, rabbit.number, read=own_text)}
        return {"fields": fields, "checks": [_check(True, f"{rabbit.number} finns redan med digitalt intyg.")]}
    registry_number = rabbit.number if source == DEVIATES else None
    fields["individual"] = _field(source, rabbit.number, read=own_text, registry=registry_number)
    fields["paper_number"] = _field(source, rabbit.number, read=own_text, registry=registry_number)
    if rabbit.certificate and rabbit.certificate != re.sub(r"\s", "", _text(raw.get("intygsnummer"))):
        checks.append(_check(False, f"{rabbit.number} har redan intyg {rabbit.certificate} i Stamboken."))
    _certificate(registry, raw, struck, rabbit, fields, checks)
    if not rows:  # a report photo: _registered sets the fields itself
        return {"fields": fields, "checks": checks}
    # The rest of the paper beside the rabbit, so the handler sees every row read and compared.
    _beside(registry, raw, struck, rabbit, litter, fields)
    for role in ("mother", "father"):
        _, father_key, mother_key, _, _ = _PARENTS[role]
        parent = litter and getattr(litter, role)
        theirs = registry.litter(Breeding.get_or_none(Breeding.id == parent.breeding_id)) if parent else None
        for gp_key, gp_role in ((father_key, "father"), (mother_key, "mother")):
            entry = _entry(raw, gp_key)
            parsed = None if gp_key in struck else registry.parse(entry)
            _number_beside(registry, fields, gp_key, _number_text(entry), parsed, theirs and getattr(theirs, gp_role))
    return {"fields": fields, "checks": checks}


def _number_beside(registry, fields, key, text, parsed, theirs):
    """A number read beside the registry's rabbit `theirs`: läst or härlett when it is that one, avviker when another
    or none, osäker when it cannot tell (or the registry has no rabbit there)."""
    how = registry.compare(parsed, theirs)
    if how in (READ, DERIVED):
        fields[key] = _field(how, theirs.number, read=text)
    elif how == "differs":
        fields[key] = _field(DEVIATES, read=text, registry=theirs.number)
    elif text:
        fields[key] = _field(UNSURE, read=text)


def _confirmed_alive(litter):
    """The litter's count alive at six weeks, or None while it is a preliminary copy of the count born."""
    return None if litter is None or litter.litter_size6w_preliminary else litter.litter_size6w


def _beside(registry, raw, struck, rabbit, litter, fields):
    """
    The fields of the rabbit's certificate read beside the rabbit as registered, where `fields` has none yet: its
    parents, birth date, litter counts, name, sex and colour. Read as registered is läst (härlett for a number read
    with letters as digits or one character off), read otherwise avviker with the registered value as `registry`,
    struck through or not readable osäker.
    """
    found = {}
    for role in ("mother", "father"):
        key = _PARENTS[role][0]
        entry = _entry(raw, key)
        parsed = None if key in struck else registry.parse(entry)
        _number_beside(registry, found, role, _number_text(entry), parsed, litter and getattr(litter, role))

    def iso(day):
        return day.isoformat() if day else None

    for key, raw_key, parse, theirs in (
        ("birth_date", "fodelsedatum", lambda text: iso(_date(text)), iso(litter and litter.birth_date)),
        ("litter_size", "fodda_i_kullen", _count, litter and litter.litter_size),
        # A preliminary count alive is a copy of the count born, not confirmed: nothing to set a reading against.
        ("litter_size6w", "levande_efter_6_veckor", _count, _confirmed_alive(litter)),
    ):
        text = _text(raw.get(raw_key))
        value = None if raw_key in struck else parse(text)
        if not value:  # a litter has at least one, as registration requires
            if text:
                found[key] = _field(UNSURE, read=text)
        elif theirs is None or value == theirs:
            found[key] = _field(READ, value, read=text)
        else:
            found[key] = _field(DEVIATES, read=text, registry=theirs)

    _plain_fields(registry, raw, struck, found)
    for key, theirs, same in (
        ("name", rabbit.name, _same_name),
        ("sex", rabbit.sex, lambda read, sex: read == _sex(sex)),
        ("color", rabbit.color.name if rabbit.color_id else None, operator.eq),
    ):
        field = found.get(key)
        if field and field["value"] is not None and theirs and not same(field["value"], theirs):
            found[key] = _field(DEVIATES, read=field.get("read"), registry=theirs)
    for key, field in found.items():
        fields.setdefault(key, field)


def _registered(registry, raw, struck, rabbit):
    """
    A certificate photo from the yearly report, read after the member registered `rabbit` from it (4b, G5): every
    field of the form beside the rabbit as registered, whatever number was read. A field read as registered is läst
    (härlett for a number read with letters as digits or one character off), one read otherwise avviker with the
    registered value as `registry`, and one struck through or not readable osäker. The checks are those of a
    certificate of a rabbit in Stamboken.
    """
    own_text = _number_text(raw)
    own = None if {"genbanksnr", "ar_kull_individ"} & struck else registry.parse(raw)
    checks = _existing(registry, raw, struck, rabbit, own_text, bool(own and own[2]), rows=False)["checks"]
    litter = Breeding.get_or_none(Breeding.id == rabbit.breeding_id)
    fields = {}
    _number_beside(registry, fields, "paper_number", own_text, own, rabbit)
    _beside(registry, raw, struck, rabbit, litter, fields)
    _certificate(registry, raw, struck, rabbit, fields, [])  # its checks are among _existing's
    field = fields.get("paper_certificate")
    if field and field["value"] is not None and rabbit.certificate and field["value"] != rabbit.certificate:
        fields["paper_certificate"] = _field(DEVIATES, read=field.get("read"), registry=rabbit.certificate)
    return {"fields": fields, "checks": checks}


def build_proposal(raw, genebank_id, herd_id=None, registered=None, typed=False, photo=None):
    """
    The proposal for a certificate in an item of `genebank_id` (sent in for the herd `herd_id`), from the
    interpreter's answer `raw` (inbox_interpreter.SCHEMA, untrusted): {"fields": {key: {value, source, read?,
    registry?}}, "checks": [{ok, text}]}. The keys are the registration form's (docs/inkorg.md, "Spara det intyget
    visar") and the grandparents': farfar, farmor, morfar, mormor. A report photo's rabbit, once registered from it
    (`registered`), is what every field is set beside. The seller and buyer are a part of their own (sale_part).
    With `typed`, `raw` is the sender's own transcription (_Registry.not_ours) and `photo` the model's proposal for the
    same certificate, when there is one.
    """
    raw = raw if isinstance(raw, dict) else {}
    struck = raw.get("overstruket")
    struck = {key for key in struck if isinstance(key, str)} if isinstance(struck, list) else set()
    registry = _Registry(
        genebank_id if genebank_id is not None else _genebank_of_letter(raw), typed, photo, scoped=True
    )
    proposal = _proposal(registry, raw, struck, herd_id, registered)
    boxes = [("", "individnummer", raw)]
    for key, father_key, mother_key, _, label in _PARENTS.values():
        boxes.append((key, label, _entry(raw, key)))
        boxes += [(key, key, _entry(raw, key)) for key in (father_key, mother_key)]
    for key, label, entry in boxes:
        if registry.not_ours(entry):
            why = "numret hör till en annan genbank"
            proposal["checks"].append(registry.hers(key, label, _number_text(entry), why))
    lettered = re.match(r"([A-Za-z])\s*\d", _text(raw.get("genbanksnr")))  # "Nr 9001" has no letter to speak of
    letter = lettered[1].upper() if lettered else ""
    said = "genbanksnr" in struck or registry.not_ours(raw)  # hers of the other genebank is listed above
    if letter and registry.letter and letter != registry.letter and not said:
        # The reading or the item's genebank is wrong; which one, the handler sees on the photo.
        proposal["checks"].insert(
            0,
            _check(
                False,
                f"Individnumret börjar med {letter} {registry.say('på intyget', 'enligt insändaren')}, "
                f"men genbankens nummer börjar med {registry.letter}.",
            ),
        )
    return proposal


def _herd_read(text, letter):
    """A herd number as it stands (HERD_NUMBER), with `letter` where none was read; None otherwise."""
    match = HERD_NUMBER.fullmatch(text)
    return f"{(match[1] or letter).upper()}{match[2]}" if match else None


def sale_part(raw, genebank_id, fields):
    """
    proposal["sale"]: the seller and buyer read at the bottom of a queue certificate (SALE_READING, rule 5 b) beside
    the rabbit's proposed `fields`, for the sale panel, or None without them: {"buyer_herd": {herd, found} | None,
    "buyer": {name, postal_address, town, email} | None, "date": ISO | None, "seller_herd", "checks"}. Nothing in it
    is confident: the handler fills the sale with a click and checks it against the photo. The buyer's herd is found
    only when it is one of the genebank's as read, and kept as read otherwise; the buyer as read, its postal address
    the street and the postcode (the town is a field of its own, as in the sale).
    """
    read = raw.get(SALE_READING)
    read = {key: _text(read.get(key)) for key in read} if isinstance(read, dict) else {}
    if not any(read.values()):
        return None
    registry = _Registry(genebank_id if genebank_id is not None else _genebank_of_letter(raw), scoped=True)
    buyer = {
        "name": read.get("kopare_namn", ""),
        "postal_address": ", ".join(filter(None, (read.get("kopare_utdelningsadress"), read.get("kopare_postnummer")))),
        "town": read.get("kopare_ort", ""),
        "email": read.get("kopare_epost", ""),
    }
    checks = []
    herd_text = read.get("kopare_besattning", "")
    herd = _herd_read(herd_text, registry.letter)
    found = herd in registry.herds
    if herd_text and not found:
        checks.append(_check(False, f"Köparens besättning {herd_text} finns inte i genbanken."))
    # The seller against the rabbit's herd of origin: the registry's number, else the number as read.
    seller_text = read.get("saljare_besattning", "")
    seller = _herd_read(seller_text, registry.letter)
    number = (fields.get("individual") or fields.get("paper_number") or {}).get("value")
    origin = number.split("-")[0] if number else _herd_read(_text(raw.get("genbanksnr")), registry.letter)
    if seller and origin and seller != origin:
        text = f"Säljarens besättning {seller} avviker från kaninens ursprungsbesättning {origin}."
        checks.append(_check(False, text))
    elif seller and not number:
        checks.append(_check(None, f"Säljarens besättning {seller} kan inte bekräftas mot registret."))
    day = _date(read.get("datum", ""))
    return {
        "buyer_herd": {"herd": herd if found else herd_text, "found": found} if herd_text else None,
        "buyer": buyer if any(buyer.values()) else None,
        "date": day.isoformat() if day else None,
        "seller_herd": seller_text or None,
        "checks": checks,
    }


def _proposal(registry, raw, struck, herd_id, registered):
    """build_proposal's fields and checks, but for the letter of the rabbit's own number."""
    if registered is not None:
        return _registered(registry, raw, struck, registered)
    fields, checks = {}, []
    own_text = _number_text(raw)
    own = None if {"genbanksnr", "ar_kull_individ"} & struck else registry.parse(raw)
    if own:
        rabbit = registry.rabbit(f"{registry.letter}{own[0]}-{own[1]}")
        if rabbit is not None:
            return _existing(registry, raw, struck, rabbit, own_text, own[2])
    taken = f"{registry.letter}{own[0]}-{own[1]}" if own else None
    taken = taken if taken and registry.hidden(taken) else None

    # The rabbit's own number: its herd must exist (one character off is härlett); its litter is tried below.
    paper = None
    if taken:
        said = registry.say(f"{taken} finns redan", f"Insändaren skrev {taken}, som redan finns")
        checks.append(_check(False, f"{said} i Stamboken, men går inte att visa här."))
    elif own:
        herd = f"{registry.letter}{own[0]}"
        near = [h for h in registry.herds if (m := re.fullmatch(r"[A-Z](\d+)", h)) and _one_off(m[1], own[0])]
        if herd in registry.herds or len(near) == 1:
            paper = f"{herd if herd in registry.herds else near[0]}-{own[1]}"
            swapped = own[2] or herd not in registry.herds
        else:
            missing = f"besättningen {herd} finns inte i Stamboken"
            checks.append(
                registry.hers("", "individnummer", own_text, missing)
                if registry.typed
                else _check(False, f"Besättningen {herd} finns inte i Stamboken.")
            )
    elif own_text and not registry.not_ours(raw):
        reason = (
            "är överstruket eller rättat på intyget"
            if {"genbanksnr", "ar_kull_individ"} & struck
            else "går inte att läsa"
        )
        checks.append(
            registry.hers("", "individnummer", own_text, f"numret {reason}")
            if registry.typed
            else _check(False, f"Individnumret {reason}.")
        )
    if own_text and paper is None:
        fields["paper_number"] = _field(UNSURE, read=own_text)

    birth_text = _text(raw.get("fodelsedatum"))
    birth = None if "fodelsedatum" in struck else _date(birth_text)
    off_year = None  # a date whose year is not the number's: not tried, but the litter it misses is still named
    if birth_text and birth is None:
        fields["birth_date"] = _field(UNSURE, read=birth_text)
    if paper and birth and paper.split("-")[1][:2] != f"{birth:%y}":
        which = registry.say("", " som insändaren skrev")
        checks.append(_check(False, f"Årssiffrorna i individnumret{which} stämmer inte med födelsedatumet."))
        fields["paper_number"] = _field(UNSURE, read=own_text)
        fields["birth_date"] = _field(UNSURE, read=birth_text)
        off_year, paper, birth = birth, None, None
    elif birth:
        fields["birth_date"] = _field(READ, birth.isoformat(), read=birth_text)

    parents, found = {}, {}
    explained = set()  # the parents whose doubt is a grandparent already named
    for role in ("father", "mother"):
        parents[role], found[role] = _branch(registry, raw, struck, role, fields, checks, explained)
    litter, confirmed = None, dict(parents)  # as read off the certificate, before any litter fills them
    if parents["mother"] and parents["father"]:
        certified = all(_has_certificate(parent) for parent in parents.values())
        checks.insert(
            0,
            _check(True, "Mor och far finns i Stamboken med intyg." if certified else "Mor och far finns i Stamboken."),
        )
    elif not any(fields.get(role, {}).get("source") == DEVIATES for role in ("mother", "father")):
        year = birth.year if birth else (2000 + int(own[1][:2]) if own else date.today().year)
        found = {role: parents[role] or found[role] for role in parents}
        litter = _registry_litter(registry, raw, struck, found, birth, herd_id, year, fields, checks)
        if litter is not None:
            parents = {"mother": litter.mother, "father": litter.father}

    if parents["mother"] and parents["father"] and birth:
        if litter is None:
            same = Breeding.select().where(
                (Breeding.mother == parents["mother"].id) & (Breeding.father == parents["father"].id)
            )
            litter = registry.litter(same.where(Breeding.birth_date == birth).first())
            window = timedelta(days=SAME_LITTER_DAYS)
            near = None
            if litter is None:
                around = same.where(Breeding.birth_date.between(birth - window, birth + window))
                near = registry.litter(around.first())
            if near is not None:
                fields["birth_date"] = _field(DEVIATES, read=birth_text, registry=near.birth_date.isoformat())
                wrote = registry.say("", f" Insändaren skrev {birth_text}.")
                checks.append(
                    _general(False, f"Kullen med samma mor och far är född {near.birth_date} i Stamboken.{wrote}")
                )
                if paper:
                    fields["paper_number"] = _field(UNSURE, read=own_text)
                paper = None
        if paper:
            _number_against_litter(registry, paper, swapped, own_text, litter, parents, birth, fields, checks)
    if paper and "paper_number" not in fields:
        fields["paper_number"] = _field(UNSURE, read=own_text)
        which = registry.say("Individnumret", "Individnumret som insändaren skrev")
        if untried := _untried(raw, struck, parents, birth, explained):
            checks.append(_general(None, untried.replace("Individnumret", which, 1)))

    written = {}  # digits read apart ("22 12") are one number
    for role, (key, *_) in _PARENTS.items():
        if key not in struck:
            written[role] = _number_text({k: re.sub(r"\s", "", _text(v)) for k, v in _entry(raw, key).items()})
    looked_up = paper or (f"{registry.letter}{own[0]}-{own[1]}" if own else None)
    found = explain_litter(
        registry,
        _viewer(registry.genebank_id),
        number=None if {"genbanksnr", "ar_kull_individ"} & struck else own_text,
        paper=looked_up,
        birth=birth or off_year,
        date_written=bool(birth_text) and "fodelsedatum" not in struck,
        parents=confirmed,
        written=written,
        unusable=bool(taken or struck & {"genbanksnr", "ar_kull_individ", "fodelsedatum", "mor", "far"}),
    )
    if found and found["differ"] & _DISPUTED:  # no number is proposed while the litter is disputed
        if "paper_number" in fields:
            fields["paper_number"] = _field(UNSURE, read=own_text)
        if fields.get("birth_date", {}).get("source") == DEVIATES:
            fields["birth_date"]["registry"] = found["litter"].birth_date.isoformat()
    say_unfitting(checks, found)

    _litter_counts(registry, raw, struck, litter, fields, checks)
    _certificate(registry, raw, struck, None, fields, checks)
    _plain_fields(registry, raw, struck, fields)
    return {"fields": fields, "checks": checks}
