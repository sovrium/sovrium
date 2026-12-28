/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { FieldFormatError, FieldValidationError } from '@/domain/errors/field-rule-error'
import { deriveSlugFromBody, isValidSlugFormat } from '@/domain/kernel/identity/slug'
import { undeclaredWriteName } from '@/domain/models/app/tables/field-name-write-validation'
import {
  validateEngineKeptColumns,
  validateReadonlyComputedFields,
  filterAllowedFields,
  validateFieldWritePermissions,
  validateFieldFormats,
  validateAttachmentConstraints,
  validateAttachmentCounts,
  validateAttachmentReferences,
  enrichAttachmentMetadata,
  uploadInlineAttachmentContent,
} from './field-rules'
import {
  validateMultiSelectOptions,
  validateMultiSelectSelectionLimits,
} from './multi-select-rules'
import { ValidationContext } from './record-rule-context'
import { validateRelationshipLinkLimits } from './relationship-rules'
import { validateRequiredFields } from './required-field-rules'
import { validateReviewedAiValues } from './reviewed-ai-value-rules'
import { validateSingleSelectOptions } from './single-select-rules'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { StorageService } from '@/application/ports/services/storage-service'
import type { AttachmentReferenceRequirements } from '@/application/use-cases/buckets/validate-attachment-references'
import type { FieldPermissionError, FieldStorageError } from '@/domain/errors/field-rule-error'

/**
 * the pages access publishing requirement (slug-management). Validate any explicit
 * `slug` value on a slug-convention table against the slug format regex.
 *
 * Convention: a `slug: single-line-text` field plus a `title:
 * single-line-text` field declares CMS slug semantics. We deliberately
 * skip the validation when the `slug` field is absent from the table so
 * unrelated rows can still carry a column literally named `slug` without
 * inheriting the constraint.
 *
 * Auto-derived slugs always satisfy the regex by construction (see
 * `slugifyTitle` in domain/utils/slug.ts), so this step only inspects
 * caller-provided values.
 */
function validateSlugFormat(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<void, FieldFormatError, ValidationContext> {
  return Effect.gen(function* () {
    if (!('slug' in fields)) return
    const value = fields['slug']
    if (typeof value !== 'string') return
    const ctx = yield* ValidationContext
    const table = ctx.app.tables?.find((t) => t.name === ctx.tableName)
    if (!table) return
    const slugField = table.fields.find((f) => f.name === 'slug' && f.type === 'single-line-text')
    if (!slugField) return
    if (!isValidSlugFormat(value)) {
      return yield* new FieldFormatError({
        message: `Invalid slug format for field 'slug': must be lowercase letters, digits, and hyphens (e.g. 'my-post')`,
        field: 'slug',
      })
    }
  })
}

/**
 * the pages access publishing requirement (slug-management). Auto-derive a slug
 * from the `title` field when the body omits an explicit slug and the
 * table participates in the slug convention.
 *
 * Returns the original fields reference unchanged when the convention
 * does not apply, so non-CMS tables pay no overhead.
 */
function applySlugAutoDerive(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<Record<string, unknown>, never, ValidationContext> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    const table = ctx.app.tables?.find((t) => t.name === ctx.tableName)
    if (!table) return fields
    const derived = deriveSlugFromBody(table.fields, fields)
    return derived === undefined ? fields : { ...fields, slug: derived }
  })
}

/** The sentence every road refuses a field the table does not declare with. */
export const undeclaredFieldMessage = (field: string): string =>
  `Field '${field}' is not declared on this table`

/**
 * Refuse a write naming a field the table does not declare, with a 400 that
 * names it, to a caller who may read or write every field of the table
 * (`undeclaredWriteName`): the table definition shows her every name already.
 * Left to the database, such a name answered a 500 on SQLite and a 400 naming
 * nothing on PostgreSQL.
 *
 * Anyone else is answered for it by the field-permission step, exactly as for
 * a field she may not write (`hiddenWriteNames`), which runs BEFORE this rule
 * on every door: so this rule never names a field to her.
 */
function validateDeclaredFields(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<void, FieldValidationError, ValidationContext> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    const writer = { role: ctx.userRole, groups: ctx.userGroups }
    const unknown = undeclaredWriteName(ctx.app, ctx.tableName, writer, fields)
    if (unknown === undefined) return
    return yield* new FieldValidationError({
      message: undeclaredFieldMessage(unknown),
      field: unknown,
    })
  })
}

/** What a rule over stored files needs, beside the context every rule reads. */
type FileRuleServices = ValidationContext | AttachmentReferenceRequirements

/**
 * Every rule a created record's values answer to, storing nothing: the values
 * as they will be written, an inline attachment still inline. The first half of
 * {@link validateRecordCreation}, apart for a write that has more to judge
 * before it may keep a file (the opening of an organisation).
 *
 * `FieldStorageError` is in the error channel because step 9 needs storage to
 * honour what it promises: a size cap needs the bytes. When storage cannot
 * answer, the write is refused (503) rather than completed on a guess.
 */
export function checkRecordCreationValues(
  requestedFields: Readonly<Record<string, unknown>>
): Effect.Effect<
  Record<string, unknown>,
  FieldValidationError | FieldPermissionError | FieldFormatError | FieldStorageError,
  FileRuleServices
> {
  return Effect.gen(function* () {
    // Step 1: a column the engine keeps, judged on the names alone, first
    yield* validateEngineKeptColumns(requestedFields)

    // Steps 2-3: the NAMES, for the whole payload, before any value. A field
    // she may not write — and a name the table does not declare, on a table
    // holding a field she may neither read nor write — is the 404; then a name
    // the table does not declare, to a caller who knows every field, the 400.
    const { allowedData, forbiddenFields } = yield* filterAllowedFields(requestedFields)
    yield* validateFieldWritePermissions(forbiddenFields)
    yield* validateDeclaredFields(allowedData)

    // Step 4: Reject writes to system-managed / computed field TYPES.
    // A user-declared `default` is an overridable fallback, NOT a write-lock
    // — only computed/system field TYPES are readonly here.
    yield* validateReadonlyComputedFields(requestedFields)

    // Step 5: Slug-convention validation BEFORE auto-derive so an invalid
    // explicit slug fails fast with FieldFormatError (HTTP 422), without
    // being overwritten by an auto-derived value (the pages access requirement-
    // PUBLISHING-002 / a pages publishing spec).
    yield* validateSlugFormat(allowedData)

    // Step 6: Auto-derive slug from title when missing
    // Pure transform — leaves the body
    // unchanged for non-CMS tables.
    const slugAppliedData = yield* applySlugAutoDerive(allowedData)

    // Step 7: Validate required fields (on allowed data, post-derive so
    // an auto-derived slug satisfies a `required: true` slug declaration)
    yield* validateRequiredFields(slugAppliedData)

    // Step 8: Validate field formats (URL, etc.). The write orchestration
    // checks them again on every road (`record-write-values.ts`); this earlier
    // check is kept for ORDER — a malformed address is refused before the
    // option, cardinality and attachment rules answer, and before step 9.5
    // stores an inline attachment for a write that would then be refused.
    yield* validateFieldFormats(slugAppliedData)

    // Step 8b: Reject `single-select` / `status` and `multi-select` values
    // that are not declared options (422). The one-of columns carry a member
    // CHECK on both engines, but reaching it answers a driver 400 naming no
    // column; the PostgreSQL `multi-select` CHECK has no SQLite counterpart at
    // all. This is the seam where both engines enforce one contract.
    yield* validateSingleSelectOptions(slugAppliedData)
    yield* validateMultiSelectOptions(slugAppliedData)
    // A reviewed AI field's value, as its type declares it now (400).
    yield* validateReviewedAiValues(slugAppliedData)

    // Step 8c: Reject a `multi-select` selection above `maxSelections` (400).
    // Cardinality follows the `maxFiles` precedent, not the format one — see
    // the two rules' own doc comments for why the statuses differ.
    yield* validateMultiSelectSelectionLimits(slugAppliedData)

    // Step 8d: Reject a `relationship` write above its declared `maxLinked`
    // (400). Same cardinality precedent as 8c, and enforced here for a stronger
    // reason: a `many-to-many` link set is rows in a junction table rather than
    // a column, so no engine has a CHECK that could carry this one.
    yield* validateRelationshipLinkLimits(slugAppliedData)

    // Step 9: Hold each attachment column to its `maxFiles`, which asks the
    // storage nothing, then refuse a reference to a file outside the column's
    // bucket or the writer's download reach, then validate the column's
    // declared constraints (allowedFileTypes, maxFiles, maxFileSize). The
    // reference rule runs FIRST: `maxFileSize` downloads the bytes, and a
    // download of a foreign or absent key would answer 503 where this rule
    // answers one uniform 400 — an existence oracle. It also runs before step
    // 9.5, so the inline payloads it skips are still inline.
    yield* validateAttachmentCounts(slugAppliedData)
    yield* validateAttachmentReferences(slugAppliedData)
    yield* validateAttachmentConstraints(slugAppliedData)
    return slugAppliedData
  }).pipe(Effect.withSpan('tables.check-record-creation-values'))
}

/**
 * What a write does to the attachments of values already judged: the files they
 * carry are stored, and each column then holds what its type holds.
 */
export function storeRecordAttachments(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<
  Record<string, unknown>,
  FieldValidationError | FieldStorageError,
  ValidationContext | StorageService | OrganizationBoundary
> {
  return Effect.gen(function* () {
    // Step 9.5: persist inline `{ name, content }` attachment payloads into
    // each column's bucket and replace them with what the column holds — a
    // key, a list of keys, or the `'attachment'` alias's metadata object.
    // Content that is not base64 is refused here, before anything is stored;
    // `storeMetadata: true` enrichment of the stored key is left to step 10.
    const persisted = yield* uploadInlineAttachmentContent(fields)

    // Step 10: Enrich attachment metadata when storeMetadata: true. A
    // `rich-text` value is cleaned by the write orchestration itself, on every
    // road a record is written through (`record-write-values.ts`).
    return yield* enrichAttachmentMetadata(persisted)
  }).pipe(Effect.withSpan('tables.store-record-attachments'))
}

/**
 * Validate fields for record creation: {@link checkRecordCreationValues}, then
 * {@link storeRecordAttachments}. Answers the values to write.
 */
export function validateRecordCreation(
  requestedFields: Readonly<Record<string, unknown>>
): Effect.Effect<
  Record<string, unknown>,
  FieldValidationError | FieldPermissionError | FieldFormatError | FieldStorageError,
  FileRuleServices
> {
  return checkRecordCreationValues(requestedFields).pipe(
    Effect.flatMap(storeRecordAttachments),
    Effect.withSpan('tables.validate-record-creation')
  )
}

/**
 * Every per-VALUE rule an update enforces, in create-path order: column
 * formats, `single-select` / `status` membership, `multi-select` membership
 * then cardinality, a `relationship` column's `maxLinked` cap, attachment
 * reference confinement and the column's declared file constraints — then the
 * attachment TRANSFORMS a create applies: an inline `{ name, content }` value is
 * stored in the column's bucket and replaced by what the column holds, and a
 * `storeMetadata: true` column's key becomes its metadata object.
 *
 * Returns the values to write. The attachment steps transform the update
 * rather than merely admitting it, so a caller that dropped the result would
 * write an inline payload to the column as text.
 *
 * The formats are checked again by the write orchestration on every road
 * (`record-write-values.ts`), which also cleans `rich-text` values; they are
 * checked here FIRST so a malformed address is refused before the option,
 * cardinality and attachment rules answer and before an inline attachment is
 * stored for a write that would then be refused.
 *
 * ONE composition for every door an update comes through — the records API's
 * `PATCH`, its native form `POST`, and the MCP update tool. An update does not
 * traverse {@link validateRecordCreation}, so each of these rules had to be
 * added to the update path separately, and each time a door was missed (the
 * `email`/`url` formats, `multi-select` options, `maxLinked`, foreign
 * attachment keys, inline attachment content). A new value rule belongs here,
 * which reaches every door at once.
 *
 * Only columns the payload SUPPLIES are inspected — each rule's own property —
 * so a row holding a legacy value stays editable through its other columns.
 * Run AFTER the role and field-permission gates, so an unauthorized caller
 * gets the S1 anti-enumeration 404 and never learns what a value would have
 * met.
 */
export function checkRecordUpdateValues(
  fields: Readonly<Record<string, unknown>>,
  /** The stored rows the update lands on: a key each holds in that field is no new reference. */
  held: readonly Readonly<Record<string, unknown>>[] = []
): Effect.Effect<
  Record<string, unknown>,
  FieldValidationError | FieldFormatError | FieldStorageError,
  FileRuleServices
> {
  return Effect.gen(function* () {
    // The names first: a field the table does not declare, to a caller told so.
    yield* validateDeclaredFields(fields)
    yield* validateFieldFormats(fields)
    yield* validateSingleSelectOptions(fields)
    yield* validateMultiSelectOptions(fields)
    yield* validateMultiSelectSelectionLimits(fields)
    yield* validateReviewedAiValues(fields)
    yield* validateRelationshipLinkLimits(fields)
    yield* validateAttachmentCounts(fields)
    yield* validateAttachmentReferences(fields, held)
    yield* validateAttachmentConstraints(fields)
    return yield* storeRecordAttachments(fields)
  }).pipe(Effect.withSpan('tables.check-record-update-values'))
}
