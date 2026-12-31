/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { KIT_DATA_SPECIMENS, KIT_FORM_CONTROL_SPECIMENS } from './kit'

/**
 * The INVARIANTS of the four kit-addition specimens, not their prop values.
 *
 * How a catalogue row is listed and drawn is asserted end to end, by
 * `specs/admin/design-system/schema-endpoints.spec.ts` and
 * `specs/pages/design-console/specimen-subject.spec.ts`. What a unit test adds is
 * the pair of contracts those cannot see for one particular row: that each
 * row is filed under the type it actually draws, and that each carries the
 * props that make it a specimen OF something rather than of an empty box.
 *
 * That second one is the reason this file is worth more than a shape check. An
 * editor with no `value` renders a valid, empty editor; a period picker with no
 * `value` renders a valid button reading its placeholder. Both DRAW, so every
 * "did it render" instrument reports success, and the card documents nothing.
 */

const ALL = [...KIT_FORM_CONTROL_SPECIMENS, ...KIT_DATA_SPECIMENS]

describe('the kit-addition specimens', () => {
  test('publishes all four, so the sweeps below are not vacuous', () => {
    expect(ALL.map((row) => row.type).toSorted()).toEqual([
      'code-editor',
      'date-range-picker',
      'filter-bar',
      'rich-text-editor',
    ])
  })

  test('each row is DRAWN — none of these four has a reason to be refused', () => {
    // The refusals in the catalogue are for types that carry a write path or
    // need a bound record. These four have neither: the editors deliberately
    // ship no submit control, and the bar reads nothing.
    for (const row of ALL) {
      expect(row.refusal, `${row.type} is refused`).toBeUndefined()
      expect(row.component, `${row.type} draws nothing`).toBeDefined()
    }
  })

  test('each row is filed under the type it actually draws', () => {
    // A mismatch here files a working specimen under someone else's card, which
    // reads on the page as two types drawing the same thing.
    for (const row of ALL) {
      expect<unknown>(row.component?.type, `${row.type} is filed under the wrong type`).toBe(
        row.type
      )
    }
  })

  test('the two editors open on content, not on an empty box', () => {
    for (const row of KIT_FORM_CONTROL_SPECIMENS) {
      if (row.type === 'date-range-picker') continue
      const value = (row.component as { value?: unknown } | undefined)?.value
      expect(typeof value, `${row.type} has no value to draw`).toBe('string')
      expect((value as string).length, `${row.type} draws an empty editor`).toBeGreaterThan(0)
    }
  })

  test('the period picker opens on a real interval, in the notation it submits', () => {
    const picker = KIT_FORM_CONTROL_SPECIMENS.find((row) => row.type === 'date-range-picker')
    const value = (picker?.component as { value?: unknown } | undefined)?.value
    // The ISO 8601 interval the schema's own pattern accepts. A preset name here
    // would decode against nothing and draw the placeholder.
    expect(value).toMatch(/^\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}$/)
  })

  test('the filter bar opens with a condition, so its card shows a chip', () => {
    const bar = KIT_DATA_SPECIMENS[0]?.component as
      { conditions?: readonly unknown[]; fields?: readonly { name?: string }[] } | undefined
    expect(bar?.conditions?.length, 'the bar draws an empty strip').toBeGreaterThan(0)

    // And every condition names a field the bar offers — the same rule
    // `component-xor-rules.ts` refuses at boot. A specimen breaking it would
    // stop the whole catalogue page from booting rather than drawing oddly.
    const offered = new Set((bar?.fields ?? []).map((field) => field.name))
    for (const condition of bar?.conditions ?? []) {
      expect(offered.has((condition as { field?: string }).field)).toBe(true)
    }
  })
})
