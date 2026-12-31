/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  carriedProvisioned,
  decodeInvitationValue,
  encodeInvitationValue,
} from './invitation-queries'

describe('the invitation value: whether the invitation created the account', () => {
  test('a row that says it created the account reads true', () => {
    const value = encodeInvitationValue({ userId: 'lina', provisioned: true })
    expect(decodeInvitationValue(value)).toEqual({
      userId: 'lina',
      invitedBy: undefined,
      provisioned: true,
    })
  })

  test('a row that says the account existed before reads false', () => {
    const value = encodeInvitationValue({ userId: 'lina', invitedBy: 'ada', provisioned: false })
    expect(decodeInvitationValue(value)).toEqual({
      userId: 'lina',
      invitedBy: 'ada',
      provisioned: false,
    })
  })

  test('a row that does not say reads undefined, never false', () => {
    expect(decodeInvitationValue('lina').provisioned).toBeUndefined()
    expect(
      decodeInvitationValue(JSON.stringify({ userId: 'lina', invitedBy: 'ada' })).provisioned
    ).toBeUndefined()
    expect(
      decodeInvitationValue(JSON.stringify({ userId: 'lina', provisioned: 'yes' })).provisioned
    ).toBeUndefined()
  })

  test('every row an invitation writes now is the envelope, with the fact', () => {
    expect(JSON.parse(encodeInvitationValue({ userId: 'lina', provisioned: false }))).toEqual({
      userId: 'lina',
      provisioned: false,
    })
  })

  test('a row restored as an older one was read stays as it was: a bare id, no fact', () => {
    expect(encodeInvitationValue({ userId: 'lina' })).toBe('lina')
    expect(JSON.parse(encodeInvitationValue({ userId: 'lina', invitedBy: 'ada' }))).toEqual({
      userId: 'lina',
      invitedBy: 'ada',
    })
  })

  test('a value that is not the envelope is a bare user id', () => {
    expect(decodeInvitationValue('{not json')).toEqual({ userId: '{not json' })
    expect(decodeInvitationValue(JSON.stringify({ userId: '' }))).toEqual({
      userId: JSON.stringify({ userId: '' }),
    })
  })
})

describe('a re-invitation carries the fact of the rows it replaces', () => {
  test('one row saying the invitation created the account carries true', () => {
    expect(
      carriedProvisioned([
        { userId: 'lina', provisioned: false },
        { userId: 'lina', provisioned: true },
      ])
    ).toBe(true)
  })

  test('rows that all say the account existed before carry false', () => {
    expect(carriedProvisioned([{ userId: 'lina', provisioned: false }])).toBe(false)
  })

  test('a row that does not say keeps the fact unknown, never false', () => {
    expect(
      carriedProvisioned([{ userId: 'lina', provisioned: false }, { userId: 'lina' }])
    ).toBeUndefined()
  })
})
