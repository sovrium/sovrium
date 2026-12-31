/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { InputGroupTypeLiteral, inputGroupFields } from './input-group'

const decode = Schema.decodeUnknownSync(Schema.Struct(inputGroupFields))

describe('InputGroupTypeLiteral', () => {
  test('decodes "input-group"', () => {
    // `decodeSync`, not `decodeUnknownSync`: the literal is already assignable
    // to the Encoded type, so the unknown door would discard the compile-time
    // check for nothing.
    expect(Schema.decodeSync(InputGroupTypeLiteral)('input-group')).toBe('input-group')
  })

  test('refuses the type it wraps', () => {
    // The whole argument for this type is that an addon changes the box rather
    // than decorating it, so `input` must not decode here.
    expect(() => Schema.decodeUnknownSync(InputGroupTypeLiteral)('input')).toThrow()
  })
})

describe('inputGroupFields: the minimum', () => {
  test('every key is optional — a bare group is a plain input', () => {
    // Nothing here is required, and that is the honest shape: the group with no
    // addon is a valid degenerate case, not a config error.
    expect(() => decode({})).not.toThrow()
  })

  test('needs only a prefix to be a group', () => {
    expect(decode({ prefix: '€' }).prefix).toBe('€')
  })
})

describe('inputGroupFields: the three slots', () => {
  test('the addons and the action compose in one declaration', () => {
    // The docstring says declaring more than one slot is legal and draws them in
    // order — the seam rules are about the pair, and they already cover three.
    const decoded = decode({
      prefix: 'https://',
      suffix: '.sovrium.com',
      action: { label: 'Check', href: '/dns/check' },
    })
    expect(decoded.prefix).toBe('https://')
    expect(decoded.suffix).toBe('.sovrium.com')
    expect(decoded.action?.label).toBe('Check')
  })

  test('refuses an empty prefix or suffix', () => {
    // An addon is drawn as its own box: an empty one is a visible seam with
    // nothing in it, which is not what omitting the key does.
    expect(() => decode({ prefix: '' })).toThrow()
    expect(() => decode({ suffix: '' })).toThrow()
  })

  test('refuses an action with no href', () => {
    // Required by construction, for the reason `description-list` states at
    // length: an attached control with nowhere to go is a control that does
    // nothing, and a clipboard action would need a runtime scoped to code blocks.
    expect(() => decode({ action: { label: 'Browse' } })).toThrow()
  })

  test('refuses an action with no label', () => {
    expect(() => decode({ action: { href: '/records/invoices' } })).toThrow()
  })

  test('refuses an empty action label or href', () => {
    expect(() => decode({ action: { label: '', href: '/x' } })).toThrow()
    expect(() => decode({ action: { label: 'Browse', href: '' } })).toThrow()
  })
})

describe('inputGroupFields: the inner input', () => {
  test('decodes all seven HTML input types', () => {
    for (const inputType of [
      'text',
      'email',
      'password',
      'number',
      'tel',
      'url',
      'search',
    ] as const) {
      expect(decode({ inputType }).inputType).toBe(inputType)
    }
  })

  test('refuses an input type outside the seven', () => {
    // `date` and `checkbox` are real HTML input types and still refused: the
    // group draws a single-line box, and its own kit types own the rest.
    expect(() => decode({ inputType: 'date' })).toThrow()
    expect(() => decode({ inputType: 'checkbox' })).toThrow()
  })

  test('refuses an empty name', () => {
    // The name is what a submitted value is keyed by; an empty one keys nothing.
    expect(() => decode({ name: '' })).toThrow()
  })

  test('accepts an EMPTY label, placeholder and value', () => {
    // None of the three carries a length check, unlike `name` and the addons —
    // an empty initial value is the ordinary state of an untouched field.
    const decoded = decode({ label: '', placeholder: '', value: '' })
    expect(decoded.label).toBe('')
    expect(decoded.value).toBe('')
  })
})

describe('inputGroupFields: the full round trip', () => {
  test('carries every key at once', () => {
    const decoded = decode({
      label: 'Amount',
      name: 'amount',
      inputType: 'number',
      placeholder: '0.00',
      value: '$record.amount',
      prefix: '€',
      suffix: 'TTC',
      action: { label: 'Recalculate', href: '/invoices/1/recalculate' },
      visibility: { roles: ['admin'] },
    })
    expect(decoded.name).toBe('amount')
    expect(decoded.inputType).toBe('number')
    expect(decoded.prefix).toBe('€')
    expect(decoded.action?.href).toBe('/invoices/1/recalculate')
  })
})

describe('input-group addons, textarea control and action styling', () => {
  test('decodes addons at every alignment, a textarea control and a styled action', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(inputGroupFields))
    const group = {
      control: 'textarea',
      addons: [
        { align: 'inline-start', icon: 'search' },
        { align: 'block-end', text: '0 / 280' },
        { kbd: '⌘K' },
      ],
      action: { label: 'Open', href: '/s/7f3a', variant: 'secondary', size: 'xs' },
    } as const
    expect(decode(group)).toEqual(group)
  })

  test('refuses an unknown alignment', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(inputGroupFields))
    expect(() => decode({ addons: [{ align: 'center', text: 'x' }] })).toThrow()
  })
})
