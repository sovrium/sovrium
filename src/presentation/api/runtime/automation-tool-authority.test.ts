/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { automationToolIsOfferedTo, automationsOfferedTo } from './automation-tool-authority'
import type { App } from '@/domain/models/app'

const step = { name: 'mark', type: 'state', operator: 'set', props: { key: 'k', value: 'v' } }

/** A desk with a members' automation, an admin-only one, one narrowed to admins, one switched off and a cron one. */
const app = {
  name: 'desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [
    { name: 'hand-over', triggers: [{ type: 'manual', requiredRole: 'member' }], actions: [step] },
    { name: 'close-books', triggers: [{ type: 'manual' }], actions: [step] },
    {
      name: 'switched-off',
      enabled: false,
      triggers: [{ type: 'manual', requiredRole: 'member' }],
      actions: [step],
    },
    {
      name: 'narrowed',
      triggers: [{ type: 'manual', requiredRole: 'member' }],
      permissions: { trigger: ['admin'] },
      actions: [step],
    },
    { name: 'nightly', triggers: [{ type: 'cron', expression: '0 3 * * *' }], actions: [step] },
  ],
} as unknown as App

const NONE: ReadonlySet<string> = new Set()

describe('automationsOfferedTo', () => {
  test('a member is offered the manual automations her role may start by name, not one a trigger permission narrows away', () => {
    expect(automationsOfferedTo(app, { role: 'member' }, NONE)).toEqual(['hand-over'])
  })

  test('an admin is offered every running manual automation, never a cron one', () => {
    expect(automationsOfferedTo(app, { role: 'admin' }, NONE)).toEqual([
      'hand-over',
      'close-books',
      'narrowed',
    ])
  })

  test('a paused automation is offered to nobody', () => {
    expect(automationsOfferedTo(app, { role: 'admin' }, new Set(['hand-over']))).toEqual([
      'close-books',
      'narrowed',
    ])
  })

  test('a viewer the trigger does not name is offered nothing', () => {
    expect(automationsOfferedTo(app, { role: 'viewer' }, NONE)).toEqual([])
  })
})

describe('automationToolIsOfferedTo', () => {
  test('offers one asking for a role inside the organisation to who holds it there', () => {
    const owners = {
      name: 'close-project',
      triggers: [{ type: 'manual', requiredRole: 'organization:owner' }],
      actions: [],
    } as unknown as NonNullable<App['automations']>[number]
    const owner = { role: 'member', held: ['organization:owner', 'organization:member'] }
    expect(automationToolIsOfferedTo(app, owners, owner, NONE)).toBe(true)
    const colleague = { role: 'member', held: ['organization:member'] }
    expect(automationToolIsOfferedTo(app, owners, colleague, NONE)).toBe(false)
  })

  test('refuses an automation switched off in config, whoever asks', () => {
    const switchedOff = app.automations?.find((automation) => automation.name === 'switched-off')
    expect(switchedOff).toBeDefined()
    expect(automationToolIsOfferedTo(app, switchedOff!, { role: 'admin' }, NONE)).toBe(false)
  })
})
