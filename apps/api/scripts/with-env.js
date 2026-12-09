#!/usr/bin/env node
/**
 * Usage: with-env.js <VAR_FOR_DATABASE_URL> <command...>
 * Loads the repository .env, sets DATABASE_URL from the given variable
 * (e.g. MIGRATION_DATABASE_URL so migrations run as the schema owner) and runs the command.
 */
const path = require('path');
const { spawnSync } = require('child_process');
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });
const [, , source, ...cmd] = process.argv;
if (!process.env[source]) {
  console.error(`${source} is not set`);
  process.exit(1);
}
const res = spawnSync(cmd[0], cmd.slice(1), {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, DATABASE_URL: process.env[source] },
});
process.exit(res.status ?? 1);
