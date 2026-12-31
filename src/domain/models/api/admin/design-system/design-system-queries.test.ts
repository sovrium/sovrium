/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  designSystemJsonQuerySchema,
  designSystemModeSchema,
  specimenRowsQuerySchema,
} from './design-system-queries'

const query = (value: unknown) => decodeSafe(specimenRowsQuerySchema)(value)

describe('specimenRowsQuerySchema', () => {
  test('accepts an omitted cap, so the unfiltered fixture is not a 400', () => {
    expect(query({}).success).toBe(true)
  })

  test('accepts a present undefined, which is how an unsupplied param arrives', () => {
    // The admin routes assemble a query as an allow-list object with every key
    // present, because Hono silently drops an undeclared param. An unsupplied
    // `rows` therefore arrives as a present `undefined`, and rejecting it would
    // answer 400 for the ordinary unfiltered read.
    expect(query({ rows: undefined }).success).toBe(true)
  })

  test('accepts a cap, as the string a query param always is', () => {
    expect(query({ rows: '0' }).success).toBe(true)
    expect(query({ rows: '2' }).success).toBe(true)
  })

  test('accepts the page window, as the strings a query param always is', () => {
    // DECLARED rather than merely tolerated, because the fixture holds more
    // than one page: a bound grid draws a pager over `total`, and a handler
    // that took `page` without moving the window would announce pages it cannot
    // reach.
    expect(query({ page: '3', limit: '10' }).success).toBe(true)
    expect(query({ rows: '10', page: '1', limit: '5' }).success).toBe(true)
  })

  test('tolerates the read-side params it does NOT implement', () => {
    // A `table` specimen points a system source at this endpoint and every
    // such grid also sends `sort` and `q`.
    // Refusing them would answer 400 for the catalogue page that documents
    // `table`, which is the page this fixture exists to draw.
    expect(query({ rows: '2', page: '1', limit: '25', sort: 'name', q: '' }).success).toBe(true)
  })
})

describe('designSystemJsonQuerySchema', () => {
  test('accepts the flag with any value, empty included — presence is the switch', () => {
    for (const flat of ['1', '', 'true']) {
      expect(decodeOrThrow(designSystemJsonQuerySchema)({ flat })).toEqual({ flat })
    }
  })

  test('accepts the omitted flag — the DTCG document', () => {
    expect(decodeOrThrow(designSystemJsonQuerySchema)({})).toEqual({})
  })
})

describe('designSystemModeSchema', () => {
  test('accepts the two colour modes the app paints', () => {
    for (const mode of ['light', 'dark']) {
      expect(decodeSafe(designSystemModeSchema)(mode).success).toBe(true)
    }
  })

  test('refuses any other mode rather than reading it as light', () => {
    // A caller asking for a mode the app does not have, and handed the light
    // document, has no way to learn it was given something else.
    for (const mode of ['night', 'Dark', '', 'auto']) {
      expect(decodeSafe(designSystemModeSchema)(mode).success).toBe(false)
    }
  })
})

describe('designSystemJsonQuerySchema — mode', () => {
  test('omitted, it is the light document as it has always been served', () => {
    expect(decodeOrThrow(designSystemJsonQuerySchema)({})).toEqual({})
  })

  test('composes the mode with the flat switch', () => {
    expect(decodeOrThrow(designSystemJsonQuerySchema)({ flat: '1', mode: 'dark' })).toEqual({
      flat: '1',
      mode: 'dark',
    })
  })

  test('refuses an unknown mode', () => {
    expect(decodeSafe(designSystemJsonQuerySchema)({ mode: 'sepia' }).success).toBe(false)
  })
})
