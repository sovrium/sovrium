/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findApprovalEmailIssues } from './approval-email-validation'

const approval = (name: string, props: Record<string, unknown>) => ({
  name,
  type: 'approval',
  operator: 'request',
  props: { message: 'ok?', ...props },
})

describe('approval email links', () => {
  test('links with an email, or without links, are accepted', () => {
    expect(
      findApprovalEmailIssues([
        approval('a', { decideByEmail: true }),
        approval('b', { decideByEmail: true, notifyVia: 'both' }),
        approval('c', { notifyVia: 'webhook' }),
      ])
    ).toEqual([])
  })

  test('links with webhook-only notification are refused, naming the step, at any depth', () => {
    const issues = findApprovalEmailIssues([
      {
        name: 'route',
        type: 'path',
        operator: 'branch',
        props: {
          paths: [
            {
              name: 'p',
              actions: [approval('ask', { decideByEmail: true, notifyVia: 'webhook' })],
            },
          ],
        },
      },
    ])
    expect(issues).toHaveLength(1)
    expect(issues[0]?.path).toEqual(['actions', 0, 'props', 'paths', 0, 'actions', 0])
    expect(issues[0]?.issue).toContain("'ask'")
    expect(issues[0]?.issue).toContain('decideByEmail')
  })

  test('reminders with webhook-only notification are refused, naming the step', () => {
    const issues = findApprovalEmailIssues([
      approval('ask', { reminders: { every: '24h' }, notifyVia: 'webhook' }),
      approval('ok', { reminders: { every: '24h' }, notifyVia: 'both' }),
    ])
    expect(issues).toHaveLength(1)
    expect(issues[0]?.issue).toContain("'ask'")
    expect(issues[0]?.issue).toContain('reminders')
  })
})
