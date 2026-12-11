"""A test client for the registration tests whose subject is not the photo: it gives a paper registration the held
photo and the tick the dialog now requires of a member (#463). test_registration_photo.py uses the plain client.

isort:skip_file
"""

from unittest import mock

import utils.database as db  # noqa: E402
import utils.inbox as inbox  # noqa: E402
from flask.testing import FlaskClient  # noqa: E402
from herdbook import APP  # noqa: E402

REGISTRATIONS = ("/api/v2/individual",)
HELD = {"kind": "kontroll", "ref_type": "individual", "held": inbox.HELD_RABBIT}


class PhotoClient(FlaskClient):
    user = None

    def post(self, path, *args, **kwargs):
        body = kwargs.get("json")
        if path == "/api/login" and isinstance(body, dict):
            self.user = db.User.get(db.User.email == body["username"])
        registers = path in REGISTRATIONS or path.endswith("/promote")
        if registers and isinstance(body, dict) and body.get("certificate_type") == "paper" and self.user is not None:
            if not {"photo_item_id", "without_photo_reason"} & body.keys():
                stored = [("inkorg/original/0.jpg", "0".rjust(64, "0"), {"short_side": 1200})]
                herd = db.Herd.select().order_by(db.Herd.id).first()  # the registration moves the item to the rabbit's
                item, _ = inbox.create_upload(self.user, herd, None, stored, **HELD)
                kwargs["json"] = {**body, "photo_item_id": item.id, "attested": True}
        return super().post(path, *args, **kwargs)


def use_photo_client(test):
    """APP.test_client() makes a PhotoClient for the test."""
    patcher = mock.patch.object(APP, "test_client_class", PhotoClient)
    patcher.start()
    test.addCleanup(patcher.stop)
