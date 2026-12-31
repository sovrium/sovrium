/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateTransferSteps } from './transfer-trigger-path-validation'

const connections = [{ name: 'carrier-sftp', type: 'sftp', props: {} }]

const step = (props: Record<string, unknown>) => ({
  name: 'fetchAny',
  type: 'transfer',
  operator: 'download',
  props: { connection: 'carrier-sftp', ...props },
})

const appWith = (automation: Record<string, unknown>) => ({
  connections,
  automations: [{ name: 'fetch-any', ...automation }],
})

const formTriggered = (trigger: Record<string, unknown>) => ({
  connections,
  forms: [{ name: 'drop-box' }],
  automations: [
    { name: 'publish', trigger, actions: [step({ path: '{{trigger.data.form}}.csv' })] },
  ],
})

describe('validateTransferSteps', () => {
  test('a path read from a public webhook is refused, as trigger or as one of triggers', () => {
    const actions = [step({ path: '{{trigger.data.body.path}}' })]
    for (const shape of [
      { trigger: { type: 'webhook', method: 'POST' }, actions },
      {
        triggers: [{ type: 'manual' }, { type: 'webhook', method: 'POST' }],
        actions,
      },
    ]) {
      const refusals = validateTransferSteps(appWith(shape))
      expect(refusals).toHaveLength(1)
      expect(refusals[0]).toContain('fetch-any')
      expect(refusals[0]).toContain('fetchAny')
      expect(refusals[0]).toContain('path')
    }
  })

  test('a rename reading from and to a public form is refused for each prop, inside a loop too', () => {
    const app = {
      connections,
      forms: [{ name: 'drop-box' }],
      automations: [
        {
          name: 'move-any',
          trigger: { type: 'form', form: 'drop-box' },
          actions: [
            {
              name: 'each',
              type: 'loop',
              props: {
                actions: [
                  {
                    name: 'move',
                    type: 'transfer',
                    operator: 'rename',
                    props: {
                      connection: 'carrier-sftp',
                      from: '{{trigger.data.from}}',
                      to: '{{trigger.data.to}}',
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    }
    expect(validateTransferSteps(app)).toHaveLength(2)
  })

  test('an authenticated webhook may template a path, an open one only name it literally', () => {
    expect(
      validateTransferSteps(
        appWith({
          trigger: { type: 'webhook', method: 'POST', auth: { type: 'bearer' } },
          actions: [step({ path: '{{trigger.data.body.path}}' })],
        })
      )
    ).toEqual([])
    expect(
      validateTransferSteps(
        appWith({
          trigger: { type: 'webhook', method: 'POST' },
          actions: [step({ path: 'outbox/latest.csv' })],
        })
      )
    ).toEqual([])
  })

  test('an earlier step output in the path of an open automation is refused, naming the reason', () => {
    expect(
      validateTransferSteps(
        appWith({
          trigger: { type: 'webhook', method: 'POST' },
          actions: [step({ path: '{{listing.entries.0.path}}' })],
        })
      )
    ).toEqual([
      "Automation 'fetch-any', step 'fetchAny': the transfer path holds a template, and anyone may start the automation (a webhook without `auth`): name the path literally, or start it from a trigger only the team can fire.",
    ])
  })

  test('every form trigger is open, on its opening too', () => {
    for (const event of ['submitted', undefined, 'opened']) {
      expect(
        validateTransferSteps(
          formTriggered({ type: 'form', form: 'drop-box', ...(event ? { event } : {}) })
        )
      ).toHaveLength(1)
    }
  })

  test('a connection that is not a file server is refused, naming it', () => {
    const refusals = validateTransferSteps({
      connections: [{ name: 'crm', type: 'apiKey', props: {} }],
      automations: [
        {
          name: 'fetch-any',
          trigger: { type: 'manual' },
          actions: [{ ...step({ path: 'a.csv' }), props: { connection: 'crm', path: 'a.csv' } }],
        },
      ],
    })
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain("connection 'crm'")
  })
})
