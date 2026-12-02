/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** `--help` text for `sovrium advise`, kept beside `command-help.ts`, which registers it. */
export const ADVISE_HELP_TEXT = [
  'Usage: sovrium advise [config] [options]',
  '',
  'Review an app for what is risky, slow or hard to answer, and say what to change.',
  '',
  'Each finding has a rule, a category (security, performance, forms), a severity',
  '(high, medium, low), the path in the config it is about, what is wrong and the',
  'fix. A secret is named by where it sits, never printed. Nothing is sent over the',
  'network: a host is judged from what is written.',
  '',
  'Arguments:',
  '  config                        Path to config file (.json, .yaml, .yml, .ts)',
  '                                (auto-discovered when omitted)',
  '',
  'Options:',
  '  --database                    Also read the database, read-only, for the performance rules',
  '  --json                        Print { findings, summary } as JSON and nothing else',
  '  --strict                      Exit 1 when a finding is high (for CI)',
  '  --help, -h                    Show this help message',
  '',
  'Environment variables:',
  '  BASE_URL                      Public base URL, checked for https',
  '  DATABASE_URL                  Database --database reads (default: SQLite in the data dir)',
  '',
  'Exit codes:',
  '  0                             The report was printed',
  '  1                             --strict and a high finding, a config that does not',
  '                                validate, or a database that cannot be opened read-only',
  '',
  'Examples:',
  '  sovrium advise app.yaml                    # Security and form findings',
  '  sovrium advise app.yaml --database         # Add the performance findings',
  '  sovrium advise app.yaml --json --strict    # In CI: fail on a high finding',
].join('\n')
