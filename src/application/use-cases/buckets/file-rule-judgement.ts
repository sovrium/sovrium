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
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import {
  StorageService,
  isStorageObjectNotFound,
} from '@/application/ports/services/storage-service'
import {
  loadCurrentUserContext,
  toSessionProjection,
} from '@/application/use-cases/tables/permissions/row-level-enforcement'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { engineFolderOf } from '@/domain/kernel/identity/storage-key'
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
import { engineFileOpensTo, type EngineFileRequirements } from './engine-file-owner'
import { readsFileOfNobody } from './files-of-nobody'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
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
  /** How her session was opened, when the door holds it (`EngineFileReader`). */
  readonly signInMethod?: string | null | undefined
  /** She was served a record naming the file: what opens one filed under no organisation. */
  readonly throughRecord?: boolean | undefined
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
): Effect.Effect<
  CurrentUserContext,
  AuthDatabaseError,
  AuthRepository | DataSourceRepository | OrganizationBoundary
> =>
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
): Effect.Effect<
  boolean,
  AuthDatabaseError,
  AuthRepository | DataSourceRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    if (!declaresBucketFileRule(caller.bucket, action)) return true
    const ctx = yield* loadBucketFileRuleContext(caller)
    return permitsBucketFileUnderRule(caller.bucket, action, facts, ctx)
  }).pipe(Effect.withSpan('buckets.judge-file-facts'))

/** What the bucket's own judgement of its stored files needs. */
type BucketJudgementRequirements =
  StorageService | OrganizationBoundary | AuthRepository | DataSourceRepository | TableRepository

/** What judging a stored file needs: the bucket's judgement, and its feature's answer. */
export type StoredFileJudgementRequirements = BucketJudgementRequirements | EngineFileRequirements

/**
 * Whether the bucket lets the caller perform `action` on the file it stores at
 * `key`, judged against its catalogue row, whatever feature keeps the file. No
 * condition admits, and so does a key the bucket does not hold: the operation
 * then answers its own 404, which is the answer a refusal gives too. In an app
 * serving customer organisations a key her organisation does not hold is refused
 * here, before any cache of the bytes answers for it, and so is a file of no
 * organisation nothing opens to her (`readsFileOfNobody`). Any other storage
 * failure propagates, so an outage is never mistaken for a file nobody may reach.
 */
const bucketAdmitsStoredFile = (
  caller: BucketFileRuleCaller,
  action: BucketFileRuleAction,
  key: string
): Effect.Effect<boolean, StorageError | AuthDatabaseError, BucketJudgementRequirements> =>
  Effect.gen(function* () {
    const conditioned = declaresBucketFileRule(caller.bucket, action)
    // With customer organisations, a file is one's own before it is judged at all.
    const perOrganization = (yield* OrganizationBoundary).kind !== 'neutral'
    if (!conditioned && !perOrganization) return true
    const storage = yield* StorageService
    const found = yield* Effect.result(storage.getMetadata(key, caller.bucket.name))
    if (found._tag === 'Failure') {
      if (isStorageObjectNotFound(found.failure)) return !perOrganization
      return yield* found.failure
    }
    if (found.success.ofNobody === true && !(yield* readsFileOfNobody(caller, action, key))) {
      return false
    }
    if (!conditioned) return true
    const ctx = yield* loadBucketFileRuleContext(caller)
    return permitsBucketFileUnderRule(
      caller.bucket,
      action,
      { key, uploadedBy: found.success.uploadedBy, mimeType: found.success.contentType },
      ctx
    )
  })

/**
 * Whether the feature keeping the file, when one does, lets the caller perform
 * `action` on it. The signing path alone removes or replaces a signing file.
 */
const featureAdmits = (
  caller: BucketFileRuleCaller,
  action: BucketFileRuleAction,
  key: string
): Effect.Effect<boolean, never, EngineFileRequirements> =>
  action === 'delete' && engineFolderOf(key) === 'signature'
    ? Effect.succeed(false)
    : engineFileOpensTo(caller, key)

/**
 * Whether the caller may perform `action` on the file the bucket stores at
 * `key`: the feature keeping it is asked first ({@link engineFileOpensTo}), then
 * the bucket's own condition, which narrows that answer and never widens it.
 */
export const judgeStoredBucketFile = (
  caller: BucketFileRuleCaller,
  action: BucketFileRuleAction,
  key: string
): Effect.Effect<boolean, StorageError | AuthDatabaseError, StoredFileJudgementRequirements> =>
  Effect.flatMap(featureAdmits(caller, action, key), (admitted) =>
    admitted ? bucketAdmitsStoredFile(caller, action, key) : Effect.succeed(false)
  ).pipe(Effect.withSpan('buckets.judge-stored-file'))

/**
 * Whether the bucket's download condition hides the file it stores at `key`
 * from the caller: what an upload door asks before it answers that a file is
 * stored there (a 409 or `conflict`), so it never tells a caller about a file
 * she could not download. A file no feature keeps, in a bucket with no
 * condition, answers `false` without reading anything, and so does a key the
 * bucket does not hold (or holds as a write still settling). A storage or
 * account failure propagates: a judgement that cannot be reached is an outage,
 * never an answer.
 */
export const storedFileHiddenFrom = (
  caller: BucketFileRuleCaller,
  key: string
): Effect.Effect<boolean, StorageError | AuthDatabaseError, StoredFileJudgementRequirements> =>
  Effect.map(judgeStoredBucketFile(caller, 'download', key), (admitted) => !admitted).pipe(
    Effect.withSpan('buckets.stored-file-hidden')
  )

/**
 * The bucket's own judgement of many of its keys at once, whatever feature
 * keeps each: ONE catalogue read for all of them, one caller context. Each key
 * maps to the verdict, or to `undefined` when the bucket holds no file at that
 * key. No condition admits every key without reading anything.
 *
 * What a record's reader asks of its attachments' links: the record she was
 * served names the file, so its feature is not asked again.
 */
export const bucketAdmitsStoredFiles = (
  caller: BucketFileRuleCaller,
  action: BucketFileRuleAction,
  keys: readonly string[]
): Effect.Effect<
  ReadonlyMap<string, boolean | undefined>,
  StorageError | AuthDatabaseError,
  BucketJudgementRequirements
> =>
  Effect.gen(function* () {
    const conditioned = declaresBucketFileRule(caller.bucket, action)
    const perOrganization = (yield* OrganizationBoundary).kind !== 'neutral'
    if ((!conditioned && !perOrganization) || keys.length === 0) {
      return new Map(keys.map((key) => [key, true] as const))
    }
    const facts = yield* (yield* StorageService).catalogFacts(keys, caller.bucket.name)
    // A file of nobody that nothing opens to her is refused, whatever the condition says.
    const kept = new Set(
      yield* Effect.filter(
        keys.filter((key) => facts.get(key)?.ofNobody === true),
        (key) => Effect.map(readsFileOfNobody(caller, action, key), (reads) => !reads)
      )
    )
    if (!conditioned) {
      return new Map(keys.map((key) => [key, facts.has(key) ? !kept.has(key) : undefined] as const))
    }
    const ctx = yield* loadBucketFileRuleContext(caller)
    return new Map(
      keys.map((key) => {
        const row = facts.get(key)
        const verdict =
          row === undefined
            ? undefined
            : !kept.has(key) &&
              permitsBucketFileUnderRule(
                caller.bucket,
                action,
                { key, uploadedBy: row.uploadedBy, mimeType: row.contentType },
                ctx
              )
        return [key, verdict] as const
      })
    )
  }).pipe(Effect.withSpan('buckets.admits-stored-files'))

/**
 * {@link judgeStoredBucketFile} for many keys of one bucket at once: the
 * feature of each key one keeps, then {@link bucketAdmitsStoredFiles} for the
 * keys that pass. A key a feature refuses maps to `false`.
 */
export const judgeStoredBucketFiles = (
  caller: BucketFileRuleCaller,
  action: BucketFileRuleAction,
  keys: readonly string[]
): Effect.Effect<
  ReadonlyMap<string, boolean | undefined>,
  StorageError | AuthDatabaseError,
  StoredFileJudgementRequirements
> =>
  Effect.gen(function* () {
    const admitted = new Set(
      yield* Effect.filter(keys, (key) => featureAdmits(caller, action, key), { concurrency: 1 })
    )
    const verdicts = yield* bucketAdmitsStoredFiles(caller, action, [...admitted])
    return new Map(keys.map((key) => [key, admitted.has(key) ? verdicts.get(key) : false] as const))
  }).pipe(Effect.withSpan('buckets.judge-stored-files'))
