"""
The v1 certificate's original (stamboken #142): read from S3, where the old app stored it, and kept on the data volume
before a v2 certificate replaces it. Used by `flask certificates reissue-v1` and by PATCH /v2/certificates/update,
so an original is archived whichever way its v2 certificate comes (#368).
"""

import os

import pdfrw
from botocore.exceptions import ClientError

import utils.number_assets as number_assets
from utils.cert_acess import download_certificate_s3
from utils.cert_service_v2 import sync_directories

NO_PDF = "ingen v1-PDF"
UNREADABLE = "v1-PDF:en går inte att läsa"
OTHER_CERTIFICATE = "v1-PDF:en har ett annat intygsnummer"


class Stop(Exception):
    """The rabbit keeps its v1 certificate, for `reason` (and `fields`, when its data changed)."""

    def __init__(self, reason, fields=()):
        super().__init__(reason)
        self.reason, self.fields = reason, tuple(fields)


def normalised(value):
    """As the v1 form held it (CertificateGenerator._encode_pdf_string writes "" for any falsy value), compared
    without case and runs of whitespace."""
    return " ".join(str(value or "").split()).casefold()


def v1_fields(pdf_bytes):
    """The v1 form's fields as {name: value}; raises Stop when the file cannot be read."""
    try:
        fields = {}
        for page in pdfrw.PdfReader(fdata=pdf_bytes).pages:
            for annotation in page.Annots or []:
                value = annotation.V
                if annotation.T is not None and (value is None or isinstance(value, pdfrw.objects.PdfString)):
                    # Text fields only: the signature field endesive adds holds a dictionary.
                    fields[annotation.T.decode()] = value.decode() if value is not None else ""
        return fields
    except Exception as exc:  # pylint: disable=broad-except  # pdfrw's own errors, and bad UTF-16 when decoding
        raise Stop(UNREADABLE) from exc


def v1_pdf(rabbit):
    try:
        return download_certificate_s3(rabbit.number)
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
            raise Stop(NO_PDF) from exc
        raise  # access or connection: the whole run stops rather than report every rabbit as missing


ARCHIVE = os.path.join("uppladdningar", "certifikat", "v1")
ARCHIVED_OTHER = "arkivet har redan en annan v1-fil för intygsnumret"


def archive(rabbit, pdf):
    """Keep the v1 original on the data volume, once, under its certificate number, which never moves; synced before
    the v2 row commits, also when an earlier attempt left it unsynced."""
    path = os.path.join(ARCHIVE, f"{rabbit.digital_certificate}.pdf")
    if os.path.exists(path):
        with open(path, "rb") as kept:
            if kept.read() != pdf:
                raise Stop(ARCHIVED_OTHER)
    else:
        os.makedirs(ARCHIVE, exist_ok=True)
        # Complete or not at all: a half-written file under the final name would stop every later run.
        temporary = f"{path}.{os.getpid()}.tmp"
        try:
            with open(temporary, "wb") as copy:
                copy.write(pdf)
                copy.flush()
                os.fsync(copy.fileno())
            os.link(temporary, path)  # never over an original already archived
        finally:
            if os.path.exists(temporary):
                os.remove(temporary)
    sync_directories(ARCHIVE)  # the link and any directory made for it outlast a crash after the v2 row commits


def keep_original(rabbit):
    """
    Archive `rabbit`'s v1 original before a v2 certificate replaces it, or Stop: the file must exist and carry the
    rabbit's certificate number. Under the rabbit's row lock; takes the number lock, as a renumber moves the file.
    """
    number_assets.lock_number(rabbit.number, xact=True)
    pdf = v1_pdf(rabbit)
    if normalised(v1_fields(pdf).get("Nummer")) != normalised(rabbit.digital_certificate):
        raise Stop(OTHER_CERTIFICATE)
    archive(rabbit, pdf)
