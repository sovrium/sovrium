/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import {
  ContainerElementSchema,
  ContainerRepeatSchema,
  ContainerTypeLiteral,
  containerFields,
} from './container'

describe('container', () => {
  test('ContainerTypeLiteral decodes "container"', () => {
    const decode = Schema.decodeUnknownSync(ContainerTypeLiteral)
    expect(decode('container')).toBe('container')
  })

  test('ContainerTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(ContainerTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('ContainerElementSchema accepts every block element the renderer draws', () => {
    const decode = Schema.decodeUnknownSync(ContainerElementSchema)
    for (const element of [
      'div',
      'section',
      'main',
      'aside',
      'nav',
      'header',
      'footer',
      'article',
      'ul',
      'ol',
      'li',
    ]) {
      expect(String(decode(element))).toBe(element)
    }
  })

  test('ContainerElementSchema refuses a text element, naming the elements it accepts', () => {
    // A container holds children and the renderer has no paragraph container,
    // so `p` is refused. This refusal is the line `sovrium validate` and the
    // boot both print, so it has to name the alternatives.
    const decode = Schema.decodeUnknownResult(ContainerElementSchema)
    for (const element of ['p', 'span', 'h1', 'dl']) {
      const result = decode(element)
      expect(Result.isFailure(result)).toBe(true)
      if (Result.isFailure(result)) {
        expect(String(result.failure)).toContain('"div" | "section"')
      }
    }
  })

  test('containerFields contains props from core', () => {
    expect('props' in containerFields).toBe(true)
  })

  // `repeat` ------------------------------------------------

  test('ContainerRepeatSchema decodes a record field name', () => {
    const decode = Schema.decodeUnknownSync(ContainerRepeatSchema)
    expect(decode({ record: 'steps' })).toEqual({ record: 'steps' })
  })

  test('ContainerRepeatSchema rejects an empty field name', () => {
    // An empty name reads as "repeat over nothing", which is the shape that
    // renders zero copies for a reason the author cannot see in the config.
    const decode = Schema.decodeUnknownSync(ContainerRepeatSchema)
    expect(() => decode({ record: '' })).toThrow()
  })

  test('ContainerRepeatSchema requires the record key', () => {
    const decode = Schema.decodeUnknownSync(ContainerRepeatSchema)
    expect(() => decode({})).toThrow()
  })

  test('containerFields declares repeat', () => {
    expect('repeat' in containerFields).toBe(true)
  })

  test('repeat is OPTIONAL — a container without it decodes unchanged', () => {
    // The default adds nothing. This is the control that fails the day the key
    // stops being additive.
    const decode = Schema.decodeUnknownSync(Schema.Struct(containerFields))
    expect(decode({ element: 'section' })).toEqual({ element: 'section' })
  })

  test('a container carrying repeat decodes', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(containerFields))
    expect(decode({ element: 'section', repeat: { record: 'steps' } })).toEqual({
      element: 'section',
      repeat: { record: 'steps' },
    })
  })

  // `repeat.as` ---------------------------------------------------------------

  test('ContainerRepeatSchema decodes an element name beside the field', () => {
    const decode = Schema.decodeUnknownSync(ContainerRepeatSchema)
    expect(decode({ record: 'legs', as: 'leg' })).toEqual({ record: 'legs', as: 'leg' })
  })

  test('ContainerRepeatSchema keeps as OPTIONAL — a repeat without it decodes unchanged', () => {
    // Without a name, `$record.` means the element.
    const decode = Schema.decodeUnknownSync(ContainerRepeatSchema)
    expect(decode({ record: 'steps' })).toEqual({ record: 'steps' })
  })

  test('ContainerRepeatSchema rejects an empty element name', () => {
    // `$.` names nothing; an empty name could never be referenced.
    const decode = Schema.decodeUnknownSync(ContainerRepeatSchema)
    expect(() => decode({ record: 'legs', as: '' })).toThrow()
  })
})
