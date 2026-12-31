/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findAppTodoPlaceholders,
  findTodoPlaceholders,
  placeholderNames,
} from './todo-placeholder-validation'

const post = (name: string, body: Record<string, unknown>) => ({
  name,
  type: 'http',
  operator: 'request',
  props: { method: 'POST', url: 'https://example.com', body },
})

describe('placeholderNames', () => {
  test('reads every distinct name at any depth, in order, whitespace allowed', () => {
    expect(
      placeholderNames({
        a: '{{todo.channel}} and {{ todo.owner }}',
        b: ['{{todo.channel}}', { c: '{{todo.Dropbox-API-Arg}}' }],
      })
    ).toEqual(['channel', 'owner', 'Dropbox-API-Arg'])
  })

  test('ignores other template roots and malformed placeholders', () => {
    expect(placeholderNames(['{{trigger.data.todo}}', '{{todo.}}', '{todo.x}'])).toEqual([])
  })
})

describe('findTodoPlaceholders', () => {
  test('refuses a live automation once per name per step, at the step path', () => {
    const issues = findTodoPlaceholders({
      name: 'announce',
      actions: [
        post('postToSlack', { channel: '{{todo.channel}}', again: '{{todo.channel}}' }),
        {
          name: 'each',
          type: 'loop',
          operator: 'each',
          props: {
            items: '{{trigger.data.lines}}',
            actions: [post('file', { o: '{{todo.owner}}' })],
          },
        },
      ],
    })
    expect(issues.map((issue) => issue.path)).toEqual([
      ['actions', 0],
      ['actions', 1, 'props', 'actions', 0],
    ])
    expect(issues[0]?.issue).toBe(
      "Automation 'announce' is enabled, but step 'postToSlack' still holds the placeholder {{todo.channel}}. Set a value for 'channel', or keep the automation at enabled: false until every placeholder is filled in."
    )
    expect(issues[1]?.issue).toContain("step 'file' still holds the placeholder {{todo.owner}}")
  })

  test('reads a path branch step at its own path', () => {
    const issues = findTodoPlaceholders({
      name: 'route',
      enabled: true,
      actions: [
        {
          name: 'branch',
          type: 'path',
          operator: 'branch',
          props: { paths: [{ name: 'a', actions: [post('send', { to: '{{todo.to}}' })] }] },
        },
      ],
    })
    expect(issues.map((issue) => issue.path)).toEqual([
      ['actions', 0, 'props', 'paths', 0, 'actions', 0],
    ])
  })

  test('accepts any placeholder when the automation is disabled', () => {
    expect(
      findTodoPlaceholders({
        name: 'off',
        enabled: false,
        actions: [post('x', { a: '{{todo.a}}' })],
      })
    ).toEqual([])
  })
})

describe('findAppTodoPlaceholders', () => {
  const template = {
    name: 'assign-owner',
    action: post('assign', { owner: '{{todo.owner}}' }),
  }

  test('reports the trigger and the template a live automation calls, not a disabled one', () => {
    const issues = findAppTodoPlaceholders({
      actions: [template],
      automations: [
        {
          name: 'capture',
          triggers: [{ type: 'webhook', name: 'lead-form', response: { body: '{{todo.reply}}' } }],
          actions: [{ name: 'fileLead', type: 'ref', $ref: 'assign-owner' }],
        },
        {
          name: 'replay',
          enabled: false,
          triggers: [{ type: 'webhook' }],
          actions: [{ name: 'refile', type: 'ref', $ref: 'assign-owner' }],
        },
      ],
    })
    expect(issues.map((issue) => issue.path)).toEqual([
      ['automations', 0, 'trigger'],
      ['automations', 0, 'actions', 0],
    ])
    expect(issues[0]?.issue).toContain("its trigger 'lead-form' still holds the placeholder")
    expect(issues[1]?.issue).toContain(
      "step 'fileLead', through the action template 'assign-owner', still holds the placeholder {{todo.owner}}"
    )
  })

  test('names a trigger by its type and points at its entry when there are several', () => {
    const issues = findAppTodoPlaceholders({
      automations: [
        {
          name: 'two',
          triggers: [{ type: 'manual' }, { type: 'webhook', response: { body: '{{todo.x}}' } }],
          actions: [],
        },
      ],
    })
    expect(issues.map((issue) => issue.path)).toEqual([['automations', 0, 'triggers', 1]])
    expect(issues[0]?.issue).toContain("its trigger 'webhook'")
  })

  test('never refuses a template no live automation calls', () => {
    expect(findAppTodoPlaceholders({ actions: [template], automations: [] })).toEqual([])
  })
})
