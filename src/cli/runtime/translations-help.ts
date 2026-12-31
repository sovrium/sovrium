/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** `--help` text for `sovrium translations`, kept beside `command-help.ts`, which registers it. */
export const TRANSLATIONS_HELP_TEXT = [
  'Usage: sovrium translations check [config] [--to <lang>...] [--json] [--strict]',
  '       sovrium translations lock [config] [--to <lang>...]',
  '',
  "Report what the app's own copy still needs translating, and remember what was",
  'translated. Reads the languages.translations dictionaries of the config,',
  'validated first as `sovrium validate` does. Neither command writes the config,',
  'and neither calls an AI provider or the network: translate with your own AI',
  'client, then check and lock.',
  '',
  'Commands:',
  '  check                         Per target language: keys missing, keys stale',
  '                                since the lock, glossary terms not used, and',
  '                                excluded terms changed',
  '  lock                          Write translations.lock.json beside the config:',
  "                                the sha256 of each translated key's source text",
  '',
  'Arguments:',
  '  config                        Path to config file (.json, .yaml, .yml, .ts)',
  '                                (auto-discovered when omitted)',
  '',
  'Options:',
  '  --to <lang>                   A target language, repeatable (default: every',
  '                                declared language but the default one)',
  '  --json                        Print the report as one JSON object (check)',
  '  --strict                      Exit 1 when anything is reported (check)',
  '  --help, -h                    Show this help message',
  '',
  'Exit codes:',
  '  0                             Reported, or locked',
  '  1                             The config does not validate, the app declares',
  '                                no languages, or --strict found something',
  '  2                             Bad usage, or --to names an undeclared language',
].join('\n')
