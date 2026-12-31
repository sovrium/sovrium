/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for reserving a table ACTION COLUMN to a caller capability.
 *
 * Source: src/domain/models/app/pages/components/component-types/data/table/columns.ts — `ActionColumnSchema.capability`
 * Source: src/domain/models/app/pages/components/visibility.ts — `CallerCapabilitySchema`
 *
 * `visibility.capability` gates a COMPONENT, and the affordance a members directory has to withhold
 * is one COLUMN of one grid. Neither of the two alternatives answers it. Two grids, one gated and
 * one not, need a NEGATED capability, which does not exist, so an account administrator would
 * receive both. A server-computed per-row flag plus `visibleWhen` is client-side row filtering, so
 * every action's URL would still be serialised into `data-island-props`.
 *
 * WHICH ASSERTION DISCRIMINATES. `-003` is the load-bearing one and the reason
 * this is a security spec rather than a layout spec: the grid is an ISLAND, so
 * its columns reach the browser as serialised props. A CSS-hidden or
 * client-filtered column still ships `/api/auth/admin/ban-user` to a caller the
 * admin plane will answer with 404 (rules S1/S4). `-001` is the positive control: it stops the gate
 * from withholding the column from its rightful audience.
 *
 * WHY NOT A FIELD COLUMN. `-005` pins the deliberate asymmetry: a field column
 * renders data the grid already fetched over the wire, so hiding it hides
 * nothing. Its confidentiality is `tables[].fields[].permissions`, enforced at
 * the API. An action column's URLs, methods and bodies exist ONLY in the
 * config, which is what makes withholding it real.
 */

const OWNER = { email: 'owner@example.com', password: 'OwnerPass123!', name: 'Console Owner' }
const VIEWER = { email: 'viewer@example.com', password: 'ViewerPass123!', name: 'Console Viewer' }

/**
 * Promote the viewer to the console-read tier, in whichever dialect the run
 * uses. Postgres puts the auth tables in the `auth` schema (`auth."user"`);
 * SQLite flattens the same tables into one file with an `auth_` prefix.
 */
const promoteToViewerSql = (email: string): string =>
  (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'
    ? `UPDATE auth_user SET role = 'admin-viewer' WHERE email = '${email}'`
    : `UPDATE auth."user" SET role = 'admin-viewer' WHERE email = '${email}'`

/**
 * A members directory whose read columns are for everyone who reaches the
 * console, and whose account-write column is for a caller who may actually
 * administer accounts.
 *
 * `admin-viewer` is deliberately NOT declared in `auth.roles[]`. It is already
 * an admin-TIER name the engine knows app-independently, so it reaches the
 * console without any declaration — and declaring it would make it the app's
 * TOP role and therefore admin-EQUIVALENT, satisfying both capabilities at once
 * and inverting the very split this file exists to pin.
 */
const gatedApp = {
  name: 'action-capability-gate-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'email', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'members',
      name: 'members',
      path: '/members',
      meta: { lang: 'en-US', title: 'Members', description: 'Members directory' },
      components: [
        {
          type: 'table',
          props: { id: 'members-grid', 'aria-label': 'Members' },
          dataSource: { table: 'members' },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'email', label: 'Email' },
            {
              type: 'actions',
              label: 'Account actions',
              capability: 'administer-accounts',
              actions: [
                {
                  label: 'Ban',
                  action: {
                    type: 'fetch',
                    url: '/api/auth/admin/ban-user',
                    method: 'POST',
                    body: { userId: '$record.id' },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-ACCESS-ACTION-CAPABILITY-GATE: action column capability gate', () => {
  test(
    'APP-PAGES-COLUMN-CAPABILITY-001: an account administrator receives the action column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the bootstrap admin, who is admin-equivalent for this app
      await startServerWithSchema(gatedApp, { adminBootstrap: OWNER })
      await signIn({ email: OWNER.email, password: OWNER.password })

      // WHEN: the directory is opened
      await page.goto('/members')

      // THEN: the gated column is part of the grid, header and all
      await expect(page.locator('#members-grid')).toBeVisible()
      await expect(page.getByText('Account actions')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COLUMN-CAPABILITY-002: a console viewer keeps the grid and loses the action column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: a caller who may READ the console but not write accounts
      await startServerWithSchema(gatedApp, { adminBootstrap: OWNER })
      await signUp({ email: VIEWER.email, password: VIEWER.password, name: VIEWER.name })
      await executeQuery([promoteToViewerSql(VIEWER.email)])
      await signIn({ email: VIEWER.email, password: VIEWER.password })

      // WHEN: the directory is opened
      await page.goto('/members')

      // THEN: the directory still reads — the read columns are not the gated
      // thing — and the whole action column is absent, header included. A
      // labelled header over empty cells would announce a power the caller does
      // not have, which is the greyed-out-button failure in another spelling.
      await expect(page.locator('#members-grid')).toBeVisible()
      // The positive control, and it is load-bearing: headers render for this
      // caller too, so the absence below is a real absence rather than a grid
      // that failed to paint. Without it the assertion passes on any broken
      // render, which is the vacuity this suite refuses.
      await expect(page.getByText('Email')).toBeVisible()
      await expect(page.getByText('Account actions')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Ban' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-COLUMN-CAPABILITY-003: the withheld column never reaches the island props',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: an account administrator, and then a console viewer
      await startServerWithSchema(gatedApp, { adminBootstrap: OWNER })
      await signIn({ email: OWNER.email, password: OWNER.password })
      await page.goto('/members')

      // THEN: the positive control — for a caller who MAY ban, the endpoint is
      // in the serialised grid props, which is what makes the absence below a
      // real absence rather than a page that failed to render.
      expect(await page.content()).toContain('/api/auth/admin/ban-user')

      // WHEN: the same page is served to a caller who may not
      await signUp({ email: VIEWER.email, password: VIEWER.password, name: VIEWER.name })
      await executeQuery([promoteToViewerSql(VIEWER.email)])
      await signIn({ email: VIEWER.email, password: VIEWER.password })
      await page.goto('/members')

      // THEN: the endpoint is ABSENT from the document. The grid is an island,
      // so a CSS-hidden or client-filtered column would still ship every row
      // action's URL to a caller the admin plane answers with 404 (S1/S4).
      const html = await page.content()
      expect(html).not.toContain('/api/auth/admin/ban-user')
      expect(html).not.toContain('Account actions')
    }
  )

  test(
    'APP-PAGES-COLUMN-CAPABILITY-004: an ungated action column is untouched, for everyone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: the same directory with NO capability on its action column
      await startServerWithSchema(
        {
          name: 'ungated-action-column-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            { id: 1, name: 'members', fields: [{ name: 'name', type: 'single-line-text' }] },
          ],
          pages: [
            {
              id: 'members',
              name: 'members',
              path: '/members',
              meta: { lang: 'en-US', title: 'Members', description: 'Members directory' },
              components: [
                {
                  type: 'table',
                  props: { id: 'members-grid' },
                  dataSource: { table: 'members' },
                  columns: [
                    { field: 'name', label: 'Name' },
                    {
                      type: 'actions',
                      label: 'Row actions',
                      actions: [
                        {
                          label: 'Open',
                          action: { type: 'fetch', url: '/api/ping', method: 'GET' },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
        { adminBootstrap: OWNER }
      )
      await signUp({ email: VIEWER.email, password: VIEWER.password, name: VIEWER.name })
      await executeQuery([promoteToViewerSql(VIEWER.email)])
      await signIn({ email: VIEWER.email, password: VIEWER.password })

      // WHEN: the directory is opened by the caller the gated column excludes
      await page.goto('/members')

      // THEN: an UNGATED column is not affected. This is what stops the gate
      // from becoming "hide every action column from a viewer".
      await expect(page.getByText('Row actions')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COLUMN-CAPABILITY-005: a FIELD column takes no capability, and an unknown one is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a capability on a FIELD column. It is deliberately not part
      // of the field-column schema: a field column renders data the grid already
      // fetched over the wire, so hiding it hides nothing — security theatre
      // with a security-sounding name. Field confidentiality is
      // `tables[].fields[].permissions`, enforced at the API.
      const misplaced = startServerWithSchema({
        name: 'field-column-capability-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'members',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            id: 'members',
            name: 'members',
            path: '/members',
            meta: { lang: 'en-US', title: 'Members', description: 'Members directory' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'members' },
                columns: [
                  { field: 'name', label: 'Name' },
                  { field: 'email', label: 'Email', capability: 'administer-accounts' },
                ],
              },
            ],
          },
        ],
      })

      // THEN: refused at boot, naming the property, its position, and what IS
      // accepted there. A gate written in a position that ignores it would be
      // the worst failure an access control has — one that validates and does
      // nothing — so the excess-property reporter makes it loud.
      await expect(misplaced).rejects.toThrow(/Unknown property 'capability'/)
      await expect(misplaced).rejects.toThrow(/columns\[1\]/)

      // WHEN: a typo in the capability on an ACTION column, where it IS read
      const unknown = startServerWithSchema({
        name: 'unknown-column-capability-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ id: 1, name: 'members', fields: [{ name: 'name', type: 'single-line-text' }] }],
        pages: [
          {
            id: 'members',
            name: 'members',
            path: '/members',
            meta: { lang: 'en-US', title: 'Members', description: 'Members directory' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'members' },
                columns: [
                  { field: 'name' },
                  {
                    type: 'actions',
                    capability: 'administer-account',
                    actions: [
                      { label: 'Ban', action: { type: 'fetch', url: '/x', method: 'POST' } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      // THEN: refused offline too. An open string here would be a column that
      // silently never renders, with nothing anywhere saying why.
      await expect(unknown).rejects.toThrow(/CallerCapability/)
    }
  )

  test(
    'APP-PAGES-COLUMN-CAPABILITY-REGRESSION: a gated directory withholds its action column and its endpoints from a console viewer, keeps an ungated column for everyone, and refuses an unknown capability',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      await startServerWithSchema(gatedApp, { adminBootstrap: OWNER })

      await test.step('APP-PAGES-COLUMN-CAPABILITY-001: the administrator receives the column', async () => {
        await signIn({ email: OWNER.email, password: OWNER.password })
        await page.goto('/members')
        await expect(page.getByText('Account actions')).toBeVisible()
      })

      await test.step('APP-PAGES-COLUMN-CAPABILITY-003: the endpoint is in the props for a caller who may ban', async () => {
        expect(await page.content()).toContain('/api/auth/admin/ban-user')
      })

      await test.step('APP-PAGES-COLUMN-CAPABILITY-002: a console viewer keeps the grid, loses the column', async () => {
        await signUp({ email: VIEWER.email, password: VIEWER.password, name: VIEWER.name })
        await executeQuery([promoteToViewerSql(VIEWER.email)])
        await signIn({ email: VIEWER.email, password: VIEWER.password })
        await page.goto('/members')
        await expect(page.locator('#members-grid')).toBeVisible()
        await expect(page.getByText('Account actions')).toHaveCount(0)
      })

      await test.step('APP-PAGES-COLUMN-CAPABILITY-003: and the endpoint is absent from the document', async () => {
        expect(await page.content()).not.toContain('/api/auth/admin/ban-user')
      })

      await test.step('APP-PAGES-COLUMN-CAPABILITY-004: an UNGATED action column survives for the same caller', async () => {
        // The control that stops the gate becoming "hide every action column
        // from a viewer": the session is unchanged from the step above.
        await startServerWithSchema(
          {
            name: 'ungated-action-column-regression-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            // The field set MATCHES `gatedApp`'s `members` deliberately. This
            // step re-boots the same table NAME inside the same test, so a
            // SMALLER field set is an ALTER dropping `email` — refused as
            // destructive, failing the step for a reason that has nothing to do
            // with the ungated column it asserts.
            tables: [
              {
                id: 1,
                name: 'members',
                fields: [
                  { name: 'name', type: 'single-line-text' },
                  { name: 'email', type: 'single-line-text' },
                ],
              },
            ],
            pages: [
              {
                id: 'members',
                name: 'members',
                path: '/members',
                meta: { lang: 'en-US', title: 'Members', description: 'Members directory' },
                components: [
                  {
                    type: 'table',
                    props: { id: 'members-grid' },
                    dataSource: { table: 'members' },
                    columns: [
                      { field: 'name', label: 'Name' },
                      {
                        type: 'actions',
                        label: 'Row actions',
                        actions: [
                          {
                            label: 'Open',
                            action: { type: 'fetch', url: '/api/ping', method: 'GET' },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { adminBootstrap: OWNER }
        )
        // The viewer was created and promoted in the `-002` step above and the
        // data outlives the reboot, so signing them up a second time is a 422
        // (`USER_ALREADY_EXISTS`) rather than a fresh account. Only the session
        // has to be re-established.
        await signIn({ email: VIEWER.email, password: VIEWER.password })
        await page.goto('/members')
        await expect(page.getByText('Row actions')).toBeVisible()
      })

      await test.step('APP-PAGES-COLUMN-CAPABILITY-005: an unknown capability is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'unknown-column-capability-regression-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            { id: 1, name: 'members', fields: [{ name: 'name', type: 'single-line-text' }] },
          ],
          pages: [
            {
              id: 'members',
              name: 'members',
              path: '/members',
              meta: { lang: 'en-US', title: 'Members', description: 'Members directory' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'members' },
                  columns: [
                    { field: 'name' },
                    {
                      type: 'actions',
                      capability: 'administer-account',
                      actions: [
                        { label: 'Ban', action: { type: 'fetch', url: '/x', method: 'POST' } },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/CallerCapability/)
      })
    }
  )
})
