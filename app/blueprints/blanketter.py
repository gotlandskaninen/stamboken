"""
The association's forms (stamboken #339): PDFs for logged-in users with a herd, every download logged.

Ops put the files under PRIVATE_UPLOAD_FOLDER/blanketter/ (docs/blanketter.md): a new version replaces the file
and keeps the address. The pre-filled sales certificate (#340) is made here from the register.
"""

import os

import utils.forsaljningsbevis as forsaljningsbevis
import utils.inbox as inbox
import utils.settings as settings
from flask import Blueprint, make_response, request, send_file
from flask_login import current_user
from utils.database import OUTSIDE_GENEBANK_HERDS, Herd, Individual
from utils.herd_contact import herd_contact

from .common import json_login_required, log_export, problem

blanketter_bp = Blueprint("blanketter", __name__, url_prefix="/api/v2")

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


# [Next.js] The sale dialog and the rabbit's page link here: ?nummer=G1-2111&nummer=G1-2112.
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
    rabbits = {i.number: i for i in Individual.select().where(Individual.number.in_(numbers))}
    missing = [n for n in numbers if n not in rabbits]
    if missing:
        return problem(404, "Hittades inte", f"Kaninen {missing[0]} finns inte i Stamboken.")
    rabbits = [rabbits[n] for n in numbers]
    # The same right as the sale itself: whoever may sell the rabbit (User.can_transfer).
    if not all(current_user.can_transfer(r.id) for r in rabbits):
        return problem(403, "Åtkomst nekad", "Du kan bara skriva ut försäljningsbevis för kaniner du kan sälja.")
    dead = next((r for r in rabbits if not r.alive), None)
    if dead:
        return problem(400, "Ogiltig begäran", f"{dead.number} är rapporterad som död.")
    herds = {r.current_herd for r in rabbits}
    if len(herds) > 1:
        return problem(400, "Ogiltig begäran", "Kaninerna på ett bevis ska stå i samma besättning.")
    herd = herds.pop()
    if herd is None or herd.herd in OUTSIDE_GENEBANK_HERDS:
        return problem(400, "Ogiltig begäran", "Kaninen står inte i någon besättning som kan stå som säljare.")
    seller = herd_contact(herd).rows["name"].value or ""  # the herd's contact; an empty line is written by hand
    body = forsaljningsbevis.pdf([{"number": r.number, "name": r.name or ""} for r in rabbits], seller, herd.herd)
    # The id too: changed_by is a name or an e-mail, which two accounts can share.
    log_export(Individual, "forsaljningsbevis", individuals=[r.id for r in rabbits], actor_id=current_user.id)
    # nosemgrep: python.flask.security.audit.xss.make-response-with-unknown-content.make-response-with-unknown-content
    response = make_response(body)
    response.headers["Content-Type"] = "application/pdf"
    response.headers["Content-Disposition"] = f"attachment; filename=forsaljningsbevis-{herd.herd}.pdf"
    response.headers["Cache-Control"] = "no-store, private"
    return response
