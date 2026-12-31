/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CANARIES,
  evaluate,
  findingsOf,
  loadCorpus,
  measure,
  READ_SOURCES,
  relationsOf,
  runSqlReadShape,
  type Relations,
} from './check-sql-read-shape'
import {
  compileDayWindow,
  dayWindowCanaryInputs,
  dayWindowQueryOf,
} from './check-sql-read-shape-day-window'
import { duplicateJoins, scanSql } from './check-sql-read-shape-scan'
import {
  GROUPED_CANARIES,
  groupedReadFindings,
  listWindowKeepsTheView,
  probeGuards,
} from './check-sql-read-shape-window'

const relations: Relations = {
  views: new Set(['projects']),
  stored: new Set(['projects_base', 'notes_base', 'labels', 'notes_labels']),
}

const kinds = (sql: string) => scanSql(sql).oddities.map((o) => o.kind)

describe('scanSql', () => {
  test('reads relations at every depth, and CTE names apart', () => {
    const scanned = scanSql(
      'CREATE VIEW notes AS WITH computed AS (SELECT (SELECT p.name FROM projects_base AS p ' +
        'WHERE p.id = base.project) FROM notes_base AS base), computed_1 AS (SELECT * FROM computed) ' +
        'SELECT * FROM computed_1'
    )
    expect(scanned.reads.map((r) => r.name)).toEqual([
      'projects_base',
      'notes_base',
      'computed',
      'computed_1',
    ])
    expect([...scanned.ctes]).toEqual(['computed', 'computed_1'])
    expect(scanned.oddities).toEqual([])
  })

  test('a join is identified by its relationship, quotes folded, in either order', () => {
    const scanned = scanSql(
      'SELECT 1 FROM notes_base AS base LEFT JOIN projects_base AS a ON a.id = base."project" ' +
        'LEFT JOIN projects_base AS b ON base.project = b.id AND b.deleted_at IS NULL'
    )
    expect(scanned.joins).toEqual([
      { relation: 'projects_base', alias: 'a', parent: 'base', key: 'project' },
      { relation: 'projects_base', alias: 'b', parent: 'base', key: 'project' },
    ])
    expect(duplicateJoins(scanned.joins)).toEqual(['base.project'])
  })

  test('a quoted identifier keeps its case: "Project" and project are two keys', () => {
    const scanned = scanSql(
      'SELECT 1 FROM n AS base LEFT JOIN p AS a ON a.id = base."Project" LEFT JOIN p AS b ON b.id = base.project'
    )
    expect(duplicateJoins(scanned.joins)).toEqual([])
  })

  test('FROM as a function argument, in a literal, a comment or DISTINCT FROM is no read', () => {
    const scanned = scanSql(
      "SELECT EXTRACT(EPOCH FROM projects), SUBSTRING(x FROM 2), 'it''s FROM projects', " +
        'a IS NOT DISTINCT FROM b /* FROM projects */ FROM notes_base AS base'
    )
    expect(scanned.reads.map((r) => r.name)).toEqual(['notes_base'])
    expect(scanned.argumentFroms).toBe(3)
  })

  test('a table-valued function and a derived table are not relations', () => {
    const scanned = scanSql(
      'SELECT 1 FROM json_each(base.tags) AS t JOIN (SELECT id FROM labels) AS l ON l.id = t.value'
    )
    expect(scanned.reads.map((r) => r.name)).toEqual(['labels'])
  })

  test('shapes it does not place are oddities, never silent', () => {
    expect(kinds('SELECT 1 FROM public.projects_base')).toEqual(['schema-qualified relation'])
    expect(kinds('SELECT 1 FROM a AS x, b AS y')).toEqual(['comma join'])
    expect(kinds('SELECT 1 FROM a CROSS JOIN b')).toEqual(['join without a key equality'])
    expect(kinds('SELECT 1 FROM a JOIN b ON b.x > a.y')).toEqual(['join without a key equality'])
    expect(kinds('SELECT (1 FROM a')).toEqual(['unbalanced parentheses'])
  })
})

describe('findingsOf', () => {
  test('a view read is a finding unless a named fallback reads it', () => {
    const sql = 'SELECT 1 FROM notes_base AS base LEFT JOIN projects AS p ON p.id = base.project'
    expect(findingsOf({ sql, fallbacks: [] }, relations)).toHaveLength(1)
    expect(
      findingsOf({ sql, fallbacks: [{ table: 'notes', field: 'x', reads: 'projects' }] }, relations)
    ).toEqual([])
  })

  test('a relation of no table of the app is a finding', () => {
    expect(findingsOf({ sql: 'SELECT 1 FROM elsewhere', fallbacks: [] }, relations)).toEqual([
      'names `elsewhere`, a relation of no table of its app',
    ])
  })

  test('every canary carries a reason', () => {
    expect(CANARIES.every((canary) => canary.why.length > 20)).toBe(true)
  })
})

describe('evaluate', () => {
  const read = {
    source: 'table-view',
    app: 'fixture:x',
    label: 'view notes',
    sql: '',
    findings: [],
    relationsRead: ['projects'],
    fallbacks: [{ table: 'notes', field: 'f', reads: 'projects' }],
  }
  const both = [
    { ...read, dialect: 'sqlite' as const },
    { ...read, dialect: 'postgres' as const },
  ]
  const row = { key: 'table-view fixture:x notes.f -> projects', reason: 'a decided fallback' }

  test('a listed fallback holds', () => {
    expect(evaluate(both, [row]).ok).toBe(true)
  })

  test('a fallback with no row fails, and a row with no fallback fails', () => {
    expect(evaluate(both, []).report).toContain('new fallback')
    expect(evaluate([], [row]).report).toContain('stale row')
  })

  test('two dialects that read differently fail (SC6.3)', () => {
    const report = evaluate(
      [
        { ...read, dialect: 'sqlite' },
        { ...read, dialect: 'postgres', relationsRead: [] },
      ],
      [row]
    )
    expect(report.report).toContain('reads differ between sqlite and postgres')
  })
})

describe('the corpus', () => {
  test('compiles on both dialects, through every source', async () => {
    const measured = await measure(await loadCorpus())
    expect(READ_SOURCES.length).toBeGreaterThan(0)
    expect(measured.filter((m) => m.dialect === 'sqlite').length).toBe(
      measured.filter((m) => m.dialect === 'postgres').length
    )
    expect(measured.some((m) => m.app.startsWith('template:'))).toBe(true)
    expect(measured.some((m) => m.app === 'fixture:roads')).toBe(true)
  })

  test('the repository holds the read shape', async () => {
    const outcome = await runSqlReadShape()
    expect(outcome.report).toBe('')
    expect(outcome.ok).toBe(true)
  })
})

describe('the list reads on stored rows', () => {
  test('a rollup is one grouped join; a per-row subquery or a second grouping is a finding', () => {
    for (const canary of GROUPED_CANARIES) {
      expect(groupedReadFindings('hours', canary.input).length > 0).toBe(canary.expect === 'flag')
    }
  })

  test('the window, the total and the aggregate relation are sources, on both dialects', async () => {
    const measured = await measure(await loadCorpus())
    for (const source of ['list-window', 'list-total', 'aggregate-relation']) {
      const sqlite = measured.filter((m) => m.source === source && m.dialect === 'sqlite')
      expect(sqlite.length).toBeGreaterThan(0)
      expect(measured.filter((m) => m.source === source && m.dialect === 'postgres').length).toBe(
        sqlite.length
      )
    }
    // The fixture's formula over rollups keeps a window that names it on the view.
    const window = measured.find(
      (m) =>
        m.source === 'list-window' && m.app === 'fixture:roads' && m.label === 'window projects'
    )
    expect(window?.fallbacks.map((f) => f.field)).toEqual(['hours_left'])
    expect(window?.sql).not.toMatch(/\bFROM projects\b/)
  })

  test('the guards of list-window.ts are probed, each keeping its read on the view', async () => {
    const roads = (await loadCorpus()).find((app) => app.name === 'fixture:roads')
    expect(roads).toBeDefined()
    expect(probeGuards(roads!).map((p) => [p.name, p.keepsTheView])).toEqual([
      ['masked lookup', true],
      ['word search', true],
      ['composite key', true],
    ])
  })

  test('the probes can fail: the same page, unguarded or keyed by id alone, reads the stored rows', async () => {
    const corpus = await loadCorpus()
    const roads = corpus.find((app) => app.name === 'fixture:roads')!
    expect(listWindowKeepsTheView(roads, 'companies')).toBe(false)
    const idAlone = { type: 'composite', fields: ['id'] } as const
    expect(listWindowKeepsTheView(roads, 'companies', { primaryKey: idAlone })).toBe(false)
    const twoColumns = { type: 'composite', fields: ['id', 'name'] } as const
    expect(listWindowKeepsTheView(roads, 'companies', { primaryKey: twoColumns })).toBe(true)
    // Probed on a table that keeps the view unguarded, every probe would read true: it throws.
    const composite = corpus.find((app) => app.name === 'fixture:composite-key')!
    expect(() => probeGuards(composite)).toThrow(/vacuous/)
  })

  test('a figure over a table keyed on several columns reads its stored rows, held by the rules', async () => {
    const measured = await measure(await loadCorpus())
    for (const dialect of ['sqlite', 'postgres'] as const) {
      const reads = measured.filter(
        (m) =>
          m.source === 'aggregate-relation' &&
          m.app === 'fixture:composite-key' &&
          m.dialect === dialect
      )
      expect(reads.map((m) => m.label).toSorted()).toEqual([
        'aggregate bookings.owner_count',
        'aggregate bookings.owner_region',
      ])
      for (const read of reads) {
        expect(read.sql).not.toMatch(/\bFROM bookings\b/)
        expect(read.sql).toMatch(/\bFROM bookings_base\b/)
      }
    }
  })
})

describe('the day window of a calendar', () => {
  test('a CTE with a column list is declared, and a join to it needs no key', () => {
    const scanned = scanSql(
      'WITH d (x, y) AS (VALUES (1, 2)), p AS (SELECT id FROM notes_base) ' +
        'SELECT 1 FROM p JOIN d ON p.a <= d.x'
    )
    expect([...scanned.ctes]).toEqual(['d', 'p'])
    expect(scanned.cteColumnLists).toBe(1)
    expect(scanned.cteJoins).toBe(1)
    expect(scanned.oddities).toEqual([])
    // A select list's call is no CTE, and a stored relation still needs its key.
    expect([...scanSql('SELECT a, count(*) AS (b) FROM notes_base').ctes]).toEqual([])
    expect(kinds('SELECT 1 FROM notes_base AS n JOIN labels AS l ON n.a <= l.b')).toEqual([
      'join without a key equality',
    ])
    // A CTE joined with no ON at all stays a shape the reader does not place.
    expect(kinds('WITH d (x) AS (VALUES (1)) SELECT 1 FROM notes_base CROSS JOIN d')).toEqual([
      'join without a key equality',
    ])
  })

  test('its own view is read once as the projection, never twice', () => {
    const once = 'SELECT * FROM projects WHERE id IN (SELECT id FROM projects_base)'
    const twice = 'SELECT * FROM projects WHERE id IN (SELECT id FROM projects)'
    expect(findingsOf({ sql: once, fallbacks: [], ownView: 'projects' }, relations)).toEqual([])
    expect(findingsOf({ sql: once, fallbacks: [] }, relations).length).toBe(1)
    expect(findingsOf({ sql: twice, fallbacks: [], ownView: 'projects' }, relations)).toEqual([
      'reads its own view `projects` 2 times, not once as its projection',
    ])
  })

  test('both statements compile for every table with a day field, pairing on the stored rows', async () => {
    const measured = await measure(await loadCorpus())
    for (const dialect of ['sqlite', 'postgres'] as const) {
      const reads = measured.filter((m) => m.source === 'day-window' && m.dialect === dialect)
      expect(reads.length).toBeGreaterThan(0)
      expect(reads.filter((m) => m.label.startsWith('day window ')).length).toBe(
        reads.filter((m) => m.label.startsWith('day counts ')).length
      )
      for (const read of reads) {
        const scanned = scanSql(read.sql)
        expect(scanned.cteColumnLists).toBe(1)
        expect(scanned.cteJoins).toBe(1)
        expect(read.findings).toEqual([])
      }
      // The counts read the pairs alone; a projection reads its view once.
      const projected = reads.filter((m) => m.ownView !== undefined)
      expect(projected.length).toBeGreaterThan(0)
      for (const read of projected) {
        expect(scanSql(read.sql).reads.filter((r) => r.name === read.ownView).length).toBe(1)
      }
    }
  })

  test('the canaries flag: a pairing on the view, and a projection undeclared', async () => {
    const inputs = await dayWindowCanaryInputs(await loadCorpus())
    expect(inputs.length).toBe(4)
    for (const input of inputs) {
      const declared = input.ownView === undefined ? {} : { ownView: input.ownView }
      expect(
        findingsOf({ sql: input.sql, fallbacks: [], ...declared }, relationsOf(input.app.tables))
          .length
      ).toBeGreaterThan(0)
    }
  })

  test('a failure of the engine read fails the compile, never an empty read', async () => {
    const corpus = await loadCorpus()
    const app = corpus.find((a) => a.tables.some((t) => dayWindowQueryOf(t, a.tables)))!
    const table = app.tables.find((t) => dayWindowQueryOf(t, app.tables) !== undefined)!
    // A filter whose operator the WHERE builder cannot compile is a failure, never an empty read.
    const query = {
      ...dayWindowQueryOf(table, app.tables)!,
      filter: { and: [{ field: 'id', operator: 'no-such-operator', value: 1 }] },
    }
    await expect(compileDayWindow(table, query, 'sqlite')).rejects.toBeDefined()
  })
})

describe('the grouped reads', () => {
  test('a declared debt allows its own view once, and a related view never', () => {
    const own = 'SELECT a, COUNT(*) FROM (SELECT * FROM projects) AS g GROUP BY a'
    const related =
      'SELECT a, COUNT(*) FROM (SELECT * FROM notes_base AS n JOIN projects AS p ON p.id = n.project) AS g GROUP BY a'
    expect(findingsOf({ sql: own, fallbacks: [], unmetOwnView: 'projects' }, relations)).toEqual([])
    expect(findingsOf({ sql: own, fallbacks: [] }, relations).length).toBe(1)
    expect(
      findingsOf({ sql: related, fallbacks: [], unmetOwnView: 'notes' }, relations).length
    ).toBe(1)
  })

  test('every grouping compiles one statement per depth, the same reads on both engines', async () => {
    const measured = await measure(await loadCorpus())
    const groups = (dialect: string) =>
      measured.filter((m) => m.source === 'crud-group' && m.dialect === dialect)
    expect(groups('sqlite').length).toBeGreaterThan(0)
    expect(groups('sqlite').map((m) => m.label)).toEqual(groups('postgres').map((m) => m.label))
    for (const read of measured.filter((m) => m.source === 'crud-group')) {
      expect(read.findings).toEqual([])
      expect(scanSql(read.sql).reads.length).toBeGreaterThan(0)
    }
    // While SC6.2 is unmet, a grouping over a table with a view reads that view, and says so.
    const debt = groups('sqlite').flatMap((m) =>
      m.unmetOwnView === undefined ? [] : [{ read: m, view: m.unmetOwnView }]
    )
    expect(debt.length).toBeGreaterThan(0)
    for (const { read, view } of debt) {
      expect(read.relationsRead).toContain(view)
    }
  })
})
