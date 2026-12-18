"""The concurrency tests' lock checks (#609): they see this database's waiters as they come, and nothing else."""

import os
import threading

import psycopg2
import utils.database as db

from tests.concurrency import advisory_locks, in_thread, lock_waiter, run_all, until
from tests.database_test import _USE_POSTGRES, DatabaseTest

KEY = 0x54455354  # "TEST": an advisory namespace no code uses


class TestLockChecks(DatabaseTest):
    def setUp(self):
        super().setUp()
        if not _USE_POSTGRES:
            self.skipTest("locks need PostgreSQL")

    def test_lock_waiter_sees_a_waiter_that_connected_after_pg_stat_activity_was_read(self):
        """On CI another worker's waiter made the first look read pg_stat_activity, which then stayed as it was."""
        holding, results = threading.Event(), {}

        def hold():
            with db.DB_PROXY.atomic():
                db.DB_PROXY.execute_sql("SELECT pg_advisory_xact_lock(%s, 1)", (KEY,))
                db.DB_PROXY.execute_sql("SELECT count(*) FROM pg_stat_activity").fetchone()  # before `wait` connects
                holding.set()
                return until(lock_waiter)

        def wait():
            self.assertTrue(holding.wait(10))
            with db.DB_PROXY.atomic():
                db.DB_PROXY.execute_sql("SELECT pg_advisory_xact_lock(%s, 1)", (KEY,))
            return "got it"

        self.assertTrue(run_all(in_thread(results, "hold", hold), in_thread(results, "wait", wait)))
        self.assertEqual(results, {"hold": True, "wait": "got it"})

    def test_advisory_locks_counts_this_databases_locks_only(self):
        """Under xdist the other workers' databases take the same locks on the same server."""
        other = psycopg2.connect(
            host=os.environ.get("POSTGRES_HOST", "localhost"),
            port=os.environ.get("POSTGRES_PORT", "5432"),
            user=os.environ.get("POSTGRES_USER", "herdbook"),
            password=os.environ.get("POSTGRES_PASSWORD", ""),
            dbname="postgres",
        )
        self.addCleanup(other.close)
        other.cursor().execute("SELECT pg_advisory_lock(%s, 1)", (KEY,))
        self.assertEqual(advisory_locks(KEY), 0)
        with db.DB_PROXY.atomic():
            db.DB_PROXY.execute_sql("SELECT pg_advisory_xact_lock(%s, 2)", (KEY,))
            self.assertEqual((advisory_locks(KEY), advisory_locks(KEY, True), advisory_locks(KEY, False)), (1, 1, 0))
