"""
The pre-filled sales certificate (stamboken #340): the rabbits and the seller printed, the buyer, the date and both
signatures by hand. Printed before the sale, while the buyer is there; nothing about the buyer is in it.
"""

from pathlib import Path

from jinja2 import Environment, FileSystemLoader
from weasyprint import HTML

_TEMPLATE_DIR = Path(__file__).resolve().parent.parent / "templates" / "certificates"
# nosemgrep: python.flask.security.xss.audit.direct-use-of-jinja2.direct-use-of-jinja2
_ENV = Environment(loader=FileSystemLoader(str(_TEMPLATE_DIR)), autoescape=True)

# Rabbits on one sheet: five leave 3 mm above the buyer information, a sixth runs into it (test_forsaljningsbevis).
PER_SHEET = 5


def html(sheets, seller, herd):
    """The page: one sheet per list of {"number", "name", "intyg"}, where intyg says whether the rabbit has one.
    `seller` is {"name", "phone", "email", "address"}, the person who prints it."""
    return _ENV.get_template("forsaljningsbevis.html").render(sheets=sheets, seller=seller, herd=herd)


def render(sheets, seller, herd):
    """The laid-out document: one A4 page per sheet."""
    # base_url: the template finds fonts and logos beside it, with no network.
    return HTML(string=html(sheets, seller, herd), base_url=str(_TEMPLATE_DIR)).render()


def pdf(rabbits, seller, herd) -> bytes:
    """The certificate for `rabbits` ({"number", "name", "intyg"}), PER_SHEET to a sheet."""
    sheets = [rabbits[i : i + PER_SHEET] for i in range(0, len(rabbits), PER_SHEET)]
    return render(sheets, seller, herd).write_pdf()
