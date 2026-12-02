/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two blocks `sovrium dev` prints — the session it booted, and the session
 * a second run found already serving. Pure: every row is a fixed label an agent
 * reads, so the wording lives here, beside its unit test, and the command only
 * gathers the facts.
 *
 * The booted session's block is the ONE startup document of the run: the boot
 * summary the server handed back instead of printing its banner (its identity
 * header, `⚠` and `✓` rows) is merged in, followed by the watcher and the
 * session rows, so each address and the account are printed once.
 */

import type { DevSessionFile } from '@/cli/runtime/dev-session'
import type { CliBlock, CliLine } from '@/infrastructure/logging/cli-output'
import type { StartupSummaryParts } from '@/infrastructure/logging/startup-summary'
import type { LockFileData } from '@/infrastructure/server/lock-file'

/** The `Data` row's account of what this run did to the data. */
export interface DataOutcome {
  readonly kept: boolean
  readonly adminCreated: boolean
  readonly seed: 'loaded' | 'failed' | 'none'
  /** What a loaded seed cost: the records its report says it created, and its wall time. */
  readonly seedCost?: { readonly records: number; readonly ms: number } | undefined
}

/** `840ms` under a second, `1.4s` from one second on. */
const durationText = (ms: number): string => {
  const rounded = Math.max(0, Math.round(ms))
  return rounded < 1000 ? `${String(rounded)}ms` : `${(rounded / 1000).toFixed(1)}s`
}

/** `seed loaded: 3,130 records in 1.4s`, or `seed loaded` when the cost is unknown. */
const loadedText = (cost: DataOutcome['seedCost']): string =>
  cost === undefined
    ? 'seed loaded'
    : `seed loaded: ${cost.records.toLocaleString('en-US')} ${cost.records === 1 ? 'record' : 'records'} in ${durationText(cost.ms)}`

/** `fresh: admin created, seed loaded: 3 records in 0.4s`, `fresh: no seed/ folder`, `kept: DATABASE_URL is set, …`. */
export const dataOutcomeText = (outcome: DataOutcome): string => {
  if (outcome.kept) {
    const tail = { loaded: 'empty tables seeded', failed: 'seed failed', none: 'no seed/ folder' }
    return `kept: DATABASE_URL is set, ${tail[outcome.seed]}`
  }
  if (outcome.seed === 'none') return 'fresh: no seed/ folder'
  const seed = outcome.seed === 'loaded' ? loadedText(outcome.seedCost) : 'seed failed'
  return `fresh: ${outcome.adminCreated ? `admin created, ${seed}` : seed}`
}

/** Why the `Open` row's page was, or was not, opened. */
export type OpenOutcome = 'opened' | 'not opened: --no-open' | 'not opened: headless'

/** A live instance of the same project under `sovrium start`, from its own lock. */
export interface OtherInstance {
  readonly pid: number
  readonly port?: number | undefined
  readonly socketPath?: string | undefined
}

/** `sovrium start on port 3001 (PID n), data in .sovrium/ — a separate database`. */
const alsoServingLine = (other: OtherInstance): CliLine => ({
  glyph: 'at',
  text: `Also serving: sovrium start ${other.socketPath === undefined ? `on port ${String(other.port)}` : `on the socket ${other.socketPath}`} (PID ${String(other.pid)}), data in .sovrium/ — a separate database`,
})

/** Everything the session block prints, gathered once the server serves. */
export interface DevSessionFacts {
  readonly appName: string
  readonly url: string
  readonly adminUrl?: string | undefined
  readonly openUrl: string
  readonly open: OpenOutcome
  readonly signIn?: { readonly email: string; readonly password: string } | undefined
  readonly devDir: string
  readonly data: DataOutcome
  readonly configPath: string
  readonly statusPath: string
  readonly statusTool: string
  readonly other?: OtherInstance | undefined
  /** The boot summary the server handed back instead of printing it. */
  readonly boot: StartupSummaryParts
  /** What the watcher follows (`Watching … for changes`). */
  readonly watching?: string | undefined
}

const POSTGRES_WARNING =
  'DATABASE_URL is set — dev did not reset this database (only empty tables were seeded); `sovrium seed --mode replace` resets the seeded tables; set SOVRIUM_ENCRYPTION_KEY so dev and start read one key'

/**
 * The one document a booted session prints: the boot's identity header, every
 * `⚠` (the boot's, then the session's), the boot's `✓` checks then the watcher
 * and the session, then the `→` rows.
 */
export const formatDevSessionBlock = (facts: DevSessionFacts): readonly CliBlock[] => {
  const { boot } = facts
  const checks: readonly CliLine[] = [
    ...boot.successes,
    ...(facts.watching === undefined ? [] : [{ glyph: 'ok' as const, text: facts.watching }]),
    { glyph: 'ok', text: `Dev session: ${facts.appName} — Ctrl-C stops it` },
  ]
  const rows: readonly CliLine[] = [
    { glyph: 'at', text: `App: ${facts.url}` },
    ...(facts.adminUrl === undefined ? [] : [{ glyph: 'at', text: `Admin: ${facts.adminUrl}` }]),
    { glyph: 'at', text: `Open: ${facts.openUrl} (${facts.open})` },
    ...(facts.signIn === undefined
      ? []
      : [{ glyph: 'at', text: `Sign in: ${facts.signIn.email} / ${facts.signIn.password}` }]),
    { glyph: 'at', text: `Data: ${facts.devDir} (${dataOutcomeText(facts.data)})` },
    { glyph: 'at', text: `Config: ${facts.configPath}` },
    { glyph: 'at', text: `Status: ${facts.statusPath}` },
    {
      glyph: 'at',
      text: `Next: edit the config, then read status.json (or \`${facts.statusTool}\`) until \`seq\` advances`,
    },
    ...(facts.other === undefined ? [] : [alsoServingLine(facts.other)]),
    ...boot.token,
  ] as readonly CliLine[]
  const warnings: readonly CliLine[] = [
    ...boot.warnings,
    ...(facts.data.seed === 'failed'
      ? [{ glyph: 'warn' as const, text: 'Seed: failed — booted without seed data' }]
      : []),
    ...(facts.data.kept ? [{ glyph: 'warn' as const, text: POSTGRES_WARNING }] : []),
  ]
  return [boot.header, warnings, checks, rows]
}

/** What a second run prints about the session already serving. */
export interface RunningSessionFacts {
  readonly lock: LockFileData
  readonly session: DevSessionFile | undefined
  readonly statusPath: string
  readonly status?: { readonly state: string; readonly seq: number } | undefined
  /** The config this run was given, when it is not the one the session serves. */
  readonly otherConfig?: string | undefined
  readonly other?: OtherInstance | undefined
}

/** `http://localhost:<port>`, or `the socket <path>` — `restart`'s rule. */
export const instanceUrl = (lock: Readonly<Pick<LockFileData, 'port' | 'socketPath'>>): string =>
  lock.socketPath !== undefined
    ? `the socket ${lock.socketPath}`
    : `http://localhost:${String(lock.port)}`

/** The block a second run prints, from the session file rather than a decode of the config. */
export const formatRunningSessionBlock = (facts: RunningSessionFacts): readonly CliBlock[] => {
  const { session } = facts
  const signIn =
    session === undefined
      ? 'Sign in: run sovrium dev after stopping it'
      : session.email !== undefined && session.password !== undefined
        ? `Sign in: ${session.email} / ${session.password}`
        : undefined
  const status =
    facts.status === undefined
      ? facts.statusPath
      : `${facts.statusPath} — ${facts.status.state}, seq ${String(facts.status.seq)}`
  const rows: readonly CliLine[] = [
    { glyph: 'ok', text: `Already serving this project (PID ${String(facts.lock.pid)})` },
    { glyph: 'at', text: `App: ${session?.url ?? instanceUrl(facts.lock)}` },
    ...(signIn === undefined ? [] : [{ glyph: 'at' as const, text: signIn }]),
    { glyph: 'at', text: `Status: ${status}` },
    ...(facts.other === undefined ? [] : [alsoServingLine(facts.other)]),
  ]
  const warnings: readonly CliLine[] = [
    {
      glyph: 'warn',
      text: 'Data kept — stop it (Ctrl-C, or SOVRIUM_DATA_DIR=.sovrium/dev sovrium stop) and run sovrium dev again for a fresh state',
    },
    ...(facts.otherConfig === undefined
      ? []
      : [
          {
            glyph: 'warn' as const,
            text: `It serves ${facts.lock.configPath}, not ${facts.otherConfig} — one dev session per project; stop it to switch`,
          },
        ]),
  ]
  return [rows, warnings]
}
