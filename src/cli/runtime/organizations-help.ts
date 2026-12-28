/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** `--help` text for `sovrium organizations`, kept beside `command-help.ts`, which registers it. */
export const ORGANIZATIONS_HELP_TEXT = [
  'Usage: sovrium organizations list [config] [--json]',
  '       sovrium organizations create <name> [config] --owner <email>',
  '       sovrium organizations assign <id> [config]',
  '       sovrium organizations export <id> [config] --output <file>',
  '       sovrium organizations close <id> [config]',
  '       sovrium organizations erase <id> [config] [--yes]',
  '',
  'The customer organisations of an app declaring `auth.organizations`, on this',
  'host and without a server.',
  '',
  'Verbs:',
  '  list                          Every organisation, the records of none, and the',
  '                                organisations and records that do not match',
  '  create <name>                 Open one for the account of --owner; prints its id',
  '  assign <id>                   Give it every record that has no organisation',
  '  export <id>                   Write its records, files, people and history as one ZIP',
  '  close <id>                    End what its people, keys and clients reach; keep its records',
  '  erase <id>                    Delete a closed one for good; asks for its name first',
  '',
  'Options:',
  '  --owner <email>               create: the account that owns it',
  '  --output <file>               export: the ZIP to write',
  '  --yes                         erase: do not ask',
  '  --json                        list: print one line of JSON',
  '  --help, -h                    Show this help message',
  '',
  'Exit codes:',
  '  0                             Done, or already so',
  '  1                             Refused: nothing changed, unless the message says so',
].join('\n')
