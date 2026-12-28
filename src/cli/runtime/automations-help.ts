/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** `--help` text for `sovrium automations`, kept beside `command-help.ts`, which registers it. */
export const AUTOMATIONS_HELP_TEXT = [
  'Usage: sovrium automations test <automation> [config] (--from-run <id> | --input <file>) [options]',
  '       sovrium automations held <automation> [config] [--release | --discard] [--run <id>] [--json]',
  '',
  'Run an automation, or one of its top-level steps, on data you choose, on this',
  'host and without a server. It has the side effects a run has (records written,',
  'email sent) and is recorded as a run whose trigger name is `test`.',
  '',
  'The data is an input file `{ "trigger": {…}, "steps": { "<step>": {…} } }`',
  '(the trigger data, and the outputs of earlier steps the step reads), or an',
  'earlier run of the same automation: its trigger data and recorded outputs.',
  '',
  '`held` lists the runs flood protection held, oldest first; --release runs them',
  'in that order, each once, as the run would have run; --discard cancels them',
  'and clears the trigger data they kept. --run takes the one run it names.',
  '',
  'Arguments:',
  '  automation                    Name of the automation in the config',
  '  config                        Path to config file (.json, .yaml, .yml, .ts)',
  '                                (auto-discovered when omitted)',
  '',
  'Options:',
  '  --step <name>                 Run this top-level step alone',
  '  --from-run <id>               Use the data of an earlier, ended run',
  '  --input <file>                Use the trigger data and step outputs of a JSON file',
  '  --as <email>                  Run as that account, as a run she started by hand',
  '  --organization <id>           With --input: the customer organisation the run works in,',
  '                                in an app declaring auth.organizations',
  '  --json                        Print one line: { runId, automation, step, status, output, error }',
  '  --release                     held: run the held runs',
  '  --discard                     held: cancel the held runs, running nothing',
  '  --run <id>                    held: take this held run only',
  '  --help, -h                    Show this help message',
  '',
  'Exit codes:',
  '  0                             The run completed, completed with errors, or paused',
  '  1                             The run failed, or the test was refused and nothing ran',
].join('\n')
