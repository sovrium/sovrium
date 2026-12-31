/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FIELD_TYPE_CATEGORIES,
  SYSTEM_STAMPED_FIELD_TYPES,
  catalogedFieldTypes,
  fieldControlName,
  fieldTypeSampleValue,
  isCatalogedFieldType,
  isReadOnlyFieldType,
} from './catalog'

/** Which category holds a given field type, or `undefined`. */
const categoryOf = (type: string): string | undefined =>
  FIELD_TYPE_CATEGORIES.find((entry) => entry.types.includes(type))?.category

describe('FIELD_TYPE_CATEGORIES', () => {
  test('registers all nine categories the domain declares, in reading order', () => {
    // The ORDER is a published fact, not an incidental: the console's composed
    // form draws these in sequence and heads each group once, which is only
    // expressible if the sequence is stable. Alphabetical would put `advanced`
    // and `ai` first, which is backwards for a reader learning what a field can
    // be.
    expect(FIELD_TYPE_CATEGORIES.map((entry) => entry.category)).toEqual([
      'text',
      'numeric',
      'date-time',
      'selection',
      'relational',
      'media',
      'user',
      'advanced',
      'ai',
    ])
  })

  test('reads every category off its own barrel rather than a copied list', () => {
    // The whole point of a derivation: a field type added to the schema appears
    // here with no edit. Asserted as "every category found something", because a
    // reader that silently returned nothing would leave nine empty headings and
    // look like a categorisation choice rather than a broken AST hop.
    for (const entry of FIELD_TYPE_CATEGORIES) {
      expect(
        entry.types.length,
        `category '${entry.category}' read no field types`
      ).toBeGreaterThan(0)
    }
  })

  test('places each known type under the category that owns it', () => {
    // A spot-check across four categories with different shapes, so a reader
    // that collapsed onto one barrel fails here rather than passing the count.
    expect(categoryOf('rich-text')).toBe('text')
    expect(categoryOf('single-select')).toBe('selection')
    expect(categoryOf('rollup')).toBe('relational')
    expect(categoryOf('ai-summary')).toBe('ai')
  })

  test('names every category, and never reuses one heading for two', () => {
    const titles = FIELD_TYPE_CATEGORIES.map((entry) => entry.title)
    for (const title of titles) expect(title.length).toBeGreaterThan(0)
    expect(new Set(titles).size).toBe(titles.length)
  })

  test('sorts a category’s types, so a bundler cannot reorder a reader’s form', () => {
    for (const entry of FIELD_TYPE_CATEGORIES) {
      expect(entry.types, `category '${entry.category}' is unsorted`).toEqual(
        [...entry.types].toSorted((a, b) => a.localeCompare(b))
      )
    }
  })
})

describe('catalogedFieldTypes', () => {
  test('lists every field type exactly once', () => {
    const all = catalogedFieldTypes()
    expect(new Set(all).size).toBe(all.length)
  })

  test('flattens in category reading order', () => {
    // The composed form draws this sequence and heads each category at its
    // first row, so the flattening must not interleave.
    expect(catalogedFieldTypes()).toEqual(FIELD_TYPE_CATEGORIES.flatMap((entry) => entry.types))
  })
})

describe('isCatalogedFieldType', () => {
  test('admits a published field type and refuses a plausible near-miss', () => {
    // The near-miss is the case worth pinning: a decode rule exists to catch a
    // typo, and one that admitted anything containing a real name would catch
    // none of them.
    expect(isCatalogedFieldType('long-text')).toBe(true)
    expect(isCatalogedFieldType('longtext')).toBe(false)
    expect(isCatalogedFieldType('long_text')).toBe(false)
    expect(isCatalogedFieldType('')).toBe(false)
  })

  test('refuses a COMPONENT type name — the two vocabularies are disjoint', () => {
    // `button` is both a component type and, separately, an advanced FIELD
    // type, so it is deliberately not the probe here. `table` and
    // `swatch` are components and nothing else, and a catalogue that admitted
    // them would mean the field specimen and the component specimen had been
    // folded into one lookup.
    expect(isCatalogedFieldType('table')).toBe(false)
    expect(isCatalogedFieldType('swatch')).toBe(false)
  })
})

describe('fieldControlName', () => {
  test('underscores a hyphenated type, which is what `FieldNameSchema` accepts', () => {
    // Not cosmetic: `FieldNameSchema` rejects a hyphen outright, so the type
    // literal and the control name are NOT derivable from one another by a
    // reader — and a config page has no string operations with which to derive
    // one. The default has to be deterministic or a specimen and the real form
    // it documents would anchor on different elements.
    expect(fieldControlName('single-line-text')).toBe('single_line_text')
    expect(fieldControlName('rich-text')).toBe('rich_text')
    expect(fieldControlName('url')).toBe('url')
  })

  test('produces a name `FieldNameSchema` would accept for every catalogued type', () => {
    // The whole population, because one unconvertible type is one control that
    // cannot be compared against a real form — and `ai-*` types are the ones
    // most likely to grow a spelling the naive replacement does not handle.
    for (const type of catalogedFieldTypes()) {
      expect(fieldControlName(type), `'${type}' produced an unusable control name`).toMatch(
        /^[a-z][a-z0-9_]*$/
      )
    }
  })
})

describe('isReadOnlyFieldType', () => {
  test('reads the AI family by CATEGORY, so an eighth AI type needs no edit', () => {
    // By category and not by name: the whole point of the derivation is that a
    // type nobody has written yet is classified correctly the day it ships.
    const ai = FIELD_TYPE_CATEGORIES.find((entry) => entry.category === 'ai')
    expect(ai?.types.length).toBeGreaterThan(0)
    for (const type of ai?.types ?? []) expect(isReadOnlyFieldType(type, 'ai')).toBe(true)
    expect(isReadOnlyFieldType('a-type-nobody-has-written-yet', 'ai')).toBe(true)
  })

  test('keeps the stamped family separate from the write pipeline’s 4xx set', () => {
    // The distinction this whole classification rests on: a stamped field is
    // drawn read-only, yet a write to it returns 201 rather than a 4xx. Folding
    // the two sets together would change the write contract, so the test states
    // which side of the line these six sit on.
    for (const type of SYSTEM_STAMPED_FIELD_TYPES) {
      expect(isReadOnlyFieldType(type, 'date-time') || isReadOnlyFieldType(type, 'user')).toBe(true)
    }
    expect(SYSTEM_STAMPED_FIELD_TYPES.has('date')).toBe(false)
    expect(SYSTEM_STAMPED_FIELD_TYPES.has('user')).toBe(false)
  })

  test('leaves the types an author types into WRITABLE', () => {
    // The positive control. Without it every assertion above is satisfied by a
    // predicate that returns true for everything.
    for (const [type, category] of [
      ['single-line-text', 'text'],
      ['date', 'date-time'],
      ['single-select', 'selection'],
      ['user', 'user'],
      ['relationship', 'relational'],
    ] as const) {
      expect(isReadOnlyFieldType(type, category), `'${type}' is drawn read-only`).toBe(false)
    }
  })
})

describe('fieldTypeSampleValue', () => {
  test('answers for every catalogued type, with something non-empty', () => {
    // A blank here is a control drawn empty on a page whose whole purpose is
    // showing what the type looks like holding a value.
    for (const entry of FIELD_TYPE_CATEGORIES) {
      for (const type of entry.types) {
        expect(
          fieldTypeSampleValue(type, entry.category),
          `'${type}' has no sample value`
        ).not.toBe('')
      }
    }
  })

  test('falls back to the FAMILY, so a fiftieth type in a known category is free', () => {
    expect(fieldTypeSampleValue('a-type-nobody-has-written-yet', 'user')).toBe(
      fieldTypeSampleValue('user', 'user')
    )
  })

  test('overrides where the family default would not parse', () => {
    // Three shapes a control validates, one boolean, and one aggregate — the
    // cases the admission rule exists for.
    expect(fieldTypeSampleValue('email', 'text')).toContain('@')
    expect(fieldTypeSampleValue('url', 'text')).toMatch(/^https?:\/\//)
    expect(fieldTypeSampleValue('checkbox', 'selection')).toBe('true')
    expect(fieldTypeSampleValue('rollup', 'relational')).toMatch(/^\d+$/)
    expect(fieldTypeSampleValue('time', 'date-time')).toMatch(/^\d{2}:\d{2}$/)
  })

  test('is deterministic, because two surfaces compare against it', () => {
    expect(fieldTypeSampleValue('date', 'date-time')).toBe(
      fieldTypeSampleValue('date', 'date-time')
    )
  })
})
