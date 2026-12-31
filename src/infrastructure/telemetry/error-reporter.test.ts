/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sendEnvelope`'s delivery-failure branch.
 *
 * Everything here goes through INJECTED dependencies — never `mock.module()`,
 * which contaminates Bun's module cache for every other test file in the
 * process.
 *
 * The dedup map is module-scoped and per-process, exactly as it is in
 * production, so every test uses its own URL. Sharing one would make the
 * assertions depend on test ORDER rather than on behaviour.
 */

import { describe, expect, test } from 'bun:test'
import { TRIGGER_GUARD_SQLSTATE } from '@/domain/errors/declared-trigger-error'
import { reportedFor, sendEnvelope, type EnvelopeSendDeps } from './error-reporter'

const AUTH = 'Sentry sentry_version=7, sentry_client=sovrium/0.24.0, sentry_key=k'
const BODY = '{}\n'

interface Harness {
  /** WARN messages the reporter emitted. */
  readonly lines: string[]
  /** URLs actually POSTed to. */
  readonly requests: string[]
  /** How many times the injected clock was read — 0 unless a branch needed it. */
  readonly clockReads: () => number
  readonly deps: EnvelopeSendDeps
}

/** A stub collector answering a fixed response, with a controllable clock. */
const harness = (response: () => Response, clock = { now: 1_000_000 }): Harness => {
  const lines: string[] = []
  const requests: string[] = []
  const reads = { count: 0 }
  return {
    lines,
    requests,
    clockReads: () => reads.count,
    deps: {
      fetchImpl: async (url: RequestInfo | URL) => {
        requests.push(String(url))
        return response()
      },
      log: (message: string) => {
        lines.push(message)
      },
      now: () => {
        reads.count += 1
        return clock.now
      },
    },
  }
}

describe('sendEnvelope delivery-failure reporting', () => {
  test('warns on a 400, carrying the status, the URL, and the receiver body', async () => {
    // The 400 body is the receiver's own validation error, the single most
    // useful diagnostic there is. GlitchTip answers exactly this shape when a
    // payload key fails its schema.
    const url = 'https://c1.test/api/1/envelope/'
    const h = harness(
      () => new Response('{"detail":"unknown field: contexts.runtime"}', { status: 400 })
    )
    await sendEnvelope(url, BODY, AUTH, h.deps)

    expect(h.lines).toHaveLength(1)
    expect(h.lines[0]).toContain('400')
    expect(h.lines[0]).toContain(url)
    expect(h.lines[0]).toContain('unknown field: contexts.runtime')
  })

  test('suppresses an identical repeat inside the dedup window', async () => {
    // A collector refusing one envelope refuses all of them. An un-deduplicated
    // warning would out-shout the errors it exists to make visible.
    const url = 'https://c2.test/api/1/envelope/'
    const h = harness(() => new Response('bad request', { status: 400 }))
    await sendEnvelope(url, BODY, AUTH, h.deps)
    await sendEnvelope(url, BODY, AUTH, h.deps)

    expect(h.requests).toHaveLength(2)
    expect(h.lines).toHaveLength(1)
  })

  test('warns again once the dedup window has elapsed', async () => {
    const url = 'https://c3.test/api/1/envelope/'
    const clock = { now: 2_000_000 }
    const h = harness(() => new Response('gone', { status: 404 }), clock)
    await sendEnvelope(url, BODY, AUTH, h.deps)
    clock.now += 10 * 60_000
    await sendEnvelope(url, BODY, AUTH, h.deps)

    expect(h.lines).toHaveLength(2)
  })

  test('keys the dedup on (url, status), so a second failure mode still warns', async () => {
    const url = 'https://c4.test/api/1/envelope/'
    const unauthorized = harness(() => new Response('', { status: 401 }))
    const tooLarge = harness(() => new Response('', { status: 413 }))
    await sendEnvelope(url, BODY, AUTH, unauthorized.deps)
    await sendEnvelope(url, BODY, AUTH, tooLarge.deps)

    expect(unauthorized.lines).toHaveLength(1)
    expect(tooLarge.lines).toHaveLength(1)
  })

  test('stays silent on a 2xx and takes no timed branch at all', async () => {
    const h = harness(() => new Response('', { status: 202 }))
    await sendEnvelope('https://c5.test/api/1/envelope/', BODY, AUTH, h.deps)

    expect(h.lines).toHaveLength(0)
    // Neither the mute branch nor the warn branch ran — both read the clock.
    expect(h.clockReads()).toBe(0)
  })

  test('a 429 still mutes and does NOT warn — that is backpressure, not a defect', async () => {
    // 429 is backpressure, not a misconfiguration. Warning here would fire on
    // every rate-limited burst of a perfectly healthy deployment, which is how
    // an operator learns to skip the line that matters.
    const h = harness(() => new Response('', { status: 429, headers: { 'retry-after': '1' } }), {
      now: 4_000_000,
    })
    await sendEnvelope('https://c6.test/api/1/envelope/', BODY, AUTH, h.deps)

    expect(h.lines).toHaveLength(0)
    // The mute branch is the only path that reads the clock without logging:
    // one read, zero lines, is the 429 arm and nothing else.
    expect(h.clockReads()).toBe(1)
  })

  test('resolves rather than rejecting when the transport itself fails', async () => {
    const lines: string[] = []
    const deps: EnvelopeSendDeps = {
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED')
      },
      log: (message: string) => {
        lines.push(message)
      },
      now: () => 5_000_000,
    }
    await expect(
      sendEnvelope('https://c7.test/api/1/envelope/', BODY, AUTH, deps)
    ).resolves.toBeUndefined()
    // No response means nothing to classify: the transport error is the
    // reporter's own problem, not a statement about the operator's config.
    expect(lines).toHaveLength(0)
  })

  test('does not recurse into the reporter: the warning path only logs', async () => {
    // `reportException` would re-enter `sendEnvelope`, so a failed delivery must
    // never be reported AS an error. Exactly one POST in, exactly one line out.
    const url = 'https://c8.test/api/1/envelope/'
    const h = harness(() => new Response('nope', { status: 403 }))
    await sendEnvelope(url, BODY, AUTH, h.deps)

    expect(h.requests).toEqual([url])
    expect(h.lines).toHaveLength(1)
  })
})

/** A write's failure as a repository raises it: a wrapper over drizzle's over the driver's. */
const failedWrite = (driver: Record<string, unknown>): Error => {
  const query = 'update "parcels" set "deleted_at" = $1 where "id" = $2'
  const drizzle = Object.assign(new Error(`Failed query: ${query}`), {
    query,
    params: ['2026-11-16', 7],
    cause: Object.assign(new Error(String(driver['message'])), {
      name: 'PostgresError',
      code: 'ERR_POSTGRES_SERVER_ERROR',
      ...driver,
    }),
  })
  return new Error('Failed to delete records', { cause: drizzle })
}

const TRIGGER_CONTEXT = 'PL/pgSQL function sovrium_trg_bbbbbbbbbbbb.parcel_road() line 14 at RAISE'

/** What is reported for `error`, which must be a new error and not `error` itself. */
const bounded = (error: unknown): Error => {
  const reported = reportedFor(error)
  expect(reported).toBeInstanceOf(Error)
  expect(reported).not.toBe(error)
  return reported as Error
}

describe('reportedFor', () => {
  test("a trigger's raised sentence is reported as the trigger and the code, with no cause", () => {
    const reported = bounded(
      failedWrite({
        errno: 'P0001',
        message: 'The fragile parcel P-FRAGILE-4410 stays on its shelf',
        where: TRIGGER_CONTEXT,
      })
    )
    expect(reported.message).toBe(
      'The database trigger running "parcel_road" of "parcels" refused the write (P0001).'
    )
    expect(reported.cause).toBeUndefined()
    expect(String(reported.stack)).not.toContain('P-FRAGILE-4410')
  })

  test("a trigger's failure quoting a value is reported as the trigger and the code, with no cause", () => {
    const reported = bounded(
      failedWrite({
        errno: '22P02',
        message: 'invalid input syntax for type integer: "P-HEAVY-7781"',
        where: TRIGGER_CONTEXT,
      })
    )
    expect(reported.message).toBe(
      'The database trigger running "parcel_road" of "parcels" failed (22P02).'
    )
    expect(reported.cause).toBeUndefined()
    expect(String(reported.stack)).not.toContain('P-HEAVY-7781')
    expect(String(reported.stack)).not.toContain('invalid input')
  })

  test("the guard's refusal is reported as the guard's sentence, with no cause", () => {
    const reported = bounded(
      failedWrite({ errno: TRIGGER_GUARD_SQLSTATE, message: 'what the error said' })
    )
    expect(reported.message).toBe(
      'A database trigger of "parcels" kept something past the write (a session setting, a temporary table, a large object or an advisory lock): the write was refused and nothing was stored.'
    )
    expect(reported.cause).toBeUndefined()
  })

  test('an unrelated error is reported as it is', () => {
    const fault = failedWrite({ errno: '08006', message: 'connection failure' })
    expect(reportedFor(fault)).toBe(fault)
    expect(reportedFor('a string')).toBe('a string')
    expect(reportedFor(undefined)).toBeUndefined()
  })
})
