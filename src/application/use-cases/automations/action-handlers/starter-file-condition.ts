/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A stored file judged for the person who started a run by hand: the feature of
 * the engine keeping it, when one does, then its bucket's file condition. The
 * narrowing the read, removal and listing gates of `starter-file-gate.ts` apply
 * on top of their own rules.
 */

import { Effect } from 'effect'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import {
  bucketAdmitsStoredFiles,
  judgeStoredBucketFiles,
} from '@/application/use-cases/buckets/file-rule-judgement'
import { resolveDownloadBucket } from '@/application/use-cases/buckets/resolve-bucket'
import { isHeldToOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { declaresBucketFileRule } from '@/domain/models/app/buckets/bucket-file-rule-service'
import { engineOwnerOf } from '@/domain/models/app/buckets/engine-file-service'
import { logError } from '@/infrastructure/logging/logger'
import type { AutomationContext } from './shared'
import type { StarterGateRequirements, StarterStanding } from './starter-file-gate'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'

/** A stored file as the starter is judged on it: its key, and its bucket when it has one. */
interface StoredEntry {
  readonly key: string
  readonly bucket: string | undefined
}

/**
 * Whether a feature of the engine keeps `entry` and is to be asked about it for
 * the run's starter. It is not for a file this very run wrote, nor for one the
 * run read from a record she may read: naming a file in a record shares it with
 * that record's readers.
 */
export const isAskedOfItsFeature = (
  automation: AutomationContext,
  { key, bucket }: StoredEntry
): boolean =>
  bucket !== undefined &&
  engineOwnerOf(bucket, key) !== undefined &&
  automation.writtenFiles?.has(bucket, key) !== true &&
  automation.readFiles?.has(bucket, key) !== true

/**
 * The bucket the run's starter is judged in for `action` on the stored file
 * `entry`, or `undefined` when nothing narrows her there: a file in no bucket, a
 * file this very run wrote, a bucket the app does not declare, and a bucket
 * that states no such condition, for a file no feature of the engine keeps. In
 * an app serving several organisations every bucket is judged
 * (`ofOrganizations`): whose the file is narrows her before any condition does.
 */
export const ruledBucketOf = (
  app: App,
  automation: AutomationContext,
  entry: StoredEntry,
  scope: { readonly action: 'download' | 'delete'; readonly ofOrganizations: boolean }
): Bucket | undefined => {
  if (entry.bucket === undefined) return undefined
  if (automation.writtenFiles?.has(entry.bucket, entry.key) === true) return undefined
  const bucket = resolveDownloadBucket(app, entry.bucket)
  if (bucket === undefined) return undefined
  const narrowed =
    scope.ofOrganizations ||
    declaresBucketFileRule(bucket, scope.action) ||
    isAskedOfItsFeature(automation, entry)
  return narrowed ? bucket : undefined
}

/**
 * Whether the feature keeping the stored file `entry` and its bucket's
 * condition on `action` admit the run's starter to it, judged on its catalogue
 * row as the files API judges her. A file this very run wrote, a file in no
 * bucket, and one no feature keeps in a bucket with no condition pass; a
 * verdict that cannot be reached refuses.
 */
export const starterPassesCondition = (
  app: App,
  automation: AutomationContext,
  entry: StoredEntry,
  scope: {
    readonly standing: Extract<StarterStanding, { readonly kind: 'judged' }>
    readonly action: 'download' | 'delete'
  }
): Effect.Effect<boolean, never, StarterGateRequirements> =>
  Effect.gen(function* () {
    const { key } = entry
    const ofOrganizations = isHeldToOrganization(yield* OrganizationBoundary)
    const bucket = ruledBucketOf(app, automation, entry, { action: scope.action, ofOrganizations })
    if (bucket === undefined) return true
    const caller = { app, bucket, userId: automation.userId, role: scope.standing.caller?.role }
    const judge = isAskedOfItsFeature(automation, entry)
      ? judgeStoredBucketFiles
      : bucketAdmitsStoredFiles
    return yield* judge(caller, scope.action, [key]).pipe(
      Effect.map((verdicts) => verdicts.get(key) === true),
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          logError('[automations] a stored file could not be judged for its starter', cause, {
            'sovrium.storage.key': key,
          })
        )
      ),
      // effect-swallow: a verdict that cannot be reached refuses the key; logged just above.
      Effect.orElseSucceed(() => false)
    )
  }).pipe(Effect.withSpan('automations.starter-passes-condition'))
