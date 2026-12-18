"""
Helpers for the concurrency tests: run work on its own connection, and wait until Postgres shows that a transaction
waits for a lock. Under xdist, the other workers' databases share the server, so every check is limited to this
database.
"""

import threading
import time

import utils.database as db

# Generous: a passing test stops waiting as soon as the waiter shows; only a broken one waits this long.
WAIT = 30


def until(condition, timeout=WAIT):
    """Polls `condition` until it holds; False after `timeout` seconds."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if condition():
            return True
        time.sleep(0.05)
    return False


def lock_waiter():
    """
    A session of this database waits for a lock (pg_locks): the other thread is blocked where the test expects it.
    Postgres keeps the first pg_stat_activity it reads in a transaction until the transaction ends, so a waiter that
    connected later would never show: the snapshot is cleared before each look.
    """
    db.DB_PROXY.execute_sql("SELECT pg_stat_clear_snapshot()")
    (count,) = db.DB_PROXY.execute_sql(
        "SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid "
        "WHERE NOT l.granted AND a.datname = current_database()"
    ).fetchone()
    return count > 0


def advisory_locks(classid, granted=None):
    """The advisory locks in namespace `classid` in this database; only the granted or waiting ones if given."""
    (count,) = db.DB_PROXY.execute_sql(
        "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND classid = %s "
        "AND granted = coalesce(%s, granted) "
        "AND database = (SELECT oid FROM pg_database WHERE datname = current_database())",
        (classid, granted),
    ).fetchone()
    return count


def in_thread(results, key, work):
    """Runs `work` on its own connection; its result, or the exception's repr, goes to results[key]."""

    from herdbook import APP  # noqa: PLC0415  # here, so that test_database.py's lock checks load no app

    def run():
        try:
            with APP.app_context():
                results[key] = work()
        except Exception as exc:  # noqa: BLE001  # the test reports any failure, a deadlock included
            results[key] = repr(exc)
        finally:
            db.DB_PROXY.close()

    return threading.Thread(target=run)


def join_started(*threads):
    """Joins the threads that were started: a test's finally calls it, so that no thread outlives the test."""
    for thread in threads:
        if thread.ident is not None:
            thread.join(2 * WAIT)


def run_all(*threads):
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=2 * WAIT)
    return not any(thread.is_alive() for thread in threads)
