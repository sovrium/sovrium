/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllCalendarExports } from './export-ics-validation'

const invite = (props: Record<string, unknown>) => ({
  name: 'invite',
  type: 'calendar',
  operator: 'exportIcs',
  props: { title: 'Office hours', start: '2026-12-04T13:00:00Z', ...props },
})

const appWith = (...actions: readonly unknown[]) => ({
  automations: [{ name: 'send-invite', actions }],
})

describe('validateAllCalendarExports', () => {
  test('a step with a known status, a readable rule and its skipped dates passes', () => {
    expect(
      validateAllCalendarExports(
        appWith(
          invite({
            status: 'Tentative',
            recurrence: 'FREQ=WEEKLY;BYDAY=FR',
            exdates: ['2026-12-25T13:00:00Z'],
          })
        )
      )
    ).toBe(true)
  })

  test('a written-out status outside the three is refused, naming status', () => {
    expect(validateAllCalendarExports(appWith(invite({ status: 'postponed' })))).toBe(
      "Automation 'send-invite' calendar action 'invite' has status 'postponed', which is not confirmed, tentative or cancelled"
    )
  })

  test('a rule the reader cannot read is refused, naming recurrence', () => {
    expect(validateAllCalendarExports(appWith(invite({ recurrence: 'FREQ=FORTNIGHTLY' })))).toMatch(
      /has recurrence 'FREQ=FORTNIGHTLY'/
    )
  })

  test('skipped dates without a rule are refused', () => {
    expect(validateAllCalendarExports(appWith(invite({ exdates: ['2026-12-25'] })))).toMatch(
      /lists exdates without a recurrence/
    )
  })

  test('a template is left to the run, and a step inside a loop is checked too', () => {
    expect(
      validateAllCalendarExports(
        appWith(invite({ status: '{{trigger.data.status}}', recurrence: '{{trigger.data.rule}}' }))
      )
    ).toBe(true)
    const loop = {
      name: 'each',
      type: 'loop',
      operator: 'each',
      props: { actions: [invite({ status: 'later' })] },
    }
    expect(validateAllCalendarExports(appWith(loop))).toMatch(/has status 'later'/)
  })
})
