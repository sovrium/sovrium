/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { formFields } from '../data/form'
import { dataBoundFields } from './data-bound'

describe('dataBoundFields', () => {
  test('contains expected field keys', () => {
    expect(dataBoundFields).toHaveProperty('dataSource')
    expect(dataBoundFields).toHaveProperty('autoSave')
    expect(dataBoundFields).not.toHaveProperty('search')
  })
})

describe('dataBoundFields.dataSource (lifted DB-table | system union)', () => {
  // Isolate the `dataSource` field so the decode result is unambiguous (the rest
  // of a real component config — core/responsive/visibility fields — is irrelevant
  // to which data-source shapes the field accepts).
  const decode = Schema.decodeUnknownSync(Schema.Struct({ dataSource: dataBoundFields.dataSource }))

  test('accepts a DB-table data source ({ table, ... })', () => {
    const result = decode({
      dataSource: { table: 'orders', filter: [{ field: 'status', operator: 'eq', value: 'open' }] },
    })
    if (result.dataSource === undefined || !('table' in result.dataSource)) {
      throw new Error('expected a DB-table data source')
    }
    expect(result.dataSource.table).toBe('orders')
  })

  test('accepts a system read-endpoint data source ({ system: { endpoint, ... } })', () => {
    const result = decode({
      dataSource: {
        system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items', totalKey: 'total' },
      },
    })
    if (result.dataSource === undefined || !('system' in result.dataSource)) {
      throw new Error('expected a system data source')
    }
    expect(result.dataSource.system.endpoint).toBe('/api/admin/automations/runs')
    expect(result.dataSource.system.rowsKey).toBe('items')
  })

  test('a system source carries no `table` key — app.tables cross-validation is skipped', () => {
    const result = decode({
      dataSource: { system: { endpoint: '/api/admin/automations/runs' } },
    })
    expect(result.dataSource !== undefined && 'table' in result.dataSource).toBe(false)
  })
})

describe('form.dataSource write-surface guard (DB-only override)', () => {
  // `form` overrides the lifted union back to the DB-only `DataSourceSchema`.
  // Decoding only the overridden field keeps the rejection unambiguous: it fails
  // because `system` is not an accepted shape, NOT because some other form field
  // is missing.
  const decodeForm = Schema.decodeUnknownSync(Schema.Struct({ dataSource: formFields.dataSource }))

  test('accepts a DB-table data source (forms submit to a declared table)', () => {
    const result = decodeForm({ dataSource: { table: 'contacts' } })
    if (result.dataSource === undefined || !('table' in result.dataSource)) {
      throw new Error('expected a DB-table data source')
    }
    expect(result.dataSource.table).toBe('contacts')
  })

  test('REJECTS a system read-endpoint data source on a form (write surface must not read a system endpoint)', () => {
    expect(() =>
      decodeForm({ dataSource: { system: { endpoint: '/api/admin/automations/runs' } } })
    ).toThrow()
  })

  test('the lifted union accepts the SAME system source that the form rejects (guard is form-specific)', () => {
    const decodeBound = Schema.decodeUnknownSync(
      Schema.Struct({ dataSource: dataBoundFields.dataSource })
    )
    const systemConfig = {
      dataSource: { system: { endpoint: '/api/admin/automations/runs' } },
    }
    // data-bound (read-oriented list family) accepts it...
    expect(() => decodeBound(systemConfig)).not.toThrow()
    // ...but the form override does not.
    expect(() => decodeForm(systemConfig)).toThrow()
  })
})
