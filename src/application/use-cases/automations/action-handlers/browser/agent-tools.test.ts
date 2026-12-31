/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { agentActionOf, browserAgentTools, typesCharacter } from './agent-tools'

const SELECTOR = 'input[name="code"][value^="48"]'

/** One call of each tool that takes a locator, naming its element by `target`. */
const callsWith = (target: unknown) =>
  [
    { name: 'browser_click', arguments: { target } },
    { name: 'browser_fill', arguments: { target, value: 'Ada' } },
    { name: 'browser_select', arguments: { target, option: 'September 2026' } },
    { name: 'browser_check', arguments: { target, checked: true } },
    { name: 'browser_press', arguments: { target, key: 'Enter' } },
  ].map((call) => ({ id: call.name, ...call }))

describe('the agent names elements without a CSS selector', () => {
  test('no tool offers a selector', () => {
    const offered = JSON.stringify(browserAgentTools({ credentials: ['code'], output: undefined }))
    expect(offered).not.toContain('selector')
    expect(offered).toContain('placeholder')
  })

  for (const call of callsWith({ selector: SELECTOR })) {
    test(`${call.name} refuses a selector the model sends anyway, without quoting it`, () => {
      const action = agentActionOf(call, ['code'])
      expect(action).toEqual({
        error:
          'invalid target: the agent names an element by exactly one of `role`, `label`, `text`, `placeholder` and `testId` (`role` with an optional `name`); `selector` is not one of them',
      })
    })
  }

  for (const call of callsWith({ label: 'Card number' })) {
    test(`${call.name} plays a locator a person would use`, () => {
      expect('error' in agentActionOf(call, ['code'])).toBe(false)
    })
  }
})

describe('the agent types text by filling a field, never key by key', () => {
  for (const key of [
    ...['9', 'a', 'Shift+A', ' ', '+', 'Shift++', 'Alt+e', 'é'],
    // Alt types with Control or Meta too: AltGr arrives as Control+Alt.
    ...['Control+Alt+4', 'Alt+Control+e', 'Control+Alt+Shift+4', 'Control+Alt++', 'Meta+Alt+4'],
    ...['Control+é', 'Meta+é', 'Control+€'],
    // A chord one system reads as a shortcut types its character on another.
    ...['Control+a', 'Meta+a', 'Meta+c', 'Control+4', 'Meta+4', 'Control+Shift+4'],
    ...['Control++', 'Control+ ', 'Meta+Shift+a', '\r', 'Control+\r'],
  ]) {
    test(`a single character is refused: ${JSON.stringify(key)}`, () => {
      expect(typesCharacter(key)).toBe(true)
      const action = agentActionOf({ id: 'k', name: 'browser_press', arguments: { key } }, [])
      expect('error' in action && action.error).toContain('browser_fill')
    })
  }
  for (const key of [
    'Enter',
    'Tab',
    'Shift+Tab',
    'Escape',
    'Backspace',
    'ArrowLeft',
    'F5',
    ...[
      'Space',
      'Meta+Enter',
      'Control+Backspace',
      'Control+Alt+Delete',
      'Control+Alt+ArrowLeft',
      'Alt+Enter',
    ],
  ]) {
    test(`a named key is played, with or without modifiers: ${key}`, () => {
      expect(typesCharacter(key)).toBe(false)
      expect(agentActionOf({ id: 'k', name: 'browser_press', arguments: { key } }, [])).toEqual({
        tool: 'browser_press',
        key,
      })
    })
  }
})
