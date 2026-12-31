/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** `--help` text for `sovrium storage`, kept beside `command-help.ts`, which registers it. */
export const STORAGE_HELP_TEXT = [
  'Usage: sovrium storage <owed | forget-owed <store> | moved <store> | transfer bytea> [options]',
  '',
  'See the file deletes still owed, per store, forget those of a store you',
  'emptied yourself, say a renamed or copied store is the one the server uses,',
  'and carry the files kept in the database to the store the server uses.',
  '',
  'A delete is owed on the store that held the file until that store confirms it.',
  "Reads the install 'sovrium start' would boot (its database and STORAGE_*",
  'variables); no server needs to run. Never prints a file name or a credential.',
  '',
  'Commands:',
  '  owed                          One line per store: its count and what happens to it',
  '  forget-owed <store>           Forget every delete owed on <store>, named as',
  '                                `owed` prints it; never the store the server uses',
  '  moved <store>                 Carry the files and deletes recorded on <store> to',
  '                                the store the server uses (same provider only)',
  '  transfer bytea                Write the files kept in the database to the store',
  '                                the server uses, check each, then move its record',
  '',
  'Options:',
  '  --json                        Print the listing as JSON (owed)',
  '  --yes                         Go on without a question (forget-owed, moved, transfer)',
  '  --help, -h                    Show this help message',
  '',
  'Environment variables:',
  '  DATABASE_URL                  Postgres connection (default: SQLite in the data dir)',
  '  SOVRIUM_DATA_DIR              Data directory to read (default: ./.sovrium)',
  '  STORAGE_*                     The store the server uses, read as at boot',
  '',
  'Exit codes:',
  '  0                             Listed, forgotten, moved, or transferred',
  '  1                             Refused or failed. Nothing was changed, unless the output says the audit entry was recorded.',
  '  2                             Bad usage',
].join('\n')
