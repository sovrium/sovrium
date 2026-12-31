/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  locateStep,
  parseTestInput,
  stepNamesIn,
  stepReferencesOf,
} from './automation-test-service'

const actions = [
  { name: 'computeTotal', type: 'data', operator: 'set', props: {} },
  {
    name: 'recordInvoice',
    type: 'record',
    operator: 'create',
    props: { data: { total: '{{computeTotal.result.total}}', who: '{{steps.lookup.name}}' } },
  },
  {
    name: 'eachLine',
    type: 'loop',
    operator: 'each',
    props: { items: '{{x}}', actions: [{ name: 'noteLine', type: 'data', operator: 'set' }] },
  },
]

describe('automation test helpers', () => {
  test('locates a top-level step, a nested one by its container, and a missing one', () => {
    expect(locateStep(actions, 'recordInvoice')).toMatchObject({ kind: 'top', index: 1 })
    expect(locateStep(actions, 'noteLine')).toEqual({ kind: 'nested', container: 'eachLine' })
    expect(locateStep(actions, 'sendReminder')).toEqual({ kind: 'missing' })
    expect(stepNamesIn(actions)).toEqual(['computeTotal', 'recordInvoice', 'eachLine', 'noteLine'])
  })

  test('names the earlier steps a step reads through its templates, and no prefix lookalike', () => {
    const step = actions[1]!
    expect(stepReferencesOf(step, ['computeTotal', 'lookup', 'compute', 'other'])).toEqual([
      'computeTotal',
      'lookup',
    ])
  })

  test('reads an input file: a trigger object and optional pinned outputs', () => {
    expect(parseTestInput({ trigger: { body: {} } })).toEqual({ trigger: { body: {} }, steps: {} })
    expect(parseTestInput({ trigger: {}, steps: { a: { b: 1 } } })).toEqual({
      trigger: {},
      steps: { a: { b: 1 } },
    })
    for (const bad of [null, [], { steps: {} }, { trigger: 1 }, { trigger: {}, steps: { a: 1 } }]) {
      expect('error' in parseTestInput(bad), JSON.stringify(bad)).toBe(true)
    }
  })
})
