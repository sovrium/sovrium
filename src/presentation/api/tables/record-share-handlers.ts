/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record-share routes: list, make or change, and remove the shares of one
 * record, and list the shares naming the caller.
 *
 * Every dead, forbidden, unknown or switched-off case answers the records
 * not-found 404, byte for byte (S1): an unknown record, a record the caller
 * may not read, a table that declares no `permissions.share`, a share of
 * another record and a caller who may not list the record's shares. Every
 * answer is `Cache-Control: no-store` and shaped by the share wire schemas.
 */

import { Effect } from 'effect'
import { notifyShareRecipient } from '@/application/use-cases/tables/record-share-mail'
import {
  listRecordSharesProgram,
  mintRecordShareProgram,
  removeRecordShareProgram,
  type ShareCaller,
  type ShareMade,
  type ShareOutcome,
  type ShareRefusal,
} from '@/application/use-cases/tables/record-share-programs'
import { listReceivedSharesProgram } from '@/application/use-cases/tables/record-share-received-programs'
import { getUserGroups } from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import {
  createRecordShareRequestSchema,
  receivedRecordShareListResponseSchema,
  recordShareListResponseSchema,
  recordShareResponseSchema,
} from '@/domain/models/api/tables/shares'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { isRecordKeyShaped } from '@/domain/models/app/tables/record-id-service'
import { declaresShare } from '@/domain/models/app/tables/record-share-rule-service'
import {
  SHARE_LOOKUP_MISSES_PER_HOUR,
  admitMint,
} from '@/domain/models/app/tables/record-share-service'
import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import { notFound, unauthorized } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { decodeJsonBody } from '@/presentation/api/runtime/request-body'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import type { App, Table } from '@/domain/models/app'
import type { RequestServices } from '@/infrastructure/logging/request-effect'
import type { Context } from 'hono'

/** What each refusal tells the person who asked. */
const REFUSAL_MESSAGES: Readonly<Record<ShareRefusal, string>> = {
  share_recipient_unknown: 'No one in this app has that address.',
  share_recipient_self: 'You already have access to this record.',
  share_level_too_high: 'You can only give the access you have.',
  share_expiry_invalid: 'Choose an end date after today and within a year.',
  share_limit_reached:
    'This record is shared with 25 people or groups already. Remove one to add another.',
  share_chain_too_long: 'This record has been passed on too many times to share it further.',
  share_exists: 'This person already has access to this record.',
}

/** The refusals answered 409: the record's state, not the request, refuses them. */
const CONFLICTS: ReadonlySet<ShareRefusal> = new Set(['share_limit_reached', 'share_exists'])

const UNKNOWN_GROUP_MESSAGE = 'No group in this app has that name.'

/**
 * Events per person within a rolling hour, in this process, under a ceiling.
 * `take` claims a slot at once (or answers when the next one frees), so two
 * requests at the same moment can never both take the last one; `giveBack`
 * returns a slot whose request did not count.
 */
export const createShareMintLedger = (
  now: () => number = Date.now,
  limit: number | undefined = undefined
) => {
  const ledger = new Map<string, readonly number[]>()
  const kept = (userId: string, at: number) =>
    (ledger.get(userId) ?? []).filter((t) => t > at - 3_600_000)
  const admit = (userId: string) => admitMint(ledger.get(userId) ?? [], now(), limit)
  const record = (userId: string) => {
    const at = now()
    ledger.set(userId, [...kept(userId, at), at])
    return at
  }
  return {
    admit,
    record,
    take: (userId: string) => {
      const admitted = admit(userId)
      return admitted.admitted ? { admitted: true as const, at: record(userId) } : admitted
    },
    giveBack: (userId: string, at: number) => {
      const events = ledger.get(userId) ?? []
      const index = events.indexOf(at)
      if (index >= 0) ledger.set(userId, events.toSpliced(index, 1))
    },
  }
}

/** The shares each person made or changed: only stored ones count. */
const mintLedger = createShareMintLedger()

/** The recipient lookups refused to each sharer: past ten in an hour, every share she names waits. */
const lookupMisses = createShareMintLedger(Date.now, SHARE_LOOKUP_MISSES_PER_HOUR)

/** An answer of the share routes: never stored by any cache. */
const noStore = (response: Response): Response => {
  response.headers.set('Cache-Control', 'no-store')
  return response
}

/** The records 404, the one answer of every dead or forbidden case. */
const missing = (c: Context): Response => noStore(notFound(c))

/** The signed-in caller with her role and groups now, or `undefined` for a visitor. */
const callerOf = (c: Context, app: App) => {
  const session = getSessionContext(c)
  return Effect.gen(function* () {
    if (session === undefined || isGuestSession(session.userId)) return undefined
    // effect-swallow: a role that cannot be read grants nothing (fail closed).
    const role = yield* Effect.orElseSucceed(getUserRole(session.userId, app), () => '')
    const groups = yield* getUserGroups(session.userId)
    const caller: ShareCaller = { userId: session.userId, role, groups }
    return caller
  })
}

/** The table and record a share route addresses, when they could exist. */
const targetOf = (c: Context, app: App): { table: Table; recordId: string } | undefined => {
  const table = findTableByIdOrName(app.tables, c.req.param('tableId') ?? '')
  const recordId = c.req.param('recordId') ?? ''
  if (table === undefined || !declaresShare(table)) return undefined
  return isRecordKeyShaped(recordId, table, app.auth?.scopeTables) ? { table, recordId } : undefined
}

/** A refusal as its 400 (or 409) envelope. */
const refusalResponse = (c: Context, code: ShareRefusal, group: boolean): Response =>
  noStore(
    c.json(
      {
        success: false,
        error: code,
        message:
          group && code === 'share_recipient_unknown'
            ? UNKNOWN_GROUP_MESSAGE
            : REFUSAL_MESSAGES[code],
        code: CONFLICTS.has(code) ? 'CONFLICT' : 'VALIDATION_ERROR',
      },
      CONFLICTS.has(code) ? 409 : 400
    )
  )

/** Run one share route's program for a signed-in caller on an addressable record. */
const onRecord = (
  c: Context,
  app: App,
  run: (
    caller: ShareCaller,
    target: { table: Table; recordId: string }
  ) => Effect.Effect<Response, unknown, RequestServices>
) => {
  // A table that does not share, and a caller with no account, meet the records 404 alike.
  const target = targetOf(c, app)
  if (target === undefined || getSessionContext(c) === undefined) {
    return Promise.resolve(missing(c))
  }
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.flatMap(callerOf(c, app), (caller) =>
        caller === undefined ? Effect.succeed(missing(c)) : run(caller, target)
      )
    ).pipe(Effect.map(noStore))
  )
}

/** Turn a program's outcome into the route's answer. */
const answer = <A>(
  c: Context,
  outcome: ShareOutcome<A>,
  done: (value: A) => Response
): Response => {
  if (outcome.kind === 'not-found') return missing(c)
  if (outcome.kind === 'refused') return refusalResponse(c, outcome.code, outcome.group === true)
  return done(outcome.value)
}

/** `GET /api/tables/{table}/records/{id}/shares`. */
export const handleListRecordShares = (c: Context, app: App) =>
  onRecord(c, app, (caller, { table, recordId }) =>
    Effect.map(listRecordSharesProgram(app, table, recordId, caller), (outcome) =>
      answer(c, outcome, (value) => shapedJson(c, value, recordShareListResponseSchema))
    )
  )

/** A body that is no valid share request, as the records API answers one. */
const invalidBody = (
  c: Context,
  message = 'Name exactly one of email and group, and a level.'
): Response =>
  noStore(
    c.json(
      {
        success: false,
        message,
        code: 'VALIDATION_ERROR',
      },
      400
    )
  )

/** `POST /api/tables/{table}/records/{id}/shares`. */
export const handleMintRecordShare = async (c: Context, app: App) => {
  const { decoded, unknownName } = await decodeJsonBody(c, createRecordShareRequestSchema)
  return onRecord(c, app, (caller, { table, recordId }) => {
    if (!decoded.success) return Effect.succeed(invalidBody(c, unknownName?.message))
    const request = decoded.data
    if ((request.email === undefined) === (request.group === undefined)) {
      return Effect.succeed(invalidBody(c))
    }
    // Past ten refused lookups in an hour, every share naming a recipient waits alike.
    const guessing = lookupMisses.admit(caller.userId)
    if (!guessing.admitted) return Effect.succeed(tooMany(c, guessing.retryAfter))
    // The slot is taken before the program runs, so concurrent mints cannot pass the ceiling.
    const slot = mintLedger.take(caller.userId)
    if (!slot.admitted) return Effect.succeed(tooMany(c, slot.retryAfter))
    return Effect.gen(function* () {
      const outcome = yield* mintRecordShareProgram({ app, table, recordId, caller }, request).pipe(
        Effect.tapCause(() => Effect.sync(() => mintLedger.giveBack(caller.userId, slot.at)))
      )
      // Only a stored share counts: a refused one gives its slot back.
      if (outcome.kind !== 'done') mintLedger.giveBack(caller.userId, slot.at)
      // An address no account holds is a refused lookup; a group name is config, not a guess.
      const missed = outcome.kind === 'refused' && outcome.code === 'share_recipient_unknown'
      if (missed && request.group === undefined) lookupMisses.record(caller.userId)
      if (outcome.kind === 'done') {
        yield* notifyOnMint(app, { table, recordId, caller, made: outcome.value, request })
      }
      return answer(c, outcome, (made: ShareMade) =>
        shapedJson(c, { share: made.share }, recordShareResponseSchema, made.created ? 201 : 200)
      )
    })
  })
}

/** The answer past the hourly ceiling. */
const tooMany = (c: Context, retryAfter: number): Response => {
  const response = c.json(
    {
      success: false,
      message: 'Too many shares made or changed in the last hour. Try again later.',
      code: 'RATE_LIMITED',
    },
    429
  )
  response.headers.set('Retry-After', String(retryAfter))
  return noStore(response)
}

/** Mail a person recipient once her share is stored, unless the sharer said not to. */
const notifyOnMint = (
  app: App,
  input: Parameters<typeof notifyShareRecipient>[1] & {
    readonly request: { readonly notify?: boolean | undefined; readonly page?: string | undefined }
  }
) =>
  input.request.notify === false || input.made.recipientUserId === undefined
    ? Effect.void
    : notifyShareRecipient(app, input)

/** `DELETE /api/tables/{table}/records/{id}/shares/{shareId}`. */
export const handleRemoveRecordShare = (c: Context, app: App) =>
  onRecord(c, app, (caller, { table, recordId }) =>
    Effect.map(
      removeRecordShareProgram({ app, table, recordId, caller }, c.req.param('shareId') ?? ''),
      (outcome) => answer(c, outcome, () => noStore(c.body(null, 204)))
    )
  )

/** `GET /api/shares`: the live shares naming the caller. */
export const handleListReceivedShares = (c: Context, app: App) => {
  if (getSessionContext(c) === undefined) return Promise.resolve(noStore(unauthorized(c)))
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.flatMap(callerOf(c, app), (caller) =>
        caller === undefined
          ? Effect.succeed(shapedJson(c, { shares: [] }, receivedRecordShareListResponseSchema))
          : Effect.map(listReceivedSharesProgram(app, caller, 'this record'), (shares) =>
              shapedJson(c, { shares }, receivedRecordShareListResponseSchema)
            )
      )
    ).pipe(Effect.map(noStore))
  )
}
