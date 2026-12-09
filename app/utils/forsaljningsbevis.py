"""
The sales certificate printed from Stamboken (stamboken #340), in the digital certificate's style. "På plats": the
buyer answered on the screen, so everything is printed and only the signatures are left. "I förväg": printed ahead,
so the buyer's ticks, e-mail and phone are left for the buyer's own hand, and the rest is printed as far as known.
"""

from pathlib import Path

from jinja2 import Environment, FileSystemLoader
from weasyprint import HTML

_TEMPLATE_DIR = Path(__file__).resolve().parent.parent / "templates" / "certificates"
# nosemgrep: python.flask.security.xss.audit.direct-use-of-jinja2.direct-use-of-jinja2
_ENV = Environment(loader=FileSystemLoader(str(_TEMPLATE_DIR)), autoescape=True)
PER_SHEET = 2  # Jonas 2026-12-07 (#340, question 6): a sale of more rabbits prints more sheets


def fields(rows):
    """drift's fields() (ur_stamboken.py): a row whose values are all known is text in a table; a row with anything
    unknown is white boxes to write in, label inside as on the paper bevis, with a known value printed in its box (the
    label rule: no mixed rows). A cell is (label, value, width class, label when written by hand)."""
    found, known = [], []
    for row in rows:
        cells = [tuple(cell) + ("",) * (4 - len(cell)) for cell in row]
        if all(value for _, value, _, _ in cells):
            known.append(cells)
            continue
        if known:
            found.append({"table": known})
            known = []
        found.append({"boxes": cells})
    if known:
        found.append({"table": known})
    return found


def html(rabbits, *, seller, herd, buyer, date, pa_plats, breed, org=False, signer=""):
    """The certificate, a sheet for every two rabbits. `rabbits`: {"number", "name", "sex", "born", "intyg"}.
    `seller` {"name", "phone", "email", "address"} prints whoever prints it, `herd` the herd's code. `buyer`: {"name",
    "nr", "address", and when the buyer answered on the screen (`pa_plats`) "email", "phone", "keep", "member"}.
    `date`: the sale's day or "". `org`: an organisation sells, and `signer`, the name in the matrikel of whoever signs
    for it, is printed by the signature; without one it is written by hand."""
    if pa_plats and not buyer.get("nr"):
        buyer = {**buyer, "nr": "—"}  # the buyer said, on the screen, that they have none
    s, b = seller, buyer
    return _ENV.get_template("forsaljningsbevis.html").render(
        sheets=[rabbits[i : i + PER_SHEET] for i in range(0, len(rabbits), PER_SHEET)],
        breed=breed,
        pa_plats=pa_plats,
        buyer=buyer,
        date=date,
        org=org,
        signer=signer,
        seller_fields=fields(
            [
                [("Namn", s["name"]), ("Besättningsnummer", herd, "nr")],
                [("Postadress", s["address"], "", "Postadress, frivilligt (gata, postnummer och ort)")],
                [
                    ("E-post", s["email"], "", "E-post, frivilligt"),
                    ("Telefon", s["phone"], "tel", "Telefon, frivilligt"),
                ],
            ]
        ),
        buyer_fields=fields(
            [
                [
                    ("Namn", b["name"], "", "Köparens namn"),
                    ("Medl./bes.nr", b["nr"], "nr", "Medl./bes.nr, om sådant finns"),
                ],
                [("Postadress", b["address"], "", "Postadress (gata, postnummer och ort)")],
            ]
        ),
        date_fields=fields([[("Säljdatum", date)]]),
    )


def render(rabbits, **context):
    """The laid-out document: a page for every sheet, which grows onto a second page rather than clip a long value."""
    # base_url: the template finds fonts and logos beside it, with no network.
    return HTML(string=html(rabbits, **context), base_url=str(_TEMPLATE_DIR)).render()


def pdf(rabbits, **context) -> bytes:
    """The sheets for one sale to one buyer, two rabbits to a sheet."""
    return render(rabbits, **context).write_pdf()
