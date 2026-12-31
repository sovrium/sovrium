/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The behaviour runner's command line, parsed without touching anything.
 *
 * Two refusals are the contract, and both exit 2 before a server boots:
 *
 * - **`--clock` is required.** Every "today" the seed resolves and every "now"
 *   the server and browser compute come from it; a corpus captured on the real
 *   clock cannot be re-captured, so it cannot be compared. `--reindex` is the
 *   one exemption: it renders an existing run and reads that run's clock from
 *   its manifest.
 * - **An unknown flag is an error**, never ignored. A misspelled `--viewport
 *   mobile` that silently captured all three viewports would cost an hour and
 *   look complete.
 *
 * Pure: `today` is passed in, so the default run id is testable.
 */

import { parseClock } from '../../../lib/dev-clock'
import {
  DATASETS,
  SCHEMES,
  VIEWPORT_NAMES,
  type Dataset,
  type Scheme,
  type ViewportName,
} from './scenario-schema'
import { isRunId } from './shot-paths'

export const USAGE_EXIT_CODE = 2

export interface BehaviourArgs {
  readonly hosts: 'all' | readonly string[]
  readonly datasets: readonly Dataset[]
  /** Normalised UTC ISO; `''` only under `--reindex`. */
  readonly clock: string
  /** The clock's UTC day — what `sovrium seed --today` takes. */
  readonly seedDay: string
  readonly runId: string
  readonly viewports?: readonly ViewportName[]
  readonly schemes?: readonly Scheme[]
  readonly dpr?: number
  readonly only: readonly string[]
  readonly force: boolean
  readonly keepData: boolean
  readonly reindex?: string
  readonly diffAgainst?: string
  readonly concurrency: number
  readonly smtp?: 'mailpit'
  readonly ai?: 'mock'
  readonly faults: 'all' | 'none' | readonly string[]
  readonly faultMatrix: boolean
  readonly explore: boolean
  readonly exploreRoles: readonly string[]
  readonly exploreHosts?: readonly string[]
  readonly exploreAllowDestructive: boolean
  /** `--explore-pages <glob,…>`: narrow explore to these console page paths. */
  readonly explorePages?: readonly string[]
  /** `--scenarios [app=|console=]<path>`: replace that kind's scenario file on every host. */
  readonly scenarios: readonly { readonly kind: 'app' | 'console'; readonly path: string }[]
  /** The arguments as given, for the manifest header. */
  readonly raw: readonly string[]
}

export type ParseOutcome =
  | { readonly kind: 'run'; readonly args: BehaviourArgs }
  | { readonly kind: 'help' }
  | { readonly kind: 'usage-error'; readonly message: string }

export const BEHAVIOUR_HELP = `capture:behaviour — the console behaviour + screenshot corpus

  bun run capture:behaviour --clock <iso> [options]

  --clock <iso>            REQUIRED. The fixed instant of the seed, the server and the browser
  --hosts <a,b|all>        hosts to capture (templates by slug, kitchen-sink). Default all;
                           all leaves out the parity host, captured only when named
  --datasets <list>        empty, seeded. Default both (a host without seed/ has empty only)
  --run-id <id>            YYYY-MM-DD[-HH-MM-SS], one id per campaign. Default today
  --viewports <list>       narrow to desktop, tablet, mobile (recorded in the manifest)
  --schemes <list>         narrow to light, dark (recorded in the manifest)
  --dpr <n>                one device scale for every viewport
  --only <id-glob>         repeatable; * stays in one id segment, ** crosses them
  --force                  re-shoot shots that already have a record
  --keep-data              keep each host's temp copy and data dir
  --reindex <run dir>      rebuild manifest.json + index.md from the shot records, no capture
  --diff-against <file>    add a column comparing sha256 with another manifest.json
  --concurrency <n>        hosts at once (default 1)
  --smtp mailpit           route mail to the Mailpit fixture
  --ai mock                boot the AI mock and point hosts at it
  --faults <list|none>     fault names to capture, or none. Default all declared
  --fault-matrix           fault shots take the full matrix, not desktop light
  --explore                record every link, button and form of each console page
  --explore-roles <list>   default admin,viewer
  --explore-hosts <list>   default every captured host
  --explore-allow-destructive  run destructive confirms, last
  --explore-pages <globs>  narrow explore to these console paths (e.g. /users,/design-system/**)
  --scenarios [app=|console=]<path>  repeatable; use this scenario file instead of the
                           committed one of that kind (bare path = console)
`

const BOOLEAN_FLAGS = [
  '--force',
  '--keep-data',
  '--fault-matrix',
  '--explore',
  '--explore-allow-destructive',
] as const
const VALUE_FLAGS = [
  '--clock',
  '--hosts',
  '--datasets',
  '--run-id',
  '--viewports',
  '--schemes',
  '--dpr',
  '--only',
  '--reindex',
  '--diff-against',
  '--concurrency',
  '--smtp',
  '--ai',
  '--faults',
  '--explore-roles',
  '--explore-hosts',
  '--scenarios',
  '--explore-pages',
] as const
const REPEATABLE = new Set<string>(['--only', '--scenarios'])
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

class UsageError extends Error {}

/** `--name value` and `--name=value`, collected; unknown and doubled flags refused. */
const tokenize = (argv: readonly string[]): ReadonlyMap<string, readonly string[]> => {
  const values = new Map<string, string[]>()
  const add = (flag: string, value: string): void => {
    const seen = values.get(flag)
    if (seen !== undefined && !REPEATABLE.has(flag)) throw new UsageError(`${flag} was given twice`)
    values.set(flag, [...(seen ?? []), value])
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] as string
    const eq = token.indexOf('=')
    const flag = eq === -1 ? token : token.slice(0, eq)
    if ((BOOLEAN_FLAGS as readonly string[]).includes(flag)) {
      if (eq !== -1) throw new UsageError(`${flag} takes no value`)
      add(flag, 'true')
    } else if ((VALUE_FLAGS as readonly string[]).includes(flag)) {
      const value = eq === -1 ? argv[i + 1] : token.slice(eq + 1)
      if (value === undefined || value === '' || (eq === -1 && value.startsWith('--')))
        throw new UsageError(`${flag} needs a value`)
      add(flag, value)
      if (eq === -1) i += 1
    } else {
      throw new UsageError(`unknown argument \`${token}\` — see --help`)
    }
  }
  return values
}

const list = (raw: string, flag: string): readonly string[] => {
  const items = raw.split(',').map((s) => s.trim())
  if (items.some((s) => s === '')) throw new UsageError(`${flag} has an empty item: \`${raw}\``)
  return items
}

const subset = <T extends string>(
  raw: string,
  flag: string,
  allowed: readonly T[]
): readonly T[] => {
  const items = list(raw, flag)
  const bad = items.filter((s) => !(allowed as readonly string[]).includes(s))
  if (bad.length > 0)
    throw new UsageError(`${flag}: ${bad.join(', ')} not one of ${allowed.join(', ')}`)
  return [...new Set(items)] as T[]
}

const kebabList = (raw: string, flag: string): readonly string[] => {
  const items = list(raw, flag)
  const bad = items.filter((s) => !KEBAB.test(s))
  if (bad.length > 0) throw new UsageError(`${flag}: ${bad.join(', ')} is not a kebab-case name`)
  return items
}

const positive = (raw: string, flag: string, integer: boolean): number => {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0 || (integer && !Number.isInteger(n)))
    throw new UsageError(
      `${flag} must be a positive ${integer ? 'integer' : 'number'}, got \`${raw}\``
    )
  return n
}

const only = <T extends string>(raw: string, flag: string, value: T): T => {
  if (raw !== value) throw new UsageError(`${flag} accepts only \`${value}\`, got \`${raw}\``)
  return value
}

const scenarioOverride = (
  raw: string
): { readonly kind: 'app' | 'console'; readonly path: string } => {
  const match = /^(app|console)=(.+)$/.exec(raw)
  if (match !== null) return { kind: match[1] as 'app' | 'console', path: match[2] as string }
  if (/^[a-z]+=/.test(raw))
    throw new UsageError(`--scenarios takes app=<path> or console=<path>, got \`${raw}\``)
  return { kind: 'console', path: raw }
}

const build = (argv: readonly string[], today: string): BehaviourArgs => {
  const v = tokenize(argv)
  const one = (flag: string): string | undefined => v.get(flag)?.[0]
  const reindex = one('--reindex')
  const clockRaw = one('--clock')
  if (clockRaw === undefined && reindex === undefined)
    throw new UsageError('--clock <iso> is required (e.g. --clock 2026-09-24T10:00:00Z)')
  let clock = ''
  if (clockRaw !== undefined) {
    try {
      clock = parseClock(clockRaw).toISOString()
    } catch (error) {
      throw new UsageError(error instanceof Error ? error.message : String(error))
    }
  }
  const runId = one('--run-id') ?? today
  if (!isRunId(runId))
    throw new UsageError(`--run-id must be YYYY-MM-DD[-HH-MM-SS], got \`${runId}\``)
  const explore = v.has('--explore')
  for (const flag of [
    '--explore-roles',
    '--explore-hosts',
    '--explore-allow-destructive',
    '--explore-pages',
  ])
    if (v.has(flag) && !explore) throw new UsageError(`${flag} needs --explore`)
  const hostsRaw = one('--hosts') ?? 'all'
  const faultsRaw = one('--faults') ?? 'all'
  const viewports = one('--viewports')
  const schemes = one('--schemes')
  const dpr = one('--dpr')
  const diffAgainst = one('--diff-against')
  const smtp = one('--smtp')
  const ai = one('--ai')
  const exploreHosts = one('--explore-hosts')
  return {
    hosts: hostsRaw === 'all' ? 'all' : kebabList(hostsRaw, '--hosts'),
    datasets: subset(one('--datasets') ?? 'empty,seeded', '--datasets', DATASETS),
    clock,
    seedDay: clock.slice(0, 10),
    runId,
    ...(viewports === undefined
      ? {}
      : { viewports: subset(viewports, '--viewports', VIEWPORT_NAMES) }),
    ...(schemes === undefined ? {} : { schemes: subset(schemes, '--schemes', SCHEMES) }),
    ...(dpr === undefined ? {} : { dpr: positive(dpr, '--dpr', false) }),
    only: v.get('--only') ?? [],
    force: v.has('--force'),
    keepData: v.has('--keep-data'),
    ...(reindex === undefined ? {} : { reindex }),
    ...(diffAgainst === undefined ? {} : { diffAgainst }),
    concurrency: positive(one('--concurrency') ?? '1', '--concurrency', true),
    ...(smtp === undefined ? {} : { smtp: only(smtp, '--smtp', 'mailpit') }),
    ...(ai === undefined ? {} : { ai: only(ai, '--ai', 'mock') }),
    faults:
      faultsRaw === 'all' || faultsRaw === 'none' ? faultsRaw : kebabList(faultsRaw, '--faults'),
    faultMatrix: v.has('--fault-matrix'),
    explore,
    exploreRoles: kebabList(one('--explore-roles') ?? 'admin,viewer', '--explore-roles'),
    ...(exploreHosts === undefined
      ? {}
      : { exploreHosts: kebabList(exploreHosts, '--explore-hosts') }),
    exploreAllowDestructive: v.has('--explore-allow-destructive'),
    scenarios: (v.get('--scenarios') ?? []).map(scenarioOverride),
    ...(one('--explore-pages') === undefined
      ? {}
      : { explorePages: list(one('--explore-pages') as string, '--explore-pages') }),
    raw: argv,
  }
}

/** Parse the command line. `today` is the default run id (`YYYY-MM-DD`). */
export const parseBehaviourArgs = (
  argv: readonly string[],
  options: { readonly today: string }
): ParseOutcome => {
  if (argv.includes('--help') || argv.includes('-h')) return { kind: 'help' }
  try {
    return { kind: 'run', args: build(argv, options.today) }
  } catch (error) {
    if (error instanceof UsageError) return { kind: 'usage-error', message: error.message }
    throw error
  }
}
