/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `Organization Door Census`, part E: a statement on a table named by the
 * builder carries the limit of the caller's organisation (ADR-185 D8).
 *
 * WHY THIS EXISTS
 * ---------------
 * A read cannot forget the limit: `tenantRelation` answers a relation already
 * limited. A write can. `tenantTarget` answers the bare name an `UPDATE` or a
 * `DELETE` must be given, and `andWritableWithinReach` is a condition its author
 * adds by hand; the typecheck asks for the dialect of the caller, never that the
 * condition is there. Left out, the statement writes the record of any customer
 * whose id it is handed.
 *
 * THE CONTRACT
 * ------------
 * Every call of `tenantTarget(dialect, table)` under `src/` stands in a `sql`
 * template after `UPDATE`, `DELETE FROM`, `INSERT INTO`, `FROM` or `JOIN`, in
 * place or through a `const` in scope. An `UPDATE`, a `DELETE` or a read of it
 * holds `andWritableWithinReach(` with the SAME dialect and table, in place or
 * through a `const` (so does an `INSERT` with a `DO UPDATE`, which writes a
 * record already there):
 *
 *    - after its `WHERE`, and before its `RETURNING`;
 *    - outside any parenthesis of the statement, so it limits the statement and
 *      not a sub-query of it;
 *    - with no `OR` beside it, which would let a record in by the other side.
 *
 * A read may hold `andWithinReach(` instead, the limit of a read.
 *
 * What is limited another way is a row of {@link LIMITED_ANOTHER_WAY}, counted,
 * with its reason: an `INSERT` has no condition, its row names the organisation,
 * and the row says which function puts it there, which must call
 * `organizationOfNewRow`. A row that no longer covers what it counts fails.
 *
 * A call this reading cannot place (handed to a function, renamed on import,
 * passed as a value) is a finding: a statement that is not read is not held.
 *
 * NOT COVERED
 * -----------
 * A condition under a run-time choice reads as absent, so it is refused rather
 * than followed. An `OR` inside a fragment handed to the statement is not seen,
 * nor is a caller handing the dialect of the wrong organisation: the matrix specs
 * own both. An app table named outside the builder is part C's.
 *
 * ENFORCING, under the flag of the whole census.
 */

import ts from 'typescript'
import { runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors } from '../lib/drift/floors'
import { BUILDER_MODULE, calleeName, type DoorSource } from '../lib/drift/organization-door-reach'
import { lookUp } from '../lib/drift/organization-insert-sites'
import { lineOf, parseModule, unwrapExpression, visitAll } from '../lib/ts-ast-reader'

const CHECK = 'check-organization-door-census'
const TARGET = 'tenantTarget'
const WRITE_LIMIT = 'andWritableWithinReach'
const READ_LIMIT = 'andWithinReach'
const NEW_ROW = 'organizationOfNewRow'

export type TargetVerb = 'write' | 'read' | 'insert'

/** One statement on a table named by `tenantTarget`. */
export interface TargetSite {
  /** `<path>#<function>`, the key of its row in LIMITED_ANOTHER_WAY. */
  readonly key: string
  readonly line: number
  readonly verb: TargetVerb
  /** What is wrong with its limit; absent when the statement carries it. */
  readonly missing?: string
}

export interface LimitedRow {
  readonly verb: TargetVerb
  /** How many statements the reason covers: one more is a finding. */
  readonly sites: number
  readonly reason: string
  /** For an INSERT: `<path>#<function>` putting the organisation in the row. */
  readonly by?: string
}

const QUERIES = 'src/infrastructure/database/table-queries'
const NEW_ROW_CLAUSES = `${QUERIES}/mutation-helpers/create-record-helpers.ts#buildInsertClauses`

/** The statements that carry no condition, each read by a person. */
export const LIMITED_ANOTHER_WAY: Readonly<Record<string, LimitedRow>> = {
  [`${QUERIES}/mutation-helpers/create-record-helpers.ts#insertAndResolveRow`]: {
    verb: 'insert',
    sites: 1,
    by: NEW_ROW_CLAUSES,
    reason: 'its columns and values are the two clauses built there, the organisation last',
  },
  [`${QUERIES}/batch/batch-insert.ts#insertGroup`]: {
    verb: 'insert',
    sites: 1,
    by: NEW_ROW_CLAUSES,
    reason: 'the columns of its first row and the values of each are built there',
  },
  [`${QUERIES}/mutation-helpers/create-record-helpers.ts#resolveViewBackedInsertRow`]: {
    verb: 'read',
    sites: 1,
    reason:
      'the id of the row this transaction just inserted; the record itself is read through tenantRelation in the same statement',
  },
  [`${QUERIES}/batch/batch-insert.ts#readLastInserted`]: {
    verb: 'read',
    sites: 1,
    reason:
      'the ids of the rows this transaction just inserted; the records are read through tenantRelation in the same statement',
  },
}

export interface TargetCensusInput {
  readonly sources: readonly DoorSource[]
  readonly reviewed: Readonly<Record<string, LimitedRow>>
}

export interface TargetCensus {
  readonly failures: readonly string[]
  readonly sites: readonly TargetSite[]
}

// =============================================================================
// Reading one statement
// =============================================================================

/** The top-level declaration a node is written in. */
const declarationOf = (node: ts.Node, source: ts.SourceFile): string => {
  let top = node
  while (top.parent !== undefined && !ts.isSourceFile(top.parent)) top = top.parent
  if (ts.isVariableStatement(top)) {
    const held = top.declarationList.declarations.find(
      (one) => one.pos <= node.pos && node.end <= one.end
    )
    return held?.name.getText(source) ?? '(module)'
  }
  return ts.isFunctionDeclaration(top) || ts.isClassDeclaration(top)
    ? (top.name?.text ?? '(module)')
    : '(module)'
}

/** What a hole of a template holds, followed through one `const` in scope. */
const heldBy = (expression: ts.Expression): ts.Expression => {
  const bare = unwrapExpression(expression)
  if (!ts.isIdentifier(bare)) return bare
  const declared = lookUp(bare, bare.text)
  return declared !== undefined && declared !== 'parameter' && ts.isExpression(declared)
    ? unwrapExpression(declared)
    : bare
}

const callOf = (
  expression: ts.Expression,
  names: readonly string[]
): ts.CallExpression | undefined =>
  ts.isCallExpression(expression) && names.includes(calleeName(expression) ?? '')
    ? expression
    : undefined

const argumentsOf = (call: ts.CallExpression, source: ts.SourceFile): string =>
  call.arguments.map((argument) => argument.getText(source).replace(/\s+/g, ' ')).join(', ')

const VERBS: readonly (readonly [RegExp, TargetVerb])[] = [
  [/\b(?:UPDATE|DELETE\s+FROM)\s+$/, 'write'],
  [/\bINSERT\s+INTO\s+$/, 'insert'],
  [/\b(?:FROM|JOIN)\s+$/, 'read'],
]

/** What the statement does to its table; an `INSERT` that may overwrite a record writes one. */
const verbOf = (template: ts.TemplateExpression, before: string): TargetVerb | undefined => {
  const verb = VERBS.find(([pattern]) => pattern.test(before))?.[1]
  const overwrites = template.templateSpans.some(({ literal }) =>
    /\bDO\s+UPDATE\b/.test(literal.text)
  )
  return verb === 'insert' && overwrites ? 'write' : verb
}

/** The text of a statement at its own level: what stands in its parentheses is left out. */
const ownText = (text: string): { readonly own: string; readonly depth: number } => {
  let own = ''
  let depth = 0
  for (const char of text) {
    if (char === ')') depth -= 1
    if (depth === 0 && char !== ')') own += char
    if (char === '(') depth += 1
    if (depth < 0) break
  }
  return { own, depth }
}

/** What is wrong with the limit of the statement whose table is hole `at`; `undefined` when it holds. */
const missingLimit = (
  template: ts.TemplateExpression,
  at: number,
  target: ts.CallExpression,
  limits: readonly string[],
  source: ts.SourceFile
): string | undefined => {
  const wanted = argumentsOf(target, source)
  let text = ''
  let elsewhere: string | undefined
  for (const [index, span] of template.templateSpans.entries()) {
    if (index < at) continue
    const limit = index === at ? undefined : callOf(heldBy(span.expression), limits)
    if (limit !== undefined) {
      const { own, depth } = ownText(text)
      const given = argumentsOf(limit, source)
      if (given !== wanted) elsewhere = `limits (${given}), and the statement is on (${wanted})`
      else if (depth !== 0) elsewhere = 'limits a sub-query, not the statement'
      else if (!/\bWHERE\b/.test(own) || /\bRETURNING\b/.test(own)) {
        elsewhere = 'holds the limit outside its WHERE'
      } else {
        const after = template.templateSpans.slice(index).map((one) => one.literal.text)
        const rest = ownText(after.join(' ')).own
        return /\bOR\b/.test(`${own.slice(own.search(/\bWHERE\b/))} ${rest}`)
          ? 'holds the limit beside an OR: put the other conditions in parentheses'
          : undefined
      }
    }
    // A hole leaves a mark, so a word before it and a word after it never read as one.
    text += `${index === at ? '' : ' ? '}${span.literal.text}`
  }
  return elsewhere ?? `carries no ${limits.join(' or ')}(${wanted})`
}

// =============================================================================
// Reading one module
// =============================================================================

interface ModuleTargets {
  readonly sites: readonly TargetSite[]
  readonly unread: readonly string[]
}

/** The template hole a node fills, or `undefined`. */
const holeOf = (
  node: ts.Node
): { readonly template: ts.TemplateExpression; readonly at: number } | undefined => {
  const { parent } = node
  if (parent !== undefined && ts.isParenthesizedExpression(parent)) return holeOf(parent)
  if (parent === undefined || !ts.isTemplateSpan(parent)) return undefined
  return { template: parent.parent, at: parent.parent.templateSpans.indexOf(parent) }
}

/** Every use of the `const` a call initialises, or the call itself when it is written in place. */
const usesOf = (call: ts.CallExpression, source: ts.SourceFile): readonly ts.Node[] => {
  const { parent } = call
  if (!ts.isVariableDeclaration(parent) || !ts.isIdentifier(parent.name)) return [call]
  const uses: ts.Node[] = []
  const name = parent.name.text
  visitAll(source, (node) => {
    if (!ts.isIdentifier(node) || node.text !== name || node === parent.name) return
    if (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) return
    if (lookUp(node, name) === call) uses.push(node)
  })
  return uses.length === 0 ? [call] : uses
}

const isImportName = (node: ts.Identifier): boolean =>
  ts.isImportSpecifier(node.parent) && node.parent.propertyName === undefined

const targetsOf = ({ path, text }: DoorSource): ModuleTargets => {
  if (path === BUILDER_MODULE || !text.includes(TARGET)) return { sites: [], unread: [] }
  const source = parseModule(path, text)
  const sites: TargetSite[] = []
  const unread: string[] = []
  const refuse = (node: ts.Node, why: string): void => {
    unread.push(`${path}:${lineOf(source, node)}: ${TARGET} ${why}, so its statement is not read`)
  }
  visitAll(source, (node) => {
    if (!ts.isIdentifier(node) || node.text !== TARGET || isImportName(node)) return
    const call = node.parent
    if (!ts.isCallExpression(call) || call.expression !== node) {
      return refuse(node, 'is renamed or passed as a value')
    }
    for (const use of usesOf(call, source)) {
      const hole = holeOf(use)
      const before =
        hole === undefined
          ? ''
          : (hole.at === 0 ? hole.template.head : hole.template.templateSpans[hole.at - 1]?.literal)
              ?.text
      const verb = hole === undefined ? undefined : verbOf(hole.template, before ?? '')
      if (hole === undefined || verb === undefined) {
        refuse(use, 'names no table of a statement here')
        continue
      }
      const limits = verb === 'read' ? [WRITE_LIMIT, READ_LIMIT] : [WRITE_LIMIT]
      const missing =
        verb === 'insert'
          ? 'is an INSERT, whose row must name the organisation'
          : missingLimit(hole.template, hole.at, call, limits, source)
      sites.push({
        key: `${path}#${declarationOf(use, source)}`,
        line: lineOf(source, use),
        verb,
        ...(missing === undefined ? {} : { missing }),
      })
    }
  })
  return { sites, unread }
}

/** Whether `<path>#<function>` calls {@link NEW_ROW}. */
const putsOrganisation = (by: string, sources: readonly DoorSource[]): boolean => {
  const [path, name] = by.split('#')
  const module = sources.find((source) => source.path === path)
  if (module === undefined) return false
  const source = parseModule(module.path, module.text)
  let found = false
  visitAll(source, (node) => {
    if (ts.isCallExpression(node) && calleeName(node) === NEW_ROW) {
      if (declarationOf(node, source) === name) found = true
    }
  })
  return found
}

/** Part E over any tree. Pure; failures come out sorted. */
export const censusTargets = ({ sources, reviewed }: TargetCensusInput): TargetCensus => {
  const read = sources.map(targetsOf)
  const sites = read.flatMap((module) => module.sites)
  const covers = (site: TargetSite): boolean =>
    Object.hasOwn(reviewed, site.key) && reviewed[site.key]?.verb === site.verb
  const unlimited = sites.filter(({ missing }) => missing !== undefined)
  return {
    sites,
    failures: [
      ...read.flatMap(({ unread }) => unread),
      ...unlimited
        .filter((site) => !covers(site))
        .map(({ key, line, missing }) => `${key} (line ${line}): the statement ${missing ?? ''}`),
      ...Object.entries(reviewed).flatMap(([key, row]) => {
        const held = unlimited.filter((site) => site.key === key && covers(site)).length
        const names = row.verb !== 'insert' || putsOrganisation(row.by ?? '', sources)
        return [
          ...(held === row.sites
            ? []
            : [
                `${key}: limited another way for ${row.sites} statement(s), and ${held} are: ${held === 0 ? 'remove the row' : 'judge each'}`,
              ]),
          ...(names
            ? []
            : [`${key}: its rows are built by ${row.by ?? 'nobody'}, which calls no ${NEW_ROW}`]),
        ]
      }),
    ].toSorted(),
  }
}

// =============================================================================
// Canaries
// =============================================================================

const PROBE = `${QUERIES}/probe.ts`
const IMPORTS = `import { ${WRITE_LIMIT}, ${READ_LIMIT}, ${TARGET} } from './statement/tenant-relation'\n`

/** A tree of one module writing through the builder. */
export const probeTargets = (
  text: string,
  reviewed: TargetCensusInput['reviewed'] = {}
): TargetCensusInput => ({ sources: [{ path: PROBE, text: `${IMPORTS}${text}` }], reviewed })

const UPDATE = 'UPDATE ${tenantTarget(d, t)} SET a = 1 WHERE id = ${id}'
const LIMIT = '${andWritableWithinReach(d, t)}'

export const TARGET_CANARIES: readonly Canary<TargetCensusInput>[] = [
  {
    name: 'an update with no limit',
    input: probeTargets(`const w = (d, t, id) => sql\`${UPDATE} RETURNING *\`\n`),
    expect: 'flag',
    why: 'A write could reach the record of any customer, which is what this part exists for.',
  },
  {
    name: 'a delete whose limit is read and never placed',
    input: probeTargets(
      'const w = (d, t, id) => { const target = tenantTarget(d, t); const within = andWritableWithinReach(d, t); use(within); return sql`DELETE FROM ${target} WHERE id = ${id}` }\n'
    ),
    expect: 'flag',
    why: 'Computing the limit would pass for writing it.',
  },
  {
    name: 'the limit of another table',
    input: probeTargets(
      `const w = (d, t, u, id) => sql\`${UPDATE}\${andWritableWithinReach(d, u)}\`\n`
    ),
    expect: 'flag',
    why: 'A shared table named by mistake would limit nothing.',
  },
  {
    name: 'the second of two statements',
    input: probeTargets(
      `const w = (d, t, id, soft) => soft ? sql\`${UPDATE}${LIMIT}\` : sql\`DELETE FROM \${tenantTarget(d, t)} WHERE id = \${id}\`\n`
    ),
    expect: 'flag',
    why: 'One limited statement would vouch for the whole function.',
  },
  {
    name: 'a limit inside a sub-query',
    input: probeTargets(
      `const w = (d, t, id) => sql\`UPDATE \${tenantTarget(d, t)} SET a = 1 WHERE id IN (SELECT id FROM x WHERE b = \${id}${LIMIT})\`\n`
    ),
    expect: 'flag',
    why: 'The sub-query would be limited, and not the write.',
  },
  {
    name: 'a limit beside an OR',
    input: probeTargets(
      `const w = (d, t, id) => sql\`UPDATE \${tenantTarget(d, t)} SET a = 1 WHERE id = \${id} OR b = 1${LIMIT}\`\n`
    ),
    expect: 'flag',
    why: 'The other side of the OR would match the records of every customer.',
  },
  {
    name: 'a target handed to a function',
    input: probeTargets('const w = (d, t) => run(tenantTarget(d, t))\n'),
    expect: 'flag',
    why: 'A statement written elsewhere would not be read, and nobody would know.',
  },
  {
    name: 'an insert nobody reviewed',
    input: probeTargets(
      'const w = (d, t, v) => sql`INSERT INTO ${tenantTarget(d, t)} (a) VALUES (${v})`\n'
    ),
    expect: 'flag',
    why: 'A new way of creating records could file them for nobody.',
  },
  {
    name: 'the limit in place',
    input: probeTargets(`const w = (d, t, id) => sql\`${UPDATE}\${guard}${LIMIT} RETURNING *\`\n`),
    expect: 'silent',
    why: 'The usual shape would be refused.',
  },
  {
    name: 'both through a const, with an OR in parentheses',
    input: probeTargets(
      'const w = (d, t, id) => { const target = tenantTarget(d, t); const within = andWritableWithinReach(d, t); return sql`DELETE FROM ${target} WHERE (id = ${id} OR b = 1)${within} RETURNING id` }\n'
    ),
    expect: 'silent',
    why: 'The deletions, which are written this way, would be refused.',
  },
]

// =============================================================================
// The run
// =============================================================================

export const runTargetCensus = (
  sources: readonly DoorSource[]
): { readonly failures: readonly string[]; readonly census: readonly string[] } => {
  runCanaries(CHECK, TARGET_CANARIES, (input) => censusTargets(input).failures.length > 0)
  const { failures, sites } = censusTargets({ sources, reviewed: LIMITED_ANOTHER_WAY })
  const count = (verb: TargetVerb): number => sites.filter((site) => site.verb === verb).length
  assertFloors([
    {
      check: CHECK,
      name: 'UPDATE or DELETE statement(s) on a table the builder names',
      actual: count('write'),
      min: 12,
      why: `The calls of ${TARGET} stopped being read, so "every write carries its limit" would hold over nothing.`,
    },
  ])
  return {
    failures,
    census: [
      `${count('write')} UPDATE or DELETE statement(s), ${count('insert')} INSERT(s) and ${count('read')} read(s) on a table named by ${TARGET}: ${sites.filter(({ missing }) => missing === undefined).length} carrying the limit, ${Object.values(LIMITED_ANOTHER_WAY).reduce((sum, { sites: held }) => sum + held, 0)} limited another way`,
    ],
  }
}
