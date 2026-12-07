"""
The association's forms (stamboken #339): PDFs for logged-in users with a herd, every download logged.

Ops put the files under PRIVATE_UPLOAD_FOLDER/blanketter/ (docs/blanketter.md): a new version replaces the file
and keeps the address. The pre-filled sales certificate (#340) is made here from the register.
"""

import logging
import os

import utils.forsaljningsbevis as forsaljningsbevis
import utils.inbox as inbox
import utils.settings as settings
from flask import Blueprint, jsonify, make_response, request, send_file
from flask_login import current_user
from utils.database import (
    OUTSIDE_GENEBANK_HERDS,
    Herd,
    Individual,
    Member,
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


def _test_environment():
    """The demo's audit rows go at the nightly sync, and nginx sends /api/ on the test host to production, so that
    host is refused too (the same TEST_HOST as next-app/src/lib/mode.ts)."""
    test_host = (os.environ.get("TEST_HOST") or "sb.gotlandskaninen.se").lower()
    return settings.service.demo_instance or request.host.split(":")[0].lower() == test_host


# [Next.js] The rabbit's page fetches it: ?besattning=G1&nummer=G1-2111&nummer=G1-2112, the herd it listed them in.
@blanketter_bp.route("/forsaljningsbevis.pdf", methods=["GET"])
@json_login_required
def forsaljningsbevis_pdf():
    """The sales certificate with the rabbits and the seller filled in, for whoever may sell them (#340)."""
    if request.method == "HEAD":  # Flask sends HEAD to GET views; a HEAD must not log a read it never sends
        return problem(405, "Metoden stöds inte", "Hämta med GET.")
    if _test_environment():
        return problem(403, "Inte i testmiljön", "Skriv ut försäljningsbeviset i den riktiga Stamboken.")
    numbers = list(dict.fromkeys(request.args.getlist("nummer")))  # each rabbit once, in the order asked
    if not numbers or len(numbers) > MAX_RABBITS:
        return problem(400, "Ogiltig begäran", f"Välj mellan 1 och {MAX_RABBITS} kaniner.")
    if not request.args.get("besattning"):
        return problem(400, "Ogiltig begäran", "Ange besättningen som kaninerna valdes i.")
    # The right, the herd and its contact from one snapshot: a sale meanwhile cannot give one herd's right and
    # another's seller.
    # The dialog names the account it showed: after a change of login in the same browser, nothing is printed for
    # another account, neither by its saved choice nor by an answer given for the first.
    if not request.args.get("saljare"):
        return problem(400, "Ogiltig begäran", "Ladda om sidan och försök igen.")
    if request.args.get("saljare") != str(current_user.id):
        return _another_account()
    # The seller's choice in Min profil; until they have made one, the dialog's answer, and no contact without one.
    contact = current_user.contact_on_bevis
    if contact is None:
        contact = request.args.get("kontakt") == "ja"
    with snapshot_read():
        refused, (rabbits, seller, herd) = _sellable(numbers, request.args.get("besattning"), contact)
    if refused:
        return refused
    sheet = [
        {
            "number": r.number,
            "name": r.name or "",
            "intyg": bool(r.certificate or r.digital_certificate),
        }  # as is_registered
        for r in rabbits
    ]
    body = forsaljningsbevis.pdf(sheet, seller, herd)
    # The id too: changed_by is a name or an e-mail, which two accounts can share.
    log_export(Individual, "forsaljningsbevis", individuals=[r.id for r in rabbits], actor_id=current_user.id)
    # nosemgrep: python.flask.security.audit.xss.make-response-with-unknown-content.make-response-with-unknown-content
    response = make_response(body)
    response.headers["Content-Type"] = "application/pdf"
    response.headers["Content-Disposition"] = f"attachment; filename=forsaljningsbevis-{herd}.pdf"
    response.headers["Cache-Control"] = "no-store, private"
    return response


def _sellable(numbers, listed_in, contact):
    """(problem, (rabbits, the seller, the herd code)): only rabbits the user may sell, alive and in one herd that
    can be a seller, the herd `listed_in` that the seller chose them from."""
    nothing = (None, None, None)
    found = Individual.select().where(Individual.number.in_(numbers), not_voided())  # a voided litter slot is none
    rabbits = {i.number: i for i in found}
    # The same right as the sale itself (User.can_transfer); an unknown number gets the same answer, so that the
    # address tells no one which numbers exist.
    if any(n not in rabbits or not current_user.can_transfer(rabbits[n].id) for n in numbers):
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
    person = _person()
    name = (current_user.fullname or "").strip() or (person.display_name if person else "")
    seller = {"name": name, **(_contact(person) if contact else dict.fromkeys(("phone", "email", "address"), ""))}
    return None, (rabbits, seller, herd.herd)


def _another_account():
    return problem(409, "Annan inloggning", "Du är inloggad som någon annan än när sidan öppnades. Ladda om sidan.")


def _person():
    """The person who prints is the seller (Jonas 2026-12-07), a family member or keeper with access too, not the
    main member: their own person row (an account has at most one, idx_member_user_unique)."""
    return Member.get_or_none(Member.user == current_user.id, Member.end_date.is_null(True))


def _contact(person):
    """The phone, e-mail and postal address a certificate prints for `person`; what is missing is an empty line.
    A keeper's row sits in the main member's membership, whose address is the main member's home, not theirs."""
    household = person.membership if person and person.role != "skotare" else None
    town = " ".join(filter(None, (household.postal_code, household.city))) if household else ""
    return {
        "phone": (person.phone if person else None) or "",
        "email": (person.email if person else None) or current_user.email or "",
        "address": ", ".join(filter(None, (household.address if household else None, town))),
    }


# [Next.js] Min profil and the print dialog: the seller's choice to print their contact, and what it would print.
@blanketter_bp.route("/forsaljningsbevis/kontakt", methods=["GET", "PUT"])
@json_login_required
def forsaljningsbevis_kontakt():
    """`show` is null until the seller has chosen; the print dialog then asks each time (Jonas 2026-12-07)."""
    show = current_user.contact_on_bevis
    if request.method == "PUT":
        body = request.get_json(silent=True) or {}
        show = body.get("show")
        if not isinstance(show, bool):
            return problem(400, "Ogiltig begäran", "show måste vara true eller false.")
        if body.get("saljare", current_user.id) != current_user.id:  # a page left from before a change of login
            return _another_account()
        User.update(contact_on_bevis=show).where(User.id == current_user.id).execute()
        logger.info(f"User:{current_user.id} set contact_on_bevis={show}")  # the audit log leaves the choice out
    return jsonify({"show": show, "kontakt": _contact(_person()), "saljare": current_user.id})
