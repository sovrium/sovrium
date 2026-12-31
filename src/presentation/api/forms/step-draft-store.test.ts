/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withoutPasswordAnswers } from '@/domain/models/app/forms/form-password-answer-service'
import {
  DRAFT_LIFETIME_MS,
  DRAFT_TOKEN_LIFETIME_MS,
  MAX_DRAFT_SESSIONS,
  MAX_DRAFT_TOKENS,
  consumeDraftToken,
  draftTokenFor,
  generateDraftSessionId,
  mergeDraft,
  readDraft,
  sessionOfDraftToken,
} from './step-draft-store'

describe('step draft tokens', () => {
  test('a token is 256 random bits, distinct from the session id, and stable per draft', () => {
    const session = generateDraftSessionId()
    const token = draftTokenFor(session, 'tasting-survey')
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(token).not.toContain(session)
    expect(draftTokenFor(session, 'tasting-survey')).toBe(token)
    expect(draftTokenFor(generateDraftSessionId(), 'tasting-survey')).not.toBe(token)
  })

  test('a token opens its own form only', () => {
    const session = generateDraftSessionId()
    const token = draftTokenFor(session, 'tasting-survey')
    expect(sessionOfDraftToken(token, 'tasting-survey')).toBe(session)
    expect(sessionOfDraftToken(token, 'bread-vote')).toBeUndefined()
    expect(sessionOfDraftToken('not-a-token', 'tasting-survey')).toBeUndefined()
    expect(sessionOfDraftToken(undefined, 'tasting-survey')).toBeUndefined()
  })

  test('a token stops opening its draft once its lifetime has passed', () => {
    const session = generateDraftSessionId()
    const minted = 1_800_000_000_000
    const token = draftTokenFor(session, 'tasting-survey', minted)
    expect(sessionOfDraftToken(token, 'tasting-survey', minted + DRAFT_TOKEN_LIFETIME_MS - 1)).toBe(
      session
    )
    expect(
      sessionOfDraftToken(token, 'tasting-survey', minted + DRAFT_TOKEN_LIFETIME_MS)
    ).toBeUndefined()
  })

  test('an accepted submission consumes the token and clears the form draft it opened', () => {
    const session = generateDraftSessionId()
    mergeDraft(session, 'tasting-survey', { email: 'anne.morel@client.example' })
    mergeDraft(session, 'bread-vote', { email: 'anne.morel@client.example' })
    const token = draftTokenFor(session, 'tasting-survey')
    consumeDraftToken(token, 'tasting-survey')
    expect(sessionOfDraftToken(token, 'tasting-survey')).toBeUndefined()
    expect(readDraft(session, 'tasting-survey')).toEqual({})
    expect(readDraft(session, 'bread-vote')).toEqual({ email: 'anne.morel@client.example' })
    expect(draftTokenFor(session, 'tasting-survey')).not.toBe(token)
  })
})

describe('step draft store bounds', () => {
  test('a draft left untouched past its lifetime is forgotten', () => {
    const session = generateDraftSessionId()
    const written = Date.now()
    mergeDraft(session, 'tasting-survey', { email: 'anne.morel@client.example' }, written)
    expect(readDraft(session, 'tasting-survey', written + DRAFT_LIFETIME_MS - 1)).toEqual({
      email: 'anne.morel@client.example',
    })
    expect(readDraft(session, 'tasting-survey', written + DRAFT_LIFETIME_MS)).toEqual({})
  })

  test('a flood of fresh drafts evicts the oldest instead of growing without end', () => {
    const first = generateDraftSessionId()
    mergeDraft(first, 'tasting-survey', { email: 'anne.morel@client.example' })
    Array.from({ length: MAX_DRAFT_SESSIONS }, () =>
      mergeDraft(generateDraftSessionId(), 'tasting-survey', { email: 'x@client.example' })
    )
    expect(readDraft(first, 'tasting-survey')).toEqual({})
  })

  test('a flood of fresh tokens evicts the oldest instead of growing without end', () => {
    const first = draftTokenFor(generateDraftSessionId(), 'tasting-survey')
    Array.from({ length: MAX_DRAFT_TOKENS }, () =>
      draftTokenFor(generateDraftSessionId(), 'tasting-survey')
    )
    expect(sessionOfDraftToken(first, 'tasting-survey')).toBeUndefined()
  })
})

describe('step drafts expire on read', () => {
  test('a draft 31 minutes old is gone after a read of another session', () => {
    const old = generateDraftSessionId()
    const start = Date.now()
    mergeDraft(old, 'tasting-survey', { name: 'Amara' }, start)
    const now = start + 31 * 60 * 1000
    expect(readDraft(generateDraftSessionId(), 'tasting-survey', now)).toEqual({})
    // The read of another session swept it: it is gone even at its own old clock.
    expect(readDraft(old, 'tasting-survey', start)).toEqual({})
  })
})

describe('a step draft keeps no password', () => {
  test('a step body holding a password answer is kept without it', () => {
    const session = generateDraftSessionId()
    const form = {
      fields: [{ kind: 'standalone', name: 'portal_pin', inputType: 'password' }],
      submitTo: {},
    }
    const typed = ['Croissant', String(Date.now())].join('-')
    mergeDraft(
      session,
      'join-the-club',
      withoutPasswordAnswers(form, { email: 'ines@example.org', portal_pin: typed })
    )
    expect(readDraft(session, 'join-the-club')).toEqual({ email: 'ines@example.org' })
  })
})
