/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Customer organisations (`auth.organizations`).
 *
 * Declaring the block, even empty, says the app serves separate customers. Each
 * customer is one organisation with its own people, and every table is split
 * between organisations unless `sharedTables` lists it. An app without the
 * block keeps one set of records for everyone who may read them.
 *
 * Checked here: the spelling, and that no table is listed twice. Checked
 * against the rest of the app (`app-organization-*-validation.ts`): that every
 * table exists, what a shared table may open, and which automations may serve
 * every organisation. The number of organisations per person and of people per
 * organisation are the operator's, set by environment variables.
 */

/** Who may open an organisation, the closed choice first. */
export const ORGANIZATION_CREATION_MODES = ['staff', 'sign-up', 'members'] as const

const tableName = (description: string) =>
  Schema.String.pipe(
    Schema.annotate({ description }),
    Schema.check(Schema.isMinLength(1, { message: 'This field is required' }))
  )

export const AuthOrganizationsSchema = Schema.Struct({
  creation: Schema.optional(
    Schema.Literals(ORGANIZATION_CREATION_MODES).pipe(
      Schema.annotate({
        defaultNote: 'staff',
        description:
          "Who may open an organisation. 'staff' (default): only an administrator of the app, or the command line. 'sign-up': a person who belongs to no organisation opens her own once her address is verified, and any further one goes through staff. 'members': any signed-in person, as many as she needs. Whoever opens one becomes its owner.",
      })
    )
  ),
  table: Schema.optional(
    tableName(
      "The table describing each organisation: its legal name, its status, its billing details. The engine creates one record with each organisation and removes it with it; nobody else can add or delete one. The organisation's display name is not copied there."
    )
  ),
  sharedTables: Schema.optional(
    Schema.Array(
      tableName('A table of the app whose records are common to every organisation.')
    ).pipe(
      Schema.annotate({
        description:
          'The tables whose records are common to every organisation; every other table keeps the records of each organisation apart. A shared table goes one way: either customers read what staff write there, such as a price list, or customers and visitors add records only staff read, such as a contact form. Only staff change or delete a record of one.',
        examples: [['plans'], ['price_book', 'contact_requests']],
      }),
      Schema.check(
        Schema.isMinLength(1, {
          message:
            'auth.organizations.sharedTables lists no table. Name the tables common to every organisation, or leave the key out.',
        }),
        Schema.makeFilter((names: readonly string[]) => {
          const repeated = names.find((name, index) => names.indexOf(name) !== index)
          return repeated === undefined
            ? true
            : `auth.organizations.sharedTables names ${JSON.stringify(repeated)} twice. Name each table once.`
        })
      )
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'AuthOrganizations',
    title: 'Organizations',
    description:
      'Makes the app serve separate customers. Each customer is an organisation with its own people, holding the role owner or member there, and sees only its own records. Write an empty block to take every default. Without it, the app has one set of records.',
    howTo:
      "Let each customer open its own space when it signs up, describe it in `customers`, and keep one price list for all: `organizations: { creation: sign-up, table: customers, sharedTables: [price_book] }` with `allowSignUp: true`. Then reserve payments to the owner with `read: ['organization:owner', admin]` on that table.",
    examples: [
      {},
      { creation: 'sign-up' as const, table: 'customers', sharedTables: ['price_book'] },
    ],
  })
)

/** @public */
export type AuthOrganizations = Schema.Schema.Type<typeof AuthOrganizationsSchema>
