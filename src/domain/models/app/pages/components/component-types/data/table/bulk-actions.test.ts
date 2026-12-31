/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataTableBulkActionSchema } from './bulk-actions'

describe('DataTableBulkActionSchema', () => {
  test('should accept valid bulk action', () => {
    const result = Schema.decodeSync(DataTableBulkActionSchema)({
      label: 'Mark Shipped',
      action: { type: 'crud', operation: 'update', table: 'orders' },
    })
    expect(result.label).toBe('Mark Shipped')
  })

  test('should accept bulk action with optional fields', () => {
    const result = Schema.decodeSync(DataTableBulkActionSchema)({
      label: 'Delete',
      icon: 'trash',
      action: { type: 'crud', operation: 'delete', table: 'orders' },
      confirm: 'Delete {count} orders?',
    })
    expect(result.icon).toBe('trash')
    expect(result.confirm).toBe('Delete {count} orders?')
  })

  test('should accept a confirm object naming its two buttons', () => {
    const result = Schema.decodeSync(DataTableBulkActionSchema)({
      label: 'Delete',
      action: { type: 'crud', operation: 'delete', table: 'orders' },
      confirm: { message: 'Delete {count} orders?', confirmLabel: 'Delete', cancelLabel: 'Keep' },
    })
    expect(result.confirm).toEqual({
      message: 'Delete {count} orders?',
      confirmLabel: 'Delete',
      cancelLabel: 'Keep',
    })
  })

  test('should reject a confirm object without a message', () => {
    expect(() =>
      Schema.decodeUnknownSync(DataTableBulkActionSchema)({
        label: 'Delete',
        action: { type: 'crud', operation: 'delete', table: 'orders' },
        confirm: { confirmLabel: 'Delete' },
      })
    ).toThrow()
  })

  test('should reject missing label', () => {
    expect(() =>
      Schema.decodeUnknownSync(DataTableBulkActionSchema)({
        action: { type: 'crud', operation: 'delete', table: 'orders' },
      })
    ).toThrow()
  })

  test('accepts a row action variant and refuses a variant a row action does not take', () => {
    const action = { type: 'crud', operation: 'delete', table: 'invoices' } as const
    const decode = Schema.decodeUnknownSync(DataTableBulkActionSchema)
    expect(decode({ label: 'Delete', variant: 'destructive', action })).toMatchObject({
      variant: 'destructive',
    })
    expect(() => decode({ label: 'Delete', variant: 'outline', action })).toThrow('variant')
  })
})
