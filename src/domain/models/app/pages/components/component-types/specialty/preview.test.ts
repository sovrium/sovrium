/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PreviewTypeLiteral, previewFields } from './preview'

const decode = Schema.decodeUnknownSync(Schema.Struct(previewFields))

/** The smallest legal preview: a type, an option and a value. */
const minimal = { subject: { type: 'table', option: 'pagination.position', value: 'both' } }

describe('PreviewTypeLiteral', () => {
  test('decodes "preview"', () => {
    // `decodeSync`, not `decodeUnknownSync`: the literal is already assignable
    // to the Encoded type, so the unknown door would discard the compile-time
    // check for nothing.
    expect(Schema.decodeSync(PreviewTypeLiteral)('preview')).toBe('preview')
  })

  test('refuses the sibling it shares a drawing path with', () => {
    // `specimen` names a subject along the axes a TYPE PAGE is organised by;
    // `preview` names an option path, which is none of those. They draw through
    // the same catalogue specimen and are still two types.
    expect(() => Schema.decodeUnknownSync(PreviewTypeLiteral)('specimen')).toThrow()
  })
})

describe('previewFields: the subject is required, and so are all three of its parts', () => {
  test('needs only a complete subject', () => {
    const decoded = decode(minimal)
    expect(decoded.subject.type).toBe('table')
    expect(decoded.subject.option).toBe('pagination.position')
    expect(decoded.subject.value).toBe('both')
  })

  test('refuses a missing subject', () => {
    expect(() => decode({ caption: 'Pagers above and below.' })).toThrow()
  })

  test('refuses a subject missing its type', () => {
    // Unlike `specimen`, whose axis fields are genuinely optional because a type
    // has a default variant, a default size and a resting state, no option has a
    // "default option" — so each of the three is load-bearing.
    expect(() => decode({ subject: { option: 'pagination.position', value: 'both' } })).toThrow()
  })

  test('refuses a subject missing its option', () => {
    expect(() => decode({ subject: { type: 'table', value: 'both' } })).toThrow()
  })

  test('refuses a subject missing its value', () => {
    expect(() => decode({ subject: { type: 'table', option: 'pagination.position' } })).toThrow()
  })

  test('refuses an empty type or option', () => {
    expect(() => decode({ subject: { type: '', option: 'x', value: 'y' } })).toThrow()
    expect(() => decode({ subject: { type: 'table', option: '', value: 'y' } })).toThrow()
  })

  test('accepts the deferred forms in all three parts', () => {
    // A Configuration section is a row template over the option envelope: `type`
    // comes from the route and `option` / `value` from the row, so one
    // declaration draws every row.
    const decoded = decode({
      subject: { type: '$param.type', option: '$record.path', value: '$record.value' },
    })
    expect(decoded.subject.type).toBe('$param.type')
    expect(decoded.subject.value).toBe('$record.value')
  })
})

describe('previewFields: the option value is a SCALAR union', () => {
  test('accepts a string, a number and a boolean', () => {
    // Three shapes because that is what an option's own kind can be — an enum
    // member, a count, a flag.
    expect(decode({ subject: { type: 'table', option: 'p', value: 'both' } }).subject.value).toBe(
      'both'
    )
    expect(decode({ subject: { type: 'table', option: 'p', value: 2 } }).subject.value).toBe(2)
    expect(decode({ subject: { type: 'table', option: 'p', value: true } }).subject.value).toBe(
      true
    )
    expect(decode({ subject: { type: 'table', option: 'p', value: false } }).subject.value).toBe(
      false
    )
  })

  test('accepts an EMPTY string as a value', () => {
    // The value carries no length check, unlike `type` and `option`: an option
    // whose interesting value is the empty string is a real thing to draw.
    expect(decode({ subject: { type: 'table', option: 'p', value: '' } }).subject.value).toBe('')
  })

  test('refuses an object', () => {
    // A structured value is deliberately out: an option whose value is an object
    // is not one a reader learns from a single picture, and admitting one would
    // make the caption unwritable.
    expect(() =>
      decode({ subject: { type: 'table', option: 'p', value: { top: true } } })
    ).toThrow()
  })

  test('refuses an array', () => {
    expect(() => decode({ subject: { type: 'table', option: 'p', value: ['top'] } })).toThrow()
  })

  test('refuses null', () => {
    expect(() => decode({ subject: { type: 'table', option: 'p', value: null } })).toThrow()
  })
})

describe('previewFields: the caption and the value line', () => {
  test('carries an authored caption', () => {
    const decoded = decode({ ...minimal, caption: 'Pagers above and below.' })
    expect(decoded.caption).toBe('Pagers above and below.')
  })

  test('refuses an empty caption', () => {
    // Omitting it already means "the drawing stands alone", so an empty string
    // is a second spelling of the default rather than a statement of its own.
    expect(() => decode({ ...minimal, caption: '' })).toThrow()
  })

  test('carries showValue', () => {
    expect(decode({ ...minimal, showValue: false }).showValue).toBe(false)
  })

  test('refuses a non-boolean showValue', () => {
    expect(() => decode({ ...minimal, showValue: 'no' })).toThrow()
  })
})

describe('previewFields: the full round trip', () => {
  test('carries every key at once', () => {
    const decoded = decode({
      subject: { type: 'table', option: 'pagination.position', value: 'both' },
      caption: 'Pagers above and below, for a grid taller than the viewport.',
      showValue: true,
      visibility: { roles: ['admin'] },
    })
    expect(decoded.subject.option).toBe('pagination.position')
    expect(decoded.caption).toBe('Pagers above and below, for a grid taller than the viewport.')
    expect(decoded.showValue).toBe(true)
  })
})
