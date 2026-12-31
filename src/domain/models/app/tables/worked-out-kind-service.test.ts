/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formulaStoredKind,
  plainStoredKind,
  workedOutKindOf,
  type WorkedOutTable,
} from './worked-out-kind-service'

const clients: WorkedOutTable = {
  name: 'clients',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'credit', type: 'decimal' },
    { name: 'active', type: 'checkbox' },
    { name: 'since', type: 'date' },
    { name: 'seen', type: 'datetime' },
    { name: 'opens', type: 'time' },
    { name: 'tags', type: 'multi-select' },
    { name: 'half', type: 'formula', formula: 'credit / 2', resultType: 'number' },
    { name: 'parent', type: 'relationship', relatedTable: 'clients' },
    { name: 'parent_since', type: 'lookup', relationshipField: 'parent', relatedField: 'since' },
  ],
}

const orders = (relationType: string | undefined = 'many-to-one'): WorkedOutTable => ({
  name: 'orders',
  fields: [{ name: 'client', type: 'relationship', relatedTable: 'clients', relationType }],
})

const lookupOf = (relatedField: string, relationType?: string) =>
  workedOutKindOf(
    { name: 'copied', type: 'lookup', relationshipField: 'client', relatedField },
    orders(relationType),
    [clients]
  )

const rollupOf = (aggregation: string | undefined, relatedField: string) =>
  workedOutKindOf(
    { name: 'summed', type: 'rollup', relationshipField: 'client', relatedField, aggregation },
    orders('one-to-many'),
    [clients]
  )

const spending = (resultType: string | undefined): WorkedOutTable => ({
  name: 'spending',
  fields: [
    { name: 'total', type: 'rollup', relationshipField: 'client', relatedField: 'credit' },
    { name: 'twice', type: 'formula', formula: 'total * 2', resultType },
  ],
})

const spendingKindOf = (resultType: string | undefined) =>
  workedOutKindOf(
    { name: 'twice', type: 'formula', formula: 'total * 2', resultType },
    spending(resultType),
    []
  )

/** The kind of a formula over plain columns, which its own column keeps. */
const storedKindOf = (resultType: string | undefined) => {
  const half = { name: 'half', type: 'formula', formula: 'credit / 2', resultType }
  return workedOutKindOf(half, { name: 'c', fields: [half] }, [])
}

describe('formulaStoredKind', () => {
  test.each([
    ['number', 'number'],
    ['Decimal', 'number'],
    ['INT', 'number'],
    ['boolean', 'yes-no'],
    ['date', 'day'],
    ['datetime', 'instant'],
    ['timestamp', 'instant'],
    ['text', 'text'],
    ['currency', 'text'],
    ['percentage', 'text'],
    [undefined, 'text'],
    ['text[]', 'unknown'],
  ] as const)('a result type %p is kept as %s', (resultType, kind) => {
    expect(formulaStoredKind(resultType)).toBe(kind)
  })
})

describe('plainStoredKind', () => {
  test.each([
    ['currency', 'number'],
    ['duration', 'number'],
    ['checkbox', 'yes-no'],
    ['date', 'day'],
    ['created-at', 'instant'],
    ['email', 'text'],
    ['time', 'time'],
    ['json', 'unknown'],
  ] as const)('a %s is kept as %s', (type, kind) => {
    expect(plainStoredKind({ name: 'f', type })).toBe(kind)
  })
})

describe('workedOutKindOf', () => {
  test('a plain field has none', () => {
    expect(
      workedOutKindOf({ name: 'title', type: 'single-line-text' }, clients, [])
    ).toBeUndefined()
  })

  test('a lookup through a link to one record keeps the kind of the field it copies', () => {
    expect(lookupOf('title')).toBe('text')
    expect(lookupOf('credit')).toBe('number')
    expect(lookupOf('active')).toBe('yes-no')
    expect(lookupOf('since', 'one-to-one')).toBe('day')
    expect(lookupOf('seen')).toBe('instant')
    expect(lookupOf('half')).toBe('number')
    expect(lookupOf('parent_since')).toBe('day')
    expect(lookupOf('parent')).toBe('key')
    expect(lookupOf('id')).toBe('key')
  })

  test('a time of day keeps its kind, a list is not compared', () => {
    expect(lookupOf('opens')).toBe('time')
    expect(rollupOf('MIN', 'opens')).toBe('time')
    expect(lookupOf('tags')).toBe('unknown')
  })

  test('values joined together are a text, a single number the text of that number', () => {
    expect(lookupOf('credit', 'many-to-many')).toBe('read:text')
    expect(lookupOf('since', 'one-to-many')).toBe('text')
    expect(lookupOf('missing', 'one-to-many')).toBe('text')
  })

  test('a rollup is a number, an extreme the kind of the field it reads', () => {
    expect(rollupOf(undefined, 'credit')).toBe('number')
    expect(rollupOf('count', 'title')).toBe('number')
    expect(rollupOf('MAX', 'since')).toBe('day')
    expect(rollupOf('min', 'seen')).toBe('instant')
    expect(rollupOf('MIN', 'title')).toBe('text')
    expect(rollupOf('MAX', 'id')).toBe('unknown')
    expect(rollupOf('ARRAYUNIQUE', 'title')).toBe('unknown')
  })

  test('a formula over linked records is read as the kind it declares, and says when it declares none', () => {
    expect(spendingKindOf('number')).toBe('read:number')
    expect(spendingKindOf('boolean')).toBe('read:yes-no')
    expect(spendingKindOf('date')).toBe('read:day')
    expect(spendingKindOf('text')).toBe('read:text')
    expect(spendingKindOf('Currency')).toBe('read:number')
    expect(spendingKindOf('percentage')).toBe('read:number')
    expect(spendingKindOf('money')).toBe('undeclared')
    expect(spendingKindOf(undefined)).toBe('undeclared')
  })

  test('a stored formula keeps the kind of its column, less one whose column is only a text', () => {
    expect(storedKindOf('number')).toBe('number')
    expect(storedKindOf('text')).toBe('read:text')
    expect(storedKindOf('currency')).toBe('read:number')
    expect(storedKindOf(undefined)).toBe('undeclared')
  })

  test('a copy, and an extreme, of a formula read as a kind are read as it too', () => {
    const reading = { ...spending('number'), name: 'spending' }
    const bills: WorkedOutTable = {
      name: 'bills',
      fields: [{ name: 'to', type: 'relationship', relatedTable: 'spending' }],
    }
    const twice = { relationshipField: 'to', relatedField: 'twice' }
    const copied = { name: 'copied', type: 'lookup', ...twice }
    const greatest = { name: 'greatest', type: 'rollup', aggregation: 'MAX', ...twice }
    expect(workedOutKindOf(copied, bills, [bills, reading])).toBe('read:number')
    expect(workedOutKindOf(greatest, bills, [bills, reading])).toBe('read:number')
  })

  test('without the tables it reads, or through a field they do not hold, the kind is unknown', () => {
    const copied = {
      name: 'c',
      type: 'lookup',
      relationshipField: 'client',
      relatedField: 'credit',
    }
    expect(workedOutKindOf(copied, orders(), undefined)).toBe('unknown')
    expect(workedOutKindOf(copied, orders(), [])).toBe('unknown')
    expect(lookupOf('missing')).toBe('unknown')
  })

  test('two lookups copying each other are not followed for ever', () => {
    const looped: WorkedOutTable = {
      name: 'looped',
      fields: [
        { name: 'next', type: 'relationship', relatedTable: 'looped' },
        { name: 'copy', type: 'lookup', relationshipField: 'next', relatedField: 'copy' },
      ],
    }
    const copy = { name: 'copy', type: 'lookup', relationshipField: 'next', relatedField: 'copy' }
    expect(workedOutKindOf(copy, looped, [looped])).toBe('unknown')
  })
})
