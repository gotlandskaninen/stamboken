"""
A buyer's request that a rabbit bought from another herd be moved to the buyer's herd (#374). The herd that holds the
rabbit now is the seller: anyone with access to it approves, which registers the seller's own sale with the date the
buyer gave or the seller's correction, or rejects with a reason the buyer is told. The buyer may take it back while it
waits. One waiting request per rabbit and seller (idx_sale_request_waiting).

The queue's handler makes the same request from an item whose certificate is of a rabbit held by another herd (step 2):
the item's herd is the buyer, its sender the one who asked, and the item waits ("vantar_uppfodare") until the request
ends. Every end goes through _ended, which closes the item when the seller answered and no document is left, and hands
it back to its handler otherwise.

A request the seller has not answered in REMIND_DAYS reminds them, and one not answered in ESCALATE_DAYS goes to
genbanksansvarig (step 3, run_deadlines). So does at once one whose seller cannot be asked: a main member without
e-mail or an active membership, or a rabbit sold outside the genebank (GX1/MX1). Going there is a `kontroll` item of the
buyer's genebank (ref_type KIND, ref_id the request), where its managers approve or reject in the seller's place; the
request keeps waiting, so the seller may still answer, and every end closes the item. Locks, the queue's order: the
items, then the rabbit (lock_individual_for_edit), then the request row.

A request the queue's handler makes may lack its date (#761, sale_date null): the seller gives it when
approving, and cannot pass the question on (Jonas 2026-12-28). No sale is ever registered without one, and the date's
rules are tried when it is given.
"""

import logging
import re
from collections import Counter
from datetime import date, timedelta

from peewee import JOIN, IntegrityError, fn

import utils.arsrapport as arsrapport
import utils.inbox as inbox
import utils.inbox_proposal as inbox_proposal
import utils.inbox_reconcile as inbox_reconcile
import utils.purchase_notice as purchase_notice
from utils import wrong_certificate
from utils.buyer_mail import sv_date
from utils.data_access import individual_death_status
from utils.database import (
    DB_PROXY,
    OUTSIDE_GENEBANK_HERDS,
    AuditLog,
    Breeding,
    Herd,
    HerdTracking,
    InboxDocument,
    InboxEvent,
    InboxItem,
    Individual,
    MailMessage,
    Member,
    Notice,
    SaleProposal,
    SaleRequest,
    User,
    current_holder_row,
    ht_not_voided,
    ht_order_desc,
    latest_ht_per_individual,
)
from utils.herd_tracking import HerdTrackingError, HerdTrackingInvalid, reject_contact_details
from utils.inbox_purge import _current_sale
from utils.individual_commands import lock_individual_for_edit, record_sale
from utils.individual_number_v2 import digital_holder
from utils.mail import MAIL_KINDS, MAIL_NO_LONGER_RELEVANT, enqueue_mail, is_address, mail_kind, user_address
from utils.members import STOCKHOLM
from utils.purchase_notice import MATCH_DAYS, _in_genebank, individuals_in_genebank

logger = logging.getLogger("herdbook.sale_request")

REASON_MAX = 1000
SHOWN_DAYS = 14  # a decided request stays in the buyer's list this long
NOT_FOUND = (
    "Kaninen finns inte i Stamboken. Kontrollera numret. Stämmer det: skicka ett foto av intyget under Mina inskick, "
    "så registrerar genbanksansvarig kaninen och för över den till dig."
)
WAITING = "Kaninen har redan en begäran som väntar på svar."
DECIDED = "Begäran är redan besvarad."
MOVED = "Kaninen står inte längre i din besättning. Avvisa begäran."
MOVED_FROM_SELLER = "Kaninen står inte längre i säljarens besättning. Avvisa begäran."  # to genbanksansvarig
NO_REASON = "Skriv varför du avvisar begäran."
NO_DATE = "Säljdatumet är okänt. Skriv datumet när försäljningen gjordes."
DEAD = "Kaninen är registrerad som död. Avvisa begäran."
PROPOSED = "Säljaren har redan rapporterat försäljningen. Den väntar hos genbanksansvarig."
# the seller's proposal names another buyer: never which one (#542)
PROPOSED_OTHER = "Säljaren har rapporterat en annan försäljning av kaninen, och genbanksansvarig avgör den."
PROPOSED_OTHER_DATE = "Säljaren har rapporterat försäljningen med ett annat datum, och genbanksansvarig avgör den."
NO_CERTIFICATE = (
    "Kaninen har inget intyg. Utan intyg kan den inte säljas till en besättning i genbanken. Kontakta genbanksansvarig."
)
OTHER_SELLER = "Kaninen har bytt besättning sedan du sökte. Sök igen."
ESCALATED_MEANWHILE = "Begäran har just gått till genbanksansvarig. Ladda om sidan och försök igen."
ONLY = {"from_herd": "Bara säljarens besättning svarar på begäran.", "to_herd": "Bara köparen drar tillbaka begäran."}
KIND = inbox.SALE_REQUEST_ITEM  # the escalation item's ref_type
REMIND_DAYS, ESCALATE_DAYS = 7, 14  # Jonas 2026-12-05
# Why a request went to genbanksansvarig: the escalation item's ref_data "why", in words.
WHY = {
    "frist": f"Säljaren har inte svarat på {ESCALATE_DAYS} dagar.",
    "saknar_epost": "Säljarens huvudmedlem saknar e-post eller ett aktivt medlemskap och kan inte få frågan.",
    "utanfor": "Kaninen står utanför genbanken.",
    # #542: conflicts are the queue's (Jonas 2026-12-15)
    "avvisad": "Säljaren har avvisat begäran.",
    "finns_kvar": (
        "Kaninen har en registrerad händelse på säljdatumet eller senare, till exempel säljarens Finns kvar den "
        "31 december. Rätta historiken på kaninens sida, och godkänn sedan."
    ),
}
REJECTED_TO_MANAGER = "Begäran går nu till genbanksansvarig, som avgör försäljningen."
LATER_EVENT = (
    "Kaninen har en registrerad händelse på säljdatumet eller senare, till exempel ditt svar Finns kvar den "
    "31 december. Begäran går nu till genbanksansvarig, som rättar det."
)


class SaleRequestError(Exception):
    def __init__(self, status, detail, field=None, code=None):
        super().__init__(detail)
        self.status, self.detail, self.field, self.code = status, detail, field, code


def _herd(user, code):
    """The user's own herd `code` (GX1/MX1 never is one), or 403."""
    herd = Herd.get_or_none(Herd.herd == code) if isinstance(code, str) else None
    if herd is None or not user.owns_herd_of(herd):
        raise SaleRequestError(403, "Du har inte åtkomst till besättningen.")
    return herd


def _sv(day):
    return sv_date(day) if day else None


def _date(value):
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        raise SaleRequestError(400, "Ange datumet som ÅÅÅÅ-MM-DD.", field="sale_date") from None


def _sale_refused(rabbit, to_herd, sale_date, user, *, later=False, waiting=False):
    """
    The register's rules for a sale (individuals._validate_sale), as the buyer sends and as the seller approves. With
    `later` (_registered_since) the rows from the sale date on are genbanksansvarig's to sort out; the age and the
    other rules still hold (#542). `waiting` as in _seller: only a request made in the queue.
    """
    from blueprints.individuals import _validate_sale  # pylint: disable=import-outside-toplevel  # it imports utils

    litter = (
        Breeding.select(Breeding.birth_date, Herd.herd, Herd.genebank)
        .join(Herd)
        .where(
            Breeding.mother == rabbit,  # a doe kindles where she stands; a buck may sire one elsewhere before his sale
            Breeding.breeding_herd_id != to_herd,
            Breeding.birth_date > sale_date,
        )
        .order_by(Breeding.birth_date.desc(), Breeding.id.desc())
        .first()
    )
    if litter:
        born = sv_date(litter.birth_date)
        other = litter.breeding_herd_id
        where = other.herd if other.genebank_id == to_herd.genebank_id else "en annan besättning"  # reached by a link
        return f"{rabbit.number} fick en kull i {where} den {born}. Säljdatumet kan tidigast vara {born}."

    individual = rabbit.as_dict()
    if later:
        day = sale_date.isoformat()
        rows = individual.get("herd_tracking") or []
        individual["herd_tracking"] = [
            t for t in rows if t.get("kind") != "ATTESTATION" or (t.get("date") or day) < day
        ]
    form = {"selling_date": sale_date.isoformat(), "herd": to_herd.herd}
    return _validate_sale(individual, form, user, waiting=waiting)


def holder_name(herd):
    member = inbox.herd_holder(herd.id)
    return f"{member.first_name} {member.last_name}".strip() if member is not None else None


def find(user, herd_code, number):
    """
    What the buyer's form shows before it is sent (Jonas 2026-12-05): the rabbit's name and the herd it is in, so the
    buyer sees it is the right rabbit. Only rabbits born in the buyer herd's genebank.
    """
    herd = _herd(user, herd_code)
    rabbit = _in_genebank(number.strip().upper(), herd.genebank_id) if isinstance(number, str) else None
    if rabbit is None:
        raise SaleRequestError(404, NOT_FOUND, field="number")
    return herd, rabbit, _seller(rabbit, herd)


def _seller(rabbit, herd, seller=None, *, waiting=False):
    """
    The herd that holds the rabbit, which sells it to `herd`; 409 when there is no such sale to ask for. `waiting`:
    from the queue, where a rabbit that waits for a corrected certificate is sold too (#870).
    """
    seller = seller or rabbit.current_herd
    if seller.id == herd.id:
        raise SaleRequestError(409, f"{rabbit.number} står redan i din besättning.", field="number")
    if not rabbit.alive:
        raise SaleRequestError(409, "Kaninen är registrerad som död.", field="number", code="dod")
    certified = rabbit.certificate or rabbit.digital_certificate  # as_dict's is_registered, which _validate_sale reads
    if not certified and not (waiting and inbox.rabbits_waiting_for_paper([rabbit.id])):
        raise SaleRequestError(409, NO_CERTIFICATE, field="number", code="utan_intyg")
    return seller


def _registered_since(rabbit_id, when):
    """
    The seller has said the rabbit was still there on `when` or later: an active attestation, its Finns kvar on 31/12.
    The register refuses a sale dated `when` (individuals._min_sale_date), so genbanksansvarig sorts it out (#542). Any
    other later row, such as the transfer that brought it to the seller, is the register's ordinary refusal.
    """
    since = (HerdTracking.herd_tracking_date >= when) & (HerdTracking.kind == "ATTESTATION")
    return HerdTracking.select().where(HerdTracking.individual == rabbit_id, since, ht_not_voided()).exists()


def create(user, herd_code, number, sale_date, seller_code) -> SaleRequest:
    """
    The buyer's request to `seller_code`, the herd the buyer was shown; the seller's main member hears of it by notice
    and mail, or it goes straight to genbanksansvarig (_create).
    """
    herd, rabbit, _ = find(user, herd_code, number)
    return _create(user, herd, rabbit, _date(sale_date), seller_code, requested_by=user.id)


def search_for_report(herd, text, sex=None):
    text = text.strip()
    if len(text) < 3:
        return []
    latest = latest_ht_per_individual(distinct_on=True).alias("latest_ht")
    genebank_herds = Herd.select(Herd.id).where(Herd.genebank == herd.genebank_id)
    rabbits = (
        individuals_in_genebank(herd.genebank_id)
        .select(
            Individual.number,
            Individual.name,
            Individual.sex,
            Breeding.birth_date,
            Individual.death_date,
            Individual.death_note,
            Individual.butchered,
        )
        .join_from(Individual, Breeding, JOIN.LEFT_OUTER)
        .join_from(Individual, latest, JOIN.LEFT_OUTER, on=(Individual.id == latest.c.i_id))
        .where(fn.COALESCE(latest.c.herd, Individual.origin_herd_id).in_(genebank_herds))
        .where(Individual.number.startswith(text.upper()) | Individual.name.contains(text))
    )
    if sex is not None:
        rabbits = rabbits.where(Individual.sex == sex)
    return [
        {
            "number": row["number"],
            "name": row["name"],
            "sex": row["sex"],
            "birth_date": row["birth_date"].isoformat() if row["birth_date"] else None,
            "status": individual_death_status(row) or "",
            "herd": "",
        }
        for row in rabbits.order_by(Individual.number).limit(10).dicts()
    ]


def find_for_report(herd, number):
    """
    Anmäl köp in the report before it sends (#542): what find shows a logged-in buyer, the rabbit and the herd that
    holds it, for a rabbit born and still held in the report's genebank. A number Stamboken lacks is
    the report's photos instead (purchase_notice.send_photos).
    """
    rabbit = _in_genebank(number.strip().upper(), herd.genebank_id) if isinstance(number, str) else None
    seller = rabbit.current_herd if rabbit is not None else None
    if seller is None or seller.genebank_id != herd.genebank_id:
        raise SaleRequestError(422, "Kaninen finns inte i Stamboken.", field="number", code="inte_i_stamboken")
    return rabbit, _seller(rabbit, herd, seller)


def create_for_report(herd, round_, access, user, *, number, sale_date, seller_code) -> SaleRequest:
    """
    Anmäl köp in the report (#542): the buyer's request to `seller_code`, the herd the buyer was shown, as from Min
    besättning, also by the link, which `user` (a CodeActor) then is: no account asked, so the audit log names the
    code. Written as the report is, while the round is open (`access`), dated in the report's year and not after
    today. The buyer herd's main member gets a receipt.
    """
    year = round_.report_year
    last = min(date(year, 12, 31), arsrapport.today())
    if not isinstance(sale_date, date) or not date(year, 1, 1) <= sale_date <= last:
        raise SaleRequestError(400, f"Ange ett datum under {year}, inte senare än i dag.", field="sale_date")
    if access.source == "paper":  # the dialog is the digital report's: no köpbegäran through a paper post
        raise SaleRequestError(403, "Ett köp begärs i den digitala rapporten.")
    rabbit, _ = find_for_report(herd, number)
    with DB_PROXY.atomic():
        # the report's locks first, as report_purchase takes them: the round row, the report, the code or the account
        round_ = arsrapport._lock_round(round_)  # pylint: disable=protected-access
        arsrapport.lock_report(round_, herd)
        arsrapport._recheck_access(access, user, herd)  # pylint: disable=protected-access
        arsrapport.require_open(round_, herd, access, arsrapport.today())
        request = _create(user, herd, rabbit, sale_date, seller_code, requested_by=user.id)
        if access.code is not None:
            AuditLog.create(
                table_name=SaleRequest._meta.table_name,
                record_id=str(request.id),
                operation="INSERT",
                changed_by=user.username,
                new_data={"access_code_id": access.code.id},
            )
        buyer = inbox.herd_holder(herd.id)
        account = buyer is not None and _member_account(buyer.id)
        _mail("forsaljning.skickad", buyer, request, user, report=True, account=account)
    return request


# What the queue's handler reads instead of the buyer's texts (create_for_item).
HANDLER_TEXTS = {
    OTHER_SELLER: "Kaninen har bytt besättning. Ladda om posten.",
    NO_CERTIFICATE: (
        "Kaninen har inget intyg i Stamboken. Spara intyget på kaninen först (Pappersintyg på en kanin som finns), "
        "och registrera sedan försäljningen."
    ),
    PROPOSED: "Säljaren har redan rapporterat försäljningen. Den väntar på godkännande i årsrapportens statusvy.",
}
SENT = inbox.SALE_REQUEST_EVENT
ENDED_EVENT = inbox.SALE_REQUEST_ENDED
NOT_HELD = "Dokumentet kan inte ge en försäljningsbegäran. Ladda om posten."
OTHER_BUYER = "Postens besättning har ändrats. Ladda om posten."
CHOOSE_BUYER = "Välj postens besättning först: den är köparen."
SENT_ALREADY = "En försäljningsbegäran från dokumentet väntar redan på svar. Ladda om posten."
SAVED_ON = "Intyget är sparat på {number}. Begäran gäller den kaninen."
NOT_WAITING_FOR_SALES = "Posten väntar på ett svar. Arbeta vidare med den för att skicka en begäran."
ONLY_MANAGERS = "Bara genbanksansvarig registrerar försäljningen direkt."
ASKABLE = "Säljaren kan få frågan. Skicka en försäljningsbegäran i stället."
NO_SELLER_BOX = "Intyget har ingen ruta för säljarens underskrift. Skicka en försäljningsbegäran i stället."
DIGITAL_PAPER = (
    "Fotot ser ut att vara av ett digitalt intyg, som inte har någon ruta för säljarens underskrift. Är det ett äldre "
    "pappersintyg, välj det i Format under fotot. Annars skicka en försäljningsbegäran."
)
OTHER_RABBIT = "Numret har gått till en annan kanin sedan du öppnade ärendet. Ladda om sidan."
REFUSED_BEFORE = (
    "Säljaren eller genbanksansvarig har sagt nej till försäljningen, så bara genbanksansvarig registrerar den direkt. "
    "Skicka en försäljningsbegäran i stället."
)
LATER_THAN_SALE = (  # as LATER_EVENT, to the queue's handler who registers at once
    "Kaninen har en registrerad händelse på säljdatumet eller senare, till exempel säljarens Finns kvar den "
    "31 december. Skicka en försäljningsbegäran i stället, så avgör genbanksansvarig försäljningen."
)
SAVE_PAPER_FIRST = "Välj Pappersintyg på en kanin som finns och spara intyget först. Registrera försäljningen sedan."
NOT_IN_GENEBANK = "Ingen kanin i genbanken har det individnumret eller intygsnumret. Kontrollera numret mot fotot."
NUMBER_PARTS = re.compile(r"([A-Z]+\d+)[\s.\-–]+(\d+)")
DIGITAL_NUMBER = re.compile(r"[1-9][0-9]{0,8}")  # an integer column; "0100533" is a paper number


def _rabbit_by(text, genebank_id):
    """
    The live rabbit of the genebank `text` names, as typed or read off a certificate: its number ("M1173 2511" too),
    or its certificate's number, paper or digital.
    """
    text = text.strip() if isinstance(text, str) else ""
    if not text or genebank_id is None:
        return None
    parts = NUMBER_PARTS.fullmatch(text.upper())
    rabbit = _in_genebank(f"{parts[1]}-{parts[2]}" if parts else text.upper(), genebank_id)
    if rabbit is not None:
        return rabbit
    in_genebank = (
        Individual.select(Individual.number)
        .join(Herd, on=(Individual.origin_herd == Herd.id))
        .where(Herd.genebank == genebank_id)
    )
    certificate = re.sub(r"\s", "", text)  # as inbox_proposal reads it: "100 533" is 100533
    stored = fn.UPPER(fn.REPLACE(Individual.certificate, " ", ""))  # a saved paper number keeps its spaces
    number = in_genebank.where(stored == certificate.upper()).scalar()  # the paper's number first
    if number is None and DIGITAL_NUMBER.fullmatch(certificate):
        number = in_genebank.where(Individual.digital_certificate == int(certificate)).scalar()
    return _in_genebank(number, genebank_id) if number else None


def _seller_for(rabbit, item):
    """_seller for the handler: the herd holding the rabbit, which sells it to the item's herd."""
    holder = rabbit.current_herd
    if holder is None:
        raise SaleRequestError(409, f"{rabbit.number} står inte i någon besättning.", field="number")
    if holder.id == item.herd_id:
        raise SaleRequestError(409, f"{rabbit.number} står redan i {item.herd.herd}.", field="number")
    try:
        return _seller(rabbit, item.herd, waiting=True)
    except SaleRequestError as exc:
        exc.detail = HANDLER_TEXTS.get(exc.detail, exc.detail)
        raise


def uncompared_paper(document, rabbit, searched):
    """A sale would put the photo on the rabbit as its paper certificate, which nobody has saved there."""
    return document.doc_type == "intyg" and document.individual_id is None and _paper(document, rabbit, searched)


def _paper_saved_first(rabbit, documents, searched):
    """
    #870: until a rabbit put in from a wrong certificate has a corrected one, checked, a sale links no other photo to
    it: the certificate would not be compared, nor its number saved. `documents`: those the sale may be registered from.
    """
    if all(uncompared_paper(d, rabbit, searched) for d in documents) and not wrong_certificate.may_attach(rabbit):
        raise SaleRequestError(409, SAVE_PAPER_FIRST, field="number")


def find_for_item(user, item, query):
    """
    What the handler's "Köpt kanin" shows before the request is sent: the rabbit `query` names in the item's genebank
    (its number or its certificate's), the herd holding it and the request already waiting for it.
    """
    inbox.require_handler(item, user)
    if item.herd_id is None:
        raise SaleRequestError(400, CHOOSE_BUYER, field="herd")
    rabbit = _rabbit_by(query, item.genebank_id)
    if rabbit is None:
        raise SaleRequestError(404, NOT_IN_GENEBANK, field="number")
    seller = _seller_for(rabbit, item)
    _paper_saved_first(rabbit, item.documents.where(InboxDocument.doc_type == "intyg"), query)
    return _held_json(item, rabbit, seller, user)


def create_for_item(
    user,
    item,
    document_id,
    number,
    sale_date,
    seller_code,
    buyer_code,
    decide=False,
    signed=False,
    compared=None,
    registry_kept=None,
    paper_wrong=None,
    compared_rabbit=None,
    date_unknown=False,
) -> SaleRequest:
    """
    The handler's request from `item`, locked by the caller, for the rabbit `document_id`'s certificate is of: from
    the herd holding it, `seller_code` as the item showed it, to the item's herd, `buyer_code` as the form showed it;
    `number` is the rabbit the form showed.
    The item's sender is the one who asked, and hears that the request is sent; the item waits for the seller, and its
    handler may ask for its other certificates meanwhile (#450).
    With `decide`, genbanksansvarig registers the sale at once, when the request would come to them (#450: nobody
    can ask the seller), and the sender hears that it is registered. With `signed`, the handler has seen the seller's
    signature on the certificate: any handler registers it at once and nobody is asked (#734), except from GX1/MX1 or
    after a no. `compared_rabbit` is the id of the rabbit the form compared: its number may have passed to another.
    With `date_unknown` the seller is asked for the date (#761); a sale registered at once always has one.
    """
    decide = decide or signed
    inbox.require_handler(item, user)
    if item.state != "tagen" and not waits_for_sales(item):
        raise SaleRequestError(409, NOT_WAITING_FOR_SALES)
    if item.herd_id is None:
        raise SaleRequestError(400, CHOOSE_BUYER, field="herd")
    if not isinstance(document_id, int) or not isinstance(number, str):
        raise SaleRequestError(400, "Ange dokumentet och kaninen.", field="document")
    if not isinstance(buyer_code, str):
        raise SaleRequestError(400, "Ange köparens besättning.", field="herd")
    if buyer_code != item.herd.herd:
        raise SaleRequestError(409, OTHER_BUYER, field="herd")
    document = inbox.document_of(item, document_id)
    if not _askable(item, document):
        raise SaleRequestError(409, NOT_HELD)
    if signed and document.cert_format in (*inbox.DIGITAL_FORMATS, *inbox.WHOLE_COPY_FORMATS):
        raise SaleRequestError(409, NO_SELLER_BOX)
    rabbit, herd = _rabbit_by(number, item.genebank_id), item.herd  # the one the handler found, read or typed
    if rabbit is None:
        raise SaleRequestError(404, NOT_IN_GENEBANK, field="number")
    if document.individual_id is not None and rabbit.id != document.individual_id:  # the certificate and its copy
        raise SaleRequestError(409, SAVED_ON.format(number=document.individual.number), field="number")
    if (signed or registry_kept) and compared_rabbit is not None and compared_rabbit != rabbit.id:
        raise SaleRequestError(409, OTHER_RABBIT, field="number")
    # one saved on the rabbit is a paper; else the numbers tell while no format is set, as in _copy_follows
    if signed and document.cert_format is None and document.individual_id is None:
        if _digital_photo(document, rabbit, number):
            raise SaleRequestError(409, DIGITAL_PAPER)
    sent = _waiting_from(item, document)  # one request per certificate: its answer closes the document
    if sent is not None and (sent.individual_id, sent.to_herd_id) != (rabbit.id, herd.id):
        raise SaleRequestError(409, SENT_ALREADY)  # the same rabbit and buyer: _create's older requests give way
    try:  # #617: a row of the table that differs needs the handler's word, as in …/spara
        kept = inbox_reconcile.kept_rows(item, document, compared, registry_kept, rabbit.number, user, buying=True)
        wrong = inbox_reconcile.paper_wrong(compared, paper_wrong, kept, registry_kept)
    except inbox.InboxError as exc:
        raise SaleRequestError(exc.status, exc.detail) from None
    # #870: a wrong certificate is saved as one, with its number and what it was compared with; the sale is then
    # registered from the same case
    if wrong and document.individual_id is not None:  # saved in another tab
        raise SaleRequestError(409, "Intyget är redan sparat på kaninen. Ladda om sidan.")
    if wrong and uncompared_paper(document, rabbit, number):
        raise SaleRequestError(409, SAVE_PAPER_FIRST)
    _seller_for(rabbit, item)
    try:
        request = _create(
            user,
            herd,
            rabbit,
            None if date_unknown and not decide else _date(sale_date),
            seller_code,
            requested_by=item.sender_user_id,
            item_id=item.id,
            decide=decide,
            signed=signed,
        )
        _paper_saved_first(rabbit, [document], number)  # after _create: under the rabbit's lock
    except SaleRequestError as exc:
        exc.detail = HANDLER_TEXTS.get(exc.detail, exc.detail)
        raise
    sent = {"request": request.id, "number": rabbit.number, "seller": request.from_herd.herd, "document": document.id}
    if kept:
        sent["registry_kept"] = kept
    if wrong:  # #813: a digital certificate's photo, never put on the rabbit: for the case's history
        sent["paper_wrong"] = wrong
    sent["searched"] = number.strip()  # as typed or read: a digital certificate's number gets no copy (_copy_follows)
    if decide:  # _ended finds the document by the event, and closes the item when nothing is left
        inbox.log_event(item, user, SENT, **sent, direct=True, **({"signed": True} if signed else {}))
        # also while the item waits for its other requests, which InboxGrant alone refuses a helper
        grant = inbox.InboxGrant(item, user, document, state=item.state)
        _register(request, user, request.sale_date, manager=True, grant=grant)
        return SaleRequest.get_by_id(request.id)  # _end updated the row, not this instance
    inbox.log_event(item, user, SENT, **sent)
    if item.state != "vantar_uppfodare":
        previous = item.state
        inbox._set_state(item, "vantar_uppfodare")  # pylint: disable=protected-access
        item.save()
        inbox.log_event(item, user, "lage", **{"from": previous, "to": item.state})
    if item.sender_user_id is not None:  # the mail tells; the daily digest never lists a sale request's notices
        inbox.notify(item.sender_user_id, "forsaljning_skickad", None, individual=rabbit.id, mailed=True)
    inbox.mail_sender(  # a sender without an account cannot open Min besättning
        item,
        "forsaljning.skickad",
        {"request_id": request.id, "account": item.sender_user_id is not None or _member_account(item.member_id)},
        dedupe_key=f"forsaljning.skickad:{request.id}",
    )
    return request


def _create(
    user, herd, rabbit, sale_date, seller_code, *, requested_by, item_id=None, decide=False, signed=False
) -> SaleRequest:
    if not isinstance(seller_code, str):
        raise SaleRequestError(400, "Ange säljarens besättning.", field="seller")
    with DB_PROXY.atomic():
        older = list(  # the buyer's waiting requests for the rabbit: those to a herd that no longer holds it give way
            SaleRequest.select().where(
                SaleRequest.individual == rabbit.id, SaleRequest.to_herd == herd.id, SaleRequest.state == "vantar"
            )
        )
        locked = _lock_items(older)  # before the rabbit: the queue's order
        lock_individual_for_edit(rabbit.id)
        rabbit = Individual.get_by_id(rabbit.id)
        seller = _seller(rabbit, herd, waiting=item_id is not None)  # again under the lock
        if seller.herd != seller_code:
            raise SaleRequestError(409, OTHER_SELLER, field="number")
        member = inbox.herd_holder(seller.id)
        why = _unreachable(seller, member)
        if decide and why is None and not signed:  # under the lock: the seller is asked, not passed over
            raise SaleRequestError(409, ASKABLE, field="number")
        # as decides_for_seller: the buyer's genebank. A signature is the herd's in the genebank, never GX1/MX1's.
        if decide and not inbox.manages(user, herd.genebank_id):
            if not signed or why == "utanfor":
                raise SaleRequestError(403, ONLY_MANAGERS)
            if refused_before(rabbit, seller, herd):
                raise SaleRequestError(403, REFUSED_BEFORE)
        undated = sale_date is None
        later = not undated and _registered_since(rabbit.id, sale_date)  # the seller could not approve it (#542)
        if later and signed:
            raise SaleRequestError(400, LATER_THAN_SALE, field="sale_date")
        later = later and not decide
        # undated: judged as sold today, the latest date there is, so only one that no date could save is refused
        day, waiting = sale_date or arsrapport.today(), item_id is not None
        if error := _sale_refused(rabbit, herd, day, user, later=later or undated, waiting=waiting):
            raise SaleRequestError(400, error, field="sale_date")
        proposal = (
            SaleProposal.select()
            .where(SaleProposal.individual == rabbit.id, SaleProposal.state == "foreslagen")
            .first()
        )
        if proposal is not None and proposal.to_herd_id == herd.id:
            # the same sale as purchase_notice matches it: within MATCH_DAYS and no 31/12 between the two dates
            near = undated or (  # the seller has given the date an undated request asks for
                abs((proposal.sale_date - sale_date).days) <= MATCH_DAYS and proposal.sale_date.year == sale_date.year
            )
            if near:
                raise SaleRequestError(409, PROPOSED, field="number", code="foreslagen")
            raise SaleRequestError(409, PROPOSED_OTHER_DATE, field="number", code="foreslagen_annan")
        if proposal is not None:
            raise SaleRequestError(409, PROPOSED_OTHER, field="number", code="foreslagen_annan")
        given_way = [request for request in older if request.from_herd_id != seller.id]
        if given_way and _escalated_meanwhile(given_way, locked):
            raise SaleRequestError(409, ESCALATED_MEANWHILE, field="number")  # its new item: never after the rabbit
        try:
            with DB_PROXY.atomic():
                request = SaleRequest.create(
                    individual=rabbit.id,
                    from_herd=seller.id,
                    to_herd=herd.id,
                    sale_date=sale_date,
                    requested_by=requested_by,
                    inbox_item_id=item_id,
                )
        except IntegrityError:
            raise SaleRequestError(409, WAITING, field="number") from None
        for old in given_way:  # after the new one: an item waiting for both keeps waiting (_ended)
            _end(old, "atertagen", user if user.id is not None else None)  # a link (CodeActor) is no account
        if decide:
            pass  # create_for_item registers it
        elif why is not None or later:
            _escalate(request, why or "finns_kvar", user)
            if why == "saknar_epost" and member is not None and member.user_id is not None and _active(seller):
                # no address in the register, but an account: Min besättning shows the request, the notice says so
                inbox.notify(member.user_id, "forsaljning_begard", None, individual=rabbit.id, mailed=True)
        else:
            if member.user_id is not None:  # the mail tells; the daily digest never lists a sale request's notices
                inbox.notify(member.user_id, "forsaljning_begard", None, individual=rabbit.id, mailed=True)
            _mail("forsaljning.begaran", member, request, user)
    return request


def refused_before(rabbit, seller, herd):
    """The seller, or genbanksansvarig, has said no (`reason`) to this sale, also to a request taken back since."""
    return (
        SaleRequest.select()
        .where(
            SaleRequest.individual == rabbit.id,
            SaleRequest.from_herd == seller.id,
            SaleRequest.to_herd == herd.id,
            SaleRequest.state != "godkand",
            SaleRequest.reason != SOLD_ELSEWHERE,  # null, nobody has said no, is neither
        )
        .exists()
    )


def _active(herd):
    return herd.membership.membership_status == "active"


def _unreachable(seller, member):
    """Why the seller cannot be asked ("utanfor"; "saknar_epost", also an inactive membership: no herd rights)."""
    if seller.herd in OUTSIDE_GENEBANK_HERDS:
        return "utanfor"
    if member is None or not member.email or not _active(seller):
        return "saknar_epost"
    return None


def _escalations(request):
    return InboxItem.select().where(InboxItem.ref_type == KIND, InboxItem.ref_id == request.id)


def escalated(request):
    """The request waits for genbanksansvarig (its escalation item is open)."""
    return _escalations(request).where(InboxItem.state.in_(inbox.OPEN_STATES)).exists()


def _escalate(request, why, user=None, **data):
    """
    The request to the buyer's genebank's managers, once: a kontroll item they decide in, which every end of the
    request closes (_ended). The queue's own actions leave it alone (inbox.DECIDED_ELSEWHERE).
    """
    if _escalations(request).exists():
        return
    buyer = request.to_herd
    item = InboxItem.create(
        kind="kontroll",
        genebank=buyer.genebank_id,
        herd=buyer.id,
        ref_type=KIND,
        ref_id=request.id,
        ref_data={"why": why, **data},
    )
    inbox.log_event(item, None, "inkommen", documents=0)  # nobody sent it: the queue names the buyer herd
    for manager in inbox.queue_workers(item.genebank_id, managers_only=True):
        if user is None or manager.id != user.id:
            inbox.notify(manager, "ny_post", item)


SELLER_MAILS = inbox.SALE_SELLER_MAILS


def _mail(kind, member, request, user, to="member", **params):
    """The mail to `member`, or with `to="user"` to the account that sent the request."""
    if to == "member" and (member is None or not member.email):
        return
    enqueue_mail(
        kind,
        to,
        member.id if to == "member" else request.requested_by_id,
        {"request_id": request.id, **params},
        ref=("sale_request", request.id),
        herd=request.from_herd_id if kind in SELLER_MAILS else request.to_herd_id,
        genebank=request.to_herd.genebank_id,  # the seller's too: rabbits never change genebank
        dedupe_key=f"{kind}:{request.id}" if to == "member" else f"{kind}:{request.id}:user",
        created_by=user.id if user else None,
    )


def _item_ids(requests):
    """The ids of the queue items of `requests`: made from them or escalating them (a purged one is gone)."""
    ids = {r.inbox_item_id for r in requests if r.inbox_item_id is not None}
    if requests:
        escalations = InboxItem.select(InboxItem.id).where(
            InboxItem.ref_type == KIND, InboxItem.ref_id.in_([r.id for r in requests])
        )
        ids |= {item.id for item in escalations}
    return ids


def _lock_items(requests):
    """The queue items of `requests` locked in id order; the ids locked."""
    ids = sorted(_item_ids(requests))
    if ids:
        list(InboxItem.select(InboxItem.id).where(InboxItem.id.in_(ids)).order_by(InboxItem.id).for_update())
    return set(ids)


def _escalated_meanwhile(requests, locked):
    """
    The daily job escalated one of `requests` after their items were locked (while this waited for the rabbit): the
    new item is not locked, and locking it now would invert the queue's order.
    """
    return bool(_item_ids(requests) - locked)


def _locked(request_id, user, side):
    """
    The waiting request for its party `side` ("from_herd", the seller, or "to_herd", the buyer), checked before any
    lock: anyone else gets 404. The buyer's genebank's managers answer for the seller while it is escalated. Then its
    queue items' locks, the rabbit's and the request's own.
    """
    request = SaleRequest.get_or_none(SaleRequest.id == request_id)
    decides = request is not None and side == "from_herd" and decides_for_seller(user, request)
    if request is None or not (user.owns_herd_of(request.from_herd) or user.owns_herd_of(request.to_herd) or decides):
        raise SaleRequestError(404, "Begäran finns inte.")
    if not (user.owns_herd_of(getattr(request, side)) or decides):
        raise SaleRequestError(403, ONLY[side])
    locked = _lock_items([request])
    lock_individual_for_edit(request.individual_id)
    request = SaleRequest.select().where(SaleRequest.id == request_id).for_update().get()
    if request.state != "vantar":
        raise SaleRequestError(409, DECIDED)
    if _escalated_meanwhile([request], locked):
        raise SaleRequestError(409, ESCALATED_MEANWHILE)
    return request


def decides_for_seller(user, request):
    """A manager of the buyer's genebank (or an admin), while the request waits for genbanksansvarig."""
    return inbox.manages(user, request.to_herd.genebank_id) and escalated(request)


# The note on an item's history when its request ends (_ended), and when genbanksansvarig answered.
ENDED = {
    "godkand": "Säljaren har godkänt försäljningen.",
    "avvisad": "Säljaren har avvisat försäljningen.",
    "atertagen": "Begäran är tillbakadragen.",
}
DIRECT = "Genbanksansvarig registrerade försäljningen direkt."  # the item's history: no request was sent (#450)
SIGNED = "Försäljningen registrerades utan fråga till säljaren."  # the event before it tells of the signature (#734)
ENDED_BY_MANAGER = {
    "godkand": "Genbanksansvarig har godkänt försäljningen.",
    "avvisad": "Genbanksansvarig har avvisat försäljningen.",
}


def _end(request, state, user, *, told=False, manager=False, **fields) -> bool:
    """
    A waiting request ends as `state`, the only way one does; `told`: the answer's own mail tells the item's sender;
    `manager`: genbanksansvarig answered in the seller's place. False when it no longer waited.
    """
    ended = SaleRequest.update(
        state=state, decided_by=user.id if user else None, decided_at=inbox.now(), **fields
    ).where(SaleRequest.id == request.id, SaleRequest.state == "vantar")
    if not ended.execute():
        return False
    if state == "atertagen":
        _withdrawn(request, user)
    _ended(request, state, user, told, (ENDED_BY_MANAGER if manager else ENDED)[state])
    return True


RECEIVED = ("sending", "sent", "logged")  # a request mail the seller has, or will have (logged: no mail is sent here)


def _withdrawn(request, user):
    """
    A request taken back, by the buyer or the item's handler: the seller told of it hears it is over (Jonas
    2026-12-09). Its mail still queued never goes. In Stamboken its notice gives way to one that says so, and when
    its mail went, a mail says so too: both to the main member it went to, also if another is the holder now (Codex).
    The seller's own notice only: another buyer's request may wait on the next holder (Codex 2026-12-08).
    """
    mails = MailMessage.select().where(
        MailMessage.kind == "forsaljning.begaran",
        MailMessage.ref_type == "sale_request",
        MailMessage.ref_id == request.id,
    )
    MailMessage.update(status="cancelled", last_error=MAIL_NO_LONGER_RELEVANT).where(
        MailMessage.id.in_(mails.select(MailMessage.id)), MailMessage.status == "queued"
    ).execute()
    went = mails.where(MailMessage.status.in_(RECEIVED), MailMessage.recipient_kind == "member").first()
    seller = Member.get_or_none(Member.id == went.recipient_id) if went else inbox.herd_holder(request.from_herd_id)
    if seller is None:
        return
    if seller.user_id is not None:
        asked = Notice.delete().where(
            Notice.user == seller.user_id,
            Notice.kind == "forsaljning_begard",
            Notice.individual == request.individual_id,
            Notice.created_at >= request.created_at,
        )
        if asked.execute():
            inbox.notify(seller.user_id, "forsaljning_atertagen", None, individual=request.individual_id, mailed=True)
    if went is not None:
        _mail("forsaljning.atertagen", seller, request, user)


def _ended(request, state, user, told, note):
    """
    An open escalation closes ("klar"), with the end in its history.

    The item it was made from (unless purged) gets the end in its history, also when it no longer waits: Ångra then no
    longer puts back a wait that is over. An answer makes the request's document done, with the sale read off it gone,
    unless it was saved and its copy is still to be made. An approval on an open item puts a paper certificate's photo
    on the rabbit instead, and its copy is then still to be made (#602). An item that waited for its requests (no
    question since) waits while one of them does. Otherwise it closes ("klar") once no document is left and none of its
    requests waits, when it waited or its handler has it ("tagen"); it goes back to its handler ("tagen") when it waited
    and the request was taken back or a document is left.
    Otherwise its handler gets a notice. A sender the answer's mail did not tell (an ordinary sale settled it, or the
    sender has no address) gets inlasning.klar.
    """
    for escalation in _escalations(request).where(InboxItem.state.in_(inbox.OPEN_STATES)).for_update():
        previous = escalation.state
        inbox._set_state(escalation, "klar")  # pylint: disable=protected-access
        escalation.save()
        inbox.log_event(escalation, user, ENDED_EVENT, request=request.id, state=state, note=note)
        inbox.log_event(escalation, user, "lage", **{"from": previous, "to": "klar"})
    if request.inbox_item_id is None:
        return
    item = InboxItem.select().where(InboxItem.id == request.inbox_item_id).for_update().first()
    if item is None:
        return
    sent = item.events.where(InboxEvent.kind == SENT, InboxEvent.detail.contains({"request": request.id})).first()
    document = item.documents.where(InboxDocument.id == (sent.detail or {}).get("document")).first() if sent else None
    direct = sent is not None and bool((sent.detail or {}).get("direct"))  # nothing was asked (Jonas 2026-12-08)
    if direct:
        note = SIGNED if sent.detail.get("signed") else DIRECT
    done = {"direct": True} if direct else {}
    if state != "atertagen" and document:  # one dismissed meanwhile too: the answer is its (sold_through_request)
        if (
            document.done_at is None
            and document.individual_id is None
            and _copy_follows(item, document, request, sent, state)
        ):
            # #602: the bought rabbit's photo goes to it, and its masked copy follows, as for a paper on a rabbit
            # that exists ("Pappersintyg på en kanin som finns"): the request was for this rabbit, read off this paper
            # by Stamboken (None): the seller or a page view settled it, nobody saved the paper by hand
            # #870: not when a wrong certificate was saved on the rabbit since the request, nor when the request says
            # that this one is wrong: the sale stands, and the photo is left for its handler to compare
            if wrong_certificate.may_attach(request.individual, sent.detail):
                number = _paper_number(document, request)
                inbox.saved(item, document, None, request.individual, "pappersintyg", number)
            inbox.drop_sale_reading(document)
        elif document.done_at is None and document.individual_id is None:
            document.done_at = inbox.now()
            inbox.drop_sale_reading(document)
        if state == "godkand":  # the photo names them: erasing either finds it (inbox_purge), as inbox.transferred
            document.seller_member = inbox.herd_holder(request.from_herd_id) or document.seller_member
            document.buyer_member = inbox.herd_holder(request.to_herd_id) or document.buyer_member
        document.save()
        done["document"] = document.id  # inbox.sale_ended_since: a reading made meanwhile is not stored
        done["told"] = bool(told)  # the answer's mail told the sender: a copy closing the item later does not again
    inbox.log_event(item, user, ENDED_EVENT, request=request.id, state=state, note=note, **done)
    waited = sent is not None and waits_for_sales(item)
    pending = _waiting_on(item).exists()
    if waited and pending:
        return  # it waits for its other requests (#450)
    left = item.documents.where(InboxDocument.done_at.is_null(True)).exists()
    done_now = state != "atertagen" and not left and not pending and (waited or item.state == "tagen")
    if done_now and not inbox.sale_missing(item):  # #602: another certificate's bought rabbit lacks its sale
        to = "klar"
    elif waited:
        to = "tagen"
    else:
        to = None
    if to != "tagen" and not waited and item.state in inbox.OPEN_STATES:  # it did not wait for this: tell its handler
        if item.assigned_to_id is None:  # or, without one, the genebank's managers (as a reply does)
            for manager in inbox.queue_workers(item.genebank_id, managers_only=True):
                if manager.id != (user and user.id):
                    inbox.notify(manager.id, "svar", item)
        elif item.assigned_to_id != (user and user.id):
            inbox.notify(item.assigned_to_id, "svar", item)
    if to is None:
        return
    previous = item.state
    inbox._set_state(item, to)  # pylint: disable=protected-access
    item.save()
    inbox.log_event(item, user, "lage", **{"from": previous, "to": to})
    if to == "tagen":
        if item.assigned_to_id not in (None, user and user.id):  # not the handler who took it back
            inbox.notify(item.assigned_to_id, "svar", item)
        return
    inbox.tell_closed(item)  # as close_if_done: the same mail whichever closes it (Codex 2026-12-18)
    inbox.release_sender(item)


def _paper_number(document, request):
    """
    The individual number the paper shows (inbox.saved): the reading's own text, when it is the rabbit's number, herd
    and all; None otherwise. A number the reading derived from the register, or the form's, is the register's: the
    copy is then never marked checked against it (confirm_mask).
    """
    fields = (document.proposal or {}).get("fields") or {}
    # a rabbit registered after the reading has its number under paper_number only
    field = fields.get("individual") or fields.get("paper_number")
    if not isinstance(field, dict):
        return None
    shown = field.get("read") or (field.get("value") if field.get("source") == "läst" else None)
    rabbit = request.individual.number
    return rabbit if _normal_number(shown) == _normal_number(rabbit) else None


def _normal_number(text):
    """An individual number as G9001-2511, its herd kept apart ("G12-2111" is not "G1-22111"); None for other text."""
    parts = NUMBER_PARTS.fullmatch(text.strip().upper()) if isinstance(text, str) else None
    return f"{parts[1]}-{parts[2]}" if parts else None


def _copy_follows(item, document, request, sent, state):
    """
    An approved sale from a paper certificate on an open item, its original kept: its copy goes on the rabbit. A
    digital one's never does: marked so, or, with no format set, by _digital_photo. A closed item has no handler to
    make it.
    """
    if state != "godkand" or item.state not in inbox.OPEN_STATES or document.doc_type != "intyg":
        return False
    return _paper(document, request.individual, (sent.detail or {}).get("searched"))


def _paper(document, rabbit, searched):
    """The photo is kept and of a paper certificate: named so, or, with no format set, by _digital_photo."""
    if document.original_path is None or document.cert_format in inbox.DIGITAL_FORMATS:
        return False
    return document.cert_format is not None or not _digital_photo(document, rabbit, searched)


def _digital_photo(document, rabbit, searched):
    """
    By its numbers the photo is of a digital certificate: read or searched by a digital certificate's number, or of a
    rabbit with a digital certificate unless the paper read is its paper one.
    """
    read = _read(document, "paper_certificate")
    if any(digital_holder(n) is not None for n in (read, searched) if isinstance(n, str)):
        return True
    if rabbit.digital_certificate is None:
        return False
    paper = re.sub(r"\s", "", rabbit.certificate or "").upper()
    return not (paper and isinstance(read, str) and re.sub(r"\s", "", read).upper() == paper)


def _member_account(member_id):
    """The member has an account that can log in (Min besättning's link is of use)."""
    return (
        member_id is not None
        and Member.select().join(User).where(Member.id == member_id, User.is_active == True).exists()  # noqa: E712
    )


def _address(value):
    return value.strip().lower() if is_address(value) else None


def _sender_address(item):
    """The address a mail to the item's sender (inbox.sender_recipient, not None) goes to, or None."""
    kind, key = inbox.sender_recipient(item)
    if kind == "inbox_sender":
        return _address(item.sender_address)
    return user_address(User.get_by_id(key)) if kind == "user" else _address(Member.get_by_id(key).email)


def _report_tells(row_id):
    """
    The buyer's submitted report tells of the transfer (#540: arsrapport.kop_godkant, queued by record_sale), so the
    main member's forsaljning.svar is not built (#542): when that mail went, or its build would still send it. One
    cancelled, or no longer built (the report withdrawn, the round closed), leaves forsaljning.svar to tell them.
    So does #584's mail of a litter that waited for the doe (arsrapport.kull_kan_slutforas).
    """
    for kind in ("arsrapport.kop_godkant", "arsrapport.kull_kan_slutforas"):
        told = MailMessage.get_or_none(MailMessage.dedupe_key == f"{kind}:herd_tracking:{row_id}")
        if row_id is None or told is None or told.status in ("cancelled", "failed"):
            continue
        if told.status in ("sent", "logged") or MAIL_KINDS[told.kind].build(told.params) is not None:
            return True
    return False


def _decided(request, user, state, manager=False, **fields):
    """
    The answer, by the seller or `manager`: genbanksansvarig in the seller's place. The buyer's main member, the item's
    sender or the account that asked hear it, and after genbanksansvarig the seller too (Jonas 2026-12-05). The one
    who answered is the request's decided_by, the sale's actor and the user of the items' events: a genbanksansvarig
    who is the buyer may answer too (Jonas 2026-12-05: "de är allsmäktiga").
    """
    member = inbox.herd_holder(request.to_herd_id)
    # always queued: its build gives way to #540's mail of the transfer, if that one tells them (_report_tells)
    _mail("forsaljning.svar", member, request, user, manager=manager, herd_tracking_id=fields.get("herd_tracking_id"))
    mailed = _address(member.email) if member else None
    item = InboxItem.get_or_none(InboxItem.id == request.inbox_item_id) if request.inbox_item_id else None
    sender = inbox.sender_recipient(item) if item else None
    told = False
    if sender is not None:  # the item's sender, unless the main member's mail reached them: the account or address
        address = _sender_address(item)
        if mailed and (sender in (("user", member.user_id), ("member", member.id)) or address == mailed):
            told = True
        elif address is not None:
            inbox.mail_sender(
                item,
                "forsaljning.svar",
                {"request_id": request.id, "manager": manager},
                dedupe_key=f"forsaljning.svar:{request.id}:sender",
            )
            told = True
    elif (
        request.requested_by_id is not None
        and (member is None or member.user_id != request.requested_by_id)
        and (mailed is None or user_address(request.requested_by) != mailed)  # a household's one mailbox: one mail
    ):
        _mail("forsaljning.svar", None, request, user, to="user", manager=manager)  # a family member or keeper asked
    if manager and request.from_herd.herd not in OUTSIDE_GENEBANK_HERDS:  # sold outside: no seller to tell
        _mail("forsaljning.avgjord", inbox.herd_holder(request.from_herd_id), request, user)
    _end(request, state, user, told=told, manager=manager, **fields)
    if manager and state == "godkand" and request.from_herd.herd not in OUTSIDE_GENEBANK_HERDS:
        seller = inbox.herd_holder(request.from_herd_id)  # in Stamboken too, also without an address (Jonas 2026-12-07)
        if seller is not None and seller.user_id not in (None, user.id) and _active(request.from_herd):
            inbox.notify(seller.user_id, "forsaljning_registrerad", None, individual=request.individual_id, mailed=True)
    if request.requested_by_id is not None:
        notice = "forsaljning_godkand" if state == "godkand" else "forsaljning_avvisad"
        inbox.notify(request.requested_by_id, notice, None, individual=request.individual_id, mailed=True)


SOLD_ELSEWHERE = "Kaninen såldes till en annan besättning."  # never which one (#542)


def _settle_sold(requests, user=None):
    """
    Waiting requests whose rabbit the seller sold the ordinary way (Sälj individ): to the buyer, approved with that
    sale, not a second one; to another herd, not approved (SOLD_ELSEWHERE). The buyer is told either way, as by an
    answer (stamboken-main 2026-12-15, #542). Returns the ids settled.
    """
    settled = []
    for request in requests:
        if not _moved_on(request):
            continue
        try:
            with DB_PROXY.atomic():  # the queue's order: item, rabbit, request; then look again
                locked = _lock_items([request])
                lock_individual_for_edit(request.individual_id)
                request = SaleRequest.select().where(SaleRequest.id == request.id).for_update().get()
                if request.state != "vantar" or _escalated_meanwhile([request], locked):
                    continue  # escalated meanwhile: the next listing or opening settles it
                if _settle_locked(request, user):
                    settled.append(request.id)
        except HerdTrackingError:
            continue  # the rabbit changed meanwhile: the next listing or opening settles it
    return settled


def _settle_locked(request, user):
    """
    Under the queue's locks: a request whose rabbit stands with the buyer ends approved with that sale, dated as it
    is; one whose rabbit went to another herd ends not approved.
    """
    if not _moved_on(request):
        return False
    holder = current_holder_row(request.individual_id)  # None: back in its origin herd, the buyer's
    if request.inbox_item_id is not None:  # sent from a queue item: the item tells its sender, and its handler acts
        dated = {}
        if request.sale_date is None:  # #761: the sale's own date, not a later Finns kvar's
            holder = (
                HerdTracking.select()
                .where(
                    HerdTracking.individual == request.individual_id,
                    HerdTracking.herd == request.to_herd_id,
                    HerdTracking.kind.in_(("TRANSFER", "CORRECTION")),
                    ht_not_voided(),
                )
                .order_by(*ht_order_desc())
                .first()
            )
            dated = {"sale_date": holder and holder.herd_tracking_date}
        return _sold_to_buyer(request) and _end(
            request, "godkand", user, herd_tracking_id=holder and holder.id, **dated
        )
    if not _sold_to_buyer(request):
        _decided(request, user, "avvisad", reason=SOLD_ELSEWHERE)
        return True
    moved = {"herd_tracking_id": holder.id, "sale_date": holder.herd_tracking_date} if holder else {}
    _decided(request, user, "godkand", **moved)
    return True


def _moved_on(request):
    """The rabbit no longer stands with the seller: sold the ordinary way, to the buyer or to another herd."""
    holder = Individual.get_by_id(request.individual_id).current_herd
    return holder is not None and holder.id != request.from_herd_id


def _sold_to_buyer(request):
    """The rabbit stands in the buyer's herd, by the rule approve's MOVED goes by (Individual.current_herd)."""
    return Individual.get_by_id(request.individual_id).current_herd.id == request.to_herd_id


def approve(user, request_id, sale_date=None, as_manager=False) -> SaleRequest:
    """
    The seller's own sale (record_sale, under the policy as any sale of theirs), dated the request's day or the
    seller's correction. A refusal by the register leaves the request waiting, for a correction or a rejection. A
    seller whose own later row stands in the way (Finns kvar on 31/12) hands it to genbanksansvarig, committed before
    the refusal (#542).
    """
    sale_date = _date(sale_date) if sale_date is not None else None
    with DB_PROXY.atomic():
        request = _locked(request_id, user, "from_herd")
        seller = request.from_herd
        # from the queue (`as_manager`) a genbanksansvarig holding the seller herd answers in the seller's place
        manager = not user.owns_herd_of(seller) or (as_manager and decides_for_seller(user, request))
        if _sold_to_buyer(request) and _settle_sold([request], user):  # moved elsewhere: MOVED below
            return SaleRequest.get_by_id(request.id)
        rabbit = Individual.get_by_id(request.individual_id)
        if rabbit.current_herd.id != seller.id:
            raise SaleRequestError(409, MOVED_FROM_SELLER if manager else MOVED)
        if not rabbit.alive:  # died since the request; record_sale would move it
            raise SaleRequestError(409, DEAD)
        when = sale_date or request.sale_date
        if when is None:
            raise SaleRequestError(400, NO_DATE, field="sale_date")
        later = not manager and _registered_since(rabbit.id, when)
        waiting = request.inbox_item_id is not None
        if error := _sale_refused(rabbit, request.to_herd, when, user, later=later, waiting=waiting):
            raise SaleRequestError(400, error, field="sale_date")
        if later:  # the seller's own date, when it differs from the buyer's, for genbanksansvarig to see
            _to_manager(request, "finns_kvar", user, seller_date=when if when != request.sale_date else None)
        else:
            _register(request, user, when, manager)
    if later:
        raise SaleRequestError(409, LATER_EVENT, field="sale_date")
    return SaleRequest.get_by_id(request.id)


def _register(request, user, when, manager, grant=None):
    """
    The sale itself, dated `when` (IndividualRefused, HerdTrackingError), and the request approved with it. A sale
    registered from an item's certificate (`grant`) is traced to it, so the item is kept (inbox.saved_items).
    """
    record_sale(user, request.individual_id, request.to_herd.herd, when.isoformat(), grant=grant, notify=True)
    holder = current_holder_row(request.individual_id)
    _decided(request, user, "godkand", manager=manager, sale_date=when, herd_tracking_id=holder.id)


def _to_manager(request, why, user, seller_date=None):
    """
    The seller's answer is a conflict genbanksansvarig decides (#542, Jonas 2026-12-15): the request keeps waiting and
    goes to them, or, already there, says why now, with the date the seller gave. Under _locked's locks, its
    escalation's among them.
    """
    data = {"seller_date": seller_date.isoformat()} if seller_date else {}
    escalation = _escalations(request).where(InboxItem.state.in_(inbox.OPEN_STATES)).first()
    if escalation is None:
        _escalate(request, why, user, **data)
        return
    kept = {key: value for key, value in (escalation.ref_data or {}).items() if key != "seller_date"}
    escalation.ref_data = {**kept, "why": why, **data}
    escalation.save()
    inbox.log_event(escalation, user, "saljaren_svarade", why=why)
    # its handler, or without one the genebank's managers, hear the seller's answer (as _ended tells them)
    handlers = [escalation.assigned_to_id] if escalation.assigned_to_id else []
    for handler in handlers or [m.id for m in inbox.queue_workers(escalation.genebank_id, managers_only=True)]:
        if handler != user.id:
            inbox.notify(handler, "svar", escalation)


def reject(user, request_id, reason, as_manager=False) -> SaleRequest:
    """
    The seller's no, with the reason: genbanksansvarig decides it (_to_manager), and the buyer hears the end. Their
    no in the seller's place ends the request, and the buyer is told the reason.
    """
    reason = reason.strip() if isinstance(reason, str) else ""
    if not reason:
        raise SaleRequestError(400, NO_REASON, field="reason")
    if len(reason) > REASON_MAX:
        raise SaleRequestError(400, f"Skälet får vara högst {REASON_MAX} tecken.", field="reason")
    try:  # the buyer reads it, as a report's reasons are read (arsrapport._text)
        reject_contact_details(reason)
    except HerdTrackingInvalid:
        raise SaleRequestError(400, "Skriv inga telefonnummer eller e-postadresser här.", field="reason") from None
    with DB_PROXY.atomic():
        request = _locked(request_id, user, "from_herd")
        if _sold_to_buyer(request):  # the list settles it as approved
            raise SaleRequestError(409, "Kaninen står redan i köparens besättning. Ladda om sidan.")
        # a genbanksansvarig who holds the seller herd decides it from the queue only (`as_manager`), not by a no again
        if user.owns_herd_of(request.from_herd) and not (as_manager and decides_for_seller(user, request)):
            SaleRequest.update(reason=reason).where(SaleRequest.id == request.id).execute()
            _to_manager(request, "avvisad", user)
        else:
            _decided(request, user, "avvisad", manager=True, reason=reason)
    return SaleRequest.get_by_id(request.id)


def retract(user, request_id) -> None:
    """The buyer takes the request back while it waits; the seller is told it is over (_withdrawn)."""
    with DB_PROXY.atomic():
        request = _locked(request_id, user, "to_herd")
        if _sold_to_buyer(request):  # the list settles it as approved
            raise SaleRequestError(409, "Kaninen står redan i din besättning. Ladda om sidan.")
        _end(request, "atertagen", user)


def retract_for_item(user, item, request_id) -> None:
    """
    The item's handler takes back a request made from it while it waits (Jonas 2026-12-07): one sent by mistake, for
    the wrong rabbit or from an item that is junk. The seller is told it is over, as when the buyer takes it back
    (_withdrawn). The item goes back to its handler, who sends another or closes it, and the certificate is free
    again. The caller holds the item's lock.
    """
    inbox.require_handler(item, user)
    request = SaleRequest.get_or_none(SaleRequest.id == request_id, SaleRequest.inbox_item_id == item.id)
    if request is None:
        raise SaleRequestError(404, "Begäran finns inte.")
    if not inbox.can_handle(user, request.to_herd.genebank_id):  # the item may have moved to another genebank since
        raise SaleRequestError(403, "Begäran gäller en annan genbank.")
    locked = _lock_items([request])  # its escalation's too, in the queue's order
    lock_individual_for_edit(request.individual_id)
    request = SaleRequest.select().where(SaleRequest.id == request.id).for_update().get()
    if request.state != "vantar":
        raise SaleRequestError(409, DECIDED)
    if _escalated_meanwhile([request], locked):
        raise SaleRequestError(409, ESCALATED_MEANWHILE)
    if _sold_to_buyer(request):  # the list settles it as approved
        raise SaleRequestError(409, "Kaninen står redan i köparens besättning. Ladda om sidan.")
    _end(request, "atertagen", user)


def _json(request, side, escalated_ids=frozenset()):
    """
    A row of Min besättning's list; the other party's herd, and for the seller the buyer's main member (12-05), and
    whether it waits for genbanksansvarig.
    """
    other = request.to_herd if side == "seller" else request.from_herd
    return {
        "escalated": request.id in escalated_ids,
        "id": request.id,
        "number": request.individual.number,
        "name": request.individual.name,
        "sale_date": request.sale_date.isoformat() if request.sale_date else None,  # #761
        "state": request.state,
        "reason": request.reason if side == "seller" or request.state == "avvisad" else None,  # #542: the seller's no
        "herd": other.herd,
        "holder_name": holder_name(other) if side == "seller" else None,
        "created_at": request.created_at.isoformat(),
    }


def report_requests(herd, year):
    """
    ReportView.kopbegaranden (#542): the herd's requests as the buyer dated in the report's year, made in the report or
    in Min besättning, oldest first. Ones the seller sold the ordinary way are settled first. The reason only of a no
    that ended it: the seller's no waits for genbanksansvarig. A waiting one without a date (#761) is shown too: it
    may be of the year, but is counted in none (waiting_counts, arsrapport._waiting_rabbits_by_herd).
    """
    undated = SaleRequest.sale_date.is_null(True) & (SaleRequest.state == "vantar")
    mine = SaleRequest.select().where(
        SaleRequest.to_herd == herd.id,
        SaleRequest.sale_date.between(date(year, 1, 1), date(year, 12, 31)) | undated,
    )
    _settle_sold(mine.where(SaleRequest.state == "vantar"))
    rows = list(mine.order_by(SaleRequest.id))
    ids = {request.id for request in rows if escalated(request)} if rows else set()
    return [
        {
            "id": request.id,
            "number": request.individual.number,
            "name": request.individual.name,
            "seller": request.from_herd.herd,
            "date": request.sale_date.isoformat() if request.sale_date else None,
            "state": request.state,
            "escalated": request.id in ids,
            "reason": request.reason if request.state == "avvisad" else None,
        }
        for request in rows
    ]


def waiting_counts(herd_ids, year):
    """The status view's kop_anmalt for köpbegäran (#542): the herds' waiting requests as the buyer, dated in `year`."""
    query = (
        SaleRequest.select(SaleRequest.to_herd, fn.COUNT(SaleRequest.id))
        .where(
            SaleRequest.to_herd.in_(sorted(herd_ids)),
            SaleRequest.state == "vantar",
            SaleRequest.sale_date.between(date(year, 1, 1), date(year, 12, 31)),
        )
        .group_by(SaleRequest.to_herd)
    )
    return Counter(dict(query.tuples()))


def listing(user, herd_code):
    """The herd's waiting requests as the seller (to answer), and as the buyer: waiting or decided lately."""
    herd = _herd(user, herd_code)
    waiting = (SaleRequest.from_herd == herd.id) | (SaleRequest.to_herd == herd.id)
    _settle_sold(SaleRequest.select().where(waiting, SaleRequest.state == "vantar"))
    since = inbox.now() - timedelta(days=SHOWN_DAYS)
    to_answer = SaleRequest.select().where(SaleRequest.from_herd == herd.id, SaleRequest.state == "vantar")
    sent = SaleRequest.select().where(
        SaleRequest.to_herd == herd.id,
        (SaleRequest.state == "vantar")
        | ((SaleRequest.state.in_(("godkand", "avvisad"))) & (SaleRequest.decided_at >= since)),
    )
    open_items = InboxItem.select(InboxItem.ref_id, InboxItem.ref_data).where(
        InboxItem.ref_type == KIND,
        InboxItem.state.in_(inbox.OPEN_STATES),
        InboxItem.ref_id.in_(SaleRequest.select(SaleRequest.id).where(waiting)),
    )
    ids = {item.ref_id: (item.ref_data or {}).get("why") for item in open_items}
    return {
        "to_answer": [_json(r, "seller", ids) for r in to_answer.order_by(SaleRequest.id)],
        "sent": [_json(r, "buyer", ids) for r in sent.order_by(SaleRequest.id)],
    }


@mail_kind("forsaljning.begaran", priority=1, category="T")
def _request_mail(params):
    """To the seller herd's main member while the request waits: who asks, for which rabbit and day."""
    request = SaleRequest.get_or_none(SaleRequest.id == params["request_id"])
    if request is None or request.state != "vantar":
        return None
    return {
        "number": request.individual.number,
        "name": request.individual.name or "",
        "herd": request.from_herd.herd,
        "buyer_herd": request.to_herd.herd,
        "buyer_name": holder_name(request.to_herd) or "",
        "datum": _sv(request.sale_date),
    }


@mail_kind("forsaljning.atertagen", priority=1, category="T")
def _withdrawn_mail(params):
    """To the seller herd's main member: the request it was mailed is taken back, nothing to do (Jonas 2026-12-09)."""
    request = SaleRequest.get_or_none(SaleRequest.id == params["request_id"])
    if request is None or request.state != "atertagen":
        return None
    return {
        "number": request.individual.number,
        "name": request.individual.name or "",
        "herd": request.from_herd.herd,
    }


@mail_kind("forsaljning.svar", priority=1, category="T")
def _answer_mail(params):
    """To the buyer herd's main member once the seller has answered: approved, or rejected with the reason."""
    request = SaleRequest.get_or_none(SaleRequest.id == params["request_id"])
    if request is None or request.state not in ("godkand", "avvisad"):
        return None
    if _report_tells(params.get("herd_tracking_id")):  # the main member's: #540's mail tells them instead
        return None
    # the request's own: only the main member's mail carries it, but every recipient's gives way
    moved = HerdTracking.get_or_none(HerdTracking.id == request.herd_tracking_id)
    if moved is not None and moved.voided_at is not None:  # the transfer undone or corrected before the mail went
        return None
    direct = _direct(request)
    return {
        "number": request.individual.number,
        "seller_herd": request.from_herd.herd,
        "herd": request.to_herd.herd,
        "approved": request.state == "godkand",
        "reason": request.reason or "",
        "datum": _sv(request.sale_date),
        "manager": params.get("manager", False),
        "direct": direct is not None,
        "signed": bool(direct and direct.get("signed")),
    }


def _direct(request):
    """The event of a sale registered from its item at once (#479, #734), nothing asked: its detail, else None."""
    return (
        InboxEvent.select(InboxEvent.detail)
        .where(
            InboxEvent.item == request.inbox_item_id,
            InboxEvent.kind == SENT,
            InboxEvent.detail.contains({"request": request.id, "direct": True}),
        )
        .scalar()
    )


def _waiting_on(item):
    mine = (SaleRequest.id == item.ref_id) if item.ref_type == KIND else (SaleRequest.inbox_item_id == item.id)
    return SaleRequest.select().where(mine, SaleRequest.state == "vantar")


def waits_for_seller(item):
    """The item waits for the answer to a request made from it, or is the open escalation of one."""
    waiting = item.state in inbox.OPEN_STATES if item.ref_type == KIND else item.state == "vantar_uppfodare"
    return waiting and _waiting_on(item).exists()


def waits_for_sales(item):
    """
    The item waits for the requests made from it: no question asked since the last (#450). Its handler may ask for
    its other certificates meanwhile, and it waits until every request is answered (_ended).
    """
    if item.state != "vantar_uppfodare":
        return False
    last = item.events.where(InboxEvent.kind.in_(("fraga", SENT))).order_by(InboxEvent.id.desc()).first()
    return last is not None and last.kind == SENT


def lock_for_open(item):
    """
    Opening `item`, which waits for a request (waits_for_seller): the items of its requests, itself among them, locked
    in id order before the caller's own lock of it, so that an escalation is never locked before the item it came
    from.
    """
    _lock_items(list(_waiting_on(item)))


def settle_item(item):
    """
    Opening a waiting item settles its request when the seller sold the rabbit to the buyer the ordinary way (as a
    purchase notice closes itself); the caller holds the item's lock.
    """
    _settle_sold(list(_waiting_on(item)))


def escalation_json(item, user):
    """
    The escalation item's request, as its seller sees it (the buyer's herd and main member) with the seller's herd,
    why it came here and whether `user` answers it now.
    """
    request = SaleRequest.get_or_none(SaleRequest.id == item.ref_id)
    if request is None:
        return None
    decides = request.state == "vantar" and decides_for_seller(user, request)
    data = _json(request, "seller", {request.id} if escalated(request) else frozenset())
    return {
        **data,
        # the seller's reason is genbanksansvarig's to read (#542); a decided no's is the buyer's too
        "reason": data["reason"] if decides or request.state == "avvisad" else None,
        "seller": request.from_herd.herd,
        "why": WHY.get((item.ref_data or {}).get("why")),
        "seller_date": (item.ref_data or {}).get("seller_date") if decides else None,
        "decides": decides,
    }


def _askable(item, document):
    """
    Whether the handler may ask for a sale from `document`: a certificate of an item in a genebank, not dismissed or
    answered, and not of another feature (ref_type: a purchase notice, a change of sex, a report photo) or an item with
    a yearly report form, whose waiting the report reads.
    """
    if item.ref_type is not None or item.genebank_id is None or document.doc_type != "intyg":
        return False
    if document.done_at is not None and not document.public_path:
        return False  # dismissed, or its request answered
    if document.herd_tracking_id is not None or inbox.sold_through_request(document):
        return False  # one certificate, one sale: one saved from it, or its request approved (v2.32.0 reopened some)
    return not item.documents.where(InboxDocument.doc_type == "arsblankett").exists()


def _read(document, key):
    """What the reading has for `key`: its value, or what it saw where it was unsure."""
    fields = (document.proposal or {}).get("fields") if isinstance(document.proposal, dict) else None
    field = (fields or {}).get(key) if isinstance(fields, dict) else None
    return (field.get("value") or field.get("read")) if isinstance(field, dict) else None


def _read_rabbit(item, document):
    """
    The rabbit of the item's genebank that `document`'s reading names, by number or else by certificate number,
    looked up now: the stored reading may be old. None also when the name read speaks against it (#842): the handler
    then searches.
    """
    for key in ("individual", "paper_certificate"):
        rabbit = _rabbit_by(_read(document, key), item.genebank_id)
        if rabbit is not None:  # a number refused by the name is not replaced by another rabbit
            return None if inbox_proposal.name_against(rabbit, _read(document, "name")) else rabbit
    return None


def name_refused(item, document):
    """
    Whether the name read speaks against the rabbit the number read off `document` is (#842): no rabbit is chosen,
    whoever holds that one, and the handler is still told that a sale may be missing.
    """
    if item.herd_id is None or document.individual_id is not None or not _askable(item, document):
        return False
    if document.id in from_colleague(item):  # #701: nothing bought is assumed
        return False
    for key in ("individual", "paper_certificate"):
        rabbit = _rabbit_by(_read(document, key), item.genebank_id)
        if rabbit is not None:
            return inbox_proposal.name_against(rabbit, _read(document, "name"))
    return False


def purchase_holder(item):
    """
    #911: what Stamboken has of the rabbit the sender of an uploaded purchase named: the herd holding it and since
    when, and whether the number written is its certificate's. None for another item, and a rabbit Stamboken lacks.
    """
    if not purchase_notice.sent(item) or item.state in inbox.CLOSED_STATES:
        return None
    written = item.ref_data["number"]
    rabbit = _rabbit_by(written, item.genebank_id)
    holder = rabbit.current_herd if rabbit is not None else None
    if holder is None:
        return None
    # the buyer has had it, so the sale is done with; or the case's certificate is of another rabbit
    had = (HerdTracking.individual == rabbit.id) & (HerdTracking.herd == item.herd_id) & ht_not_voided()
    bound = {b for document in item.documents if (b := inbox.bound_rabbit(document)) is not None}
    if holder.id != item.herd_id and HerdTracking.select().where(had).exists() or bound - {rabbit.id}:
        return None
    since = None  # None: in the herd it was born in
    rows = HerdTracking.select().where(HerdTracking.individual == rabbit.id, ht_not_voided())
    for row in rows.order_by(*ht_order_desc()):  # back to when the holding began: an attestation is no transfer
        if row.herd_id != holder.id:
            break
        since = row.herd_tracking_date
    written = re.sub(r"\s", "", written).upper()
    certificates = (re.sub(r"\s", "", rabbit.certificate or "").upper(), str(rabbit.digital_certificate))
    return {
        "number": rabbit.number,
        "herd": holder.herd,
        "since": since.isoformat() if since is not None else None,
        "certificate_number": written in certificates,
        "askable": _unreachable(holder, inbox.herd_holder(holder.id)) is None,
    }


def _held(item, document):
    """
    (the rabbit `document`'s certificate is of, the herd holding it) when that is not the item's herd; None otherwise,
    and when _askable says no. The rabbit is the document's own, or else _read_rabbit's.
    """
    if not _askable(item, document):
        return None
    if document.individual_id is not None:
        number = Individual.select(Individual.number).where(Individual.id == document.individual_id).scalar()
        rabbit = _in_genebank(number, item.genebank_id)
    else:
        rabbit = _read_rabbit(item, document)
    holder = rabbit.current_herd if rabbit is not None else None
    if holder is None or holder.id == item.herd_id:
        return None
    return rabbit, holder


def _waiting_from(item, document):
    """The latest request the handler sent from `document`, while it waits; None otherwise."""
    for event in item.events.where(InboxEvent.kind == SENT).order_by(InboxEvent.id.desc()):
        if (event.detail or {}).get("document") == document.id:
            request = SaleRequest.get_or_none(SaleRequest.id == event.detail.get("request"))
            return request if request is not None and request.state == "vantar" else None
    return None


def _sent_for(item, document):
    """
    The rabbit and seller of _waiting_from's request, to the item's herd from the herd that still holds the rabbit;
    None otherwise, and the document shows the rabbit where it is now: a new request to its holder replaces it.
    """
    request = _waiting_from(item, document)
    if request is None or request.to_herd_id != item.herd_id:
        return None
    rabbit = request.individual
    holder = rabbit.current_herd
    return (rabbit, holder) if holder is not None and holder.id == request.from_herd_id else None


def _held_json(item, rabbit, holder, user):
    """
    The rabbit, the herd holding it and the request waiting for it to the item's herd, as the item shows them to
    `user`. `decides`: a request would go to genbanksansvarig, and `user` is one, who registers the sale directly
    (#450); a waiting request at genbanksansvarig is answered on the item by one (`request`, as escalation_json's)
    when the item made it, and otherwise on its escalation (`item`).
    """
    waiting = (
        SaleRequest.select()
        .where(  # one to a former holder gives way to a new request
            SaleRequest.individual == rabbit.id,
            SaleRequest.from_herd == holder.id,
            SaleRequest.to_herd == item.herd_id,
            SaleRequest.state == "vantar",
        )
        .first()
        if item.herd_id is not None
        else None
    )
    manager = item.herd_id is not None and inbox.manages(user, item.herd.genebank_id)
    certified = rabbit.certificate or rabbit.digital_certificate or inbox.rabbits_waiting_for_paper([rabbit.id])
    if waiting is not None:
        escalation = _escalations(waiting).where(InboxItem.state.in_(inbox.OPEN_STATES)).first()  # as escalated()
        own = waiting.inbox_item_id == item.id  # an answer here ends its document; another's is answered there
        answers = escalation is not None and manager
        why = (escalation.ref_data or {}) if escalation else {}
        seller_date = why.get("seller_date")
        waiting = {
            "id": waiting.id,
            "herd": waiting.from_herd.herd,
            "escalated": escalation is not None,
            "from_item": own,  # its handler may take it back (retract_for_item)
            "undated": waiting.sale_date is None and seller_date is None,  # #761
            "request": (
                {
                    **_json(waiting, "seller", {waiting.id}),
                    "seller": holder.herd,
                    "why": WHY.get(why.get("why")),
                    "seller_date": seller_date,
                }
                if answers and own
                else None
            ),
            "item": escalation.id if answers and not own else None,
        }
    return {
        "id": rabbit.id,  # its number may pass to another: sent back as compared_rabbit
        "number": rabbit.number,
        "name": rabbit.name,
        "herd": holder.herd,
        "decides": manager and waiting is None and _unreachable(holder, inbox.herd_holder(holder.id)) is not None,
        "waiting": waiting,
        **({} if certified else {"uncertified": True}),
    }


def sender_works_queue(item):
    """
    #701: a colleague sent the item in (papers missing in the register), so no rabbit in it is assumed bought. An
    upload only for the colleague's own herd, by id (the other genebank may have the code): one made for a member
    is the member's, as is one with no herd (Jonas 2026-12-25). As judged when it came in: the address is forgotten
    and roles change later; an older item is judged now. The herd is the item's now. A purchase announced in the
    report (#542) is one, whoever sent it.
    """
    if purchase_notice.sent(item):
        return False
    arrived = item.events.where(InboxEvent.kind == "inkommen").first()
    detail = (arrived.detail or {}) if arrived is not None else {}
    colleague = detail.get("colleague")
    if colleague is None:
        colleague = inbox.is_colleague(item)
    own = detail.get("own_herds")
    if own is None and item.sender_user_id is not None:
        own = item.sender_user.owned_herd_ids()
    if own is None:  # mail: the colleague's own, or passed on by them
        return colleague
    return colleague and item.herd_id in own


def from_colleague(item):
    """
    The ids of the item's documents a colleague sent (#701): all of them when the item is theirs, except those someone
    else added by replying. Nothing on them is assumed bought. The breeder's new photo of one of them, asked for as it
    was wrong (#832), is as the one it replaces.
    """
    if not sender_works_queue(item):
        return set()
    replied, asked = set(), {}
    for event in item.events.where(InboxEvent.kind.in_(("fraga", "svar"))).order_by(InboxEvent.id):
        detail = event.detail or {}
        if event.kind == "fraga":
            asked[event.id] = detail.get("new_paper_for")
        elif detail.get("colleague") is False:
            replaced = {asked.get(detail.get("question"))}
            if rabbit := detail.get(
                "corrects"
            ):  # #878: put in without a letter, it replaces the wrong one all the same
                replaced = {d.id for d in item.documents if d.individual_id == rabbit} - {*detail["documents"]}
            if replaced <= {None, *replied}:
                replied.update(detail.get("documents", []))
    return {document.id for document in item.documents} - replied


def sales_missing(item):
    """
    [(document, rabbit, holder)] of the certificates whose rabbit another herd holds now and the item's herd never has
    held (#602): its sale to the item's herd is not registered, or was voided, and the item does not close meanwhile.
    The rabbit is the one the document was saved, sold or asked for with (inbox.bound_rabbit), else the one its reading
    names. A document dismissed, or done by its request's answer without a copy (a no, or a digital certificate's yes,
    whose sale is checked all the same), counts no more; nor one whose request was answered no since it was last saved:
    the seller's no stands, until the document is saved again. A request still waiting holds the item by itself
    (inbox.sales_waiting); an item with no herd buys nothing, and another feature's item or a yearly report's is not the
    queue's to hold (_askable).
    """
    if item.herd_id is None or item.ref_type is not None or item.genebank_id is None:
        return []
    if item.documents.where(InboxDocument.doc_type == "arsblankett").exists():
        return []
    answers, saved = inbox.answers_and_saves(item)
    missing, colleagues = [], from_colleague(item)
    for document in item.documents.where(InboxDocument.doc_type == "intyg").order_by(InboxDocument.id):
        at, answer = answers.get(document.id, (0, {}))
        # #701: nothing assumed bought; a sale registered or approved through the document is no assumption
        if document.id in colleagues and document.herd_tracking_id is None and answer.get("state") != "godkand":
            continue
        if answer.get("state") == "avvisad" and at > saved.get(document.id, 0):
            continue  # the seller's no stands, until the document is saved again
        nothing_on_it = document.individual_id is None and document.herd_tracking_id is None
        if document.done_at is not None and not document.public_path and nothing_on_it:
            if answer.get("state") != "godkand":  # dismissed; an approved one's sale is checked as any other
                continue
        bound = inbox.bound_rabbit(document)
        if bound is not None:
            number = Individual.select(Individual.number).where(Individual.id == bound).scalar()
            rabbit = _in_genebank(number, item.genebank_id)
        else:
            rabbit = _read_rabbit(item, document)
        holder = rabbit.current_herd if rabbit is not None else None
        # its breeder's (origin_herd, held from birth also without a row, as current_herd reads it) is no purchase
        if holder is None or item.herd_id in (holder.id, rabbit.origin_herd_id):
            continue
        rows = (HerdTracking.individual == rabbit.id) & (HerdTracking.herd == item.herd_id) & ht_not_voided()
        if not HerdTracking.select().where(rows).exists():  # else sold on: the sender sold it
            missing.append((document, rabbit, holder))
    return missing


def sale_missing(item):
    """The first of sales_missing, or None."""
    missing = sales_missing(item)
    return missing[0] if missing else None


def held_elsewhere(item, documents, user):
    """
    {document id: _held's rabbit}: the number, name and herd holding it, and the request waiting for it to the item's
    herd. Register data: for those who work the item's genebank only.
    """
    found = {}
    for document in documents:
        sent = _sent_for(item, document)
        if (held := sent or _held(item, document)) is None:
            continue
        # #870: a photo to be saved and compared first (_paper_saved_first) is not shown as a purchase
        if sent or not (uncompared_paper(document, held[0], None) and not wrong_certificate.may_attach(held[0])):
            found[document.id] = _held_json(item, *held, user)
    return found


@mail_kind("forsaljning.skickad", priority=1, category="T")
def _sent_mail(params):
    """
    To the queue item's sender: the handler asked the seller, or genbanksansvarig; or to the buyer herd's main member
    for Anmäl köp in the report (#542). Only while the request waits.
    """
    request = SaleRequest.get_or_none(SaleRequest.id == params["request_id"])
    if request is None or request.state != "vantar":
        return None
    escalation = _escalations(request).first()
    return {
        "escalated": escalation is not None,
        "later": escalation is not None and (escalation.ref_data or {}).get("why") == "finns_kvar",
        "outside": request.from_herd.herd in OUTSIDE_GENEBANK_HERDS,
        "number": request.individual.number,
        "name": request.individual.name,
        "seller_herd": request.from_herd.herd,
        "herd": request.to_herd.herd,
        "account": params.get("account", True),
        "undated": request.sale_date is None,
        "report": params.get("report", False),  # Anmäl köp in the report (#542), not a certificate sent in
    }


@mail_kind("forsaljning.paminnelse", priority=1, category="T")
def _reminder_mail(params):
    """To the seller herd's main member REMIND_DAYS after the request, while it waits for them."""
    request = SaleRequest.get_or_none(SaleRequest.id == params["request_id"])
    if request is None or request.state != "vantar" or escalated(request):
        return None
    return {**_request_mail(params), "deadline": sv_date(_escalates_on(request))}


@mail_kind("forsaljning.avgjord", priority=1, category="T")
def _decided_mail(params):
    """To the seller herd's main member: genbanksansvarig answered in their place, or the sale they signed is in."""
    request = SaleRequest.get_or_none(SaleRequest.id == params["request_id"])
    if request is None or request.state not in ("godkand", "avvisad"):
        return None
    moved = HerdTracking.get_or_none(HerdTracking.id == request.herd_tracking_id)
    sale = _current_sale(moved)  # corrected before the mail went: as it is now
    if moved is not None and sale is None:  # undone
        return None
    escalation = _escalations(request).first()
    return {
        "signed": bool((_direct(request) or {}).get("signed")),
        "number": request.individual.number,
        "herd": request.from_herd.herd,
        "buyer_herd": request.to_herd.herd,
        "approved": request.state == "godkand",
        "datum": _sv(sale.herd_tracking_date if sale else request.sale_date),
        "late": escalation is not None and (escalation.ref_data or {}).get("why") == "frist",
        "rejected": escalation is not None and (escalation.ref_data or {}).get("why") == "avvisad",  # #542
        "later": escalation is not None and (escalation.ref_data or {}).get("why") == "finns_kvar",
        "days": ESCALATE_DAYS,
    }


def _day(moment):
    """The Swedish calendar day of a timestamp: the deadlines count those."""
    return moment.astimezone(STOCKHOLM).date()


def _escalates_on(request):
    """The day the daily job takes a request its seller has not answered to genbanksansvarig."""
    return _day(request.created_at) + timedelta(days=ESCALATE_DAYS)


def run_deadlines(now):
    """
    The daily job (herdbook.py, #374 step 3), by Swedish days from the request's day: a request waiting for its seller
    REMIND_DAYS reminds them, once (the mail's dedupe key), and one waiting ESCALATE_DAYS goes to genbanksansvarig, as
    does at once one whose seller can no longer be asked. One the seller sold the ordinary way is settled instead.
    Each under the queue's locks, and looked at there; one that fails is logged and the others go on.
    """
    waiting = SaleRequest.select().where(SaleRequest.state == "vantar")  # escalated ones too: an ordinary sale settles
    for request in list(waiting.order_by(SaleRequest.id)):
        try:
            with DB_PROXY.atomic():
                _lock_items([request])
                lock_individual_for_edit(request.individual_id)
                request = SaleRequest.select().where(SaleRequest.id == request.id).for_update().get()
                if request.state != "vantar" or _settle_locked(request, None) or _escalations(request).exists():
                    continue
                member = inbox.herd_holder(request.from_herd_id)
                days = (_day(now) - _day(request.created_at)).days
                if why := _unreachable(request.from_herd, member):
                    _escalate(request, why)
                elif days >= ESCALATE_DAYS:
                    _escalate(request, "frist")
                elif days >= REMIND_DAYS:
                    _mail("forsaljning.paminnelse", member, request, None)
        except HerdTrackingError:
            continue  # the rabbit changed meanwhile: tomorrow's run
        except Exception:  # pylint: disable=broad-except  # one request's fault must not stop the others'
            logger.exception("Sale request %s: the deadline job failed", request.id)
