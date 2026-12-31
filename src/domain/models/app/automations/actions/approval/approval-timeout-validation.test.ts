/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateApprovalTimeouts } from './approval-timeout-validation'

type Nesting = 'top' | 'path' | 'loop' | 'record-data'

/** The step as the schema nests it: a `path` branch's, a `loop`'s, or none. */
const nestedIn = (nesting: Nesting, step: Record<string, unknown>) => {
  if (nesting === 'path') {
    const paths = [{ name: 'large', actions: [step] }]
    return [{ name: 'route', type: 'path', operator: 'branch', props: { paths } }]
  }
  if (nesting === 'loop') {
    const props = { items: '{{list.records}}', actions: [step] }
    return [{ name: 'each', type: 'loop', operator: 'each', props }]
  }
  if (nesting === 'record-data') {
    const fields = { payload: step }
    return [{ name: 'save', type: 'record', operator: 'create', props: { table: 't', fields } }]
  }
  return [step]
}

const appWith = (props: Record<string, unknown>, nesting: Nesting = 'top') => {
  const step = { name: 'askFinance', type: 'approval', operator: 'request', props }
  return {
    automations: [
      { name: 'claims', trigger: { type: 'webhook' }, actions: nestedIn(nesting, step) },
    ],
  }
}

describe('validateApprovalTimeouts', () => {
  test('accepts a timeout that approves or rejects, and an approval with neither', () => {
    expect(validateApprovalTimeouts(appWith({ timeout: '14d', onTimeout: 'approve' }))).toEqual([])
    expect(validateApprovalTimeouts(appWith({ timeout: '14d', onTimeout: 'reject' }))).toEqual([])
    expect(validateApprovalTimeouts(appWith({}))).toEqual([])
  })

  test('refuses escalate, naming the automation and the step', () => {
    const [message] = validateApprovalTimeouts(appWith({ timeout: '14d', onTimeout: 'escalate' }))
    expect(message).toContain("'claims'")
    expect(message).toContain("'askFinance'")
    expect(message).toContain('`onTimeout` must be `approve` or `reject`')
    expect(message).toContain('`escalate` is not supported yet')
  })

  test('refuses a timeout without onTimeout', () => {
    const [message] = validateApprovalTimeouts(appWith({ timeout: '14d' }))
    expect(message).toContain('`timeout` needs `onTimeout: approve` or `onTimeout: reject`')
  })

  test('finds an approval nested in a path branch or a loop', () => {
    expect(validateApprovalTimeouts(appWith({ timeout: '1h' }, 'path'))).toHaveLength(1)
    expect(validateApprovalTimeouts(appWith({ onTimeout: 'escalate' }, 'loop'))).toHaveLength(1)
  })

  test("reads a record step's field values as data, not as steps", () => {
    expect(validateApprovalTimeouts(appWith({ timeout: '1h' }, 'record-data'))).toEqual([])
  })

  test('reads nothing from a config without automations', () => {
    expect(validateApprovalTimeouts({})).toEqual([])
    expect(validateApprovalTimeouts(null)).toEqual([])
  })
})
