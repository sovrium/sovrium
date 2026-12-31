/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateSshCommandSteps } from './ssh-command-validation'

const connections = [
  { name: 'archive-host', type: 'ssh', props: {} },
  { name: 'carrier-sftp', type: 'sftp', props: {} },
]

const step = (props: Record<string, unknown>) => ({
  name: 'archive',
  type: 'ssh',
  operator: 'command',
  props: { connection: 'archive-host', command: '/opt/archive.sh', ...props },
})

const appWith = (automation: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  connections,
  ...extra,
  automations: [{ name: 'archive-invoice', trigger: { type: 'manual' }, ...automation }],
})

/** The refusal of a templated argument under `trigger`. */
const reasonOf = (trigger: Record<string, unknown>) =>
  validateSshCommandSteps(
    appWith({ trigger, actions: [step({ args: ['{{trigger.data.n}}'] })] })
  )[0]

describe('validateSshCommandSteps', () => {
  test('a sound step passes: arguments and input from a manual trigger', () => {
    const actions = [
      step({ args: ['{{trigger.data.number}}'], stdin: { total: '{{trigger.data.total}}' } }),
    ]
    expect(validateSshCommandSteps(appWith({ actions }))).toEqual([])
  })

  test('a connection that is not an ssh connection is refused, naming step and automation', () => {
    for (const connection of ['carrier-sftp', 'nowhere']) {
      expect(validateSshCommandSteps(appWith({ actions: [step({ connection })] }))).toEqual([
        `Step 'archive' of automation 'archive-invoice' names connection '${connection}', which is not an ssh connection.`,
      ])
    }
  })

  test('an argument or an input reading $env is refused, naming the variable', () => {
    for (const props of [
      { args: ['$env.ARCHIVE_TOKEN'] },
      { args: ['--token={{$env.ARCHIVE_TOKEN}}'] },
      { stdin: { auth: { token: '$env.ARCHIVE_TOKEN' } } },
    ]) {
      expect(validateSshCommandSteps(appWith({ actions: [step(props)] }))).toEqual([
        "Step 'archive' of automation 'archive-invoice' passes $env.ARCHIVE_TOKEN to a command: a secret on a command line is visible to every process of the host.",
      ])
    }
  })

  test('any template in an argument or the input of an automation anyone may start is refused', () => {
    const refusal =
      "Step 'archive' of automation 'archive-invoice' passes run data to a command on a host, and anyone may start the automation (a webhook without `auth`): give the command literal arguments, or start it from a trigger only the team can fire."
    const open = { trigger: { type: 'webhook', method: 'POST' } }
    for (const props of [
      { args: ['{{trigger.data.body.n}}'] },
      { stdin: ['{{trigger.data.body.n}}'] },
      { args: ['{{steps.pick.result.number}}'] },
      { args: ['{{#each this}}{{this}}{{/each}}'] },
      { args: [], stdin: { invoice: '{{lookup this "body"}}' } },
    ]) {
      expect(validateSshCommandSteps(appWith({ ...open, actions: [step(props)] }))).toEqual([
        refusal,
      ])
    }
    expect(
      validateSshCommandSteps(
        appWith({
          triggers: [{ type: 'manual' }, { type: 'webhook', method: 'POST' }],
          actions: [step({ args: ['{{trigger.data.body.n}}'] })],
        })
      )
    ).toEqual([refusal])
  })

  test('the refusal names the first open trigger found', () => {
    expect(
      reasonOf({ type: 'webhook', method: 'POST', path: 'x', auth: { type: 'public' } })
    ).toContain('(a public function endpoint)')
    expect(reasonOf({ type: 'auth', events: ['signUp'] })).toContain('(an `auth` trigger)')
  })

  test('a closed automation may pass templates, and an open one literal arguments', () => {
    expect(
      validateSshCommandSteps(
        appWith({
          trigger: { type: 'webhook', method: 'POST', auth: { type: 'hmac' } },
          actions: [step({ args: ['{{trigger.data.body.n}}'] })],
        })
      )
    ).toEqual([])
    expect(
      validateSshCommandSteps(
        appWith({
          trigger: { type: 'webhook', method: 'POST' },
          actions: [step({ args: ['--batch', 'nightly'], stdin: { mode: 'full' } })],
        })
      )
    ).toEqual([])
  })

  test('a step inside a loop or a path is judged too', () => {
    const nested = {
      name: 'each',
      type: 'loop',
      operator: 'each',
      props: { actions: [step({ connection: 'carrier-sftp' })] },
    }
    expect(validateSshCommandSteps(appWith({ actions: [nested] }))).toHaveLength(1)
  })

  test('a config without automations refuses nothing', () => {
    expect(validateSshCommandSteps({ connections })).toEqual([])
    expect(validateSshCommandSteps(undefined)).toEqual([])
  })
})
