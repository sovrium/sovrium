/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Answer a request once per idempotency key: a form submission
 * (`POST /api/forms/:name/submissions`) and a page's automation press
 * (`POST /api/automations/:name/form-action`).
 *
 * A request may carry a key — the `Idempotency-Key` header, which wins, or the
 * `_idempotency` field a native form post can carry. Within a fixed window a
 * request with a key already answered with a success, the same caller and the
 * same body does nothing and receives the first answer again, marked
 * `Idempotency-Replayed: true`; one arriving while the first is still being
 * processed waits for it. The same key with another body is refused with 422
 * `IDEMPOTENCY_MISMATCH`. Only a success holds a key: a refused request frees
 * it. A request with no key is processed as an ordinary write.
 *
 * The store is in memory, per process, bounded: expired entries are evicted on
 * each write, and at most {@link IDEMPOTENCY_MAX_KEYS} keys and
 * {@link IDEMPOTENCY_MAX_BYTES} of answers are held, the oldest dropped first;
 * an answer larger than {@link IDEMPOTENCY_MAX_ANSWER_BYTES} holds no key. A
 * request still in flight after the window no longer holds its key either, so
 * a run that never ends cannot keep every retry waiting. A restart forgets every key, and a multi-process
 * deployment deduplicates per process — the caveat the webhook deduplication
 * (`automations/webhook-dedup.ts`) carries too. Each key is scoped to its
 * route, its form or automation and its caller ({@link callerScope}: the
 * signed-in user, else the anonymous visitor's browser), and to the organisation
 * she works in where the app serves several: sent again from another, it is a
 * request of its own. So one caller's key never answers another's request; the
 * one exception is a duplicate fired while the first is still running from a
 * browser that had no id yet, which shares the first's answer (see
 * {@link IdempotencyStore.admit}). Keys are never logged.
 */

import { Effect } from 'effect'
import { ApiErrorCode } from '@/domain/models/api/error'
import { errorBody } from './auth-helpers'
import { FORM_FLASH_COOKIE } from './form-flash'
import {
  callerScope,
  organizationScope,
  withVisitorCookie,
  type KeyedApp,
} from './idempotency-caller'
import {
  fingerprintOf,
  IDEMPOTENCY_FIELD,
  readIdempotencyKey,
  withoutIdempotencyField,
} from './idempotency-key'
import type { Context } from 'hono'

/** How long a success holds its key. Fixed: no setting. */
export const IDEMPOTENCY_WINDOW_MS = 5 * 60 * 1000

/** The most keys one process holds; the oldest is dropped first. */
export const IDEMPOTENCY_MAX_KEYS = 10_000

/** The most answer bytes one process holds; the oldest is dropped first. */
export const IDEMPOTENCY_MAX_BYTES = 16 * 1024 * 1024

/** An answer larger than this holds no key: a repeat of it is processed again. */
export const IDEMPOTENCY_MAX_ANSWER_BYTES = 64 * 1024

/** A success as it was answered, kept to be answered again. */
export interface ReplayableAnswer {
  readonly status: number
  readonly headers: ReadonlyArray<readonly [string, string]>
  readonly body: ArrayBuffer
}

interface SettledEntry {
  readonly kind: 'settled'
  readonly fingerprint: string
  readonly answer: ReplayableAnswer
  readonly at: number
}

interface InFlightEntry {
  readonly kind: 'in-flight'
  readonly fingerprint: string
  readonly done: Promise<ReplayableAnswer | undefined>
  readonly at: number
}

/** What the store says to do with a keyed request. */
export type IdempotencyAdmission =
  | {
      readonly kind: 'proceed'
      /** Hold the key with the success it was answered with, or free it (`undefined`). */
      readonly settle: (answer: ReplayableAnswer | undefined) => void
    }
  | { readonly kind: 'replay'; readonly answer: ReplayableAnswer }
  | { readonly kind: 'mismatch' }
  | { readonly kind: 'wait'; readonly done: Promise<ReplayableAnswer | undefined> }

export interface IdempotencyStore {
  /**
   * What to do with a request under `storeKey`. A request from a browser that
   * had no id yet also names a `joinKey` (its address): it joins a duplicate
   * from such a browser still in flight there, and while it runs one may join
   * it — the fired-twice retry of a client that keeps no cookie. Once settled,
   * its answer is held under `storeKey` alone.
   */
  readonly admit: (storeKey: string, fingerprint: string, joinKey?: string) => IdempotencyAdmission
  /** How many keys are held, settled or in flight. */
  readonly size: () => number
}

type Entry = SettledEntry | InFlightEntry

interface StoreLimits {
  readonly now: () => number
  readonly windowMs: number
  readonly maxKeys: number
  readonly maxBytes: number
}

/** The held entries, with the answer bytes they hold counted. */
function makeEntries(limits: StoreLimits) {
  const entries = new Map<string, Entry>()
  const held = { bytes: 0 }
  const bytesOf = (entry: Entry): number =>
    entry.kind === 'settled' ? entry.answer.body.byteLength : 0
  const drop = (key: string): void => {
    const entry = entries.get(key)
    if (entry === undefined) return
    held.bytes -= bytesOf(entry)
    entries.delete(key)
  }
  // An entry, settled or in flight, holds its key for the window and no longer.
  const expired = (entry: Entry, at: number): boolean => at - entry.at >= limits.windowMs
  return {
    get: (key: string): Entry | undefined => entries.get(key),
    size: (): number => entries.size,
    expired,
    drop,
    // Expired entries go on every write, then the oldest until there is room.
    set: (key: string, entry: Entry): void => {
      const at = limits.now()
      for (const [heldKey, heldEntry] of entries) if (expired(heldEntry, at)) drop(heldKey)
      const incoming = bytesOf(entry)
      while (entries.size >= limits.maxKeys || held.bytes + incoming > limits.maxBytes) {
        const oldest = entries.keys().next()
        if (oldest.done === true) break
        drop(oldest.value)
      }
      entries.set(key, entry)
      held.bytes += incoming
    },
  }
}

type Entries = ReturnType<typeof makeEntries>

/** The in-flight entry of an admitted request, under its key and its join key while it runs. */
const proceedWith =
  (entries: Entries, now: () => number) =>
  (storeKey: string, fingerprint: string, joinKey: string | undefined): IdempotencyAdmission => {
    let resolve!: (answer: ReplayableAnswer | undefined) => void
    const done = new Promise<ReplayableAnswer | undefined>((settleWith) => {
      resolve = settleWith
    })
    const inFlight: InFlightEntry = { kind: 'in-flight', fingerprint, done, at: now() }
    entries.set(storeKey, inFlight)
    if (joinKey !== undefined) entries.set(joinKey, inFlight)
    // Only this request's own entry: one evicted or expired while in flight
    // may since have been replaced by a newer request under the same key.
    const ownAt = (key: string | undefined): boolean => {
      const held = key === undefined ? undefined : entries.get(key)
      return held?.kind === 'in-flight' && held.done === done
    }
    return {
      kind: 'proceed',
      settle: (answer) => {
        if (joinKey !== undefined && ownAt(joinKey)) entries.drop(joinKey)
        if (ownAt(storeKey)) {
          entries.drop(storeKey)
          if (answer !== undefined) {
            entries.set(storeKey, { kind: 'settled', fingerprint, answer, at: now() })
          }
        }
        resolve(answer)
      },
    }
  }

/** A store reading the time from `now`, so a test can move it. */
export function makeIdempotencyStore(options: {
  readonly now: () => number
  readonly windowMs?: number
  readonly maxKeys?: number
  readonly maxBytes?: number
}): IdempotencyStore {
  const { now } = options
  const entries = makeEntries({
    now,
    windowMs: options.windowMs ?? IDEMPOTENCY_WINDOW_MS,
    maxKeys: options.maxKeys ?? IDEMPOTENCY_MAX_KEYS,
    maxBytes: options.maxBytes ?? IDEMPOTENCY_MAX_BYTES,
  })
  const proceed = proceedWith(entries, now)
  return {
    size: entries.size,
    admit: (storeKey, fingerprint, joinKey) => {
      const joinable = joinKey === undefined ? undefined : entries.get(joinKey)
      if (
        joinable?.kind === 'in-flight' &&
        joinable.fingerprint === fingerprint &&
        !entries.expired(joinable, now())
      ) {
        return { kind: 'wait', done: joinable.done }
      }
      const entry = entries.get(storeKey)
      if (entry === undefined || entries.expired(entry, now()))
        return proceed(storeKey, fingerprint, joinKey)
      if (entry.fingerprint !== fingerprint) return { kind: 'mismatch' }
      return entry.kind === 'settled'
        ? { kind: 'replay', answer: entry.answer }
        : { kind: 'wait', done: entry.done }
    },
  }
}

/** The process's store. */
const PROCESS_STORE = makeIdempotencyStore({ now: () => Date.now() })

/** A 2xx, or the 303 a native form post is sent on with, holds its key. */
const holdsKey = (status: number): boolean => (status >= 200 && status < 300) || status === 303

async function capture(response: Response): Promise<ReplayableAnswer> {
  return {
    status: response.status,
    headers: [...response.headers.entries()],
    body: await response.arrayBuffer(),
  }
}

/**
 * A cookie a replay carries again: only the one-shot success notice a native
 * form post is sent on with (`form-flash.ts`), which names no caller. Every
 * other cookie was the first request's.
 */
const replaysCookie = ([name, value]: readonly [string, string]): boolean =>
  name !== 'set-cookie' || value.startsWith(`${FORM_FLASH_COOKIE}=`)

/** The first answer again — its cookies left out but the success notice. */
function replayed(answer: ReplayableAnswer): Response {
  const headers = new Headers(
    answer.headers.filter(replaysCookie).map(([name, value]): [string, string] => [name, value])
  )
  headers.set('Idempotency-Replayed', 'true')
  return new Response(answer.body.slice(0), { status: answer.status, headers })
}

/** Run `run` holding the admitted key: the key is freed however it ends, held only by an answer kept. */
const runHoldingKey = <E, R>(
  settle: (answer: ReplayableAnswer | undefined) => void,
  run: () => Effect.Effect<Response, E, R>
): Effect.Effect<Response, E, R> =>
  Effect.suspend(() => {
    // Assigned once the answer is known; read when the run ends, so the key is freed even on a failure.
    let held: ReplayableAnswer | undefined
    const keep = (response: Response): Effect.Effect<Response> =>
      Effect.map(
        // effect-promise: total -- the body is the route's own response, and a defect frees the key below.
        Effect.promise(() => capture(response)),
        (answer) => {
          if (answer.body.byteLength <= IDEMPOTENCY_MAX_ANSWER_BYTES) held = answer
          return new Response(answer.body.slice(0), {
            status: answer.status,
            headers: response.headers,
          })
        }
      )
    return Effect.filterOrElse(run(), (response) => !holdsKey(response.status), keep).pipe(
      Effect.ensuring(Effect.sync(() => settle(held)))
    )
  })

/** One request through the store: replayed, refused, waited for, or run. */
const admitAndRun = <E, R>(
  c: Context,
  store: IdempotencyStore,
  keyed: {
    readonly storeKey: string
    readonly fingerprint: string
    readonly joinKey: string | undefined
  },
  run: () => Effect.Effect<Response, E, R>
): Effect.Effect<Response, E, R> =>
  Effect.suspend((): Effect.Effect<Response, E, R> => {
    const admission = store.admit(keyed.storeKey, keyed.fingerprint, keyed.joinKey)
    if (admission.kind === 'replay') return Effect.succeed(replayed(admission.answer))
    if (admission.kind === 'mismatch') {
      return Effect.succeed(
        c.json(
          errorBody({
            error: ApiErrorCode.IDEMPOTENCY_MISMATCH,
            message: 'This idempotency key was already used for a different request',
            code: ApiErrorCode.IDEMPOTENCY_MISMATCH,
          }),
          422
        )
      )
    }
    if (admission.kind === 'wait') {
      // effect-promise: total -- `done` is resolved, never rejected, when the first request ends.
      return Effect.flatMap(
        Effect.promise(() => admission.done),
        (first) =>
          // A refused first request freed the key: this one is processed as new.
          first === undefined ? admitAndRun(c, store, keyed, run) : Effect.succeed(replayed(first))
      )
    }
    return runHoldingKey(admission.settle, run)
  })

/** Who and what a key is scoped to: the route kind, the form or automation, the signed-in user. */
export interface IdempotencyScope {
  readonly app: KeyedApp
  readonly kind: 'forms' | 'automations'
  readonly name: string
  readonly userId: string | undefined
}

/**
 * Run `run` with the request's body, once per key. The key is scoped to the
 * route, the form or automation, the caller ({@link callerScope}) and the
 * organisation she works in ({@link organizationScope}); the body reaches `run`
 * without its key field, keyed or not.
 */
export const answerOnce = <E, R>(
  c: Context,
  request: { readonly scope: IdempotencyScope; readonly body: Readonly<Record<string, unknown>> },
  run: (body: Record<string, unknown>) => Effect.Effect<Response, E, R>,
  store: IdempotencyStore = PROCESS_STORE
): Effect.Effect<Response, E, R> =>
  Effect.suspend((): Effect.Effect<Response, E, R> => {
    const reading = readIdempotencyKey(
      c.req.header('idempotency-key'),
      request.body[IDEMPOTENCY_FIELD]
    )
    const body = withoutIdempotencyField(request.body)
    if (reading.kind === 'absent') return run(body)
    if (reading.kind === 'invalid') {
      return Effect.succeed(
        c.json(
          errorBody({
            error: 'invalid idempotency key',
            message: 'An idempotency key is 16 to 128 letters, digits, dashes or underscores',
            code: ApiErrorCode.BAD_REQUEST,
          }),
          400
        )
      )
    }
    const { app, kind, name, userId } = request.scope
    const caller = callerScope(c, app, userId)
    const within = organizationScope(c)
    const keyed = {
      storeKey: `${kind}:${name}:${caller.scope}${within}:${reading.key}`,
      fingerprint: fingerprintOf(body),
      joinKey:
        caller.joinScope === undefined
          ? undefined
          : `${kind}:${name}:${caller.joinScope}${within}:${reading.key}`,
    }
    return Effect.map(
      admitAndRun(c, store, keyed, () => run(body)),
      (response) => withVisitorCookie(response, caller.setCookie)
    )
  })
