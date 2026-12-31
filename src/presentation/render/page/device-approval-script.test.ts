/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isLoopbackRedirectUri } from '@/domain/models/api/auth/auth'
import { DEVICE_ORGANIZATION_REFUSALS } from '@/domain/models/app/auth/device-approval-page-service'
import {
  DEVICE_APPROVAL_SCRIPT,
  DEVICE_CARD_ID,
  DEVICE_PRESS_ATTRIBUTE,
  DEVICE_REFUSAL_ID,
  leadsToListener,
  outcomeIdOf,
  type DevicePress,
} from './device-approval-script'

describe('leadsToListener', () => {
  const addresses = [
    'http://127.0.0.1:53682/callback',
    'http://[::1]:1024/callback',
    'http://127.0.0.1:80/callback',
    'http://127.0.0.1:65536/callback',
    'http://localhost:53682/callback',
    'https://127.0.0.1:53682/callback',
    'http://127.0.0.1:53682/other',
    'http://127.0.0.1:53682@elsewhere.example/callback',
    'javascript:alert(1)//127.0.0.1:53682/callback',
  ]

  test.each(addresses)('holds %s to the rule its request was held to', (address) => {
    expect(leadsToListener(address)).toBe(isLoopbackRedirectUri(address))
  })

  test('lets the outcome follow, and nothing that is no address', () => {
    expect(leadsToListener('http://127.0.0.1:53682/callback?code=abc')).toBe(true)
    expect(leadsToListener('http://127.0.0.1:53682/callback#x')).toBe(false)
    expect(leadsToListener(undefined)).toBe(false)
  })
})

/** Just enough of an element for the script and the pending state it draws. */
const element = (attributes: Readonly<Record<string, string>> = {}) => {
  const held = new Map(Object.entries(attributes))
  const listeners = new Map<string, () => unknown>()
  return {
    childNodes: [],
    textContent: '',
    disabled: true,
    tagName: 'BUTTON',
    ownerDocument: { createElementNS: () => element() },
    getAttribute: (name: string) => held.get(name) ?? null,
    setAttribute: (name: string, value: string) => void held.set(name, value),
    removeAttribute: (name: string) => void held.delete(name),
    append: () => undefined,
    prepend: () => undefined,
    replaceChildren: () => undefined,
    focus: () => undefined,
    addEventListener: (type: string, listener: () => unknown) => void listeners.set(type, listener),
    press: () => listeners.get('click')?.(),
  }
}

const PRESS: DevicePress = {
  userCode: 'WDJBMJHT',
  returns: false,
  picks: false,
  unreachable: 'Out of reach',
  failed: 'Not reached',
}

/** The template of an outcome, drawn as its own id. */
const outcome = (id: string) => ({ content: { cloneNode: () => id } })

/** What a press on "Approve" ends in when the server answers `status` with `body`. */
const approved = async (status: number, body: object, change: Partial<DevicePress> = {}) => {
  const [approve, deny, refusal] = [element(), element(), element()]
  const answers = {
    ...element({ [DEVICE_PRESS_ATTRIBUTE]: JSON.stringify({ ...PRESS, ...change }) }),
    querySelector: (selector: string) => (selector.includes('approve') ? approve : deny),
  }
  const ends: string[] = []
  const sent: unknown[] = []
  const card = {
    replaceChildren: (drawn: string) => ends.push(drawn),
    querySelector: () => element(),
  }
  const run = new Function('document', 'window', 'fetch', DEVICE_APPROVAL_SCRIPT)
  run(
    {
      querySelector: (selector: string) =>
        selector.includes(DEVICE_PRESS_ATTRIBUTE) ? answers : null,
      getElementById: (id: string) =>
        ({ [DEVICE_REFUSAL_ID]: refusal, [DEVICE_CARD_ID]: card })[id] ?? outcome(id),
      addEventListener: () => undefined,
    },
    {
      addEventListener: () => undefined,
      location: {
        assign: (address: string) => ends.push(address),
        reload: () => ends.push('the same page'),
      },
    },
    async (_address: string, { body: text }: { readonly body: string }) => {
      sent.push(JSON.parse(text))
      return Response.json(body, { status })
    }
  )
  const woken = !approve.disabled && !deny.disabled
  await approve.press()
  return { ends, sent, woken, said: refusal.textContent, again: !deny.disabled }
}

describe('a press on the page approving a sign-in', () => {
  test('says what an approval ends in, and sends the one organisation it is for', async () => {
    const done = await approved(200, {}, { organization: 'org-1' })
    expect(done.woken).toBe(true)
    expect(done.sent).toEqual([{ userCode: 'WDJBMJHT', organization: 'org-1' }])
    expect(done.ends).toEqual([outcomeIdOf('approved')])
  })

  test('follows an answer to the listener of the program, and nowhere else', async () => {
    const redirectTo = 'http://127.0.0.1:53682/callback?code=abc'
    const back = await approved(200, { redirectTo }, { returns: true })
    expect(back.ends).toEqual([redirectTo])
    expect(back.sent).toEqual([{ userCode: 'WDJBMJHT', decision: 'approve' }])
    const elsewhere = { redirectTo: 'https://elsewhere.example/callback' }
    expect((await approved(200, elsewhere, { returns: true })).ends).toEqual([])
  })

  test('says a request was answered already', async () => {
    const { ends } = await approved(400, { error: 'invalid_request' })
    expect(ends).toEqual([outcomeIdOf('answered')])
  })

  test('asks the page again when it ended, or where she stands changed', async () => {
    const same = ['the same page']
    expect((await approved(400, { error: 'expired_token' })).ends).toEqual(same)
    expect((await approved(401, {})).ends).toEqual(same)
    const reasons = Object.values(DEVICE_ORGANIZATION_REFUSALS)
    const ends = await Promise.all(
      reasons.map((reason) => approved(404, { error_description: reason }))
    )
    expect(ends.map((each) => each.ends)).toEqual(reasons.map(() => same))
  })

  test('gives both answers back with the reason when it did nothing', async () => {
    const outOfReach = await approved(404, { error: 'not_found' })
    expect(outOfReach).toMatchObject({ ends: [], said: 'Out of reach', again: true })
    const failed = await approved(500, {})
    expect(failed).toMatchObject({ ends: [], said: 'Not reached', again: true })
  })

  test('wakes no approval while there is something to pick', async () => {
    expect((await approved(200, {}, { picks: true })).woken).toBe(false)
  })
})
