/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { catalogSpecimenWithOption, coercePreviewValue } from './preview-option'

/** The drawn node as a plain record, which is what every assertion here reads. */
const drawn = (
  type: string,
  option: string,
  value: string | number | boolean
): Record<string, unknown> =>
  (catalogSpecimenWithOption(type, option, value) ?? {}) as Record<string, unknown>

describe('coercePreviewValue', () => {
  /**
   * The whole reason coercion exists: a Configuration row carries
   * `$record.value`, which is always a string off the wire, while an app
   * documenting its own kit writes the literal. Both must draw the same thing.
   */
  test('a string is coerced into the one kind the option accepts', () => {
    expect(coercePreviewValue('avatar', 'max', '2')).toBe(2)
    expect(coercePreviewValue('swatch', 'showHex', 'true')).toBe(true)
    expect(coercePreviewValue('swatch', 'showHex', 'false')).toBe(false)
  })

  /**
   * An option that ACCEPTS a string keeps the string it was given. There is
   * nothing to correct — the author wrote a string and the option takes one —
   * and coercing from the value's own shape would turn a legitimate `'2'`
   * placeholder into the number two.
   */
  test('an option that accepts a string is left alone', () => {
    expect(coercePreviewValue('badge', 'variant', 'outline')).toBe('outline')
    expect(coercePreviewValue('input', 'placeholder', '2')).toBe('2')
  })

  /** A non-string is already the value the option wants. */
  test('a number and a boolean pass through untouched', () => {
    expect(coercePreviewValue('avatar', 'max', 3)).toBe(3)
    expect(coercePreviewValue('swatch', 'showHex', false)).toBe(false)
  })

  /**
   * An unknown path is written verbatim rather than guessed at. A typo that
   * silently became a number would draw a picture of something the author never
   * asked for.
   */
  test('an option the walk does not publish is written verbatim', () => {
    expect(coercePreviewValue('badge', 'not-an-option', '2')).toBe('2')
  })
})

describe('catalogSpecimenWithOption', () => {
  /**
   * MEASURED, and the whole difference between a preview and a picture of the
   * default: `badge`'s catalogue specimen is a `container` of several badges, so
   * writing `variant` onto its root would put the field on a `container` — which
   * declares no such thing — and every preview of that option would draw the
   * same row untouched.
   */
  test('a composing specimen is unwrapped to the type’s own node', () => {
    const badge = drawn('badge', 'variant', 'outline')
    expect(badge['type']).toBe('badge')
    expect(badge['variant']).toBe('outline')
  })

  test('a specimen that IS one control takes the option on its root', () => {
    const swatch = drawn('swatch', 'showHex', false)
    expect(swatch['type']).toBe('swatch')
    expect(swatch['showHex']).toBe(false)
    // The illustrative content survives: a swatch with no token is an empty box.
    expect(typeof swatch['token']).toBe('string')
  })

  /** The coercion and the write are one operation, so a row template draws the literal's picture. */
  test('a string value reaches the node as the kind the option declares', () => {
    expect(drawn('avatar', 'max', '2')['max']).toBe(2)
  })

  /**
   * `columns[].format` sets the option on EVERY element: a preview of that
   * option is a picture of what it does to the column list, not to its first
   * column.
   */
  test('an array level writes through every element', () => {
    const table = drawn('table', 'columns[].label', 'Renamed')
    const columns = table['columns'] as readonly Record<string, unknown>[]
    expect(columns.length).toBeGreaterThan(1)
    for (const column of columns) expect(column['label']).toBe('Renamed')
    // And the elements keep everything else they carried.
    expect(typeof columns[0]?.['field']).toBe('string')
  })

  /** A dotted path reaches a nested option without flattening the branch. */
  test('a dotted path writes at depth', () => {
    const table = drawn('table', 'pagination.pageSize', 5)
    expect((table['pagination'] as Record<string, unknown>)['pageSize']).toBe(5)
  })

  /**
   * `undefined` covers every reason there is nothing to draw, and the caller
   * wants one answer for all of them: a frame around nothing would leave a
   * reader believing the type has no specimen rather than no existence.
   */
  test('a type the catalogue does not draw yields nothing', () => {
    // `dialog` and not `form`: a bare form is drawable, so it would leave this
    // asserting only its second line.
    expect(catalogSpecimenWithOption('dialog', 'dismissible', false)).toBeUndefined()
    expect(catalogSpecimenWithOption('not-a-type', 'variant', 'outline')).toBeUndefined()
  })

  /**
   * The one write that would REPLACE the drawing rather than configure it.
   *
   * `type` is the key the component renderer dispatches on, and the catalogue
   * refuses to hand out a `form` at all — a preview frame may carry no write
   * path (ADR-022 A3 clause 2). So a path aimed at a `type` key draws nothing.
   *
   * The literal spellings are refused at boot too. These cover the forms boot
   * cannot see — a `$param.` path off a URL and a `$record.` path off a row both
   * resolve to an ordinary string by the time they reach here.
   */
  test('a path aimed at an unpublished `type` key draws nothing', () => {
    expect(catalogSpecimenWithOption('badge', 'type', 'form')).toBeUndefined()
    expect(catalogSpecimenWithOption('card', 'children[].type', 'form')).toBeUndefined()
    expect(catalogSpecimenWithOption('item', 'children[].type', 'form')).toBeUndefined()
  })

  /**
   * And an option that merely SHARES the word is drawn, because it is an
   * ordinary option a Configuration section exists to illustrate: a column's
   * data kind names a field type, not a component.
   */
  test('a published option whose last segment is `type` still draws', () => {
    const table = drawn('table', 'columns[].type', 'number')
    const columns = table['columns'] as readonly Record<string, unknown>[]
    expect(columns.length).toBeGreaterThan(0)
    for (const column of columns) expect(column['type']).toBe('number')
  })
})
