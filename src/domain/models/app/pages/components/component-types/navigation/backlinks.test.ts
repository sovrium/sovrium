/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComponentTypeSchema } from '../component-type-union-definitions'
import { BacklinksTypeLiteral, backlinksFields } from './backlinks'

describe('BacklinksTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(BacklinksTypeLiteral)

  test('accepts "backlinks"', () => {
    expect(decode('backlinks')).toBe('backlinks')
  })

  test('rejects another type name', () => {
    expect(() => decode('backlink')).toThrow()
  })

  test('is one of the component types a page may place', () => {
    expect(Schema.decodeSync(ComponentTypeSchema)('backlinks')).toBe('backlinks')
  })
})

describe('backlinksFields', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(backlinksFields))

  test('decodes props and a visibility rule', () => {
    expect(decode({ props: { className: 'mt-8' }, visibility: { when: 'authenticated' } })).toEqual(
      {
        props: { className: 'mt-8' },
        visibility: { when: 'authenticated' },
      }
    )
  })

  test('refuses an invalid visibility rule', () => {
    expect(() => decode({ visibility: { when: 'sometimes' } })).toThrow('at ["visibility"]["when"]')
  })

  test('takes no options of its own: text content is not carried', () => {
    expect(decode({ content: 'Linked from' })).toEqual({})
  })
})
