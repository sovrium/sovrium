/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Deferred, Effect, Exit } from 'effect'
import {
  BATCHED_READ_ENV_KEY,
  BatchedReadDispatchError,
  ReadBudgetExceededError,
  type BatchedReadAnswer,
  type BatchedReadDispatch,
  type BatchedReadQueryValue,
} from '@/application/ports/services/batched-read-dispatch'
import { PAGE_READ_ENV_KEY } from '@/application/ports/services/read-set-cache'
import { SHARED_ROW_COUNTS_ENV_KEY } from '@/application/ports/services/shared-row-counts'
import { parseJsonOr } from '@/domain/kernel/format/json-text'
import { readKeyOf } from '@/domain/models/api/tables/read-key'
import { withoutAuthCookies } from '@/domain/models/app/auth/session-cookie'
import { publishedReach, servedRequest } from '@/infrastructure/logging/request-effect'
import {
  admitBatchedReads,
  admitBatchedReadsAs,
} from '@/presentation/api/middleware/request-guards'
import { publishedCallerFacts } from '@/presentation/api/middleware/stamped-session'
import { notFoundBody } from '@/presentation/api/runtime/auth-helpers'
import { batchedReadCallerEnv } from '@/presentation/api/runtime/batched-read-caller'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { noteUnwaited } from '@/presentation/api/runtime/late-page-reads'
import {
  asPageOwnRead,
  isTopLevelDocumentNavigation,
} from '@/presentation/api/runtime/page-navigation-read'
import { PageReadEndedError, type PageReadWidth } from '@/presentation/api/runtime/page-read-width'
import { requestRowCounts } from '@/presentation/api/runtime/shared-row-counts'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { CallerFact, CallerFacts } from '@/application/ports/services/identity-stamp'
import type { SharedRowCounts } from '@/application/ports/services/shared-row-counts'
import type { Context, Hono } from 'hono'

/**
 * The live `BatchedReadDispatch` of one request: each read is the GET it
 * names, sent IN PROCESS through the app with that request's own headers (its
 * cookie, API key and language), so every guard the GET meets applies to it
 * unchanged, and its status and JSON body are handed back as they are.
 *
 * Two callers share it: the batch route (`POST /api/reads`) and the
 * page data plan, which answers a page's planned reads before the page leaves.
 * Both answer exactly what the reader's own GET would.
 */

/**
 * Request headers a dispatched read never carries: the batch's own body
 * framing, the compression the batch may accept (a read's body is read here,
 * never relayed as bytes), and the conditions that would turn a read into a
 * 304 with no body.
 */
const NOT_RELAYED = new Set([
  'content-type',
  'content-length',
  'transfer-encoding',
  'accept-encoding',
  'if-none-match',
  'if-modified-since',
  'if-match',
  'if-unmodified-since',
  'if-range',
  'range',
])

/**
 * The batch's headers, as each of its reads sends them. Read as a visitor, they
 * carry no credential: no auth cookie, no `Authorization`, no API key.
 */
const readHeadersOf = (c: Context, asVisitor: boolean): Headers => {
  const headers = new Headers(
    [...c.req.raw.headers.entries()].filter(([name]) => !NOT_RELAYED.has(name.toLowerCase()))
  )
  headers.set('accept', 'application/json')
  if (asVisitor) {
    headers.delete('authorization')
    headers.delete('x-api-key')
    const cookie = withoutAuthCookies(headers.get('cookie') ?? undefined)
    if (cookie === undefined) headers.delete('cookie')
    else headers.set('cookie', cookie)
  }
  // A page the reader's browser navigated to reads as the page, wherever the link was.
  return isTopLevelDocumentNavigation(c.req.method, (name) => c.req.header(name))
    ? asPageOwnRead(headers)
    : headers
}

/** The query of a read as the search part of its address, a repeated parameter repeated. */
const searchOf = (query: Readonly<Record<string, BatchedReadQueryValue>>): string =>
  new URLSearchParams(
    Object.entries(query).flatMap(([name, value]) =>
      (typeof value === 'string' ? [value] : value).map((one): [string, string] => [name, one])
    )
  ).toString()

/** The peer the batch came from, as the listener reports it, so each read is judged from there. */
const peerOf = (c: Context): unknown => {
  const { env } = c
  if (typeof env !== 'object' || env === null) return null
  const server = ('server' in env ? env.server : env) as {
    readonly requestIP?: (request: Request) => unknown
  }
  try {
    return server.requestIP?.(c.req.raw) ?? null
  } catch {
    return null
  }
}

/** A read's body: its JSON, or its text when it is not JSON, or `null` when it has none. */
const bodyOf = (text: string): unknown => (text === '' ? null : parseJsonOr(text, text))

/** Who a dispatch reads as: the request's own session, the page's resolved reader, or a visitor. */
export interface CallerReadOptions {
  /** A page drawn without a session: its reads carry no credential. */
  readonly asVisitor?: boolean
  /**
   * The session the page's own request resolved, handed to every read so none
   * resolves it again from the request's credential, and none waits on another.
   */
  readonly session?: UserSession
  /** The groups the page's own session lookup read for that session's account. */
  readonly groups?: readonly string[]
  /** The reads are a page's own (its drawing, its data plan): its records reads are kept. */
  readonly pageRead?: boolean
  /** The page request's one read width: each read sent takes a place in it (`page-read-width.ts`). */
  readonly width?: PageReadWidth
}

/**
 * Who the dispatched reads are from: the page's resolved reader when it is
 * handed over, else the session the request already resolved (the batch
 * route's), else no one: each read then resolves its own credential, as its
 * GET would. A page never reaches that last case: it hands its reader, or
 * reads as a visitor (`planReaderOf`).
 */
const callerEnvOf = (c: Context, { session: handed, groups }: CallerReadOptions) =>
  handed === undefined
    ? batchedReadCallerEnv(getSessionContext(c), publishedCallerFacts(c), publishedReach(c))
    : batchedReadCallerEnv(
        handed,
        requestScopedFactsOf(c, knownFactsOf(handed, groups)),
        publishedReach(c)
      )

/**
 * What the page's own session lookup already read of its reader (her stored
 * role, her groups), keyed as the request's memory keys a fact, so the reads
 * the page makes as her start from it and do not read it again.
 */
const knownFactsOf = (
  session: UserSession,
  groups: readonly string[] | undefined
): ReadonlyArray<readonly [string, unknown]> => [
  ...(session.storedRole === undefined
    ? []
    : [[factKey({ kind: 'role' }, session.userId), session.storedRole] as const]),
  ...(groups === undefined ? [] : [[factKey({ kind: 'groups' }, session.userId), groups] as const]),
]

/** A fact about an account, as the request's memory keys it. */
const factKey = (fact: CallerFact, userId: string): string => JSON.stringify([fact, userId])

/**
 * The facts about a page's reader (her role, her groups, her assignments),
 * each read at most once for all the reads the page makes in this request
 * (its render reads and its planned reads alike),
 * and shared by them: the reads a page plans start together, so the first
 * asks and the others wait for its answer. Kept for this one request, never
 * past it; a failed reading is not kept, and whoever asks next reads again.
 */
const requestScopedFacts = (seed: ReadonlyArray<readonly [string, unknown]>): CallerFacts => {
  const known = new Map<string, Deferred.Deferred<unknown, unknown>>(
    seed.map(([key, value]) => {
      const answered = Deferred.makeUnsafe<unknown, unknown>()
      Deferred.doneUnsafe(answered, Exit.succeed(value))
      return [key, answered] as const
    })
  )
  return {
    remember: <A, E, R>(fact: CallerFact, userId: string, read: Effect.Effect<A, E, R>) =>
      Effect.suspend((): Effect.Effect<A, E, R> => {
        const key = factKey(fact, userId)
        const kept = known.get(key) as Deferred.Deferred<A, E> | undefined
        if (kept !== undefined) return Deferred.await(kept)
        const reading = Deferred.makeUnsafe<A, E>()
        known.set(key, reading as Deferred.Deferred<unknown, unknown>)
        return read.pipe(
          Effect.onExit((exit) =>
            Effect.sync(() => {
              if (exit._tag === 'Failure') known.delete(key)
              Deferred.doneUnsafe(reading, exit)
            })
          )
        )
      }),
  }
}

/** Each page request's memory of its reader's facts, shared by its render reads and its plan. */
const factsByRequest = new WeakMap<Request, CallerFacts>()

/** The memory of the page request `c` received: one for its render reads and its planned reads. */
const requestScopedFactsOf = (
  c: Context,
  seed: ReadonlyArray<readonly [string, unknown]>
): CallerFacts => {
  const kept = factsByRequest.get(c.req.raw)
  if (kept !== undefined) return kept
  const facts = requestScopedFacts(seed)
  factsByRequest.set(c.req.raw, facts)
  return facts
}

/**
 * The GETs one request has sent in process, by reader and key: a page's
 * drawing and its data plan ask some of the same questions (a list's first
 * page is drawn in the HTML and carried in the data block), and the second
 * asking of a question is answered from the first, so the database is asked
 * once. Kept for that one request, never past it.
 */
const sentByRequest = new WeakMap<Request, Map<string, Promise<BatchedReadAnswer>>>()

/**
 * The plain row counts one request's reads share, per reader: a grid's total
 * and a figure counting the same rows are one statement within the request.
 * Kept for that one request, never past it.
 */
const rowCountsByRequest = new WeakMap<Request, Map<string, SharedRowCounts['Service']>>()

/** The shared counts of the request `c` received, for the reader `tag`. */
const rowCountsOf = (c: Context, tag: string): SharedRowCounts['Service'] => {
  const byReader =
    rowCountsByRequest.get(c.req.raw) ?? new Map<string, SharedRowCounts['Service']>()
  rowCountsByRequest.set(c.req.raw, byReader)
  const known = byReader.get(tag) ?? requestRowCounts()
  byReader.set(tag, known)
  return known
}

/** Who a read is made as, as a memo key: a visitor, a handed reader, or the request's own. */
const readerTagOf = (options: CallerReadOptions): string =>
  options.asVisitor === true ? 'visitor' : `user:${options.session?.userId ?? ''}`

/** The status of an in-process read stopped because its sender gave it up (`run-effect.ts`). */
const READER_LEFT_STATUS = 499

/**
 * `ask`, where a later asker of a read already asked (`asked`) is never handed
 * the first asker's giving up: when the read was stopped for its sender
 * (`499`, or its turn in the page's read width given up) and this asker is
 * still waiting, she sends it again for herself.
 */
const askedAgainWhenGivenUp =
  (
    ask: CallerReadSend,
    asked: (path: string, query: Readonly<Record<string, BatchedReadQueryValue>>) => boolean
  ): CallerReadSend =>
  (path, query, signal) => {
    const first = !asked(path, query)
    const answer = ask(path, query, signal)
    if (first) return answer
    const stillAsked = (): boolean => signal?.aborted !== true
    return answer.then(
      (settled) =>
        settled.status === READER_LEFT_STATUS && stillAsked() ? ask(path, query, signal) : settled,
      (error: unknown) =>
        error instanceof PageReadEndedError && stillAsked()
          ? ask(path, query, signal)
          : Promise.reject(error)
    )
  }

/** One GET of the app, in process, as a dispatch's caller: its status and body. */
export type CallerReadSend = (
  path: string,
  query: Readonly<Record<string, BatchedReadQueryValue>>,
  signal?: AbortSignal
) => Promise<BatchedReadAnswer>

/**
 * The in-process sender of the request `c` received: each read goes through
 * `hono` as its caller (or as a visitor), its request aborted when `signal`
 * is. Shared by the dispatch below and the page's render reads.
 */
export const callerReadSender = (
  c: Context,
  hono: Hono,
  options: CallerReadOptions = {}
): CallerReadSend => callerReads(c, hono, options).send

/** {@link callerReadSender}'s sender, and the `env` every read it sends is handed. */
const callerReads = (
  c: Context,
  hono: Hono,
  options: CallerReadOptions
): { readonly send: CallerReadSend; readonly env: object } => {
  const headers = readHeadersOf(c, options.asVisitor === true)
  const peer = peerOf(c)
  // The caller, resolved once and reused by every read (`batched-read-caller.ts`).
  const caller = options.asVisitor === true ? {} : callerEnvOf(c, options)
  const tag = readerTagOf(options)
  const env = {
    server: { requestIP: () => peer },
    [BATCHED_READ_ENV_KEY]: true,
    [SHARED_ROW_COUNTS_ENV_KEY]: rowCountsOf(c, tag),
    ...(options.pageRead === true ? { [PAGE_READ_ENV_KEY]: true } : {}),
    ...caller,
  }
  const sent = sentByRequest.get(c.req.raw) ?? new Map<string, Promise<BatchedReadAnswer>>()
  sentByRequest.set(c.req.raw, sent)
  const keyOf = (path: string, query: Readonly<Record<string, BatchedReadQueryValue>>) =>
    `${tag}\u0000${readKeyOf(path, query)}`
  const ask: CallerReadSend = (path, query, signal) => {
    const key = keyOf(path, query)
    const known = sent.get(key)
    if (known !== undefined) return known
    const url = new URL(path, c.req.url)
    url.search = searchOf(query)
    const request = new Request(url, {
      method: 'GET',
      headers: new Headers(headers),
      ...(signal === undefined ? {} : { signal }),
    })
    const fetched = () => Promise.resolve(hono.fetch(request, env))
    const answer = (options.width?.take(fetched, signal) ?? fetched()).then(
      async (response): Promise<BatchedReadAnswer> => ({
        status: response.status,
        body: bodyOf(await response.text()),
      })
    )
    // A read that failed is not kept: whoever asks next sends it again. Nor is
    // one its sender gave up (`499`, its signal aborted): it was stopped for
    // that sender alone, and a later asker reads again.
    sent.set(key, answer)
    answer.then(
      ({ status }) => {
        if (status === READER_LEFT_STATUS && sent.get(key) === answer) sent.delete(key)
      },
      () => sent.delete(key)
    )
    return answer
  }
  return { send: askedAgainWhenGivenUp(ask, (path, query) => sent.has(keyOf(path, query))), env }
}

/**
 * The dispatch of the request `c` received: its reads go through `hono` as its
 * caller, as the page's resolved reader (`session`), or as a visitor with
 * `asVisitor` (a page drawn without a session). Its admission spends the read
 * budget of that same caller. A read the plan stops waiting for (its deadline)
 * is not aborted: it runs to its end, and when it only fed the page's data
 * block its answer is held for its island until the page's wait ends
 * (`unwaited`); any other is discarded.
 */
export const callerReadDispatch = (
  c: Context,
  hono: Hono,
  options: CallerReadOptions = {}
): BatchedReadDispatch['Service'] => {
  const { send, env } = callerReads(c, hono, options)
  const handedReader = options.asVisitor === true || options.session !== undefined
  return {
    admit: (reads) =>
      Effect.suspend(() => {
        const verdict = handedReader
          ? admitBatchedReadsAs(c, options.session?.userId, reads)
          : admitBatchedReads(c, reads)
        if (!verdict.admitted)
          return Effect.fail(
            new ReadBudgetExceededError({ retryAfterSeconds: verdict.retryAfterSeconds })
          )
        const { admission } = verdict
        return Effect.succeed({
          release: (unused: number) => Effect.sync(() => admission.release(unused)),
        })
      }),
    read: (path, query) =>
      Effect.tryPromise({
        try: (): Promise<BatchedReadAnswer> => send(path, query),
        catch: (cause) => new BatchedReadDispatchError({ cause }),
      }),
    unknownAddress: { status: 404, body: notFoundBody() },
    unwaited: (keys) =>
      Effect.sync(() => {
        if (options.pageRead === true) noteUnwaited(env, keys, servedRequest()?.waitEnds)
      }),
  }
}
