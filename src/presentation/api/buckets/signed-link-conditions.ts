/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a bucket's file condition asks of a signed link: whether it admits the
 * link for its minter, and the type an upload link binds and is judged on.
 */

import { Effect } from 'effect'
import {
  readOtherSpelling,
  readStoredObjectOwner,
} from '@/application/use-cases/buckets/bucket-file-programs'
import {
  judgeBucketFileFacts,
  judgeStoredBucketFile,
  storedFileHiddenFrom,
} from '@/application/use-cases/buckets/file-rule-judgement'
import {
  constraintRefusalMessage,
  constraintsForSign,
  judgedUploadType,
  withJudgedType,
  withOrganization,
  type SignRequestBody,
} from '@/application/use-cases/buckets/signed-upload-constraints'
import { inferMimeFromKey } from '@/domain/kernel/identity/mime-types'
import { fileReaderOf } from '@/presentation/api/buckets/file-reader'
import { objectAlreadyStored } from '@/presentation/api/buckets/file-writes'
import { fileExists } from '@/presentation/api/buckets/signed-download'
import { notFound, storageErrorBody } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'
import type { Context } from 'hono'

/**
 * Whether the bucket's file condition admits the link asked for, judged for its
 * minter: a download link against the stored file, an upload link against the
 * path it names, the minter as its uploader and the type it binds.
 */
export const linkAdmittedByFileRule = (
  c: Context,
  link: {
    readonly app: App
    readonly bucket: Bucket
    readonly operation: 'download' | 'upload'
    readonly path: string
    /** The type an upload link binds and is judged on (`judgedUploadType`). */
    readonly type?: string | undefined
  }
) => {
  const userId = getSessionContext(c)?.userId
  const caller = {
    ...{ app: link.app, bucket: link.bucket },
    ...fileReaderOf(getSessionContext(c)),
  }
  return link.operation === 'download'
    ? judgeStoredBucketFile(caller, 'download', link.path)
    : judgeBucketFileFacts(caller, 'upload', {
        key: link.path,
        uploadedBy: userId,
        mimeType: link.type ?? inferMimeFromKey(link.path),
      })
}

/**
 * The constraints an upload link binds, clamped to the bucket and carrying its
 * signer, and the type it is judged on: under an upload condition the link
 * binds that type. A 400 for constraints the request may not ask; nothing for
 * a download link.
 */
export const boundConstraints = (
  c: Context,
  link: {
    readonly bucket: Bucket
    readonly operation: 'download' | 'upload'
    readonly path: string
    readonly body: SignRequestBody
    /** The organisation the signer files under (`filingOrganization`). */
    readonly organization: string | undefined
  }
) => {
  const signer = { bucket: link.bucket, uploadedBy: getSessionContext(c)?.userId }
  const asked = constraintsForSign(link.operation, link.body, signer, requestEnv(c))
  if (asked === 'invalid' || asked === 'type-not-allowed') {
    return c.json(storageErrorBody(constraintRefusalMessage(asked), 'BAD_REQUEST'), 400)
  }
  if (asked === undefined) return { constraints: undefined, type: undefined }
  const constraints = withOrganization(
    withJudgedType(asked, link.bucket, link.path),
    link.organization
  )
  return { constraints, type: judgedUploadType(constraints, link.path) }
}

/**
 * The key under which the bucket already holds the object a write at `path`
 * would land on: `path` itself, or another spelling of it this bucket holds;
 * `undefined` when it holds none. An unreadable catalog answers `undefined`
 * here; the write that follows reads the same catalog and surfaces the outage
 * itself.
 */
const storedKeyAt = (path: string, bucket: string) =>
  Effect.all([readStoredObjectOwner({ key: path, bucket }), readOtherSpelling({ key: path })]).pipe(
    // effect-swallow: an unreadable catalog answers no stored key here; the write that follows reads the same catalog and surfaces the outage itself.
    Effect.result,
    Effect.map((result): string | undefined => {
      if (result._tag === 'Failure') return undefined
      const [exact, other] = result.success
      if (exact.stored) return path
      // A second spelling of an object this bucket holds is that object.
      return other?.bucket === bucket ? other.key : undefined
    })
  )

/**
 * Whether the bucket already holds an object at `path` (or another spelling of
 * it), read from the catalog without touching the bytes. A signed upload
 * writes a NEW object: replacing one goes through the upload route, where the
 * object's owner is checked first.
 */
export const objectStoredAt = (path: string, bucket: string) =>
  Effect.map(storedKeyAt(path, bucket), (key) => key !== undefined)

/**
 * What an upload link at `link.path` would meet: `free` (nothing stored
 * there), `hidden` (a file the bucket's download condition hides from the
 * link's minter, answered as a refused link), or `taken` (a file she may see,
 * the released conflict). A judgement that cannot be reached propagates.
 */
export const uploadTargetOf = (
  c: Context,
  link: { readonly app: App; readonly bucket: Bucket; readonly path: string }
) =>
  Effect.gen(function* () {
    const storedKey = yield* storedKeyAt(link.path, link.bucket.name)
    if (storedKey === undefined) return 'free' as const
    const caller = {
      ...{ app: link.app, bucket: link.bucket },
      ...fileReaderOf(getSessionContext(c)),
    }
    return (yield* storedFileHiddenFrom(caller, storedKey))
      ? ('hidden' as const)
      : ('taken' as const)
  })

/**
 * Download URLs must reference an existing file; upload URLs must not — a
 * signed upload writes a NEW object — and one at a file the download condition
 * hides is refused as a link the condition refuses. The refusal, or `undefined`.
 */
const refuseByStoredObject = (c: Context, link: Parameters<typeof linkAdmittedByFileRule>[1]) =>
  link.operation === 'download'
    ? Effect.map(fileExists(link.path, link.bucket.name), (exists) =>
        exists ? undefined : notFound(c, 'File not found')
      )
    : Effect.map(uploadTargetOf(c, link), (target) =>
        target === 'hidden'
          ? notFound(c, 'File not found')
          : target === 'taken'
            ? objectAlreadyStored(c)
            : undefined
      )

/**
 * The refusal a link earns, or `undefined`: the bucket's file condition first,
 * so a link is minted only for what its holder could do herself and a refused
 * caller is answered alike whether or not a file is stored at the path; then
 * the stored-object rule ({@link refuseByStoredObject}).
 */
export const refuseLink = (c: Context, link: Parameters<typeof linkAdmittedByFileRule>[1]) =>
  Effect.gen(function* () {
    if (!(yield* linkAdmittedByFileRule(c, link))) return notFound(c, 'File not found')
    return yield* refuseByStoredObject(c, link)
  })
