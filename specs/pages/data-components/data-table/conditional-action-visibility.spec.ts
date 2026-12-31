/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page, Response } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the GENERIC `table` action-column **`visibleWhen`** capability.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-VISIBLE-WHEN
 *
 * An action column (`type: 'actions'`) renders its buttons on every row unless an action carries a
 * `visibleWhen` predicate: the button then renders ONLY on rows whose named `field` value satisfies
 * the condition — the SAME `{ eq | neq | in | ... }` matcher vocabulary that field-column
 * `cellStyle[].when` uses:
 *
 *   - type: actions
 *     actions:
 *       - label: Renouveler
 *         visibleWhen: { field: status, in: [expiring, expired] }   # multi-value
 *         action: { type: crud, operation: update, table: subscriptions }
 *       - label: Annuler
 *         visibleWhen: { field: status, eq: active }                # scalar equals
 *         action: { type: crud, operation: update, table: subscriptions }
 *
 * Contract this spec locks (driven by a plain subscriptions / connections directory: any Sovrium
 * app config can use it):
 *  1. `visibleWhen.in`  — the action renders only on rows whose field value is in
 *     the listed set; it is ABSENT on every other row.
 *  2. `visibleWhen.eq`  — the action renders only on rows whose field value equals
 *     the operand; ABSENT otherwise.
 *  3. `visibleWhen.neq` — the action renders only on rows whose field value does
 *     NOT equal the operand; ABSENT on rows that do.
 *  4. Two complementary actions on the SAME column resolve independently per row
 *     (the connect/disconnect pattern): each row shows exactly the action whose
 *     predicate matches its value.
 */

// A single app carrying BOTH a subscriptions directory (in/eq/neq predicates) and
// a connections directory (the complementary connect/disconnect pair). One app +
// one boot lets the @regression walk every behavior on one reused database without
// a destructive schema swap between boots.
const visibleWhenApp = {
  name: 'data-table-visiblewhen-app',
  tables: [
    {
      name: 'subscriptions',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'plan', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'connections',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'subscriptions',
      name: 'subscriptions',
      path: '/subscriptions',
      meta: { lang: 'fr-FR', title: 'Abonnements', description: 'Subscriptions directory' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'subscriptions' },
          columns: [
            { field: 'name', label: 'Compte' },
            { field: 'plan', label: 'Forfait' },
            { field: 'status', label: 'Statut' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Renouveler',
                  // Multi-value set membership: only renewable subscriptions.
                  visibleWhen: { field: 'status', in: ['expiring', 'expired'] },
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'subscriptions',
                    data: { status: 'active' },
                  },
                },
                {
                  label: 'Annuler',
                  // Scalar equals: only an active subscription can be cancelled.
                  visibleWhen: { field: 'status', eq: 'active' },
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'subscriptions',
                    data: { status: 'cancelled' },
                  },
                },
                {
                  label: 'Archiver',
                  // Negated scalar: archive any subscription that is NOT active.
                  visibleWhen: { field: 'status', neq: 'active' },
                  action: { type: 'crud', operation: 'delete', table: 'subscriptions' },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'connections',
      name: 'connections',
      path: '/connections',
      meta: { lang: 'fr-FR', title: 'Connexions', description: 'Connections directory' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'connections' },
          columns: [
            { field: 'name', label: 'Service' },
            { field: 'status', label: 'État' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Connecter',
                  visibleWhen: { field: 'status', eq: 'disconnected' },
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'connections',
                    data: { status: 'connected' },
                  },
                },
                {
                  label: 'Déconnecter',
                  visibleWhen: { field: 'status', eq: 'connected' },
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'connections',
                    data: { status: 'disconnected' },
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

const SUBSCRIPTION_ROWS = [
  "INSERT INTO subscriptions (name, plan, status) VALUES ('Acme', 'pro', 'active')",
  "INSERT INTO subscriptions (name, plan, status) VALUES ('Globex', 'free', 'expired')",
  "INSERT INTO subscriptions (name, plan, status) VALUES ('Initech', 'enterprise', 'expiring')",
]

const CONNECTION_ROWS = [
  "INSERT INTO connections (name, status) VALUES ('Google Drive', 'connected')",
  "INSERT INTO connections (name, status) VALUES ('Slack', 'disconnected')",
]

// A call-back list for the presence flags (`-005`): "Appeler" only where a phone
// exists, "Ajouter un numéro" only where it does not. The phone column is text,
// so "no value" arrives as NULL (never set) or '' (cleared), and both are empty.
const presenceApp = {
  name: 'data-table-visiblewhen-presence-app',
  tables: [
    {
      name: 'leads',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'phone', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'leads',
      name: 'leads',
      path: '/leads',
      meta: { lang: 'fr-FR', title: 'Prospects', description: 'Leads to call back' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'leads' },
          columns: [
            { field: 'name', label: 'Prospect' },
            { field: 'phone', label: 'Téléphone' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Appeler',
                  visibleWhen: { field: 'phone', isNotEmpty: true },
                  action: { type: 'navigate', path: '/leads' },
                },
                {
                  label: 'Ajouter un numéro',
                  visibleWhen: { field: 'phone', isEmpty: true },
                  action: { type: 'navigate', path: '/leads' },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const LEAD_ROWS = [
  "INSERT INTO leads (name, phone) VALUES ('Umbrella', '+33639985678')",
  "INSERT INTO leads (name, phone) VALUES ('Hooli', NULL)",
  "INSERT INTO leads (name, phone) VALUES ('Soylent', '')",
]

/** One lead row's action button, found by the lead's name and the button label. */
const leadAction = (page: Page, label: string, lead: string) =>
  page.getByRole('row').filter({ hasText: lead }).getByRole('button', { name: label, exact: true })

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-VISIBLE-WHEN: conditional action visibility', () => {
  test(
    'APP-PAGES-DATATABLE-VISIBLEWHEN-001: visibleWhen.in renders the action only on rows whose field value is in the set',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a subscriptions grid whose "Renouveler" action is gated
      // visibleWhen { field: status, in: [expiring, expired] }, with one active,
      // one expired, and one expiring row.
      await startServerWithSchema(visibleWhenApp)
      await executeQuery(SUBSCRIPTION_ROWS)

      // WHEN: the grid renders
      await page.goto('/subscriptions')
      await expect(page.getByRole('table')).toBeVisible()
      const acmeRow = page.getByRole('row').filter({ hasText: 'Acme' }) // status: active
      const globexRow = page.getByRole('row').filter({ hasText: 'Globex' }) // status: expired
      const initechRow = page.getByRole('row').filter({ hasText: 'Initech' }) // status: expiring

      // THEN: "Renouveler" is present on the expired and expiring rows...
      await expect(globexRow.getByRole('button', { name: 'Renouveler', exact: true })).toBeVisible()
      await expect(
        initechRow.getByRole('button', { name: 'Renouveler', exact: true })
      ).toBeVisible()
      // ...and ABSENT on the active row.
      await expect(acmeRow.getByRole('button', { name: 'Renouveler', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VISIBLEWHEN-002: visibleWhen.eq renders the action only on rows whose field value equals the operand',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the "Annuler" action gated visibleWhen { field: status, eq: active }
      await startServerWithSchema(visibleWhenApp)
      await executeQuery(SUBSCRIPTION_ROWS)

      // WHEN: the grid renders
      await page.goto('/subscriptions')
      await expect(page.getByRole('table')).toBeVisible()
      const acmeRow = page.getByRole('row').filter({ hasText: 'Acme' }) // status: active
      const globexRow = page.getByRole('row').filter({ hasText: 'Globex' }) // status: expired

      // THEN: "Annuler" is present on the active row...
      await expect(acmeRow.getByRole('button', { name: 'Annuler', exact: true })).toBeVisible()
      // ...and ABSENT on the expired row.
      await expect(globexRow.getByRole('button', { name: 'Annuler', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VISIBLEWHEN-003: visibleWhen.neq renders the action only on rows whose field value does NOT equal the operand',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the "Archiver" action gated visibleWhen { field: status, neq: active }
      await startServerWithSchema(visibleWhenApp)
      await executeQuery(SUBSCRIPTION_ROWS)

      // WHEN: the grid renders
      await page.goto('/subscriptions')
      await expect(page.getByRole('table')).toBeVisible()
      const acmeRow = page.getByRole('row').filter({ hasText: 'Acme' }) // status: active
      const globexRow = page.getByRole('row').filter({ hasText: 'Globex' }) // status: expired

      // THEN: "Archiver" is present on the non-active (expired) row...
      await expect(globexRow.getByRole('button', { name: 'Archiver', exact: true })).toBeVisible()
      // ...and ABSENT on the active row.
      await expect(acmeRow.getByRole('button', { name: 'Archiver', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VISIBLEWHEN-004: two complementary actions on one column resolve per row (connect/disconnect)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a connections grid with "Connecter" (eq disconnected) and
      // "Déconnecter" (eq connected) on the SAME action column, one connected row
      // and one disconnected row.
      await startServerWithSchema(visibleWhenApp)
      await executeQuery(CONNECTION_ROWS)

      // WHEN: the grid renders
      await page.goto('/connections')
      await expect(page.getByRole('table')).toBeVisible()
      const connectedRow = page.getByRole('row').filter({ hasText: 'Google Drive' })
      const disconnectedRow = page.getByRole('row').filter({ hasText: 'Slack' })

      // THEN: the connected row shows ONLY "Déconnecter"
      await expect(
        connectedRow.getByRole('button', { name: 'Déconnecter', exact: true })
      ).toBeVisible()
      await expect(
        connectedRow.getByRole('button', { name: 'Connecter', exact: true })
      ).toHaveCount(0)
      // ...and the disconnected row shows ONLY "Connecter"
      await expect(
        disconnectedRow.getByRole('button', { name: 'Connecter', exact: true })
      ).toBeVisible()
      await expect(
        disconnectedRow.getByRole('button', { name: 'Déconnecter', exact: true })
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VISIBLEWHEN-005: visibleWhen isEmpty / isNotEmpty treat a missing value and an empty text alike',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a leads grid whose "Appeler" action is gated
      // visibleWhen { field: phone, isNotEmpty: true } and whose
      // "Ajouter un numéro" action is gated { field: phone, isEmpty: true },
      // with one lead that has a number, one whose phone is NULL and one whose
      // phone is ''
      await startServerWithSchema(presenceApp)
      await executeQuery(LEAD_ROWS)

      // WHEN: the grid renders
      await page.goto('/leads')
      await expect(page.getByRole('table')).toBeVisible()
      const withPhone = page.getByRole('row').filter({ hasText: 'Umbrella' })
      const nullPhone = page.getByRole('row').filter({ hasText: 'Hooli' })
      const blankPhone = page.getByRole('row').filter({ hasText: 'Soylent' })

      // THEN: "Appeler" is on the lead with a number, and on neither empty lead
      await expect(withPhone.getByRole('button', { name: 'Appeler', exact: true })).toBeVisible()
      await expect(nullPhone.getByRole('button', { name: 'Appeler', exact: true })).toHaveCount(0)
      await expect(blankPhone.getByRole('button', { name: 'Appeler', exact: true })).toHaveCount(0)

      // AND: "Ajouter un numéro" is on BOTH empty leads — NULL and '' — and
      // not on the one with a number
      await expect(
        nullPhone.getByRole('button', { name: 'Ajouter un numéro', exact: true })
      ).toBeVisible()
      await expect(
        blankPhone.getByRole('button', { name: 'Ajouter un numéro', exact: true })
      ).toBeVisible()
      await expect(
        withPhone.getByRole('button', { name: 'Ajouter un numéro', exact: true })
      ).toHaveCount(0)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over both directories.
  // Single-dialect (postgres): per-row `visibleWhen` gating is a client-side
  // predicate over the rendered field value, so action visibility is
  // dialect-agnostic.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-VISIBLEWHEN-REGRESSION: in/eq/neq predicates and complementary actions gate per-row action visibility',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      await startServerWithSchema(visibleWhenApp)
      await executeQuery([...SUBSCRIPTION_ROWS, ...CONNECTION_ROWS])

      await page.goto('/subscriptions')
      await expect(page.getByRole('table')).toBeVisible()
      const acmeRow = page.getByRole('row').filter({ hasText: 'Acme' }) // active
      const globexRow = page.getByRole('row').filter({ hasText: 'Globex' }) // expired
      const initechRow = page.getByRole('row').filter({ hasText: 'Initech' }) // expiring

      await test.step('APP-PAGES-DATATABLE-VISIBLEWHEN-001: in() gates the action to matching rows', async () => {
        await expect(
          globexRow.getByRole('button', { name: 'Renouveler', exact: true })
        ).toBeVisible()
        await expect(
          initechRow.getByRole('button', { name: 'Renouveler', exact: true })
        ).toBeVisible()
        await expect(acmeRow.getByRole('button', { name: 'Renouveler', exact: true })).toHaveCount(
          0
        )
      })

      await test.step('APP-PAGES-DATATABLE-VISIBLEWHEN-002: eq() gates the action to the equal row', async () => {
        await expect(acmeRow.getByRole('button', { name: 'Annuler', exact: true })).toBeVisible()
        await expect(globexRow.getByRole('button', { name: 'Annuler', exact: true })).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-VISIBLEWHEN-003: neq() gates the action to the non-equal rows', async () => {
        await expect(globexRow.getByRole('button', { name: 'Archiver', exact: true })).toBeVisible()
        await expect(acmeRow.getByRole('button', { name: 'Archiver', exact: true })).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-VISIBLEWHEN-004: complementary actions resolve per row', async () => {
        await page.goto('/connections')
        await expect(page.getByRole('table')).toBeVisible()
        const connectedRow = page.getByRole('row').filter({ hasText: 'Google Drive' })
        const disconnectedRow = page.getByRole('row').filter({ hasText: 'Slack' })
        await expect(
          connectedRow.getByRole('button', { name: 'Déconnecter', exact: true })
        ).toBeVisible()
        await expect(
          connectedRow.getByRole('button', { name: 'Connecter', exact: true })
        ).toHaveCount(0)
        await expect(
          disconnectedRow.getByRole('button', { name: 'Connecter', exact: true })
        ).toBeVisible()
        await expect(
          disconnectedRow.getByRole('button', { name: 'Déconnecter', exact: true })
        ).toHaveCount(0)
      })

      {
        await test.step('APP-PAGES-DATATABLE-VISIBLEWHEN-REGRESSION-2: presence flags gate per-row actions whether the empty value is missing or blank', async () => {
          await startServerWithSchema(presenceApp, { freshDatabase: true })
          await executeQuery(LEAD_ROWS)
          await page.goto('/leads')
          await expect(page.getByRole('table')).toBeVisible()
        })

        await test.step('APP-PAGES-DATATABLE-VISIBLEWHEN-005: isEmpty / isNotEmpty treat NULL and blank alike', async () => {
          await expect(leadAction(page, 'Appeler', 'Umbrella')).toBeVisible()
          await expect(leadAction(page, 'Appeler', 'Hooli')).toHaveCount(0)
          await expect(leadAction(page, 'Appeler', 'Soylent')).toHaveCount(0)
          await expect(leadAction(page, 'Ajouter un numéro', 'Hooli')).toBeVisible()
          await expect(leadAction(page, 'Ajouter un numéro', 'Soylent')).toBeVisible()
          await expect(leadAction(page, 'Ajouter un numéro', 'Umbrella')).toHaveCount(0)
        })
      }

      {
        // Each step boots its own client portal, on a fresh database.
        const portal = {
          page,
          executeQuery,
          createAuthenticatedMember,
          startServerWithSchema: ((schema, options) =>
            startServerWithSchema(schema, {
              ...options,
              freshDatabase: true,
            })) as typeof startServerWithSchema,
        }

        await test.step('APP-PAGES-DATATABLE-DISABLEDWHEN-001: a disabled row action is inert and says why', async () => {
          await expectDisabledRowActionInert(portal)
        })

        await test.step('APP-PAGES-DATATABLE-DISABLEDWHEN-002: a press naming a disabled row is refused with 409', async () => {
          await expectDisabledRowPressRefused(portal)
        })

        await test.step('APP-PAGES-DATATABLE-DISABLEDWHEN-003: an unreadable or unknown row, or a foreign control, answers as unknown', async () => {
          await expectUnjudgeablePressUnknown(portal)
        })

        await test.step('APP-PAGES-DATATABLE-DISABLEDWHEN-004: a press naming a row the action is hidden on answers as unknown', async () => {
          await expectHiddenRowPressUnknown(portal)
        })

        await test.step('APP-PAGES-DATATABLE-DISABLEDWHEN-005: a condition on an unreadable column disables it without its value', async () => {
          await expectDisabledOnUnreadableColumn(portal)
        })

        await test.step('APP-PAGES-DATATABLE-DISABLEDWHEN-006: on a scope table, an ungranted row answers as unknown', async () => {
          await expectUngrantedScopedPressUnknown({
            ...portal,
            createAuthenticatedAdmin,
            signIn,
          })
        })

        await test.step('APP-PAGES-DATATABLE-DISABLEDWHEN-007: a press naming no record runs only through a plain control the presser may open', async () => {
          await expectUnjudgedPressRefusedWhenOnlyJudgedControlsLead({
            ...portal,
            createAuthenticatedAdmin,
          })
        })

        await test.step('APP-PAGES-DATATABLE-DISABLEDWHEN-008: in a row actions menu, a disabled action is a disabled item that says why', async () => {
          await expectDisabledMenuItemInert(portal)
        })

        await test.step('APP-PAGES-DATATABLE-156: a row delete a lock rule refuses is inert and says why', async () => {
          await expectLockedDeleteInert(portal)
        })
      }
    }
  )
})

// ── Row actions in a menu ─────────────────────────────────────────────────
//
// With `rowActions.display: menu`, the actions of a row fold into one menu button. The menu is read
// through ARIA (`button` with `aria-haspopup`, `menu`, `menuitem`), so the criteria hold whatever
// classes draw it.

/** The subscriptions directory with its row actions folded into a menu. */
const rowActionsMenuApp = {
  name: 'data-table-row-actions-menu-app',
  tables: [
    {
      name: 'subscriptions',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      id: 'subscriptions',
      name: 'subscriptions',
      path: '/subscriptions',
      meta: { lang: 'en-US', title: 'Subscriptions', description: 'Subscriptions directory' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'subscriptions' },
          rowActions: { display: 'menu' },
          columns: [
            { field: 'name', label: 'Account' },
            { field: 'status', label: 'Status' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Renew',
                  visibleWhen: { field: 'status', in: ['expiring', 'expired'] },
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'subscriptions',
                    data: { status: 'active' },
                  },
                },
                {
                  label: 'Cancel',
                  visibleWhen: { field: 'status', eq: 'active' },
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'subscriptions',
                    data: { status: 'cancelled' },
                  },
                },
              ],
            },
          ],
        } as unknown,
      ],
    },
  ],
}

const MENU_ROWS = [
  "INSERT INTO subscriptions (name, status) VALUES ('Acme', 'active')",
  "INSERT INTO subscriptions (name, status) VALUES ('Globex', 'expired')",
]

/** One row's actions menu button, named after its column and its row ("Actions for Acme"). */
const rowMenuButton = (page: Page, account: string) =>
  page
    .getByRole('row')
    .filter({ hasText: account })
    .getByRole('button', { name: `Actions for ${account}`, exact: true })

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-VISIBLE-WHEN: row actions in a menu', () => {
  test.fixme(
    'APP-PAGES-DATATABLE-114: rowActions display menu folds the actions of a row into one menu button listing them as menu items',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A subscriptions grid whose row actions are drawn as a menu
      await startServerWithSchema(rowActionsMenuApp)
      await executeQuery(MENU_ROWS)

      // WHEN: The grid renders
      await page.goto('/subscriptions')
      await expect(page.getByRole('table')).toBeVisible()
      const acmeRow = page.getByRole('row').filter({ hasText: 'Acme' })

      // THEN: The row carries one menu button and none of the inline buttons
      await expect(rowMenuButton(page, 'Acme')).toHaveAttribute('aria-haspopup', 'menu')
      await expect(acmeRow.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0)

      // WHEN: The manager opens it
      await rowMenuButton(page, 'Acme').click()

      // THEN: The action is offered as a menu item
      await expect(page.getByRole('menu').getByRole('menuitem', { name: 'Cancel' })).toBeVisible()
    }
  )

  test.fixme(
    'APP-PAGES-DATATABLE-115: choosing an action from the menu of a row runs it on that row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The grid with the active Acme subscription
      await startServerWithSchema(rowActionsMenuApp)
      await executeQuery(MENU_ROWS)
      await page.goto('/subscriptions')

      // WHEN: The manager cancels Acme from its menu
      await rowMenuButton(page, 'Acme').click()
      await page.getByRole('menu').getByRole('menuitem', { name: 'Cancel' }).click()

      // THEN: Acme is cancelled, and Globex — the other row — is untouched
      await expect
        .poll(async () => {
          const result = await executeQuery("SELECT status FROM subscriptions WHERE name = 'Acme'")
          return result.rows[0]?.status
        })
        .toBe('cancelled')
      const globex = await executeQuery("SELECT status FROM subscriptions WHERE name = 'Globex'")
      expect(globex.rows[0]?.status).toBe('expired')
    }
  )

  test.fixme(
    'APP-PAGES-DATATABLE-116: in menu display the menu of a row lists only the actions whose visibleWhen matches that row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: An active and an expired subscription
      await startServerWithSchema(rowActionsMenuApp)
      await executeQuery(MENU_ROWS)
      await page.goto('/subscriptions')

      // WHEN: The manager opens the expired row's menu
      await rowMenuButton(page, 'Globex').click()
      const menu = page.getByRole('menu')

      // THEN: It offers Renew and not Cancel
      await expect(menu.getByRole('menuitem')).toHaveText(['Renew'])
      await page.keyboard.press('Escape')

      // WHEN: The manager opens the active row's menu
      await rowMenuButton(page, 'Acme').click()

      // THEN: It offers Cancel and not Renew
      await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['Cancel'])
    }
  )

  // REGRESSION-SPLIT: red-rollup APP-PAGES-DATATABLE-114, APP-PAGES-DATATABLE-115, APP-PAGES-DATATABLE-116 — row actions in a menu; folds into APP-PAGES-DATATABLE-VISIBLEWHEN-REGRESSION once their criteria are green
  test.fixme(
    'APP-PAGES-DATATABLE-ROW-ACTIONS-MENU-REGRESSION: an account manager renews and cancels subscriptions from the actions menu of each row',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await test.step('Setup: an active and an expired subscription, actions in a menu', async () => {
        await startServerWithSchema(rowActionsMenuApp)
        await executeQuery(MENU_ROWS)
        await page.goto('/subscriptions')
      })

      await test.step('APP-PAGES-DATATABLE-114: one menu button per row, no inline buttons', async () => {
        await expect(rowMenuButton(page, 'Acme')).toHaveAttribute('aria-haspopup', 'menu')
        await expect(
          page.getByRole('row').filter({ hasText: 'Acme' }).getByRole('button', {
            name: 'Cancel',
            exact: true,
          })
        ).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-116: each menu lists only the actions its row matches', async () => {
        await rowMenuButton(page, 'Globex').click()
        await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['Renew'])
      })

      await test.step('APP-PAGES-DATATABLE-115: a menu item runs on its row', async () => {
        await page.getByRole('menu').getByRole('menuitem', { name: 'Renew' }).click()
        await expect
          .poll(async () => {
            const result = await executeQuery(
              "SELECT status FROM subscriptions WHERE name = 'Globex'"
            )
            return result.rows[0]?.status
          })
          .toBe('active')
      })
    }
  )
})

// ───────────────────────────────────────────────────────────────────────────
// SUB-STORY: row actions disabled on some rows (APP-PAGES-DATATABLE-DISABLEDWHEN-001..008)
//
// A client portal where a call costs one credit: "Request a call" stays on
// every active project, but on a project with no credit left it is disabled
// with a reason. The verdict is the server's, decided on the whole row (the
// balance is admin-only in -005); the grid draws it from the record's
// `_disabled` list. A press posts its record reference beside the unchanged
// `inputData`, and the form-action road refuses a disabled press with 409.
// ───────────────────────────────────────────────────────────────────────────

const CALL_REASON = 'This project has no credit left.'

/** The projects grid; `creditsReadableBy` narrows who may read the balance. */
const callPortalApp = (
  options: {
    readonly creditsReadableBy?: readonly string[]
    /** `menu` folds the row's actions into one `…` menu (APP-PAGES-DATATABLE-DISABLEDWHEN-008). */
    readonly rowActionsDisplay?: 'menu'
  } = {}
) =>
  ({
    name: 'client-portal-calls',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      { name: 'call_requests', fields: [{ name: 'project', type: 'single-line-text' }] },
      {
        name: 'projects',
        permissions: {
          read: 'authenticated',
          ...(options.creditsReadableBy === undefined
            ? {}
            : { fields: [{ field: 'credit_balance', read: [...options.creditsReadableBy] }] }),
        },
        rowLevelPermissions: {
          read: { when: { field: 'shared_with_client', operator: 'eq', value: true } },
        },
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'credit_balance', type: 'integer' },
          { name: 'status', type: 'single-line-text' },
          { name: 'shared_with_client', type: 'checkbox' },
        ],
      },
    ],
    automations: [
      {
        name: 'request-call',
        trigger: { type: 'manual', requiredRole: 'member' },
        actions: [
          {
            name: 'log',
            type: 'record',
            operator: 'create',
            props: { table: 'call_requests', data: { project: '{{trigger.data.input.project}}' } },
          },
        ],
      },
    ],
    pages: [
      {
        id: 'projects',
        name: 'projects',
        path: '/projects',
        meta: { lang: 'en-GB', title: 'Projects', description: 'Client projects' },
        components: [
          {
            type: 'table',
            dataSource: { table: 'projects' },
            ...(options.rowActionsDisplay === undefined
              ? {}
              : { rowActions: { display: options.rowActionsDisplay } }),
            columns: [
              { field: 'name', label: 'Project' },
              { field: 'status', label: 'Status' },
              {
                type: 'actions',
                label: 'Actions',
                actions: [
                  {
                    label: 'Request a call',
                    visibleWhen: { field: 'status', eq: 'active' },
                    disabledWhen: { field: 'credit_balance', lt: 1 },
                    disabledReason: CALL_REASON,
                    action: {
                      type: 'automation',
                      name: 'request-call',
                      inputData: { project: '$record.name' },
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  }) as const

/**
 * Atelier Durand has credit; Maison Leroy has none; Studio Brun is archived;
 * Internal R&D is not shared with the client, so a member cannot read it.
 */
const CALL_PROJECT_ROWS = [
  "INSERT INTO projects (id, name, credit_balance, status, shared_with_client) VALUES (1, 'Atelier Durand', 5, 'active', true)",
  "INSERT INTO projects (id, name, credit_balance, status, shared_with_client) VALUES (2, 'Maison Leroy', 0, 'active', true)",
  "INSERT INTO projects (id, name, credit_balance, status, shared_with_client) VALUES (3, 'Studio Brun', 0, 'archived', true)",
  "INSERT INTO projects (id, name, credit_balance, status, shared_with_client) VALUES (4, 'Internal R&D', 0, 'active', false)",
]

/** The "Request a call" action on one project's row. */
const callAction = (page: Page, project: string) =>
  page
    .getByRole('row')
    .filter({ hasText: project })
    .getByRole('button', { name: 'Request a call', exact: true })

const callRequestCount = async (executeQuery: ExecuteQueryFn) =>
  Number((await executeQuery('SELECT COUNT(*) AS count FROM call_requests')).count)

/** A press of `request-call` as the grid sends it, for `recordId` and the action `control`. */
const pressCall = (
  page: Page,
  project: string,
  press: { readonly recordId: string; readonly control: string }
) =>
  page.request.post('/api/automations/request-call/form-action', {
    data: { inputData: { project }, press: { table: 'projects', ...press } },
  })

type DisabledRowFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
> & { readonly page: Page }

/** APP-PAGES-DATATABLE-DISABLEDWHEN-001, shared by the @spec and the regression. */
const expectDisabledRowActionInert = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  DisabledRowFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: a member on the projects grid, one project with no credit left
  await startServerWithSchema(callPortalApp())
  await executeQuery(CALL_PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  await page.goto('/projects')
  const disabled = callAction(page, 'Maison Leroy')
  const enabled = callAction(page, 'Atelier Durand')

  // THEN: the empty project's action is drawn, aria-disabled, never natively disabled
  await expect(disabled).toBeVisible()
  await expect(disabled).toHaveAttribute('aria-disabled', 'true')
  await expect(disabled).not.toHaveAttribute('disabled', /.*/)
  await expect(disabled).toHaveAccessibleDescription(CALL_REASON)

  // AND: its reason shows on hover, and again when it takes the keyboard focus
  await disabled.hover()
  await expect(page.getByRole('tooltip')).toHaveText(CALL_REASON)
  await page.mouse.move(0, 0)
  await disabled.focus()
  await expect(disabled).toBeFocused()
  await expect(page.getByRole('tooltip')).toHaveText(CALL_REASON)

  // WHEN: the member presses it, then presses the funded project's action (the control)
  const presses: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/request-call/form-action')) {
      presses.push(request.postData() ?? '')
    }
  })
  // (a dispatched click: Playwright never clicks an aria-disabled control; the press must still do nothing)
  await disabled.dispatchEvent('click')
  await disabled.press('Enter')
  await expect(enabled).not.toHaveAttribute('aria-disabled', 'true')
  await enabled.click()

  // THEN: one call was requested, for the funded project, and the empty one sent nothing
  await expect.poll(() => callRequestCount(executeQuery)).toBe(1)
  expect(presses).toHaveLength(1)
  expect(presses[0]).toContain('Atelier Durand')
}

/**
 * APP-PAGES-DATATABLE-DISABLEDWHEN-008 With
 * `rowActions.display: menu` the same action is an item of the row's `…` menu,
 * and the row's verdict must hold there too: a disabled item, its reason
 * written with it, that chooses nothing.
 */
const expectDisabledMenuItemInert = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  DisabledRowFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: a member on the projects grid drawn with a row actions menu
  await startServerWithSchema(callPortalApp({ rowActionsDisplay: 'menu' }))
  await executeQuery(CALL_PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  const presses: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/request-call/form-action')) {
      presses.push(request.postData() ?? '')
    }
  })
  await page.goto('/projects')

  // WHEN: she opens the menu of the project with no credit left
  await page.getByRole('button', { name: 'Actions for Maison Leroy', exact: true }).click()
  const disabled = page.getByRole('menu').getByRole('menuitem', { name: /^Request a call/ })

  // THEN: its "Request a call" item is drawn, disabled, with its reason written with it
  await expect(disabled).toBeVisible()
  await expect(disabled).toHaveAttribute('aria-disabled', 'true')
  await expect(disabled).toContainText(CALL_REASON)

  // WHEN: she chooses it anyway, by pointer and by Enter
  // (a dispatched click: Playwright never clicks an aria-disabled control; the choice must still do nothing)
  await disabled.dispatchEvent('click')
  await disabled.press('Enter')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)

  // AND (control): she opens the funded project's menu, whose item is usable, and chooses it
  await page.getByRole('button', { name: 'Actions for Atelier Durand', exact: true }).click()
  const enabled = page
    .getByRole('menu')
    .getByRole('menuitem', { name: 'Request a call', exact: true })
  await expect(enabled).not.toHaveAttribute('aria-disabled', 'true')
  await expect(enabled).not.toContainText(CALL_REASON)
  await enabled.click()

  // THEN: one call was requested, for the funded project, and the empty one sent nothing
  await expect.poll(() => callRequestCount(executeQuery)).toBe(1)
  expect(presses).toHaveLength(1)
  expect(presses[0]).toContain('Atelier Durand')
}

/** APP-PAGES-DATATABLE-DISABLEDWHEN-002, shared by the @spec and the regression. */
const expectDisabledRowPressRefused = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  DisabledRowFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: the grid as a member sees it, and the id the page gives the action
  await startServerWithSchema(callPortalApp())
  await executeQuery(CALL_PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  await page.goto('/projects')
  await expect(callAction(page, 'Atelier Durand')).toHaveAttribute('data-control-id', /.+/)
  const control = await callAction(page, 'Atelier Durand').getAttribute('data-control-id')

  // WHEN: a crafted press names the empty project
  const refused = await pressCall(page, 'Maison Leroy', { recordId: '2', control: control! })

  // THEN: it is refused with 409, the reason as its message, and no call is logged
  expect(refused.status()).toBe(409)
  expect(await refused.json()).toEqual({
    success: false,
    code: 'ACTION_DISABLED',
    message: CALL_REASON,
  })
  expect(await callRequestCount(executeQuery)).toBe(0)

  // AND (control): the same press naming the funded project runs, its inputData unchanged
  const accepted = await pressCall(page, 'Atelier Durand', { recordId: '1', control: control! })
  expect(accepted.status()).toBe(200)
  const logged = await executeQuery('SELECT project FROM call_requests')
  expect(logged.rows).toEqual([{ project: 'Atelier Durand' }])
}

/** APP-PAGES-DATATABLE-DISABLEDWHEN-003, shared by the @spec and the regression. */
const expectUnjudgeablePressUnknown = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  DisabledRowFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: a member, the action's id, and the answer an unknown automation gets
  await startServerWithSchema(callPortalApp())
  await executeQuery(CALL_PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  await page.goto('/projects')
  const control = await callAction(page, 'Atelier Durand').getAttribute('data-control-id')
  const unknown = await page.request.post('/api/automations/no-such-automation/form-action', {
    data: { inputData: {} },
  })
  expect(unknown.status()).toBe(404)
  const unknownBody = await unknown.json()

  // WHEN: presses name the project she may not read, a project that does not exist,
  // and a control id the page never gave this action
  const unreadable = await pressCall(page, 'Internal R&D', { recordId: '4', control: control! })
  const missing = await pressCall(page, 'Ghost', { recordId: '999', control: control! })
  const forged = await pressCall(page, 'Atelier Durand', {
    recordId: '1',
    control: 'field:no_such_control',
  })

  // THEN: each is answered exactly as the unknown automation was, and nothing ran
  for (const answer of [unreadable, missing, forged]) {
    expect(answer.status()).toBe(404)
    expect(await answer.json()).toEqual(unknownBody)
  }
  expect(await callRequestCount(executeQuery)).toBe(0)
}

/** APP-PAGES-DATATABLE-DISABLEDWHEN-004, shared by the @spec and the regression. */
const expectHiddenRowPressUnknown = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  DisabledRowFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: an archived project, where the action is not drawn (and would also be disabled)
  await startServerWithSchema(callPortalApp())
  await executeQuery(CALL_PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  await page.goto('/projects')
  await expect(callAction(page, 'Studio Brun')).toHaveCount(0)
  const control = await callAction(page, 'Atelier Durand').getAttribute('data-control-id')
  const unknown = await page.request.post('/api/automations/no-such-automation/form-action', {
    data: { inputData: {} },
  })

  // WHEN: a crafted press names the archived project
  const hidden = await pressCall(page, 'Studio Brun', { recordId: '3', control: control! })

  // THEN: the hidden action answers as an absent one — 404, never the 409 of a disabled one
  expect(hidden.status()).toBe(404)
  expect(await hidden.json()).toEqual(await unknown.json())
  expect(await callRequestCount(executeQuery)).toBe(0)
}

/** APP-PAGES-DATATABLE-DISABLEDWHEN-005, shared by the @spec and the regression. */
const expectDisabledOnUnreadableColumn = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  DisabledRowFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: balances only admins may read, and a member on the grid
  await startServerWithSchema(callPortalApp({ creditsReadableBy: ['admin'] }))
  await executeQuery(CALL_PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  const recordReads: Response[] = []
  page.on('response', (response) => {
    if (response.url().includes('/api/tables/projects/records')) recordReads.push(response)
  })

  // WHEN: she opens the projects grid
  await page.goto('/projects')

  // THEN: the empty project's action is disabled with its reason, the funded one is not
  await expect(callAction(page, 'Maison Leroy')).toHaveAttribute('aria-disabled', 'true')
  await expect(callAction(page, 'Maison Leroy')).toHaveAccessibleDescription(CALL_REASON)
  await expect(callAction(page, 'Atelier Durand')).not.toHaveAttribute('aria-disabled', 'true')

  // AND: the record read names the disabled action and never carries the balance
  const control = await callAction(page, 'Maison Leroy').getAttribute('data-control-id')
  const listed = await page.request.get('/api/tables/projects/records')
  const records = (
    (await listed.json()) as {
      readonly records: readonly {
        readonly fields: Readonly<Record<string, unknown>>
        readonly _disabled?: readonly string[]
      }[]
    }
  ).records
  const leroy = records.find((record) => record.fields['name'] === 'Maison Leroy')
  expect(leroy?._disabled).toEqual([control])
  expect(leroy?.fields).not.toHaveProperty('credit_balance')
  const reads = await Promise.all(recordReads.map((response) => response.text()))
  for (const body of [await page.content(), ...reads]) {
    expect(body).not.toMatch(/(["']|&quot;)credit_balance\1\s*:\s*-?\d/)
  }

  // AND: her crafted press on it is refused by the server all the same
  const refused = await pressCall(page, 'Maison Leroy', { recordId: '2', control: control! })
  expect(refused.status()).toBe(409)
}

/**
 * The same portal on a table listed in `auth.scopeTables` (`-006`): a member's
 * own role reads no field of a project, so she reads only the projects a grant
 * names, under the `client` role it gives her.
 */
const scopedCallPortalApp = () => {
  const portal = callPortalApp()
  const [callRequests, projects] = portal.tables
  return {
    ...portal,
    auth: { ...portal.auth, roles: [{ name: 'client', level: 15 }], scopeTables: ['projects'] },
    tables: [
      callRequests,
      {
        name: projects.name,
        fields: projects.fields,
        permissions: {
          read: ['admin', 'member'],
          create: ['admin'],
          // Every field is read by an admin and by the grant's role, never by a member as such.
          fields: projects.fields.map(({ name }) => ({ field: name, read: ['admin', 'client'] })),
        },
      },
    ],
  }
}

/** Inès Moreau, a member of the portal, granted one project. */
const MEMBER_INES = {
  email: 'ines@leroy-client.example',
  password: 'InesClient1234!',
  name: 'Inès Moreau',
} as const

type ScopedPressFixtures = Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
> & { readonly page: Page }

/** APP-PAGES-DATATABLE-DISABLEDWHEN-006, shared by the @spec and the regression. */
const expectUngrantedScopedPressUnknown = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
}: ScopedPressFixtures) => {
  // GIVEN: two shared projects, one with no credit left, and Inès granted only the funded one
  await startServerWithSchema(scopedCallPortalApp())
  const ines = await createAuthenticatedMember(MEMBER_INES)
  await createAuthenticatedAdmin({ email: 'margot@portal.example' })
  const ids: Record<string, string> = {}
  for (const [name, credit_balance] of [
    ['Atelier Durand', 5],
    ['Maison Leroy', 0],
  ] as const) {
    const created = await page.request.post('/api/tables/projects/records', {
      data: { fields: { name, credit_balance, status: 'active', shared_with_client: true } },
    })
    expect(created.status(), await created.text()).toBe(201)
    ids[name] = String(((await created.json()) as { readonly id: string | number }).id)
  }
  const grant = await page.request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: ines.user.id,
        table_slug: 'projects',
        record_ids: [ids['Atelier Durand']],
        role: 'client',
      },
    },
  })
  expect(grant.status(), await grant.text()).toBe(201)

  // CONTROL: the admin's crafted press on the empty project is refused as disabled
  await page.goto('/projects')
  await expect(callAction(page, 'Atelier Durand')).toHaveAttribute('data-control-id', /.+/)
  const control = await callAction(page, 'Atelier Durand').getAttribute('data-control-id')
  const adminPress = await pressCall(page, 'Maison Leroy', {
    recordId: ids['Maison Leroy']!,
    control: control!,
  })
  expect(adminPress.status()).toBe(409)

  // WHEN: Inès, who lists only her granted project, sends the same press
  await signIn(MEMBER_INES)
  const listed = await page.request.get('/api/tables/projects/records')
  expect(((await listed.json()) as { readonly records: readonly unknown[] }).records).toHaveLength(
    1
  )
  const unknown = await page.request.post('/api/automations/no-such-automation/form-action', {
    data: { inputData: {} },
  })
  const ungranted = await pressCall(page, 'Maison Leroy', {
    recordId: ids['Maison Leroy']!,
    control: control!,
  })

  // THEN: it is answered exactly as an unknown automation, never the 409, and nothing ran
  expect(ungranted.status()).toBe(404)
  expect(await ungranted.json()).toEqual(await unknown.json())
  expect(await callRequestCount(executeQuery)).toBe(0)

  // AND (control): her press on the project her grant names runs
  const granted = await pressCall(page, 'Atelier Durand', {
    recordId: ids['Atelier Durand']!,
    control: control!,
  })
  expect(granted.status()).toBe(200)
  await expect.poll(() => callRequestCount(executeQuery)).toBe(1)
}

/**
 * The portal (`-007`) with the same automation also started from a plain
 * button, on a support page any member may open, or on one only admins may.
 */
const callPortalWithPlainButtonApp = (supportAccess: 'authenticated' | readonly string[]) => {
  const portal = callPortalApp()
  return {
    ...portal,
    pages: [
      ...portal.pages,
      {
        id: 'support',
        name: 'support',
        path: '/support',
        access: supportAccess,
        meta: { lang: 'en-GB', title: 'Support', description: 'Ask for help' },
        components: [
          {
            type: 'button',
            label: 'Request a call',
            action: {
              type: 'automation',
              name: 'request-call',
              inputData: { project: 'General enquiry' },
            },
          },
        ],
      },
    ],
  }
}

/** A press of `request-call` sent with no record reference, as a hand-written request would. */
const pressCallUnjudged = (page: Page, project: string) =>
  page.request.post('/api/automations/request-call/form-action', {
    data: { inputData: { project } },
  })

/** APP-PAGES-DATATABLE-DISABLEDWHEN-007, shared by the @spec and the regression. */
const expectUnjudgedPressRefusedWhenOnlyJudgedControlsLead = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
  createAuthenticatedAdmin,
}: Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedAdmin'
> & { readonly page: Page }) => {
  // GIVEN: the grid's conditioned row action is the only control that starts request-call
  await startServerWithSchema(callPortalApp(), { freshDatabase: true })
  await executeQuery(CALL_PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  const unknown = await page.request.post('/api/automations/no-such-automation/form-action', {
    data: { inputData: {} },
  })

  // WHEN: a press of it names no record
  const unjudged = await pressCallUnjudged(page, 'Maison Leroy')

  // THEN: it is answered exactly as an unknown automation, and nothing ran
  expect(unjudged.status()).toBe(404)
  expect(await unjudged.json()).toEqual(await unknown.json())
  expect(await callRequestCount(executeQuery)).toBe(0)

  // GIVEN (control): a plain button on a support page members may open also starts it
  await startServerWithSchema(callPortalWithPlainButtonApp('authenticated'), {
    freshDatabase: true,
  })
  await executeQuery(CALL_PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })

  // WHEN: the same press names no record
  const viaPlainButton = await pressCallUnjudged(page, 'General enquiry')

  // THEN: it runs, as the plain button's own press does
  expect(viaPlainButton.status()).toBe(200)
  await expect.poll(() => callRequestCount(executeQuery)).toBe(1)

  // GIVEN: the plain button sits on a support page only admins may open
  await startServerWithSchema(callPortalWithPlainButtonApp(['admin']), { freshDatabase: true })
  await executeQuery(CALL_PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })

  // WHEN: the member sends the press with no record
  const memberUnjudged = await pressCallUnjudged(page, 'Maison Leroy')

  // THEN: no plain button is hers to press, so it answers as unknown and nothing ran
  expect(memberUnjudged.status()).toBe(404)
  expect(await callRequestCount(executeQuery)).toBe(0)

  // AND (control): the admin, who may open the support page, sends it and it runs
  await createAuthenticatedAdmin({ email: 'margot@portal.example' })
  const adminUnjudged = await pressCallUnjudged(page, 'General enquiry')
  expect(adminUnjudged.status()).toBe(200)
  await expect.poll(() => callRequestCount(executeQuery)).toBe(1)
}

// ───────────────────────────────────────────────────────────────────────────
// A row delete a lock rule refuses (APP-PAGES-DATATABLE-156)
//
// Here the verdict comes from the table's business rules rather than from a
// `disabledWhen`: a paid invoice is kept for the accounts by a lock blocking
// `delete`, and the grid reads it from the record's `_locks.delete`. The row's
// Delete is drawn as a disabled row action is (aria-disabled, focusable, the
// rule's message as its tooltip and accessible description) and deletes nothing.
// ───────────────────────────────────────────────────────────────────────────

const KEPT_INVOICE_MESSAGE = 'A paid invoice is kept for the accounts; it cannot be deleted.'

const keptInvoicesApp = {
  name: 'atelier-invoices-grid',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'invoices',
      permissions: {
        read: 'authenticated',
        update: 'authenticated',
        delete: 'authenticated',
      },
      fields: [
        { name: 'number', type: 'single-line-text' },
        { name: 'status', type: 'single-select', options: ['draft', 'paid'] },
      ],
      rules: [
        {
          name: 'invoice-kept-once-paid',
          kind: 'lock',
          when: { field: 'status', operator: 'eq', value: 'paid' },
          blocks: ['delete'],
          message: KEPT_INVOICE_MESSAGE,
        },
      ],
    },
  ],
  pages: [
    {
      id: 'invoices',
      name: 'invoices',
      path: '/invoices',
      meta: { lang: 'en-GB', title: 'Invoices', description: 'The studio invoices' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'invoices' },
          columns: [
            { field: 'number', label: 'Invoice' },
            { field: 'status', label: 'Status' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Delete',
                  variant: 'destructive',
                  action: { type: 'crud', operation: 'delete', table: 'invoices' },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const KEPT_INVOICE_ROWS = [
  "INSERT INTO invoices (id, number, status) VALUES (1, 'F-2026-0101', 'draft')",
  "INSERT INTO invoices (id, number, status) VALUES (2, 'F-2026-0102', 'paid')",
]

/** The Delete action on one invoice's row. */
const deleteAction = (page: Page, invoice: string) =>
  page
    .getByRole('row')
    .filter({ hasText: invoice })
    .getByRole('button', { name: 'Delete', exact: true })

/** The invoices still live (a record delete is soft). */
const invoiceIds = async (executeQuery: ExecuteQueryFn): Promise<readonly number[]> =>
  (
    (await executeQuery('SELECT id FROM invoices WHERE deleted_at IS NULL ORDER BY id'))
      .rows as ReadonlyArray<{
      readonly id: unknown
    }>
  ).map((row) => Number(row.id))

/** APP-PAGES-DATATABLE-156, shared by the @spec and the regression. */
const expectLockedDeleteInert = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<ServerFixtures, 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'> & {
  readonly page: Page
}) => {
  // GIVEN: a member on the invoices grid, a draft invoice and a paid one a
  // lock rule keeps from being deleted
  await startServerWithSchema(keptInvoicesApp)
  await executeQuery(KEPT_INVOICE_ROWS)
  await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
  const deletes: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'DELETE' && request.url().includes('/api/tables/invoices/records'))
      deletes.push(request.url())
  })
  await page.goto('/invoices')
  const kept = deleteAction(page, 'F-2026-0102')
  const free = deleteAction(page, 'F-2026-0101')

  // THEN: the paid invoice's Delete is drawn, aria-disabled, never natively disabled,
  // and described by the rule's message
  await expect(kept).toBeVisible()
  await expect(kept).toHaveAttribute('aria-disabled', 'true')
  await expect(kept).not.toHaveAttribute('disabled', /.*/)
  await expect(kept).toHaveAccessibleDescription(KEPT_INVOICE_MESSAGE)

  // AND: the message shows on hover, and again when it takes the keyboard focus
  await kept.hover()
  await expect(page.getByRole('tooltip')).toHaveText(KEPT_INVOICE_MESSAGE)
  await page.mouse.move(0, 0)
  await kept.focus()
  await expect(kept).toBeFocused()
  await expect(page.getByRole('tooltip')).toHaveText(KEPT_INVOICE_MESSAGE)

  // WHEN: the member presses it anyway (a dispatched click: Playwright never
  // clicks an aria-disabled control), then deletes the draft (the control)
  await kept.dispatchEvent('click')
  await kept.press('Enter')
  await expect(free).not.toHaveAttribute('aria-disabled', 'true')
  await free.click()

  // THEN: only the draft was deleted, and the paid invoice was never sent
  await expect.poll(() => invoiceIds(executeQuery)).toEqual([2])
  expect(deletes).toHaveLength(1)
  expect(deletes[0]).toMatch(/\/records\/1(\b|$|\?)/)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-VISIBLE-WHEN: row actions disabled on some rows', () => {
  test(
    'APP-PAGES-DATATABLE-DISABLEDWHEN-001: a row action whose disabledWhen holds is drawn aria-disabled and focusable with its reason on hover and focus, and pressing it sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a member on the projects grid, one project with no credit left
      // WHEN: she hovers, focuses and presses its row action, then the funded one's
      // THEN: the empty project's action is inert and says why; only the funded call is sent
      await expectDisabledRowActionInert({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-PAGES-DATATABLE-DISABLEDWHEN-002: a press sent with the record reference of a disabled row is refused with 409 and the reason, while the same press on an enabled row runs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the grid's row action id, read off the page
      // WHEN: a press names the empty project, then the funded one
      // THEN: the first is refused with 409 and the reason, the second runs
      await expectDisabledRowPressRefused({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-PAGES-DATATABLE-DISABLEDWHEN-003: a record reference naming a row the caller cannot read, an unknown row, or a control that does not run this automation is answered as an unknown automation is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a member, the action id, and the answer an unknown automation gets
      // WHEN: presses name an unreadable row, a missing row and a foreign control
      // THEN: each answers as the unknown automation, and nothing runs
      await expectUnjudgeablePressUnknown({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-PAGES-DATATABLE-DISABLEDWHEN-004: a press naming a row where the action visibleWhen does not hold is answered as an unknown automation is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an archived project, where the row action is hidden
      // WHEN: a press names that project
      // THEN: it answers as the unknown automation, never 409
      await expectHiddenRowPressUnknown({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-PAGES-DATATABLE-DISABLEDWHEN-005: a disabledWhen on a field the reader may not read still disables the row action, and the grid receives only the verdict',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: balances only admins may read, and a member on the grid
      // WHEN: she opens the grid and presses the empty project's action by hand
      // THEN: the action is disabled, the read carries only its id, and the press is refused
      await expectDisabledOnUnreadableColumn({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-PAGES-DATATABLE-DISABLEDWHEN-006: on a scope table, a press naming a row no grant gives the presser is answered as an unknown automation is, never with the 409 of a disabled action',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a scope table, a member granted only the funded project
      // WHEN: she presses the empty project no grant gives her
      // THEN: it answers as the unknown automation, never 409, and her granted press runs
      await expectUngrantedScopedPressUnknown({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
    }
  )

  test(
    'APP-PAGES-DATATABLE-DISABLEDWHEN-007: a press naming no record is answered as an unknown automation is when every control that starts it on the pages the presser may open is judged on its record, and runs when one of them is a plain control',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: an automation started only by a judged row action, then also by a plain button
      // WHEN: a press names no record
      // THEN: it answers as unknown unless a plain button the presser may open starts it
      await expectUnjudgedPressRefusedWhenOnlyJudgedControlsLead({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
      })
    }
  )

  test(
    'APP-PAGES-DATATABLE-DISABLEDWHEN-008: in a row actions menu, an action whose disabledWhen holds for the row is a disabled item with its reason written with it, and choosing it sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the projects grid with its actions in a menu, one project with no credit left
      // WHEN: a member opens that row's menu and chooses the action
      // THEN: the item is disabled with its reason, and only the funded project's call is requested
      await expectDisabledMenuItemInert({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-PAGES-DATATABLE-156: a row delete action on a record a lock rule keeps from being deleted is drawn aria-disabled with the rule message as its tooltip, and pressing it deletes nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a draft invoice and a paid one a lock rule keeps from being deleted
      // WHEN: a member presses the paid invoice's Delete anyway, then the draft's
      // THEN: the paid one's Delete is aria-disabled with the rule's message, and only the draft is deleted
      await expectLockedDeleteInert({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )
})
