import datetime
import hashlib
import os
import re
import unicodedata
from urllib.parse import quote

from flask import abort, make_response

import utils.data_access as da  # isort:skip
import utils.database as db  # isort:skip
import utils.certificates as certs  # isort:skip
import utils.s3 as s3  # isort:skip
import utils.settings as settings  # isort:skip


def filename_part(text):
    """A name as one part of a file name: spaces become hyphens, apostrophes go, other characters that are not
    letters, digits or hyphens go, repeated hyphens merge. Å, ä and ö stay (#492)."""
    text = unicodedata.normalize("NFC", text or "")
    text = re.sub(r"['’`´]", "", text)
    text = re.sub(r"\s+", "-", text.strip())
    text = re.sub(r"[^\w-]|_", "", text)
    return re.sub(r"-{2,}", "-", text).strip("-")


def download_filename(*parts):
    """The parts that are not empty, each cleaned and joined with underscores: G1-1_genbanksintyg_Namn.pdf."""
    return "_".join(c for c in (filename_part(p) for p in parts) if c) + ".pdf"


def certificate_filename(individual):
    return download_filename(individual.number, "genbanksintyg", individual.name)


def content_disposition(filename, disposition="inline"):
    """An ASCII `filename` for old clients and `filename*` with the real name for the rest (RFC 6266)."""
    ascii_name = unicodedata.normalize("NFKD", filename).encode("ascii", "ignore").decode()
    return f"{disposition}; filename={ascii_name}; filename*=UTF-8''{quote(filename)}"


def create_pdf_response(pdf_bytes, obj_name):
    """
    Returns a http response containing the pdf as body. `obj_name` is a finished file name, see download_filename.
    """
    # nosemgrep: python.flask.security.audit.xss.make-response-with-unknown-content.make-response-with-unknown-content
    response = make_response(pdf_bytes)
    response.headers["Content-Type"] = "application/pdf"
    response.headers["Content-Disposition"] = content_disposition(obj_name)
    return response


def sign_data(pdf_bytes):
    """
    Returns digitally signed pdf bytes.
    Aborts with 503 if signing is explicitly disabled or cert files are missing.
    """
    if not settings.certs.signing_enabled:
        abort(503, "PDF signing is not enabled on this instance")
    if not settings.certs.private_key.exists():
        abort(503, "PDF signing certificates not configured")
    return certs.get_certificate_signer().sign_certificate(pdf_bytes)


def verify_signature(pdf_bytes):
    """
    Returns digitally signed pdf bytes.
    """
    return certs.get_certificate_verifier().verify_signature(pdf_bytes)


def get_certificate_checksum(ind_number):
    """
    Returns the bytes of the latest certificate
    """
    return hashlib.sha256(s3.get_s3_client().get_object(f"{ind_number}/certificate.pdf")).hexdigest()


def upload_certificate(pdf_bytes, ind_number):
    """
    Triggers a S3 certificate upload
    """
    return s3.get_s3_client().put_object(file_name=f"{ind_number}/certificate.pdf", file_data=pdf_bytes)


def download_certificate_s3(ind_number):
    """
    Returns a signed certificate that already exists in S3.
    """
    return s3.get_s3_client().get_object(bucket_object_name=f"{ind_number}/certificate.pdf")


def upload_certificate_v2(pdf_bytes, token):
    """
    Triggers a S3 upload of a v2 certificate under its token-named key.
    """
    return s3.get_s3_client().put_object(file_name=f"certifikat/v2/{token}.pdf", file_data=pdf_bytes)


def download_certificate_v2(token):
    """
    Returns a signed v2 certificate that already exists in S3.
    """
    return s3.get_s3_client().get_object(bucket_object_name=f"certifikat/v2/{token}.pdf")


def check_certificate_s3(ind_number):
    """
    Returns a boolean value specifying if any certificate already exists in S3.
    """
    return s3.get_s3_client().head_object(object_name=f"{ind_number}/certificate.pdf")


def current_row(individual):
    """The rabbit's current v2 certificate row, or None."""
    return db.DigitalCertificateV2.get_or_none(
        (db.DigitalCertificateV2.individual == individual.id) & db.DigitalCertificateV2.is_current
    )


def current_certificate_pdf(individual):
    """
    The rabbit's certificate as GET /api/v2/certificates/<number> serves it: the current v2 row's file on the data
    volume (its S3 copy when the disk lost it), else a v1 certificate from S3, else None. A file that cannot be
    fetched raises.
    """
    cert = current_row(individual)
    if cert is None:
        return None if individual.digital_certificate is None else download_certificate_s3(individual.number)
    path = os.path.join("uppladdningar", cert.file_path)
    if not os.path.exists(path):
        return download_certificate_v2(cert.verification_token)
    with open(path, "rb") as pdf:
        return pdf.read()


def verify_certificate_checksum(ind_number, checksum):
    """
    Returns whether the rabbit's current certificate has the given checksum: the v2 row's, else the v1 file's in S3.
    """
    individual = db.Individual.get_or_none(db.Individual.number == ind_number)
    cert = current_row(individual) if individual else None
    if cert is not None:
        return cert.checksum == checksum
    if individual is None or individual.digital_certificate is None:
        # No certificate to compare with: raise, as the S3 lookup of a missing key did, so the legacy route keeps
        # its 400. A v1 file counts only while it is the certificate; after a reissue or a paper one it stays in S3.
        raise LookupError(f"{ind_number} has no certificate")
    return get_certificate_checksum(ind_number) == checksum


def flatten_list_of_dcts(in_list):
    """
    Flattens a list of dictionaries
    """
    dct = {}
    for item in in_list:
        if item is not None:
            dct.update(item)
    return dct


def get_certificate_data(ind, user_id):
    """
    Gets all data needed to issue a certificate.
    """
    parent_keys = [
        (1, "F"),
        (1, "M"),
        (2, "FF"),
        (2, "MF"),
        (2, "FM"),
        (2, "MM"),
    ]

    date = datetime.datetime.utcnow()
    date = date.strftime("%Y%m%d")
    herd = ind["herd"]
    if isinstance(herd, dict):
        herd = herd["herd"]

    genebank = ind["number"].split("-")
    fullname = da.fetch_user_info(user_id).fullname
    extra_data = {
        "genebank_aki": genebank[1],
        "genebank_number": genebank[0],
        "herd": herd,
        "fullname": fullname,
        "issue_date": date,
        "photos": "Ja" if ind["has_photo"] else "Nej",
    }
    ind["notes"] = ".\r\n ".join(
        [
            str(ind.get("notes", "")),
            "Färganteckning: " + str(ind.get("color_note", " ")),
        ]
    )
    sex_to_kon = {"female": "Hona", "male": "Hane"}
    ind["sex"] = sex_to_kon.get(ind["sex"], "")
    cert_data_lst = []
    cert_data_lst.append(ind)
    cert_data_lst.append(extra_data)
    for level, a_type in parent_keys:
        cert_data_lst.append(_get_parent(ind, user_id, level, a_type))

    return flatten_list_of_dcts(cert_data_lst)


def _get_parent(ind, user_id, ancestry_level, ancestry_type):
    ancestries = {
        (1, "F"): "father",
        (1, "M"): "mother",
        (2, "FF"): "father",
        (2, "MF"): "father",
        (2, "FM"): "mother",
        (2, "MM"): "mother",
    }
    try:
        if ancestry_level == 1:
            ancestor = ind.get(ancestries[(1, ancestry_type)], None)
            idv = da.get_individual(ancestor["number"], user_id)

        elif ancestry_level == 2:
            ancestor = ind.get(ancestries[(1, ancestry_type[0])], None)
            parent = da.get_individual(ancestor["number"], user_id)
            if parent is None:  # unknown (founder/import), voided or unreadable parent
                return None
            grand_ancestor = parent.get(ancestries[(2, ancestry_type)], None)
            if grand_ancestor["number"] is None:
                return None
            idv = da.get_individual(grand_ancestor["number"], user_id)

    except TypeError as ex:
        print(ex)
        return None

    if idv is None:  # unknown, voided or unreadable ancestor: printed as unknown
        return None
    ndict = dict()
    for key in idv.keys():
        ndict[key] = ancestry_type + "_" + key

    parent_ind = dict()
    for old_key, val in idv.items():
        parent_ind[ndict[old_key]] = val

    genebank = parent_ind[ancestry_type + "_" + "number"].split("-")
    parent_ind[ancestry_type + "_" + "genebank_aki"] = genebank[1]
    parent_ind[ancestry_type + "_" + "genebank_number"] = genebank[0]

    return parent_ind


def get_certificate(data):
    """
    Returns a pdf certificate of an individual.
    """
    # pylint: disable=R0914
    qr_x_pos, qr_y_pos = 295, 795
    # version 2 means size 42x42
    qr_x_len, qr_y_len = 42, 42

    certificate = certs.CertificateGenerator(
        form=settings.certs.template,
        form_keys=certs.FORM_KEYS,
    )

    qr_code = certs.QRHandler(
        link=settings.service.host + "/individual/" + data["number"] + "/verify",
        size=(qr_x_len, qr_y_len),
        pos={
            "x0": qr_x_pos - qr_x_len,
            "y0": qr_y_pos - qr_y_len,
            "x1": qr_x_pos,
            "y1": qr_y_pos,
        },
    )
    # Unsigned bytes without qr code
    unsigned_pdf_bytes = certificate.generate_certificate(form_data=data)

    # Unsigned bytes with qr code
    unsigned_pdf_bytes_qr = certificate.add_qrcode_to_certificate(unsigned_pdf_bytes, qr_code)

    return unsigned_pdf_bytes_qr
