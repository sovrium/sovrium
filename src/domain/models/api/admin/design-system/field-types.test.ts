/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { fieldTypeListResponseSchema, fieldTypeSummarySchema } from './field-types'

const row = {
  type: 'single-line-text',
  category: 'text',
  categoryTitle: 'Text fields',
  firstInCategory: true,
  sampleValue: 'Sample text',
  readOnly: false,
}

describe('fieldTypeSummarySchema', () => {
  test('accepts a row carrying the six members a drawn catalogue needs', () => {
    expect(decodeSafe(fieldTypeSummarySchema)(row).success).toBe(true)
  })

  test.each([
    'type',
    'category',
    'categoryTitle',
    'firstInCategory',
    'sampleValue',
    'readOnly',
  ] as const)(
    'requires `%s` — every member is read by the page and none can be defaulted',
    (key) => {
      const { [key]: _omitted, ...without } = row
      expect(decodeSafe(fieldTypeSummarySchema)(without).success).toBe(false)
    }
  )

  test('takes `sampleValue` as a STRING and nothing else, because its consumer is one', () => {
    // `field-specimen.value` is `Schema.optional(Schema.String)`. A union here
    // would publish shapes no page could bind, so the refusals are the contract
    // rather than an accident of how the first rows happened to be built.
    for (const sampleValue of [42, true, null, ['a'], { v: 'a' }]) {
      expect(decodeSafe(fieldTypeSummarySchema)({ ...row, sampleValue }).success).toBe(false)
    }
    expect(decodeSafe(fieldTypeSummarySchema)({ ...row, sampleValue: '' }).success).toBe(true)
  })

  test('accepts both polarities of `readOnly`, so a drawing can discriminate', () => {
    for (const readOnly of [true, false]) {
      expect(decodeSafe(fieldTypeSummarySchema)({ ...row, readOnly }).success).toBe(true)
    }
    expect(decodeSafe(fieldTypeSummarySchema)({ ...row, readOnly: 'true' }).success).toBe(false)
  })

  test('accepts both polarities of `firstInCategory`, so the heading gate discriminates', () => {
    // A boundary flag that only ever arrives `true` heads every control, and
    // one that only ever arrives `false` heads none — both are indistinguishable
    // from no gate at all, and both look like a styling problem on the page.
    for (const firstInCategory of [true, false]) {
      expect(decodeSafe(fieldTypeSummarySchema)({ ...row, firstInCategory }).success).toBe(true)
    }
  })

  test('refuses an unknown key', () => {
    // `strictKeys`: a member smuggled into the response is refused at the
    // boundary rather than published to a page that then depends on it.
    expect(decodeSafe(fieldTypeSummarySchema)({ ...row, fullWidth: true }).success).toBe(false)
  })

  test('carries no member describing what the field DOES', () => {
    // The catalogue is a build constant describing what a table MAY declare.
    // Anything about a particular table's columns would make it a config read
    // and put operator field names on a design surface.
    for (const leak of [
      { tableName: 'contacts' },
      { columnName: 'email_field' },
      { usedInApp: true },
    ]) {
      expect(decodeSafe(fieldTypeSummarySchema)({ ...row, ...leak }).success).toBe(false)
    }
  })
})

describe('fieldTypeListResponseSchema', () => {
  test('accepts the shared rows envelope, which a page binds with no extra declaration', () => {
    // `SystemSourceSchema` defaults `rowsKey` to `items`, so a page reads this
    // shape through `dataSource.system` and nothing else.
    expect(decodeSafe(fieldTypeListResponseSchema)({ items: [row], total: 1 }).success).toBe(true)
  })

  test('accepts an empty catalogue rather than treating it as a failure', () => {
    // An empty list and a failed read are different facts, and only the second
    // is an error. This one cannot happen on a healthy build, which is exactly
    // why it must not be encoded as impossible.
    expect(decodeSafe(fieldTypeListResponseSchema)({ items: [], total: 0 }).success).toBe(true)
  })

  test('refuses a fractional total', () => {
    expect(decodeSafe(fieldTypeListResponseSchema)({ items: [row], total: 1.5 }).success).toBe(
      false
    )
  })

  test('refuses a bare string array of types — a row template cannot name a string', () => {
    // The constraint every array on these contracts is shaped by: `rowsKey` is
    // a flat `body[key]` lookup handing a template a RECORD, and `$record.`
    // addresses a field of one.
    expect(
      decodeSafe(fieldTypeListResponseSchema)({ items: ['single-line-text'], total: 1 }).success
    ).toBe(false)
  })
})
