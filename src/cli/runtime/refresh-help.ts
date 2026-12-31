/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** `--help` text for `sovrium refresh`, kept beside `command-help.ts`, which registers it. */
export const REFRESH_HELP_TEXT = [
  'Usage: sovrium refresh [config] [options]',
  '',
  'Recompute the materialized views the config declares, then exit.',
  '',
  'A view that stores its rows (materialized: true) is recomputed in one',
  'statement. When the database refuses the new rows, the view keeps the rows it',
  'held, the command names it and exits 1. On SQLite a materialized view is a',
  'plain view, always current, so there is nothing to recompute.',
  '',
  'Arguments:',
  '  config                        Path to config file (.json, .yaml, .yml, .ts)',
  '                                (auto-discovered when omitted)',
  '',
  'Options:',
  '  --view <id>                   Recompute this view only',
  '  --help, -h                    Show this help message',
  '',
  'Environment variables:',
  '  DATABASE_URL                  Postgres connection (default: SQLite in the data dir)',
  '  SOVRIUM_DATA_DIR              Data directory to read (default: ./.sovrium)',
  '',
  'Exit codes:',
  '  0                             Every view was recomputed, or is always current',
  '  1                             A view is not declared or could not be recomputed',
].join('\n')
