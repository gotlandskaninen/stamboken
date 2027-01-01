"""
The reconciliation table (docs/inkorg.md, "Avstämning"): what the handler has typed off a paper certificate, beside
the registry row by row, with the checks in words. It is recomputed as she types and writes nothing.

The proposal (utils/inbox_proposal.py) judges what the model read; this judges only what was typed. A value read but
not typed looks nothing up, since an unconfirmed reading must never pick a parent or a litter: such a row is osäker.
What was read does suggest who a new rabbit's father or mother may be (#874, `suggested`); only a click fills it in.
A typed number is looked up as typed, its letter too, and only within the genebank the letter of the rabbit's own
number names (#600: the rabbit decides the genebank, Jonas 2026-12-17), else the item's. Each row has the registry's
value and a status:

- stammer: what was typed is the registry's value, as saving takes it;
- skiljer: it is not, or a number typed is not in the registry ("finns inte", with the numbers one character off);
- osaker: nothing typed, but the image reading saw something there;
- ingen: the registry has nothing to compare with, or nothing was typed or read.

A stammer or skiljer row also has a `note` in words, since green is not always "equal": a parent typed for a new
rabbit is green when it exists, a certificate number when it is free, and a new rabbit's number when it fits its
litter. A new rabbit's number is never shown bare in `registry`, which would read as a rabbit already there.

A row has `value`, the registry's value in the form's own shape (a rabbit's bare number, female or male), only where
"Samma som Stamboken" (#706) may fill the field with it: what typed back is stammer.

A rabbit or litter is named only to someone who may read it (GET /v2/individual/<number>: its herd's genebank is one
of theirs); any other is "en kanin i en annan genbank", and nothing is compared with it.
"""

import operator
import re
from datetime import date, timedelta
from zoneinfo import ZoneInfo

from utils import wrong_certificate
from utils.data_access import MAX_GESTATION_DAYS, MIN_PARENT_AGE_DAYS, get_audit_genebank_id
from utils.database import (
    OUTSIDE_GENEBANK_HERDS,
    AuditLog,
    Breeding,
    Genebank,
    Herd,
    HerdTracking,
    Individual,
    PendingLitter,
    current_holder_row,
    ht_not_voided,
)
from utils.inbox import (
    DIGITAL_FORMATS,
    InboxError,
    can_handle,
    manages,
    paper_certificate,
    read_again,
    transcription_now,
    wrong_before,
)
from utils.inbox_proposal import (
    _PARENTS,
    _SEXES,
    DERIVED,
    DEVIATES,
    MAX_LISTED,
    READ,
    _as_written,
    _check,
    _count,
    _date,
    _elsewhere,
    _entry,
    _genebank_of_letter,
    _name_agrees,
    _number_against_litter,
    _number_text,
    _one_off,
    _Registry,
    _sex,
    _swapped,
    _text,
    _words,
    add_litter_facts,
    as_registered,
    litter_facts,
    number_key,
)
from utils.inbox_proposal import UNSURE as UNSURE_SOURCE
from utils.individual_commands import roles_for, state_for
from utils.individual_number_v2 import (
    PAPER_NUMBER_REQUIRED,
    digital_holder,
    has_certificate,
    parse_number,
)
from utils.individual_policy import allowed

MATCH, DIFFERS, UNSURE, NOTHING = "stammer", "skiljer", "osaker", "ingen"
# A row's `note`: what its status was checked against, for the status column (Jonas 2026-11-30: "stämmer med vad
# då?"). A green row is equal to the registry's value, or a number that exists, is free or fits its litter.
SAME, OTHER = "stämmer med registret", "skiljer sig från registret"
EXISTS, ABSENT, TAKEN = "finns i registret", "finns inte i registret", "finns redan i registret"
FITS, FITS_NEW, MISFITS = "passar kullen", "passar en ny kull", "passar inte kullen"
FREE, USED = "ledigt", "används redan"
LISTED, UNLISTED, SPELLED = "finns i färglistan", "finns inte i färglistan", "stavas annorlunda i färglistan"
LITTER = "kullen finns i registret"
NOT_FOUND = "finns inte"
HIDDEN = "en kanin i en annan genbank"
ELSEWHERE = "hör till en annan genbank"  # a number with the other genebank's letter: never searched, never "finns inte"
MISSING = "intyg saknas"
VOIDED = "makulerat i Stamboken"
# A paper certificate's number: in the registry 1–6 digits, a few with letters after (prod 2026-12-17). A date read
# into the box is not one (#600); a rabbit's own stored number of another form still matches.
CERTIFICATE_NUMBER = re.compile(r"[0-9]{1,7}[A-Za-zÅÄÖåäö]{0,3}")
NOT_A_CERTIFICATE = "Ser inte ut som ett intygsnummer."
# What the old registry stored where a rabbit has no certificate (prod 2026-12-17): shown as none (Jonas 2026-12-17).
PLACEHOLDER = re.compile(r"(?:SAKNAS|FOUNDER)\b.*|F", re.IGNORECASE)
DIGITAL = "digitalt intyg"
# A photo of a printed digital certificate: its number is a digital one, never a paper certificate (Jonas 2026-12-06).
DIGITAL_PHOTO = "Ett foto av ett digitalt intyg sparas inte som pappersintyg: avfärda dokumentet."
NOT_SEARCHED = (
    "Posten har ingen genbank, och individnumret pekar inte ut en genbank du arbetar i. Inget jämförs med registret."
)
ONE_OFF = "Troligen ett skrivfel. Numret är ett tecken från det i Stamboken."
MAX_ADVISED = 3  # rabbits a row's advice names (#869)
MAX_TYPED = 100  # characters of a typed value looked at; every field of the form is shorter
# The rows in the table's order; a paper certificate on a rabbit in Stamboken also has "individual", first.
ROWS = (
    "paper_number",
    "paper_certificate",
    "name",
    "sex",
    "birth_date",
    "color",
    "color_note",
    "eye_color",
    "claw_color",
    "belly_color",
    "litter_size",
    "litter_size6w",
    "father",
    "farfar",
    "farmor",
    "mother",
    "morfar",
    "mormor",
)
# The rows a handler weighs against the registry (#617): numbers have their own flows. Labels as the table shows them.
DATA_ROWS = tuple(key for key in ROWS if key not in ("paper_number", "paper_certificate"))
COUNTS = ("litter_size", "litter_size6w")
LABELS = {
    "paper_number": "Individnummer",
    "name": "Namn",
    "sex": "Kön",
    "birth_date": "Födelsedatum",
    "color": "Färg",
    "color_note": "Färganteckning",
    "eye_color": "Ögonfärg",
    "claw_color": "Klofärg",
    "belly_color": "Färg på buken",
    "litter_size": "Antal födda",
    "litter_size6w": "Levande efter 6 veckor",
    "father": "Far",
    "farfar": "Farfar",
    "farmor": "Farmor",
    "mother": "Mor",
    "morfar": "Morfar",
    "mormor": "Mormor",
}
# #729: optional free text on a genebank certificate, not read by the interpreter.
PAPER_TEXTS = ("color_note", "eye_color", "claw_color", "belly_color")
EMPTY_HERE = "tomt i Stamboken"
UNTYPED = "skiljer sig enligt tolkningen, skriv av numret"


def added(key, value):
    """#762: a value the save adds, in the same words among the checks and in "När du sparar"."""
    return f"{THE[key].capitalize()} läggs till: {value}."


# The fields the save may write, as a sentence names them.
THE = {
    "name": "namnet",
    "sex": "könet",
    "color": "färgen",
    "color_note": "färganteckningen",
    "eye_color": "ögonfärgen",
    "claw_color": "klofärgen",
    "belly_color": "färgen på buken",
    "rex": "pälsen",
}
_RABBITS = ("individual", "mother", "father", "morfar", "mormor", "farfar", "farmor")
# Each grandparent: the parent it is a parent of, and which of that parent's parents it is.
GRANDPARENTS = {
    "farfar": ("father", "father"),
    "farmor": ("father", "mother"),
    "morfar": ("mother", "father"),
    "mormor": ("mother", "mother"),
}
_LABELS = {
    "mother": "Mor",
    "father": "Far",
    "morfar": "Morfar",
    "mormor": "Mormor",
    "farfar": "Farfar",
    "farmor": "Farmor",
}


def _typed(body, key):
    """A typed value as a string: "" when it is missing, or neither a string nor a whole number."""
    value = body.get(key)
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        return ""
    return str(value).strip()[:MAX_TYPED]


def same_text(a, b):
    """Free text off a paper: capitals and spacing are no difference."""
    return " ".join(a.split()).casefold() == " ".join(b.split()).casefold()


def paper_text(rabbit, key):
    """A rabbit's free text as compared and as sent back: trimmed, "" for none."""
    return (getattr(rabbit, key) or "").strip()


def may_edit(user, rabbit):
    """The rabbit page's command and rule (#368), asked as the write asks it: by herd id, not by herd code."""
    return user.can_edit(rabbit.id) and allowed("EditDescription", roles_for(user, rabbit), state_for(rabbit))


def check_length(key, value):
    """A free text the save would write on the rabbit."""
    if key in PAPER_TEXTS and len(value) > MAX_TYPED:
        raise InboxError(400, f"Skriv {LABELS[key].lower()} med högst {MAX_TYPED} tecken.")


def _number(text):
    """A typed individual number as the registry writes it (G1-2311), its letter as typed; None for another shape."""
    # year, litter and kit in pairs, as parse_number reads them (#927)
    paired = re.sub(r"(?<=[-–\s])(\d{2}) ?(\d{2}) ?0(\d)$", lambda m: f"{m[1]}{int(m[2])}{m[3]}", text.upper())
    match = re.fullmatch(r"([A-Z]+)\s*(\d{1,5})\s*[-–\s]\s*(\d{4,5})", paired)
    return f"{match[1]}{match[2]}-{match[3]}" if match else None


def _typed_sex(text):
    """female or male, typed as the form's value or as the word."""
    return text if text in ("female", "male") else _SEXES.get(text.upper())


def _named(rabbit):
    return f"{rabbit.number} {rabbit.name}" if rabbit.name else rabbit.number


def _fits(role, rabbit):
    """The rabbit may be the mother (or the father): its sex is that or not known."""
    return not rabbit.sex or rabbit.sex in _PARENTS[role][3]


def _litter_of(rabbit):
    return Breeding.get_or_none(Breeding.id == rabbit.breeding_id) if rabbit is not None else None


def _parents(litter):
    return {role: getattr(litter, role) if litter is not None else None for role in ("mother", "father")}


class _View:
    """What `user` may read: a rabbit in a herd of one of their genebanks, a litter born in one (as the 409 names)."""

    def __init__(self, user):
        self.genebanks = set(user.accessible_genebanks)
        self._seen = {}

    def sees(self, rabbit):
        if rabbit.id not in self._seen:  # a rabbit without a current herd (a transfer to none) is no one's
            herd = rabbit.current_herd
            self._seen[rabbit.id] = herd is not None and herd.genebank_id in self.genebanks
        return self._seen[rabbit.id]

    def rabbit(self, rabbit):
        """The rabbit if they may read it, else None."""
        return rabbit if rabbit is not None and self.sees(rabbit) else None

    def litter(self, litter):
        herd = litter.breeding_herd_id if litter is not None else None
        return litter if herd is not None and herd.genebank_id in self.genebanks else None

    def named(self, rabbit):
        return _named(rabbit) if self.sees(rabbit) else HIDDEN

    def number(self, rabbit):
        """A rabbit's number for the user: "okänd" for none, HIDDEN for one they may not read."""
        return "okänd" if rabbit is None else rabbit.number if self.sees(rabbit) else HIDDEN


View = _View  # also for …/provspara, which names a litter's parents by the same rule


def reconcile(item, document, body, user):
    """
    The rows and checks for what was typed (`body`, untrusted: the form's fields as strings or numbers, `mode` and,
    for a paper certificate on a rabbit in Stamboken, `individual`): {"rows": {key: {registry, status, note?,
    existing?, near?, suggested?}}, "checks": [{ok, text}]}. The document's stored proposal says only which rows were
    read. Only what `user` may read is named; the number check names what they would see in the 409 from …/spara.
    """
    body = body if isinstance(body, dict) else {}
    existing = body.get("mode") == "pappersintyg"
    order = ("individual", *ROWS) if existing else ROWS
    typed = {key: _typed(body, key) for key in ("individual", *ROWS)}
    # compared whole, as stored: they are only compared, and a stored text may be longer than what is looked at
    typed.update({key: str(body.get(key) or "").strip() for key in PAPER_TEXTS})
    if not existing:
        typed["individual"] = ""
    numbers = {key: _number(typed[key]) for key in ("paper_number", *_RABBITS)}
    proposal = document.proposal if isinstance(document.proposal, dict) else {}
    fields = proposal.get("fields") if isinstance(proposal.get("fields"), dict) else {}
    read = {key for key, field in fields.items() if isinstance(field, dict) and field.get("read")}
    view = _View(user)

    def empty(key, theirs):
        return {"registry": theirs, "status": UNSURE if key in read else NOTHING}

    # The genebank the letter of the rabbit's number names (#600), searched only when the user works it, not only
    # reads it; else the item's.
    deciding = "individual" if typed["individual"] else "paper_number"
    shown = numbers[deciding] or typed[deciding]
    # Only a number picks a genebank: a name typed there may start with M.
    genebank, named = item.genebank_id, _genebank_of_letter({"genbanksnr": numbers[deciding] or ""})
    if genebank is None and (named is None or not can_handle(user, named)):
        rows = {key: empty(key, None) if not typed[key] else {"registry": None, "status": NOTHING} for key in order}
        return {"rows": rows, "checks": [_check(None, NOT_SEARCHED)]}
    moved = genebank is not None and named not in (None, genebank)
    if moved and (text := not_worked(item, shown, user)):
        # Told only what the letter says, so that a rabbit there and a number no rabbit has are answered alike.
        rows = {key: empty(key, None) if not typed[key] else {"registry": None, "status": NOTHING} for key in order}
        if existing and typed["individual"]:
            rows["individual"] = {"registry": HIDDEN, "status": NOTHING}
        return {"rows": rows, "checks": [_check(False, text)]}
    genebank = named if named is not None else genebank
    registry = _Registry(genebank)
    letters = {n[0] for n in numbers.values() if n}
    elsewhere = {letter for letter in letters if _genebank_of_letter({"genbanksnr": letter}) not in (None, genebank)}
    elsewhere = {key for key in _RABBITS if numbers[key] and numbers[key][0] in elsewhere}
    found = {key: registry.rabbit(numbers[key]) if numbers[key] else None for key in _RABBITS}
    birth = _date(typed["birth_date"]) if typed["birth_date"] else None
    rows, checks = {}, []
    if marked := digital_format(document):
        checks.append(_check(False, marked))
    if moved:
        theirs, ours = _breed(named), _breed(item.genebank_id)
        checks.append(
            _check(False, f"{shown} hör till {theirs}, men ärendet ligger hos {ours}. Flytta det dit vid Genbank.")
        )

    # The registry's side: the rabbit and its litter, or for a new rabbit the parents typed and their litter. Only
    # what the user may read is compared with, so that no status tells them more than a name would.
    rabbit = view.rabbit(found["individual"])
    fit = {role: r if (r := view.rabbit(found[role])) and _fits(role, r) else None for role in ("mother", "father")}
    if existing:
        litter = view.litter(_litter_of(rabbit))
        parents = _parents(litter)
    else:
        parents = {role: found[role] for role in ("mother", "father")}
        litter = None
        if fit["mother"] and fit["father"] and birth:
            same = (Breeding.mother == fit["mother"].id) & (Breeding.father == fit["father"].id)
            litter = view.litter(Breeding.select().where(same & (Breeding.birth_date == birth)).first())
    theirs_of = {role: _parents(view.litter(_litter_of(view.rabbit(parents[role])))) for role in ("mother", "father")}
    grand = {gp: theirs_of[role][which] for gp, (role, which) in GRANDPARENTS.items()}

    def compare(key, theirs, same, match=SAME):
        """A row the registry has `theirs` for (None: nothing to compare with); `match` notes agreeing."""
        if not typed[key]:
            return empty(key, theirs)
        if theirs is None:
            return {"registry": None, "status": NOTHING}
        if same(typed[key], theirs):
            return {"registry": theirs, "status": MATCH, "note": match}
        return {"registry": theirs, "status": DIFFERS, "note": OTHER}

    def valued(row, value):
        """The row with `value` for "Samma som Stamboken" (#706), unless there is none."""
        return row if value is None else {**row, "value": value}

    def linked(row, rabbit):
        """The row with `link`, the number of the rabbit it names, when the user may read it (#268)."""
        if rabbit is not None and not rabbit.voided and view.sees(rabbit):
            row["link"] = rabbit.number
        return row

    def rabbit_row(key, theirs, looked_up=False):
        """
        A number row whose rabbit in the registry is `theirs` (None: nothing to compare with). `looked_up`: `theirs`
        is the rabbit typed, so the row says only whether it is in the registry.
        """
        # none for a grandparent (no field), nor a rabbit looked up, hidden or voided (typed back, it is not found)
        mine = None
        if key not in GRANDPARENTS and not looked_up and theirs is not None and view.sees(theirs):
            mine = None if theirs.voided else theirs.number
        if not typed[key]:
            return valued(linked(empty(key, theirs and view.named(theirs)), theirs), mine)
        if theirs is not None and not view.sees(theirs):
            return {"registry": HIDDEN, "status": NOTHING}
        typed_rabbit = found[key]
        if typed_rabbit is not None and not view.sees(typed_rabbit):
            if theirs is None:
                return {"registry": HIDDEN, "status": NOTHING}
            return valued(linked({"registry": _named(theirs), "status": DIFFERS, "note": OTHER}, theirs), mine)
        other = key in elsewhere  # never looked for in the other genebank: not "finns inte"
        row = {"registry": _named(theirs or typed_rabbit) if theirs or typed_rabbit else None if other else NOT_FOUND}
        if typed_rabbit is None or (theirs is not None and typed_rabbit.id != theirs.id):
            row["status"] = DIFFERS
            row["note"] = ELSEWHERE if other and theirs is None else ABSENT if looked_up or theirs is None else OTHER
        elif theirs is not None:
            row["status"], row["note"] = MATCH, EXISTS if looked_up else SAME
        else:
            row["status"] = NOTHING
        # #829: the same number on both sides, so there is nothing to choose between
        if theirs is not None and theirs.voided and numbers[key] == theirs.number:
            row["note"] = VOIDED
        parts = re.fullmatch(r"[A-Z]+(\d+)-(\d+)", numbers[key] or "")
        near = [r for r in registry.near(parts[1], parts[2]) if view.sees(r)] if typed_rabbit is None and parts else []
        if near:
            row["near"] = [{"number": r.number, "name": r.name, "sex": _sex(r.sex)} for r in near]
        return valued(linked(row, theirs or typed_rabbit), mine)

    paper = numbers["paper_number"] if parse_number(numbers["paper_number"]) else None
    if paper and registry.letter and paper[0] != registry.letter:
        # Which is wrong, the paper or the item's genebank, the handler sees on the photo.
        checks.append(
            _check(
                False,
                f"Individnumret börjar med {paper[0]} på pappret, men genbankens nummer börjar med {registry.letter}.",
            )
        )
    elif paper and paper.split("-")[0] not in registry.herds:
        checks.append(_check(False, f"Besättningen {paper.split('-')[0]} finns inte i Stamboken."))
    if paper and birth and paper.split("-")[1][:2] != f"{birth:%y}":
        text = "Årssiffrorna i individnumret stämmer inte med födelsedatumet."
        checks.append({**_check(False, text), "about": ["birth_date"]})

    if existing:
        if found["individual"] is not None and rabbit is None:
            checks.append(_check(False, f"{numbers['individual']} är {HIDDEN}."))
        elif rabbit is not None:
            checks.append(_check(None, f"{rabbit.number} finns i Stamboken."))
            if (
                rabbit.digital_certificate is not None
                and not marked
                and digital_holder(typed["paper_certificate"]) is None
            ):
                # AssignPaperCertificate: a paper number replaces it (IR-20)
                checks.append(
                    _check(False, f"{rabbit.number} har digitalt intyg. Sparar du pappersintyget ersätts det digitala.")
                )
        elif typed["individual"]:
            checks.append(_check(False, f"{numbers['individual'] or typed['individual']} finns inte i Stamboken."))
        else:
            checks.append(_check(None, "Skriv kaninens nummer i Stamboken för att jämföra."))
        rows["individual"] = rabbit_row("individual", found["individual"], looked_up=True)
        number = rabbit and rabbit.number
        rows["paper_number"] = valued(compare("paper_number", number, lambda _, theirs: paper == theirs), number)
        for role in ("mother", "father"):
            rows[role] = rabbit_row(role, parents[role])
    else:
        problems = []
        for role in ("father", "mother"):
            label, typed_rabbit = _LABELS[role], found[role]
            rows[role] = rabbit_row(role, typed_rabbit, looked_up=True)
            if not typed[role]:
                problems.append(f"{label} saknas.")
            elif role in elsewhere:
                problems.append(f"{label} {numbers[role]} {ELSEWHERE}.")
            elif typed_rabbit is None:
                problems.append(f"{label} {numbers[role] or typed[role]} finns inte i Stamboken.")
            elif not view.sees(typed_rabbit):
                problems.append(f"{label} {numbers[role]} är {HIDDEN}.")
            elif not fit[role]:
                sex = "en hona" if typed_rabbit.sex == "female" else "en hane"
                problems.append(f"{label} {typed_rabbit.number} är {sex} i Stamboken.")
                word = "hona" if typed_rabbit.sex == "female" else "hane"
                rows[role] = {
                    "registry": f"{_named(typed_rabbit)} ({word})",
                    "status": DIFFERS,
                    "note": f"är en {word} i registret",
                    "link": typed_rabbit.number,
                }
        checks.extend(_check(False, text) for text in problems)
        if not problems:
            checks.append(_check(True, "Mor och far finns i Stamboken."))
    stated = None
    for gp in GRANDPARENTS:
        rows[gp] = rabbit_row(gp, grand[gp])
        if grand[gp] is None or not view.sees(grand[gp]):  # one hidden is answered as one that is not there
            continue
        # #809: known to differ from this very rabbit, and nothing in the box: read but not a number, or emptied. Köpt
        # kanin has no box to type it in.
        if not typed[gp] and not body.get("buying"):
            stated = stated or (document.proposal, transcription_now(document))  # as the page has them
            if _known_to_differ(stated, gp, grand[gp], item.genebank_id, not existing):
                rows[gp].update(status=DIFFERS, note=UNTYPED)
        if not existing:
            rows[gp]["known"] = True
    for gp in GRANDPARENTS:
        # The mother's or father's number in a grandparent box that disagrees: a misread or shifted box. One that
        # agrees is a mating of close kin (morfar the father).
        same = next((p for p in ("mother", "father") if numbers[gp] and numbers[gp] == numbers[p]), None)
        if same and rows[gp]["status"] != MATCH:
            checks.append(_check(False, f"{_LABELS[gp]} har samma nummer som {_LABELS[same].lower()}."))
    # The rabbit's birth: as typed, else (a rabbit in Stamboken) its litter's.
    born = birth or (litter.birth_date if litter is not None else None)
    if litter is not None:
        breeder = litter.breeding_herd_id
    else:
        breeder = paper and Herd.get_or_none((Herd.herd == paper.split("-")[0]) & (Herd.genebank == genebank))
    if not existing:
        photo = document.interpretation if document.interpretation_status == "klar" else None
        readings = [_as_read(registry, raw) for raw in (photo, document.transcription)]
        for role in ("father", "mother"):
            said = _said(role, typed, numbers, readings, elsewhere)
            if suggested := _suggest(registry, view, role, said, born, breeder):
                for likely in suggested["rabbits"]:
                    likely["asks"] = _read_as_another(registry, document, role, likely["number"])
                rows[role]["suggested"] = suggested
                rows[role].pop("near", None)  # by the number alone
            if numbers[role] and (asks := _read_as_another(registry, document, role, numbers[role])):
                rows[role]["asks"] = asks
    for role in ("father", "mother"):
        if rows[role]["status"] == MATCH:  # the grandparent rows were compared through this parent
            others = _Others(registry, view, role, parents[role], numbers, found, born, breeder, rows)
            _advise(view, others, typed, numbers, found, grand, rows)
            checks.extend(_why_grandparents(view, user, others, typed, numbers, found, grand, rows))

    if not existing:
        rows["paper_number"] = _new_number(registry, view, typed, paper, fit, litter, birth, empty, checks, user)
        if litter is None:
            checks.extend(_litters(view, fit))
        mother, father = fit["mother"], fit["father"]
        unconfirmed = typed["paper_number"] and rows["paper_number"]["status"] != MATCH
        if mother and father and birth and (litter is None or unconfirmed):
            number = _as_written(typed["paper_number"], paper) or None
            facts = litter_facts("Intyget säger", mother, father, birth, number, view.genebanks)
            add_litter_facts(checks, facts)
    saved_on = rabbit if existing and not body.get("buying") else None
    other = wrong_certificate.other_paper(document, saved_on, typed["paper_certificate"]) if saved_on else None
    rows["paper_certificate"] = _certificate(view, typed, rabbit, empty, checks, marked, other)

    theirs = (rabbit.name or None) if rabbit else None
    rows["name"] = valued(compare("name", theirs, lambda a, b: a.casefold() == b.casefold()), theirs)
    if existing and rabbit:  # #701: the rabbit page's rule for Namn (#368); the save asks again
        rows["name"]["may_change"] = may_edit(user, rabbit)
        rows["name"]["rabbit"] = rabbit.id  # a renumbering meanwhile must not move the choice to another rabbit
    theirs = _sex(rabbit.sex) if rabbit else None
    rows["sex"] = valued(compare("sex", theirs, lambda text, theirs: _typed_sex(text) == theirs), theirs)
    born = litter.birth_date.isoformat() if litter and litter.birth_date else None
    # A new rabbit's litter is found by its parents and this date: that it is found is what agrees.
    rows["birth_date"] = valued(
        compare(
            "birth_date",
            born,
            lambda text, theirs: (d := _date(text)) and d.isoformat() == theirs,
            SAME if existing else LITTER,
        ),
        born,
    )
    # A colour only as it is spelled in the genebank's list: registration looks it up as typed.
    if existing:
        theirs = rabbit.color.name if rabbit and rabbit.color_id else None
        rows["color"] = valued(compare("color", theirs, operator.eq), theirs)
    elif typed["color"]:
        listed = next((c for c in registry.colors if c.casefold() == typed["color"].casefold()), None)
        if listed == typed["color"]:
            rows["color"] = {"registry": listed, "status": MATCH, "note": LISTED}
        else:
            rows["color"] = {
                "registry": listed or NOT_FOUND,
                "status": DIFFERS,
                "note": SPELLED if listed else UNLISTED,
            }
    else:
        rows["color"] = empty("color", None)
    for key in PAPER_TEXTS:
        theirs = (paper_text(rabbit, key) or None) if rabbit else None
        rows[key] = valued(compare(key, theirs, same_text), theirs)
        if existing and rabbit:  # the rabbit page's rule, as for the name; the save asks again
            may = may_edit(user, rabbit)
            rows[key].update(may_change=may, rabbit=rabbit.id)
            if typed[key] and theirs is None:
                rows[key]["note"] = EMPTY_HERE if may else f"{EMPTY_HERE}, och du får inte ändra"
                if may and not marked:  # a marked digital certificate is refused whole
                    checks.append({**_check(True, added(key, typed[key])), "adds": True})
    counted = litter
    if not existing and litter is None and fit["mother"] and fit["father"] and birth:
        # reported, but not a litter yet: the registration makes it one, with these counts
        same = (PendingLitter.mother == fit["mother"].id) & (PendingLitter.father == fit["father"].id)
        waiting = PendingLitter.get_or_none(same & (PendingLitter.birth_date == birth))
        counted = waiting if waiting is not None and waiting.herd.genebank_id in view.genebanks else None
    for key in COUNTS:
        theirs = getattr(counted, key) if counted else None
        if key == "litter_size6w" and litter and litter.litter_size6w_preliminary:
            theirs = None  # a copy of the count born, not confirmed: nothing to compare with (as in the proposal)
        rows[key] = valued(compare(key, theirs, lambda text, theirs: _count(text) == theirs), theirs)

    if tip := _year_tip(paper or numbers["individual"], birth, litter if existing else None):
        rows["birth_date"]["tip"] = tip
    # #869: a row the handler says was misread has Stamboken's value on the paper: the advice on the others, and the
    # checks, are what they would be with that value typed. The rows stay compared with what is typed.
    values = {key: row.get("value") for key, row in rows.items()}
    values |= {gp: grand[gp].number for gp in GRANDPARENTS if grand[gp] is not None and view.sees(grand[gp])}
    misread = {
        key: values[key]
        for key in str(body.get("misread") or "").split(",")
        if key in rows and rows[key]["status"] == DIFFERS and values.get(key) is not None
    }
    if misread:
        read_right = reconcile(item, document, {**body, **misread, "misread": ""}, user)
        checks = read_right["checks"]
        for gp in GRANDPARENTS:
            rows[gp].pop("advice", None)
            if advice := read_right["rows"][gp].get("advice"):
                rows[gp]["advice"] = advice
        for role in ("father", "mother"):
            rows[role].pop("suggested", None)
            if suggested := read_right["rows"][role].get("suggested"):
                rows[role]["suggested"] = suggested
    answer = {"rows": {key: rows[key] for key in order}, "checks": checks}
    # whom the letter goes to: a bought rabbit's seller, who has it; else its breeder, who corrects the paper (#870)
    herd = (rabbit.current_herd if body.get("buying") else rabbit.origin_herd) if existing and rabbit else None
    if herd and herd.herd not in OUTSIDE_GENEBANK_HERDS and can_handle(user, herd.genebank_id):  # a herd …/fraga takes
        answer["holder"] = herd.herd
    if existing and rabbit and not body.get("buying") and rabbit.current_herd != rabbit.origin_herd:
        answer["sold"] = True  # #879: the letters are to two, and written once it is saved
    if existing and rabbit and (before := wrong_before(rabbit)):  # the form asks about these as they were read (#870)
        answer["wrong_before"] = sorted(before)
    return answer


def _known_to_differ(proposals, gp, registered, genebank, new):
    """
    Whether the photo's or the sender's proposal says the paper has another grandparent than `registered`. The whole
    branch is avviker when one box differs: a box read as the registry has it, or not read at all, does not. For a
    `new` rabbit a number one character off (härlett) differs too: its paper may be what is wrong (#832).
    """
    # osäker with a registry number: a differing branch of a parent one character off, stored before #856
    theirs = {DEVIATES: "registry", UNSURE_SOURCE: "registry", **({DERIVED: "value"} if new else {})}
    for proposal in proposals:
        fields = proposal.get("fields") if isinstance(proposal, dict) else None
        field = fields.get(gp) if isinstance(fields, dict) else None
        if (
            isinstance(field, dict)
            and field.get("source") in theirs
            and field.get("read")
            and field.get(theirs[field["source"]]) == registered.number
            and number_key(field.get("number") or field["read"], genebank) != number_key(registered.number, genebank)
        ):
            return True
    return False


def _year_tip(number, birth, litter):
    """
    #763: the birth year the number carries, when the typed date says another; only when the number surely carries
    one: two year digits, a litter number and a position, as registration writes it, not after this year, and not
    against the year of the rabbit's litter in Stamboken (a number kept through a move or an old one).
    """
    parts = parse_number(number)
    if not parts or not birth or parts[1] == f"{birth:%y}" or int(parts[1]) > date.today().year % 100:
        return None
    if litter is not None and litter.birth_date and f"{litter.birth_date:%y}" != parts[1]:
        return None
    return f"Numret börjar med {parts[1]}, så kaninen är född 20{parts[1]}."


def paper_wrong(compared, wrong, kept, body_kept):
    """
    #763: the rows the handler says the paper has wrong, with what it says, for the event: {row: typed}. `wrong` is
    a list of rows among `body_kept` (registry_kept); one that no longer differs (not in `kept`) is left out.
    """
    if wrong is None:
        return {}
    if wrong and compared is None:  # an older body has neither: an answer is never dropped unheard (#832)
        raise InboxError(400, "paper_wrong kräver compared.")
    rows = body_kept if isinstance(body_kept, dict) else {}
    if not isinstance(wrong, list) or not all(isinstance(k, str) and k in rows for k in wrong):
        raise InboxError(400, "paper_wrong ska vara rader som står i registry_kept.")
    # also one that no longer differs: emptied or left out, no one can tell whether it does (#832)
    if empty := [k for k in DATA_ROWS if k in wrong and not str((compared or {}).get(k, "")).strip()]:
        raise InboxError(400, f"Skriv vad som står på intyget för {_names(empty)}, eller välj ett annat svar.")
    return {k: str((compared or {}).get(k, "")).strip()[:MAX_TYPED] for k in kept if k in wrong}


def parents_wrong(item, document, registered, said, number):
    """
    #874: {"father" and "mother": the number on the paper} where the handler says the paper is wrong. A new rabbit
    (`number`) `registered` with another father or mother than the number read needs an answer in `said`
    (parents_read), {role: {"read": the number it is about, "answer": "misread" or "wrong"}}: taken for granted neither
    when it is left out (409) nor when something else has been read since. "wrong" stands when the photo was read
    again and now says nothing else: the handler has seen the paper.
    """
    said = {} if said is None else said
    if not isinstance(said, dict) or not all(
        role in ("father", "mother") and isinstance(a, dict) and a.get("answer") in ("misread", "wrong")
        for role, a in said.items()
    ):
        raise InboxError(400, 'parents_read är {"father": {"read": numret, "answer": "misread" eller "wrong"}}.')
    # what it says now is not known yet; where nothing was read before, there is no answer to wait for
    if document.interpretation is not None and read_again(document):
        raise InboxError(409, "Fotot tolkas om. Vänta tills det är klart och ladda om sidan.")
    # the genebank …/avstamning compared in, or a number read without its letter is not the one answered about
    letter = {"genbanksnr": _number(number) or "" if isinstance(number, str) else ""}
    registry, wrong = _Registry(_genebank_of_letter(letter) or item.genebank_id), {}
    for role in ("father", "mother"):
        asks = _read_as_another(registry, document, role, registered.get(role))
        if role in said:
            read = said[role].get("read")
            numbers = [a["number"] for a in asks]
            if said[role]["answer"] == "misread":  # about the photo's, when it has one: what the handler was shown
                known = read in numbers[:1]
            else:
                known = read in numbers or (
                    not asks
                    and isinstance(read, str)
                    and _number(read)
                    and _another(registry, read, registered.get(role))
                )
            if not known:
                text = f"Det som lästes som {LABELS[role].lower()} har ändrats sedan du valde. Ladda om sidan."
                raise InboxError(409, text)
            if said[role]["answer"] == "wrong":
                wrong[role] = read
        elif asks:
            by = {"photo": "Bildtolkningen läste", "sender": "Insändaren skrev"}[asks[0]["from"]]
            text = (
                f"{by} {LABELS[role].lower()} som {asks[0]['number']}. Välj om det är fel läst eller om intyget är fel."
            )
            raise InboxError(409, text)
    return wrong


def number_wrong(body):
    """
    #787: {"paper_number": the paper's} when the handler takes Stamboken's number over it (resolution), which says that
    the paper is wrong. Not when that is the paper's own, where only the rabbit or the litter was asked about.
    """
    resolution, paper = body.get("resolution"), body.get("paper_number")
    chosen = resolution.get("expected_number") if isinstance(resolution, dict) else None
    if not isinstance(chosen, str) or not isinstance(paper, str) or as_registered(paper) in (None, chosen):
        return {}
    return {"paper_number": paper.strip().upper()[:MAX_TYPED]}


def held_back(body):
    """
    #870: the numbers on a certificate saved as wrong, for the event: its own, which the rabbit does not get, and those
    of the parents and grandparents it was compared with, also where they agreed.
    """
    typed = {**(body.get("compared") or {}), "paper_certificate": body.get("paper_certificate")}
    keys = ("paper_certificate", *(key for key in _RABBITS if key != "individual"))
    return {k: typed[k].strip()[:MAX_TYPED] for k in keys if isinstance(typed.get(k), str) and typed[k].strip()}


def require_compared(item, document, before, compared, number, user):
    """
    #870: while the rabbit's certificate is wrong, the rows `before` that it was wrong on are each compared in
    the next save, the same certificate's or another's. A row nothing can be said of is not one that agrees.
    """
    typed = compared if isinstance(compared, dict) else {}
    if missing := [key for key in DATA_ROWS if key in before and not str(typed.get(key) or "").strip()]:
        raise InboxError(400, f"Skriv vad som står på intyget för {_names(missing)}. Det var fel på det förra intyget.")
    rows = _data_rows(item, document, typed, number, user)
    if unknown := [k for k in DATA_ROWS if k in before and rows[k].get("status") not in (MATCH, DIFFERS)]:
        raise InboxError(
            409,
            f"{_names(unknown)} var fel på intyget, och går inte att jämföra med Stamboken nu. Uppgiften ska "
            "finnas på kaninen först. Lämna ärendet till genbanksansvarig.",
        )


def _new_number(registry, view, typed, paper, fit, litter, birth, empty, checks, user):
    """A new rabbit's number: the one Stamboken would give it in its litter (number_check, as for a reading)."""
    if not typed["paper_number"]:
        return empty("paper_number", None)
    if paper is None:
        checks.append(_check(False, PAPER_NUMBER_REQUIRED))
        return {"registry": None, "status": NOTHING}
    own = as_registered(paper)
    held = registry.holder(paper)  # in any spelling, as the proposal and the save look it up
    exact = registry.rabbit(paper)
    taken = exact or (registry.rabbit(held[0]) if held else None)
    if held and taken is None:  # one they may not see: no number is offered for it either
        return {"registry": None, "status": DIFFERS, "note": TAKEN}
    if taken is not None:
        if exact is not None:
            checks.append(_check(False, f"{paper} finns redan i Stamboken. Välj Pappersintyg på en kanin som finns."))
        else:  # saving a paper certificate takes the number only as written: no switch to offer
            checks.append(
                _check(False, f"{taken.number} finns redan i Stamboken, men pappret skriver {paper}. Jämför med fotot.")
            )
        row = {"registry": f"finns redan: {view.named(taken)}", "status": DIFFERS, "note": TAKEN}
        if exact is not None and view.sees(exact):  # saving a paper certificate takes only the number as written
            row["existing"] = exact.number  # the client offers to switch to it
        return row
    if not (fit["mother"] and fit["father"] and birth):
        checks.append(_check(None, "Individnumret går inte att pröva mot kullen utan mor, far och födelsedatum."))
        return {"registry": None, "status": NOTHING}
    scratch = {}
    alive = _count(typed["litter_size6w"]) if typed["litter_size6w"] else None
    full, offered = _number_against_litter(
        registry, paper, False, typed["paper_number"], litter, fit, birth, scratch, checks, user, alive
    )
    # The rabbit is not in the registry yet: never a bare number here, which would read as a rabbit that is.
    field, given = scratch["paper_number"], scratch["paper_number"].get("registry")
    if full:
        return {"registry": None, "status": DIFFERS, "note": "kvoten är fylld"}
    if field["source"] == DEVIATES and _voided_here(registry, paper, own):
        # No live rabbit here has it (taken above), but a voided one had it: a retired number is never reissued.
        theirs = f"Stamboken ger {given}" if given and given != own else USED
        return {"registry": theirs, "status": DIFFERS, "note": "numret är redan använt"}
    if field["source"] == DEVIATES:
        row = {"registry": given and f"Stamboken ger {given}", "status": DIFFERS, "note": MISFITS}
        # #787: answered on its row; `typed`, for the check writes G1-25021 as G1-2521
        return {**row, "conflict": offered, "typed": typed["paper_number"]} if offered else row
    if field["source"] == READ:  # the litter gives the paper's number: one in Stamboken they may see, or a new one
        return {"registry": f"Stamboken ger {own}", "status": MATCH, "note": FITS if litter else FITS_NEW}
    return {"registry": None, "status": NOTHING}  # the litter gives no number to compare with


def _seen(view, rabbit):
    return view.sees(rabbit) and view.litter(rabbit.breeding) is not None


class _Parent:
    """
    Who could be the `role`, father or mother, of the rabbit born `birth`: of an age and alive as registration asks
    (data_access). A buck may be borrowed, so his herd only decides the order; a doe stood in the herd of the
    `breeder`.
    """

    def __init__(self, role, birth, breeder):
        self.role, self.birth, self.breeder = role, birth, breeder
        self.keys = [gp for gp, (r, _) in GRANDPARENTS.items() if r == role]
        self._own = {}

    def could_be(self, other):
        """Whether it could be; None when Stamboken knows too little to tell."""
        fits = self._fits(other)
        if self.role == "mother" and fits is not False:
            stood = self.own(other)
            return fits if stood else stood
        return fits

    def _fits(self, other):
        """By its sex, its age and whether it lived: as could_be."""
        born, father = other.breeding and other.breeding.birth_date, self.role == "father"
        if other.sex and other.sex not in _PARENTS[self.role][3]:
            return False
        if born and (self.birth - born).days < MIN_PARENT_AGE_DAYS:
            return False
        mating = self.birth - timedelta(days=MAX_GESTATION_DAYS)
        if other.death_date and other.death_date < (mating if father else self.birth):
            return False
        if other.castration_date and other.castration_date < mating:
            return False
        some_day = other.death_date is None and (other.death_note or other.butchered)
        some_day = some_day or (other.castration_date is None and other.sex == "eunuch")
        return None if not other.sex or not born or some_day else True

    def own(self, other):
        """Whether it stood in the breeder's herd some day from the earliest mating to the birth; None: not known."""
        if not self.breeder:
            return False
        if other.id not in self._own:
            self._own[other.id] = self._stood(other)
        return self._own[other.id]

    def _stood(self, other):
        mating = self.birth - timedelta(days=MAX_GESTATION_DAYS)
        first = current_holder_row(other.id, as_of=mating)
        since = HerdTracking.select(HerdTracking.herd).where(
            HerdTracking.individual == other.id,
            HerdTracking.herd_tracking_date > mating,
            HerdTracking.herd_tracking_date <= self.birth,
            ht_not_voided(),
        )
        herds = {first.herd_id if first else other.origin_herd_id, *(row.herd_id for row in since)}
        return True if self.breeder.id in herds else None if None in herds else False


class _Others(_Parent):
    """
    #869: the rabbits other than `parent` that the paper's two grandparents are the parents of, and that could be that
    parent. `named` are those the user may read, the breeder's own first; `hidden` counts the rest. `unsure` are those
    Stamboken knows too little of. `why`: why there was nothing to search with, or None.
    """

    def __init__(self, registry, view, role, parent, numbers, found, birth, breeder, rows):
        super().__init__(role, birth, breeder)
        self.parent = parent
        self.named, self.hidden, self.unsure = [], 0, []
        # {box: the parent whose number it has}, where it differs: a misread box, and a search with it would find the
        # rabbit's own siblings. One that agrees is a mating of close kin.
        self.shifted = {
            gp: p
            for gp in self.keys
            for p in ("mother", "father")
            if numbers[gp] and numbers[gp] == numbers[p] and rows[gp]["status"] != MATCH
        }
        self.why = None
        if self.shifted:
            return
        if birth is None:
            self.why = "Kaninens födelsedatum saknas."
        elif role == "mother" and not breeder:
            self.why = "Kaninens besättning är inte känd."
        if self.why or not all(view.rabbit(found[gp]) for gp in self.keys):
            return
        litters = Breeding.select(Breeding.id).where(
            (Breeding.father == found[self.keys[0]].id) & (Breeding.mother == found[self.keys[1]].id)
        )
        for other in registry._rabbits(Individual.breeding.in_(litters) & (Individual.id != parent.id)):
            fits = self.could_be(other)
            if fits is False:
                continue
            seen = _seen(view, other)
            if fits is None:
                self.unsure.append(other if seen else None)
            elif seen:
                self.named.append(other)
            else:
                self.hidden += 1
        self.named.sort(key=lambda r: (not self.own(r), not self.near(r), r.number))

    def near(self, other):
        """The parent's number is one character from its: that number may be what is miswritten."""
        return _one_off(other.number, self.parent.number)


def _as_read(registry, raw):
    """
    A certificate as read (the interpreter's answer or the sender's transcription, untrusted): {box: number} with the
    form's keys, and {"father_name", "mother_name"}. Without what is struck through or says nothing, and a box whose
    number has the other genebank's letter.
    """
    raw = raw if isinstance(raw, dict) else {}
    struck = raw.get("overstruket") if isinstance(raw.get("overstruket"), list) else []
    found = {}
    for key, box in (("far", "father"), ("mor", "mother"), *((gp, gp) for gp in GRANDPARENTS)):
        entry = _entry(raw, key)
        if key in struck or _elsewhere(_number_text(entry), registry.letter):
            continue
        name = _text(entry.get("namn"))
        if set(_words(name)) - {"OKAND", "OKANT", "SAKNAS"}:
            found[f"{box}_name"] = name
        if parsed := registry.parse(entry):
            found[box] = f"{registry.letter}{parsed[0]}-{parsed[1]}"
    return found


def _another(registry, read, number):
    """`read` is not `number`, the letter aside: one misread as the other genebank's has the same digits."""
    registered = as_registered(str(number or "").strip().upper())
    return number_key(read, registry.genebank_id)[1:] != number_key(registered, registry.genebank_id)[1:]


def _read_as_another(registry, document, role, number):
    """
    #874: [{"number", "from"}] of those read as the `role`'s that are not `number`, as it is written anywhere: the
    photo's first, then what the sender wrote. [] where the photo, or the sender when nothing was read off it, has it.
    """
    key, found = {"father": "far", "mother": "mor"}[role], []
    for source, raw in (("photo", document.interpretation), ("sender", document.transcription)):
        raw = raw if isinstance(raw, dict) else {}
        entry, struck = _entry(raw, key), raw.get("overstruket")
        if isinstance(struck, list) and key in struck:
            continue
        if parsed := registry.parse(entry):
            letter = re.match(r"\s*([A-Za-z]?)", _number_text(entry))[1].upper() or registry.letter
            found.append({"number": as_registered(f"{letter}{parsed[0]}-{parsed[1]}"), "from": source})
        elif (outside := _number(_number_text(entry))) and re.match(r"[GM]X\d", outside):
            found.append({"number": outside, "from": source})  # GX1, MX1: herds the parser does not read

    def another(read):
        return _another(registry, read["number"], number)

    if not found or not another(found[0]):
        return []
    if found[0]["number"] == found[-1]["number"]:  # both say the same: the photo's
        return found[:1]
    return [read for read in found if another(read)]


def _said(role, typed, numbers, readings, elsewhere=()):
    """
    What the paper says of the `role`, for _suggest: {"names", role: numbers, and each grandparent: numbers}. The
    sender and the image reading both count, each box until the form has a number in it. A grandparent with the
    father's or the mother's own number is a misread box, which would find the rabbit's siblings. Nothing of a number
    in `elsewhere`, the other genebank's, nor of the name beside it.
    """
    said = {"names": [r[f"{role}_name"] for r in readings if f"{role}_name" in r and role not in elsewhere]}

    def of(key):
        if typed[key]:
            return {numbers[key]} - {None} if key not in elsewhere else set()
        return {r[key] for r in readings if key in r}

    parents = of("father") | of("mother")
    return {**said, role: of(role), **{gp: of(gp) - parents for gp, (r, _) in GRANDPARENTS.items() if r == role}}


def _suggest(registry, view, role, said, birth, breeder):
    """
    #874: who the father or mother on the paper may be, {"rabbits": [{"number", "text"}], "more"}, or None: of those
    that could be it (_Parent), the ones most of the paper agrees on. Its two parents or its name must agree, the name
    only with a number close to the one on the paper: a number alone picks the brother or another buck of the herd.
    One that the paper's name or a grandparent speaks against is left out. Where the sender and the photo differ,
    neither is taken as right. None when the number there may be right: a rabbit no grandparent speaks against has it,
    unless only the other has the name. `more` counts those as likely that are not named: past MAX_ADVISED, not for the
    user to see, or not known enough of.
    """
    who = _Parent(role, birth, breeder)
    if birth is None or (role == "mother" and not breeder):
        return None
    known = {gp: [r.id for r in registry._rabbits(Individual.number.in_(said[gp])) if view.sees(r)] for gp in who.keys}
    both = Breeding.father.in_(known[who.keys[0]]) & Breeding.mother.in_(known[who.keys[1]])
    found = list(registry._rabbits(Individual.breeding.in_(Breeding.select(Breeding.id).where(both))))
    there = {r.id: r for r in registry._rabbits(Individual.number.in_(said[role]))}
    if said["names"]:
        found += [r for number in said[role] for r in registry.close(number)]
    scored, standing = {}, []
    for rabbit in ({r.id: r for r in found} | there).values():
        names = [_name_agrees(name, rabbit.name or "") for name in said["names"]]
        named = bool(names) and all(names)
        if False in names and rabbit.id not in there:
            continue
        parents = _parents(view.litter(rabbit.breeding))
        theirs = {gp: view.rabbit(parents[GRANDPARENTS[gp][1]]) for gp in who.keys}
        agree = [gp for gp in who.keys if theirs[gp] and said[gp] == {theirs[gp].number}]
        against = any(theirs[gp] and not _close(theirs[gp].number, {number}) for gp in who.keys for number in said[gp])
        if against or (fits := who.could_be(rabbit)) is False:
            continue
        # with two boxes to misread before his own, his number is the likelier one to be wrong
        if rabbit.id in there and not (agree == [] and all(theirs[gp] and said[gp] for gp in who.keys)):
            standing.append(named)
        if False not in names and (len(agree) == 2 or named):
            scored[rabbit] = (len(agree) == 2) + named, agree, named, fits and _seen(view, rabbit)
    best = max((score for score, *_ in scored.values()), default=0)
    likely = [r for r in scored if scored[r][0] == best]
    top = [r for r in likely if scored[r][3]]
    if not top or any(r.id in there for r in likely) or any(standing) or (standing and not scored[top[0]][2]):
        return None
    top.sort(key=lambda r: (not _close(r.number, said[role]), not who.own(r), r.number))
    rabbits = []
    for rabbit in top[:MAX_ADVISED]:
        _, agree, named, _ = scored[rabbit]
        words = [*(_LABELS[gp] for gp in agree), *(["namnet"] if named else [])]
        words = [words[0].capitalize(), *(word.lower() for word in words[1:])]
        how = "Troligen" if named and len(likely) == 1 else "Kan vara"
        own = " (uppfödarens besättning)" if role == "father" and who.own(rabbit) else ""
        text = f"{how} {_named(rabbit)}{own}. "
        text += " och ".join(filter(None, (", ".join(words[:-1]), words[-1]))) + " stämmer."
        if any(_one_off(rabbit.number, number) for number in said[role]):
            text += " Ett tecken i numret skiljer."
        elif _close(rabbit.number, said[role]):
            text += " Två siffror i numret har bytt plats."
        rabbits.append({"number": rabbit.number, "text": text})
    return {"rabbits": rabbits, "more": len(likely) - len(rabbits)}


def _close(number, others):
    return any(_one_off(number, other) or _swapped(number, other) for other in others)


def _advise(view, others, typed, numbers, found, grand, rows):
    """
    #869: `advice` on each grandparent's row that differs, {"kind", "text"}: "skrivfel" when no other rabbit could be
    the parent, "foralder" when one could, "oklart" when Stamboken cannot tell. Advice only: nothing is chosen by it.
    `same_as` (#880): the box the slip was copied from, "morfar", which the letter to the breeder says too.
    """
    label = "far" if others.role == "father" else "mor"
    for gp in others.keys:
        theirs, number = view.rabbit(grand[gp]), numbers[gp]
        if rows[gp]["status"] != DIFFERS or theirs is None or number == theirs.number:
            continue
        slip = bool(number) and not theirs.voided and _one_off(number, theirs.number)
        same = [k for k in ("father", "mother", *GRANDPARENTS) if number and k != gp and numbers[k] == number]
        copied = next((k for k in same if rows[k]["status"] == MATCH), None)
        if slip and not view.rabbit(found[gp]):  # no rabbit has it, so no search could find its child
            kind, text = "skrivfel", ONE_OFF
        elif others.named or others.hidden:
            kind, text = "foralder", f"Kan vara fel {label}. {_who_fits(others)}"
        elif why := _cannot_tell(view, others, gp, copied, typed, numbers, found, grand, rows):
            also = f" {number} står också som {_LABELS[same[0]].lower()}." if same and gp not in others.shifted else ""
            kind, text = "oklart", f"Det går inte att avgöra om det är ett skrivfel eller fel {label}. {why}{also}"
        elif copied:
            box, other = _LABELS[gp], _LABELS[copied].lower()
            text = f"Samma kanin står som {box.lower()} och {other}. {box} är troligen avskriven från fel ruta."
            rows[gp]["advice"] = {"kind": "skrivfel", "text": text, "same_as": other}
            continue
        elif slip:
            kind, text = "skrivfel", ONE_OFF
        else:
            where = "hane i Stamboken" if label == "far" else f"hona i besättning {others.breeder.herd}"
            kind = "skrivfel"
            text = f"Troligen ett skrivfel. Ingen annan {where} med föräldrarna på intyget kan vara {label}."
        rows[gp]["advice"] = {"kind": kind, "text": text}


def _cannot_tell(view, others, gp, copied, typed, numbers, found, grand, rows):
    """Why it says nothing of the box `gp` that no rabbit fits: what there is not to search or compare with, or None."""
    father = others.role == "father"
    partner = next(key for key in others.keys if key != gp)
    if grand[gp].voided:
        return f"Stamboken har {grand[gp].number}, men det numret är makulerat."
    if others.shifted:  # the box with the wrong number is the sign itself, for that box
        box, whose = next(iter(others.shifted.items()))
        # #880: farfar's number in the box for far too, and farmor differs as well: far may be the box that is wrong
        either = copied == others.role and partner not in others.shifted and rows[partner]["status"] == DIFFERS
        return None if copied and not either else f"{_LABELS[box]} har samma nummer som {_LABELS[whose].lower()}."
    if others.why:
        return others.why
    for key in (gp, partner):
        if not typed[key]:
            return f"{_LABELS[key]}s nummer saknas."
        if not numbers[key]:
            return f"{_LABELS[key]}s nummer går inte att läsa."
        if not view.rabbit(found[key]):  # one hidden is answered as one that is not there
            return f"{numbers[key]} går inte att slå upp i Stamboken."
    if others.unsure:
        known = next(filter(None, others.unsure), None)
        who = _named(known) if known else "En annan hane" if father else "En annan hona"
        return f"{who} har föräldrarna som står på intyget, men Stamboken saknar uppgifter om den."
    if view.rabbit(grand[partner]) is None:
        whose, which = "Faderns" if father else "Moderns", "far" if GRANDPARENTS[partner][1] == "father" else "mor"
        return f"{whose} {which} går inte att jämföra med Stamboken."
    return None


def _who_fits(others):
    """The rabbits that could be the parent, three at most: the rest, and those the user may not read, as a count."""
    father = others.role == "father"
    if not others.named:
        return f"En annan {'hane' if father else 'hona'} passar, men du kan inte se vilken här."
    names = [
        f"{_named(r)} (uppfödarens besättning)" if father and others.own(r) else _named(r)
        for r in others.named[:MAX_ADVISED]
    ]
    if more := len(others.named) + others.hidden - len(names):
        names.append(f"{more} till")
    who = " och ".join(filter(None, (", ".join(names[:-1]), names[-1])))
    text = f"{who} har föräldrarna som står på intyget."
    if near := next(filter(others.near, others.named), None):
        text += f" Numret på {'fadern' if father else 'modern'} är ett tecken från {near.number}."
    return text


def _why_grandparents(view, user, others, typed, numbers, found, grand, rows):
    """
    Why the paper's parents of `parent` (the mother or father the grandparent rows were compared through) are not the
    registry's (#348): a check for each explanation that fits, a button's number in `fill`, none chosen. Only what
    `user` may read is named, and a change in the history only to someone who may read the history.
    """
    role, parent, keys = others.role, others.parent, others.keys
    # A disagreeing grandparent typed with the mother's or father's number is a misread box, which has its own check:
    # never searched as a grandparent, or the pair search would offer the rabbit's own siblings.
    shifted = {
        gp
        for gp in keys
        if numbers[gp] and numbers[gp] in (numbers["mother"], numbers["father"]) and rows[gp]["status"] != MATCH
    }
    differ, checks = [], []
    for gp in keys:
        if rows[gp]["status"] != DIFFERS or not view.rabbit(grand[gp]) or gp in shifted:
            continue
        theirs, typed_number = grand[gp].number, numbers[gp] or typed[gp].upper()
        if grand[gp].voided:  # no lookup finds the registry's grandparent: nothing to fill in
            checks.append(_check(None, f"{_LABELS[gp]}: Stamboken har {theirs}, men det numret är makulerat."))
        elif typed_number == theirs:  # the registry's own number, its rabbit found only outside the genebank
            continue
        elif _one_off(typed_number, theirs):  # a typo: one character off, the rule of "Menar du"
            likely = "troligen" if rows[gp].get("advice", {}).get("kind") == "skrivfel" else "kanske"
            text = f"{_LABELS[gp]}: {likely} felskrivet eller felläst. Stamboken har {theirs}."
            checks.append({**_check(None, text), "fill": {"key": gp, "value": theirs}})
        differ.append(gp)
    if not differ:
        return []
    label, pair = _LABELS[role], f"{_LABELS[keys[0]]} och {_LABELS[keys[1]].lower()}"
    on_paper = {GRANDPARENTS[gp][1]: view.rabbit(found[gp]) if gp not in shifted else None for gp in keys}
    litters = []
    if on_paper["father"] and on_paper["mother"]:
        same = (Breeding.father == on_paper["father"].id) & (Breeding.mother == on_paper["mother"].id)
        litters = [b for b in Breeding.select().where(same) if view.litter(b)]
    # The wrong parent on the paper or typed: one of the others. Only in "ny kanin", where the parent typed is what is
    # saved, does a button fill it, unless its row has one already (#874).
    for child in others.named[:MAX_LISTED]:
        text = f"{pair} på pappret är föräldrar till {_named(child)}."
        if rows[role].get("note") == EXISTS and "suggested" not in rows[role]:
            checks.append(
                {**_check(None, f"{text} Menar du {child.number}?"), "fill": {"key": role, "value": child.number}}
            )
        else:
            checks.append(_check(None, text))
    # The parent in the wrong litter in Stamboken: the paper's grandparents had a litter the day its litter was born.
    own = view.litter(_litter_of(parent))
    for other in litters:
        if own is not None and own.birth_date and other.id != own.id and other.birth_date == own.birth_date:
            checks.append(
                _check(
                    None,
                    f"{pair} på pappret har en kull född {other.birth_date}, samma dag som {_named(parent)}. "
                    f"{label} står kanske i fel kull i Stamboken.",
                )
            )
    changed = _parents_changed(user, parent, own, [f"{GRANDPARENTS[gp][1]}_id" for gp in differ])
    if changed is not None:
        checks.append(
            _check(
                None,
                f"{label}s föräldrar ändrades i Stamboken {changed}. Är intyget skrivet före dess kan det förklara "
                "skillnaden.",
            )
        )
    if not checks:
        checks.append(
            _check(
                False,
                f"Pappret och registret anger olika föräldrar till {label.lower()}. Fråga uppfödaren eller lämna "
                "ärendet till genbanksansvarig.",
            )
        )
    checks = [{**check, "about": differ} for check in checks]  # answered once the paper is said to be wrong there
    # The copy on the parent's page shows its parents, to compare; only to someone who may open it.
    if user.can_view_certificate(parent) and paper_certificate(parent) is not None:
        whose = "hennes" if role == "mother" else "hans"
        checks.append(
            {**_check(None, f"{label}s eget intyg finns som kopia på {whose} sida."), "rabbit": parent.number}
        )
    return checks


def _parents_changed(user, parent, litter, differ):
    """
    The day the registry last changed one of `differ` (mother_id, father_id: the parents that differ) of `parent`:
    by moving it to a litter with another such parent, or by changing its litter's; as YYYY-MM-DD, only for someone
    who may read that history (GET /api/audit-log), else None.
    """

    def history(table, record, columns):
        genebank = get_audit_genebank_id(table, record) if record is not None else None
        if genebank is None or not manages(user, genebank):
            return []
        where = (AuditLog.table_name == table) & (AuditLog.record_id == str(record)) & (AuditLog.operation == "UPDATE")
        query = AuditLog.select().where(where & AuditLog.changed_fields.contains_any(*columns))
        return query.order_by(AuditLog.changed_at.desc())

    def moved(change):  # a litter gone, or none, is a change of parents
        before, after = (Breeding.get_or_none(Breeding.id == (data or {}).get("breeding_id")) for data in change)
        return before is None or after is None or any(getattr(before, c) != getattr(after, c) for c in differ)

    moves = (
        e.changed_at for e in history("individual", parent.id, ("breeding_id",)) if moved((e.old_data, e.new_data))
    )
    edits = (e.changed_at for e in history("breeding", litter.id if litter is not None else None, differ))
    days = [at.astimezone(ZoneInfo("Europe/Stockholm")).date() for at in (next(moves, None), next(edits, None)) if at]
    return max(days).isoformat() if days else None


def _voided_here(registry, *numbers):
    """A voided rabbit of the genebank had one of the numbers; one of another genebank is never told of."""
    voided = Individual.select().join(Herd, on=Individual.origin_herd == Herd.id)
    where = Individual.number.in_(numbers) & (Individual.voided == True)  # noqa: E712 — peewee
    return voided.where(where & (Herd.genebank == registry.genebank_id)).exists()


def _litters(view, fit):
    """With no litter of the parents born that day: a parent's litters in Stamboken, to read the right one off."""
    anchor = next(((role, fit[role]) for role in ("mother", "father") if fit[role]), None)
    if anchor is None:
        return []
    both = Breeding.mother.is_null(False) & Breeding.father.is_null(False)
    query = Breeding.select().where((getattr(Breeding, anchor[0]) == anchor[1].id) & both)
    lines = []
    for other in query.order_by(Breeding.birth_date.desc()).limit(MAX_LISTED):
        if view.litter(other) is None:
            continue
        parts = [f"född {other.birth_date}"]
        for role, word in (("father", "far"), ("mother", "mor")):
            parent = getattr(other, role)
            parts.append(f"{word} {parent.number if view.sees(parent) else HIDDEN}")
        if other.litter_size is not None:
            parts.append(f"{other.litter_size} födda")
        lines.append({**_check(None, f"Kull i Stamboken: {', '.join(parts)}."), "litter": other.id})
    return lines


def _breed(genebank_id):
    """The genebank as the breed in running text (ORDLISTA: with a small letter)."""
    return Genebank.get_by_id(genebank_id).name.lower()


def not_worked(item, number, user):
    """
    #600: why nothing is said of `number` (as typed, or as the registry writes it) to `user`, who does not work the
    genebank its letter names, another than the item's: the same whether a rabbit has it, in …/avstamning and …/spara
    alike; or None.
    """
    shown = _number(number.strip()) if isinstance(number, str) and len(number.strip()) <= MAX_TYPED else None
    named = _genebank_of_letter({"genbanksnr": shown}) if shown else None
    if named is None or named == item.genebank_id or can_handle(user, named):
        return None
    return (
        f"{shown} hör till {_breed(named)}, där du inte arbetar. Flytta ärendet dit vid Genbank, så stäms det av där."
    )


def placeholder(certificate):
    """The old registry's SAKNAS-…, FOUNDER-… or F where a rabbit has no certificate."""
    return isinstance(certificate, str) and PLACEHOLDER.fullmatch(certificate) is not None


def not_a_certificate(value):
    """Why …/spara refuses a typed certificate number of another form (#600), or None; not a string is not its."""
    unlike = isinstance(value, str) and value.strip() and not CERTIFICATE_NUMBER.fullmatch(value.strip())
    return NOT_A_CERTIFICATE if unlike else None  # an empty box is the registration's to ask for


def digital_format(document):
    """Why …/spara refuses a document the handler has marked as a digital certificate, whatever is typed; or None."""
    label = DIGITAL_FORMATS.get(document.cert_format)
    return f"Formatet är {label}. {DIGITAL_PHOTO}" if label else None


def digital_photo(view, value, holder):
    """Why …/spara refuses a digital certificate's number, naming its rabbit only for one who may read it."""
    if holder.voided:
        return "Intyget är återkallat. Det kan inte sparas som pappersintyg."
    return (
        f"{value.strip()} är det digitala intyget på {holder.number if view.sees(holder) else HIDDEN}. {DIGITAL_PHOTO}"
    )


def _certificate(view, typed, rabbit, empty, checks, marked, other=None):
    """
    The certificate number as saving takes it (trimmed, spaces inside kept): the rabbit's own, or a free one. A
    rabbit with a digital certificate has none to compare with, and a free number replaces its digital one. `other`:
    why it is not the number of the certificate the rabbit waits for (#870).
    """
    value = typed["paper_certificate"]
    stored = rabbit.certificate if rabbit is not None else None
    stand_in = placeholder(stored)
    own = None if stand_in else stored
    digital = rabbit is not None and rabbit.digital_certificate is not None
    theirs = own or (DIGITAL if digital else MISSING if stand_in else None)
    if not value:
        row = empty("paper_certificate", theirs)
        return {**row, "value": own} if own else row
    if len(value) > Individual.certificate.max_length:
        checks.append(_check(False, f"Intygsnumret är för långt: högst {Individual.certificate.max_length} tecken."))
        return {"registry": None, "status": DIFFERS, "note": "för långt"}
    holder = digital_holder(value)
    if holder is not None:  # a printed digital certificate, the rabbit's or another's: …/spara refuses it
        checks.append(_check(False, digital_photo(view, value, holder)))
        if holder.voided:
            return {"registry": "återkallat", "status": DIFFERS, "note": DIGITAL}
        if rabbit is not None and holder.id == rabbit.id:
            return {"registry": DIGITAL, "status": DIFFERS, "note": DIGITAL}
        if not view.sees(holder):
            return {"registry": USED, "status": DIFFERS, "note": DIGITAL}
        return {"registry": holder.number, "status": DIFFERS, "note": DIGITAL, "link": holder.number}
    if other:
        checks.append(_check(False, other))
        return {"registry": None, "status": DIFFERS, "note": "ett annat papper"}
    if marked:  # its check is said already: a misread number is never free
        return {"registry": DIGITAL, "status": DIFFERS, "note": DIGITAL}
    if own and value == own:  # also one of an older form
        checks.append(_check(True, "Intygsnumret är kaninens."))
        return {"registry": own, "status": MATCH, "note": SAME}
    if not_a_certificate(value):
        checks.append(_check(False, NOT_A_CERTIFICATE))
        row = {"registry": theirs, "status": DIFFERS, "note": "ser inte ut som ett intygsnummer"}
        return {**row, "value": own} if own else row
    if own:
        checks.append(_check(False, f"{rabbit.number} har redan intyg {own} i Stamboken."))
        return {"registry": own, "status": DIFFERS, "note": OTHER, "value": own}
    holder = Individual.get_or_none(has_certificate(value))
    held = None if holder else wrong_certificate.holder_of(value, *([Individual.id != rabbit.id] if rabbit else ()))
    holder = holder or held  # #870
    if holder is None and digital:  # its check says what saving does
        return {"registry": DIGITAL, "status": DIFFERS, "note": "ersätter det digitala"}
    if holder is None:
        checks.append(_check(True, "Intygsnumret är ledigt."))
        if stand_in:
            checks.append(_check(None, f"Platshållaren {stored} ersätts av intygsnumret."))
        return {"registry": FREE, "status": MATCH, "note": FREE}
    if not view.sees(holder):
        checks.append(_check(False, f"Intygsnumret {value} används redan."))
        return {"registry": USED, "status": DIFFERS, "note": USED}
    said = f"Intygsnumret {value} finns redan på {holder.number}."
    if held:
        said = wrong_certificate.HELD.format(value, holder.number)
    checks.append({**_check(False, said), "rabbit": holder.number})
    row = {"registry": holder.number, "status": DIFFERS, "note": USED}
    return row if holder.voided else {**row, "link": holder.number}


def _data_rows(item, document, compared, number, user, new=False, buying=False):
    """
    The data rows of the table for what was typed (#617): {row key: {registry, status, …}}. For a `new` rabbit only
    the parents of a mother or father who is in Stamboken (#809), and the counts its litter has (#787): its other rows
    have the registration's checks.
    `buying`: Köpt kanin, where an empty box is not asked about.
    """
    typed = {"mode": "ny_kanin", "paper_number": number} if new else {"mode": "pappersintyg", "individual": number}
    rows = reconcile(item, document, {**typed, **compared, "buying": buying}, user)["rows"]
    if new:  # `known`: Stamboken has a grandparent there, whom the user may read
        rows = {
            gp: rows[gp]
            for gp, (role, _) in GRANDPARENTS.items()
            if rows[gp].get("known") and rows[role]["status"] == MATCH
        } | {key: rows[key] for key in COUNTS if rows[key].get("value") is not None}
    return {key: rows.get(key, {}) for key in DATA_ROWS}


def with_registered_parents(compared, form, genebank_id, user):
    """
    `compared` of a new rabbit with the mother and father that `form` registers it from, its own fields or the litter
    chosen: they decide whose parents the grandparents are held against. Raises InboxError 400 where the two disagree;
    a litter's parent the user may not read answers as one that is not there. Its counts are also the form's (#787).
    """
    if not isinstance(compared, dict):
        return compared
    parents = {role: form.get(role) for role in ("mother", "father")}
    if form.get("breeding_id") is not None:
        view = _View(user)
        try:
            litter = view.litter(Breeding.get_or_none(Breeding.id == int(form["breeding_id"])))
        except (TypeError, ValueError):
            litter = None  # the registration refuses it
        readable = {role: view.rabbit(rabbit) for role, rabbit in _parents(litter).items()}
        parents = {role: rabbit.number if rabbit else "" for role, rabbit in readable.items()}
    for role, number in parents.items():
        said = compared.get(role)
        if said and number_key(said, genebank_id) != number_key(number, genebank_id):
            # GX1-1811 has a herd the key does not read
            if not (
                isinstance(said, str) and isinstance(number, str) and _number(said) and _number(said) == _number(number)
            ):
                raise InboxError(400, f"{LABELS[role]} i compared är en annan än den kaninen registreras med.")
    counts = {key: str(form[key]) for key in COUNTS if key in compared and form.get(key) is not None}
    return {**compared, **counts, **{role: number or "" for role, number in parents.items()}}


def differing(item, document, compared, number, user):
    """The data rows (DATA_ROWS, in the table's order) that what was typed makes differ from the registry (#617)."""
    rows = _data_rows(item, document, compared, number, user)
    return [key for key, row in rows.items() if row.get("status") == DIFFERS]


NAME_LENGTH = 50  # the column's


def registry_change(compared, changed):
    """
    (the rabbit's id, {field: (the registry's value the handler saw, the value typed)}) for "change it in Stamboken"
    (#701, #729), None without it. `changed` is {"rabbit": the id …/avstamning gave, and per field the value seen,
    "" for none}. Raises InboxError 400 for another shape or no value typed.
    """
    if changed is None:
        return None
    seen = {k: v for k, v in changed.items() if k != "rabbit"} if isinstance(changed, dict) else {}
    ok = bool(seen) and set(seen) <= {"name", *PAPER_TEXTS} and all(isinstance(v, str) for v in seen.values())
    ok = ok and type(changed.get("rabbit")) is int  # pylint: disable=unidiomatic-typecheck  # True is an int too
    typed = compared if isinstance(compared, dict) else {}
    new = {k: typed[k].strip() for k in seen if isinstance(typed.get(k), str)} if ok else {}
    if "name" in seen and not 0 < len(new.get("name", "")) <= NAME_LENGTH:
        raise InboxError(400, f"Skriv namnet som står på pappret, högst {NAME_LENGTH} tecken.")
    if not ok or set(new) != set(seen) or not all(new.values()):
        raise InboxError(400, "Skriv det som står på pappret i fältet som ska ändras.")
    return changed["rabbit"], {k: (seen[k], new[k]) for k in seen}


def paper_texts(compared):
    """The optional free texts typed (#729), trimmed, the empty ones left out."""
    typed = compared if isinstance(compared, dict) else {}
    return {k: typed[k].strip() for k in PAPER_TEXTS if isinstance(typed.get(k), str) and typed[k].strip()}


def _names(keys):
    return " och ".join(LABELS[k] for k in keys)


def kept_rows(item, document, compared, kept, number, user, written=(), new=False, buying=False):
    """
    The rows the handler let the registry stand for (#617), those that differ, for the event: [] when the body has no
    `compared` (an older one). `kept` is {row: the registry's value the handler saw}: a value changed since is a 409,
    as is a differing row not kept. `written` are rows the save writes instead (#701), `new` and
    `buying` as in _data_rows. Raises InboxError 400 for a body of the wrong shape.
    """
    if compared is None:
        return []
    if isinstance(kept, dict) and set(written) & set(kept):
        raise InboxError(400, "En rad kan inte både behållas och ändras.")
    ok = isinstance(compared, dict) and all(k in DATA_ROWS and isinstance(v, str) for k, v in compared.items())
    kept = {} if kept is None else kept
    shaped = isinstance(kept, dict) and all(k in DATA_ROWS and isinstance(v, (str, int)) for k, v in kept.items())
    if not ok or not shaped:
        raise InboxError(400, "compared och registry_kept ska vara rader i avstämningen.")
    rows = _data_rows(item, document, compared, number, user, new, buying)
    # #829: a voided rabbit with the paper's own number leaves nothing to choose
    differs = [key for key, row in rows.items() if row.get("status") == DIFFERS and row.get("note") != VOIDED]
    # a new rabbit's count nobody answered for is refused by the save, in its own words (_as_on_paper)
    if missing := [k for k in differs if k not in (*kept, *written, *(COUNTS if new else ()))]:
        raise InboxError(
            409,
            f"{'Raden' if len(missing) == 1 else 'Raderna'} {_names(missing)} skiljer från Stamboken. "
            "Välj vad som gäller, eller fråga uppfödaren.",
        )
    # every row kept, also one that no longer differs: a count made preliminary since must not let the paper's
    # stand unseen (Codex 2026-12-19)
    seen = {k: rows[k].get("registry") for k in kept}
    changed = [k for k in DATA_ROWS if k in kept and str(kept[k]) != str("" if seen[k] is None else seen[k])]
    if changed := changed or [k for k in COUNTS if new and k in kept and seen[k] is None]:  # no count to let stand
        raise InboxError(409, f"Stamboken har ändrats för {_names(changed)} sedan du valde. Ladda om sidan.")
    return [k for k in differs if k in kept]
