/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldEditsOf } from './field-edits'
import type { Table } from '@/domain/models/app/tables'

/**
 * What an edit of the files did to the fields, read from the two versions
 * alone. `field-activity-entries.test.ts` runs the same edits through a start.
 */

const AUTHORED_IDS: ReadonlySet<number> = new Set([1, 2])

const table = (id: number, name: string, fields: readonly object[]) => ({ id, name, fields })

const label = { id: 1, name: 'label', type: 'single-line-text' }
const town = {
  id: 2,
  name: 'town',
  type: 'relationship',
  relatedTable: 'towns',
  relationType: 'many-to-one',
}
const rate = {
  id: 3,
  name: 'rate',
  type: 'lookup',
  relationshipField: 'town',
  relatedField: 'fee',
}
const due = { id: 4, name: 'due', type: 'formula', formula: 'rate * 2', resultType: 'number' }
const fee = { id: 2, name: 'fee', type: 'integer' }

/** What the edit did to the fields of the first table. */
const editOf = (before: readonly object[], after: readonly object[]) => {
  const [edit] = fieldEditsOf(
    after as unknown as readonly Table[],
    { tables: before },
    AUTHORED_IDS
  )
  return edit && { renamed: edit.renamed, removed: edit.removed, added: edit.added }
}

const people = (...fields: readonly object[]) => table(1, 'people', [label, town, ...fields])
/** The people, with the field of the linked table that `name` reads. */
const reads = (relatedField: string, name: string) => people({ ...rate, name, relatedField })
const towns = table(2, 'towns', [label, fee])

describe('a worked-out field renamed and shown another way in one edit', () => {
  const shown: readonly (readonly [string, unknown])[] = [
    ['format', 'currency'],
    ['currency', 'EUR'],
    ['precision', 0],
    ['symbolPosition', 'after'],
    ['negativeFormat', 'parentheses'],
    ['thousandsSeparator', 'space'],
  ]

  test.each(shown)('is the same field when %s changes', (key, value) => {
    expect(
      editOf(
        [people(rate, due), towns],
        [people(rate, { ...due, name: 'to_pay', [key]: value }), towns]
      )
    ).toEqual({ renamed: [['due', 'to_pay']], removed: [], added: [] })
  })

  test('is another field when its result has another type', () => {
    expect(
      editOf(
        [people(rate, due), towns],
        [people(rate, { ...due, name: 'to_pay', resultType: 'string', format: 'currency' }), towns]
      )
    ).toEqual({ renamed: [], removed: ['due'], added: ['to_pay'] })
  })
})

describe('a worked-out field renamed with the one it reads in the linked table', () => {
  const total = {
    id: 3,
    name: 'total',
    type: 'formula',
    formula: 'fee * lines',
    resultType: 'number',
  }
  const lines = { id: 4, name: 'lines', type: 'count', relationshipField: 'people' }
  const linked = (field: object) => table(2, 'towns', [label, fee, lines, field])

  test('is the same field when that one is stored, and another when it is worked out too', () => {
    expect(
      editOf(
        [reads('fee', 'rate'), towns],
        [reads('price', 'cost'), table(2, 'towns', [label, { ...fee, name: 'price' }])]
      )
    ).toEqual({ renamed: [['rate', 'cost']], removed: [], added: [] })
    expect(
      editOf(
        [reads('total', 'rate'), linked(total)],
        [reads('sum', 'cost'), linked({ ...total, name: 'sum' })]
      )
    ).toEqual({ renamed: [], removed: ['rate'], added: ['cost'] })
  })
})

describe('a field replaced, in one edit, by another of the same name', () => {
  const REPLACED = { renamed: [], removed: ['rate'], added: ['rate'] }
  const stored = { ...rate, type: 'integer' }

  test('counts as removed and added when one is stored and the other worked out', () => {
    // A formula over stored fields has a column of its own; one that reads a lookup has none.
    const formulas = ['UPPER(label)', 'due * 2'].map((formula) => ({
      ...due,
      ...{ id: 3, name: 'rate', formula },
    }))
    const reading = { ...rate, id: 4, name: 'due' }
    for (const computed of [rate, ...formulas]) {
      expect(editOf([people(stored, reading), towns], [people(computed, reading), towns])).toEqual(
        REPLACED
      )
      expect(editOf([people(computed, reading), towns], [people(stored, reading), towns])).toEqual(
        REPLACED
      )
    }
    const links = { ...town, id: 3, name: 'rate' }
    expect(
      editOf([people(links), towns], [people({ ...links, relationType: 'many-to-many' }), towns])
    ).toEqual(REPLACED)
  })

  test('is the same field when both are stored, or both worked out', () => {
    expect(
      editOf([people(stored), towns], [people({ ...stored, type: 'email' }), towns])
    ).toBeUndefined()
    expect(
      editOf([people(rate), towns], [people({ ...rate, relatedField: 'label' }), towns])
    ).toBeUndefined()
    expect(
      editOf(
        [people({ ...due, name: 'rate', formula: 'UPPER(label)' }), towns],
        [people(rate), towns]
      )
    ).toBeUndefined()
  })

  test('is the same formula when only what it reads turned from stored to worked-out', () => {
    expect(editOf([people(stored, due), towns], [people(rate, due), towns])).toEqual(REPLACED)
  })

  test('is judged in a table renamed by the same edit too', () => {
    expect(editOf([people(stored), towns], [{ ...people(rate), name: 'staff' }, towns])).toEqual(
      REPLACED
    )
  })
})

/** A field worked out from `read` and from the visits, a count: it has no column. */
const reading = (name: string, read: string) => ({
  ...due,
  id: 6,
  name,
  formula: `${read} * visits`,
})

describe('a field that takes another name under its number', () => {
  const written = { ...due, type: 'single-line-text', formula: undefined, resultType: undefined }
  const shown = { ...due, formula: 'UPPER(label)', resultType: 'string' }

  test('counts as removed and added when one is written and the other worked out', () => {
    // A formula that reads stored fields has a column of its own; a lookup, or a formula that reads one, has none.
    for (const computed of [shown, due, { ...rate, id: due.id }]) {
      expect(
        editOf(
          [people(rate, { ...written, name: 'note' }), towns],
          [people(rate, { ...computed, name: 'summary' }), towns]
        )
      ).toEqual({ renamed: [], removed: ['note'], added: ['summary'] })
      expect(
        editOf(
          [people(rate, { ...computed, name: 'summary' }), towns],
          [people(rate, { ...written, name: 'note' }), towns]
        )
      ).toEqual({ renamed: [], removed: ['summary'], added: ['note'] })
    }
  })

  test('is the same field when both are written, or both formulas', () => {
    for (const field of [written, shown]) {
      expect(
        editOf(
          [people({ ...field, name: 'note' }), towns],
          [people({ ...field, name: 'remark' }), towns]
        )
      ).toEqual({ renamed: [['note', 'remark']], removed: [], added: [] })
    }
  })

  test('leaves a computed field that reads it, renamed in the same edit, the same field', () => {
    const count = { id: 5, name: 'visits', type: 'count', relationshipField: 'town' }
    expect(
      editOf(
        [people({ ...written, name: 'note' }, count, reading('reach', 'note')), towns],
        [people({ ...shown, name: 'summary' }, count, reading('scope', 'summary')), towns]
      )
    ).toEqual({ renamed: [['reach', 'scope']], removed: ['note'], added: ['summary'] })
    // The same for one read through a link.
    expect(
      editOf(
        [reads('fee', 'rate'), towns],
        [
          reads('price', 'cost'),
          table(2, 'towns', [label, { ...fee, name: 'price', type: 'formula', formula: '2 * 3' }]),
        ]
      )
    ).toEqual({ renamed: [['rate', 'cost']], removed: [], added: [] })
  })
})
