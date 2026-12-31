/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The store of texted codes (`auth.phone_code`) and of the texts sent
 * (`auth.phone_code_send`), behind the phone sign-in and the texted second
 * factor (`plugins/phone-number.ts`).
 *
 *  - Nothing is stored in clear: a number, a code, a client address and an
 *    account id are kept as KEYED hashes (HMAC over SHA256 under the instance's auth
 *    secret, one purpose label each), so a copy of the database tells nothing.
 *  - A text is RESERVED before it is sent: its row is written, then the counts
 *    are read with it included; a request past a budget deletes its own row and
 *    is refused. Two requests at once both count each other and are both
 *    refused rather than both passing.
 *  - A code is CONSUMED by compare-and-set on its tries: a wrong code spends a
 *    try (`attempts = n` → `n + 1`), a right one marks the row used
 *    (`attempts = n` → spent) and only the request whose update matched wins.
 *    The row is then deleted. Every refusal reads alike to the caller.
 *  - A number holds at most three codes made in the last ten minutes that
 *    signed nobody in, wherever they were asked from: a code ended by wrong
 *    tries or by its expiry still counts until ten minutes after it was made,
 *    so a dead row is kept that long (a used one is deleted at once).
 *  - Dead rows go lazily once out of that window: a number's own when it asks
 *    again, and every dead or day-old row at each request for a code and in
 *    the daily sweep (`database/phone-code-sweep.ts`).
 */

import { randomUUID, timingSafeEqual } from 'node:crypto'
import { sql } from 'drizzle-orm'
import {
  CODE_TRIES,
  hourStartOf,
  NUMBER_CODE_WINDOW_MS,
  numberWindowRetryAfter,
  PHONE_CODE_LIMITS,
  phoneCodeLimitRefusal,
  secondsToNextHour,
} from '@/domain/models/app/auth/phone-sign-in-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** The tries mark of a used code: past every try, so no later compare matches. */
const USED = 1000

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS

/** What a reservation answered. */
export type Reservation =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly reason: 'limited' | 'capped'; readonly retryAfter: number }

/** A row count read off either dialect. */
const countOf = (rows: readonly Record<string, unknown>[]): number => Number(rows[0]?.['n'] ?? 0)

const run = async (
  { client, dialect }: DatabaseService,
  query: ReturnType<typeof sql>
): Promise<readonly Record<string, unknown>[]> =>
  (await executeRawOn(dialect.kind, client, query)) as readonly Record<string, unknown>[]

const tables = ({ dialect }: DatabaseService) => ({
  codes: dialect.sql.authTableRef('phone_code'),
  sends: dialect.sql.authTableRef('phone_code_send'),
})

/** Delete a reservation that was refused, or whose code the number may not hold. */
export const releaseReservation = async (database: DatabaseService, id: string): Promise<void> => {
  await run(database, sql`DELETE FROM ${tables(database).sends} WHERE id = ${id}`)
}

/** The sign-in texts asked for a number and from a place, counted with the one just reserved. */
const signInCounts = async (
  database: DatabaseService,
  input: { readonly numberHash: string; readonly clientHash: string; readonly now: number }
) => {
  const { codes, sends } = tables(database)
  const { numberHash, clientHash, now } = input
  const hourAgo = now - HOUR_MS
  const [pending, pair, client] = await Promise.all([
    run(
      database,
      sql`SELECT count(*) AS n FROM ${codes} WHERE number_hash = ${numberHash}
          AND client_hash = ${clientHash} AND created_at > ${now - MINUTE_MS}
          AND expires_at > ${now} AND attempts < ${CODE_TRIES}`
    ),
    run(
      database,
      sql`SELECT count(*) AS n FROM ${sends} WHERE kind = ${'sign-in'}
          AND subject_hash = ${numberHash} AND client_hash = ${clientHash} AND created_at > ${hourAgo}`
    ),
    run(
      database,
      sql`SELECT count(*) AS n FROM ${sends} WHERE kind = ${'sign-in'}
          AND client_hash = ${clientHash} AND created_at > ${hourAgo}`
    ),
  ])
  return {
    pendingWithinMinute: countOf(pending) > 0,
    numberAndClientLastHour: countOf(pair),
    clientLastHour: countOf(client),
  }
}

/** Whether the instance's sign-in texts of this clock hour pass `cap`, the one just reserved included. */
const pastInstanceCap = async (
  database: DatabaseService,
  now: number,
  cap: number
): Promise<boolean> =>
  countOf(
    await run(
      database,
      sql`SELECT count(*) AS n FROM ${tables(database).sends} WHERE kind = ${'sign-in'}
          AND created_at >= ${hourStartOf(now)}`
    )
  ) > cap

/**
 * Reserve a sign-in text to `numberHash` asked from `clientHash`: refused when
 * a code this address asked for this number is pending and under a minute
 * old, past three an hour per number and address, past ten an hour per
 * address, or past the instance's hourly ceiling (`cap`, when set).
 */
export const reserveSignInText = async (
  database: DatabaseService,
  input: {
    readonly numberHash: string
    readonly clientHash: string
    readonly now: number
    readonly cap: number | undefined
  }
): Promise<Reservation> => {
  const { codes, sends } = tables(database)
  const { numberHash, clientHash, now } = input
  // A number's dead codes go once out of the per-number window; a dead code
  // holds no minute either way (the minute reads live codes only).
  await run(
    database,
    sql`DELETE FROM ${codes} WHERE number_hash = ${numberHash}
        AND (expires_at <= ${now} OR attempts >= ${CODE_TRIES})
        AND created_at <= ${now - NUMBER_CODE_WINDOW_MS}`
  )
  const id = randomUUID()
  await run(
    database,
    sql`INSERT INTO ${sends} (id, kind, subject_hash, client_hash, created_at)
        VALUES (${id}, ${'sign-in'}, ${numberHash}, ${clientHash}, ${now})`
  )
  if (phoneCodeLimitRefusal(await signInCounts(database, input)) !== undefined) {
    await releaseReservation(database, id)
    return { ok: false, reason: 'limited', retryAfter: 60 }
  }
  if (input.cap === undefined || !(await pastInstanceCap(database, now, input.cap))) {
    return { ok: true, id }
  }
  await releaseReservation(database, id)
  return { ok: false, reason: 'capped', retryAfter: secondsToNextHour(now) }
}

/**
 * Reserve a second-step text to the account `accountHash`: one a minute and
 * five an hour per account, never against the instance ceiling.
 */
export const reserveSecondStepText = async (
  database: DatabaseService,
  accountHash: string,
  now: number
): Promise<Reservation> => {
  const { sends } = tables(database)
  const id = randomUUID()
  await run(
    database,
    sql`INSERT INTO ${sends} (id, kind, subject_hash, client_hash, created_at)
        VALUES (${id}, ${'second-step'}, ${accountHash}, ${null}, ${now})`
  )
  const [minute, hour] = await Promise.all([
    run(
      database,
      sql`SELECT count(*) AS n FROM ${sends} WHERE kind = ${'second-step'}
          AND subject_hash = ${accountHash} AND created_at > ${now - MINUTE_MS}`
    ),
    run(
      database,
      sql`SELECT count(*) AS n FROM ${sends} WHERE kind = ${'second-step'}
          AND subject_hash = ${accountHash} AND created_at > ${now - HOUR_MS}`
    ),
  ])
  if (countOf(minute) <= 1 && countOf(hour) <= PHONE_CODE_LIMITS.accountSecondStepPerHour) {
    return { ok: true, id }
  }
  await releaseReservation(database, id)
  return { ok: false, reason: 'limited', retryAfter: 60 }
}

/** Keep a pending code: the hashes of its number, its code and the address that asked. */
export const keepPendingCode = async (
  database: DatabaseService,
  input: {
    readonly numberHash: string
    readonly codeHash: string
    readonly clientHash: string
    readonly now: number
    readonly lifetimeMs: number
  }
): Promise<string> => {
  const id = randomUUID()
  await run(
    database,
    sql`INSERT INTO ${tables(database).codes}
          (id, number_hash, code_hash, client_hash, attempts, created_at, expires_at)
        VALUES (${id}, ${input.numberHash}, ${input.codeHash}, ${input.clientHash}, ${0},
          ${input.now}, ${input.now + input.lifetimeMs})`
  )
  return id
}

/**
 * Whether the number may hold the code just kept for it: `undefined` when it
 * holds at most three made in the last ten minutes that signed nobody in (that
 * one included), else the seconds until the oldest of them leaves the window.
 * Read after the code is kept, so two requests at once count each other.
 */
export const numberWindowRefusal = async (
  database: DatabaseService,
  numberHash: string,
  now: number
): Promise<number | undefined> => {
  const rows = await run(
    database,
    sql`SELECT created_at FROM ${tables(database).codes} WHERE number_hash = ${numberHash}
        AND created_at > ${now - NUMBER_CODE_WINDOW_MS} AND attempts < ${USED}`
  )
  return numberWindowRetryAfter(
    rows.map((row) => Number(row['created_at'])),
    now
  )
}

/** Delete one pending code (a text the gateway did not take). */
export const dropPendingCode = async (database: DatabaseService, id: string): Promise<void> => {
  await run(database, sql`DELETE FROM ${tables(database).codes} WHERE id = ${id}`)
}

/** Whether two hashes are equal, in constant time. */
const sameHash = (left: string, right: string): boolean => {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** One live code row, as the consumption reads it. */
interface LiveCode {
  readonly id: string
  readonly codeHash: string
  readonly attempts: number
}

/**
 * Consume the code `codeHash` given for `numberHash`: `true` only for the one
 * request whose compare-and-set marked a live, matching row used. Every live
 * code of the number that does not match spends a try. Whatever the reason a
 * code is refused, the answer is `false`.
 */
export const consumePhoneCode = async (
  database: DatabaseService,
  input: { readonly numberHash: string; readonly codeHash: string; readonly now: number }
): Promise<boolean> => {
  const { codes } = tables(database)
  const rows = await run(
    database,
    sql`SELECT id, code_hash, attempts FROM ${codes} WHERE number_hash = ${input.numberHash}
        AND expires_at > ${input.now} AND attempts < ${CODE_TRIES}`
  )
  const live: readonly LiveCode[] = rows.map((row) => ({
    id: String(row['id']),
    codeHash: String(row['code_hash']),
    attempts: Number(row['attempts']),
  }))
  const matching = live.find((row) => sameHash(row.codeHash, input.codeHash))
  if (matching === undefined) {
    await Promise.all(
      live.map((row) =>
        run(
          database,
          sql`UPDATE ${codes} SET attempts = ${row.attempts + 1}
              WHERE id = ${row.id} AND attempts = ${row.attempts}`
        )
      )
    )
    return false
  }
  const claimed = await run(
    database,
    sql`UPDATE ${codes} SET attempts = ${USED}
        WHERE id = ${matching.id} AND attempts = ${matching.attempts} AND expires_at > ${input.now}
        RETURNING id`
  )
  if (claimed.length === 0) return false
  await run(database, sql`DELETE FROM ${codes} WHERE id = ${matching.id}`)
  return true
}
