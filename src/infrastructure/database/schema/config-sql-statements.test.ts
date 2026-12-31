/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { helperRefusalSentence } from './config-sql-statements'

const orders = { name: 'orders', constraints: [{ name: 'positive', check: 'amount > 0' }] }

describe('helperRefusalSentence (a second statement the database found)', () => {
  test('names the view a CREATE VIEW carries', () => {
    expect(
      helperRefusalSentence('CREATE MATERIALIZED VIEW "totals" AS SELECT 1; SELECT 2', orders)
    ).toBe(
      `The view "totals" of table "orders" has a query holding more than one statement: a view's query is one SELECT, which may end with one semicolon.`
    )
  })

  test('names the check constraint an ALTER TABLE adds, or the table carries', () => {
    expect(
      helperRefusalSentence(
        'ALTER TABLE orders ADD CONSTRAINT positive CHECK (amount > 0) NOT VALID',
        orders
      )
    ).toBe(
      'The check constraint "positive" of table "orders" holds more than one statement: a check is one condition.'
    )
    expect(helperRefusalSentence('CREATE TABLE orders (amount int)', orders)).toContain(
      'The check constraint "positive" of table "orders"'
    )
  })

  test('names the index a CREATE INDEX carries', () => {
    expect(
      helperRefusalSentence(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_amount ON orders (amount) WHERE x',
        orders
      )
    ).toBe(
      'The index "idx_amount" of table "orders" has a where condition holding more than one statement: a condition is one expression.'
    )
  })
})
