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
 * readonly columns, required fields, write permissions, declared formats —
 * delegate to a `domain/validators/` predicate and render its verdict into this
 * seam's error vocabulary. The attachment ones need storage, so they are
 * PROGRAMS in `application/use-cases/buckets/`; this file reads the request
 * scope off `ValidationContext`, calls one, and translates its refusal.
 *
 * Nothing here decides a status code. `VALIDATION_ERROR_ENVELOPES`
 * (`middleware/validation.ts`) is the single total map from error tag to wire
 * envelope, and it stays that way precisely so a new rule cannot invent a
 * fourth dialect on the way out.
 */

import { Effect } from 'effect'
import { enrichAttachmentMetadata as writeAttachmentMetadata } from '@/application/use-cases/buckets/enrich-attachment-metadata'
import { uploadInlineAttachmentContent as persistInlineAttachments } from '@/application/use-cases/buckets/upload-inline-attachments'
import { validateAttachmentConstraints as checkAttachmentConstraints } from '@/application/use-cases/buckets/validate-attachment-constraints'
import { validateAttachmentReferences as checkAttachmentReferences } from '@/application/use-cases/buckets/validate-attachment-references'
import {
  findWritableComputedFieldWrites,
  readonlyFieldWriteMessage,
} from '@/domain/models/app/tables/computed-field-write-validation'
import {
  engineKeptWriteName,
  hiddenWriteNames,
} from '@/domain/models/app/tables/field-name-write-validation'
import { findFieldFormatViolations } from '@/domain/models/app/tables/record-write-values-validation'
import { findMissingRequiredFieldNames } from '@/domain/models/app/tables/required-fields-validation'
import { resolveStoragePublicAccess } from '@/domain/models/process-env/storage/storage-public-access'
import {
  FieldValidationError,
  FieldPermissionError,
  FieldFormatError,
  FieldStorageError,
  ValidationContext,
} from '../middleware/validation'
import type { FieldErrorDetail } from '../middleware/validation'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { StorageService } from '@/application/ports/services/storage-service'
import type {
  AttachmentRuleViolation,
  AttachmentStorageUnavailable,
} from '@/application/use-cases/buckets/errors'

/**
 * Refuse a create naming a column the engine keeps (`engineKeptWriteName`):
 * `id` always, and `created_at`, `updated_at`, `deleted_at` or an authorship
 * column the table declares no field of that the writer may read or write.
 * Judged first, before any field permission; a field hidden from her is none.
 */
export function validateEngineKeptColumns(
  fields: Record<string, unknown>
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
  })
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
  fields: Record<string, unknown>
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
  })
}

/**
 * Every required text field that is PRESENT but empty, in table
 * field-declaration order.
 *
 * The missing-field check in {@link validateRequiredFields} tests key presence
 * only (`!(field.name in fields)`), and `{ code: '' }` has the key — so without
 * this branch an empty string silently satisfies `required`. Whitespace is
 * trimmed first: '   ' supplies no value either.
 *
 * Emptiness is the WHOLE rule. AppSchema declares no minimum length for text
 * fields, so `required` can only ever mean "a value must be supplied", never
 * "a value must be N characters" — and the platform must not invent a boundary
 * the operator never configured. A one-character product code, initial, or
 * label is ordinary business data. The message
 * names the declared constraint, and matches the wording the client-side gate
 * already uses (`validateCrudInputs` in crud-form-island/submit-pipeline.ts),
 * so the two halves of the same rule read identically to the user.
 */
const findBlankRequiredFields = <
  F extends { readonly name: string; readonly type: string; readonly required?: boolean },
>(
  tableFields: readonly F[],
  fields: Record<string, unknown>
): readonly FieldErrorDetail[] =>
  tableFields
    .filter(
      (field) =>
        field.required &&
        field.type === 'single-line-text' &&
        field.name in fields &&
        typeof fields[field.name] === 'string' &&
        (fields[field.name] as string).trim().length === 0
    )
    .map((field) => ({ field: field.name, message: 'This field is required' }))

/**
 * Validate required fields are present
 */
export function validateRequiredFields(
  fields: Record<string, unknown>
): Effect.Effect<void, FieldValidationError, ValidationContext> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    const table = ctx.app.tables?.find((t) => t.name === ctx.tableName)

    if (!table) return

    // The rule itself (key presence, primary-key and `default` exemptions) is
    // the single shared one — the upsert route asks the same question of the
    // same config and must get the same answer. Only the error ENVELOPE differs
    // between the routes, and that stays here.
    const missingRequiredFields = findMissingRequiredFieldNames(table, fields).map((name) => ({
      field: name,
      message: `Missing required field '${name}'`,
    }))

    // The complete list was always computed here; only the envelope discarded
    // it. The top-level `message` stays the generic 'Missing required fields'
    // (an API tables records create spec pins it), while `errors` names each one
    const firstMissing = missingRequiredFields[0]
    if (firstMissing) {
      return yield* new FieldValidationError({
        message: 'Missing required fields',
        field: firstMissing.field,
        errors: missingRequiredFields,
      })
    }

    const blankRequiredFields = findBlankRequiredFields(table.fields, fields)

    const firstBlank = blankRequiredFields[0]
    if (firstBlank) {
      return yield* new FieldValidationError(offenders(firstBlank, blankRequiredFields))
    }
  })
}

/**
 * Filter fields based on write permissions
 * Returns only fields the user is allowed to write
 */
export function filterAllowedFields(
  fields: Record<string, unknown>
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
    const allowedData = Object.fromEntries(
      Object.entries(fields).filter(([fieldName]) => !forbiddenFields.includes(fieldName))
    )

    return { allowedData, forbiddenFields }
  })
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
  fields: Record<string, unknown>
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
  })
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
const toFieldStorageError = (e: AttachmentStorageUnavailable): FieldStorageError =>
  new FieldStorageError({ message: e.message, field: e.field, cause: e.cause })

/**
 * Translate an attachment program's refusal into this seam's wire vocabulary.
 *
 * The two application errors and the two wire errors are the same distinction
 * seen from two sides: a verdict about the payload (400) versus a storage
 * operation that never produced one (503). The only place the two vocabularies
 * meet, so `VALIDATION_ERROR_ENVELOPES` decides every status and this file none.
 */
const toFieldError = (
  error: AttachmentRuleViolation | AttachmentStorageUnavailable
): FieldValidationError | FieldStorageError =>
  error._tag === 'AttachmentRuleViolation'
    ? new FieldValidationError({ message: error.message, field: error.field })
    : toFieldStorageError(error)

/**
 * Validate attachment field type constraints (`allowedFileTypes`, `maxFiles`,
 * `maxFileSize`).
 *
 * `allowedFileTypes` and `maxFiles` are decided from the storage key alone and
 * so stay enforceable while storage is down; `maxFileSize` needs the bytes, and
 * fails closed with {@link FieldStorageError} (503) when they cannot be read.
 */
export function validateAttachmentConstraints(
  fields: Record<string, unknown>
): Effect.Effect<
  void,
  FieldValidationError | FieldStorageError,
  ValidationContext | StorageService
> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    yield* checkAttachmentConstraints({ scope: ctx, fields }).pipe(Effect.mapError(toFieldError))
  })
}

/**
 * Refuse a record write whose attachment columns reference a file outside the column's bucket or
 * outside the writer's reach (catalog row, catalog bucket, bucket `download` grant — all three,
 * one message). A key each `held` row (the stored rows an update lands on) holds there is not new.
 *
 * The refusal is a `FieldValidationError`, so it renders through the shared field-scoped 400
 * envelope: the body names the column and never says which of the three conditions failed. A
 * visitor who is not signed in — the session's identity says so, whatever her role is called — is
 * treated as anonymous. A catalog that cannot be read at all is not a verdict: storage 503.
 */
export function validateAttachmentReferences(
  fields: Record<string, unknown>,
  held: readonly Readonly<Record<string, unknown>>[] = []
): Effect.Effect<
  void,
  FieldValidationError | FieldStorageError,
  ValidationContext | StorageService | AuthRepository | DataSourceRepository
> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    yield* checkAttachmentReferences({
      scope: ctx,
      fields,
      writer: ctx.signedOut
        ? { authenticated: false }
        : { authenticated: true, role: ctx.userRole, userId: ctx.writerId },
      ...{ publicAccess: resolveStoragePublicAccess(process.env), held },
    }).pipe(
      Effect.mapError((error) =>
        error._tag === 'AttachmentReferenceRefused'
          ? new FieldValidationError({ message: error.message, field: error.field })
          : toFieldStorageError(error)
      )
    )
  })
}

/** Store inline `{ name, content }` values in their column's bucket; non-base64 content is a 400. */
export function uploadInlineAttachmentContent(
  fields: Record<string, unknown>
): Effect.Effect<
  Record<string, unknown>,
  FieldValidationError | FieldStorageError,
  ValidationContext | StorageService
> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    return yield* persistInlineAttachments({ scope: ctx, fields }).pipe(
      Effect.mapError(toFieldError)
    )
  })
}

/**
 * Enrich `single-attachment` columns declaring `storeMetadata: true`, replacing
 * the raw storage key with `{ filename, mimeType, size, url }`.
 *
 * Called as the final storage-touching step of record-creation validation.
 */
export function enrichAttachmentMetadata(
  fields: Record<string, unknown>
): Effect.Effect<Record<string, unknown>, FieldStorageError, ValidationContext | StorageService> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    return yield* writeAttachmentMetadata({ scope: ctx, fields }).pipe(
      Effect.mapError(toFieldStorageError)
    )
  })
}

/**
 * Validate field write permissions - fails if any forbidden fields found
 */
export function validateFieldWritePermissions(
  forbiddenFields: readonly string[]
): Effect.Effect<void, FieldPermissionError, never> {
  if (forbiddenFields.length > 0) {
    const firstForbiddenField = forbiddenFields[0]
    return Effect.fail(
      new FieldPermissionError({
        message: `Cannot write to field '${firstForbiddenField}': insufficient permissions`,
        field: firstForbiddenField,
      })
    )
  }
  return Effect.void
}
