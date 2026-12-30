#!/usr/bin/env bash
# Synkroniserar produktionsdatabas till demo-databas
#
# Användning:
#   ./sync-demo-db.sh                    # Synkar herdbook -> herdbook_demo
#   ./sync-demo-db.sh help               # Visa hjälp

set -Eeuo pipefail  # -E: the ERR trap reaches functions (telemetry below)

# Two runs must never overlap: the second would drop the staging copy the first is still loading.
SYNC_LOCK="${SYNC_DEMO_LOCK:-/tmp/herdbook-sync-demo.lock}"
exec 8>"$SYNC_LOCK"
if ! flock -n 8; then
	echo "Another demo sync is running (lock $SYNC_LOCK)" >&2
	exit 1
fi

scriptdir=$(dirname "$0")

ENV_FILE="$scriptdir/../.docker/database-variables.env"
SOURCE_DB="herdbook"
TARGET_DB="herdbook_demo"

# Auto-detect database container name (works with any project/worktree name)
if [ -n "${COMPOSE_FILE:-}" ]; then
	CONTAINER=$(docker compose -f "$COMPOSE_FILE" ps -q database 2>/dev/null)
else
	# Try compose files in order: local-production, then default
	for cf in "$scriptdir/../docker-compose.local-production.yml" "$scriptdir/../docker-compose.production.yml" "$scriptdir/../docker-compose.yml"; do
		if [ -f "$cf" ]; then
			CONTAINER=$(docker compose -f "$cf" ps -q database 2>/dev/null) && break
		fi
	done
fi

if [ -z "$CONTAINER" ]; then
	echo "ERROR: Could not find running database container. Is docker compose up?" >&2
	echo "Hint: set COMPOSE_FILE env var to specify the compose file" >&2
	exit 1
fi

usage() {
	cat <<-HELP
		USAGE: $0 [help]

		Synkroniserar produktionsdatabasen ($SOURCE_DB) till demo-databasen ($TARGET_DB).

		Metod: pg_dump | psql till en tom mellandatabas (${TARGET_DB}_staging),
		som rensas och sedan byter namn till demo-databasen (non-disruptive för
		källan; demo-databasen återskapas från scratch — den är helt härledd data)

		Kräver:
		  - Docker compose-miljö med 'database' service igång
		  - Env-fil '$ENV_FILE' med POSTGRES_USER
		  - Valfritt: COMPOSE_FILE env var för att peka på rätt compose-fil
	HELP
}

case ${1:-} in
help | -h | --help)
	usage
	exit 0
	;;
esac

# Ladda databasvariabler
if [ ! -e "$ENV_FILE" ]; then
	printf 'Could not find env file "%s"\n' "$ENV_FILE" >&2
	exit 1
fi

# shellcheck source=/dev/null
source "$ENV_FILE"

if [ -z "${POSTGRES_USER:-}" ]; then
	echo 'Env file should contain variable POSTGRES_USER' >&2
	exit 1
fi

DB_USER="$POSTGRES_USER"

# --- demo_sync_status-telemetri ---------------------------------------------
# Start-, success- och failure-rader skrivs till PROD ($SOURCE_DB); nattens
# dump för med tabellen till demo så båda API:erna kan läsa den. Best-effort:
# saknas tabellen (migration 21 ej körd) blir SYNC_STATUS_ID tom och scriptet
# synkar precis som förut.
DUMP_LOG=$(mktemp /tmp/herdbook-sync-dump.XXXXXX 2>/dev/null || true)
trap 'rm -f "$DUMP_LOG"' EXIT

# -q is load-bearing: without it psql appends the "INSERT 0 1" command tag
# even under -t, the id capture becomes multi-line, and the integer guard
# below silently disables ALL telemetry (found on local-production 2026-08-03).
SYNC_STATUS_ID=$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$SOURCE_DB" -q -t -A -c \
	"INSERT INTO demo_sync_status (started_at) VALUES (now()) RETURNING id;" 2>/dev/null || true)
# Guard against non-integer output (missing table, connection blips, stray
# warnings) — a malformed id would corrupt the later UPDATE ... WHERE id =
# $SYNC_STATUS_ID and disable telemetry silently (Gemini G2). Empty on failure,
# so the best-effort telemetry no-ops and the sync proceeds as before.
if ! [[ "$SYNC_STATUS_ID" =~ ^[0-9]+$ ]]; then
	SYNC_STATUS_ID=""
fi

record_sync_failure() {
	local exit_code=$1 failed_cmd=$2
	[ -z "$SYNC_STATUS_ID" ] && return 0
	local detail
	detail="exit ${exit_code} vid: ${failed_cmd}
$(tail -n 20 "$DUMP_LOG" 2>/dev/null || true)"
	# Dollar-quoting skyddar mot citattecken i felutskriften. OBS: <<SQL
	# (utan bindestreck) — terminatorn står i kolumn 0 så att heredocen
	# inte är beroende av tab-indrag.
	docker exec -i "$CONTAINER" psql -U "$DB_USER" -d "$SOURCE_DB" >/dev/null 2>&1 <<SQL || true
        UPDATE demo_sync_status
        SET finished_at = now(),
            success = false,
            detail = \$sync_detail\$${detail}\$sync_detail\$
        WHERE id = ${SYNC_STATUS_ID};
SQL
}
trap 'record_sync_failure "$?" "$BASH_COMMAND"' ERR

echo "=== Database sync started at $(date) ==="
echo "Source: $SOURCE_DB -> Target: $TARGET_DB"

# Snapshot the source hbuser count BEFORE the dump so the post-load sanity
# check compares against (approximately) the same snapshot pg_dump sees —
# a registration committing during the load must not fail the check.
SOURCE_USERS=$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$SOURCE_DB" -tAc \
	"SELECT count(*) FROM hbuser;")

# The demo's own mail id sequence: the dump leaves the mail tables empty and carries no setval, so the new
# database would count from 1 again and repeat Message-IDs (a pure function of the id) of mail already sent.
# Read from the old demo before the swap, set on the staging copy after its buyers are gone. Empty when the
# database or the sequence does not exist yet.
MAIL_SEQ_SQL="SELECT CASE WHEN to_regclass('mail_message_id_seq') IS NOT NULL THEN (SELECT last_value FROM mail_message_id_seq) END;"
SET_MAIL_SEQ_SQL="SELECT CASE WHEN to_regclass('mail_message_id_seq') IS NOT NULL THEN setval('mail_message_id_seq', GREATEST(%s, (SELECT last_value FROM mail_message_id_seq))) END;"
# The demo's own report code ids, kept the same way: a link and a link session name only the id, so one made in
# yesterday's demo must never meet another herd's code under the same id (#366).
CODE_SEQ_SQL="SELECT CASE WHEN to_regclass('report_access_code_id_seq') IS NOT NULL THEN (SELECT last_value FROM report_access_code_id_seq) END;"
SET_CODE_SEQ_SQL="SELECT CASE WHEN to_regclass('report_access_code_id_seq') IS NOT NULL THEN setval('report_access_code_id_seq', GREATEST(%s, (SELECT last_value FROM report_access_code_id_seq))) END;"
CODE_SEQ=$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$TARGET_DB" -tAc "$CODE_SEQ_SQL" 2>/dev/null || true)
if ! [[ "$CODE_SEQ" =~ ^[0-9]+$ ]]; then
	CODE_SEQ=""
fi
MAIL_SEQ=$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$TARGET_DB" -tAc "$MAIL_SEQ_SQL" 2>/dev/null || true)
if ! [[ "$MAIL_SEQ" =~ ^[0-9]+$ ]]; then
	MAIL_SEQ=""
fi

# The copy is loaded and cleaned in a staging database that nothing reads, and
# only then renamed to the demo database: the demo API never sees production's
# buyers outside the association, not even for a moment (ADR-0016). Loading a
# --clean dump stream into a non-empty database hits FK-ordering errors and
# silently drops rows (e.g. hbuser), so the staging database starts empty.
STAGING_DB="${TARGET_DB}_staging"
# A run that stops before the rename leaves no copy of production behind: the
# staging database still holds its buyers, and nothing else ever drops it.
DROP_STAGING_SQL="DROP DATABASE IF EXISTS $STAGING_DB WITH (FORCE);"
drop_staging() {
	[ -n "${STAGING_RENAMED:-}" ] && return 0
	docker exec "$CONTAINER" psql -U "$DB_USER" -d postgres -q -c "$DROP_STAGING_SQL" >/dev/null 2>&1 || true
}
trap 'drop_staging; rm -f "$DUMP_LOG"' EXIT
echo "Recreating $STAGING_DB from scratch..."
docker exec "$CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -c "$DROP_STAGING_SQL"
docker exec "$CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -c \
	"CREATE DATABASE $STAGING_DB OWNER $DB_USER;"

# Sync using pg_dump | psql (non-disruptive to source DB). The target is
# empty, so no --clean is needed. Abort on the first SQL error — a silently
# broken sync locks recently-registered users out of v2 (demo is the default).
# The queue tables come over without their data: the demo API keeps running
# through the load, and its sender must never see production's mail queue or
# intake items, not even for a moment. A pattern that matches no table (an
# older schema) is fine; notice_setting, a user preference, is copied. Login
# codes and previous addresses are excluded too: unconfirmed and abandoned addresses
# have no place in the test environment.
# The yearly report's drafts, change requests and sale proposals hold unsent text or buyer data; a buyer's
# request (#374) holds a seller's free-text reason, and the demo must not act on production's open requests.
# Rabbit ads (#60) carry sellers' texts and contact choices, and their messages senders' addresses.
# Photo rows (#703) carry ticks and photographers' names: the demo makes its own from has_photo after the load.
SKIP_QUEUE_DATA="--exclude-table-data='mail_*' --exclude-table-data='inbox_*' --exclude-table-data=notice --exclude-table-data='gmail_*' --exclude-table-data=login_code --exclude-table-data=member_previous_address --exclude-table-data=yearly_report_draft --exclude-table-data=member_change_request --exclude-table-data=sale_proposal --exclude-table-data=sale_request --exclude-table-data=pending_litter --exclude-table-data=rabbit_photo --exclude-table-data=ad_photo --exclude-table-data=ad --exclude-table-data=ad_rabbit --exclude-table-data=ad_kit --exclude-table-data=ad_message"
echo "Syncing $SOURCE_DB -> $STAGING_DB via pg_dump..."
# ON_ERROR_STOP=1 aborts psql on the first SQL error; the
# outer set -Eeo pipefail then fires the ERR trap so the failure telemetry row
# is written before the script aborts. tee mirrors the stream to DUMP_LOG for
# record_sync_failure's detail.
docker exec "$CONTAINER" bash -c "
	set -o pipefail
	pg_dump -U $DB_USER --no-owner --no-privileges $SKIP_QUEUE_DATA $SOURCE_DB \
	| psql -U $DB_USER -d $STAGING_DB -q -v ON_ERROR_STOP=1
" 2>&1 | tee "${DUMP_LOG:-/dev/null}" | { grep -v '^$' || true; } | tail -5

# The copy also carries production's buyers outside the association (ADR-0016).
# Only a genebank's managers and helpers may see them, and every read is logged
# in production, not in the demo, so they are removed in the staging database,
# as the next statement after the load. They cannot be left out with
# --exclude-table-data as the queue tables are: herd_tracking points at them,
# and the load's foreign key would fail. One statement, so one transaction: the
# FK (ON DELETE SET NULL) nulls herd_tracking.holder_contact_id and the sales
# stay. An older schema without the table is skipped.
# The same statement closes the yearly report's links (step 3): the codes stay,
# because submissions and commands point at them, but are revoked, and the
# activations are marked sent, so the demo never sends an invitation and its
# round is not closed (FA10). A sale proposal can carry a buyer's name; the
# dump already leaves its rows out, and this deletes any that came anyway.
DROP_BUYERS_SQL="DO \$\$ BEGIN IF to_regclass('buyer_contact') IS NOT NULL THEN UPDATE herd_tracking SET buyer_removed = true WHERE holder_contact_id IS NOT NULL; DELETE FROM buyer_contact; END IF; IF to_regclass('sale_proposal') IS NOT NULL THEN DELETE FROM sale_proposal; END IF; IF to_regclass('report_access_code') IS NOT NULL THEN UPDATE report_access_code SET revoked_at = now() WHERE revoked_at IS NULL; END IF; IF to_regclass('yearly_report_round_genebank') IS NOT NULL THEN UPDATE yearly_report_round_genebank SET sent_at = now() WHERE sent_at IS NULL; END IF; END \$\$;"
echo "Deleting the buyers and closing the report links in $STAGING_DB..."
docker exec "$CONTAINER" psql -U "$DB_USER" -d "$STAGING_DB" -v ON_ERROR_STOP=1 -q -c "$DROP_BUYERS_SQL"

# The same INSERT as RABBIT_PHOTO_BACKFILL_SQL in app/utils/database.py. An older schema gets it from its migration.
BACKFILL_PHOTOS_SQL="DO \$\$ BEGIN IF to_regclass('rabbit_photo') IS NOT NULL THEN INSERT INTO rabbit_photo (id, individual_id, herd_id, is_first, stored, created_at, large) SELECT gen_random_uuid(), i.individual_id, COALESCE((SELECT t.herd_id FROM herd_tracking t WHERE t.individual_id = i.individual_id AND t.voided_at IS NULL ORDER BY t.herd_tracking_date DESC, (t.kind = 'BIRTH') ASC, t.herd_tracking_id DESC LIMIT 1), i.origin_herd_id), true, false, now(), false FROM individual i WHERE i.has_photo AND NOT EXISTS (SELECT 1 FROM rabbit_photo p WHERE p.individual_id = i.individual_id); END IF; END \$\$;"
docker exec "$CONTAINER" psql -U "$DB_USER" -d "$STAGING_DB" -v ON_ERROR_STOP=1 -q -c "$BACKFILL_PHOTOS_SQL"

if [ -n "$MAIL_SEQ" ]; then
	docker exec "$CONTAINER" psql -U "$DB_USER" -d "$STAGING_DB" -v ON_ERROR_STOP=1 -qtAc \
		"${SET_MAIL_SEQ_SQL//%s/$MAIL_SEQ}" >/dev/null
fi
if [ -n "$CODE_SEQ" ]; then
	docker exec "$CONTAINER" psql -U "$DB_USER" -d "$STAGING_DB" -v ON_ERROR_STOP=1 -qtAc \
		"${SET_CODE_SEQ_SQL//%s/$CODE_SEQ}" >/dev/null
fi

# The copy carries prod's genetics version counter, which can repeat a number
# an api-test snapshot is keyed on: a new epoch forces that snapshot to rebuild
# (audit R043). The memoized results are keyed on the pedigree's content and
# need no epoch. Same SQL function as `flask genetics rotate-epoch`; a prod
# database from before the epoch has none, and the migration that adds it on
# the api-test restart draws a random one.
HAS_EPOCH=$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$STAGING_DB" -tAc \
	"SELECT to_regprocedure('rotate_genetics_epoch()') IS NOT NULL;")
if [ "$HAS_EPOCH" = "t" ]; then
	echo "Rotating the genetics epoch of $STAGING_DB..."
	docker exec "$CONTAINER" psql -U "$DB_USER" -d "$STAGING_DB" -v ON_ERROR_STOP=1 -qtAc \
		"SELECT rotate_genetics_epoch();"
fi

# Everyone may try the demo (api-test auto-validates new logins too).
# Safe only because production refuses sessions minted by api-test.
echo "Setting all users to validated in $STAGING_DB..."
docker exec "$CONTAINER" psql -U "$DB_USER" -d "$STAGING_DB" -v ON_ERROR_STOP=1 -c \
	"UPDATE hbuser SET validated = true WHERE validated = false;"

# Swap the cleaned copy in. WITH (FORCE) terminates any lingering backends
# (api-test) before the drop; demo is fully derived data, so dropping is safe.
echo "Replacing $TARGET_DB with $STAGING_DB..."
docker exec "$CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -c \
	"DROP DATABASE IF EXISTS $TARGET_DB WITH (FORCE);"
docker exec "$CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -c \
	"ALTER DATABASE $STAGING_DB RENAME TO $TARGET_DB;"
STAGING_RENAMED=1

echo "Granting permissions..."
docker exec "$CONTAINER" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -c \
	"GRANT ALL PRIVILEGES ON DATABASE $TARGET_DB TO $DB_USER;"

# Verifiera
TABLES=$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$TARGET_DB" -t -c \
	"SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';")

# --- success-rad ------------------------------------------------------------
if [ -n "${SYNC_STATUS_ID:-}" ]; then
	ROWS_SYNCED=$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$TARGET_DB" -t -A -c \
		"SELECT count(*) FROM hbuser;" 2>/dev/null || echo 0)
	docker exec "$CONTAINER" psql -U "$DB_USER" -d "$SOURCE_DB" -c \
		"UPDATE demo_sync_status SET finished_at = now(), success = true, rows_synced = ${ROWS_SYNCED:-0} WHERE id = $SYNC_STATUS_ID;" 2>/dev/null || true
	trap - ERR
fi

# Restart api-test to get fresh database connections — DROP ... WITH (FORCE)
# killed its sessions and Peewee doesn't recover cleanly from terminated
# connections. Runs BEFORE the sanity check so a failed check (exit 1 for the
# cron log) can't leave a running api-test on dead connections. A stopped or
# absent api-test (e.g. during bootstrap) is skipped; a failed restart of a
# RUNNING api-test fails the sync loudly.
restart_api_test() {
	cf="$1"
	cid=$(docker compose -f "$cf" ps --status running -q api-test 2>/dev/null || true)
	if [ -z "$cid" ]; then
		echo "api-test is not running — skipping restart"
	else
		docker compose -f "$cf" restart api-test
	fi
}

echo "Restarting api-test service..."
if [ -n "${COMPOSE_FILE:-}" ]; then
	restart_api_test "$COMPOSE_FILE"
else
	for cf in "$scriptdir/../docker-compose.local-production.yml" "$scriptdir/../docker-compose.production.yml"; do
		if [ -f "$cf" ]; then
			restart_api_test "$cf"
			break
		fi
	done
fi

# Sanity check: every hbuser row from the pre-dump snapshot must have made it
# into demo. A mismatch means the load silently dropped data (the pre-2026-07
# failure mode) — fail loudly so cron logs show it.
TARGET_USERS=$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$TARGET_DB" -tAc \
	"SELECT count(*) FROM hbuser;")
if [ "$SOURCE_USERS" != "$TARGET_USERS" ]; then
	echo "ERROR: hbuser row count mismatch after sync:" \
		"$SOURCE_DB=$SOURCE_USERS $TARGET_DB=$TARGET_USERS" >&2
	exit 1
fi
echo "Sanity check OK: hbuser has $TARGET_USERS rows in both databases"

echo "=== Database sync completed at $(date) ==="
echo "Synced $SOURCE_DB -> $TARGET_DB (${TABLES## } tables)"
