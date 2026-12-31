/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  quotedDescription,
  recordServerTimingEndpointRead,
  recordServerTimingTableRead,
  serverTimingHeaderOf,
  timedPageReader,
  timeServerTimingPhase,
  unionLength,
  withServerTimingBox,
} from './server-timing-tracer'

describe('unionLength', () => {
  test('counts overlapping and nested intervals once', () => {
    expect(
      unionLength([
        { start: 0, end: 10 },
        { start: 5, end: 15 },
        { start: 6, end: 7 },
        { start: 20, end: 25 },
      ])
    ).toBe(20)
    expect(unionLength([])).toBe(0)
  })
})

describe('quotedDescription', () => {
  test('escapes quotes and backslashes', () => {
    expect(quotedDescription('a "b" \\c')).toBe('"a \\"b\\" \\\\c"')
  })
})

describe('serverTimingHeaderOf', () => {
  const snapshot = {
    totalMs: 50,
    phases: new Map([
      ['page', [{ start: 10, end: 40 }]],
      ['data', [{ start: 12, end: 22 }]],
      ['readmodel', [{ start: 13, end: 18 }]],
    ] as const),
    details: [
      { name: 'table', dur: 3, desc: 'select invoices' },
      { name: 'endpoint', dur: 5, desc: '/api/tables/invoices/records/:id' },
    ] as const,
  }

  test('writes the phases, render being the page render less its data', () => {
    expect(serverTimingHeaderOf(snapshot, false)).toBe(
      'total;dur=50, data;dur=10, readmodel;dur=5, render;dur=20'
    )
  })

  test('adds one entry per table read and endpoint called with the detail', () => {
    expect(serverTimingHeaderOf(snapshot, true)).toBe(
      'total;dur=50, data;dur=10, readmodel;dur=5, render;dur=20, ' +
        'table;dur=3;desc="select invoices", endpoint;dur=5;desc="/api/tables/invoices/records/:id"'
    )
  })

  test('leaves out a phase nothing timed', () => {
    expect(serverTimingHeaderOf({ totalMs: 1.26, phases: new Map(), details: [] }, true)).toBe(
      'total;dur=1.3'
    )
  })
})

describe('the per-request box', () => {
  const reader = {
    label: 'kept as is',
    fetchSingleRecord: async (table: string) => ({ table }),
    countRecords: async (_table: string) => 3,
    recordTextOf: (value: string) => value.toUpperCase(),
  }

  test('collects the phases and entries reported while the body runs', async () => {
    const timed = timedPageReader(reader)
    const { value, snapshot } = await withServerTimingBox(async () => {
      await timeServerTimingPhase('page', async () => {
        await timed.fetchSingleRecord('invoices')
        await timed.countRecords('invoices')
        recordServerTimingTableRead('select', 'clients', 2)
        recordServerTimingEndpointRead({ start: 1, end: 3 }, '/api/x/:id')
      })
      return 'drawn'
    })
    expect(value).toBe('drawn')
    const read = snapshot()
    expect([...read.phases.keys()].sort()).toEqual(['data', 'page', 'readmodel'])
    expect(read.details.map((entry) => entry.desc)).toEqual([
      'select invoices',
      'count invoices',
      'select clients',
      '/api/x/:id',
    ])
  })

  test('the timed reader keeps values, answers and synchronous methods as they were', async () => {
    const timed = timedPageReader(reader)
    expect(timed.label).toBe('kept as is')
    expect(timed.recordTextOf('a')).toBe('A')
    expect(await timed.fetchSingleRecord('invoices')).toEqual({ table: 'invoices' })
  })

  test('outside a box every report is a no-op and a timed run still runs', async () => {
    recordServerTimingTableRead('select', 'invoices', 2)
    recordServerTimingEndpointRead({ start: 1, end: 3 }, undefined)
    expect(await timeServerTimingPhase('page', async () => 7)).toBe(7)
    expect(await timedPageReader(reader).countRecords('invoices')).toBe(3)
  })

  test('two concurrent boxes never see each other', async () => {
    const [a, b] = await Promise.all([
      withServerTimingBox(async () => recordServerTimingTableRead('select', 'a', 1)),
      withServerTimingBox(async () => recordServerTimingTableRead('select', 'b', 1)),
    ])
    expect(a.snapshot().details.map((entry) => entry.desc)).toEqual(['select a'])
    expect(b.snapshot().details.map((entry) => entry.desc)).toEqual(['select b'])
  })
})
