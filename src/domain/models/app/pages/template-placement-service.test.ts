/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { placedNode, placementVars } from './template-placement-service'

describe('placementVars', () => {
  test('reads `variables`, else `vars`, else nothing', () => {
    expect(placementVars({ variables: { a: 1 }, vars: { b: 2 } })).toEqual({ a: 1 })
    expect(placementVars({ vars: { b: 2 } })).toEqual({ b: 2 })
    expect(placementVars({ vars: 'text' })).toEqual({})
  })
})

describe('placedNode', () => {
  test('fills the names a placement passes, at any depth, and keeps the others', () => {
    const template = { name: 't', type: 'div', children: [{ id: '$chat', agent: '$other' }] }
    expect(placedNode(template, { chat: 'help' })).toEqual({
      name: 't',
      type: 'div',
      children: [{ id: 'help', agent: '$other' }],
    })
  })

  test('a whole-string name takes a structured value', () => {
    expect(placedNode({ props: '$box' }, { box: { a: [1] } })).toEqual({ props: { a: [1] } })
  })

  test('a template that declares inputs drops the ones left out', () => {
    const template = {
      name: 't',
      inputs: { agent: { kind: 'text' }, chat: { kind: 'text', required: true } },
      type: 'ai-chat',
      id: '$chat',
      agent: '$agent',
    }
    const placed = placedNode(template, { chat: 'help' }) as Readonly<Record<string, unknown>>
    expect(placed['id']).toBe('help')
    expect(placed).not.toHaveProperty('agent')
  })
})
