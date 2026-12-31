/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * API contract for `GET /api/admin/forms` and the sibling detail endpoint
 * `GET /api/admin/forms/:formName`.
 *
 * **A list whose rows come from the configuration.** They are read from the
 * in-memory `app.forms[]` array, not from a runtime-mutated DB table such as the
 * one behind the admin automations runs list.
 *
 * **ADR-012 decisions this contract consumes rather than locks**:
 *
 * - **D2 (consumed)** — `?include_deleted` is accepted, `false` by default,
 *   and changes nothing. Forms are declared in `app.forms[]`, not stored in a
 *   table the runtime changes, so none can be soft-deleted.
 * - **D3 (consumed)** — every item carries the canonical `_admin: {
 *   lastModifiedBy, deletedAt, metadata? }` block from
 *   `envelope/admin-envelope.ts`. Forms-list is the FIRST consumer to
 *   populate `_admin.metadata` (with `fieldCount`, `submissionCount`,
 *   `lastSubmissionAt`) — proves the canonical block stays stable while
 *   domain-specific extras flow through the optional escape hatch.
 * - **D9 (open)** — the shared list helper it names does not exist, see
 *   `../automations/runs-list.ts`.
 *
 * **Schema-drift mitigation**: the public `formSummarySchema`
 * from `src/domain/models/api/forms/forms.ts` is the canonical source of
 * truth for the form summary shape. This admin module **extends** it with
 * the `_admin` block — it does NOT redefine `id`, `name`, `title`, etc.
 * Future field additions to the public schema flow through automatically;
 * drift is structurally impossible.
 *
 * Source story: docs/user-stories/as-business-admin/admin/forms/list.md
 *
 * @see ADR-012 D2, D3 — locked by the runs list, consumed here
 */

import { Schema } from 'effect'
import { booleanFlag } from '@/domain/kernel/config-parsing/coerce'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { adminEnvelopeSchema } from '@/domain/models/api/admin/envelope/admin-envelope'
import {
  cursorPaginationQuerySchema,
  cursorPaginationResponseSchema,
} from '@/domain/models/api/cursor-pagination'
import { formSummarySchema } from '@/domain/models/api/forms/forms'
import { withDefault } from '../../schema-defaults'

/**
 * Filter query parameters accepted by `GET /api/admin/forms`.
 *
 * Extends the shared cursor pagination query (`cursor`, `limit`) with the
 * forms-specific filter (`search`) and the D2-consumed `include_deleted`,
 * which has no effect on this list. The `search` filter is the FIRST free-text query parameter on
 * any admin list endpoint — runs-list uses structured filters
 * (`?status`, `?automationName`); this one adds a plain text one.
 *
 * **Default `include_deleted=false`** is the D2 consumption. Forms cannot
 * be soft-deleted, so the parameter is accepted without a 400 and either
 * value answers the same list. `.pipe(withDefault(false))` publishes that default
 * in the OpenAPI document.
 *
 * `include_deleted` is a `booleanFlag`, as on the runs list: `true` and `1` read
 * as true, any other string as false. The served read is decoded by
 * `decodeFormsList` (`src/application/use-cases/admin/forms-read-decoding.ts`),
 * which does not read the flag at all.
 */
export const formsListQuerySchema = Schema.Struct({
  ...cursorPaginationQuerySchema.fields,
  search: optionalField(
    Schema.String.annotate({
      description:
        "Case-insensitive free-text substring match over each form's `title` AND `name` (matches in either field qualify). Empty result set returns `items: []` with HTTP 200, NOT 404, matching the canonical empty-result-vs-anti-enum distinction (anti-enum 404 is reserved for unauthorized access, NOT empty queries).",
    }).pipe(Schema.check(Schema.isMinLength(1)))
  ),
  include_deleted: booleanFlag
    .annotate({
      description:
        'Include soft-deleted forms (default `false`). Forms are declared in the configuration and cannot be soft-deleted, so the list is the same either way: the flag is accepted, without a 400, and changes nothing.',
    })
    .pipe(withDefault(false)),
}).annotate({ identifier: 'FormsListQuery' })

/**
 * Resolved query parameter values (post-default-fill, post-coercion).
 *
 * Derived from `.Type`, the decoded side, so call sites see `cursor: string |
 * undefined`, `limit: number` (default applied), and `include_deleted: boolean`
 * (default applied).
 * @public
 */
export type FormsListQuery = typeof formsListQuerySchema.Type

/**
 * Single admin form item — public `formSummarySchema` extended with the
 * `_admin` envelope.
 *
 * Its `identifier` names it `FormAdminItem` in the OpenAPI document, so client
 * SDKs generate a
 * type that says "this is a form summary with admin extras", not just
 * "extended FormSummary". The canonical fields (`id`, `name`, `title`,
 * `path`, `accessLevel`, `isOpen`) are inherited verbatim from the public
 * `formSummarySchema`; the only addition is the `_admin` block.
 *
 * **`_admin.metadata` populated for forms** — first consumer to
 * surface domain-specific extras under the optional metadata slot. Per
 * the D3 lock from runs-list, the canonical block stays stable; only
 * `metadata` flows through new domain-specific fields. The runtime
 * handler populates `metadata` with:
 *
 *   - `fieldCount` (non-negative int) — `app.forms[].fields.length`
 *   - `submissionCount` (non-negative int) — `count(*)` over
 *     `form_submissions` filtered by `form_name = items[].name`
 *   - `lastSubmissionAt` (ISO 8601 datetime / null) — `max(submitted_at)`
 *     over the same join; null when the form has never received a
 *     submission
 *
 * The wire-format `_admin.metadata` is `Record<string, unknown> |
 * undefined` per the canonical envelope; the loader narrows the
 * `unknown` values at construction time. Specs can spot-check the keys
 * without depending on the metadata's full shape (the canonical block is
 * the only D3-locked surface).
 */
export const formAdminItemSchema = Schema.Struct({
  ...formSummarySchema.fields,
  label: optionalField(
    Schema.String.annotate({
      description:
        "The form's name as a person reads it, in the caller's console language: its declared `title` with a `$t:` key resolved, else its `name` made readable (`quote-request` reads `Quote request`). Display text only; links and lookups use `name`.",
      examples: ['Quote request'],
    })
  ),
  description: optionalField(
    Schema.String.annotate({
      description:
        "What the form is for, as its configuration's `description` says it, in the caller's console language (a `$t:` key resolved). Absent when the form declares none, never an empty string.",
      examples: ['Questions from the website, answered within a day.'],
    })
  ),
  classification: optionalField(
    Schema.Struct({
      label: Schema.String.annotate({
        description: "The label, in the caller's console language (a `$t:` key resolved).",
        examples: ['Confidential'],
      }).pipe(Schema.check(Schema.isMinLength(1))),
      description: optionalField(
        Schema.String.annotate({
          description:
            "The sentence beside the label, in the caller's console language. Absent when the form declares none.",
        }).pipe(Schema.check(Schema.isMinLength(1)))
      ),
    }).annotate({
      description:
        "The form's classification label and its sentence, as its configuration's `classification` declares them. Absent when the form declares none.",
    })
  ),
  _admin: adminEnvelopeSchema,
}).annotate({ identifier: 'FormAdminItem' })

/** @public */
export type FormAdminItem = typeof formAdminItemSchema.Type

/**
 * Cursor-paginated response shape for the list endpoint.
 *
 * Wraps the admin item schema with the canonical `{ items, nextCursor }`
 * envelope from `../../cursor-pagination.ts`. `nextCursor === null`
 * signals stream end; non-null is an opaque base64 token for the next
 * `?cursor=...` request.
 *
 * Cursor encoding for forms is `base64(name)` of the last item — forms
 * are sorted ascending by `name` (kebab-case is total-ordered, names are
 * unique within an app schema, no ties to break). Stability is trivial
 * compared to runs-list's `(startedAt DESC, id ASC)` tuple.
 */
export const formsListResponseSchema = cursorPaginationResponseSchema(formAdminItemSchema).annotate(
  { identifier: 'FormsListResponse' }
)

/** @public */
export type FormsListResponse = typeof formsListResponseSchema.Type

/**
 * Path parameter for the detail endpoint `GET /api/admin/forms/:formName`.
 *
 * Validates the `:formName` placeholder as a kebab-case form name —
 * matches the public `formNameSchema` regex `/^[a-z][a-z0-9-]*$/` for
 * consistency with `/api/forms/:name`. Invalid names return 400
 * (parameter validation) rather than 404; the 400-vs-404 distinction is
 * acceptable here because the form-name regex is publicly known via the
 * public `/api/forms/:name` endpoint and a 400 leaks no information
 * about which forms exist.
 *
 * Unknown form names (i.e., names that pass the regex but do not match
 * any entry in `app.forms[]`) DO return 404 per the anti-enumeration
 * contract.
 */
export const formsDetailParamsSchema = Schema.Struct({
  formName: Schema.String.annotate({
    description:
      'Form name (kebab-case). Matches `formNameSchema` from the public `/api/forms/:name` endpoint.',
  }).pipe(
    Schema.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(64),
      Schema.isPattern(/^[a-z][a-z0-9-]*$/)
    )
  ),
}).annotate({ identifier: 'FormsDetailParams' })

/** @public */
export type FormsDetailParams = typeof formsDetailParamsSchema.Type

/**
 * Detail endpoint response shape — a single admin form item.
 *
 * Re-exports the item schema under a distinct OpenAPI name so the detail
 * endpoint's response is documented separately from the list endpoint's
 * item shape, even though the runtime types are equal. Future evolution
 * of the detail-only fields (e.g., per-field submission distribution,
 * full availability window) will branch this schema; for now it is
 * structurally identical to the list item.
 */
export const formAdminDetailResponseSchema = formAdminItemSchema.annotate({
  identifier: 'FormsDetailResponse',
})

/** @public */
export type FormAdminDetailResponse = typeof formAdminDetailResponseSchema.Type
