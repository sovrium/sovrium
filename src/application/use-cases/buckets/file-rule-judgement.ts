/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A bucket's condition on each file, judged for one caller.
 *
 * The caller is resolved the way the records API resolves the reader of a
 * table's row rules (`loadCurrentUserContext`): her account role, whether it
 * is admin-equivalent, and whatever the condition reads about her (her email,
 * her assignments, her attributes). The engine's reserved ids (nobody signed
 * in, the guest placeholder, the system actor) only ever narrow: such a caller
 * is judged as a signed-out visitor, in whose context no `$currentUser` value
 * resolves, and nothing is looked up for her. The engine's own freedom comes
 * from its call sites, never from an id: a run nobody started is open before
 * any judgement, an engine write is recognised by its writer, and an engine
 * reader supplies an admin-equivalent role in code. The decision
 * itself is the domain's (`permitsBucketFileUnderRule`), so every door judges
 * the same file the same way.
 */

import { Effect } from 'effect'
import {
  StorageService,
  isStorageObjectNotFound,
} from '@/application/ports/services/storage-service'
import {
  loadCurrentUserContext,
  toSessionProjection,
} from '@/application/use-cases/tables/permissions/row-level-enforcement'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import {
  GUEST_USER_ID,
  isGuestSession,
  isSystemSession,
} from '@/domain/models/app/auth/guest-session'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles/role'
import {
  bucketFileRowRules,
  bucketFileRuleContext,
  declaresBucketFileRule,
  permitsBucketFileUnderRule,
  type BucketFileFacts,
  type BucketFileRuleAction,
} from '@/domain/models/app/buckets/bucket-file-rule-service'
import { signedOutContext } from '@/domain/models/app/tables/row-level-evaluator-service'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { StorageError } from '@/application/ports/services/storage-service'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'
import type {
  CurrentUserContext,
  ReaderFacts,
} from '@/domain/models/app/tables/row-level-evaluator-service'

/** Who a file condition is judged for: the signed-in account, or nobody. */
export interface BucketFileRuleCaller {
  readonly app: App
  readonly bucket: Bucket
  /** The signed-in account; `undefined` (or the guest placeholder) is a visitor. */
  readonly userId: string | undefined
  /** Her account role, when the door already knows it; otherwise it is looked up. */
  readonly role?: string | undefined
}

/**
 * Whether `userId` is one of the engine's reserved ids (nobody signed in, the
 * guest placeholder, the system actor) rather than an account. A reserved id
 * only ever narrows: it is never looked up, and it never makes its bearer the
 * engine.
 */
const isReservedId = (userId: string | undefined): boolean =>
  userId === undefined || isGuestSession(userId) || isSystemSession(userId)

/**
 * The context of a caller under a reserved id: unrestricted only when the door
 * itself supplies an admin-equivalent role in code (the engine's own readers
 * and writers say so where they are called), built without any read; a
 * signed-out visitor otherwise.
 */
const reservedIdFacts = (caller: BucketFileRuleCaller): ReaderFacts =>
  caller.role !== undefined && isAdminEquivalent(caller.role, caller.app)
    ? {
        userId: caller.userId ?? GUEST_USER_ID,
        email: undefined,
        role: caller.role,
        isUnrestricted: true,
        assignments: new Map(),
      }
    : signedOutContext(GUEST_USER_ID, SIGNED_OUT_VISITOR_ROLE)

/** The context a bucket's file conditions read about the caller. */
export const loadBucketFileRuleContext = (
  caller: BucketFileRuleCaller
): Effect.Effect<CurrentUserContext, AuthDatabaseError, AuthRepository | DataSourceRepository> =>
  Effect.gen(function* () {
    const { app, bucket, userId } = caller
    if (userId === undefined || isReservedId(userId)) {
      return bucketFileRuleContext(reservedIdFacts(caller))
    }
    const role = caller.role ?? (yield* getUserRole(userId, app))
    const projection = toSessionProjection(
      { userId },
      { role, isUnrestricted: isAdminEquivalent(role, app) }
    )
    return bucketFileRuleContext(
      yield* loadCurrentUserContext(projection, bucketFileRowRules(bucket))
    )
  }).pipe(Effect.withSpan('buckets.load-file-rule-context'))

/**
 * Whether the caller may perform `action` on a file whose facts are known
 * before it is stored: an upload, or an upload link. No condition admits.
 */
export const judgeBucketFileFacts = (
  caller: BucketFileRuleCaller,
  action: BucketFileRuleAction,
  facts: BucketFileFacts
): Effect.Effect<boolean, AuthDatabaseError, AuthRepository | DataSourceRepository> =>
  Effect.gen(function* () {
    if (!declaresBucketFileRule(caller.bucket, action)) return true
    const ctx = yield* loadBucketFileRuleContext(caller)
    return permitsBucketFileUnderRule(caller.bucket, action, facts, ctx)
  }).pipe(Effect.withSpan('buckets.judge-file-facts'))

/**
 * Whether the caller may perform `action` on the file the bucket stores at
 * `key`, judged against its catalogue row. No condition admits, and so does a
 * key the bucket does not hold: the operation then answers its own 404, which
 * is the answer a refusal gives too. Any other storage failure propagates, so
 * an outage is never mistaken for a file nobody may reach.
 */
export const judgeStoredBucketFile = (
  caller: BucketFileRuleCaller,
  action: BucketFileRuleAction,
  key: string
): Effect.Effect<
  boolean,
  StorageError | AuthDatabaseError,
  StorageService | AuthRepository | DataSourceRepository
> =>
  Effect.gen(function* () {
    if (!declaresBucketFileRule(caller.bucket, action)) return true
    const storage = yield* StorageService
    const found = yield* Effect.result(storage.getMetadata(key, caller.bucket.name))
    if (found._tag === 'Failure') {
      if (isStorageObjectNotFound(found.failure)) return true
      return yield* found.failure
    }
    const ctx = yield* loadBucketFileRuleContext(caller)
    return permitsBucketFileUnderRule(
      caller.bucket,
      action,
      { key, uploadedBy: found.success.uploadedBy, mimeType: found.success.contentType },
      ctx
    )
  }).pipe(Effect.withSpan('buckets.judge-stored-file'))

/**
 * Whether the bucket's download condition hides the file it stores at `key`
 * from the caller: what an upload door asks before it answers that a file is
 * stored there (a 409 or `conflict`), so it never tells a caller about a file
 * she could not download. No condition answers `false` without reading
 * anything, and so does a key the bucket does not hold (or holds as a write
 * still settling). A storage or account failure propagates: a judgement that
 * cannot be reached is an outage, never an answer.
 */
export const storedFileHiddenFrom = (
  caller: BucketFileRuleCaller,
  key: string
): Effect.Effect<
  boolean,
  StorageError | AuthDatabaseError,
  StorageService | AuthRepository | DataSourceRepository
> =>
  Effect.map(judgeStoredBucketFile(caller, 'download', key), (admitted) => !admitted).pipe(
    Effect.withSpan('buckets.stored-file-hidden')
  )

/**
 * {@link judgeStoredBucketFile} for many keys of one bucket at once: ONE
 * catalogue read for all of them, one caller context. Each key maps to the
 * verdict, or to `undefined` when the bucket holds no file at that key. No
 * condition admits every key without reading anything.
 */
export const judgeStoredBucketFiles = (
  caller: BucketFileRuleCaller,
  action: BucketFileRuleAction,
  keys: readonly string[]
): Effect.Effect<
  ReadonlyMap<string, boolean | undefined>,
  StorageError | AuthDatabaseError,
  StorageService | AuthRepository | DataSourceRepository
> =>
  Effect.gen(function* () {
    if (!declaresBucketFileRule(caller.bucket, action) || keys.length === 0) {
      return new Map(keys.map((key) => [key, true] as const))
    }
    const facts = yield* (yield* StorageService).catalogFacts(keys, caller.bucket.name)
    const ctx = yield* loadBucketFileRuleContext(caller)
    return new Map(
      keys.map((key) => {
        const row = facts.get(key)
        const verdict =
          row === undefined
            ? undefined
            : permitsBucketFileUnderRule(
                caller.bucket,
                action,
                { key, uploadedBy: row.uploadedBy, mimeType: row.contentType },
                ctx
              )
        return [key, verdict] as const
      })
    )
  }).pipe(Effect.withSpan('buckets.judge-stored-files'))
