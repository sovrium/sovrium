/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** `--help` text for `sovrium check`, registered through `REFERENCE_HELP` in `reference-help.ts`. */
export const CHECK_HELP_TEXT = [
  'Usage: sovrium check <config> --as <role|anyone> [--about <name>] [--json]',
  '',
  'Say what one person may see, add, change and delete in the app, with the rules',
  'the running app applies, from the configuration alone: no server, no database.',
  '',
  'Arguments:',
  '  config                        Path to config file (.json, .yaml, .yml, .ts)',
  '',
  'Options:',
  '  --as <role|anyone>            A role the app has (admin, member, viewer or one of',
  '                                auth.roles), or anyone: a visitor not signed in',
  '  --about <name>                One kind of thing or detail, by the name the app shows,',
  '                                its stored name or a word of the glossary',
  '  --json                        Print the answer as one JSON object',
  '  --help, -h                    Show this help message',
  '',
  'Exit codes:',
  '  0                             The answer was printed',
  '  1                             A role or name the app does not have, or a config',
  '                                that does not validate',
  '',
  'Examples:',
  '  sovrium check app.yaml --as member --about salaries',
  '  sovrium check app.yaml --as anyone --json',
].join('\n')
