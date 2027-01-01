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
from os.path import commonprefix
from types import SimpleNamespace

from utils.database import (
    Breeding,
    Color,
    Herd,
    HerdTracking,
    Individual,
    latest_ht_per_individual,
    not_voided,
)
from utils.individual_commands import open_mating
from utils.individual_number_v2 import (
    DUPLICATE_LITTER_DAYS,
    certificate_quota_full,
    has_certificate,
    number_check,
    parse_number,
    rabbits_numbered,
    unpaired,
)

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
QUOTA_FULL = "Kullens intygskvot är fylld: lika många har intyg som levde efter 6 veckor ({alive})."
# A litter of the same parents this close is the certificate's, registered on another date (closer than 26 days)
SAME_LITTER_DAYS = DUPLICATE_LITTER_DAYS
MAX_LISTED = 5  # litters listed for the handler when nothing read picks one
_DIGIT_FOR = str.maketrans({"S": "5", "s": "5", "O": "0", "o": "0", "l": "1", "I": "1", "|": "1"})
# Why a number read was not found.
_SEVERAL = "finns inte i Stamboken, men flera kaniner har nästan samma nummer"
_NONE = "finns inte i Stamboken"
_HIDDEN = "går inte att visa här"
_UNSHOWN = "en kanin i en annan genbank"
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


def _swapped(a, b):
    """a and b are the same but for two characters side by side that have changed places (#874)."""
    at = [i for i, (x, y) in enumerate(zip(a, b, strict=False)) if x != y]
    return len(a) == len(b) and len(at) == 2 and at[1] == at[0] + 1 and a[at[0]] == b[at[1]] and a[at[1]] == b[at[0]]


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
    herd, ind = unpaired(_text(entry.get("genbanksnr"))), unpaired(_text(entry.get("ar_kull_individ")))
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


def as_registered(number):
    """The number as registration writes it (G1-25011 is G1-2511); other text as it is."""
    parts = parse_number(number)
    return f"{parts[0]}-{parts[1]}{parts[2]}{parts[3]}" if parts else number


def number_key(number, genebank_id):
    """
    What two writings of one individual number share: the genebank's letter (also when left out), the herd and the
    rest, so "g 9001-2511" and "9001-2511" are G9001-2511 and G123-22111 is not G1232-2111. Other text stands as it
    is; None for no text.
    """
    if not isinstance(number, str):
        return None
    letter = _Registry(genebank_id).letter if genebank_id is not None else ""
    parsed = _parse_number({"genbanksnr": number}, letter)
    if parsed is None:
        return number.strip().upper()
    written = re.match(r"\s*([A-Za-z]?)", number)[1].upper()
    return (written or letter, *parsed[:2])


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


def _words(name):
    return re.findall(r"[A-Z]+", unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().upper())


def _same_name(a, b):
    a, b = ("".join(_words(s)) for s in (a, b))
    return bool(a and b) and (a in b or b in a or difflib.SequenceMatcher(None, a, b).ratio() >= 0.8)


def _has_certificate(rabbit):
    return bool(rabbit.certificate) or rabbit.digital_certificate is not None


def _sex(value):
    return {"eunuch": "male"}.get(value, value)


_PARTICLES = {"VON", "V", "AV", "AF", "FRAN", "FR"}  # what a kennel name begins with: "Max von Ekudden"


def _given(name):
    """
    The words of a name before its kennel name, none for "von Ekudden"; all of them when no particle says where that
    begins. The last word is never a particle ("Ekuddens Fran"), and of several the last one counts ("Ekuddens Fran av
    Berga").
    """
    words = _words(name)
    return words[: max((i for i in range(len(words) - 1) if words[i] in _PARTICLES), default=len(words))]


def _name_agrees(read, own):
    """
    #874: whether the name read is the rabbit's `own`. True: each word of the shorter one is in the other, and both end
    with the same given name ("Grundare", "Fårö Grundare"). None: it may be, as with a letter of a long word off, only
    a kennel name read, or none in Stamboken. Stricter than _same_name: here the name picks the littermate.
    """
    given, words = [_given(name) for name in (read, own)], []
    for name, first in zip((read, own), given, strict=True):
        words.append(first + [w for w in _words(name)[len(first) :] if w not in _PARTICLES])
    short, long = sorted(words, key=len)
    if not all(any(w == o or (min(len(w), len(o)) >= 5 and _one_off(w, o)) for o in long) for w in short):
        return False
    same = all(given) and given[0][-1] == given[1][-1] and set(short) <= set(long)
    return True if same and re.findall(r"\d+", read) == re.findall(r"\d+", own) else None


def _may_be_misread(words, word):
    """`word` is a part of one of `words`, or a letter, their order or a little from one, or from some run together."""
    together = ["".join(words[i:j]) for i in range(len(words)) for j in range(i + 1, len(words) + 1)]
    return any(word in other for other in words) or any(
        _one_off(word, other)
        or sorted(word) == sorted(other)
        or difflib.SequenceMatcher(None, word, other).ratio() >= 0.8
        for other in together
    )


def _tells_apart(read, own, other):
    """
    The name read is `own` and cannot be its littermate's `other` misread: the given name is read word for word, and
    no word of it may be a misreading of any word of the littermate's name or of the kennel name (#453). Words the two
    begin with alike ("Ekuddens Max" and "Ekuddens Stella") are read too but not compared, never the last word of
    either. Likeness only ever gives doubt, so a new reading that confirms the wrong rabbit is a new row in
    LITTERMATES (test_inbox_proposal.py) first.
    """
    given, theirs = _given(own), _given(other)
    if not given or _given(read) != given:
        return False
    shared = len(commonprefix([given[:-1], theirs[:-1]]))
    kennel, after = _words(own)[len(given) :], _words(read)[len(given) :]
    return not (
        set(theirs[shared:]) & set(after)  # both names read
        or any(_may_be_misread(words, word) for word in given[shared:] for words in (kennel, _words(other)[shared:]))
    )


def _littermate_doubt(rabbit, name, sex):
    """
    Littermates share their parents and their birth date, so nothing in the pedigree tells them apart, and a
    misread individual digit lands exactly on one. A rabbit with a littermate of its sex (or of an unknown sex)
    is therefore only told apart by its name: the doubt, unless the name read is its own and no such littermate's.
    `sex` is what the certificate says of the rabbit's; without it a littermate of either sex is as likely, and one
    whose given name is the one read always is, with the kennel name before it or without.
    """
    if rabbit.breeding_id is None:
        return None
    mates = Individual.select().where(
        (Individual.breeding == rabbit.breeding_id) & (Individual.id != rabbit.id) & not_voided()
    )
    known = _sex(rabbit.sex) if sex else None
    given = set(_given(name))

    def named(mate):
        theirs = set(_given(mate.name or ""))
        return bool(given and theirs) and (given <= theirs or theirs <= given)

    alike = [m for m in mates if not (known and m.sex) or _sex(m.sex) == known or named(m)]
    if not alike:
        return None
    if all(_tells_apart(name, rabbit.name or "", m.name or "") for m in alike):
        return None
    return f"{rabbit.number} har ett kullsyskon, och namnet på intyget skiljer dem inte åt"


def name_against(rabbit, name):
    """
    The name read off a certificate speaks against its being `rabbit`'s (#842): it is not the rabbit's name, or it
    names a littermate and not the rabbit. Weaker than _littermate_doubt, which asks whether the name confirms it.
    No name read, or its own name as registered: nothing speaks against it.
    """
    words, own = _words(name or ""), _words(rabbit.name or "")
    if not words or words == own:
        return False
    if own and not _same_name(name, rabbit.name):
        return True
    if rabbit.breeding_id is None:
        return False
    given = set(_given(name))

    def named(other):
        theirs = set(_given(other or ""))
        return bool(given and theirs) and (given <= theirs or theirs <= given)

    mates = Individual.select().where(
        (Individual.breeding == rabbit.breeding_id) & (Individual.id != rabbit.id) & not_voided()
    )
    return any(_words(m.name or "") == words or (named(m.name) and not named(rabbit.name)) for m in mates)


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

    def __init__(self, genebank_id, typed=False, photo=None, viewer=None):
        self.genebank_id = genebank_id
        self.viewer = viewer  # who the proposal is handed out to; None: built to be stored, filtered when read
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
        """The rabbit, or None when the viewer may not read it."""
        if rabbit is None or self.viewer is None or _seen(self.viewer, rabbit.current_herd or rabbit.origin_herd):
            return rabbit
        self.viewer.hid = True  # the reader is owed this build instead of the stored one
        return None

    def litter(self, breeding):
        """The litter, or None when the viewer may not read its herd; its parents are asked one by one (readable)."""
        if breeding is None or self.viewer is None or _seen(self.viewer, breeding.breeding_herd_id):
            return breeding
        self.viewer.hid = True
        return None

    def litters(self, query):
        """`query` over Breeding, cut in SQL to the herds the viewer reads, so that a LIMIT still holds."""
        if self.viewer is None:
            return query
        herds = Herd.select(Herd.id).where(Herd.genebank.in_(list(self.viewer.accessible_genebanks)))
        return query.where(Breeding.breeding_herd_id.in_(herds))

    def parent(self, litter, role):
        return self.readable(getattr(litter, role)) if litter is not None else None

    def parent_hidden(self, litter, role):
        return litter is not None and getattr(litter, role) is not None and self.parent(litter, role) is None

    def hidden(self, number):
        """Whether the number is a rabbit's of this genebank that the viewer may not read."""
        holder = self._rabbits(Individual.number == number).first()
        return holder is not None and self.readable(holder) is None

    def rabbit(self, number):
        """The live rabbit with the number in this genebank, or None."""
        return self.readable(self._rabbits(Individual.number == number).first())

    def holder(self, number):
        """
        (the number, whether it may be read) of the genebank's rabbit that has `number` in any spelling, as written
        first, or None.
        """
        for rabbit in rabbits_numbered(number):
            if rabbit.origin_herd is not None and rabbit.origin_herd.genebank_id == self.genebank_id:
                return rabbit.number, self.readable(rabbit) is not None
        return None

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
        if len(near) < len(self._near_any(herd, ind)):
            return None, _HIDDEN  # one of those that fit may not be read: none is picked, and none said to be missing
        if len(near) == 1:
            return near[0], DERIVED
        return None, _SEVERAL if near else _NONE

    def near(self, herd, ind):
        """The rabbits numbered `ind` in a herd at most one character from `herd`, by number."""
        return [r for r in self._near_any(herd, ind) if self.readable(r)]

    def _near_any(self, herd, ind):
        rabbits = self._rabbits(Individual.number.endswith(f"-{ind}")).order_by(Individual.number)
        return [r for r in rabbits if self._near(r.number, herd, ind)]

    @staticmethod
    def _near(number, herd, ind):
        match = re.fullmatch(r"[A-Z](\d+)-(\d+)", number)
        return match is not None and match[2] == ind and _one_off(match[1], herd)

    def close(self, number):
        """
        #874: the rabbits whose number is `number`, one character from it, or it with two digits that have changed
        places: in the herd's part, as `near`, or in the rabbit's own.
        """
        herd, ind = number.split("-")
        where = Individual.number.startswith(f"{herd}-") | Individual.number.endswith(f"-{ind}")
        return [r for r in self._rabbits(where) if _one_off(r.number, number) or _swapped(r.number, number)]

    def compare(self, parsed, expected, hidden=False):
        """
        How a number read fits the registry's rabbit `expected`: READ or DERIVED when it finds that rabbit (as
        find does: one character off only when no other rabbit fits), "differs" when it finds another or none,
        None (unknown) when it cannot be read or fits several; BLOCKED for an UNREADABLE one, and for one that may
        not be shown or set beside a rabbit that may not (`hidden`): never taken for an empty box.
        """
        if parsed == UNREADABLE:
            return BLOCKED
        if parsed is None:
            return None
        if hidden:
            return BLOCKED
        if expected is None:
            return BLOCKED if self.find(parsed)[1] == _HIDDEN else None
        rabbit, how = self.find(parsed)
        if rabbit is not None:
            return how if rabbit.id == expected.id else "differs"
        if how == _HIDDEN:
            return BLOCKED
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
    A sentence per grandparent that is not the registry's (#808): who the certificate says and who Stamboken has,
    and whether that number stands in another box too. None when one of the registry's rabbits is not there to name.
    """
    texts = []
    for gp_key, gp_text, theirs, result in grandparents:
        if result != "differs":
            continue
        parts = registry.parse(_entry(raw, gp_key))
        if theirs is None or not parts or parts == UNREADABLE:
            return None
        if theirs.voided:  # as the reconciliation says it: no lookup finds a voided rabbit, so nothing differs
            texts.append(f"{gp_key.capitalize()}: Stamboken har {theirs.number}, men det numret är makulerat.")
            continue
        number = f"{registry.letter}{parts[0]}-{parts[1]}"
        written = _as_written(gp_text, number)
        name = _text(_entry(raw, gp_key).get("namn"))
        said = " ".join(filter(None, (registry.say("På intyget står", "Insändaren skrev"), written, name)))
        of = "fadern" if gp_key.endswith("far") else "modern"
        has = " ".join(filter(None, (_PARENTS[role][4].lower(), parent.number, parent.name)))
        ours = " ".join(filter(None, (theirs.number, theirs.name)))
        text = f"{gp_key.capitalize()} skiljer sig. {said}. I Stamboken har {has} {of} {ours}."
        for _, father_key, mother_key, _, _ in _PARENTS.values():
            for other in (father_key, mother_key):
                if other == gp_key or other in struck:
                    continue
                if _same_written(gp_text, _number_text(_entry(raw, other)), registry.letter):
                    again_said = registry.say(
                        f"{number} står också som {other} på intyget.", f"Insändaren skrev {number} också som {other}."
                    )
                    text += f" {again_said}"
        texts.append(text)
    return texts


def _same_written(a, b, letter):
    """Whether two boxes hold the same number as written: spacing and a left out letter aside, nothing read as."""
    a, b = (re.sub(r"[^0-9A-ZÅÄÖ]", "", text.upper()) for text in (a, b))
    return bool(a and b) and (a == b or a == letter + b or b == letter + a)


def _as_written(text, number):
    """The number as the registry writes it, or as the paper does where that is another one (a letter read as)."""
    mine, theirs = (re.sub(r"[^0-9A-Z]", "", t.upper()) for t in (text, number or ""))
    return number if number and mine in (theirs, theirs[1:]) else text


def _readable_kits(litter_ids, genebanks):
    """Each litter's kits by number, those a reader of `genebanks` may be told of (None: all), in three reads."""
    kits = list(
        Individual.select(Individual.id, Individual.number, Individual.breeding, Individual.origin_herd)
        .where(Individual.breeding.in_(litter_ids) & not_voided())
        .order_by(Individual.number)
    )
    if genebanks is not None and kits:
        latest = latest_ht_per_individual(distinct_on=True).where(HerdTracking.individual.in_([k.id for k in kits]))
        holder = {row["i_id"]: row["herd"] for row in latest.dicts()}
        # no row, or a row that names no herd: its herd of origin, as inbox.held_in reads it
        herd = {k.id: holder.get(k.id) or k.origin_herd_id for k in kits}
        theirs = Herd.select(Herd.id).where(Herd.id.in_(list(herd.values())) & Herd.genebank.in_(list(genebanks)))
        seen = {row.id for row in theirs}
        kits = [k for k in kits if herd[k.id] in seen]
    by_litter = {}
    for kit in kits:
        by_litter.setdefault(kit.breeding_id, []).append(kit.number)
    return by_litter


def litter_facts(say, mother, father, birth, number, genebanks):
    """
    What Stamboken has of these parents' litters near the date, or that the number points out, beside what the
    certificate says (#808): {text, litters, mother, father}, or None when there is none to tell of. Facts only: what
    is miswritten is the handler's to see. `genebanks`: what the reader may be told of (None: all).
    """
    window = timedelta(days=DUPLICATE_LITTER_DAYS)
    near = Breeding.birth_date.between(birth - window, birth + window)
    named = parse_number(number) if number else None
    if named and named[2] is not None:
        herd, year, litter_number = named[0], int(named[1]), named[2]
        same_year = Breeding.birth_date.between(date(2000 + year, 1, 1), date(2000 + year, 12, 31))
        near |= (Herd.herd == herd) & (Breeding.litter_number == litter_number) & same_year
    query = (
        Breeding.select(Breeding, Herd)
        .join(Herd, on=Breeding.breeding_herd_id == Herd.id)
        .where((Breeding.mother == mother.id) & (Breeding.father == father.id) & near)
        .order_by(Breeding.birth_date, Breeding.id)
    )
    if genebanks is not None:
        query = query.where(Herd.genebank.in_(list(genebanks)))
    litters = list(query)
    if not litters:
        return None
    kits = _readable_kits([b.id for b in litters], genebanks)
    parents = [
        " ".join(filter(None, (role, p.name, f"({p.number})"))) for role, p in (("Mor", mother), ("far", father))
    ]
    parts = [f"{parents[0]} och {parents[1]} har"]
    for i, litter in enumerate(litters):
        name = f"kull {litter.litter_number} år {litter.birth_date.year}" if litter.litter_number else "en kull"
        numbers = kits.get(litter.id, [])
        if len(numbers) > MAX_LISTED:
            numbers = [*numbers[:MAX_LISTED], f"{len(numbers) - MAX_LISTED} till"]
        lead = "De har också " if i else ""
        parts.append(f"{lead}{name} i {litter.breeding_herd_id.herd}, född {litter.birth_date}.")
        if numbers:
            parts.append(f"Där finns {' och '.join(filter(None, (', '.join(numbers[:-1]), numbers[-1])))}.")
    said = ", ".join(filter(None, (number, f"född {birth}")))
    parts.append(f"{say} {said}.")
    return {"text": " ".join(parts), "litters": litters, "mother": mother, "father": father}


def add_litter_facts(checks, found):
    """The litter's facts, in place of the lines that told of the same litters."""
    if found is None:
        return
    mother = found["mother"]
    ids = [b.id for b in found["litters"]]
    repeated = []
    for born in {b.birth_date for b in found["litters"]}:
        # that line names no litter: kept when the mother has one that day which the facts do not tell of
        untold = (Breeding.mother == mother.id) & (Breeding.birth_date == born) & Breeding.id.not_in(ids)
        if not Breeding.select().where(untold).exists():
            repeated.append(f"Modern har en annan kull, född {born}.")
    checks[:] = [c for c in checks if c.get("litter") not in ids and c["text"] not in repeated]
    checks.append({**_check(False, found["text"]), "explains": True, "litters": ids})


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
    litter = registry.litter(Breeding.get_or_none(Breeding.id == rabbit.breeding_id))
    boxes = [
        (gp_key, _entry(raw, gp_key), theirs)
        for gp_key, theirs in (
            (father_key, registry.parent(litter, "father")),
            (mother_key, registry.parent(litter, "mother")),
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
        (gp_key, _number_text(entry), theirs, registry.compare(on_paper[gp_key], theirs, unseen))
        for (gp_key, entry, theirs), unseen in zip(
            boxes, (registry.parent_hidden(litter, r) for r in ("father", "mother")), strict=True
        )
    ]

    if any(result == "differs" for *_, result in grandparents):
        # A number read as it stands is a known disagreement; one this code derived is merely unsure.
        source = DEVIATES if how == READ else UNSURE
        fields[role] = _field(source, read=text)
        for gp_key, gp_text, theirs, _ in grandparents:
            # they differ whichever number the parent has: asked about once the handler has written it (#856)
            fields[gp_key] = _field(DEVIATES, read=gp_text or None, registry=theirs.number if theirs else None)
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
    elif sibling := _littermate_doubt(rabbit, name, rabbit.sex):  # a mother or father: the box says the sex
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


def _litter_line(registry, litter):
    def number(parent):
        return "okänd" if parent is None else parent.number if registry.readable(parent) else _UNSHOWN

    parts = [f"född {litter.birth_date}", f"far {number(litter.father)}", f"mor {number(litter.mother)}"]
    if litter.litter_size is not None:
        parts.append(f"{litter.litter_size} födda")
    return {**_check(None, f"Kull i Stamboken: {', '.join(parts)}."), "litter": litter.id}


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
    query = registry.litters(query.where(Breeding.mother.is_null(False) & Breeding.father.is_null(False)))
    picked = list(query.where(Breeding.birth_date == birth)) if birth else []
    if registry.typed or len(picked) != 1:  # what she did not write stays empty: the litters are only listed
        newest = query.order_by(Breeding.birth_date.desc())
        shown = picked if len(picked) == 1 else list(newest.limit(MAX_LISTED))
        checks.extend(_litter_line(registry, litter) for litter in shown)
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
            theirs = registry.parent(litter, role)
            fields[role] = _field(DEVIATES, read=fields[role].get("read"), registry=theirs and theirs.number)
        checks.append(_check(False, f"Kullen född {birth} i Stamboken har en annan mor eller far än intyget."))
        return None
    if "hold" in verdict.values():
        checks.append(_litter_line(registry, litter))
        return None
    for role in ("mother", "father"):
        current = fields.get(role)
        theirs = registry.parent(litter, role)
        if theirs is not None and (current is None or current["source"] == UNSURE):
            fields[role] = _field(DERIVED, theirs.number, read=current and current.get("read"))
    checks.append(_check(None, f"Mor och far är hämtade ur Stamboken, ur kullen född {birth}."))
    return litter


def _viewer(genebank_id):
    """number_check names the rabbits and litters it finds to someone who may see them: here, the genebank's."""
    return SimpleNamespace(accessible_genebanks=[genebank_id], is_manager=None, is_admin=False)


def _seen(viewer, herd):
    return herd is not None and herd.genebank_id in viewer.accessible_genebanks


def _number_against_litter(
    registry, paper, swapped, own_text, litter, parents, birth, fields, checks, viewer=None, alive=None
):
    """
    The rabbit's number against its litter: the paper-number conflict rule of registration (rule 5). The rabbits
    and litters it names are those `viewer` may see (the genebank's by default). `alive`: the paper's count at six
    weeks, which saving confirms on a litter without a confirmed one. (Whether the litter's quota is full, the check
    when its number may be taken over the paper's without another question, or None.)
    """
    mother, father = parents["mother"], parents["father"]
    viewer = viewer or registry.viewer or _viewer(registry.genebank_id)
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
    if litter is not None and not (litter.litter_size6w is None or litter.litter_size6w_preliminary):
        alive = litter.litter_size6w
    full = litter is not None and certificate_quota_full(litter, alive)  # registration would refuse any number (#825)
    if full:
        fields["paper_number"] = _field(UNSURE, read=own_text)
        checks.append({**_check(False, QUOTA_FULL.format(alive=alive)), "explains": True})
    elif kinds & _NUMBER_CONFLICTS:
        theirs = check.get("stamboken_number")
        fields["paper_number"] = _field(DEVIATES, read=own_text, registry=theirs)
        given = f" Stamboken ger {theirs}." if theirs else ""
        which = registry.say("", " som insändaren skrev")
        checks.append(_check(False, f"Individnumret{which} stämmer inte med kullen.{given}"))
    elif check["status"] == "uncomputable":
        fields["paper_number"] = _field(UNSURE, read=own_text)
        which = registry.say("", " som insändaren skrev")
        checks.append(_check(None, f"Individnumret{which} gick inte att pröva mot kullen."))
    else:
        fields["paper_number"] = _field(DERIVED if swapped else READ, paper, read=own_text)
        checks.append(_check(True, "Numret stämmer med kullen."))
    for conflict in check["conflicts"]:
        held = (conflict.get("holder") or {}).get("number")
        if conflict["kind"] == "duplicate_rabbit" and conflict["paper"] is None:
            checks.append(_check(None, f"{held or 'En kanin'} i kullen saknar intyg. Är det samma kanin?"))
        elif conflict["kind"] == "duplicate_litter":
            checks.append(_check(None, f"Modern har en annan kull, född {conflict['stamboken']}."))
    offered = "use_stamboken_number" in check.get("choices", ()) and kinds <= _NUMBER_CONFLICTS
    return full, check if offered else None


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
    holder = Individual.get_or_none(has_certificate(number))
    if holder is None or (rabbit is not None and holder.id == rabbit.id):
        fields["paper_certificate"] = _field(READ, number, read=text)
        checks.append(_check(True, "Intygsnumret är ledigt." if holder is None else "Intygsnumret är kaninens."))
    else:
        # No `registry`: the other rabbit's number is not the registry's value of this field; the check names it.
        fields["paper_certificate"] = _field(DEVIATES, read=text)
        named = registry._rabbits(Individual.id == holder.id).exists()  # pylint: disable=protected-access
        # who keeps it now decides who may read it (a rabbit moved to the other genebank is not named)
        herd = holder.current_herd  # None for some migrated rows: no one's to read
        named = named and herd is not None and herd.genebank_id == registry.genebank_id and registry.readable(holder)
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
    sex_text = _text(raw.get("kon")).upper()
    sex = _SEXES.get(re.sub(r"[^A-ZÅÄÖ]", "", sex_text))
    sure_sex = None if "kon" in struck else _SEXES.get(sex_text)  # "Hane?" rules no littermate out
    if sex and rabbit.sex and sex != _sex(rabbit.sex):
        said = registry.say("Könet på intyget", "Könet som insändaren skrev")
        doubts.append(f"{said} är inte registrets för {rabbit.number}.")
    name = _text(raw.get("namn"))
    if name and rabbit.name and not _same_name(name, rabbit.name):
        said = registry.say("Namnet på intyget", "Namnet som insändaren skrev")
        doubts.append(f"{said} är inte registrets för {rabbit.number} ({rabbit.name}).")
    elif sibling := _littermate_doubt(rabbit, name, sure_sex):
        said = registry.say("namnet på intyget", "namnet insändaren skrev")
        doubts.append(f"{sibling}.".replace("namnet på intyget", said))

    fields, checks = {}, [_check(None, f"{rabbit.number} finns redan i Stamboken.")]
    checks.extend(_check(False, doubt) for doubt in doubts)
    litter = registry.litter(Breeding.get_or_none(Breeding.id == rabbit.breeding_id))
    results = []
    for role in ("mother", "father"):
        key = _PARENTS[role][0]
        parsed = None if key in struck else registry.parse(_entry(raw, key))
        results.append(registry.compare(parsed, registry.parent(litter, role), registry.parent_hidden(litter, role)))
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
        parent = registry.parent(litter, role)
        theirs = registry.litter(Breeding.get_or_none(Breeding.id == parent.breeding_id)) if parent else None
        for gp_key, gp_role in ((father_key, "father"), (mother_key, "mother")):
            entry = _entry(raw, gp_key)
            parsed = None if gp_key in struck else registry.parse(entry)
            _number_beside(registry, fields, gp_key, _number_text(entry), parsed, registry.parent(theirs, gp_role))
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
        _number_beside(registry, found, role, _number_text(entry), parsed, registry.parent(litter, role))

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
    litter = registry.litter(Breeding.get_or_none(Breeding.id == rabbit.breeding_id))
    fields = {}
    _number_beside(registry, fields, "paper_number", own_text, own, rabbit)
    _beside(registry, raw, struck, rabbit, litter, fields)
    _certificate(registry, raw, struck, rabbit, fields, [])  # its checks are among _existing's
    field = fields.get("paper_certificate")
    if field and field["value"] is not None and rabbit.certificate and field["value"] != rabbit.certificate:
        fields["paper_certificate"] = _field(DEVIATES, read=field.get("read"), registry=rabbit.certificate)
    return {"fields": fields, "checks": checks}


def build_proposal(raw, genebank_id, herd_id=None, registered=None, typed=False, photo=None, viewer=None):
    """
    The proposal for a certificate in an item of `genebank_id` (sent in for the herd `herd_id`), from the
    interpreter's answer `raw` (inbox_interpreter.SCHEMA, untrusted): {"fields": {key: {value, source, read?,
    registry?, name?, number?}}, "checks": [{ok, text}]}. The keys are the registration form's (docs/inkorg.md, "Spara
    det intyget visar") and the grandparents': farfar, farmor, morfar, mormor. One of those that is avviker has the
    paper's `name` beside the number. A number read but not confirmed (value None) has `number`, as the registry
    writes it, when it can be parsed with no letter or digit guessed: the form compares that one, whatever the spaces
    in `read` (#809). So has a grandparent that is härlett with another number than the one read: a new rabbit's paper
    may be what is wrong (#832). A report
    photo's rabbit, once registered from it (`registered`), is what every field is set beside. The seller and buyer
    are a part of their own (sale_part).
    With `typed`, `raw` is the sender's own transcription (_Registry.not_ours) and `photo` the model's proposal for the
    same certificate, when there is one.
    """
    raw = raw if isinstance(raw, dict) else {}
    struck = raw.get("overstruket")
    struck = {key for key in struck if isinstance(key, str)} if isinstance(struck, list) else set()
    registry = _Registry(genebank_id if genebank_id is not None else _genebank_of_letter(raw), typed, photo, viewer)
    proposal = _proposal(registry, raw, struck, herd_id, registered)
    boxes = [("", "individnummer", raw)]
    for key, father_key, mother_key, _, label in _PARENTS.values():
        boxes.append((key, label, _entry(raw, key)))
        boxes += [(key, key, _entry(raw, key)) for key in (father_key, mother_key)]
    for key, label, entry in boxes:
        name = _text(entry.get("namn"))
        field = proposal["fields"].get(_ROLE.get(key, key or "paper_number"), {})
        if label == key and name and field.get("source") == DEVIATES:
            field["name"] = name[:50]
        parsed = None if (key or "genbanksnr") in struck else registry.parse(entry)
        if field.get("read") and parsed and not parsed[2]:
            number = f"{registry.letter}{parsed[0]}-{parsed[1]}"
            if field["value"] is None or (label == key and key not in _ROLE and number != field["value"]):
                field["number"] = number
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
    registry = _Registry(genebank_id if genebank_id is not None else _genebank_of_letter(raw))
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
    number = f"{registry.letter}{own[0]}-{own[1]}" if own else None
    taken = number if number and registry.hidden(number) else None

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
    # Another spelling of a rabbit that exists (#826): no number is tried against a litter, so none is suggested
    held = registry.holder(paper) if paper else None
    if held:
        spelled, readable = held
        wrote = _as_written(own_text, number)  # as on the paper, not with the herd this code corrected
        if not readable:
            said = registry.say(f"{spelled} finns redan", f"Insändaren skrev {wrote}. {spelled} finns redan")
            checks.append({**_check(False, f"{said} i Stamboken, men går inte att visa här."), "explains": True})
        else:
            said = registry.say(
                f"{spelled} finns redan i Stamboken, men pappret skriver {wrote}.",
                f"Insändaren skrev {wrote}, men {spelled} finns redan i Stamboken.",
            )
            checks.append({**_check(False, f"{said} Jämför med fotot."), "explains": True})
    if own_text and (paper is None or held):
        fields["paper_number"] = _field(UNSURE, read=own_text)

    birth_text = _text(raw.get("fodelsedatum"))
    birth = None if "fodelsedatum" in struck else _date(birth_text)
    off_year = None  # a date whose year is not the number's: not tried, but the litters near it are still told of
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
    if held:  # no number is tried against a litter, so none is suggested
        paper = None

    parents, found = {}, {}
    explained = set()  # the parents whose doubt is a grandparent already named
    for role in ("father", "mother"):
        parents[role], found[role] = _branch(registry, raw, struck, role, fields, checks, explained)
    confirmed = dict(parents)  # as read off the certificate, before any litter fills them
    litter = None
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
            around = same.where(Breeding.birth_date.between(birth - window, birth + window))
            close = [] if litter else list(registry.litters(around).order_by(Breeding.birth_date).limit(2))
            if close:
                # two possible litters: the field names no date, the facts list both (#808)
                only = close[0] if len(close) == 1 else None
                registered = {"registry": only.birth_date.isoformat()} if only else {}
                fields["birth_date"] = _field(DEVIATES, read=birth_text, **registered)
                if only:
                    wrote = registry.say("", f" Insändaren skrev {birth_text}.")
                    text = f"Kullen med samma mor och far är född {only.birth_date} i Stamboken.{wrote}"
                    checks.append({**_check(False, text), "litter": only.id})
                if paper:
                    fields["paper_number"] = _field(UNSURE, read=own_text)
                paper = None
        if paper:
            text = "" if "levande_efter_6_veckor" in struck else _text(raw.get("levande_efter_6_veckor"))
            _number_against_litter(
                registry, paper, swapped, own_text, litter, parents, birth, fields, checks, alive=_count(text)
            )
    if paper and "paper_number" not in fields:
        fields["paper_number"] = _field(UNSURE, read=own_text)
        which = registry.say("Individnumret", "Individnumret som insändaren skrev")
        if untried := _untried(raw, struck, parents, birth, explained):
            checks.append(_check(None, untried.replace("Individnumret", which, 1)))

    day = birth or off_year
    if confirmed["mother"] and confirmed["father"] and day:
        # something does not fit: no litter that day, or a number the litter does not confirm (also a full one)
        unconfirmed = "paper_number" in fields and fields["paper_number"]["source"] not in (READ, DERIVED)
        if litter is None or unconfirmed:
            looked_up = f"{registry.letter}{own[0]}-{own[1]}" if own else None
            number = None if {"genbanksnr", "ar_kull_individ"} & struck else _as_written(own_text, looked_up)
            say = registry.say("Intyget säger", "Insändaren skrev")
            genebanks = None if registry.viewer is None else registry.viewer.accessible_genebanks
            mother, father = confirmed["mother"], confirmed["father"]
            add_litter_facts(checks, litter_facts(say, mother, father, day, number or None, genebanks))

    _litter_counts(registry, raw, struck, litter, fields, checks)
    _certificate(registry, raw, struck, None, fields, checks)
    _plain_fields(registry, raw, struck, fields)
    return {"fields": fields, "checks": checks}
