/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import { tokeniseMakeValue } from './make-expression-service'

const tokens = (value: string) =>
  (tokeniseMakeValue(value, '1') as { tokens: readonly unknown[] }).tokens

describe('tokeniseMakeValue', () => {
  test('reads a trigger reference and a step reference', () => {
    expect(tokens('New lead {{1.email}} ({{3.data.id}})')).toEqual([
      { kind: 'text', value: 'New lead ' },
      { kind: 'ref', root: 'trigger', path: ['email'] },
      { kind: 'text', value: ' (' },
      { kind: 'ref', root: 'step', step: '3', path: ['data', 'id'] },
      { kind: 'text', value: ')' },
    ])
  })

  test('reads a backticked key and a one-based index', () => {
    expect(tokens('{{1.`Company Name`}}')).toEqual([
      { kind: 'ref', root: 'trigger', path: ['Company Name'] },
    ])
    expect(tokens('{{3.items[1].name}}')).toEqual([
      { kind: 'ref', root: 'step', step: '3', path: ['items', '0', 'name'] },
    ])
  })

  test('reads a call with its arguments, nested calls and constants', () => {
    expect(tokens('{{formatDate(now; "YYYY-MM-DD")}}')).toEqual([
      {
        kind: 'call',
        name: 'formatDate',
        args: [
          { kind: 'call', name: 'now', args: [], source: 'now' },
          { kind: 'literal', value: 'YYYY-MM-DD' },
        ],
        source: '{{formatDate(now; "YYYY-MM-DD")}}',
      },
    ])
    expect(tokens('{{length(7.array)}}')).toEqual([
      {
        kind: 'call',
        name: 'length',
        args: [{ kind: 'ref', root: 'step', step: '7', path: ['array'] }],
        source: '{{length(7.array)}}',
      },
    ])
  })

  test('keeps an operator, a variable or a bare module number verbatim', () => {
    expect(tokens('{{1.a + 1}}')).toEqual([{ kind: 'unsupported', source: '{{1.a + 1}}' }])
    expect(tokens('{{timestamp}}')).toEqual([{ kind: 'unsupported', source: '{{timestamp}}' }])
    expect(tokens('{{4}}')).toEqual([{ kind: 'unsupported', source: '{{4}}' }])
    expect(tokens('{{upper(1.a}}')).toEqual([{ kind: 'unsupported', source: '{{upper(1.a}}' }])
  })

  test('leaves a value with no mapping alone, and walks objects', () => {
    expect(tokeniseMakeValue('plain', '1')).toBe('plain')
    expect(tokeniseMakeValue({ list: ['{{1.a}}', 2] }, '1')).toEqual({
      list: [
        {
          kind: 'expression',
          source: '{{1.a}}',
          tokens: [{ kind: 'ref', root: 'trigger', path: ['a'] }],
        },
        2,
      ],
    })
  })
})
