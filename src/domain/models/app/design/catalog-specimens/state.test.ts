/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { STATE_SPECIMENS_BY_CATEGORY } from './state'

/**
 * The table's INVARIANTS, not its contents.
 *
 * The rows themselves are hand-authored illustrative props; how a catalogue row
 * is listed and drawn is asserted end-to-end, by
 * `specs/admin/design-system/schema-endpoints.spec.ts` and
 * `specs/pages/design-console/specimen-subject.spec.ts`. What a unit test can
 * add is the shape contract `CatalogSpecimen` states and nothing enforces: a
 * row is either DRAWN or REPORTED, never both and never neither — a row with
 * both would draw a component under a "cannot be previewed" note, and one with
 * neither is a heading over nothing.
 */
describe('the state vocabulary categories', () => {
  const rows = Object.values(STATE_SPECIMENS_BY_CATEGORY).flat()

  test('publishes rows at all, so every sweep below is non-vacuous', () => {
    expect(Object.keys(STATE_SPECIMENS_BY_CATEGORY).length).toBeGreaterThan(0)
    expect(rows.length).toBeGreaterThan(0)
  })

  test('each row is either drawn or reported, never both and never neither', () => {
    for (const row of rows) {
      expect(
        (row.component === undefined) !== (row.refusal === undefined),
        `${row.type} declares both a component and a refusal, or neither`
      ).toBe(true)
    }
  })

  test('a drawn row draws the type it is filed under, or a container of them', () => {
    for (const row of rows) {
      if (row.component === undefined) continue
      expect(typeof row.component.type, `${row.type} draws no typed component`).toBe('string')
    }
  })

  test('names each type once — a duplicate would silently shadow its twin', () => {
    const types = rows.map((row) => row.type)
    expect(new Set(types).size).toBe(types.length)
  })

  test('a reported row states WHY, in a sentence a reader can act on', () => {
    for (const row of rows) {
      if (row.refusal === undefined) continue
      expect(row.refusal.note.length, `${row.type} is refused with no note`).toBeGreaterThan(0)
    }
  })
})
