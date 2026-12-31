/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { runDrawerAutomation, type DrawerAutomationAction } from './record-drawer-automation'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

/** Answer every press with `status` and `body`, keeping what was sent. */
const answer = (status: number, body: unknown) => {
  const sent: { url?: string; body?: unknown } = {}
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.url = url
    sent.body = JSON.parse(String(init.body))
    return new Response(JSON.stringify(body), { status })
  }) as unknown as typeof fetch
  return sent
}

const resend: DrawerAutomationAction = {
  type: 'automation',
  name: 'resend-to-warehouse',
  inputData: { order_ref: '$record.order_ref' },
  await: true,
  onSuccess: { toast: { message: 'Resent: run $response.id, $response.status' } },
  onError: { toast: { message: 'Not resent', variant: 'error' } },
} as unknown as DrawerAutomationAction

describe('runDrawerAutomation', () => {
  test('presses the automation on the record, and its message reads the run', async () => {
    const sent = answer(200, { id: 'run-7', status: 'completed' })
    const said: string[] = []
    const accepted = await runDrawerAutomation(resend, { order_ref: 'BC-1034' }, (message) => {
      said.push(message)
    })
    expect(accepted).toBe(true)
    expect(sent.url).toBe('/api/automations/resend-to-warehouse/form-action')
    expect(sent.body).toEqual({ inputData: { order_ref: 'BC-1034' } })
    expect(said).toEqual(['Resent: run run-7, completed'])
  })

  test('a message may quote the output of the run', async () => {
    answer(200, { id: 'run-9', status: 'completed', output: { message: 'Queued for Monday' } })
    const said: string[] = []
    const quoting = {
      ...resend,
      onSuccess: { toast: { message: 'Warehouse says: $response.output.message' } },
    } as unknown as DrawerAutomationAction
    await runDrawerAutomation(quoting, { order_ref: 'BC-1034' }, (message) => said.push(message))
    expect(said).toEqual(['Warehouse says: Queued for Monday'])
  })

  test('a failed awaited run says onError and is not accepted', async () => {
    answer(200, { id: 'run-8', status: 'failed' })
    const said: string[] = []
    expect(await runDrawerAutomation(resend, {}, (message) => said.push(message))).toBe(false)
    expect(said).toEqual(['Not resent'])
  })
})
