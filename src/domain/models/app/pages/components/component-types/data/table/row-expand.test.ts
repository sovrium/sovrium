/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataTableRowExpandConfigSchema } from './row-expand'

const decode = Schema.decodeUnknownSync(DataTableRowExpandConfigSchema)

describe('DataTableRowExpandConfigSchema', () => {
  test('should accept the boolean shorthand', () => {
    expect(decode(true)).toBe(true)
  })

  /**
   * `false` means the same as omitting the key. It exists so an author can
   * switch an expand off in place rather than deleting the line — and refusing
   * it would make the natural way to disable a feature a validation error.
   */
  test('should accept false as an in-place off switch', () => {
    expect(decode(false)).toBe(false)
  })

  test('should accept the object form with every member omitted', () => {
    expect(decode({})).toEqual({})
  })

  test('should accept a narrowed field list, a read-only panel and a title', () => {
    const result = decode({ fields: ['name', 'stage'], canEdit: false, title: 'Deal detail' })
    expect(result).toEqual({ fields: ['name', 'stage'], canEdit: false, title: 'Deal detail' })
  })

  /**
   * An empty `fields` is a half-written config, not a request for "no fields" —
   * omitting the key already means "every field". Accepting `[]` would give one
   * state two spellings, one of which renders the empty shell this key exists to
   * make unreachable.
   */
  test('should reject an empty fields list rather than rendering an empty panel', () => {
    expect(() => decode({ fields: [] })).toThrow(/at least one field/)
  })

  test('should accept an inline placement that lets several rows stay open', () => {
    expect(decode({ placement: 'inline', single: false, fields: ['notes'] })).toEqual({
      placement: 'inline',
      single: false,
      fields: ['notes'],
    })
  })

  test('should accept the drawer placement spelled out', () => {
    expect(decode({ placement: 'drawer' })).toEqual({ placement: 'drawer' })
  })

  test('should reject a placement it does not know', () => {
    expect(() => decode({ placement: 'modal' })).toThrow()
  })

  test('should reject an empty title', () => {
    expect(() => decode({ fields: ['name'], title: '' })).toThrow(/must not be empty/)
  })

  /**
   * `fields` carries NAMES, not entry objects. Pinned because the tempting
   * alternative — reusing `RecordDrawerFieldSchema` — would require an author to
   * restate each field's `type`, and would create a second field-entry
   * vocabulary able to drift from the field schema it describes.
   */
  test('should reject field entries written as objects rather than names', () => {
    expect(() => decode({ fields: [{ name: 'stage', type: 'single-select' }] })).toThrow()
  })
})
