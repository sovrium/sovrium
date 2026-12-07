/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The download-address signer a page hands its renderer, for `file-preview`.
 *
 * Built here, beside the other readers of the page funnel, because minting
 * needs the storage signing secret, which the renderer may not reach. The address is the ordinary signed download URL
 * (`/api/buckets/<bucket>/signed?…`), so a preview and a link a reader is sent
 * verify through the one route and expire on the one clock.
 *
 * A record attachment is signed once the page has read the record for this
 * caller (its gates have answered); a FIXED file of a bucket is signed only
 * where that bucket's sign permission admits the caller, the rule the
 * signed-URL route itself applies.
 */

import { Effect } from 'effect'
import { judgeStoredBucketFiles } from '@/application/use-cases/buckets/file-rule-judgement'
import {
  DEFAULT_SIGNED_URL_EXPIRES_IN,
  mintSignedUrl,
  resolveSignBucket,
} from '@/application/use-cases/buckets/signed-url-minting'
import { resolveStorageSigningSecret } from '@/application/use-cases/buckets/signing-secret'
import { declaresBucketFileRule } from '@/domain/models/app/buckets/bucket-file-rule-service'
import { canSignBucketUrl } from '@/domain/models/app/buckets/bucket-sign-validation'
import { logError } from '@/infrastructure/logging/logger'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { runOnRequest } from '@/presentation/api/runtime/run-effect'
import type { SignFileUrl } from '@/application/ports/services/page-renderer'
import type { BucketFileRuleCaller } from '@/application/use-cases/buckets/file-rule-judgement'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context } from 'hono'

/** One bucket's keys asked in the same turn of the render, and their shared verdict. */
interface PendingJudgement {
  readonly keys: Set<string>
  readonly verdicts: Promise<ReadonlyMap<string, boolean | undefined>>
}

/**
 * The download-condition judge of one page render: the keys of a bucket the
 * render asks in the same signing turn are judged with ONE catalogue read, so
 * the bound is one read per bucket per signing turn, never one per key (keys
 * asked after a turn has been judged open a turn of their own). A file she
 * could not download herself is drawn with no address at all, and a verdict
 * that cannot be reached withholds it.
 */
const downloadJudge = (c: Context) => {
  const pending = new Map<string, PendingJudgement>()
  const judgeLater = (caller: BucketFileRuleCaller): PendingJudgement => {
    const keys = new Set<string>()
    const verdicts = Promise.resolve().then(async () => {
      pending.delete(caller.bucket.name)
      const judged = judgeStoredBucketFiles(caller, 'download', [...keys]).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => logError('[pages] file links could not be judged for a reader', cause))
        ),
        // effect-swallow: failing closed, a render whose files cannot be judged draws no address for them; logged just above.
        Effect.orElseSucceed((): ReadonlyMap<string, boolean | undefined> => new Map())
      )
      const outcome = await runOnRequest(c, judged)
      return outcome._tag === 'Success' ? outcome.success : new Map()
    })
    const entry = { keys, verdicts }
    pending.set(caller.bucket.name, entry)
    return entry
  }
  return async (caller: BucketFileRuleCaller, key: string): Promise<boolean> => {
    if (!declaresBucketFileRule(caller.bucket, 'download')) return true
    const entry = pending.get(caller.bucket.name) ?? judgeLater(caller)
    entry.keys.add(key)
    return (await entry.verdicts).get(key) === true
  }
}

export const fileUrlSigner = (
  app: App,
  session: SessionInfo | undefined,
  c: Context
): SignFileUrl => {
  const downloadAdmitted = downloadJudge(c)
  return async (bucketName, key, scope, display) => {
    const bucket = resolveSignBucket(app, bucketName)
    if (bucket === undefined) return undefined
    if (scope === 'bucket' && !canSignBucketUrl(bucket, 'download', session?.role, app)) {
      return undefined
    }
    const caller = { app, bucket, userId: session?.userId, role: session?.role }
    if (!(await downloadAdmitted(caller, key))) return undefined
    return mintSignedUrl(
      {
        bucket: bucketName,
        path: key,
        operation: 'download',
        expiresInSeconds: DEFAULT_SIGNED_URL_EXPIRES_IN,
        // The frame address of a `file-preview`: the same gates, one more claim.
        ...(display === undefined ? {} : { display }),
      },
      // A root-relative address: the page and the file are served by the one host.
      { secret: resolveStorageSigningSecret(requestEnv(c)), now: Date.now(), origin: '' }
    ).signedUrl
  }
}
