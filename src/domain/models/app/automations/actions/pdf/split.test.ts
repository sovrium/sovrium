/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PdfSplitActionSchema } from './split'

describe('PdfSplitActionSchema', () => {
  const decode = Schema.decodeUnknownSync(PdfSplitActionSchema)
  const base = { name: 'splitStatement', type: 'pdf', operator: 'split' } as const
  const file = { key: '{{trigger.data.statement}}', bucket: 'library' }
  const output = { filename: 'statement-{n}.pdf', bucket: 'library' }

  test('decodes each of the three ways of cutting', () => {
    expect(
      decode({ ...base, props: { file, ranges: ['1-2', '3-'], output } }).props.ranges
    ).toEqual(['1-2', '3-'])
    expect(decode({ ...base, props: { file, every: 2, output } }).props.every).toBe(2)
    expect(decode({ ...base, props: { file, output } }).props.ranges).toBeUndefined()
  })

  test('refuses ranges and every together', () => {
    expect(() => decode({ ...base, props: { file, ranges: ['1'], every: 2, output } })).toThrow(
      /not both/
    )
  })

  test('refuses an empty range list, a malformed range and a non-whole every', () => {
    expect(() => decode({ ...base, props: { file, ranges: [], output } })).toThrow()
    expect(() => decode({ ...base, props: { file, ranges: ['first'], output } })).toThrow()
    expect(() => decode({ ...base, props: { file, every: 1.5, output } })).toThrow()
    expect(() => decode({ ...base, props: { file, every: 0, output } })).toThrow()
  })
})
