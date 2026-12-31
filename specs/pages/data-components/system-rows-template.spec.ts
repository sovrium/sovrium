/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for expanding an ARBITRARY row template over a system read
 * endpoint.
 *
 * Source: src/presentation/render/resolve/data-source-rows.ts — `expandDataSourceChildren`
 * Source: src/presentation/render/resolve/data-source-modes.ts — `resolveListMode`
 * Source: src/presentation/render/resolve/first-object-redirect-resolver.ts — `SystemRowsFetcher`
 * Source: src/domain/models/app/pages/page-binding-validation.ts — family 12
 *
 * `expandDataSourceChildren` is the pass that clones a child template per record and substitutes
 * `$record.*`. A `container`/`list` bound to `dataSource.system` goes through it too, so an
 * arbitrary template is drawn once per row of a system read. The FIXED island shapes over the same
 * rows — a table's columns, a gallery or kanban card, `list` + `listDisplay.itemTemplate`, a chart,
 * a kpi — cannot mint a per-row `data-testid` or lay a swatch out the way a console page needs.
 *
 * It is also what makes `visibility.record` apply to an `/api/admin/*` read: that gate is evaluated
 * as each row is expanded from its template.
 *
 * NO KEY OF ITS OWN. The shape is the ordinary `{ system }` binding, and it MEANS what it says.
 * `-001` is therefore the whole feature in one assertion.
 *
 * IDENTITY. The read runs on the render path and must carry the CALLER's own
 * credentials, which is why it goes through the injected `SystemRowsFetcher`
 * (built beside the Hono context in `page-render-pipeline.ts`) rather than a
 * second fetcher: rows a visitor may not see must not reach a page rendered for
 * them. `-004` is the assertion that pins it.
 *
 * READ-ONLY. `-005` refuses a live submit control inside the template. A
 * table-bound row has an identity the platform knows, a write path it owns, and
 * field permissions enforced on the way through; a system row has none of the
 * three.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Console Admin' }

/**
 * A roles directory expressed as an ARBITRARY row template rather than a grid.
 *
 * `/api/admin/roles` is used because it needs no seeding and returns one row per role the app knows
 * — the same endpoint the `select` option source reads.
 */
const templateApp = {
  name: 'system-rows-template-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'roles',
      name: 'roles',
      path: '/roles',
      meta: { lang: 'en-US', title: 'Roles', description: 'Roles as cards' },
      components: [
        {
          type: 'container',
          props: { id: 'role-cards' },
          dataSource: { system: { endpoint: '/api/admin/roles', rowsKey: 'roles', idKey: 'name' } },
          children: [
            {
              type: 'text',
              props: { 'data-testid': 'role-card-$record.name', className: 'text-sm' },
              content: 'Role: $record.name',
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The nesting shape: one card per SUBJECT, listing that subject's own routes.
 *
 * This is the surface the primitive exists for. `/api/admin/design-system/usage`
 * answers both levels: `?subject=component` lists the app's named templates as
 * flat rows, and `?subject=component&name=<one>` answers with that template's
 * routes under `routeRows`. So the outer read gives the subjects and the inner
 * read — parameterised by the outer row — gives each subject its rows.
 *
 * `routeRows` exists precisely because a config page cannot read the bare
 * `routes: string[]` beside it: `$record.` names a FIELD of a record, so bare
 * strings arrive unprintable. The two levels therefore speak the same endpoint
 * and differ only in `rowsKey`.
 *
 * ─── WHY NOT `/api/tables/<name>/records` ──────────────────────────────────
 *
 * That envelope nests every value under `fields` (`{ id, fields: { label }, createdAt }`), and
 * `$record.` walks no path — so `$record.label` resolves to nothing and the card renders a heading
 * with an empty subject. The rows a template prints must be FLAT, which every `/api/admin/*` read
 * is by design.
 */
const TEMPLATE_A = 'promo-banner'
const TEMPLATE_B = 'footer-note'
const USAGE_ENDPOINT = '/api/admin/design-system/usage'

const namedTemplate = (name: string, text: string) => ({
  name,
  type: 'container' as const,
  children: [{ type: 'text' as const, element: 'p' as const, content: text }],
})

/**
 * A card per named template, each listing the routes that write it.
 *
 * The two templates are written on DIFFERENT pages, which is what makes the
 * inner read per-row rather than decorative: an implementation reading one
 * endpoint and painting its rows into every card would show both routes twice.
 */
const usageCardsPage = {
  id: 'usage',
  name: 'usage',
  path: '/usage',
  meta: { lang: 'en-US', title: 'Usage', description: 'Each template lists its own routes' },
  components: [
    {
      type: 'container',
      props: { id: 'usage-cards' },
      dataSource: {
        system: {
          endpoint: USAGE_ENDPOINT,
          query: { subject: 'component' },
          rowsKey: 'items',
          idKey: 'name',
        },
      },
      children: [
        {
          type: 'container',
          props: { 'data-testid': 'usage-card-$record.name' },
          children: [
            { type: 'text', element: 'h2', content: 'Template $record.name' },
            {
              type: 'container',
              // The INNER binding. Its `name` parameter references the OUTER
              // row, which is a literal by the time this read is made — and it
              // is a QUERY value rather than a path segment, so the substituted
              // text is percent-encoded by `withStaticQuery` and
              // cannot add a second parameter or address another endpoint.
              dataSource: {
                system: {
                  endpoint: USAGE_ENDPOINT,
                  query: { subject: 'component', name: '$record.name' },
                  rowsKey: 'routeRows',
                  idKey: 'route',
                },
              },
              children: [
                {
                  type: 'text',
                  props: { 'data-testid': 'usage-route-$record.route' },
                  // `route` is carried ONLY by the inner row and `count` ONLY by
                  // the outer one, which is what makes the scope observable: a
                  // merge would resolve both, and a replacement resolves only
                  // the first. `name` is deliberately NOT used here — both row
                  // shapes carry it with the SAME value, so it could not tell
                  // the two readings apart.
                  content: 'route=$record.route count=$record.count',
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const usagePageWriting = (id: string, path: string, template: string) => ({
  id,
  name: id,
  path,
  meta: { lang: 'en-US', title: id, description: `A route writing ${template}` },
  components: [{ component: template }],
})

const nestedTemplateApp = {
  name: 'system-rows-nested-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  components: [namedTemplate(TEMPLATE_A, 'Promo'), namedTemplate(TEMPLATE_B, 'Footer note')],
  pages: [
    usageCardsPage,
    usagePageWriting('promo', '/promo', TEMPLATE_A),
    usagePageWriting('about', '/about', TEMPLATE_B),
  ],
} as const

/**
 * Three `{ system }` row templates inside one another — the shape refused at
 * decode. Every endpoint is real, so a boot failure here cannot be mistaken for
 * a bad endpoint: it is the DEPTH that is the violation.
 */
const threeLevelTemplateApp = {
  name: 'system-rows-three-level-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  components: [namedTemplate(TEMPLATE_A, 'Promo')],
  pages: [
    {
      id: 'deep',
      name: 'deep',
      path: '/deep',
      meta: { lang: 'en-US', title: 'Deep', description: 'Three levels of row template' },
      components: [
        {
          type: 'container',
          dataSource: {
            system: { endpoint: USAGE_ENDPOINT, query: { subject: 'component' }, rowsKey: 'items' },
          },
          children: [
            {
              type: 'container',
              dataSource: {
                system: {
                  endpoint: USAGE_ENDPOINT,
                  query: { subject: 'component', name: '$record.name' },
                  rowsKey: 'routeRows',
                },
              },
              children: [
                {
                  type: 'container',
                  dataSource: {
                    system: { endpoint: '/api/admin/roles', rowsKey: 'roles' },
                  },
                  children: [{ type: 'text', content: '$record.name' }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A shop's week at a glance: one read model answers three lists at once (the
 * week's headline, its counts and its latest orders), and a fourth list asks
 * the same read model for the month. The read model is a webhook automation,
 * so each call of it leaves a run the run history counts.
 */
const sectionList = (key: string, view: string) => ({
  type: 'list' as const,
  props: { 'data-testid': `${key}-${view}` },
  dataSource: {
    system: { endpoint: '/api/automations/orders-read/webhook', query: { view }, rowsKey: key },
  },
  children: [{ type: 'text' as const, content: '$record.label' }],
})

const sharedSourceApp = {
  name: 'shared-source-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [
    {
      name: 'orders-read',
      trigger: { type: 'webhook', method: 'GET' },
      actions: [
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: {
            status: 200,
            body: {
              head: [{ id: 'h1', label: 'Best week since March' }],
              counts: [{ id: 'c1', label: '42 orders' }],
              latest: [{ id: 'l1', label: 'Order 1042 from Atelier Morel' }],
            },
          },
        },
      ],
    },
  ],
  pages: [
    {
      id: 'week',
      name: 'week',
      path: '/week',
      meta: { lang: 'en-US', title: 'This week', description: 'The shop this week' },
      components: [
        sectionList('head', 'week'),
        sectionList('counts', 'week'),
        sectionList('latest', 'week'),
        sectionList('head', 'month'),
      ],
    },
  ],
} as const

/** How many times the read model ran, as the run history lists it. */
const runsOfOrdersRead = async (request: APIRequestContext): Promise<number> => {
  const response = await request.get('/api/automations/runs?automationName=orders-read')
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly runs: readonly unknown[] }).runs.length
}

/** APP-PAGES-SYSTEM-ROWS-TEMPLATE-009 */
const expectOneCallPerSourceAndQuery = async (
  page: Page,
  request: APIRequestContext
): Promise<void> => {
  const before = await runsOfOrdersRead(request)

  // WHEN: the shop owner opens the week, once
  const response = await page.goto('/week')
  expect(response?.status()).toBe(200)

  // THEN: each list shows its own key of the one answer
  await expect(page.getByTestId('head-week')).toContainText('Best week since March')
  await expect(page.getByTestId('counts-week')).toContainText('42 orders')
  await expect(page.getByTestId('latest-week')).toContainText('Order 1042 from Atelier Morel')
  await expect(page.getByTestId('head-month')).toContainText('Best week since March')

  // AND: the read model ran twice: once for the three lists asking the week,
  // once for the list asking the month
  await expect.poll(async () => (await runsOfOrdersRead(request)) - before).toBe(2)
}

/** APP-PAGES-SYSTEM-ROWS-TEMPLATE-010 */
const expectNothingSharedBetweenRenders = async (
  page: Page,
  request: APIRequestContext
): Promise<void> => {
  const before = await runsOfOrdersRead(request)

  // WHEN: the week is opened twice
  await page.goto('/week')
  await expect(page.getByTestId('latest-week')).toContainText('Order 1042')
  await page.goto('/week')
  await expect(page.getByTestId('latest-week')).toContainText('Order 1042')

  // THEN: each opening read the week and the month afresh: four runs, never
  // an answer kept from the first opening
  await expect.poll(async () => (await runsOfOrdersRead(request)) - before).toBe(4)
}

test.describe('US-PAGES-DATA-COMPONENTS-SYSTEM-ROWS-TEMPLATE: system rows template', () => {
  test(
    'APP-PAGES-SYSTEM-ROWS-TEMPLATE-001: the template is cloned once per row with $record substituted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a container bound to a system read endpoint, with one child
      await startServerWithSchema(templateApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/roles')

      // THEN: several clones exist, each carrying its own row's value. Both halves matter: the
      // COUNT is what proves expansion happened at all, and the absence of the raw token is what
      // proves substitution ran: an unexpanded template is one child whose text is the literal
      // `Role: $record.name`.
      await expect(page.locator('#role-cards > *')).not.toHaveCount(1)
      await expect(page.getByText('Role: admin', { exact: true })).toHaveCount(1)
      await expect(page.getByText('Role: member', { exact: true })).toHaveCount(1)
      expect(await page.content()).not.toContain('$record.name')
    }
  )

  test(
    'APP-PAGES-SYSTEM-ROWS-TEMPLATE-002: each clone mints its own props from its row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a template whose `data-testid` interpolates the row
      await startServerWithSchema(templateApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/roles')

      // THEN: each clone is addressable on its own. A fixed island shape cannot mint this, which is
      // what a page needing one row per token, per component type or per coverage entry asks for.
      await expect(page.getByTestId('role-card-admin')).toBeVisible()
      await expect(page.getByTestId('role-card-member')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-SYSTEM-ROWS-TEMPLATE-003: the rows are rendered SERVER-side, not fetched by an island',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same page
      await startServerWithSchema(templateApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the document is fetched
      await page.goto('/roles')
      const html = await page.content()

      // THEN: the row text is in the response body. This is what separates the primitive from the
      // `list` + `listDisplay.itemTemplate` island path — and it is the reason the endpoint never
      // has to reach the client bundle at all.
      expect(html).toContain('Role: admin')
      expect(html).not.toContain('data-island="list"')
    }
  )

  test(
    "APP-PAGES-SYSTEM-ROWS-TEMPLATE-004: the read borrows the CALLER's credentials",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      // GIVEN: the administrator, as the positive control. Without it this test could pass for the
      // wrong reason: if nothing expanded, no row would reach ANYONE and the absence below would be
      // free.
      await startServerWithSchema(templateApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/roles')
      expect(await page.content()).toContain('Role: admin')

      // WHEN: the same page is served to a caller with no admin standing
      await signUp({ email: 'plain@example.com', password: 'PlainPass123!', name: 'Plain' })
      await signIn({ email: 'plain@example.com', password: 'PlainPass123!' })
      await page.goto('/roles')

      // THEN: no row reaches them. The read runs on the render path, so it must forward the
      // request's own credentials — the same seam `redirectToFirst` and the select option source
      // use. A render-path read on the SERVER's authority would hand every visitor whatever the
      // endpoint shows an administrator.
      await expect(page.getByTestId('role-card-admin')).toHaveCount(0)
      expect(await page.content()).not.toContain('Role: admin')
    }
  )

  test(
    'APP-PAGES-SYSTEM-ROWS-TEMPLATE-005: a live submit control inside the template is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a form cloned once per row. A system row has no table
      // identity, so no field permissions to apply and no write path the
      // platform owns; the control would be minted from a read the SERVER made
      // on the caller's behalf.
      const boot = startServerWithSchema({
        name: 'system-rows-write-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            id: 'roles',
            name: 'roles',
            path: '/roles',
            meta: { lang: 'en-US', title: 'Roles', description: 'Roles as cards' },
            components: [
              {
                type: 'container',
                dataSource: { system: { endpoint: '/api/admin/roles', rowsKey: 'roles' } },
                children: [
                  {
                    type: 'container',
                    children: [{ type: 'form', fields: [{ field: 'label', label: 'Label' }] }],
                  },
                ],
              },
            ],
          },
        ],
      })

      // THEN: refused offline, at any depth, naming the type and the way out
      await expect(boot).rejects.toThrow(/clones a `form` once per row of a system source/)
    }
  )

  test(
    'APP-PAGES-SYSTEM-ROWS-TEMPLATE-006: an endpoint answering with no rows renders no rows, never the template',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same template shape bound to an endpoint that legitimately
      // answers with an EMPTY list. `/api/admin/env` on an app declaring no
      // `env` block is the ordinary case, not an error — most apps declare
      // none — so this is a state every such page reaches.
      await startServerWithSchema(
        {
          name: 'system-rows-empty-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              id: 'vars',
              name: 'vars',
              path: '/vars',
              meta: { lang: 'en-US', title: 'Vars', description: 'Declared variables' },
              components: [
                {
                  type: 'container',
                  props: { id: 'var-rows' },
                  dataSource: {
                    system: { endpoint: '/api/admin/env', rowsKey: 'variables', idKey: 'key' },
                  },
                  children: [
                    {
                      type: 'text',
                      props: { 'data-testid': 'var-row-$record.key' },
                      content: 'Variable: $record.key',
                    },
                  ],
                },
              ],
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/vars')

      // THEN — POSITIVE CONTROL: the bound container really rendered, so the
      // absences below are about the empty expansion rather than about a 404.
      await expect(page.locator('#var-rows')).toBeAttached()

      // AND: nothing was cloned.
      await expect(page.locator('#var-rows > *')).toHaveCount(0)

      // AND — THE POINT OF THIS CASE: no unsubstituted token survives. An expansion that returned
      // the component with its children UNTOUCHED on an empty record set would send the template to
      // the browser verbatim: `Variable: $record.key` as visible text, and
      // `data-testid="var-row-$record.key"` as a real attribute naming a record that does not
      // exist.
      const html = await page.content()
      expect(html).not.toContain('$record.key')
      await expect(page.getByText('Variable:', { exact: false })).toHaveCount(0)
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // NESTING: a card that lists its OWN rows inside itself
  // ─────────────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-SYSTEM-ROWS-TEMPLATE-007: a template inside a template expands per outer row, with the inner record shadowing the outer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // ─── THE ONE SHAPE A FLAT BINDING CANNOT EXPRESS ────────────────────
      //
      // `rowsKey` is ONE flat `body[key]` lookup and `$record.` walks no path, so a card cannot
      // reach a collection nested inside its own row. A page of the form "one card per subject,
      // listing that subject's own rows" therefore needs a second read: the outer one gives the
      // subjects, the inner one gives each subject its rows.
      //
      // There is no extra key for it: the inner binding is the SAME `{ system }` shape, and the
      // expansion pass reaches it after the outer substitution has run — so a reference to the
      // outer row is a literal by the time the inner endpoint is read.
      //
      // GIVEN: two named templates, each written on a different route
      await startServerWithSchema(nestedTemplateApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/usage')

      // THEN — POSITIVE CONTROL: the OUTER expansion happened, so everything
      // below is about the inner one rather than about a page that rendered
      // nothing. Asserted first and by name, because every absence in this test
      // is also satisfied by a blank page.
      await expect(page.getByTestId(`usage-card-${TEMPLATE_A}`)).toBeVisible()
      await expect(page.getByTestId(`usage-card-${TEMPLATE_B}`)).toBeVisible()

      // AND: each card lists ITS OWN routes — the whole claim. The inner read
      // differs per card because it was made AFTER the outer substitution, so
      // `$record.name` had already become a literal in its query.
      await expect(page.getByTestId(`usage-card-${TEMPLATE_A}`)).toContainText('/promo')
      await expect(page.getByTestId(`usage-card-${TEMPLATE_B}`)).toContainText('/about')

      // AND: neither card carries the other's routes. Without this half the test
      // passes on an implementation that reads one endpoint and paints its rows
      // into every card.
      await expect(page.getByTestId(`usage-card-${TEMPLATE_A}`)).not.toContainText('/about')
      await expect(page.getByTestId(`usage-card-${TEMPLATE_B}`)).not.toContainText('/promo')

      // AND: inside the inner template the inner record REPLACES the outer, it
      // does not merge with it. `route` is an inner-only field and resolves —
      // that is the positive control — while `count`, which only the OUTER row
      // carries, resolves to nothing. A merged scope would print both, and the
      // ambiguity it creates is exactly what a colliding field name would make
      // unreadable. The outer row stays available everywhere else in the card,
      // which is where a heading naming the subject belongs.
      await expect(page.getByTestId('usage-route-/promo')).toHaveText('route=/promo count=')

      // AND: no token survives unsubstituted at either level.
      expect(await page.content()).not.toContain('$record.')
    }
  )

  test(
    'APP-PAGES-SYSTEM-ROWS-TEMPLATE-008: a THIRD level of nesting is refused at boot, naming the fan-out',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // The reads are sequential and they multiply: an outer read of N rows
      // where each clone carries an inner binding is 1 + N reads before a byte
      // of HTML is written. That N+1 is accepted at two levels because the
      // per-row read is the page's whole purpose. A third level is N x M, which
      // is a render-latency and page-weight cliff an author cannot see coming
      // from the config — the same hazard the row ceiling exists to prevent one
      // level up.
      //
      // Refused at BOOT rather than degraded at render, because a page that
      // silently drew fewer rows than it declared would be a config lying about
      // its own output.
      //
      // GIVEN: A config nesting a row template three levels deep
      // WHEN: The app is booted
      // THEN: It refuses to start, naming the depth it will not fan out to
      await expect(startServerWithSchema(threeLevelTemplateApp)).rejects.toThrow(
        /row template more than 2 levels deep/
      )
    }
  )

  test(
    'APP-PAGES-SYSTEM-ROWS-TEMPLATE-009: sections bound to the same system endpoint and the same query call it once per render, each reading its own key of the one answer, and a different query calls it once more',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a page of four lists on one read model, three asking the week
      // and one the month, and the shop owner, an admin, signed in
      await startServerWithSchema(sharedSourceApp)
      await createAuthenticatedAdmin()

      // WHEN: she opens the page once
      // THEN: the read model runs once per distinct query, and each list shows its key
      await expectOneCallPerSourceAndQuery(page, request)
    }
  )

  test(
    'APP-PAGES-SYSTEM-ROWS-TEMPLATE-010: two requests for the same page each call the endpoint afresh: nothing read for one render is kept for the next',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same page of four lists, the shop owner signed in
      await startServerWithSchema(sharedSourceApp)
      await createAuthenticatedAdmin()

      // WHEN: she opens it twice
      // THEN: each opening calls the read model for itself
      await expectNothingSharedBetweenRenders(page, request)
    }
  )

  test(
    'APP-PAGES-SYSTEM-ROWS-TEMPLATE-REGRESSION: an arbitrary row template over a system endpoint clones per row with per-row props, renders server-side on the caller credentials, nests one level so each card lists its own rows, and refuses both a live submit control and a third level',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, signIn, signUp, createAuthenticatedAdmin }) => {
      await startServerWithSchema(templateApp, { adminBootstrap: ADMIN })

      await test.step('APP-PAGES-SYSTEM-ROWS-TEMPLATE-001: one clone per row, substituted', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/roles')
        await expect(page.getByText('Role: admin', { exact: true })).toHaveCount(1)
        expect(await page.content()).not.toContain('$record.name')
      })

      await test.step('APP-PAGES-SYSTEM-ROWS-TEMPLATE-002: each clone mints its own testid', async () => {
        await expect(page.getByTestId('role-card-admin')).toBeVisible()
      })

      await test.step('APP-PAGES-SYSTEM-ROWS-TEMPLATE-003: the rows are in the response body', async () => {
        expect(await page.content()).toContain('Role: admin')
      })

      await test.step('APP-PAGES-SYSTEM-ROWS-TEMPLATE-004: a plain caller receives no row', async () => {
        await signUp({ email: 'plain@example.com', password: 'PlainPass123!', name: 'Plain' })
        await signIn({ email: 'plain@example.com', password: 'PlainPass123!' })
        await page.goto('/roles')
        expect(await page.content()).not.toContain('Role: admin')
      })

      await test.step('APP-PAGES-SYSTEM-ROWS-TEMPLATE-006: an empty endpoint renders no rows, never the template', async () => {
        await startServerWithSchema(
          {
            name: 'system-rows-empty-regression-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            pages: [
              {
                id: 'vars',
                name: 'vars',
                path: '/vars',
                meta: { lang: 'en-US', title: 'Vars', description: 'Declared variables' },
                components: [
                  {
                    type: 'container',
                    props: { id: 'var-rows' },
                    dataSource: {
                      system: { endpoint: '/api/admin/env', rowsKey: 'variables', idKey: 'key' },
                    },
                    children: [{ type: 'text', content: 'Variable: $record.key' }],
                  },
                ],
              },
            ],
          },
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/vars')
        await expect(page.locator('#var-rows')).toBeAttached()
        await expect(page.locator('#var-rows > *')).toHaveCount(0)
        expect(await page.content()).not.toContain('$record.key')
      })

      await test.step('APP-PAGES-SYSTEM-ROWS-TEMPLATE-007: each card lists its OWN rows, the inner record replacing the outer', async () => {
        await startServerWithSchema(nestedTemplateApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/usage')
        await expect(page.getByTestId(`usage-card-${TEMPLATE_A}`)).toContainText('/promo')
        await expect(page.getByTestId(`usage-card-${TEMPLATE_B}`)).not.toContainText('/promo')
        await expect(page.getByTestId('usage-route-/promo')).toHaveText('route=/promo count=')
      })

      await test.step('APP-PAGES-SYSTEM-ROWS-TEMPLATE-005: a form inside the template is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'system-rows-write-regression-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              id: 'roles',
              name: 'roles',
              path: '/roles',
              meta: { lang: 'en-US', title: 'Roles', description: 'Roles as cards' },
              components: [
                {
                  type: 'container',
                  dataSource: { system: { endpoint: '/api/admin/roles', rowsKey: 'roles' } },
                  children: [{ type: 'form', fields: [{ field: 'label', label: 'Label' }] }],
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/once per row of a system source/)
      })

      await test.step('APP-PAGES-SYSTEM-ROWS-TEMPLATE-008: a third level of nesting is refused at boot', async () => {
        // With -005: a refused boot leaves no server behind for a later step.
        await expect(startServerWithSchema(threeLevelTemplateApp)).rejects.toThrow(
          /row template more than 2 levels deep/
        )
      })

      // The shared-source criteria read one webhook read model from four lists.
      await startServerWithSchema(sharedSourceApp, { freshDatabase: true })
      await createAuthenticatedAdmin()

      await test.step('APP-PAGES-SYSTEM-ROWS-TEMPLATE-009: one call per source and query per render', async () => {
        await expectOneCallPerSourceAndQuery(page, request)
      })

      await test.step('APP-PAGES-SYSTEM-ROWS-TEMPLATE-010: nothing read for one render is kept for the next', async () => {
        await expectNothingSharedBetweenRenders(page, request)
      })
    }
  )
})
