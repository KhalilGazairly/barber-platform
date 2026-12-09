#!/usr/bin/env bash
# Creates the database roles. Runs once on first container start
# (docker-entrypoint-initdb.d) or manually against any PostgreSQL >= 15:
#   PGHOST=... PGUSER=postgres DB_OWNER_PASSWORD=... DB_APP_PASSWORD=... ./init-roles.sh
#
#  barber_owner : owns schema objects, runs migrations (no superuser needed)
#  app_runtime  : NOLOGIN group with DML grants (created/granted by migrations)
#  barber_app   : LOGIN used by the API; member of app_runtime; NO BYPASSRLS
set -euo pipefail
: "${DB_OWNER_PASSWORD:?DB_OWNER_PASSWORD is required}"
: "${DB_APP_PASSWORD:?DB_APP_PASSWORD is required}"
DB_NAME="${DB_NAME:-barber}"
DB_TEST_NAME="${DB_TEST_NAME:-barber_test}"

psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-${PGUSER:-postgres}}" --dbname postgres \
  -v owner_pw="$DB_OWNER_PASSWORD" -v app_pw="$DB_APP_PASSWORD" \
  -v db="$DB_NAME" -v testdb="$DB_TEST_NAME" <<'SQL'
SELECT 'CREATE ROLE barber_owner LOGIN CREATEROLE NOSUPERUSER NOBYPASSRLS'
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'barber_owner') \gexec
ALTER ROLE barber_owner PASSWORD :'owner_pw';
SELECT 'CREATE ROLE app_runtime NOLOGIN NOBYPASSRLS'
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') \gexec
GRANT app_runtime TO barber_owner WITH ADMIN OPTION;
SELECT 'CREATE ROLE barber_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE'
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'barber_app') \gexec
ALTER ROLE barber_app PASSWORD :'app_pw';
GRANT app_runtime TO barber_app;
SELECT format('CREATE DATABASE %I OWNER barber_owner', :'db')
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db') \gexec
SELECT format('CREATE DATABASE %I OWNER barber_owner', :'testdb')
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'testdb') \gexec
SQL
echo "roles and databases ready"
