/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  collectValues,
  mergeLists,
  MAX_LINE_ITEMS,
  splitOutItems,
  zipLineItems,
} from './list-service'

const ORDERS = [
  { reference: 'PO-1', customer: 'Dumas', lines: [{ sku: 'B' }, { sku: 'N' }] },
  { reference: 'PO-2', customer: 'Garnier', lines: [{ sku: 'W' }] },
]

const split = (
  items: readonly unknown[],
  options: Partial<Parameters<typeof splitOutItems>[1]> = {}
) => splitOutItems(items, { field: 'lines', as: 'line', keep: 'all', maxItems: 100, ...options })

/** The JSON size of the step's output for a split: `{ result, count }`. */
const bytesOf = (result: ReturnType<typeof split>): number => {
  const items = result.ok ? result.value : []
  return new TextEncoder().encode(JSON.stringify({ result: items, count: items.length })).length
}

describe('splitOutItems', () => {
  test('carries every other field by default, the split field dropped', () => {
    expect(split(ORDERS)).toEqual({
      ok: true,
      value: [
        { reference: 'PO-1', customer: 'Dumas', line: { sku: 'B' } },
        { reference: 'PO-1', customer: 'Dumas', line: { sku: 'N' } },
        { reference: 'PO-2', customer: 'Garnier', line: { sku: 'W' } },
      ],
    })
  })

  test('carries only the listed fields, or none', () => {
    const kept = split(ORDERS, { keep: ['reference'] })
    expect(kept.ok && kept.value[0]).toEqual({ reference: 'PO-1', line: { sku: 'B' } })
    const bare = split(ORDERS, { keep: 'none', as: 'lines' })
    expect(bare.ok && bare.value[2]).toEqual({ lines: { sku: 'W' } })
  })

  test('reads a nested path, removing it from the carried parent', () => {
    const result = split([{ id: 1, order: { lines: [1, 2], note: 'x' } }], {
      field: 'order.lines',
      as: 'n',
    })
    expect(result.ok && result.value).toEqual([
      { id: 1, order: { note: 'x' }, n: 1 },
      { id: 1, order: { note: 'x' }, n: 2 },
    ])
  })

  test('yields nothing for an absent, null or empty list and one item for a single value', () => {
    const result = split([
      { reference: 'A' },
      { reference: 'B', lines: [] },
      { reference: 'C', lines: null },
      { reference: 'D', lines: { sku: 'X' } },
      'not an item',
    ])
    expect(result.ok && result.value).toEqual([{ reference: 'D', line: { sku: 'X' } }])
  })

  test('refuses more items than maxItems before building any', () => {
    const result = split([{ lines: [1, 2, 3, 4] }], { maxItems: 3 })
    expect(result.ok ? '' : result.reason).toContain('3')
  })

  test('never reads an inherited member as the list', () => {
    expect(split([{}], { field: 'constructor' })).toEqual({ ok: true, value: [] })
  })

  test('sizes its output as the JSON text the step answers, before building any item', () => {
    const whole = bytesOf(split(ORDERS))
    expect(split(ORDERS, { maxOutputBytes: whole }).ok).toBe(true)
    expect(split(ORDERS, { maxOutputBytes: whole - 1 })).toEqual({
      ok: false,
      reason: `item 2 would take the output past ${String(whole - 1)} bytes, more than one step may keep (SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES)`,
    })
    const bare = [{ lines: ['é', { a: 1 }] }]
    const bareBytes = bytesOf(split(bare, { keep: 'none' }))
    expect(split(bare, { keep: 'none', maxOutputBytes: bareBytes }).ok).toBe(true)
    expect(split(bare, { keep: 'none', maxOutputBytes: bareBytes - 1 }).ok).toBe(false)
  })

  test('refuses one item carrying a 1 MiB field into 10000 elements within a second, building none', () => {
    const items = [
      { reference: 'PO-1' },
      { note: 'x'.repeat(1024 * 1024), lines: Array.from({ length: 10_000 }, (_, i) => i) },
    ]
    Bun.gc(true)
    const heapBefore = process.memoryUsage().heapUsed
    const started = performance.now()
    const result = split(items, { maxItems: 10_000, maxOutputBytes: 33_554_432 })
    const elapsed = performance.now() - started
    const grown = process.memoryUsage().heapUsed - heapBefore
    expect(result.ok ? '' : result.reason).toMatch(/^item 2 would take the output past 33554432/)
    console.log(`splitOut worst case: ${elapsed.toFixed(1)} ms, heap +${String(grown)} B`)
    expect(elapsed).toBeLessThan(1000)
    expect(grown).toBeLessThan(33_554_432)
  })
})

describe('zipLineItems', () => {
  test('zips text and lists by position, as long as the longest, a gap read as empty text', () => {
    expect(zipLineItems({ sku: 'B,N,W', qty: ['040', '80'] }, ',')).toEqual({
      ok: true,
      value: [
        { sku: 'B', qty: '040' },
        { sku: 'N', qty: '80' },
        { sku: 'W', qty: '' },
      ],
    })
  })

  test('reads an empty or absent field as no values and a single value as one', () => {
    expect(zipLineItems({ a: '', b: undefined, c: 7 }, ',')).toEqual({
      ok: true,
      value: [{ a: '', b: '', c: 7 }],
    })
  })

  test('refuses more than 10000 positions, a list or a text alike', () => {
    const text = Array.from({ length: MAX_LINE_ITEMS + 1 }, (_, i) => String(i)).join(';')
    const fromText = zipLineItems({ sku: text }, ';')
    expect(fromText.ok ? '' : fromText.reason).toContain('10000')
    expect(zipLineItems({ sku: Array.from({ length: MAX_LINE_ITEMS + 1 }) }, ',').ok).toBe(false)
    expect(zipLineItems({ sku: Array.from({ length: MAX_LINE_ITEMS }) }, ',').ok).toBe(true)
  })

  test('refuses a reserved or malformed name by its position', () => {
    for (const name of ['result', '__proto__', '2nd', 'a-b']) {
      const result = zipLineItems({ ok: 'x', [name]: 'y' }, ',')
      expect(result.ok ? '' : result.reason).toContain('field 2')
    }
  })
})

describe('collectValues', () => {
  test("answers a field's values in order, skipping items without one", () => {
    expect(collectValues([{ s: 'B' }, { t: 1 }, { s: 'N' }, 3, { s: null }], 's')).toEqual([
      'B',
      'N',
    ])
    expect(collectValues([{}], 'constructor')).toEqual([])
  })
})

const KEY = { by: 'key', keep: 'left', multiple: 'first' } as const

const joinOnKey = (
  left: readonly unknown[],
  right: readonly unknown[],
  options: Partial<Parameters<typeof mergeLists>[2]>
) => mergeLists(left, right, { ...KEY, ...options })

describe('mergeLists', () => {
  const customers = [
    { id: 'C-1', name: 'Atelier Brun' },
    { id: 'C-2', name: 'Ferronnerie Duval' },
    { id: 'C-3', name: 'Quincaillerie Morel' },
  ]
  const orders = [
    { id: 'C-1', ref: 'PO-101' },
    { id: 'C-2', ref: 'PO-102' },
    { id: 'C-1', ref: 'PO-103' },
  ]

  test('keeps every left record, merged with its first match, the right value winning', () => {
    expect(
      joinOnKey(
        [...customers, { id: 'C-9', name: 'Old' }],
        [...orders, { id: 'C-9', name: 'New' }],
        {
          joinKey: 'id',
        }
      )
    ).toEqual({
      ok: true,
      value: [
        { id: 'C-1', name: 'Atelier Brun', ref: 'PO-101' },
        { id: 'C-2', name: 'Ferronnerie Duval', ref: 'PO-102' },
        { id: 'C-3', name: 'Quincaillerie Morel' },
        { id: 'C-9', name: 'New' },
      ],
    })
  })

  test('a record with no key, or a null or empty one, matches nothing', () => {
    const joined = joinOnKey(
      [{ name: 'Walk-in' }, { id: null, name: 'Unknown' }, { id: '', name: 'Blank' }],
      [{ ref: 'PO-201' }, { id: null, ref: 'PO-202' }, { id: '', ref: 'PO-203' }],
      { joinKey: 'id' }
    )
    expect(joined).toEqual({
      ok: true,
      value: [{ name: 'Walk-in' }, { id: null, name: 'Unknown' }, { id: '', name: 'Blank' }],
    })
  })

  test('reads the key by own value only, never an inherited member', () => {
    const joined = joinOnKey([{ name: 'A' }], [{ ref: 'x' }], { joinKey: 'constructor' })
    expect(joined).toEqual({ ok: true, value: [{ name: 'A' }] })
  })

  test('compares values as they are, without conversion', () => {
    const joined = joinOnKey([{ id: 1 }], [{ id: '1', ref: 'text' }], { joinKey: 'id' })
    expect(joined).toEqual({ ok: true, value: [{ id: 1 }] })
  })

  test('refuses at the left record whose pairs take the output past the bound', () => {
    const note = 'n'.repeat(2000)
    const joined = joinOnKey(
      [{ id: 'C-1' }, { id: 'C-2', note }, { id: 'C-3', note }],
      [{ id: 'C-2', ref: 'x' }],
      { joinKey: 'id', maxOutputBytes: 3000 }
    )
    expect(joined.ok).toBe(false)
    expect(joined.ok ? '' : joined.reason).toContain('item 3')
    expect(joined.ok ? '' : joined.reason).toContain('SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES')
  })

  test('sizes the output exactly as JSON writes it', () => {
    const left = [
      { id: 'C-1', name: 'É' },
      { id: 'C-2', drop: undefined },
    ]
    const right = [{ id: 'C-1', name: 'Brun', extra: [1, 2] }]
    const joined = joinOnKey(left, right, { joinKey: 'id' })
    const bytes = new TextEncoder().encode(
      JSON.stringify({ result: joined.ok ? joined.value : [] })
    ).length
    expect(joinOnKey(left, right, { joinKey: 'id', maxOutputBytes: bytes }).ok).toBe(true)
    expect(joinOnKey(left, right, { joinKey: 'id', maxOutputBytes: bytes - 1 }).ok).toBe(false)
  })

  test('joins 50,000 records to 50,000 in under a second', () => {
    const left = Array.from({ length: 50_000 }, (_, i) => ({ id: `C-${String(i)}` }))
    const right = Array.from({ length: 50_000 }, (_, i) => ({ id: `C-${String(i)}`, n: i }))
    const started = performance.now()
    const joined = joinOnKey(left, right, { joinKey: 'id', maxOutputBytes: 268_435_456 })
    expect(performance.now() - started).toBeLessThan(1000)
    expect(joined.ok ? joined.value.length : 0).toBe(50_000)
  })
})

const refs = (result: ReturnType<typeof mergeLists>) =>
  (result.ok ? result.value : []).map((record) => (record as { ref?: string }).ref)

describe('mergeLists options', () => {
  const customers = [
    { id: 'C-1', name: 'Brun' },
    { id: 'C-2', name: 'Duval' },
    { id: 'C-3', name: 'Morel' },
  ]
  const orders = [
    { customerId: 'C-1', ref: 'PO-101' },
    { customerId: 'C-2', ref: 'PO-102' },
    { customerId: 'C-1', ref: 'PO-103' },
    { customerId: 'C-9', ref: 'PO-104' },
    { ref: 'PO-105' },
  ]
  const join = (options: Partial<Parameters<typeof mergeLists>[2]>) =>
    mergeLists(customers, orders, { ...KEY, joinKey: 'id', rightKey: 'customerId', ...options })

  test("rightKey names the right list's field", () => {
    expect(refs(join({}))).toEqual(['PO-101', 'PO-102', undefined])
  })

  test('keep matches keeps only the pairs; keep all adds the unpaired right records', () => {
    expect(refs(join({ keep: 'matches' }))).toEqual(['PO-101', 'PO-102'])
    expect(refs(join({ keep: 'all' }))).toEqual(['PO-101', 'PO-102', undefined, 'PO-104', 'PO-105'])
  })

  test("multiple all makes one record per pair, in the right list's order", () => {
    expect(refs(join({ keep: 'matches', multiple: 'all' }))).toEqual(['PO-101', 'PO-103', 'PO-102'])
  })

  test('by position pairs by place, as long as keep says', () => {
    const left = [{ stop: 1 }, { stop: 2 }, { stop: 3 }]
    const right = [{ slot: 'a' }, { slot: 'b' }]
    const position = (
      keep: 'left' | 'matches' | 'all',
      l: readonly unknown[] = left,
      r: readonly unknown[] = right
    ) => mergeLists(l, r, { by: 'position', keep, multiple: 'first' })
    expect(position('left')).toEqual({
      ok: true,
      value: [{ stop: 1, slot: 'a' }, { stop: 2, slot: 'b' }, { stop: 3 }],
    })
    expect(position('matches').ok ? position('matches') : undefined).toEqual({
      ok: true,
      value: [
        { stop: 1, slot: 'a' },
        { stop: 2, slot: 'b' },
      ],
    })
    expect(position('all', [{ stop: 1 }])).toEqual({
      ok: true,
      value: [{ stop: 1, slot: 'a' }, { slot: 'b' }],
    })
    expect(position('left', [{ stop: 1 }, 'text'])).toEqual({
      ok: false,
      reason: 'item 2 of the left list is not a record',
    })
  })

  test('sizes the fan-out of multiple all before building it, naming the left record', () => {
    const left = [{ id: 'A' }, { id: 'B', note: 'n'.repeat(1000) }]
    const right = Array.from({ length: 1_000_000 }, () => ({ id: 'B' }))
    const started = performance.now()
    const merged = mergeLists(left, right, {
      by: 'key',
      keep: 'matches',
      multiple: 'all',
      joinKey: 'id',
      maxOutputBytes: 65_536,
    })
    expect(performance.now() - started).toBeLessThan(1000)
    expect(merged.ok ? '' : merged.reason).toContain('item 2 ')
  })
})
