/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  COMPONENT_STATE_DESCRIPTIONS,
  COMPONENT_STATE_VARIANTS,
  ComponentClassesSchema,
  ComponentStyleSchema,
} from './component-style'

const decodeClasses = Schema.decodeUnknownSync(ComponentClassesSchema)

describe('the `current` state', () => {
  test('maps to the aria-current variant the engine writes, and is described', () => {
    expect(COMPONENT_STATE_VARIANTS.current).toBe('aria-[current=page]')
    expect(COMPONENT_STATE_DESCRIPTIONS.current).toContain('current link')
  })

  test('decodes an unprefixed class list for a named part', () => {
    const decoded = decodeClasses({
      states: { current: { link: 'bg-primary-subtle font-medium text-primary-subtle-foreground' } },
    })
    expect(decoded.states?.current?.['link']).toBe(
      'bg-primary-subtle font-medium text-primary-subtle-foreground'
    )
  })

  test('refuses a class list that repeats the state prefix', () => {
    expect(() =>
      decodeClasses({ states: { current: { link: 'aria-[current=page]:bg-primary-subtle' } } })
    ).toThrow(/WITHOUT its state prefix/)
  })
})

describe('ComponentClassesSchema — one instance', () => {
  test('takes the same shape as design.components.<type>', () => {
    const value = {
      parts: { root: 'flex flex-col', link: 'h-8 rounded-md px-2.5', groupLabel: 'font-mono' },
      variants: { compact: { link: 'h-7' } },
      states: { hover: { link: 'bg-card' } },
      replace: false,
    }
    expect(decodeClasses(value)).toEqual(Schema.decodeSync(ComponentStyleSchema)(value))
  })

  test('refuses an unknown state by name under the strict decode the app uses', () => {
    expect(() =>
      Schema.decodeUnknownSync(ComponentClassesSchema)(
        { states: { active_page: { link: 'font-medium' } } },
        { onExcessProperty: 'error' }
      )
    ).toThrow(/active_page/)
  })
})
