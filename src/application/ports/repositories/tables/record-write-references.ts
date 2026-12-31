/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type {
  BusinessRuleViolationError,
  DatabaseError,
  ForeignKeyViolationError,
  StaleWriteError,
  ValidationError,
} from '@/domain/errors'
import type { EncryptedColumns } from '@/domain/models/app/tables/write-only-field-service'

/**
 * What one field of a write names that no foreign key checks: the accounts of a
 * list of people (`user`, `allowMultiple`), or the stored files of an
 * attachment field, by key. The write confirms them inside its own transaction
 * and holds them until it commits, so an account erased meanwhile, or a file
 * removed meanwhile, is refused rather than stored.
 */
export interface HeldReference {
  readonly names: 'account' | 'file'
  readonly field: string
  readonly ids: readonly string[]
}

/** Marks references whose files were judged. Never a value: it exists in the types alone. */
declare const admittedToName: unique symbol

/**
 * What a write names, once its files were found to be ones their writer may
 * name. A write takes nothing else, so it cannot be made without that answer;
 * `admittedReferences` (`use-cases/tables/admitted-references.ts`) alone gives it.
 */
export type AdmittedReferences = readonly HeldReference[] & { readonly [admittedToName]: true }

/** What a write stores beside its row, in the row's own transaction. */
export interface RecordWriteExtras<Link> {
  readonly links?: readonly Link[]
  readonly references: AdmittedReferences
  /**
   * The table's write-only columns stored encrypted (ADR-060), sealed by the
   * builder that writes the row. Required: an empty map says the table encrypts
   * nothing, and no caller can forget to say it.
   */
  readonly encrypted: EncryptedColumns
}

/**
 * How a single-record update can fail: a business rule's refusal included, and
 * a `ValidationError` when a column it may write only while empty is filled.
 */
export type UpdateRecordFailure =
  | DatabaseError
  | StaleWriteError
  | ForeignKeyViolationError
  | BusinessRuleViolationError
  | ValidationError
