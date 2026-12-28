/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a share of one record gives, judged AT THIS REQUEST.
 *
 * A share gives at most what its sharer holds on the record now: her account
 * active, her current role and groups, the table's rules, the row rule judged
 * for her, the record out of the trash, and the table's `permissions.share`
 * still admitting her. Nothing is frozen at mint, so a demoted, banned or
 * removed sharer, a row rule that stops passing for her or a record put in the
 * trash ends or narrows every share she made at the next request, and
 * restoring her or the record brings it back.
 */

import { Clock, Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import {
  RecordShareRepository,
  type ShareHolder,
  type StoredRecordShare,
} from '@/application/ports/repositories/tables/record-share-repository'
import { asColleague } from '@/application/use-cases/tables/caller-reach'
import { synthesizeCallerSession } from '@/application/use-cases/tables/list-records-as-caller'
import { resolveAuthorizationCaller } from '@/application/use-cases/tables/permissions/authorization-caller'
import {
  authorizeRead,
  authorizeUpdate,
} from '@/application/use-cases/tables/permissions/authorize-record-verbs'
import { rawGetRecordProgram } from '@/application/use-cases/tables/read-record-programs'
import { getUserGroups } from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import {
  hasOperationPermission,
  hasSharePermission,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { declaresShare } from '@/domain/models/app/tables/record-share-rule-service'
import {
  liveShareOperations,
  type ShareFieldReader,
  type ShareOperation,
  type SharerOperations,
} from '@/domain/models/app/tables/record-share-service'
import { readStoredValues } from '@/domain/models/app/tables/stored-value-service'
import type { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App, Table } from '@/domain/models/app'

/** The services judging a share needs. */
type AccessRequirements =
  | AuthRepository
  | OrganizationRepository
  | RecordShareRepository
  | TableRepository
  | DataSourceRepository
  | OrganizationBoundary

/** A sharer as a request judges her: who she is now, and what she holds on the record. */
export interface LiveSharer extends HeldOnRecord {
  readonly userId: string
}

/** The access one live share gives its recipient on one record now. */
export interface ShareAccess {
  readonly share: StoredRecordShare
  readonly operations: ReadonlySet<ShareOperation>
  readonly sharer: LiveSharer
}

const NOTHING: SharerOperations = new Set()

/** The session the sharer's rules are judged with: hers, made for this judgement only. */
const sharerSession = (userId: string) =>
  synthesizeCallerSession(userId, { id: `record-share:${userId}`, token: '' })

/**
 * What one person holds on the record. Nothing here is ever installed on a
 * request: it only computes the grant a share gives the person below her.
 */
export interface HeldOnRecord {
  readonly held: SharerOperations
  /** Her own field reader. */
  readonly reader: ShareFieldReader
  /**
   * Every person whose access her operations pass through: herself, then each
   * sharer up the chain of shares she holds it by. A field shows only when all
   * of them may read it.
   */
  readonly chain: readonly ShareFieldReader[]
  /**
   * The accounts whose own rights give the `update` she holds, up the chain: a
   * change through a share must stay inside their row rule, before and after.
   */
  readonly updateHolders: readonly string[]
}

/** How many shares deep a share made by a recipient is followed. */
const SHARE_CHAIN_DEPTH = 3

const inactive: HeldOnRecord = {
  held: NOTHING,
  reader: { role: '', groups: [] },
  chain: [],
  updateHolders: [],
}

/**
 * What `userId` holds on the record by her own account: an inactive account,
 * a record not found or in the trash, and a table she may no longer read all
 * hold nothing.
 */
const ownOperations = (app: App, table: Table, userId: string, recordId: string) =>
  Effect.gen(function* () {
    const auth = yield* AuthRepository
    // effect-swallow: an account that cannot be judged holds nothing (fail closed).
    const active = yield* Effect.orElseSucceed(auth.isActiveUser(userId), () => false)
    if (!active) return { active: false, held: NOTHING, reader: inactive.reader }
    // effect-swallow: a role that cannot be read grants nothing (fail closed).
    const role = yield* Effect.orElseSucceed(getUserRole(userId, app), () => '')
    const groups = yield* getUserGroups(userId)
    const reader: ShareFieldReader = { role, groups, adminEquivalent: isAdminEquivalent(role, app) }
    const session = sharerSession(userId)
    // effect-swallow: a row that cannot be read is no record to share (fail closed).
    const row = yield* Effect.orElseSucceed(
      rawGetRecordProgram(session, table.name, recordId, app),
      () => null
    )
    if (row === null) return { active: true, held: NOTHING, reader }
    const caller = yield* resolveAuthorizationCaller(
      session,
      { userRole: role, userGroups: groups },
      table,
      app
    )
    const read = yield* authorizeRead(table, caller, readStoredValues(table, row))
    if (read._tag !== 'Allowed') return { active: true, held: NOTHING, reader }
    const update = yield* authorizeUpdate(table, caller, {
      kind: 'record',
      session,
      tableName: table.name,
      recordId,
      app,
    })
    const operations: readonly ShareOperation[] = [
      'read',
      ...(hasOperationPermission('comment', table, { role, groups }, app)
        ? ['comment' as const]
        : []),
      ...(update._tag === 'Allowed' ? ['update' as const] : []),
      ...(hasSharePermission(table, reader) ? ['share' as const] : []),
    ]
    return { active: true, held: new Set(operations) as SharerOperations, reader }
  }).pipe(asColleague(app, userId))

/** What `userId` holds on the record by her own account alone, no share counted. */
export const ownHeldOnRecord = (app: App, table: Table, userId: string, recordId: string) =>
  Effect.map(ownOperations(app, table, userId, recordId), (own) => own.held).pipe(
    Effect.withSpan('tables.record-share.own-held')
  )

/**
 * Whether a change keeps the record inside the row rule of every account whose
 * own rights give the update: her read and write halves pass on the record as
 * it stands and as it would be written. No such account, no change.
 */
export const changeStaysInside = (
  app: App,
  table: Table,
  target: {
    readonly recordId: string
    readonly holders: readonly string[]
    readonly change: Readonly<Record<string, unknown>>
  }
): Effect.Effect<boolean, never, AccessRequirements> =>
  Effect.gen(function* () {
    if (target.holders.length === 0) return false
    const verdicts = yield* Effect.forEach(
      target.holders,
      (userId) => holderKeepsChange(app, table, { ...target, userId }),
      { concurrency: 1 }
    )
    return verdicts.every(Boolean)
  }).pipe(Effect.withSpan('tables.record-share.change-stays-inside'))

/** One holder's row rule, judged on the record before and after the change. */
const holderKeepsChange = (
  app: App,
  table: Table,
  target: {
    readonly userId: string
    readonly recordId: string
    readonly change: Readonly<Record<string, unknown>>
  }
) =>
  Effect.gen(function* () {
    const { userId, recordId, change } = target
    // effect-swallow: a role that cannot be read keeps nothing (fail closed).
    const role = yield* Effect.orElseSucceed(getUserRole(userId, app), () => '')
    const groups = yield* getUserGroups(userId)
    const session = sharerSession(userId)
    // effect-swallow: a row that cannot be read is no record to change (fail closed).
    const row = yield* Effect.orElseSucceed(
      rawGetRecordProgram(session, table.name, recordId, app),
      () => null
    )
    if (row === null) return false
    const caller = yield* resolveAuthorizationCaller(
      session,
      { userRole: role, userGroups: groups },
      table,
      app
    )
    const update = yield* authorizeUpdate(table, caller, {
      ...{ kind: 'record', session, tableName: table.name, recordId, app },
      change: { ...change },
    })
    if (update._tag !== 'Allowed') return false
    const after = yield* authorizeRead(
      table,
      caller,
      readStoredValues(table, { ...row, ...change })
    )
    return after._tag === 'Allowed'
  }).pipe(asColleague(app, target.userId))

const isSubset = (inner: ReadonlySet<ShareOperation>, outer: ReadonlySet<ShareOperation>) =>
  [...inner].every((operation) => outer.has(operation))

/**
 * The widest access a person holds on the record through the live shares
 * naming her, each judged one level further up the chain.
 */
const upstreamAccess = (
  app: App,
  table: Table,
  person: {
    readonly userId: string
    readonly recordId: string
    readonly groups: readonly string[]
    readonly depth: number
    readonly seen: ReadonlySet<string>
  }
) =>
  Effect.gen(function* () {
    const { userId, recordId, groups, depth, seen } = person
    const repo = yield* RecordShareRepository
    // effect-swallow: a share that cannot be read gives nothing (fail closed).
    const naming = yield* Effect.orElseSucceed(
      repo.listNaming({ userId, groups }, table.name),
      () => []
    )
    const upstream = naming.filter(
      (share) => share.recordId === recordId && !seen.has(share.sharedBy)
    )
    const now = yield* Clock.currentTimeMillis
    const inner = yield* Effect.forEach(
      upstream,
      (share) =>
        Effect.map(
          sharerOperations(app, table, {
            userId: share.sharedBy,
            recordId,
            depth: depth - 1,
            visited: seen,
          }),
          (sharer) => ({
            sharer,
            operations: liveShareOperations(
              { level: share.level, expiresAt: share.expiresAt?.getTime() ?? null },
              sharer.held,
              now
            ),
          })
        ),
      { concurrency: 1 }
    )
    return inner.toSorted((a, b) => b.operations.size - a.operations.size)[0]
  })

/**
 * What `userId` holds on the record now: by her own account, and through the
 * live shares naming her (a `full` recipient shares further), each capped by
 * its own sharer in turn. Followed {@link SHARE_CHAIN_DEPTH} shares deep, never
 * through a person already on the chain.
 */
export const sharerOperations = (
  app: App,
  table: Table,
  person: {
    readonly userId: string
    readonly recordId: string
    readonly depth?: number
    readonly visited?: ReadonlySet<string>
  }
): Effect.Effect<HeldOnRecord, never, AccessRequirements> =>
  Effect.gen(function* () {
    const { userId, recordId, depth = SHARE_CHAIN_DEPTH, visited = new Set<string>() } = person
    const own = yield* ownOperations(app, table, userId, recordId)
    if (!own.active) return inactive
    const updateHolders = own.held.has('update') ? [userId] : []
    const alone: HeldOnRecord = { ...own, chain: [own.reader], updateHolders }
    if (depth === 0 || !declaresShare(table)) return alone
    const best = yield* upstreamAccess(app, table, {
      userId,
      recordId,
      groups: own.reader.groups,
      depth,
      seen: new Set([...visited, userId]),
    })
    return withUpstream(alone, best)
  }).pipe(Effect.withSpan('tables.record-share.sharer-operations'))

/** What a person holds once the best share naming her is added to her own access. */
const withUpstream = (
  alone: HeldOnRecord,
  best: { readonly sharer: HeldOnRecord; readonly operations: SharerOperations } | undefined
): HeldOnRecord => {
  if (best === undefined || best.operations.size === 0) return alone
  if (alone.held.has('read') && isSubset(best.operations, alone.held)) return alone
  return {
    held: new Set<ShareOperation>([...alone.held, ...best.operations]),
    reader: alone.reader,
    chain: [alone.reader, ...best.sharer.chain],
    updateHolders: alone.updateHolders.length > 0 ? alone.updateHolders : best.sharer.updateHolders,
  }
}

/** The live access of one stored share, `undefined` when it gives nothing now. */
export const accessOfShare = Effect.fn('tables.record-share.access-of-share')(function* (
  app: App,
  table: Table,
  share: StoredRecordShare
) {
  const sharer = yield* sharerOperations(app, table, {
    userId: share.sharedBy,
    recordId: share.recordId,
  })
  const now = yield* Clock.currentTimeMillis
  const operations = liveShareOperations(
    { level: share.level, expiresAt: share.expiresAt?.getTime() ?? null },
    sharer.held,
    now
  )
  if (operations.size === 0) return undefined
  const access: ShareAccess = { share, operations, sharer: { userId: share.sharedBy, ...sharer } }
  return access
})

/** The live accesses of several shares, in their order, the dead ones left out. */
export const liveAccesses = (app: App, table: Table, shares: readonly StoredRecordShare[]) =>
  Effect.map(
    Effect.forEach(shares, (share) => accessOfShare(app, table, share), { concurrency: 1 }),
    (accesses) => accesses.filter((access): access is ShareAccess => access !== undefined)
  ).pipe(Effect.withSpan('tables.record-share.live-accesses'))

/**
 * The widest live access the holder has to one record through a share, or
 * `undefined`: none on a table that declares no `share`, and none for a
 * share that gives nothing now.
 */
export const shareAccessFor = Effect.fn('tables.record-share.access-for')(function* (
  app: App,
  table: Table,
  recordId: string,
  holder: ShareHolder
) {
  if (!declaresShare(table)) return undefined
  const repo = yield* RecordShareRepository
  // effect-swallow: a share that cannot be read gives nothing (fail closed).
  const shares = yield* Effect.orElseSucceed(repo.listNaming(holder, table.name), () => [])
  const own = shares.filter((share) => share.recordId === recordId)
  const accesses = yield* liveAccesses(app, table, own)
  return accesses.toSorted((a, b) => b.operations.size - a.operations.size)[0]
})

/** Every record of the table the holder reads through a live share, each with its access. */
export const sharedRecordAccesses = Effect.fn('tables.record-share.shared-record-accesses')(
  function* (app: App, table: Table, holder: ShareHolder) {
    if (!declaresShare(table)) return []
    const repo = yield* RecordShareRepository
    // effect-swallow: a share that cannot be read gives nothing (fail closed).
    const shares = yield* Effect.orElseSucceed(repo.listNaming(holder, table.name), () => [])
    const accesses = yield* liveAccesses(app, table, shares)
    const best = accesses.reduce<ReadonlyMap<string, ShareAccess>>((byRecord, access) => {
      const kept = byRecord.get(access.share.recordId)
      return kept !== undefined && kept.operations.size >= access.operations.size
        ? byRecord
        : new Map([...byRecord, [access.share.recordId, access]])
    }, new Map())
    return [...best.values()]
  }
)
