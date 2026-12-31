/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { privilegedStartIssue } from './privileged-start-service'

const policy = { harm: 'do harm', unsignedWebhook: 'UNSIGNED', publicWebhook: 'PUBLIC' }
const app = {}

describe('privilegedStartIssue', () => {
  test('answers the policy messages for a webhook with no auth or a public one', () => {
    expect(privilegedStartIssue({ type: 'webhook' }, app, policy)).toBe('UNSIGNED')
    expect(privilegedStartIssue({ type: 'webhook', auth: { type: 'public' } }, app, policy)).toBe(
      'PUBLIC'
    )
  })

  test('leaves a public webhook alone when the policy does not judge it', () => {
    const { publicWebhook: _omitted, ...lenient } = policy
    expect(
      privilegedStartIssue({ type: 'webhook', auth: { type: 'public' } }, app, lenient)
    ).toBeUndefined()
  })

  test('refuses a form submission and a member session webhook, naming the harm', () => {
    expect(privilegedStartIssue({ type: 'form' }, app, policy)).toContain('anyone could do harm')
    expect(
      privilegedStartIssue(
        { type: 'webhook', auth: { type: 'session', requiredRole: 'member' } },
        app,
        policy
      )
    ).toContain('any signed-in user could otherwise do harm')
  })

  test('accepts a form opening, a shared-secret webhook and an admin manual run', () => {
    expect(privilegedStartIssue({ type: 'form', event: 'opened' }, app, policy)).toBeUndefined()
    expect(
      privilegedStartIssue({ type: 'webhook', auth: { type: 'bearer' } }, app, policy)
    ).toBeUndefined()
    expect(privilegedStartIssue({ type: 'manual' }, app, policy)).toBeUndefined()
  })
})
