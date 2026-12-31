/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data } from 'effect'

/** Why a stored write-only value could not be read back as its plaintext. */
export type FieldDecryptionReason =
  /** The envelope names another key than the one this instance derives. */
  | 'key'
  /** The tag does not authenticate: tampered, or bound to another table or field. */
  | 'tag'
  /** A plain-text value in a field declaring `encrypted: true`. */
  | 'plaintext'

const REASON_TEXT: Readonly<Record<FieldDecryptionReason, string>> = {
  key: 'it was encrypted under another key than this instance holds (check SOVRIUM_ENCRYPTION_KEY)',
  tag: 'its envelope does not authenticate for this field: it was altered, or copied from another field',
  plaintext:
    'it is stored as plain text and the field declares encrypted: true (run sovrium migrate --encrypt-fields)',
}

/**
 * A write-only value stored encrypted (ADR-060) could not be read as its
 * plaintext. The read FAILS rather than answering an empty value in its place:
 * a system run that reads nothing would carry on with nothing, and the operator
 * would never learn the key changed.
 *
 * The message names the table and the field, and never a value or its envelope.
 * It lives in the domain because the use-case reading the value — a system
 * run's record step — acts on it, and may not import the cipher.
 */
export class FieldDecryptionError extends Data.TaggedError('FieldDecryptionError')<{
  readonly message: string
  readonly table: string
  readonly field: string
  readonly reason: FieldDecryptionReason
}> {}

/** The error for `table.field`, its message naming both and the reason, never the value. */
export const fieldDecryptionError = (
  table: string,
  field: string,
  reason: FieldDecryptionReason
): Readonly<FieldDecryptionError> =>
  new FieldDecryptionError({
    message: `The value of ${table}.${field} cannot be read: ${REASON_TEXT[reason]}`,
    table,
    field,
    reason,
  })
