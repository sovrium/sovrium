/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { KNOWN_FIELD_TYPES } from '@/domain/models/app/tables/fields/field-types'
import {
  fieldTypeBehavior,
  fieldWidgetOf,
  omitsEmptyValue,
  recordValueText,
  showsDeclaredDefault,
  skeletonValueText,
} from '@/presentation/design/field-type-behavior'

describe('fieldTypeBehavior', () => {
  test('covers every field type the domain recognizes', () => {
    // Guards the runtime half of the compile-time `satisfies Record<FieldType, …>`
    // check: a field type present in the domain but missing from the table would
    // silently fall back to the unknown-type behavior.
    const uncovered = KNOWN_FIELD_TYPES.filter(
      (type) => fieldTypeBehavior(type) === fieldTypeBehavior('a-type-that-does-not-exist')
    )
    expect(uncovered).toEqual([])
  })

  test('degrades an unrecognized type to a plain text box that still submits', () => {
    // The domain admits unknown field types (UnknownFieldSchema), and the island
    // rehydrates its field list from JSON — neither is constrained by the union.
    expect(fieldWidgetOf('SOME_INVALID_TYPE')).toBe('text')
    expect(omitsEmptyValue({ type: 'SOME_INVALID_TYPE' })).toBe(false)
  })
})

describe('omitsEmptyValue', () => {
  test.each([
    ['status'],
    ['single-select'],
    ['multi-select'],
    ['progress'],
    ['relationship'],
    ['single-attachment'],
    ['multiple-attachments'],
    ['integer'],
    ['date'],
    ['checkbox'],
    ['color'],
  ])('omits an empty %s — its column cannot hold an empty string', (type) => {
    expect(omitsEmptyValue({ type })).toBe(true)
  })

  test.each([['single-line-text'], ['long-text'], ['rich-text'], ['code'], ['json']])(
    'sends an empty %s — an empty string is a legal value for its column',
    (type) => {
      expect(omitsEmptyValue({ type })).toBe(false)
    }
  )

  test('answers per FIELD for a barcode, because its CHECK is opt-in', () => {
    // The pair is the point: one type, two answers. A
    // declared `format` emits `check_<field>_format`, which '' fails on both
    // dialects, so the untouched field must be omitted; a bare barcode is an
    // ordinary VARCHAR and '' is a legal value for it. Collapsing either way
    // breaks the other half.
    expect(omitsEmptyValue({ type: 'barcode', format: 'EAN-13' })).toBe(true)
    expect(omitsEmptyValue({ type: 'barcode' })).toBe(false)
  })

  test('treats an unrecognised format as constraining, not as absent', () => {
    // Presence is the key, never membership of the known-format list: SQLite
    // degrades formats it cannot express to `LENGTH(col) > 0`, which '' still
    // fails. Keying on the known list would send '' and fail the write.
    expect(omitsEmptyValue({ type: 'barcode', format: 'SOME-FUTURE-SYMBOLOGY' })).toBe(true)
    // An empty declaration is not a declaration.
    expect(omitsEmptyValue({ type: 'barcode', format: '' })).toBe(false)
  })
})

describe('showsDeclaredDefault', () => {
  test('preselects a declared default on choice controls only', () => {
    expect(showsDeclaredDefault('status')).toBe(true)
    expect(showsDeclaredDefault('single-select')).toBe(true)
  })

  test.each([['datetime'], ['date'], ['single-line-text'], ['checkbox'], ['integer']])(
    'leaves a %s default to the column DEFAULT clause',
    (type) => {
      // `datetime` accepts `default: 'now'` — a DB-side sentinel. Pre-filling the
      // control with the literal string `now` would submit it verbatim and fail
      // the write, so non-choice defaults are never surfaced in the form.
      expect(showsDeclaredDefault(type)).toBe(false)
    }
  )
})

describe('fieldWidgetOf', () => {
  test('renders status with the same select control as single-select', () => {
    // `status` is a closed set: a free-text box would post an empty string,
    // which its CHECK constraint rejects.
    expect(fieldWidgetOf('status')).toBe('select')
    expect(fieldWidgetOf('single-select')).toBe(fieldWidgetOf('status'))
  })

  test('maps a sheet to no editing widget: it is edited by a spreadsheet component', () => {
    expect(fieldWidgetOf('sheet')).toBe('none')
  })

  test('maps each field type to the control it is edited with', () => {
    const types = [
      'long-text',
      'rich-text',
      'code',
      'checkbox',
      'email',
      'url',
      'single-attachment',
      'multiple-attachments',
      'single-line-text',
      'integer',
    ] as const
    expect(Object.fromEntries(types.map((type) => [type, fieldWidgetOf(type)]))).toEqual({
      'long-text': 'textarea',
      'rich-text': 'rich-text',
      code: 'code',
      checkbox: 'checkbox',
      email: 'email',
      url: 'url',
      'single-attachment': 'file-single',
      'multiple-attachments': 'file-multiple',
      'single-line-text': 'text',
      integer: 'number',
    })
  })

  test('gives every type that cannot be typed a control that is not a text box', () => {
    // The data-table grid reads this same dispatch. A type missing from it
    // falls through to a plain `<input type="text">`, where a multi-select
    // would render its set comma-joined and write that string back, and where a
    // `checkbox`, a `rating` or a `datetime` LOOKS editable and silently
    // accepts prose.
    //
    // Asserting `!== 'text'` rather than each exact widget is deliberate: the
    // sibling test above already pins the mapping, and what matters here is the
    // property, not the names of the controls.
    const cannotBeTyped = [
      'multi-select',
      'relationship',
      'user',
      'rating',
      'datetime',
      'checkbox',
      'single-attachment',
      'multiple-attachments',
      'rich-text',
    ] as const

    for (const type of cannotBeTyped) {
      expect(fieldWidgetOf(type), `${type} must not resolve to a bare text box`).not.toBe('text')
    }
  })

  test('degrades an unrecognized field type to a plain text box', () => {
    // `UnknownFieldSchema` means a type outside the union can reach the runtime,
    // and the island rehydrates its field list from a JSON blob. Throwing here
    // would take a whole grid down over one unrecognized column.
    expect(fieldWidgetOf('not-a-real-field-type')).toBe('text')
  })
})

describe('recordValueText', () => {
  test('reads null and undefined as empty', () => {
    expect(recordValueText(null)).toBe('')
    expect(recordValueText(undefined)).toBe('')
  })

  test('JSON-encodes objects and arrays instead of [object Object]', () => {
    expect(recordValueText({ a: 1, b: ['x'] })).toBe('{"a":1,"b":["x"]}')
    expect(recordValueText(['a', 'b'])).toBe('["a","b"]')
  })

  test('stringifies scalars', () => {
    expect(recordValueText(42)).toBe('42')
    expect(recordValueText(false)).toBe('false')
    expect(recordValueText('text')).toBe('text')
  })
})

describe('skeletonValueText', () => {
  test('a json field agrees with the hydrated form', () => {
    expect(skeletonValueText('json', { source: 'newsletter' })).toBe('{"source":"newsletter"}')
    expect(skeletonValueText('json', ['a'])).toBe('["a"]')
    expect(skeletonValueText('json', null)).toBe('')
  })

  test('a relationship holding a list of links agrees with the record picker', () => {
    expect(skeletonValueText('relationship', ['1', '2', '3'])).toBe('["1","2","3"]')
    expect(skeletonValueText('relationship', [])).toBe('')
    expect(skeletonValueText('relationship', 4)).toBe('4')
    expect(skeletonValueText('relationship', null)).toBe('')
  })

  test('a date the driver decoded as a Date is written as its UTC day', () => {
    expect(skeletonValueText('date', new Date('2026-10-20T00:00:00.000Z'))).toBe('2026-10-20')
    expect(skeletonValueText('date', '2026-10-20')).toBe('2026-10-20')
    expect(skeletonValueText('date', null)).toBe('')
  })

  test('a multi-select holds its options as the JSON list its checkboxes read', () => {
    expect(skeletonValueText('multi-select', ['hot', 'no_code'])).toBe('["hot","no_code"]')
    expect(skeletonValueText('multi-select', [])).toBe('')
    expect(skeletonValueText('multi-select', null)).toBe('')
  })

  test('other types keep their String() coercion', () => {
    expect(skeletonValueText('array', ['a', 'b'])).toBe('a,b')
    expect(skeletonValueText(undefined, 7)).toBe('7')
    expect(skeletonValueText('single-line-text', undefined)).toBe('')
  })
})
