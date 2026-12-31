/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveStorageSigningSecret } from '@/application/use-cases/buckets/signing-secret'
import { parseJsonArrayCell, parseJsonObjectCell } from '@/domain/kernel/sql/sqlite-json-cell'
import { parseBucketFileUrl } from '@/domain/kernel/url/bucket-file-url'
import { isPublicAttachmentBucket } from '@/domain/models/app/buckets/bucket-file-access-validation'
import { SYSTEM_BUCKET_NAME } from '@/domain/models/app/buckets/bucket-identity'
import { resolveFieldBucket } from '@/domain/models/app/buckets/field-bucket'
import { signSignedUrl } from '@/domain/models/app/buckets/signed-url-service'
import { linkToAnotherBucket } from '@/domain/models/app/buckets/stored-file-link-service'
import { isAttachmentFieldType } from '@/domain/models/app/tables/field-type-classifier-service'
import { fieldTypeOf } from '@/domain/models/app/tables/table-lookup-service'
import { resolveStoragePublicAccess } from '@/domain/models/process-env/storage/storage-public-access'
import type { App } from '@/domain/models/app'
import type {
  TransformedRecord,
  RecordFieldValue,
  FormattedFieldValue,
} from '@/domain/models/app/tables/record-transformer-service'

/**
 * B-01 / the attachment-bucket binding rule: Decorate attachment column values on a transformed record
 * with a downloadable URL, bound to the bucket DECLARED on the column.
 *
 * - Private buckets: add `signedUrl` (absolute, HMAC-bound to
 *   `/api/buckets/<bucket>/signed`) and `signedUrlExpiresAt` (ISO 8601, 1 hour
 *   from now).
 * - Public buckets — either the operator-global `STORAGE_DEFAULT_ACCESS=public`
 *   (except for a bucket that states a download condition, which stays
 *   private) or the per-bucket `public: true` flag: add a direct `url`
 *   (`/api/buckets/<bucket>/files/<key>`) — no token, no expiry. `signedUrl` is
 *   intentionally NOT emitted in this mode so the spec contract (`url` must not
 *   contain `token=`) round-trips, and so the platform never mints a
 *   session-free download capability for a bucket that needs none.
 *
 * The function is pure-with-respect-to-time once `now` is fixed by the
 * caller: HMAC is the only crypto operation, through the signer shared with
 * `src/presentation/api/buckets/signed-urls.ts`, so the resulting URLs
 * verify successfully when `GET`ed through that handler.
 *
 * ── Shape promotion, and its two bounds ──────────────────────
 * The three attachment field types store three different shapes: an object
 * with `key` (the test-only `'attachment'` alias, JSONB), a bare storage-key
 * string (`single-attachment`, VARCHAR) and an array of key strings
 * (`multiple-attachments`, JSONB). Enrichment PROMOTES the latter two into
 * enriched objects. Bounded by:
 *
 *   1. Only a bare STRING is promoted.
 *   2. Enrichment is always a spread-merge, never a replace. An object with no
 *      string `key` gains one only from a RELATIVE `url` naming the column's
 *      own bucket (`/api/buckets/<bucket>/files/<key>`), the link a form or a
 *      `storeMetadata: true` column wrote; it is then signed like any key, in
 *      a private bucket only. A link naming another bucket, an absolute URL,
 *      or no link leaves the object untouched: a stored link never reaches
 *      past the bucket its column declares, which is all a bare key may name.
 *   3. An object whose link names ANOTHER bucket keeps that link, key or not,
 *      and is never signed: the column's bucket does not hold the file, and the
 *      bucket the link names judges who opens it.
 */

/** Default signed-URL lifetime in seconds (mirrors signed-urls.ts). */
const DEFAULT_EXPIRES_IN_SECONDS = 3600

/**
 * Resolve the HMAC secret used to sign storage URL tokens. Shares one resolver
 * with `signingSecret()` in `presentation/api/buckets/signed-urls.ts`, so
 * a token minted here verifies through the bucket-served download handler; see
 * `resolveStorageSigningSecret`, which has no built-in fallback secret.
 */
const signingSecret = (env: Readonly<Record<string, string | undefined>>): string =>
  resolveStorageSigningSecret(env)

/**
 * Compute the HMAC-SHA256 download token through the one shared signer, so it
 * is bound to exactly the claims the signed-URL serve handler verifies.
 */
const computeDownloadToken = (
  env: Readonly<Record<string, string | undefined>>,
  bucket: string,
  path: string,
  expires: number
): string => signSignedUrl(signingSecret(env), { bucket, path, operation: 'download', expires })

/**
 * Type-guard for an attachment JSONB object carrying a storage key. We
 * intentionally keep this loose so a value that already shipped through the
 * pipeline once (and now carries `signedUrl` / `url`) is still re-enriched on
 * subsequent reads.
 */
const isAttachmentObject = (
  value: unknown
): value is Readonly<Record<string, unknown>> & { readonly key: string } =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  typeof (value as { key?: unknown }).key === 'string'

/** Per-column enrichment context, resolved once per field rather than per value. */
interface ColumnContext {
  readonly bucket: string
  readonly isPublic: boolean
  readonly origin: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly now: number
}

/**
 * Build the public download URL (no token, no expiry) for a stored key.
 * Absolute (origin-prefixed) when `origin` is non-empty so callers can fetch
 * the result directly — required by a buckets signed URLs spec.
 */
const buildPublicUrl = (key: string, ctx: ColumnContext): string => {
  const path = `/api/buckets/${ctx.bucket}/files/${key}`
  return ctx.origin ? `${ctx.origin}${path}` : path
}

/**
 * Build the signed download URL (HMAC-bound, 1-hour expiry) for a stored
 * key. Origin-prefixed for the same reason as {@link buildPublicUrl}.
 */
const buildSignedDownloadUrl = (
  key: string,
  ctx: ColumnContext
): { readonly signedUrl: string; readonly signedUrlExpiresAt: string } => {
  const expires = ctx.now + DEFAULT_EXPIRES_IN_SECONDS * 1000
  const token = computeDownloadToken(ctx.env, ctx.bucket, key, expires)
  const params = new URLSearchParams({
    path: key,
    op: 'download',
    expires: String(expires),
    token,
  })
  const path = `/api/buckets/${ctx.bucket}/signed?${params.toString()}`
  return {
    signedUrl: ctx.origin ? `${ctx.origin}${path}` : path,
    signedUrlExpiresAt: new Date(expires).toISOString(),
  }
}

/**
 * The key a link-only value names, when its `url` is the relative
 * `/api/buckets/<bucket>/files/<key>` of the column's OWN bucket. Read by the
 * parser the write-path reference rule reads it with, so the key signed here is
 * the key that rule judged.
 */
const keyOfOwnBucketLink = (value: unknown, bucket: string): string | undefined => {
  const url = (value as { readonly url?: unknown } | null)?.url
  if (typeof value !== 'object' || Array.isArray(value) || typeof url !== 'string') return undefined
  if (!url.startsWith(`/api/buckets/${bucket}/files/`)) return undefined
  const location = parseBucketFileUrl(url)
  return location?.bucket === bucket && location.key.length > 0 ? location.key : undefined
}

/** The URL properties merged onto an attachment value for a given storage key. */
const urlPropsForKey = (key: string, ctx: ColumnContext): Readonly<Record<string, unknown>> =>
  ctx.isPublic ? { url: buildPublicUrl(key, ctx) } : buildSignedDownloadUrl(key, ctx)

/** The value without a signed link it was stored with, which names the column's own bucket. */
const withoutSignedLink = (value: unknown): unknown => {
  const {
    signedUrl: _signedUrl,
    signedUrlExpiresAt: _expiresAt,
    ...rest
  } = value as {
    readonly signedUrl?: unknown
    readonly signedUrlExpiresAt?: unknown
  }
  return rest
}

/**
 * Enrich a single attachment value.
 *
 * - a bare storage-key string  → promoted to `{ key, ...urlProps }`
 * - an array                   → each element enriched independently
 * - a link to another bucket   → kept, with no signed one (rule 3)
 * - an object carrying `key`   → spread-merged with the url props
 * - a link-only object         → keyed from its own-bucket link (rule 2)
 * - anything else              → returned untouched (rule 2: never replace)
 */
const enrichAttachmentValue = (value: unknown, ctx: ColumnContext): unknown => {
  if (typeof value === 'string') {
    return value.length > 0 ? { key: value, ...urlPropsForKey(value, ctx) } : value
  }
  if (Array.isArray(value)) return value.map((entry) => enrichAttachmentValue(entry, ctx))
  if (linkToAnotherBucket(value, ctx.bucket) !== undefined) return withoutSignedLink(value)
  if (isAttachmentObject(value)) return { ...value, ...urlPropsForKey(value.key, ctx) }
  const key = ctx.isPublic ? undefined : keyOfOwnBucketLink(value, ctx.bucket)
  return key === undefined ? value : { ...(value as object), key, ...urlPropsForKey(key, ctx) }
}

/**
 * Enrich one field value, given the column's declared type. Returns the value
 * unchanged for every non-attachment column.
 *
 * SQLite stores both `multiple-attachments` (a JSON array) and a
 * `storeMetadata: true` attachment (a JSONB document) as TEXT, and the record
 * transformer does not deserialize either type — so the value arrives here as
 * `'["a","b"]'` or `'{"key":"…","name":…}'`. Rule 1 of
 * {@link enrichAttachmentValue} ("only a bare STRING is promoted") would then
 * fire on the serialized document itself: the whole JSON blob becomes the `key`
 * and the signed URL points at a path made of URL-encoded JSON. The value was
 * written correctly and reads back mangled, on the engine that ships by
 * DEFAULT — invisible on PostgreSQL, where JSONB deserializes for free.
 *
 * Parsing first restores rule 2 (an object with no string `key` is left
 * untouched), so a `storeMetadata` value carrying no `key` still survives
 * intact. The parsers are the shared ones so the purge path
 * (`record-delete-handlers.ts`), which had the same defect, cannot drift away
 * from this one again.
 */
const enrichField = (
  value: RecordFieldValue | FormattedFieldValue,
  fieldType: string,
  ctx: ColumnContext
): RecordFieldValue | FormattedFieldValue => {
  const source =
    fieldType === 'multiple-attachments'
      ? (parseJsonArrayCell(value) ?? parseJsonObjectCell(value) ?? value)
      : (parseJsonObjectCell(value) ?? value)
  return enrichAttachmentValue(source, ctx) as RecordFieldValue | FormattedFieldValue
}

/**
 * Decorate every attachment field on `record.fields` with a downloadable URL
 * bound to the bucket declared on that column (falling back to the implicit
 * built-in `system` bucket — NOT to the first declared bucket; see
 * {@link resolveFieldBucket}).
 */
const enrichRecordAttachments = (
  record: Readonly<TransformedRecord>,
  options: {
    readonly app: Readonly<App>
    readonly tableName: string
    readonly origin: string
    readonly env: Readonly<Record<string, string | undefined>>
    readonly now: number
  }
): TransformedRecord => {
  const { app, tableName } = options
  const { defaultPublic } = resolveStoragePublicAccess(options.env)
  const enrichedFields = Object.fromEntries(
    Object.entries(record.fields).map(([name, value]) => {
      const fieldType = fieldTypeOf(app.tables, tableName, name)
      if (fieldType === undefined || !isAttachmentFieldType(fieldType)) return [name, value]
      const bucket = resolveFieldBucket(app, tableName, name) ?? SYSTEM_BUCKET_NAME
      // The per-bucket `public: true` flag turns a bucket public, and the
      // operator-global toggle turns every bucket public EXCEPT one that states
      // a download condition: that bucket's condition overrides the toggle, so
      // its attachments are always signed and judged for their reader.
      const isPublic = isPublicAttachmentBucket(
        app.buckets?.find((b) => b.name === bucket),
        defaultPublic
      )
      return [
        name,
        enrichField(value, fieldType, {
          bucket,
          isPublic,
          origin: options.origin,
          env: options.env,
          now: options.now,
        }),
      ]
    })
  )
  return { ...record, fields: enrichedFields }
}

/**
 * Decorate every transformed record's attachment fields. Pure-ish factory
 * over `now` / `env` / `origin` so callers can mint URLs that round-trip
 * against the same request origin without the transformer itself reaching
 * for `process.env` or `Date.now()`.
 */
export const enrichRecordsWithAttachmentUrls = (
  records: readonly TransformedRecord[],
  options: {
    readonly app: Readonly<App> | undefined
    readonly tableName: string | undefined
    readonly origin: string
    readonly env: Readonly<Record<string, string | undefined>>
    readonly now?: number
  }
): readonly TransformedRecord[] => {
  if (!options.app || !options.tableName) return records
  const { env } = options
  const now = options.now ?? Date.now()
  return records.map((record) =>
    enrichRecordAttachments(record, {
      app: options.app!,
      tableName: options.tableName!,
      origin: options.origin,
      env,
      now,
    })
  )
}

/**
 * Single-record variant of {@link enrichRecordsWithAttachmentUrls}. Used by
 * the GET-one and create-record paths whose program returns a single
 * transformed record envelope.
 */
export const enrichRecordWithAttachmentUrls = (
  record: Readonly<TransformedRecord>,
  options: {
    readonly app: Readonly<App> | undefined
    readonly tableName: string | undefined
    readonly origin: string
    readonly env: Readonly<Record<string, string | undefined>>
    readonly now?: number
  }
): TransformedRecord => enrichRecordsWithAttachmentUrls([record], options)[0] ?? record
