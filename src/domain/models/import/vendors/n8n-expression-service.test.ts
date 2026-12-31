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
import { tokeniseN8nValue } from './n8n-expression-service'

const tokens = (value: string) =>
  (tokeniseN8nValue(value, 'Lookup', 'Webhook') as { tokens: readonly unknown[] }).tokens

describe('tokeniseN8nValue', () => {
  test('reads the upstream item, a named node and the trigger', () => {
    expect(
      tokens(
        '={{ $json.email }} {{ $node["Lookup"].json.id }} {{ $("Webhook").item.json.body.name }}'
      )
    ).toEqual([
      { kind: 'ref', root: 'step', step: 'Lookup', path: ['email'] },
      { kind: 'text', value: ' ' },
      { kind: 'ref', root: 'step', step: 'Lookup', path: ['id'] },
      { kind: 'text', value: ' ' },
      { kind: 'ref', root: 'trigger', path: ['body', 'name'] },
    ])
  })

  test('reads bracket keys, list positions and $input.item', () => {
    expect(tokens('={{ $json["first name"] }}')).toEqual([
      { kind: 'ref', root: 'step', step: 'Lookup', path: ['first name'] },
    ])
    expect(tokens("={{ $input.item.json.items[0]['sku'] }}")).toEqual([
      { kind: 'ref', root: 'step', step: 'Lookup', path: ['items', '0', 'sku'] },
    ])
  })

  test('keeps JavaScript verbatim: method calls, arrow functions, ternaries, $now', () => {
    for (const part of [
      '{{ $json.name.toUpperCase() }}',
      '{{ $json.items.map((i) => i.sku) }}',
      '{{ $json.vip ? "VIP" : "" }}',
      '{{ $now }}',
    ]) {
      expect(tokens(`=${part}`)).toEqual([{ kind: 'unsupported', source: part }])
    }
  })

  test('leaves a value that is not an expression alone', () => {
    expect(tokeniseN8nValue('plain {{ text }}', 'Lookup')).toBe('plain {{ text }}')
  })
})
