/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateSignInClientTriggers } from './sign-in-client-trigger-validation'

const step = (operator = 'registerOAuthClient') => ({
  name: 'client',
  type: 'auth',
  operator,
  props: { name: '{{trigger.data.slug}}', redirectUri: '{{trigger.data.redirectUri}}' },
})

const behind = (name: string, trigger: Readonly<Record<string, unknown>>, actions = [step()]) => ({
  name,
  triggers: [trigger],
  actions,
})

const app = (automations: readonly unknown[], extra: object = {}) => ({ ...extra, automations })

const OPEN = { type: 'webhook', method: 'POST' }
const TOKEN = { type: 'webhook', method: 'POST', auth: { type: 'bearer', token: '$env.T' } }

describe('validateSignInClientTriggers', () => {
  test('refuses each operator behind a webhook that checks no credential, naming it and the fix', () => {
    for (const operator of [
      'registerOAuthClient',
      'rotateOAuthClientSecret',
      'deleteOAuthClient',
    ]) {
      const verdict = validateSignInClientTriggers(app([behind('open', OPEN, [step(operator)])]))
      expect(verdict).toContain("Automation 'open'")
      expect(verdict).toContain(`step 'client' (auth/${operator})`)
      expect(verdict).toContain('needs a webhook with `auth`')
      expect(verdict).toContain('admin-only start')
    }
  })

  test('refuses a public webhook, a member session webhook, a member manual run and a form submission', () => {
    const starts = [
      { type: 'webhook', method: 'POST', path: 'clients', auth: { type: 'public' } },
      { type: 'webhook', method: 'POST', auth: { type: 'session', requiredRole: 'member' } },
      { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      { type: 'manual', requiredRole: 'member' },
      { type: 'form', form: 'signup' },
      { type: 'email' },
    ]
    for (const start of starts) {
      expect(
        validateSignInClientTriggers(app([behind('a', start)])),
        JSON.stringify(start)
      ).toBeTypeOf('string')
    }
  })

  test('refuses sign-up events while sign-up is open, and new rows of a table visitors fill', () => {
    const open = { strategies: [{ type: 'emailAndPassword' as const }], allowSignUp: true }
    expect(
      validateSignInClientTriggers(
        app([behind('a', { type: 'auth', events: ['signUp'] })], { auth: open })
      )
    ).toContain('signUp')
    const tables = [{ id: 1, name: 'requests', fields: [], permissions: { create: 'all' } }]
    expect(
      validateSignInClientTriggers(
        app([behind('a', { type: 'record', table: 'requests', events: ['create'] })], { tables })
      )
    ).toContain("table 'requests'")
  })

  test('accepts shared-secret, project-key and admin starts, and schedules', () => {
    const starts = [
      TOKEN,
      { type: 'webhook', method: 'POST', auth: { type: 'hmac', secret: '$env.S', header: 'X-S' } },
      { type: 'webhook', method: 'POST', auth: { type: 'apiKey', key: '$env.K' } },
      {
        type: 'webhook',
        method: 'POST',
        auth: { type: 'basic', username: 'u', password: '$env.P' },
      },
      { type: 'webhook', method: 'POST', auth: { type: 'projectKey', table: 'projects' } },
      { type: 'webhook', method: 'POST', auth: { type: 'session', requiredRole: 'admin' } },
      { type: 'manual' },
      { type: 'manual', requiredRole: 'admin' },
      { type: 'cron', schedule: '0 * * * *' },
    ]
    for (const start of starts) {
      expect(validateSignInClientTriggers(app([behind('a', start)])), JSON.stringify(start)).toBe(
        true
      )
    }
  })

  test('refuses a step reached through a called automation, naming both automations', () => {
    const intake = {
      name: 'intake',
      trigger: OPEN,
      actions: [
        { name: 'handOver', type: 'automation', operator: 'call', props: { name: 'register' } },
      ],
    }
    const verdict = validateSignInClientTriggers(
      app([intake, behind('register', { type: 'manual' })])
    )
    expect(verdict).toContain("Automation 'intake'")
    expect(verdict).toContain("automation 'register'")
  })

  test('refuses a step nested in a branch or reached through an action template', () => {
    const nested = behind('nested', OPEN, [
      { name: 'each', type: 'loop', props: { actions: [step()] } } as never,
    ])
    expect(validateSignInClientTriggers(app([nested]))).toContain("step 'client'")
    const templated = behind('templated', OPEN, [
      { name: 'viaTemplate', $ref: 'register' } as never,
    ])
    const verdict = validateSignInClientTriggers(
      app([templated], { actions: [{ name: 'register', action: step() }] })
    )
    expect(verdict).toContain("template 'register'")
  })

  test('ignores other auth steps and apps with no automation', () => {
    expect(validateSignInClientTriggers(app([behind('a', OPEN, [step('createUser')])]))).toBe(true)
    expect(validateSignInClientTriggers({})).toBe(true)
  })
})
