/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The command line of `bun run quality`: usage text and unknown-flag refusal.
 *
 * `--help` and `-h` print the usage and never start a run: a full one costs
 * minutes of CPU on a machine where only one quality run may exist at a time. An
 * unknown flag is refused rather than ignored, or a mistyped `--skip-typo` would
 * run the gate the operator meant to skip.
 *
 * The usage is rendered from the step registry and the drift registry, not
 * restated, so a new gate's flag appears here the moment it is registered.
 */

import { printJournalError } from '@/infrastructure/logging/cli-output'

/** One flag and the sentence describing it. */
export interface QualityFlag {
  readonly flag: string
  readonly description: string
}

/** Flags that are not a step's own `skipFlag` and not a drift check's. */
export const QUALITY_GENERAL_FLAGS: readonly QualityFlag[] = [
  { flag: '--help, -h', description: 'Print this usage and exit without running anything' },
  {
    flag: '--wait',
    description:
      'If another heavy gate holds the machine-wide lock, queue: the oldest waiter polls every 5 s, the rest every 30 s',
  },
  {
    flag: '--no-cache',
    description:
      'Bypass the ESLint, Declaration Emit and Knip caches (pre-merge sanity run; the TypeScript step has no cache)',
  },
  { flag: '--skip-e2e', description: 'Skip the Smart E2E step entirely' },
  { flag: '--skip-coverage', description: 'Back-compat alias for --skip-test-presence' },
]

/** Every flag spelling the script accepts, for {@link unknownQualityFlags}. */
export const acceptedQualityFlags = (
  stepSkipFlags: readonly string[],
  driftSkipFlags: readonly string[]
): ReadonlySet<string> =>
  new Set([
    '--help',
    '-h',
    '--wait',
    '--no-cache',
    '--skip-e2e',
    '--skip-coverage',
    ...stepSkipFlags,
    ...driftSkipFlags,
  ])

/** `true` for `--help` / `-h` anywhere on the command line. */
export const wantsQualityHelp = (args: readonly string[]): boolean =>
  args.includes('--help') || args.includes('-h')

/**
 * Arguments that look like flags (start with `-`) and are not accepted.
 * A bare `--` separator is tolerated: `bun run quality -- --skip-e2e` is a
 * natural spelling and forwards it verbatim.
 */
export const unknownQualityFlags = (
  args: readonly string[],
  accepted: ReadonlySet<string>
): readonly string[] =>
  args.filter((arg) => arg.startsWith('-') && arg !== '--' && !accepted.has(arg))

/** The `bun run quality --help` text. */
export const renderQualityUsage = (
  steps: readonly { readonly name: string; readonly skipFlag?: string }[],
  driftSkipFlags: readonly string[]
): string => {
  const skippable = steps.filter(
    (step): step is { readonly name: string; readonly skipFlag: string } =>
      step.skipFlag !== undefined
  )
  const width = Math.max(
    ...QUALITY_GENERAL_FLAGS.map((f) => f.flag.length),
    ...skippable.map((s) => s.skipFlag.length)
  )
  const row = (flag: string, description: string): string =>
    `  ${flag.padEnd(width)}  ${description}`
  return [
    'Usage: bun run quality [<file>] [flags]',
    '',
    'Tier-1 code quality. With <file>, checks that one file; without, runs the',
    'full pipeline with Smart E2E. One run at a time machine-wide: a second',
    'run refuses (exit 1) while another holds the lock, unless --wait.',
    '',
    'General:',
    ...QUALITY_GENERAL_FLAGS.map((f) => row(f.flag, f.description)),
    '',
    'Skip one gate:',
    ...skippable.map((s) => row(s.skipFlag, `Skip ${s.name}`)),
    '',
    `Skip one drift check (forwarded to the Global Drift Check, ${driftSkipFlags.length} flags):`,
    ...driftSkipFlags.map((flag) => `  ${flag}`),
    '',
  ].join('\n')
}

/**
 * Answer `--help` (usage, exit 0) and refuse unknown flags (exit 2) — both
 * before anything runs. Returns only when the command line is valid.
 */
export const handleQualityCommandLine = (
  args: readonly string[],
  steps: readonly { readonly name: string; readonly skipFlag?: string }[],
  driftSkipFlags: readonly string[]
): void => {
  if (wantsQualityHelp(args)) {
    process.stdout.write(renderQualityUsage(steps, driftSkipFlags))
    process.exit(0)
  }
  const accepted = acceptedQualityFlags(
    steps.flatMap((step) => (step.skipFlag === undefined ? [] : [step.skipFlag])),
    driftSkipFlags
  )
  const unknown = unknownQualityFlags(args, accepted)
  if (unknown.length > 0) {
    printJournalError(
      'quality',
      `Unknown ${unknown.length === 1 ? 'flag' : 'flags'}: ${unknown.join(', ')}. ` +
        'Nothing was run. `bun run quality --help` lists every accepted flag.'
    )
    process.exit(2)
  }
}
