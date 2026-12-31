/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mailRunScriptDispatchers } from './code-mail-gate'
import type { AutomationContext } from './shared'
import type { App } from '@/domain/models/app'

const app = {
  name: 'atelier',
  actions: [
    { name: 'notify-desk', action: { type: 'email', operator: 'send', props: {} } },
    { name: 'file-ticket', action: { type: 'record', operator: 'create', props: {} } },
  ],
} as unknown as App

/** Dispatchers that record what reached the run loop. */
const recording = () => {
  const reached: string[] = []
  return {
    reached,
    dispatchers: {
      invokeTemplate: (name: string) => {
        reached.push(`ref:${name}`)
        return Promise.resolve({ ok: true })
      },
      invokeNativeAction: (type: string, operator: string) => {
        reached.push(`${type}.${operator}`)
        return Promise.resolve({ ok: true })
      },
    },
  }
}

const marked = { name: 'inbox', id: '', mailOrigin: { rootRunId: 'r1' } } as AutomationContext
const unmarked = { name: 'nightly', id: '' } as AutomationContext

const codeOf = async (call: Promise<unknown>) =>
  call.then(
    () => 'ran',
    (error: unknown) => String((error as { code?: string }).code)
  )

describe('mailRunScriptDispatchers', () => {
  test.each([
    ['email', 'send'],
    ['http', 'get'],
    ['webhook', 'send'],
    ['connection', 'call'],
    ['auth', 'inviteUser'],
    ['signature', 'send'],
    ['notification', 'sms'],
  ])('on a mail run, %s.%s is refused before it reaches the run loop', async (type, operator) => {
    const { reached, dispatchers } = recording()
    const gated = mailRunScriptDispatchers(marked, app, dispatchers)
    expect(await codeOf(gated.invokeNativeAction(type, operator, {}))).toBe(
      'message-derived-destination'
    )
    expect(reached).toEqual([])
  })

  test('on a mail run, reads, in-app writes and automation calls still run', async () => {
    const { reached, dispatchers } = recording()
    const gated = mailRunScriptDispatchers(marked, app, dispatchers)
    await gated.invokeNativeAction('record', 'create', {})
    await gated.invokeNativeAction('record', 'list', {})
    await gated.invokeNativeAction('automation', 'call', {})
    await gated.invokeNativeAction('file', 'parseCsv', { source: 'rounds.csv' })
    expect(reached).toEqual(['record.create', 'record.list', 'automation.call', 'file.parseCsv'])
  })

  test('on a mail run, a file read at an address is refused', async () => {
    const { reached, dispatchers } = recording()
    const gated = mailRunScriptDispatchers(marked, app, dispatchers)
    const read = gated.invokeNativeAction('file', 'parseCsv', {
      source: 'https://carrier.example/rounds',
    })
    expect(await codeOf(read)).toBe('message-derived-destination')
    expect(reached).toEqual([])
  })

  test('on a mail run, a template is judged by the action it runs', async () => {
    const { reached, dispatchers } = recording()
    const gated = mailRunScriptDispatchers(marked, app, dispatchers)
    expect(await codeOf(gated.invokeTemplate('notify-desk'))).toBe('message-derived-destination')
    expect(await codeOf(gated.invokeTemplate('file-ticket'))).toBe('ran')
    expect(reached).toEqual(['ref:file-ticket'])
  })

  test('an unmarked run’s script is unchanged', async () => {
    const { reached, dispatchers } = recording()
    expect(mailRunScriptDispatchers(unmarked, app, dispatchers)).toBe(dispatchers)
    await dispatchers.invokeNativeAction('email', 'send')
    expect(reached).toEqual(['email.send'])
  })
})
