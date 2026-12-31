/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateTemplateCycles } from './component-cycle-validation'

const template = (name: string, places: readonly string[]) => ({
  name,
  type: 'container',
  children: places.map((placed) => ({ component: placed, vars: {} })),
})

describe('validateTemplateCycles', () => {
  test('accepts templates placing others without leading back', () => {
    const app = { components: [template('header', ['nav-item']), template('nav-item', [])] }
    expect(validateTemplateCycles(app)).toBe(true)
  })

  test('accepts one template placed twice by the same parent', () => {
    const app = { components: [template('menu', ['item', 'item']), template('item', [])] }
    expect(validateTemplateCycles(app)).toBe(true)
  })

  test('refuses a template placing itself directly', () => {
    const app = {
      components: [
        { name: 'tree-node', type: 'container', children: [{ $ref: 'tree-node', vars: {} }] },
      ],
    }
    expect(validateTemplateCycles(app)).toContain('tree-node → tree-node')
  })

  test('refuses a cycle through other templates, naming it in order', () => {
    const app = { components: [template('menu', ['submenu']), template('submenu', ['menu'])] }
    const message = validateTemplateCycles(app)
    expect(message).toStartWith('Template "menu" places itself: menu → submenu → menu.')
  })

  test('names the shortest chain back', () => {
    const app = {
      components: [template('a', ['b', 'c']), template('b', ['c']), template('c', ['a'])],
    }
    expect(validateTemplateCycles(app)).toContain('a → c → a.')
  })

  test('reads a placement at any depth of a template body', () => {
    const app = {
      components: [
        {
          name: 'card',
          type: 'container',
          children: [{ type: 'container', children: [{ component: 'card' }] }],
        },
      ],
    }
    expect(validateTemplateCycles(app)).toContain('card → card')
  })

  test('leaves a placement naming no template to the rule that refuses it', () => {
    expect(validateTemplateCycles({ components: [template('menu', ['missing'])] })).toBe(true)
  })
})
