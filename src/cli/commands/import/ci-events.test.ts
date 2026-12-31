/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CliExit, CliRefusal } from '@/cli/runtime/run-command'
import { importErrorEvent, landedEvents } from './ci-events'

describe('landedEvents', () => {
  test('one table event per landed table, then done with the total', () => {
    expect(
      landedEvents([
        { table: 'invoices', inserted: 2, updated: 1, unchanged: 0 },
        { table: 'clients', inserted: 0, updated: 0, unchanged: 4 },
      ])
    ).toEqual([
      { event: 'table', table: 'invoices', records: 3 },
      { event: 'table', table: 'clients', records: 4 },
      { event: 'done', records: 7 },
    ])
  })

  test('a run that applied nothing is done with no record', () => {
    expect(landedEvents(undefined)).toEqual([{ event: 'done', records: 0 }])
  })
})

describe('importErrorEvent', () => {
  test("a stop's first line, without its Error prefix", () => {
    const stop = new CliExit({ code: 1, stderr: 'Error: quotes.csv was not found.\n\n  Check it.' })
    expect(importErrorEvent(stop)).toEqual({
      event: 'error',
      code: 'refused',
      message: 'quotes.csv was not found.',
    })
  })

  test("a refusal's code and both of its sentences", () => {
    const stop = new CliRefusal({ headline: 'No app here.', guidance: 'Name it with --config.' })
    expect(importErrorEvent(stop)).toMatchObject({
      event: 'error',
      message: 'No app here. Name it with --config.',
    })
  })
})
