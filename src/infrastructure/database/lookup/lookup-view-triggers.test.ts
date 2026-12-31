/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { generateInsertTrigger, INSERTED_ID_SETTING } from './lookup-view-triggers'

describe('generateInsertTrigger — the id a view-backed insert returns (PostgreSQL)', () => {
  const [functionSql = ''] = generateInsertTrigger('products', 'products_base', ['name', 'price'])

  test('writes the base row id into NEW, so the view RETURNING id carries it', () => {
    expect(functionSql).toContain('INSERT INTO products_base (name, price)')
    expect(functionSql).toContain('VALUES (NEW.name, NEW.price)')
    expect(functionSql).toContain('RETURNING id INTO NEW.id;')
    expect(functionSql).toContain('RETURN NEW;')
  })

  test('still records the id in the transaction setting, read from NEW.id', () => {
    expect(functionSql).toContain(
      `PERFORM set_config('${INSERTED_ID_SETTING}', NEW.id::text, true);`
    )
    expect(functionSql).not.toContain('DECLARE')
  })

  test('emits the function, then drops and creates the INSTEAD OF INSERT trigger', () => {
    const statements = generateInsertTrigger('products', 'products_base', ['name'])
    expect(statements).toHaveLength(3)
    expect(statements[1]).toBe('DROP TRIGGER IF EXISTS products_insert_trigger ON products')
    expect(statements[2]).toContain('INSTEAD OF INSERT ON products')
    expect(statements[2]).toContain('EXECUTE FUNCTION products_instead_of_insert()')
  })
})
