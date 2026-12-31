/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for alternating a page BODY on what the host app declares.
 *
 * Source: src/domain/models/app/pages/components/visibility.ts — `declares`, `unlessDeclares`
 * Source: src/domain/models/app/pages/requires.ts — `PAGE_CAPABILITIES`
 *
 * `page.requires` is all-or-nothing: an unmet page is not registered and 404s.
 * That is right for a page that would be MEANINGLESS — an API-keys console on an
 * instance with no `auth.apiKeys`. It is wrong for a page that must still be
 * reachable and say something honest: an Automations directory on an app
 * declaring none is not a 404, it is a page with an empty state. `page.requires`'
 * own docstring names this escape hatch — "a page needing either of two
 * capabilities is two pages, or one page whose components carry their own
 * `visibility`" — and these two keys are it.
 *
 * WHICH ASSERTIONS DISCRIMINATE. `-001` and `-002` are a PAIR over the same page served to two
 * differently-configured apps, and neither is meaningful alone: a page that ignored the gate would
 * render BOTH components on BOTH apps. `-003` is the security-shaped one — SSR exclusion, not a CSS
 * hide — because a body that alternates is not a style.
 *
 * WHY THE CAPABILITY SET IS NOT A SECOND COPY. `PageCapabilitySchema` is reused
 * verbatim, so the page-level and component-level gates cannot drift into
 * disagreeing about what "declares automations" means. `-004` is what pins that:
 * the same closed set, and the same decode error naming it.
 */

const AUTOMATION = {
  name: 'nightly-digest',
  trigger: { type: 'cron', expression: '0 3 * * *' },
  actions: [{ name: 'noop', type: 'delay', operator: 'wait', props: { duration: '1s' } }],
} as const

/**
 * One page, two bodies. The catalog when the host declares automations, the
 * honest empty state when it does not.
 */
const alternatingPage = {
  id: 'automations',
  name: 'automations',
  path: '/automations',
  meta: { lang: 'en-US', title: 'Automations', description: 'Automations directory' },
  components: [
    {
      type: 'text',
      element: 'h1',
      props: { id: 'heading' },
      content: 'Automations',
    },
    {
      type: 'text',
      props: { id: 'catalog' },
      content: 'Run history for every declared automation',
      visibility: { declares: 'automations' },
    },
    {
      type: 'text',
      props: { id: 'empty-state' },
      content: 'This app declares no automations yet',
      visibility: { unlessDeclares: 'automations' },
    },
  ],
} as const

/**
 * The same alternating page, gated on a capability whose key admits a literal
 * `false` — the only one in the closed set that does.
 */
const metricsPage = (analytics: boolean) =>
  ({
    name: `declares-analytics-${analytics ? 'on' : 'off'}-regression-app`,
    analytics,
    pages: [
      {
        id: 'metrics',
        name: 'metrics',
        path: '/metrics',
        meta: { lang: 'en-US', title: 'Metrics', description: 'Metrics or an empty state' },
        components: [
          {
            type: 'text',
            props: { id: 'panels' },
            content: 'Live metrics',
            visibility: { declares: 'analytics' },
          },
          {
            type: 'text',
            props: { id: 'empty-state' },
            content: 'Analytics is not enabled on this instance',
            visibility: { unlessDeclares: 'analytics' },
          },
        ],
      },
    ],
  }) as const

const withAutomations = {
  name: 'declares-gate-automating-app',
  automations: [AUTOMATION],
  pages: [alternatingPage],
} as const

const withoutAutomations = {
  name: 'declares-gate-bare-app',
  pages: [alternatingPage],
} as const

/**
 * An app limiting the readers of `projects` to the accounts granted them, with
 * a plain `suppliers` table beside it. Its one page holds, for each table, a
 * grid that declares the scope-table capability, an ungated grid whose row
 * opens a record sheet, and that sheet, whose footer button declares the
 * capability too.
 */
const scopeTablesApp = {
  name: 'declares-scope-tables-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'client' }],
    scopeTables: ['projects'],
  },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'suppliers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    {
      id: 'records',
      name: 'records',
      path: '/records',
      meta: { lang: 'en-US', title: 'Records', description: 'Projects and suppliers' },
      components: [
        {
          type: 'text',
          props: { id: 'grants-note' },
          content: 'Some records here are shared with named clients only',
          visibility: { declares: 'auth.scopeTables' as const },
        },
        {
          type: 'table',
          props: { id: 'projects-grid' },
          dataSource: { table: 'projects' },
          visibility: { declares: 'auth.scopeTables' as const },
        },
        {
          type: 'table',
          props: { id: 'suppliers-grid' },
          dataSource: { table: 'suppliers' },
          visibility: { declares: 'auth.scopeTables' as const },
        },
        {
          type: 'table',
          props: { id: 'projects-list' },
          dataSource: { table: 'projects' },
          onRowClick: { action: 'openSheet' as const, component: 'project-sheet' },
        },
        {
          type: 'table',
          props: { id: 'suppliers-list' },
          dataSource: { table: 'suppliers' },
          onRowClick: { action: 'openSheet' as const, component: 'supplier-sheet' },
        },
        {
          type: 'sheet',
          id: 'project-sheet',
          props: { title: 'Project' },
          dataSource: { table: 'projects' },
          recordFields: [{ name: 'name', type: 'single-line-text' as const }],
          actions: [
            {
              label: 'Who may read this project',
              declares: 'auth.scopeTables' as const,
              action: { type: 'navigate' as const, path: '/projects/$record.id/access' },
            },
          ],
        },
        {
          type: 'sheet',
          id: 'supplier-sheet',
          props: { title: 'Supplier' },
          dataSource: { table: 'suppliers' },
          recordFields: [{ name: 'name', type: 'single-line-text' as const }],
          actions: [
            {
              label: 'Who may read this supplier',
              declares: 'auth.scopeTables' as const,
              action: { type: 'navigate' as const, path: '/suppliers/$record.id/access' },
            },
          ],
        },
      ],
    },
  ],
}

/**
 * An app whose two pages ask whether every analytics event is kept whole
 * (`analytics.full`): a click log registered only where it holds, and a
 * links page whose body alternates on it. The `about` page is the control a
 * 404 is compared with.
 */
const eventLogApp = (
  name: string,
  analytics?: boolean | { readonly profile?: 'full' | 'audience-only' }
) =>
  ({
    name,
    ...(analytics === undefined ? {} : { analytics }),
    pages: [
      {
        id: 'click-log',
        name: 'click-log',
        path: '/click-log',
        requires: ['analytics.full'],
        meta: { lang: 'en-US', title: 'Click log', description: 'Every click, one by one' },
        components: [{ type: 'text', element: 'h1', content: 'Click log' }],
      },
      {
        id: 'links',
        name: 'links',
        path: '/links',
        meta: { lang: 'en-US', title: 'Links', description: 'Clicks on each link' },
        components: [
          { type: 'text', element: 'h1', props: { id: 'heading' }, content: 'Links' },
          {
            type: 'text',
            props: { id: 'each-click' },
            content: 'Each click, with its time and session',
            visibility: { declares: 'analytics.full' },
          },
          {
            type: 'text',
            props: { id: 'counts-only' },
            content: 'Individual clicks are not listed; the counts above are the record',
            visibility: { unlessDeclares: 'analytics.full' },
          },
        ],
      },
      {
        id: 'about',
        name: 'about',
        path: '/about',
        meta: { lang: 'en-US', title: 'About', description: 'Ungated control page' },
        components: [{ type: 'text', element: 'h1', content: 'About this app' }],
      },
    ],
  }) as const

test.describe('US-PAGES-ACCESS-COMPONENT-DECLARES-GATE: component declares gate', () => {
  test(
    'APP-PAGES-DECLARES-GATE-001: an app that declares the capability gets the declared body, not the empty state',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a host app declaring one automation
      await startServerWithSchema(withAutomations)

      // WHEN: the alternating page is served
      await page.goto('/automations')

      // THEN: the page is REACHABLE — not the 404 `page.requires` would give —
      // and carries the declared half only
      await expect(page.locator('#heading')).toBeVisible()
      await expect(page.locator('#catalog')).toBeVisible()
      await expect(page.locator('#empty-state')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DECLARES-GATE-002: the same page on an app declaring none swaps to the empty state',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the SAME page definition, on a host declaring no automations
      await startServerWithSchema(withoutAutomations)

      // WHEN: the page is served
      await page.goto('/automations')

      // THEN: still reachable, still headed, and the two halves have swapped.
      // One authored page serving every operator is the whole point: in an
      // EMBEDDED console the host's config is a fact the embedded config cannot
      // otherwise reach.
      await expect(page.locator('#heading')).toBeVisible()
      await expect(page.locator('#empty-state')).toBeVisible()
      await expect(page.locator('#catalog')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DECLARES-GATE-003: the unmet half is EXCLUDED from the HTML, not hidden',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the host declaring no automations
      await startServerWithSchema(withoutAutomations)

      // WHEN: the document is fetched
      await page.goto('/automations')
      const html = await page.content()

      // THEN: the declared half's copy is absent from the source, not shipped
      // with `display: none`. A body that alternates is not a style: shipping
      // both and hiding one tells a reader-of-source that the instance has a
      // capability it does not have.
      expect(html).toContain('This app declares no automations yet')
      expect(html).not.toContain('Run history for every declared automation')
    }
  )

  test(
    'APP-PAGES-DECLARES-GATE-004: an unknown capability is refused at boot rather than never being met',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a typo. An open string would make this a component that
      // silently never renders, with nothing anywhere saying why — the whole
      // reason `PAGE_CAPABILITIES` is closed, and the reason this key reuses it
      // rather than declaring a second copy.
      const boot = startServerWithSchema({
        name: 'unknown-declares-app',
        pages: [
          {
            id: 'ops',
            name: 'ops',
            path: '/ops',
            meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
            components: [
              { type: 'text', content: 'Reserved', visibility: { declares: 'automation' } },
            ],
          },
        ],
      })

      // THEN: refused offline, naming the closed set
      await expect(boot).rejects.toThrow(/PageCapability/)
    }
  )

  test(
    'APP-PAGES-DECLARES-GATE-005: requiring a capability declared AND not declared is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: both halves on ONE component. The host either declares
      // automations or it does not, so this renders on no instance at all —
      // the opposite of what its author wrote, and invisible at runtime.
      const boot = startServerWithSchema({
        name: 'contradictory-declares-app',
        automations: [AUTOMATION],
        pages: [
          {
            id: 'ops',
            name: 'ops',
            path: '/ops',
            meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
            components: [
              {
                type: 'text',
                content: 'Never',
                visibility: { declares: 'automations', unlessDeclares: 'automations' },
              },
            ],
          },
        ],
      })

      // THEN: refused, naming the capability and the contradiction
      await expect(boot).rejects.toThrow(/AND to not declare it/)
    }
  )

  test(
    'APP-PAGES-DECLARES-GATE-006: the two halves may name DIFFERENT capabilities',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: "for apps that automate but have no agents" — meaningful, and a
      // rule refusing it would be a false refusal
      await startServerWithSchema({
        name: 'mixed-declares-app',
        automations: [AUTOMATION],
        pages: [
          {
            id: 'ops',
            name: 'ops',
            path: '/ops',
            meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
            components: [
              {
                type: 'text',
                props: { id: 'automating-no-agents' },
                content: 'Automating, no agents',
                visibility: { declares: 'automations', unlessDeclares: 'agents' },
              },
            ],
          },
        ],
      })

      // WHEN: the page is served on an app matching both clauses
      await page.goto('/ops')

      // THEN: it renders — the two gates compose by AND, as every visibility
      // key in this struct already does
      await expect(page.locator('#automating-no-agents')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DECLARES-GATE-007: a capability turned OFF reads as NOT declared',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: one page whose two halves alternate on `analytics`, served by a
      // host that names the key and sets it to `false`. That is a config an
      // operator can write, and `api-routes.ts` reads it exactly as it reads an
      // absent block: every `/api/analytics/*` endpoint stays unregistered.
      await startServerWithSchema({
        name: 'declares-analytics-off-app',
        analytics: false,
        pages: [
          {
            id: 'metrics',
            name: 'metrics',
            path: '/metrics',
            meta: { lang: 'en-US', title: 'Metrics', description: 'Metrics or an empty state' },
            components: [
              {
                type: 'text',
                props: { id: 'panels' },
                content: 'Live metrics',
                visibility: { declares: 'analytics' },
              },
              {
                type: 'text',
                props: { id: 'empty-state' },
                content: 'Analytics is not enabled on this instance',
                visibility: { unlessDeclares: 'analytics' },
              },
            ],
          },
        ],
      })

      // WHEN: the page is served
      await page.goto('/metrics')

      // THEN: the honest empty state, not the panels. `analytics` is the one capability whose
      // schema admits a literal `false`, and a declaring half drawn on that host would hold panels
      // reading an endpoint that answers 404.
      await expect(page.locator('#empty-state')).toBeVisible()
      await expect(page.locator('#panels')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DECLARES-GATE-008: the same page on a host that enables it gets the declared half',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same two halves, with analytics ON
      await startServerWithSchema({
        name: 'declares-analytics-on-app',
        analytics: true,
        pages: [
          {
            id: 'metrics',
            name: 'metrics',
            path: '/metrics',
            meta: { lang: 'en-US', title: 'Metrics', description: 'Metrics or an empty state' },
            components: [
              {
                type: 'text',
                props: { id: 'panels' },
                content: 'Live metrics',
                visibility: { declares: 'analytics' },
              },
              {
                type: 'text',
                props: { id: 'empty-state' },
                content: 'Analytics is not enabled on this instance',
                visibility: { unlessDeclares: 'analytics' },
              },
            ],
          },
        ],
      })

      // WHEN/THEN: the panels. The control that `-007` does not hold because `analytics` is never
      // declared — the boolean form is the documented way to enable it with defaults.
      await page.goto('/metrics')
      await expect(page.locator('#panels')).toBeVisible()
      await expect(page.locator('#empty-state')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DECLARES-GATE-009: scope tables asked of the whole app hold when the app lists one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app listing `projects` in `auth.scopeTables`, and a note bound
      // to no table that declares the capability
      await startServerWithSchema(scopeTablesApp)

      // WHEN: the page is served
      await page.goto('/records')

      // THEN: the note is drawn — the app limits at least one table to the
      // accounts granted its records
      await expect(page.locator('#grants-note')).toBeVisible()

      // AND: the same page on an app listing no scope table leaves it out
      await startServerWithSchema({
        ...scopeTablesApp,
        name: 'declares-no-scope-tables-app',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      })
      await page.goto('/records')
      await expect(page.locator('#projects-grid')).toHaveCount(0)
      await expect(page.locator('#grants-note')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DECLARES-GATE-010: scope tables asked of a component bound to a table hold only for a table the app scopes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the same app with one project and one supplier, read by an admin
      await startServerWithSchema(scopeTablesApp)
      await executeQuery("INSERT INTO projects (name) VALUES ('Harbour refit')")
      await executeQuery("INSERT INTO suppliers (name) VALUES ('Quayside Chandlery')")
      await createAuthenticatedAdmin({ email: 'admin@quaysidegroup.example' })

      // WHEN: the page is served
      await page.goto('/records')

      // THEN: the declaring grid bound to the scope table is drawn, and the one
      // bound to the plain table is not — the question is asked of each grid's
      // own table, not of the app
      await expect(page.locator('#projects-grid')).toHaveCount(1)
      await expect(page.locator('#suppliers-grid')).toHaveCount(0)

      // WHEN: the project is opened in its sheet
      await page.locator('#projects-list').getByRole('cell', { name: 'Harbour refit' }).click()
      const projectSheet = page.getByRole('dialog', { name: 'Project' })

      // THEN: the scope table's sheet offers its footer button
      await expect(projectSheet).toBeVisible()
      await expect(
        projectSheet.getByRole('button', { name: 'Who may read this project' })
      ).toHaveCount(1)
      await page.keyboard.press('Escape')
      await expect(projectSheet).toBeHidden()

      // WHEN: the supplier is opened in its sheet
      await page
        .locator('#suppliers-list')
        .getByRole('cell', { name: 'Quayside Chandlery' })
        .click()
      const supplierSheet = page.getByRole('dialog', { name: 'Supplier' })

      // THEN: the sheet opens on that record — the control that the absence
      // below is about the button and not about a sheet that never opened
      await expect(supplierSheet).toBeVisible()
      await expect(supplierSheet.getByRole('textbox').first()).toHaveValue('Quayside Chandlery')

      // AND: the plain table's sheet carries no button for grants it cannot have
      await expect(
        supplierSheet.getByRole('button', { name: 'Who may read this supplier' })
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DECLARES-GATE-011: analytics.full holds only on an app whose analytics keeps every event whole, for a page that requires it and for a body that alternates on it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: the same two pages on an app declaring analytics with profile: full
      await startServerWithSchema(eventLogApp('event-log-full-app', { profile: 'full' }))

      // WHEN: the click log and the links page are opened
      const met = await request.get('/click-log')
      await page.goto('/links')

      // THEN: the page requiring the capability is served
      expect(met.status()).toBe(200)

      // AND: the body naming it is drawn, and its negation is not in the source
      await expect(page.locator('#each-click')).toBeVisible()
      await expect(page.locator('#counts-only')).toHaveCount(0)

      // Every other app reads the capability as unmet: the audience-only
      // profile written out, the shorthand and an object leaving the profile
      // unset (both default to audience-only), and an app with no analytics
      for (const [label, analytics] of [
        ['audience-only', { profile: 'audience-only' }],
        ['shorthand', true],
        ['profile unset', {}],
        ['no analytics block', undefined],
      ] as const) {
        // GIVEN: the same two pages on that app
        await startServerWithSchema(
          eventLogApp(`event-log-${label.replace(/ /g, '-')}-app`, analytics)
        )

        // WHEN: the click log, the control page and the links page are opened
        const unmet = await request.get('/click-log')
        const control = await request.get('/about')
        await page.goto('/links')

        // THEN: the page requiring the capability is not registered, while the
        // control page on the same server is served
        expect(unmet.status(), label).toBe(404)
        expect(control.status(), label).toBe(200)

        // AND: the honest alternative is drawn, and the body naming the
        // capability is not in the source
        await expect(page.locator('#counts-only'), label).toBeVisible()
        await expect(page.locator('#each-click'), label).toHaveCount(0)
        expect(await page.content(), label).not.toContain('Each click, with its time and session')
      }
    }
  )

  test(
    'APP-PAGES-DECLARES-GATE-REGRESSION: one page serves an automating app and a bare one with opposite bodies, excludes rather than hides, and refuses a typo and a contradiction',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await test.step('APP-PAGES-DECLARES-GATE-001: the declaring app gets the catalog', async () => {
        await startServerWithSchema(withAutomations)
        await page.goto('/automations')
        await expect(page.locator('#catalog')).toBeVisible()
        await expect(page.locator('#empty-state')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DECLARES-GATE-002: the bare app gets the empty state', async () => {
        await startServerWithSchema(withoutAutomations)
        await page.goto('/automations')
        await expect(page.locator('#empty-state')).toBeVisible()
        await expect(page.locator('#catalog')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DECLARES-GATE-003: the unmet half is absent from the source', async () => {
        expect(await page.content()).not.toContain('Run history for every declared automation')
      })

      await test.step('APP-PAGES-DECLARES-GATE-004: a typo is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'unknown-declares-regression-app',
          pages: [
            {
              id: 'ops',
              name: 'ops',
              path: '/ops',
              meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
              components: [
                { type: 'text', content: 'Reserved', visibility: { declares: 'automation' } },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/PageCapability/)
      })

      await test.step('APP-PAGES-DECLARES-GATE-006: two DIFFERENT capabilities keep booting', async () => {
        // The configs the decode rule must accept: it refuses a contradiction, never a meaningful
        // pair.
        await startServerWithSchema({
          name: 'mixed-declares-regression-app',
          automations: [AUTOMATION],
          pages: [
            {
              id: 'ops',
              name: 'ops',
              path: '/ops',
              meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
              components: [
                {
                  type: 'text',
                  props: { id: 'automating-no-agents' },
                  content: 'Automating, no agents',
                  visibility: { declares: 'automations', unlessDeclares: 'agents' },
                },
              ],
            },
          ],
        })
        await page.goto('/ops')
        await expect(page.locator('#automating-no-agents')).toBeVisible()
      })

      await test.step('APP-PAGES-DECLARES-GATE-005: a contradiction is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'contradictory-declares-regression-app',
          automations: [AUTOMATION],
          pages: [
            {
              id: 'ops',
              name: 'ops',
              path: '/ops',
              meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
              components: [
                {
                  type: 'text',
                  content: 'Never',
                  visibility: { declares: 'automations', unlessDeclares: 'automations' },
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/AND to not declare it/)
      })

      await test.step('APP-PAGES-DECLARES-GATE-007 + APP-PAGES-DECLARES-GATE-008: `false` reads as not declared, `true` as declared', async () => {
        await startServerWithSchema(metricsPage(false))
        await page.goto('/metrics')
        await expect(page.locator('#empty-state')).toBeVisible()
        await expect(page.locator('#panels')).toHaveCount(0)

        await startServerWithSchema(metricsPage(true))
        await page.goto('/metrics')
        await expect(page.locator('#panels')).toBeVisible()
        await expect(page.locator('#empty-state')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DECLARES-GATE-009: scope tables asked of the whole app hold when the app lists one', async () => {
        await startServerWithSchema(scopeTablesApp)
        await page.goto('/records')
        await expect(page.locator('#grants-note')).toBeVisible()
      })

      await test.step('APP-PAGES-DECLARES-GATE-010: the scoped table keeps its grid and its sheet button, the plain one loses both', async () => {
        await startServerWithSchema(scopeTablesApp, { reuseIfSame: true })
        await executeQuery("INSERT INTO projects (name) VALUES ('Harbour refit')")
        await executeQuery("INSERT INTO suppliers (name) VALUES ('Quayside Chandlery')")
        await createAuthenticatedAdmin({ email: 'admin@quaysidegroup.example' })
        await page.goto('/records')
        await expect(page.locator('#projects-grid')).toHaveCount(1)
        await expect(page.locator('#suppliers-grid')).toHaveCount(0)
        await page.locator('#projects-list').getByRole('cell', { name: 'Harbour refit' }).click()
        const projectSheet = page.getByRole('dialog', { name: 'Project' })
        await expect(
          projectSheet.getByRole('button', { name: 'Who may read this project' })
        ).toHaveCount(1)
        await page.keyboard.press('Escape')
        await expect(projectSheet).toBeHidden()
        await page
          .locator('#suppliers-list')
          .getByRole('cell', { name: 'Quayside Chandlery' })
          .click()
        const supplierSheet = page.getByRole('dialog', { name: 'Supplier' })
        await expect(supplierSheet.getByRole('textbox').first()).toHaveValue('Quayside Chandlery')
        await expect(
          supplierSheet.getByRole('button', { name: 'Who may read this supplier' })
        ).toHaveCount(0)
      })

      // Three boots of the @spec's five, to hold this regression's boot count
      // down: the written-out default profile and the unset key resolve through
      // the same branch as the shorthand, and the unit test pins them.
      await test.step('APP-PAGES-DECLARES-GATE-011: profile full meets analytics.full, the shorthand and an app with no block do not', async () => {
        // A fresh database: the step above leaves rows in tables this app does not declare
        await startServerWithSchema(eventLogApp('event-log-full-app', { profile: 'full' }), {
          freshDatabase: true,
        })
        expect((await request.get('/click-log')).status()).toBe(200)
        await page.goto('/links')
        await expect(page.locator('#each-click')).toBeVisible()
        await expect(page.locator('#counts-only')).toHaveCount(0)

        for (const [label, analytics] of [
          ['shorthand', true],
          ['no analytics block', undefined],
        ] as const) {
          await startServerWithSchema(
            eventLogApp(`event-log-${label.replace(/ /g, '-')}-app`, analytics)
          )
          expect((await request.get('/click-log')).status(), label).toBe(404)
          expect((await request.get('/about')).status(), label).toBe(200)
          await page.goto('/links')
          await expect(page.locator('#counts-only'), label).toBeVisible()
          await expect(page.locator('#each-click'), label).toHaveCount(0)
          expect(await page.content(), label).not.toContain('Each click, with its time and session')
        }
      })
    }
  )
})
