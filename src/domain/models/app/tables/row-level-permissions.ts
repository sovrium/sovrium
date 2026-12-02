/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

// ---------------------------------------------------------------------------
// Row-Level Permission Predicates (Z-3 — defense-in-depth)
// ---------------------------------------------------------------------------

/**
 * Row-level filter operator (subset of `FilterOperatorSchema`).
 *
 * `in` is the most common — used with `$currentUser.assignments.<table>`
 * to scope records to the assignment list. `eq` / `neq` cover ownership
 * checks against `$currentUser.id`. `contains` reads the other way round: the
 * FIELD holds several values (a many-to-many relationship, a `user` field with
 * `allowMultiple: true`) and the row passes when one of them is the value, or one of
 * the values of a list. It is membership, never the text match `contains`
 * means in a page filter, and a field holding one value refuses it.
 */
export const RowLevelFilterOperatorSchema = Schema.Literals(['eq', 'neq', 'in', 'contains']).pipe(
  Schema.annotate({
    title: 'Row-Level Filter Operator',
    description:
      'How the field is compared with the value: `eq` equal, `neq` different, `in` the field is one of a list of values, `contains` the field holds several values and one of them is the value (or one of the values of a list). `contains` applies to a many-to-many relationship and to a `user` field with `allowMultiple: true` (a list of people), on the table or one many-to-one relationship away, and is never a text match; on a field holding one value it is refused before the app starts: use `eq` or `in`.',
  })
)

/** @public */
export type RowLevelFilterOperator = Schema.Schema.Type<typeof RowLevelFilterOperatorSchema>

/**
 * Row-Level Predicate Schema
 *
 * A field/operator/value triple that filters records at the API layer.
 * Evaluated server-side; unauthorized direct access returns **404, not
 * 403**, to prevent enumeration (Glide / Stacker pattern).
 *
 * Values support the same `$currentUser.<path>` references as
 * `dataSource.filter` (Z-1 `FilterValueSchema`), expressed as the typed
 * discriminated union or string-template sugar.
 */
export const RowLevelPredicateSchema = Schema.Struct({
  field: Schema.String.pipe(
    Schema.annotate({
      description:
        'Table field to filter on, or a column of the row a many-to-one relationship points to, one relationship deep ("project.client_id", "project.managers")',
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  operator: RowLevelFilterOperatorSchema,
  value: Schema.Union([
    Schema.String,
    Schema.Finite,
    Schema.Boolean,
    Schema.Array(
      Schema.String.annotate({
        description:
          'One of the values the field is matched against, for the `in` and `contains` operators.',
      })
    ),
    Schema.Array(
      Schema.Finite.annotate({
        description:
          'One of the values the field is matched against, for the `in` and `contains` operators.',
      })
    ),
    Schema.Struct({
      kind: Schema.Literal('currentUser').annotate({
        description:
          'Marks the value as a reference to the signed-in person rather than a literal, resolved per request from their session.',
      }),
      path: Schema.Union([
        Schema.Struct({
          kind: Schema.Literal('scalar').annotate({
            description:
              'Which part of the signed-in person is read: `scalar` one of their own properties, `assignment` the ids of the records they are assigned to in `tableSlug`, `activeAssignment` the active scope, which `sovrium validate` and the boot refuse in a row rule (use `$currentUser.assignments.<table>` instead).',
          }),
          name: Schema.Literals(['id', 'email', 'role', 'isUnrestricted']).annotate({
            description: 'Which property of the signed-in person the value is taken from.',
          }),
        }),
        Schema.Struct({
          kind: Schema.Literal('assignment').annotate({
            description:
              'Which part of the signed-in person is read: `scalar` one of their own properties, `assignment` the ids of the records they are assigned to in `tableSlug`, `activeAssignment` the active scope, which `sovrium validate` and the boot refuse in a row rule (use `$currentUser.assignments.<table>` instead).',
          }),
          tableSlug: Schema.String.annotate({
            description: 'Table the signed-in person is assigned through.',
          }).pipe(Schema.check(Schema.isMinLength(1))),
          role: Schema.optional(
            Schema.String.annotate({
              description:
                'Keep only the records the signed-in person is granted under this role (one of `auth.roles`); without it, every record granted in the table counts, whatever the role. String form: `$currentUser.assignments.<table>.<role>`.',
            }).pipe(Schema.check(Schema.isMinLength(1)))
          ),
        }),
        Schema.Struct({
          kind: Schema.Literal('attribute').annotate({
            description:
              'Which part of the signed-in person is read: `attribute` one of the values declared in `auth.attributes` that an administrator set on her account. String form: `$currentUser.attributes.<name>`. An account holding no value for it is admitted to no row.',
          }),
          name: Schema.String.annotate({
            description: 'The attribute, as `auth.attributes` declares it.',
          }).pipe(Schema.check(Schema.isMinLength(1))),
        }),
        Schema.Struct({
          kind: Schema.Literal('activeAssignment').annotate({
            description:
              'Which part of the signed-in person is read: `scalar` one of their own properties, `assignment` the ids of the records they are assigned to in `tableSlug`, `activeAssignment` the active scope, which `sovrium validate` and the boot refuse in a row rule (use `$currentUser.assignments.<table>` instead).',
          }),
        }),
      ]).annotate({
        description:
          'Which part of the signed-in person the value is read from: one of their own properties or the records they are assigned to in a table. A row rule naming the active scope (`activeAssignment`) is refused by `sovrium validate` and the boot: scope rows with `$currentUser.assignments.<table>` instead. The active scope narrows page data-source filters only.',
      }),
    }),
  ]).pipe(
    Schema.annotate({
      description: 'Literal value or $currentUser reference (resolved per-request from session)',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'RowLevelPredicate',
    title: 'Row-Level Predicate',
    description:
      'Server-side row-level filter that runs at the API layer. Combined with table permissions for defense-in-depth.',
  })
)

export type RowLevelPredicate = Schema.Schema.Type<typeof RowLevelPredicateSchema>

/**
 * Row-Level Predicate Group Schema ([internal ref] — composite AND/OR predicates).
 *
 * A `when` predicate may be either a single `field/operator/value` triple
 * (the original form — fully backward compatible) OR a composite GROUP that
 * combines several conditions with boolean logic. A group has:
 *
 *   - `logic` — `'and'` (every condition must pass, the default) or `'or'`
 *     (any condition passes). Omitted ⇒ `'and'`.
 *   - `conditions` — one or more entries, each itself a single predicate OR a
 *     nested group (arbitrary nesting via `Schema.suspend`).
 *
 * Mirrors the automation `ConditionGroupSchema` shape. Example: a row is
 * readable if its `client_id` is in the user's clients-assignments OR its
 * `id` is in the user's projets-assignments.
 *
 * @example
 * ```yaml
 * read:
 *   when:
 *     logic: or
 *     conditions:
 *       - field: client_id
 *         operator: in
 *         value: $currentUser.assignments.clients
 *       - field: id
 *         operator: in
 *         value: $currentUser.assignments.projets
 * ```
 */
export interface RowLevelPredicateGroup {
  readonly logic?: 'and' | 'or'
  readonly conditions: ReadonlyArray<RowLevelPredicate | RowLevelPredicateGroup>
}

export const RowLevelPredicateGroupSchema: Schema.Codec<RowLevelPredicateGroup> = Schema.Struct({
  logic: Schema.optional(
    Schema.Literals(['and', 'or']).pipe(
      Schema.annotate({
        description:
          'Logical operator: and (all conditions must match) or or (any condition matches). Default: and',
      })
    )
  ),
  conditions: Schema.Array(
    Schema.Union([
      RowLevelPredicateSchema,
      Schema.suspend((): Schema.Codec<RowLevelPredicateGroup> => RowLevelPredicateGroupSchema),
    ])
  ).pipe(
    Schema.annotate({
      description: 'One or more predicates (each a triple or a nested group) to combine',
    }),
    Schema.check(Schema.isMinLength(1))
  ),
}).pipe(
  Schema.annotate({
    identifier: 'RowLevelPredicateGroup',
    title: 'Row-Level Predicate Group',
    description:
      'Composite AND/OR group of row-level predicates. A record passes when the group evaluates true.',
  })
)

/**
 * A row-level `when` predicate: either a single triple or a composite
 * AND/OR group. The single-triple form is unchanged — composite
 * groups are purely additive.
 */
export const RowLevelWhenSchema = Schema.Union([
  RowLevelPredicateSchema,
  RowLevelPredicateGroupSchema,
]).pipe(
  Schema.annotate({
    identifier: 'RowLevelWhen',
    title: 'Row-Level When Predicate',
    description: 'A single predicate triple or a composite AND/OR predicate group.',
  })
)

export type RowLevelWhen = Schema.Schema.Type<typeof RowLevelWhenSchema>

/**
 * The roles one operation's rule does not narrow (`exemptRoles`).
 *
 * The table's permissions still decide whether such a role may do the
 * operation at all: the exemption lifts the row condition only. A signed-out
 * visitor holds no role and is never exempt, so `all` and `authenticated` are
 * refused here.
 */
export const RowLevelExemptRolesSchema = Schema.Array(
  Schema.String.pipe(
    Schema.annotate({ description: 'A built-in or declared role the condition does not narrow.' }),
    Schema.check(
      Schema.isMinLength(1),
      Schema.makeFilter((role: string) =>
        role === 'all' || role === 'authenticated'
          ? `exemptRoles names ${JSON.stringify(role)}, which is not a role: a signed-out visitor is never exempt from a row rule. Name the roles the condition does not narrow.`
          : true
      )
    )
  )
).pipe(
  Schema.annotate({
    description:
      'Roles this condition does not narrow: they reach every row the table lets them reach. The table permissions still decide whether they may do the operation at all, and a signed-out visitor is never exempt.',
    examples: [['editor']],
  }),
  Schema.check(
    Schema.makeFilter((roles: readonly string[]) =>
      roles.length > 0
        ? true
        : 'exemptRoles lists no role. Name the roles the condition does not narrow, or remove the key.'
    )
  )
)

/** One operation's row condition, and the roles it does not narrow. */
const operationRule = (description: string) =>
  Schema.Struct({
    when: RowLevelWhenSchema,
    exemptRoles: Schema.optional(RowLevelExemptRolesSchema),
  }).annotate({ description })

/**
 * Row-Level Permissions Schema
 *
 * Optional `when` predicates per CRUD operation. When present, every
 * record-returning API call (read / write / create / delete) appends the
 * predicate as a server-side filter. A read attempt against a record
 * outside the predicate returns **404** (not 403) to avoid leaking the
 * existence of records the user cannot access.
 *
 * Combined with `tablePermissions` (role-based) for defense-in-depth: the
 * role gate runs first; the row-level predicate filters within the
 * permitted role's scope.
 *
 * @example Customers see only their own client's tickets
 * ```yaml
 * tables:
 *   - name: tickets
 *     rowLevelPermissions:
 *       read:
 *         when:
 *           field: client_id
 *           operator: in
 *           value: $currentUser.assignments.clients
 *       write:
 *         when:
 *           field: client_id
 *           operator: in
 *           value: $currentUser.assignments.clients
 * ```
 *
 * @example Authors can only edit their own posts
 * ```yaml
 * rowLevelPermissions:
 *   write:
 *     when:
 *       field: author_id
 *       operator: eq
 *       value: $currentUser.id
 *   delete:
 *     when:
 *       field: author_id
 *       operator: eq
 *       value: $currentUser.id
 * ```
 */
export const RowLevelPermissionsSchema = Schema.Struct({
  /** Records visible to the requester (filters SELECT/list/get-by-id) */
  read: Schema.optional(
    operationRule('Which records the requester may see at all; the others are filtered out.')
  ),
  /** Records the requester may modify (filters UPDATE) */
  write: Schema.optional(operationRule('Which existing records the requester may change.')),
  /** Constraints on records the requester may insert (validates new row) */
  create: Schema.optional(operationRule('What a record the requester creates has to satisfy.')),
  /** Records the requester may soft-delete */
  delete: Schema.optional(operationRule('Which records the requester may delete.')),
}).pipe(
  Schema.annotate({
    identifier: 'RowLevelPermissions',
    title: 'Row-Level Permissions',
    description:
      'Server-side row-level predicates per CRUD op. Unauthorized access returns 404, not 403, to prevent enumeration.',
  })
)

export type RowLevelPermissions = Schema.Schema.Type<typeof RowLevelPermissionsSchema>
