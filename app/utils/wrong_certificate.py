"""
#870: a paper certificate that is wrong, saved as such in the inbox. One row per photo (WrongCertificate), written only
here; the rules are for the rabbit.

| What happens                                   | The rabbit's rows                                                |
|------------------------------------------------|------------------------------------------------------------------|
| A photo is saved as wrong (mark)               | its row is open, and a certificate corrected before counts no more |
| Another is saved as right (corrected)          | open, with that photo as the corrected one                       |
| The same is saved as right (corrected)         | open likewise, and the photo is no longer a wrong one, whatever  |
|                                                | is saved after it                                                |
| Its copy is found to agree (checked)           | ended, "kontrollerat"; open again if the copy is taken off, or   |
|                                                | made anew without that (not when Stamboken is corrected since)   |
| The registration is undone (forget)            | gone                                                             |

A photo dismissed, or a case closed, changes nothing here. While a row is open the rabbit takes no other certificate
number than the paper's, and that one only with a corrected photo; no other rabbit gets it; the letter goes to the
breeder; and the rabbit's page has a warning (warning). The same paper is corrected, or a copy of it, so its number
never changes (Jonas 2026-12-31). No digital certificate is issued instead (no_digital, #919); before that one
ended the rows ("digitalt"). A rabbit that had one when its paper was saved as wrong keeps it.
"""

from datetime import datetime, timezone

from peewee import fn
from utils.database import InboxDocument, InboxEvent, InboxItem, Individual, WrongCertificate
from utils.individual_number_v2 import has_certificate, not_voided, plain_certificate

HELD = "Intygsnumret {} hör till {}, vars intyg ska rättas. Är numret fel läst rättar genbanksansvarig det i inkorgen."
PAPER_IN_QUEUE = "Intyget med det numret är fel och rättas i inkorgen. Det läggs in när det rättade intyget har kommit."
OTHER_NUMBER = (
    "Kaninens intyg är fel och ska rättas. Det har nummer {}, och ett annat nummer kan inte läggas in. Är numret fel "
    "läst rättar genbanksansvarig det i inkorgen."
)
NO_DIGITAL = "Pappersintyget är fel och ska rättas först. Därför går det inte att utfärda ett digitalt intyg nu."
NO_DIGITAL_YET = (
    "Det rättade pappersintyget är inte kontrollerat än. Därför går det inte att utfärda ett digitalt intyg nu."
)
OTHER_PAPER = (
    "Det här är ett annat papper: det felaktiga intyget hade nummer {}. Jämför numret med fotot. Är originalet borta: "
    "be om en kopia med samma nummer."
)


def open_rows(individual_id):
    """The rabbit's open rows, each with its photo's case and the corrected certificate's photo."""
    corrected = InboxDocument.alias()
    return list(
        WrongCertificate.select(WrongCertificate, InboxDocument, InboxItem, corrected)
        .join(InboxDocument, on=(WrongCertificate.document == InboxDocument.id))
        .join(InboxItem)
        .switch(WrongCertificate)
        .join(corrected, "LEFT JOIN", on=(WrongCertificate.corrected_by == corrected.id))
        .where(WrongCertificate.individual == individual_id, WrongCertificate.ended_at.is_null())
        .order_by(WrongCertificate.id)
    )


def _rows(individual_id):
    return (WrongCertificate.individual == individual_id) & WrongCertificate.ended_at.is_null()


def corrected_photo(row):
    """
    The photo of the corrected certificate saved on the rabbit, not dismissed since, or None. The row's own photo,
    saved as right, still is one when a later one is dismissed.
    """
    if row.corrected_by is None:
        return None
    photos = [row.corrected_by, *([row.document] if row.self_corrected else [])]
    return next((photo for photo in photos if photo.done_at is None or photo.public_path is not None), None)


# What happens


def _renumber(document, individual, number):
    """`document` is saved with this number: one misread the same way on another photo of the rabbit is that too."""
    own = WrongCertificate.get_or_none(WrongCertificate.document == document.id)
    for row in open_rows(individual.id) if own else ():
        if plain_certificate(row.number) == plain_certificate(own.number):
            WrongCertificate.update(number=number).where(WrongCertificate.id == row.id).execute()


def mark(document, individual, number, event):
    """`document` is saved on the rabbit as wrong, by `event`: its paper has the certificate number `number`."""
    _renumber(document, individual, number)
    first = next(iter(open_rows(individual.id)), None)
    WrongCertificate.update(corrected_by=None).where(_rows(individual.id)).execute()
    row = WrongCertificate.get_or_none(WrongCertificate.document == document.id)
    if row is None:
        had = first.had_number if first else individual.certificate
        row = WrongCertificate(document=document, individual=individual, had_number=had)
    row.number, row.event, row.self_corrected = number, event, False
    row.corrected_by = row.ended_at = row.ended_how = None
    row.save()


def corrected(document, individual):
    """`document` is saved on the rabbit as its certificate: the corrected one, or the same once Stamboken was."""
    # the same photo's number may have been misread: the one it was saved with now is the paper's
    _renumber(document, individual, individual.certificate)
    own = WrongCertificate.update(number=individual.certificate, self_corrected=True)
    own.where(WrongCertificate.document == document.id).execute()
    WrongCertificate.update(corrected_by=document.id).where(
        _rows(individual.id) | (WrongCertificate.document == document.id)
    ).execute()


def checked(document):
    """The copy of `document` was found to agree with Stamboken: also an older one, compared again."""
    ended = {"ended_at": datetime.now(timezone.utc), "ended_how": "kontrollerat", "corrected_by": document.id}
    WrongCertificate.update(**ended).where(_rows(document.individual_id)).execute()


def unchecked(document):
    """…and that is taken back."""
    WrongCertificate.update(ended_at=None, ended_how=None).where(
        WrongCertificate.corrected_by == document.id, WrongCertificate.ended_how == "kontrollerat"
    ).execute()


def forget(individual_id):
    """The registration is undone: the next rabbit from the photo starts over."""
    WrongCertificate.delete().where(WrongCertificate.individual == individual_id).execute()


# The rules


def holder_of(number, *where):
    """The rabbit whose wrong certificate has the number, which no other one gets."""
    held = WrongCertificate.select(WrongCertificate.individual).where(
        WrongCertificate.ended_at.is_null(), has_certificate(number, WrongCertificate.number)
    )
    return Individual.get_or_none(Individual.id.in_(held), not_voided(), *where)


def held_by(holder, number, user):
    """What `user` is told of a number holder_of found: whose it is, for one who may read the rabbit; else None."""
    herd = holder.current_herd or holder.origin_herd
    return HELD.format(number, holder.number) if herd.genebank_id in user.accessible_genebanks else None


def refused_by_hand(number, individual):
    """
    Why the certificate number is not typed on the rabbit, or None. The number it had before the fault may be, and
    that of the corrected certificate's photo.
    """
    rows, typed = open_rows(individual.id), plain_certificate(number)
    own = [row.had_number for row in rows] + [p.saved_certificate for p in map(corrected_photo, rows) if p]
    if not rows or typed in (plain_certificate(n or "") for n in [*own, individual.certificate]):
        return None
    numbers = list(dict.fromkeys(row.number for row in rows))
    if typed in map(plain_certificate, numbers):
        return PAPER_IN_QUEUE
    return OTHER_NUMBER.format(" eller ".join(numbers))


def other_paper(document, individual, number):
    """
    Why the photo is not of the rabbit's certificate, corrected, or None. The wrong one itself may have been misread,
    and the certificate the rabbit had before is its own.
    """
    rows = open_rows(individual.id)
    if not rows or any(row.document_id == document.id for row in rows):
        return None
    if plain_certificate(number) in map(plain_certificate, [n for r in rows for n in (r.number, r.had_number) if n]):
        return None
    return OTHER_PAPER.format(" eller ".join(dict.fromkeys(row.number for row in rows)))


def may_attach(individual, said=None):
    """
    May a photo that nobody has saved go on the rabbit as its certificate through a sale? Not while one is to be
    corrected, nor when the sale itself (`said`, its event's detail) says that the paper is wrong.
    """
    return not (said or {}).get("paper_wrong") and not is_wrong(individual)


def is_wrong(individual):
    """The rabbit's certificate is wrong and not corrected yet, or not checked since."""
    return WrongCertificate.select().where(_rows(individual.id)).exists()


def warning(individual):
    """
    The opposite of the badge inbox.checked_at gives, for everyone who sees the rabbit: "kontrolleras" once a corrected
    certificate is saved, "vantar" while the queue waits for one, "fel" once it does not. None with a digital one.
    """
    from utils.inbox import CLOSED_STATES  # pylint: disable=import-outside-toplevel  # it imports us

    rows = open_rows(individual.id) if individual.digital_certificate is None else []
    if not rows:
        return None
    if any(map(corrected_photo, rows)):
        return "kontrolleras"
    waits = any(row.document.done_at is None and row.document.item.state not in CLOSED_STATES for row in rows)
    return "vantar" if waits else "fel"


def no_digital(individual):
    """Why the rabbit gets no first digital certificate (#919), or None."""
    state = warning(individual)
    return state and (NO_DIGITAL_YET if state == "kontrolleras" else NO_DIGITAL)


def told_what_is_right(individual):
    """#879: the one who has the sold rabbit now has the letter that says what to correct, sent since it was wrong."""
    from utils.inbox import holder_told  # pylint: disable=import-outside-toplevel  # it imports us

    letters = [holder_told(row.document, individual, since=row.event_id) for row in open_rows(individual.id)]
    return any(letter and letter.detail["paper_letter"] == "ratta" for letter in letters)


def last_marks(item_ids):
    """(item, rabbit, the last save in any case that said its certificate is wrong) of the rabbits in these cases."""
    return (
        InboxDocument.select(InboxDocument.item, InboxDocument.individual, fn.MAX(WrongCertificate.event))
        .join(WrongCertificate, on=(WrongCertificate.individual == InboxDocument.individual))
        .where(InboxDocument.item.in_(list(item_ids)))
        .group_by(InboxDocument.item, InboxDocument.individual)
        .tuples()
    )


def decisions(where):
    """
    {document id: what the save that said it is wrong recorded, with its id as "event" and "corrected": whether a
    corrected certificate is saved since} of the photos `where` that are of a wrong certificate, whatever the rabbit has
    now: never marked as checked, and never put on it.
    """
    later = InboxDocument.alias()
    rows = (
        WrongCertificate.select(WrongCertificate, InboxEvent, later)
        .join(InboxEvent)
        .switch(WrongCertificate)
        .join(InboxDocument, on=(WrongCertificate.document == InboxDocument.id))
        .switch(WrongCertificate)
        .join(later, "LEFT JOIN", on=(WrongCertificate.corrected_by == later.id))
        .where(where, ~WrongCertificate.self_corrected)
    )
    return {
        row.document_id: {
            "event": row.event_id,
            "corrected": corrected_photo(row) is not None,
            **row.event.detail,
            "on_paper": {**(row.event.detail.get("on_paper") or {}), "paper_certificate": row.number},
        }
        for row in rows
    }
