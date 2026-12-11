"""
The association's forms (stamboken #339): PDFs for logged-in users with a herd, every download logged;
only the blank forsaljningsbevis is public (no personal data) and not logged per user.

Ops put the files under PRIVATE_UPLOAD_FOLDER/blanketter/ (docs/blanketter.md): a new version replaces the file
and keeps the address. The pre-filled sales certificate (#340) is made here from the register.
"""

import logging
import os
from datetime import date

import utils.forsaljningsbevis as forsaljningsbevis
import utils.inbox as inbox
import utils.settings as settings
from flask import Blueprint, current_app, jsonify, make_response, request, send_file
from flask_login import current_user
from utils.cert_acess import content_disposition, download_filename
from utils.cert_service_v2 import _breed_for  # pylint: disable=protected-access  # the certificate's breed line
from utils.database import (
    DB_PROXY,
    OUTSIDE_GENEBANK_HERDS,
    Herd,
    Individual,
    Member,
    Membership,
    User,
    not_voided,
    snapshot_read,
)

from .common import json_login_required, log_export, problem

blanketter_bp = Blueprint("blanketter", __name__, url_prefix="/api/v2")
logger = logging.getLogger("herdbook.blanketter")

# Rabbits in one download: a market day's sales to one buyer, not the whole register.
MAX_RABBITS = 30

# The address -> the file's name, on disk and as downloaded. Nothing else is served.
BLANKETTER = {
    "datormall": "genbanksintyg-datormall.pdf",
    "forsaljningsbevis": "forsaljningsbevis.pdf",
}


# [Next.js] The page /stamboken/blanketter links straight here.
@blanketter_bp.route("/blanketter/<blankett>.pdf", methods=["GET"])
@json_login_required
def blankett_pdf(blankett):
    # A herd of one's own or by access (is_owner); managers and admins too, who answer for the forms.
    if not (current_user.is_owner or current_user.is_manager or current_user.is_admin):
        return problem(403, "Åtkomst nekad", "Blanketterna är för dig som har en besättning.")
    if _test_environment():
        return problem(403, "Inte i testmiljön", "Hämta blanketterna i den riktiga Stamboken.")
    filename = BLANKETTER.get(blankett)
    path = inbox.private_path(f"blanketter/{filename}") if filename else None
    if path is None or not os.path.isfile(path):
        return problem(404, "Hittades inte", "Blanketten finns inte på servern än.")
    # Never conditional: a 304 or a part of the file would be logged as a download of it.
    response = send_file(
        path, mimetype="application/pdf", as_attachment=True, download_name=filename, conditional=False, etag=False
    )
    response.headers["Cache-Control"] = "no-store, private"
    response.headers.pop("Last-Modified", None)  # or nginx may answer If-Modified-Since with a 304 of its own
    if request.method == "GET":  # a HEAD sends no file
        # The id too: changed_by is a name or an e-mail, which two accounts can share.
        log_export(Herd, f"blankett-{blankett}", actor_id=current_user.id)  # raises: no log, no file
    return response


# The blank sales certificate has no personal data: anyone may print it (the page /kopa-och-salja links here).
# A path of its own, since /blanketter/<blankett>.pdf above stays for logged-in users and is audit-logged.
@blanketter_bp.route("/blanketter/publik/forsaljningsbevis.pdf", methods=["GET"])
def forsaljningsbevis_blank_pdf():
    path = inbox.private_path(f"blanketter/{BLANKETTER['forsaljningsbevis']}")
    if not os.path.isfile(path):
        return problem(404, "Hittades inte", "Blanketten finns inte på servern än.")
    current_app.logger.info("Public download of the blank forsaljningsbevis")
    return send_file(
        path, mimetype="application/pdf", as_attachment=True, download_name=BLANKETTER["forsaljningsbevis"]
    )


def _test_environment():
    """The demo's audit rows go at the nightly sync, and nginx sends /api/ on the test host to production, so that
    host is refused too (the same TEST_HOST as next-app/src/lib/mode.ts)."""
    test_host = (os.environ.get("TEST_HOST") or "sb.gotlandskaninen.se").lower()
    return settings.service.demo_instance or request.host.split(":")[0].lower() == test_host


# [Next.js] The print dialog and the sale dialog post the rabbits, the herd they were listed in, the account it
# showed and what is known of the buyer and the day: in the body, so a buyer's details never sit in an address or a log.
@blanketter_bp.route("/forsaljningsbevis.pdf", methods=["POST"])
@json_login_required
def forsaljningsbevis_pdf():
    """The sales certificate with the rabbits and the seller filled in, for whoever may sell them (#340)."""
    if _test_environment():
        return problem(403, "Inte i testmiljön", "Skriv ut försäljningsbeviset i den riktiga Stamboken.")
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return problem(400, "Ogiltig begäran", "Begäran måste vara ett JSON-objekt.")
    numbers = body.get("nummer")
    if not isinstance(numbers, list) or not all(isinstance(n, str) for n in numbers):
        return problem(400, "Ogiltig begäran", "Ange kaninerna som en lista med nummer.")
    numbers = list(dict.fromkeys(numbers))  # each rabbit once, in the order asked
    if not numbers or len(numbers) > MAX_RABBITS:
        return problem(400, "Ogiltig begäran", f"Välj mellan 1 och {MAX_RABBITS} kaniner.")
    if not isinstance(body.get("besattning"), str) or not body["besattning"]:
        return problem(400, "Ogiltig begäran", "Ange besättningen som kaninerna valdes i.")
    # The dialog names the account it showed: after a change of login in the same browser, nothing is printed for
    # another account, neither by its saved choice nor by an answer given for the first.
    if not isinstance(body.get("saljare"), int):
        return problem(400, "Ogiltig begäran", "Ladda om sidan och försök igen.")
    if body["saljare"] != current_user.id:
        return _another_account()
    refused, buyer, day = _buyer_and_day(body)
    if refused:
        return refused
    # The right, the herd and its contact from one snapshot: a sale meanwhile cannot give one herd's right and
    # another's seller.
    with snapshot_read():
        refused, (rabbits, found, herd) = _sellable(numbers, body["besattning"], body.get("kontakt"))
        breed = _breed_for(rabbits[0]) if rabbits else ""
    if refused:
        return refused
    sheet = [
        {
            "number": r.number,
            "name": r.name or "",
            "sex": SEX.get(r.sex, ""),
            "born": r.breeding.birth_date.isoformat() if r.breeding.birth_date else "",
            "intyg": bool(r.certificate or r.digital_certificate),  # as is_registered
        }
        for r in rabbits
    ]
    pdf = forsaljningsbevis.pdf(
        sheet,
        seller=found["seller"],
        herd=herd,
        buyer=buyer,
        date=day,
        # Printed ahead only: what the buyer decides is never taken from the seller's print call. shortcut: the sheet
        # on the spot waits for the sale dialog, which takes the buyer's answers with the sale (#340, PR B).
        pa_plats=False,
        breed=breed,
        org=found["kalla"] == "organisation",
        signer=found.get("signer", ""),
    )
    # The rabbits and who, never the buyer: the id too, as changed_by is a name or an e-mail two accounts can share.
    log_export(Individual, "forsaljningsbevis", individuals=[r.id for r in rabbits], actor_id=current_user.id)
    # nosemgrep: python.flask.security.audit.xss.make-response-with-unknown-content.make-response-with-unknown-content
    response = make_response(pdf)
    response.headers["Content-Type"] = "application/pdf"
    name = (
        download_filename(rabbits[0].number, "forsaljningsbevis")
        if len(rabbits) == 1
        else download_filename(herd, "forsaljningsbevis", day or date.today().isoformat())
    )
    response.headers["Content-Disposition"] = content_disposition(name, "attachment")
    response.headers["Cache-Control"] = "no-store, private"
    return response


SEX = {"female": "Hona", "male": "Hane", "eunuch": "Kastrat"}
# The longest a value of the buyer may be: enough for any name and address, not for a document.
BUYER_FIELDS = {"namn": ("name", 200), "nr": ("nr", 20), "adress": ("address", 300)}


def _buyer_and_day(body):
    """(problem, buyer, day) from the body: what the seller knows of the buyer and the day. What the buyer decides
    (the ticks, e-mail and phone) stays for the buyer's own hand. No problem text repeats a value."""
    nothing = (None, None)
    given = body.get("kopare") or {}
    if not isinstance(given, dict):
        return problem(400, "Ogiltig begäran", "Köparens uppgifter ska vara ett objekt."), *nothing
    buyer = {}
    for key, (name, longest) in BUYER_FIELDS.items():
        value = given.get(key) or ""
        if not isinstance(value, str) or len(value) > longest:
            return problem(400, "Ogiltig begäran", f"Köparens {key} är för långt eller inte text."), *nothing
        buyer[name] = value.strip()
    day = body.get("datum") or ""
    try:
        day = date.fromisoformat(day).isoformat() if day else ""  # ahead of the sale, a day may lie in the future
    except (TypeError, ValueError):
        return problem(400, "Ogiltig begäran", "Säljdatum ska skrivas ÅÅÅÅ-MM-DD."), *nothing
    return None, buyer, day


def _sellable(numbers, listed_in, answer):
    """(problem, (rabbits, _seller's answer, the herd code)): only rabbits the user may sell, alive and in one herd
    that can be a seller, the herd `listed_in` that the seller chose them from."""
    nothing = (None, None, None)
    found = Individual.select().where(Individual.number.in_(numbers), not_voided())  # a voided litter slot is none
    rabbits = {i.number: i for i in found}
    # The same right as the sale itself (User.can_transfer); an unknown number gets the same answer, so that the
    # address tells no one which numbers exist.
    user = User.get_by_id(current_user.id)  # the rights as they stand in this snapshot, not at the request's start
    if any(n not in rabbits or not user.can_transfer(rabbits[n].id) for n in numbers):
        return problem(
            403, "Åtkomst nekad", "Du kan bara skriva ut försäljningsbevis för kaniner du kan sälja."
        ), nothing
    rabbits = [rabbits[n] for n in numbers]
    dead = next((r for r in rabbits if not r.alive), None)
    if dead:
        return problem(400, "Ogiltig begäran", f"{dead.number} är rapporterad som död."), nothing
    # Each in the herd they were chosen from: one moved since would make another herd the seller.
    herds = [r.current_herd for r in rabbits]
    moved = next((r for r, h in zip(rabbits, herds, strict=True) if h.herd != listed_in), None)
    if moved:
        detail = f"{moved.number} står inte längre i {listed_in}. Ladda om sidan och välj kaninerna igen."
        return problem(409, "Kaninen har flyttats", detail), nothing
    herd = herds[0]
    if herd.herd in OUTSIDE_GENEBANK_HERDS:
        return problem(400, "Ogiltig begäran", "Kaninen står inte i en besättning som kan vara säljare."), nothing
    return None, (rabbits, _seller(herd, answer), herd.herd)


def _another_account():
    return problem(409, "Annan inloggning", "Du är inloggad som någon annan än när sidan öppnades. Ladda om sidan.")


def _person():
    """The person who prints: their own person row (an account has at most one, idx_member_user_unique)."""
    return Member.get_or_none(Member.user == current_user.id, Member.end_date.is_null(True))


NO_CONTACT = {"phone": "", "email": "", "address": ""}


def _matrikel_name(person):
    """The person's name in the matrikel, "" without one: an organisation's own row has no person's name."""
    return f"{person.first_name.strip()} {person.last_name.strip()}".strip() if person else ""


def _seller(herd, answer=None):
    """Who a certificate for `herd` names as the seller and whose contact it prints (Jonas 2026-12-07):

    - "organisation": a herd of a legal person. The organisation is the seller, with its contact, always: it is no
      personal data. Whoever prints signs for it.
    - "hushall": a family member of the herd's household. Their own name, and the household's contact when the main
      member allows it in Min profil; until then it is written by hand.
    - "egen": anyone else, the main member too. Their own name, and their own contact by their own choice in Min
      profil, or else by the dialog's `answer` ("ja").

    Returns {"kalla", "show", "seller"}, and for an organisation "signer"; `show` is the choice that decides, None
    while nobody has made it."""
    household = herd.membership if herd.membership_id else None
    person = _person()
    # as it stands in the matrikel, the account's name only without a person row (Jonas 2026-12-09); a person row
    # without a name leaves the box to the hand, not to an account named after, say, an organisation
    name = _matrikel_name(person) if person else (current_user.fullname or "").strip()
    if household and household.organization_name:
        seller = {"name": household.organization_name, **_household_contact(household)}
        # the signer's name by the signature, as in the matrikel (Jonas 2026-12-07); none there: written by hand
        signer = _matrikel_name(person)
        return {"kalla": "organisation", "show": True, "seller": seller, "signer": signer}
    if household and person and person.membership_id == household.id and person.role == "familjemedlem":
        show = _family_allowed(household)
        return {
            "kalla": "hushall",
            "show": show,
            "seller": {"name": name, **(_household_contact(household) if show else NO_CONTACT)},
        }
    show = current_user.contact_on_bevis
    printed = show if show is not None else answer == "ja"
    return {"kalla": "egen", "show": show, "seller": {"name": name, **(_contact(person) if printed else NO_CONTACT)}}


def _main_member(household):
    return Member.get_or_none(
        Member.membership == household.id, Member.role == "huvudmedlem", Member.end_date.is_null(True)
    )


def _family_allowed(household):
    """The main member's yes for the family holds only while they are the main member: the phone and e-mail printed
    are theirs, so a new main member starts from no."""
    main = _main_member(household)
    return bool(main and household.bevis_family_allowed_by == main.id)


def _household_contact(household):
    """A household's or an organisation's contact: its postal address, and the main member's phone and e-mail (an
    organisation's main row holds its own)."""
    main = _main_member(household)
    return {
        "phone": (main.phone if main else None) or "",
        "email": (main.email if main else None) or "",
        "address": _address(household),
    }


def _contact(person):
    """A seller's own phone, e-mail and postal address; what is missing is an empty line. The postal address is the
    household's, which only its main member gives out: a family member's goes by the main member's yes ("hushall"),
    and a keeper's row sits in the main member's membership, whose address is the main member's home."""
    return {
        "phone": (person.phone if person else None) or "",
        "email": (person.email if person else None) or current_user.email or "",
        "address": _address(person.membership) if person and person.role == "huvudmedlem" else "",
    }


def _address(household):
    town = " ".join(filter(None, (household.postal_code, household.city)))
    return ", ".join(filter(None, (household.address, town)))


def _may_print_for(herd, user):
    """The right to sell in a herd, as User.can_transfer has it for a rabbit in it."""
    if user.is_admin or herd.genebank_id in (user.is_manager or []):
        return True
    return herd.herd not in OUTSIDE_GENEBANK_HERDS and herd.id in user.effective_herd_ids()


# [Next.js] The print dialog (?besattning=G1) and Min profil (no herd): whose contact a certificate prints, the
# choices that decide it, and the seller's own and the main member's for the family.
@blanketter_bp.route("/forsaljningsbevis/kontakt", methods=["GET", "PUT"])
@json_login_required
def forsaljningsbevis_kontakt():
    """`show` is null until chosen. The dialog asks the seller only for their own contact ("egen")."""
    person = _person()
    if request.method == "PUT":
        body = request.get_json(silent=True) or {}
        if body.get("saljare", current_user.id) != current_user.id:  # a page left from before a change of login
            return _another_account()
        if "familj" in body:  # the main member's choice for the household's family members
            family = body["familj"]
            if not isinstance(family, bool):
                return problem(400, "Ogiltig begäran", "familj måste vara true eller false.")
            with DB_PROXY.atomic():
                # The membership first, then the person, as matrikel.swap_main_member locks them: a swap of main
                # member waits, and the person is read again under the lock.
                found = _person()
                if found:
                    Membership.select().where(Membership.id == found.membership_id).for_update().get()
                me = found and Member.get_or_none(
                    Member.id == found.id, Member.role == "huvudmedlem", Member.end_date.is_null(True)
                )
                if not me:
                    return problem(403, "Åtkomst nekad", "Bara huvudmedlemmen bestämmer för familjemedlemmarna.")
                allowed_by = me.id if family else None
                Membership.update(bevis_family_allowed_by=allowed_by).where(Membership.id == me.membership_id).execute()
            logger.info(f"User:{current_user.id} set the family's bevis contact {family} for {me.membership_id}")
        else:
            show = body.get("show")
            if not isinstance(show, bool):
                return problem(400, "Ogiltig begäran", "show måste vara true eller false.")
            User.update(contact_on_bevis=show).where(User.id == current_user.id).execute()
            logger.info(f"User:{current_user.id} set contact_on_bevis={show}")  # the audit log leaves the choice out
            current_user.contact_on_bevis = show
        person = _person()
    code = request.args.get("besattning")
    if code:  # the dialog: what a certificate for this herd prints
        with snapshot_read():  # the right, the person and the contact from one snapshot, as for the PDF
            herd = Herd.get_or_none(Herd.herd == code)
            if herd is None or not _may_print_for(herd, User.get_by_id(current_user.id)):
                return problem(403, "Åtkomst nekad", "Du kan bara skriva ut försäljningsbevis för dina besättningar.")
            found = _seller(herd)
            # what would be printed: the household's only when allowed, one's own always (to answer the question)
            kontakt = _contact(_person()) if found["kalla"] == "egen" else {k: found["seller"][k] for k in NO_CONTACT}
        return jsonify({"kalla": found["kalla"], "show": found["show"], "saljare": current_user.id, "kontakt": kontakt})
    household = person.membership if person else None
    return jsonify(
        {
            "show": current_user.contact_on_bevis,
            "kontakt": _contact(person),
            "saljare": current_user.id,
            "roll": person.role if person else None,
            "organisation": bool(household and household.organization_name),
            "familj": _family_allowed(household) if household else False,
            "har_familj": bool(household)
            and Member.select()
            .where(
                Member.membership == household.id,
                Member.role == "familjemedlem",
                Member.end_date.is_null(True),
            )
            .exists(),
        }
    )
