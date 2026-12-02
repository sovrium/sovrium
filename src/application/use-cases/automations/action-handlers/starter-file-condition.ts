/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A bucket's file condition, judged for the person who started a run by hand:
 * the narrowing the read, removal and listing gates of `starter-file-gate.ts`
 * apply on top of their own rules.
 */

import { Effect } from 'effect'
import { judgeStoredBucketFile } from '@/application/use-cases/buckets/file-rule-judgement'
import { resolveDownloadBucket } from '@/application/use-cases/buckets/resolve-bucket'
import { declaresBucketFileRule } from '@/domain/models/app/buckets/bucket-file-rule-service'
import { logError } from '@/infrastructure/logging/logger'
import type { AutomationContext } from './shared'
import type { StarterGateRequirements, StarterStanding } from './starter-file-gate'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'

/**
 * The bucket whose condition on `action` narrows the run's starter on the
 * stored file `entry`, or `undefined` when none does: a file in no bucket, a
 * file this very run wrote, a bucket the app does not declare and a bucket
 * that states no such condition are not narrowed.
 */
export const ruledBucketOf = (
  app: App,
  automation: AutomationContext,
  entry: { readonly key: string; readonly bucket: string | undefined },
  action: 'download' | 'delete'
): Bucket | undefined => {
  if (entry.bucket === undefined) return undefined
  if (automation.writtenFiles?.has(entry.bucket, entry.key) === true) return undefined
  const bucket = resolveDownloadBucket(app, entry.bucket)
  return bucket !== undefined && declaresBucketFileRule(bucket, action) ? bucket : undefined
}

/**
 * Whether the bucket's condition on `action` admits the run's starter to the
 * stored file `entry`, judged on its catalogue row as the files API judges her.
 * A file this very run wrote, a file in no bucket and a bucket with no
 * condition pass; a verdict that cannot be reached refuses.
 */
export const starterPassesCondition = (
  app: App,
  automation: AutomationContext,
  entry: { readonly key: string; readonly bucket: string | undefined },
  scope: {
    readonly standing: Extract<StarterStanding, { readonly kind: 'judged' }>
    readonly action: 'download' | 'delete'
  }
): Effect.Effect<boolean, never, StarterGateRequirements> =>
  Effect.gen(function* () {
    const { key } = entry
    const bucket = ruledBucketOf(app, automation, entry, scope.action)
    if (bucket === undefined) return true
    const caller = { app, bucket, userId: automation.userId, role: scope.standing.caller?.role }
    return yield* judgeStoredBucketFile(caller, scope.action, key).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          logError('[automations] a file condition could not be judged for its starter', cause, {
            'sovrium.storage.key': key,
          })
        )
      ),
      // effect-swallow: a verdict that cannot be reached refuses the key; logged just above.
      Effect.orElseSucceed(() => false)
    )
  }).pipe(Effect.withSpan('automations.starter-passes-condition'))
