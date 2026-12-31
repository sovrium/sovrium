/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * One table-level uniqueness rule: the fields whose combination two live
 * records may not share, optionally only among the records meeting a
 * condition, under an optional index name.
 *
 * Uniqueness is the one index-shaped thing a table still declares: it is a
 * business rule. Every other index is derived by the engine from how the app
 * reads the table, and named `sovrium_…`, which is why a declared name may not
 * start with that prefix.
 *
 * ```yaml
 * tables:
 *   - name: pages
 *     unique:
 *       - fields: [tenant, slug]
 *         where: "status = 'published'"
 *         name: uq_pages_tenant_slug
 * ```
 *
 * In an app serving several organisations (`auth.organizations`), a rule holds
 * inside each of them, so two customers may both have a project named
 * `website`. `across: all-organizations` makes it hold over all of them, for a
 * value only one customer can own, such as a domain name.
 */
export const TableUniqueEntrySchema = Schema.Struct({
  fields: Schema.Array(Schema.String)
    .annotate({
      description:
        'Fields whose combination must be unique. A single field here is the same as setting `unique` on that field, unless `where` or `name` is given.',
    })
    .pipe(Schema.check(Schema.isMinLength(1, { message: 'At least one field is required' }))),
  where: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          "Makes the rule partial: two live records may share the values unless both meet this condition, written in the formula language over the table's fields.",
        examples: ["status = 'published'", 'archived = false'],
      }),
      Schema.check(Schema.isMinLength(1, { message: 'This field is required' }))
    )
  ),
  across: Schema.optional(
    Schema.Literal('all-organizations').pipe(
      Schema.annotate({
        defaultNote: 'each organisation on its own',
        description:
          'Makes the rule hold over every organisation of the app instead of inside each one, for a value only one customer may have, such as a domain name. A customer choosing a value another one holds is told it is taken. Only in an app declaring `auth.organizations`, on a table that is not shared.',
      })
    )
  ),
  name: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          "Name of the unique index in the database. Without it the engine names the index itself. Give the name of an index already in the database to keep that name: the engine rebuilds that index once if it does not hold the rule as declared. Index names are shared by the whole database, not kept per table: give each rule a name no other rule and none of the engine's indexes uses. A name already taken is refused.",
        examples: ['uq_pages_tenant_slug'],
      }),
      Schema.check(
        Schema.isPattern(/^(?!sovrium_)[a-z][a-z0-9_]{0,62}$/, {
          message:
            'A unique index name is lowercase letters, digits and underscores, starts with a letter, holds at most 63 characters and does not start with `sovrium_`, which the engine keeps for the indexes it derives.',
        })
      )
    )
  ),
}).pipe(Schema.annotate({ title: 'Unique Rule' }))

export const TableUniqueSchema = Schema.Array(TableUniqueEntrySchema).pipe(
  Schema.annotate({
    title: 'Table Unique Constraints',
    description:
      'Top-level unique-constraint declarations. Each entry covers one or more fields, optionally only among the records meeting a condition.',
    examples: [
      [{ fields: ['slug'] }],
      [{ fields: ['tenant_id', 'slug'] }],
      [{ fields: ['tenant_id', 'slug'], where: "status = 'published'", name: 'uq_pages_slug' }],
    ],
  })
)

/** @public */
export type TableUnique = Schema.Schema.Type<typeof TableUniqueSchema>
