/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { designSystemExportRowSchema, designSystemExportsResponseSchema } from './facets-exports'

// ---------------------------------------------------------------------------
// What each export weighs
// ---------------------------------------------------------------------------

const exportRow = {
  format: 'md',
  href: '/api/admin/design-system.md',
  bytes: 11_469,
  lines: 178,
  sections: 13,
  excerpt: '# Design system\n\nThe design system of Acme, as it actually ships.\n',
}

describe('designSystemExportRowSchema', () => {
  test('accepts the markdown export with its section count', () => {
    expect(decodeSafe(designSystemExportRowSchema)(exportRow).success).toBe(true)
  })

  test('accepts the JSON export with no section count', () => {
    // Markdown only. A JSON document has groups, not sections, and inventing a
    // count for it would put a false parallel on the page.
    const { sections: _dropped, ...json } = exportRow
    expect(
      decodeSafe(designSystemExportRowSchema)({
        ...json,
        format: 'json',
        href: '/api/admin/design-system.json',
      }).success
    ).toBe(true)
  })

  test('refuses a format outside the two ADR-022 A2 authorises', () => {
    expect(decodeSafe(designSystemExportRowSchema)({ ...exportRow, format: 'yaml' }).success).toBe(
      false
    )
  })

  test('refuses a byte count published as a rendered label', () => {
    // `bytes` is an integer and not `"11.2 KB"`, even though the page prints the
    // string: a rendered label in a wire contract makes the API own a unit
    // convention and a rounding rule, and the next consumer that wants MB gets
    // neither.
    expect(
      decodeSafe(designSystemExportRowSchema)({ ...exportRow, bytes: '11.2 KB' }).success
    ).toBe(false)
  })

  test('refuses a fractional line count', () => {
    expect(decodeSafe(designSystemExportRowSchema)({ ...exportRow, lines: 178.4 }).success).toBe(
      false
    )
  })

  test('refuses an unknown key', () => {
    expect(
      decodeSafe(designSystemExportRowSchema)({ ...exportRow, generatedAt: '2026-09-05' }).success
    ).toBe(false)
  })
})

describe('designSystemExportsResponseSchema', () => {
  test('accepts both authorised serializations', () => {
    const { sections: _dropped, ...json } = exportRow
    expect(
      decodeSafe(designSystemExportsResponseSchema)({
        items: [exportRow, { ...json, format: 'json', href: '/api/admin/design-system.json' }],
        total: 2,
      }).success
    ).toBe(true)
  })
})
