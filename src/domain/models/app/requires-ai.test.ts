/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { appRequiresAi } from './requires-ai'
import type { App } from '.'

const baseApp = (overrides: Partial<App>): App =>
  ({
    name: 'Test App',
    ...overrides,
  }) as App

describe('appRequiresAi', () => {
  const cases: ReadonlyArray<{
    readonly name: string
    readonly app: App
    readonly expected: boolean
  }> = [
    {
      name: 'a bare app declares no AI surface → false',
      app: baseApp({}),
      expected: false,
    },
    {
      name: 'an ai-* compute field → true',
      app: baseApp({
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'body', type: 'long-text' },
              { id: 2, name: 'summary', type: 'ai-summary', source: 'body' },
            ],
          },
        ],
      } as unknown as Partial<App>),
      expected: true,
    },
    {
      name: 'a table with no ai-* field → false',
      app: baseApp({
        tables: [{ id: 1, name: 'tickets', fields: [{ id: 1, name: 'body', type: 'long-text' }] }],
      } as unknown as Partial<App>),
      expected: false,
    },
    {
      name: "an ai-chat in a card's footer → true",
      app: baseApp({
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'card',
                footer: [{ type: 'container', children: [{ type: 'ai-chat' }] }],
              },
            ],
          },
        ],
      } as unknown as Partial<App>),
      expected: true,
    },
    {
      name: 'an ai-chat a page passes into a named slot → true',
      app: baseApp({
        components: [{ name: 'shell', type: 'flex', children: '$slots.aside' }],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [{ component: 'shell', slots: { aside: [{ type: 'ai-chat' }] } }],
          },
        ],
      } as unknown as Partial<App>),
      expected: true,
    },
    {
      name: 'a declared agent → true',
      app: baseApp({
        agents: [{ name: 'assistant', role: 'member', systemPrompt: 'Help.' }],
      } as unknown as Partial<App>),
      expected: true,
    },
    {
      // An EMPTY declaration is absent, not present — the same reading
      // `page-requires.ts` gives every capability.
      name: 'an empty agents array → false',
      app: baseApp({ agents: [] } as unknown as Partial<App>),
      expected: false,
    },
    {
      name: 'an `ai` automation action → true',
      app: baseApp({
        automations: [
          {
            name: 'classify',
            trigger: { type: 'manual' },
            actions: [{ name: 'ask', type: 'ai', operator: 'classify', props: {} }],
          },
        ],
      } as unknown as Partial<App>),
      expected: true,
    },
    {
      // The `path`/`loop` descent is what `collectActionTypes` exists for; a
      // nested action is as real as a top-level one.
      name: 'an `ai` action nested inside a `path` branch → true',
      app: baseApp({
        automations: [
          {
            name: 'branching',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'branch',
                type: 'path',
                props: {
                  paths: [
                    { actions: [{ name: 'ask', type: 'ai', operator: 'classify', props: {} }] },
                  ],
                },
              },
            ],
          },
        ],
      } as unknown as Partial<App>),
      expected: true,
    },
    {
      name: 'a non-ai automation → false',
      app: baseApp({
        automations: [
          {
            name: 'notify',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'send-mail',
                type: 'email',
                operator: 'send',
                props: { to: 'a@b.example', subject: 'Hi', body: 'Body' },
              },
            ],
          },
        ],
      } as unknown as Partial<App>),
      expected: false,
    },
    {
      name: 'an ai-chat page component → true',
      app: baseApp({
        pages: [{ name: 'home', path: '/', components: [{ type: 'ai-chat' }] }],
      } as unknown as Partial<App>),
      expected: true,
    },
    {
      name: 'an ai-chat component nested in a container → true',
      app: baseApp({
        pages: [
          {
            name: 'home',
            path: '/',
            components: [{ type: 'container', children: [{ type: 'ai-chat' }] }],
          },
        ],
      } as unknown as Partial<App>),
      expected: true,
    },
    {
      name: 'a page with no AI component → false',
      app: baseApp({
        pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: 'hi' }] }],
      } as unknown as Partial<App>),
      expected: false,
    },
  ]

  cases.forEach(({ name, app, expected }) => {
    test(name, () => {
      expect(appRequiresAi(app)).toBe(expected)
    })
  })
})
