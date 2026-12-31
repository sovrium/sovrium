/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { coreFields } from './core'

describe('modules/core', () => {
  test('decodes an open props record and refuses a non-object props', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(coreFields))
    expect(decode({ props: { className: 'p-4', 'data-testid': 'hero', count: 3 } })).toEqual({
      props: { className: 'p-4', 'data-testid': 'hero', count: 3 },
    })
    expect(() => decode({ props: 'p-4' })).toThrow('at ["props"]')
  })

  test('refuses a prop whose key is neither camelCase nor data-/aria-, naming the key', () => {
    // Effect 4 skips a Record entry whose KEY fails a pattern on the key
    // schema, so the pattern runs as a check over the decoded record instead:
    // the key is refused at its own path rather than silently lost.
    const decode = Schema.decodeUnknownSync(Schema.Struct(coreFields))
    expect(() => decode({ props: { 'bad key': 1, className: 'p-4' } })).toThrow(
      'at ["props"]["bad key"]'
    )
    expect(() => decode({ props: { 'bad key': 1, className: 'p-4' } })).toThrow(
      /Property key must be camelCase/
    )
  })

  test('coreFields contains props key', () => {
    expect('props' in coreFields).toBe(true)
  })
})

describe('coreFields.classes', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(coreFields))

  test('carries part, variant and state classes for one instance', () => {
    const decoded = decode({
      props: { className: 'flex flex-col' },
      classes: {
        parts: { link: 'h-8 px-2.5 text-muted-foreground' },
        states: { current: { link: 'bg-primary-subtle' } },
      },
    })
    expect(decoded.classes?.parts?.['link']).toBe('h-8 px-2.5 text-muted-foreground')
    expect(decoded.classes?.states?.current?.['link']).toBe('bg-primary-subtle')
  })

  test('refuses a state class list that repeats its prefix', () => {
    expect(() => decode({ classes: { states: { hover: { link: 'hover:underline' } } } })).toThrow()
  })
})
