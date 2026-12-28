/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The per-field rules of a record write.
 *
 * Two kinds of rule live here and they are wired differently. The pure ones —
 * readonly columns, write permissions, declared formats (the required-field
 * rule is `required-field-rules.ts`) — delegate to a domain predicate and render
 * its verdict into this seam's error vocabulary. The attachment ones need storage, so they are
 * PROGRAMS in `application/use-cases/buckets/`; this file reads the request
 * scope off `ValidationContext`, calls one, and translates its refusal.
 *
 * Nothing here decides a status code. `VALIDATION_ERROR_ENVELOPES`
 * (`presentation/api/middleware/validation.ts`) is the single total map from error tag to wire
 * envelope, and it stays that way precisely so a new rule cannot invent a
 * fourth dialect on the way out.
 */

import { Effect } from 'effect'
import { enrichAttachmentMetadata as writeAttachmentMetadata } from '@/application/use-cases/buckets/enrich-attachment-metadata'
import { uploadInlineAttachmentContent as persistInlineAttachments } from '@/application/use-cases/buckets/upload-inline-attachments'
import {
  validateAttachmentConstraints as checkAttachmentConstraints,
  validateAttachmentCounts as checkAttachmentCounts,
} from '@/application/use-cases/buckets/validate-attachment-constraints'
import {
  judgeAttachmentReferences,
  type AttachmentReferenceRequirements,
} from '@/application/use-cases/buckets/validate-attachment-references'
import {
  FieldValidationError,
  FieldPermissionError,
  FieldFormatError,
  FieldStorageError,
} from '@/domain/errors/field-rule-error'
import {
  findWritableComputedFieldWrites,
  readonlyFieldWriteMessage,
} from '@/domain/models/app/tables/computed-field-write-validation'
import {
  engineKeptWriteName,
  hiddenWriteNames,
} from '@/domain/models/app/tables/field-name-write-validation'
import { findFieldFormatViolations } from '@/domain/models/app/tables/record-write-values-validation'
import { ValidationContext } from './record-rule-context'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { StorageService } from '@/application/ports/services/storage-service'
import type {
  AttachmentRuleViolation,
  AttachmentStorageUnavailable,
} from '@/application/use-cases/buckets/errors'
import type { FieldErrorDetail } from '@/domain/errors/field-rule-error'

/**
 * Refuse a create naming a column the engine keeps (`engineKeptWriteName`):
 * `id` always, and `created_at`, `updated_at`, `deleted_at` or an authorship
 * column the table declares no field of that the writer may read or write.
 * Judged first, before any field permission; a field hidden from her is none.
 */
export function validateEngineKeptColumns(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<void, FieldValidationError, ValidationContext> {
  return Effect.gen(function* () {
    const { app, tableName, userRole, userGroups } = yield* ValidationContext
    const writer = { role: userRole, groups: userGroups }
    const attempted = engineKeptWriteName({ app, tableName, writer }, [fields], 'create')
    if (attempted === undefined) return
    return yield* new FieldValidationError({
      message: readonlyFieldWriteMessage(attempted),
      field: attempted,
    })
  }).pipe(Effect.withSpan('tables.validate-engine-kept-columns'))
}

/**
 * Reject direct writes to system-managed / computed field TYPES.
 *
 * Read-only-ness is TYPE-driven, NOT `default`-driven: a user-declared
 * `default` is an OVERRIDABLE fallback (the DB column gets a `DEFAULT` clause),
 * so a field merely carrying a `default` stays writable — supplying a value
 * overrides the default, omitting it applies the default. Only computed/
 * system-managed field TYPES (`formula`, `rollup`, `count`, `lookup`,
 * `autonumber`, `created-at`/`updated-at`/`created-by`/`updated-by`/
 * `deleted-at`/`deleted-by`) are genuinely readonly — they are DB-computed
 * (GENERATED ALWAYS / trigger / view) or platform-populated, so a direct write
 * would otherwise crash at the INSERT (500). Catch it here with a clean 4xx.
 *
 * Source of truth: `findComputedFieldWrites`, the rule every write door shares.
 */
export function validateReadonlyComputedFields(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<void, FieldValidationError, ValidationContext> {
  return Effect.gen(function* () {
    const { app, tableName, userRole, userGroups } = yield* ValidationContext
    // EVERY computed column the request tried to write, in table field order;
    // one the caller may not write is the field-permission step's to refuse
    const writer = { role: userRole, groups: userGroups }
    const attempted = findWritableComputedFieldWrites(app, tableName, writer, [fields]).map(
      (field) => ({ field, message: readonlyFieldWriteMessage(field) })
    )

    const firstAttempted = attempted[0]
    if (firstAttempted) {
      return yield* new FieldValidationError(offenders(firstAttempted, attempted))
    }
  }).pipe(Effect.withSpan('tables.validate-readonly-computed-fields'))
}

/**
 * Filter fields based on write permissions
 * Returns only fields the user is allowed to write
 */
export function filterAllowedFields(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<
  { allowedData: Record<string, unknown>; forbiddenFields: readonly string[] },
  never,
  ValidationContext
> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext

    // The one field write rule every door asks (`forbiddenWriteFields`): an
    // admin-equivalent role owns every field; a field whose `write` rule names
    // an audience is the role's only when the rule names it; and a field with no
    // `write` rule is writable exactly when the caller may READ it, groups
    // included. A name the table does not declare is answered as such a field too, where
    // the table holds a field she may neither read nor write (`hiddenWriteNames`).
    // A value the app author wrote (a record template's) is never judged by the caller's rule.
    const caller = { role: ctx.userRole, groups: ctx.userGroups }
    const forbiddenFields = hiddenWriteNames(ctx.app, ctx.tableName, caller, fields).filter(
      (name) => ctx.authorFields?.has(name) !== true
    )

    // Filter out forbidden fields. Reservation is TYPE-driven, never NAME-driven:
    // the genuinely readonly fields (`id`, and the computed/system-managed field
    // TYPES) are rejected LOUDLY upstream by `validateEngineKeptColumns` /
    // `validateReadonlyComputedFields`. A name-based strip here would instead drop
    // the column silently and still report 201/200 — which is data loss, not
    // protection. Tenant isolation is by SCHEMA (`auth.*` / `system.*`), so an
    // app-declared column may use any name.
    const forbidden = new Set(forbiddenFields)
    const allowedData = Object.fromEntries(
      Object.entries(fields).filter(([fieldName]) => !forbidden.has(fieldName))
    )

    return { allowedData, forbiddenFields }
  }).pipe(Effect.withSpan('tables.keep-allowed-fields'))
}

/**
 * Validate format-carrying column types (`email`, `url`) on the records path.
 *
 * The rule and its sentences are {@link findFieldFormatViolations}
 * (`record-write-values-validation.ts`), the one the write orchestrations run
 * on every road; this door runs it early only to order its own refusals (see
 * `validateRecordCreation` step 8).
 * This function previously validated `url` and NOT `email`, while the forms path
 * validated `email` and NOT `url` — so `POST /api/tables/:id/records` with
 * `{ email: 'not-an-email' }` returned 201 and persisted the value (verified by
 * execution). Neither type compiles to a CHECK constraint, so nothing
 * downstream refused it.
 *
 * Every offender is reported, in table field-declaration order:
 * An API tables records create spec pins the absence of the row, not merely the
 * presence of an error, and CREATE-024 pins that all offenders are named.
 */
export function validateFieldFormats(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<void, FieldFormatError, ValidationContext> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    const table = ctx.app.tables?.find((t) => t.name === ctx.tableName)
    if (!table) return

    const malformed = findFieldFormatViolations(table.fields, fields)

    const firstMalformed = malformed[0]
    if (firstMalformed) {
      return yield* new FieldFormatError(offenders(firstMalformed, malformed))
    }
  }).pipe(Effect.withSpan('tables.validate-field-formats'))
}

// ---------------------------------------------------------------------------
// Attachment columns — thin wiring over the application programs
// ---------------------------------------------------------------------------

/** A refusal naming its first offender and listing every one. */
const offenders = (first: FieldErrorDetail, errors: readonly FieldErrorDetail[]) => ({
  message: first.message,
  field: first.field,
  errors,
})

/** A storage operation the write needed and could not complete (503). */
const toFieldStorageError = (e: Readonly<AttachmentStorageUnavailable>) =>
  new FieldStorageError({ message: e.message, field: e.field, cause: e.cause })

/**
 * Translate an attachment program's refusal into this seam's wire vocabulary.
 *
 * The two application errors and the two wire errors are the same distinction
 * seen from two sides: a verdict about the payload (400) versus a storage
 * operation that never produced one (503). The only place the two vocabularies
 * meet, so `VALIDATION_ERROR_ENVELOPES` decides every status and this file none.
 */
const toFieldError = (error: Readonly<AttachmentRuleViolation | AttachmentStorageUnavailable>) =>
  error._tag === 'AttachmentRuleViolation'
    ? new FieldValidationError({ message: error.message, field: error.field })
    : toFieldStorageError(error)

/**
 * Hold a write to the `maxFiles` of its attachment columns, from the values alone. Judged before
 * {@link validateAttachmentReferences}: a write past the number never asks the storage a thing.
 */
export function validateAttachmentCounts(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<void, FieldValidationError, ValidationContext> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    yield* checkAttachmentCounts({ scope: ctx, fields }).pipe(
      Effect.mapError(({ message, field }) => new FieldValidationError({ message, field }))
    )
  }).pipe(Effect.withSpan('tables.validate-attachment-counts'))
}

/**
 * Validate attachment field type constraints (`allowedFileTypes`, `maxFiles`,
 * `maxFileSize`).
 *
 * `allowedFileTypes` and `maxFiles` are decided from the storage key alone and
 * so stay enforceable while storage is down; `maxFileSize` needs the bytes, and
 * fails closed with {@link FieldStorageError} (503) when they cannot be read.
 */
export function validateAttachmentConstraints(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<
  void,
  FieldValidationError | FieldStorageError,
  ValidationContext | StorageService | OrganizationBoundary
> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    yield* checkAttachmentConstraints({ scope: ctx, fields }).pipe(Effect.mapError(toFieldError))
  }).pipe(Effect.withSpan('tables.validate-attachment-constraints'))
}

/**
 * Refuse a record write whose attachment columns reference a file outside the column's bucket or
 * outside the writer's reach (catalog row, catalog bucket, bucket `download` grant — all three,
 * one message). A key each `held` row (the stored rows an update lands on) holds there is not new;
 * a create passes none.
 *
 * The refusal is a `FieldValidationError`, so it renders through the shared field-scoped 400
 * envelope: the body names the column and never says which of the three conditions failed. A
 * visitor who is not signed in — the session's identity says so, whatever her role is called — is
 * treated as anonymous. A catalog that cannot be read at all is not a verdict: storage 503.
 */
export function validateAttachmentReferences(
  fields: Readonly<Record<string, unknown>>,
  held?: readonly Readonly<Record<string, unknown>>[]
): Effect.Effect<
  void,
  FieldValidationError | FieldStorageError,
  ValidationContext | AttachmentReferenceRequirements
> {
  return Effect.flatMap(judgeAttachmentReferencesOfRows([{ fields, held }]), ([failure]) =>
    failure === undefined ? Effect.void : Effect.fail(failure)
  ).pipe(Effect.withSpan('tables.validate-attachment-references'))
}

/**
 * {@link validateAttachmentReferences} for every row of a bulk write at once: why each row is
 * refused, `undefined` for one that is not. The storage is asked for lists of names and what a
 * bucket's condition reads about the writer is read once, whatever the number of rows.
 */
export function judgeAttachmentReferencesOfRows(
  rows: readonly {
    readonly fields: Readonly<Record<string, unknown>>
    readonly held: readonly Readonly<Record<string, unknown>>[] | undefined
  }[]
): Effect.Effect<
  readonly (FieldValidationError | FieldStorageError | undefined)[],
  never,
  ValidationContext | AttachmentReferenceRequirements
> {
  return Effect.gen(function* () {
    const { app, tableName, signedOut, userRole, writerId, filesGivenBy } = yield* ValidationContext
    const failures = yield* judgeAttachmentReferences({
      app,
      writer: signedOut
        ? { authenticated: false }
        : { authenticated: true, role: userRole, userId: writerId },
      rows: rows.map((row) => ({ ...row, tableName, givenBy: filesGivenBy })),
    })
    return failures.map((failure) => {
      if (failure === undefined) return undefined
      return failure._tag === 'AttachmentReferenceRefused'
        ? new FieldValidationError({ message: failure.message, field: failure.field })
        : toFieldStorageError(failure)
    })
  }).pipe(Effect.withSpan('tables.judge-attachment-references-of-rows'))
}

/** Store inline `{ name, content }` values in their column's bucket; non-base64 content is a 400. */
export function uploadInlineAttachmentContent(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<
  Record<string, unknown>,
  FieldValidationError | FieldStorageError,
  ValidationContext | StorageService | OrganizationBoundary
> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    return yield* persistInlineAttachments({ scope: ctx, fields }).pipe(
      Effect.mapError(toFieldError)
    )
  }).pipe(Effect.withSpan('tables.upload-inline-attachment-content'))
}

/**
 * Enrich `single-attachment` columns declaring `storeMetadata: true`, replacing
 * the raw storage key with `{ filename, mimeType, size, url }`.
 *
 * Called as the final storage-touching step of record-creation validation.
 */
export function enrichAttachmentMetadata(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<
  Record<string, unknown>,
  FieldStorageError,
  ValidationContext | StorageService | OrganizationBoundary
> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    return yield* writeAttachmentMetadata({ scope: ctx, fields }).pipe(
      Effect.mapError(toFieldStorageError)
    )
  }).pipe(Effect.withSpan('tables.enrich-attachment-metadata'))
}

/**
 * Validate field write permissions - fails if any forbidden fields found
 */
export function validateFieldWritePermissions(
  forbiddenFields: readonly string[]
): Effect.Effect<void, FieldPermissionError, never> {
  const [first] = forbiddenFields
  return (
    first === undefined
      ? Effect.void
      : Effect.fail(
          new FieldPermissionError({
            message: `Cannot write to field '${first}': insufficient permissions`,
            field: first,
          })
        )
  ).pipe(Effect.withSpan('tables.validate-field-write-permissions'))
}
