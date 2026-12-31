/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** `--help` text for `sovrium reindex`, kept beside `command-help.ts`, which registers it. */
export const REINDEX_HELP_TEXT = [
  'Usage: sovrium reindex [config] [options]',
  '',
  'Rebuild the AI knowledge index from the shell, then exit.',
  '',
  'Embeds every document in AI_KNOWLEDGE_DIR, then, on PostgreSQL, the knowledge',
  'tables of every agent. The database schema is brought forward first, so the',
  'index exists on a database no server has started against yet.',
  '',
  'Arguments:',
  '  config                        Path to config file (.json, .yaml, .yml, .ts)',
  '                                (auto-discovered when omitted)',
  '',
  'Options:',
  '  --help, -h                    Show this help message',
  '',
  'Environment variables:',
  '  DATABASE_URL                  Postgres connection (default: SQLite in the data dir)',
  '  AI_KNOWLEDGE_DIR              The directory of documents to embed',
  '  AI_PROVIDER                   The embedding provider (default: ollama)',
  '',
  'Exit codes:',
  '  0                             The index was rebuilt',
  '  1                             The config, the database or the provider failed',
].join('\n')
