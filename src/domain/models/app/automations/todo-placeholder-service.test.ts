/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { automationPlaceholders, formatConfigAddress } from './todo-placeholder-service'

describe('formatConfigAddress', () => {
  test('spells a config address from the automation', () => {
    expect(formatConfigAddress(['actions', 1])).toBe('actions[1]')
    expect(formatConfigAddress(['actions', 1, 'props', 'actions', 0])).toBe(
      'actions[1].props.actions[0]'
    )
    expect(formatConfigAddress(['trigger'])).toBe('trigger')
    expect(formatConfigAddress(['triggers', 1])).toBe('triggers[1]')
  })
})

describe('automationPlaceholders', () => {
  test('names each placeholder, the step holding it and where, and counts the distinct names', () => {
    const result = automationPlaceholders({
      name: 'announce-won-deals',
      enabled: false,
      triggers: [{ type: 'webhook', path: '{{todo.hookPath}}' }],
      actions: [
        { name: 'first', type: 'noop' },
        {
          name: 'notifyChannel',
          type: 'http',
          props: { url: '{{todo.webhookUrl}}', body: { channel: '{{todo.channel}}' } },
        },
      ],
    })
    expect(result).toEqual({
      placeholderCount: 3,
      placeholders: [
        { name: 'hookPath', path: 'trigger', label: 'trigger · hookPath' },
        {
          name: 'webhookUrl',
          path: 'actions[1]',
          step: 'notifyChannel',
          label: 'notifyChannel · webhookUrl',
        },
        {
          name: 'channel',
          path: 'actions[1]',
          step: 'notifyChannel',
          label: 'notifyChannel · channel',
        },
      ],
    })
  })

  test('counts an action template against the step calling it', () => {
    const result = automationPlaceholders(
      { name: 'a', triggers: [], actions: [{ name: 'call', type: 'ref', $ref: 'post' }] },
      [{ name: 'post', action: { props: { url: '{{todo.url}}' } } }]
    )
    expect(result?.placeholders).toEqual([
      { name: 'url', path: 'actions[0]', step: 'call', label: 'call · url' },
    ])
  })

  test('answers nothing for an automation holding none', () => {
    expect(
      automationPlaceholders({ name: 'a', triggers: [], actions: [{ name: 's', type: 'noop' }] })
    ).toBeUndefined()
  })
})
