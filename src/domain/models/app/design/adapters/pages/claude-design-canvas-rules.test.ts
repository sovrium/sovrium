/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CANVAS_RULE, canvasRulesOf, drawnRulesOf } from './claude-design-canvas-rules'

const PAGE = {
  name: 'ticket',
  components: [
    { type: 'text', content: 'Hello, $currentUser.name' },
    { type: 'container', visibility: { roles: ['admin'] } },
    { type: 'form', formRef: 'reply' },
    { type: 'button', action: { type: 'navigate', path: '/dashboard' }, children: ['Back'] },
    { type: 'text', content: 'Plain copy' },
    { type: 'card' },
  ],
}

const MAP = {
  nodes: [
    {
      id: 'ticket:/components/0',
      type: 'text',
      contentHash: 'a',
      bindings: [{ property: 'content', expression: '$currentUser.name', references: [] }],
    },
    {
      id: 'ticket:/components/1',
      type: 'container',
      contentHash: 'b',
      visibility: { roles: ['admin'] },
    },
    { id: 'ticket:/components/2', type: 'form', contentHash: 'c' },
    { id: 'ticket:/components/3', type: 'button', contentHash: 'd' },
    { id: 'ticket:/components/4', type: 'text', contentHash: 'e' },
    {
      id: 'ticket:/components/5',
      type: 'card',
      contentHash: 'f',
      provenance: {
        kind: 'template' as const,
        name: 'stat-card',
        placement: 'ticket:/components/5',
      },
    },
  ],
}

describe('canvasRulesOf', () => {
  test('carries each rule as the config writes it, and none on a literal or a template node', () => {
    expect(canvasRulesOf(MAP, PAGE)).toEqual({
      'ticket:/components/0': { [CANVAS_RULE.bind]: 'Hello, $currentUser.name' },
      'ticket:/components/1': { [CANVAS_RULE.visible]: '{"roles":["admin"]}' },
      'ticket:/components/2': { [CANVAS_RULE.form]: 'reply' },
      'ticket:/components/3': { [CANVAS_RULE.href]: '/dashboard' },
    })
  })
})

describe('drawnRulesOf', () => {
  test('reads each rule an element carries, a link only on a button', () => {
    const attributes = {
      [CANVAS_RULE.source]: '{"table":"tickets"}',
      [CANVAS_RULE.href]: '/dashboard',
    }
    expect(drawnRulesOf(attributes, 'button')).toEqual({
      source: '{"table":"tickets"}',
      href: '/dashboard',
    })
    expect(drawnRulesOf(attributes, 'link')).toEqual({ source: '{"table":"tickets"}' })
    expect(drawnRulesOf({}, 'text')).toBeUndefined()
  })
})
