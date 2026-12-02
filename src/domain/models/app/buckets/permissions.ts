/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { PermissionValueSchema } from '@/domain/models/app/auth/permissions'
import {
  RowLevelExemptRolesSchema,
  RowLevelWhenSchema,
  type RowLevelWhen,
} from '@/domain/models/app/tables/row-level-permissions'

// ---------------------------------------------------------------------------
// Bucket file rules: a condition on each file, in the table row-rule language
// ---------------------------------------------------------------------------

/**
 * The fields a bucket file rule may read, each one value of the file's
 * metadata row:
 *
 * - `uploadedBy` — the id of the account that stored the file
 * - `folder` — the first segment of the file's key (`<folder>/…`); a key
 *   holding no `/` has no folder, and a condition on it admits no file
 * - `key` — the file's whole key, as the caller names it
 * - `mimeType` — the type the file was stored with
 *
 * @public
 */
export const BUCKET_FILE_RULE_FIELDS = ['uploadedBy', 'folder', 'key', 'mimeType'] as const

/** @public */
export type BucketFileRuleField = (typeof BUCKET_FILE_RULE_FIELDS)[number]

const isBucketFileRuleField = (field: string): field is BucketFileRuleField =>
  (BUCKET_FILE_RULE_FIELDS as readonly string[]).includes(field)

/**
 * The first reason a bucket file condition cannot be judged, or `undefined`.
 *
 * Every field it names must be one of {@link BUCKET_FILE_RULE_FIELDS}, and
 * `contains` is refused: every one of those fields holds one value, so the
 * membership `contains` means in a table rule has nothing to look into.
 */
export const bucketFileRuleProblem = (when: RowLevelWhen): string | undefined => {
  if ('conditions' in when) {
    return when.conditions
      .map((condition) => bucketFileRuleProblem(condition))
      .find((problem) => problem !== undefined)
  }
  if (!isBucketFileRuleField(when.field)) {
    return `A bucket file condition names the field ${JSON.stringify(when.field)}, which a stored file does not have. A condition may read uploadedBy, folder, key or mimeType.`
  }
  if (when.operator === 'contains') {
    return `A bucket file condition compares ${when.field} with contains, but ${when.field} holds one value. Use eq, neq or in.`
  }
  return undefined
}

/**
 * One action's file condition, and the roles it does not narrow. The same
 * shape as one operation of a table's `rowLevelPermissions`.
 */
const bucketFileRule = (description: string) =>
  Schema.Struct({
    // Described at the key, not on the shared table schemas: those carry an
    // identifier, so a description on them is dropped for the shared definition.
    when: RowLevelWhenSchema.annotateKey({
      description:
        'The condition a stored file must meet for this action: a `field`, `operator`, `value` triple, or an `and`/`or` group of them. `field` is `uploadedBy`, `folder`, `key` or `mimeType`; `operator` is `eq`, `neq` or `in` (`contains` is refused, since each field holds one value); `value` is a literal or a `$currentUser` reference such as `$currentUser.id`. A file the condition does not admit is answered as a file that does not exist.',
    }),
    exemptRoles: Schema.optional(RowLevelExemptRolesSchema).annotateKey({
      description:
        "Roles this condition does not narrow: a caller holding one acts on every file the action's permission lets her reach. Administrators are never narrowed. Each entry must be a role the app declares.",
    }),
  }).pipe(
    Schema.annotate({ description }),
    Schema.check(Schema.makeFilter((rule) => bucketFileRuleProblem(rule.when) ?? true))
  )

/**
 * Bucket File Rules Schema
 *
 * A condition per action, written in the language of a table's
 * `rowLevelPermissions` and judged against the file's metadata row. It narrows
 * the roles the action's permission admits; it never widens them. An
 * administrator, and a role listed in `exemptRoles`, is not narrowed.
 *
 * - `download` also decides which files a listing returns and for which files a
 *   download link is minted, a record reader's attachment link included.
 * - `upload` is judged against the file as it would be stored (its key, the
 *   caller as its uploader, its type), and also when an upload link is minted.
 * - `delete` is judged against the stored file.
 *
 * A file a condition refuses is answered as a file that does not exist.
 *
 * @example Every member reads and deletes only what they uploaded
 * ```yaml
 * permissions:
 *   download: authenticated
 *   delete: authenticated
 *   fileRules:
 *     download:
 *       when: { field: uploadedBy, operator: eq, value: $currentUser.id }
 *     delete:
 *       when: { field: uploadedBy, operator: eq, value: $currentUser.id }
 * ```
 */
export const BucketFileRulesSchema = Schema.Struct({
  upload: Schema.optional(
    bucketFileRule(
      'What a file has to satisfy to be stored in this bucket, judged against its key, the caller as its uploader and its type. Also judged when an upload link is minted.'
    )
  ),
  download: Schema.optional(
    bucketFileRule(
      'Which files of this bucket the caller may download. It also decides which files a listing returns and for which files a download link is minted, including the link a record reader receives for an attachment.'
    )
  ),
  delete: Schema.optional(bucketFileRule('Which files of this bucket the caller may delete.')),
}).pipe(
  Schema.annotate({
    description:
      'A condition on each file, per action, written like a table row rule (field, operator, value, with and/or groups and $currentUser values) over uploadedBy, folder, key and mimeType. It narrows the roles the action admits; administrators and the roles in exemptRoles are not narrowed. A refused file is answered as a file that does not exist.',
  })
)

/** @public */
export type BucketFileRules = Schema.Schema.Type<typeof BucketFileRulesSchema>

// ---------------------------------------------------------------------------
// Bucket Permissions
// ---------------------------------------------------------------------------

/**
 * Bucket Permissions Schema
 *
 * Defines who can perform storage operations on a specific bucket.
 * Uses the shared PermissionValueSchema format: 'all' | 'authenticated' | string[].
 *
 * Every field is optional, and a DECLARED action is enforced while an
 * UNDECLARED one keeps the platform's pre-existing gate:
 *
 * - `upload` / `download` / `delete` — undeclared means "a session is
 *   required"; `download` is additionally short-circuited by `public: true`,
 *   which grants reads and never writes.
 * - `sign` / `signUpload` — undeclared means admin-only.
 *
 * Admin always passes, whatever the declared role list.
 *
 * @example
 * ```yaml
 * buckets:
 *   - name: documents
 *     permissions:
 *       upload: ['admin', 'editor']
 *       download: authenticated
 *       sign: authenticated
 *       signUpload: ['admin', 'editor']
 *       delete: ['admin']
 * ```
 */
export const BucketPermissionsSchema = Schema.Struct({
  /** Who can upload files to this bucket */
  upload: Schema.optional(
    PermissionValueSchema.pipe(
      Schema.annotate({
        description:
          'Who can upload files to this bucket. Omitted: any signed-in caller on a private bucket, administrators only on a public one.',
      })
    )
  ),

  /** Who can download files from this bucket */
  download: Schema.optional(
    PermissionValueSchema.pipe(
      Schema.annotate({ description: 'Who can download files from this bucket' })
    )
  ),

  /** Who can generate signed download URLs for files in this bucket */
  sign: Schema.optional(
    PermissionValueSchema.pipe(
      Schema.annotate({ description: 'Who can generate signed download URLs' })
    )
  ),

  /** Who can generate signed upload URLs for files in this bucket */
  signUpload: Schema.optional(
    PermissionValueSchema.pipe(
      Schema.annotate({ description: 'Who can generate signed upload URLs' })
    )
  ),

  /** Who can delete files from this bucket */
  delete: Schema.optional(
    PermissionValueSchema.pipe(
      Schema.annotate({ description: 'Who can delete files from this bucket' })
    )
  ),

  /** A condition on each file, per action, narrowing the roles above */
  fileRules: Schema.optional(BucketFileRulesSchema),
}).pipe(
  Schema.annotate({
    identifier: 'BucketPermissions',
    title: 'Bucket Permissions',
    description:
      'Per-bucket permission configuration. Uses the same format as table permissions: all, authenticated, or role array.',
  })
)

/** @public */
export type BucketPermissions = Schema.Schema.Type<typeof BucketPermissionsSchema>

/**
 * Every action a bucket can gate, derived from the schema rather than restated.
 * `fileRules` is not an action: it narrows the actions it names.
 *
 * @public
 */
export type BucketAction = Exclude<keyof BucketPermissions, 'fileRules'>

/**
 * Which request gate each bucket action belongs to.
 *
 * This exists to make the action set TOTAL at the type level. The schema grew
 * to five actions while only `sign` / `signUpload` were ever consulted, and
 * nothing failed — three permissions sat in the schema, were validated at
 * startup, and did nothing.
 *
 * `satisfies Record<BucketAction, …>` is the load-bearing half: a sixth action
 * added to {@link BucketPermissionsSchema} fails to compile until it is
 * classified here. A `satisfies readonly (keyof BucketPermissions)[]` on the
 * array form alone would catch a RENAME but not an OMISSION — and omission is
 * exactly the defect this guards against.
 *
 * - `read` / `write` — enforced by the file endpoints via `canAct`
 * - `sign` — enforced by the signed-URL endpoints via `canSign`
 */
const BUCKET_ACTION_KIND = {
  upload: 'write',
  download: 'read',
  sign: 'sign',
  signUpload: 'sign',
  delete: 'write',
} as const satisfies Record<BucketAction, 'read' | 'write' | 'sign'>

/**
 * Every declared bucket action, derived from {@link BUCKET_ACTION_KIND}'s keys.
 *
 * Consumed by startup role-name validation so a newly added action is
 * validated the day it is declared, without a second hand-written list.
 *
 * @public
 */
export const BUCKET_ACTIONS = Object.keys(BUCKET_ACTION_KIND) as readonly BucketAction[]

/**
 * The subset of actions the FILE endpoints gate on — every action that is not
 * a signing action. Derived from {@link BUCKET_ACTION_KIND} so a new non-signing
 * action joins the file gate automatically.
 *
 * @public
 */
export type BucketFileAction = {
  [K in BucketAction]: (typeof BUCKET_ACTION_KIND)[K] extends 'sign' ? never : K
}[BucketAction]

/**
 * {@link BucketFileAction} at runtime, derived from the same classification so a
 * newly added non-signing action joins this list the day it is declared.
 *
 * Consumed by `deriveImplicitBucketPermissions`, which must iterate the file
 * actions and MUST NOT touch the signing ones: an undeclared `sign` is
 * admin-only, so inheriting a declared `sign: ['member']` onto the implicit
 * bucket would LOOSEN it — the exact inversion of that function's purpose.
 *
 * @public
 */
export const BUCKET_FILE_ACTIONS: readonly BucketFileAction[] = BUCKET_ACTIONS.filter(
  (action): action is BucketFileAction => BUCKET_ACTION_KIND[action] !== 'sign'
)
