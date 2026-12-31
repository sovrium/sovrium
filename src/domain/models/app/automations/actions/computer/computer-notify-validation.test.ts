/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateComputerNotifySteps } from './computer-notify-validation'

const LONG =
  'An invoice has just been paid by one of your customers this morning, open the app to see which one and how much'

const appWith = (title: unknown) => ({
  automations: [
    {
      name: 'invoice-paid',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [{ name: 'tellOwner', type: 'computer', operator: 'notify', props: { title } }],
    },
  ],
})

describe('validateComputerNotifySteps', () => {
  test('refuses a title written as plain text over 100 characters, naming the automation, the step and the limit', () => {
    const [refusal, ...rest] = validateComputerNotifySteps(appWith(LONG))
    expect(rest).toEqual([])
    expect(refusal).toContain("Automation 'invoice-paid'")
    expect(refusal).toContain("step 'tellOwner'")
    expect(refusal).toContain('100')
  })

  test('accepts a short title, and a long title built from run data', () => {
    expect(validateComputerNotifySteps(appWith('Invoice paid'))).toEqual([])
    expect(validateComputerNotifySteps(appWith(`${LONG} {{trigger.data.number}}`))).toEqual([])
  })

  test('reads a notify step inside an action template, and ignores other steps', () => {
    const app = {
      actions: [
        {
          name: 'tell',
          action: {
            name: 'tellOwner',
            type: 'computer',
            operator: 'notify',
            props: { title: LONG },
          },
        },
      ],
      automations: [
        {
          name: 'stay',
          trigger: { type: 'webhook', method: 'POST' },
          actions: [{ name: 'awake', type: 'computer', operator: 'keepAwake' }],
        },
      ],
    }
    expect(validateComputerNotifySteps(app).length).toBeGreaterThan(0)
    expect(validateComputerNotifySteps(appWith(42))).toEqual([])
    expect(validateComputerNotifySteps('not a config')).toEqual([])
  })
})
