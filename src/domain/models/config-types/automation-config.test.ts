/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import type { AppConfig } from './app-config'
import type { AuthoredAutomationAction, AutomationConfig } from './automation-config'

/**
 * Compile-time contract, held by the typecheck: a `$ref` step may omit its
 * `type`, which defaults to `'ref'`.
 */
describe('AutomationConfig', () => {
  test('accepts a `$ref` step written without its type', () => {
    const step: AuthoredAutomationAction = { name: 'notify', $ref: 'send-mail' }
    expect(step.name).toBe('notify')
  })

  test('holds authored steps under `actions`', () => {
    const steps: AutomationConfig['actions'] = []
    expect(steps).toEqual([])
  })
})

/**
 * A `loop` step is two steps, one per operator, and each keeps its own props:
 * `each` walks `items`, `repeat` runs `times` times. The authored type must
 * stay a union of the two, so `operator` still decides which props are legal.
 * The `@ts-expect-error` lines are the negative cases.
 */
describe('AuthoredAutomationAction — loop', () => {
  const step = (s: AuthoredAutomationAction): AuthoredAutomationAction => s
  const welcome: AuthoredAutomationAction = { name: 'welcome', $ref: 'send-welcome' }

  test('an `each` loop takes `items` and its options, with authored nested steps', () => {
    const each = step({
      name: 'each-lead',
      type: 'loop',
      operator: 'each',
      props: { items: '{{trigger.data.leads}}', maxIterations: 50, actions: [welcome] },
    })
    expect(each.name).toBe('each-lead')
  })

  test('an `each` loop may skip a failing item', () => {
    const each = step({
      name: 'each-invoice',
      type: 'loop',
      operator: 'each',
      props: { items: '{{trigger.data.invoices}}', continueOnItemError: true, actions: [] },
    })
    expect(each.name).toBe('each-invoice')
  })

  test('a `repeat` loop takes `times` and `maxTimes`', () => {
    const repeat = step({
      name: 'retry-sync',
      type: 'loop',
      operator: 'repeat',
      props: { times: '{{trigger.data.attempts}}', maxTimes: 5, actions: [welcome] },
    })
    expect(repeat.name).toBe('retry-sync')
  })

  test('a whole app typed as `AppConfig` takes an `each` loop', () => {
    const app: AppConfig = {
      name: 'loop-types',
      automations: [
        {
          name: 'each-item',
          triggers: [{ type: 'manual' }],
          actions: [
            {
              name: 'each',
              type: 'loop',
              operator: 'each',
              props: { items: '{{trigger.data.items}}', actions: [] },
            },
          ],
        },
      ],
    }
    expect(app.automations).toHaveLength(1)
  })

  test('still refuses a misspelt key and props that belong to the other operator', () => {
    const refusals: readonly AuthoredAutomationAction[] = [
      {
        name: 'misspelt',
        type: 'loop',
        operator: 'each',
        // @ts-expect-error -- `itemz` is not a key of an `each` loop
        props: { itemz: '{{trigger.data.items}}', actions: [] },
      },
      {
        name: 'each-with-times',
        type: 'loop',
        operator: 'each',
        // @ts-expect-error -- `times` belongs to `repeat`; an `each` loop needs `items`
        props: { times: 3, actions: [] },
      },
      {
        name: 'repeat-with-items',
        type: 'loop',
        operator: 'repeat',
        // @ts-expect-error -- `items` belongs to `each`; a `repeat` loop needs `times`
        props: { items: '{{trigger.data.items}}', actions: [] },
      },
    ]
    expect(refusals).toHaveLength(3)
  })
})
