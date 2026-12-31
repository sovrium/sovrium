/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Cause, Exit, Schema } from 'effect'
import { ComponentPropsSchema, ComponentPropValueSchema } from './props'

describe('ComponentPropValueSchema', () => {
  test('should accept string values', () => {
    // GIVEN: String property value
    const value = 'text-$color bg-$bgColor'

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentPropValueSchema)(value)

    // THEN: String should be accepted
    expect(result).toBe('text-$color bg-$bgColor')
  })

  test('should accept number values', () => {
    // GIVEN: Number property value
    const value = 100

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentPropValueSchema)(value)

    // THEN: Number should be accepted
    expect(result).toBe(100)
  })

  test('should accept boolean values', () => {
    // GIVEN: Boolean property values
    const trueValue = true
    const falseValue = false

    // WHEN: Schema validation is performed
    const result1 = Schema.decodeSync(ComponentPropValueSchema)(trueValue)
    const result2 = Schema.decodeSync(ComponentPropValueSchema)(falseValue)

    // THEN: Booleans should be accepted
    expect(result1).toBe(true)
    expect(result2).toBe(false)
  })

  test('should accept object values', () => {
    // GIVEN: Object property value
    const value = { nested: 'value', count: 10 }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentPropValueSchema)(value)

    // THEN: Object should be accepted
    expect(result).toEqual({ nested: 'value', count: 10 })
  })

  test('should accept array values', () => {
    // GIVEN: Array property value
    const value = [1, 2, 3, 'four']

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentPropValueSchema)(value)

    // THEN: Array should be accepted
    expect(result).toEqual([1, 2, 3, 'four'])
  })
})

describe('ComponentPropsSchema', () => {
  test('should accept props with string values', () => {
    // GIVEN: Props with string property
    const props = {
      className: 'text-$color bg-$bgColor',
      size: '$size',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentPropsSchema)(props)

    // THEN: Props should be accepted
    expect(result.className).toBe('text-$color bg-$bgColor')
    expect(result.size).toBe('$size')
  })

  test('should accept props with mixed value types', () => {
    // GIVEN: Props with various value types
    const props = {
      className: 'text-$color',
      enabled: true,
      count: 10,
      maxWidth: 'max-w-$width',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentPropsSchema)(props)

    // THEN: All prop types should be accepted
    expect(result.className).toBe('text-$color')
    expect(result.enabled).toBe(true)
    expect(result.count).toBe(10)
    expect(result.maxWidth).toBe('max-w-$width')
  })

  test('should accept props with nested objects', () => {
    // GIVEN: Props with nested object value
    const props = {
      style: {
        color: 'red',
        fontSize: 16,
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentPropsSchema)(props)

    // THEN: Nested object should be accepted
    expect(result.style).toEqual({ color: 'red', fontSize: 16 })
  })

  test('should accept props with array values', () => {
    // GIVEN: Props with array value
    const props = {
      items: ['one', 'two', 'three'],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentPropsSchema)(props)

    // THEN: Array should be accepted
    expect(result.items).toEqual(['one', 'two', 'three'])
  })

  test('should accept empty props object', () => {
    // GIVEN: Empty props
    const props = {}

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentPropsSchema)(props)

    // THEN: Empty object should be accepted
    expect(result).toEqual({})
  })

  test('should accept alphanumeric keys', () => {
    // GIVEN: Props with camelCase keys
    const props = {
      className: 'text-blue',
      maxWidth: '100%',
      zIndex: 10,
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentPropsSchema)(props)

    // THEN: All keys should be accepted
    expect(Object.keys(result)).toHaveLength(3)
  })

  test('should accept a className carrying arbitrary values and $var tokens', () => {
    // GIVEN: the two arbitrary-value syntaxes and a substitution token
    const props = {
      className: 'p-4 md:p-8 bg-[oklch(0.5_0.1_250)] text-(length:--sv-density-text) text-$color',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentPropsSchema)(props)

    // THEN: accepted — arbitrary values are the reason the syntax exists, and
    // `$var` substitution runs after decode
    expect(result.className).toBe(props.className)
  })

  test('should refuse a className carrying an asset fetch, naming the token', () => {
    // GIVEN: an outbound request declared inside a styling field
    const props = { className: 'rounded bg-[url(https://tracker.example/x.png)]' }

    // WHEN: Schema validation is performed
    // THEN: refused at the decode boundary, with the class-list schema's own
    // message — the construct, the offending token, and where it belongs
    expect(() => Schema.decodeSync(ComponentPropsSchema)(props)).toThrow(
      /`url\(`[\s\S]*bg-\[url\(https:\/\/tracker\.example\/x\.png\)\]/
    )
  })

  test('should refuse the HTML `class` spelling on the same terms', () => {
    // GIVEN: the spelling an author reaches for out of habit
    const props = { class: 'content-[attr(data-value)]' }

    // WHEN / THEN: refused too — validating only `className` would leave the
    // habit as the escape hatch
    expect(() => Schema.decodeSync(ComponentPropsSchema)(props)).toThrow(/`attr\(`/)
  })

  test('should leave non-class props untouched by the class-list check', () => {
    // GIVEN: a prop that is not a class list and legitimately carries a URL
    const props = { href: 'https://example.com/x.png', className: 'p-4' }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentPropsSchema)(props)

    // THEN: accepted — the check is scoped to the two keys that become CSS
    expect(result.href).toBe('https://example.com/x.png')
  })

  test('should refuse a key starting with a number, naming the key and the pattern', () => {
    // GIVEN: Props with an invalid key (starts with a number) beside a valid one
    const props = {
      '2xl': 'value',
      validKey: 'valid',
    }

    // WHEN: Schema validation is performed with the default decode options
    const result = Schema.decodeExit(ComponentPropsSchema)(props)

    // THEN: refused — the key is never silently dropped
    expect(Exit.isFailure(result)).toBe(true)
    const message = String(Cause.squash((result as Exit.Failure<unknown, unknown>).cause))
    expect(message).toContain('2xl')
    expect(message).toContain('data-/aria-')
  })

  test('should refuse a mistyped key under the app pipeline options too', () => {
    // GIVEN: a kebab-case key without a data-/aria- prefix
    const props = { 'max-width': '100px' }

    // WHEN: decoded the way the app config is decoded
    const decode = () =>
      Schema.decodeSync(ComponentPropsSchema)(props, {
        onExcessProperty: 'error',
        errors: 'all',
      })

    // THEN: refused with the pattern message, not an unexplained unknown key
    expect(decode).toThrow(/Property key must be camelCase/)
  })

  test('should report every mistyped key in one run', () => {
    // GIVEN: two mistyped keys
    const props = { '2xl': 'a', 'data-': 'b', className: 'p-4' }

    // WHEN: decoded with errors: all
    const decode = () => Schema.decodeSync(ComponentPropsSchema)(props, { errors: 'all' })

    // THEN: both keys are named
    expect(decode).toThrow(/2xl[\s\S]*data-/)
  })
})
