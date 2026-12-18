#!/usr/bin/env bash
#
# Read-only PostgreSQL backup-role preflight.
#
# This script does not create roles, grant permissions, reload PostgreSQL,
# write a dump, migrate, or modify application data. Run it as the approved
# backup OS account after the DBA has provisioned the role.
#
set -euo pipefail

pg_bin_dir=${BACKUP_PG_BIN_DIR:-/usr/lib/postgresql/18/bin}
pg_host=${BACKUP_PG_HOST:-/var/run/postgresql}
pg_port=${BACKUP_PG_PORT:-5432}
pg_db=${BACKUP_PG_DB:-truevine_voice}
pg_role=${BACKUP_PG_ROLE:-truevine_backup}

psql_bin="$pg_bin_dir/psql"
pg_dump_bin="$pg_bin_dir/pg_dump"
test -x "$psql_bin"
test -x "$pg_dump_bin"
[[ "$pg_port" =~ ^[0-9]+$ ]]
[[ "$pg_db" =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]
[[ "$pg_role" =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]

psql_read() {
  "$psql_bin" -XAtw -v ON_ERROR_STOP=1 \
    -h "$pg_host" -p "$pg_port" -U "$pg_role" -d "$pg_db" -c "$1"
}

identity=$(psql_read "
  SELECT current_user
    || '|' || current_database()
    || '|' || (current_setting('server_version_num') = '180007')
    || '|' || has_schema_privilege(current_user, 'public', 'USAGE')
    || '|' || has_database_privilege(current_user, current_database(), 'CONNECT')
")
IFS='|' read -r current_user current_database version_ok schema_ok connect_ok <<< "$identity"
test "$current_user" = "$pg_role"
test "$current_database" = "$pg_db"
test "$version_ok" = t
test "$schema_ok" = t
test "$connect_ok" = t

role_flags=$(psql_read "
  SELECT rolcanlogin
    || '|' || rolsuper
    || '|' || rolcreatedb
    || '|' || rolcreaterole
    || '|' || rolreplication
    || '|' || rolbypassrls
    || '|' || rolinherit
    FROM pg_roles
   WHERE rolname = current_user
")
test "$role_flags" = 't|f|f|f|f|f|f'

missing_select=$(psql_read "
  SELECT count(*)
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relkind IN ('r', 'p')
     AND NOT has_table_privilege(current_user, c.oid, 'SELECT')
")
test "$missing_select" = 0

writable_tables=$(psql_read "
  SELECT count(*)
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relkind IN ('r', 'p')
     AND (
       has_table_privilege(current_user, c.oid, 'INSERT')
       OR has_table_privilege(current_user, c.oid, 'UPDATE')
       OR has_table_privilege(current_user, c.oid, 'DELETE')
       OR has_table_privilege(current_user, c.oid, 'TRUNCATE')
       OR has_table_privilege(current_user, c.oid, 'REFERENCES')
       OR has_table_privilege(current_user, c.oid, 'TRIGGER')
     )
")
test "$writable_tables" = 0

# Schema-only output is discarded. This verifies pg_dump can read the catalog
# without writing a production archive or exposing schema contents in logs.
"$pg_dump_bin" --schema-only --no-owner --no-privileges \
  -h "$pg_host" -p "$pg_port" -U "$pg_role" -d "$pg_db" >/dev/null

printf 'PASS role=%s database=%s server_version_num=180007 read_only_tables=%s\n' \
  "$current_user" "$current_database" "$writable_tables"
