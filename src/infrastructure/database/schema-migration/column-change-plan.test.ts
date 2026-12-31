/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  columnsStillTheirFields,
  judgeColumnChanges,
  planColumnChanges,
  previousTableUnderNewNames,
  type ColumnChangeInputs,
} from './column-change-plan'
import type { Table } from '@/domain/models/app/tables'

const table = (fields: readonly object[], extra: object = {}): Table =>
  ({ id: 2, name: 'invoices', fields, ...extra }) as unknown as Table

const client = { id: 1, name: 'client', type: 'single-line-text' }
const note = { id: 2, name: 'note', type: 'single-line-text' }
const customer = {
  ...{ id: 3, name: 'customer', type: 'relationship' },
  ...{ relatedTable: 'customers', relationType: 'many-to-one' },
}
const formula = {
  ...{ id: 2, name: 'note', type: 'formula' },
  ...{ formula: "CONCAT(client, '!')", resultType: 'string' },
}
const lookup = {
  ...{ id: 2, name: 'note', type: 'lookup' },
  ...{ relationshipField: 'customer', relatedField: 'terms' },
}
const count = { id: 2, name: 'note', type: 'count', relationshipField: 'customer' }

const inputs = (
  edited: Table,
  previous: Table,
  extra: Partial<ColumnChangeInputs> = {}
): ColumnChangeInputs => ({
  table: edited,
  existingColumns: new Map(
    ['id', 'client', 'note', 'customer', 'created_at'].map((name) => [
      name,
      { dataType: 'text', isNullable: 'YES', columnDefault: null },
    ])
  ),
  physicalTableName: 'invoices_base',
  previousSchema: { tables: [previous] },
  ...extra,
})

const stored = table([client, note, customer])

describe('planColumnChanges', () => {
  test('a field that stays stored under its name changes no column', () => {
    const plan = planColumnChanges(inputs(table([client, note, customer]), stored))
    expect([plan.columnsToAdd, plan.columnsToDrop, plan.renameStatements]).toEqual([[], [], []])
  })

  test('a stored field replaced by a view-computed one of the same name is dropped', () => {
    ;[lookup, count].forEach((computed) => {
      const plan = planColumnChanges(inputs(table([client, computed, customer]), stored))
      expect(plan.columnsToDrop).toEqual(['note'])
      expect(plan.columnsToAdd).toEqual([])
      expect(plan.leaving.get('note')).toEqual({ kind: 'replaced', nowWorkedOut: true, by: 'note' })
    })
  })

  test('a stored field replaced by a stored formula is dropped, then added', () => {
    const plan = planColumnChanges(inputs(table([client, formula, customer]), stored))
    expect(plan.columnsToDrop).toEqual(['note'])
    expect(plan.columnsToAdd.map((field) => field.name)).toEqual(['note'])
  })

  test('a formula that becomes a lookup drops its column as a recomputed one', () => {
    const plan = planColumnChanges(
      inputs(table([client, lookup, customer]), table([client, formula, customer]))
    )
    expect(plan.columnsToDrop).toEqual(['note'])
    expect(plan.leaving.get('note')).toEqual({ kind: 'recomputed' })
  })

  test('a column left behind under a computed field is dropped by a rebuild only', () => {
    const same = table([client, lookup, customer])
    expect(planColumnChanges(inputs(same, same)).columnsToDrop).toEqual([])
    const rebuilt = planColumnChanges(inputs(same, same, { rebuilds: true }))
    expect(rebuilt.columnsToDrop).toEqual(['note'])
    expect(rebuilt.leaving.get('note')).toEqual({ kind: 'left-behind' })
  })

  test('a column named like a count stays on SQLite, as beside a lookup, and goes on PostgreSQL', () => {
    const same = table([client, count, customer])
    const dropped = (extra: Partial<ColumnChangeInputs>, before = same) =>
      planColumnChanges(inputs(same, before, extra)).columnsToDrop
    expect(dropped({ dialect: 'sqlite' })).toEqual([])
    expect(dropped({ dialect: 'postgres' })).toEqual(['note'])
    // A rebuild asks about it, and a stored field the count replaces goes.
    expect(dropped({ dialect: 'sqlite', rebuilds: true })).toEqual(['note'])
    expect(dropped({ dialect: 'sqlite' }, stored)).toEqual(['note'])
    // A table that allows deleting loses nothing nobody announced.
    const allowed = { ...same, allowDestructive: true } as Table
    const judged = judgeColumnChanges(inputs(allowed, allowed, { dialect: 'sqlite' }))
    expect(judged.columnsToDrop).toEqual([])
  })

  test('a column no field stores leaves when a formula that needs a column takes its name', () => {
    const elsewhere = { ...lookup, id: 7, name: 'terms' }
    const own = { ...formula, id: 8 }
    ;[
      [table([client, lookup, customer]), table([client, formula, customer])],
      [table([client, lookup, customer]), table([client, own, customer])],
      [table([client, lookup, customer]), table([client, elsewhere, own, customer])],
      [table([client, count, customer]), table([client, formula, customer])],
      [table([client, customer]), table([client, formula, customer])],
    ].forEach(([before, after]) => {
      const plan = planColumnChanges(inputs(after as Table, before as Table))
      expect(plan.columnsToDrop).toEqual(['note'])
      expect(plan.columnsToAdd.map((field) => field.name)).toEqual(['note'])
      expect(plan.leaving.get('note')).toEqual({ kind: 'left-behind', takenOver: true })
    })
  })

  test('the column of a formula nothing edited stays, recorded or not', () => {
    const same = table([client, formula, customer])
    expect(planColumnChanges(inputs(same, same)).columnsToDrop).toEqual([])
    expect(planColumnChanges(inputs(same, same, { rebuilds: true })).columnsToDrop).toEqual([])
    const unrecorded = inputs(same, same, { previousSchema: { tables: [] } })
    expect(planColumnChanges(unrecorded).columnsToDrop).toEqual([])
  })

  test('a stored field takes a column no field stored as its own', () => {
    const plan = planColumnChanges(
      inputs(table([client, note, customer]), table([client, lookup, customer]))
    )
    expect([plan.columnsToAdd, plan.columnsToDrop]).toEqual([[], []])
  })

  test('a formula that becomes a stored field is dropped, then added empty', () => {
    const before = table([client, formula, customer])
    const sameName = planColumnChanges(inputs(table([client, note, customer]), before))
    expect(sameName.columnsToDrop).toEqual(['note'])
    expect(sameName.columnsToAdd.map((field) => field.name)).toEqual(['note'])
    const renamed = table([client, { ...note, name: 'remark' }, customer])
    const otherName = planColumnChanges(inputs(renamed, before))
    expect(otherName.renameStatements).toEqual([])
    expect(otherName.columnsToDrop).toEqual(['note'])
    expect(otherName.columnsToAdd.map((field) => field.name)).toEqual(['remark'])
    const replaced = { kind: 'replaced', nowWorkedOut: false } as const
    expect(sameName.leaving.get('note')).toEqual({ ...replaced, by: 'note' })
    expect(otherName.leaving.get('note')).toEqual({ ...replaced, by: 'remark' })
  })
})

describe('columnsStillTheirFields', () => {
  const live = new Map(['client', 'note'].map((name) => [name, 'text'] as const))

  test('leaves out a column whose field is another one now, in either direction', () => {
    const worked = table([client, formula, customer])
    ;[
      [worked, stored],
      [stored, worked],
    ].forEach(([edited, previous]) => {
      const own = columnsStillTheirFields(live, {
        table: edited as Table,
        previousSchema: { tables: [previous as Table] },
      })
      expect([...own.keys()]).toEqual(['client'])
    })
  })

  test('keeps every column of a table whose fields stay what they are', () => {
    const own = columnsStillTheirFields(live, {
      table: stored,
      previousSchema: { tables: [stored] },
    })
    expect([...own.keys()]).toEqual(['client', 'note'])
  })
})

describe('judgeColumnChanges', () => {
  const replaced = table([client, lookup, customer])

  test('a formula over a filled column no field stores needs allowDestructive', () => {
    const over = inputs(table([client, formula, customer]), table([client, lookup, customer]))
    expect(() => judgeColumnChanges(over)).toThrow(
      /'invoices': `note` is worked out into a column of its own.*as a stored field.*allowDestructive/s
    )
    expect(judgeColumnChanges(over, new Set(['note'])).columnsToDrop).toEqual(['note'])
    const allowed = { ...over, table: { ...over.table, allowDestructive: true } as Table }
    expect(judgeColumnChanges(allowed).columnsToDrop).toEqual(['note'])
  })

  test('a filled field replaced by a lookup needs allowDestructive', () => {
    expect(() => judgeColumnChanges(inputs(replaced, stored))).toThrow(
      /'invoices': `note` is now worked out.*another name and another id.*allowDestructive/s
    )
    const allowed = { ...replaced, allowDestructive: true } as Table
    expect(judgeColumnChanges(inputs(allowed, stored)).columnsToDrop).toEqual(['note'])
  })

  test('a field no record fills, and a value that was worked out, go without asking', () => {
    expect(judgeColumnChanges(inputs(replaced, stored), new Set(['note'])).columnsToDrop).toEqual([
      'note',
    ])
    expect(
      judgeColumnChanges(inputs(replaced, table([client, formula, customer]))).columnsToDrop
    ).toEqual(['note'])
  })

  test('a formula that becomes a stored field needs allowDestructive too', () => {
    expect(() => judgeColumnChanges(inputs(stored, table([client, formula, customer])))).toThrow(
      /'invoices': `note` is no longer worked out.*another name and another id.*allowDestructive/s
    )
  })

  test('a removed field keeps the usual sentence', () => {
    expect(() => judgeColumnChanges(inputs(table([client, customer]), stored))).toThrow(
      "Dropping column(s) [note] from table 'invoices' requires confirmation"
    )
  })

  test('a field renamed with its table says to rename the table first', () => {
    const bills = { ...table([client, { ...note, name: 'remark' }, customer]), name: 'bills' }
    expect(() =>
      judgeColumnChanges(
        inputs(bills as Table, stored, { tablePrimaryKeyTypes: new Map([['bills', undefined]]) })
      )
    ).toThrow(/'bills'.*`note`.*rename the table first.*`remark`/s)
  })

  test('a filled column no field claims stays on a table no edit reaches', () => {
    const without = table([client, customer])
    expect(() => judgeColumnChanges(inputs(without, without))).toThrow('Dropping column(s) [note]')
    const judged = judgeColumnChanges(inputs(without, without, { untouched: true }))
    expect([judged.columnsToDrop, judged.kept]).toEqual([[], ['note']])
    const empty = judgeColumnChanges(
      inputs(without, without, { untouched: true }),
      new Set(['note'])
    )
    expect([empty.columnsToDrop, empty.kept]).toEqual([['note'], []])
  })

  test('two fields exchanging names are refused', () => {
    const swapped = table([{ ...client, name: 'note' }, { ...note, name: 'client' }, customer])
    expect(() => judgeColumnChanges(inputs(swapped, stored))).toThrow('Ambiguous field rename')
  })

  test('a renamed field that stops being translatable is refused like an unrenamed one', () => {
    const translated = table([client, { ...note, translatable: true }, customer])
    ;['note', 'remark'].forEach((name) => {
      const edited = table([client, { ...note, name }, customer])
      expect(() => judgeColumnChanges(inputs(edited, translated))).toThrow('allowDestructive')
    })
  })
})

describe('previousTableUnderNewNames', () => {
  test('gives a renamed field its new name, and leaves the others', () => {
    const edited = table([client, { ...note, name: 'remark' }, customer])
    const previous = previousTableUnderNewNames(edited, { tables: [stored] }) as Table
    expect(previous.fields.map((field) => field.name)).toEqual(['client', 'remark', 'customer'])
  })

  test('is undefined for a table the last migration did not record', () => {
    expect(previousTableUnderNewNames(stored, { tables: [] })).toBeUndefined()
  })
})
