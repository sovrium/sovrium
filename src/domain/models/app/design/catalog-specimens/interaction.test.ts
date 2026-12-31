/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { schemaOptionTree } from '../schema-option-tree'
import { TRIGGERED_SPECIMENS_BY_CATEGORY } from './interaction'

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
/** The `subject` of every `preview` row the catalogue publishes. */
const rowsWithPreviewSubject = (): readonly {
  readonly type: string
  readonly option: string
  readonly value: string | number | boolean
}[] =>
  Object.values(TRIGGERED_SPECIMENS_BY_CATEGORY)
    .flat()
    .flatMap((row) => {
      const subject = (row.component as { subject?: unknown } | undefined)?.subject
      return row.component?.type === 'preview' &&
        typeof subject === 'object' &&
        subject !== null &&
        'type' in subject &&
        'option' in subject &&
        'value' in subject
        ? [subject as { type: string; option: string; value: string | number | boolean }]
        : []
    })

describe('the triggered-interaction categories', () => {
  const rows = Object.values(TRIGGERED_SPECIMENS_BY_CATEGORY).flat()

  test('publishes rows at all, so every sweep below is non-vacuous', () => {
    expect(Object.keys(TRIGGERED_SPECIMENS_BY_CATEGORY).length).toBeGreaterThan(0)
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

/**
 * The `dropdown-menu` specimen is the console's ONLY drawing of a toggle row.
 *
 * The admin design system specs read it off the page BY LABEL — so dropping the
 * row, or renaming it, breaks two end-to-end criteria with a failure that
 * reports as "the open drawing holds no toggle row at all" and points at the
 * renderer rather than at this file. The drawing also matters on its own terms:
 * `toggle` is a config option a reader meets on the page that documents the
 * type, or does not meet at all.
 *
 * Kept narrow deliberately — the other rows' props are illustrative and are
 * asserted end to end by `catalog.spec.ts`, which is why the suite above checks
 * shape rather than contents.
 */
/** The rows the `dropdown-menu` specimen draws, or an empty list if it is gone. */
const dropdownItems = (): readonly { readonly label?: string; readonly toggle?: string }[] => {
  const row = Object.values(TRIGGERED_SPECIMENS_BY_CATEGORY)
    .flat()
    .find((candidate) => candidate.type === 'dropdown-menu')
  const items = (row?.component as { menuItems?: unknown } | undefined)?.menuItems
  return Array.isArray(items) ? items : []
}

describe('the dropdown-menu specimen', () => {
  test('draws rows at all, so the two claims below are not vacuous', () => {
    expect(dropdownItems().length).toBeGreaterThan(0)
  })

  test('draws one toggle row, labelled as the console criteria address it', () => {
    const toggles = dropdownItems().filter((item) => item.toggle !== undefined)
    expect(toggles.map((item) => item.label)).toEqual(['Show archived'])
  })

  test('keeps a plain row beside it — the control the class comparison reads', () => {
    expect(dropdownItems().some((item) => item.toggle === undefined)).toBe(true)
  })
})

/**
 * A `preview` specimen must name an option its subject actually has, at a value
 * that option actually accepts.
 *
 * This is the one row shape whose props are a CLAIM about another type, so it
 * is the one the end-to-end catalogue sweep cannot check: that sweep compares a
 * drawn specimen against the same component rendered on an ordinary page, and a
 * preview whose option name is wrong renders identically in both places. It
 * draws, it matches, and it is a lie.
 *
 * `badge` carries TWO option paths spelled like a variant — `variant` selects
 * the badge's MODE (`status` / `contrast`) and `badgeVariant` its paint — so
 * `option: 'variant', value: 'outline'` names a real path, writes a value
 * outside that path's closed set, changes nothing on screen, and leaves the
 * card announcing `outline` above a picture of the default. Nothing else
 * refuses it: `preview-option.ts` resolves the option's KIND to coerce the
 * value and has no reason to care whether the value is a member.
 */
describe('preview specimens', () => {
  const previews = rowsWithPreviewSubject()

  test('the catalogue publishes at least one, so the sweeps below are not vacuous', () => {
    expect(previews.length).toBeGreaterThan(0)
  })

  test('each names an option its subject type really has', () => {
    for (const subject of previews) {
      const paths = schemaOptionTree(subject.type).items.map((item) => item.path)
      expect(paths, `${subject.type} has no option \`${subject.option}\``).toContain(subject.option)
    }
  })

  test('each closed option is previewed at a value inside its own set', () => {
    for (const subject of previews) {
      const row = schemaOptionTree(subject.type).items.find((item) => item.path === subject.option)
      if (row?.kind !== 'enum') continue
      const values = (row as { values?: readonly string[] }).values ?? []
      expect(
        values,
        `${subject.type}.${subject.option} does not accept \`${String(subject.value)}\``
      ).toContain(String(subject.value))
    }
  })
})
