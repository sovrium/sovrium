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
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  announces,
  censusOf,
  codeOnly,
  COMPOSITION_ROOT_DIR,
  dynamicImportSpecifiers,
  ENFORCING,
  enforcingFindings,
  GENERATION_WRAPPER_MODULES,
  importSpecifiers,
  PUBLISH_TRANSPORTS,
  publishesRecordChange,
  registersWriteRoute,
  runChangeFeedWriteCoverage,
  VARIABLE_TARGET_REVIEWED,
  WRITER_EXCEPTIONS,
  writesUserTable,
  writesVariableTarget,
} from './check-change-feed-write-coverage'
import {
  bumpingExports,
  bumpsGeneration,
  exportedDeclarations,
  namedImports,
} from './check-change-feed-write-coverage-movers'

const at = (relative: string): string => join(REPO_ROOT, relative)
const rel = (path: string): string => path.replace(`${REPO_ROOT}/`, '')
const writer = (body = '') => `sql\`DELETE FROM \${tableIdentifier(t)}\`\n${body}`
const generationsCode = (name: string) =>
  [
    'export const announceNames = (app, names) => { bumpWriteGenerations(app, names) }',
    `export const ${name} = (app, tables) => announceNames(app, tables.map((t) => t.name))`,
    'export const countTables = (tables) => tables.length',
  ].join('\n')

describe('the classifiers', () => {
  test('a run-time user-table identifier in a write is a user-table write', () => {
    expect(writesUserTable('sql`INSERT INTO ${tableIdentifier(name)} (a) VALUES (1)`')).toBe(true)
    expect(writesUserTable('sql`DELETE FROM ${sql.identifier(table)} WHERE x`')).toBe(true)
  })

  test("a call of a link-table writer is a write of the record's table; its declaration is not", () => {
    expect(writesUserTable('await writeManyToManyLinksInTransaction(on, { sourceTable })')).toBe(
      true
    )
    expect(writesUserTable('removeManyToManyLinksInTransaction(on, target).then(done)')).toBe(true)
    expect(
      writesUserTable('export const writeManyToManyLinksInTransaction = (on, target) => run(on)')
    ).toBe(false)
  })

  test('a module that only writes links is unannounced until something announces for it', () => {
    const linker = at('src/x/link-only.ts')
    const census = censusOf(
      new Map([[linker, 'export const link = (on, t) => writeManyToManyLinksInTransaction(on, t)']])
    )
    expect(Object.fromEntries(census.writers)).toEqual({ [linker]: 'unannounced' })
  })

  test('a system table, a quoted name, or a read is not', () => {
    expect(writesUserTable('sql`DELETE FROM ${dialect.sql.systemTableRef("runs")}`')).toBe(false)
    expect(writesUserTable("sql`DELETE FROM ${sql.identifier('session')}`")).toBe(false)
    expect(writesUserTable('sql`SELECT * FROM ${tableIdentifier(name)}`')).toBe(false)
  })

  test('a documented example in a comment is not code', () => {
    const text =
      '// DELETE FROM ${tableIdentifier(x)}\n/* UPDATE ${sql.identifier(t)} */\nconst a = 1'
    expect(writesUserTable(codeOnly(text))).toBe(false)
  })

  test('announcing calls and write routes are recognised', () => {
    expect(announces('yield* reportCommittedRows(committed)')).toBe(true)
    expect(announces('const reportCommittedRows = 1')).toBe(false)
    expect(announces('flatMap((written) => announceColourWrites(app, written, alone))')).toBe(true)
    expect(announces('export const announceColourWrites = (app) => app')).toBe(false)
    expect(registersWriteRoute("app.post('/api/x', handler)")).toBe(true)
    expect(registersWriteRoute("app.get('/api/x', handler)")).toBe(false)
  })

  test('import specifiers include re-exports; literal import() calls are read apart', () => {
    const code = "import { a } from './a'\nexport { b } from '@/b'\nawait import('./c')"
    expect(importSpecifiers(code)).toEqual(['./a', '@/b'])
    expect(dynamicImportSpecifiers(code)).toEqual(['./c'])
  })

  test('a write to a target interpolated by variable is measured; a read is not', () => {
    expect(writesVariableTarget('sql`DELETE FROM ${ref} WHERE x`')).toBe(true)
    expect(writesVariableTarget('sql`UPDATE ${table.name} SET a = 1`')).toBe(true)
    expect(writesVariableTarget('sql`SELECT * FROM ${ref}`')).toBe(false)
  })
})

describe('censusOf', () => {
  const announcer = at('src/x/announcer.ts')
  const helper = at('src/x/helper.ts')
  const loose = at('src/x/loose.ts')
  const route = at('src/presentation/api/x/routes.ts')
  const modules = new Map([
    [announcer, "import { h } from './helper'\nyield* reportCommittedRows(rows)"],
    [helper, 'sql`UPDATE ${tableIdentifier(t)} SET a = 1`'],
    [loose, 'sql`DELETE FROM ${tableIdentifier(t)}`'],
    [route, "import { l } from '../../../x/loose'\napp.delete('/api/x', h)"],
  ])

  test('a writer reached by an announcing module is behind it; one reached by none is unannounced', () => {
    const census = censusOf(modules)
    expect(census.writers.get(helper)).toBe('behind-covering-module')
    expect(census.writers.get(loose)).toBe('unannounced')
    expect(census.writers.has(announcer)).toBe(false)
  })

  test('a write route reaching an unannounced writer is named with it', () => {
    const census = censusOf(modules)
    expect(census.writeRoutes).toBe(1)
    expect(census.routesReachingUnannounced.get(route)).toEqual([loose])
  })

  test('a cover does not cross a composition root; a route reach does', () => {
    const layer = at(`${COMPOSITION_ROOT_DIR}x-layer.ts`)
    const census = censusOf(
      new Map([
        [
          announcer,
          "import { L } from '../infrastructure/layers/x-layer'\nyield* reportCommittedRows(rows)",
        ],
        [layer, "import { l } from '../../x/loose'"],
        [loose, 'sql`DELETE FROM ${tableIdentifier(t)}`'],
        [
          route,
          "import { L } from '../../../infrastructure/layers/x-layer'\napp.delete('/api/x', h)",
        ],
      ])
    )
    expect(census.writers.get(loose)).toBe('unannounced')
    expect(census.routesReachingUnannounced.get(route)).toEqual([loose])
  })
})

describe('writers that move the generation, and the exception map', () => {
  const purge = at('src/x/purge.ts')
  const purgePart = at('src/x/purge-part.ts')
  const undo = at('src/x/undo.ts')
  const undoCaller = at('src/app/undo-run.ts')
  const remote = at('src/cli/remote.ts')

  const generations = at('src/x/purge-generations.ts')
  const erasure = (name: string) =>
    new Map([
      [generations, generationsCode(name)],
      [
        purge,
        `import { p } from './purge-part'\nimport { ${name} } from './purge-generations'\n${name}(app.name, ts)`,
      ],
      [purgePart, writer()],
    ])
  const wrapperModules = { [rel(generations)]: 'the erasure announcement' }

  test('a writer reached by a module calling a listed wrapper is covered, whatever its name', () => {
    for (const name of ['moveErasedTableGenerations', 'announceErasedTables']) {
      const census = censusOf(erasure(name), { exceptions: {}, reviewed: {}, wrapperModules })
      expect(census.writers.get(purgePart)).toBe('behind-covering-module')
      expect([...census.movingThroughImport]).toEqual([purge])
      expect(census.staleRows).toEqual([])
    }
  })

  test('the wrapper module list is the anchor: unlisted, the same call covers nothing', () => {
    const census = censusOf(erasure('announceErasedTables'), {
      exceptions: {},
      reviewed: {},
      wrapperModules: {},
    })
    expect(census.writers.get(purgePart)).toBe('unannounced')
  })

  test('a wrapper row whose module is gone or moves nothing is stale', () => {
    const census = censusOf(
      new Map([[generations, 'export const countTables = (t) => t.length']]),
      {
        exceptions: {},
        reviewed: {},
        wrapperModules: { ...wrapperModules, 'src/x/gone.ts': 'r' },
      }
    )
    expect(census.staleRows).toEqual([
      'src/x/purge-generations.ts: exports no function moving the generation (GENERATION_WRAPPER_MODULES)',
      'src/x/gone.ts: no such module (GENERATION_WRAPPER_MODULES)',
    ])
  })

  test('the wrappers are the exports that bump, directly or through a sibling, never the rest', () => {
    const wrappers = bumpingExports(new Map([[generations, generationsCode('announceTables')]]))
    expect([...(wrappers.get(generations) ?? [])].toSorted()).toEqual([
      'announceNames',
      'announceTables',
    ])
  })

  test('named imports keep the local binding and drop type-only imports', () => {
    const code =
      "import { a, b as c, type T } from './x'\nimport type { U } from './y'\nimport d from './z'"
    expect(namedImports(code)).toEqual([
      { imported: 'a', local: 'a', specifier: './x' },
      { imported: 'b', local: 'c', specifier: './x' },
    ])
    expect([
      ...exportedDeclarations('export const a = 1\nexport async function b() {}').keys(),
    ]).toEqual(['a', 'b'])
  })

  test('a row covered by its caller holds only while the caller announces', () => {
    const exceptions = {
      [rel(undo)]: { coveredBy: rel(undoCaller), reason: 'across a port' },
      [rel(remote)]: { reason: 'another process' },
    }
    const corpus = (callerCode: string) =>
      new Map([
        [undo, writer()],
        [undoCaller, callerCode],
        [remote, writer()],
      ])
    const announcing = censusOf(corpus('yield* announceRecordWrites(app)(x)'), {
      exceptions,
      reviewed: {},
    })
    expect(announcing.writers.get(undo)).toBe('covered-by-caller')
    expect(announcing.writers.get(remote)).toBe('exempt')
    const silent = censusOf(corpus('yield* x'), { exceptions, reviewed: {} })
    expect(silent.writers.get(undo)).toBe('unannounced')
    expect(enforcingFindings(silent, rel)).toEqual(['unannounced writer src/x/undo.ts'])
  })

  test('a row whose file is gone, writes nothing or covers itself is stale', () => {
    const census = censusOf(new Map([[undo, writer('reportCommittedRows(rows)')]]), {
      exceptions: {
        [rel(undo)]: { reason: 'r' },
        'src/x/gone.ts': { reason: 'r' },
      },
      reviewed: { 'src/x/gone.ts': 'system' },
      wrapperModules: {},
    })
    expect(census.staleRows).toEqual([
      'src/x/undo.ts: covered on its own (announced)',
      'src/x/gone.ts: no such module',
      'src/x/gone.ts: holds no write to a variable target',
    ])
  })

  test('an unreviewed variable target is a finding once enforcing', () => {
    const census = censusOf(new Map([[undo, 'sql`DELETE FROM ${ref}`']]), {
      exceptions: {},
      reviewed: {},
    })
    expect(enforcingFindings(census, rel)).toEqual([
      'unreviewed variable write target src/x/undo.ts',
    ])
  })

  test('no row is covered by the module that defines the announcement: it announces for any caller', () => {
    const definition = 'src/application/use-cases/tables/record-change-announcement.ts'
    expect(existsSync(at(definition))).toBe(true)
    expect(Object.values(WRITER_EXCEPTIONS).map((row) => row.coveredBy)).not.toContain(definition)
  })

  test('every row of the three maps names a file that exists', () => {
    const files = [
      ...Object.keys(WRITER_EXCEPTIONS),
      ...Object.values(WRITER_EXCEPTIONS).flatMap((row) => row.coveredBy ?? []),
      ...Object.keys(VARIABLE_TARGET_REVIEWED),
      ...Object.keys(GENERATION_WRAPPER_MODULES),
    ]
    expect(files.filter((file) => !existsSync(at(file)))).toEqual([])
  })
})

describe('record-change publishers and the write generation', () => {
  test('a publisher is a publishing call or a record feed announcement, never a comment feed', () => {
    expect(publishesRecordChange('publishRecordChanges({ appId, changes })')).toBe(true)
    expect(publishesRecordChange('yield* RecordChangeFeed\nfeed.announce(x)')).toBe(true)
    expect(publishesRecordChange('yield* CommentChangeFeed\nfeed.announce(x)')).toBe(false)
  })

  test('a bump is the plain call or the service, never another bump', () => {
    expect(bumpsGeneration('bumpWriteGenerations(app, [t])')).toBe(true)
    expect(bumpsGeneration('(yield* WriteGenerations).bump(app, ts)')).toBe(true)
    // A wrapper's NAME is not a primitive: wrappers are resolved by import.
    expect(bumpsGeneration('announceErasedTables(app.name, tables)')).toBe(false)
    expect(bumpsGeneration('counter.bump()')).toBe(false)
  })

  test('a publisher that does not bump is named; a transport is not a publisher', () => {
    const writeBack = at('src/x/write-back.ts')
    const announcer = at('src/x/announce.ts')
    const transport = at(Object.keys(PUBLISH_TRANSPORTS)[0] ?? '')
    const census = censusOf(
      new Map([
        [writeBack, 'publishRecordChange({ appId, tableName })'],
        [
          announcer,
          'yield* RecordChangeFeed\n(yield* WriteGenerations).bump(a, t)\nfeed.announce(x)',
        ],
        [transport, 'export const publishRecordChange = (i) => publishRecordChanges(i)'],
      ])
    )
    expect(Object.fromEntries(census.publishers)).toEqual({
      [writeBack]: 'no-bump',
      [announcer]: 'bumps',
    })
  })

  test('each transport names a file that exists', () => {
    expect(Object.keys(PUBLISH_TRANSPORTS).filter((file) => !existsSync(at(file)))).toEqual([])
  })
})

describe('the real tree', () => {
  test(
    'the census runs ENFORCING, passes and names what it counted',
    () => {
      expect(ENFORCING).toBe(true)
      const outcome = runChangeFeedWriteCoverage()
      expect(outcome.ok).toBe(true)
      expect(outcome.report).toContain('(enforcing): 0 user-table writer(s)')
      expect(outcome.report).toContain('user-table writer(s) outside the announcing scope')
      expect(outcome.report).toMatch(/record-change publisher\(s\), \d+ not bumping/)
      expect(outcome.report).toMatch(
        /\d+ outbox transaction call\(s\), 0 unreviewed path finding\(s\)/
      )
      expect(outcome.report).not.toContain('UNREVIEWED')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
