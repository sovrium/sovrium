#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Record Forget Pairs — a record deleted for good takes with it what the engine
 * filed under its id.
 *
 * Two side stores hang off a record's id: the AI-compute status rows
 * (`ai-compute-status-sql.ts`) and the record translation memory
 * (`record-translation-memory-sql.ts`). A path that deletes rows must clear
 * both, because the next insert may reuse the id.
 *
 * Two rules, each read off the syntax of every non-test `.ts` under `src/` (a
 * comment or a string naming a forgetter is not a call):
 *
 * 1. **The pair.** Inside the innermost function that calls a status forgetter,
 *    its translation twin is called too.
 *
 *      forgetAiComputeStatuses      → forgetRecordTranslations
 *      forgetTableAiComputeStatuses → forgetTableTranslations
 *
 * 2. **The road.** Every top-level function holding a `DELETE FROM` an app
 *    table (`${tenantTarget(…)}`, `${tableIdentifier(…)}` or
 *    `${sql.identifier(<not a literal>)}`, in place or through a `const`)
 *    calls a forgetting function. One is a status forgetter, or a function named
 *    `forget…` that calls one or names both stores itself; the set is worked out
 *    from the source, so one shared function serves every road, and a shared
 *    function that stops clearing the stores turns every road it served red. A
 *    road that forgets elsewhere, or deletes links and no record, is a row of
 *    `REVIEWED_ROADS`, which names what forgets for it and is checked to.
 *
 * ENFORCING, no baseline. Floors: the walk, and the roads READ. None on the
 * forgetting calls: fewer of them, each behind one shared function, is better.
 *
 * Limits, each a known blind spot:
 *
 * - The twin of a pair reached through a helper the enclosing function calls is
 *   not seen: write the two side by side, in one function every road calls.
 * - A forgetting call ANYWHERE in the function counts, even on a branch that
 *   never runs with the deletion. The check holds them in one function, not on
 *   one path.
 * - Names are matched as written: an aliased import is not recognised.
 * - A `DELETE` through a relation named another way (a helper of its own, a
 *   parameter) is counted, not judged; so is what the database deletes by a
 *   cascade, which each road's own specs hold.
 * - The other three stores a record leaves behind (activity values, booking
 *   links, comments) are not asked for: a road reaches them through the shared
 *   function, or by its own calls.
 *
 * Callee names are looked up as OWN keys of `FORGET_PAIRS` (`twinOf`), so a
 * `.toString()` or another `Object.prototype` name is never taken for a
 * forgetter.
 *
 * Skip flag: `--skip-record-forget-pairs`.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { lookUp } from '../lib/drift/organization-insert-sites'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { posixRelative } from '../lib/posix-path'
import { lineOf, parseModule, unwrapExpression, visitAll } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

/** Each status forgetter and the translation forgetter that must accompany it. */
export const FORGET_PAIRS: Readonly<Record<string, string>> = {
  forgetAiComputeStatuses: 'forgetRecordTranslations',
  forgetTableAiComputeStatuses: 'forgetTableTranslations',
}

export interface ForgetSite {
  readonly where: string
  readonly callee: string
  readonly twinPresent: boolean
}

/** The twin a callee must be paired with; `undefined` unless it is an own key of FORGET_PAIRS. */
export const twinOf = (name: string | undefined): string | undefined =>
  name !== undefined && Object.hasOwn(FORGET_PAIRS, name) ? FORGET_PAIRS[name] : undefined

const calleeName = (call: ts.CallExpression): string | undefined => {
  const callee = call.expression
  if (ts.isIdentifier(callee)) return callee.text
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text
  return undefined
}

const isFunctionLike = (node: ts.Node): boolean =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node) ||
  ts.isMethodDeclaration(node)

const enclosingFunction = (node: ts.Node): ts.Node => {
  const { parent } = node
  if (parent === undefined) return node
  return isFunctionLike(parent) ? parent : enclosingFunction(parent)
}

const callsIn = (root: ts.Node): readonly ts.CallExpression[] => {
  const found: ts.CallExpression[] = []
  visitAll(root, (node) => {
    if (ts.isCallExpression(node)) found.push(node)
  })
  return found
}

/** Every status-forget call in one file, and whether its scope calls the twin. Pure. */
export const findForgetSites = (file: string, text: string): readonly ForgetSite[] => {
  const source = parseModule(file, text)
  return callsIn(source).flatMap((call) => {
    const name = calleeName(call)
    const twin = twinOf(name)
    if (name === undefined || twin === undefined) return []
    const scope = enclosingFunction(call)
    const twinPresent = callsIn(scope).some((other) => calleeName(other) === twin)
    return [{ where: `${file}:${lineOf(source, call)}`, callee: name, twinPresent }]
  })
}

export const evaluateForgetPairs = (sites: readonly ForgetSite[]): DriftOutcome => {
  const missing = sites.filter((site) => !site.twinPresent)
  if (missing.length === 0) {
    return {
      ok: true,
      report: `Record forget pairs: ${sites.length} status-forget call(s), each with its translation twin.`,
    }
  }
  return {
    ok: false,
    report: [
      `Record forget pairs drift: ${missing.length} of ${sites.length} status-forget call(s) forget no translations.`,
      '',
      ...missing.map(
        (site) => `  ${site.where} — ${site.callee} without ${twinOf(site.callee) ?? '?'}`
      ),
      '',
      '  A path that deletes records clears both side stores: call the translation',
      '  forgetter in the same function, beside the status forgetter.',
    ].join('\n'),
  }
}

// =============================================================================
// The roads
// =============================================================================

export interface ForgetSource {
  readonly path: string
  readonly text: string
}

/** A top-level function deleting rows of an app table. */
export interface DeletionRoad {
  /** `<path>#<function>`, the key of its row in REVIEWED_ROADS. */
  readonly key: string
  readonly line: number
  readonly statements: number
  readonly forgets: boolean
}

export interface ReviewedRoad {
  /** How many `DELETE`s the reason covers: one more is a finding. */
  readonly statements: number
  readonly reason: string
  /** `<path>#<declaration>` that clears both stores for it; absent when no record is deleted. */
  readonly by?: string
}

const DATABASE = 'src/infrastructure/database'

/** The roads whose own function calls no forgetter, each read by a person. */
export const REVIEWED_ROADS: Readonly<Record<string, ReviewedRoad>> = {
  [`${DATABASE}/account-purge-authored-rows.ts#deleteAuthored`]: {
    statements: 1,
    by: `${DATABASE}/account-purge-authorship.ts#sweepAppTableAuthorship`,
    reason:
      'answers the ids it deleted: a cycle of tables goes first, then all that was kept of it',
  },
  [`${DATABASE}/account-purge-authored-rows.ts#deleteAuthoredTogether`]: {
    statements: 1,
    by: `${DATABASE}/account-purge-authorship.ts#sweepAppTableAuthorship`,
    reason: 'the same, one statement for the whole cycle on PostgreSQL',
  },
  [`${DATABASE}/organizations/organization-erasure-records.ts#deleteUnnumbered`]: {
    statements: 1,
    reason: 'a table keyed by several fields has no `id`, so nothing is filed under its records',
  },
  [`${DATABASE}/record-link-tables-sql.ts#endRecordLinks`]: {
    statements: 1,
    reason:
      'the links of records about to go, rows of link tables with no id anything is filed under',
  },
  [`${DATABASE}/seed-reset-accounts.ts#emptyAppTable`]: {
    statements: 2,
    by: `${DATABASE}/seed-reset-clear.ts#RECORD_SCOPED`,
    reason: 'a reset empties every table, and its clear stage empties both stores for all of them',
  },
  [`${DATABASE}/table-queries/mutation-helpers/many-to-many-helpers.ts#junctionDelete`]: {
    statements: 1,
    reason: 'the links of a record, which have no id anything is filed under',
  },
  'src/cli/commands/seed/table-rows.ts#deleteAllRows': {
    statements: 1,
    reason: 'only ever handed a link table, whose rows have nothing filed under them',
  },
}

const STORES = ['ai_compute_status', 'record_translations'] as const

const DELETES_FROM = /\bDELETE\s+FROM\s+$/

interface Declaration {
  readonly name: string
  readonly node: ts.Node
}

const declarationsOf = (source: ts.SourceFile): readonly Declaration[] =>
  source.statements.flatMap((statement): readonly Declaration[] => {
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.map((node) => ({
        name: node.name.getText(source),
        node,
      }))
    }
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      return [{ name: statement.name?.text ?? 'default', node: statement }]
    }
    return []
  })

/** What a relation is, followed through the `const`s in scope where it is written. */
const relationExpression = (expression: ts.Expression, hops = 3): ts.Expression => {
  const bare = unwrapExpression(expression)
  if (!ts.isIdentifier(bare) || hops === 0) return bare
  const declared = lookUp(bare, bare.text)
  return declared === undefined || declared === 'parameter' || !ts.isExpression(declared)
    ? bare
    : relationExpression(declared, hops - 1)
}

const namesAppTable = (expression: ts.Expression): boolean => {
  if (!ts.isCallExpression(expression)) return false
  const name = calleeName(expression)
  if (name === 'tenantTarget' || name === 'tableIdentifier') return true
  const [argument] = expression.arguments
  return name === 'identifier' && argument !== undefined && !ts.isStringLiteralLike(argument)
}

/** The relation of each `DELETE FROM ${…}` of a declaration. */
const deletedRelations = (declaration: ts.Node): readonly ts.Expression[] => {
  const found: ts.Expression[] = []
  visitAll(declaration, (node) => {
    if (!ts.isTemplateExpression(node)) return
    node.templateSpans.forEach((span, index) => {
      const before = index === 0 ? node.head : node.templateSpans[index - 1]?.literal
      if (DELETES_FROM.test(before?.text ?? '')) found.push(span.expression)
    })
  })
  return found
}

const namesBothStores = (declaration: ts.Node): boolean => {
  const texts = new Set<string>()
  visitAll(declaration, (node) => {
    if (ts.isStringLiteralLike(node)) texts.add(node.text)
  })
  return STORES.every((store) => texts.has(store))
}

const callsOneOf = (declaration: ts.Node, names: ReadonlySet<string>): boolean =>
  callsIn(declaration).some((call) => names.has(calleeName(call) ?? ''))

/**
 * The functions that clear the stores: the status forgetters, then every
 * `forget…` that calls one of the set or names both stores. A name counts only
 * when every declaration carrying it does.
 */
const forgettingNames = (declarations: readonly Declaration[]): ReadonlySet<string> => {
  const forgetters = declarations.filter(({ name }) => /^forget[A-Z]/.test(name))
  const grow = (known: ReadonlySet<string>): ReadonlySet<string> => {
    const missing = new Set(
      forgetters
        .filter(({ node }) => !namesBothStores(node) && !callsOneOf(node, known))
        .map(({ name }) => name)
    )
    const next = new Set([
      ...Object.keys(FORGET_PAIRS),
      ...forgetters.map(({ name }) => name).filter((name) => !missing.has(name)),
    ])
    return next.size === known.size ? known : grow(next)
  }
  return grow(new Set(Object.keys(FORGET_PAIRS)))
}

export interface RoadCensus {
  readonly failures: readonly string[]
  readonly roads: readonly DeletionRoad[]
  /** The functions found to clear the stores. */
  readonly forgetting: readonly string[]
  /** `DELETE`s whose relation is not named as an app table's. */
  readonly unjudged: number
}

/** Cheap: a module without one deletes under no computed name, and defines no forgetting function. */
const isWorthParsing = (text: string): boolean =>
  (text.includes('DELETE') && /\bDELETE\s+FROM\s+\$\{/.test(text)) ||
  (text.includes('forget') && /\b(?:const|function)\s+forget[A-Z]/.test(text))

/** Every road of a tree, and what is wrong with it. Pure. */
export const censusDeletionRoads = (
  sources: readonly ForgetSource[],
  reviewed: Readonly<Record<string, ReviewedRoad>>
): RoadCensus => {
  const named = new Set(Object.values(reviewed).map(({ by }) => by?.split('#')[0]))
  const modules = sources
    .filter(({ path, text }) => named.has(path) || isWorthParsing(text))
    .map(({ path, text }) => {
      const source = parseModule(path, text)
      return { path, source, declarations: declarationsOf(source) }
    })
  const forgetting = forgettingNames(modules.flatMap(({ declarations }) => declarations))
  const read = modules.flatMap(({ path, source, declarations }) =>
    declarations.map(({ name, node }) => {
      const relations = deletedRelations(node)
      const records = relations.filter((one) => namesAppTable(relationExpression(one)))
      return {
        key: `${path}#${name}`,
        line: lineOf(source, records[0] ?? node),
        statements: records.length,
        unjudged: relations.length - records.length,
        forgets: callsOneOf(node, forgetting),
        clears: callsOneOf(node, forgetting) || namesBothStores(node),
      }
    })
  )
  const roads = read.filter(({ statements }) => statements > 0)
  const open = new Map(roads.filter(({ forgets }) => !forgets).map((road) => [road.key, road]))
  const clearing = new Set(read.filter(({ clears }) => clears).map(({ key }) => key))
  return {
    roads: roads.map(({ key, line, statements, forgets }) => ({ key, line, statements, forgets })),
    forgetting: [...forgetting].toSorted(),
    unjudged: read.reduce((sum, one) => sum + one.unjudged, 0),
    failures: [
      ...[...open.values()]
        .filter(({ key }) => !Object.hasOwn(reviewed, key))
        .map(
          ({ key, line }) =>
            `${key} (line ${line}) deletes from an app table and forgets nothing kept of its records`
        ),
      ...Object.entries(reviewed).flatMap(([key, { statements, by }]) => {
        const held = open.get(key)?.statements ?? 0
        return [
          ...(held === statements
            ? []
            : [
                `${key} is reviewed for ${statements} deletion(s) and holds ${held} that forget nothing: ${held === 0 ? 'remove its row' : 'judge each'}`,
              ]),
          ...(by === undefined || clearing.has(by)
            ? []
            : [`${key} is forgotten for by ${by}, which does not clear both stores`]),
        ]
      }),
    ].toSorted(),
  }
}

const PROBE = `${DATABASE}/probe.ts`
const SHARED: ForgetSource = {
  path: `${DATABASE}/shared.ts`,
  text: `export const forgetRemoved = async (on, ids) => {
  await forgetAiComputeStatuses(on, ids)
  await forgetRecordTranslations(on, ids)
}
`,
}

/** One module beside the shared function, and the rows it is judged against. */
export interface RoadProbe {
  readonly sources: readonly ForgetSource[]
  readonly reviewed: Readonly<Record<string, ReviewedRoad>>
}

export const probeRoads = (
  text: string,
  reviewed: RoadProbe['reviewed'] = {},
  shared: ForgetSource = SHARED
): RoadProbe => ({ sources: [{ path: PROBE, text }, shared], reviewed })

const SKIPS =
  'const erase = (on, t, id) => run(on, sql`DELETE FROM ${tableIdentifier(t)} WHERE id = ${id}`)\n'
const CALLS =
  'const erase = async (on, t, id) => { await run(on, sql`DELETE FROM ${tableIdentifier(t)} WHERE id = ${id}`); await forgetRemoved(on, [id]) }\n'

export const ROAD_CANARIES: readonly Canary<RoadProbe>[] = [
  {
    name: 'a road that skips the shared function',
    input: probeRoads(SKIPS),
    expect: 'flag',
    why: 'A deletion that forgets neither store would be invisible, which is what the road rule exists for.',
  },
  {
    name: 'the same through a const, on the builder',
    input: probeRoads(
      'const erase = (on, t, id) => { const target = tenantTarget(on.dialect, t); return run(on, sql`DELETE FROM ${target} WHERE id = ${id}`) }\n'
    ),
    expect: 'flag',
    why: 'The two busiest roads name their table through a const.',
  },
  {
    name: 'a neighbour that forgets',
    input: probeRoads(`${SKIPS}const other = (on, ids) => forgetRemoved(on, ids)\n`),
    expect: 'flag',
    why: 'One forgetting function of a module would excuse every other.',
  },
  {
    name: 'a shared function that clears nothing any more',
    input: probeRoads(
      CALLS,
      {},
      { path: SHARED.path, text: 'export const forgetRemoved = async (on, ids) => {}\n' }
    ),
    expect: 'flag',
    why: 'A name would be trusted for what it says, so emptying the one function would pass on every road.',
  },
  {
    name: 'a reviewed road whose forgetter clears nothing',
    input: probeRoads(`${SKIPS}const sweep = () => 1\n`, {
      [`${PROBE}#erase`]: { statements: 1, by: `${PROBE}#sweep`, reason: 'x' },
    }),
    expect: 'flag',
    why: 'A row would keep excusing a road nothing forgets for.',
  },
  {
    name: 'a reviewed road that forgets by itself now',
    input: probeRoads(CALLS, { [`${PROBE}#erase`]: { statements: 1, reason: 'x' } }),
    expect: 'flag',
    why: 'A stale row would excuse the road if it lost the call again.',
  },
  {
    name: 'a road through the shared function',
    input: probeRoads(CALLS),
    expect: 'silent',
    why: 'The finished shape would be refused.',
  },
  {
    name: 'a deletion from an engine table',
    input: probeRoads(
      "const prune = (on) => run(on, sql`DELETE FROM ${on.dialect.sql.systemTableRef('runs')} WHERE ${sql.identifier(column)} = 1`)\n"
    ),
    expect: 'silent',
    why: 'Every retention sweep of the engine would need a row.',
  },
]

/** Every module of `root` the check reads. */
export const readForgetSources = (root: string): readonly ForgetSource[] =>
  walkSync({ root: join(root, 'src'), extensions: ['.ts'], excludeTests: true })
    .filter((path) => !path.endsWith('.d.ts') && !path.endsWith('.generated.ts'))
    .map((path) => ({ path: posixRelative(root, path), text: readFileSync(path, 'utf8') }))

const evaluateRoads = ({ failures, roads }: RoadCensus): DriftOutcome =>
  failures.length === 0
    ? {
        ok: true,
        report: `Record deletion roads: ${roads.length} function(s) deleting from an app table, each forgetting what was kept or reviewed.`,
      }
    : {
        ok: false,
        report: [
          `Record deletion roads: ${failures.length} finding(s).`,
          ...failures.map((failure) => `  - ${failure}`),
          '',
          '  A record deleted for good takes its AI-field statuses and translations with it:',
          '  call the function the other roads call, in the function that deletes. A road that',
          '  forgets elsewhere, or deletes links and no record, is a row of REVIEWED_ROADS.',
        ].join('\n'),
      }

export const runRecordForgetPairs = (root: string = REPO_ROOT): DriftOutcome => {
  runCanaries(
    'check-record-forget-pairs',
    ROAD_CANARIES,
    ({ sources, reviewed }) => censusDeletionRoads(sources, reviewed).failures.length > 0
  )
  const sources = readForgetSources(root)
  const sites = sources.flatMap(({ path, text }) =>
    Object.keys(FORGET_PAIRS).some((name) => text.includes(name)) ? findForgetSites(path, text) : []
  )
  const census = censusDeletionRoads(sources, REVIEWED_ROADS)
  assertFloors([
    {
      check: 'check-record-forget-pairs',
      name: 'non-test .ts file(s) under src/',
      actual: sources.length,
      min: 500,
      why: 'The src/ walk collapsed.',
    },
    {
      check: 'check-record-forget-pairs',
      name: 'function(s) deleting from an app table',
      actual: census.roads.length,
      min: 8,
      why: 'The deletions stopped being read, so "every road forgets" would hold over nothing.',
    },
  ])
  const outcomes = [evaluateForgetPairs(sites), evaluateRoads(census)]
  const report = outcomes.map((outcome) => outcome.report).join('\n')
  censusLine('Record Forget Pairs', [
    `${sources.length} file(s) swept`,
    `${sites.length} status-forget call(s) read for their twin`,
    `${census.roads.length} deleting function(s), ${census.roads.filter(({ forgets }) => forgets).length} forgetting themselves, ${Object.keys(REVIEWED_ROADS).length} reviewed`,
    `forgetting through ${census.forgetting.join(', ')}`,
    `not judged: ${census.unjudged} DELETE(s) from an engine table or a relation named another way`,
    canaryCensus(ROAD_CANARIES),
    'ENFORCING; no baseline',
  ])
  return { ok: outcomes.every(({ ok }) => ok), report }
}

if (import.meta.main) {
  const outcome = runRecordForgetPairs()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
