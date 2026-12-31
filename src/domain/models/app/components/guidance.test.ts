/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComponentTemplateSchema } from './component'
import { ComponentGuidanceSchema } from './guidance'

const decode = Schema.decodeUnknownSync(ComponentGuidanceSchema)
const decodeTemplate = Schema.decodeUnknownSync(ComponentTemplateSchema)

describe('ComponentGuidanceSchema', () => {
  test('round-trips all three guidance fields', () => {
    const guidance = {
      usage: 'A titled band introducing a page section.',
      when: 'Use above any section carrying more than three children.',
      dont: 'Never nest one inside another — the heading levels collide.',
    }

    expect(decode(guidance)).toEqual(guidance)
  })

  test('accepts usage alone — one line of guidance is a real and common state', () => {
    expect(decode({ usage: 'The single conversion band on a page.' })).toEqual({
      usage: 'The single conversion band on a page.',
    })
  })

  test('accepts `dont` alone — the refusal is the most load-bearing of the three', () => {
    expect(decode({ dont: 'Never use it to signal state. Weight carries state.' })).toEqual({
      dont: 'Never use it to signal state. Weight carries state.',
    })
  })

  test('rejects an empty guidance line in any of the three fields', () => {
    expect(() => decode({ usage: '' })).toThrow()
    expect(() => decode({ when: '' })).toThrow()
    expect(() => decode({ dont: '' })).toThrow()
  })
})

describe('guidance on a component template', () => {
  test('a template carries its own guidance, so a rename cannot half-apply', () => {
    // There is no second place holding the name, so nothing can be left
    // pointing at an old one, and no cross-key rule is needed.
    const template = decodeTemplate({
      name: 'section-header',
      type: 'container',
      guidance: { usage: 'A titled band introducing a page section.' },
      children: [{ type: 'text', element: 'h2', content: '$title' }],
    })

    expect(template.guidance).toEqual({ usage: 'A titled band introducing a page section.' })
  })

  test('guidance is optional — most templates declare none', () => {
    const template = decodeTemplate({
      name: 'icon-badge',
      type: 'badge',
      children: [{ type: 'text', content: '$text' }],
    })

    expect(template.guidance).toBeUndefined()
  })

  test('an empty guidance line is refused through the template too', () => {
    expect(() =>
      decodeTemplate({
        name: 'section-header',
        type: 'container',
        guidance: { usage: '' },
      })
    ).toThrow()
  })
})
