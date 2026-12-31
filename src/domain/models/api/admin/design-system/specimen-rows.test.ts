/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  SPECIMEN_ROW_COUNT,
  windowSpecimenRows,
  type SpecimenPage,
} from '@/domain/models/app/design/specimen-fixture'
import { specimenRowsResponseSchema, type SpecimenRowsResponse } from './specimen-rows'

/** A fixed instant, so the fixture's computed dates are reproducible. */
const NOW = new Date(Date.UTC(2026, 9, 6, 12, 0, 0))

type Assignable<From, To> = [From] extends [To] ? true : false

describe('specimenRowsResponseSchema', () => {
  test('is derived from the domain SpecimenPage, in both directions (typecheck)', () => {
    // These two lines are the derivation guard: if the domain page and the wire
    // shape drift apart either way, the typecheck fails before this test runs.
    const domainPageFitsWire: Assignable<SpecimenPage, SpecimenRowsResponse> = true
    const wireFitsDomainPage: Assignable<SpecimenRowsResponse, SpecimenPage> = true
    expect([domainPageFitsWire, wireFitsDomainPage]).toEqual([true, true])
  })

  test('accepts the whole fixture the route serves with no window', () => {
    const page = windowSpecimenRows({}, NOW)
    expect(page.total).toBe(SPECIMEN_ROW_COUNT)
    expect(decodeOrThrow(specimenRowsResponseSchema)(page)).toEqual(page)
  })

  test('accepts a page whose total is the capped fixture, not the page', () => {
    const page = windowSpecimenRows({ cap: 10, page: 2, limit: 5 }, NOW)
    expect(page).toMatchObject({ total: 10 })
    expect(page.items).toHaveLength(5)
    expect(decodeOrThrow(specimenRowsResponseSchema)(page)).toEqual(page)
  })

  test('accepts the empty state of ?rows=0', () => {
    const page = windowSpecimenRows({ cap: 0 }, NOW)
    expect(decodeOrThrow(specimenRowsResponseSchema)(page)).toEqual({ items: [], total: 0 })
  })

  test('rejects a row value that is neither string, number nor boolean', () => {
    expect(
      decodeSafe(specimenRowsResponseSchema)({
        items: [{ id: 'specimen-1', owner: { name: 'Ada Lovelace' } }],
        total: 1,
      }).success
    ).toBe(false)
  })

  test('rejects an extra key on the envelope (strict)', () => {
    expect(
      decodeSafe(specimenRowsResponseSchema)({ items: [], total: 0, nextCursor: null }).success
    ).toBe(false)
  })
})
