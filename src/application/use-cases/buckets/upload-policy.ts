/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a bucket will accept, decided before anything is written.
 *
 * Four rules, all pure and all decidable from the request metadata alone:
 * the filename must not name somewhere else, an explicit key must not either,
 * the bytes must fit the smallest configured cap, and the MIME type — the
 * file's, and the one an explicit key names — must be one the bucket declares. Every one of them is answered BEFORE the permission
 * gate, deliberately: an oversized or malformed upload is refused whether or not
 * the caller has a session, so a 413 stays reachable without one.
 *
 * A rejection names a `reason` and carries the message a human reads. It does
 * NOT carry a status: mapping a reason onto 400 or 413 is the HTTP caller's job,
 * and the automation file actions that share these rules have no statuses to map
 * it to.
 */

import { inferMimeFromKey } from '@/domain/kernel/identity/mime-types'
import {
  engineFolderOf,
  isCanonicalStorageKey,
  isStagingName,
  isStoreMarkName,
  STORAGE_KEY_MAX_BYTES,
  STORAGE_KEY_SEGMENT_MAX_BYTES,
  STORAGE_KEY_UUID_PREFIX_LENGTH,
} from '@/domain/kernel/identity/storage-key'
import { isAdmittedBy, judgeUpload } from '@/domain/kernel/identity/upload-claims'
import { resolveGlobalMaxFileSize } from '@/domain/models/process-env/storage/storage-file-size'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { ByteSample } from '@/domain/kernel/identity/attachment-content-type'
import type { Bucket } from '@/domain/models/app/buckets'

/** Why an upload was refused. */
export type UploadRejectionReason =
  'invalid-filename' | 'invalid-path' | 'file-too-large' | 'mime-type-not-allowed'

/** An upload the bucket will not accept, and the message that says why. */
export interface UploadRejection {
  readonly reason: UploadRejectionReason
  readonly message: string
}

/** The upload metadata these rules read — deliberately not a whole `File`. */
export interface UploadCandidate {
  readonly name: string
  readonly size: number
  readonly type: string
}

/**
 * The longest filename a stored key can carry: the `<uuid>-` prefix shares the
 * key's single segment with it, and that segment is capped.
 */
const MAX_FILENAME_BYTES = STORAGE_KEY_SEGMENT_MAX_BYTES - STORAGE_KEY_UUID_PREFIX_LENGTH

const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length

/**
 * The platform spellings a new key is held to. A desktop install on Windows
 * stores files on a Windows disk, where `a:b` and `a.png.` alias other names,
 * so the doors refuse them there, before the adapter would.
 */
const hostKeyPlatform = () => ({ windows: process.platform === 'win32' })

const WINDOWS_SPELLING_MESSAGE =
  'a reserved character (<>:"|?*) or a trailing "." or space is not allowed'

/**
 * Reject a filename that names somewhere other than itself.
 *
 * A filename is a single segment: `/` and `\` are separators, `..` walks up, and
 * a NUL byte truncates the key inside whatever C library eventually sees it. It
 * must also leave room for the `<uuid>-` prefix inside one stored segment.
 */
const checkUploadFilename = (name: string): UploadRejection | undefined => {
  if (name.includes('..') || name.includes('/') || name.includes('\\')) {
    return {
      reason: 'invalid-filename',
      message: 'Invalid filename: path traversal sequences are not allowed',
    }
  }
  if (name.includes('\x00')) {
    return { reason: 'invalid-filename', message: 'Invalid filename: null bytes are not allowed' }
  }
  if (utf8Bytes(name) > MAX_FILENAME_BYTES) {
    return {
      reason: 'invalid-filename',
      message: `Invalid filename: longer than ${MAX_FILENAME_BYTES} bytes`,
    }
  }
  // Judged as the stored segment `<uuid>-<name>`, so an empty name is still a name.
  if (
    !isCanonicalStorageKey(
      `${'0'.repeat(STORAGE_KEY_UUID_PREFIX_LENGTH)}${name}`,
      hostKeyPlatform()
    )
  ) {
    return { reason: 'invalid-filename', message: `Invalid filename: ${WINDOWS_SPELLING_MESSAGE}` }
  }
  return undefined
}

/**
 * Reject an explicit upload `path` — the storage key a file is stored at,
 * verbatim, with no UUID prefix.
 *
 * Unlike a filename a path MAY contain `/` separators; that is the whole point
 * of the `STORAGE_PUBLIC_PATHS` prefix feature. Traversal, NUL bytes and a
 * leading `/` are still refused, and so is every other spelling a provider
 * would rewrite into a different key — an empty or `.` segment, a trailing `/` —
 * because the owner of a key is looked up by its literal text.
 */
const checkPathSpelling = (path: string): UploadRejection | undefined => {
  if (path.length === 0 || path.startsWith('/')) {
    return { reason: 'invalid-path', message: 'Invalid path: must be a non-empty relative path' }
  }
  if (path.includes('..') || path.includes('\\')) {
    return {
      reason: 'invalid-path',
      message: 'Invalid path: path traversal sequences are not allowed',
    }
  }
  if (path.includes('\x00')) {
    return { reason: 'invalid-path', message: 'Invalid path: null bytes are not allowed' }
  }
  if (utf8Bytes(path) > STORAGE_KEY_MAX_BYTES) {
    return {
      reason: 'invalid-path',
      message: `Invalid path: longer than ${STORAGE_KEY_MAX_BYTES} bytes`,
    }
  }
  if (path.split('/').some((segment) => utf8Bytes(segment) > STORAGE_KEY_SEGMENT_MAX_BYTES)) {
    return {
      reason: 'invalid-path',
      message: `Invalid path: a segment is longer than ${STORAGE_KEY_SEGMENT_MAX_BYTES} bytes`,
    }
  }
  if (!isCanonicalStorageKey(path)) {
    return {
      reason: 'invalid-path',
      message: 'Invalid path: empty or "." segments and a trailing "/" are not allowed',
    }
  }
  if (!isCanonicalStorageKey(path, hostKeyPlatform())) {
    return { reason: 'invalid-path', message: `Invalid path: ${WINDOWS_SPELLING_MESSAGE}` }
  }
  return undefined
}

/**
 * Whether `path` is in a folder its feature alone writes in: the chat's, the
 * comments' and the signing files', in any spelling. No upload creates or
 * replaces a file there.
 */
export const isReservedUploadPath = (path: string): boolean => {
  const folder = engineFolderOf(path)
  return folder === 'chat' || folder === 'comment' || folder === 'signature'
}

/**
 * Reject an explicit upload `path` — the storage key a file is stored at,
 * verbatim — whose spelling a provider would rewrite (see the check above), or
 * which falls in a folder a feature writes in alone ({@link isReservedUploadPath}).
 */
export const checkUploadPath = (path: string): UploadRejection | undefined => {
  if (isReservedUploadPath(path)) {
    return { reason: 'invalid-path', message: 'Invalid path: this prefix is reserved' }
  }
  // Named before the spelling rules, which refuse it too but would not say why.
  if (path.split('/').some(isStagingName)) {
    return {
      reason: 'invalid-path',
      message: 'Invalid path: a segment named ".sovrium-staging-<id>" is reserved',
    }
  }
  if (isStoreMarkName(path)) {
    return { reason: 'invalid-path', message: 'Invalid path: ".sovrium-store" is reserved' }
  }
  return checkPathSpelling(path)
}

/**
 * Whether the bucket's `allowedMimeTypes` admits this type. An absent list
 * admits all. The type is compared without its parameters and in any case:
 * `text/calendar; charset=utf-8` is a `text/calendar` file.
 */
export const isMimeTypeAllowed = (bucket: Readonly<Bucket>, mimeType: string): boolean => {
  const allowed = bucket.allowedMimeTypes
  if (!allowed || allowed.length === 0) return true
  const essence = (mimeType.split(';')[0] ?? '').trim().toLowerCase()
  return allowed.some((entry) => {
    const declared = entry.toLowerCase()
    return declared.endsWith('/*')
      ? essence.startsWith(declared.slice(0, -1))
      : essence === declared
  })
}

/** The refusal of a type the bucket does not declare — a file's, or the one its path names. */
const typeRefusal = (bucket: Readonly<Bucket>, type: string): UploadRejection => ({
  reason: 'mime-type-not-allowed',
  message: `File type '${type}' is not allowed. Allowed types: ${(bucket.allowedMimeTypes ?? []).join(', ')}`,
})

/**
 * Reject an explicit key whose extension names a type the bucket does not
 * declare. A stored object is served by the type its key names, so a path is
 * held to `allowedMimeTypes` as the file is: `quotes/DV-1.pdf` names a PDF, and
 * a key with no extension, or one the engine does not know, names
 * `application/octet-stream`. A bucket that declares no list takes any key.
 */
export const checkUploadPathType = (
  bucket: Readonly<Bucket>,
  path: string
): UploadRejection | undefined => {
  const named = inferMimeFromKey(path)
  return isMimeTypeAllowed(bucket, named) ? undefined : typeRefusal(bucket, named)
}

/**
 * Every rule an explicit key is held to in a given bucket: its spelling and
 * reserved prefixes ({@link checkUploadPath}), then the type it names
 * ({@link checkUploadPathType}).
 */
export const checkBucketUploadPath = (
  bucket: Readonly<Bucket>,
  path: string
): UploadRejection | undefined => checkUploadPath(path) ?? checkUploadPathType(bucket, path)

/**
 * The effective size cap and which tier produced it.
 *
 * A bucket-level limit wins over `STORAGE_MAX_FILE_SIZE`, which wins over the
 * 100MB default. The tier travels with the number so the refusal can name which
 * knob the operator has to turn. `env` is the environment the global cap is
 * read from.
 */
export const resolveMaxFileSize = (
  bucket: Readonly<Bucket>,
  env: ProcessEnvShape
): { readonly limit: number; readonly tier: 'bucket' | 'global' } | undefined => {
  if (bucket.maxFileSize !== undefined) return { limit: bucket.maxFileSize, tier: 'bucket' }
  const globalMax = resolveGlobalMaxFileSize(env)
  return globalMax === undefined ? undefined : { limit: globalMax, tier: 'global' }
}

/**
 * The rules a file stored in no bucket (a comment's file) is held to before
 * its content is read: its name, then the instance's size cap, as large as it
 * may be ({@link checkUploadSize}).
 */
export const checkUnbucketedUploadShape = (
  file: Readonly<Pick<UploadCandidate, 'name' | 'size'>>,
  env: ProcessEnvShape
): UploadRejection | undefined => {
  const named = checkUploadFilename(file.name)
  if (named !== undefined) return named
  const limit = resolveGlobalMaxFileSize(env)
  return limit === undefined || file.size <= limit
    ? undefined
    : {
        reason: 'file-too-large',
        message: `File size ${file.size} bytes exceeds global limit of ${limit} bytes`,
      }
}

/**
 * Run every pre-authentication rule against a candidate upload.
 *
 * Order is filename, then size, then MIME type — cheapest and most specific
 * first, so a caller fixing one problem at a time is told about the one they can
 * act on soonest.
 */
export const checkUploadFile = (
  bucket: Readonly<Bucket>,
  file: Readonly<UploadCandidate>,
  env: ProcessEnvShape
): UploadRejection | undefined => {
  const shape = checkUploadShape(bucket, file, env)
  if (shape) return shape

  if (!isMimeTypeAllowed(bucket, file.type)) {
    return typeRefusal(bucket, file.type)
  }

  return undefined
}

/**
 * The refusal of a file of `size` bytes in `bucket`, or `undefined` when it
 * fits. A cap names the LARGEST size accepted, at both tiers: a file of exactly
 * `maxFileSize` or exactly `STORAGE_MAX_FILE_SIZE` is stored. An upload read as
 * a stream asks it of the bytes counted so far.
 */
export const checkUploadSize = (
  bucket: Readonly<Bucket>,
  size: number,
  env: ProcessEnvShape
): UploadRejection | undefined => {
  const sizeLimit = resolveMaxFileSize(bucket, env)
  if (sizeLimit === undefined || size <= sizeLimit.limit) return undefined
  return {
    reason: 'file-too-large',
    message: `File size ${size} bytes exceeds ${sizeLimit.tier} limit of ${sizeLimit.limit} bytes`,
  }
}

/** The rules a file is held to before its content is read: its name, then its size. */
export const checkUploadShape = (
  bucket: Readonly<Bucket>,
  file: Readonly<Pick<UploadCandidate, 'name' | 'size'>>,
  env: ProcessEnvShape
): UploadRejection | undefined =>
  checkUploadFilename(file.name) ?? checkUploadSize(bucket, file.size, env)

/**
 * Every rule a posted file is held to in `bucket`: its name and size
 * ({@link checkUploadShape}), then the type its content shows
 * ({@link judgeUploadContent}). The answer is the type it is stored and served
 * as, or the refusal.
 */
export const judgeBucketUpload = (
  bucket: Readonly<Bucket>,
  file: {
    readonly name: string
    /** The whole file, or a sample of one read as a stream (its `length` is the file's). */
    readonly bytes: Uint8Array | ByteSample
    readonly declaredType: string
  },
  env: ProcessEnvShape
): { readonly type: string; readonly vouched: readonly string[] } | UploadRejection =>
  checkUploadShape(bucket, { name: file.name, size: file.bytes.length }, env) ??
  judgeUploadContent(bucket, file)

/**
 * The type a file is stored as in `bucket`, or why it is refused, naming the
 * file. The file's claims (its name's type, its declared type) are checked
 * against its content ({@link judgeUpload}); a bucket that lists its types
 * takes it when the list names a claim that holds or the type its content is
 * judged as.
 */
export const judgeUploadContent = (
  bucket: Readonly<Bucket>,
  file: {
    readonly name: string
    readonly bytes: Uint8Array | ByteSample
    readonly declaredType: string
  }
): { readonly type: string; readonly vouched: readonly string[] } | UploadRejection => {
  const verdict = judgeUpload(file.bytes, { name: file.name, mimeType: file.declaredType }, 'name')
  const vouched = [...verdict.holding, ...(verdict.judged === undefined ? [] : [verdict.judged])]
  const listed = (bucket.allowedMimeTypes ?? []).length > 0
  if (!listed || isAdmittedBy(verdict, (type) => isMimeTypeAllowed(bucket, type))) {
    return { type: verdict.stored, vouched }
  }
  const read =
    verdict.judged === undefined
      ? 'is not what its name or declared type says'
      : `reads as ${verdict.judged}`
  return {
    reason: 'mime-type-not-allowed',
    message: `File '${file.name}' is not a type this bucket takes: its content ${read}. Allowed types: ${(bucket.allowedMimeTypes ?? []).join(', ')}`,
  }
}
