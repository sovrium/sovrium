/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { matchesGlob } from '@/domain/kernel/matching/glob-matcher'
import { MAX_TRANSFER_PATH_LENGTH } from './shared'

/**
 * The pure rules of a `transfer` step: where a step path lands on the server,
 * the temporary name an upload is written under, which names a listing
 * pattern keeps, and which failures a retry may repeat.
 */

/** A remote path, or why the step may not use it. */
export type ConfinedPath =
  { readonly ok: true; readonly remote: string } | { readonly ok: false; readonly refusal: string }

// eslint-disable-next-line no-control-regex -- refusing control characters is the point of this rule.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/

/** The base directory without its trailing slashes; `/` stays `/`. */
const trimmedBase = (baseDirectory: string): string => {
  const trimmed = baseDirectory.replace(/\/+$/, '')
  return trimmed === '' ? '/' : trimmed
}

/**
 * The server path of `path`, relative to `baseDirectory`, or why it is
 * refused: an empty path, a `..` or `.` segment, an empty segment, a leading
 * `/`, a backslash, NUL or any character under U+0020 (and DEL), or more than
 * 1024 characters. Nothing is normalised: a refused path is never rewritten
 * into an accepted one.
 */
export const confineTransferPath = (baseDirectory: string, path: string): ConfinedPath => {
  const refuse = (why: string): ConfinedPath => ({
    ok: false,
    refusal: `the path ${why}; a step path stays under the connection's base directory`,
  })
  if (path === '') return refuse('is empty')
  if (path.length > MAX_TRANSFER_PATH_LENGTH) {
    return refuse(`is longer than ${String(MAX_TRANSFER_PATH_LENGTH)} characters`)
  }
  if (CONTROL_CHARACTER.test(path)) return refuse('holds a control character')
  if (path.includes('\\')) return refuse('holds a backslash')
  if (path.startsWith('/')) return refuse('starts with a slash')
  const segments = path.split('/')
  if (segments.some((segment) => segment === '..' || segment === '.')) {
    return refuse('holds a . or .. segment')
  }
  if (segments.some((segment) => segment === '')) return refuse('holds an empty segment')
  const base = trimmedBase(baseDirectory)
  return { ok: true, remote: base === '/' ? `/${path}` : `${base}/${path}` }
}

/** The base directory itself, as a listing with no path reads it. */
export const transferBaseDirectory = (baseDirectory: string | undefined): string =>
  trimmedBase(baseDirectory ?? '/')

/** The directory holding a remote file path. */
export const remoteDirectoryOf = (remote: string): string => {
  const slash = remote.lastIndexOf('/')
  return slash <= 0 ? '/' : remote.slice(0, slash)
}

/** The last segment of a remote path: the file's name. */
export const remoteNameOf = (remote: string): string => remote.slice(remote.lastIndexOf('/') + 1)

/**
 * The name an upload is written under before its rename:
 * `<name>.sovrium-<16 hex>.part`, in the target's own directory.
 */
export const temporaryUploadPath = (remote: string, hex16: string): string =>
  `${remote}.sovrium-${hex16}.part`

/**
 * Whether `name` matches a listing `pattern`: `*` is any run of characters
 * (none included), `?` exactly one, every other character itself. Matched by
 * the kernel glob matcher, in time proportional to the name.
 */
export const matchesTransferPattern = (pattern: string, name: string): boolean =>
  matchesGlob(pattern, name, { questionMarkIsAnyCharacter: true })

/** The stage a transfer failure happened at, in the order a step reaches them. */
export type TransferFailureStage =
  | 'refused-path'
  | 'too-large'
  | 'unreachable'
  | 'connect'
  | 'host-key'
  | 'tls'
  | 'sign-in'
  | 'exists'
  | 'remote'
  | 'connection-lost'
  | 'timeout'

/** Failures no attempt answers differently: never retried. */
const NEVER_RETRIED: ReadonlySet<TransferFailureStage> = new Set([
  'refused-path',
  'too-large',
  'host-key',
  'sign-in',
  'exists',
])

/** The operators whose request changes the server: never repeated once it may have been sent. */
const CHANGES_THE_SERVER: ReadonlySet<string> = new Set(['upload', 'rename', 'delete'])

/**
 * Whether a failed transfer may be tried again. A refusal that would answer
 * the same way (a path, a size, a host key, a sign-in) never; a download or a
 * listing on every other failure; an upload, a rename or a delete only when
 * nothing of its request was sent (`sent` false).
 */
export const isRetryableTransferFailure = (
  operator: string,
  stage: TransferFailureStage,
  sent: boolean
): boolean => {
  if (NEVER_RETRIED.has(stage)) return false
  if (!CHANGES_THE_SERVER.has(operator)) return true
  return !sent
}

/** Pieces of a secret shorter than this are not scrubbed: they would match ordinary words. */
const MIN_SECRET_PIECE = 6

/**
 * `text` with every secret removed: each whole value, and each line of a
 * multi-line one (a private key's body), replaced by `[redacted]`. A server's
 * banner or error that repeats a password never carries it on.
 */
export const redactTransferSecrets = (
  text: string,
  secrets: readonly (string | undefined)[]
): string => {
  const pieces = secrets
    .flatMap((secret) => (secret === undefined ? [] : [secret, ...secret.split(/\r?\n/)]))
    .map((piece) => piece.trim())
    .filter((piece) => piece.length >= MIN_SECRET_PIECE)
    .toSorted((left, right) => right.length - left.length)
  return pieces.reduce((scrubbed, piece) => scrubbed.split(piece).join('[redacted]'), text)
}

/** Pieces of a path shorter than this are not scrubbed: they would match ordinary words. */
const MIN_PATH_PIECE = 3

/**
 * `text` with every remote path of a step removed, for a `confidential`
 * automation: each whole path, its directory and its file name (and those
 * of the step path it came from) replaced by `[path]`, longest first. The
 * message keeps what failed (opened, written, renamed, removed), never where.
 */
export const redactTransferPaths = (text: string, paths: readonly string[]): string => {
  const pieces = paths
    .flatMap((path) => [path, remoteDirectoryOf(path), remoteNameOf(path)])
    .filter((piece) => piece !== '/' && piece.length >= MIN_PATH_PIECE)
    .toSorted((left, right) => right.length - left.length)
  return pieces.reduce((scrubbed, piece) => scrubbed.split(piece).join('[path]'), text)
}
