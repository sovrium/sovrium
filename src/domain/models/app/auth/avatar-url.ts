/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an avatar URL is allowed to be.
 *
 * `auth.user.image` is projected by several readers into OTHER users' browsers
 * as an `<img src>`. That makes the column a cross-account rendering surface,
 * not a private profile field, so the only safe value is one this instance
 * itself issued: a root-relative object in a bucket it serves.
 *
 * The single accepted shape is the URL the buckets route already produces —
 * `/api/buckets/{bucket}/files/{key}` (`buckets.ts`, `GET
 * /api/buckets/:bucketName/files/:filename{.+}`). The key may itself contain
 * `/`, which is why the tail is not restricted to a single segment.
 *
 * Everything else is refused: an absolute or protocol-relative URL (the picture is then
 * never fetched from a host the operator did not choose), a URI of any other scheme, any
 * other path of this origin (it is not an avatar), and a `..` segment (the check
 * describes exactly the object that is fetched).
 *
 * This predicate judges the SHAPE of a stored value, for the READ path. The write guard
 * refuses every non-null client-supplied value outright, so an avatar is only ever set by
 * the upload route.
 */

import type { Bucket } from '@/domain/models/app/buckets'

/**
 * `/api/buckets/{bucket}/files/{key}`.
 *
 * The literal `/api/buckets/` prefix is what rejects a protocol-relative
 * `//host/…`; `\S` forbids whitespace and control characters anywhere in the
 * value, so a newline cannot smuggle a second line past a line-anchored reader.
 */
const ISSUED_AVATAR_URL_PATTERN = /^\/api\/buckets\/[A-Za-z0-9._-]+\/files\/\S+$/

/** `true` when `value` is a bucket-object URL this instance issues. */
export const isIssuedAvatarUrl = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  if (!ISSUED_AVATAR_URL_PATTERN.test(value)) return false
  // A `..` segment would walk out of the bucket prefix the pattern just
  // matched, making the check describe a different object than the one fetched.
  return !value.split('/').includes('..')
}

/**
 * The bucket an avatar object lives in.
 *
 * An avatar is rendered into every other user's browser, so it has to sit
 * somewhere the readers can actually fetch it from — which is why the upload
 * route requires the app to declare a bucket by this name rather than inventing
 * one. Storage keys are FLAT (they carry no bucket), so this name selects the
 * permission row that gates the download, not a physical location.
 */
export const AVATAR_BUCKET_NAME = 'avatars'

/**
 * The avatar bucket the ENGINE owns, for an app that declares none.
 *
 * The operator console ships inside every binary and lets anyone signed in set a profile
 * picture, so it cannot require the host to have declared a bucket on its behalf.
 *
 * `public: false` with NO `permissions`, and both halves are deliberate. The download
 * gate reads an undeclared `download` as
 * user — an avatar only its owner can load is not an avatar, since the console
 * draws it in a member directory and beside every comment — and answers 404,
 * never 403, to an anonymous one, so the URL cannot be used to enumerate which
 * accounts carry a picture (S1).
 *
 * This is a FALLBACK and never an override: {@link resolveAvatarBucket} returns
 * it only when the host declares no bucket of this name. A host that wants
 * public avatars declares its own and keeps every rule it wrote, its `public`
 * flag and its `permissions.download` included.
 */
const ENGINE_OWNED_AVATAR_BUCKET: Bucket = { name: AVATAR_BUCKET_NAME, public: false }

/**
 * The bucket an avatar is stored in and served from — the host's own if it
 * declares one, otherwise {@link ENGINE_OWNED_AVATAR_BUCKET}.
 *
 * ONE function for both directions, deliberately. The upload route mints a URL naming
 * this bucket and the download route gates reads on it, so the two answering differently
 * would mean minting URLs nothing serves.
 *
 * Storage keys are FLAT and carry no bucket, so the name selects the permission
 * row rather than a physical location. That is what makes the fallback
 * possible at all, and it is also why erasing an account still finds the object
 * whether the host declared the bucket or not.
 */
export const resolveAvatarBucket = (buckets: readonly Bucket[] | undefined): Bucket =>
  buckets?.find((bucket) => bucket.name === AVATAR_BUCKET_NAME) ?? ENGINE_OWNED_AVATAR_BUCKET

/**
 * The URL for a stored avatar object — the one value the write guard's
 * counterpart, {@link isIssuedAvatarUrl}, is meant to accept.
 *
 * This is the ONLY place an avatar URL is minted. The guard refuses every
 * client-supplied value outright, so "the server issued this" is a fact that
 * exists precisely because this function is unreachable from a request body.
 */
export const buildIssuedAvatarUrl = (key: string): string =>
  `/api/buckets/${AVATAR_BUCKET_NAME}/files/${key}`

/**
 * The storage key inside an issued avatar URL, or `undefined` when the value is
 * not one this instance issued.
 *
 * The inverse of {@link buildIssuedAvatarUrl}, and deliberately gated on
 * {@link isIssuedAvatarUrl} rather than on a bare `split`: the two callers that
 * need it (clearing an avatar, and erasing an account) turn the result into a
 * `StorageService.delete`, so a value that merely LOOKS path-shaped must not be
 * allowed to name an object. A legacy row holding `https://evil.example/x.gif`
 * yields `undefined` and deletes nothing, which is the correct outcome: there is
 * no local object to remove.
 */
export const avatarStorageKeyFromUrl = (value: unknown): string | undefined => {
  if (!isIssuedAvatarUrl(value)) return undefined
  const marker = '/files/'
  const at = value.indexOf(marker)
  // `isIssuedAvatarUrl` has already established a non-empty tail after the
  // marker, so this slice is always a real key.
  return value.slice(at + marker.length)
}
