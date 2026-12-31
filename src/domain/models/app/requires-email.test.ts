/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { appRequiresEmail } from './requires-email'
import type { App } from '.'

const baseApp = (overrides: Partial<App>): App =>
  ({
    name: 'Test App',
    ...overrides,
  }) as App

describe('appRequiresEmail', () => {
  const cases: ReadonlyArray<{
    readonly name: string
    readonly app: App
    readonly expected: boolean
  }> = [
    {
      name: 'OAuth-only auth → false',
      app: baseApp({
        auth: { strategies: [{ type: 'oauth', providers: ['google'] }] },
      }),
      expected: false,
    },
    {
      // Passwords are the credential; the recovery affordances that would need
      // a transport are pruned when there is none, so nothing is degraded.
      name: 'bare emailAndPassword auth → false',
      app: baseApp({
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      }),
      expected: false,
    },
    {
      // …but verification HOLDS a new account until it has received a message,
      // so the same strategy becomes load-bearing with this one flag.
      name: 'emailAndPassword with requireEmailVerification → true',
      app: baseApp({
        auth: { strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }] },
      }),
      expected: true,
    },
    {
      name: 'emailAndPassword with requireEmailVerification: false → false',
      app: baseApp({
        auth: { strategies: [{ type: 'emailAndPassword', requireEmailVerification: false }] },
      }),
      expected: false,
    },
    {
      // Left unset beside a social provider, verification defaults on.
      name: 'emailAndPassword beside an oauth strategy → true',
      app: baseApp({
        auth: {
          strategies: [{ type: 'emailAndPassword' }, { type: 'oauth', providers: ['google'] }],
        },
      }),
      expected: true,
    },
    {
      name: 'emailAndPassword: false beside an oauth strategy → false',
      app: baseApp({
        auth: {
          strategies: [
            { type: 'emailAndPassword', requireEmailVerification: false },
            { type: 'oauth', providers: ['google'] },
          ],
        },
      }),
      expected: false,
    },
    {
      // The template's PRESENCE is what mounts the OTP plugin, so it is also
      // what makes a transport load-bearing.
      name: 'email OTP template → true',
      app: baseApp({
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: { emailOtp: { subject: 'Your code: $code' } },
        },
      }),
      expected: true,
    },
    {
      name: 'magicLink auth → true',
      app: baseApp({
        auth: { strategies: [{ type: 'magicLink' }] },
      }),
      expected: true,
    },
    {
      name: 'email:send automation only → true',
      app: baseApp({
        automations: [
          {
            name: 'notify',
            triggers: [{ type: 'manual' }],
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
      }),
      expected: true,
    },
    {
      name: 'agent granted email.send → true',
      app: baseApp({
        agents: [
          {
            name: 'mailer',
            role: 'member',
            systemPrompt: 'Send the weekly summary.',
            tools: { tables: ['tickets'], actions: ['email.send'] },
          },
        ],
      }),
      expected: true,
    },
    {
      name: 'agent without email.send → false',
      app: baseApp({
        agents: [
          {
            name: 'reader',
            role: 'member',
            systemPrompt: 'Answer questions.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
      }),
      expected: false,
    },
    {
      name: 'no auth / no email anywhere → false',
      app: baseApp({}),
      expected: false,
    },
  ]

  cases.forEach(({ name, app, expected }) => {
    test(name, () => {
      expect(appRequiresEmail(app)).toBe(expected)
    })
  })
})
