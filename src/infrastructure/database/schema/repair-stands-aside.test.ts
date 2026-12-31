/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A start with nothing edited, on a table that needs a correction and holds a
 * column no field stores: the start goes on, the table is as it was, and the
 * plan says which column stands in the way. Each start is the real schema
 * initializer against a real SQLite file, and the plan is `--dry-run`'s.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { runMigrations } from '../drizzle/migrate'
import { openSqliteDdlDatabase, runSqliteSchemaTransaction } from '../sql/dialect-ddl'
import { buildTablePrimaryKeyTypesMap } from '../table-operations'
import { repairTable } from '../table-operations/rebuild-table'
import { planConfigTableChanges } from './schema-dry-run'
import { initializeSchema } from './schema-initializer'
import type { App } from '@/domain/models/app'

const CLIENTS = {
  id: 1,
  name: 'clients',
  fields: [{ id: 1, name: 'comment', type: 'single-line-text' }],
}
const TITLE = { id: 1, name: 'title', type: 'single-line-text' }
/** Its default resolves to a date clause the engine corrects on a live column. */
const ISSUED = { id: 2, name: 'issued', type: 'date', default: 'today' }
const CLIENT = { id: 3, name: 'client', type: 'relationship', relatedTable: 'clients' }
const NOTE = {
  id: 4,
  name: 'note',
  type: 'lookup',
  relationshipField: 'client',
  relatedField: 'comment',
}

/** View-backed: `note` is worked out by the view, over `invoices_base`. */
const INVOICES = { id: 2, name: 'invoices', fields: [TITLE, ISSUED, CLIENT, NOTE] }
/** No view: its rows are in `tasks`. */
const TASKS = { id: 3, name: 'tasks', fields: [TITLE, ISSUED] }

const appOf = (...tables: readonly object[]) =>
  ({ name: 'billing', tables: [CLIENTS, ...tables] }) as unknown as App

let dir: string
let path: string
let priorUrl: string | undefined

beforeEach(async () => {
  priorUrl = process.env.DATABASE_URL
  dir = mkdtempSync(join(tmpdir(), 'sovrium-repair-aside-'))
  path = join(dir, 'app.db')
  process.env.DATABASE_URL = `file:${path}`
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
})

afterEach(() => {
  if (priorUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = priorUrl
  rmSync(dir, { recursive: true, force: true })
})

const start = (app: App): Promise<string> =>
  Effect.runPromise(
    initializeSchema(app).pipe(
      Effect.match({ onFailure: (error) => error.message, onSuccess: () => 'started' })
    )
  )

const planOf = async (app: App, table: string) => {
  const changes = await Effect.runPromise(planConfigTableChanges(app, { dialect: 'sqlite', path }))
  const [change] = changes.filter((each) => each.table === table && each.kind !== 'view')
  if (change === undefined) throw new Error(`no plan for ${table}`)
  return change
}

const onDatabase = <A>(use: (db: Database) => A): A => {
  const db = new Database(path)
  try {
    return use(db)
  } finally {
    db.close()
  }
}

const rowsOf = (relation: string) =>
  onDatabase((db) => db.query(`SELECT * FROM ${relation}`).all() as Record<string, unknown>[])

const definitionOf = (relation: string): string =>
  onDatabase(
    (db) =>
      (db.query('SELECT sql FROM sqlite_master WHERE name = ?').get(relation) as { sql: string })
        .sql
  )

/**
 * The table as an earlier version left it: its date default written as the
 * literal word, and `extra`, a column its definition does not declare.
 */
const leaveAsOlderVersion = (relation: string, extra: string, value: string | null) =>
  onDatabase((db) => {
    db.run('PRAGMA legacy_alter_table = ON')
    const { sql } = db.query('SELECT sql FROM sqlite_master WHERE name = ?').get(relation) as {
      sql: string
    }
    const older = sql.replace(
      /(issued\s+TEXT\s+)DEFAULT\s+(?:\((?:[^()]|\([^()]*\))*\)|[^\s,]+)/i,
      "$1DEFAULT 'today'"
    )
    if (older === sql) throw new Error(`no date default to age in: ${sql}`)
    db.run(`ALTER TABLE ${relation} RENAME TO aged`)
    db.run(older)
    db.run(`INSERT INTO ${relation} SELECT * FROM aged`)
    db.run('DROP TABLE aged')
    db.run(`ALTER TABLE ${relation} ADD COLUMN ${extra} TEXT`)
    db.query(`UPDATE ${relation} SET ${extra} = ?`).run(value)
  })

const historyRows = (): number =>
  onDatabase(
    (db) =>
      (db.query('SELECT COUNT(*) AS n FROM system_migration_history').get() as { n: number }).n
  )

const seed = async (app: App, relation: string) => {
  expect(await start(app)).toBe('started')
  onDatabase((db) => db.run(`INSERT INTO ${relation} (title) VALUES ('First')`))
}

const CASES = [
  {
    what: 'a column under a field already worked out',
    ...{ table: 'invoices', relation: 'invoices_base', column: 'note', config: INVOICES },
  },
  {
    what: 'a column added by hand that no field claims',
    ...{ table: 'tasks', relation: 'tasks', column: 'legacy', config: TASKS },
  },
] as const

describe('a correction nobody asked for', () => {
  test.each(CASES)('stands aside for $what', async ({ table, relation, column, config }) => {
    await seed(appOf(config), relation)
    leaveAsOlderVersion(relation, column, 'by hand')
    const before = { rows: rowsOf(relation), definition: definitionOf(relation) }
    const recorded = historyRows()

    const plan = await planOf(appOf(config), table)
    expect(plan.kind).toBe('unchanged')
    expect(plan.refusals).toEqual([])
    expect(plan.warnings).toHaveLength(1)
    expect(plan.warnings?.[0]).toContain(`'${table}'`)
    expect(plan.warnings?.[0]).toContain(`\`${column}\``)
    expect(plan.warnings?.[0]).toContain('Until then the correction is not made')
    expect(plan.warnings?.[0]).toContain('allowDestructive: true')
    expect(plan.warnings?.[0]).toContain('declare a stored field named after the column')

    // Twice: the next start must not refuse the column either.
    expect(await start(appOf(config))).toBe('started')
    expect(await start(appOf(config))).toBe('started')
    expect({ rows: rowsOf(relation), definition: definitionOf(relation) }).toEqual(before)
    // Nothing was migrated, so the history says nothing.
    expect(historyRows()).toBe(recorded)
  })

  test('an edit of the table beside one that stands aside is recorded', async () => {
    await seed(appOf(TASKS), 'tasks')
    leaveAsOlderVersion('tasks', 'legacy', 'by hand')
    const recorded = historyRows()
    const phone = { id: 2, name: 'phone', type: 'single-line-text' }
    const clients = { ...CLIENTS, fields: [...CLIENTS.fields, phone] }
    const app = { name: 'billing', tables: [clients, TASKS] } as unknown as App
    expect(await start(app)).toBe('started')
    expect(historyRows()).toBe(recorded + 1)
    expect(await start(app)).toBe('started')
    expect(historyRows()).toBe(recorded + 1)
  })

  test.each([
    [
      'tasks',
      'legacy',
      { ...TASKS, fields: [...TASKS.fields, { ...TITLE, id: 9, name: 'legacy' }] },
    ],
    [
      'invoices',
      'note',
      { ...INVOICES, fields: [TITLE, ISSUED, CLIENT, { ...TITLE, id: 9, name: 'note' }] },
    ],
  ])(
    'runs once %s declares a stored field named %s, whose values are kept',
    async (table, column, declared) => {
      const config = table === 'tasks' ? TASKS : INVOICES
      const relation = table === 'tasks' ? 'tasks' : 'invoices_base'
      await seed(appOf(config), relation)
      leaveAsOlderVersion(relation, column, 'by hand')
      expect(await start(appOf(declared))).toBe('started')
      expect(definitionOf(table)).not.toContain("'today'")
      expect(rowsOf(table)[0]).toMatchObject({ title: 'First', [column]: 'by hand' })
    }
  )

  test.each(CASES)(
    'runs once the table allows it, for $what',
    async ({ table, relation, column, config }) => {
      await seed(appOf(config), relation)
      leaveAsOlderVersion(relation, column, 'by hand')
      const allowed = appOf({ ...config, allowDestructive: true })
      expect((await planOf(allowed, table)).kind).toBe('recreate')
      expect(await start(allowed)).toBe('started')
      expect(definitionOf(relation)).not.toContain("'today'")
      expect(rowsOf(relation)).toHaveLength(1)
      expect(Object.keys(rowsOf(relation)[0] ?? {})).not.toContain(column)
    }
  )

  test.each(CASES)(
    'runs when no record fills it, for $what',
    async ({ relation, column, config }) => {
      await seed(appOf(config), relation)
      leaveAsOlderVersion(relation, column, null)
      expect(await start(appOf(config))).toBe('started')
      expect(definitionOf(relation)).not.toContain("'today'")
      expect(Object.keys(rowsOf(relation)[0] ?? {})).not.toContain(column)
    }
  )
})

/** Another date default: SQLite sets one only by rebuilding the table. */
const edited = (extra: object = {}) =>
  appOf({
    ...INVOICES,
    ...extra,
    fields: [TITLE, { ...ISSUED, default: '2026-01-01' }, CLIENT, { ...NOTE }],
  })

describe('an edit that rebuilds a table holding a column under a worked-out field', () => {
  test('is refused with its own sentence, by the plan as by the start', async () => {
    await seed(appOf(INVOICES), 'invoices_base')
    leaveAsOlderVersion('invoices_base', 'note', 'by hand')
    const before = rowsOf('invoices_base')
    const refusal =
      /'invoices': this edit rebuilds the table, and its column `note` holds values from before the field was worked out.*allowDestructive: true/
    const [planned] = (await planOf(edited(), 'invoices')).refusals
    expect(planned).toMatch(refusal)
    expect(await start(edited())).toMatch(refusal)
    expect(rowsOf('invoices_base')).toEqual(before)
  })

  test('goes through once the table allows it', async () => {
    await seed(appOf(INVOICES), 'invoices_base')
    leaveAsOlderVersion('invoices_base', 'note', 'by hand')
    expect(await start(edited({ allowDestructive: true }))).toBe('started')
    expect(Object.keys(rowsOf('invoices_base')[0] ?? {})).not.toContain('note')
  })
})

/** As a start repairs: on its own connection, whose settings are not the platform's. */
const repair = (config: object) => {
  const db = openSqliteDdlDatabase(path)
  const inputs = { tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([config as never]) }
  return runSqliteSchemaTransaction(db, (tx) =>
    Effect.runPromise(repairTable({ tx, table: config as never, inputs }))
  ).finally(() => db.close())
}

describe('repairTable, for a repair that runs after the migration', () => {
  test.each(CASES)('leaves the table as it is for $what', async ({ relation, column, config }) => {
    await seed(appOf(config), relation)
    leaveAsOlderVersion(relation, column, 'by hand')
    const before = { rows: rowsOf(relation), definition: definitionOf(relation) }
    expect(await repair(config)).toBe(false)
    expect({ rows: rowsOf(relation), definition: definitionOf(relation) }).toEqual(before)
    expect(await repair({ ...config, allowDestructive: true })).toBe(true)
    expect(Object.keys(rowsOf(relation)[0] ?? {})).not.toContain(column)
  })
})
