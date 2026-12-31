/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateBrowserActions } from './browser-action-validation'

const appWith = (action: Readonly<Record<string, unknown>>, nested = false) => ({
  automations: [
    {
      name: 'file-declaration',
      trigger: { type: 'webhook' },
      actions: nested
        ? [{ name: 'branch', type: 'path', props: { paths: [{ actions: [action] }] } }]
        : [action],
    },
  ],
})

const run = (steps: readonly unknown[]) => ({
  name: 'browse',
  type: 'browser',
  operator: 'run',
  props: { allowedHosts: ['portal.example.com'], steps },
})

const agent = (startUrl: string) => ({
  name: 'browse',
  type: 'browser',
  operator: 'agent',
  props: { goal: 'Read the total', startUrl, allowedHosts: ['portal.example.com'] },
})

describe('validateBrowserActions', () => {
  test('accepts heal on an ordinary step and an agent starting on a listed host', () => {
    expect(
      validateBrowserActions(
        appWith(run([{ do: 'fill', target: { label: 'Amount' }, value: '1', heal: true }]))
      )
    ).toEqual([])
    expect(validateBrowserActions(appWith(agent('https://portal.example.com/login')))).toEqual([])
  })

  test('refuses heal: true on an irreversible click, naming the automation and the step', () => {
    const refusals = validateBrowserActions(
      appWith(
        run([
          {
            do: 'click',
            label: 'Send',
            target: { role: 'button', name: 'Send' },
            irreversible: true,
            heal: true,
          },
        ])
      )
    )
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain("Automation 'file-declaration'")
    expect(refusals[0]).toContain('browser step 1 (click "Send")')
    expect(refusals[0]).toContain('irreversible')
  })

  test('refuses heal: true on an optional step, even nested in a path', () => {
    const refusals = validateBrowserActions(
      appWith(
        run([
          { do: 'goto', url: 'https://portal.example.com/' },
          { do: 'fill', target: { label: 'Email' }, value: 'x', optional: true, heal: true },
        ]),
        true
      )
    )
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain('browser step 2 (fill)')
    expect(refusals[0]).toContain('optional')
  })

  test('accepts heal: false anywhere', () => {
    expect(
      validateBrowserActions(
        appWith(
          run([
            {
              do: 'click',
              target: { role: 'button', name: 'Send' },
              irreversible: true,
              heal: false,
            },
          ])
        )
      )
    ).toEqual([])
  })

  test('refuses an agent written-out start address off allowedHosts, naming the host', () => {
    const refusals = validateBrowserActions(
      appWith(agent('https://partner.example.net/statements'))
    )
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain("Automation 'file-declaration', action 'browse'")
    expect(refusals[0]).toContain('partner.example.net')
    expect(refusals[0]).toContain('allowedHosts')
  })

  test('leaves a templated agent start address to the run', () => {
    expect(validateBrowserActions(appWith(agent('{{trigger.data.url}}')))).toEqual([])
  })

  test('keeps the browser/run step rules', () => {
    const refusals = validateBrowserActions(
      appWith(run([{ do: 'goto', url: 'https://elsewhere.example.org/' }]))
    )
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain('elsewhere.example.org')
  })
})
