/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActionSchema } from '../action-union'
import { BrowserActionSchema } from './browser-action'

/**
 * A `browser/run` action as untrusted input, typed `unknown`: these tests
 * exercise the decoders on what a config file hands them, not on a value the
 * compiler already checked.
 */
const browserAction = (operator: string): unknown => ({
  name: 'readStatus',
  type: 'browser',
  operator,
  props: {
    allowedHosts: ['portal.example.com'],
    steps: [
      { do: 'goto', url: 'https://portal.example.com/status' },
      { do: 'extract', target: { testId: 'status' }, as: 'status' },
    ],
  },
})

const minimal = browserAction('run')

/** A `browser/agent` action as untrusted input, typed `unknown` for the same reason. */
const agentAction: unknown = {
  name: 'readStatus',
  type: 'browser',
  operator: 'agent',
  props: {
    goal: 'Read the status of the last declaration',
    startUrl: 'https://portal.example.com/declarations',
    allowedHosts: ['portal.example.com'],
  },
}

describe('BrowserActionSchema', () => {
  test('decodes a browser/run action', () => {
    const action = Schema.decodeUnknownSync(BrowserActionSchema)(minimal)
    expect(action.operator).toBe('run')
  })

  test('is reachable through the automation action union', () => {
    const action = Schema.decodeUnknownSync(ActionSchema)(minimal)
    expect(action.type).toBe('browser')
  })

  test('decodes a browser/agent action through the automation action union', () => {
    const action = Schema.decodeUnknownSync(ActionSchema)(agentAction)
    expect(action.type).toBe('browser')
  })

  test('refuses an operator the family does not have', () => {
    expect(() => Schema.decodeUnknownSync(ActionSchema)(browserAction('record'))).toThrow()
  })

  test('refuses run props under the agent operator', () => {
    expect(() => Schema.decodeUnknownSync(BrowserActionSchema)(browserAction('agent'))).toThrow()
  })
})
