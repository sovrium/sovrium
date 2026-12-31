#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Page Read Width Census — every member of the page reader (`DataSourceDb`)
 * either takes its place in the page request's one read width or is a
 * reasoned row of {@link NOT_IN_TURN} (SC2.4, DL3.4; ADR-073).
 *
 * ## Why
 *
 * A page starts at most `PAGE_DATA_PLAN_WIDTH` reads at once, wherever each is
 * asked, because `withReadsInTurn` (`src/presentation/render/page/page-data-reader.ts`)
 * wraps every leaf read of the reader in the request's limiter, by NAME, from
 * the literal list `READS_IN_TURN`. A read method added to `DataSourceDb`
 * and not to that list starts outside the width, and nothing fails: the
 * resolvers fan out with `Promise.all` by design (the width is held at the
 * leaf, so a tree walk may be as wide as it likes). This census is the
 * equivalent the plan asked for in place of widening the `Effect.all` width
 * lint to `presentation/**` (`eslint/concurrency.config.ts` says why that
 * lint cannot see this tree): a new member is classified, or the gate is red.
 *
 * ## What it holds (ENFORCING, no baseline)
 *
 * | Finding | Meaning |
 * |---|---|
 * | an unclassified member | a member of `DataSourceDb` or an interface it extends is in neither `READS_IN_TURN` nor {@link NOT_IN_TURN} |
 * | a stale exclusion | a {@link NOT_IN_TURN} row names no member any more |
 * | a listed name that is no member | a `READS_IN_TURN` name is neither a member nor an {@link EXTRA_IN_TURN} row (a renamed read silently left the width) |
 * | a member both in turn and excluded | the two lists disagree |
 *
 * Read syntactically: the interface and those it extends (followed through
 * their imports, `@/` and relative), and the `READS_IN_TURN` array literal,
 * which is complete in its one file.
 *
 * ## Not covered (printed on the census line)
 *
 * Whether `withReadsInTurn` is applied on every page road (the streaming-render
 * spec's six-at-once criterion holds that); whether an excluded member really
 * reads nothing from the database (the reason is read at review); a read that
 * reaches the database without going through the page reader at all.
 *
 * Skip flag: `--skip-page-read-width-census`.
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

const CONTRACTS = 'src/presentation/render/resolve/data-source-contracts.ts'
const READER = 'src/presentation/render/page/page-data-reader.ts'
const INTERFACE = 'DataSourceDb'

/**
 * Members of the page reader that never take a place in the width, each with
 * why. A row is a claim that the member starts no database read of its own.
 */
export const NOT_IN_TURN: Readonly<Record<string, string>> = {
  readPublicFile: 'a file of the app’s public folder, read from disk, never the database',
  callerFieldReader: 'a judge of field access over a session already read, no read of its own',
  viewerIdentity: 'the reader’s identity, already resolved by the page funnel',
  boundRecordOperator: 'the operator a mounted console reads as; its reads go through the reader',
  unlockedReadPasswords: 'a set of names held in memory',
  signFileUrl: 'signs an address with a key in memory, reads nothing',
  readSigningPage: 'synchronous: the signing page its gate already admitted',
  recordText: 'formatting context for values already read',
  readLinkPreviews: 'link-preview cards from the in-memory cache, reads no database or site',
  fetchSystemPage: 'a page API read in process, which takes its own place in the width',
  fetchSystemAnswer: 'a page API read in process, which takes its own place in the width',
  plannedReadMade: 'a marker that a planned read was made, reads nothing',
}

/**
 * Names in `READS_IN_TURN` that are not members of `DataSourceDb` itself:
 * readers a road adds to the object it passes as the page reader.
 */
export const EXTRA_IN_TURN: Readonly<Record<string, string>> = {
  readOutsideRows:
    'added by the caller table reader (`caller-table-reader.ts`) for outside tables; typed on the page renderer port',
}

export interface WidthCensusInput {
  readonly members: readonly string[]
  readonly inTurn: readonly string[]
  readonly notInTurn: Readonly<Record<string, string>>
  readonly extraInTurn: Readonly<Record<string, string>>
}

/** Every finding of the census. Pure. */
export const widthFindings = (input: WidthCensusInput): readonly string[] => {
  const members = new Set(input.members)
  const inTurn = new Set(input.inTurn)
  const excluded = Object.keys(input.notInTurn)
  return [
    ...input.members
      .filter((m) => !inTurn.has(m) && !Object.hasOwn(input.notInTurn, m))
      .map(
        (m) =>
          `unclassified member \`${m}\`: add it to READS_IN_TURN in ${READER} if it reads the database, or to NOT_IN_TURN here with why it does not`
      ),
    ...excluded
      .filter((m) => !members.has(m))
      .map((m) => `stale exclusion \`${m}\`: no member of ${INTERFACE} has that name any more`),
    ...input.inTurn
      .filter((m) => !members.has(m) && !Object.hasOwn(input.extraInTurn, m))
      .map(
        (m) =>
          `READS_IN_TURN names \`${m}\`, which is no member of ${INTERFACE} nor an EXTRA_IN_TURN row: a renamed read has left the width`
      ),
    ...excluded
      .filter((m) => inTurn.has(m))
      .map((m) => `\`${m}\` is both in READS_IN_TURN and in NOT_IN_TURN`),
  ]
}

const sourceOf = (path: string): ts.SourceFile =>
  ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)

const resolveSpecifier = (from: string, specifier: string): string =>
  specifier.startsWith('@/')
    ? join(REPO_ROOT, 'src', `${specifier.slice(2)}.ts`)
    : join(dirname(from), `${specifier}.ts`)

const importsOf = (source: ts.SourceFile): ReadonlyMap<string, string> =>
  new Map(
    source.statements.flatMap((statement) => {
      if (!ts.isImportDeclaration(statement)) return []
      const bindings = statement.importClause?.namedBindings
      if (bindings === undefined || !ts.isNamedImports(bindings)) return []
      const specifier = (statement.moduleSpecifier as ts.StringLiteral).text
      return bindings.elements.map((element) => [element.name.text, specifier] as const)
    })
  )

/** The member names of interface `name` in `path` and of every interface it extends. */
export const interfaceMembers = (path: string, name: string): readonly string[] => {
  const source = sourceOf(path)
  const imports = importsOf(source)
  const declaration = source.statements.find(
    (statement): statement is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(statement) && statement.name.text === name
  )
  if (declaration === undefined) throw new Error(`${path}: interface ${name} not found`)
  const own = declaration.members.flatMap((member) =>
    member.name !== undefined && ts.isIdentifier(member.name) ? [member.name.text] : []
  )
  const inherited = (declaration.heritageClauses ?? []).flatMap((clause) =>
    clause.types.flatMap((type) => {
      const parent = type.expression.getText(source)
      const specifier = imports.get(parent)
      return interfaceMembers(
        specifier === undefined ? path : resolveSpecifier(path, specifier),
        parent
      )
    })
  )
  return [...own, ...inherited]
}

/** The string literals of the `READS_IN_TURN` array in `path`. */
export const readsInTurnOf = (path: string): readonly string[] => {
  const source = sourceOf(path)
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'READS_IN_TURN' &&
      node.initializer !== undefined
    ) {
      const init = ts.isAsExpression(node.initializer)
        ? node.initializer.expression
        : node.initializer
      if (ts.isArrayLiteralExpression(init))
        for (const element of init.elements)
          if (ts.isStringLiteral(element)) found.push(element.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

const CANARY_BASE: WidthCensusInput = {
  members: ['fetchRecords', 'recordText'],
  inTurn: ['fetchRecords', 'readOutsideRows'],
  notInTurn: { recordText: 'formatting' },
  extraInTurn: { readOutsideRows: 'added by a road' },
}

const CANARIES: readonly Canary<WidthCensusInput>[] = [
  {
    name: 'every member classified',
    input: CANARY_BASE,
    expect: 'silent',
    why: 'The census flags a fully classified reader: it no longer tells a classified member from an unclassified one.',
  },
  {
    name: 'a new read member',
    input: { ...CANARY_BASE, members: [...CANARY_BASE.members, 'readNewThing'] },
    expect: 'flag',
    why: 'A member in neither list passes: a new read could start outside the page width unseen.',
  },
  {
    name: 'a renamed read left in the list',
    input: { ...CANARY_BASE, inTurn: [...CANARY_BASE.inTurn, 'fetchRecordz'] },
    expect: 'flag',
    why: 'A READS_IN_TURN name matching no member passes: a rename silently drops a read from the width.',
  },
  {
    name: 'a stale exclusion',
    input: { ...CANARY_BASE, notInTurn: { ...CANARY_BASE.notInTurn, gone: 'x' } },
    expect: 'flag',
    why: 'An exclusion naming no member passes: the exclusion list can only grow and reads as protection.',
  },
]

export const runPageReadWidthCensus = (): DriftOutcome => {
  runCanaries('check-page-read-width-census', CANARIES, (input) => widthFindings(input).length > 0)
  const members = interfaceMembers(join(REPO_ROOT, CONTRACTS), INTERFACE)
  const inTurn = readsInTurnOf(join(REPO_ROOT, READER))
  assertFloors([
    {
      check: 'check-page-read-width-census',
      name: `member(s) of ${INTERFACE} and the interfaces it extends`,
      actual: members.length,
      min: 25,
      why: `The interface walk lost ${INTERFACE} or one of its parents (${CONTRACTS}).`,
    },
    {
      check: 'check-page-read-width-census',
      name: 'READS_IN_TURN name(s)',
      actual: inTurn.length,
      min: 15,
      why: `READS_IN_TURN was renamed or is no longer an array literal in ${READER}.`,
    },
  ])
  const findings = widthFindings({
    members,
    inTurn,
    notInTurn: NOT_IN_TURN,
    extraInTurn: EXTRA_IN_TURN,
  })
  censusLine('Page Read Width Census', [
    `${members.length} member(s) of ${INTERFACE}: ${inTurn.length} in turn, ${Object.keys(NOT_IN_TURN).length} reasoned out`,
    `${findings.length} finding(s)`,
    canaryCensus(CANARIES),
    'ENFORCING; no baseline',
    'not covered: that every page road applies withReadsInTurn (a spec holds it), that an excluded member truly reads nothing',
  ])
  if (findings.length === 0)
    return {
      ok: true,
      report: `Page read width census: ${members.length} member(s) of ${INTERFACE}, each in the page width or reasoned out.`,
    }
  return {
    ok: false,
    report: [
      `Page read width census drift: ${findings.length} finding(s).`,
      '',
      ...findings.map((finding) => `  ${finding}`),
    ].join('\n'),
  }
}

if (import.meta.main) {
  const outcome = runPageReadWidthCensus()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
