/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The command line of `bun run perf:check`, parsed into a plan. Pure, so the
 * refusals are tested without starting anything.
 */

import { isReportOnlyShape } from '../../lib/perf-budgets'

/**
 * The default shapes, each one spec file under `specs/perf/`. A run with no
 * `--shape` runs exactly these, and their counts are held to the budgets.
 */
export const PERF_SHAPES = [
  'control',
  'crm-readmodel',
  'portal-islands',
  'raw-read',
  'children-list-windows',
  'organizations',
  'bucket-files',
] as const

/**
 * The load shapes: opt-in and report-only. Synthetic models of large business
 * apps at 1k/10k/100k rows (the spec reads the list from `SOVRIUM_PERF_LOAD_SCALES`).
 * Run only when named with `--shape`, never by default, and never held to a
 * ceiling (`isReportOnlyShape` in `scripts/lib/perf-budgets.ts`).
 */
export const PERF_LOAD_SHAPES = [
  'load-wide-table',
  'load-relations',
  'load-dashboard',
  'load-views',
  'load-permissions',
  'load-writes',
  'load-search',
  'load-console',
  'load-boot',
  'load-concurrency',
  'load-people',
  'load-grid-sort-burst',
  'load-saves',
  'load-steady',
  'load-computed-sort',
] as const

/**
 * The opt-in held shapes: run only when named with `--shape`, and their counts
 * held to the budgets like a default shape's. `automation-fanout` boots its own
 * server per engine and waits for 330 automation runs to drain (about a minute
 * each), so the default run (CI's `perf-check`) does not pay it
 * (`docs/infrastructure/testing/performance-check.md`). `automation-run-bar`
 * holds a run's own bookkeeping statements at the bar the decisions set; it
 * boots its own server too and waits on blockers holding their slots.
 */
export const PERF_OPT_IN_SHAPES = ['automation-fanout', 'automation-run-bar'] as const

export type PerfShape =
  | (typeof PERF_SHAPES)[number]
  | (typeof PERF_OPT_IN_SHAPES)[number]
  | (typeof PERF_LOAD_SHAPES)[number]

/** Every shape `--shape` accepts. */
export const KNOWN_PERF_SHAPES: readonly PerfShape[] = [
  ...PERF_SHAPES,
  ...PERF_OPT_IN_SHAPES,
  ...PERF_LOAD_SHAPES,
]

/** Whether every shape of the plan is a load shape: such a run gets the long time budget. */
export const isLoadOnlyPlan = (plan: { readonly shapes: readonly string[] }): boolean =>
  plan.shapes.length > 0 && plan.shapes.every(isReportOnlyShape)

export const PERF_DIALECTS = ['sqlite', 'postgres'] as const
export type PerfDialect = (typeof PERF_DIALECTS)[number]

export interface PerfPlan {
  readonly mode: 'counts' | 'timed'
  readonly shapes: readonly PerfShape[]
  readonly dialects: readonly PerfDialect[]
  /** Run the specs' servers from source rather than the compiled binary (iterating only). */
  readonly source: boolean
  /** Queue on the machine-wide lock instead of refusing when it is held. */
  readonly wait: boolean
  /** Where the JSON report and the markdown summary are written. */
  readonly outDir: string
  /** Hold the counts against `scripts/baselines/perf-budgets.json` after the run. */
  readonly budgets: boolean
  /** The load gate: the most one-minute load a load shape's measured window starts under. */
  readonly loadMax: number
  /** The people shapes run every session as the one admin. */
  readonly sameAccount: boolean
  /** The roles the people shapes give their accounts in turn; empty for the default (admin). */
  readonly peopleRoles: readonly string[]
  /** `DATABASE_POOL_MAX` for every load server, or undefined for the server's default. */
  readonly poolMax?: number | undefined
  /** How long a load-gated run waits for a quiet machine BEFORE it takes the lock, in seconds. */
  readonly quietWaitS: number
  /**
   * Confine the servers and PostgreSQL together to 2 CPUs / 4 GiB (DEC-1791's
   * reference machine, `specs/fixtures/reference-machine.ts`). Linux only;
   * refused anywhere the confinement cannot be applied.
   */
  readonly referenceMachine: boolean
}

/** The wait for a quiet machine before the lock when `--quiet-wait` names none. */
export const DEFAULT_QUIET_WAIT_S = 600

/**
 * Whether a plan's windows are load-gated: a timed run of load shapes. A count
 * does not depend on the machine's load, so a counts run is never gated.
 */
export const isLoadGatedPlan = (plan: Pick<PerfPlan, 'mode' | 'shapes'>): boolean =>
  plan.mode === 'timed' && plan.shapes.some(isReportOnlyShape)

/** The exit status of a load-gated run the machine never let start: not a pass, not a failure of the code. */
export const MACHINE_NOT_QUIET_EXIT = 3

/** The load gate when `--load-max` names none (`specs/perf/_load-measure.ts`). */
export const DEFAULT_LOAD_MAX = 10

export const PERF_USAGE = [
  'Usage: bun run perf:check [--counts|--timed] [--shape <name>]... [--dialects sqlite,postgres]',
  '                          [--source] [--out <dir>] [--no-budgets] [--wait]',
  '                          [--load-max <n>] [--quiet-wait <s>] [--same-account] [--people-roles <a,b>]',
  '                          [--pool-max <n>] [--reference-machine]',
  '',
  `  --shape     one of ${PERF_SHAPES.join(', ')} (repeatable; default: all of these)`,
  `              or a held shape run only when named: ${PERF_OPT_IN_SHAPES.join(', ')}`,
  `              or a report-only load shape, run only when named: ${PERF_LOAD_SHAPES.join(', ')}`,
  '  --dialects  comma-separated engines (default: sqlite)',
  '  --source    run the servers from source instead of the compiled binary; every row is',
  '              labelled `source`, and no number from such a run is a reported number',
  '  --out       output directory (default: perf-results)',
  '  --no-budgets  counts mode only: skip the budget verdict after the run',
  '  --wait      queue on the machine-wide lock instead of refusing',
  `  --load-max  timed load shapes: start only at a one-minute load at or under n (default`,
  `              ${DEFAULT_LOAD_MAX}); counts are never gated. The run waits for it BEFORE taking the`,
  `              lock (--quiet-wait, default ${DEFAULT_QUIET_WAIT_S} s), else exits ${3}: machine not quiet`,
  '  --quiet-wait  seconds a load-gated run waits for a quiet machine before the lock',
  '  --same-account  people shapes: every session the one admin',
  '  --people-roles  people shapes: the roles given to the accounts in turn (default: admin)',
  "  --pool-max  load shapes: DATABASE_POOL_MAX for every load server (default: the server's own)",
  '  --reference-machine  run the servers and PostgreSQL together in one container capped at',
  '              2 CPUs / 4 GiB, the browser on the other cores (DEC-1791); Linux only, refused',
  '              when the confinement cannot be applied; every row names its machine',
].join('\n')

/** The plan, or the reason the command line is refused. */
export const parsePerfArgs = (
  argv: readonly string[]
): { readonly plan: PerfPlan } | { readonly error: string } => {
  const counts = argv.includes('--counts')
  const timed = argv.includes('--timed')
  if (counts && timed) return { error: '--counts and --timed are two runs; pass one.' }
  const shapes: PerfShape[] = []
  let dialects: readonly PerfDialect[] = ['sqlite']
  let outDir = 'perf-results'
  let loadMax = DEFAULT_LOAD_MAX
  let quietWaitS = DEFAULT_QUIET_WAIT_S
  let poolMax: number | undefined
  let peopleRoles: readonly string[] = []
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? ''
    const value = argv[index + 1]
    if (
      arg === '--load-max' ||
      arg === '--pool-max' ||
      arg === '--people-roles' ||
      arg === '--quiet-wait'
    ) {
      if (value === undefined || value.startsWith('--')) return { error: `${arg} needs a value.` }
      index++
      if (arg === '--people-roles') {
        const roles = value.split(',').map((role) => role.trim())
        if (roles.some((role) => !/^[a-z][a-z0-9_-]*$/.test(role))) {
          return { error: `--people-roles takes role names separated by commas, not "${value}".` }
        }
        peopleRoles = roles
        continue
      }
      const number = Number(value)
      if (arg === '--load-max') {
        if (!Number.isFinite(number) || number <= 0) {
          return { error: `--load-max takes a load above zero, not "${value}".` }
        }
        loadMax = number
      } else if (arg === '--quiet-wait') {
        if (!Number.isInteger(number) || number < 0) {
          return { error: `--quiet-wait takes a whole number of seconds, not "${value}".` }
        }
        quietWaitS = number
      } else {
        if (!Number.isInteger(number) || number <= 0) {
          return { error: `--pool-max takes a whole number of connections, not "${value}".` }
        }
        poolMax = number
      }
      continue
    }
    if (arg === '--shape' || arg === '--dialects' || arg === '--out') {
      if (value === undefined || value.startsWith('--')) return { error: `${arg} needs a value.` }
      index++
      if (arg === '--shape') {
        if (!(KNOWN_PERF_SHAPES as readonly string[]).includes(value)) {
          return { error: `unknown shape "${value}"; one of ${KNOWN_PERF_SHAPES.join(', ')}.` }
        }
        shapes.push(value as PerfShape)
      } else if (arg === '--dialects') {
        const parsed = value.split(',').map((part) => part.trim())
        const unknown = parsed.filter(
          (part) => !(PERF_DIALECTS as readonly string[]).includes(part)
        )
        if (unknown.length > 0 || parsed.length === 0) {
          return { error: `unknown dialect(s) "${unknown.join(',')}"; use sqlite and/or postgres.` }
        }
        dialects = [...new Set(parsed as PerfDialect[])]
      } else {
        outDir = value
      }
      continue
    }
    if (
      ![
        '--counts',
        '--timed',
        '--source',
        '--wait',
        '--no-budgets',
        '--same-account',
        '--reference-machine',
        '--help',
        '-h',
      ].includes(arg)
    ) {
      return { error: `unknown argument "${arg}".` }
    }
  }
  const referenceMachine = argv.includes('--reference-machine')
  if (referenceMachine && argv.includes('--source')) {
    return {
      error:
        '--reference-machine runs the compiled binary inside a container; --source has no runtime there.',
    }
  }
  return {
    plan: {
      mode: timed ? 'timed' : 'counts',
      shapes: shapes.length > 0 ? [...new Set(shapes)] : [...PERF_SHAPES],
      dialects,
      source: argv.includes('--source'),
      wait: argv.includes('--wait'),
      outDir,
      budgets: !timed && !argv.includes('--no-budgets'),
      loadMax,
      quietWaitS,
      sameAccount: argv.includes('--same-account'),
      peopleRoles,
      referenceMachine,
      ...(poolMax === undefined ? {} : { poolMax }),
    },
  }
}

/** The spec files the plan runs. */
export const specFilesOf = (plan: PerfPlan): readonly string[] =>
  plan.shapes.map((shape) => `specs/perf/${shape}.perf.ts`)
