/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Confining the files an attachment column may REFERENCE.
 *
 * Storage keys are not secret — the upload response returns them and the record
 * enricher publishes them — and every reader downstream of a record trusts the
 * keys it carries: the attachment URL, the `storeMetadata` enrichment, the
 * automation `file:*` and `ai:transcribe` steps. So a record write that names a
 * key is a READ of that file by proxy, and it must be held to the rule a direct
 * read is held to.
 *
 * A referenced key is admitted only when all three hold:
 *
 * 1. the storage catalog has a row for it, with a recorded bucket;
 * 2. that bucket is the one the column writes to;
 * 3. the writer may download from that bucket, under the SAME rule the bucket
 *    `GET` route applies — `public` short-circuits, a declared `download` is
 *    enforced with the admin override, an undeclared one requires a session,
 *    and the bucket's download condition is judged for her on the file.
 *    An automation step writing as nobody instead needs its own run to have
 *    stored the key there. A chat upload's key (`ai-chat/`, any letter case)
 *    is never admitted: the chat alone serves it.
 *
 * Every failure is ONE refusal carrying ONE message. The three conditions are
 * all evaluated for every reference — the catalog is read even when the role
 * check has already failed — so neither the wording nor the work done tells a
 * caller whether the file exists.
 *
 * Out of scope by construction: inline `{ name, content }` payloads (the write
 * stores them into the column's bucket itself), whatever a caller marks as
 * exempt — the multipart form path, whose files were uploaded by the very
 * request being validated — and a key the stored row already holds in the
 * same field, which an update sending it back names anew without referencing
 * anything new. Rows already stored and seeds are never re-read.
 */

import { Data, Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  isStorageObjectNotFound,
  StorageService,
} from '@/application/ports/services/storage-service'
import { loadBucketFileRuleContext } from '@/application/use-cases/buckets/file-rule-judgement'
import { resolveDownloadBucket } from '@/application/use-cases/buckets/resolve-bucket'
import { isPrivateAttachmentKey } from '@/domain/kernel/identity/storage-key'
import { permitsBucketFileRead } from '@/domain/models/app/buckets/bucket-file-access-validation'
import {
  declaresBucketFileRule,
  permitsBucketFileUnderRule,
  type BucketFileFacts,
} from '@/domain/models/app/buckets/bucket-file-rule-service'
import { isAttachmentFieldType } from '@/domain/models/app/tables/field-type-classifier-service'
import {
  isFilePublic,
  resolveStoragePublicAccess,
} from '@/domain/models/process-env/storage/storage-public-access'
import { logError } from '@/infrastructure/logging'
import {
  bucketForField,
  newAttachmentReferences,
  scopedTable,
  type AttachmentScope,
} from './attachment-fields'
import { storageUnavailable } from './errors'
import type { AttachmentStorageUnavailable } from './errors'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { StoragePublicAccess } from '@/domain/models/process-env/storage/storage-public-access'

/** The one message every refused reference carries, whatever the reason. */
export const ATTACHMENT_REFERENCE_REFUSAL =
  "Attachment must reference a file uploaded to this field's bucket that you can access"

/** A referenced file failed at least one of the three conditions. */
export class AttachmentReferenceRefused extends Data.TaggedError('AttachmentReferenceRefused')<{
  readonly message: string
  readonly field: string
}> {}

/**
 * Who is writing. `authenticated: false` is an anonymous caller (no session);
 * `role` is the caller's resolved global role when there is a session. `app`
 * is the app itself — an automation step that writes as nobody — for which
 * condition (3) becomes "its own run stored this key in this bucket": such a
 * step attaches no file that existed before its run, whoever stored it.
 */
export interface AttachmentWriter {
  readonly authenticated: boolean
  readonly role?: string
  /** The signed-in writer, whom a bucket's download condition is judged for. */
  readonly userId?: string | undefined
  readonly app?: { readonly wroteThisRun: (bucket: string, key: string) => boolean }
}

/**
 * May this writer download `key` from `bucketName`? THE read rung of a bucket
 * file (`permitsBucketFileRead`), over the bucket a download reads from
 * (`resolveDownloadBucket`, the engine's own avatar bucket included): a public
 * file is readable by anyone; otherwise `permissions.download` decides, with
 * the admin override, and an undeclared action requires a session. A chat
 * upload is the chat's alone and no record names it, its uploader's included.
 * A column bound to a bucket the config cannot resolve refuses.
 */
const writerMayDownload = (
  input: Readonly<JudgedReferencesInput>,
  bucketName: string,
  key: string
): boolean => {
  const { scope, writer, publicAccess } = input
  if (isPrivateAttachmentKey(key)) return false
  const bucket = resolveDownloadBucket(scope.app, bucketName)
  if (bucket === undefined) return false
  if (writer.app !== undefined) return writer.app.wroteThisRun(bucketName, key)
  const caller = writer.authenticated
    ? writer.role === undefined
      ? {}
      : { role: writer.role }
    : undefined
  return permitsBucketFileRead(bucket, caller, {
    app: scope.app,
    keyIsPublic: isFilePublic(publicAccess, key),
  })
}

/**
 * Conditions (1) and (2) in one catalog read: `getMetadata` answers only when a
 * row exists AND its recorded bucket is the one named, and the row it answers
 * is what a bucket's download condition is judged on. Absent, unbound and
 * bound-elsewhere are all the same `undefined` — the refusal must not tell them
 * apart. A catalog that cannot be read at all is NOT a verdict about the key:
 * it fails as {@link AttachmentStorageUnavailable} (503 on the records API),
 * exactly as the `maxFileSize` rule does when it cannot read the bytes. The two
 * are told apart by the adapters' typed `StorageObjectNotFound` marker, never
 * by message text — a driver error that happens to say "not found" is an
 * outage, not a verdict.
 */
const cataloguedFacts = (
  fieldName: string,
  key: string,
  bucketName: string
): Effect.Effect<BucketFileFacts | undefined, AttachmentStorageUnavailable, StorageService> =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    return yield* storage.getMetadata(key, bucketName).pipe(
      Effect.map((row) => ({ key, uploadedBy: row.uploadedBy, mimeType: row.contentType })),
      Effect.catch((error) =>
        isStorageObjectNotFound(error)
          ? Effect.undefined
          : Effect.fail(
              storageUnavailable(fieldName, 'the storage catalog could not be read')(error)
            )
      )
    )
  })

/**
 * Condition (3)'s second half: the bucket's download condition, judged for the
 * writer on the catalogue row, as a download by key judges it. A step writing
 * as nobody keeps its own rule ("stored by this run"). No condition admits.
 */
const writerPassesCondition = (
  input: Readonly<JudgedReferencesInput>,
  bucketName: string,
  facts: BucketFileFacts | undefined
) => {
  const bucket = resolveDownloadBucket(input.scope.app, bucketName)
  if (bucket === undefined || input.writer.app !== undefined) return Effect.succeed(true)
  if (facts === undefined || !declaresBucketFileRule(bucket, 'download')) {
    return Effect.succeed(true)
  }
  const userId = input.writer.authenticated ? input.writer.userId : undefined
  return loadBucketFileRuleContext({
    app: input.scope.app,
    bucket,
    userId,
    role: input.writer.role,
  }).pipe(
    Effect.map((ctx) => permitsBucketFileUnderRule(bucket, 'download', facts, ctx)),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[attachments] writer could not be resolved', cause))
    ),
    // effect-swallow: failing closed, a writer who cannot be resolved names no file of a ruled bucket.
    Effect.orElseSucceed(() => false)
  )
}

/** Every reference in one column; `true` when all of them are admissible. */
const columnReferencesAdmissible = (input: Readonly<JudgedReferencesInput>, fieldName: string) => {
  const bucketName = bucketForField(input.scope, fieldName)
  const keys = newAttachmentReferences(fieldName, input.fields, input.held ?? [])
  return Effect.forEach(keys, (key) =>
    Effect.gen(function* () {
      const facts = yield* cataloguedFacts(fieldName, key, bucketName)
      // Condition (3) is evaluated whatever (1)/(2) answered, so a refusal costs
      // the same work whether or not the file exists.
      const mayDownload = writerMayDownload(input, bucketName, key)
      const passes = yield* writerPassesCondition(input, bucketName, facts)
      return mayDownload && passes && facts !== undefined
    })
  ).pipe(Effect.map((verdicts) => verdicts.every(Boolean)))
}

const referenceColumnsOf = (scope: Readonly<AttachmentScope>): readonly string[] =>
  (scopedTable(scope)?.fields ?? [])
    .filter((field) => isAttachmentFieldType(field.type))
    .map((field) => field.name)

/** Input to {@link validateAttachmentReferences}. */
export interface ValidateAttachmentReferencesInput {
  readonly scope: AttachmentScope
  readonly fields: Readonly<Record<string, unknown>>
  readonly writer: AttachmentWriter
  /** Columns whose values this request uploaded itself (multipart forms). */
  readonly exemptFields?: ReadonlySet<string>
  /**
   * The stored rows (or submission) the write lands on, as they stand: a key
   * each of them already holds in the same field is no new reference. Absent
   * or empty on a create, which exempts nothing.
   */
  readonly held?: readonly Readonly<Record<string, unknown>>[]
}

/**
 * {@link ValidateAttachmentReferencesInput} with the operator's
 * `STORAGE_PUBLIC_PATHS` / `STORAGE_DEFAULT_ACCESS` toggles, as `ProcessEnv`
 * holds them.
 */
type JudgedReferencesInput = ValidateAttachmentReferencesInput & {
  readonly publicAccess: StoragePublicAccess
}

/**
 * Refuse a write whose attachment columns reference a file outside the column's
 * bucket or outside the writer's reach. Only columns the payload SUPPLIES are
 * inspected, which is what keeps a partial update of a row holding a seeded or
 * legacy reference writable through its other columns. A public file is
 * judged by the operator's storage toggles, read from `ProcessEnv`.
 */
export const validateAttachmentReferences = (
  input: Readonly<ValidateAttachmentReferencesInput>
): Effect.Effect<
  void,
  AttachmentReferenceRefused | AttachmentStorageUnavailable,
  StorageService | AuthRepository | DataSourceRepository
> =>
  Effect.flatMap(ProcessEnv, (env) => {
    const judged = { ...input, publicAccess: resolveStoragePublicAccess(env) }
    return Effect.forEach(
      referenceColumnsOf(input.scope).filter(
        (name) => name in input.fields && input.exemptFields?.has(name) !== true
      ),
      (name) =>
        columnReferencesAdmissible(judged, name).pipe(
          Effect.flatMap((admissible) =>
            admissible
              ? Effect.void
              : Effect.fail(
                  new AttachmentReferenceRefused({
                    message: ATTACHMENT_REFERENCE_REFUSAL,
                    field: name,
                  })
                )
          )
        ),
      { discard: true }
    )
  }).pipe(Effect.withSpan('attachments.validate-references'))
