/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Result } from 'effect'
import { isPageReadEnv } from '@/application/ports/services/read-set-cache'
import {
  SharedReadBusy,
  SharedReadFailed,
  type HeldFor,
  type SharedAnswer,
  type SharedEnd,
} from '@/application/ports/services/reads-in-flight'
import { mayKeep } from '@/application/use-cases/tables/kept-answer'
import {
  answersMayNameTheAccount,
  permissionFingerprintOf,
} from '@/application/use-cases/tables/permissions/permission-fingerprint'
import { answerShared } from '@/application/use-cases/tables/shared-answer'
import { readKeyOfAddress } from '@/domain/models/api/tables/read-key'
import { MIN_GENERATION_HEADER } from '@/domain/models/api/write-receipt'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { carriesKeyOrToken } from '@/domain/models/app/auth/session-cookie'
import { logError } from '@/infrastructure/logging/logger'
import { runDomainPromise, servedRequest } from '@/infrastructure/logging/request-effect'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { joinedReadBusy, joiningOf } from '@/presentation/api/runtime/joined-read-busy'
import { holdOnceNotedLate, unwaitedUntil } from '@/presentation/api/runtime/late-page-reads'
import { answerTextOf, isLasting, keepAnswerCopy, responseOf } from './handler-answer-text'
import { keptRead, needsOf, readsAsWritten, requestFactsOf } from './kept-read'
import { holdsShareGrantOn } from './record-share-grant'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * A table read answered by an identical read already on its way, when there is
 * one (`shared-answer.ts`); else run, and shared with the identical reads that
 * arrive while it runs.
 *
 * Wraps the handler of a read route, behind every gate and validator that
 * route runs first, as the read-set cache does (`kept-read.ts`): who joins is
 * handed the handler's own answer (its status, its body, the headers it set),
 * a refusal included, through her own request's context.
 *
 * A read is shared between readers only when nothing but the reader's role,
 * groups, language and unlocked read passwords can shape its answer beside the
 * read itself. A config that reads more about a caller (row rules, record
 * grants, her email or attributes) shares it under her account and every such
 * fact: only her own identical reads, while she reads as she did, join it or
 * take it. A request carrying a
 * key or a token, a shared record offered to her, or a read asking for a floor
 * of freshness, is read on its own. Whether WHICH account reads may matter
 * (a rule or a filter naming her, a bucket) puts her account in the
 * fingerprint, so only her own identical reads join.
 *
 * A page's read its page stopped waiting for is held, once it settles, for the
 * one identical read of the same reader (her island's, after load): her
 * account, or any visitor for a visitor's page.
 */

/**
 * The answer a reader who joined can be given, as text written only when one
 * asks for it: the handler's JSON answers only, and never one that says
 * nothing lasting (a server error, a deadline, a refusal for budget).
 */
const shareableAnswerOf = (response: Response): (() => Promise<string>) | undefined => {
  if (!(response.headers.get('content-type') ?? '').includes('json')) return undefined
  if (!isLasting(response.status)) return undefined
  return textOf(response)
}

/** The handler's answer as text, its body copied now: it is sent before anyone may ask. */
const textOf = (response: Response): (() => Promise<string>) => {
  keepAnswerCopy(response)
  return () => answerTextOf(response).then(({ answer }) => answer)
}

/** Whether a request whose reads stop with `abandoned` was stopped at its deadline (or answered in its place). */
const stoppedAtDeadline = (abandoned: AbortSignal | undefined): boolean =>
  abandoned?.aborted === true && abandoned.reason === 'deadline'

/** How a handler answer that cannot be handed on ended (`shared-answer.ts`). */
const endOfAnswer = (response: Response, abandoned: AbortSignal | undefined): SharedEnd => {
  if (response.status === 429) return { kind: 'budget' }
  if (stoppedAtDeadline(abandoned)) return { kind: 'deadline' }
  const json = (response.headers.get('content-type') ?? '').includes('json')
  return json ? { kind: 'failed', answer: textOf(response) } : { kind: 'failed' }
}

/**
 * What the handler's own answer is to those who joined it, and, for a page's
 * read its page stopped waiting for (`heldFor`), whom it is held for after.
 */
const sharedAnswerOf = (
  response: Response,
  left: boolean,
  abandoned: AbortSignal | undefined,
  heldFor: HeldFor | undefined
): SharedAnswer => {
  const answer = shareableAnswerOf(response)
  if (heldFor !== undefined && answer !== undefined && !left) return { answer, left, heldFor }
  if (left || answer !== undefined) return { answer, left }
  return { answer: undefined, left, ended: endOfAnswer(response, abandoned) }
}

/**
 * Whom this read's answer is held for once it settles: its reader, when the
 * page that sent it in process stopped waiting for it (`late-page-reads.ts`);
 * `undefined` for every other read, which holds nothing.
 */
const heldForOf = (c: Context, readKey: string, owner: string): HeldFor | undefined => {
  const until = unwaitedUntil(c.env, readKey)
  return until === undefined ? undefined : { owner, until }
}

/**
 * For a page's own read that settled before its page said whether it stopped
 * waiting for it: how its answer is held should the page say so later, the
 * store's way to hold it handed whenever it comes (`late-page-reads.ts`).
 */
const heldOnceLateOf = (
  c: Context,
  readKey: string,
  owner: string
): SharedAnswer['heldOnceLate'] => {
  if (!isPageReadEnv(c.env)) return undefined
  const pending: { until?: AbortSignal; hold?: (heldFor: HeldFor) => void } = {}
  holdOnceNotedLate(c.env as object, readKey, (until) => {
    pending.until = until
    pending.hold?.({ owner, until })
  })
  return (hold) => {
    pending.hold = hold
    if (pending.until !== undefined) hold({ owner, until: pending.until })
  }
}

/** Whether the read may be shared at all; see the module header. */
const sharesRead = (c: Context, tableName: string): boolean =>
  c.req.method === 'GET' &&
  readsAsWritten(c.req.url) &&
  !carriesKeyOrToken((name) => c.req.header(name)) &&
  c.req.header(MIN_GENERATION_HEADER) === undefined &&
  !holdsShareGrantOn(c, tableName)

/**
 * Under whom the read is shared: her permission fingerprint, every fact the
 * config reads about her included. When the config reads more about her than
 * her role and groups, it names her account too, so that only her own
 * identical reads (her island's, after her page) join or take hers, and only
 * while she reads as she did. Those facts are the ones her kept read has just
 * read for the request (`kept-read.ts`): taking them again reads nothing.
 */
const fingerprintOf = (c: Context, app: App, readKey: string) => {
  const { session, userRole, userGroups } = getTableContext(c)
  const needs = needsOf(app)
  return permissionFingerprintOf(
    {
      userId: session?.userId ?? GUEST_USER_ID,
      role: userRole,
      groups: userGroups,
      request: requestFactsOf(c, app),
    },
    needs,
    { account: answersMayNameTheAccount(needs, readKey) }
  )
}

/**
 * `run`'s answer for this caller, or the one an identical read on its way gives.
 * `served` is her request as it stands where its handler runs: what stops her
 * reads, and her own computation run as hers even when she starts it after
 * waiting on another's.
 */
export const sharedRead = async (
  c: Context,
  app: App,
  run: () => Response | Promise<Response>,
  served: ReturnType<typeof servedRequest>
): Promise<Response> => {
  const { tableName, owner } = readerOf(c)
  if (!sharesRead(c, tableName)) return run()
  const readKey = readKeyOfAddress(c.req.url)
  // A read no store may share is run as it is: nothing is asked about its reader.
  if (!mayKeep({ app, readKey, tables: [tableName] })) return run()
  // The handler's own answer, or its own failure, handed back untouched whenever it was run.
  const { compute, ran } = computationOf(c, { run, served }, () => ({
    heldFor: heldForOf(c, readKey, owner),
    onceLate: () => heldOnceLateOf(c, readKey, owner),
  }))
  const program = Effect.flatMap(fingerprintOf(c, app, readKey), (fingerprint) =>
    answerShared(
      { appName: app.name, app, readKey, fingerprint, owner, tables: [tableName] },
      compute,
      {
        // A reader who joined and leaves stops waiting at once.
        gone: c.req.raw.signal,
        // While she waits on another's computation, her own deadline answers her busy.
        joining: joiningOf(c),
      }
    )
  )
  const outcome = await runDomainPromise(c, Effect.result(program))
  if (ran.failure !== undefined) throw ran.failure.cause
  if (Result.isFailure(outcome)) {
    const { failure } = outcome
    if (failure instanceof SharedReadBusy) return joinedReadBusy(c)
    if (failure instanceof SharedReadFailed) throw failure.cause
    // The fingerprint reads nothing here; should it fail, the read is made on its own.
    logError('[shared reads] the reader could not be fingerprinted; reading alone', failure)
    return ran.response ?? run()
  }
  if (outcome.success.from === 'joined') return responseOf(c, outcome.success.answer)
  return ran.response ?? run()
}

/** The table read, and whose read it is: her account, or the guest's for a visitor. */
const readerOf = (c: Context): { readonly tableName: string; readonly owner: string } => {
  const { tableName, session } = getTableContext(c)
  return { tableName, owner: session?.userId ?? GUEST_USER_ID }
}

/** What the handler ran: its own answer, or its own failure. */
interface Ran {
  response?: Response
  failure?: { readonly cause: unknown }
}

/**
 * The handler run as her computation: what those who join it are handed, and
 * whom its answer is held for after (`heldFor`, asked once it has answered).
 */
const computationOf = (
  c: Context,
  {
    run,
    served,
  }: {
    readonly run: () => Response | Promise<Response>
    readonly served: ReturnType<typeof servedRequest>
  },
  heldFor: () => {
    readonly heldFor: HeldFor | undefined
    readonly onceLate: () => SharedAnswer['heldOnceLate']
  }
): { readonly compute: Effect.Effect<SharedAnswer>; readonly ran: Ran } => {
  const ran: Ran = {}
  const left = (): boolean => c.req.raw.signal.aborted
  const abandoned = served?.abandoned
  const runHers = () => (served === undefined ? run() : served.within(run))
  const compute = Effect.tryPromise({
    try: async (): Promise<SharedAnswer> => {
      const response = await runHers()
      ran.response = response
      const held = heldFor()
      const answer = sharedAnswerOf(response, left(), abandoned, held.heldFor)
      if (held.heldFor !== undefined || answer.answer === undefined || answer.left) return answer
      const heldOnceLate = held.onceLate()
      return heldOnceLate === undefined ? answer : { ...answer, heldOnceLate }
    },
    catch: (cause) => new SharedReadFailed({ cause }),
  }).pipe(
    // Her failure is hers to answer. Those who joined her read again (she left), are
    // answered busy (her deadline), or gather once behind a new computation (`shared-answer.ts`).
    Effect.catch((failed) =>
      Effect.sync((): SharedAnswer => {
        ran.failure = { cause: failed.cause }
        if (left()) return { answer: undefined, left: true }
        const ended: SharedEnd = stoppedAtDeadline(abandoned)
          ? { kind: 'deadline' }
          : { kind: 'failed', cause: failed.cause }
        return { answer: undefined, left: false, ended }
      })
    )
  )
  return { compute, ran }
}

/**
 * A page's own read of a list or a record: kept until a write touches what it
 * read (`kept-read.ts`), and shared with the identical reads on their way.
 */
export const keptSharedRead = (
  c: Context,
  app: App,
  run: () => Response | Promise<Response>
): Promise<Response> => {
  // Read where the handler runs, before any computation resumes elsewhere.
  const served = servedRequest()
  return keptRead(c, app, 'page', () => sharedRead(c, app, run, served))
}
