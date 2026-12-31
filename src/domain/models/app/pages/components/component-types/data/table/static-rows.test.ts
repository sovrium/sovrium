/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { staticRowFields } from './static-rows'

const decodeStatic = Schema.decodeUnknownSync(Schema.Struct(staticRowFields))

describe('staticRowFields', () => {
  test('declares exactly the four authored-row keys', () => {
    expect(Object.keys(staticRowFields).toSorted()).toEqual([
      'caption',
      'tableColumns',
      'tableHeaders',
      'tableRows',
    ])
  })

  const decodeTyped = Schema.decodeSync(Schema.Struct(staticRowFields))

  test('decodes per-column alignment and body-cell classes, index-aligned with the headers', () => {
    const written = {
      tableHeaders: ['Time', 'Guest', 'Covers'],
      tableColumns: [{ className: 'font-mono' }, {}, { align: 'right' as const }],
    }
    expect(decodeTyped(written)).toEqual(written)
  })

  test('rejects an empty column list — it would describe no column at all', () => {
    expect(() => decodeTyped({ tableColumns: [] })).toThrow()
  })

  test('decodes a table whose rows are written in the config', () => {
    expect(
      decodeStatic({
        tableHeaders: ['Plan', 'Price'],
        tableRows: [
          ['Free', '0'],
          ['Pro', '20'],
        ],
        caption: 'Pricing',
      })
    ).toEqual({
      tableHeaders: ['Plan', 'Price'],
      tableRows: [
        ['Free', '0'],
        ['Pro', '20'],
      ],
      caption: 'Pricing',
    })
  })

  test('all three are optional — a bound table declares none of them', () => {
    expect(decodeStatic({})).toEqual({})
  })

  test('rejects an empty header list rather than drawing a headerless thead', () => {
    expect(() => decodeStatic({ tableHeaders: [] })).toThrow()
  })

  test('rejects an empty row list', () => {
    expect(() => decodeStatic({ tableRows: [] })).toThrow()
  })

  test('rejects a non-string cell — every cell is authored text', () => {
    expect(() => decodeStatic({ tableRows: [[1]] })).toThrow()
  })
})
