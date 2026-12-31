/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shape `organizations`: one table of an app serving separate customers
 * (`auth.organizations`), and the SAME app without that key.
 *
 * What it isolates is what serving organisations costs: knowing which one the
 * caller works in, holding her reads and writes to it, and judging an open live
 * connection again. Everything else is identical in the two apps, so a count
 * that differs between them is the key's own cost. The table carries no row
 * rule and no computed field, as `raw-read`'s does.
 *
 * A write naming a linked record is measured on the same two apps with a second
 * table ({@link linking}), so the page weighed is the one of the single table.
 * The page listing the people of an organisation is weighed on a third app
 * ({@link listingPeople}), for the same reason.
 */

import { insertStatements, nameOf, range, seededRandom } from './seed'
import type { AppEncoded } from '@/domain/models/app'

/** Rows of each organisation: more than one page, so the page read counts a total. */
export const ORGANIZATION_ROWS = 120

/** The table read and written. */
export const ORGANIZATIONS_TABLE = 'projects'

/** The table whose records name one of {@link ORGANIZATIONS_TABLE}. */
export const LINKING_TABLE = 'tasks'

/** The page drawing it. */
export const ORGANIZATIONS_PATH = '/projects'

const auth = {
  strategies: [{ type: 'emailAndPassword' }],
  allowSignUp: true,
} as const satisfies AppEncoded['auth']

/** The app without the key: one set of records, read by every member. */
export const singleCustomerApp = {
  name: 'perf-organizations',
  auth,
  tables: [
    {
      id: 1,
      name: ORGANIZATIONS_TABLE,
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'site', type: 'single-line-text' },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
    },
  ],
  pages: [
    {
      name: 'projects',
      path: ORGANIZATIONS_PATH,
      access: 'authenticated',
      meta: { lang: 'en-US', title: 'Projects', description: 'Projects' },
      components: [
        { type: 'text', element: 'h1', content: 'Projects' },
        {
          type: 'table',
          dataSource: { table: ORGANIZATIONS_TABLE },
          columns: [
            { field: 'title', label: 'Project' },
            { field: 'site', label: 'Site' },
          ],
        },
      ],
    },
  ],
} as const satisfies AppEncoded

/** The same app, serving organisations. */
export const organizationsApp = {
  ...singleCustomerApp,
  auth: { ...auth, organizations: {} },
} as const satisfies AppEncoded

/** The page listing the people of an organisation. */
export const PEOPLE_PATH = '/people'

/** People beside the owner: with her, more than the 50 one page of the list draws. */
export const COLLEAGUES = 62

/** The app serving organisations, with a page of its own for their people. */
export const listingPeople = {
  ...organizationsApp,
  pages: [
    ...organizationsApp.pages,
    {
      name: 'people',
      path: PEOPLE_PATH,
      access: 'authenticated',
      meta: { lang: 'en-US', title: 'People', description: 'People' },
      components: [
        { type: 'text', element: 'h1', content: 'People' },
        { type: 'organization-people' },
      ],
    },
  ],
} as const satisfies AppEncoded

/** An app of this shape, with {@link LINKING_TABLE} beside its table. */
export const linking = (app: AppEncoded) =>
  ({
    ...app,
    tables: [
      ...(app.tables ?? []),
      {
        id: 2,
        name: LINKING_TABLE,
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          {
            id: 2,
            name: 'project',
            type: 'relationship',
            relatedTable: ORGANIZATIONS_TABLE,
            relationType: 'many-to-one',
          },
        ],
        permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
      },
    ],
  }) satisfies AppEncoded

/**
 * The rows, deterministic: {@link ORGANIZATION_ROWS} for each organisation
 * named, in turn, so row 1 is the first one's. With none named, as many rows
 * in one set, for the app without the key.
 */
export const organizationsSeed = (organizationIds: readonly string[] = []): readonly string[] => {
  const random = seededRandom(185)
  const owners = organizationIds.length === 0 ? [undefined] : organizationIds
  return insertStatements(
    ORGANIZATIONS_TABLE,
    ['title', 'site', ...(organizationIds.length === 0 ? [] : ['organization_id'])],
    range(ORGANIZATION_ROWS).flatMap((i) =>
      owners.map((owner) => [
        nameOf(random, i),
        nameOf(random, i),
        ...(owner === undefined ? [] : [owner]),
      ])
    )
  )
}
