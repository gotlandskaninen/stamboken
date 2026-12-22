"""What the numbers in a change log point at (#663).

The logs keep ids and never names. The names are looked up here, when a page of the log is read, so an erased person
or account is only a number the next time. One query per kind of row, however many rows the page has.

`refs` is {field: {id: text}} with the number kept in the text, "Test Testsson (konto 12)"; a row that is gone is left
out, and the page shows the bare number. Build it from the rows as the reader may see them, after the redaction.
"""

import json
from collections import defaultdict

from utils.database import (
    AUDITED_TABLES,
    Breeding,
    Color,
    Disease,
    Genebank,
    Herd,
    Individual,
    Member,
    Membership,
    User,
)

FIELD_KINDS = {
    "user_id": "konto",
    "actor_id": "konto",
    "signature_id": "konto",
    "voided_by_user_id": "konto",
    "person_id": "person",
    "contact_member_id": "person",
    "buyer_member_id": "person",
    "main_member_id": "person",
    "previous_person_id": "person",
    "new_person_id": "person",
    "ended_person_ids": "person",
    "member_ids": "person",
    "membership_id": "medlemskap",
    "herd_id": "besättning",
    "origin_herd_id": "besättning",
    "from_herd_id": "besättning",
    "breeding_herd_id": "besättning",
    "conveys_herd_ids": "besättning",
    "individual_id": "kanin",
    "individual": "kanin",
    "individuals": "kanin",
    "mother_id": "kanin",
    "father_id": "kanin",
    "genebank_id": "genbank",
    "genebank": "genbank",
    "color_id": "färg",
    "breeding_id": "parning",
    "disease_id": "sjukdom",
}
ALL_KINDS = frozenset(FIELD_KINDS.values())
# What a genebank manager reads on the rabbit's page: never the name of a person or an account.
RECORD_KINDS = ALL_KINDS - {"konto", "person", "medlemskap"}

# The row's title in the admin log: the words before the name, and the field that holds what the row is about.
_TITLES = {
    "individual": ("Kanin ", "individual_id"),
    "herd": ("Besättning ", "herd_id"),
    "hbuser": ("Konto ", "user_id"),
    "genebank": ("Genbank ", "genebank_id"),
    "color": ("Färg ", "color_id"),
    "breeding": ("", "breeding_id"),
    "bunny": ("Unge i ", "breeding_id"),
    "weight": ("Viktmätning, kanin ", "individual_id"),
    "bodyfat": ("Hullmätning, kanin ", "individual_id"),
    "individualdisease": ("Sjukdomsnotering, kanin ", "individual_id"),
    "herd_tracking": ("Besättningshistorik, kanin ", "individual_id"),
    "authenticators": ("Inloggningsmetod, konto ", "user_id"),
}


def _litters(ids):
    query = Breeding.select(Breeding, Herd.herd).join(Herd, on=(Breeding.breeding_herd_id == Herd.id))
    for row in query.where(Breeding.id.in_(ids)):
        if row.birth_date:
            # a renumber's first pass moves the number aside as its negative
            number = f"kull {abs(row.litter_number)}" if row.litter_number is not None else "kull utan nummer"
            name = f"{number} född {row.birth_date}"
        else:
            name = f"parning {row.breed_date}" if row.breed_date else "parning utan datum"
        yield row.id, f"{name}, {row.breeding_herd_id.herd}"


def _names(model, *fields):
    def lookup(ids):
        for id_, *values in model.select(model.id, *fields).where(model.id.in_(ids)).tuples():
            yield id_, " ".join(str(value) for value in values if value is not None).strip()

    return lookup


def _accounts(*fields, visible=None):
    def lookup(ids):
        from utils.data_access import not_erased  # pylint: disable=import-outside-toplevel  # it imports this module

        # an erased account is a row without a name, so it stays a number
        query = User.select(User.id, *fields).where(User.id.in_(ids), not_erased())
        for id_, *names in (query if visible is None else query.where(visible)).tuples():
            yield id_, next(filter(None, names), "")

    return lookup


def _memberships(ids):
    query = Membership.select(Membership.id, Membership.member_number).where(Membership.id.in_(ids))
    for id_, number in query.tuples():
        yield id_, f"nr {number}" if number is not None else ""


_LOOKUPS = {
    "konto": _accounts(User.fullname, User.username, User.email),
    "person": _names(Member, Member.first_name, Member.last_name),
    "medlemskap": _memberships,
    "besättning": _names(Herd, Herd.herd),
    "kanin": _names(Individual, Individual.number),
    "genbank": _names(Genebank, Genebank.name),
    "färg": _names(Color, Color.name),
    "parning": _litters,
    "sjukdom": _names(Disease, Disease.name),
}
# The accounts the matrikel's own pages show, and by the same name: linked to a person (the Konto column) or active
# (the account search), by login. Never the account's own full name.
_LINKED = User.id.in_(Member.select(Member.user).where(Member.user.is_null(False)))
_MATRIKEL_LOOKUPS = {
    **_LOOKUPS,
    "konto": _accounts(User.username, User.email, visible=(User.is_active == True) | _LINKED),  # noqa: E712
}


def role_entries(privileges):
    """hbuser.privileges as a list of dicts: the column is JSON in a text. [] for anything else."""
    try:
        roles = json.loads(privileges) if isinstance(privileges, str) else privileges
    except ValueError:
        return []
    return [role for role in roles if isinstance(role, dict)] if isinstance(roles, list) else []


def _collect(node, found):
    """Add every (field, id) in a snapshot or payload, also in its before and after, to `found`."""
    for field, value in node.items():
        if field in FIELD_KINDS:
            for id_ in value if isinstance(value, list) else [value]:
                if isinstance(id_, int) and not isinstance(id_, bool):  # text is already a name, or "[borttagen]"
                    found[field].add(id_)
        elif field == "privileges":
            for role in role_entries(value):
                _collect({"herd_id": role.get("herd"), "genebank_id": role.get("genebank")}, found)
        elif isinstance(value, dict):
            _collect(value, found)


def _look_up(found, kinds, lookups):
    """{kind: {id: name}} for the ids in `found` ({field: ids}), one query per kind."""
    ids = defaultdict(set)
    for field, values in found.items():
        if FIELD_KINDS[field] in kinds:
            ids[FIELD_KINDS[field]] |= values
    return {kind: {id_: name for id_, name in lookups[kind](wanted) if name} for kind, wanted in ids.items() if wanted}


def _refs(found, names):
    refs = {}
    for field, ids in found.items():
        kind = FIELD_KINDS[field]
        if texts := {id_: f"{names[kind][id_]} ({kind} {id_})" for id_ in ids if id_ in names.get(kind, {})}:
            refs[field] = texts
    return refs


def audit_refs(snapshots, kinds=ALL_KINDS):
    """The `refs` for the rabbit's history or the matrikel's log: snapshots or payloads (None among them is skipped)."""
    found = defaultdict(set)
    for snapshot in snapshots:
        _collect(snapshot or {}, found)
    return _refs(found, _look_up(found, kinds, _MATRIKEL_LOOKUPS))


def audit_refs_and_titles(rows):
    """`refs` for the admin log's rows, and `titles`, {row id: "Kanin G1-2511"}, for those whose subject exists."""
    found = defaultdict(set)
    subjects = {}
    for row in rows:
        for snapshot in (row["old_data"], row["new_data"]):
            _collect(snapshot or {}, found)
        table = row["table_name"]
        if table not in _TITLES:
            continue
        words, field = _TITLES[table]
        subject = (row["new_data"] or row["old_data"] or {}).get(field)
        # a row imported from the old Stamboken holds only what changed; a marker row (export-, purge-) has no number
        if subject is None and field == AUDITED_TABLES[table][0] and row["record_id"].isdecimal():
            subject = int(row["record_id"])
        if isinstance(subject, int):
            found[field].add(subject)
            subjects[row["id"]] = (words, field, subject)
    names = _look_up(found, ALL_KINDS, _LOOKUPS)
    titles = {}
    for row_id, (words, field, subject) in subjects.items():
        if name := names.get(FIELD_KINDS[field], {}).get(subject):
            title = f"{words}{name}"
            titles[row_id] = title[0].upper() + title[1:]
    return _refs(found, names), titles
