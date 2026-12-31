/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataTableLayoutSchema } from './layout'
import { DataTableSchema } from './schema'

const decodeLayout = Schema.decodeUnknownSync(DataTableLayoutSchema)
const decodeTable = Schema.decodeUnknownSync(DataTableSchema)

describe('DataTableLayoutSchema', () => {
  test('accepts the two declared modes and nothing else', () => {
    expect(decodeLayout('flow')).toBe('flow')
    expect(decodeLayout('fill')).toBe('fill')
  })

  test('refuses a mode that is not declared', () => {
    // `'auto'`, `'grid'` and `'sticky'` are the three names an author reaches
    // for first. Each has to fail at `sovrium validate` rather than decode to
    // something silently inert — an unknown layout that parsed would render as
    // `flow` while the author believed the grid was pinned.
    expect(() => decodeLayout('auto')).toThrow()
    expect(() => decodeLayout('grid')).toThrow()
    expect(() => decodeLayout('sticky')).toThrow()
  })

  test('refuses a boolean — `fill` is a mode, not a flag', () => {
    // It is tempting to spell this `fill: true`, and a boolean that decoded
    // would leave no room for a third mode.
    expect(() => decodeLayout(true)).toThrow()
  })
})

describe('table `layout` key', () => {
  test('a table declaring `layout: fill` decodes', () => {
    const decoded = decodeTable({
      type: 'table',
      dataSource: { table: 'invoices' },
      layout: 'fill',
    })
    expect(decoded.layout).toBe('fill')
  })

  test('omitting it leaves the key absent rather than defaulted', () => {
    // The DEFAULT is a rendering decision, not a decoding one: the schema does
    // not substitute `'flow'`, so a config without the key decodes without it,
    // and the renderer is the single place that reads "absent means flow".
    const decoded = decodeTable({ type: 'table', dataSource: { table: 'invoices' } })
    expect(decoded.layout).toBeUndefined()
    expect('layout' in decoded).toBe(false)
  })

  test('a table declaring an unknown layout is refused at the component level', () => {
    expect(() =>
      decodeTable({ type: 'table', dataSource: { table: 'invoices' }, layout: 'viewport' })
    ).toThrow()
  })
})
