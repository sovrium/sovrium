/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { disabledActionsRefusal, dispatchRefusal } from '../automations/disabled-action-kinds'
import type { App } from '@/domain/models/app'

const DISABLED = 'SOVRIUM_AUTOMATION_DISABLED_ACTIONS'

const app = {
  name: 'dispatch-desk',
  agents: [
    {
      name: 'shipping-assistant',
      role: 'member',
      systemPrompt: 'Note shipments.',
      tools: { tables: ['shipments'], actions: ['record.create', 'email.send'] },
    },
  ],
} as unknown as App

describe('an agent held to the disabled action kinds', () => {
  test('the boot refuses an agent naming a disabled kind, naming the agent, the action and the variable', () => {
    const refusal = disabledActionsRefusal(app, { [DISABLED]: 'email' })
    expect(refusal).toContain('shipping-assistant')
    expect(refusal).toContain('email.send')
    expect(refusal).toContain(DISABLED)
    expect(disabledActionsRefusal(app, { [DISABLED]: 'code' })).toBeUndefined()
  })

  test('a dispatch of a disabled kind is declined whatever reached it', () => {
    // `dispatchAgentAction` declines with this refusal before any handler runs.
    expect(dispatchRefusal({ [DISABLED]: 'email' }, 'email', 'send')).toContain(DISABLED)
    expect(dispatchRefusal({ [DISABLED]: 'email' }, 'record', 'create')).toBeUndefined()
  })
})
