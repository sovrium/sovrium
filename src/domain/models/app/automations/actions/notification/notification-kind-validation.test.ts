/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateNotificationKinds } from './notification-kind-validation'

const notify = (kind: string) => ({
  name: 'notify',
  type: 'notification',
  operator: 'create',
  props: { kind, recipients: '{{trigger.mentions}}', title: 'Hi' },
})

describe('validateNotificationKinds', () => {
  test('accepts a step sending a declared kind', () => {
    expect(
      validateNotificationKinds({
        notifications: { kinds: [{ name: 'mention' }] },
        automations: [{ name: 'notify-mentions', actions: [notify('mention')] }],
      })
    ).toBe(true)
  })

  test('refuses an undeclared kind, naming it and the declared ones', () => {
    const verdict = validateNotificationKinds({
      notifications: { kinds: [{ name: 'mention' }, { name: 'reply' }] },
      automations: [{ name: 'notify-mentions', actions: [notify('reaction')] }],
    })
    expect(verdict).toContain("'reaction'")
    expect(verdict).toContain('mention, reply')
  })

  test('finds a step nested in a loop', () => {
    const verdict = validateNotificationKinds({
      notifications: { kinds: [{ name: 'mention' }] },
      automations: [
        {
          name: 'fan-out',
          actions: [{ name: 'each', type: 'loop', props: { actions: [notify('reaction')] } }],
        },
      ],
    })
    expect(verdict).toContain("'reaction'")
  })

  test('refuses any kind when the app declares no notifications', () => {
    expect(
      validateNotificationKinds({
        automations: [{ name: 'notify-mentions', actions: [notify('mention')] }],
      })
    ).toContain('has no notifications key')
  })
})
