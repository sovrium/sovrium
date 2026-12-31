/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { sweepPhoneCodes } from '@/infrastructure/database/phone-code-sweep'
import { phoneKeyedHash } from '../phone-keyed-hash'
import {
  consumePhoneCode,
  keepPendingCode,
  numberWindowRefusal,
  reserveSecondStepText,
  reserveSignInText,
} from './phone-code-store'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

const SECRET = 'unit-test-secret-of-forty-characters-long!!'
const hash = (purpose: Parameters<typeof phoneKeyedHash>[0], value: string) =>
  phoneKeyedHash(purpose, value, SECRET)

/** A migrated in-memory SQLite, as the store reads it. */
const store = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../drizzle/sqlite') })
  const database = { client: orm, dialect: dialectOf('sqlite') } as unknown as DatabaseService
  return { client, database }
}

const NUMBER = hash('number', '+33639985678')
const CLIENT = hash('client', '203.0.113.7')
const T0 = Date.UTC(2026, 10, 11, 14, 0, 0)

const keep = (database: DatabaseService, code: string, now = T0) =>
  keepPendingCode(database, {
    numberHash: NUMBER,
    codeHash: hash('code', `${NUMBER}:${code}`),
    clientHash: CLIENT,
    now,
    lifetimeMs: 5 * 60 * 1000,
  })

const given = (code: string, now = T0 + 1000) => ({
  numberHash: NUMBER,
  codeHash: hash('code', `${NUMBER}:${code}`),
  now,
})

describe('the store keeps hashes only', () => {
  test('no row holds the number or the code in clear', async () => {
    const { client, database } = store()
    await reserveSignInText(database, { numberHash: NUMBER, clientHash: CLIENT, now: T0, cap: 5 })
    await keep(database, '042917')
    const dump = JSON.stringify([
      client.query('SELECT * FROM auth_phone_code').all(),
      client.query('SELECT * FROM auth_phone_code_send').all(),
    ])
    expect(dump).not.toContain('639985678')
    expect(dump).not.toContain('042917')
  })
})

describe('consumePhoneCode', () => {
  test('a right code is consumed once; a second use is refused', async () => {
    const { database } = store()
    await keep(database, '042917')
    expect(await consumePhoneCode(database, given('042917'))).toBe(true)
    expect(await consumePhoneCode(database, given('042917'))).toBe(false)
  })

  test('three wrong codes kill it, and the right code is then refused', async () => {
    const { database } = store()
    await keep(database, '042917')
    for (const wrong of ['000001', '000002', '000003']) {
      expect(await consumePhoneCode(database, given(wrong))).toBe(false)
    }
    expect(await consumePhoneCode(database, given('042917'))).toBe(false)
  })

  test('an expired code is refused', async () => {
    const { database } = store()
    await keep(database, '042917')
    expect(await consumePhoneCode(database, given('042917', T0 + 5 * 60 * 1000))).toBe(false)
  })

  test('two confirmations at once: one winner', async () => {
    const { database } = store()
    await keep(database, '042917')
    const raced = await Promise.all([
      consumePhoneCode(database, given('042917')),
      consumePhoneCode(database, given('042917')),
    ])
    expect(raced.filter(Boolean)).toHaveLength(1)
  })
})

const reserve = (database: DatabaseService, now: number, cap?: number, client = CLIENT) =>
  reserveSignInText(database, { numberHash: NUMBER, clientHash: client, now, cap })

describe('reserveSignInText', () => {
  test('a pending code under a minute old holds the minute; a used one does not', async () => {
    const { database } = store()
    expect((await reserve(database, T0)).ok).toBe(true)
    await keep(database, '042917')
    expect(await reserve(database, T0 + 30_000)).toMatchObject({ ok: false, reason: 'limited' })
    expect(await consumePhoneCode(database, given('042917'))).toBe(true)
    expect((await reserve(database, T0 + 31_000)).ok).toBe(true)
  })

  test('three an hour per number and place; another place still may', async () => {
    const { database } = store()
    for (const minute of [0, 2, 4])
      expect((await reserve(database, T0 + minute * 60_000)).ok).toBe(true)
    expect((await reserve(database, T0 + 6 * 60_000)).ok).toBe(false)
    expect((await reserve(database, T0 + 6 * 60_000, undefined, hash('client', 'x'))).ok).toBe(true)
  })

  test('the instance ceiling counts the clock hour, and a refused text is not counted', async () => {
    const { database } = store()
    const other = (n: number) =>
      reserveSignInText(database, {
        numberHash: hash('number', `+3363998560${String(n)}`),
        clientHash: hash('client', `c${String(n)}`),
        now: T0 + n * 1000,
        cap: 2,
      })
    expect((await other(1)).ok).toBe(true)
    expect((await other(2)).ok).toBe(true)
    expect(await other(3)).toMatchObject({ ok: false, reason: 'capped', retryAfter: 3597 })
    expect(await other(4)).toMatchObject({ ok: false, reason: 'capped' })
  })
})

describe('reserveSecondStepText', () => {
  test('one a minute and five an hour per account', async () => {
    const { database } = store()
    const account = hash('account', 'sign-in:u1')
    expect((await reserveSecondStepText(database, account, T0)).ok).toBe(true)
    expect((await reserveSecondStepText(database, account, T0 + 10_000)).ok).toBe(false)
    for (const minute of [2, 4, 6, 8]) {
      expect((await reserveSecondStepText(database, account, T0 + minute * 60_000)).ok).toBe(true)
    }
    expect((await reserveSecondStepText(database, account, T0 + 10 * 60_000)).ok).toBe(false)
  })
})

describe('sweepPhoneCodes', () => {
  test('deletes dead and day-old codes and texts past the limits, keeps a live code', async () => {
    const { client, database } = store()
    await keep(database, '111111', T0 - 25 * 60 * 60 * 1000)
    await keep(database, '222222')
    await reserveSecondStepText(database, hash('account', 'old'), T0 - 3 * 60 * 60 * 1000)
    await sweepPhoneCodes(database, T0 + 1000)
    expect(client.query('SELECT count(*) AS n FROM auth_phone_code').get()).toEqual({ n: 1 })
    expect(client.query('SELECT count(*) AS n FROM auth_phone_code_send').get()).toEqual({ n: 0 })
  })
})

describe('numberWindowRefusal', () => {
  const MINUTE = 60 * 1000

  test('a fourth code in ten minutes is refused, codes ended by wrong tries included', async () => {
    const { database } = store()
    await keep(database, '111111', T0)
    await keep(database, '222222', T0 + MINUTE)
    await keep(database, '333333', T0 + 2 * MINUTE)
    // Three wrong tries end all three codes.
    for (const wrong of ['900001', '900002', '900003']) {
      expect(await consumePhoneCode(database, given(wrong, T0 + 3 * MINUTE))).toBe(false)
    }
    // A new request sweeps first: dead codes inside the window stay counted.
    await sweepPhoneCodes(database, T0 + 4 * MINUTE)
    await reserveSignInText(database, {
      numberHash: NUMBER,
      clientHash: hash('client', '198.51.100.24'),
      now: T0 + 4 * MINUTE,
      cap: undefined,
    })
    await keep(database, '444444', T0 + 4 * MINUTE)
    expect(await numberWindowRefusal(database, NUMBER, T0 + 4 * MINUTE)).toBe(6 * 60)
  })

  test('a code that signed someone in no longer counts, and one out of the window neither', async () => {
    const { database } = store()
    await keep(database, '111111', T0)
    await keep(database, '222222', T0 + MINUTE)
    await keep(database, '333333', T0 + 2 * MINUTE)
    expect(await consumePhoneCode(database, given('222222', T0 + 3 * MINUTE))).toBe(true)
    await keep(database, '444444', T0 + 3 * MINUTE)
    expect(await numberWindowRefusal(database, NUMBER, T0 + 3 * MINUTE)).toBeUndefined()
    await keep(database, '555555', T0 + 11 * MINUTE)
    expect(await numberWindowRefusal(database, NUMBER, T0 + 11 * MINUTE)).toBeUndefined()
  })
})
