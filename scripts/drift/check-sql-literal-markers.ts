#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * SQL Literal Markers — where SQL text is built from values instead of bound.
 *
 * Standing rule S3: a runtime query binds values
 * (`sql\`${value}\``) and names validated identifiers (`sql.identifier()`).
 * Two shapes build text instead, and this check reads every one of them:
 *
 *   1. ESCAPING — `escapeSqlString(…)` and its wrapper `formatSqlValue(…)`
 *      splice a quoted value into SQL text. They are for DDL generation only
 *      (a `CREATE TRIGGER` / `CREATE VIEW` body cannot take parameters).
 *      Outside the DDL generators below, a call is a finding. ZERO baseline.
 *   2. RAW TEXT — `sql.raw(x)` with `x` not a literal. Every such site is a
 *      claim that `x` is a fixed keyword, a validated identifier or a number
 *      the code produced, and the line says so. Counted per file in
 *      `scripts/baselines/sql-literal-markers.json`, which only goes down.
 *
 * THE MARKER. A finding is cleared by `// sql-literal: <kind> -- <reason>` on
 * the call's line or the line above, where `<kind>` is `ddl`, `identifier`,
 * `keyword` or `number`. The reason is mandatory: the marker exists so a
 * reviewer reads WHY the text cannot carry a caller's value.
 *
 * Canaries run both ways before the walk, and a floor fails a walk that
 * reaches too few files or too few `sql.raw` calls to be measuring anything.
 *
 * Skip flag: `--skip-sql-literal-markers`. Rewrite the baseline (only
 * after draining — review the diff, it should only go down):
 *   bun run scripts/drift/check-sql-literal-markers.ts --update-baseline
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  baselineUpdateRequested,
  BASELINE_UPDATE_FLAG,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors } from '../lib/drift/floors'
import { REPO_ROOT, toRepoRelative, walkSync } from '../lib/drift/walk'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-sql-literal-markers'
const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'sql-literal-markers.json')
const UPDATE_COMMAND = `bun run scripts/drift/check-sql-literal-markers.ts ${BASELINE_UPDATE_FLAG}`

/**
 * Where escaping and raw SQL text are the job: DDL generation. Each entry
 * names WHY its output cannot take bound parameters.
 *
 * `src/infrastructure/database/sql/` is listed FILE BY FILE, never as a
 * directory: it also holds the runtime query helpers (`sql-utils.ts`,
 * `dialect-sql-helpers.ts`, `dialect-sql.ts`, `translatable-value-sql.ts`,
 * `sql-translatable-writes.ts`, `sqlite-vec-search.ts`, …), and a directory
 * entry let the runtime inliners `jsonbLiteral` / `pgTextArrayLiteral` sit in
 * `sql-utils.ts` unread while this gate reported zero escaping outside DDL.
 * The DDL generators in that directory with no escaping or raw call today
 * (`sql-key-constraints.ts`, `sql-junction-tables.ts`, `sql-generators.ts`,
 * `sql-type-mappings.ts`, `sql-language-unique-indexes.ts`) are deliberately
 * NOT listed: an exemption over a file with nothing to exempt is a hole
 * waiting for its first runtime splice, and `staleScopes` refuses it.
 */
export const DDL_SCOPES: ReadonlyMap<string, string> = new Map([
  ['src/domain/kernel/sql/', 'defines escapeSqlString and formatSqlValue'],
  ['src/infrastructure/database/generators/', 'emits trigger and function DDL'],
  [
    'src/infrastructure/database/sql/sql-column-generators.ts',
    'emits the column DEFAULT clauses of CREATE / ALTER TABLE',
  ],
  [
    'src/infrastructure/database/sql/sql-check-constraints.ts',
    'emits the CHECK constraints of CREATE TABLE (enum, status, multi-select option lists)',
  ],
  [
    'src/infrastructure/database/sql/sql-translatable-columns.ts',
    'emits the DEFAULT, CHECK and USING clauses of translatable columns',
  ],
  [
    'src/infrastructure/database/ai-knowledge-listener.ts',
    'emits the pg_notify trigger function body',
  ],
])
/**
 * Files whose ESCAPING is DDL but whose other SQL is runtime: exempt for
 * `escaping` only, so a raw splice in their runtime path still counts.
 */
export const ESCAPING_ONLY_SCOPES: ReadonlyMap<string, string> = new Map([
  [
    'src/infrastructure/database/table-queries/filter-ddl-text.ts',
    'the filter compiler that writes SQL TEXT for view and lookup-view DDL; its runtime sibling in filter-operators.ts binds',
  ],
])

/** The callee names that splice an escaped value into SQL text. */
const ESCAPING_CALLEES: ReadonlySet<string> = new Set(['escapeSqlString', 'formatSqlValue'])

const MARKER_RE = /\/\/\s*sql-literal:\s*(ddl|identifier|keyword|number)\s+--\s+\S/

export type FindingKind = 'escaping' | 'raw'

export interface Finding {
  readonly file: string
  readonly line: number
  readonly kind: FindingKind
  readonly text: string
}

const inScope = (scope: string, file: string): boolean =>
  scope.endsWith('/') ? file.startsWith(scope) : file === scope

const inDdlScope = (finding: Finding): boolean =>
  [...DDL_SCOPES.keys()].some((scope) => inScope(scope, finding.file)) ||
  (finding.kind === 'escaping' && ESCAPING_ONLY_SCOPES.has(finding.file))

/**
 * Scope entries that exempt nothing: no escaping or `sql.raw` call, marked or
 * not, falls under them. Such an entry is a standing exemption over the empty
 * set — it raises nothing today and silently admits the first runtime splice
 * that lands there — so it fails the gate until the entry is removed.
 */
export const staleScopes = (calls: readonly { readonly file: string }[]): readonly string[] =>
  [...DDL_SCOPES.keys(), ...ESCAPING_ONLY_SCOPES.keys()].filter(
    (scope) => !calls.some((call) => inScope(scope, call.file))
  )

const isLiteral = (node: ts.Expression | undefined): boolean =>
  node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))

const calleeKind = (call: ts.CallExpression): FindingKind | undefined => {
  const callee = call.expression
  if (ts.isIdentifier(callee) && ESCAPING_CALLEES.has(callee.text)) return 'escaping'
  if (
    ts.isPropertyAccessExpression(callee) &&
    callee.name.text === 'raw' &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === 'sql'
  ) {
    return isLiteral(call.arguments[0]) ? undefined : 'raw'
  }
  return undefined
}

/** A matched call with whether a `sql-literal:` marker clears it. */
export interface Call extends Finding {
  readonly marked: boolean
}

/** Every escaping or non-literal raw call in one source text, marked or not. */
export const scanCalls = (file: string, source: string): readonly Call[] => {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const lines = source.split('\n')
  const marked = (line: number): boolean =>
    MARKER_RE.test(lines[line - 1] ?? '') || MARKER_RE.test(lines[line - 2] ?? '')
  const found: Call[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const kind = calleeKind(node)
      if (kind !== undefined) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
        const text = node.getText(sourceFile).split('\n')[0] ?? ''
        found.push({ file, line, kind, text, marked: marked(line) })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return found
}

/** The calls no marker clears, as findings. */
const unmarked = (calls: readonly Call[]): readonly Finding[] =>
  calls
    .filter((call) => !call.marked)
    .map((call) => ({ file: call.file, line: call.line, kind: call.kind, text: call.text }))

/** Every unmarked escaping or non-literal raw call in one source text. */
export const scanSource = (file: string, source: string): readonly Finding[] =>
  unmarked(scanCalls(file, source))

/** The findings that count against the gate: everything outside the DDL scopes. */
export const outOfScope = (findings: readonly Finding[]): readonly Finding[] =>
  findings.filter((finding) => !inDdlScope(finding))

const CANARIES: readonly Canary<{ readonly file: string; readonly source: string }>[] = [
  {
    name: 'escapeSqlString in a repository',
    input: {
      file: 'src/infrastructure/database/repositories/x.ts',
      source: "const q = `WHERE a = '${escapeSqlString(v)}'`",
    },
    expect: 'flag',
    why: 'A runtime escaper outside DDL is no longer seen, so S3 is unenforced.',
  },
  {
    name: 'non-literal sql.raw in a query helper',
    input: { file: 'src/infrastructure/database/table-queries/x.ts', source: 'sql.raw(column)' },
    expect: 'flag',
    why: 'Raw SQL text built from a variable passes unread.',
  },
  {
    name: 'a literal sql.raw',
    input: { file: 'src/infrastructure/database/table-queries/x.ts', source: "sql.raw('DESC')" },
    expect: 'silent',
    why: 'Fixed keywords are flagged, so the baseline fills with noise nobody can drain.',
  },
  {
    name: 'a marked sql.raw',
    input: {
      file: 'src/infrastructure/database/table-queries/x.ts',
      source:
        '// sql-literal: keyword -- direction is ASC or DESC from a closed union\nsql.raw(dir)',
    },
    expect: 'silent',
    why: 'The marker no longer clears a site, so no site can ever leave the baseline.',
  },
  {
    name: 'escaping inside a DDL generator',
    input: {
      file: 'src/infrastructure/database/generators/x.ts',
      source: "const ddl = `'${escapeSqlString(v)}'`",
    },
    expect: 'silent',
    why: 'DDL generation, the one legitimate home of escaping, reads as a violation.',
  },
  {
    name: 'escaping in a runtime helper beside the DDL generators',
    input: {
      file: 'src/infrastructure/database/sql/sql-utils.ts',
      source: "const v = `'${escapeSqlString(JSON.stringify(x))}'::jsonb`",
    },
    expect: 'flag',
    why: 'database/sql/ is exempt as a directory again, so its runtime helpers go unread.',
  },
  {
    name: 'escaping in a listed DDL file under database/sql/',
    input: {
      file: 'src/infrastructure/database/sql/sql-column-generators.ts',
      source: "const d = ` DEFAULT '${escapeSqlString(v)}'`",
    },
    expect: 'silent',
    why: 'A column DEFAULT clause, which cannot take a parameter, reads as a violation.',
  },
]

const runCanaryProbes = (): void =>
  runCanaries(
    CHECK,
    CANARIES,
    (input) => outOfScope(scanSource(input.file, input.source)).length > 0
  )

const BaselineSchema = Schema.Record(Schema.String, Schema.Int)

/** `{ file: count }` of the out-of-scope RAW findings; escaping is never baselined. */
export const countsByFile = (findings: readonly Finding[]): Readonly<Record<string, number>> =>
  findings
    .filter((finding) => finding.kind === 'raw')
    .reduce<Record<string, number>>(
      (acc, finding) => ({ ...acc, [finding.file]: (acc[finding.file] ?? 0) + 1 }),
      {}
    )

/** Files whose raw count rose above the baseline (a new file counts from zero). */
export const regressions = (
  counts: Readonly<Record<string, number>>,
  baseline: Readonly<Record<string, number>>
): readonly string[] =>
  Object.entries(counts)
    .filter(([file, count]) => count > (baseline[file] ?? 0))
    .map(([file, count]) => `${file}: ${count} unmarked (baseline ${baseline[file] ?? 0})`)

const MIN_FILES = 2000
/**
 * The floor counts every matched call, MARKED OR NOT, in or out of scope — it
 * measures the matcher, so marking a site (the work this gate asks for) must
 * never move it. Only converting a site to parameter binding lowers that
 * number; lower this floor in the same change-set as such a drain, never to
 * silence a matcher that stopped matching.
 */
const MIN_RAW_CALLS = 75

const collect = (): {
  readonly files: number
  readonly calls: readonly Call[]
  readonly all: readonly Finding[]
} => {
  const files = walkSync({
    root: join(REPO_ROOT, 'src'),
    extensions: ['.ts', '.tsx'],
    excludeTests: true,
    filter: (path) => !/\.generated\./.test(path),
  })
  const calls = files.flatMap((path) => scanCalls(toRepoRelative(path), readFileSync(path, 'utf8')))
  return { files: files.length, calls, all: unmarked(calls) }
}

export const runSqlLiteralMarkers = (): DriftOutcome => {
  runCanaryProbes()
  const { files, calls, all } = collect()
  assertFloors([
    {
      check: CHECK,
      name: 'source file(s) under src/',
      actual: files,
      min: MIN_FILES,
      why: 'The walk lost most of src/, so a clean result would describe a tree it never read.',
    },
    {
      check: CHECK,
      name: 'sql.raw / escaping call(s) seen, marked or not, in or out of DDL scope',
      actual: calls.length,
      min: MIN_RAW_CALLS,
      why: 'The call matcher stopped recognising sql.raw, so every site reads as clean.',
    },
  ])
  const stale = staleScopes(calls)
  const counted = outOfScope(all)
  const escaping = counted.filter((finding) => finding.kind === 'escaping')
  const counts = countsByFile(counted)
  const baseline = readBaseline(BASELINE_PATH, BaselineSchema, {
    check: CHECK,
    updateCommand: UPDATE_COMMAND,
  })
  const rose = regressions(counts, baseline)
  const drained = Object.keys(baseline).filter(
    (file) => (counts[file] ?? 0) < (baseline[file] ?? 0)
  )
  const rawTotal = Object.values(counts).reduce((sum, n) => sum + n, 0)
  scopeNote(
    'sql-literal-markers',
    `SQL Literal Markers scope — ${files} file(s), ${calls.length} sql.raw/escaping call(s) ` +
      `(${all.length} unmarked); ` +
      `outside DDL: ${escaping.length} escaping (zero allowed), ${rawTotal} unmarked non-literal sql.raw ` +
      `in ${Object.keys(counts).length} file(s) against a baseline of ` +
      `${Object.values(baseline).reduce((sum, n) => sum + n, 0)}` +
      (drained.length > 0 ? `; ${drained.length} file(s) drained — run ${UPDATE_COMMAND}` : '')
  )
  if (escaping.length === 0 && rose.length === 0 && stale.length === 0) {
    return {
      ok: true,
      report: 'SQL Literal Markers: no new escaping or unmarked raw SQL outside DDL.',
    }
  }
  return {
    ok: false,
    report: [
      'SQL Literal Markers: SQL text built from a value outside the DDL generators.',
      ...escaping.map((f) => `  ${f.file}:${f.line}  [escaping] ${f.text}`),
      ...rose.map((line) => `  [raw] ${line}`),
      ...stale.map(
        (scope) => `  [stale scope] ${scope} exempts no call — remove it from DDL_SCOPES`
      ),
      '',
      '  Bind the value (sql`${value}`) or name it with sql.identifier(). If the text truly',
      '  cannot carry a caller value, mark the line: // sql-literal: <ddl|identifier|keyword|number> -- <reason>',
    ].join('\n'),
  }
}

if (import.meta.main) {
  if (baselineUpdateRequested(process.argv)) {
    writeBaseline(BASELINE_PATH, countsByFile(outOfScope(collect().all)))
    console.log(`Wrote ${toRepoRelative(BASELINE_PATH)}`)
  } else {
    const outcome = runSqlLiteralMarkers()
    if (outcome.ok) console.log(outcome.report)
    else printStderr(outcome.report)
    process.exit(outcome.ok ? 0 : 1)
  }
}
