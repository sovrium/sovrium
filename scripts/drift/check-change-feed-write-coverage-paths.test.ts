/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../lib/drift/walk'
import {
  describePathFinding,
  PATH_REVIEWED,
  pathCensusOf,
  scanPaths,
  type PathFinding,
} from './check-change-feed-write-coverage-paths'

const FILE = 'src/x/crud-write.ts'

/** A corpus path as the review rows name it. */
const relativeOf = (path: string): string => path.replace('/repo/', '')

/** The rule and condition of each finding, in the order found. */
const shapes = (findings: readonly PathFinding[]): readonly string[] =>
  findings.map((finding) => `${finding.rule} | ${finding.guard}`)

/**
 * `updateRecord` and `updatedRowChanges` in a shape the check must report: an
 * update that changes only a record's links commits, answers no change, and
 * returns before the report.
 */
const HISTORICAL_UPDATE = `
const updatedRowChanges = (
  tableName: string,
  recordId: string,
  outcome: { readonly updatedRecord: Row; readonly recordBefore: Row | undefined; readonly rowWritten?: boolean }
): readonly CommittedRowChange[] =>
  outcome.rowWritten === false || outcome.updatedRecord['id'] === undefined
    ? []
    : [{ tableName, event: 'update', recordId, row: outcome.updatedRecord, previous: outcome.recordBefore }]

export const updateRecord =
  (db: PortableDb, dialect: Dialect) =>
  (session: Session, tableName: string, recordId: string, params: UpdateRecordInput) => {
    const wrap = wrapUpdateRecordFailure(tableName, Object.keys(params.fields))
    return Effect.gen(function* () {
      const { recordBefore, updatedRecord, rowWritten } = yield* traceDbQuery(
        'update',
        tableName,
        tryTransactionWithOutbox({
          database: { client: db, dialect },
          transaction: (tx) =>
            runUpdateRecordTransaction(tx, dialect, { session, tableName, recordId }, params),
          changesOf: (outcome) => updatedRowChanges(tableName, recordId, outcome),
          catch: (error) => (error instanceof StaleWriteError ? error : wrap(error)),
        })
      )
      if (!rowWritten) return updatedRecord

      yield* reportCommittedRows(
        updatedRowChanges(tableName, recordId, { updatedRecord, recordBefore })
      )
      return updatedRecord
    })
  }
`

describe('the historical shape', () => {
  test('the links-only update is read as a return before the report and an empty changesOf', () => {
    const scan = scanPaths(FILE, HISTORICAL_UPDATE)
    expect(scan.sites).toBe(1)
    expect(shapes(scan.findings)).toEqual([
      'return-before-report | !rowWritten',
      "empty-changes | outcome.rowWritten === false || outcome.updatedRecord['id'] === undefined",
    ])
    expect(scan.findings.map((finding) => finding.line)).toEqual([27, 8])
  })

  test('no review row accepts it: in its own file it fails the census', () => {
    const real = 'src/infrastructure/database/table-queries/crud/crud-write.ts'
    const census = pathCensusOf(new Map([[`/repo/${real}`, HISTORICAL_UPDATE]]), relativeOf)
    expect(census.findings.filter((finding) => !finding.reviewed).map((f) => f.rule)).toEqual([
      'return-before-report',
      'empty-changes',
    ])
    // The rows written for the file as it stands today no longer match anything.
    expect(census.staleRows.length).toBeGreaterThan(0)
  })
})

const inGenerator = (helper: string, afterCommit: string): string =>
  [
    'export const write = (db, tableName) =>',
    '  Effect.gen(function* () {',
    `    const result = yield* ${helper}`,
    afterCommit,
    '    return result',
    '  })',
  ].join('\n')

const TRY_HELPER = (changesOf: string): string =>
  `tryTransactionWithOutbox({ database: db, transaction: (tx) => run(tx), changesOf: ${changesOf}, catch: wrap })`

describe('where a function reports', () => {
  test('a report straight after the commit is clean, with the return after it', () => {
    const code = inGenerator(
      TRY_HELPER('(row) => [{ tableName, row }]'),
      '    yield* reportCommittedRows([{ tableName, row: result }])\n    if (!result.logged) return result'
    )
    expect(scanPaths(FILE, code)).toEqual({ sites: 1, untraced: 0, findings: [] })
  })

  test('a return of the report itself is not an early return', () => {
    const code = [
      'export const write = (db) =>',
      '  Effect.gen(function* () {',
      `    const result = yield* ${TRY_HELPER('(rows) => rows')}`,
      '    return yield* reportCommittedRows(result)',
      '  })',
    ].join('\n')
    expect(scanPaths(FILE, code).findings).toEqual([])
  })

  test('a return inside the transaction body, or inside a callback, is not the function leaving', () => {
    const code = inGenerator(
      'withOutboxTransaction(db, (rows) => rows)((tx) => Effect.gen(function* () {\n' +
        '      if (ids.length === 0) return []\n      return yield* restore(tx)\n    }), wrap)',
      '    const named = result.map((row) => { return row.id })\n    yield* reportCommittedRows(result)'
    )
    expect(scanPaths(FILE, code).findings).toEqual([])
  })

  test('a report under a condition is named with every condition above it', () => {
    const code = inGenerator(
      TRY_HELPER('(rows) => rows'),
      '    if (result.ok) {\n      if (result.id !== undefined) yield* reportCommittedRows(result.rows)\n    }'
    )
    expect(shapes(scanPaths(FILE, code).findings)).toEqual([
      'conditional-report | result.ok && result.id !== undefined',
    ])
  })

  test('a report in an else branch, or behind a short circuit, carries the negation', () => {
    const inElse = inGenerator(
      TRY_HELPER('(rows) => rows'),
      '    if (result.skipped) log()\n    else yield* reportCommittedRows(result.rows)'
    )
    expect(shapes(scanPaths(FILE, inElse).findings)).toEqual([
      'conditional-report | !(result.skipped)',
    ])
    const shortCircuit = inGenerator(
      TRY_HELPER('(rows) => rows'),
      '    result.silent || (yield* reportCommittedRows(result.rows))'
    )
    expect(shapes(scanPaths(FILE, shortCircuit).findings)).toEqual([
      'conditional-report | !(result.silent)',
    ])
  })

  test('a function that commits and never reports is named', () => {
    const code = inGenerator(TRY_HELPER('(rows) => rows'), '    yield* logActivity(db, result)')
    expect(shapes(scanPaths(FILE, code).findings)).toEqual(['no-report | '])
  })

  test('a report through a function of the same file counts, wherever that function sits', () => {
    const code = [
      'function settle(db, rows) {',
      '  return Effect.gen(function* () {',
      '    yield* reportCommittedRows(rows)',
      '  })',
      '}',
      inGenerator(TRY_HELPER('(rows) => rows'), '    yield* settle(db, result)'),
    ].join('\n')
    expect(scanPaths(FILE, code).findings).toEqual([])
  })

  test('a report written before the commit does not count for it', () => {
    const code = [
      'export const write = (db) =>',
      '  Effect.gen(function* () {',
      '    yield* reportCommittedRows(earlier)',
      `    return yield* ${TRY_HELPER('(rows) => rows')}`,
      '  })',
    ].join('\n')
    expect(shapes(scanPaths(FILE, code).findings)).toEqual(['no-report | '])
  })

  test('a commit made only on one branch still has its report read after it', () => {
    const code = inGenerator(
      'Effect.succeed([])',
      '    const committed = merged.length === 0 ? [] : yield* withOutboxTransaction(db, (rows) => rows)(body, wrap)\n' +
        '    yield* reportCommittedRows(committed)'
    )
    expect(scanPaths(FILE, code)).toEqual({ sites: 1, untraced: 0, findings: [] })
  })
})

describe('what a changesOf answers', () => {
  const afterCommit = '    yield* reportCommittedRows([result])'

  test('an empty answer is named with its condition, in either branch', () => {
    const whenTrue = inGenerator(
      TRY_HELPER('(row) => (row === undefined ? [] : [{ tableName, row }])'),
      afterCommit
    )
    expect(shapes(scanPaths(FILE, whenTrue).findings)).toEqual([
      'empty-changes | row === undefined',
    ])
    const whenFalse = inGenerator(
      TRY_HELPER('(row) => (row.written ? [{ tableName, row }] : [])'),
      afterCommit
    )
    expect(shapes(scanPaths(FILE, whenFalse).findings)).toEqual(['empty-changes | !(row.written)'])
  })

  test('an answer that is always empty is named without a condition', () => {
    const code = inGenerator(TRY_HELPER('() => []'), afterCommit)
    expect(shapes(scanPaths(FILE, code).findings)).toEqual(['empty-changes | '])
  })

  test('an empty answer behind a statement, a fallback or a second argument is found', () => {
    const block = inGenerator(
      TRY_HELPER('(row) => { if (!row.id) { return [] } return [{ tableName, row }] }'),
      afterCommit
    )
    expect(shapes(scanPaths(FILE, block).findings)).toEqual(['empty-changes | !row.id'])
    const fallback = inGenerator(
      'withOutboxTransaction(db, (out) => changed(out) ?? [])(body, wrap)',
      afterCommit
    )
    expect(shapes(scanPaths(FILE, fallback).findings)).toEqual([
      'empty-changes | (changed(out)) == null',
    ])
  })

  test('it is followed through a curried function of the same file', () => {
    const code = [
      'const changesFor = (tableName) => (rows) =>',
      '  rows.length === 0 ? [] : rows.map((row) => ({ tableName, row }))',
      inGenerator('withOutboxTransaction(db, changesFor(tableName))(body, wrap)', afterCommit),
    ].join('\n')
    const scan = scanPaths(FILE, code)
    expect(shapes(scan.findings)).toEqual(['empty-changes | rows.length === 0'])
    // The other branch is a method call: counted, not followed.
    expect(scan.untraced).toBe(1)
  })

  test('it is followed through one named import, and the finding names that file', () => {
    const helpers = '/repo/src/x/helpers.ts'
    const writer = '/repo/src/x/writer.ts'
    const census = pathCensusOf(
      new Map([
        [helpers, 'export const changesFor = (t) => (rows) => (rows.skip ? [] : rows.list)'],
        [
          writer,
          "import { changesFor as built } from './helpers'\n" +
            inGenerator('withOutboxTransaction(db, built(tableName))(body, wrap)', afterCommit),
        ],
      ]),
      relativeOf
    )
    expect(census.findings.map(describePathFinding)).toEqual([
      'empty-changes src/x/helpers.ts:1 under `rows.skip`',
    ])
  })

  test('what the transaction returned, handed back or read by property, is not an empty answer', () => {
    const identity = inGenerator(TRY_HELPER('(changes) => changes'), afterCommit)
    expect(scanPaths(FILE, identity)).toEqual({ sites: 1, untraced: 0, findings: [] })
    const property = inGenerator(TRY_HELPER('(outcome) => outcome.committed'), afterCommit)
    expect(scanPaths(FILE, property)).toEqual({ sites: 1, untraced: 1, findings: [] })
  })

  test('a name declared nowhere it can read is counted as untraced', () => {
    const code = inGenerator(
      'withOutboxTransaction(db, elsewhere(tableName))(body, wrap)',
      afterCommit
    )
    expect(scanPaths(FILE, code)).toEqual({ sites: 1, untraced: 1, findings: [] })
  })
})

describe('what is not a write road', () => {
  test("the helpers' own declarations and a module without them hold no site", () => {
    const declared =
      'export const tryTransactionWithOutbox = (input) => Effect.gen(function* () { return 1 })'
    expect(scanPaths(FILE, declared).sites).toBe(0)
    expect(scanPaths(FILE, 'export const x = () => []').sites).toBe(0)
  })

  test('a comment naming a helper is not a call', () => {
    expect(
      scanPaths(FILE, '// see tryTransactionWithOutbox({ changesOf: () => [] })\n').sites
    ).toBe(0)
  })
})

describe('the review map', () => {
  const code = inGenerator(
    TRY_HELPER('(row) => (row === undefined ? [] : [{ tableName, row }])'),
    '    yield* reportCommittedRows([result])'
  )
  const corpus = new Map([['/repo/src/x/crud-write.ts', code]])
  const row = { file: FILE, rule: 'empty-changes' as const, reason: '2026-11-27: nothing written' }

  test('a row naming the file, the rule and the exact condition accepts the finding', () => {
    const census = pathCensusOf(corpus, relativeOf, [{ ...row, guard: 'row === undefined' }])
    expect(census.findings.map((finding) => finding.reviewed)).toEqual([true])
    expect(census.staleRows).toEqual([])
  })

  test('a condition that changed leaves the finding unreviewed and its row stale', () => {
    const census = pathCensusOf(corpus, relativeOf, [{ ...row, guard: 'row == null' }])
    expect(census.findings.map((finding) => finding.reviewed)).toEqual([false])
    expect(census.staleRows).toEqual([
      'src/x/crud-write.ts: no empty-changes under `row == null` any more (PATH_REVIEWED)',
    ])
  })

  test('a row for another rule does not accept it', () => {
    const census = pathCensusOf(corpus, relativeOf, [
      { ...row, rule: 'conditional-report', guard: 'row === undefined' },
    ])
    expect(census.findings.map((finding) => finding.reviewed)).toEqual([false])
  })

  test('every row names a file that exists, a dated reason, and never an early return', () => {
    expect(PATH_REVIEWED.filter((entry) => !existsSync(join(REPO_ROOT, entry.file)))).toEqual([])
    expect(PATH_REVIEWED.filter((entry) => !/^\d{4}-\d{2}-\d{2}: /.test(entry.reason))).toEqual([])
    // A return between the commit and the report, and a commit never reported, are fixed, not reviewed.
    expect(
      PATH_REVIEWED.filter(
        (entry) => entry.rule === 'return-before-report' || entry.rule === 'no-report'
      )
    ).toEqual([])
  })
})
