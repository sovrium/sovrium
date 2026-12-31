/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a bucket asks of whoever names one of its files in a record: its
 * `download` permission and its download condition, and what the feature of the
 * engine keeping the file answers, as a download by key judges them. The rest of the rule is `validate-attachment-references.ts`.
 */

import { Effect } from 'effect'
import { engineFileOpensTo } from '@/application/use-cases/buckets/engine-file-owner'
import { loadBucketFileRuleContext } from '@/application/use-cases/buckets/file-rule-judgement'
import { resolveDownloadBucket } from '@/application/use-cases/buckets/resolve-bucket'
import { isPrivateAttachmentKey } from '@/domain/kernel/identity/storage-key'
import { ORGANIZATION_ROLE_REFERENCES } from '@/domain/models/app/auth/organizations-service'
import { permitsBucketFileRead } from '@/domain/models/app/buckets/bucket-file-access-validation'
import {
  declaresBucketFileRule,
  permitsBucketFileUnderRule,
  type BucketFileFacts,
} from '@/domain/models/app/buckets/bucket-file-rule-service'
import { engineOwnerOf } from '@/domain/models/app/buckets/engine-file-service'
import {
  isFilePublic,
  type StoragePublicAccess,
} from '@/domain/models/process-env/storage/storage-public-access'
import { logError } from '@/infrastructure/logging'
import type { App } from '@/domain/models/app'

/**
 * Who is writing. `authenticated: false` is an anonymous caller (no session);
 * `role` is the caller's resolved global role when there is a session. `app`
 * is the app itself — an automation step that writes as nobody — for which
 * the permission becomes "its own run stored this key in this bucket": such a
 * step attaches no file that existed before its run, whoever stored it.
 */
export interface AttachmentWriter {
  readonly authenticated: boolean
  readonly role?: string
  /** The signed-in writer, whom a bucket's download condition is judged for. */
  readonly userId?: string | undefined
  readonly app?: { readonly wroteThisRun: (bucket: string, key: string) => boolean }
}

/** The writer in her app, with what a bucket's permission reads beside her role. */
export interface JudgedWriter {
  readonly app: App
  readonly writer: AttachmentWriter
  /**
   * The operator's `STORAGE_PUBLIC_PATHS` / `STORAGE_DEFAULT_ACCESS` toggles, as
   * `ProcessEnv` holds them.
   */
  readonly publicAccess: StoragePublicAccess
  /** Her roles inside the organisation she works in. */
  readonly held: readonly string[]
}

/**
 * May this writer download `key` from `bucketName`? THE read rung of a bucket
 * file (`permitsBucketFileRead`), over the bucket a download reads from
 * (`resolveDownloadBucket`, the engine's own avatar bucket included): a public
 * file is readable by anyone; otherwise `permissions.download` decides, with
 * the admin override, and an undeclared action requires a session. A chat
 * upload is the chat's alone and no record names it, its uploader's included.
 * A column bound to a bucket the config cannot resolve refuses. A write opening
 * an organisation (`givenBy`) is judged with the roles its owner will hold there.
 */
export const writerMayDownload = (
  { app, writer, publicAccess, held }: JudgedWriter,
  { bucket: name, givenBy }: { readonly bucket: string; readonly givenBy?: unknown },
  key: string
): boolean => {
  if (isPrivateAttachmentKey(key)) return false
  const bucket = resolveDownloadBucket(app, name)
  if (bucket === undefined) return false
  if (writer.app !== undefined) return writer.app.wroteThisRun(name, key)
  const caller = writer.authenticated
    ? writer.role === undefined
      ? {}
      : { role: writer.role, held: givenBy === undefined ? held : ORGANIZATION_ROLE_REFERENCES }
    : undefined
  return permitsBucketFileRead(bucket, caller, {
    app,
    keyIsPublic: isFilePublic(publicAccess, key),
  })
}

/**
 * Which of `keys`, named in `bucket`, the feature of the engine keeping each
 * opens to the writer: a file named in a record is shared with that record's
 * readers, so only someone it opens to may name it. A key no feature keeps there
 * is asked nothing, and a step writing as nobody keeps its own rule ("stored by
 * this run"). The answer holds for that bucket alone: one key named in two
 * buckets is asked about in each.
 */
export const openedByItsFeature = Effect.fn('attachments.opened-by-its-feature')(function* (
  { app, writer }: Pick<JudgedWriter, 'app' | 'writer'>,
  bucket: string,
  keys: readonly string[]
) {
  if (writer.app !== undefined) return () => true
  const person = writer.authenticated ? { userId: writer.userId, role: writer.role } : undefined
  const kept = [...new Set(keys)].filter((key) => engineOwnerOf(bucket, key) !== undefined)
  const opened = new Set(
    yield* Effect.filter(
      kept,
      (key) =>
        engineFileOpensTo({ app, bucket: { name: bucket }, userId: undefined, ...person }, key),
      { concurrency: 1 }
    )
  )
  return (key: string): boolean => engineOwnerOf(bucket, key) === undefined || opened.has(key)
})

/** Whether the writer passes the bucket's download condition on one catalogued file. */
type FileCondition = (facts: BucketFileFacts) => boolean

const NO_CONDITION: FileCondition = () => true
const NOTHING_PASSES: FileCondition = () => false

/**
 * The bucket's download condition for the writer. What it reads about her is
 * read here, ONCE for the bucket whatever the number of files named, and whether
 * or not any of them exists. A step writing as nobody keeps its own rule
 * ("stored by this run"). No condition admits.
 */
export const downloadConditionOf = Effect.fn('attachments.download-condition-of')(function* (
  { app, writer }: Pick<JudgedWriter, 'app' | 'writer'>,
  bucketName: string
) {
  const bucket = resolveDownloadBucket(app, bucketName)
  if (bucket === undefined || writer.app !== undefined) return NO_CONDITION
  if (!declaresBucketFileRule(bucket, 'download')) return NO_CONDITION
  const userId = writer.authenticated ? writer.userId : undefined
  return yield* loadBucketFileRuleContext({ app, bucket, userId, role: writer.role }).pipe(
    Effect.map(
      (ctx): FileCondition =>
        (facts) =>
          permitsBucketFileUnderRule(bucket, 'download', facts, ctx)
    ),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[attachments] writer could not be resolved', cause))
    ),
    // effect-swallow: failing closed, a writer who cannot be resolved names no file of a ruled bucket.
    Effect.orElseSucceed(() => NOTHING_PASSES)
  )
})
