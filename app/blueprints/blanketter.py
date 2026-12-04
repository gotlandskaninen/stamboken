"""
The association's forms (stamboken #339): PDFs for logged-in users with a herd, every download logged.

Ops put the files under PRIVATE_UPLOAD_FOLDER/blanketter/ (docs/blanketter.md): a new version replaces the file
and keeps the address.
"""

import os

import utils.inbox as inbox
import utils.settings as settings
from flask import Blueprint, request, send_file
from flask_login import current_user
from utils.database import Herd

from .common import json_login_required, log_export, problem

blanketter_bp = Blueprint("blanketter", __name__, url_prefix="/api/v2")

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
    # The demo's audit rows go at the nightly sync, and nginx sends /api/ on the test host to production, so that
    # host is refused too (the same TEST_HOST as next-app/src/lib/mode.ts).
    test_host = (os.environ.get("TEST_HOST") or "sb.gotlandskaninen.se").lower()
    if settings.service.demo_instance or request.host.split(":")[0].lower() == test_host:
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
