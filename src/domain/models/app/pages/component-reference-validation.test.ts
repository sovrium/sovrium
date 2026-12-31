/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllComponentReferences } from './component-reference-validation'

const components = [
  { name: 'plan-card', type: 'container', children: [{ $ref: 'trust-strip' }] },
  { name: 'trust-strip', type: 'text', content: 'No card required' },
]

describe('validateAllComponentReferences', () => {
  test('accepts a bare $ref, with or without vars, naming a declared template', () => {
    const app = {
      components,
      pages: [
        {
          name: 'pricing',
          components: [
            { $ref: 'plan-card', vars: { plan: 'Team' } },
            { type: 'container', children: [{ $ref: 'trust-strip' }] },
          ],
        },
      ],
    }
    expect(validateAllComponentReferences(app)).toBe(true)
  })

  test('refuses a bare $ref naming no template, with both readings in the message', () => {
    const app = { components, pages: [{ name: 'pricing', components: [{ $ref: 'plan-crad' }] }] }
    const result = validateAllComponentReferences(app)

    expect(result).not.toBe(true)
    expect(result).toContain("'plan-crad'")
    expect(result).toContain('app.components')
    expect(result).toContain('./plan-crad.yaml')
    expect(result).toContain("page 'pricing'")
  })

  test('refuses an unknown name placed inside a template body', () => {
    const app = { components: [{ name: 'hero', type: 'container', children: [{ $ref: 'nope' }] }] }
    expect(validateAllComponentReferences(app)).toContain("template 'hero'")
  })

  test('refuses when the app declares no templates at all', () => {
    const app = { pages: [{ name: 'home', components: [{ $ref: 'hero' }] }] }
    expect(validateAllComponentReferences(app)).toContain("'hero'")
  })

  test('ignores an action template reference, which carries its step name', () => {
    const app = { pages: [{ name: 'home', actions: [{ name: 'alert', $ref: 'notify-admin' }] }] }
    expect(validateAllComponentReferences(app)).toBe(true)
  })

  test('ignores a path-shaped $ref', () => {
    const app = { pages: [{ name: 'home', components: [{ $ref: './x.yaml' }] }] }
    expect(validateAllComponentReferences(app)).toBe(true)
  })

  test('accepts a component: placement naming a declared template, in every form', () => {
    const app = {
      components,
      pages: [
        {
          name: 'pricing',
          components: [
            { component: 'trust-strip' },
            { component: 'plan-card', vars: { plan: 'Team' } },
            { component: 'plan-card', variables: { plan: 'Team' } },
          ],
        },
      ],
    }
    expect(validateAllComponentReferences(app)).toBe(true)
  })

  test('refuses a component: placement naming no template, in every form, with no file spelling', () => {
    for (const placement of [
      { component: 'plan-crad' },
      { component: 'plan-crad', vars: { plan: 'Team' } },
      { component: 'plan-crad', variables: { plan: 'Team' } },
    ]) {
      const result = validateAllComponentReferences({
        components,
        pages: [{ name: 'pricing', components: [placement] }],
      })
      expect(result).toContain("'plan-crad'")
      expect(result).toContain('app.components')
      expect(result).toContain("page 'pricing'")
      expect(result).not.toContain('.yaml')
    }
  })

  test('ignores a component field that is not a placement by shape', () => {
    const app = {
      components,
      pages: [
        {
          name: 'home',
          components: [
            // a specimen holds a component OBJECT beside `type`
            { type: 'specimen', component: { type: 'button', content: 'Go' } },
            // an openSheet action carries `action`
            { type: 'button', props: { onClick: { action: 'openSheet', component: 'x' } } },
            // both value keys at once is not the placement shape
            { component: 'missing', vars: {}, variables: {} },
            // a string component beside `type` is a field, not a placement
            { type: 'preview', component: 'missing' },
            // a specimen subject names a template, but is not a list member
            { type: 'specimen', subject: { component: '$record.name' } },
          ],
        },
      ],
    }
    expect(validateAllComponentReferences(app)).toBe(true)
  })

  test('refuses an unknown name placed with slot children, in both forms', () => {
    const byComponent = {
      components,
      pages: [{ name: 'home', components: [{ component: 'missing', children: ['Body'] }] }],
    }
    const byRef = {
      components,
      pages: [{ name: 'home', components: [{ $ref: 'missing', children: ['Body'] }] }],
    }
    expect(validateAllComponentReferences(byComponent)).toContain('component: missing')
    expect(validateAllComponentReferences(byRef)).toContain('$ref: missing')
  })

  test('refuses an unknown name placed among the slot children of another placement', () => {
    const app = {
      components,
      pages: [
        {
          name: 'home',
          components: [{ component: 'plan-card', children: [{ component: 'missing' }] }],
        },
      ],
    }
    expect(validateAllComponentReferences(app)).toContain('component: missing')
  })
})
