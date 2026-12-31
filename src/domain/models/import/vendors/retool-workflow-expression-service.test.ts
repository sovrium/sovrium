/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  readRetoolReference,
  retoolCondition,
  tokeniseRetoolValue,
} from './retool-workflow-expression-service'

const scope = { trigger: 'startTrigger' }

describe('readRetoolReference', () => {
  test('reads the trigger and an earlier block through .data', () => {
    expect(readRetoolReference('startTrigger.data.email', scope)).toEqual({
      kind: 'ref',
      root: 'trigger',
      path: ['email'],
    })
    expect(readRetoolReference(' lookup.data.items[0]["full name"] ', scope)).toEqual({
      kind: 'ref',
      root: 'step',
      step: 'lookup',
      path: ['items', '0', 'full name'],
    })
  })

  test('reads nothing else', () => {
    expect(readRetoolReference('lookup.error', scope)).toBeUndefined()
    expect(readRetoolReference('lookup.data.email.toLowerCase()', scope)).toBeUndefined()
  })
})

describe('tokeniseRetoolValue', () => {
  test('splits text and references, and keeps anything else verbatim', () => {
    expect(tokeniseRetoolValue('Lead {{ lookup.data.email }}: {{ a + b }}', scope)).toEqual({
      kind: 'expression',
      source: 'Lead {{ lookup.data.email }}: {{ a + b }}',
      tokens: [
        { kind: 'text', value: 'Lead ' },
        { kind: 'ref', root: 'step', step: 'lookup', path: ['email'] },
        { kind: 'text', value: ': ' },
        { kind: 'unsupported', source: '{{ a + b }}' },
      ],
    })
  })

  test('walks objects and leaves plain values alone', () => {
    expect(tokeniseRetoolValue({ a: 'plain', b: 2 }, scope)).toEqual({ a: 'plain', b: 2 })
  })
})

describe('retoolCondition', () => {
  test('reads a comparison with a constant or a reference', () => {
    expect(retoolCondition('normalize_lead.data.seats >= 50', scope)).toEqual({
      combinator: 'and',
      rules: [
        {
          left: {
            kind: 'expression',
            source: 'normalize_lead.data.seats',
            tokens: [{ kind: 'ref', root: 'step', step: 'normalize_lead', path: ['seats'] }],
          },
          operator: '>=',
          right: 50,
        },
      ],
    })
    const joined = retoolCondition(
      "{{ startTrigger.data.plan === 'pro' || startTrigger.data.seats > other.data.limit }}",
      scope
    )
    expect(joined.combinator).toBe('or')
    expect(joined.rules.map((rule) => rule.operator)).toEqual(['===', '>'])
    expect(joined.rules[0]?.right).toBe('pro')
  })

  test('keeps a statement it does not read as one rule quoting it', () => {
    for (const statement of ['', 'isVip(startTrigger.data)', 'a.data.x > 1 && b.data.y < 2 || c']) {
      expect(retoolCondition(statement, scope)).toEqual({
        combinator: 'and',
        rules: [
          {
            left: {
              kind: 'expression',
              source: statement,
              tokens: [{ kind: 'unsupported', source: statement }],
            },
            operator: 'javascript',
          },
        ],
      })
    }
  })
})
