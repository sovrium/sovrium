/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Change Feed Write Coverage — the canaries of the census
 * (`check-change-feed-write-coverage.ts`): one known input per classifier and
 * per direction, pushed through the census's own predicates before it reads the
 * tree. The predicates are handed in, so a probe exercises the code the census
 * runs and never a copy of it.
 */

import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import type { generationMovers } from './check-change-feed-write-coverage-movers'
import type { scanPaths } from './check-change-feed-write-coverage-paths'

const CANARIES: readonly Canary<string>[] = [
  {
    name: 'a retention sweep deleting by tableIdentifier',
    input: 'await run(sql`DELETE FROM ${tableIdentifier(tableName)} WHERE id IN (${ids})`)',
    expect: 'flag',
    why: 'the classifier no longer recognises the shape every hand-written user-table write uses, so the census reads empty while writes go unannounced',
  },
  {
    name: 'an update through sql.identifier of a variable',
    input: 'sql`UPDATE ${sql.identifier(table)} SET x = 1`',
    expect: 'flag',
    why: 'a run-time identifier is the user-table marker; missing it under-counts the census',
  },
  {
    name: "an update through the builder of a caller's statements",
    input: 'sql`UPDATE ${tenantTarget(dialect, tableName)} SET x = 1`',
    expect: 'flag',
    why: 'every record write names its table through the builder; missing it, the census loses the whole write road',
  },
  {
    name: "a record's links written through the link-table writer",
    input:
      'await writeManyToManyLinksInTransaction({ tx, dialect }, { sourceTable, sourceId, links })',
    expect: 'flag',
    why: "a links-only write changes the source table's records while holding no SQL of its own; unseen, the module that makes it is no writer at all",
  },
  {
    name: 'the link-table writer where it is declared',
    input: 'export const removeManyToManyLinksInTransaction = (on, target) => run(on, target)',
    expect: 'silent',
    why: 'a declaration is not a call; counting it would make the helper module a writer for its name alone',
  },
  {
    name: 'a system table written through its reference',
    input:
      "sql`DELETE FROM ${dialect.sql.systemTableRef('automation_run_writes')} WHERE id = ${id}`",
    expect: 'silent',
    why: 'a system table never reaches a reader through the records API; flagging it buries the user-table writes in noise',
  },
  {
    name: 'a quoted identifier',
    input: "sql`DELETE FROM ${sql.identifier('session')} WHERE x`",
    expect: 'silent',
    why: 'a quoted name is a fixed system or auth table, not a user table',
  },
]

const PUBLISHER_CANARIES: readonly Canary<string>[] = [
  {
    name: 'a write-back publishing one row',
    input: 'publishRecordChange({ appId, tableName, event: "update", recordId, record })',
    expect: 'flag',
    why: 'a publisher outside the announcing road is exactly what the generation census looks for',
  },
  {
    name: 'an announcement through the record change feed',
    input: 'const feed = yield* RecordChangeFeed\nyield* feed.announce({ appId, changes })',
    expect: 'flag',
    why: 'the announcing road publishes through the feed; missing it hides the one publisher that must bump',
  },
  {
    name: 'a comment feed announcement',
    input: 'const feed = yield* CommentChangeFeed\nyield* feed.announce(change)',
    expect: 'silent',
    why: 'a comment event is not a record change and moves no table generation',
  },
]

const BUMP_CANARIES: readonly Canary<string>[] = [
  {
    name: 'the plain bump',
    input: 'bumpWriteGenerations(appId, [tableName])',
    expect: 'flag',
    why: 'the write-back fix bumps this way; missing it reports a fixed publisher as stale',
  },
  {
    name: 'the service bump',
    input: 'const g = yield* (yield* WriteGenerations).bump(app.name, tables)',
    expect: 'flag',
    why: 'the announcing road bumps through the service',
  },
  {
    name: 'a bump of something else',
    input: 'version.bump()',
    expect: 'silent',
    why: 'only a write generation counts',
  },
]

const GENERATIONS_MODULE = '/canary/src/generations.ts'
const ERASURE_MODULE = '/canary/src/erasure.ts'
const GENERATIONS_CODE = [
  "import { bumpWriteGenerations } from './write-generations'",
  'export const announceErasedTableNames = (appId, names) => {',
  '  bumpWriteGenerations(appId, names)',
  '}',
  'export const announceErasedTables = (appId, tables) =>',
  '  announceErasedTableNames(appId, tables.map((t) => t.name))',
  'export const erasedTableCount = (tables) => tables.length',
].join('\n')

/** A two-module corpus: the generations module above, and an erasure module with this code. */
const erasureCorpus = (erasureCode: string): ReadonlyMap<string, string> =>
  new Map([
    [GENERATIONS_MODULE, GENERATIONS_CODE],
    [ERASURE_MODULE, erasureCode],
  ])

const DERIVED_BUMP_CANARIES: readonly Canary<ReadonlyMap<string, string>>[] = [
  {
    name: "an erasure calling an imported wrapper's wrapper",
    input: erasureCorpus(
      "import { announceErasedTables } from './generations'\nannounceErasedTables(app.name, appTables)"
    ),
    expect: 'flag',
    why: 'the import-resolved derivation stopped placing the wrapper an account erasure calls, so every purge writer reads as unannounced (or, renamed, the gate reads a rename as a regression)',
  },
  {
    name: 'the wrapper imported under another name',
    input: erasureCorpus(
      "import { announceErasedTables as announce } from './generations'\nannounce(app.name, t)"
    ),
    expect: 'flag',
    why: 'the derivation matched the exported NAME instead of the local binding it was imported as',
  },
  {
    name: 'a sibling export that moves nothing',
    input: erasureCorpus(
      "import { erasedTableCount } from './generations'\nerasedTableCount(appTables)"
    ),
    expect: 'silent',
    why: 'the derivation credits every import from a module that bumps, so any caller of it reads as covered',
  },
  {
    name: 'the wrapper imported but never called',
    input: erasureCorpus(
      "import { announceErasedTables } from './generations'\nexport const k = announceErasedTables"
    ),
    expect: 'silent',
    why: 'an import is not a call; crediting it covers a writer that never moves the generation',
  },
]

const BLIND_SPOT_CANARIES: readonly Canary<string>[] = [
  {
    name: 'a delete through a reference held in a variable',
    input: 'sql`DELETE FROM ${ref} WHERE ${where}`',
    expect: 'flag',
    why: 'the variable-target measure stopped matching, so an unclassified write reads as no write at all',
  },
  {
    name: 'a select from a variable',
    input: 'sql`SELECT * FROM ${ref}`',
    expect: 'silent',
    why: 'a read moves nothing; counting it would bury the writes',
  },
]

/** An update that leaves before reporting when only a record's links changed. */
const LINKS_ONLY_UPDATE = (afterCommit: string): string =>
  [
    'export const updateRecord = (db, tableName, recordId) =>',
    '  Effect.gen(function* () {',
    '    const outcome = yield* tryTransactionWithOutbox({',
    '      database: db,',
    '      transaction: (tx) => runUpdate(tx),',
    '      changesOf: (written) => changes(tableName, recordId, written),',
    '      catch: wrap,',
    '    })',
    afterCommit,
    '    return outcome.updatedRecord',
    '  })',
  ].join('\n')

const PATH_CANARIES: readonly Canary<string>[] = [
  {
    name: 'a return between the commit and the report',
    input: LINKS_ONLY_UPDATE(
      '    if (outcome.rowWritten === false) return outcome.updatedRecord\n    yield* reportCommittedRows(changes(tableName, recordId, outcome))'
    ),
    expect: 'flag',
    why: 'the shape of the links-only update that announced nothing is read as clean, so a file counted as announcing may again hold a road that does not',
  },
  {
    name: 'the report first, the return after',
    input: LINKS_ONLY_UPDATE(
      '    yield* reportCommittedRows(changes(tableName, recordId, outcome))\n    if (outcome.rowWritten === false) return outcome.updatedRecord'
    ),
    expect: 'silent',
    why: 'a return after the report leaves nothing unannounced; flagging it buries the real early returns',
  },
]

/** The census's own predicates, as it runs them. */
interface CoverageClassifiers {
  readonly writesUserTable: (code: string) => boolean
  readonly publishesRecordChange: (code: string) => boolean
  readonly bumpsGeneration: (code: string) => boolean
  readonly writesVariableTarget: (code: string) => boolean
  readonly generationMovers: typeof generationMovers
  readonly scanPaths: typeof scanPaths
}

/** Push every canary through the census's predicates; throws on the first verdict that flipped. */
export const runCoverageCanaries = (check: string, classify: CoverageClassifiers): void => {
  runCanaries(check, CANARIES, classify.writesUserTable)
  runCanaries(check, PUBLISHER_CANARIES, classify.publishesRecordChange)
  runCanaries(check, BUMP_CANARIES, classify.bumpsGeneration)
  runCanaries(check, BLIND_SPOT_CANARIES, classify.writesVariableTarget)
  runCanaries(check, DERIVED_BUMP_CANARIES, (corpus) =>
    classify
      .generationMovers(corpus, (path) => path === GENERATIONS_MODULE)
      .throughImport.has(ERASURE_MODULE)
  )
  runCanaries(check, PATH_CANARIES, (code) =>
    classify
      .scanPaths('canary.ts', code)
      .findings.some((found) => found.rule === 'return-before-report')
  )
}

/** The canary count, for the census line. */
export const coverageCanaryCensus = (): string =>
  canaryCensus<unknown>([
    ...CANARIES,
    ...PUBLISHER_CANARIES,
    ...BUMP_CANARIES,
    ...BLIND_SPOT_CANARIES,
    ...DERIVED_BUMP_CANARIES,
    ...PATH_CANARIES,
  ])
