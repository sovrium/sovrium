/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import {
  versionChangeOf,
  versionValuesBefore,
} from '@/domain/models/app/tables/record-version-service'
import { runMigrations } from '../drizzle/migrate'
import { initializeSchema } from '../schema/schema-initializer'
import { activityFieldRenameStatements, activityTakeOutStatements } from './field-activity-entries'
import { fieldEditsOf } from './field-edits'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'

/**
 * The entries of a table's fields through a start, on a real SQLite file: each
 * test starts an app, writes entries as the engine does, edits the files and
 * starts again. The specs of the activity log cover the same starts on both
 * engines; `field-activity-entries.pg.test.ts` runs the statements on
 * PostgreSQL.
 */

type FieldConfig = Readonly<Record<string, unknown>> & {
  readonly id: number
  readonly name: string
}

const title: FieldConfig = { id: 1, name: 'title', type: 'single-line-text' }
const stage: FieldConfig = { id: 2, name: 'stage', type: 'single-line-text' }
const note: FieldConfig = { id: 3, name: 'note', type: 'single-line-text' }
const quantity: FieldConfig = { id: 4, name: 'quantity', type: 'integer' }
const total = (formula: string): FieldConfig => ({
  id: 5,
  name: 'total',
  type: 'formula',
  formula,
  resultType: 'number',
})
const lines: FieldConfig = {
  id: 6,
  name: 'lines',
  type: 'relationship',
  relatedTable: 'order_lines',
  relationType: 'one-to-many',
  foreignKey: 'parent',
}
const lineCount: FieldConfig = {
  id: 7,
  name: 'line_count',
  type: 'count',
  relationshipField: 'lines',
}

const ordersTable = (
  fields: readonly FieldConfig[],
  options: Readonly<Record<string, unknown>> = {}
) => ({ id: 1, name: 'orders', allowDestructive: true, fields, ...options })

const orderLines = {
  id: 2,
  name: 'order_lines',
  fields: [
    { id: 1, name: 'label', type: 'single-line-text' },
    { id: 2, name: 'parent', type: 'relationship', relatedTable: 'orders' },
  ],
}

const AUTHORED_IDS: ReadonlySet<number> = new Set([1, 2])

let directory: string
let path: string
let priorDatabaseUrl: string | undefined

beforeEach(async () => {
  priorDatabaseUrl = process.env.DATABASE_URL
  directory = mkdtempSync(join(tmpdir(), 'sovrium-field-entries-'))
  path = join(directory, 'app.db')
  process.env.DATABASE_URL = `file:${path}`
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
})

afterEach(() => {
  if (priorDatabaseUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = priorDatabaseUrl
  rmSync(directory, { recursive: true, force: true })
})

const start = (...tables: readonly object[]) =>
  Effect.runPromiseExit(
    initializeSchema({ name: 'orders-app', tables } as unknown as App, {
      authoredTableIds: AUTHORED_IDS,
    })
  )

const started = async (...tables: readonly object[]): Promise<void> => {
  const exit = await start(...tables)
  expect(Exit.isSuccess(exit) ? 'started' : String(exit.cause)).toBe('started')
}

const onDatabase = <T>(work: (db: Database) => T): T => {
  const db = new Database(path)
  try {
    return work(db)
  } finally {
    db.close()
  }
}

/** Write an entry as text: a rewritten entry comes back without the spaces. */
const record = (id: string, changes: unknown, tableName = 'orders'): void =>
  onDatabase((db) => {
    db.query(
      `INSERT INTO system_activity_logs (id, action, table_name, record_id, changes, created_at)
       VALUES (?, 'update', ?, '1', ?, 0)`
    ).run(id, tableName, JSON.stringify(changes, undefined, 2))
  })

const storedText = (id: string): string | null =>
  onDatabase(
    (db) =>
      (
        db.query('SELECT changes FROM system_activity_logs WHERE id = ?').get(id) as {
          changes: string | null
        }
      ).changes
  )

const recorded = (id: string): unknown => JSON.parse(storedText(id) ?? 'null')

const both = (values: Readonly<Record<string, unknown>>) => ({ before: values, after: values })

const asTable = (table: object): Table => table as unknown as Table

describe('a start that keeps the fields of a table', () => {
  test('an app started on a database that holds columns and entries but no record of the files last applied loses no recorded value', async () => {
    await started(ordersTable([title, stage, note]))
    record('held', both({ stage: 'open', note: 'call back' }))
    onDatabase((db) => db.run('DELETE FROM system_schema_checksum'))

    await started(ordersTable([title, stage, note, quantity]))

    expect(recorded('held')).toEqual(both({ stage: 'open', note: 'call back' }))
  })

  test('without a record of the files last applied, a worked-out field loses no recorded value either', async () => {
    await started(ordersTable([title, lines, lineCount]), orderLines)
    record('held', both({ title: 'A-1', line_count: 3 }))
    onDatabase((db) => db.run('DELETE FROM system_schema_checksum'))

    await started(ordersTable([title, note, lines, lineCount]), orderLines)

    expect(recorded('held')).toEqual(both({ title: 'A-1', line_count: 3 }))
  })

  test('a table the files last applied did not name has no field removed or added', () => {
    const orders = asTable(ordersTable([title, stage]))
    expect(fieldEditsOf([orders], { tables: [orderLines] }, AUTHORED_IDS)).toEqual([])
    expect(fieldEditsOf([orders], undefined, AUTHORED_IDS)).toEqual([])
  })

  test('a detail removed and added again under its name between two starts, its column never gone, keeps its history', async () => {
    await started(ordersTable([title, stage, note]))
    record('held', both({ stage: 'open', note: 'call back' }))

    await started(ordersTable([title, stage, { ...note, id: 9 }]))

    expect(recorded('held')).toEqual(both({ stage: 'open', note: 'call back' }))
  })

  test('a field added whose column the database already has keeps its history', async () => {
    await started(ordersTable([title, stage]))
    record('held', both({ note: 'call back' }))
    onDatabase((db) => db.run('ALTER TABLE orders ADD COLUMN note TEXT'))

    await started(ordersTable([title, stage, note]))

    expect(recorded('held')).toEqual(both({ note: 'call back' }))
  })

  test('a stored field whose type changes keeps its history', async () => {
    await started(ordersTable([title, { ...quantity, type: 'integer' }]))
    record('held', both({ quantity: 3 }))

    await started(ordersTable([title, { ...quantity, type: 'single-line-text' }]))

    expect(recorded('held')).toEqual(both({ quantity: 3 }))
  })

  test('a worked-out field keeps its history under its name, whatever it now works out', async () => {
    await started(ordersTable([title, lines, lineCount, total('line_count * 2')]), orderLines)
    record('held', both({ line_count: 3, total: 6 }))

    await started(ordersTable([title, lines, lineCount, total('line_count + 1')]), orderLines)

    expect(recorded('held')).toEqual(both({ line_count: 3, total: 6 }))
  })

  test('a formula keeps its history when a field it reads turns from stored to worked-out, or back', async () => {
    const stored = { ...lineCount, type: 'integer' }
    const twice = total('line_count * 2')
    await started(ordersTable([title, lines, stored, twice]), orderLines)
    record('held', both({ title: 'A-1', total: 6 }))

    await started(ordersTable([title, lines, lineCount, twice]), orderLines)
    expect(recorded('held')).toEqual(both({ title: 'A-1', total: 6 }))

    await started(ordersTable([title, lines, stored, twice]), orderLines)
    expect(recorded('held')).toEqual(both({ title: 'A-1', total: 6 }))
  })

  test('an edit that touches no field reads as no edit, and writes no entry', async () => {
    const before = ordersTable([title, stage])
    const after = ordersTable([{ ...stage, label: 'Where it stands' }, title])
    expect(fieldEditsOf([asTable(after)], { tables: [before] }, AUTHORED_IDS)).toEqual([])

    await started(before)
    record('held', both({ stage: 'open', gone_before: 'x' }))
    const text = storedText('held')
    await started(after)
    expect(storedText('held')).toBe(text)
  })

  test('the columns the engine keeps on every record are no field removed or added', () => {
    const createdAt = { id: 8, name: 'created_at', type: 'created-at' }
    const having = asTable(ordersTable([title, createdAt]))
    const lacking = asTable(ordersTable([title]))
    expect(fieldEditsOf([lacking], { tables: [having] }, AUTHORED_IDS)).toEqual([])
    expect(fieldEditsOf([having], { tables: [lacking] }, AUTHORED_IDS)).toEqual([])
  })
})

describe('a field renamed under its id', () => {
  test('keeps its history under the new name, and what was left under that name goes', async () => {
    await started(ordersTable([title, stage, note]))
    record('both sides', {
      before: { stage: 'open', note: 'call back', remark: 'left over' },
      after: { stage: 'won', note: null, remark: 'left over' },
      acceptedProposals: ['stage', 'note', 'remark'],
      form: 'intake',
    })
    record('one side', { before: null, after: { note: { rich: ['text', 1.5] } } })
    record('no side', null)
    record('other field', both({ stage: 'open' }))
    record('other table', both({ note: 'theirs' }), 'suppliers')
    const untouched = storedText('other field')

    await started(ordersTable([title, stage, { ...note, name: 'remark' }]))

    expect(recorded('both sides')).toEqual({
      before: { stage: 'open', remark: 'call back' },
      after: { stage: 'won', remark: null },
      acceptedProposals: ['stage', 'remark'],
      form: 'intake',
    })
    expect(recorded('one side')).toEqual({
      before: null,
      after: { remark: { rich: ['text', 1.5] } },
    })
    expect(recorded('no side')).toBeNull()
    expect(storedText('other field')).toBe(untouched)
    expect(recorded('other table')).toEqual(both({ note: 'theirs' }))
  })

  test('in a table renamed by the same edit it starts as its column does, with no history of its own', async () => {
    await started(ordersTable([title, stage, note]))
    onDatabase((db) => db.run(`INSERT INTO orders (title, note) VALUES ('A-1', 'call back')`))
    record('held', both({ stage: 'open', note: 'call back', remark: 'left over' }))

    await started({ ...ordersTable([title, stage, { ...note, name: 'remark' }]), name: 'sales' })

    expect(recorded('held')).toEqual(both({ stage: 'open' }))
    expect(onDatabase((db) => db.query('SELECT title, remark FROM sales').get())).toEqual({
      title: 'A-1',
      remark: null,
    })
  })

  test('a field put in the place of another, in a table renamed by the same edit, takes nothing of it', async () => {
    // No `id` written: each field is numbered by its place, so `phone` takes the number of `note`.
    const sales = {
      ...ordersTable([title, stage, { ...note, name: 'phone' }]),
      name: 'sales',
    }
    await started(ordersTable([title, stage, note]))
    record('held', {
      before: { stage: 'open', note: 'at cost' },
      after: { stage: 'won', note: 'x' },
    })

    await started(sales)

    expect(recorded('held')).toEqual({ before: { stage: 'open' }, after: { stage: 'won' } })
    // Going back to the version before that change writes the stage, and no phone.
    const current = { title: 'A-1', stage: 'won', phone: null }
    const version = versionValuesBefore(
      current,
      [
        { id: 'created', action: 'create', changes: null },
        { id: 'held', action: 'update', changes: recorded('held') },
      ],
      'created'
    )
    const change = versionChangeOf({
      app: { name: 'orders-app', tables: [sales] } as unknown as App,
      tableName: 'sales',
      readsWhole: () => true,
      version,
      current,
    })
    expect(change.candidates).toEqual({ stage: 'open' })
  })

  test('a table renamed alone keeps every entry as it is, but for its name', async () => {
    const fields = [title, stage, note, lines, lineCount]
    await started(ordersTable(fields), orderLines)
    record('held', both({ stage: 'open', note: 'call back', line_count: 3 }))
    const text = storedText('held')

    const [label, parent] = orderLines.fields
    await started(
      { ...ordersTable(fields), name: 'sales' },
      { ...orderLines, fields: [label, { ...parent, relatedTable: 'sales' }] }
    )

    expect(storedText('held')).toBe(text)
    expect(
      onDatabase((db) => db.query('SELECT table_name FROM system_activity_logs').all())
    ).toEqual([{ table_name: 'sales' }])
  })
})

/** The table the people are linked to, its fields numbered by their place. */
const towns = (...names: readonly string[]) => ({
  id: 2,
  name: 'towns',
  fields: names.map((name, index) => ({ id: index + 1, name, type: 'single-line-text' })),
})

/** What the edit from `before` to `after` did to the fields of the first table. */
const editOf = (before: readonly object[], after: readonly object[]) => {
  const [edit] = fieldEditsOf(after.map(asTable), { tables: before }, AUTHORED_IDS)
  return { renamed: edit?.renamed, removed: edit?.removed, added: edit?.added }
}

describe('a worked-out field renamed under its id', () => {
  test('with the field it reads, what was left under its new name goes first and its own history follows it', async () => {
    const before = [title, quantity, lines, lineCount, { ...total('line_count * quantity') }]
    await started(ordersTable(before), orderLines)
    record('held', {
      before: { quantity: 1, line_count: 3, total: 3, size: 99, amount: 99, rows: 99 },
      after: { quantity: 2, line_count: 4, total: 8, size: 99, amount: 99, rows: 99 },
      acceptedProposals: ['total', 'amount'],
    })

    await started(
      ordersTable([
        title,
        { ...quantity, name: 'pieces' },
        { ...lines, name: 'rows' },
        { ...lineCount, name: 'size', relationshipField: 'rows', label: 'Lines' },
        { ...total('size * pieces'), name: 'amount', description: 'What it comes to' },
      ]),
      orderLines
    )

    expect(recorded('held')).toEqual({
      before: { pieces: 1, size: 3, amount: 3 },
      after: { pieces: 2, size: 4, amount: 8 },
      acceptedProposals: ['amount'],
    })
  })

  const people = (fields: readonly FieldConfig[], name = 'people') => ({ id: 1, name, fields })
  const town: FieldConfig = {
    id: 2,
    name: 'town',
    type: 'relationship',
    relatedTable: 'towns',
    relationType: 'many-to-one',
  }
  const city: FieldConfig = {
    id: 3,
    name: 'city',
    type: 'lookup',
    relationshipField: 'town',
    relatedField: 'label',
  }
  const mail: FieldConfig = { id: 4, name: 'mail', type: 'email' }
  const before = [people([title, town, city, mail]), towns('label', 'mail', 'address')]
  const place = { ...town, name: 'place' }

  test('is the same field when only names changed: its own, the link it reads, the field read there', () => {
    const area = { ...city, name: 'area', relationshipField: 'place' }
    expect(editOf(before, [people([title, place, area, mail]), before[1]!])).toEqual({
      renamed: [
        ['town', 'place'],
        ['city', 'area'],
      ],
      removed: [],
      added: [],
    })
    expect(
      editOf(before, [
        people([title, town, { ...city, name: 'area', relatedField: 'title' }, mail]),
        towns('title', 'mail', 'address'),
      ])
    ).toEqual({ renamed: [['city', 'area']], removed: [], added: [] })
  })

  test('is another field when it works out another thing', () => {
    const other = (changed: object, name = 'area') => ({ ...city, name, ...changed })
    const removedAndAdded = { renamed: [], removed: ['city'], added: ['area'] }
    expect(
      editOf(before, [people([title, town, other({ relatedField: 'address' }), mail]), before[1]!])
    ).toEqual(removedAndAdded)
    expect(
      editOf(before, [people([title, town, other({ filters: { and: [] } }), mail]), before[1]!])
    ).toEqual(removedAndAdded)
    // `mail` became `address` here; over there both are still what they were.
    const readsMail = [people([title, town, { ...city, relatedField: 'mail' }, mail]), before[1]!]
    expect(
      editOf(readsMail, [
        people([title, town, other({ relatedField: 'address' }), { ...mail, name: 'address' }]),
        before[1]!,
      ])
    ).toEqual({ renamed: [['mail', 'address']], removed: ['city'], added: ['area'] })
  })

  test('is another field when one it reads became another', () => {
    const read = { ...total('line_count * 2') }
    const readAfter = { ...total('size * 2'), name: 'amount' }
    const size = { ...lineCount, name: 'size' }
    const previous = [ordersTable([title, lines, lineCount, read])]
    expect(editOf(previous, [ordersTable([title, lines, size, readAfter])])).toMatchObject({
      renamed: [
        ['line_count', 'size'],
        ['total', 'amount'],
      ],
    })
    expect(
      editOf(previous, [ordersTable([title, lines, { ...size, filters: { and: [] } }, readAfter])])
    ).toEqual({ renamed: [], removed: ['line_count', 'total'], added: ['size', 'amount'] })
  })

  test('is compared with what its table declared under its previous name', () => {
    expect(
      editOf(before, [people([title, town, { ...city, name: 'area' }, mail], 'staff'), before[1]!])
    ).toEqual({ renamed: [['city', 'area']], removed: [], added: [] })
  })
})

describe('a field removed', () => {
  test('takes its values out of the entries that held them, and of no other', async () => {
    await started(ordersTable([title, stage, note, quantity]))
    record('held', {
      before: { stage: 'open', note: 'call back', quantity: 1 },
      after: { stage: 'won', note: 'called', quantity: 2 },
      acceptedProposals: ['note', 'stage'],
    })
    record('alone', { before: null, after: { note: 'called' } })
    record('other field', both({ stage: 'open' }))
    record('other table', both({ note: 'theirs' }), 'suppliers')
    const untouched = storedText('other field')

    await started(ordersTable([title, stage]))

    expect(recorded('held')).toEqual({
      before: { stage: 'open' },
      after: { stage: 'won' },
      acceptedProposals: ['stage'],
    })
    expect(recorded('alone')).toEqual({ before: null, after: {} })
    expect(storedText('other field')).toBe(untouched)
    expect(recorded('other table')).toEqual(both({ note: 'theirs' }))
  })

  test('a start that refuses the removal takes nothing out', async () => {
    await started(ordersTable([title, note]))
    onDatabase((db) => db.run(`INSERT INTO orders (title, note) VALUES ('A-1', 'call back')`))
    record('held', both({ note: 'call back' }))
    const text = storedText('held')

    const exit = await start(ordersTable([title], { allowDestructive: false }))

    expect(Exit.isFailure(exit)).toBe(true)
    expect(storedText('held')).toBe(text)
  })
})

describe('a field added', () => {
  test('starts with no history of its own, even under a name used before', async () => {
    await started(ordersTable([title, stage]))
    record('held', both({ stage: 'open', note: 'from before' }))

    await started(ordersTable([title, stage, note]))

    expect(recorded('held')).toEqual(both({ stage: 'open' }))
  })

  test('starts so when it is worked out too', async () => {
    await started(ordersTable([title, stage]), orderLines)
    record('held', both({ stage: 'open', line_count: 3, lines: ['1'], total: 6 }))

    await started(
      ordersTable([title, stage, lines, lineCount, total('line_count * 2')]),
      orderLines
    )

    expect(recorded('held')).toEqual(both({ stage: 'open' }))
  })
})

describe('a field replaced by another of the same name', () => {
  const stored = { ...lineCount, type: 'integer' }

  test('a worked-out one in the place of a stored one starts with no history, whatever its number', async () => {
    for (const id of [lineCount.id, 9]) {
      await started(ordersTable([title, stage, lines, stored]), orderLines)
      record(`held ${String(id)}`, {
        ...both({ stage: 'open', line_count: 3 }),
        acceptedProposals: ['stage', 'line_count'],
      })

      await started(ordersTable([title, stage, lines, { ...lineCount, id }]), orderLines)

      expect(recorded(`held ${String(id)}`)).toEqual({
        ...both({ stage: 'open' }),
        acceptedProposals: ['stage'],
      })
    }
  })

  test('a formula in the place of a stored one starts with none, though a column holds its result', async () => {
    await started(ordersTable([title, stage, note]))
    record('held', both({ stage: 'open', note: 'call back' }))

    const formula = { ...note, type: 'formula', formula: 'UPPER(title)', resultType: 'string' }
    await started(ordersTable([title, stage, formula]))

    expect(recorded('held')).toEqual(both({ stage: 'open' }))
  })

  test('a stored one in the place of a worked-out one starts with none either', async () => {
    await started(ordersTable([title, stage, lines, lineCount]), orderLines)
    record('held', both({ stage: 'open', line_count: 3 }))

    await started(ordersTable([title, stage, lines, stored]), orderLines)

    expect(recorded('held')).toEqual(both({ stage: 'open' }))
  })
})

/** 64 fields, numbered alike whatever their name begins with. */
const many = (prefix: string): readonly FieldConfig[] =>
  Array.from({ length: 64 }, (_, index) => ({
    id: index + 10,
    name: `${prefix}_${String(index)}`,
    type: 'single-line-text',
  }))

describe('an edit of 64 fields at once', () => {
  const valuesOf = (prefix: string) =>
    Object.fromEntries(many(prefix).map(({ name, id }) => [name, `value ${String(id)}`]))
  const held = {
    ...both({ stage: 'open', ...valuesOf('old') }),
    acceptedProposals: ['stage', ...many('old').map(({ name }) => name)],
  }
  const bare = { ...both({ stage: 'open' }), acceptedProposals: ['stage'] }

  test('removes them', async () => {
    await started(ordersTable([title, stage, ...many('old')]))
    record('held', held)
    await started(ordersTable([title, stage]))
    expect(recorded('held')).toEqual(bare)
  })

  test('adds them', async () => {
    await started(ordersTable([title, stage]))
    record('held', held)
    await started(ordersTable([title, stage, ...many('old')]))
    expect(recorded('held')).toEqual(bare)
  })

  test('renames them', async () => {
    await started(ordersTable([title, stage, ...many('old')]))
    record('held', held)
    await started(ordersTable([title, stage, ...many('new')]))
    expect(recorded('held')).toEqual({
      ...both({ stage: 'open', ...valuesOf('new') }),
      acceptedProposals: ['stage', ...many('new').map(({ name }) => name)],
    })
  })
})

describe('an entry the engine would not have written so', () => {
  test('stops no start, and is left as it is', async () => {
    await started(ordersTable([title, stage, note]))
    const odd = {
      list: { before: ['note'], after: 'note', acceptedProposals: 'note' },
      number: { before: 1, after: true, acceptedProposals: { note: 'note' } },
      array: ['note'],
      text: 'note',
    }
    for (const [id, changes] of Object.entries(odd)) record(id, changes)
    record('half', { before: ['note'], after: { note: 'called', stage: 'won' } })
    record('no json', null)
    record('no text', null)
    onDatabase((db) => {
      db.run(`UPDATE system_activity_logs SET changes = '{note' WHERE id = 'no json'`)
      db.run(`UPDATE system_activity_logs SET changes = NULL WHERE id = 'no text'`)
    })
    const texts = () => [...Object.keys(odd), 'no json', 'no text'].map(storedText)
    const asWritten = texts()

    await started(ordersTable([title, stage, { ...note, name: 'remark' }]))
    expect(texts()).toEqual(asWritten)
    expect(recorded('half')).toEqual({
      before: ['note'],
      after: { remark: 'called', stage: 'won' },
    })

    await started(ordersTable([title, stage]))
    expect(texts()).toEqual(asWritten)
    expect(recorded('half')).toEqual({ before: ['note'], after: { stage: 'won' } })
  })
})

describe('the statements', () => {
  test('hold no name: every one is bound, on both engines', () => {
    for (const dialect of ['postgres', 'sqlite'] as const) {
      const statements = [
        ...activityTakeOutStatements(dialect, 'orders', ['note', 'stage']),
        ...activityFieldRenameStatements(dialect, 'orders', ['note', 'remark']),
      ]
      expect(statements.map(({ sql }) => sql).join('\n')).not.toMatch(/orders|note|stage|remark/)
      for (const { sql, params } of statements) {
        const numbers = [...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]))
        // SQLite binds a name in the order the text first reads it.
        expect([...new Set(numbers)]).toEqual(params.map((_, index) => index + 1))
      }
    }
  })

  test('take out many names in slices no function refuses', () => {
    const names = Array.from({ length: 120 }, (_, index) => `field_${String(index)}`)
    for (const dialect of ['postgres', 'sqlite'] as const) {
      const statements = activityTakeOutStatements(dialect, 'orders', names)
      expect(statements).toHaveLength(6)
      for (const { params } of statements) expect(params.length).toBeLessThanOrEqual(101)
    }
  })

  test('are none for no name', () => {
    expect(activityTakeOutStatements('postgres', 'orders', [])).toEqual([])
  })
})
