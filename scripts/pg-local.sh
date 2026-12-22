#!/usr/bin/env bash
# A disposable local PostgreSQL for development and tests (migration, decision D-M1).
#
#   scripts/pg-local.sh start    create the cluster if needed, start it, create the databases
#   scripts/pg-local.sh stop     stop it
#   scripts/pg-local.sh reset    stop it and delete everything in it
#   scripts/pg-local.sh status   say whether it runs
#   scripts/pg-local.sh recreate <db>  drop and create one radar_* database
#   scripts/pg-local.sh url [db] print the owner's connection address (default database: radar_dev)
#
# Three kinds of role, as on a hosted database:
#   radar_admin   the cluster's superuser: creates and drops databases, and is what the tests arrange and
#                 check with. Nothing of the product ever connects as it.
#   radar_owner   owns the schema and runs the migrations. NOT a superuser and no BYPASSRLS: what a migration
#                 or a definer function may do here is what it may do on a hosted database.
#   radar_app, radar_worker (and their local logins)   created by the migrations; what the product runs as.
#
# It listens on 127.0.0.1 only, on a port of its own, and keeps its files in data/pg (never in git).
# It holds synthetic and local data only: nothing here is ever pointed at a hosted database.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGDIR="${RADAR_PG_DIR:-$ROOT/data/pg}"
PORT="${RADAR_PG_PORT:-54329}"
SUPER="radar_admin"
OWNER="radar_owner"
DATABASES=(radar_dev radar_test)

# RADAR_PG_EXTERNAL=1: the server is not ours to start or stop (a PostgreSQL service beside a CI job, already
# listening on 127.0.0.1:$PORT with $SUPER as its superuser and no password). Only the roles and the
# databases are made; "stop" and "reset" do nothing.
EXTERNAL="${RADAR_PG_EXTERNAL:-}"
if [ -n "$EXTERNAL" ]; then
  command -v psql >/dev/null 2>&1 || { echo "psql is not installed." >&2; exit 1; }
else
  for bin in initdb pg_ctl psql; do
    command -v "$bin" >/dev/null 2>&1 || { echo "PostgreSQL is not installed ($bin not found). Install version 17, for example: brew install postgresql@17" >&2; exit 1; }
  done
fi

running() { if [ -n "$EXTERNAL" ]; then psql -X -q -h 127.0.0.1 -p "$PORT" -U "$SUPER" -d postgres -tAc "select 1" >/dev/null 2>&1; else pg_ctl -D "$PGDIR" status >/dev/null 2>&1; fi; }
q() { psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PORT" -U "$SUPER" -d "${2:-postgres}" -tAc "$1"; }

case "${1:-}" in
  start)
    if [ -n "$EXTERNAL" ]; then
      running || { echo "No PostgreSQL answers on 127.0.0.1:$PORT as $SUPER (RADAR_PG_EXTERNAL is set, so none is started here)." >&2; exit 1; }
    elif [ ! -f "$PGDIR/PG_VERSION" ]; then
      mkdir -p "$PGDIR"
      # Local connections only, trusted: the cluster is bound to loopback and holds nothing real.
      initdb -D "$PGDIR" -U "$SUPER" --auth=trust --encoding=UTF8 --locale=C >/dev/null
      {
        echo "listen_addresses = '127.0.0.1'"
        echo "port = $PORT"
        echo "unix_socket_directories = ''"
        echo "timezone = 'UTC'"
        echo "log_timezone = 'UTC'"
        echo "max_connections = 50"
      } >> "$PGDIR/postgresql.conf"
    fi
    [ -n "$EXTERNAL" ] || running || pg_ctl -D "$PGDIR" -l "$PGDIR/server.log" -w start >/dev/null
    # The owner of the schema: may create the product's roles, nothing more.
    [ "$(q "select 1 from pg_roles where rolname = '$OWNER'")" = "1" ] || q "create role $OWNER login nosuperuser createrole nocreatedb nobypassrls"
    # A cluster from before radar_owner existed: its product roles were made by the superuser, and the owner
    # must be able to grant them (a role it creates itself it can grant already). To grant only: the owner
    # does not act as them and does not inherit what they may see, exactly as with a role it created itself.
    for role in radar_app radar_worker radar_auth; do
      [ "$(q "select 1 from pg_roles where rolname = '$role'")" = "1" ] && q "grant $role to $OWNER with admin true, inherit false, set false" || true
    done
    for db in "${DATABASES[@]}"; do
      [ "$(q "select 1 from pg_database where datname = '$db'")" = "1" ] || q "create database $db owner $OWNER"
      if [ "$(q "select pg_get_userbyid(datdba) from pg_database where datname = '$db'")" != "$OWNER" ]; then
        # Made before radar_owner existed: handed over as it is, nothing dropped.
        psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PORT" -U "$SUPER" -d "$db" -f "$ROOT/scripts/pg-local-adopt.sql" >/dev/null
        q "alter database $db owner to $OWNER"
        echo "handed $db over to $OWNER"
      fi
    done
    echo "PostgreSQL $(q 'show server_version') on 127.0.0.1:$PORT (databases: ${DATABASES[*]})"
    ;;
  stop)
    if [ -n "$EXTERNAL" ]; then echo "not ours to stop"; elif running; then pg_ctl -D "$PGDIR" -m fast -w stop >/dev/null; echo "stopped"; else echo "not running"; fi
    ;;
  reset)
    [ -z "$EXTERNAL" ] || { echo "not ours to reset"; exit 0; }
    running && pg_ctl -D "$PGDIR" -m immediate -w stop >/dev/null
    case "$PGDIR" in "$ROOT"/data/*|/private/tmp/*|/tmp/*) rm -rf "$PGDIR"; echo "deleted $PGDIR";; *) echo "refusing to delete $PGDIR: not a disposable location" >&2; exit 1;; esac
    ;;
  status)
    if running; then echo "running on 127.0.0.1:$PORT"; else echo "not running"; exit 3; fi
    ;;
  recreate)
    # An empty database under this name (for the browser tests): dropped if it exists, then created.
    db="${2:?name of the database}"
    case "$db" in radar_*) ;; *) echo "refusing: only radar_* databases are recreated" >&2; exit 1;; esac
    running || { echo "not running: scripts/pg-local.sh start" >&2; exit 1; }
    q "drop database if exists $db with (force)"; q "create database $db owner $OWNER"; echo "recreated $db"
    ;;
  url)
    echo "postgres://$OWNER@127.0.0.1:$PORT/${2:-radar_dev}"
    ;;
  *)
    sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 2
    ;;
esac
