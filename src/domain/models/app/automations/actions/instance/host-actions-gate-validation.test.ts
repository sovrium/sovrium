/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { HOST_ACTIONS_DISABLED_MESSAGE } from '@/domain/models/process-env/host-actions'
import { hostActionsBootRefusal } from './host-actions-gate-validation'

const instanceStep = { name: 'stopCrm', type: 'instance', operator: 'stop', props: { slug: 'crm' } }
const codeStep = { name: 'summarise', type: 'code', operator: 'runTypescript', props: { code: '' } }

const automation = (actions: readonly unknown[]) => ({
  automations: [{ name: 'a', trigger: { type: 'webhook' }, actions }],
})

describe('hostActionsBootRefusal — switch off', () => {
  test('refuses an instance step at the top level with the gate sentence', () => {
    expect(hostActionsBootRefusal(automation([instanceStep]), false)).toContain(
      HOST_ACTIONS_DISABLED_MESSAGE
    )
  })

  test('finds an instance step inside a path branch, a loop and an action template', () => {
    const branch = {
      name: 'route',
      type: 'path',
      operator: 'branch',
      props: { paths: [{ name: 'p', actions: [instanceStep] }] },
    }
    const loop = {
      name: 'each',
      type: 'loop',
      operator: 'each',
      props: { actions: [instanceStep] },
    }
    expect(hostActionsBootRefusal(automation([branch]), false)).toContain("step 'stopCrm'")
    expect(hostActionsBootRefusal(automation([loop]), false)).toContain('instance/stop')
    expect(
      hostActionsBootRefusal({ actions: [{ ...instanceStep, name: 'tpl' }] }, false)
    ).toContain("action template 'tpl'")
  })

  test('lets code run when there is no instance step', () => {
    expect(hostActionsBootRefusal(automation([codeStep]), false)).toBeUndefined()
  })
})

describe('hostActionsBootRefusal — switch on', () => {
  test('lets an instance-only app boot', () => {
    expect(hostActionsBootRefusal(automation([instanceStep]), true)).toBeUndefined()
  })

  test('refuses a code step, with or without an instance step', () => {
    for (const actions of [[codeStep], [instanceStep, codeStep]]) {
      const refusal = hostActionsBootRefusal(automation(actions), true)
      expect(refusal).toContain('SOVRIUM_HOST_ACTIONS')
      expect(refusal).toContain('code/runTypescript')
    }
  })

  test('refuses an agent granted the code tool', () => {
    expect(
      hostActionsBootRefusal(
        { agents: [{ name: 'helper', tools: { actions: ['record.list', 'code.runTypescript'] } }] },
        true
      )
    ).toContain("agent 'helper'")
  })
})
