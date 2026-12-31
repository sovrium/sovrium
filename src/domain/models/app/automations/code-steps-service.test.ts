/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { codeStepsOf } from './code-steps-service'

const codeStep = (name: string) => ({
  name,
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return {} }' },
})

const httpStep = (name: string) => ({ name, type: 'http', operator: 'post', props: {} })

describe('codeStepsOf', () => {
  test('names each code step by its automation and its own name', () => {
    const config = {
      name: 'lead-desk',
      automations: [
        { name: 'on-new-lead', actions: [httpStep('fetchLead'), codeStep('postToSlack')] },
        { name: 'nightly', actions: [httpStep('ping')] },
      ],
    }
    expect(codeStepsOf(config)).toEqual([{ automation: 'on-new-lead', step: 'postToSlack' }])
  })

  test('finds a code step in a loop body and in a path branch', () => {
    const config = {
      automations: [
        {
          name: 'sync',
          actions: [
            { name: 'eachRow', type: 'loop', props: { actions: [codeStep('transform')] } },
            {
              name: 'route',
              type: 'path',
              props: { paths: [{ actions: [httpStep('a')] }, { actions: [codeStep('score')] }] },
            },
          ],
        },
      ],
    }
    expect(codeStepsOf(config)).toEqual([
      { automation: 'sync', step: 'transform' },
      { automation: 'sync', step: 'score' },
    ])
  })

  test('names the step that calls an action template holding code', () => {
    const config = {
      actions: [
        { name: 'notify', action: codeStep('notifyBody') },
        { name: 'plain', action: httpStep('plainBody') },
        { name: 'loopy', action: { name: 'self', type: 'ref', $ref: 'loopy' } },
      ],
      automations: [
        {
          name: 'on-deal',
          actions: [
            { name: 'tellTeam', type: 'ref', $ref: 'notify' },
            { name: 'log', type: 'ref', $ref: 'plain' },
            { name: 'spin', type: 'ref', $ref: 'loopy' },
          ],
        },
      ],
    }
    expect(codeStepsOf(config)).toEqual([{ automation: 'on-deal', step: 'tellTeam' }])
  })

  test('answers nothing for a config with no code, or no config at all', () => {
    expect(codeStepsOf({ name: 'plain' })).toEqual([])
    expect(codeStepsOf({ automations: 'not a list' })).toEqual([])
    expect(codeStepsOf(undefined)).toEqual([])
    expect(codeStepsOf('name: plain')).toEqual([])
  })
})
