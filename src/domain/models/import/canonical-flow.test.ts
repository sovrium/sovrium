/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CanonicalFlowSchema } from './canonical-flow'

const decode = Schema.decodeUnknownResult(CanonicalFlowSchema)

const leadRouting = {
  tool: 'n8n',
  sourceId: 'wf_7Qk2',
  name: 'Route new leads',
  active: true,
  trigger: { kind: 'webhook', method: 'POST' },
  steps: [
    {
      id: 'Is enterprise',
      name: 'Is enterprise',
      kind: 'branch',
      branches: [
        {
          name: 'true',
          condition: {
            combinator: 'and',
            rules: [
              {
                left: {
                  kind: 'expression',
                  source: '={{ $json.employees }}',
                  tokens: [{ kind: 'ref', root: 'trigger', path: ['employees'] }],
                },
                operator: 'number:gte',
                right: 500,
              },
            ],
          },
        },
        { name: 'false' },
      ],
    },
    {
      id: 'Notify sales',
      name: 'Notify sales',
      kind: 'app-action',
      app: 'n8n-nodes-base.slack',
      operation: 'message.post',
      inputs: { channel: '#sales', text: 'New enterprise lead' },
    },
    {
      id: 'Score',
      name: 'Score',
      kind: 'code',
      lang: 'javascript',
      source: 'return items.map((item) => ({ json: { score: item.json.employees / 10 } }))',
    },
  ],
  edges: [
    { from: 'trigger', to: 'Is enterprise' },
    { from: 'Is enterprise', to: 'Notify sales', branch: 'true' },
    { from: 'Is enterprise', to: 'Score', branch: 'false' },
  ],
}

describe('CanonicalFlowSchema', () => {
  test('decodes a webhook flow with a branch, an app step and a code step', () => {
    expect(decode(leadRouting)._tag).toBe('Success')
  })

  test('keeps an unknown step and an unknown trigger verbatim', () => {
    const flow = {
      ...leadRouting,
      trigger: {
        kind: 'unknown',
        sourceType: 'n8n-nodes-base.rssFeedReadTrigger',
        raw: { url: 'x' },
      },
      steps: [
        {
          id: 'Merge',
          name: 'Merge',
          kind: 'unknown',
          sourceType: 'n8n-nodes-base.merge',
          raw: { mode: 'combine' },
        },
      ],
      edges: [{ from: 'trigger', to: 'Merge' }],
    }
    expect(decode(flow)._tag).toBe('Success')
  })

  test('refuses a code step in a language outside the closed list', () => {
    const steps = [{ id: 'x', name: 'x', kind: 'code', lang: 'ruby', source: 'puts 1' }]
    expect(decode({ ...leadRouting, steps })._tag).toBe('Failure')
  })
})

const withMode = (mode: string) => ({
  ...leadRouting,
  steps: [{ id: 'R', name: 'R', kind: 'branch', mode, branches: [{ name: 'a' }] }],
  edges: [],
})

describe('CanonicalExpressionTokenSchema, calls and branch modes', () => {
  test('decodes a call of a source function holding constants and nested calls', () => {
    const flow = {
      ...leadRouting,
      steps: [
        {
          id: 'Format',
          name: 'Format',
          kind: 'app-action',
          app: 'util:SetVariable2',
          operation: '',
          inputs: {
            value: {
              kind: 'expression',
              source: '{{formatDate(now; "YYYY")}}',
              tokens: [
                {
                  kind: 'call',
                  name: 'formatDate',
                  args: [
                    { kind: 'call', name: 'now', args: [], source: 'now' },
                    { kind: 'literal', value: 'YYYY' },
                  ],
                  source: '{{formatDate(now; "YYYY")}}',
                },
              ],
            },
          },
        },
      ],
      edges: [],
    }
    expect(decode(flow)._tag).toBe('Success')
  })

  test('a branch may state its mode, and only the two Sovrium modes', () => {
    expect(decode(withMode('all-matching'))._tag).toBe('Success')
    expect(decode(withMode('random'))._tag).toBe('Failure')
  })
})
