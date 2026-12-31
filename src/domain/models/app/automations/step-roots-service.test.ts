/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stepRootsOf } from './step-roots-service'

const isCommand = (step: Readonly<Record<string, unknown>>) => step['type'] === 'ssh'

const command = (args: readonly string[]) => ({
  name: 'run',
  type: 'ssh',
  operator: 'command',
  props: { connection: 'host', command: '/bin/archive', args },
})

describe('stepRootsOf', () => {
  test('answers no root for an app holding no step of concern', () => {
    const app = {
      automations: [
        { name: 'a', trigger: { type: 'webhook' }, actions: [{ name: 'x', type: 'code' }] },
      ],
    }
    expect(stepRootsOf(app, isCommand)).toEqual([])
  })

  test('judges an automation by its triggers and names it', () => {
    const app = {
      automations: [
        { name: 'open', trigger: { type: 'webhook' }, actions: [command(['x'])] },
        {
          name: 'nightly',
          trigger: { type: 'cron', expression: '0 2 * * *' },
          actions: [command(['x'])],
        },
      ],
    }
    const roots = stepRootsOf(app, isCommand)
    expect(roots.map((root) => root.label)).toEqual(["automation 'open'", "automation 'nightly'"])
    expect(roots[0]?.openReason()).toBe('a webhook without `auth`')
    expect(roots[1]?.openReason()).toBeUndefined()
  })

  test('reads a template with its declared defaults, opened by nobody', () => {
    const app = {
      actions: [{ name: 'kept', variables: { n: 'nightly' }, action: command(['$n']) }],
    }
    const [kept] = stepRootsOf(app, isCommand)
    expect(kept?.noun).toBe('action template')
    expect(kept?.openReason()).toBeUndefined()
    expect(kept?.steps[0]?.step['props']).toMatchObject({ args: ['nightly'] })
  })

  test('drops a root reaching no step of concern', () => {
    const app = {
      actions: [{ name: 'archive', action: command(['x']) }],
      automations: [
        {
          name: 'runs-it',
          trigger: { type: 'webhook' },
          actions: [{ name: 'r', $ref: 'archive' }],
        },
        { name: 'other', trigger: { type: 'webhook' }, actions: [{ name: 'x', type: 'code' }] },
      ],
    }
    expect(stepRootsOf(app, isCommand).map((root) => root.label)).toEqual([
      "automation 'runs-it'",
      "action template 'archive'",
    ])
  })
})
