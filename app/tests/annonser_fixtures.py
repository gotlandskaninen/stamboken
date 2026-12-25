"""Shared setup for the rabbit ads' tests (#60): herds, members, a keeper and ads. Synthetic data only.

isort:skip_file
"""

import os
import shutil
import tempfile
from unittest import mock

import utils.annonser as annonser
import utils.database as db
import utils.matrikel as matrikel

from tests.arsrapport_fixtures import ArsrapportTest


class AdTest(ArsrapportTest):
    def setUp(self):
        folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, folder, True)
        env = mock.patch.dict(os.environ, {"UPLOAD_FOLDER": folder})  # ArsrapportTest moves only the private one
        env.start()
        self.addCleanup(env.stop)
        super().setUp()
        db.Herd.update(is_active=True).execute()
        for herd in self.herds:
            herd.is_active = True
        self._keepers = 0

    def link(self, member, user):
        member.user = user
        member.save()
        return member

    def keeper_with_grant(self, herd):
        """An account with access to `herd` whose person row is in a membership of its own."""
        self._keepers += 1
        user = self.user(f"skotare{self._keepers}")
        member = db.Member.create(
            first_name="Test",
            last_name="Skötare",
            email=f"skotare{self._keepers}@example.invalid",
            membership=db.Membership.create(),
            role="skotare",
            user=user,
        )
        matrikel.create_grant(member, herd, None, self.admin)
        return user

    def seller(self, herd=None):
        """self.owner as the main member of `herd` (G1); returns the person row."""
        return self.link(self.main_member(herd or self.herds[0]), self.owner)

    def ad(self, user=None, publish=True, **fields):
        """
        An ad by `user` (self.owner), published unless told not to. Without `individuals` it gets a new rabbit in G1,
        and self.owner is made G1's main member if not already.
        """
        user = user or self.owner
        if user == self.owner and annonser.advertiser_for(user, self.herds[0]) is None and "individuals" not in fields:
            self.seller()
        rabbits = fields.get("individuals") or self.rabbits(self.herds[0], 1)
        fields["individuals"] = [getattr(r, "id", r) for r in rabbits]
        ad = annonser.save_draft(user, {"town": "Visby", "region": "Gotland", "audience": "alla", **fields})
        return annonser.publish(user, ad, ad.updated_at) if publish else ad
