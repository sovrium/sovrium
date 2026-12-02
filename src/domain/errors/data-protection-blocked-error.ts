/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record write a table's `block` data-protection rule refuses: a covered
 * field holds a value a built-in detector recognises (a card number, an IBAN,
 * a national id). Raised by the write orchestrations, which every road a
 * record is written through passes, before anything is read or written.
 *
 * Every transport answers it `400 DATA_PROTECTION_BLOCKED`, naming the field
 * and the detector. It NEVER carries the value: the violations hold the field
 * name and the detector only, and the messages are fixed sentences.
 */

/** One refused field, and the detector that recognised its value. */
export interface DataProtectionBlockedEntry {
  readonly field: string
  readonly detector: string
  readonly message: string
  /** Position of the row in a bulk write, counted from 0. */
  readonly index?: number
}

export class DataProtectionBlockedError extends Error {
  readonly _tag = 'DataProtectionBlockedError'
  readonly violations: readonly DataProtectionBlockedEntry[]

  constructor(violations: readonly DataProtectionBlockedEntry[]) {
    super(violations[0]?.message ?? 'A value this table does not accept was refused')
    // eslint-disable-next-line functional/no-expression-statements -- Required for Error subclass
    this.name = 'DataProtectionBlockedError'
    // eslint-disable-next-line functional/no-expression-statements -- Required for Error subclass
    this.violations = violations
  }
}

/** Narrow a caught value to a data-protection refusal. Pure. */
export const isDataProtectionBlockedError = (error: unknown): error is DataProtectionBlockedError =>
  error instanceof DataProtectionBlockedError ||
  (typeof error === 'object' &&
    error !== null &&
    (error as { readonly _tag?: unknown })._tag === 'DataProtectionBlockedError')
