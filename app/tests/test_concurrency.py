"""The concurrency tests' lock checks (#609): they see this database's waiters as they come, and nothing else."""

import os
import threading

import psycopg2
import utils.database as db

from tests.concurrency import WAIT, advisory_locks, in_thread, lock_waiter, run_all, until
from tests.database_test import _USE_POSTGRES, DatabaseTest

KEY = 0x54455354  # "TEST": an advisory namespace no code uses; each test takes its own key in it


class TestLockChecks(DatabaseTest):
    def setUp(self):
        super().setUp()
        if not _USE_POSTGRES:
            self.skipTest("locks need PostgreSQL")

    def test_lock_waiter_sees_a_waiter_that_connected_after_pg_stat_activity_was_read(self):
        """The first read of pg_stat_activity in a transaction stays; a waiter that connects later must still show."""
        holding, results = threading.Event(), {}

        def hold():
            with db.DB_PROXY.atomic():
                db.DB_PROXY.execute_sql("SELECT pg_advisory_xact_lock(%s, 1)", (KEY,))
                db.DB_PROXY.execute_sql("SELECT count(*) FROM pg_stat_activity").fetchone()  # before `wait` connects
                holding.set()
                return until(lock_waiter)

        def wait():
            self.assertTrue(holding.wait(WAIT))
            with db.DB_PROXY.atomic():
                db.DB_PROXY.execute_sql("SELECT pg_advisory_xact_lock(%s, 1)", (KEY,))
            return "got it"

        self.assertTrue(run_all(in_thread(results, "hold", hold), in_thread(results, "wait", wait)))
        self.assertEqual(results, {"hold": True, "wait": "got it"})

    def _elsewhere(self):
        """A connection to another database on the same server, as another xdist worker's is."""
        other = psycopg2.connect(
            host=os.environ.get("POSTGRES_HOST", "localhost"),
            port=os.environ.get("POSTGRES_PORT", "5432"),
            user=os.environ.get("POSTGRES_USER", "herdbook"),
            password=os.environ.get("POSTGRES_PASSWORD", ""),
            dbname="postgres",
        )
        other.autocommit = True
        self.addCleanup(other.close)
        return other

    def test_lock_waiter_does_not_count_a_waiter_in_another_database(self):
        holder, waiter = self._elsewhere(), self._elsewhere()
        holder.cursor().execute("SELECT pg_advisory_lock(%s, 3)", (KEY,))
        waiting = threading.Thread(target=waiter.cursor().execute, args=("SELECT pg_advisory_lock(%s, 3)", (KEY,)))
        waiting.start()
        self.addCleanup(waiting.join, WAIT)
        self.addCleanup(holder.cursor().execute, "SELECT pg_advisory_unlock(%s, 3)", (KEY,))

        def waits_elsewhere():
            with holder.cursor() as cursor:
                cursor.execute("SELECT count(*) FROM pg_locks WHERE NOT granted AND classid = %s AND objid = 3", (KEY,))
                return cursor.fetchone()[0]

        self.assertTrue(until(waits_elsewhere))
        self.assertFalse(lock_waiter())

    def test_advisory_locks_counts_this_databases_locks_only(self):
        """Under xdist the other workers' databases take the same locks on the same server."""
        other = self._elsewhere()
        other.cursor().execute("SELECT pg_advisory_lock(%s, 1)", (KEY,))
        self.assertEqual(advisory_locks(KEY), 0)
        with db.DB_PROXY.atomic():
            db.DB_PROXY.execute_sql("SELECT pg_advisory_xact_lock(%s, 2)", (KEY,))
            self.assertEqual((advisory_locks(KEY), advisory_locks(KEY, True), advisory_locks(KEY, False)), (1, 1, 0))
