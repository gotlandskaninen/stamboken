"""#154: a logout holds, although Flask-Session saves every request's session when the request ends."""

import datetime
import threading
from types import SimpleNamespace
from unittest import mock

import herdbook
import utils.data_access as da
import utils.database as db
from herdbook import APP
from utils import login_account, settings

from tests.google_login import token_login
from tests.test_session_generation import SessionTest


class TestLogout(SessionTest):
    def cookie(self, client):
        return client.get_cookie(APP.config["SESSION_COOKIE_NAME"]).value

    def same_browser(self, client):
        """A second client on the same cookie, as another tab."""
        tab = APP.test_client(use_cookies=True)
        tab.set_cookie(APP.config["SESSION_COOKIE_NAME"], self.cookie(client))
        return tab

    def paused(self, client, meanwhile, at=(da, "fetch_user_info"), status=200):
        """client's GET /api/user waits at `at` (by default after its session is read and checked); meanwhile()
        runs; then it answers."""
        entered, release, responses = threading.Event(), threading.Event(), []
        real = getattr(*at)

        def gated(*args):
            if not entered.is_set() and threading.current_thread() is thread:
                entered.set()
                release.wait(10)
            return real(*args)

        def run():
            try:
                responses.append(client.get("/api/user"))
            finally:
                db.DATABASE.close()

        thread = threading.Thread(target=run)
        with mock.patch.object(*at, gated):
            thread.start()
            self.assertTrue(entered.wait(10), "the request never reached the pause")
            meanwhile()
            release.set()
            thread.join(20)
        self.assertEqual(responses[0].status_code, status)
        return responses[0]

    def session_cookies(self, response):
        name = APP.config["SESSION_COOKIE_NAME"] + "="
        return [c for c in response.headers.getlist("Set-Cookie") if c.startswith(name)]

    def logout(self, client):
        self.assertEqual(client.get("/api/logout").status_code, 200)

    def test_a_request_in_flight_does_not_undo_a_logout(self):
        client = self.login()
        tab = self.same_browser(client)
        key = self.session_key(client)
        late = self.paused(tab, lambda: self.logout(client))
        self.assertFalse(self.session_redis.exists(key), "the late request saved the session again")
        self.assertEqual(self.session_cookies(late), [])
        self.assertFalse(self.signed_in(tab))

    def test_a_late_answer_leaves_the_next_login_alone(self):
        client = self.login("owner")
        tab = self.same_browser(client)
        old = self.session_key(client)

        def next_login():
            self.logout(client)
            client.post("/api/login", json={"username": "spec", "password": "pass"})

        late = self.paused(tab, next_login)
        self.assertEqual(self.session_cookies(late), [])
        self.assertFalse(self.session_redis.exists(old), "the old account's session is back")
        self.assertTrue(self.signed_in(client))

    def test_a_request_checked_after_the_logout_deletes_no_newer_cookie(self):
        """It read its session before the logout and is refused after it: its answer must not delete the cookie,
        which by then may be the next login's."""
        client = self.login()
        tab = self.same_browser(client)
        key = self.session_key(client)

        def next_login():
            self.logout(client)
            client.post("/api/login", json={"username": "spec", "password": "pass"})

        late = self.paused(tab, next_login, at=(herdbook, "_session_revoked"), status=401)
        self.assertEqual(self.session_cookies(late), [])
        self.assertFalse(self.session_redis.exists(key))
        self.assertTrue(self.signed_in(client))

    def written_back(self, client):
        """Log client out, then store its session again, as a save that passed the check just before the logout."""
        key = self.session_key(client)
        stored = self.session_redis.get(key)
        tab = self.same_browser(client)
        self.logout(client)
        self.session_redis.set(key, stored, ex=60)
        return tab, key

    def test_a_session_written_back_after_the_logout_is_refused(self):
        for name, login in (("password", self.login), ("google", self.google_login)):
            with self.subTest(name):
                tab, key = self.written_back(login())
                self.assertFalse(self.signed_in(tab))
                self.assertFalse(self.session_redis.exists(key), "refused session left in the store")

    def test_logging_in_from_the_old_cookie_works(self):
        for name in ("password", "google"):
            with self.subTest(name):
                tab, _ = self.written_back(self.login())
                if name == "google":
                    token_login(tab, da.authenticate_with_credentials)
                else:
                    tab.post("/api/login", json={"username": "spec", "password": "pass"})
                self.assertTrue(self.signed_in(tab))
                self.assertTrue(self.signed_in(tab), "the second request after the login was refused")

    def test_the_old_cookie_keeps_the_google_login_state(self):
        tab, _ = self.written_back(self.login())
        self.assertFalse(self.signed_in(tab))
        with tab.session_transaction() as sess:
            sess["google_oauth_state"] = "tillstand"
        self.assertFalse(self.signed_in(tab))
        with tab.session_transaction() as sess:
            self.assertEqual(sess.get("google_oauth_state"), "tillstand")

    def test_other_devices_stay_signed_in(self):
        phone, laptop = self.login(), self.login()
        self.logout(phone)
        self.assertTrue(self.signed_in(laptop))

    def test_a_demo_logout_holds(self):
        with mock.patch.object(settings.service, "demo_instance", True):
            tab, _ = self.written_back(self.login())
            self.assertFalse(self.signed_in(tab))

    def test_the_mark_outlives_any_session_and_holds_no_session_id(self):
        client = self.login()
        sid = self.cookie(client)
        before = set(self.session_redis.keys("logged-out:*"))
        self.logout(client)
        (mark,) = set(self.session_redis.keys("logged-out:*")) - before
        self.assertNotIn(sid.encode(), mark)
        self.assertGreater(
            self.session_redis.ttl(mark), APP.config["PERMANENT_SESSION_LIFETIME"] / datetime.timedelta(seconds=1)
        )

    def test_a_logout_without_a_login_writes_nothing(self):
        before = set(self.session_redis.keys("logged-out:*"))
        APP.test_client().get("/api/logout")
        self.assertEqual(set(self.session_redis.keys("logged-out:*")), before)

    def test_a_proof_for_a_new_account_ends_the_login_it_replaces(self):
        client = self.login()
        key = self.session_key(client)
        stored, tab = self.session_redis.get(key), self.same_browser(client)
        with APP.test_request_context(headers={"Cookie": f"{APP.config['SESSION_COOKIE_NAME']}={self.cookie(client)}"}):
            self.assertEqual(str(herdbook.session.get("user_id")), str(self.viewer.uuid))
            person, row = SimpleNamespace(id=1, email="ny@example.org"), SimpleNamespace(address_hash="x")
            with mock.patch.object(settings.mail, "link_secret", "test-only"):
                login_account.start_pending(person, row, 0)
        self.session_redis.set(key, stored, ex=60)
        self.assertFalse(self.signed_in(tab))

    def test_an_anonymous_request_does_not_ask_the_store_about_logouts(self):
        """A public submission must not turn into a 500 after it was saved, because this check failed."""
        with mock.patch.object(da, "login_ended", side_effect=RuntimeError("redis down")):
            self.assertEqual(APP.test_client().get("/api/user").status_code, 401)
