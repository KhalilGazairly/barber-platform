#!/usr/bin/env node
/** Recreates the test database schema and applies every migration as the owner role. */
const path = require('path');
const { execSync } = require('child_process');
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });
const url = process.env.TEST_MIGRATION_DATABASE_URL;
if (!url) {
  console.error('TEST_MIGRATION_DATABASE_URL is not set');
  process.exit(1);
}
if (!/test/.test(new URL(url).pathname)) {
  console.error('Refusing to reset a database whose name does not contain "test"');
  process.exit(1);
}
execSync(`psql "${url}" -v ON_ERROR_STOP=1 -q -c "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;"`, { stdio: 'inherit' });
execSync('npx prisma migrate deploy', {
  stdio: 'inherit',
  cwd: path.resolve(__dirname, '..'),
  env: { ...process.env, DATABASE_URL: url },
});
