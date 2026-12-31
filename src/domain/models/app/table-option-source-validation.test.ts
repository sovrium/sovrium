/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateTableOptionSourceBinding } from './table-option-source-validation'

const tables = [{ name: 'programmes', fields: [{ name: 'name' }, { name: 'code' }] }]

describe('validateTableOptionSourceBinding', () => {
  test('accepts a binding over declared columns, and the implicit id', () => {
    expect(
      validateTableOptionSourceBinding({ table: 'programmes', displayField: 'name' }, tables, 'S')
    ).toBeUndefined()
    expect(
      validateTableOptionSourceBinding(
        { table: 'programmes', displayField: 'code', valueField: 'id' },
        tables,
        'S'
      )
    ).toBeUndefined()
  })

  test('names an unknown table, and lists the declared ones', () => {
    expect(
      validateTableOptionSourceBinding({ table: 'programs', displayField: 'name' }, tables, 'S')
    ).toBe(
      "S references table 'programs' which is not declared in app.tables[]. Available tables: programmes"
    )
  })

  test('says so when no table is declared at all', () => {
    expect(validateTableOptionSourceBinding({ table: 'x', displayField: 'y' }, [], 'S')).toContain(
      'No tables are declared'
    )
  })

  test('names an unknown displayField and an unknown valueField', () => {
    expect(
      validateTableOptionSourceBinding({ table: 'programmes', displayField: 'title' }, tables, 'S')
    ).toBe("S displayField 'title' does not exist on table 'programmes'")
    expect(
      validateTableOptionSourceBinding(
        { table: 'programmes', displayField: 'name', valueField: 'slug' },
        tables,
        'S'
      )
    ).toBe("S valueField 'slug' does not exist on table 'programmes'")
  })
})
