/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerPrintActionSchema } from './print'

const decode = Schema.decodeUnknownSync(ComputerPrintActionSchema)

const step = (props: Record<string, unknown>) => ({
  name: 'printSlip',
  type: 'computer',
  operator: 'print',
  props,
})

describe('ComputerPrintActionSchema', () => {
  test('should decode a bucket document with copies, and a folder document', () => {
    expect(decode(step({ bucket: 'packing-slips', key: 'slip.pdf', copies: 2 })).props.copies).toBe(
      2
    )
    expect(decode(step({ folder: 'labels', path: 'parcel.pdf' })).props.path).toBe('parcel.pdf')
  })

  test('should refuse both documents, neither, or half of one', () => {
    expect(() =>
      decode(step({ bucket: 'packing-slips', key: 'slip.pdf', folder: 'labels', path: 'a.pdf' }))
    ).toThrow('never both')
    expect(() => decode(step({ copies: 2 }))).toThrow('needs a document')
    expect(() => decode(step({ bucket: 'packing-slips' }))).toThrow('needs both bucket and key')
    expect(() => decode(step({ path: 'a.pdf' }))).toThrow('needs both folder and path')
  })

  test('should refuse copies outside 1 to 20 or not whole', () => {
    for (const copies of [0, 21, 1.5]) {
      expect(() => decode(step({ bucket: 'packing-slips', key: 'slip.pdf', copies }))).toThrow()
    }
  })
})
