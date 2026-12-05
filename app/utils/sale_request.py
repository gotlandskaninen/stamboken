"""
A buyer's request that a rabbit bought from another herd be moved to the buyer's herd (#374). The herd that holds the
rabbit now is the seller: anyone with access to it approves, which registers the seller's own sale with the date the
buyer gave or the seller's correction, or rejects with a reason the buyer is told. The buyer may take it back while it
waits. One waiting request per rabbit (idx_sale_request_waiting). Locks: the rabbit (lock_individual_for_edit), then the
request row.
"""

from datetime import date, timedelta

from peewee import IntegrityError

import utils.inbox as inbox
from utils.buyer_mail import sv_date
from utils.database import (
    DB_PROXY,
    OUTSIDE_GENEBANK_HERDS,
    Herd,
    Individual,
    SaleProposal,
    SaleRequest,
    current_holder_row,
)
from utils.herd_tracking import HerdTrackingInvalid, reject_contact_details
from utils.individual_commands import lock_individual_for_edit, record_sale
from utils.mail import enqueue_mail, mail_kind
from utils.purchase_notice import _in_genebank

REASON_MAX = 1000
SHOWN_DAYS = 14  # a decided request stays in the buyer's list this long
NOT_FOUND = (
    "Kaninen finns inte i Stamboken. Kontrollera numret. Stämmer det: skicka ett foto av intyget under Mina inskick, "
    "så registrerar genbanksansvarig kaninen och för över den till dig."
)
WAITING = "Kaninen har redan en begäran som väntar på svar."
DECIDED = "Begäran är redan besvarad."
MOVED = "Kaninen står inte längre i din besättning. Avvisa begäran."
NO_REASON = "Skriv varför du avvisar begäran."
# shortcut: until the request can go straight to genbanksansvarig (#374 step 3), a seller nobody can mail is refused
UNREACHABLE = "Säljaren kan inte få frågan i Stamboken. Kontakta genbanksansvarig."
NO_CERTIFICATE = (
    "Kaninen har inget intyg. Utan intyg kan den inte säljas till en besättning i genbanken. Kontakta genbanksansvarig."
)
OTHER_SELLER = "Kaninen har bytt besättning sedan du sökte. Sök igen."
ONLY = {"from_herd": "Bara säljarens besättning svarar på begäran.", "to_herd": "Bara köparen drar tillbaka begäran."}


class SaleRequestError(Exception):
    def __init__(self, status, detail, field=None):
        super().__init__(detail)
        self.status, self.detail, self.field = status, detail, field


def _herd(user, code):
    """The user's own herd `code` (GX1/MX1 never is one), or 403."""
    herd = Herd.get_or_none(Herd.herd == code) if isinstance(code, str) else None
    if herd is None or not user.owns_herd_of(herd):
        raise SaleRequestError(403, "Du har inte åtkomst till besättningen.")
    return herd


def _date(value):
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        raise SaleRequestError(400, "Ange datumet som ÅÅÅÅ-MM-DD.", field="sale_date") from None


def _sale_refused(rabbit, to_herd, sale_date, user):
    """The register's rules for a sale (individuals._validate_sale), as the buyer sends and as the seller approves."""
    from blueprints.individuals import _validate_sale  # pylint: disable=import-outside-toplevel  # it imports utils

    form = {"selling_date": sale_date.isoformat(), "herd": to_herd.herd}
    return _validate_sale(rabbit.as_dict(), form, user)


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


def _seller(rabbit, herd):
    """The herd that holds the rabbit, which sells it to `herd`; 409 when there is no such sale to ask for."""
    seller = rabbit.current_herd
    if seller.id == herd.id:
        raise SaleRequestError(409, f"{rabbit.number} står redan i din besättning.", field="number")
    if seller.herd in OUTSIDE_GENEBANK_HERDS:
        raise SaleRequestError(409, "Kaninen är såld utanför genbanken. Kontakta genbanksansvarig.", field="number")
    if not rabbit.alive:
        raise SaleRequestError(409, "Kaninen är registrerad som död.", field="number")
    if not (rabbit.certificate or rabbit.digital_certificate):  # as_dict's is_registered, which _validate_sale reads
        raise SaleRequestError(409, NO_CERTIFICATE, field="number")
    return seller


def create(user, herd_code, number, sale_date, seller_code) -> SaleRequest:
    """
    The buyer's request to `seller_code`, the herd the buyer was shown; the seller's main member hears of it by notice
    and mail.
    """
    herd, rabbit, _ = find(user, herd_code, number)
    sale_date = _date(sale_date)
    if not isinstance(seller_code, str):
        raise SaleRequestError(400, "Ange säljarens besättning.", field="seller")
    with DB_PROXY.atomic():
        lock_individual_for_edit(rabbit.id)
        rabbit = Individual.get_by_id(rabbit.id)
        seller = _seller(rabbit, herd)  # again under the lock
        if seller.herd != seller_code:
            raise SaleRequestError(409, OTHER_SELLER, field="number")
        member = inbox.herd_holder(seller.id)
        if member is None or not member.email or seller.membership.membership_status != "active":
            raise SaleRequestError(409, UNREACHABLE, field="number")  # an inactive membership has no herd rights
        if error := _sale_refused(rabbit, herd, sale_date, user):
            raise SaleRequestError(400, error, field="sale_date")
        if (
            SaleProposal.select()
            .where(SaleProposal.individual == rabbit.id, SaleProposal.state == "foreslagen")
            .exists()
        ):
            raise SaleRequestError(
                409, "Säljaren har redan rapporterat försäljningen. Den väntar hos genbanksansvarig.", field="number"
            )
        # the buyer's earlier request for the rabbit, to a herd that no longer holds it, gives way to this one
        SaleRequest.update(state="atertagen", decided_by=user.id, decided_at=inbox.now()).where(
            SaleRequest.individual == rabbit.id,
            SaleRequest.to_herd == herd.id,
            SaleRequest.from_herd != seller.id,
            SaleRequest.state == "vantar",
        ).execute()
        try:
            with DB_PROXY.atomic():
                request = SaleRequest.create(
                    individual=rabbit.id,
                    from_herd=seller.id,
                    to_herd=herd.id,
                    sale_date=sale_date,
                    requested_by=user.id,
                )
        except IntegrityError:
            raise SaleRequestError(409, WAITING, field="number") from None
        if member.user_id is not None:  # the mail tells; the daily digest never lists a sale request's notices
            inbox.notify(member.user_id, "forsaljning_begard", None, individual=rabbit.id, mailed=True)
        _mail("forsaljning.begaran", member, request, user)
    return request


def _mail(kind, member, request, user, to="member"):
    """The mail to `member`, or with `to="user"` to the account that sent the request."""
    if to == "member" and (member is None or not member.email):
        return
    enqueue_mail(
        kind,
        to,
        member.id if to == "member" else request.requested_by_id,
        {"request_id": request.id},
        ref=("sale_request", request.id),
        herd=request.from_herd_id if kind == "forsaljning.begaran" else request.to_herd_id,
        genebank=request.to_herd.genebank_id,  # the seller's too: rabbits never change genebank
        dedupe_key=f"{kind}:{request.id}" if to == "member" else f"{kind}:{request.id}:user",
        created_by=user.id,
    )


def _locked(request_id, user, side):
    """
    The waiting request for its party `side` ("from_herd", the seller, or "to_herd", the buyer), checked before any
    lock: anyone else gets 404. Then the rabbit's lock and the request's own.
    """
    request = SaleRequest.get_or_none(SaleRequest.id == request_id)
    if request is None or not (user.owns_herd_of(request.from_herd) or user.owns_herd_of(request.to_herd)):
        raise SaleRequestError(404, "Begäran finns inte.")
    if not user.owns_herd_of(getattr(request, side)):
        raise SaleRequestError(403, ONLY[side])
    lock_individual_for_edit(request.individual_id)
    request = SaleRequest.select().where(SaleRequest.id == request_id).for_update().get()
    if request.state != "vantar":
        raise SaleRequestError(409, DECIDED)
    return request


def _decided(request, user, state, **fields):
    SaleRequest.update(state=state, decided_by=user.id, decided_at=inbox.now(), **fields).where(
        SaleRequest.id == request.id
    ).execute()
    member = inbox.herd_holder(request.to_herd_id)
    _mail("forsaljning.svar", member, request, user)
    if request.requested_by_id is not None and (member is None or member.user_id != request.requested_by_id):
        _mail("forsaljning.svar", None, request, user, to="user")  # a family member or keeper asked: tell them too
    if request.requested_by_id is not None:
        notice = "forsaljning_godkand" if state == "godkand" else "forsaljning_avvisad"
        inbox.notify(request.requested_by_id, notice, None, individual=request.individual_id, mailed=True)


def _settle_sold(requests, user=None):
    """
    Waiting requests whose rabbit the seller sold to the buyer the ordinary way (Sälj individ): approved with that
    sale, not a second one, and nobody is told. Returns the ids settled.
    """
    settled = []
    for request in requests:
        if _sold_to_buyer(request):
            holder = current_holder_row(request.individual_id)  # None: back in its origin herd, the buyer's
            SaleRequest.update(
                state="godkand",
                decided_by=user.id if user else None,
                decided_at=inbox.now(),
                herd_tracking_id=holder.id if holder else None,
            ).where(SaleRequest.id == request.id, SaleRequest.state == "vantar").execute()
            settled.append(request.id)
    return settled


def _sold_to_buyer(request):
    """The rabbit stands in the buyer's herd, by the rule approve's MOVED goes by (Individual.current_herd)."""
    return Individual.get_by_id(request.individual_id).current_herd.id == request.to_herd_id


def approve(user, request_id, sale_date=None) -> SaleRequest:
    """
    The seller's own sale (record_sale, under the policy as any sale of theirs), dated the request's day or the
    seller's correction. A refusal by the register leaves the request waiting, for a correction or a rejection.
    """
    sale_date = _date(sale_date) if sale_date is not None else None
    with DB_PROXY.atomic():
        request = _locked(request_id, user, "from_herd")
        seller = request.from_herd
        if _settle_sold([request], user):
            return SaleRequest.get_by_id(request.id)
        rabbit = Individual.get_by_id(request.individual_id)
        if rabbit.current_herd.id != seller.id:
            raise SaleRequestError(409, MOVED)
        if not rabbit.alive:  # died since the request; record_sale would move it
            raise SaleRequestError(409, "Kaninen är registrerad som död. Avvisa begäran.")
        when = sale_date or request.sale_date
        if error := _sale_refused(rabbit, request.to_herd, when, user):
            raise SaleRequestError(400, error, field="sale_date")
        record_sale(user, rabbit.id, request.to_herd.herd, when.isoformat())  # IndividualRefused, HerdTrackingError
        _decided(request, user, "godkand", sale_date=when, herd_tracking_id=current_holder_row(rabbit.id).id)
    return SaleRequest.get_by_id(request.id)


def reject(user, request_id, reason) -> SaleRequest:
    """The seller's no, with the reason the buyer is told."""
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
        _decided(request, user, "avvisad", reason=reason)
    return SaleRequest.get_by_id(request.id)


def retract(user, request_id) -> None:
    """The buyer takes the request back while it waits; nobody is told."""
    with DB_PROXY.atomic():
        request = _locked(request_id, user, "to_herd")
        if _sold_to_buyer(request):  # the list settles it as approved
            raise SaleRequestError(409, "Kaninen står redan i din besättning. Ladda om sidan.")
        SaleRequest.update(state="atertagen", decided_by=user.id, decided_at=inbox.now()).where(
            SaleRequest.id == request.id
        ).execute()


def _json(request, side):
    """A row of Min besättning's list; the other party's herd, and for the seller the buyer's main member (12-05)."""
    other = request.to_herd if side == "seller" else request.from_herd
    return {
        "id": request.id,
        "number": request.individual.number,
        "name": request.individual.name,
        "sale_date": request.sale_date.isoformat(),
        "state": request.state,
        "reason": request.reason,
        "herd": other.herd,
        "holder_name": holder_name(other) if side == "seller" else None,
        "created_at": request.created_at.isoformat(),
    }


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
    return {
        "to_answer": [_json(r, "seller") for r in to_answer.order_by(SaleRequest.id)],
        "sent": [_json(r, "buyer") for r in sent.order_by(SaleRequest.id)],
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
        "datum": sv_date(request.sale_date),
    }


@mail_kind("forsaljning.svar", priority=1, category="T")
def _answer_mail(params):
    """To the buyer herd's main member once the seller has answered: approved, or rejected with the reason."""
    request = SaleRequest.get_or_none(SaleRequest.id == params["request_id"])
    if request is None or request.state not in ("godkand", "avvisad"):
        return None
    return {
        "number": request.individual.number,
        "seller_herd": request.from_herd.herd,
        "herd": request.to_herd.herd,
        "approved": request.state == "godkand",
        "reason": request.reason or "",
        "datum": sv_date(request.sale_date),
    }
