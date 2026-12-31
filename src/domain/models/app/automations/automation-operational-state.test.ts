/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isAutomationOperationallyEnabled,
  resolveAutomationOperationalState,
} from './automation-operational-state'

const noPauses: ReadonlySet<string> = new Set()
const paused = (...names: readonly string[]): ReadonlySet<string> => new Set(names)

describe('resolveAutomationOperationalState', () => {
  test('an automation with no `enabled` key and no pause row is active', () => {
    expect(resolveAutomationOperationalState({ name: 'send-invoice' }, noPauses)).toBe('active')
  })

  test('`enabled: true` with no pause row is active', () => {
    expect(
      resolveAutomationOperationalState({ name: 'send-invoice', enabled: true }, noPauses)
    ).toBe('active')
  })

  test('a pause row on a config-enabled automation reads as paused', () => {
    expect(
      resolveAutomationOperationalState({ name: 'send-invoice' }, paused('send-invoice'))
    ).toBe('paused')
  })

  test('`enabled: false` reads as disabled', () => {
    expect(
      resolveAutomationOperationalState({ name: 'send-invoice', enabled: false }, noPauses)
    ).toBe('disabled')
  })

  test('config `disabled` outranks an operational pause when both apply', () => {
    // Precedence matters for the console: a row reporting `disabled` renders
    // NEITHER Pause nor Resume, which is correct — resuming would not make a
    // config-disabled automation run, so offering the control would lie.
    expect(
      resolveAutomationOperationalState(
        { name: 'send-invoice', enabled: false },
        paused('send-invoice')
      )
    ).toBe('disabled')
  })

  test('a pause row survives config disabling and re-surfaces when config re-enables', () => {
    // The pause row is not cleared by a config change. An operator who paused
    // during an incident must not have that pause silently lifted by a deploy.
    const pauses = paused('send-invoice')
    expect(
      resolveAutomationOperationalState({ name: 'send-invoice', enabled: false }, pauses)
    ).toBe('disabled')
    expect(resolveAutomationOperationalState({ name: 'send-invoice', enabled: true }, pauses)).toBe(
      'paused'
    )
  })

  test('a pause row for a different automation does not affect this one', () => {
    expect(
      resolveAutomationOperationalState(
        { name: 'send-invoice' },
        paused('sync-crm', 'nightly-roll')
      )
    ).toBe('active')
  })

  test('name matching is exact, not prefix or substring', () => {
    // `automation_pauses.automation_name` is the config's stable identity; a
    // near-miss must never pause a neighbouring automation.
    expect(resolveAutomationOperationalState({ name: 'sync' }, paused('sync-crm'))).toBe('active')
    expect(resolveAutomationOperationalState({ name: 'sync-crm-v2' }, paused('sync-crm'))).toBe(
      'active'
    )
  })
})

describe('isAutomationOperationallyEnabled', () => {
  test('is true only for the active state', () => {
    expect(isAutomationOperationallyEnabled({ name: 'a' }, noPauses)).toBe(true)
    expect(isAutomationOperationallyEnabled({ name: 'a' }, paused('a'))).toBe(false)
    expect(isAutomationOperationallyEnabled({ name: 'a', enabled: false }, noPauses)).toBe(false)
    expect(isAutomationOperationallyEnabled({ name: 'a', enabled: false }, paused('a'))).toBe(false)
  })

  test('agrees with resolveAutomationOperationalState across the whole input space', () => {
    // The invariant that makes "the console cannot disagree with the gates"
    // structural rather than documented: `state === 'active'` IS the gate.
    const enabledValues: readonly (boolean | undefined)[] = [undefined, true, false]
    const pauseSets: readonly ReadonlySet<string>[] = [noPauses, paused('a')]

    enabledValues.forEach((enabled) => {
      pauseSets.forEach((pauses) => {
        const automation = { name: 'a', enabled }
        expect(isAutomationOperationallyEnabled(automation, pauses)).toBe(
          resolveAutomationOperationalState(automation, pauses) === 'active'
        )
      })
    })
  })
})
