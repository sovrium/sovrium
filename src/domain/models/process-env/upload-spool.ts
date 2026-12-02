/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where uploads wait while they arrive, and how much of the disk they may
 * hold together.
 *
 * - `UPLOAD_SPOOL_MAX_BYTES`: the most bytes the uploads still arriving may
 *   hold on disk at once, 512 MiB unset. Past it a NEW upload is answered
 *   `503` with `Retry-After`; an upload arriving alone is never refused by it,
 *   a single file being bounded by the size caps.
 * - `UPLOAD_SPOOL_DIR`: the directory they wait in. Unset, a private
 *   directory of the process in `TMPDIR`.
 */

import { parsePositiveIntEnv } from '@/domain/models/process-env/positive-int-env'

/** The most bytes uploads in progress may hold together when `UPLOAD_SPOOL_MAX_BYTES` is unset: 512 MiB. */
export const DEFAULT_UPLOAD_SPOOL_MAX_BYTES = 536_870_912

/** What `UPLOAD_SPOOL_MAX_BYTES` reads as: the cap, or the refusal of a value that is no cap. */
export type UploadSpoolMaxBytes =
  | { readonly kind: 'cap'; readonly bytes: number }
  | { readonly kind: 'invalid'; readonly message: string }

/**
 * `UPLOAD_SPOOL_MAX_BYTES`: 512 MiB when unset or blank, the value when it is
 * a whole number above zero, and a refusal naming the variable otherwise (a
 * cap the operator set is never silently dropped).
 */
export const readUploadSpoolMaxBytes = (
  env: Readonly<Record<string, string | undefined>>
): UploadSpoolMaxBytes => {
  const raw = env['UPLOAD_SPOOL_MAX_BYTES']
  if (raw === undefined || raw.trim() === '') {
    return { kind: 'cap', bytes: DEFAULT_UPLOAD_SPOOL_MAX_BYTES }
  }
  const bytes = parsePositiveIntEnv(raw)
  return bytes === undefined
    ? {
        kind: 'invalid',
        message: `Invalid UPLOAD_SPOOL_MAX_BYTES: expected a positive integer number of bytes, got "${raw}"`,
      }
    : { kind: 'cap', bytes }
}

/** The cap uploads in progress share, the default standing in for a value the start refused. */
export const uploadSpoolMaxBytes = (env: Readonly<Record<string, string | undefined>>): number => {
  const read = readUploadSpoolMaxBytes(env)
  return read.kind === 'cap' ? read.bytes : DEFAULT_UPLOAD_SPOOL_MAX_BYTES
}

/** `UPLOAD_SPOOL_DIR`, or `undefined` when unset or blank: the process's own directory in `TMPDIR`. */
export const uploadSpoolDirOf = (
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const raw = env['UPLOAD_SPOOL_DIR']?.trim()
  return raw === undefined || raw === '' ? undefined : raw
}
