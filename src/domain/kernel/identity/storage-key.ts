/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pure helpers for the shared storage-key convention.
 *
 * Sovrium uploads store files under a `<uuid>-<filename>` key (the random
 * per-upload prefix avoids filename collisions while keeping the human-readable
 * filename as a suffix). The `buildUploadStorageKey` use-case
 * (`@/application/use-cases/buckets/upload-key`) produces that key; the download / signed-URL paths strip the prefix again so
 * the original filename surfaces in `Content-Disposition`.
 *
 * This module is the DOMAIN-LAYER home of the prefix-strip so the application
 * layer (e.g. the bucket file-browser list projection) can derive the original
 * filename from a persisted `file_storage_metadata.filename` (which the storage
 * adapters set to the key's basename, i.e. the uuid-prefixed value) WITHOUT
 * reaching into the presentation layer. It mirrors the regex used by the
 * presentation-side `stripUuidPrefix` reader so every consumer agrees on exactly
 * one prefix shape.
 */

/**
 * Width, in characters, of the `<uuid>-` prefix: 36 for the canonical UUID text
 * form (`8-4-4-4-12`, dashes included) plus the separating `-`.
 *
 * Exported because the strip has to happen in SQL as well as here. The bucket
 * file browser orders by the name it DISPLAYS, and what it displays is the
 * stripped value — so `ORDER BY filename` would order four files by their random
 * prefixes. The database therefore reproduces the strip, and takes its width
 * from this constant rather than re-counting it: two spellings of the same rule
 * cannot be checked against each other by eye, so they share the number instead.
 */
export const STORAGE_KEY_UUID_PREFIX_LENGTH = 37

/**
 * Strip the `<uuid>-` prefix a Sovrium upload key carries, returning the
 * original filename. A key with no matching prefix (e.g. a verbatim
 * public-route `explicitPath`) is returned unchanged.
 */
export function stripStorageKeyUuidPrefix(key: string): string {
  const match = key.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(.+)$/i)
  return match?.[1] ?? key
}

/**
 * The longest key, in UTF-8 bytes, a storage provider will hold. 1024 is the
 * object-key ceiling of S3 and its compatibles; a longer key is refused by the
 * store itself, after the request has been accepted.
 */
export const STORAGE_KEY_MAX_BYTES = 1024

/**
 * The longest single `/`-separated segment, in UTF-8 bytes. 255 is the file-name
 * ceiling of every filesystem the local provider writes to (ext4, APFS, NTFS);
 * a longer segment fails the write with `ENAMETOOLONG`.
 */
export const STORAGE_KEY_SEGMENT_MAX_BYTES = 255

const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length

/**
 * Characters Windows refuses in a file name: the reserved punctuation and the
 * control range. `:` is the dangerous one, because NTFS does not always refuse
 * it: it reads `a:b` as the stream `b` of the file `a`.
 */
// eslint-disable-next-line no-control-regex -- the control range is exactly what Windows refuses
const WINDOWS_RESERVED_CHARACTERS = /[<>:"|?*\u0001-\u001f]/

/**
 * Whether a segment is a second spelling of another name on Windows: a reserved
 * character, or a trailing `.` or space, which Windows strips silently (`a.png.`
 * and `a.png ` both open `a.png`).
 */
const isWindowsAliasSegment = (segment: string): boolean =>
  WINDOWS_RESERVED_CHARACTERS.test(segment) || segment.endsWith('.') || segment.endsWith(' ')

/** Which platform-specific spellings a key is also checked against. */
export interface StorageKeyPlatform {
  /** Refuse the spellings Windows would alias or reject: files written on a Windows disk. */
  readonly windows?: boolean
}

/**
 * Whether `key` names exactly one stored object, with nothing for a filesystem
 * or an object-store client to rewrite.
 *
 * Storage keys are flat strings, and ownership is recorded against the literal
 * string. A key that a provider would NORMALISE into a different one — a `.` or
 * `..` segment, an empty segment, a leading or trailing `/`, a `\` that some
 * platforms (and the S3 client) read as a separator — is therefore a second
 * spelling of somebody else's key: the catalog finds no owner for the spelling,
 * and the bytes land on the object it resolves to. A NUL byte truncates the key
 * in whatever C library eventually reads it. Each is refused here, so every
 * spelling a provider accepts is the only spelling of its object.
 *
 * A key longer than {@link STORAGE_KEY_MAX_BYTES}, or with a segment longer than
 * {@link STORAGE_KEY_SEGMENT_MAX_BYTES}, is refused too: no provider can store
 * it, and refusing it here turns the provider's failure into the caller's error.
 *
 * With `{ windows: true }` the Windows-only spellings are refused as well: a
 * reserved character such as `:`, or a segment ending in `.` or a space. They
 * are ordinary characters on every other platform and in object stores.
 *
 * Dots inside a segment (`report..final.pdf`) are ordinary characters.
 */
/**
 * The name the local provider stages a write's bytes under, beside its key,
 * until one rename moves them into place: `.sovrium-staging-<uuid>`. Read in
 * any letter case, since a disk that folds case would resolve either spelling
 * onto the staged file.
 */
const STAGING_NAME =
  /^\.sovrium-staging-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Whether a key segment is the name of bytes staged for a write, not a stored
 * object. Such a name is reserved: no key may hold it as a segment, so a write
 * can never land on, or read, bytes another write is still staging.
 */
export const isStagingName = (segment: string): boolean => STAGING_NAME.test(segment)

/**
 * The file a local store keeps at its folder's root to name the store
 * (`store-mark.ts`). Not a stored object: its name is reserved as a key.
 */
export const STORE_MARK_NAME = '.sovrium-store'

/**
 * A key folded the way a disk that ignores letter case compares names: Unicode
 * NFC, upper-cased then lower-cased, NFC again. Upper-casing reaches the
 * letters lower-casing leaves alone: `ſ` (long s) becomes `s`, the Kelvin sign
 * `k`, and a final `ς` meets `σ` through `Σ`. A first lower-casing brings the
 * capital `ẞ` to `ß`, which upper-casing alone keeps, so both meet `ss`. It
 * folds slightly more than a disk does (`ß` meets `ss`), which only refuses a
 * key, never lets two keys reach one file. No locale is used, so `İ` folds the
 * same way on every server. Shared by every check that compares two names a
 * disk may open as one file: the storage keys and the entries of a bundle.
 */
export const foldStorageKeyCase = (key: string): string =>
  key.normalize('NFC').toLowerCase().toUpperCase().toLowerCase().normalize('NFC')

/**
 * Whether `key` is the store mark's name, in any spelling a disk that ignores
 * letter case resolves onto the mark (`.SOVRIUM-STORE`, `.ſovrium-store`).
 */
export const isStoreMarkName = (key: string): boolean => foldStorageKeyCase(key) === STORE_MARK_NAME

export const isCanonicalStorageKey = (
  key: string,
  platform: Readonly<StorageKeyPlatform> = {}
): boolean =>
  key !== '' &&
  !isStoreMarkName(key) &&
  !key.includes('\\') &&
  !key.includes('\u0000') &&
  utf8Bytes(key) <= STORAGE_KEY_MAX_BYTES &&
  key
    .split('/')
    .every(
      (segment) =>
        segment !== '' &&
        segment !== '.' &&
        segment !== '..' &&
        utf8Bytes(segment) <= STORAGE_KEY_SEGMENT_MAX_BYTES &&
        !isStagingName(segment) &&
        !(platform.windows === true && isWindowsAliasSegment(segment))
    )

/** How a storage host tells two keys apart. */
export interface StorageKeyComparison {
  /**
   * The host folds letter case: `Brief.txt` and `brief.txt` are one file. True
   * for a local directory on a case-insensitive disk, false for object stores.
   */
  readonly caseInsensitive: boolean
}

/**
 * The form two keys are compared in to decide whether they name one stored
 * object: Unicode NFC always, because a disk that folds normalisation keeps
 * `é` and `e` + U+0301 as one file and one that does not still shows the two as
 * the same name; plus letter case when the host folds it.
 *
 * Letter case is folded by upper-casing, then lower-casing, then NFC again,
 * with no locale: `ſ` meets `s`, the Kelvin sign `k` and a final `ς` meets `σ`,
 * as on a disk that ignores case, and `İ` folds the same way on every server.
 * `ß` and `ẞ` meet `ss`, which a disk keeps apart from `ß`: that refuses a key,
 * never merges two. The store mark's name is read with the same fold.
 *
 * This is a COMPARISON form only. A key is stored and served as written.
 */
export const storageKeyCollisionForm = (
  key: string,
  comparison: Readonly<StorageKeyComparison>
): string => (comparison.caseInsensitive ? foldStorageKeyCase(key) : key.normalize('NFC'))

/**
 * Whether `candidate` is a second spelling of the stored key `stored`: a
 * different string that the host would resolve to the same object.
 */
export const isSecondStorageKeySpelling = (
  stored: string,
  candidate: string,
  comparison: Readonly<StorageKeyComparison>
): boolean =>
  stored !== candidate &&
  storageKeyCollisionForm(stored, comparison) === storageKeyCollisionForm(candidate, comparison)

/**
 * The prefix of every chat attachment's storage key. Such an object is the
 * uploader's alone and is served only by the chat's own route
 * (`GET /api/ai/chat/attachments/:id`), never by a bucket route.
 */
export const CHAT_ATTACHMENT_KEY_PREFIX = 'ai-chat/'

/**
 * The prefix of every file attached to a comment. Such an object is served
 * only by its comment's own route
 * (`GET /api/tables/{table}/records/{record}/comments/{comment}/attachments/{id}`),
 * to whoever may read the comment, never by a bucket route.
 */
export const COMMENT_ATTACHMENT_KEY_PREFIX = 'record-comments/'

/**
 * The prefix of every file the signing path keeps: a request's documents and
 * marks, and the mark of a signature captured on a record. A request's file is
 * read by the people its request is for.
 */
export const SIGNATURE_EVIDENCE_KEY_PREFIX = 'signature-evidence/'

/** The prefix every browser screenshot of an automation run is stored under. */
export const BROWSER_ARTIFACT_PREFIX = 'browser-runs/'

/** A folder the engine keeps files in for one of its features. */
export type EngineFolder = 'chat' | 'comment' | 'signature' | 'run-screenshot'

const ENGINE_FOLDER_PREFIXES: readonly (readonly [string, EngineFolder])[] = [
  [CHAT_ATTACHMENT_KEY_PREFIX, 'chat'],
  [COMMENT_ATTACHMENT_KEY_PREFIX, 'comment'],
  [SIGNATURE_EVIDENCE_KEY_PREFIX, 'signature'],
  [BROWSER_ARTIFACT_PREFIX, 'run-screenshot'],
]

/**
 * The form a key is read in to tell which engine folder it is in: letter case
 * and Unicode composition folded, and a leading slash, which no stored key
 * carries, dropped. Every spelling a storage host could resolve to one file
 * reads as one.
 */
export const engineKeyForm = (key: string): string =>
  storageKeyCollisionForm(key, { caseInsensitive: true }).replace(/^\/+/, '')

/**
 * The engine folder `key` is in, in any spelling, or `undefined` for a file an
 * app keeps for itself. THE one place that says which folders belong to a
 * feature of the engine: who reads such a file is that feature's answer
 * (`engine-file-owner.ts`), and only that feature writes there, except beside a
 * run's screenshots, where an app may store files of its own.
 */
export const engineFolderOf = (key: string): EngineFolder | undefined => {
  const form = engineKeyForm(key)
  return ENGINE_FOLDER_PREFIXES.find(([prefix]) => form.startsWith(prefix))?.[1]
}

/**
 * Whether `key` names a chat attachment or a comment's file, in any spelling: a
 * file no bucket route, signed link or automation file step serves.
 */
export const isPrivateAttachmentKey = (key: string): boolean => {
  const folder = engineFolderOf(key)
  return folder === 'chat' || folder === 'comment'
}

/**
 * The order an object store lists its keys in: UTF-8 byte order, which is
 * Unicode code point order. JavaScript's `<` compares UTF-16 code units and
 * disagrees with it once a key holds a character above U+FFFF beside one in
 * U+E000–U+FFFF, so every listing that cuts a `limit` or a page cursor
 * compares keys with this instead. Negative when `a` sorts first.
 */
export const compareStorageKeys = (a: string, b: string): number =>
  a === b ? 0 : compareFromIndex(a, b, 0)

/**
 * The code point walk behind {@link compareStorageKeys}, from UTF-16 index
 * `index` of two keys equal before it. Reads one code point per step with
 * `codePointAt` and allocates nothing, where splitting both keys into arrays
 * of characters cost two allocations per comparison of a whole listing sort.
 * Both keys share the prefix walked so far, so one index serves both.
 */
const compareFromIndex = (a: string, b: string, index: number): number => {
  if (index >= a.length) return index >= b.length ? 0 : -1
  if (index >= b.length) return 1
  const left = a.codePointAt(index) ?? 0
  const right = b.codePointAt(index) ?? 0
  if (left !== right) return left - right
  return compareFromIndex(a, b, index + (left > 0xff_ff ? 2 : 1))
}
