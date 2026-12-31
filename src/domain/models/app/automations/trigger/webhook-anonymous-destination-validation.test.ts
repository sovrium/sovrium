/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { anonymousWebhookDestinationWarnings } from './webhook-anonymous-destination-validation'

const replying = (trigger: Record<string, unknown>, to: string) => ({
  automations: [
    {
      name: 'contact-form',
      trigger,
      actions: [
        { name: 'reply', type: 'email', operator: 'send', props: { to, subject: 'Hi', body: 'x' } },
      ],
    },
  ],
})

describe('anonymousWebhookDestinationWarnings', () => {
  test('an anonymous webhook mailing an address its caller wrote is warned about', () => {
    const warnings = anonymousWebhookDestinationWarnings(
      replying({ type: 'webhook' }, '{{trigger.data.email}}')
    )
    expect(warnings).toEqual([
      "Automation 'contact-form' sends to a destination its anonymous caller writes; anyone can make the app send there. Write the destination, authenticate the webhook, or confirm this is meant.",
    ])
    expect(
      anonymousWebhookDestinationWarnings(
        replying({ type: 'webhook', path: 'hello', auth: { type: 'public' } }, '{{trigger.data.e}}')
      )
    ).toHaveLength(1)
  })

  test('a written destination, or an authenticated webhook, is not', () => {
    expect(
      anonymousWebhookDestinationWarnings(replying({ type: 'webhook' }, 'desk@atelier.example'))
    ).toEqual([])
    expect(
      anonymousWebhookDestinationWarnings(
        replying(
          { type: 'webhook', auth: { type: 'bearer', token: '$env.T' } },
          '{{trigger.data.email}}'
        )
      )
    ).toEqual([])
  })

  test('a configuration that is not an object warns about nothing', () => {
    expect(anonymousWebhookDestinationWarnings(undefined)).toEqual([])
  })
})
