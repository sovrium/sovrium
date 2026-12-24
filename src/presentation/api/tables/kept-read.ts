/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect, Option, Result, Schema } from 'effect'
import {
  CallerFactsMemo,
  type CallerFact,
  type CallerFacts,
} from '@/application/ports/services/identity-stamp'
import {
  ReadSetCache,
  isPageReadEnv,
  type ReadSetCacheShape,
} from '@/application/ports/services/read-set-cache'
import { answerKept, mayKeep, type LiveAnswer } from '@/application/use-cases/tables/kept-answer'
import {
  fingerprintNeedsOf,
  permissionFingerprintOf,
  type FingerprintNeeds,
} from '@/application/use-cases/tables/permissions/permission-fingerprint'
import { decodeRecordId } from '@/domain/kernel/url/record-id-segment'
import { readKeyOfAddress } from '@/domain/models/api/tables/read-key'
import {
  MIN_GENERATION_HEADER,
  generationFloorHeaderSchema,
} from '@/domain/models/api/write-receipt'
import { GUEST_USER_ID, isGuestSession } from '@/domain/models/app/auth/guest-session'
import { logError } from '@/infrastructure/logging/logger'
import { publishCallerFacts, runDomainPromise } from '@/infrastructure/logging/request-effect'
import { unlockedReadPasswordsOf } from '@/presentation/api/middleware/read-password-unlocks'
import { presentsOneSessionCookieOnly } from '@/presentation/api/middleware/request-credential'
import { publishedCallerFacts } from '@/presentation/api/middleware/stamped-session'
import { batchedReadCallerOf } from '@/presentation/api/runtime/batched-read-caller'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { recordReadLanguageOf } from './record-read-language'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

/**
 * A table read answered from memory when nothing it read has changed.
 *
 * Wraps the handler of a read route, behind every gate and validator that
 * route runs first: what is kept is the handler's own answer for this caller
 * (its status, its body, the headers it set), so a hit and a live read answer
 * the same thing, a refusal included. The middlewares around the handler (the
 * language header, the conditional read, the statement count) run on a hit as
 * on a live read.
 *
 * Two kinds of read are kept: a table's figures (`figures`), wherever asked
 * from, and a signed-in reader's records reads (`page`: a list, a record, a
 * view's records), by her page or her browser's one session cookie; a key, a
 * token, a visitor or two session cookies read live. The rest is `kept-answer.ts`'s.
 */

/** Which reads a route keeps: a table's figures always, the others for a signed-in reader only. */
export type KeptReadKind = 'figures' | 'page'

/** The handler threw: its failure is the request's, carried as it is. */
class HandlerFailed extends Data.TaggedError('HandlerFailed')<{ readonly cause: unknown }> {}

/** A handler's answer as kept: its status, the headers it set, its body. */
export interface StoredAnswer {
  readonly status: number
  readonly headers: readonly (readonly [string, string])[]
  readonly body: string
}

/** Headers never kept: they belong to one request, or to one reader's session. */
const NOT_KEPT = new Set([
  'set-cookie',
  'x-sovrium-db-queries',
  'server-timing',
  'date',
  'x-request-id',
])

/** Whether a header of the handler's answer is kept: none that names the request or its origin. */
export const isKeptHeader = (name: string): boolean =>
  !NOT_KEPT.has(name) && !name.startsWith('access-control-')

/** A failure of the server, or a refusal for budget, says nothing lasting. */
export const isLasting = (status: number): boolean => status < 500 && status !== 429

/** A handler's answer as kept and shared: its body, and the whole answer as text. */
interface AnswerText {
  readonly body: string
  readonly answer: string
}

/**
 * Each handler answer's text, written at most once whoever asks (the cache, a joiner), from a
 * copy of its body taken while its own body was still unread. Kept per response, never past it.
 */
const answerTexts = new WeakMap<Response, { readonly copy: Response; text?: Promise<AnswerText> }>()

/** Take a copy of `response`'s body now, so its text can be written later, once it was sent. */
export const keepAnswerCopy = (response: Response): void => {
  if (!answerTexts.has(response)) answerTexts.set(response, { copy: response.clone() })
}

/** `response` as a stored answer's text, written once for every asker. */
export const answerTextOf = (response: Response): Promise<AnswerText> => {
  keepAnswerCopy(response)
  const kept = answerTexts.get(response) ?? { copy: response.clone() }
  kept.text ??= kept.copy.text().then((body): AnswerText => {
    const stored: StoredAnswer = {
      status: response.status,
      headers: [...response.headers.entries()].filter(([name]) => isKeptHeader(name.toLowerCase())),
      body,
    }
    return { body, answer: JSON.stringify(stored) }
  })
  return kept.text
}

/** An answer that is handed back as it is and not kept. */
const NOT_KEPT_ANSWER: LiveAnswer = { answer: '', keep: false }

/**
 * The size the handler's answer says it has, in characters at least: a third
 * of its declared bytes (no character takes more than three). `undefined`
 * when it declares none.
 */
const declaredCharactersOf = (response: Response): number | undefined => {
  const bytes = Number(response.headers.get('content-length') ?? Number.NaN)
  return Number.isFinite(bytes) ? Math.floor(bytes / 3) : undefined
}

/**
 * The handler's answer, read once, as text to keep. An answer the store would
 * not take for its size is not prepared for it: left unread when it declares
 * its size, and not written out a second time once its body is read.
 */
const liveAnswerOf = async (
  response: Response,
  cache: Pick<ReadSetCacheShape, 'fits'>
): Promise<LiveAnswer> => {
  const json = (response.headers.get('content-type') ?? '').includes('json')
  if (!json || !isLasting(response.status)) return NOT_KEPT_ANSWER
  if (!cache.fits(declaredCharactersOf(response) ?? 0)) return NOT_KEPT_ANSWER
  const { body, answer } = await answerTextOf(response)
  if (!cache.fits(body.length)) return NOT_KEPT_ANSWER
  return { answer, keep: true }
}

/** Whether a fact about the caller could not be read while this read was answered. */
interface FactsWatch {
  unread: boolean
}

/** A fact's place in one request's memory: whose it is, its kind, and for assignments their scope. */
const factKeyOf = (fact: CallerFact, userId: string): string =>
  JSON.stringify([userId, fact.kind, fact.kind === 'assignments' ? fact.scope : ''])

/** One request's memory of its caller, and how it is closed once the read is answered. */
interface RequestMemory {
  readonly facts: CallerFacts
  readonly close: () => void
}

/**
 * The memory of ONE request: every fact about its caller is read once while
 * the read is answered, whoever asks (her fingerprint, the handler), so both
 * see the same reader. A fact is asked of the request's published memory when
 * it has one (`outer`), and read as it is otherwise (a key, a bearer token);
 * the first value read is the request's, and every later asker is given it.
 * A reading that fails is noted and never remembered. Once closed, each fact
 * is read as before the request had this memory.
 */
export const requestMemoryOf = (
  outer: CallerFacts | undefined,
  noteUnread: () => void
): RequestMemory => {
  const known = new Map<string, unknown>()
  const state = { open: true }
  const through: CallerFacts['remember'] = (fact, userId, read) =>
    outer === undefined ? read : outer.remember(fact, userId, read)
  return {
    close: () => {
      state.open = false
    },
    facts: {
      remember: (fact, userId, read) =>
        Effect.suspend(() => {
          if (!state.open) return through(fact, userId, read)
          const key = factKeyOf(fact, userId)
          const once = <A>(value: A): A => {
            if (!known.has(key)) known.set(key, value)
            // The value was stored by a success of this same read, typed by its own key.
            return known.get(key) as A
          }
          return known.has(key)
            ? Effect.succeed(known.get(key) as Effect.Success<typeof read>)
            : through(fact, userId, read).pipe(
                Effect.map(once),
                Effect.tapCause(() => Effect.sync(noteUnread))
              )
        }),
    },
  }
}

/** Every fact read as it stands now, from no memory; a reading that fails is noted. */
const liveFactsOf = (noteUnread: () => void): CallerFacts => ({
  remember: (_fact, _userId, read) => read.pipe(Effect.tapCause(() => Effect.sync(noteUnread))),
})

/**
 * A kept answer, as the response the handler gave. It is answered through the
 * request's own context, as the handler answers: what the middlewares ahead of
 * the handler already said of THIS request (its id, the origin it came from)
 * stands, and a kept header only fills what they left unsaid. The body's type
 * is the answer's own.
 */
export const responseOf = (c: Context, answer: string): Response => {
  const stored = JSON.parse(answer) as StoredAnswer
  const response = c.body(stored.body, stored.status as ContentfulStatusCode)
  stored.headers
    .filter(([name]) => name === 'content-type' || !response.headers.has(name))
    .forEach(([name, value]) => response.headers.set(name, value))
  // Its text is the answer it was made from: keeping it writes nothing again.
  answerTexts.set(response, {
    copy: response,
    text: Promise.resolve({ body: stored.body, answer }),
  })
  return response
}

const decodeFloor = Schema.decodeUnknownOption(generationFloorHeaderSchema)

/** The floor a read carries; none when it sends none, or one that does not decode. */
const floorOf = (c: Context): ReadonlyMap<string, number> | undefined => {
  const raw = c.req.header(MIN_GENERATION_HEADER)
  if (raw === undefined) return undefined
  const floor = decodeFloor(raw)
  return floor._tag === 'Some' ? new Map(Object.entries(floor.value)) : undefined
}

/** What the request alone says of its reader: her language, the read passwords she unlocked. */
export const requestFactsOf = (c: Context, app: App): readonly string[] => [
  `lang:${recordReadLanguageOf(c) ?? ''}`,
  ...[...unlockedReadPasswordsOf(c, app)].toSorted().map((password) => `unlocked:${password}`),
]

/** What each decoded app's config can read about a caller, read once per app. */
const needsByApp = new WeakMap<App, FingerprintNeeds>()

export const needsOf = (app: App): FingerprintNeeds => {
  const known = needsByApp.get(app) ?? fingerprintNeedsOf(app)
  needsByApp.set(app, known)
  return known
}

/**
 * Whether the read's query decodes as written. One that does not (a `%` not
 * followed by a character's code) is read by the handler as its raw text,
 * while its key writes it another way, so two such reads could meet on one
 * key: it is read on every request.
 */
export const readsAsWritten = (address: string): boolean =>
  decodeRecordId(new URL(address).search) !== undefined

/** Whether the route keeps the read: figures always, records for a signed-in page or browser. */
const keepsRead = (c: Context, kind: KeptReadKind, userId: string): boolean =>
  c.req.method === 'GET' &&
  readsAsWritten(c.req.url) &&
  (kind === 'figures' ||
    (!isGuestSession(userId) && (isPageReadEnv(c.env) || presentsOneSessionCookieOnly(c))))

/** A browser read the identity stamp vouched for: her facts come from its memory. */
const stampVouched = (c: Context): boolean =>
  !isPageReadEnv(c.env) && publishedCallerFacts(c) !== undefined

/** The fingerprint of the request's caller, and the floor her read carries. */
const callerOf = (c: Context, app: App) => {
  const { session, userRole, userGroups } = getTableContext(c)
  const caller = {
    userId: session?.userId ?? GUEST_USER_ID,
    role: userRole,
    groups: userGroups,
    request: requestFactsOf(c, app),
  }
  return Effect.map(permissionFingerprintOf(caller, needsOf(app)), (fingerprint) => {
    const floor = floorOf(c)
    return { fingerprint, ...(floor === undefined ? {} : { floor }) }
  })
}

/** Under what a batch of reads keeps the one reading of its caller made once its reads answer. */
const READ_AGAIN = {}

/** The caller's fingerprint taken again, every fact read as it stands now; `undefined` when one cannot be read. */
const fingerprintNow = async (c: Context, app: App): Promise<string | undefined> => {
  const watch: FactsWatch = { unread: false }
  const live = liveFactsOf(() => {
    watch.unread = true
  })
  const now = await runDomainPromise(
    c,
    Effect.result(callerOf(c, app).pipe(Effect.provideService(CallerFactsMemo, live)))
  )
  return Result.isSuccess(now) && !watch.unread ? now.success.fingerprint : undefined
}

/**
 * Whether the caller reads as she did when the read began: her fingerprint
 * taken again, every fact read as it stands now, equals `fingerprint`. A fact
 * that cannot be read says she may not. The reads one request makes together
 * for one caller (a page's, a batch's) take that second reading once between
 * them, as they took the first.
 */
const stillReadsAs = (c: Context, app: App, fingerprint: string) => {
  const batch = batchedReadCallerOf(c.env)
  const again = (): Promise<string | undefined> =>
    batch?.session === undefined
      ? fingerprintNow(c, app)
      : batch.once(READ_AGAIN, fingerprint, () => fingerprintNow(c, app))
  return Effect.tryPromise({ try: again, catch: (cause) => new HandlerFailed({ cause }) }).pipe(
    Effect.map((now) => now === fingerprint),
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError(
          '[read-set cache] the caller could not be read again; the answer is not kept',
          cause
        )
      )
    ),
    // effect-swallow: the answer is handed back as it is; only its keeping is given up.
    Effect.orElseSucceed(() => false)
  )
}

/**
 * `run`'s answer for this caller, from memory when it is kept and nothing it
 * read has changed since, else run and kept (a read this route does not keep: run).
 *
 * Kept only for the reader it was computed for: her facts are read once for the
 * request ({@link requestMemoryOf}), and read again live once the handler has
 * answered (one statement per fact her config reads, once per page or batch)
 * unless the identity stamp vouched for her; an answer made as she changed is not kept.
 */
export const keptRead = async (
  c: Context,
  app: App,
  kind: KeptReadKind,
  run: () => Response | Promise<Response>
): Promise<Response> => {
  const { session, tableName } = getTableContext(c)
  if (!keepsRead(c, kind, session?.userId ?? GUEST_USER_ID)) return run()
  // The handler's own response, handed back untouched whenever it was run.
  const ran: { response?: Response } = {}
  const watch: FactsWatch = { unread: false }
  const computeFor = (cache: Pick<ReadSetCacheShape, 'fits'>, fingerprint: string) =>
    Effect.gen(function* () {
      const live = yield* Effect.tryPromise({
        try: async () => {
          const response = await run()
          ran.response = response
          return await liveAnswerOf(response, cache)
        },
        catch: (cause) => new HandlerFailed({ cause }),
      })
      if (!live.keep || watch.unread) return NOT_KEPT_ANSWER
      if (stampVouched(c)) return live // her facts were the stamp's memory's: a change moves it
      return (yield* stillReadsAs(c, app, fingerprint)) ? live : NOT_KEPT_ANSWER
    })
  const read = { appName: app.name, app, readKey: readKeyOfAddress(c.req.url), tables: [tableName] }
  const memory: { close?: () => void } = {}
  const program = Effect.gen(function* () {
    // Nothing is asked about the caller for an answer that cannot be kept.
    const cache = yield* ReadSetCache
    if (!cache.keeps || !mayKeep(read)) return undefined
    // Her facts are read once from here on, for her fingerprint and for the handler alike.
    const { facts, close } = requestMemoryOf(
      Option.getOrUndefined(yield* Effect.serviceOption(CallerFactsMemo)),
      () => {
        watch.unread = true
      }
    )
    memory.close = close
    yield* Effect.sync(() => publishCallerFacts(c, facts))
    const caller = yield* callerOf(c, app).pipe(Effect.provideService(CallerFactsMemo, facts))
    if (watch.unread) return undefined
    return yield* answerKept({ ...read, ...caller }, computeFor(cache, caller.fingerprint))
  })
  try {
    const outcome = await runDomainPromise(c, Effect.result(program))
    if (Result.isFailure(outcome)) throw outcome.failure.cause
    if (outcome.success === undefined) return await run()
    return ran.response ?? responseOf(c, outcome.success.answer)
  } finally {
    memory.close?.()
  }
}
