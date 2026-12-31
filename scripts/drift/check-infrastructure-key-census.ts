#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Infrastructure Key Census — does an option's NAME say it tunes the engine?
 *
 * The app schema declares the business; the engine owns the mechanics. A key
 * that sets a debounce, a retry curve, a cache lifetime, a resource hint, a
 * hydration mode, an index, a model or a sampling temperature tells the engine
 * HOW to run rather than WHAT the app is, and once an author has set one it can
 * never be taken back without a breaking release (ADR-039 D2r). This census
 * refuses the next one at the commit that adds it, by its name.
 *
 * ## The rule
 *
 * Every property of `AppSchema` (walked by identity, open records included,
 * `scripts/lib/drift/app-schema-walk.ts`) whose name matches one of
 * {@link INFRASTRUCTURE_KEY_PATTERNS} must be a row of
 * `scripts/baselines/infrastructure-key-allowlist.json`:
 *
 *   - `business`: the name looks like tuning and is not. The reason says what
 *     business fact it declares (`pollIntervalMs`: a system source has no change
 *     feed, so how stale its reader may be is the author's call).
 *   - `pending-removal`: an engine knob ADR-039 D2r removes. The reason names
 *     the D2r row. CLOSED: {@link PENDING_REMOVAL_ALLOWED} is `false`, so any
 *     such row still matching fails.
 *
 * A match with no row fails. A row whose reason is shorter than
 * {@link MIN_REASON_LENGTH} fails. A row whose key no longer matches is SLACK:
 * printed, never a failure, so a removal never has to touch this file;
 * `--update-baseline` deletes slack rows and never adds one. A new `business`
 * row is written by hand, in the commit that adds the option, with its reason.
 *
 * ## Row identity
 *
 * `<owner>.<path below the owner>`: the owner is the nearest enclosing node
 * with an `identifier` annotation, or a `type` property holding one string
 * literal (a component, a field type, an action branch); the rest is the dotted
 * path from it. `DataSource.debounceMs`, `dialog.hydrate`,
 * `Table.views[].refresh.concurrently`. A property with no owner falls back to
 * its full dotted path. The failure output prints the first path the walk met.
 *
 * ## The pattern is case-sensitive, at the camelCase boundary
 *
 * A case-insensitive `ms$` matches `items`, `forms`, `llms`; `[a-z0-9]Ms$`
 * matches `debounceMs` and none of them. Each pattern's false positives are
 * classified rows, not exclusions: a narrower pattern is preferred only where
 * it costs nothing (see the list's own comments).
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-infrastructure-key-census.ts` (standalone;
 *     `--update-baseline` prunes slack rows)
 *   - `bun run quality` → `check-drift.ts` (skip with `--skip-infrastructure-key-census`)
 *
 * Exit codes: 0 when every match has a reasoned row; 1 otherwise, and on any
 * floor or canary that says the instrument is broken.
 */

import { join } from 'node:path'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { astOf, type SchemaNode } from '@/domain/models/app/design/type-introspection'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { type PropertyVisit, walkSchema } from '../lib/drift/app-schema-walk'
import { baselineUpdateRequested, readBaseline, writeBaseline } from '../lib/drift/baseline'
import { type Canary, canaryCensus, runCanaries } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-infrastructure-key-census'
const UPDATE_COMMAND = 'bun run scripts/drift/check-infrastructure-key-census.ts --update-baseline'
export const ALLOWLIST_PATH = join(REPO_ROOT, 'scripts/baselines/infrastructure-key-allowlist.json')

/**
 * Whether a `pending-removal` row may still match. `false`: the allow-list
 * holds only `business` rows, so a key classed `pending-removal` that is still
 * in the schema now fails the gate.
 */
export const PENDING_REMOVAL_ALLOWED: boolean = false

/** The shortest reason accepted: a reason is a sentence, not a label. */
export const MIN_REASON_LENGTH = 20

/**
 * Reason text that defers the verdict instead of giving it. No row may hold one: a row is a decision, written when it is taken.
 */
export const PLACEHOLDER_REASON = /\bunreviewed\b|\bsee report\b/i

/**
 * The name shapes that mark an engine knob. Each is case-sensitive; read the
 * comment on a row before widening it.
 */
export const INFRASTRUCTURE_KEY_PATTERNS: readonly {
  readonly pattern: RegExp
  readonly why: string
}[] = [
  {
    // `debounceMs`, `statementTimeoutMs`, `idleTimeoutSeconds`. The lowercase
    // letter before the unit is what keeps `items`/`forms`/`llms` out.
    pattern: /[a-z0-9](Ms|Seconds|Minutes)$/,
    why: 'a duration in a unit: a timer the engine runs',
  },
  {
    pattern:
      /^(ms|seconds|minutes|ttl|prefetch|preload|dnsPrefetch|hydrate|indexed|pool|concurrently|backoff|strategy|provider|model|temperature)$/,
    why: 'a bare engine word: a resource hint, an index, a pool, a retry curve, an AI runtime choice',
  },
  {
    // A prefix followed by a capital (or nothing): `debounceMs`, `cacheTtl`,
    // `respectDoNotTrack`, `persistSelection` — never `cachet`, `pollster`.
    pattern: /^(debounce|poll|cache|respect|persist)([A-Z]|$)/,
    why: 'a timing, caching or privacy-signal switch the engine should own',
  },
  {
    // The data-loading shapes (folded in from the planned "Loading Key
    // Denylist"): `refreshMode`, `reload`, `prefetchRows`, `staleTime`,
    // `revalidateOnFocus`, `lazyLoad`. `refreshToken` would match too: an
    // OAuth refresh token is a business secret, so it would get a row.
    pattern: /^(refresh|reload|prefetch|stale|revalidate|lazy)([A-Z]|$)/,
    why: 'when data is (re)loaded is the engine’s contract, not the author’s',
  },
  {
    pattern: /^(refetch|clientSideNavigation|trackNavigation|maxAge)$/,
    why: 'a data-loading or navigation mechanic the engine owns',
  },
  { pattern: /[a-z0-9]NavigationMode$/, why: 'a navigation mechanic the engine owns' },
  {
    // Retired names the shapes above cannot see, held so that none comes back
    // under its old name. The only match outside ADR-039 D2r is
    // `agents[].maxTokens`, a business row. Bare `retry`/`timeout` are not listed:
    // the action definitions carry them, and the database-backed ones stay (D2r
    // keeps them).
    pattern:
      /^(initialDelay|maxDelay|sessionTimeout|searchEngine|accessMethods|maxTokens|honeypot|messageBytes|attachmentBytes)$/,
    why: 'a name ADR-039 D2r retires, which the shapes above do not reach',
  },
]

/** Whether a property NAME marks an engine knob. Pure; what the canaries drive. */
export const isInfrastructureKey = (name: string): boolean =>
  INFRASTRUCTURE_KEY_PATTERNS.some(({ pattern }) => pattern.test(name))

/** The row key of one visited property — see "Row identity" in the header. */
export const rowKeyOf = (visit: Pick<PropertyVisit, 'path' | 'owner' | 'ownedPath'>): string =>
  visit.owner === undefined ? visit.path : `${visit.owner}.${visit.ownedPath}`

/** One match: its row key and every first-visit path that produced it. */
export interface KeyMatch {
  readonly key: string
  readonly paths: readonly string[]
}

export interface KeyCensus {
  readonly nodes: number
  readonly properties: number
  /** Sorted by key. */
  readonly matches: readonly KeyMatch[]
}

/** Walk one schema root and collect every infrastructure-shaped property. */
export const takeKeyCensus = (root: SchemaNode | undefined): KeyCensus => {
  const byKey = new Map<string, string[]>()
  const totals = walkSchema(
    root,
    {
      onProperty: (visit) => {
        if (!isInfrastructureKey(visit.name)) return
        const key = rowKeyOf(visit)
        byKey.set(key, [...(byKey.get(key) ?? []), visit.path])
      },
    },
    { indexSignatures: true }
  )
  return {
    ...totals,
    matches: [...byKey]
      .map(([key, paths]) => ({ key, paths }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
  }
}

// =============================================================================
// The allow-list
// =============================================================================

const RowSchema = Schema.Struct({
  key: Schema.String,
  class: Schema.Literals(['business', 'pending-removal']),
  reason: Schema.String,
})
export type AllowRow = typeof RowSchema.Type
const AllowlistSchema = Schema.Struct({ rows: Schema.Array(RowSchema) })

export const readAllowlist = (path: string = ALLOWLIST_PATH): readonly AllowRow[] =>
  readBaseline(path, AllowlistSchema, { check: CHECK, updateCommand: UPDATE_COMMAND }).rows

export interface KeyVerdict {
  /** Matches with no row: each FAILS. */
  readonly unlisted: readonly KeyMatch[]
  /** Rows whose reason is missing or too short: each FAILS. */
  readonly thinReasons: readonly AllowRow[]
  /** Rows whose reason is a placeholder ("unreviewed, see report"): each FAILS. */
  readonly placeholderReasons: readonly AllowRow[]
  /** Keys listed twice: each FAILS (the second row would be read by nobody). */
  readonly duplicates: readonly string[]
  /** `pending-removal` rows still matching once that class is closed: each FAILS. */
  readonly pendingAfterClose: readonly AllowRow[]
  /** Rows whose key no longer matches: SLACK, printed, pruned by `--update-baseline`. */
  readonly slack: readonly AllowRow[]
  /** Rows still matching, by class. */
  readonly business: number
  readonly pending: number
}

/** Judge a census against the allow-list. Pure. */
export const judge = (
  census: Pick<KeyCensus, 'matches'>,
  rows: readonly AllowRow[],
  pendingAllowed: boolean = PENDING_REMOVAL_ALLOWED
): KeyVerdict => {
  const matched = new Set(census.matches.map((match) => match.key))
  const listed = new Set(rows.map((row) => row.key))
  const live = rows.filter((row) => matched.has(row.key))
  return {
    unlisted: census.matches.filter((match) => !listed.has(match.key)),
    thinReasons: rows.filter((row) => row.reason.trim().length < MIN_REASON_LENGTH),
    placeholderReasons: rows.filter((row) => PLACEHOLDER_REASON.test(row.reason)),
    duplicates: [
      ...new Set(
        rows.map((row) => row.key).filter((key, index, all) => all.indexOf(key) !== index)
      ),
    ],
    pendingAfterClose: pendingAllowed ? [] : live.filter((row) => row.class === 'pending-removal'),
    slack: rows.filter((row) => !matched.has(row.key)),
    business: live.filter((row) => row.class === 'business').length,
    pending: live.filter((row) => row.class === 'pending-removal').length,
  }
}

/** Whether a verdict passes the gate. */
export const verdictPasses = (verdict: KeyVerdict): boolean =>
  verdict.unlisted.length === 0 &&
  verdict.thinReasons.length === 0 &&
  verdict.placeholderReasons.length === 0 &&
  verdict.duplicates.length === 0 &&
  verdict.pendingAfterClose.length === 0

/** The rows `--update-baseline` keeps: every row but slack. It never adds one. */
export const prunedRows = (rows: readonly AllowRow[], verdict: KeyVerdict): readonly AllowRow[] => {
  const slack = new Set(verdict.slack)
  return rows.filter((row) => !slack.has(row))
}

// =============================================================================
// Canaries and floors
// =============================================================================

/**
 * Each canary is one property name, placed in a synthetic `Schema.Struct` and
 * pushed through the REAL walk and pattern, so a walk that stopped reporting
 * properties fails here as surely as a pattern that stopped matching.
 */
const CANARIES: readonly Canary<string>[] = [
  ...['fooMs', 'provider', 'cacheTtl', 'refreshMode', 'lazyLoad', 'clientSideNavigation'].map(
    (name): Canary<string> => ({
      name,
      input: name,
      expect: 'flag',
      why: `\`${name}\` is an engine knob by its name; a new one would now land unreviewed.`,
    })
  ),
  ...['viewNavigationMode', 'maxAge', 'staleTime'].map((name): Canary<string> => ({
    name,
    input: name,
    expect: 'flag',
    why: `\`${name}\` is a data-loading shape the census took over from the Loading Key Denylist.`,
  })),
  ...['price', 'items', 'forms', 'llms', 'cachet'].map((name): Canary<string> => ({
    name,
    input: name,
    expect: 'silent',
    why:
      `\`${name}\` is an ordinary word; the pattern has lost its case-sensitive camelCase ` +
      'boundary and now flags business names.',
  })),
]

const flagsInStruct = (name: string): boolean =>
  takeKeyCensus(astOf(Schema.Struct({ [name]: Schema.optional(Schema.String) }))).matches.length > 0

/**
 * Counted by identity, open records entered. The floors sit ~20 % below the
 * real counts: a walk that lost a subtree trips them, ordinary churn does not.
 * The match COUNT is never floored: it shrinks on success.
 */
const MIN_PROPERTIES = 10_000
const MIN_NODES = 9000

// =============================================================================
// Report
// =============================================================================

export const formatKeyReport = (census: KeyCensus, verdict: KeyVerdict): string => {
  const lines = [
    `Infrastructure Key Census — ${census.matches.length} infrastructure-shaped key(s) of ` +
      `${census.properties} properties: ${verdict.business} business, ${verdict.pending} ` +
      `pending-removal, ${verdict.unlisted.length} unlisted (ENFORCING).`,
  ]
  if (verdict.unlisted.length > 0) {
    lines.push(
      '',
      '  An option whose name tunes the engine (a timer, a cache, a resource hint, an index, a',
      '  model) belongs to the engine or to an environment variable, not to the app schema.',
      '  Rename it to say the business fact it declares, drop it and let the engine decide, or,',
      '  if it IS a business fact, add a `business` row with a one-sentence reason to',
      '  scripts/baselines/infrastructure-key-allowlist.json:'
    )
    for (const match of verdict.unlisted) {
      lines.push(`    ${match.key}    (at ${match.paths[0] ?? '?'})`)
    }
  }
  for (const row of verdict.thinReasons) {
    lines.push(`  row \`${row.key}\`: reason shorter than ${MIN_REASON_LENGTH} characters`)
  }
  for (const row of verdict.placeholderReasons) {
    lines.push(
      `  row \`${row.key}\`: the reason is a placeholder, not a verdict; write the business ` +
        'fact, or class the row pending-removal with its D2r row'
    )
  }
  for (const key of verdict.duplicates) lines.push(`  row \`${key}\` is listed more than once`)
  for (const row of verdict.pendingAfterClose) {
    lines.push(`  \`${row.key}\` is still in the schema, and pending-removal rows are closed`)
  }
  if (verdict.slack.length > 0) {
    lines.push(
      '',
      `  SLACK — ${verdict.slack.length} row(s) whose key no longer matches (removed or renamed);`,
      `  not a failure. Prune with \`${UPDATE_COMMAND}\`:`
    )
    for (const row of verdict.slack) lines.push(`    ${row.key} (${row.class})`)
  }
  return lines.join('\n')
}

// =============================================================================
// Orchestrator entry point
// =============================================================================

export const runInfrastructureKeyCensus = (argv: readonly string[] = []): DriftOutcome => {
  runCanaries(CHECK, CANARIES, flagsInStruct)

  const census = takeKeyCensus(astOf(AppSchema))
  assertFloor({
    check: CHECK,
    name: 'property definition(s) walked in AppSchema',
    actual: census.properties,
    min: MIN_PROPERTIES,
    why: 'a walk that reads no properties reports a schema with no engine knobs.',
  })
  assertFloor({
    check: CHECK,
    name: 'AST node(s) walked in AppSchema',
    actual: census.nodes,
    min: MIN_NODES,
    why: 'a walk that stopped descending reports only the root’s own keys.',
  })

  const rows = readAllowlist()
  const verdict = judge(census, rows)
  if (baselineUpdateRequested(argv) && verdict.slack.length > 0) {
    writeBaseline(ALLOWLIST_PATH, { rows: prunedRows(rows, verdict) })
  }

  censusLine('infrastructure-keys', [
    `walked ${census.properties} property definition(s) over ${census.nodes} node(s), by identity, ` +
      'open records entered',
    `${census.matches.length} name(s) matching ${INFRASTRUCTURE_KEY_PATTERNS.length} case-sensitive ` +
      `pattern(s): ${verdict.business} business, ${verdict.pending} pending-removal ` +
      `(${PENDING_REMOVAL_ALLOWED ? 'allowed until ADR-039 D2r closes' : 'CLOSED'}), ` +
      `${verdict.unlisted.length} unlisted; ${verdict.slack.length} slack row(s)`,
    canaryCensus(CANARIES),
    'ENFORCING — an unlisted match or a reasonless row fails; no match count is floored',
    'not covered: an engine knob whose NAME looks like business (`limit`, `size`, `mode`); a ' +
      'business option that carries no infrastructure word is never read',
  ])

  return { ok: verdictPasses(verdict), report: formatKeyReport(census, verdict) }
}

if (import.meta.main) {
  const outcome = runInfrastructureKeyCensus(process.argv.slice(2))
  printStderr(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
