/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { adaptN8nExport, isN8nExport } from './n8n-adapter-service'
import { tokeniseN8nValue } from './n8n-expression-service'

const node = (name: string, type: string, parameters: Record<string, unknown>) => ({
  name,
  type,
  parameters,
})

const WORKFLOW = {
  name: 'Route leads',
  active: true,
  nodes: [
    node('Hook', 'n8n-nodes-base.webhook', { httpMethod: 'POST' }),
    node('Score', 'n8n-nodes-base.code', { jsCode: 'return []' }),
    node('Notify', 'n8n-nodes-base.slack', {
      resource: 'message',
      operation: 'post',
      text: '={{ $node["Hook"].json.body.name }}: {{ $json.score }}',
    }),
    node('Merge', 'n8n-nodes-base.merge', { mode: 'combine' }),
  ],
  connections: {
    Hook: { main: [[{ node: 'Score', type: 'main', index: 0 }]] },
    Score: { main: [[{ node: 'Notify', type: 'main', index: 0 }]] },
    Notify: { main: [[{ node: 'Merge', type: 'main', index: 0 }]] },
  },
}

describe('isN8nExport', () => {
  test('recognises one workflow or an array of them', () => {
    expect(isN8nExport(WORKFLOW)).toBe(true)
    expect(isN8nExport([WORKFLOW])).toBe(true)
    expect(isN8nExport({ name: 'pkg', version: '1.0.0' })).toBe(false)
  })
})

describe('adaptN8nExport', () => {
  test('finds the trigger and classifies each node by its shape', () => {
    const [flow] = adaptN8nExport([WORKFLOW])
    expect(flow?.trigger).toEqual({ kind: 'webhook', method: 'POST' })
    expect(flow?.steps.map((step) => step.kind)).toEqual(['code', 'app-action', 'unknown'])
    expect(flow?.edges[0]).toEqual({ from: 'trigger', to: 'Score' })
  })

  test('reads a schedule trigger cron expression', () => {
    const [flow] = adaptN8nExport({
      name: 'Digest',
      nodes: [
        node('Every Monday', 'n8n-nodes-base.scheduleTrigger', {
          rule: { interval: [{ field: 'cronExpression', expression: '0 8 * * 1' }] },
        }),
      ],
      connections: {},
    })
    expect(flow?.trigger).toEqual({ kind: 'schedule', cron: '0 8 * * 1' })
  })
})

describe('tokeniseN8nValue', () => {
  test('splits an expression into text and references', () => {
    expect(tokeniseN8nValue('={{ $json.a.b }} x {{ $now }}', 'Up', 'Hook')).toEqual({
      kind: 'expression',
      source: '={{ $json.a.b }} x {{ $now }}',
      tokens: [
        { kind: 'ref', root: 'step', step: 'Up', path: ['a', 'b'] },
        { kind: 'text', value: ' x ' },
        { kind: 'unsupported', source: '{{ $now }}' },
      ],
    })
    expect(tokeniseN8nValue('plain', 'Up')).toBe('plain')
  })
})

describe('source credentials (DEC-758)', () => {
  test("a node's credential is labelled by its type and id, never its name or secret", () => {
    const [flow] = adaptN8nExport([
      {
        name: 'Mail',
        nodes: [
          node('Hook', 'n8n-nodes-base.webhook', { path: 'x' }),
          {
            ...node('Send', 'n8n-nodes-base.gmail', { resource: 'message', operation: 'send' }),
            credentials: { gmailOAuth2: { id: '7', name: 'Billing Gmail' } },
          },
        ],
        connections: { Hook: { main: [[{ node: 'Send' }]] } },
      },
    ])
    expect(flow?.steps[0]).toMatchObject({ kind: 'app-action', credential: 'n8n:gmailOAuth2:7' })
    expect(JSON.stringify(flow)).not.toContain('Billing Gmail')
  })
})
