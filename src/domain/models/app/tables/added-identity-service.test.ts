/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ADDED_NUMBER_MAX,
  ADDED_NUMBER_MIN,
  addedNumber,
  identitiesOfAddedTables,
  identitiesOfImportedTables,
  identityOfAddedField,
  importedTableKeys,
  namesOfAddedFields,
  numbersOfAddedFields,
  usedNumbers,
  type AddedInto,
  type RecordedTable,
  type StoredNames,
  type WrittenEntry,
} from './added-identity-service'
import { EMPTY_APP } from './empty-app-fixture'
import { FieldsSchema } from './fields'

const CLIENTS = {
  id: 1,
  name: 'clients',
  fields: [
    { id: 1, name: 'company', type: 'single-line-text' },
    { id: 2, name: 'email', type: 'email' },
  ],
}

const held = (
  relations: Readonly<Record<string, readonly string[]>>,
  recorded: readonly (string | RecordedTable)[] = []
): StoredNames => ({
  kind: 'read',
  relations: new Map(Object.entries(relations)),
  recordedTables: recorded.map((table) => (typeof table === 'string' ? { name: table } : table)),
})

/** An app whose saved versions hold these tables, over a database read as `stored`. */
const saved = (
  versions: readonly (readonly WrittenEntry[])[],
  stored: StoredNames = { kind: 'none' }
): StoredNames => ({ ...stored, saved: { versions, latest: '2026-12-01T09-00-00-000Z-0a' } })

const into = (over: Partial<AddedInto> = {}): AddedInto => ({
  app: 'name: atelier',
  tables: [CLIENTS],
  stored: { kind: 'none' },
  ...over,
})

/** The note added to the clients once the version `latest` was saved. */
const noteAfter = (latest: string) =>
  identityOfAddedField(
    into({ stored: { kind: 'none', saved: { versions: [[CLIENTS]], latest } } }),
    'clients',
    'note'
  )

const inRange = (id: number): boolean =>
  Number.isInteger(id) && id >= ADDED_NUMBER_MIN && id <= ADDED_NUMBER_MAX

describe('usedNumbers', () => {
  test('counts the numbers unnumbered details get, as the decode gives them', () => {
    const fields = [
      { name: 'company', type: 'single-line-text' },
      { id: 7, name: 'email', type: 'email' },
      { name: 'note', type: 'long-text' },
    ]
    const decoded = Schema.decodeUnknownSync(FieldsSchema)(fields as readonly unknown[])
    expect(usedNumbers(fields)).toEqual(new Set(decoded.map((one) => Number(one.id))))
    expect(usedNumbers(fields)).toEqual(new Set([7, 8, 9]))
  })
})

describe('addedNumber', () => {
  const place = { app: 'name: atelier', within: ['tables'], used: new Set<number>() }

  test('is a whole number in the range, the same for the same app, place and name', () => {
    const id = addedNumber(place, 'quotes')
    expect(inRange(id)).toBe(true)
    expect(addedNumber(place, 'quotes')).toBe(id)
    expect(addedNumber({ ...place, app: 'name: other' }, 'quotes')).not.toBe(id)
    expect(addedNumber({ ...place, within: ['tables', 'clients', 'fields'] }, 'quotes')).not.toBe(
      id
    )
    expect(addedNumber(place, 'quotes_2')).not.toBe(id)
  })

  test('is worked out the same way on every machine: a known app gives a known number', () => {
    expect(addedNumber(place, 'quotes')).toBe(1_936_985_616)
  })

  test('takes the next free number when the file uses it, coming back to the start of the range', () => {
    const id = addedNumber(place, 'quotes')
    expect(addedNumber({ ...place, used: new Set([id, id + 1]) }, 'quotes')).toBe(id + 2)
    const toTheEnd = Array.from({ length: 3 }, (_, index) => ADDED_NUMBER_MAX - index)
    const names = Array.from({ length: 50 }, (_, index) => `name_${index}`)
    const all = names.map((name) => addedNumber({ ...place, used: new Set(toTheEnd) }, name))
    expect(all.every(inRange)).toBe(true)
  })
})

describe('identityOfAddedField', () => {
  test('keeps the plain name when nothing holds it', () => {
    const added = identityOfAddedField(into(), 'clients', 'note')
    expect(added.name).toBe('note')
    expect(inRange(added.id)).toBe(true)
    expect(identityOfAddedField(into(), 'clients', 'note')).toEqual(added)
  })

  test('takes the next name when the database or the file holds the plain one', () => {
    const stored = held({ clients: ['id', 'company', 'email', 'Note'] })
    expect(identityOfAddedField(into({ stored }), 'clients', 'note').name).toBe('note_2')
    expect(identityOfAddedField(into({ stored }), 'clients', 'email').name).toBe('email_2')
    const more = held({ clients: ['note', 'note_2'] })
    expect(identityOfAddedField(into({ stored: more }), 'clients', 'note').name).toBe('note_3')
  })

  test('reads the columns of the table it goes in only, its base table included', () => {
    const stored = held({ clients: [], clients_base: ['total'], invoices: ['note'] })
    expect(identityOfAddedField(into({ stored }), 'clients', 'note').name).toBe('note')
    expect(identityOfAddedField(into({ stored }), 'clients', 'total').name).toBe('total_2')
  })

  test('a column every table has by itself is not one a detail left', () => {
    const stored = held({ clients: ['id', 'created_at', 'updated_at', 'deleted_at'] })
    expect(identityOfAddedField(into({ stored }), 'clients', 'created_at').name).toBe('created_at')
  })

  test('the number is free in the file, unnumbered details counted', () => {
    const first = identityOfAddedField(into(), 'clients', 'note').id
    // One written just below: the unnumbered one after it is given the very number.
    const fields = [
      { id: first - 1, name: 'company', type: 'single-line-text' },
      { name: 'email', type: 'email' },
    ]
    const added = identityOfAddedField(
      into({ tables: [{ ...CLIENTS, fields }] }),
      'clients',
      'note'
    )
    expect(added.id).toBe(first + 1)
  })

  test('the same file over other columns gives another number', () => {
    const before = identityOfAddedField(into({ stored: held({ clients: [] }) }), 'clients', 'note')
    const after = identityOfAddedField(
      into({ stored: held({ clients: ['comment'] }) }),
      'clients',
      'note'
    )
    expect(after.name).toBe('note')
    expect(after.id).not.toBe(before.id)
  })

  test('a database that cannot be read: the name carries its number', () => {
    const added = identityOfAddedField(into({ stored: { kind: 'unread' } }), 'clients', 'note')
    expect(added.name).toBe(`note_${added.id}`)
  })

  test('a table renamed since the database took it: the columns under its number are taken', () => {
    const customers = { ...CLIENTS, name: 'customers' }
    const stored = held({ clients: ['id', 'note'] }, [{ name: 'clients', number: '1' }])
    const added = identityOfAddedField(into({ tables: [customers], stored }), 'customers', 'note')
    expect(added.name).toBe('note_2')
    // The number is another table's now, or the file writes none: nothing is taken from it.
    const moved = [
      { ...customers, id: 1 },
      { ...CLIENTS, id: 2 },
    ]
    const unnumbered = [{ name: 'customers', fields: CLIENTS.fields }]
    for (const tables of [moved, unnumbered])
      expect(identityOfAddedField(into({ tables, stored }), 'customers', 'note').name).toBe('note')
  })

  test('a name or a number a saved version holds is taken, whatever the database says', () => {
    const { id } = identityOfAddedField(into({ stored: saved([]) }), 'clients', 'note')
    const note = { id, name: 'remark', type: 'long-text' }
    const versions = [[{ ...CLIENTS, fields: [...CLIENTS.fields, note] }]]
    for (const stored of [held({ clients: ['id'] }), { kind: 'none' } as const]) {
      const added = identityOfAddedField(
        into({ stored: saved(versions, stored) }),
        'clients',
        'remark'
      )
      expect(added.name).toBe('remark_2')
    }
    const unread = saved(versions, { kind: 'unread' })
    const added = identityOfAddedField(into({ stored: unread }), 'clients', 'remark')
    expect(added.name).toBe(`remark_${added.id}`)
    expect(added.id).not.toBe(id)
  })

  test('a saved number is passed over, and one of a renamed table counts', () => {
    const plain = into({ stored: saved([[CLIENTS]]) })
    const first = identityOfAddedField(plain, 'clients', 'note')
    const taken = (name: string) =>
      into({
        // The same names were held, so the digest is the same and lands on the taken number.
        stored: saved([
          [
            {
              ...CLIENTS,
              name,
              fields: [{ id: first.id, name: 'company' }, ...CLIENTS.fields.slice(1)],
            },
          ],
        ]),
      })
    expect(identityOfAddedField(taken('clients'), 'clients', 'note').id).toBe(first.id + 1)
    expect(identityOfAddedField(taken('customers'), 'clients', 'note').id).toBe(first.id + 1)
  })

  test('the same file after another version was saved gives another number', () => {
    expect(noteAfter('one')).toEqual(noteAfter('one'))
    expect(noteAfter('one').name).toBe(noteAfter('two').name)
    expect(noteAfter('one').id).not.toBe(noteAfter('two').id)
  })

  test('a name of 63 characters still gets its suffix', () => {
    const long = 'a'.repeat(63)
    const stored = held({ clients: [long] })
    const added = identityOfAddedField(into({ stored }), 'clients', long)
    expect(added.name).toBe(`${'a'.repeat(61)}_2`)
    const unread = identityOfAddedField(into({ stored: { kind: 'unread' } }), 'clients', long)
    expect(unread.name).toHaveLength(63)
    expect(unread.name.endsWith(`_${unread.id}`)).toBe(true)
    const cutAtUnderscore = `${'a'.repeat(60)}_bc`
    const again = held({ clients: [cutAtUnderscore] })
    expect(identityOfAddedField(into({ stored: again }), 'clients', cutAtUnderscore).name).toBe(
      `${'a'.repeat(60)}_2`
    )
  })
})

describe('namesOfAddedFields', () => {
  test('keeps each plain name that is free, and none is the same as another', () => {
    expect(namesOfAddedFields(into(), 'clients', ['note', 'phone'])).toEqual(['note', 'phone'])
    const stored = held({ clients: ['id', 'company', 'email', 'note'] })
    expect(namesOfAddedFields(into({ stored }), 'clients', ['note', 'note_2', 'phone'])).toEqual([
      'note_3',
      'note_2',
      'phone',
    ])
    expect(namesOfAddedFields(into(), 'clients', ['note'], new Set(['note']))).toEqual(['note_2'])
  })

  test('a database that cannot be read: each name carries a number', () => {
    const [name] = namesOfAddedFields(into({ stored: { kind: 'unread' } }), 'clients', ['note'])
    expect(name).toMatch(/^note_\d+$/)
  })
})

describe('numbersOfAddedFields', () => {
  test('gives each a number of its own that no saved version of the table used', () => {
    const [first] = numbersOfAddedFields(into(), 'clients', ['note'])
    const numbers = numbersOfAddedFields(into(), 'clients', ['note', 'phone', 'note'])
    expect(numbers[0]).toBe(first)
    expect(new Set(numbers).size).toBe(3)
    expect(numbers.every(inRange)).toBe(true)
    const before = {
      ...CLIENTS,
      fields: [...CLIENTS.fields, { id: first, name: 'gone', type: 'email' }],
    }
    expect(
      numbersOfAddedFields(into({ stored: saved([[before]]) }), 'clients', ['note'])
    ).not.toContain(first)
  })
})

describe('identitiesOfAddedTables', () => {
  test('no two of one call share a number or a name', () => {
    const stored = held({ note: ['id'] })
    const added = identitiesOfAddedTables(into({ stored }), ['note', 'note_2', 'quotes'])
    expect(added.map((one) => one.name)).toEqual(['note_3', 'note_2', 'quotes'])
    expect(new Set(added.map((one) => one.id)).size).toBe(3)
  })

  test('a name kept for something else is taken', () => {
    const reserved = new Set(['quotes'])
    expect(identitiesOfAddedTables(into({ reserved }), ['quotes'])[0]?.name).toBe('quotes_2')
  })

  test('a name the app ever used is taken, whether or not the database still holds it', () => {
    const used = held({ clients: ['id'] }, ['clients', 'quotes'])
    expect(identitiesOfAddedTables(into({ stored: used }), ['quotes'])[0]?.name).toBe('quotes_2')
    const view = held({ quotes_base: ['id'] })
    expect(identitiesOfAddedTables(into({ stored: view }), ['quotes'])[0]?.name).toBe('quotes_2')
  })

  test('a name or a number a saved version or a migration holds is taken', () => {
    const quotes = { id: 7, name: 'quotes', fields: [] }
    const stored = saved([[CLIENTS, quotes]])
    const [added] = identitiesOfAddedTables(into({ stored }), ['quotes'])
    expect(added?.name).toBe('quotes_2')
    const [plain] = identitiesOfAddedTables(into({ stored }), ['visits'])
    const numbered = saved([[CLIENTS, { ...quotes, id: plain?.id }]])
    const recorded = held({}, [{ name: 'quotes', number: String(plain?.id) }])
    for (const names of [numbered, saved([[CLIENTS]], recorded)])
      expect(identitiesOfAddedTables(into({ stored: names }), ['visits'])[0]?.id).toBe(
        (plain?.id ?? 0) + 1
      )
  })

  test('a database that cannot be read: each name carries its number', () => {
    const added = identitiesOfAddedTables(into({ stored: { kind: 'unread' } }), ['quotes', 'notes'])
    expect(added.map((one) => one.name)).toEqual(
      added.map((one, index) => `${['quotes', 'notes'][index]}_${one.id}`)
    )
  })
})

describe('identitiesOfImportedTables', () => {
  test('a new table takes a free name; one the file holds keeps it, to be compared', () => {
    const stored = held({ clients: ['id'] }, ['clients', 'quotes'])
    const added = identitiesOfImportedTables(into({ stored }), ['clients', 'quotes'])
    expect(added.map((one) => one.name)).toEqual(['clients', 'quotes_2'])
    expect(added.map((one) => one.plain)).toEqual(['clients', 'quotes'])
  })

  test('importing the same source again finds the table the first run added', () => {
    const stored = held({ quotes_2: ['id'] }, ['quotes', 'quotes_2'])
    const tables = [CLIENTS, { id: 1_500_000_000, name: 'quotes_2', fields: [] }]
    const added = identitiesOfImportedTables(into({ stored, tables }), ['quotes'])
    expect(added[0]?.name).toBe('quotes_2')
  })

  test('a database that cannot be read, twice: the second run finds the name with its number', () => {
    const unread = into({ stored: { kind: 'unread' } })
    const [first] = identitiesOfImportedTables(unread, ['quotes'])
    expect(first?.name).toBe(`quotes_${first?.id}`)
    const tables = [CLIENTS, { id: first?.id, name: first?.name, fields: [] }]
    const again = identitiesOfImportedTables({ ...unread, tables }, ['quotes'])
    expect(again[0]?.name).toBe(first?.name)
  })

  test('the tables the same run adds beside these are taken', () => {
    const alongside = [
      { id: addedNumber({ app: '', within: ['tables'], used: new Set() }, 'a'), name: 'b' },
    ]
    const added = identitiesOfImportedTables({ ...EMPTY_APP, alongside }, ['a', 'b'])
    expect(added.map((one) => one.name)).toEqual(['a', 'b_2'])
    expect(added[0]?.id).toBe((alongside[0]?.id ?? 0) + 1)
  })
})

describe('importedTableKeys', () => {
  test('says how the table is shown only when its stored name is not the plain one', () => {
    expect(importedTableKeys({ id: 5, name: 'quotes', plain: 'quotes' }, 'Quotes')).toEqual({
      id: 5,
      name: 'quotes',
    })
    expect(importedTableKeys({ id: 5, name: 'quotes_2', plain: 'quotes' }, 'Quotes')).toEqual({
      id: 5,
      name: 'quotes_2',
      labelPlural: 'Quotes',
    })
  })
})
