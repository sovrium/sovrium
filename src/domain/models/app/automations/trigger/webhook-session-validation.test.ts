/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  sessionWebhookCacheWarnings,
  validateSessionWebhookAuth,
} from './webhook-session-validation'

const sessionDeploy = {
  name: 'deploy',
  triggers: [{ type: 'webhook', auth: { type: 'session' } }],
} as const

describe('validateSessionWebhookAuth', () => {
  test('refuses a session webhook in an app without auth, naming it', () => {
    const result = validateSessionWebhookAuth({ automations: [sessionDeploy] })
    expect(result).toContain("'deploy'")
    expect(result).toContain('session')
  })

  test('accepts it once the app declares auth', () => {
    expect(validateSessionWebhookAuth({ auth: {}, automations: [sessionDeploy] })).toBe(true)
  })

  test('finds a session webhook among several triggers', () => {
    const nightlyOrDeploy = {
      name: 'deploy',
      triggers: [{ type: 'cron' }, { type: 'webhook', auth: { type: 'session' } }],
    }
    expect(validateSessionWebhookAuth({ automations: [nightlyOrDeploy] })).toContain("'deploy'")
  })

  test('ignores shared-secret webhooks and apps without automations', () => {
    expect(
      validateSessionWebhookAuth({
        automations: [{ name: 'ping', triggers: [{ type: 'webhook', auth: { type: 'bearer' } }] }],
      })
    ).toBe(true)
    expect(validateSessionWebhookAuth({})).toBe(true)
  })
})

/** A `webhook/response` step answering with `headers`. */
const answer = (headers?: Readonly<Record<string, string>>) => ({
  name: 'answer',
  type: 'webhook',
  operator: 'response',
  props: { status: 200, ...(headers !== undefined && { headers }) },
})

const SESSION_GET = { type: 'webhook', method: 'GET', auth: { type: 'session' } } as const

const portal = (...automations: readonly unknown[]) => ({ name: 'portal', automations })

describe('sessionWebhookCacheWarnings', () => {
  test('warns on a public answer from a response step, naming the automation and the value', () => {
    const warnings = sessionWebhookCacheWarnings(
      portal({
        name: 'my-invoices',
        trigger: SESSION_GET,
        actions: [answer({ 'Cache-Control': 'public, max-age=60' })],
      })
    )
    expect(warnings).toEqual([
      "Automation 'my-invoices': its session webhook answers with Cache-Control 'public, max-age=60', which lets a shared cache serve one caller's answer to another; declare 'private'",
    ])
  })

  test("warns on the trigger's own response headers, and under `triggers`", () => {
    const warnings = sessionWebhookCacheWarnings(
      portal({
        name: 'my-profile',
        triggers: [
          { ...SESSION_GET, response: { headers: { 'Cache-Control': 'public, max-age=300' } } },
        ],
        actions: [],
      })
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("'public, max-age=300'")
  })

  test('reads s-maxage, any letter case, and a step nested in a branch or a loop', () => {
    const nested = {
      name: 'each',
      type: 'loop',
      operator: 'each',
      props: {
        actions: [
          {
            name: 'route',
            type: 'path',
            paths: [{ actions: [answer({ 'cache-control': 'PUBLIC' })] }],
          },
        ],
      },
    }
    const warnings = sessionWebhookCacheWarnings(
      portal({
        name: 'my-cart',
        trigger: SESSION_GET,
        actions: [answer({ 'CACHE-CONTROL': 'max-age=0, S-MAXAGE=600' }), nested],
      })
    )
    expect(warnings).toHaveLength(2)
    expect(warnings.join('\n')).toContain("'max-age=0, S-MAXAGE=600'")
    expect(warnings.join('\n')).toContain("'PUBLIC'")
  })

  test('stays silent on private, on no Cache-Control and on a webhook not behind a session', () => {
    expect(
      sessionWebhookCacheWarnings(
        portal(
          {
            name: 'my-settings',
            trigger: SESSION_GET,
            actions: [answer({ 'Cache-Control': 'private, max-age=60' })],
          },
          { name: 'my-dashboard', trigger: SESSION_GET, actions: [answer()] },
          {
            name: 'status-page',
            trigger: { type: 'webhook', method: 'GET' },
            actions: [answer({ 'Cache-Control': 'public, max-age=60' })],
          },
          {
            name: 'publicity',
            trigger: SESSION_GET,
            actions: [answer({ 'Cache-Control': 'no-store, x-publicity=1' })],
          }
        )
      )
    ).toEqual([])
    expect(sessionWebhookCacheWarnings(undefined)).toEqual([])
  })

  test('reads no directive inside a quoted argument, and reaches a path branch under props', () => {
    const quoted = (headers: Readonly<Record<string, string>>) => ({
      name: 'route',
      type: 'path',
      operator: 'branch',
      props: {
        paths: [
          { name: 'a', actions: [answer(headers)] },
          { name: 'b', actions: [] },
        ],
      },
    })
    expect(
      sessionWebhookCacheWarnings(
        portal({
          name: 'my-orders',
          trigger: SESSION_GET,
          actions: [
            quoted({ 'Cache-Control': 'private, no-cache="Set-Cookie,public,s-maxage"' }),
            answer({ 'Cache-Control': 'no-store' }),
          ],
        })
      )
    ).toEqual([])
    expect(
      sessionWebhookCacheWarnings(
        portal({
          name: 'my-orders',
          trigger: SESSION_GET,
          actions: [quoted({ 'Cache-Control': 'no-cache="Set-Cookie", public' })],
        })
      )
    ).toHaveLength(1)
  })
})
