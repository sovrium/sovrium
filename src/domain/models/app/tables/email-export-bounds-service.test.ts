/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  capCharacters,
  distinctRecipients,
  overlongAddress,
  reserveEmailExport,
  type ReservationCounts,
} from './email-export-bounds-service'

const MINUTE = 60_000
const T0 = 1_800_000_000_000

/** Reserve `sends` in order from empty counts; the last verdict and the counts. */
const run = (
  sends: readonly {
    readonly account: string
    readonly to: readonly string[]
    readonly at?: number
  }[]
) =>
  sends.reduce<{
    readonly counts: ReservationCounts
    readonly verdicts: readonly boolean[]
    readonly retry: number | undefined
  }>(
    (acc, send) => {
      const [verdict, counts] = reserveEmailExport(acc.counts, {
        accountId: send.account,
        recipientDigests: send.to,
        nowMs: send.at ?? T0,
      })
      return {
        counts,
        verdicts: [...acc.verdicts, verdict.reserved],
        retry: verdict.reserved ? undefined : verdict.retryAfterSeconds,
      }
    },
    { counts: new Map(), verdicts: [], retry: undefined }
  )

const addresses = (prefix: string, count: number): readonly string[] =>
  Array.from({ length: count }, (_, n) => `${prefix}${String(n)}`)

describe('reserveEmailExport', () => {
  test('admits fifty addresses an account sends in an hour and refuses the fifty-first', () => {
    const sends = Array.from({ length: 5 }, (_, n) => ({
      account: 'nora',
      to: addresses(`s${String(n)}-`, 10),
    }))
    const { verdicts, retry } = run([...sends, { account: 'nora', to: ['one-more'] }])
    expect(verdicts).toEqual([true, true, true, true, true, false])
    expect(retry).toBeGreaterThan(0)
  })

  test('refuses a send past two hundred addresses across every account of the instance', () => {
    const sends = Array.from({ length: 20 }, (_, n) => ({
      account: `sender${String(n % 4)}`,
      to: addresses(`m${String(n)}-`, 10),
    }))
    const { verdicts } = run([...sends, { account: 'sender4', to: ['fresh'] }])
    expect(verdicts.slice(0, 20).every(Boolean)).toBe(true)
    expect(verdicts.at(-1)).toBe(false)
  })

  test('refuses a fourth mail to one recipient within the hour, whoever sends it', () => {
    const { verdicts } = run([
      { account: 'nora', to: ['venue'] },
      { account: 'nora', to: ['venue'] },
      { account: 'paul', to: ['venue'] },
      { account: 'paul', to: ['venue'] },
      { account: 'paul', to: ['caterer'] },
    ])
    expect(verdicts).toEqual([true, true, true, false, true])
  })

  test('reserves all three counters or none: a refused send counts nothing', () => {
    const { counts } = run([
      { account: 'nora', to: ['venue'] },
      { account: 'nora', to: ['venue'] },
      { account: 'nora', to: ['venue'] },
      { account: 'nora', to: ['venue', 'caterer'] },
    ])
    expect(counts.get('account:nora')).toEqual([[Math.floor(T0 / MINUTE), 3]])
    expect(counts.has('recipient:caterer')).toBe(false)
  })

  test('frees the room an hour after it was reserved, and forgets keys with nothing left', () => {
    const full = Array.from({ length: 5 }, (_, n) => ({
      account: 'nora',
      to: addresses(`s${String(n)}-`, 10),
    }))
    const later = T0 + 62 * MINUTE
    const { verdicts, counts } = run([...full, { account: 'nora', to: ['again'], at: later }])
    expect(verdicts.at(-1)).toBe(true)
    expect([...counts.keys()].toSorted()).toEqual(['account:nora', 'instance', 'recipient:again'])
  })

  test('tells how long until the hour frees enough room', () => {
    const full = Array.from({ length: 5 }, (_, n) => ({
      account: 'nora',
      to: addresses(`s${String(n)}-`, 10),
    }))
    const { retry } = run([...full, { account: 'nora', to: ['x'], at: T0 + 30 * MINUTE }])
    expect(retry).toBeGreaterThan(30 * 60)
    expect(retry).toBeLessThanOrEqual(32 * 60)
  })
})

describe('distinctRecipients', () => {
  test('counts an address written twice, in two cases, once, as it was first written', () => {
    expect(
      distinctRecipients(['Caterer@Example.org', 'caterer@example.org', 'b@x-org.example'])
    ).toEqual(['Caterer@Example.org', 'b@x-org.example'])
    expect(distinctRecipients([' b@x-org.example', 'a@x-org.example', 'B@X-ORG.example '])).toEqual(
      ['b@x-org.example', 'a@x-org.example']
    )
  })
})

describe('overlongAddress', () => {
  test('names an address past 254 characters and admits one of 254', () => {
    const at254 = `${'a'.repeat(242)}@example.org`
    expect(at254).toHaveLength(254)
    expect(overlongAddress([at254])).toBeUndefined()
    expect(overlongAddress([`a${at254}`])).toBe(`a${at254}`)
  })
})

describe('capCharacters', () => {
  test('cuts to the limit without splitting a character made of two code units', () => {
    expect(capCharacters('Zoé'.repeat(50), 100)).toHaveLength(100)
    expect(capCharacters('🙂🙂🙂', 2)).toBe('🙂🙂')
  })
})
