/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isHiddenColumnOf,
  isHiddenEngineColumn,
  withoutHiddenEngineColumns,
  withoutOrganization,
} from './hidden-engine-column-service'

describe('the hidden engine columns', () => {
  test('are the hand colours and the sheet summaries, never a field', () => {
    expect(isHiddenEngineColumn('_cell_colors')).toBe(true)
    expect(isHiddenEngineColumn('_sheet_summaries')).toBe(true)
    expect(isHiddenEngineColumn('workbook')).toBe(false)
  })

  test('count the organisation of a customer record, never a field an app gave that name', () => {
    const app = { auth: { organizations: { sharedTables: ['plans'] } } }
    expect(isHiddenColumnOf(app, 'invoices', 'organization_id')).toBe(true)
    expect(isHiddenColumnOf(app, 'invoices', '_cell_colors')).toBe(true)
    expect(isHiddenColumnOf(app, 'invoices', 'total')).toBe(false)
    expect(isHiddenColumnOf(app, 'plans', 'organization_id')).toBe(false)
    expect(isHiddenColumnOf({ auth: {} }, 'invoices', 'organization_id')).toBe(false)
  })

  test('are dropped from a stored row, every field kept', () => {
    const row = { id: 1, line: 'Rent', _cell_colors: '{}', _sheet_summaries: '{}' }
    expect(withoutHiddenEngineColumns(row)).toEqual({ id: 1, line: 'Rent' })
  })

  test('a row without them comes back as it came', () => {
    const row = { id: 1, line: 'Rent' }
    expect(withoutHiddenEngineColumns(row)).toBe(row)
  })
})

describe('withoutOrganization', () => {
  const app = {
    auth: { organizations: { sharedTables: ['plans'] } },
    tables: [{ name: 'invoices' }, { name: 'plans' }],
  } as unknown as Parameters<typeof withoutOrganization>[1] extends infer O
    ? O extends { readonly app?: infer A }
      ? NonNullable<A>
      : never
    : never
  const row = { id: 1, organization_id: 'org-a' }

  test('takes the column the engine keeps out of the row of an organisation', () => {
    expect(withoutOrganization(row, { app, tableName: 'invoices' })).toEqual({ id: 1 })
  })

  test('leaves a field of that name an app declares itself', () => {
    expect(withoutOrganization(row, { app, tableName: 'plans' })).toBe(row)
    expect(withoutOrganization(row, undefined)).toBe(row)
  })
})
