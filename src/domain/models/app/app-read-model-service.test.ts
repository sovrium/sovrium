/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  bucketZoneOf,
  computedFormulaReads,
  currentUserPathOf,
  paramNameOf,
  queryOutputColumns,
  readModelLinkOf,
} from './app-read-model-service'
import type { ReadModelQuery } from './read-models'
import type { App, Table } from '@/domain/models/app'

const INVOICES = {
  name: 'invoices',
  fields: [
    { id: 1, name: 'amount', type: 'integer' },
    { id: 2, name: 'margin', type: 'integer' },
    {
      id: 3,
      name: 'client',
      type: 'relationship',
      relatedTable: 'clients',
      relationType: 'many-to-one',
    },
  ],
} as unknown as Table

const CLIENTS = {
  name: 'clients',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' },
    {
      id: 2,
      name: 'invoices',
      type: 'relationship',
      relatedTable: 'invoices',
      relationType: 'one-to-many',
      foreignKey: 'client',
    },
    {
      id: 3,
      name: 'tags',
      type: 'relationship',
      relatedTable: 'invoices',
      relationType: 'many-to-many',
    },
  ],
} as unknown as Table

const APP = { name: 'ledger', tables: [INVOICES, CLIENTS] } as unknown as App

describe('readModelLinkOf', () => {
  test('reads a link to one record on the base row, a link to several on the linked rows', () => {
    expect(readModelLinkOf(APP, INVOICES, 'client')).toMatchObject({
      kind: 'to-one',
      column: 'client',
    })
    expect(readModelLinkOf(APP, CLIENTS, 'invoices')).toMatchObject({
      kind: 'to-many',
      column: 'client',
    })
  })

  test('follows a many-to-many link through the link table its field keeps', () => {
    expect(readModelLinkOf(APP, CLIENTS, 'tags')).toMatchObject({
      kind: 'many-to-many',
      linkTable: 'clients_invoices',
    })
  })

  test('refuses what is not a relationship', () => {
    expect(readModelLinkOf(APP, CLIENTS, 'name')).toContain('not a relationship')
  })
})

describe('computedFormulaReads', () => {
  test('names the fields a formula reads', () => {
    expect(computedFormulaReads('margin * 100 / amount', INVOICES)).toEqual({
      reads: ['margin', 'amount'],
    })
    expect(computedFormulaReads("CONCAT(amount, ' margin ')", INVOICES)).toEqual({
      reads: ['amount'],
    })
  })

  test('refuses another table, a query keyword, an aggregate, a separator and a comment', () => {
    for (const formula of [
      '"salary" * 2',
      'salary * 2',
      '(SELECT salary FROM payroll)',
      'SUM(amount)',
      'amount; DROP TABLE invoices',
      'amount -- note',
    ]) {
      expect(computedFormulaReads(formula, INVOICES)).toHaveProperty('refusal')
    }
  })

  test('refuses a function outside the formula functions, whatever text hides it', () => {
    for (const formula of [
      'pg_sleep(1)',
      "$$'$$ || pg_sleep(1) || $$'$$",
      "E'\\'' || pg_sleep(1) || ''",
      "set_config('x', 'y', false)",
      "pg_read_file('/etc/passwd')",
      "load_extension('x')",
      "readfile('x')",
      'nextval(amount)',
      '"amount"(1)',
      'amount + ?',
      'amount + $1',
      'amount + :name',
      'amount + @name',
      'amount + été(1)',
    ]) {
      expect(computedFormulaReads(formula, INVOICES)).toHaveProperty('refusal')
    }
  })

  test('keeps the casts, text and quoted names a formula legitimately writes', () => {
    expect(computedFormulaReads("amount::text || ' €'", INVOICES)).toEqual({
      reads: ['amount'],
    })
    expect(computedFormulaReads('"amount" * 2', INVOICES)).toEqual({ reads: ['amount'] })
  })
})

describe('references and columns', () => {
  test('reads a $params and a $currentUser reference', () => {
    expect(paramNameOf('$params.client')).toBe('client')
    expect(paramNameOf('client')).toBeUndefined()
    expect(currentUserPathOf('$currentUser.id')).toBe('id')
  })

  test('lists the columns of an answer in order', () => {
    const model = {
      name: 'm',
      kind: 'query',
      table: 'invoices',
      groupBy: ['client'],
      fields: ['margin'],
      metrics: [{ name: 'total', op: 'sum', field: 'amount' }],
    } as ReadModelQuery
    expect(queryOutputColumns(model)).toEqual(['client', 'margin', 'total'])
  })
})

/** The invoices, sent at a date-time field naming `timeZone`. */
const stamped = (timeZone: string) =>
  ({
    name: 'invoices',
    fields: [{ id: 1, name: 'sent_at', type: 'datetime', timeZone }],
  }) as unknown as Table

/** The zone `sent_at` is cut in, on an instance in New York. */
const zoneOf = (timeZone: string) => {
  const table = stamped(timeZone)
  return bucketZoneOf({ tables: [table] } as unknown as App, table, 'sent_at', 'America/New_York')
}

describe('bucketZoneOf', () => {
  test("cuts in the field's own zone, the instance's for local, and UTC for a zone that is not one", () => {
    expect(zoneOf('Europe/Paris')).toBe('Europe/Paris')
    expect(zoneOf('local')).toBe('America/New_York')
    expect(zoneOf('Europe/Pariss')).toBe('UTC')
  })
})
