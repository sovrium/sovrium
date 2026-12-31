/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isReadOnlyStatement } from './read-only-statement'

describe('isReadOnlyStatement', () => {
  test('a plain select, a CTE select and a select behind a comment only read', () => {
    expect(isReadOnlyStatement('SELECT * FROM "products" WHERE "id" = $1')).toBe(true)
    expect(isReadOnlyStatement('with t as (select 1) select * from t')).toBe(true)
    expect(isReadOnlyStatement('/* list */ -- page\n  select count(*) from products')).toBe(true)
  })

  test('a write, a data-modifying CTE and DDL do not', () => {
    expect(isReadOnlyStatement('INSERT INTO products (title) VALUES ($1)')).toBe(false)
    expect(isReadOnlyStatement('UPDATE products SET title = $1')).toBe(false)
    expect(
      isReadOnlyStatement('WITH moved AS (DELETE FROM a RETURNING *) SELECT * FROM moved')
    ).toBe(false)
    expect(isReadOnlyStatement('CREATE TABLE x (id int)')).toBe(false)
    expect(isReadOnlyStatement('BEGIN')).toBe(false)
  })

  test('a select that creates a table (SELECT … INTO) does not', () => {
    expect(isReadOnlyStatement('SELECT * INTO archived_products FROM products')).toBe(false)
  })

  test('a select that locks rows or has an effect does not', () => {
    expect(isReadOnlyStatement('SELECT * FROM products FOR UPDATE')).toBe(false)
    expect(isReadOnlyStatement('select * from products for no key update skip locked')).toBe(false)
    expect(isReadOnlyStatement('SELECT * FROM products FOR SHARE')).toBe(false)
    expect(isReadOnlyStatement("SELECT nextval('products_id_seq')")).toBe(false)
    expect(isReadOnlyStatement('SELECT pg_advisory_xact_lock(42)')).toBe(false)
    expect(isReadOnlyStatement("SELECT pg_notify('c', 'x')")).toBe(false)
    expect(isReadOnlyStatement("SELECT set_config('app.user', $1, true)")).toBe(false)
  })
})
