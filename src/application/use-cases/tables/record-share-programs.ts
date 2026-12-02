/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The programs behind the record-share routes: list a record's shares, share
 * it (or change the share a recipient holds), remove a share, and list the
 * shares naming the caller.
 *
 * Every refusal that would tell whether a record, a table's sharing or a share
 * exists answers `not-found`, which the routes turn into the records 404. A
 * refusal of a request the caller may make is a named code instead.
 */

import { Clock, Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import {
  RecordShareRepository,
  type StoredRecordShare,
} from '@/application/ports/repositories/tables/record-share-repository'
import { synthesizeCallerSession } from '@/application/use-cases/tables/list-records-as-caller'
import { rawGetRecordProgram } from '@/application/use-cases/tables/read-record-programs'
import { sharerOperations } from '@/application/use-cases/tables/record-share-access'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { declaresShare } from '@/domain/models/app/tables/record-share-rule-service'
import {
  isFieldReadableByAll,
  highestGivableLevel,
  isShareExpiryValid,
  mayChangeShare,
  mayGiveLevel,
  SHARE_CHAIN_LINKS,
  type ShareFieldReader,
  type ShareLevel,
  type ShareOperation,
} from '@/domain/models/app/tables/record-share-service'
import type { RecordShare } from '@/domain/models/api/tables/shares'
import type { App, Table } from '@/domain/models/app'

/** The most live shares one record holds. */
export const SHARES_PER_RECORD = 25

/** The signed-in person a share route judges. */
export interface ShareCaller {
  readonly userId: string
  readonly role: string
  readonly groups: readonly string[]
}

/** A refusal the caller may be told. */
export type ShareRefusal =
  | 'share_recipient_unknown'
  | 'share_recipient_self'
  | 'share_level_too_high'
  | 'share_expiry_invalid'
  | 'share_limit_reached'
  | 'share_chain_too_long'
  | 'share_exists'

/** What a share route answers, before it becomes a response. */
export type ShareOutcome<A> =
  | { readonly kind: 'not-found' }
  | { readonly kind: 'refused'; readonly code: ShareRefusal; readonly group?: boolean }
  | { readonly kind: 'done'; readonly value: A }

const NOT_FOUND = { kind: 'not-found' } as const

export const readerOf = (app: App, caller: ShareCaller): ShareFieldReader => ({
  role: caller.role,
  groups: caller.groups,
  adminEquivalent: isAdminEquivalent(caller.role, app),
})

/**
 * What the caller holds on the record now, on her own and through a live
 * share naming her, when she may list and change its shares: she reads it and
 * holds `share` on it, on her own (`permissions.share`) or through a `full`
 * share. A table that declares no `share` lists nobody's.
 */
const sharingHolding = (app: App, table: Table, recordId: string, caller: ShareCaller) =>
  Effect.map(sharerOperations(app, table, { userId: caller.userId, recordId }), (holding) =>
    declaresShare(table) && holding.held.has('read') && holding.held.has('share')
      ? holding
      : undefined
  )

/** {@link sharingHolding}, as the operations she holds. */
const sharingHolds = (app: App, table: Table, recordId: string, caller: ShareCaller) =>
  Effect.map(sharingHolding(app, table, recordId, caller), (holding) => holding?.held)

/** The record's label: its first single-line-text field both people may read. */
export const recordLabelFor = Effect.fn('tables.record-share.label')(function* (
  app: App,
  table: Table,
  recordId: string,
  people: readonly ShareFieldReader[]
) {
  const session = synthesizeCallerSession(undefined, { id: 'record-share-label', token: '' })
  // effect-swallow: a record whose row cannot be read is labelled generically.
  const row = yield* Effect.orElseSucceed(
    rawGetRecordProgram(session, table.name, recordId, app),
    () => null
  )
  const field = table.fields.find(
    (candidate) =>
      candidate.type === 'single-line-text' &&
      isFieldReadableByAll(app, table.name, people, candidate.name) &&
      typeof row?.[candidate.name] === 'string' &&
      String(row[candidate.name]).length > 0
  )
  return field === undefined ? undefined : String(row?.[field.name])
})

const iso = (date: Readonly<Date> | null): string | null =>
  date === null ? null : date.toISOString()

/** The caller, as {@link mayChangeShare} judges her. */
type Changer = Parameters<typeof mayChangeShare>[1]

/** The shares as the record's list answers them, the ones past their end date left out. */
const toWireShares = (shares: readonly StoredRecordShare[], now: number, changer?: Changer) =>
  Effect.gen(function* () {
    const live = shares.filter(
      (share) => share.expiresAt === null || share.expiresAt.getTime() > now
    )
    const auth = yield* AuthRepository
    const ids = [
      ...new Set(
        live.flatMap((share) => [
          share.sharedBy,
          ...(share.recipientUserId ? [share.recipientUserId] : []),
        ])
      ),
    ]
    // effect-swallow: an account that cannot be named is named by nothing.
    const contacts = yield* Effect.orElseSucceed(auth.findUserContactsByIds(ids), () => new Map())
    return live.flatMap((share): readonly RecordShare[] => {
      const recipient =
        share.recipientUserId === null
          ? { kind: 'group' as const, name: share.recipientGroup ?? '' }
          : {
              kind: 'user' as const,
              email: contacts.get(share.recipientUserId)?.email ?? '',
              name: contacts.get(share.recipientUserId)?.name ?? '',
            }
      return [
        {
          id: share.id,
          recipient,
          level: share.level,
          expiresAt: iso(share.expiresAt),
          sharedBy: { name: contacts.get(share.sharedBy)?.name ?? '' },
          createdAt: share.createdAt.toISOString(),
          ...(changer === undefined ? {} : { canChange: mayChangeShare(share, changer) }),
        },
      ]
    })
  })

/** `GET …/records/{id}/shares`: the record's live shares, to who may share it now. */
export const listRecordSharesProgram = Effect.fn('tables.record-share.list')(function* (
  app: App,
  table: Table,
  recordId: string,
  caller: ShareCaller
) {
  const holding = yield* sharingHolding(app, table, recordId, caller)
  if (holding === undefined) return NOT_FOUND
  const repo = yield* RecordShareRepository
  const stored = yield* repo.listForRecord(table.name, recordId)
  const changer = { userId: caller.userId, adminEquivalent: isAdminEquivalent(caller.role, app) }
  const shares = yield* toWireShares(stored, yield* Clock.currentTimeMillis, changer)
  const maxLevel = highestGivableLevel(holding.held, holding.chain.length)
  return {
    kind: 'done' as const,
    value: { shares, canShare: true, ...(maxLevel === undefined ? {} : { maxLevel }) },
  }
})

/** What a share asks for, decoded. */
export interface ShareRequest {
  readonly email?: string | undefined
  readonly group?: string | undefined
  readonly level: ShareLevel
  readonly expiresAt?: string | undefined
}

/** The account or group a request names, or why it is refused. */
const recipientOf = (app: App, caller: ShareCaller, request: ShareRequest) =>
  Effect.gen(function* () {
    if (request.group !== undefined) {
      const declared = (app.auth?.groups ?? []).some((group) => group.name === request.group)
      return declared
        ? { kind: 'group' as const, group: request.group }
        : ({ kind: 'refused', code: 'share_recipient_unknown', group: true } as const)
    }
    const email = (request.email ?? '').trim().toLowerCase()
    const auth = yield* AuthRepository
    const found = yield* auth.findUserIdsByEmails([email])
    const userId = found.get(email)
    if (userId === undefined) return { kind: 'refused', code: 'share_recipient_unknown' } as const
    if (userId === caller.userId) return { kind: 'refused', code: 'share_recipient_self' } as const
    return { kind: 'user' as const, userId, email }
  })

/** A share made or changed: the stored row, whether it is new, and the recipient's account. */
export interface ShareMade {
  readonly share: RecordShare
  readonly created: boolean
  readonly recipientUserId: string | undefined
}

/** Whether the request's end date is refused, judged at `now`. */
const expiryRefused = (request: ShareRequest, now: number): boolean =>
  request.expiresAt !== undefined && !isShareExpiryValid(Date.parse(request.expiresAt), now)

/** The live shares of one record, counted. */
const liveCount = (shares: readonly StoredRecordShare[], now: number) =>
  shares.filter((share) => share.expiresAt === null || share.expiresAt.getTime() > now).length

/** The record a share route addresses, and who asks. */
export interface ShareTarget {
  readonly app: App
  readonly table: Table
  readonly recordId: string
  readonly caller: ShareCaller
}

type Recipient =
  | { readonly kind: 'user'; readonly userId: string; readonly email: string }
  | { readonly kind: 'group'; readonly group: string }

/**
 * The first refusal of a share request judged before any recipient is looked
 * up, at `now`: the level against what she holds, how far the record has been
 * passed on, then the end date.
 */
const requestRefusal = (
  request: ShareRequest,
  holding: { readonly held: ReadonlySet<ShareOperation>; readonly chain: readonly unknown[] },
  now: number
): ShareRefusal | undefined => {
  if (!mayGiveLevel(request.level, holding.held)) return 'share_level_too_high'
  if (holding.chain.length > SHARE_CHAIN_LINKS) return 'share_chain_too_long'
  return expiryRefused(request, now) ? 'share_expiry_invalid' : undefined
}

/** The row a share request stores, as a new share: the store changes the recipient's own instead. */
const rowFor = (
  target: ShareTarget,
  input: { readonly recipient: Recipient; readonly request: ShareRequest; readonly now: number }
): StoredRecordShare => {
  const { recipient, request, now } = input
  const at = new Date(now)
  return {
    id: crypto.randomUUID(),
    tableName: target.table.name,
    recordId: target.recordId,
    recipientUserId: recipient.kind === 'user' ? recipient.userId : null,
    recipientGroup: recipient.kind === 'group' ? recipient.group : null,
    createdAt: at,
    level: request.level,
    expiresAt: request.expiresAt === undefined ? null : new Date(request.expiresAt),
    sharedBy: target.caller.userId,
    updatedAt: at,
  }
}

/** Write the activity entry of a share made or changed. */
const recordShareActivity = (target: ShareTarget, row: StoredRecordShare, recipient: Recipient) =>
  Effect.flatMap(RecordShareRepository, (repo) =>
    repo.recordActivity({
      action: 'share',
      tableName: target.table.name,
      recordId: target.recordId,
      userId: target.caller.userId,
      changes: {
        recipient: recipient.kind === 'user' ? recipient.email : recipient.group,
        recipientKind: recipient.kind,
        level: row.level,
        expiresAt: iso(row.expiresAt),
      },
    })
  )

/**
 * Whether the request names a recipient who already holds a share of the
 * record, judged from the record's own shares alone (no address is looked up
 * in the app's accounts): a full record still takes a change of one of them.
 */
const namesHolderOf = (stored: readonly StoredRecordShare[], request: ShareRequest) =>
  Effect.gen(function* () {
    if (request.group !== undefined) {
      return stored.some((share) => share.recipientGroup === request.group)
    }
    const email = (request.email ?? '').trim().toLowerCase()
    const ids = stored.flatMap((share) => (share.recipientUserId ? [share.recipientUserId] : []))
    if (ids.length === 0) return false
    const auth = yield* AuthRepository
    // effect-swallow: a recipient who cannot be named names no one here.
    const contacts = yield* Effect.orElseSucceed(auth.findUserContactsByIds(ids), () => new Map())
    return [...contacts.values()].some((contact) => contact.email.toLowerCase() === email)
  })

/** Whether the record holds its most live shares already and the request names none of their recipients. */
const recordFull = (target: ShareTarget, request: ShareRequest, now: number) =>
  Effect.gen(function* () {
    const repo = yield* RecordShareRepository
    const stored = yield* repo.listForRecord(target.table.name, target.recordId)
    if (liveCount(stored, now) < SHARES_PER_RECORD) return false
    return !(yield* namesHolderOf(stored, request))
  })

/**
 * `POST …/records/{id}/shares`: share the record, or change the share the same
 * recipient already holds (its level and end date, and `shared_by` becomes the
 * caller, whose access now caps it). It is judged in this order: the level
 * against what the caller holds (and how far the record was passed on), the
 * end date, the record's bound, and only then the recipient. A share someone
 * else made is changed only by an admin: anyone else is answered
 * `share_exists`. The bound and the store are one transaction.
 */
export const mintRecordShareProgram = Effect.fn('tables.record-share.mint')(function* (
  target: ShareTarget,
  request: ShareRequest
) {
  const { app, table, recordId, caller } = target
  const holding = yield* sharingHolding(app, table, recordId, caller)
  if (holding === undefined) return NOT_FOUND
  const now = yield* Clock.currentTimeMillis
  const refusal = requestRefusal(request, holding, now)
  if (refusal !== undefined) return { kind: 'refused', code: refusal } as const
  if (yield* recordFull(target, request, now)) {
    return { kind: 'refused', code: 'share_limit_reached' } as const
  }
  const recipient = yield* recipientOf(app, caller, request)
  if (recipient.kind === 'refused') return recipient
  const changer = { userId: caller.userId, adminEquivalent: isAdminEquivalent(caller.role, app) }
  const repo = yield* RecordShareRepository
  const stored = yield* repo.storeWithinBound({
    row: rowFor(target, { recipient, request, now }),
    bound: SHARES_PER_RECORD,
    now: new Date(now),
    mayChange: (existing) => mayChangeShare(existing, changer),
  })
  if (stored.kind === 'full') return { kind: 'refused', code: 'share_limit_reached' } as const
  if (stored.kind === 'exists') return { kind: 'refused', code: 'share_exists' } as const
  yield* recordShareActivity(target, stored.row, recipient)
  const [share] = yield* toWireShares([stored.row], now)
  const made: ShareMade = {
    share: share as RecordShare,
    created: stored.created,
    recipientUserId: recipient.kind === 'user' ? recipient.userId : undefined,
  }
  return { kind: 'done' as const, value: made }
})

/**
 * `DELETE …/records/{id}/shares/{shareId}`: remove one share of the record. Its
 * sharer, its person recipient (« Leave »), and whoever may list the record's
 * shares may; anyone else is answered as for a share that does not exist.
 */
export const removeRecordShareProgram = Effect.fn('tables.record-share.remove')(function* (
  target: ShareTarget,
  shareId: string
) {
  const { app, table, recordId, caller } = target
  if (!declaresShare(table)) return NOT_FOUND
  const repo = yield* RecordShareRepository
  const stored = yield* repo.listForRecord(table.name, recordId)
  const share = stored.find((candidate) => candidate.id === shareId)
  if (share === undefined) return NOT_FOUND
  const own = share.sharedBy === caller.userId || share.recipientUserId === caller.userId
  const lists = own ? true : (yield* sharingHolds(app, table, recordId, caller)) !== undefined
  if (!lists) return NOT_FOUND
  yield* repo.remove(share.id)
  const auth = yield* AuthRepository
  // effect-swallow: a recipient who cannot be named is recorded by her account id.
  const email =
    share.recipientUserId === null
      ? undefined
      : yield* Effect.orElseSucceed(auth.findUserEmailById(share.recipientUserId), () => undefined)
  yield* repo.recordActivity({
    action: 'unshare',
    tableName: table.name,
    recordId,
    userId: caller.userId,
    changes: {
      recipient: share.recipientGroup ?? email ?? share.recipientUserId,
      recipientKind: share.recipientGroup === null ? 'user' : 'group',
      level: share.level,
    },
  })
  return { kind: 'done' as const, value: undefined }
})
