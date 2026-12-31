/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { showsMachinery, writtenCallIn } from './edit-operation-written-call-service'

const TOOLS = ['sovrium_add_field', 'sovrium_change', 'sovrium_where_is', 'sovrium_remove']

const DUE = {
  name: 'sovrium_add_field',
  arguments: { entity: 'Quotes', name: 'Due', kind: 'date' },
}

const JSON_ARGS = '{"entity": "Quotes", "name": "Due", "kind": "date"}'

describe('writtenCallIn', () => {
  test.each([
    `{"name": "sovrium_add_field", "arguments": ${JSON_ARGS}}`,
    `{"name": "sovriumaddfield", "parameters": ${JSON_ARGS}}`,
    `<tool_call>\n{"name": "add_field", "arguments": ${JSON_ARGS}}\n</tool_call>`,
    `\`\`\`json\n[{"type": "function", "function": {"name": "sovrium_add_field", "arguments": ${JSON.stringify(JSON_ARGS)}}}]\n\`\`\``,
    `sovriumaddfield[ARGS]${JSON_ARGS}`,
    `[TOOL_CALLS]sovrium_add_field[ARGS]${JSON_ARGS}`,
    `add_field ${JSON_ARGS}`,
    `sovrium_add_field(${JSON_ARGS})`,
    'sovrium_add_field(entity="Quotes", name="Due", kind="date")',
    "`sovrium_add_field(entity='Quotes', name='Due', kind=date)`",
  ])('reads %s', (text) => {
    expect(writtenCallIn(text, TOOLS)).toEqual(DUE)
  })

  test('reads a list, a yes and a name with punctuation in a function call', () => {
    expect(
      writtenCallIn('change(thing="Status, again", setting="choices", value=["A", "B"])', TOOLS)
    ).toEqual({
      name: 'sovrium_change',
      arguments: { thing: 'Status, again', setting: 'choices', value: ['A', 'B'] },
    })
    expect(writtenCallIn('change(thing="Due", setting="required", value=True)', TOOLS)).toEqual({
      name: 'sovrium_change',
      arguments: { thing: 'Due', setting: 'required', value: true },
    })
  })

  test.each([
    'I would not call sovrium_remove(thing="Quotes"): it holds records.',
    `Here it is: add_field ${JSON_ARGS}`,
    `${JSON_ARGS}`,
    `add_field ${JSON_ARGS} add_field ${JSON_ARGS}`,
    'sovrium_delete_all(thing="Quotes")',
    'I added Due to Quotes.',
    '',
  ])('leaves %s unread', (text) => {
    expect(writtenCallIn(text, TOOLS)).toBeUndefined()
  })
})

describe('showsMachinery', () => {
  test('tells a tool, a call or arguments from words', () => {
    expect(
      [
        'Use sovrium_where_is for that.',
        'sovriumaddfield did it.',
        `Send ${JSON_ARGS}.`,
        '[TOOL_CALLS] where',
        'remove(thing="Quotes")',
      ].every((text) => showsMachinery(text, TOOLS))
    ).toBe(true)
    expect(
      [
        'I added Due to Quotes. You can change it (or remove it) later.',
        'Je l’ai ajouté : change-le quand tu veux.',
        'The subject is "Quote {{trigger.data.record.reference}}".',
      ].some((text) => showsMachinery(text, TOOLS))
    ).toBe(false)
  })
})
