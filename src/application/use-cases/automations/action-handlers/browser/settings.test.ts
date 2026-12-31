/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result } from 'effect'
import { decodeDispatchedAction } from '../decoded-handler'
import { BrowserAgentSettings, BrowserRunSettings } from './settings'

const action = (operator: string, props: Readonly<Record<string, unknown>>) => ({
  name: `inline:browser.${operator}`,
  type: 'browser',
  operator,
  props,
})

const refusalOf = (result: Result.Result<unknown, { readonly error?: string }>): string =>
  Result.isFailure(result) ? (result.failure.error ?? '') : 'accepted'

const decodeRun = decodeDispatchedAction(BrowserRunSettings)
const decodeAgent = decodeDispatchedAction(BrowserAgentSettings)

const allowedHosts = ['portal.example.com']
const goto = { do: 'goto', url: 'https://portal.example.com/login' }

describe('browser/* settings decoded where the action is dispatched', () => {
  test('a step whose verb does not exist is refused before the browser opens', () => {
    expect(
      refusalOf(decodeRun(action('run', { allowedHosts, steps: [goto, { do: 'hover' }] })))
    ).toStartWith('browser.run refused: `steps.1')
  })

  test('a value a script hands over as a number is refused, not typed as its text', () => {
    expect(
      refusalOf(
        decodeRun(
          action('run', {
            allowedHosts,
            steps: [goto, { do: 'fill', target: { label: 'Amount' }, value: 42 }],
          })
        )
      )
    ).toStartWith('browser.run refused: `steps.1.value`')
  })

  test('a $env read where the trace records it is refused, as the config is', () => {
    expect(
      refusalOf(
        decodeRun(
          action('run', {
            allowedHosts,
            steps: [goto, { do: 'select', target: { label: 'Account' }, option: '$env.ACCOUNT' }],
          })
        )
      )
    ).toStartWith('browser.run refused: `steps`')
  })

  test('a time limit outside the schema is refused, not used', () => {
    expect(
      refusalOf(decodeRun(action('run', { allowedHosts, steps: [goto], timeouts: { stepMs: 5 } })))
    ).toStartWith('browser.run refused: `timeouts.stepMs`')
  })

  test('an agent with too many steps, or a credential that is not read from $env, is refused', () => {
    const base = {
      goal: 'Download the invoice',
      startUrl: 'https://portal.example.com',
      allowedHosts,
    }
    expect(refusalOf(decodeAgent(action('agent', { ...base, maxSteps: 500 })))).toStartWith(
      'browser.agent refused: `maxSteps`'
    )
    expect(
      refusalOf(decodeAgent(action('agent', { ...base, credentials: { password: 'hunter2' } })))
    ).toStartWith('browser.agent refused: `credentials`')
  })

  test('values a loop fills keep running: an idempotency key and a goal filled with numbers', () => {
    const run = decodeRun(action('run', { allowedHosts, steps: [goto], idempotencyKey: 2026 }))
    expect(Result.isSuccess(run) && run.success.props.idempotencyKey).toBe('2026')
    const agent = decodeAgent(
      action('agent', { goal: 7, startUrl: 'https://portal.example.com', allowedHosts })
    )
    expect(Result.isSuccess(agent) && agent.success.props.goal).toBe('7')
  })

  test('steps as written, templates and $env in the fields that may read them, are accepted', () => {
    const decoded = decodeRun(
      action('run', {
        allowedHosts,
        steps: [
          goto,
          { do: 'fill', target: { label: 'Password' }, value: '$env.PORTAL_PASSWORD' },
          { do: 'select', target: { label: 'Period' }, option: '{{trigger.data.period}}' },
          { do: 'click', target: { role: 'button', name: 'Send' }, irreversible: true },
        ],
      })
    )
    expect(Result.isSuccess(decoded)).toBe(true)
  })
})
