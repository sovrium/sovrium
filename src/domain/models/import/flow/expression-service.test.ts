/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tokeniseMakeValue } from '../vendors/make-expression-service'
import { isExpression, render, renderText, untranslatedIn } from './expression-service'
import type { CanonicalExpression } from '../canonical-flow'

const expression: CanonicalExpression = {
  kind: 'expression',
  source: '=Hi {{ $json.name }} {{ $node["Lookup"].json.id }} {{ $json.x.trim() }}',
  tokens: [
    { kind: 'text', value: 'Hi ' },
    { kind: 'ref', root: 'trigger', path: ['name'] },
    { kind: 'text', value: ' ' },
    { kind: 'ref', root: 'step', step: 'Lookup', path: ['id'] },
    { kind: 'text', value: ' ' },
    { kind: 'unsupported', source: '{{ $json.x.trim() }}' },
  ],
}

const n8n = { actionOf: new Map([['Lookup', 'find_contact']]), tool: 'n8n' as const }
const make = { actionOf: new Map([['3', 'create_contact']]), tool: 'make' as const }

describe('render', () => {
  test('rewrites trigger and step references, and keeps an unsupported construct as text', () => {
    expect(render(expression, n8n)).toBe(
      'Hi {{trigger.data.name}} {{find_contact.result.id}} $json.x.trim()'
    )
  })

  test('walks objects and arrays, leaving plain values alone', () => {
    expect(
      render({ a: [expression, 3], b: 'plain' }, { actionOf: new Map(), tool: 'n8n' })
    ).toEqual({
      a: ['Hi {{trigger.data.name}} {{lookup.result.id}} $json.x.trim()', 3],
      b: 'plain',
    })
  })

  test('brackets a key Handlebars cannot read bare', () => {
    expect(render(tokeniseMakeValue('{{1.`Company Name`}} {{3.items[2].sku}}', '1'), make)).toBe(
      '{{trigger.data.[Company Name]}} {{create_contact.result.items.1.sku}}'
    )
  })

  test('emits a mapped call with its arguments, converting a date pattern', () => {
    expect(render(tokeniseMakeValue('{{formatDate(now; "YYYY-MM-DD")}}', '1'), make)).toBe(
      '{{formatDate (now) "yyyy-MM-dd"}}'
    )
    expect(render(tokeniseMakeValue('{{ifempty(1.nick; upper(1.name))}}', '1'), make)).toBe(
      '{{default trigger.data.nick (uppercase trigger.data.name)}}'
    )
    expect(render(tokeniseMakeValue('{{now}}', '1'), make)).toBe('{{now}}')
  })

  test('keeps a call with no row, a wrong arity or an untranslatable pattern as text', () => {
    const cases = [
      '{{capitalize(1.name)}}',
      '{{trim(1.a; 1.b)}}',
      '{{formatDate(now; "hh:mm A")}}',
      '{{formatDate(now; 1.pattern)}}',
    ]
    for (const source of cases) {
      const value = tokeniseMakeValue(source, '1')
      expect(render(value, make)).toBe(source.slice(2, -2))
      expect(untranslatedIn(value, 'make')).toEqual([source])
    }
  })

  test('reads the current item inside a loop over the referenced step', () => {
    const value = tokeniseMakeValue('{{6.sku}} of {{8.sku}}', '1')
    const actionOf = new Map([
      ['6', 'each_line'],
      ['8', 'each_part'],
    ])
    expect(render(value, { actionOf, tool: 'make', loops: ['6', '8'] })).toBe(
      '{{loops.each_line.item.sku}} of {{loop.item.sku}}'
    )
  })
})

describe('renderText', () => {
  test('renders a value to one string', () => {
    expect(renderText(expression, n8n)).toContain('{{trigger.data.name}}')
    expect(renderText({ a: 1 }, n8n)).toBe('{"a":1}')
  })
})

describe('untranslatedIn', () => {
  test('lists every construct that does not translate, at any depth', () => {
    expect(untranslatedIn({ nested: [expression] }, 'n8n')).toEqual(['{{ $json.x.trim() }}'])
    expect(isExpression('text')).toBe(false)
  })
})
