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


def html(rabbits, *, seller, herd, buyer, date, pa_plats, breed, org=False):
    """The certificate, one sheet. `rabbits`: {"number", "name", "sex", "born", "intyg"}. `seller` {"name", "phone",
    "email", "address"} prints whoever prints it, `herd` the herd's code. `buyer`: {"name", "nr", "address", and when
    the buyer answered on the screen (`pa_plats`) "email", "phone", "keep", "member"}. `date`: the sale's day or "".
    `org`: an organisation sells, so the signer writes their name by the signature."""
    if pa_plats and not buyer.get("nr"):
        buyer = {**buyer, "nr": "—"}  # the buyer said, on the screen, that they have none
    s, b = seller, buyer
    return _ENV.get_template("forsaljningsbevis.html").render(
        sheets=[rabbits],
        breed=breed,
        pa_plats=pa_plats,
        buyer=buyer,
        date=date,
        org=org,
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
    """The laid-out document: one sheet, which grows onto a second page when the rabbits leave no room (the buyer's
    information moves over, what is signed stays together)."""
    # base_url: the template finds fonts and logos beside it, with no network.
    return HTML(string=html(rabbits, **context), base_url=str(_TEMPLATE_DIR)).render()


def pdf(rabbits, **context) -> bytes:
    """One sheet for one sale to one buyer. shortcut: how many rabbits a sheet takes before the buyer's information
    moves to page 2 is Jonas's open question (#340, question 6); upgrade when he decides."""
    return render(rabbits, **context).write_pdf()
