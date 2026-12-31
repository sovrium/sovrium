/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateColumnDisplayFields } from './column-display-field-validation'

const configWith = (
  columns: readonly Record<string, unknown>[],
  dataSource: Record<string, unknown> = { table: 'correspondances' }
) => ({
  name: 'app',
  tables: [
    { name: 'channels', fields: [{ name: 'name', type: 'single-line-text' }] },
    {
      name: 'correspondances',
      fields: [
        { name: 'subject', type: 'single-line-text' },
        { name: 'channel', type: 'relationship', relatedTable: 'channels' },
      ],
    },
  ],
  pages: [{ name: 'p', path: '/', components: [{ type: 'table', dataSource, columns }] }],
})

describe('validateColumnDisplayFields', () => {
  test('accepts a displayField naming a field of the related table', () => {
    expect(
      validateColumnDisplayFields(configWith([{ field: 'channel', displayField: 'name' }]))
    ).toEqual([])
  })

  test('refuses a displayField on a field that is not a relationship', () => {
    const [error] = validateColumnDisplayFields(
      configWith([{ field: 'subject', displayField: 'name' }])
    )
    expect(error).toContain("column 'subject'")
    expect(error).toContain('relationship')
  })

  test('refuses a displayField the related table does not have, naming it', () => {
    const [error] = validateColumnDisplayFields(
      configWith([{ field: 'channel', displayField: 'nom' }])
    )
    expect(error).toContain("'nom'")
    expect(error).toContain("column 'channel'")
    expect(error).toContain("'channels'")
    expect(error).toContain('Available: name')
  })

  test('leaves unknown columns, unknown tables and system sources to other rules', () => {
    expect(
      validateColumnDisplayFields(configWith([{ field: 'ghost', displayField: 'name' }]))
    ).toEqual([])
    expect(
      validateColumnDisplayFields(
        configWith([{ field: 'channel', displayField: 'nom' }], { table: 'missing' })
      )
    ).toEqual([])
    expect(
      validateColumnDisplayFields(
        configWith([{ field: 'channel', displayField: 'nom' }], { system: { endpoint: '/x' } })
      )
    ).toEqual([])
  })

  test('ignores columns that name no displayField', () => {
    expect(validateColumnDisplayFields(configWith([{ field: 'subject' }]))).toEqual([])
    expect(validateColumnDisplayFields(undefined)).toEqual([])
  })

  test("accepts a secondaryField naming a field of the grid's own table", () => {
    expect(
      validateColumnDisplayFields(configWith([{ field: 'subject', secondaryField: 'channel' }]))
    ).toEqual([])
  })

  test("refuses a secondaryField the grid's table does not have, naming it", () => {
    const [error] = validateColumnDisplayFields(
      configWith([{ field: 'subject', secondaryField: 'code' }])
    )
    expect(error).toContain("secondaryField 'code'")
    expect(error).toContain("column 'subject'")
    expect(error).toContain('Available: subject, channel')
  })
})
