/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { BUILDER_CONSENT_TTL_MS } from '@/domain/models/api/config/builder-channel'
import { createConsentBook } from './assist-consent'
import { answerLateYes } from './assist-late-yes'
import { freshRequest, type Core, type OutFrame } from './assist-session-core'

/** A yes that allows nothing is answered, and ends no request but the one that waits on it. */

const HASH = 'c'.repeat(64)
const call = { id: 'call-1', name: 'sovrium_remove_field', arguments: {} }
const CLOSED = {
  type: 'error',
  code: 'consent-expired',
  text: 'That question is no longer open, so this yes did nothing. Ask again if you still want it.',
}

/** A window whose request `asking` waits on a card, beside another one that runs. */
const window = () => {
  const sent: OutFrame[] = []
  const consents = createConsentBook('en')
  const asking = freshRequest('asking', 'Remove the note')
  asking.held = call
  const core = {
    context: {
      consents,
      send: (frame: OutFrame) => {
        sent.push(frame)
      },
      transcript: { append: async () => undefined },
    },
    requests: new Map([
      ['asking', asking],
      ['other', freshRequest('other', 'Add a page')],
    ]),
    locale: 'en',
  } as unknown as Core
  const open = (subject: Parameters<typeof consents.open>[0]['subject'], turnId?: string) =>
    String(consents.open({ turnId, subject, planHash: HASH, losses: [] })['planId'])
  const yes = (planId: string, planHash = HASH) =>
    answerLateYes(core, { planId, planHash, token: 'd'.repeat(64) })
  return { sent, asking, consents, open, yes }
}

const expire = (): void => {
  setSystemTime(new Date(Date.now() + BUILDER_CONSENT_TTL_MS + 1000))
}

afterEach(() => {
  setSystemTime()
})

describe('a yes that comes too late', () => {
  test('is told that its question is closed, as the failure of no request', () => {
    const { sent, asking, consents, open, yes } = window()
    const planId = open({ source: 'call', call }, 'asking')
    consents.decline(planId)
    yes(planId)
    yes('never-asked')
    expect(sent).toEqual([CLOSED, CLOSED])
    expect(asking.held).toBe(call)
  })

  test('ends the request that still waits on an expired card, once', () => {
    const { sent, asking, open, yes } = window()
    const planId = open({ source: 'call', call }, 'asking')
    expire()
    yes(planId)
    expect(asking.held).toBeUndefined()
    yes(planId)
    expect(sent).toEqual([{ ...CLOSED, turnId: 'asking' }, CLOSED])
  })

  test('names no request for the expired card of a going back, or of a request that went on', () => {
    const { sent, asking, open, yes } = window()
    const back = open({ source: 'restore', checkpointId: 'one' })
    const other = open({ source: 'call', call: { ...call, id: 'call-0' } }, 'asking')
    const stopped = open({ source: 'call', call }, 'asking')
    asking.stopped = true
    expire()
    for (const planId of [back, other, stopped]) yes(planId)
    expect(sent).toEqual([CLOSED, CLOSED, CLOSED])
    expect(asking.held).toBe(call)
  })

  test('is not answered when it is no yes to that card, which stays open', () => {
    const { sent, consents, open, yes } = window()
    const planId = open({ source: 'call', call }, 'asking')
    yes(planId, 'e'.repeat(64))
    expect(sent).toEqual([])
    const consent = { planId, planHash: HASH, token: 'f'.repeat(64) }
    expect(consents.spend(consent, Date.now())?.planId).toBe(planId)
  })
})
