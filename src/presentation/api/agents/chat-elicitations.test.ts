/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  askingPlaceOf,
  closeChatElicitation,
  findChatElicitation,
  holdChatElicitation,
  type HeldChatElicitation,
} from './chat-elicitations'

const one = (organizationId: string, role: 'owner' | 'member' = 'member') =>
  askingPlaceOf({
    kind: 'one',
    organizationId,
    holder: { userId: 'ada', role },
    tables: new Set<string>(),
  })

/** A question asked of Ada at `place`. */
const ask = async (id: string, place: string): Promise<void> => {
  const held = { userId: 'ada', sessionId: 's', message: 'Book it', elicitation: { id }, place }
  await Effect.runPromise(holdChatElicitation(held as unknown as HeldChatElicitation))
}

describe('a question an assistant asked', () => {
  test('is unknown from another organisation, and still open in its own', async () => {
    await ask('q-place', one('acme'))
    expect(findChatElicitation('q-place', { userId: 'ada', place: one('globex') }).kind).toBe(
      'none'
    )
    expect(findChatElicitation('q-place', { userId: 'bob', place: one('acme') }).kind).toBe('none')
    expect(findChatElicitation('q-place', { userId: 'ada', place: one('acme') }).kind).toBe('open')
  })

  test('stays unknown from another organisation once answered', async () => {
    await ask('q-closed', one('acme'))
    expect(closeChatElicitation('q-closed')).toBe(true)
    expect(findChatElicitation('q-closed', { userId: 'ada', place: one('globex') }).kind).toBe(
      'none'
    )
    expect(findChatElicitation('q-closed', { userId: 'ada', place: one('acme') }).kind).toBe(
      'closed'
    )
  })

  test('keeps its place when her role in the organisation changes', () => {
    expect(one('acme', 'owner')).toBe(one('acme', 'member'))
  })

  test('has one place in an app serving no organisations', () => {
    expect(askingPlaceOf(undefined)).toBe(askingPlaceOf(NEUTRAL_REACH))
  })
})
